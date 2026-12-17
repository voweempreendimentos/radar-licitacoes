// TikTok (Content Posting API): publica a imagem 9:16 como post de fotos.
// Configuração por variável de ambiente (Railway): TIKTOK_CLIENT_KEY e TIKTOK_CLIENT_SECRET (do app em developers.tiktok.com).
// A conta do TikTok é ligada uma vez pela tela (botão "Conectar TikTok"); os tokens ficam na tabela config do banco (privado).
// Opcional: TIKTOK_VERIFICACAO = "arquivo.txt|conteudo" (arquivo de verificação do domínio exigido pelo TikTok),
// TIKTOK_PRIVACIDADE = PUBLIC_TO_EVERYONE | MUTUAL_FOLLOW_FRIENDS | FOLLOWER_OF_CREATOR | SELF_ONLY (padrão: o mais aberto que a conta permitir).
import crypto from 'node:crypto';
import { getConfig, setConfig } from './db.js';

const API = 'https://open.tiktokapis.com';
export const configurado = () => !!(process.env.TIKTOK_CLIENT_KEY && process.env.TIKTOK_CLIENT_SECRET);
const SCOPES = 'user.info.basic,video.publish';
const estados = new Map(); // state → expira (proteção do retorno do login)

const lerTokens = () => { try { return JSON.parse(getConfig('tiktok_tokens') || 'null'); } catch { return null; } };
const gravarTokens = (t) => setConfig('tiktok_tokens', JSON.stringify(t));
export const desconectar = () => setConfig('tiktok_tokens', '');
// Arquivo de verificação de propriedade da URL do TikTok (conteúdo público; a variável TIKTOK_VERIFICACAO=nome|conteúdo substitui)
const VERIFICACAO_PADRAO = { nome: 'tiktok1GgcxteS1kedzTWtyoq91OR46vp1sUQ6.txt', conteudo: 'tiktok-developers-site-verification=1GgcxteS1kedzTWtyoq91OR46vp1sUQ6' };
export const verificacao = () => { const [nome, ...resto] = String(process.env.TIKTOK_VERIFICACAO || '').split('|'); return nome && resto.length ? { nome: nome.trim(), conteudo: resto.join('|') } : VERIFICACAO_PADRAO; };

function erroTikTok(j = {}, status = 0) {
  const c = j.error?.code || j.error || '', m = j.error?.message || j.error_description || j.message || `erro ${status}`;
  if (/access_token_invalid|token_expired|invalid_grant/i.test(c)) return 'A conexão com o TikTok expirou: toque em "Conectar TikTok" de novo.';
  if (/scope_not_authorized|scope_permission_missed/i.test(c)) return 'O app do TikTok não tem a permissão de publicar (Content Posting API / video.publish). Confira no portal do TikTok.';
  if (/url_ownership_unverified/i.test(c)) return 'O TikTok exige que o endereço do site esteja verificado no portal do desenvolvedor (URL properties) para baixar a imagem.';
  if (/unaudited_client_can_only_post_to_private_accounts/i.test(c)) return 'O app do TikTok ainda não foi aprovado (auditoria): só posta em conta privada. Deixe a conta privada para testar, ou peça a auditoria no portal.';
  if (/spam_risk|rate_limit/i.test(c)) return 'O TikTok limitou os posts por agora (tente mais tarde).';
  return `TikTok: ${m}${c && c !== m ? ` (${c})` : ''}`;
}

async function pedir(caminho, { token, corpo, form } = {}) {
  let r;
  try {
    r = await fetch(`${API}${caminho}`, { method: 'POST', signal: AbortSignal.timeout(45_000),
      headers: form ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' } : { 'Content-Type': 'application/json; charset=UTF-8', Authorization: `Bearer ${token}` },
      body: form ? new URLSearchParams(form) : JSON.stringify(corpo || {}) });
  } catch (e) { throw Object.assign(new Error(`Não consegui falar com o TikTok (${e.message}).`), { status: 502 }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.error && j.error.code && j.error.code !== 'ok')) throw Object.assign(new Error(erroTikTok(j, r.status)), { status: 400 });
  return j;
}

/** Endereço para o login no TikTok (o retorno chega em /api/tiktok/callback) */
export function urlConectar(redirectUri) {
  if (!configurado()) throw Object.assign(new Error('Falta TIKTOK_CLIENT_KEY e TIKTOK_CLIENT_SECRET no Railway.'), { status: 400 });
  const state = crypto.randomBytes(16).toString('hex'); estados.set(state, Date.now() + 10 * 60_000);
  return `https://www.tiktok.com/v2/auth/authorize/?${new URLSearchParams({ client_key: process.env.TIKTOK_CLIENT_KEY, scope: SCOPES, response_type: 'code', redirect_uri: redirectUri, state })}`;
}

