// Resumo diário para o administrador: o que aconteceu nas últimas 24 horas (respostas, empresas novas, envios)
// e qualquer problema que precise de atenção. Vai por e-mail e, se o WhatsApp (CallMeBot) estiver configurado
// na conta, uma versão curta no WhatsApp.
import { db, getConfig, setConfig } from './db.js';
import { oferta, job, auto, SERVICOS, classificar } from './prospeccao.js';
import { estado as caixa, caixaConfigurada } from './caixa.js';
import { ultimaSync, totalAbertas } from './licitacoes.js';
import { discoLivreMB } from './itens.js';
import { enviarEmail, enviarWhatsApp, emailConfigurado } from './notificar.js';
import { pendencias } from './clientes.js';
import * as crm from './crm.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n = (sql, ...a) => db.prepare(sql).get(...a)?.n ?? 0;
const horaBR = () => new Date(Date.now() - 3 * 3600_000);

/** Balanço dos últimos 7 dias: envios, respostas e clientes novos, por serviço oferecido (vai no resumo de segunda) */
export function semana() {
  const servicoDe = (r) => (SERVICOS[r.servico] ? r.servico : classificar({ tipo: r.tipo, motivo: r.motivo, objeto: (() => { try { return JSON.parse(r.licitacao || '{}').objeto; } catch { return ''; } })() }).servico);
  const porServico = {};
  const linha = (k) => (porServico[k] ??= { nome: SERVICOS[k]?.nome || k, contatados: 0, responderam: 0 });
  const contatados = db.prepare(`SELECT DISTINCT l.id, l.servico, l.tipo, l.motivo, l.licitacao FROM leads_envios e JOIN leads l ON l.id = e.lead_id
      WHERE e.canal IN ('email', 'email-followup', 'whatsapp') AND e.enviado_em >= datetime('now', '-7 days')`).all();
  for (const r of contatados) linha(servicoDe(r)).contatados++;
  const responderam = db.prepare(`SELECT DISTINCT l.id, l.servico, l.tipo, l.motivo, l.licitacao FROM leads_respostas x JOIN leads l ON l.id = x.lead_id
      WHERE x.tipo = 'resposta' AND x.registrado_em >= datetime('now', '-7 days')`).all();
  for (const r of responderam) linha(servicoDe(r)).responderam++;
  const envios = Object.fromEntries(db.prepare(`SELECT canal, COUNT(*) n FROM leads_envios WHERE enviado_em >= datetime('now', '-7 days') GROUP BY canal`).all().map((r) => [r.canal, r.n]));
  let clientesNovos = 0;
  try { clientesNovos = n("SELECT COUNT(*) n FROM clientes WHERE criado_em >= datetime('now', '-7 days')"); } catch { /* sem a tabela */ }
  const lista = Object.entries(porServico).map(([id, v]) => ({ id, ...v, taxa: v.contatados ? Math.round((v.responderam / v.contatados) * 100) : null }))
    .sort((a, b) => b.responderam - a.responderam || b.contatados - a.contatados);
  return {
    emails: (envios.email || 0) + (envios['email-followup'] || 0), whatsapp: envios.whatsapp || 0, falharam: (envios['email-falhou'] || 0) + (envios['email-followup-falhou'] || 0),
    empresasContatadas: contatados.length, responderam: responderam.length,
    taxa: contatados.length ? Math.round((responderam.length / contatados.length) * 100) : null,
    clientesNovos, empresasNovas: n("SELECT COUNT(*) n FROM leads WHERE criado_em >= datetime('now', '-7 days')"),
    porServico: lista,
  };
}

let alertasExtras = () => [];
/** O servidor liga aqui os avisos da tela Saúde do sistema (disco, backup, erros…) para irem também no resumo diário */
export const definirAlertasExtras = (fn) => { alertasExtras = fn; };

