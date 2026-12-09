// Radar semanal automático dos clientes: a cada semana, no dia escolhido, monta o aviso só com as licitações NOVAS (não enviadas antes)
// e entrega por e-mail e/ou WhatsApp. WhatsApp automático só com a API oficial da Meta (WHATSAPP_TOKEN/WHATSAPP_PHONE_ID); sem ela,
// o radar fica numa fila "pronto para enviar" (1 toque) e você recebe um aviso.
import crypto from 'node:crypto';
import { db } from './db.js';
import { oportunidades } from './clientes.js';
import { mensagemRadar } from './radarmsg.js';
import { enviarEmail, emailConfigurado, htmlRadar, enviarWhatsAppOficial, whatsappOficialConfigurado, enviarWhatsApp } from './notificar.js';

for (const col of ["radar_auto INTEGER DEFAULT 0", "radar_canal TEXT DEFAULT 'whatsapp'", 'radar_dia INTEGER DEFAULT 1', 'radar_ultimo TEXT', 'radar_token TEXT']) {
  try { db.exec(`ALTER TABLE clientes ADD COLUMN ${col}`); } catch { /* já existe */ }
}
db.exec(`CREATE TABLE IF NOT EXISTS radar_enviados (cliente_id INTEGER NOT NULL, licitacao_id TEXT NOT NULL, em TEXT DEFAULT (datetime('now')), PRIMARY KEY (cliente_id, licitacao_id));
CREATE TABLE IF NOT EXISTS radar_fila (id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL, usuario_id INTEGER NOT NULL, telefone TEXT, texto TEXT, total INTEGER, ids TEXT, status TEXT DEFAULT 'pendente', detalhe TEXT DEFAULT '', criado TEXT DEFAULT (datetime('now')));`);

const hojeBR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const diaSemana = () => new Date(Date.now() - 3 * 3600_000).getUTCDay();
export const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const tokenDe = (c) => { if (c.radar_token) return c.radar_token; const t = crypto.randomBytes(12).toString('hex'); db.prepare('UPDATE clientes SET radar_token = ? WHERE id = ?').run(t, c.id); return t; };

export function configurar(usuarioId, clienteId, d = {}) {
  const c = db.prepare('SELECT * FROM clientes WHERE id = ? AND usuario_id = ?').get(Number(clienteId), usuarioId);
  if (!c) throw Object.assign(new Error('Cliente não encontrado'), { status: 404 });
  const canal = ['whatsapp', 'email', 'ambos'].includes(d.canal) ? d.canal : 'whatsapp';
  const dia = Number.isInteger(Number(d.dia)) && Number(d.dia) >= 0 && Number(d.dia) <= 6 ? Number(d.dia) : 1;
  db.prepare('UPDATE clientes SET radar_auto = ?, radar_canal = ?, radar_dia = ? WHERE id = ?').run(d.ativo ? 1 : 0, canal, dia, c.id);
  return estadoCliente(usuarioId, c.id);
}

export function estadoCliente(usuarioId, clienteId) {
  const c = db.prepare('SELECT * FROM clientes WHERE id = ? AND usuario_id = ?').get(Number(clienteId), usuarioId);
  if (!c) throw Object.assign(new Error('Cliente não encontrado'), { status: 404 });
  return { ativo: !!c.radar_auto, canal: c.radar_canal || 'whatsapp', dia: c.radar_dia ?? 1, ultimo: c.radar_ultimo || '', diaNome: DIAS[c.radar_dia ?? 1],
    whatsappAutomatico: whatsappOficialConfigurado(), emailAutomatico: emailConfigurado(), temEmail: !!c.email, temTelefone: !!c.telefone,
    fila: db.prepare("SELECT id, telefone, texto, total, criado FROM radar_fila WHERE cliente_id = ? AND status = 'pendente' ORDER BY id DESC").all(c.id) };
}

export const fila = (usuarioId) => db.prepare("SELECT f.id, f.cliente_id AS clienteId, c.nome AS cliente, f.telefone, f.texto, f.total, f.criado FROM radar_fila f JOIN clientes c ON c.id = f.cliente_id WHERE f.usuario_id = ? AND f.status = 'pendente' ORDER BY f.id DESC").all(usuarioId);

/** Você mandou (ou descartou): marca as licitações como enviadas para não repetir na semana que vem */
export function feito(usuarioId, id, descartar = false) {
  const f = db.prepare("SELECT * FROM radar_fila WHERE id = ? AND usuario_id = ? AND status = 'pendente'").get(Number(id), usuarioId);
  if (!f) throw Object.assign(new Error('Item não encontrado'), { status: 404 });
  if (!descartar) marcar(f.cliente_id, JSON.parse(f.ids || '[]'));
  db.prepare('UPDATE radar_fila SET status = ? WHERE id = ?').run(descartar ? 'descartado' : 'enviado', f.id);
  return { ok: true };
}

const marcar = (clienteId, ids) => { const ins = db.prepare('INSERT OR IGNORE INTO radar_enviados (cliente_id, licitacao_id) VALUES (?, ?)'); for (const i of ids) ins.run(clienteId, i); };

/** Monta o radar só com as licitações que este cliente ainda não recebeu */
export function montar(c, base = '') {
  const op = oportunidades(c, 60, { estrito: true });
  const jaEnviadas = new Set(db.prepare('SELECT licitacao_id FROM radar_enviados WHERE cliente_id = ?').all(c.id).map((r) => r.licitacao_id));
  const novos = op.itens.filter((x) => !jaEnviadas.has(x.id));
  if (!novos.length) return null;
  const link = base ? `${base}/radar/${tokenDe(c)}` : '';
  const texto = mensagemRadar({ para: c.nome, ramo: op.palavras.slice(0, 3).join(', '), uf: String(c.ufs || '').trim().split(/\s+/).filter(Boolean).join('/'), itens: novos, total: novos.length }) + (link ? `\n\n📋 Todas as abertas: ${link}` : '');
  return { texto, total: novos.length, ids: novos.map((x) => x.id), link };
}

