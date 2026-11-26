// Envio de notificações: e-mail (SMTP) e WhatsApp (CallMeBot)
import nodemailer from 'nodemailer';

let mailer;
export function emailConfigurado() { return !!process.env.SMTP_HOST; }

export async function enviarEmail(para, assunto, html) {
  if (!emailConfigurado()) throw new Error('SMTP não configurado no .env');
  mailer ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_SECURE ?? 'true') === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await mailer.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to: para, subject: assunto, html });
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
  <h2 style="color:#1f4e79">${novos.length} nova(s) licitação(ões) — ${esc(descricao)}</h2>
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
