// Testes dos leitores (sem rede): casos reais encontrados em editais e atas, para nenhuma melhoria futura
// estragar o que já funciona. Rodar com: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-')); // banco vazio só para os testes
const { sanearItens } = await import('../lib/pacote.js');
const { itensDeTabela } = await import('../lib/tabela.js');
const { lerAta } = await import('../lib/atas.js');
const { classificar, setorDe, normalizarTelefone, qualidadePrevia } = await import('../lib/prospeccao.js');
const { calcular, itensDeTexto } = await import('../lib/precos.js');

const soma = (l) => Math.round(l.reduce((t, i) => t + i.quantidade * i.referencia, 0) * 100) / 100;

test('saneamento: coluna "preço" que era o custo sem BDI vira preço com BDI (Santo André/Porto Mauá)', () => {
  const linhas = Array.from({ length: 8 }, (_, k) => ({ numero: `1.${k + 1}`, codigo: String(9000 + k), descricao: `SERVIÇO ${k}`, unidade: 'M2', quantidade: 10 + k, referencia: 100, total: Math.round((10 + k) * 100 * 1.2187 * 100) / 100 }));
  const r = sanearItens(linhas, 0);
  assert.equal(r[0].custo, 100);
  assert.ok(Math.abs(r[0].referencia - 121.87) < 0.01);
});

test('saneamento: linhas sem unidade e sem total (lixo de outra tabela) saem; item SINAPI com unidade não reconhecida fica (Araranguá)', () => {
  const bons = Array.from({ length: 10 }, (_, k) => ({ numero: `2.${k + 1}`, codigo: String(87000 + k), descricao: `ITEM ${k}`, unidade: 'M2', quantidade: 5, referencia: 10, total: 50 }));
  const chp = { numero: '2.20', codigo: '91692', descricao: 'SERRA CIRCULAR DE BANCADA - CHP DIURNO', unidade: '', quantidade: 20, referencia: 48.23, total: 964.6 };
  const lixo = { numero: '2.21', codigo: '87905', descricao: 'CHAPISCO APLICADO', unidade: '', quantidade: 2, referencia: 1, total: null };
  const r = sanearItens([...bons, chp, lixo], 0);
  assert.ok(r.some((i) => i.numero === '2.20'), 'item CHP de verdade foi removido');
  assert.ok(!r.some((i) => i.numero === '2.21'), 'lixo continuou');
});

test('saneamento: cláusulas numeradas do edital não viram item (Vitória)', () => {
  const r = sanearItens([{ numero: '5.3.1', descricao: 'A CONTRATADA prestará garantia', unidade: '', quantidade: 96, referencia: null, total: null }], 0);
  assert.equal(r.length, 0);
});

test('saneamento: linha que já fecha mantém o preço do edital (sem mexer nos centavos)', () => {
  const r = sanearItens(Array.from({ length: 6 }, (_, k) => ({ numero: String(k), codigo: 'X', descricao: `D${k}`, unidade: 'UN', quantidade: 3, referencia: 614.98, total: 1844.94 })), 0);
  assert.equal(r[0].referencia, 614.98);
});

test('saneamento: planilha repetida em outro bloco com outra numeração é removida', () => {
  const base = Array.from({ length: 20 }, (_, k) => ({ codigo: String(k), descricao: `SERVIÇO NÚMERO ${k}`, unidade: 'M', quantidade: 2, referencia: 10 + k, total: 2 * (10 + k) }));
  const r = sanearItens([...base.map((i, k) => ({ ...i, numero: `1.${k}` })), ...base.map((i, k) => ({ ...i, numero: `9.${k}` }))], 0);
  assert.equal(r.length, 20);
});

test('tabela (Excel): acha o cabeçalho mesmo com títulos mesclados e separa custo e preço com BDI (Monte Belo)', () => {
  const linhas = [
    ['PREFEITURA MUNICIPAL DE MONTE BELO/MG', 'PREFEITURA MUNICIPAL DE MONTE BELO/MG', 'PREFEITURA MUNICIPAL DE MONTE BELO/MG'],
    ['PLANILHA ORÇAMENTÁRIA', 'PLANILHA ORÇAMENTÁRIA', 'PLANILHA ORÇAMENTÁRIA'],
    ['Item', 'Código', 'Descriminação do ítem', 'Unid.', 'Quant.', 'Valor Unit.', 'Valor Unit. c/ BDI', 'Valor total c/ BDI'],
    ['1.0 SERVIÇOS PRELIMINARES', '1.0 SERVIÇOS PRELIMINARES', '1.0 SERVIÇOS PRELIMINARES'],
    ['1.1', 'ED-28427', 'FORNECIMENTO E COLOCAÇÃO DE PLACA DE OBRA', 'm²', 6, 400, 499.44, 2996.64],
    ['1.2', '93584', 'EXECUÇÃO DE DEPÓSITO EM CANTEIRO', 'm²', '12,5', '1.000,00', '1.248,60', '15.607,50'],
  ];
  const r = itensDeTabela(linhas);
  assert.equal(r.length, 2);
  assert.equal(r[0].custo, 400);
  assert.equal(r[0].referencia, 499.44);
  assert.equal(r[1].quantidade, 12.5);
  assert.equal(r[1].referencia, 1248.6);
});

