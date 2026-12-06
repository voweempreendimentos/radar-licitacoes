// Painel: o que importa hoje. Licitações (só nos estados escolhidos) e, para o administrador, o negócio:
// funil, respostas, reajustes a receber, e-mails do dia e clientes.
import { db } from './db.js';
import { agoraBR } from './licitacoes.js';

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
export const ufsValidas = (lista) => [...new Set(String(lista || '').toUpperCase().split(/[\s,;]+/).filter((u) => UFS.includes(u)))];

// valores acima disso são quase sempre erro de digitação do órgão no PNCP (distorcem somas e rankings)
const TETO = 150e6;
const resumoLic = (r) => { const d = JSON.parse(r.dados); return { id: d.id, objeto: String(d.objeto || '').replace(/\s+/g, ' ').slice(0, 200), orgao: d.orgao || '', municipio: d.municipio || '', uf: d.uf || '', valor: d.valor || null, encerramento: d.encerramentoPropostas || r.encerramento || null, modalidade: d.modalidade || '' }; };

/** Números e listas de licitações abertas, só nos estados escolhidos (vazio = Brasil todo) */
export function licitacoes(ufs = []) {
  const agora = agoraBR(), dia = agora.slice(0, 10);
  const em2dias = new Date(Date.parse(`${dia}T00:00:00Z`) + 3 * 86400_000).toISOString().slice(0, 10);
  const ontem = new Date(Date.parse(`${agora}Z`) - 86400_000).toISOString().slice(0, 19);
  const filtroUf = ufs.length ? ` AND uf IN (${ufs.map(() => '?').join(',')})` : '';
  const aberta = `(encerramento IS NULL OR encerramento >= ?)${filtroUf}`;
  const g = (sql, ...a) => db.prepare(sql).get(...a, ...ufs);
  return {
    ufs,
    abertas: g(`SELECT COUNT(*) n FROM licitacoes WHERE ${aberta}`, agora).n,
    valorAbertas: g(`SELECT COALESCE(SUM(valor), 0) v FROM licitacoes WHERE valor < ${TETO} AND ${aberta}`, agora).v,
    vencendoHoje: g(`SELECT COUNT(*) n FROM licitacoes WHERE substr(encerramento, 1, 10) = ? AND encerramento >= ?${filtroUf}`, dia, agora).n,
    publicadasHoje: g(`SELECT COUNT(*) n FROM licitacoes WHERE substr(publicacao, 1, 10) = ?${filtroUf}`, dia).n,
    // propostas fecham até depois de amanhã: as maiores primeiro
    fechando: db.prepare(`SELECT dados, encerramento FROM licitacoes WHERE encerramento >= ? AND encerramento < ? AND (valor IS NULL OR valor < ${TETO})${filtroUf} ORDER BY valor IS NULL, valor DESC LIMIT 6`).all(agora, em2dias, ...ufs).map(resumoLic),
    // publicadas nas últimas 24 h: as maiores primeiro
    novasMaiores: db.prepare(`SELECT dados, encerramento FROM licitacoes WHERE publicacao >= ? AND (encerramento IS NULL OR encerramento >= ?) AND (valor IS NULL OR valor < ${TETO})${filtroUf} ORDER BY valor IS NULL, valor DESC LIMIT 6`).all(ontem, agora, ...ufs).map(resumoLic),
  };
}

/** Favoritos do usuário com propostas fechando nos próximos 3 dias */
export function favoritosFechando(usuarioId) {
  const agora = agoraBR(), ate = new Date(Date.parse(`${agora}Z`) + 3 * 86400_000).toISOString().slice(0, 19);
  return db.prepare(`SELECT l.dados, l.encerramento FROM favoritos f JOIN licitacoes l ON l.id = f.licitacao_id
    WHERE f.usuario_id = ? AND l.encerramento >= ? AND l.encerramento <= ? ORDER BY l.encerramento LIMIT 6`).all(usuarioId, agora, ate).map(resumoLic);
}

// o total de reajustes passa pela análise de cada contrato: guarda por 15 minutos
let cacheReeq = { em: 0, v: null };

/** Números do negócio (só administrador) */
export async function negocio(usuarioId) {
  const crm = await import('./crm.js');
  const clientes = await import('./clientes.js');
  const prospeccao = await import('./prospeccao.js');
  let funil = { agenda: [], ativos: 0, emNegociacao: 0, fechadoValor: 0, semPasso: 0, contagem: {} };
  try { const f = crm.listar(); funil = { agenda: f.agenda.slice(0, 5), totalAgenda: f.agenda.length, ativos: f.ativos, emNegociacao: f.emNegociacao, fechadoValor: f.fechadoValor, semPasso: f.semPasso, contagem: f.contagem }; } catch { /* sem CRM */ }
  const st = Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM leads WHERE tipo <> 'importacao' GROUP BY status").all().map((r) => [r.status, r.n]));
  const novosPorTipo = Object.fromEntries(db.prepare("SELECT CASE WHEN tipo IN ('vencedor', 'empresa', 'reequilibrio') THEN tipo ELSE 'desclassificado' END t, COUNT(*) n FROM leads WHERE status = 'novo' AND tipo <> 'importacao' GROUP BY t").all().map((r) => [r.t, r.n]));
  const respostas24h = db.prepare("SELECT COUNT(*) n FROM leads_respostas WHERE tipo = 'resposta' AND registrado_em >= datetime('now', '-1 day')").get().n;
  const enviadosHoje = db.prepare("SELECT COUNT(*) n FROM leads_envios WHERE canal IN ('email', 'email-followup') AND enviado_em >= datetime('now', '-1 day')").get().n;
  const whatsHoje = db.prepare("SELECT COUNT(*) n FROM leads_envios WHERE canal LIKE 'whats%' AND enviado_em >= datetime('now', '-1 day')").get().n;
  const cfg = prospeccao.oferta();
  if (!cacheReeq.v || Date.now() - cacheReeq.em > 15 * 60_000) {
    try {
      const r = prospeccao.listar({ tipo: 'reequilibrio', status: 'novo' });
      cacheReeq = { em: Date.now(), v: { ...r.reeqTotais, top: r.leads.filter((l) => l.analise?.situacao === 'pendente' && l.analise.confianca?.nivel !== 'baixa').slice(0, 3).map((l) => ({ id: l.id, empresa: l.empresa, orgao: l.licitacao?.orgao || '', uf: l.licitacao?.uf || '', total: l.analise.estimativa.total, confianca: l.analise.confianca?.nivel })) } };
    } catch { cacheReeq = { em: Date.now(), v: null }; }
  }
  let cli = { ativos: 0, mensalidades: 0, aReceber: 0, docsVencendo: 0, cobrancasSemana: 0 };
  try { cli = clientes.listar(usuarioId).painel; } catch { /* sem clientes */ }
  return {
    funil, leads: { novos: st.novo || 0, contatados: st.contatado || 0, responderam: st.respondeu || 0, clientes: st.cliente || 0, novosPorTipo },
    respostas24h, envios: { email: enviadosHoje, limite: cfg.limiteDia, automatico: !!cfg.envioAutomatico, whatsapp: whatsHoje },
    reequilibrio: cacheReeq.v, clientes: cli,
  };
}