export let ultimaRodada = { em: null, enviados: 0, fila: 0, erros: [] };

/** Roda a cada ~30 min: no dia (e depois das 8h) de cada cliente com radar automático */
export async function rodar(base = '') {
  const hoje = hojeBR(), horaBR = new Date(Date.now() - 3 * 3600_000).getUTCHours(), res = { em: new Date().toISOString(), enviados: 0, fila: 0, erros: [] };
  if (horaBR < 8) return (ultimaRodada = res);
  const clientes = db.prepare("SELECT * FROM clientes WHERE radar_auto = 1 AND status = 'ativo' AND radar_dia = ? AND COALESCE(radar_ultimo, '') <> ?").all(diaSemana(), hoje);
  const avisos = new Map();
  for (const c of clientes) {
    try {
      const m = montar(c, base);
      db.prepare('UPDATE clientes SET radar_ultimo = ? WHERE id = ?').run(hoje, c.id);
      if (!m) continue;
      const canal = c.radar_canal || 'whatsapp'; let entregue = false, naFila = false;
      if (canal !== 'whatsapp' && c.email && emailConfigurado()) {
        try { await enviarEmail(c.email, `Radar de licitações: ${m.total} nova${m.total > 1 ? 's' : ''} para ${c.nome}`, htmlRadar(m.texto)); entregue = true; res.enviados++; } catch (e) { res.erros.push(`${c.nome} (e-mail): ${e.message}`); }
      }
      let zapFeito = false;
      if (canal !== 'email' && c.telefone && whatsappOficialConfigurado()) {
        try { await enviarWhatsAppOficial(c.telefone, m.texto, { nome: c.nome, total: m.total, link: m.link }); zapFeito = entregue = true; res.enviados++; } catch (e) { res.erros.push(`${c.nome} (WhatsApp): ${e.message}`); }
      }
      // sem WhatsApp oficial (ou se falhou), e sem outro canal que tenha entregado: deixa pronto na fila para você enviar com 1 toque
      if (c.telefone && ((canal !== 'email' && !zapFeito) || !entregue)) {
        db.prepare("UPDATE radar_fila SET status = 'substituido' WHERE cliente_id = ? AND status = 'pendente'").run(c.id);
        db.prepare('INSERT INTO radar_fila (cliente_id, usuario_id, telefone, texto, total, ids) VALUES (?, ?, ?, ?, ?, ?)').run(c.id, c.usuario_id, c.telefone, m.texto, m.total, JSON.stringify(m.ids));
        res.fila++; naFila = true; avisos.set(c.usuario_id, (avisos.get(c.usuario_id) || 0) + 1);
      }
      if (entregue && !naFila) marcar(c.id, m.ids);
    } catch (e) { res.erros.push(`${c.nome}: ${e.message}`); }
  }
  // avisa você (se tiver o WhatsApp de aviso configurado) que há radares prontos para enviar
  for (const [uid, n] of avisos) {
    const u = db.prepare('SELECT whatsapp, callmebot_key FROM usuarios WHERE id = ?').get(uid);
    if (u?.whatsapp && u.callmebot_key) await enviarWhatsApp(u.whatsapp, u.callmebot_key, `*Radar Licitações*: ${n} radar${n > 1 ? 'es' : ''} de cliente pronto${n > 1 ? 's' : ''} para enviar. Abra ${base || 'o sistema'}/#alertas e toque em Enviar.`).catch(() => {});
  }
  return (ultimaRodada = res);
}

/** Página pública do cliente (sem login): só as licitações abertas do ramo dele */
export function paginaPublica(token, limpaObjeto) {
  const c = db.prepare('SELECT * FROM clientes WHERE radar_token = ?').get(String(token || ''));
  if (!c) return null;
  const op = oportunidades(c, 60, { estrito: true });
  const esc2 = (t) => String(t ?? '').replace(/[&<>"]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[x]));
  const reais = (v) => (Number(v) > 0 ? `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : 'valor não informado');
  const dia = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Radar de licitações</title>
<style>body{font-family:system-ui,Arial,sans-serif;background:#f4f7f6;margin:0;color:#14202b}main{max-width:760px;margin:0 auto;padding:16px}h1{font-size:1.3rem}.c{background:#fff;border:1px solid #dde5e2;border-radius:12px;padding:12px 14px;margin:10px 0}.v{color:#0f766e;font-weight:700}small{color:#5b6b75}a{color:#0f766e}</style></head><body><main>
<h1>Radar de licitações — ${esc2(op.palavras.slice(0, 3).join(', '))}</h1><small>${op.itens.length} licitações abertas agora, as que encerram primeiro no topo. Dados públicos do PNCP.</small>
${op.itens.map((l) => `<div class="c"><b>${esc2(limpaObjeto(l.objeto))}</b><br><small>${esc2(l.orgao || '')} · ${esc2(l.municipio || '')}/${esc2(l.uf || '')}</small><br><span class="v">${reais(l.valor)}</span>${l.encerramentoPropostas ? ` · propostas até ${dia(l.encerramentoPropostas)}` : ''}${l.linkPncp ? ` · <a href="${esc2(l.linkPncp)}" target="_blank" rel="noopener">ver no PNCP</a>` : ''}</div>`).join('') || '<p>Nenhuma licitação aberta agora.</p>'}
</main></body></html>`;
}