export async function concluirConexao({ code, state, redirectUri }) {
  const ate = estados.get(String(state || '')); estados.delete(String(state || ''));
  if (!ate || ate < Date.now()) throw Object.assign(new Error('O pedido de conexão expirou: tente conectar de novo.'), { status: 400 });
  const j = await pedir('/v2/oauth/token/', { form: { client_key: process.env.TIKTOK_CLIENT_KEY, client_secret: process.env.TIKTOK_CLIENT_SECRET, code, grant_type: 'authorization_code', redirect_uri: redirectUri } });
  if (!j.access_token) throw Object.assign(new Error('O TikTok não devolveu a autorização.'), { status: 400 });
  gravarTokens({ access: j.access_token, refresh: j.refresh_token, openId: j.open_id, expira: Date.now() + (j.expires_in - 120) * 1000, refreshExpira: Date.now() + (j.refresh_expires_in || 31536000) * 1000, em: new Date().toISOString() });
}

async function token() {
  let t = lerTokens();
  if (!t?.access) throw Object.assign(new Error('TikTok não conectado: toque em "Conectar TikTok" primeiro.'), { status: 400 });
  if (t.expira < Date.now()) {
    const j = await pedir('/v2/oauth/token/', { form: { client_key: process.env.TIKTOK_CLIENT_KEY, client_secret: process.env.TIKTOK_CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: t.refresh } });
    t = { ...t, access: j.access_token, refresh: j.refresh_token || t.refresh, expira: Date.now() + (j.expires_in - 120) * 1000 };
    gravarTokens(t);
  }
  return t.access;
}

export async function status() {
  if (!configurado()) return { configurado: false };
  const t = lerTokens();
  if (!t?.access) return { configurado: true, conectado: false };
  try {
    const r = await fetch(`${API}/v2/user/info/?fields=display_name,username`, { headers: { Authorization: `Bearer ${await token()}` }, signal: AbortSignal.timeout(20_000) });
    const j = await r.json().catch(() => ({})), u = j.data?.user || {};
    return { configurado: true, conectado: true, nome: u.display_name || '', usuario: u.username || '' };
  } catch (e) { return { configurado: true, conectado: true, erro: e.message }; }
}

/** Publica a imagem como post de fotos (o TikTok baixa a imagem do endereço público). Devolve o id da publicação e a situação. */
export async function postarFoto({ url, titulo = '', descricao = '' }) {
  const tk = await token();
  const info = await pedir('/v2/post/publish/creator_info/query/', { token: tk });
  const opcoes = info.data?.privacy_level_options || [];
  const quer = process.env.TIKTOK_PRIVACIDADE;
  const privacidade = (quer && opcoes.includes(quer) ? quer : ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'].find((p) => opcoes.includes(p))) || 'SELF_ONLY';
  const j = await pedir('/v2/post/publish/content/init/', { token: tk, corpo: {
    post_info: { title: String(titulo || descricao).replace(/\s+/g, ' ').slice(0, 90), description: String(descricao).slice(0, 4000), privacy_level: privacidade, disable_comment: false, auto_add_music: true },
    source_info: { source: 'PULL_FROM_URL', photo_cover_index: 1, photo_images: [url] }, post_mode: 'DIRECT_POST', media_type: 'PHOTO' } });
  const id = j.data?.publish_id;
  let situacao = 'PROCESSING_DOWNLOAD';
  for (let i = 0; i < 6 && id; i++) {
    await new Promise((ok) => setTimeout(ok, 3000));
    const s = await pedir('/v2/post/publish/status/fetch/', { token: tk, corpo: { publish_id: id } }).catch(() => null);
    situacao = s?.data?.status || situacao;
    if (situacao === 'PUBLISH_COMPLETE') break;
    if (situacao === 'FAILED') throw Object.assign(new Error(`O TikTok recusou a publicação${s?.data?.fail_reason ? ` (${s.data.fail_reason})` : ''}.`), { status: 400 });
  }
  return { id, situacao, privacidade, publicado: situacao === 'PUBLISH_COMPLETE', aviso: privacidade === 'SELF_ONLY' ? 'Saiu como privado (só você vê): o app do TikTok ainda não foi aprovado ou a conta é privada.' : '' };
}