test('tabela: aba que não é orçamento (memória de cálculo) não gera itens', () => {
  assert.equal(itensDeTabela([['MEMÓRIA DE CÁLCULO'], ['ITEM:', '1.1'], ['Quantidade', 'Quantidade', 1, 'Unidade']]).length, 0);
});

test('atas: os formatos das plataformas trazem empresa, CNPJ, situação e motivo', () => {
  const portal = lerAta([
    '17/12/2024 - 17:29:08 Sistema O fornecedor KANIA COMERCIO DE PRODUTOS HOSPITALARES LTDA foi inabilitado para o item 0024',
    'pelo pregoeiro.',
    '17/12/2024 - 17:29:08 Sistema Motivo: Não atendeu as exigências do edital, item 8.24.6',
    '17/12/2024 - 17:29:08 KANIA COMERCIO DE 41.836.567/0001-80 Item 0024 - Macarrão',
  ]);
  assert.equal(portal[0].tipo, 'inabilitada');
  assert.match(portal[0].motivo, /exig[eê]ncias do edital/);
  const digifred = lerAta(['DESCLASSIFICADOS', 'Razão Social Num Documento Oferta Inicial Oferta Final Dif.(%) ME',
    'VL - LOJA DE VARIEDADES 155 35.569.716/0001-99 391,00 111,43 Sim', 'INABILITADOS', 'MOVIMENTOS DO LOTE',
    '20/10/2026 07:58:50 DESCLASSIFICAÇÃO DE PARTICIPANTE PREGOEIRO', 'VL - LOJA DE VARIEDADES desclassificado. Motivo: A ficha técnica informa garantia de 3 meses.']);
  assert.equal(digifred[0].cnpj, '35569716000199');
  assert.match(digifred[0].motivo, /garantia/);
  const licitar = lerAta(['Fornecedor JL SOLUCOES EM ARQUITETURA E ENERGIA LTDA, CNPJ 52.555.529/0001-75 teve a proposta',
    'desclassificada, melhor lance: R$ 9.000,0000. Motivo: Considerando o item 1.2 do Edital', '27/11/2026 às 15:47:54 Outra coisa']);
  assert.equal(licitar[0].cnpj, '52555529000175');
  assert.match(licitar[0].motivo, /^Considerando/);
  assert.equal(lerAta(['Propostas cadastradas com valor acima do estimado serão desclassificadas ?']).length, 0);
});

test('motivo → serviço sugerido', () => {
  const c = (m, objeto = 'aquisição de material') => classificar({ tipo: 'desclassificada', motivo: m, objeto }).servico;
  assert.equal(c('Não comprovou acervo profissional nem operacional'), 'habilitacao');
  assert.equal(c('A ficha técnica apresentada informa garantia de 3 meses'), 'edital');
  assert.equal(c('preço manifestamente inexequível'), 'propostas');
  assert.equal(c('proposta superior ao valor estimado', 'obra de reforma da escola'), 'engenharia');
  assert.equal(c('Em razão da Inércia da Licitante'), 'sessoes');
  assert.equal(c(''), 'geral');
  assert.equal(classificar({ tipo: 'vencedor' }).servico, 'readequada');
});

test('setor pelo objeto (compra × contratação)', () => {
  assert.equal(setorDe('Aquisição de veículos para a Secretaria Municipal de Saúde'), 'veiculos');
  assert.equal(setorDe('[LICITANET] - CONTRATAÇÃO DE EMPRESA PARA EXECUÇÃO DE OBRAS E SERVIÇOS COMUNS DE ENGENHARIA, COM FORNECIMENTO DE MATERIAL'), 'obras');
  assert.equal(setorDe('Prestação de serviço de limpeza predial com fornecimento de materiais e equipamentos'), 'servicos');
  assert.equal(setorDe('RP - AQUISIÇÃO DE CORRELATOS (FIOS)'), 'material');
  assert.equal(setorDe('Credenciamento de interessados em fornecer refeições prontas.'), 'alimentacao');
  assert.equal(setorDe('Aquisição de notebooks para as escolas'), 'ti');
});

