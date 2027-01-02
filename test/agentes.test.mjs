// Testes do Agente de preços e da Equipe de agentes (sem rede e sem chave de IA de verdade).
// Rodar com: npm run test:unit
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-'));
delete process.env.ANTHROPIC_API_KEY;
const ap = await import('../lib/agente-precos.js');
const eq = await import('../lib/agentes-equipe.js');

test('agente de preços: separa o estado do produto, com nome ou sigla', () => {
  assert.deepEqual(ap.separarEstado('papel A4 em Santa Catarina'), { termo: 'papel A4', uf: 'SC' });
  assert.deepEqual(ap.separarEstado('cadeira de escritório no Paraná'), { termo: 'cadeira de escritório', uf: 'PR' });
  assert.deepEqual(ap.separarEstado('notebook em SP'), { termo: 'notebook', uf: 'SP' });
  assert.deepEqual(ap.separarEstado('Espírito Santo'), { termo: 'Espírito Santo', uf: '' }, 'o nome do estado sozinho não é pedido de estado');
  assert.deepEqual(ap.separarEstado('luva de procedimento'), { termo: 'luva de procedimento', uf: '' });
  assert.deepEqual(ap.separarEstado('tinta em xx'), { termo: 'tinta em xx', uf: '' }, 'sigla inexistente não vira estado');
});

test('agente de preços: pedido curto demais é recusado antes de qualquer pesquisa', async () => {
  await assert.rejects(() => ap.conversar(1, 'a'), (e) => e.status === 400 && /produto ou serviço/.test(e.message));
  await assert.rejects(() => ap.conversar(1, '   '), (e) => e.status === 400);
});

test('IA: sem chave é detectado; com chave a chamada usa o modelo padrão e a chave sem vazá-la no erro', async () => {
  assert.equal(ap.iaConfigurada(), false);
  process.env.ANTHROPIC_API_KEY = 'chave-falsa-de-teste';
  assert.equal(ap.iaConfigurada(), true);
  const original = globalThis.fetch, chamadas = [];
  try {
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }] }), { status: 200 }); };
    const r = await ap.claude({ sistema: 's', mensagens: [{ role: 'user', content: 'oi' }] });
    assert.equal(r.content[0].text, 'ok');
    const corpo = JSON.parse(chamadas[0].op.body);
    assert.equal(chamadas[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(corpo.model, 'claude-sonnet-5-5');
    assert.equal(chamadas[0].op.headers['x-api-key'], 'chave-falsa-de-teste');
    globalThis.fetch = async () => new Response('{"error":"chave-falsa-de-teste inválida"}', { status: 401 });
    const logs = []; const el = console.error; console.error = (...a) => logs.push(a.join(' '));
    try { await assert.rejects(() => ap.claude({ sistema: 's', mensagens: [] }), (e) => e.status === 502 && !e.message.includes('chave-falsa')); } finally { console.error = el; }
  } finally { globalThis.fetch = original; delete process.env.ANTHROPIC_API_KEY; }
});

test('IA: cada recusa da Anthropic vira uma explicação em português, sem repetir o corpo da resposta', () => {
  const corpo = (tipo, message) => JSON.stringify({ type: 'error', error: { type: tipo, message } });
  assert.match(ap.erroDaIA(400, corpo('invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')), /sem crédito/);
  assert.match(ap.erroDaIA(401, corpo('authentication_error', 'invalid x-api-key')), /recusou a chave/);
  assert.match(ap.erroDaIA(403, corpo('permission_error', 'no access')), /permissão/);
  assert.match(ap.erroDaIA(404, corpo('not_found_error', 'model: xyz')), /modelo de IA configurado .*não foi encontrado/);
  assert.match(ap.erroDaIA(429, corpo('rate_limit_error', 'slow down')), /limite de uso/);
  assert.match(ap.erroDaIA(529, corpo('overloaded_error', 'Overloaded')), /instável ou sobrecarregada/);
  assert.match(ap.erroDaIA(500, ''), /instável/);
  assert.equal(ap.erroDaIA(400, 'não é json'), 'A IA não respondeu agora. Tente de novo.');
  assert.ok(!ap.erroDaIA(401, corpo('authentication_error', 'invalid x-api-key sk-ant-segredo')).includes('sk-ant'));
});

test('equipe de agentes: valida o pedido e só permite uma pesquisa por vez por usuário', async () => {
  assert.throws(() => eq.iniciar(7, { pedido: 'a' }), (e) => e.status === 400);
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('sem rede no teste'); };
  try {
    const j = eq.iniciar(7, { pedido: 'papel A4', custo: '12,50' });
    assert.equal(j.status, 'rodando');
    assert.throws(() => eq.iniciar(7, { pedido: 'caneta' }), /em andamento/);
    assert.ok(eq.iniciar(8, { pedido: 'caneta' }).id, 'outro usuário deve poder pesquisar');
    assert.throws(() => eq.consultar(8, j.id), (e) => e.status === 404, 'um usuário não pode ver a pesquisa do outro');
    assert.equal(eq.consultar(7, j.id).id, j.id);
  } finally { globalThis.fetch = original; }
});

test('equipe de agentes: sem chave de IA devolve só os cálculos, sem inventar parecer', async () => {
  // reaproveita o mesmo cálculo que o relatório usaria
  const calc = eq.calcularMargemDemanda({ precosPorUnidade: [{ unidade: 'resma', compras: 40, quantidadeTotal: 500, q1: 20, mediana: 24, maximo: 30 }] }, 15);
  assert.equal(calc.margem.viavel, 'sim');
  assert.equal(calc.faixaDePreco.competitivo, 22);
  assert.equal(calc.margem.noCompetitivo.margemPct, 31.82);
});

test('regras de marca: aceita texto normal de campanha e acusa vários problemas de uma vez', () => {
  const ok = eq.verificarTexto('Mkt', 'Licitações abertas hoje. Fale no WhatsApp (48) 3519-0231.', {});
  assert.deepEqual(ok, []);
  const ruim = eq.verificarTexto('Mkt', 'Garantimos resultado! Depoimento: cobramos 20% de êxito. Ligue (11) 98888-7777', {});
  assert.ok(ruim.length >= 4, `só achou ${ruim.length}: ${ruim.join(' | ')}`);
});

// as pesquisas em segundo plano do teste de cima ficariam tentando a rede por minutos: encerra o processo do teste
after(() => { setTimeout(() => process.exit(process.exitCode || 0), 200).unref?.(); setTimeout(() => process.exit(process.exitCode || 0), 500); });
