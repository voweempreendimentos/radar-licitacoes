// Marketing: dados reais da base para montar criativos (posts e stories) com as oportunidades de licitação.
// Só números e licitações públicas do PNCP; nada de logo ou marca de órgão.
import { db } from './db.js';
import { agoraBR } from './licitacoes.js';
import { RAMOS_LISTA } from './cadastro.js';

const TETO = 150e6; // valores acima disso costumam ser erro de digitação no PNCP
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
export const ramos = () => RAMOS_LISTA.map((r, i) => ({ id: i, rotulo: r.rotulo }));

const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const ftsLivre = (q) => (semAcento(q).match(/[\p{L}\p{N}]+/gu) || []).slice(0, 6).map((p) => `"${p}"*`).join(' AND ');
const resumo = (r) => { const d = JSON.parse(r.dados); return { id: d.id, objeto: String(d.objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, '').replace(/\s+/g, ' ').trim(), orgao: d.orgao || '', municipio: d.municipio || '', uf: d.uf || '', valor: d.valor && d.valor < TETO ? d.valor : null, encerramento: d.encerramentoPropostas || r.encerramento || null, modalidade: d.modalidade || '' }; };

/** Números e exemplos para o criativo: por ramo (menu) ou palavra livre, num estado ou no Brasil */
export function dados({ ramo = '', q = '', uf = '', dias = 7 } = {}) {
  const r = RAMOS_LISTA[Number(ramo)];
  const fts = String(q || '').trim() ? ftsLivre(q) : r?.fts || '';
  const rotulo = String(q || '').trim() || r?.rotulo || 'todos os ramos';
  const agora = agoraBR();
  const ate = new Date(Date.parse(`${agora}Z`) + Math.min(30, Math.max(1, Number(dias) || 7)) * 86400_000).toISOString().slice(0, 19);
  const where = ['(l.encerramento IS NULL OR l.encerramento >= ?)'], args = [agora];
  if (fts) { where.push('l.rowid IN (SELECT rowid FROM licitacoes_fts WHERE licitacoes_fts MATCH ?)'); args.push(`objeto : (${fts})`); }
  const ufOk = UFS.includes(String(uf).toUpperCase()) ? String(uf).toUpperCase() : '';
  if (ufOk) { where.push('l.uf = ?'); args.push(ufOk); }
  const w = where.join(' AND ');
  try {
    const tot = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN l.valor < ${TETO} THEN l.valor END), 0) v FROM licitacoes l WHERE ${w}`).get(...args);
    const semana = db.prepare(`SELECT COUNT(*) n FROM licitacoes l WHERE ${w} AND l.encerramento <= ?`).get(...args, ate).n;
    const cidades = db.prepare(`SELECT COUNT(DISTINCT l.municipio || l.uf) n FROM licitacoes l WHERE ${w}`).get(...args).n;
    // exemplos: as maiores que ainda dão tempo (propostas em 3+ dias), sem objetos repetidos
    const daTempo = new Date(Date.parse(`${agora}Z`) + 3 * 86400_000).toISOString().slice(0, 19);
    const vistos = new Set();
    const exemplos = db.prepare(`SELECT l.dados, l.encerramento FROM licitacoes l WHERE ${w} AND l.encerramento >= ? AND l.valor < ${TETO} ORDER BY l.valor DESC LIMIT 40`).all(...args, daTempo).map(resumo)
      .filter((x) => { const k = semAcento(x.objeto).toLowerCase().slice(0, 60); if (vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 8);
    const vistosF = new Set();
    const fechando = db.prepare(`SELECT l.dados, l.encerramento FROM licitacoes l WHERE ${w} AND l.encerramento <= ? ORDER BY l.valor IS NULL, l.valor DESC LIMIT 30`).all(...args, ate).map(resumo)
      .filter((x) => { const k = `${semAcento(x.objeto).toLowerCase().slice(0, 60)}|${x.municipio}`; if (vistosF.has(k)) return false; vistosF.add(k); return true; }).slice(0, 5);
    return { rotulo, uf: ufOk, total: tot.n, valorTotal: tot.v, fechamSemana: semana, dias: Number(dias) || 7, cidades, exemplos, fechando, geradoEm: agora };
  } catch (e) {
    throw Object.assign(new Error('Busca inválida: use palavras simples'), { status: 400 });
  }
}

/** Uma licitação específica (criativo "em destaque") */
export function licitacao(id) {
  const r = db.prepare('SELECT dados, encerramento FROM licitacoes WHERE id = ?').get(String(id));
  if (!r) throw Object.assign(new Error('Licitação não encontrada'), { status: 404 });
  return resumo(r);
}
