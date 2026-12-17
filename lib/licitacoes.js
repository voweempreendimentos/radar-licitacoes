// Sincronização e consulta da cópia local das licitações abertas
import { db, getConfig, setConfig, transacao } from './db.js';
import { UFS, MODALIDADES, abertasBusca, contar } from './pncp.js';
import fs from 'node:fs';
import { acompanhar } from './historico.js';

const municipiosRaw = JSON.parse(fs.readFileSync(new URL('./municipios.json', import.meta.url), 'utf8'));

export const MUNICIPIOS = municipiosRaw.map(([ibge, nome, uf, lat, lon]) => ({ ibge, nome, uf, lat, lon }));

// O PNCP informa datas no horário de Brasília (UTC-3, sem horário de verão), sem fuso
export const agoraBR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 19);

/* ---------------- Sincronização ---------------- */
export const sync = { rodando: false, inicio: null, fim: null, ufsConcluidas: 0, erros: [] };
let timerRepetir;
const listeners = [];
export const aoSincronizar = (fn) => listeners.push(fn);

const upsert = db.prepare(`
  INSERT INTO licitacoes (id, uf, ibge, municipio, modalidade_id, objeto, orgao, publicacao, encerramento, valor, dados, sync_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET uf=excluded.uf, ibge=excluded.ibge, municipio=excluded.municipio,
    modalidade_id=excluded.modalidade_id, objeto=excluded.objeto, orgao=excluded.orgao, publicacao=excluded.publicacao,
    encerramento=excluded.encerramento, valor=excluded.valor, dados=excluded.dados, sync_id=excluded.sync_id`);
const rowidDe = db.prepare('SELECT rowid FROM licitacoes WHERE id = ?');
const ftsIns = db.prepare('INSERT OR REPLACE INTO licitacoes_fts (rowid, objeto, orgao, municipio) VALUES (?, ?, ?, ?)');

const anterior = db.prepare('SELECT valor, dados FROM licitacoes WHERE id = ?');

function salvar(items, syncId) {
  transacao(() => {
    for (const it of items) {
      // Mantém o que já sabíamos e a busca não traz (valor calculado pelos itens, link do portal)
      const ant = anterior.get(it.id);
      if (ant) {
        const d = JSON.parse(ant.dados);
        if (it.valor == null && ant.valor != null) it.valor = ant.valor;
        if (!it.linkSistemaOrigem && d.linkSistemaOrigem) it.linkSistemaOrigem = d.linkSistemaOrigem;
      }
      upsert.run(it.id, it.uf, it.ibge, it.municipio, it.modalidadeId, it.objeto, it.orgao,
        it.publicacao, it.encerramentoPropostas, it.valor, JSON.stringify(it), syncId);
      ftsIns.run(rowidDe.get(it.id).rowid, it.objeto || '', it.orgao || '', it.municipio || '');
    }
  });
}

function removerEncerradas() {
  const agora = agoraBR();
  transacao(() => {
    acompanhar('encerramento IS NOT NULL AND encerramento < ?', [agora]); // vão para o histórico de resultados
    db.prepare('DELETE FROM licitacoes_fts WHERE rowid IN (SELECT rowid FROM licitacoes WHERE encerramento IS NOT NULL AND encerramento < ?)').run(agora);
    db.prepare('DELETE FROM licitacoes WHERE encerramento IS NOT NULL AND encerramento < ?').run(agora);
  });
}

// Tenta uma página algumas vezes (além das tentativas internas) antes de desistir dela
async function pagina(filtro, n) {
  for (let t = 1; ; t++) {
    try { return await abertasBusca({ ...filtro, pagina: n }); }
    catch (e) { if (t >= 3) throw e; await new Promise((r) => setTimeout(r, 5000 * t)); }
  }
}

