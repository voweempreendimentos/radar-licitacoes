// Indexação de itens (PNCP simulado) e envio de avisos por e-mail/WhatsApp (provedores simulados) — sem rede.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-'));
process.env.ITENS_FOLGA_MB = '0';
const { db } = await import('../lib/db.js');
const itens = await import('../lib/itens.js');
const pncp = await import('../lib/pncp.js');
const nt = await import('../lib/notificar.js');

const resposta = (corpo, status = 200) => new Response(corpo == null ? null : JSON.stringify(corpo), { status });
const comFetch = async (fn, falso) => { const o = globalThis.fetch, chamadas = []; globalThis.fetch = async (u, op) => { chamadas.push({ u: String(u), op }); return falso(String(u), op); }; try { return await fn(chamadas); } finally { globalThis.fetch = o; } };

function semear(n) {
  const ins = db.prepare('INSERT INTO licitacoes (id, uf, municipio, objeto, orgao, publicacao, encerramento, valor, dados) VALUES (?,?,?,?,?,?,?,?,?)');
  for (let k = 1; k <= n; k++) ins.run(`L${k}`, 'SC', 'Araranguá', `Objeto ${k}`, 'Prefeitura', `2026-12-0${k}`, '2099-01-01T00:00:00', null, JSON.stringify({ id: `L${k}`, orgaoCnpj: '83000000000100', ano: 2026, sequencial: k }));
}

test('indexação de itens: baixa, guarda, busca por palavra e soma o valor da licitação; falha é marcada e não trava a fila', async () => {
  semear(3);
  await comFetch(async () => {
    await itens.indexar({ concorrencia: 2 });
  }, (u) => {
    if (/compras\/2026\/1\/itens/.test(u)) return resposta([
      { numeroItem: 1, descricao: 'Papel sulfite A4 75g', quantidade: 100, unidadeMedida: 'Resma', valorUnitarioEstimado: 25, valorTotal: 2500 },
      { numeroItem: 2, descricao: 'Caneta esferográfica azul', quantidade: 500, unidadeMedida: 'Unidade', valorUnitarioEstimado: 1.5, valorTotal: 750 },
      { numeroItem: 3, descricao: 'Item sigiloso', quantidade: 1, orcamentoSigiloso: true, valorTotal: 99999 }]);
    if (/compras\/2026\/2\/itens/.test(u)) return resposta(null, 204);
    return resposta({ erro: 'quebrou' }, 500); // licitação 3 falha
  });
  const p = itens.progresso();
  assert.equal(p.licitacoes, 3); assert.equal(p.itens, 3); assert.equal(p.comItens, 2, 'a licitação sem itens (204) também conta como feita');
  assert.equal(itens.estado.falhas, 1);
  assert.equal(db.prepare("SELECT quantidade FROM itens_status WHERE licitacao_id = 'L3'").get().quantidade, -1, 'falha marcada para tentar depois');
  assert.equal(db.prepare("SELECT valor FROM licitacoes WHERE id = 'L1'").get().valor, 3250, 'soma dos itens com valor, sem o sigiloso');
  assert.equal(JSON.parse(db.prepare("SELECT dados FROM licitacoes WHERE id = 'L1'").get().dados).valor, 3250);
  assert.equal(db.prepare("SELECT valor FROM licitacoes WHERE id = 'L2'").get().valor, null);
  assert.equal(db.prepare("SELECT valor_unitario v FROM itens WHERE numero = 3").get().v, null, 'orçamento sigiloso não guarda valor');
  const achou = db.prepare("SELECT i.numero FROM itens i WHERE i.rowid IN (SELECT rowid FROM itens_fts WHERE itens_fts MATCH 'sulfite')").all();
  assert.deepEqual(achou.map((x) => x.numero), [1], 'a busca por palavra do item deve achar');
  assert.deepEqual(itens.itensDe('L1', [2, 1]).map((i) => [i.numero, i.unidade, i.valorUnitario]), [[1, 'Resma', 25], [2, 'Unidade', 1.5]]);
  assert.deepEqual(itens.itensDe('L1', []), []);
  assert.equal(p.percentual, 67);
});

test('indexação de itens: não roda duas vezes ao mesmo tempo, respeita o limite e pausa sem espaço em disco', async () => {
  semear(0);
  db.prepare('DELETE FROM itens_status').run(); db.prepare('DELETE FROM itens').run();
  let chamadas = 0;
  await comFetch(async () => {
    const a = itens.indexar({ limite: 2 }), b = itens.indexar({ limite: 2 }); // a segunda é ignorada
    await Promise.all([a, b]);
  }, () => { chamadas++; return resposta([]); });
  assert.equal(chamadas, 2, 'limite de 2 licitações por rodada');
  assert.equal(itens.estado.rodando, false);
  // licitações encerradas/removidas levam os itens junto
  db.prepare("DELETE FROM licitacoes WHERE id = 'L1'").run(); itens.limpar();
  assert.equal(db.prepare("SELECT COUNT(*) n FROM itens_status WHERE licitacao_id = 'L1'").get().n, 0);
});

