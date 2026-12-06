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

/* ---------- Campanhas: plano de posts por vários dias, com as peças já definidas ---------- */
db.exec(`CREATE TABLE IF NOT EXISTS mkt_campanhas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL, nome TEXT NOT NULL,
  config TEXT NOT NULL, posts TEXT NOT NULL, criado_em TEXT NOT NULL DEFAULT (datetime('now'))
)`);

// em que dias da semana postar (0 = domingo), conforme a quantidade por semana
const DIAS_SEMANA = { 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 7: [1, 2, 3, 4, 5, 6, 0] };
// ordem dos modelos ao longo da campanha (alterna conteúdo de volume, caso concreto e urgência)
const ROTACAO = ['semana', 'destaque', 'numeros', 'fechando', 'reajuste', 'destaque', 'semana', 'destaque', 'fechando', 'numeros'];
// formato e tipo de cada modelo: feed para o que precisa ser lido; story em vídeo para o que é rápido
const PECA = { semana: ['feed', 'imagem', '11:30'], destaque: ['story', 'video', '18:00'], numeros: ['feed', 'video', '11:30'], fechando: ['story', 'video', '18:00'], reajuste: ['feed', 'imagem', '11:30'] };
const diaMais = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

function filtroBase({ ramo, q, uf }) {
  const r = RAMOS_LISTA[Number(ramo)];
  const fts = String(q || '').trim() ? ftsLivre(q) : (ramo !== '' && ramo != null ? r?.fts : '') || '';
  const where = [], args = [];
  if (fts) { where.push('l.rowid IN (SELECT rowid FROM licitacoes_fts WHERE licitacoes_fts MATCH ?)'); args.push(`objeto : (${fts})`); }
  const ufOk = UFS.includes(String(uf || '').toUpperCase()) ? String(uf).toUpperCase() : '';
  if (ufOk) { where.push('l.uf = ?'); args.push(ufOk); }
  return { where, args, ufOk, rotulo: String(q || '').trim() || (ramo !== '' && ramo != null ? r?.rotulo : '') || 'todos os ramos' };
}

/** Monta e guarda uma campanha. As licitações em destaque são escolhidas para ainda estarem abertas no dia do post. */
export function criarCampanha(usuarioId, cfg = {}) {
  const hoje = agoraBR().slice(0, 10);
  const inicio = /^\d{4}-\d{2}-\d{2}$/.test(cfg.inicio || '') && cfg.inicio >= hoje ? cfg.inicio : hoje;
  const semanas = Math.min(4, Math.max(1, Number(cfg.semanas) || 2));
  const porSemana = DIAS_SEMANA[Number(cfg.porSemana)] ? Number(cfg.porSemana) : 5;
  const video = cfg.video !== false, reajuste = cfg.reajuste !== false;
  const tema = ['verde', 'escuro', 'claro', 'azul'].includes(cfg.tema) ? cfg.tema : 'verde';
  const { where, args, ufOk, rotulo } = filtroBase(cfg);
  const fim = diaMais(inicio, semanas * 7 - 1);
  const dias = [];
  for (let d = inicio; d <= fim; d = diaMais(d, 1)) if (DIAS_SEMANA[porSemana].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) dias.push(d);
  const rot = ROTACAO.filter((m) => reajuste || m !== 'reajuste');
  const usadas = new Set(), vistos = new Set();
  const destaque = (dia) => {
    // aberta até pelo menos 3 dias depois do post, a maior que ainda não entrou na campanha
    const w = [...where, 'l.encerramento >= ?', `l.valor < ${TETO}`].join(' AND ');
    for (const r of db.prepare(`SELECT l.dados, l.encerramento FROM licitacoes l WHERE ${w} ORDER BY l.valor DESC LIMIT 60`).all(...args, `${diaMais(dia, 3)}T00:00:00`)) {
      const x = resumo(r), k = semAcento(x.objeto).toLowerCase().slice(0, 60);
      if (usadas.has(x.id) || vistos.has(k)) continue;
      usadas.add(x.id); vistos.add(k); return x;
    }
    return null;
  };
  const posts = [];
  try {
    dias.forEach((dia, i) => {
      let modelo = rot[i % rot.length];
      let lic = null;
      if (modelo === 'destaque') { lic = destaque(dia); if (!lic) modelo = 'semana'; }
      const [formato, tipo, hora] = PECA[modelo];
      posts.push({ dia, hora, modelo, formato, tipo: video ? tipo : 'imagem', licId: lic?.id || '', licTitulo: lic ? lic.objeto.slice(0, 120) : '', publicado: false });
    });
  } catch { throw Object.assign(new Error('Busca inválida: use palavras simples'), { status: 400 }); }
  if (!posts.length) throw Object.assign(new Error('Nenhum dia de post no período escolhido'), { status: 400 });
  const nome = String(cfg.nome || '').trim().slice(0, 80) || `${rotulo[0].toUpperCase()}${rotulo.slice(1)}${ufOk ? ` em ${ufOk}` : ''} · ${inicio.split('-').reverse().slice(0, 2).join('/')}`;
  const config = { ramo: cfg.ramo ?? '', q: String(cfg.q || '').slice(0, 80), uf: ufOk, rotulo, inicio, fim, semanas, porSemana, video, reajuste, tema,
    marca: String(cfg.marca || '').slice(0, 40), contato: String(cfg.contato || '').slice(0, 40) };
  const id = Number(db.prepare('INSERT INTO mkt_campanhas (usuario_id, nome, config, posts) VALUES (?, ?, ?, ?)').run(usuarioId, nome, JSON.stringify(config), JSON.stringify(posts)).lastInsertRowid);
  return obterCampanha(usuarioId, id);
}

const daCampanha = (usuarioId, id) => {
  const c = db.prepare('SELECT * FROM mkt_campanhas WHERE id = ? AND usuario_id = ?').get(Number(id), usuarioId);
  if (!c) throw Object.assign(new Error('Campanha não encontrada'), { status: 404 });
  return c;
};
const montar = (c) => {
  const posts = JSON.parse(c.posts), config = JSON.parse(c.config);
  return { id: c.id, nome: c.nome, config, posts, criadoEm: c.criado_em, total: posts.length, publicados: posts.filter((p) => p.publicado).length };
};
export const obterCampanha = (usuarioId, id) => montar(daCampanha(usuarioId, id));
export const listarCampanhas = (usuarioId) => db.prepare('SELECT * FROM mkt_campanhas WHERE usuario_id = ? ORDER BY id DESC').all(usuarioId).map(montar);
export function marcarPost(usuarioId, id, i, publicado) {
  const c = daCampanha(usuarioId, id), posts = JSON.parse(c.posts);
  if (!posts[Number(i)]) throw Object.assign(new Error('Post não encontrado'), { status: 404 });
  posts[Number(i)].publicado = !!publicado;
  db.prepare('UPDATE mkt_campanhas SET posts = ? WHERE id = ?').run(JSON.stringify(posts), c.id);
  return montar({ ...c, posts: JSON.stringify(posts) });
}
export function excluirCampanha(usuarioId, id) { daCampanha(usuarioId, id); db.prepare('DELETE FROM mkt_campanhas WHERE id = ?').run(Number(id)); return { ok: true }; }

/** Posts ainda não publicados entre duas datas (para a Agenda) */
export function postsNoPeriodo(usuarioId, de, ate) {
  const out = [];
  for (const c of listarCampanhas(usuarioId)) c.posts.forEach((p, i) => { if (!p.publicado && p.dia >= de && p.dia <= ate) out.push({ ...p, campanhaId: c.id, campanha: c.nome, i }); });
  return out;
}
