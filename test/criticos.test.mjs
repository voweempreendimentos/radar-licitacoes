// Testes das partes onde um erro custa dinheiro (sem rede): leitura de edital, limpeza e estatística de preços,
// cálculo de margem e regras de marca dos agentes. Rodar com: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-'));
const { analisarTexto } = await import('../lib/analise-edital.js');
const { unidadeNorm, estatisticas, limparRegistros } = await import('../lib/mercado.js');
const { calcularMargemDemanda, verificarTexto } = await import('../lib/agentes-equipe.js');

const EDITAL = 'PREGÃO ELETRÔNICO Nº 12/2026. Critério de julgamento: menor preço por item. Modo de disputa: aberto. Lei nº 14.133/2021. Valor total estimado: R$ 1.250.000,00. A garantia de proposta será de 1% do valor estimado. Participação exclusiva de ME e EPP. Não será admitida a participação de consórcios. Índices: ILG, ILC e ISG iguais ou maiores que 1,0. Patrimônio líquido mínimo de 10% do valor estimado. Vistoria técnica facultativa. Apresentação de amostra do produto vencedor.';
const achar = (a, rotulo) => Object.values(a).flat().filter((x) => x && typeof x === 'object' && 'rotulo' in x).find((x) => x.rotulo === rotulo);

test('edital: critério, modo, lei, valor, garantia, ME/EPP, consórcio e amostra', () => {
  const a = analisarTexto(EDITAL);
  assert.equal(achar(a, 'Critério de julgamento')?.valor, 'Menor preço');
  assert.equal(achar(a, 'Modo de disputa')?.valor, 'Aberto');
  assert.equal(achar(a, 'Lei aplicável')?.valor, 'Lei 14.133/2021');
  assert.equal(achar(a, 'Valor estimado')?.valor, 'R$ 1.250.000,00');
  assert.match(achar(a, 'Garantia de proposta')?.valor, /1%.*12\.500,00/);
  assert.match(achar(a, 'ME/EPP')?.valor, /ME\/EPP/);
  assert.equal(achar(a, 'Consórcio')?.valor, 'Vedado');
  assert.equal(achar(a, 'Amostra / prova de conceito')?.valor, 'Exigida');
});

test('edital: não inventa nada em texto sem as informações', () => {
  const a = analisarTexto('Texto qualquer sem regras de licitação. Bom dia.');
  assert.equal(achar(a, 'Garantia de proposta'), undefined);
  assert.equal(achar(a, 'Consórcio'), undefined);
});

test('unidades: abreviações e sujeira do PNCP', () => {
  assert.equal(unidadeNorm('UN'), 'unidade');
  assert.equal(unidadeNorm('Unid.'), 'unidade');
  assert.equal(unidadeNorm('CX'), 'caixa');
  assert.equal(unidadeNorm('unidadeun'), 'unidade');
  assert.equal(unidadeNorm('blocobloco'), 'bloco');
  assert.equal(unidadeNorm(''), 'não informada');
});

test('estatísticas: mediana, quartis e descarte de valores absurdos', () => {
  assert.equal(estatisticas([]), null);
  assert.equal(estatisticas([0, -5, NaN]), null);
  const s = estatisticas([10, 11, 12, 13, 14, 15, 16, 17, 18, 1000]);
  assert.equal(s.n, 10);
  assert.equal(s.mediana, 14.5);
  assert.equal(s.maximo, 1000);
  assert.equal(s.descartados, 1);
  assert.ok(s.mediaSemExtremos < 20, 'o valor 1000 distorceu a média sem extremos');
  assert.ok(s.media > 100, 'a média comum deve continuar incluindo todos');
});

test('limpeza de preços: remove inválidos, repetidos, prefixo CATSER e itens de outro assunto', () => {
  const base = { lid: 'a', fornecedorDoc: '1', unidade: 'resma', valorEstimado: 30 };
  const bons = Array.from({ length: 8 }, (_, k) => ({ ...base, lid: `l${k}`, numero: 1, descricao: 'Papel A4 75g branco', valorHomologado: 25 + k }));
  const lixo = [
    { ...base, lid: 'x', numero: 1, descricao: 'Papel A4', valorHomologado: 0 },                       // sem valor
    { ...bons[0] },                                                                                   // repetido
    { ...base, lid: 'y', numero: 2, descricao: 'Toner para impressora laser', valorHomologado: 90 }, // outro assunto
  ];
  const r = limparRegistros([...bons, ...lixo], { exigir: ['papel', 'a4'], excluir: [] }, 'papel a4');
  assert.equal(r.registros.length, 8);
  assert.equal(r.limpeza.invalidosOuRepetidos, 2);
  assert.equal(r.limpeza.foraDoFoco, 1);
});