/** Baixa todas as páginas. Devolve true se TODAS vieram (só então dá para apagar as que sumiram). */
async function baixarTudo(filtro, syncId) {
  const primeira = await pagina(filtro, 1);
  if (primeira.total > 10000 && !filtro.modalidade) {
    // Passa do limite da API: divide por modalidade
    let completo = true;
    for (const m of Object.keys(MODALIDADES)) {
      try { completo = (await baixarTudo({ ...filtro, modalidade: m }, syncId)) && completo; } catch { completo = false; }
    }
    return completo;
  }
  const paginas = Math.min(Math.ceil(primeira.total / 100), 100);
  if (primeira.items.length) salvar(primeira.items.filter((i) => i.id), syncId);
  let completo = true;
  for (let n = 2; n <= paginas; n++) {
    try {
      const r = await pagina(filtro, n);
      if (r.items.length) salvar(r.items.filter((i) => i.id), syncId);
    } catch { completo = false; } // segue para as próximas páginas
  }
  return completo;
}

async function sincronizarUf(uf, syncId) {
  const completo = await baixarTudo({ uf }, syncId);
  if (!completo) throw new Error('algumas páginas não vieram (PNCP instável); tentaremos de novo em breve');
  // Tudo o que não veio nesta rodada saiu da lista de abertas
  transacao(() => {
    acompanhar('uf = ? AND sync_id <> ?', [uf, syncId]); // vão para o histórico de resultados
    db.prepare('DELETE FROM licitacoes_fts WHERE rowid IN (SELECT rowid FROM licitacoes WHERE uf = ? AND sync_id <> ?)').run(uf, syncId);
    db.prepare('DELETE FROM licitacoes WHERE uf = ? AND sync_id <> ?').run(uf, syncId);
  });
}

export async function sincronizar() {
  if (sync.rodando) return;
  Object.assign(sync, { rodando: true, inicio: new Date().toISOString(), ufsConcluidas: 0, erros: [] });
  const syncId = Date.now().toString(36);
  const primeira = !getConfig('ultima_sync');
  console.log('[sync] Iniciando sincronização das licitações abertas…');
  try {
    removerEncerradas();
    // Retoma de onde parou: estados atualizados há pouco (ex.: antes de uma reinicialização) são pulados
    const janela = Number(process.env.SYNC_INTERVAL_MIN || 180) * 60_000 * 0.9;
    const recente = (uf) => { const t = getConfig(`sync_uf_${uf}`); return t && Date.now() - new Date(t).getTime() < janela; };
    const fila = UFS.filter((uf) => !recente(uf));
    sync.ufsConcluidas = UFS.length - fila.length;
    if (sync.ufsConcluidas) console.log(`[sync] Retomando: ${sync.ufsConcluidas} estado(s) já atualizados recentemente`);
    await Promise.all([1, 2, 3].map(async () => {
      while (fila.length) {
        const uf = fila.shift();
        try {
          await sincronizarUf(uf, syncId);
          setConfig(`sync_uf_${uf}`, new Date().toISOString());
        } catch (e) { sync.erros.push(`${uf}: ${e.message}`); }
        sync.ufsConcluidas++;
      }
    }));
    sync.fim = new Date().toISOString();
    setConfig('ultima_sync', sync.fim);
    // Estados que falharam: nova tentativa em 10 min (os que deram certo são pulados)
    if (sync.erros.length) {
      clearTimeout(timerRepetir);
      timerRepetir = setTimeout(() => sincronizar().catch((e) => console.error('[sync]', e.message)), 10 * 60_000);
    }
    console.log(`[sync] Concluída: ${totalAbertas()} licitações abertas${sync.erros.length ? ` (falhas: ${sync.erros.join('; ')})` : ''}`);
  } finally {
    sync.rodando = false;
  }
  for (const fn of listeners) await fn({ primeira }).catch((e) => console.error(e));
}

export const ultimaSync = () => getConfig('ultima_sync');
export const totalAbertas = () => db.prepare('SELECT COUNT(*) n FROM licitacoes').get().n;

/* ---------------- Consulta ---------------- */
function ftsQuery(q) {
  const palavras = (q || '').normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || [];
  return palavras.slice(0, 10).map((p) => `"${p}"*`).join(' AND ');
}

