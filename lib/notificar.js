// Envio de notificações: e-mail (SMTP) e WhatsApp (CallMeBot)
import nodemailer from 'nodemailer';

let mailer;
// Três jeitos de enviar e-mail, nesta ordem:
//  1. Brevo (API HTTPS, grátis até 300/dia; aceita remetente Gmail verificado) — BREVO_API_KEY
//  2. Resend (API HTTPS; exige domínio próprio verificado) — RESEND_API_KEY
//  3. SMTP (SMTP_HOST…) — o Railway bloqueia SMTP nos planos Free/Trial/Hobby; só funciona no Pro
export const provedorEmail = () => (process.env.BREVO_API_KEY ? 'brevo' : process.env.RESEND_API_KEY ? 'resend' : process.env.SMTP_HOST ? 'smtp' : '');
export function emailConfigurado() { return !!provedorEmail(); }

/** Endereço que aparece como remetente dos e-mails */
export const remetenteEmail = () => process.env.EMAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER || '';
// "Nome <email@x>" → { name, email }
const endereco = (s) => { const m = String(s || '').match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/); return m ? { name: m[1].trim() || undefined, email: m[2].trim() } : { email: String(s || '').trim() }; };

function transporte() {
  return (mailer ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_SECURE ?? 'true') === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 60_000,
  }));
}

async function postJson(url, headers, corpo) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', ...headers }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(30_000) });
  const txt = await r.text();
  let j = {}; try { j = JSON.parse(txt); } catch { /* resposta sem JSON */ }
  if (!r.ok) throw new Error(`${j.message || j.error?.message || j.name || txt.slice(0, 200) || 'erro'} (HTTP ${r.status})`);
  return j;
}

// o que costuma ser cada recusa da Brevo
function dicaBrevo(status, j = {}) {
  const m = `${j.code || ''} ${j.message || ''}`;
  if (/IP/i.test(m)) return ' — a Brevo bloqueou o endereço do servidor: em Brevo → Segurança → IPs autorizados, desative o bloqueio de IPs desconhecidos (o Railway muda de IP).';
  if (/suspend|blocked|not.*activ|validat/i.test(m)) return ' — a conta da Brevo está suspensa ou em análise: veja o aviso no painel da Brevo ou fale com o suporte deles.';
  if (status === 401) return ' — chave inválida: gere outra em Brevo → SMTP & API → Chaves API e troque BREVO_API_KEY no Railway.';
  if (status === 403) return ' — a chave existe, mas a Brevo não deixa usar: costuma ser IP não autorizado (Segurança → IPs autorizados) ou conta suspensa/em análise.';
  return '';
}

/** Confere se o envio está pronto (login no SMTP ou chave da API) sem enviar nada */
export async function verificarEmail() {
  const p = provedorEmail();
  if (!p) return { ok: false, erro: 'Envio de e-mail não configurado' };
  if (!remetenteEmail()) return { ok: false, erro: 'Falta o remetente (variável EMAIL_FROM)' };
  try {
    if (p === 'smtp') await transporte().verify();
    else if (p === 'brevo') { const r = await fetch('https://api.brevo.com/v3/account', { headers: { 'api-key': process.env.BREVO_API_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(15_000) }); if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(`a Brevo recusou (HTTP ${r.status})${j.message ? `: "${String(j.message).slice(0, 200)}"` : ''}${dicaBrevo(r.status, j)}`); } }
    else { const r = await fetch('https://api.resend.com/domains', { headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(15_000) }); if (r.status === 401 || r.status === 403) throw new Error(`o Resend recusou a chave (HTTP ${r.status})`); }
    return { ok: true };
  } catch (e) {
    const bloqueado = p === 'smtp' && /timeout|ETIMEDOUT|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH/i.test(e.message);
    return { ok: false, erro: e.message, smtpBloqueado: bloqueado };
  }
}