export function dados() {
  const respostas = db.prepare(`SELECT r.tipo, r.de, r.trecho, r.data, l.id, l.empresa, l.tipo lt, json_extract(l.licitacao, '$.municipio') municipio, json_extract(l.licitacao, '$.uf') uf
      FROM leads_respostas r JOIN leads l ON l.id = r.lead_id WHERE r.registrado_em >= datetime('now', '-1 day') ORDER BY r.id DESC`).all();
  const porTipo = { vencedor: 0, desclassificado: 0 };
  for (const l of db.prepare(`SELECT tipo FROM leads WHERE criado_em >= datetime('now', '-1 day')`).all()) porTipo[l.tipo === 'vencedor' ? 'vencedor' : 'desclassificado']++;
  const envios = Object.fromEntries(db.prepare(`SELECT canal, COUNT(*) n FROM leads_envios WHERE enviado_em >= datetime('now', '-1 day') GROUP BY canal`).all().map((r) => [r.canal, r.n]));
  const cfg = oferta();
  // problemas que precisam de atenção
  const problemas = [];
  if (!emailConfigurado()) problemas.push('O envio de e-mail não está configurado no Railway.');
  if (auto.erro && cfg.envioAutomatico) problemas.push(`Envio automático: ${auto.erro}`);
  if (caixaConfigurada() && cfg.lerCaixa !== false && caixa.erro) problemas.push(`Caixa de entrada: ${caixa.erro}`);
  if (job.erro) problemas.push(`Última busca de empresas: ${job.erro}`);
  const livre = discoLivreMB();
  if (Number.isFinite(livre) && livre < 600) problemas.push(`Pouco espaço em disco: ${livre} MB livres. Aumente o volume no Railway.`);
  const us = ultimaSync();
  if (!us || Date.now() - new Date(us).getTime() > 8 * 3600_000) problemas.push(`As licitações não são atualizadas desde ${us ? new Date(us).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : 'nunca'} (o PNCP pode estar fora do ar).`);
  try { problemas.push(...alertasExtras()); } catch { /* a saúde não pode atrapalhar o resumo */ }
  if ((envios['email-falhou'] || 0) >= 3) problemas.push(`${envios['email-falhou']} e-mails falharam nas últimas 24 h.`);
  return {
    respostas: respostas.filter((r) => r.tipo === 'resposta'),
    sair: respostas.filter((r) => r.tipo === 'sair').length,
    voltaram: respostas.filter((r) => r.tipo === 'voltou').length,
    novos: porTipo,
    envios: { email: envios.email || 0, followup: envios['email-followup'] || 0, whatsapp: envios.whatsapp || 0 },
    fila: {
      novosVencedores: n("SELECT COUNT(*) n FROM leads WHERE status = 'novo' AND tipo = 'vencedor'"),
      novosDesclassificados: n("SELECT COUNT(*) n FROM leads WHERE status = 'novo' AND tipo <> 'vencedor'"),
      aguardando: n("SELECT COUNT(*) n FROM leads WHERE status = 'contatado'"),
      responderam: n("SELECT COUNT(*) n FROM leads WHERE status = 'respondeu'"),
      clientes: n("SELECT COUNT(*) n FROM leads WHERE status = 'cliente'"),
    },
    automatico: cfg.envioAutomatico, followup: cfg.followup,
    abertas: totalAbertas(),
    clientes: (() => { const a = db.prepare('SELECT id FROM usuarios WHERE admin = 1 ORDER BY id LIMIT 1').get(); return a ? pendencias(a.id) : { docs: [], cobrancas: [], prazos: [] }; })(),
    funil: crm.pendencias(),
    problemas,
    semana: horaBR().getUTCDay() === 1 ? semana() : null,
  };
}

