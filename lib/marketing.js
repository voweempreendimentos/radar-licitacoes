// Marketing: dados reais da base para montar criativos (posts e stories) com as oportunidades de licitação.
// Só números e licitações públicas do PNCP; nada de logo ou marca de órgão.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { db, DATA_DIR } from './db.js';
import * as meta from './meta.js';
import * as tiktokApi from './tiktok.js';
import { agoraBR } from './licitacoes.js';
import { RAMOS_LISTA } from './cadastro.js';

const TETO = 150e6; // valores acima disso costumam ser erro de digitação no PNCP
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
export const ramos = () => RAMOS_LISTA.map((r, i) => ({ id: i, rotulo: r.rotulo }));

const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const ftsLivre = (q) => (semAcento(q).match(/[\p{L}\p{N}]+/gu) || []).slice(0, 6).map((p) => `"${p}"*`).join(' AND ');
const resumo = (r) => { const d = JSON.parse(r.dados); return { id: d.id, objeto: String(d.objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, '').replace(/\s+/g, ' ').trim(), orgao: d.orgao || '', municipio: d.municipio || '', uf: d.uf || '', valor: d.valor && d.valor < TETO ? d.valor : null, encerramento: d.encerramentoPropostas || r.encerramento || null, modalidade: d.modalidade || '' }; };

/** Números e exemplos para o criativo: por ramo (menu) ou palavra livre, num estado ou no Brasil */

/** Mantém as licitações em que o assunto do ramo aparece logo no início do objeto (e não citado de passagem, como "uniformes" dentro de um contrato de vigilância) */
const termosDe = (fts) => [...String(fts || '').matchAll(/"([^"]+)"/g)].map((m) => semAcento(m[1]).toLowerCase()).filter((t) => t.length > 2);
const focoNoInicio = (objeto, termos) => { const t = semAcento(String(objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, '')).toLowerCase().slice(0, 110); return termos.some((k) => t.includes(k)); };
const focadas = (lista, fts) => {
  const termos = termosDe(fts); if (!termos.length) return lista;
  const bons = lista.filter((x) => focoNoInicio(x.objeto, termos));
  return bons.length >= 3 ? bons : lista;
};
const semAcentoMin = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Municípios (como gravados) que correspondem ao texto digitado, ignorando acento e maiúscula */
function municipiosParecidos(texto, where, args) {
  const t = semAcentoMin(texto); if (!t) return [];
  let todos = [];
  try { todos = db.prepare(`SELECT DISTINCT l.municipio m FROM licitacoes l WHERE ${where.join(' AND ')} AND l.municipio <> ''`).all(...args).map((r) => r.m); } catch { return []; }
  const exatos = todos.filter((m) => semAcentoMin(m) === t);
  return exatos.length ? exatos : todos.filter((m) => semAcentoMin(m).includes(t)).slice(0, 60);
}