/** Monta WHERE a partir dos filtros */
function filtros(f) {
  // Só o que ainda está recebendo propostas
  const where = ['(l.encerramento IS NULL OR l.encerramento >= ?)'], args = [agoraBR()];
  const fts = ftsQuery(f.q);
  if (fts && f.emItens) {
    // Limita a varredura (palavras muito comuns batem em centenas de milhares de itens)
    const lics = db.prepare(`SELECT DISTINCT i.licitacao_id id FROM (SELECT rowid FROM itens_fts WHERE itens_fts MATCH ? LIMIT 20000) f
      JOIN itens i ON i.rowid = f.rowid`).all(fts).map((r) => r.id);
    where.push('l.id IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify(lics));
  }
  else if (fts) { where.push('l.rowid IN (SELECT rowid FROM licitacoes_fts WHERE licitacoes_fts MATCH ?)'); args.push(fts); }
  if (f.uf) { where.push('l.uf = ?'); args.push(f.uf); }
  if (f.modalidade === 'direta') where.push("l.modalidade_id IN ('8','9')"); // dispensa + inexigibilidade
  else if (f.modalidade) { where.push('l.modalidade_id = ?'); args.push(String(f.modalidade)); }
  if (f.ibge) { where.push('l.ibge = ?'); args.push(String(f.ibge)); }
  if (f.ibges?.length) { where.push(`l.ibge IN (${f.ibges.map(() => '?').join(',')})`); args.push(...f.ibges); }
  if (f.valorMin) { where.push('l.valor >= ?'); args.push(Number(f.valorMin)); }
  if (f.valorMax) { where.push('l.valor <= ?'); args.push(Number(f.valorMax)); }
  if (f.encerraAte) { where.push('l.encerramento <= ?'); args.push(`${f.encerraAte}T23:59:59`); }
  if (f.vistoDepois) { where.push('l.visto_em > ?'); args.push(f.vistoDepois); }
  return { sql: `WHERE ${where.join(' AND ')}`, args };
}

const ORDENS = {
  '-data': 'l.publicacao DESC',
  data: 'l.publicacao ASC',
  encerramento: 'l.encerramento ASC',
  '-valor': 'l.valor IS NULL, l.valor DESC',
  valor: 'l.valor IS NULL, l.valor ASC',
  relevancia: 'l.publicacao DESC',
};

export function buscarLocal(f = {}) {
  const { sql, args } = filtros(f);
  const tam = Math.min(Number(f.tamPagina) || 20, 100);
  const pagina = Math.max(Number(f.pagina) || 1, 1);
  const total = db.prepare(`SELECT COUNT(*) n FROM licitacoes l ${sql}`).get(...args).n;
  const rows = db.prepare(`SELECT l.dados FROM licitacoes l ${sql} ORDER BY ${ORDENS[f.ordenacao] || ORDENS['-data']} LIMIT ? OFFSET ?`)
    .all(...args, tam, (pagina - 1) * tam);
  const items = rows.map((r) => JSON.parse(r.dados));
  const fts = ftsQuery(f.q);
  if (f.emItens && fts) {
    // Mostra quais itens da licitação bateram com a busca
    // Confere item a item (poucos por licitação) com a mesma regra do índice: cada palavra é início de alguma palavra do item
    const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const busca = norm(f.q).match(/[\p{L}\p{N}]+/gu) || [];
    const q = db.prepare('SELECT numero, descricao, quantidade, unidade, valor_unitario valorUnitario FROM itens WHERE licitacao_id = ? ORDER BY numero');
    for (const it of items) {
      it.itensEncontrados = q.all(it.id).filter((i) => {
        const palavras = norm(i.descricao).match(/[\p{L}\p{N}]+/gu) || [];
        return busca.every((w) => palavras.some((p) => p.startsWith(w)));
      }).slice(0, 5);
    }
  }
  return { total, items, fonte: 'local' };
}

/** Licitações abertas (ainda recebendo propostas) que batem com uma expressão FTS5 no objeto: total e exemplos */
export function abertasPorTermos(fts, uf = '', n = 3) {
  const where = ['(l.encerramento IS NULL OR l.encerramento >= ?)', 'l.rowid IN (SELECT rowid FROM licitacoes_fts WHERE licitacoes_fts MATCH ?)'], args = [agoraBR(), `objeto : (${fts})`];
  if (uf) { where.push('l.uf = ?'); args.push(uf); }
  try {
    const total = db.prepare(`SELECT COUNT(*) n FROM licitacoes l WHERE ${where.join(' AND ')}`).get(...args).n;
    const exemplos = db.prepare(`SELECT l.dados FROM licitacoes l WHERE ${where.join(' AND ')} ORDER BY l.encerramento ASC LIMIT ?`).all(...args, n).map((r) => JSON.parse(r.dados));
    return { total, exemplos };
  } catch { return { total: 0, exemplos: [] }; }
}

/** IDs que batem com os filtros (para alertas) */
export function idsQueBatem(f, limite = 5000) {
  const { sql, args } = filtros(f);
  return db.prepare(`SELECT l.id, l.dados FROM licitacoes l ${sql} ORDER BY l.publicacao DESC LIMIT ?`).all(...args, limite);
}

/* ---------------- Perto de você ---------------- */
function distanciaKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function municipiosProximos(lat, lon, raioKm) {
  return MUNICIPIOS.map((m) => ({ ...m, km: distanciaKm({ lat, lon }, m) }))
    .filter((m) => m.km <= raioKm).sort((a, b) => a.km - b.km);
}

export function buscarPerto({ lat, lon, raio = 50, ...f }) {
  const proximos = municipiosProximos(Number(lat), Number(lon), Math.min(Number(raio) || 50, 500));
  if (!proximos.length) return { total: 0, items: [], municipios: [] };
  const kmPorIbge = Object.fromEntries(proximos.map((m) => [m.ibge, m.km]));
  const r = buscarLocal({ ...f, ibges: proximos.map((m) => m.ibge) });
  r.items.forEach((it) => { it.distanciaKm = Math.round(kmPorIbge[it.ibge] ?? 0); });
  r.municipios = proximos.length;
  r.cidadeMaisProxima = `${proximos[0].nome}/${proximos[0].uf}`;
  return r;
}

/* ---------------- Estatísticas do painel ---------------- */
let encerradas = { valor: null, quando: 0 };
async function atualizarEncerradas() {
  try { encerradas = { valor: await contar({ status: 'encerradas' }), quando: Date.now() }; } catch { /* tenta depois */ }
}

export function estatisticas() {
  if (Date.now() - encerradas.quando > 60 * 60_000) { encerradas.quando = Date.now(); atualizarEncerradas(); }
  const agora = agoraBR();
  const dia = agora.slice(0, 10);
  const porUf = Object.fromEntries(UFS.map((uf) => [uf, 0]));
  const abertaSql = 'WHERE encerramento IS NULL OR encerramento >= ?';
  for (const r of db.prepare(`SELECT uf, COUNT(*) n FROM licitacoes ${abertaSql} GROUP BY uf`).all(agora)) if (r.uf in porUf) porUf[r.uf] = r.n;
  const mods = Object.fromEntries(db.prepare(`SELECT modalidade_id m, COUNT(*) n FROM licitacoes ${abertaSql} GROUP BY modalidade_id`).all(agora).map((r) => [r.m, r.n]));
  return {
    abertas: db.prepare('SELECT COUNT(*) n FROM licitacoes WHERE encerramento IS NULL OR encerramento >= ?').get(agora).n,
    vencendoHoje: db.prepare('SELECT COUNT(*) n FROM licitacoes WHERE substr(encerramento, 1, 10) = ? AND encerramento >= ?').get(dia, agora).n,
    publicadasHoje: db.prepare('SELECT COUNT(*) n FROM licitacoes WHERE substr(publicacao, 1, 10) = ?').get(dia).n,
    encerradas: encerradas.valor,
    porUf,
    porModalidade: Object.entries(MODALIDADES).map(([id, nome]) => ({ id, nome, total: mods[id] || 0 })),
    atualizadoEm: ultimaSync(),
    sincronizando: sync.rodando,
    progresso: sync.rodando ? Math.round((sync.ufsConcluidas / UFS.length) * 100) : 100,
  };
}