test('telefone: celular antigo de 8 dígitos ganha o 9; fixo é separado', () => {
  assert.deepEqual(normalizarTelefone('2190219579'), { numero: '21990219579', tipo: 'celular', corrigido: true });
  assert.equal(normalizarTelefone('4834341010').tipo, 'fixo');
  assert.equal(normalizarTelefone('000000000000'), null);
});

test('qualidade da prévia: capa/valor global não conta como planilha', () => {
  assert.equal(qualidadePrevia([{ quantidade: 1, referencia: 100 }], 100).qualidade, 'resumo');
  const itens = Array.from({ length: 10 }, () => ({ quantidade: 1, referencia: 10 }));
  assert.equal(qualidadePrevia(itens, 100).qualidade, 'boa');
  assert.equal(qualidadePrevia(itens, 200).qualidade, 'ruim');
  assert.equal(qualidadePrevia(itens, 100, { resumo: true }).qualidade, 'resumo');
});

test('preço de produtos: markup divisor, preço mínimo e prejuízo na referência', () => {
  const c = calcular({ config: { regime: 'simples', simples: 10, administrativas: 5, prazoDias: 30, taxaMes: 1.5, margem: 15, freteTipo: 'percentual', frete: 3 },
    itens: [{ descricao: 'Papel', quantidade: 100, custo: 20, ipi: 0, frete: null, margem: null, referencia: 31 },
      { descricao: 'Caneta', quantidade: 500, custo: 1, ipi: 0, frete: null, margem: null, referencia: 1.1 }] });
  assert.deepEqual([c.itens[0].preco, c.itens[0].precoMinimo], [30.07, 24.67]); // (20 + 3%) ÷ (1 − 31,5%) e ÷ (1 − 16,5%)
  assert.equal(c.itens[1].situacao, 'prejuizo');
  const lp = calcular({ config: { regime: 'presumido', pis: 0.65, cofins: 3, irpj: 1.2, csll: 1.08, icms: 18, margem: 10, frete: 0 }, itens: [{ descricao: 'X', quantidade: 1, custo: 100, ipi: 10, frete: null, margem: null }] });
  assert.equal(lp.percentuais.impostos, 23.93);
  assert.equal(lp.itens[0].base, 110); // IPI entra no custo
});

test('itens colados do Excel (com cabeçalho e números brasileiros)', () => {
  const r = itensDeTexto('Descrição\tUnidade\tQuantidade\tCusto\tReferência\nPapel A4\tresma\t1.200\t21,50\tR$ 32,00');
  assert.deepEqual([r[0].descricao, r[0].quantidade, r[0].custo, r[0].referencia], ['Papel A4', 1200, 21.5, 32]);
});

test('atas: lance e posição da desclassificada na disputa (Digifred com coluna Dif.% e Portal de Compras)', () => {
  const digifred = lerAta(['LOTE 1 - ADJUDICADO', 'Item: 1 Unidade: UNIDADE Marca: Obra', 'CLASSIFICAÇÃO', 'Razão Social Num Documento Oferta Inicial Oferta Final Dif.(%) ME',
    '1 MOISES S DA SILVA FILHO 012 34.182.464/0001-88 1.153.359,33 1.153.359,33 Sim', 'DESCLASSIFICADOS', 'Razão Social Num Documento Oferta Inicial Oferta Final Dif.(%) ME',
    'INABILITADOS', 'Razão Social Num Documento Oferta Inicial Oferta Final Dif.(%) ME',
    'D&N ENGENHARIA LTDA 852 15.151.287/0001-28 742.020,14 742.020,14 Não',
    'LIDER CONSERVACAO E SERVICOS 711 47.684.608/0001-46 950.000,00 950.000,00 28,03 Sim', 'MOVIMENTOS DO LOTE']);
  const dn = digifred.find((e) => e.cnpj === '15151287000128');
  assert.deepEqual([dn.lance, dn.posicao, dn.participantes, dn.menorOutro], [742020.14, 1, 3, 950000]);
  assert.equal(digifred.find((e) => e.cnpj === '47684608000146').lance, 950000); // 28,03 é a diferença em %, não o lance
  const licitar = lerAta(['Fornecedor JL SOLUCOES LTDA, CNPJ 52.555.529/0001-75 teve a proposta', 'desclassificada, melhor lance: R$ 9.000,0000. Motivo: Considerando o item 1.2']);
  assert.equal(licitar[0].lance, 9000);
});