test('PNCP: guarda resposta em cache, tenta de novo depois de erro e devolve lista vazia em 204', async () => {
  let n = 0;
  await comFetch(async (chamadas) => {
    const a = await pncp.itens('11111111000111', 2099, 7, { retries: 2 });
    const b = await pncp.itens('11111111000111', 2099, 7, { retries: 2 });
    assert.deepEqual(a, [{ numeroItem: 1 }]); assert.deepEqual(b, a);
    assert.equal(chamadas.length, 2, 'uma falha + uma resposta; a segunda leitura vem do cache');
    assert.deepEqual(await pncp.itens('22222222000122', 2099, 8), []);
    assert.match(chamadas[0].u, /\/orgaos\/11111111000111\/compras\/2099\/7\/itens\?pagina=1&tamanhoPagina=500/);
  }, () => (++n === 1 ? resposta({ e: 1 }, 503) : n === 2 ? resposta([{ numeroItem: 1 }]) : resposta(null, 204)));
});

test('e-mail: escolhe o provedor pelas variáveis e monta o pedido certo (Brevo e Resend)', async () => {
  for (const k of ['BREVO_API_KEY', 'RESEND_API_KEY', 'SMTP_HOST']) delete process.env[k];
  assert.equal(nt.provedorEmail(), ''); assert.equal(nt.emailConfigurado(), false);
  await assert.rejects(() => nt.enviarEmail('a@b.com', 'x', '<p>y</p>'), /não configurado/);
  process.env.EMAIL_FROM = 'GovImport <contato@govimport.com.br>';
  process.env.BREVO_API_KEY = 'chave-brevo'; assert.equal(nt.provedorEmail(), 'brevo');
  await comFetch(async (c) => {
    const r = await nt.enviarEmail('cliente@x.com', 'Assunto', '<p>oi</p>', { replyTo: 'Gabriel <g@x.com>', inReplyTo: '<abc@x>', references: ['<a@x>', '<b@x>'] });
    assert.equal(r.messageId, '<id1@brevo>');
    const corpo = JSON.parse(c[0].op.body);
    assert.equal(c[0].u, 'https://api.brevo.com/v3/smtp/email'); assert.equal(c[0].op.headers['api-key'], 'chave-brevo');
    assert.deepEqual(corpo.sender, { name: 'GovImport', email: 'contato@govimport.com.br' });
    assert.deepEqual(corpo.to, [{ email: 'cliente@x.com' }]); assert.deepEqual(corpo.replyTo, { name: 'Gabriel', email: 'g@x.com' });
    assert.deepEqual(corpo.headers, { 'In-Reply-To': '<abc@x>', References: '<a@x> <b@x>' });
  }, () => resposta({ messageId: '<id1@brevo>' }, 201));
  await comFetch(async () => { await assert.rejects(() => nt.enviarEmail('c@x.com', 's', 'h'), /Sender not valid.*HTTP 400/); }, () => resposta({ code: 'invalid_parameter', message: 'Sender not valid' }, 400));
  delete process.env.BREVO_API_KEY; process.env.RESEND_API_KEY = 'chave-resend'; assert.equal(nt.provedorEmail(), 'resend');
  await comFetch(async (c) => {
    const r = await nt.enviarEmail('cliente@x.com', 'Assunto', '<p>oi</p>', { replyTo: 'g@x.com' });
    assert.equal(r.messageId, '<re_123@resend.dev>');
    assert.equal(c[0].u, 'https://api.resend.com/emails'); assert.equal(c[0].op.headers.authorization, 'Bearer chave-resend');
    const corpo = JSON.parse(c[0].op.body); assert.equal(corpo.from, 'GovImport <contato@govimport.com.br>'); assert.equal(corpo.reply_to, 'g@x.com');
  }, () => resposta({ id: 're_123' }));
  delete process.env.RESEND_API_KEY;
  assert.deepEqual(await nt.verificarEmail(), { ok: false, erro: 'Envio de e-mail não configurado' });
});

