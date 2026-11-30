// Cadastro, login e sessões (cookie HttpOnly)
import crypto from 'node:crypto';
import { db } from './db.js';

const SESSAO_DIAS = 30;

export const PLANOS = {
  gratis: { nome: 'Grátis', maxAlertas: 2, whatsapp: false, maxDocumentos: 10, maxPlanilhas: 3, maxOrcamentos: 3 },
  pro: { nome: 'Pro', maxAlertas: 50, whatsapp: true, maxDocumentos: 300, maxPlanilhas: 200, maxOrcamentos: 200 },
};

function hashSenha(senha, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(senha, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function confereSenha(senha, armazenado) {
  const [salt, hash] = armazenado.split(':');
  const teste = crypto.scryptSync(senha, salt, 64);
  return crypto.timingSafeEqual(teste, Buffer.from(hash, 'hex'));
}

// coluna nova: dados da empresa usados no cabeçalho e na assinatura das propostas
try { db.exec('ALTER TABLE usuarios ADD COLUMN empresa TEXT'); } catch { /* já existe */ }
const CAMPOS_EMPRESA = ['razao', 'cnpj', 'endereco', 'cidade', 'telefone', 'email', 'representante', 'banco', 'validade'];

// Versão atual dos Termos de Uso e da Política de Privacidade (mude a data ao alterar o texto)
export const VERSAO_TERMOS = '2026-11-26';

export function registrarAceite(usuarioId, ip) {
  db.prepare('INSERT OR IGNORE INTO aceites (usuario_id, versao, ip) VALUES (?, ?, ?)').run(usuarioId, VERSAO_TERMOS, ip || null);
}

export function usuarioPublico(u) {
  if (!u) return null;
  return {
    id: u.id, nome: u.nome, email: u.email, plano: u.plano, planoInfo: PLANOS[u.plano] || PLANOS.gratis,
    admin: !!u.admin, whatsapp: u.whatsapp || '', whatsappConfigurado: !!(u.whatsapp && u.callmebot_key),
    aceitouTermos: !!db.prepare('SELECT 1 FROM aceites WHERE usuario_id = ? AND versao = ?').get(u.id, VERSAO_TERMOS),
    empresa: u.empresa ? JSON.parse(u.empresa) : {},
  };
}

export function cadastrar({ nome, email, senha, aceite }) {
  if (aceite !== true && aceite !== 'on' && aceite !== '1') throw new Error('Para criar a conta, aceite os Termos de Uso e a Política de Privacidade');
  nome = String(nome || '').trim();
  email = String(email || '').trim().toLowerCase();
  if (nome.length < 2) throw new Error('Informe seu nome');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('E-mail inválido');
  if (String(senha || '').length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres');
  if (db.prepare('SELECT 1 FROM usuarios WHERE email = ?').get(email)) throw new Error('Este e-mail já está cadastrado');
  // O primeiro usuário cadastrado vira administrador
  const primeiro = db.prepare('SELECT COUNT(*) n FROM usuarios').get().n === 0;
  const r = db.prepare('INSERT INTO usuarios (nome, email, senha_hash, admin, plano) VALUES (?, ?, ?, ?, ?)')
    .run(nome, email, hashSenha(senha), primeiro ? 1 : 0, primeiro ? 'pro' : 'gratis');
  return Number(r.lastInsertRowid);
}

export function autenticar({ email, senha }) {
  const u = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(String(email || '').trim().toLowerCase());
  if (!u || !confereSenha(String(senha || ''), u.senha_hash)) throw new Error('E-mail ou senha incorretos');
  return u.id;
}

export function criarSessao(usuarioId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expira = new Date(Date.now() + SESSAO_DIAS * 86_400_000).toISOString();
  db.prepare('INSERT INTO sessoes (token, usuario_id, expira) VALUES (?, ?, ?)').run(token, usuarioId, expira);
  db.prepare('DELETE FROM sessoes WHERE expira < ?').run(new Date().toISOString());
  return token;
}

export function encerrarSessao(token) {
  if (token) db.prepare('DELETE FROM sessoes WHERE token = ?').run(token);
}

function lerCookie(req, nome) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${nome}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

export function definirCookie(res, token) {
  const seguro = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
  const maxAge = token ? SESSAO_DIAS * 86400 : 0;
  res.setHeader('Set-Cookie', `sid=${token || ''}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${seguro}`);
}

/** Middleware: coloca req.usuario (ou null) */
export function carregarUsuario(req, res, next) {
  const token = lerCookie(req, 'sid');
  req.sessaoToken = token;
  req.usuario = token
    ? db.prepare('SELECT u.* FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token = ? AND s.expira > ?')
      .get(token, new Date().toISOString()) || null
    : null;
  next();
}

export function exigirLogin(req, res, next) {
  if (!req.usuario) return res.status(401).json({ erro: 'Faça login para continuar' });
  next();
}

export function exigirAdmin(req, res, next) {
  if (!req.usuario?.admin) return res.status(403).json({ erro: 'Acesso restrito ao administrador' });
  next();
}

/* ---------- Redefinição de senha ---------- */
const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');

/** Cria um link de uso único, válido por 1 hora */
export function criarTokenRedefinicao(usuarioId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expira = new Date(Date.now() + 60 * 60_000).toISOString();
  db.prepare('DELETE FROM redefinicoes_senha WHERE usuario_id = ? OR expira < ?').run(usuarioId, new Date().toISOString());
  db.prepare('INSERT INTO redefinicoes_senha (token_hash, usuario_id, expira) VALUES (?, ?, ?)').run(sha256(token), usuarioId, expira);
  return token;
}

export function redefinirSenha(token, novaSenha) {
  const r = db.prepare('SELECT * FROM redefinicoes_senha WHERE token_hash = ?').get(sha256(String(token || '')));
  if (!r || r.usado || r.expira < new Date().toISOString()) throw new Error('Link inválido ou expirado. Peça um novo.');
  if (String(novaSenha || '').length < 8) throw new Error('A nova senha precisa ter pelo menos 8 caracteres');
  db.prepare('UPDATE usuarios SET senha_hash = ? WHERE id = ?').run(hashSenha(novaSenha), r.usuario_id);
  db.prepare('UPDATE redefinicoes_senha SET usado = 1 WHERE token_hash = ?').run(r.token_hash);
  db.prepare('DELETE FROM sessoes WHERE usuario_id = ?').run(r.usuario_id); // desconecta outros aparelhos
  return r.usuario_id;
}

/** Limite fixo por IP para rotas sensíveis (ex.: pedir link de senha) */
export function limitarPedidos(max, minutos) {
  const pedidos = new Map(); // um contador por rota
  return (req, res, next) => {
    const agora = Date.now();
    const t = (pedidos.get(req.ip) || []).filter((x) => agora - x < minutos * 60_000);
    if (t.length >= max) return res.status(429).json({ erro: 'Muitas solicitações. Aguarde alguns minutos.' });
    t.push(agora);
    pedidos.set(req.ip, t);
    next();
  };
}

/** Limite de tentativas ERRADAS de login/cadastro por IP (10 a cada 15 min) */
const tentativas = new Map();
export function limitarTentativas(req, res, next) {
  const chave = req.ip;
  const agora = Date.now();
  const t = (tentativas.get(chave) || []).filter((x) => agora - x < 15 * 60_000);
  if (t.length >= 10) return res.status(429).json({ erro: 'Muitas tentativas. Aguarde alguns minutos.' });
  tentativas.set(chave, t);
  res.on('finish', () => { if (res.statusCode >= 400) t.push(Date.now()); });
  next();
}

export function atualizarPerfil(id, { nome, whatsapp, callmebotKey, senhaAtual, novaSenha, empresa }) {
  if (empresa && typeof empresa === 'object') {
    const e = Object.fromEntries(CAMPOS_EMPRESA.map((k) => [k, String(empresa[k] ?? '').trim().slice(0, 200)]));
    db.prepare('UPDATE usuarios SET empresa = ? WHERE id = ?').run(JSON.stringify(e), id);
  }
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id);
  if (nome !== undefined) {
    if (String(nome).trim().length < 2) throw new Error('Informe seu nome');
    db.prepare('UPDATE usuarios SET nome = ? WHERE id = ?').run(String(nome).trim(), id);
  }
  if (whatsapp !== undefined) {
    const tel = String(whatsapp).replace(/[^\d+]/g, '');
    if (tel && !/^\+?\d{12,13}$/.test(tel)) throw new Error('WhatsApp inválido. Use o formato +5511999998888');
    db.prepare('UPDATE usuarios SET whatsapp = ? WHERE id = ?').run(tel ? (tel.startsWith('+') ? tel : `+${tel}`) : null, id);
  }
  if (callmebotKey !== undefined && callmebotKey !== '') {
    db.prepare('UPDATE usuarios SET callmebot_key = ? WHERE id = ?').run(String(callmebotKey).trim(), id);
  }
  if (novaSenha) {
    if (!confereSenha(String(senhaAtual || ''), u.senha_hash)) throw new Error('Senha atual incorreta');
    if (String(novaSenha).length < 8) throw new Error('A nova senha precisa ter pelo menos 8 caracteres');
    db.prepare('UPDATE usuarios SET senha_hash = ? WHERE id = ?').run(hashSenha(novaSenha), id);
  }
}