export function html(d, baseUrl) {
  const bloco = (titulo, corpo) => `<h3 style="color:#0f766e;margin:22px 0 8px;font-size:16px">${titulo}</h3>${corpo}`;
  const card = (rot, valor, sub = '') => `<td style="padding:10px 12px;border:1px solid #e5e7eb;border-radius:8px;vertical-align:top">
    <div style="color:#6b7280;font-size:12px">${rot}</div><div style="font-size:22px;font-weight:bold;color:#111827">${valor}</div><div style="color:#6b7280;font-size:12px">${sub}</div></td>`;
  const respostas = d.respostas.length
    ? d.respostas.slice(0, 15).map((r) => `<div style="border-left:3px solid #16a34a;padding:6px 10px;margin:8px 0;background:#f0fdf4">
        <b>${esc(r.empresa)}</b> <span style="color:#6b7280">· ${esc(r.municipio || '')}/${esc(r.uf || '')} · ${r.lt === 'vencedor' ? 'venceu obra' : 'desclassificada'}</span><br>
        <span style="white-space:pre-line">${esc(String(r.trecho || '').slice(0, 300))}</span><br>
        <a href="${esc(baseUrl)}/#prospeccao?tipo=${r.lt === 'vencedor' ? 'vencedor' : 'desclassificado'}&status=respondeu">abrir no Radar</a></div>`).join('')
    : '<p style="color:#6b7280">Ninguém respondeu nas últimas 24 horas.</p>';
  return `<div style="font-family:Arial,sans-serif;max-width:680px;color:#1f2937;line-height:1.45">
  <h2 style="margin:0 0 4px">Resumo do dia — Radar Licitações</h2>
  <div style="color:#6b7280;font-size:13px">${horaBR().toISOString().slice(0, 10).split('-').reverse().join('/')} · últimas 24 horas</div>
  ${d.problemas.length ? `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px 12px;margin-top:14px"><b style="color:#b91c1c">Precisa da sua atenção</b><ul style="margin:6px 0 0 18px;padding:0">${d.problemas.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
  ${bloco(`Respostas (${d.respostas.length})`, respostas)}
  ${d.sair || d.voltaram ? `<p style="color:#6b7280;font-size:13px">${d.sair ? `${d.sair} empresa(s) pediram para não receber mais (já bloqueadas). ` : ''}${d.voltaram ? `${d.voltaram} e-mail(s) voltaram (endereço inválido; saíram da fila).` : ''}</p>` : ''}
  ${d.funil?.agenda?.length || d.funil?.semPasso ? bloco('Funil de vendas: para hoje', `<ul style="margin:0 0 0 18px;padding:0">
    ${d.funil.agenda.map((a) => `<li>${a.tipo === 'reuniao' ? '📅' : '➡️'} <b>${esc(a.empresa)}</b>: ${esc(a.texto)}${a.quando.length > 10 ? ` às ${a.quando.slice(11, 16)}` : ''}${a.situacao === 'atrasado' ? ` <span style="color:#b91c1c">(atrasado, era ${a.quando.slice(0, 10).split('-').reverse().join('/')})</span>` : ''}</li>`).join('')}
    ${d.funil.semPasso ? `<li>${d.funil.semPasso} empresa(s) no funil sem próximo passo marcado</li>` : ''}</ul>
    <p style="margin:6px 0 0"><a href="${baseUrl}/#funil" style="color:#0f766e">Abrir o funil</a></p>`) : ''}
  ${d.clientes.docs.length || d.clientes.cobrancas.length || d.clientes.prazos.length ? bloco('Seus clientes', `<ul style="margin:0 0 0 18px;padding:0">
    ${d.clientes.cobrancas.map((c) => `<li>💰 Cobrar a mensalidade de <b>${esc(c.nome)}</b>${c.mensalidade ? ` (R$ ${Number(c.mensalidade).toLocaleString('pt-BR', { minimumFractionDigits: 2 })})` : ''} em ${c.data.split('-').reverse().join('/')}</li>`).join('')}
    ${d.clientes.prazos.map((x) => `<li>⏰ ${esc(x.tipoNome)} de <b>${esc(x.cliente)}</b>: prazo ${x.prazo.split('-').reverse().join('/')}</li>`).join('')}
    ${d.clientes.docs.map((x) => `<li>📄 ${esc(x.tipoNome)} de <b>${esc(x.cliente)}</b> ${x.dias < 0 ? `<span style="color:#b91c1c">venceu em ${x.validade.split('-').reverse().join('/')}</span>` : `vence em ${x.validade.split('-').reverse().join('/')} (${x.dias} dia(s))`}</li>`).join('')}</ul>
    <p><a href="${esc(baseUrl)}/#clientes">Abrir os clientes</a></p>`) : ''}
  ${d.semana ? bloco('Balanço da semana (últimos 7 dias)', `<table style="border-collapse:separate;border-spacing:6px;width:100%"><tr>
    ${card('Empresas contatadas', d.semana.empresasContatadas, `${d.semana.emails} e-mail(s) · ${d.semana.whatsapp} WhatsApp`)}
    ${card('Responderam', d.semana.responderam, d.semana.taxa != null ? `${d.semana.taxa}% de resposta` : '')}
    ${card('Clientes novos', d.semana.clientesNovos, `${d.semana.empresasNovas} empresa(s) nova(s) na prospecção`)}</tr></table>
    ${d.semana.porServico.length ? `<table style="border-collapse:collapse;width:100%;font-size:13px;margin-top:6px"><tr style="background:#f3f4f6"><th style="text-align:left;padding:6px">Serviço oferecido</th><th style="padding:6px">Contatadas</th><th style="padding:6px">Responderam</th><th style="padding:6px">Taxa</th></tr>
      ${d.semana.porServico.map((v) => `<tr><td style="padding:6px;border-top:1px solid #e5e7eb">${esc(v.nome)}</td><td style="padding:6px;border-top:1px solid #e5e7eb;text-align:center">${v.contatados}</td><td style="padding:6px;border-top:1px solid #e5e7eb;text-align:center">${v.responderam}</td><td style="padding:6px;border-top:1px solid #e5e7eb;text-align:center">${v.taxa != null ? `${v.taxa}%` : '—'}</td></tr>`).join('')}</table>
      <p style="color:#6b7280;font-size:12px">O serviço com mais respostas é o que vale reforçar nas próximas mensagens e nos posts.</p>` : '<p style="color:#6b7280">Nenhuma empresa contatada nesta semana.</p>'}
    ${d.semana.falharam ? `<p style="color:#b91c1c;font-size:13px">${d.semana.falharam} e-mail(s) falharam na semana.</p>` : ''}`) : ''}
  ${bloco('Últimas 24 horas', `<table style="border-collapse:separate;border-spacing:6px;width:100%"><tr>
    ${card('Empresas novas', d.novos.vencedor + d.novos.desclassificado, `${d.novos.vencedor} vencedores · ${d.novos.desclassificado} desclassificadas`)}
    ${card('E-mails enviados', d.envios.email + d.envios.followup, `${d.envios.followup} follow-up(s)`)}
    ${card('WhatsApp', d.envios.whatsapp, 'mensagens abertas por você')}</tr></table>`)}
  ${bloco('Situação da prospecção', `<table style="border-collapse:separate;border-spacing:6px;width:100%"><tr>
    ${card('Sem contato ainda', d.fila.novosVencedores + d.fila.novosDesclassificados, `${d.fila.novosVencedores} vencedores · ${d.fila.novosDesclassificados} desclassificadas`)}
    ${card('Aguardando resposta', d.fila.aguardando)}
    ${card('Responderam', d.fila.responderam, 'aguardando o seu retorno')}
    ${card('Clientes', d.fila.clientes)}</tr></table>
    <p style="color:#6b7280;font-size:13px">Envio automático: <b>${d.automatico ? 'ligado' : 'desligado'}</b> · Follow-up: <b>${d.followup ? 'ligado' : 'desligado'}</b> · ${d.abertas.toLocaleString('pt-BR')} licitações abertas na base.</p>`)}
  <p style="margin-top:18px"><a href="${esc(baseUrl)}/#prospeccao" style="background:#0f766e;color:#fff;padding:9px 14px;border-radius:6px;text-decoration:none">Abrir a Prospecção</a></p>
  <p style="color:#9ca3af;font-size:12px">Você recebe este resumo porque é o administrador do Radar. Para desligar ou mudar o horário: Prospecção → Sua oferta → Resumo diário.</p></div>`;
}

export function textoWhatsApp(d, baseUrl) {
  const linhas = [`*Radar — resumo do dia*`];
  if (d.problemas.length) linhas.push(`⚠️ ${d.problemas.join(' | ')}`);
  linhas.push(`💬 Respostas: ${d.respostas.length}${d.respostas.length ? ` (${d.respostas.slice(0, 3).map((r) => r.empresa).join(', ')}${d.respostas.length > 3 ? '…' : ''})` : ''}`);
  const ag = d.funil?.agenda || [];
  if (ag.length) linhas.push(`📅 Funil hoje: ${ag.slice(0, 4).map((a) => `${a.empresa} (${a.tipo === 'reuniao' ? 'reunião' : a.texto}${a.quando.length > 10 ? ` ${a.quando.slice(11, 16)}` : ''})`).join('; ')}${ag.length > 4 ? '…' : ''}`);
  const cl = d.clientes;
  if (cl.docs.length || cl.cobrancas.length || cl.prazos.length) linhas.push(`👥 Clientes: ${cl.cobrancas.length} cobrança(s), ${cl.prazos.length} prazo(s), ${cl.docs.length} documento(s) vencendo`);
  linhas.push(`🆕 Empresas novas: ${d.novos.vencedor + d.novos.desclassificado} · ✉️ e-mails: ${d.envios.email + d.envios.followup}`);
  linhas.push(`⏳ Aguardando resposta: ${d.fila.aguardando} · ✅ Clientes: ${d.fila.clientes}`);
  if (d.semana) linhas.push(`📊 Semana: ${d.semana.empresasContatadas} contatada(s), ${d.semana.responderam} resposta(s)${d.semana.taxa != null ? ` (${d.semana.taxa}%)` : ''}, ${d.semana.clientesNovos} cliente(s) novo(s)${d.semana.porServico[0]?.responderam ? ` · melhor: ${d.semana.porServico[0].nome}` : ''}`);
  linhas.push(`${baseUrl}/#prospeccao`);
  return linhas.join('\n');
}