test('WhatsApp (CallMeBot e oficial): monta o pedido, trata recusa e exige configuração', async () => {
  await comFetch(async (c) => {
    await nt.enviarWhatsApp('+5548999998888', 'KEY', 'Olá *mundo* & cia');
    const u = new URL(c[0].u); assert.equal(u.host, 'api.callmebot.com');
    assert.equal(u.searchParams.get('phone'), '+5548999998888'); assert.equal(u.searchParams.get('apikey'), 'KEY'); assert.equal(u.searchParams.get('text'), 'Olá *mundo* & cia');
  }, () => new Response('Message queued', { status: 200 }));
  await comFetch(async () => { await assert.rejects(() => nt.enviarWhatsApp('+55', 'K', 't'), /CallMeBot: ERROR: apikey is invalid/); }, () => new Response('<b>ERROR: apikey is invalid</b>', { status: 200 }));
  delete process.env.WHATSAPP_TOKEN; assert.equal(nt.whatsappOficialConfigurado(), false);
  await assert.rejects(() => nt.enviarWhatsAppOficial('48999998888', 'oi'), /não configurado/);
  Object.assign(process.env, { WHATSAPP_TOKEN: 'tk', WHATSAPP_PHONE_ID: '123' });
  await comFetch(async (c) => {
    assert.equal(await nt.enviarWhatsAppOficial('(48) 99999-8888', 'Olá'), 'wamid.1');
    assert.match(c[0].u, /graph\.facebook\.com\/v21\.0\/123\/messages$/);
    const corpo = JSON.parse(c[0].op.body); assert.equal(corpo.to, '5548999998888'); assert.equal(corpo.type, 'text');
    await nt.enviarWhatsAppOficial('5548999998888', 'Olá'); assert.equal(JSON.parse(c[1].op.body).to, '5548999998888', 'não duplica o 55');
  }, () => resposta({ messages: [{ id: 'wamid.1' }] }));
  await comFetch(async () => { await assert.rejects(() => nt.enviarWhatsAppOficial('48999998888', 'x'), /WhatsApp: template not approved/); }, () => resposta({ error: { message: 'template not approved' } }, 400));
  process.env.WHATSAPP_TEMPLATE = 'aviso_radar';
  await comFetch(async (c) => { await nt.enviarWhatsAppOficial('48999998888', 'x', { nome: 'Ana', total: 4, link: 'https://x' }); const corpo = JSON.parse(c[0].op.body); assert.equal(corpo.type, 'template'); assert.equal(corpo.template.name, 'aviso_radar'); }, () => resposta({ messages: [{ id: 'w2' }] }));
  delete process.env.WHATSAPP_TEMPLATE;
});

test('textos dos avisos: escapam HTML, limitam a lista e incluem o link de gerenciamento', () => {
  const novo = (k) => ({ titulo: `Pregão ${k} <script>`, modalidade: 'Pregão', orgao: 'Prefeitura & Cia', municipio: 'Araranguá', uf: 'SC', objeto: `Compra de "papel" ${'x'.repeat(200)}`, valor: 1234.5, encerramentoPropostas: '2099-01-01T10:00:00', linkPncp: 'https://pncp.gov.br/app/editais/1' });
  const lista = Array.from({ length: 60 }, (_, k) => novo(k));
  const h = nt.htmlAlerta('papel em SC', lista, 'https://radar.exemplo');
  assert.ok(!h.includes('<script>') && h.includes('&lt;script&gt;') && h.includes('Prefeitura &amp; Cia'));
  assert.ok(h.includes('… e mais 10.') && h.includes('https://radar.exemplo/#alertas'));
  assert.equal((h.match(/Ver edital no PNCP/g) || []).length, 50);
  const w = nt.textoWhatsApp('papel em SC', lista, 'https://radar.exemplo');
  assert.ok(w.startsWith('*Radar Licitações* — 60 nova(s) para papel em SC')); assert.equal((w.match(/^• /gm) || []).length, 5); assert.ok(w.includes('…e mais 55: https://radar.exemplo/#alertas') && w.includes('R$'));
  assert.ok(nt.textoWhatsApp('x', [{ ...novo(1), valor: null }], 'b').includes('Valor não informado'));
  const d = nt.htmlDesertas('cadeira', [{ situacao: 'Deserto', descricao: 'Cadeira <b>', orgao: 'Órgão', municipio: 'Santos', uf: 'SP', quantidade: 3, unidade: 'Un', valor_total: 900, link: 'https://l' }], 'https://radar.exemplo');
  assert.ok(d.includes('Cadeira &lt;b&gt;') && d.includes('Deserto') && d.includes('Ver no PNCP'));
  assert.ok(nt.textoWhatsAppDesertas('cadeira', [{ situacao: 'Deserto', descricao: 'Cadeira', orgao: 'O', municipio: 'Santos', uf: 'SP', valor_total: 900 }], 'b').includes('1 item(ns) sem vencedor'));
  const rad = nt.htmlRadar('*Radar* de hoje <x>\nVeja https://pncp.gov.br/a?b=1&c=2', 'https://radar.exemplo');
  assert.ok(rad.includes('<b>Radar</b>') && rad.includes('&lt;x&gt;') && rad.includes('<br>') && rad.includes('<a href="https://pncp.gov.br/a?b=1&amp;c=2">') && rad.includes('Ver todas as licitações abertas'));
});