const dados = { precosPorUnidade: [{ unidade: 'unidade', compras: 30, quantidadeTotal: 1000, q1: 8, mediana: 10, maximo: 20, descontoMedioSobreEstimado: 12 }], principaisCompradores: [1, 2], principaisVencedores: [1] };

test('margem: faixas de preço e viabilidade conforme o custo', () => {
  const m = calcularMargemDemanda(dados, 6);
  assert.equal(m.faixaDePreco.competitivo, 9);
  assert.equal(m.margem.noCompetitivo.margemUnitaria, 3);
  assert.equal(m.margem.noCompetitivo.margemPct, 33.33);
  assert.equal(m.margem.noCompetitivo.markupPct, 50);
  assert.equal(m.margem.viavel, 'sim');
  assert.equal(m.margem.lucroPotencialNaAmostra, 3000);
  assert.equal(calcularMargemDemanda(dados, 9.5).margem.viavel, 'apertada');
  assert.equal(calcularMargemDemanda(dados, 12).margem.viavel, 'não');
});

test('margem: sem custo informado não calcula margem; sem preços não quebra', () => {
  assert.equal(calcularMargemDemanda(dados).margem, undefined);
  const vazio = calcularMargemDemanda({});
  assert.equal(vazio.faixaDePreco, undefined);
  assert.equal(vazio.demanda.comprasNaAmostra, 0);
});

test('regras de marca: barra depoimento, garantia de resultado, % de êxito e telefone errado', () => {
  const p = (t) => verificarTexto('Mkt', t, { preco: 10 });
  assert.deepEqual(p('Fale com a gente: (48) 3519-0231. Mediana de R$ 10,00.'), []);
  assert.ok(p('Veja o depoimento de um cliente').length);
  assert.ok(p('Garantimos a vitória na licitação').length);
  assert.ok(p('Cobramos 15% de êxito').length);
  assert.ok(p('Chame no (48) 99999-1111').some((x) => /telefone/.test(x)));
  assert.ok(p('Economize R$ 777,00 por unidade').some((x) => /sem correspondência/.test(x)));
});

test('saúde do sistema: tarefas registram sucesso/falha e erros viram histórico sem duplicar', async () => {
  const saude = await import('../lib/saude.js');
  saude.limparErros();
  const ok = saude.tarefa('Tarefa A', () => 7);
  assert.equal(ok(), 7);
  const falha = saude.tarefa('Tarefa B', async () => { throw new Error('quebrou'); });
  await assert.rejects(falha(), /quebrou/);
  const sync = saude.tarefa('Tarefa C', () => { throw new Error('sync quebrou'); });
  assert.throws(sync, /sync quebrou/);
  const fake = { lic: { ultimaSync: () => new Date().toISOString(), totalAbertas: () => 5, sync: { rodando: false, erros: [] } }, itens: { progresso: () => ({ licitacoes: 5, percentual: 100 }) },
    backup: { listar: () => ({ copias: [{ data: new Date().toISOString().slice(0, 10) }], estado: {}, documentos: 0 }) }, backupExterno: { resumo: () => ({ configurado: true, ultimo: { em: new Date().toISOString() }, aCadaDias: 7 }) }, video: { estado: {}, info: () => null }, painelDiario: { estado: () => ({}) } };
  const r = saude.relatorio(fake);
  const t = Object.fromEntries(r.tarefas.map((x) => [x.nome, x]));
  assert.equal(t['Tarefa A'].ok, true);
  assert.equal(t['Tarefa B'].ok, false);
  assert.equal(t['Tarefa B'].erro, 'quebrou');
  assert.equal(t['Tarefa C'].falhas, 1);
  assert.equal(r.geral, 'amarelo', 'erros recentes devem deixar o semáforo amarelo');
  assert.equal(r.backup.documentosMB, 0);
  assert.equal(saude.relatorio({ ...fake, backup: { listar: () => ({ copias: [], estado: {}, documentos: 5_838_722 }) } }).backup.documentosMB, 6, 'a pasta de documentos vem em bytes e a tela mostra MB');
  assert.ok(r.alertas.some((a) => /Tarefa B/.test(a.texto)));
  saude.registrarErro('x', 'mesmo erro'); saude.registrarErro('x', 'mesmo erro');
  assert.equal(saude.relatorio(fake).erros.find((e) => e.origem === 'x').vezes, 2);
  saude.limparErros();
  assert.equal(saude.relatorio({ ...fake, lic: { ...fake.lic, ultimaSync: () => new Date(Date.now() - 40 * 3600_000).toISOString() } }).geral, 'vermelho', 'base desatualizada é urgente');
});