/** Envia um e-mail. extra: { replyTo, headers, inReplyTo, references } */
export async function enviarEmail(para, assunto, html, extra = {}) {
  const p = provedorEmail();
  if (!p) throw new Error('Envio de e-mail não configurado (BREVO_API_KEY, RESEND_API_KEY ou SMTP no Railway)');
  const { replyTo, inReplyTo, references, headers = {}, ...resto } = extra;
  const cab = { ...headers, ...(inReplyTo ? { 'In-Reply-To': inReplyTo } : {}), ...(references?.length ? { References: [].concat(references).join(' ') } : {}) };
  if (p === 'brevo') {
    const de = endereco(remetenteEmail());
    const r = await postJson('https://api.brevo.com/v3/smtp/email', { 'api-key': process.env.BREVO_API_KEY }, {
      sender: de, to: [{ email: para }], subject: assunto, htmlContent: html,
      ...(replyTo ? { replyTo: endereco(replyTo) } : {}), ...(Object.keys(cab).length ? { headers: cab } : {}),
    });
    return { messageId: r.messageId || null, accepted: [para] };
  }
  if (p === 'resend') {
    const r = await postJson('https://api.resend.com/emails', { authorization: `Bearer ${process.env.RESEND_API_KEY}` }, {
      from: remetenteEmail(), to: [para], subject: assunto, html, ...(replyTo ? { reply_to: replyTo } : {}), ...(Object.keys(cab).length ? { headers: cab } : {}),
    });
    return { messageId: r.id ? `<${r.id}@resend.dev>` : null, accepted: [para] };
  }
  try {
    return await transporte().sendMail({ from: remetenteEmail(), to: para, subject: assunto, html, ...(replyTo ? { replyTo } : {}), headers, ...(inReplyTo ? { inReplyTo, references } : {}), ...resto });
  } catch (e) {
    if (/timeout|ETIMEDOUT|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH/i.test(e.message)) throw new Error('SMTP sem conexão: o Railway bloqueia SMTP nos planos Free/Trial/Hobby. Use a Brevo (BREVO_API_KEY) — veja o quadro "E-mail de envio" na Prospecção');
    throw e;
  }
}

/**
 * WhatsApp grátis via CallMeBot (https://www.callmebot.com/blog/free-api-whatsapp-messages/).
 * Cada usuário ativa enviando "I allow callmebot to send me messages" para o número do CallMeBot
 * e recebe uma chave (apikey) que cadastra no perfil.
 */
