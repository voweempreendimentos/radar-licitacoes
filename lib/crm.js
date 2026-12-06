// Funil de vendas (CRM) das empresas que responderam à prospecção:
// respondeu → conversando → reunião marcada → proposta enviada → fechou (vira cliente) / perdeu.
// Cada empresa tem o próximo passo (com data), a reunião, o valor da proposta e um histórico de anotações.
import { db } from './db.js';
import { obterLead, servicoDe } from './prospeccao.js';

db.exec(`
CREATE TABLE IF NOT EXISTS crm (
  lead_id INTEGER PRIMARY KEY,
  etapa TEXT NOT NULL DEFAULT 'respondeu',
  etapa_em TEXT NOT NULL DEFAULT (datetime('now')),
  proximo_passo TEXT, proximo_em TEXT,      -- data/hora local de Brasília: AAAA-MM-DDTHH:MM (ou só AAAA-MM-DD)
  reuniao_em TEXT, reuniao_local TEXT,
  valor REAL, motivo_perda TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS crm_notas (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL, tipo TEXT NOT NULL DEFAULT 'nota', texto TEXT NOT NULL, em TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS crm_notas_lead ON crm_notas (lead_id);
`);

export const ETAPAS = {
  respondeu: 'Respondeu',
  conversando: 'Conversando',
  reuniao: 'Reunião marcada',
  proposta: 'Proposta enviada',
  fechado: 'Fechou',
  perdido: 'Perdeu',
};
const ATIVAS = ['respondeu', 'conversando', 'reuniao', 'proposta'];

const agoraBR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 16); // AAAA-MM-DDTHH:MM em Brasília
const dataHora = (v) => {
  const s = String(v || '').trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(s)) throw new Error('Data inválida');
  return s;
};

/** Toda empresa que respondeu (ou virou cliente) entra no funil sozinha */
function sincronizar() {
  db.exec(`INSERT OR IGNORE INTO crm (lead_id, etapa) SELECT id, CASE status WHEN 'cliente' THEN 'fechado' ELSE 'respondeu' END FROM leads WHERE status IN ('respondeu', 'cliente')`);
}

function resumoLead(l) {
  const c = l.contato || {};
  const lic = l.licitacao || {};
  return {
    empresa: l.empresa, cnpj: l.cnpj, tipo: ['vencedor', 'empresa', 'reequilibrio', 'importacao'].includes(l.tipo) ? l.tipo : 'desclassificado', status: l.status,
    celular: (c.celulares || [])[0] || '', telefone: (c.telefones || [])[0] || '', email: c.email || '', cidade: c.cidade || '', uf: c.uf || '',
    servico: l.tipo === 'importacao' ? 'Assessoria de importação' : (l.servico && servicoDe(l.servico)?.nome) || '', motivo: l.motivo || '', valorLicitacao: l.valorHomologado || null,
    licitacao: { modalidade: lic.modalidade || '', numero: String(lic.titulo || '').replace(/^Edital\s*/i, '').split('|')[0].trim(), orgao: lic.orgao || '', municipio: lic.municipio || '', uf: lic.uf || '', objeto: String(lic.objeto || '').slice(0, 240), url: lic.url || '' },
  };
}

function situacaoPasso(quando, agora) {
  if (!quando) return null;
  const dia = quando.slice(0, 10), hoje = agora.slice(0, 10);
  if (dia < hoje || (quando.length > 10 && quando < agora)) return 'atrasado';
  if (dia === hoje) return 'hoje';
  return 'futuro';
}

function montar(r, agora) {
  let l;
  try { l = obterLead(r.lead_id); } catch { return null; }
  const ultima = db.prepare("SELECT trecho, data FROM leads_respostas WHERE lead_id = ? AND tipo = 'resposta' ORDER BY id DESC LIMIT 1").get(r.lead_id);
  const nota = db.prepare("SELECT texto, em FROM crm_notas WHERE lead_id = ? AND tipo = 'nota' ORDER BY id DESC LIMIT 1").get(r.lead_id);
  return {
    leadId: r.lead_id, etapa: r.etapa, etapaNome: ETAPAS[r.etapa] || r.etapa, etapaEm: r.etapa_em,
    proximoPasso: r.proximo_passo || '', proximoEm: r.proximo_em || '', passo: situacaoPasso(r.proximo_em, agora),
    reuniaoEm: r.reuniao_em || '', reuniaoLocal: r.reuniao_local || '', reuniao: situacaoPasso(r.reuniao_em, agora),
    valor: r.valor, motivoPerda: r.motivo_perda || '',
    ultimaResposta: ultima ? { trecho: ultima.trecho, data: ultima.data } : null,
    ultimaNota: nota || null,
    ...resumoLead(l),
  };
}