test('cadastro da Receita: só matriz ativa, com e-mail, aberta há mais de 1 ano, no ramo certo', async () => {
  const { filtrarEstabelecimento, segmentoDe, ramoDe } = await import('../lib/cadastro.js');
  const linha = (o = {}) => { const f = Array(30).fill(''); Object.assign(f, { 0: '12345678', 1: '0001', 2: '90', 3: '1', 4: 'CONSTRUTORA X', 5: '02', 10: '20150301', 11: '4120400', 19: 'PA', 20: '0427', 21: '91', 22: '988887777', 27: 'obras@construtorax.com.br' }, o); return f; };
  const r = filtrarEstabelecimento(linha(), '20251205');
  assert.deepEqual([r.cnpj, r.segmento, r.uf, r.telefone, r.email], ['12345678000190', 'obras', 'PA', '91988887777', 'obras@construtorax.com.br']);
  assert.equal(filtrarEstabelecimento(linha({ 3: '2' }), '20251205'), null, 'filial');
  assert.equal(filtrarEstabelecimento(linha({ 5: '08' }), '20251205'), null, 'baixada');
  assert.equal(filtrarEstabelecimento(linha({ 27: '' }), '20251205'), null, 'sem e-mail');
  assert.equal(filtrarEstabelecimento(linha({ 27: 'fiscal@contabilidadeabc.com.br' }), '20251205'), null, 'e-mail do contador');
  assert.equal(filtrarEstabelecimento(linha({ 10: '20260601' }), '20251205'), null, 'aberta há menos de 1 ano');
  assert.equal(filtrarEstabelecimento(linha({ 11: '9602501' }), '20251205'), null, 'cabeleireiro não é ramo escolhido');
  assert.equal(segmentoDe('4744001'), 'material');
  assert.equal(segmentoDe('8121400'), 'servicos');
  assert.equal(segmentoDe('4761003'), 'comercio');
  assert.equal(ramoDe('4321500').rotulo, 'instalações elétricas');
  assert.equal(ramoDe('4120400').rotulo, 'construção e reformas');
});

test('vencedor: proposta readequada já publicada no PNCP depois do resultado (ou contrato)', async () => {
  const { propostaPublicada } = await import('../lib/prospeccao.js');
  const t = (titulo, data = '2026-12-01', tipo = 'Outros Documentos') => [{ titulo, data, tipo, url: 'u' }];
  for (const x of ['Cronograma_da_proposta_vencedora', 'Detalhamento_do_BDI_da_proposta_vencedora', 'PARECER_TCNICO_DA_PROPOSTA_AJUSTADA', 'Planilha readequada.pdf', '3_contrato_n_12__sao_jose.pdf'])
    assert.equal(propostaPublicada(t(x), '2026-11-20').enviada, true, x);
  for (const x of ['TR_TERMO_REFERENCIA_ajustado', 'propostas_(orcamento_e_preco)', 'Proposta', 'Minuta do contrato', 'contrato social da empresa'])
    assert.equal(propostaPublicada(t(x), '2026-11-20').enviada, false, x);
  assert.equal(propostaPublicada(t('Planilha readequada.pdf', '2026-10-01'), '2026-11-20').enviada, false, 'publicada antes do resultado');
});

test('perdeu por não enviar a planilha / proposta ajustada (e não por preço ou documento)', async () => {
  const { semPlanilha, classificar } = await import('../lib/prospeccao.js');
  for (const m of ['Desclassificada por não enviar a proposta readequada no prazo estabelecido.', 'A empresa não apresentou a planilha de composição de custos dentro do prazo.',
    'Deixou de anexar a proposta ajustada ao valor do lance.', 'Proposta ajustada não foi enviada no prazo concedido pelo pregoeiro.', 'Inércia da licitante em encaminhar a proposta final.',
    'Não enviou a proposta no prazo estabelecido após convocação no sistema.', 'Recusada: não anexou o cronograma físico-financeiro.'])
    assert.equal(semPlanilha(m), true, m);
  for (const m of ['Preço acima do valor estimado.', 'Planilha com valores unitários superiores ao orçamento.', 'Não enviou os documentos de habilitação no prazo.',
    'Proposta inexequível conforme planilha apresentada.', 'Não enviou a proposta técnica.', 'Erro na composição do BDI apresentado.'])
    assert.equal(semPlanilha(m), false, m);
  assert.deepEqual(classificar({ tipo: 'desclassificada', motivo: 'Não apresentou a planilha readequada', objeto: 'Reforma da escola' }), { categoria: 'planilha', servico: 'engenharia' });
  assert.deepEqual(classificar({ tipo: 'inabilitada', motivo: 'Não enviou a proposta ajustada', objeto: 'Aquisição de material de limpeza' }), { categoria: 'planilha', servico: 'propostas' });
});