const admin = () => db.prepare('SELECT email, whatsapp, callmebot_key FROM usuarios WHERE admin = 1 ORDER BY id LIMIT 1').get();

/** Envia o resumo agora (teste ou agendado). Devolve para onde foi. */
export async function enviar(baseUrl) {
  const cfg = oferta(), adm = admin();
  const para = cfg.resumoEmail || adm?.email;
  if (!para) throw new Error('Não há e-mail de destino para o resumo.');
  if (!emailConfigurado()) throw new Error('Configure o envio de e-mail no Railway para receber o resumo por e-mail.');
  const d = dados();
  const assunto = `[Radar] ${d.semana ? 'Resumo + balanço da semana · ' : ''}${d.respostas.length} resposta(s) · ${d.novos.vencedor + d.novos.desclassificado} empresa(s) nova(s)${d.problemas.length ? ' · ⚠️ atenção' : ''}`;
  await enviarEmail(para, assunto, html(d, baseUrl));
  const destinos = [para];
  if (cfg.resumoWhatsApp && adm?.whatsapp && adm?.callmebot_key) {
    try { await enviarWhatsApp(adm.whatsapp, adm.callmebot_key, textoWhatsApp(d, baseUrl)); destinos.push('WhatsApp'); } catch (e) { console.error('[resumo] WhatsApp:', e.message); }
  }
  setConfig('resumo_ultimo', horaBR().toISOString().slice(0, 10));
  return { enviadoPara: destinos };
}

/** Chamado a cada 10 min: manda uma vez por dia, a partir do horário escolhido (horário de Brasília) */
export async function talvezEnviar(baseUrl) {
  const cfg = oferta();
  if (cfg.resumoAtivo === false || !emailConfigurado()) return;
  const agora = horaBR();
  if (agora.getUTCHours() < Number(cfg.resumoHora ?? 7)) return;
  if (getConfig('resumo_ultimo') === agora.toISOString().slice(0, 10)) return;
  if (Date.now() - Number(getConfig('resumo_falha') || 0) < 3600_000) return; // falhou há pouco: tenta de novo em 1 h
  try { await enviar(baseUrl); } catch (e) { setConfig('resumo_falha', String(Date.now())); throw e; }
}