export function dados({ ramo = '', q = '', uf = '', cidade = '', dias = 7, em = '', painel = false } = {}) {
  // painel: só valores "humanos" (sem registros de preço gigantes) e uma licitação por cidade, para a lista ficar variada
  const teto = painel ? 40e6 : TETO;
  const r = ramo === '' || ramo == null ? undefined : RAMOS_LISTA[Number(ramo)]; // '' = todos os ramos (Number('') seria 0 = o primeiro ramo)
  const fts = String(q || '').trim() ? ftsLivre(q) : r?.fts || '';
  const rotulo = String(q || '').trim() || r?.rotulo || 'todos os ramos';
  // "em": calcula como estará no dia/horário de um post agendado (abertas naquele momento, fecham nos dias seguintes)
  const agora = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(em) && `${em}:00` > agoraBR() ? `${em}:00` : agoraBR();
  const ate = new Date(Date.parse(`${agora}Z`) + Math.min(30, Math.max(1, Number(dias) || 7)) * 86400_000).toISOString().slice(0, 19);
  const where = ['(l.encerramento IS NULL OR l.encerramento >= ?)'], args = [agora];
  if (fts) { where.push('l.rowid IN (SELECT rowid FROM licitacoes_fts WHERE licitacoes_fts MATCH ?)'); args.push(`objeto : (${fts})`); }
  const ufOk = UFS.includes(String(uf).toUpperCase()) ? String(uf).toUpperCase() : '';
  if (ufOk) { where.push('l.uf = ?'); args.push(ufOk); }
  const cid = String(cidade || '').trim().slice(0, 60);
  if (cid) { // sem acento/maiúscula ("ararangua" acha "Araranguá"); nome exato tem prioridade ("Salvador" não puxa "São Salvador do Tocantins")
    const nomes = municipiosParecidos(cid, where, args);
    if (nomes.length) { where.push(`l.municipio IN (${nomes.map(() => '?').join(',')})`); args.push(...nomes); } else { where.push('0'); }
  }
  const w = where.join(' AND ');
  try {
    let tot, fs, semana, cidades;
    const termos = termosDe(fts);
    if (termos.length) { // com assunto: os números contam só as licitações em que o assunto está no início do objeto (como nos exemplos)
      let linhas = db.prepare(`SELECT l.objeto, l.valor, l.municipio, l.uf, l.encerramento FROM licitacoes l WHERE ${w}`).all(...args);
      const bons = linhas.filter((r) => focoNoInicio(r.objeto, termos)); if (bons.length >= 3) linhas = bons;
      const soma = (arr) => arr.reduce((t, r) => t + (r.valor && r.valor < teto ? r.valor : 0), 0), fech = linhas.filter((r) => r.encerramento && r.encerramento <= ate);
      tot = { n: linhas.length, v: soma(linhas) }; fs = { n: fech.length, v: soma(fech) }; cidades = new Set(linhas.map((r) => `${r.municipio}${r.uf}`)).size;
    } else {
      tot = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN l.valor < ${teto} THEN l.valor END), 0) v FROM licitacoes l WHERE ${w}`).get(...args);
      fs = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN l.valor < ${teto} THEN l.valor END), 0) v FROM licitacoes l WHERE ${w} AND l.encerramento <= ?`).get(...args, ate);
      cidades = db.prepare(`SELECT COUNT(DISTINCT l.municipio || l.uf) n FROM licitacoes l WHERE ${w}`).get(...args).n;
    }
    semana = fs.n;
    // exemplos: as maiores que ainda dão tempo (propostas em 3+ dias), sem objetos repetidos
    const daTempo = new Date(Date.parse(`${agora}Z`) + 3 * 86400_000).toISOString().slice(0, 19);
    const vistos = new Set();
    const exemplos = db.prepare(`SELECT l.dados, l.encerramento FROM licitacoes l WHERE ${w} AND l.encerramento >= ? AND l.valor < ${teto} ORDER BY l.valor DESC LIMIT ${painel ? 400 : 60}`).all(...args, daTempo).map(resumo)
      .filter((x, _i, arr) => focadas(arr, fts).includes(x))
      .filter((x) => { const k = painel && !cid ? `${semAcento(x.municipio).toLowerCase()}|${x.uf}` : semAcento(x.objeto).toLowerCase().slice(0, 60); if (vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 12);
    const vistosF = new Set();
    const fechando = db.prepare(`SELECT l.dados, l.encerramento FROM licitacoes l WHERE ${w} AND l.encerramento <= ? ORDER BY (l.valor IS NULL OR l.valor >= ${teto}), l.valor DESC LIMIT 60`).all(...args, ate).map(resumo)
      .filter((x, _i, arr) => focadas(arr, fts).includes(x))
      .filter((x) => { const k = `${semAcento(x.objeto).toLowerCase().slice(0, 60)}|${x.municipio}`; if (vistosF.has(k)) return false; vistosF.add(k); return true; }).slice(0, 12);
    return { rotulo, uf: ufOk, cidade: cid ? (exemplos[0]?.municipio || cid) : '', cidadeUf: cid ? (exemplos[0]?.uf || ufOk) : '', total: tot.n, valorTotal: tot.v, fechamSemana: semana, valorFechando: fs.v, dias: Number(dias) || 7, cidades, exemplos, fechando, geradoEm: agora };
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
export function excluirCampanha(usuarioId, id) { for (const p of JSON.parse(daCampanha(usuarioId, id).posts)) apagarMidia(p.midia); db.prepare('DELETE FROM mkt_campanhas WHERE id = ?').run(Number(id)); return { ok: true }; }

/** Posts ainda não publicados entre duas datas (para a Agenda) */
export function postsNoPeriodo(usuarioId, de, ate) {
  const out = [];
  for (const c of listarCampanhas(usuarioId)) c.posts.forEach((p, i) => { if (!p.publicado && p.dia >= de && p.dia <= ate) out.push({ ...p, campanhaId: c.id, campanha: c.nome, i }); });
  return out;
}

/* ---------- Publicação automática (Instagram / Página do Facebook) ---------- */
const DIR_MIDIA = path.join(DATA_DIR, 'midia');
const NOME_MIDIA = /^[a-f0-9]{32}\.(jpg|mp4)$/;
export const caminhoMidia = (arquivo) => (NOME_MIDIA.test(String(arquivo)) ? path.join(DIR_MIDIA, arquivo) : null);
function apagarMidia(m) { const c = m && caminhoMidia(m.arquivo); if (c) fs.rm(c, { force: true }, () => {}); }
const salvarPosts = (c, posts) => db.prepare('UPDATE mkt_campanhas SET posts = ? WHERE id = ?').run(JSON.stringify(posts), c.id);

// O Instagram é exigente com vídeo (H.264, quadros constantes, faixa de áudio, "faststart"). Se houver ffmpeg no
// servidor, o vídeo do navegador é convertido; sem ffmpeg, vai como veio (MP4) — WebM não é aceito.
let ffmpegOk = null;
execFile(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { timeout: 10_000 }, (err) => { ffmpegOk = !err; });
export const temFfmpeg = () => ffmpegOk;
function converterVideo(entrada, saida) {
  return new Promise((ok) => {
    execFile(process.env.FFMPEG_PATH || 'ffmpeg', ['-y', '-v', 'error', '-i', entrada, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest',
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '30', '-b:v', '6M',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', saida], { timeout: 120_000 }, (err) => ok(!err));
  });
}

/** Guarda a imagem/vídeo de um post (gerado no navegador) num endereço público que a Meta consegue baixar */
export async function guardarMidia(usuarioId, id, i, { buffer, tipoConteudo, base }) {
  const c = daCampanha(usuarioId, id), posts = JSON.parse(c.posts), p = posts[Number(i)];
  if (!p) throw Object.assign(new Error('Post não encontrado'), { status: 404 });
  if (!buffer?.length) throw Object.assign(new Error('Arquivo vazio'), { status: 400 });
  const video = /^video\//.test(tipoConteudo);
  if (!video && tipoConteudo !== 'image/jpeg') throw Object.assign(new Error('Imagem precisa ser JPEG'), { status: 400 });
  if (video && !['video/mp4', 'video/webm'].includes(tipoConteudo)) throw Object.assign(new Error('Vídeo precisa ser MP4'), { status: 400 });
  fs.mkdirSync(DIR_MIDIA, { recursive: true });
  const arquivo = `${crypto.randomBytes(16).toString('hex')}.${video ? 'mp4' : 'jpg'}`, destino = path.join(DIR_MIDIA, arquivo);
  if (video) {
    const tmp = path.join(DIR_MIDIA, `tmp-${arquivo}.${tipoConteudo === 'video/webm' ? 'webm' : 'mp4'}`);
    fs.writeFileSync(tmp, buffer);
    const convertido = await converterVideo(tmp, destino);
    if (!convertido) {
      if (tipoConteudo === 'video/webm') { fs.rmSync(tmp, { force: true }); throw Object.assign(new Error('O Instagram não aceita WebM e o servidor não tem conversor. Grave pelo Chrome atualizado ou pelo Safari (MP4).'), { status: 400 }); }
      fs.renameSync(tmp, destino);
    } else fs.rmSync(tmp, { force: true });
  } else fs.writeFileSync(destino, buffer);
  apagarMidia(p.midia);
  p.midia = { arquivo, tipo: video ? 'video' : 'imagem', base: String(process.env.BASE_URL || process.env.PUBLIC_URL || base).replace(/\/$/, ''), geradoEm: agoraBR() };
  salvarPosts(c, posts);
  return montar({ ...c, posts: JSON.stringify(posts) });
}

/** Posta agora (Instagram e/ou Página do Facebook) uma imagem avulsa gerada no navegador */
export async function postarAgora({ buffer, base, legenda = '', formato = 'feed', instagram = true, facebook = false, tiktok = false }) {
  if ((instagram || facebook) && !meta.configurado()) throw Object.assign(new Error('A publicação automática ainda não está ligada (falta META_TOKEN no Railway).'), { status: 400 });
  if (!buffer?.length) throw Object.assign(new Error('Imagem vazia'), { status: 400 });
  if (!instagram && !facebook && !tiktok) throw Object.assign(new Error('Escolha Instagram, Facebook e/ou TikTok'), { status: 400 });
  fs.mkdirSync(DIR_MIDIA, { recursive: true });
  const arquivo = `${crypto.randomBytes(16).toString('hex')}.jpg`, destino = path.join(DIR_MIDIA, arquivo);
  fs.writeFileSync(destino, buffer);
  const url = `${String(process.env.BASE_URL || process.env.PUBLIC_URL || base).replace(/\/$/, '')}/midia/${arquivo}`, texto = String(legenda || '').slice(0, 2200), out = {};
  try {
    if (instagram) { const r = await meta.igPublicar(await meta.igCriar({ tipo: 'imagem', formato, url, legenda: texto })); out.instagram = r; }
    if (facebook) { if (formato === 'story') out.facebookAviso = 'Story fica só no Instagram (o Facebook recebe apenas posts do feed).'; else out.facebook = await meta.fbPublicar({ tipo: 'imagem', url, legenda: texto }); }
    if (tiktok) { try { out.tiktok = await tiktokApi.postarFoto({ url, titulo: texto.split('\n')[0], descricao: texto }); } catch (e) { out.tiktokErro = e.message; if (!instagram && !facebook) throw e; } }
  } finally { setTimeout(() => fs.rm(destino, { force: true }, () => {}), 30 * 60_000).unref?.(); }
  return out;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
/** Posta agora um MP4 já pronto no disco: Reels no Instagram e vídeo na Página do Facebook. Espera o Instagram terminar de processar. */
export async function postarVideoAgora({ arquivo, base, legenda = '', instagram = true, facebook = false }) {
  if (!meta.configurado()) throw Object.assign(new Error('A publicação automática ainda não está ligada (falta META_TOKEN no Railway).'), { status: 400 });
  if (!instagram && !facebook) throw Object.assign(new Error('Escolha Instagram e/ou Facebook'), { status: 400 });
  if (!arquivo || !fs.existsSync(arquivo)) throw Object.assign(new Error('Vídeo não encontrado'), { status: 400 });
  fs.mkdirSync(DIR_MIDIA, { recursive: true });
  const nome = `${crypto.randomBytes(16).toString('hex')}.mp4`, destino = path.join(DIR_MIDIA, nome);
  fs.copyFileSync(arquivo, destino);
  const url = `${String(process.env.BASE_URL || process.env.PUBLIC_URL || base).replace(/\/$/, '')}/midia/${nome}`, texto = String(legenda || '').slice(0, 2200), out = {};
  try {
    if (instagram) {
      const container = await meta.igCriar({ tipo: 'video', formato: 'feed', url, legenda: texto });
      const passo = Number(process.env.MARKETING_ESPERA_MS || 6000);
      for (let i = 0; ; i++) {
        const st = await meta.igSituacao(container);
        if (st === 'FINISHED') break;
        if (st === 'ERROR' || st === 'EXPIRED') throw new Error('O Instagram não conseguiu processar o vídeo.');
        if (i >= 40) throw Object.assign(new Error('O Instagram demorou demais para processar o vídeo.'), { temporario: true });
        await esperar(passo);
      }
      out.instagram = await meta.igPublicar(container);
    }
    if (facebook) out.facebook = await meta.fbPublicar({ tipo: 'video', url, legenda: texto });
  } finally { setTimeout(() => fs.rm(destino, { force: true }, () => {}), 60 * 60_000).unref?.(); }
  return out;
}

/** Liga/desliga a publicação automática de um post (com a legenda e os destinos) */
export function agendarPost(usuarioId, id, i, { agendado, legenda, instagram = true, facebook = false } = {}) {
  const c = daCampanha(usuarioId, id), posts = JSON.parse(c.posts), p = posts[Number(i)];
  if (!p) throw Object.assign(new Error('Post não encontrado'), { status: 404 });
  if (agendado) {
    if (!p.midia) throw Object.assign(new Error('Gere a peça antes de agendar'), { status: 400 });
    if (!instagram && !facebook) throw Object.assign(new Error('Escolha Instagram e/ou Facebook'), { status: 400 });
    if (p.publicado) throw Object.assign(new Error('Este post já foi publicado'), { status: 400 });
    Object.assign(p, { agendado: true, legenda: String(legenda || '').slice(0, 2200), destinos: { instagram: !!instagram, facebook: !!facebook && p.formato !== 'story' }, situacao: 'agendado', erro: '', tentativas: 0, igContainer: '' });
  } else Object.assign(p, { agendado: false, situacao: p.publicado ? p.situacao : '', igContainer: '' });
  salvarPosts(c, posts);
  return montar({ ...c, posts: JSON.stringify(posts) });
}

/** Tarefa (a cada minuto): publica os posts agendados cuja hora chegou */
let publicando = false;
export async function publicarAgendados() {
  if (publicando || !meta.configurado()) return { feitos: 0 };
  publicando = true;
  let feitos = 0;
  try {
    const agora = agoraBR(), limite = new Date(Date.parse(`${agora}Z`) - 24 * 3600_000).toISOString().slice(0, 16);
    for (const c of db.prepare('SELECT * FROM mkt_campanhas').all()) {
      const posts = JSON.parse(c.posts);
      let mudou = false;
      for (const p of posts) {
        const quando = `${p.dia}T${p.hora}`;
        if (!p.agendado || p.publicado || p.situacao === 'erro' || !p.midia || quando > agora.slice(0, 16)) continue;
        mudou = true;
        if (quando < limite && !p.igContainer) { Object.assign(p, { situacao: 'erro', erro: 'Passou mais de 24 h do horário (o servidor estava fora do ar). Reagende.' }); continue; }
        const url = `${p.midia.base}/midia/${p.midia.arquivo}`, tipo = p.midia.tipo;
        try {
          if (p.destinos?.instagram && !p.igId) {
            if (!p.igContainer) p.igContainer = await meta.igCriar({ tipo, formato: p.formato, url, legenda: p.legenda });
            if (tipo === 'video') {
              const st = await meta.igSituacao(p.igContainer);
              if (st === 'IN_PROGRESS') { p.situacao = 'processando'; continue; } // confere no próximo minuto
              if (st === 'ERROR' || st === 'EXPIRED') { p.igContainer = ''; throw new Error('O Instagram não conseguiu processar o vídeo.'); }
            }
            const r = await meta.igPublicar(p.igContainer);
            Object.assign(p, { igId: r.id, igLink: r.link });
          }
          if (p.destinos?.facebook && !p.fbId) { const r = await meta.fbPublicar({ tipo, url, legenda: p.legenda }); Object.assign(p, { fbId: r.id, fbLink: r.link }); }
          Object.assign(p, { publicado: true, situacao: 'publicado', publicadoEm: agoraBR(), erro: '' });
          feitos++;
        } catch (e) {
          p.tentativas = (p.tentativas || 0) + 1;
          p.erro = e.message;
          if (!e.temporario || p.tentativas >= 5) p.situacao = 'erro';
          console.error('[marketing] publicar', c.id, p.dia, e.message);
        }
      }
      if (mudou) salvarPosts(c, posts);
    }
    // mídias publicadas há mais de 3 dias saem do disco
    const velho = new Date(Date.parse(`${agora}Z`) - 3 * 86400_000).toISOString().slice(0, 19);
    for (const c of db.prepare('SELECT * FROM mkt_campanhas').all()) {
      const posts = JSON.parse(c.posts); let mudou = false;
      for (const p of posts) if (p.publicado && p.midia && p.publicadoEm && p.publicadoEm < velho) { apagarMidia(p.midia); p.midia = null; mudou = true; }
      if (mudou) salvarPosts(c, posts);
    }
  } finally { publicando = false; }
  return { feitos };
}

/** Cidades com licitações abertas (para o campo Cidade do criativo) */
export function cidadesAbertas({ uf = '', q = '' } = {}) {
  const ufOk = UFS.includes(String(uf).toUpperCase()) ? String(uf).toUpperCase() : '', t = semAcentoMin(q).replace(/[%_]/g, '').slice(0, 40);
  if (t.length < 2) return [];
  const args = [agoraBR()]; let w = "(l.encerramento IS NULL OR l.encerramento >= ?) AND l.municipio <> ''";
  if (ufOk) { w += ' AND l.uf = ?'; args.push(ufOk); }
  const nomes = municipiosParecidos(t, [w], args);
  if (!nomes.length) return [];
  return db.prepare(`SELECT l.municipio, l.uf, COUNT(*) n FROM licitacoes l WHERE ${w} AND l.municipio IN (${nomes.map(() => '?').join(',')}) GROUP BY l.municipio, l.uf ORDER BY n DESC LIMIT 12`).all(...args, ...nomes);
}

/** Cidades com mais licitações abertas hoje (para o vídeo da live) */
export function cidadesTop(n = 6) {
  return db.prepare("SELECT l.municipio, l.uf, COUNT(*) n FROM licitacoes l WHERE (l.encerramento IS NULL OR l.encerramento >= ?) AND l.municipio <> '' AND l.valor > 0 GROUP BY l.municipio, l.uf ORDER BY n DESC LIMIT ?").all(agoraBR(), n);
}