/** Lista o funil: contagem por etapa, agenda (reuniões e próximos passos de hoje/atrasados) e os cartões */
export function listar({ etapa = '' } = {}) {
  sincronizar();
  const agora = agoraBR();
  const todos = db.prepare('SELECT * FROM crm').all().map((r) => montar(r, agora)).filter(Boolean);
  const contagem = Object.fromEntries(Object.keys(ETAPAS).map((k) => [k, todos.filter((x) => x.etapa === k).length]));
  const ativos = todos.filter((x) => ATIVAS.includes(x.etapa));
  const agenda = [];
  for (const x of ativos) {
    if (x.reuniao === 'hoje' || (x.reuniao === 'atrasado' && x.etapa === 'reuniao')) agenda.push({ leadId: x.leadId, empresa: x.empresa, tipo: 'reuniao', quando: x.reuniaoEm, situacao: x.reuniao, texto: x.reuniaoLocal ? `Reunião (${x.reuniaoLocal})` : 'Reunião' });
    if (x.passo === 'hoje' || x.passo === 'atrasado') agenda.push({ leadId: x.leadId, empresa: x.empresa, tipo: 'passo', quando: x.proximoEm, situacao: x.passo, texto: x.proximoPasso || 'Retornar o contato' });
  }
  agenda.sort((a, b) => a.quando.localeCompare(b.quando));
  const semPasso = ativos.filter((x) => !x.proximoEm && !(x.etapa === 'reuniao' && x.reuniaoEm)).length;
  // ordem: o que tem data mais próxima primeiro (reunião ou próximo passo); sem data vai para o fim; fechados/perdidos pelo mais recente
  const chave = (x) => [x.etapa === 'reuniao' && x.reuniaoEm ? x.reuniaoEm : '', x.proximoEm].filter(Boolean).sort()[0] || '9999';
  const filtro = etapa === 'ativos' || !etapa ? ativos : etapa === 'todas' ? todos : todos.filter((x) => x.etapa === etapa);
  filtro.sort((a, b) => (ATIVAS.includes(a.etapa) && ATIVAS.includes(b.etapa) ? chave(a).localeCompare(chave(b)) : String(b.etapaEm).localeCompare(String(a.etapaEm))));
  return {
    etapas: ETAPAS, contagem, ativos: ativos.length, agenda, semPasso,
    emNegociacao: ativos.filter((x) => x.etapa === 'proposta').reduce((t, x) => t + (x.valor || 0), 0),
    fechadoValor: todos.filter((x) => x.etapa === 'fechado').reduce((t, x) => t + (x.valor || 0), 0),
    itens: filtro,
  };
}

