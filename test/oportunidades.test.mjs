// Oportunidades: licitações abertas + preço pago antes + preço sugerido e custo máximo — base sintética, sem rede.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-'));
process.env.HISTORICO_FOLGA_MB = '0';
const { db } = await import('../lib/db.js');
const hist = await import('../lib/historico.js');
const op = await import('../lib/oportunidades.js');

const futuro = (dias) => new Date(Date.now() - 3 * 3600_000 + dias * 86400_000).toISOString().slice(0, 16);
function licitacao(id, { objeto, uf = 'SC', modalidadeId = '8', dias = 3, valor = 1000 }) {
  const dados = { id, objeto, orgao: 'PREFEITURA TESTE', municipio: 'Araranguá', uf, modalidade: modalidadeId === '8' ? 'Dispensa' : 'Pregão', modalidadeId, valor, encerramentoPropostas: futuro(dias), linkPncp: `https://pncp.gov.br/${id}` };
  const r = db.prepare('INSERT INTO licitacoes (id, uf, ibge, municipio, modalidade_id, objeto, orgao, publicacao, encerramento, valor, dados) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, uf, '4201406', 'Araranguá', modalidadeId, objeto, 'PREFEITURA TESTE', futuro(-1), futuro(dias), valor, JSON.stringify(dados));
  db.prepare('INSERT INTO licitacoes_fts (rowid, objeto, orgao, municipio) VALUES (?,?,?,?)').run(Number(r.lastInsertRowid), objeto, 'PREFEITURA TESTE', 'Araranguá');
}
function item(id, numero, descricao, quantidade, valorUnitario, unidade = 'Unidade') {
  const r = db.prepare('INSERT INTO itens (licitacao_id, numero, descricao, quantidade, unidade, valor_unitario) VALUES (?,?,?,?,?,?)').run(id, numero, descricao, quantidade, unidade, valorUnitario);
  db.prepare('INSERT INTO itens_fts (rowid, descricao) VALUES (?, ?)').run(Number(r.lastInsertRowid), descricao);
}
function pago(n, descricao, homologado, estimado, extra = {}) {
  hist.guardarPreco({ lid: `H${n}`, numero: 1, fornecedorDoc: `0000000000${n % 3}`, descricao, unidade: 'UN', unidadeOriginal: 'UN', quantidade: 5, valorEstimado: estimado, valorHomologado: homologado, valorTotal: homologado * 5,
    fornecedor: `EMPRESA ${n % 3}`, porte: 'ME', orgao: 'ORGAO', orgaoCnpj: '1', uf: 'SC', municipio: 'Criciúma', esfera: 'Municipal', modalidade: 'Dispensa', linkPncp: '', data: new Date().toISOString().slice(0, 10), ...extra });
}

// preços pagos antes: 380, 400, 410, 420, 450, 500 (mediana 415, 1º quartil 402,5)
[380, 400, 410, 420, 450, 500].forEach((v, k) => pago(k, 'Cadeira de escritório giratória com braços', v, 520));

licitacao('A-1', { objeto: 'Aquisição de cadeiras de escritório', dias: 2 }); item('A-1', 1, 'Cadeira de escritório giratória com braços, estofada', 10, 600);
licitacao('B-1', { objeto: 'Compra de cadeira giratória', dias: 5 }); item('B-1', 1, 'Cadeira de escritório giratória', 4, 350);
licitacao('C-1', { objeto: 'Cadeira especial diferente', dias: 1 }); item('C-1', 1, 'Cadeira hexagonal de ressonância quântica', 2, 900);
licitacao('D-1', { objeto: 'Pregão de cadeiras', modalidadeId: '6', dias: 4 }); item('D-1', 1, 'Cadeira de escritório giratória', 20, 700);
licitacao('E-1', { objeto: 'Cadeiras para o fórum', uf: 'RS', dias: 6 }); item('E-1', 1, 'Cadeira de escritório giratória', 3, 650);

test('termo do item: poucas palavras-chave, sem prefixo de catálogo, números e palavras vazias', () => {
  assert.equal(op.termoDoItem('CATMAT 123456 - Cadeira de escritório giratória, com braços'), 'cadeira escritorio giratoria');
  assert.equal(op.termoDoItem('Papel sulfite A4 75g, caixa com 10 resmas', 2), 'papel sulfite');
  assert.equal(op.termoDoItem('   '), '');
});

test('preço sugerido: competitivo entre o 1º quartil e a mediana, sem passar do estimado', () => {
  const ref = { q1: 400, mediana: 420 };
  assert.deepEqual(op.precoSugerido(ref, 600), { preco: 410, agressivo: 400, limitadoPeloEstimado: false, mercadoAcimaDoEstimado: false });
  const apertado = op.precoSugerido(ref, 350);
  assert.equal(apertado.preco, 350); assert.equal(apertado.limitadoPeloEstimado, true); assert.equal(apertado.mercadoAcimaDoEstimado, true);
  assert.equal(op.precoSugerido(ref, null).preco, 410, 'sem estimado (sigiloso) usa o competitivo');
});

test('sem dizer o que vende, devolve sugestões em vez de lista', () => {
  const r = op.listar(1, { q: '' });
  assert.equal(r.precisa, 'q'); assert.deepEqual(r.itens, []);
});

test('lista só compra direta, com o que já foi pago, preço sugerido, custo máximo e sinal', () => {
  op._limparMemo();
  const r = op.listar(1, { q: 'cadeira', margem: 20 });
  const ids = r.itens.map((o) => o.id);
  assert.ok(ids.includes('A-1') && ids.includes('B-1') && ids.includes('C-1') && ids.includes('E-1'));
  assert.ok(!ids.includes('D-1'), 'pregão fica de fora quando o filtro é só compra direta');
  const por = Object.fromEntries(r.itens.map((o) => [o.id, o]));

  const a = por['A-1'], ia = a.itens[0];
  assert.equal(ia.pago.n, 6); assert.equal(ia.pago.mediana, 415); assert.equal(ia.pago.q1, 402.5);
  assert.equal(ia.sugerido.unit, 408.75); assert.equal(ia.sugerido.total, 4087.5);
  assert.equal(ia.sugerido.custoMaxUnit, 327); // 408,75 × 0,80
  assert.equal(a.totais.estimado, 6000); assert.equal(a.totais.sugerido, 4087.5); assert.equal(a.totais.custoMaximo, 3270); assert.equal(a.totais.margemPct, 20);
  assert.equal(a.sinal, 'boa'); assert.ok(a.folgaPct > 30 && a.folgaPct < 33);
  assert.equal(ia.pago.vencedores.length, 3); assert.ok(ia.pago.vencedores[0].compras >= 2);

  assert.equal(por['B-1'].sinal, 'apertada', 'estimado abaixo do que o mercado pagou'); assert.equal(por['B-1'].itens[0].sugerido.unit, 350);
  assert.equal(por['C-1'].sinal, 'sem-dados'); assert.equal(por['C-1'].totais, null); assert.equal(por['C-1'].itens[0].pago, null);
  assert.equal(por['E-1'].itens[0].pago.escopo, 'Brasil', 'sem base no RS: usa o Brasil');
  assert.equal(r.resumo.comHistorico, 3); assert.ok(r.resumo.boas >= 1);
});

test('filtros e ordenação: estado, todas as modalidades, prazo e folga; margem limitada', () => {
  const sc = op.listar(1, { q: 'cadeira', uf: 'sc' });
  assert.ok(sc.itens.every((o) => o.uf === 'SC')); assert.equal(sc.filtros.uf, 'SC');
  const todas = op.listar(1, { q: 'cadeira', direta: false });
  assert.ok(todas.itens.some((o) => o.id === 'D-1'));
  const prazo = op.listar(1, { q: 'cadeira', ordem: 'prazo' }).itens.map((o) => o.prazoDias);
  assert.deepEqual(prazo, [...prazo].sort((x, y) => x - y), 'mais perto de encerrar primeiro');
  const folga = op.listar(1, { q: 'cadeira', ordem: 'folga' }).itens;
  assert.deepEqual(folga.slice(0, 2).map((o) => o.id), ['E-1', 'A-1'], 'maior folga sobre o estimado primeiro (37% e 32%)');
  assert.equal(folga.at(-1).sinal === 'sem-dados' || folga.at(-1).sinal === 'apertada', true, 'os sem folga ficam no fim');
  assert.equal(op.listar(1, { q: 'cadeira', margem: 999 }).filtros.margem, 60);
  assert.equal(op.listar(1, { q: 'cadeira', margem: 'abc' }).filtros.margem, 20);
});

test('alertas do usuário viram sugestões', () => {
  db.prepare("INSERT INTO usuarios (id, nome, email, senha_hash) VALUES (1, 'T', 't@t.com', 'x')").run();
  db.prepare("INSERT INTO alertas (usuario_id, q) VALUES (1, 'cadeira de escritório'), (1, ''), (1, 'cadeira de escritório')").run();
  assert.deepEqual(op.sugestoes(1), ['cadeira de escritório']);
});

test('filtro de cidade: só as licitações do município (código IBGE), junto com o estado; código inválido é ignorado', () => {
  // Criciúma/SC, outra cidade do mesmo estado
  const id = 'F-1', dados = { id, objeto: 'Cadeiras para a escola', orgao: 'PREFEITURA CRICIUMA', municipio: 'Criciúma', uf: 'SC', modalidade: 'Dispensa', modalidadeId: '8', valor: 1000, encerramentoPropostas: futuro(3), linkPncp: '' };
  const r = db.prepare('INSERT INTO licitacoes (id, uf, ibge, municipio, modalidade_id, objeto, orgao, publicacao, encerramento, valor, dados) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, 'SC', '4204608', 'Criciúma', '8', dados.objeto, dados.orgao, futuro(-1), futuro(3), 1000, JSON.stringify(dados));
  db.prepare('INSERT INTO licitacoes_fts (rowid, objeto, orgao, municipio) VALUES (?,?,?,?)').run(Number(r.lastInsertRowid), dados.objeto, dados.orgao, 'Criciúma');
  item(id, 1, 'Cadeira de escritório giratória', 6, 480);

  const sc = op.listar(1, { q: 'cadeira', uf: 'SC' }).itens.map((o) => o.id);
  assert.ok(sc.includes('F-1') && sc.includes('A-1'), 'no estado todo aparecem as duas cidades');
  const crici = op.listar(1, { q: 'cadeira', uf: 'SC', ibge: '4204608' });
  assert.deepEqual(crici.itens.map((o) => o.id), ['F-1'], 'só Criciúma');
  assert.equal(crici.filtros.ibge, '4204608');
  const ararangua = op.listar(1, { q: 'cadeira', uf: 'SC', ibge: '4201406' }).itens.map((o) => o.id);
  assert.ok(ararangua.includes('A-1') && !ararangua.includes('F-1'));
  const invalido = op.listar(1, { q: 'cadeira', uf: 'SC', ibge: "4204608' OR 1=1" });
  assert.equal(invalido.filtros.ibge, '', 'código fora do formato é ignorado');
  assert.ok(invalido.itens.length >= 2);
});