export async function enviarWhatsApp(telefone, chave, texto) {
  const url = `https://api.callmebot.com/whatsapp.php?${new URLSearchParams({ phone: telefone, text: texto, apikey: chave })}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  const corpo = await r.text();
  if (!r.ok || /error|invalid/i.test(corpo.slice(0, 500))) throw new Error(`CallMeBot: ${corpo.replace(/<[^>]+>/g, ' ').trim().slice(0, 200)}`);
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtData = (d) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtMoeda = (n) => (n == null ? 'Valor não informado' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

export function htmlAlerta(descricao, novos, baseUrl) {
  return `<div style="font-family:Arial,sans-serif;max-width:680px">
  <h2 style="color:#0f766e">${novos.length} nova(s) licitação(ões) — ${esc(descricao)}</h2>
  ${novos.slice(0, 50).map((n) => `<div style="border:1px solid #ddd;border-radius:8px;padding:12px;margin:10px 0">
    <b>${esc(n.titulo)}</b> — ${esc(n.modalidade)}<br>
    <span style="color:#555">${esc(n.orgao)} · ${esc(n.municipio)}/${esc(n.uf)}</span>
    <p>${esc(n.objeto)}</p>
    <small>Valor estimado: <b>${fmtMoeda(n.valor)}</b> · Propostas até: <b>${fmtData(n.encerramentoPropostas)}</b></small><br>
    <a href="${esc(n.linkPncp)}">Ver edital no PNCP</a>
  </div>`).join('')}
  ${novos.length > 50 ? `<p>… e mais ${novos.length - 50}. <a href="${esc(baseUrl)}">Ver todas no Radar Licitações</a></p>` : ''}
  <p style="color:#888;font-size:12px">Você recebe este e-mail porque cadastrou um alerta no Radar Licitações. Gerencie seus alertas em ${esc(baseUrl)}/#alertas</p>
  </div>`;
}

export function textoWhatsApp(descricao, novos, baseUrl) {
  const linhas = novos.slice(0, 5).map((n) =>
    `• ${n.objeto?.slice(0, 120)}${n.objeto?.length > 120 ? '…' : ''}\n  ${n.municipio}/${n.uf} · ${fmtMoeda(n.valor)} · até ${fmtData(n.encerramentoPropostas)}\n  ${n.linkPncp}`);
  return `*Radar Licitações* — ${novos.length} nova(s) para ${descricao}\n\n${linhas.join('\n\n')}${novos.length > 5 ? `\n\n…e mais ${novos.length - 5}: ${baseUrl}/#alertas` : ''}`;
}

export function htmlDesertas(descricao, itens, baseUrl) {
  return `<div style="font-family:Arial,sans-serif;max-width:680px">
  <h2 style="color:#0f766e">${itens.length} item(ns) sem vencedor — ${esc(descricao)}</h2>
  <p style="color:#555">Itens que terminaram <b>desertos</b> (ninguém participou) ou <b>fracassados</b> (nenhuma proposta aceita). O órgão continua precisando e costuma repetir a licitação.</p>
  ${itens.slice(0, 50).map((d) => `<div style="border:1px solid #ddd;border-radius:8px;padding:12px;margin:10px 0">
    <b>${esc(d.situacao)}</b> — ${esc(String(d.descricao || '').slice(0, 200))}<br>
    <span style="color:#555">${esc(d.orgao)} · ${esc(d.municipio)}/${esc(d.uf)}</span><br>
    <small>Quantidade: ${esc(d.quantidade)} ${esc(d.unidade)} · Valor estimado: <b>${fmtMoeda(d.valor_total)}</b>${d.beneficio ? ` · ${esc(d.beneficio)}` : ''}</small><br>
    ${d.link ? `<a href="${esc(d.link)}">Ver no PNCP</a>` : ''}
  </div>`).join('')}
  ${itens.length > 50 ? `<p>… e mais ${itens.length - 50}. <a href="${esc(baseUrl)}/#mercado?aba=desertas">Ver todas no Radar Licitações</a></p>` : ''}
  <p style="color:#888;font-size:12px">Você recebe este e-mail porque ativou o aviso de desertas em um alerta. Gerencie em ${esc(baseUrl)}/#alertas</p>
  </div>`;
}

export function textoWhatsAppDesertas(descricao, itens, baseUrl) {
  const linhas = itens.slice(0, 5).map((d) => `• ${d.situacao}: ${String(d.descricao || '').slice(0, 100)}\n  ${d.orgao} · ${d.municipio}/${d.uf} · ${fmtMoeda(d.valor_total)}\n  ${d.link || ''}`);
  return `*Radar Licitações* — ${itens.length} item(ns) sem vencedor para ${descricao}\n\n${linhas.join('\n\n')}${itens.length > 5 ? `\n\n…e mais ${itens.length - 5}: ${baseUrl}/#mercado?aba=desertas` : ''}`;
}

/** WhatsApp OFICIAL (Meta Cloud API): precisa de WHATSAPP_TOKEN e WHATSAPP_PHONE_ID. Para iniciar conversa com cliente a Meta exige modelo (template) aprovado:
 *  WHATSAPP_TEMPLATE = nome do modelo, com 3 variáveis no corpo: {{1}} nome, {{2}} quantidade, {{3}} link. Sem modelo, manda texto livre (só vale se o cliente falou com você nas últimas 24 h). */
export const whatsappOficialConfigurado = () => !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID);
export async function enviarWhatsAppOficial(telefone, texto, { nome = '', total = 0, link = '' } = {}) {
  if (!whatsappOficialConfigurado()) throw new Error('WhatsApp oficial não configurado (WHATSAPP_TOKEN e WHATSAPP_PHONE_ID no Railway)');
  const para = `55${String(telefone).replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')}`;
  const corpo = process.env.WHATSAPP_TEMPLATE
    ? { type: 'template', template: { name: process.env.WHATSAPP_TEMPLATE, language: { code: process.env.WHATSAPP_TEMPLATE_IDIOMA || 'pt_BR' }, components: [{ type: 'body', parameters: [nome || 'cliente', String(total), link].map((t) => ({ type: 'text', text: String(t).replace(/\s+/g, ' ').trim() })) }] } }
    : { type: 'text', text: { body: texto, preview_url: true } };
  const r = await fetch(`https://graph.facebook.com/v21.0/${process.env.WHATSAPP_PHONE_ID}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', to: para, ...corpo }), signal: AbortSignal.timeout(30_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`WhatsApp: ${j.error?.message || `HTTP ${r.status}`}`);
  return j.messages?.[0]?.id || '';
}

/** Texto do radar (com *negrito* do WhatsApp) em HTML simples para e-mail */
export function htmlRadar(texto, link = '') {
  const esc2 = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const corpo = esc2(texto).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br>');
  return `<div style="font-family:Arial,sans-serif;max-width:640px;font-size:15px;line-height:1.5">${corpo}${link ? `<p><a href="${link}">Ver todas as licitações abertas</a></p>` : ''}</div>`;
}