/** Muda etapa, próximo passo, reunião, valor ou motivo da perda. Fechou → a empresa vira cliente. */
export function atualizar(leadId, d = {}) {
  const l = obterLead(leadId);
  db.prepare("INSERT OR IGNORE INTO crm (lead_id, etapa) VALUES (?, 'respondeu')").run(l.id);
  const atual = db.prepare('SELECT * FROM crm WHERE lead_id = ?').get(l.id);
  const novo = { ...atual };
  if (d.etapa !== undefined) {
    if (!ETAPAS[d.etapa]) throw new Error('Etapa inválida');
    novo.etapa = d.etapa;
  }
  if (d.proximoPasso !== undefined) novo.proximo_passo = String(d.proximoPasso).trim().slice(0, 300) || null;
  if (d.proximoEm !== undefined) novo.proximo_em = dataHora(d.proximoEm);
  if (d.reuniaoEm !== undefined) novo.reuniao_em = dataHora(d.reuniaoEm);
  if (d.reuniaoLocal !== undefined) novo.reuniao_local = String(d.reuniaoLocal).trim().slice(0, 300) || null;
  if (d.valor !== undefined) {
    const v = d.valor === '' || d.valor == null ? null : Number(String(d.valor).replace(/\./g, '').replace(',', '.'));
    if (v != null && !(v >= 0)) throw new Error('Valor inválido');
    novo.valor = v;
  }
  if (d.motivoPerda !== undefined) novo.motivo_perda = String(d.motivoPerda).trim().slice(0, 300) || null;
  // marcou a reunião sem mudar a etapa: avança para "Reunião marcada"
  if (d.etapa === undefined && d.reuniaoEm && !atual.reuniao_em && ['respondeu', 'conversando'].includes(atual.etapa)) novo.etapa = 'reuniao';
  const mudouEtapa = novo.etapa !== atual.etapa;
  db.prepare(`UPDATE crm SET etapa = ?, etapa_em = CASE WHEN ? THEN datetime('now') ELSE etapa_em END, proximo_passo = ?, proximo_em = ?, reuniao_em = ?, reuniao_local = ?, valor = ?, motivo_perda = ? WHERE lead_id = ?`)
    .run(novo.etapa, mudouEtapa ? 1 : 0, novo.proximo_passo, novo.proximo_em, novo.reuniao_em, novo.reuniao_local, novo.valor, novo.motivo_perda, l.id);
  const fmt = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') + (s.length > 10 ? ` às ${s.slice(11, 16)}` : '') : '');
  if (mudouEtapa) registrar(l.id, 'etapa', `${ETAPAS[atual.etapa]} → ${ETAPAS[novo.etapa]}${novo.etapa === 'perdido' && novo.motivo_perda ? ` (${novo.motivo_perda})` : ''}`);
  if (novo.reuniao_em && novo.reuniao_em !== atual.reuniao_em) registrar(l.id, 'etapa', `Reunião marcada para ${fmt(novo.reuniao_em)}${novo.reuniao_local ? ` · ${novo.reuniao_local}` : ''}`);
  if (novo.valor != null && novo.valor !== atual.valor) registrar(l.id, 'etapa', `Valor: R$ ${novo.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
  // status da prospecção acompanha o funil
  if (mudouEtapa && novo.etapa === 'fechado' && l.status !== 'cliente') db.prepare("UPDATE leads SET status = 'cliente' WHERE id = ?").run(l.id);
  if (mudouEtapa && novo.etapa !== 'fechado' && l.status === 'cliente') db.prepare("UPDATE leads SET status = 'respondeu' WHERE id = ?").run(l.id);
  if (mudouEtapa && ATIVAS.includes(novo.etapa) && !['respondeu', 'cliente'].includes(l.status)) db.prepare("UPDATE leads SET status = 'respondeu' WHERE id = ?").run(l.id);
  return { item: montar(db.prepare('SELECT * FROM crm WHERE lead_id = ?').get(l.id), agoraBR()), virouCliente: mudouEtapa && novo.etapa === 'fechado', lead: obterLead(l.id) };
}

function registrar(leadId, tipo, texto) {
  db.prepare('INSERT INTO crm_notas (lead_id, tipo, texto) VALUES (?, ?, ?)').run(leadId, tipo, String(texto).slice(0, 2000));
}

export function anotar(leadId, texto) {
  const l = obterLead(leadId);
  const t = String(texto || '').trim();
  if (!t) throw new Error('Escreva a anotação');
  db.prepare("INSERT OR IGNORE INTO crm (lead_id, etapa) VALUES (?, 'respondeu')").run(l.id);
  registrar(l.id, 'nota', t);
  return historico(l.id);
}

export function apagarNota(leadId, notaId) {
  db.prepare("DELETE FROM crm_notas WHERE id = ? AND lead_id = ? AND tipo = 'nota'").run(Number(notaId), Number(leadId));
  return historico(leadId);
}

/** Linha do tempo: anotações, mudanças de etapa, mensagens enviadas e respostas recebidas */
export function historico(leadId) {
  const id = Number(leadId);
  const linhas = [
    ...db.prepare('SELECT id, tipo, texto, em FROM crm_notas WHERE lead_id = ?').all(id).map((n) => ({ id: n.id, tipo: n.tipo, texto: n.texto, em: n.em })),
    ...db.prepare("SELECT canal, para, enviado_em FROM leads_envios WHERE lead_id = ? AND canal NOT LIKE '%falhou'").all(id)
      .map((e) => ({ tipo: 'envio', texto: `${e.canal === 'whatsapp' ? 'Mensagem no WhatsApp' : e.canal === 'email-followup' ? 'Follow-up por e-mail' : 'E-mail enviado'}${e.para ? ` para ${e.para}` : ''}`, em: e.enviado_em })),
    ...db.prepare('SELECT tipo, trecho, registrado_em FROM leads_respostas WHERE lead_id = ?').all(id)
      .map((r) => ({ tipo: 'resposta', texto: r.tipo === 'resposta' ? `Respondeu: ${r.trecho || ''}` : r.tipo === 'sair' ? 'Pediu para não receber mais' : 'E-mail voltou', em: r.registrado_em })),
  ];
  return linhas.sort((a, b) => String(b.em).localeCompare(String(a.em)) || (b.id || 0) - (a.id || 0));
}

/** Para o resumo diário: reuniões de hoje e próximos passos de hoje ou atrasados */
export function pendencias() {
  try { const d = listar(); return { agenda: d.agenda, semPasso: d.semPasso, ativos: d.ativos }; } catch { return { agenda: [], semPasso: 0, ativos: 0 }; }
}
