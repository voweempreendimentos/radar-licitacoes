// Meta (Instagram + Página do Facebook) pela API oficial (Graph API): publica os posts das campanhas.
// Configuração só por variável de ambiente (no Railway): META_TOKEN = token de acesso da Página (ou de usuário,
// com a Página ligada a um Instagram Profissional). Opcional: META_PAGE_ID (se o token tiver várias páginas).
// Nada de token no banco nem no navegador.

const VER = () => process.env.META_API_VERSION || 'v23.0';
const BASE = () => (process.env.META_GRAPH_URL || 'https://graph.facebook.com').replace(/\/$/, '');
export const configurado = () => !!process.env.META_TOKEN;

function traduzir(e = {}) {
  const c = Number(e.code), msg = String(e.error_user_msg || e.message || 'erro desconhecido');
  if (c === 190) return 'O token da Meta expirou ou é inválido: gere outro e troque META_TOKEN no Railway.';
  if (c === 10 || c === 200 || (c >= 200 && c < 300)) return `Falta permissão no app da Meta (${msg}). Confira instagram_content_publish e pages_manage_posts.`;
  if (c === 4 || c === 17 || c === 32 || c === 613) return 'Limite de uso da Meta atingido: tento de novo mais tarde.';
  if (c === 9007 || c === 2207027) return 'A mídia ainda está sendo processada pelo Instagram.';
  if (c === 36003 || c === 2207009) return 'O Instagram recusou a proporção da imagem/vídeo.';
  if (c === 9004 || c === 2207052) return 'O Instagram não conseguiu baixar a mídia do servidor (o endereço precisa ser público, com https).';
  return `Meta: ${msg}`;
}

async function graph(caminho, { method = 'GET', params = {}, token = process.env.META_TOKEN } = {}) {
  const url = new URL(`${BASE()}/${VER()}/${caminho}`);
  const corpo = new URLSearchParams({ ...params, access_token: token });
  let r;
  try {
    if (method === 'GET') { for (const [k, v] of corpo) url.searchParams.set(k, v); r = await fetch(url, { signal: AbortSignal.timeout(30_000) }); }
    else r = await fetch(url, { method, body: corpo, signal: AbortSignal.timeout(90_000) });
  } catch (e) { throw Object.assign(new Error(`Não consegui falar com a Meta (${e.message}).`), { status: 502, temporario: true }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const c = Number(j.error?.code);
    throw Object.assign(new Error(traduzir(j.error)), { status: 502, meta: j.error, temporario: [1, 2, 4, 17, 32, 613, 9007, 2207027].includes(c) || r.status >= 500 });
  }
  return j;
}

// descobre a Página e o Instagram ligados ao token (guarda 10 min)
let cache = { em: 0, v: null };
export async function contas(forcar = false) {
  if (!configurado()) return { configurado: false };
  if (!forcar && cache.v && Date.now() - cache.em < 10 * 60_000) return cache.v;
  const campos = 'id,name,instagram_business_account{id,username}';
  let pagina = null;
  const me = await graph('me', { params: { fields: 'id,name' } });
  // token de Página: "me" é a própria Página
  try { const p = await graph(me.id, { params: { fields: campos } }); if (p.instagram_business_account || p.id === process.env.META_PAGE_ID) pagina = { ...p, access_token: process.env.META_TOKEN }; } catch { /* é token de usuário */ }
  if (!pagina) {
    const lista = (await graph('me/accounts', { params: { fields: `${campos},access_token`, limit: 50 } })).data || [];
    pagina = lista.find((p) => p.id === process.env.META_PAGE_ID) || lista.find((p) => p.instagram_business_account) || lista[0] || null;
  }
  if (!pagina) throw Object.assign(new Error('O token da Meta não dá acesso a nenhuma Página do Facebook.'), { status: 400 });
  const ig = pagina.instagram_business_account || null;
  cache = { em: Date.now(), v: { configurado: true, pagina: { id: pagina.id, nome: pagina.name }, instagram: ig ? { id: ig.id, usuario: ig.username } : null, tokenPagina: pagina.access_token } };
  return cache.v;
}
/** Versão para mostrar na tela (sem token) */
export async function status() {
  if (!configurado()) return { configurado: false };
  try { const c = await contas(); return { configurado: true, pagina: c.pagina, instagram: c.instagram }; }
  catch (e) { return { configurado: true, erro: e.message }; }
}

/** Instagram: cria o contêiner da mídia. Imagem no feed; story (imagem ou vídeo); vídeo no feed vira Reels. */
export async function igCriar({ tipo, formato, url, legenda }) {
  const c = await contas();
  if (!c.instagram) throw Object.assign(new Error('A Página do Facebook não tem um Instagram Profissional ligado.'), { status: 400 });
  const video = tipo === 'video', params = {};
  if (formato === 'story') Object.assign(params, { media_type: 'STORIES' }, video ? { video_url: url } : { image_url: url });
  else if (video) Object.assign(params, { media_type: 'REELS', video_url: url, caption: legenda, share_to_feed: 'true' });
  else Object.assign(params, { image_url: url, caption: legenda });
  return (await graph(`${c.instagram.id}/media`, { method: 'POST', params, token: c.tokenPagina })).id;
}
/** Situação do processamento (vídeos): FINISHED, IN_PROGRESS, ERROR, EXPIRED, PUBLISHED */
export async function igSituacao(container) {
  const c = await contas();
  return (await graph(container, { params: { fields: 'status_code,status' }, token: c.tokenPagina })).status_code;
}
export async function igPublicar(container) {
  const c = await contas();
  const { id } = await graph(`${c.instagram.id}/media_publish`, { method: 'POST', params: { creation_id: container }, token: c.tokenPagina });
  let link = '';
  try { link = (await graph(id, { params: { fields: 'permalink' }, token: c.tokenPagina })).permalink || ''; } catch { /* stories não têm link */ }
  return { id, link };
}
/** Página do Facebook: foto ou vídeo com a legenda (stories ficam só no Instagram) */
export async function fbPublicar({ tipo, url, legenda }) {
  const c = await contas();
  const r = tipo === 'video'
    ? await graph(`${c.pagina.id}/videos`, { method: 'POST', params: { file_url: url, description: legenda }, token: c.tokenPagina })
    : await graph(`${c.pagina.id}/photos`, { method: 'POST', params: { url, message: legenda }, token: c.tokenPagina });
  return { id: r.post_id || r.id, link: `https://www.facebook.com/${r.post_id || r.id}` };
}
export const _limparCache = () => { cache = { em: 0, v: null }; };
