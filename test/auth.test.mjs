// Login, sessões, redefinição de senha, limites de tentativas e perfil (sem rede).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-'));
const auth = await import('../lib/auth.js');
const { db } = await import('../lib/db.js');

const resFalsa = () => { const r = { status: null, corpo: null, cab: {}, ouvintes: {} }; r.status = (c) => { r.codigo = c; return r; }; r.json = (o) => { r.corpo = o; return r; }; r.setHeader = (k, v) => { r.cab[k] = v; }; r.on = (e, f) => { r.ouvintes[e] = f; }; return r; };
const chamar = (mw, req) => { const res = resFalsa(); let seguiu = false; mw(req, res, () => { seguiu = true; }); return { res, seguiu }; };

test('cadastro: valida aceite, nome, e-mail, senha e duplicidade; o primeiro usuário vira administrador Pro', () => {
  assert.throws(() => auth.cadastrar({ nome: 'Ana', email: 'ana@x.com', senha: 'senha12345' }), /aceite os Termos/);
  assert.throws(() => auth.cadastrar({ nome: 'A', email: 'ana@x.com', senha: 'senha12345', aceite: true }), /Informe seu nome/);
  assert.throws(() => auth.cadastrar({ nome: 'Ana', email: 'sem-arroba', senha: 'senha12345', aceite: true }), /E-mail inválido/);
  assert.throws(() => auth.cadastrar({ nome: 'Ana', email: 'ana@x.com', senha: 'curta', aceite: true }), /pelo menos 8/);
  const id1 = auth.cadastrar({ nome: 'Ana', email: '  ANA@x.com ', senha: 'senha12345', aceite: true });
  const u1 = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id1);
  assert.equal(u1.email, 'ana@x.com', 'e-mail deve ser normalizado');
  assert.equal(u1.admin, 1); assert.equal(u1.plano, 'pro');
  assert.throws(() => auth.cadastrar({ nome: 'Outra', email: 'ana@x.com', senha: 'senha12345', aceite: true }), /já está cadastrado/);
  const id2 = auth.cadastrar({ nome: 'Beto', email: 'beto@x.com', senha: 'senha12345', aceite: 'on' });
  const u2 = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id2);
  assert.equal(u2.admin, 0); assert.equal(u2.plano, 'gratis');
  assert.ok(!u1.senha_hash.includes('senha12345'), 'a senha não pode ficar em texto puro');
  assert.match(u1.senha_hash, /^[0-9a-f]{32}:[0-9a-f]{128}$/, 'deve guardar salt:scrypt');
});

test('login: senha certa entra, errada e e-mail desconhecido dão a mesma mensagem', () => {
  const id = auth.autenticar({ email: 'ANA@x.com', senha: 'senha12345' });
  assert.ok(id > 0);
  assert.throws(() => auth.autenticar({ email: 'ana@x.com', senha: 'errada123' }), /E-mail ou senha incorretos/);
  assert.throws(() => auth.autenticar({ email: 'ninguem@x.com', senha: 'senha12345' }), /E-mail ou senha incorretos/);
  assert.throws(() => auth.autenticar({}), /E-mail ou senha incorretos/);
});

test('sessão: cookie HttpOnly, carrega o usuário, expira e encerra', () => {
  const id = auth.autenticar({ email: 'ana@x.com', senha: 'senha12345' });
  const token = auth.criarSessao(id);
  assert.match(token, /^[0-9a-f]{64}$/);
  const res = resFalsa(); auth.definirCookie(res, token);
  assert.match(res.cab['Set-Cookie'], /^sid=[0-9a-f]{64}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000/);
  const sair = resFalsa(); auth.definirCookie(sair, null); assert.match(sair.cab['Set-Cookie'], /Max-Age=0/);
  process.env.COOKIE_SECURE = 'true'; const seg = resFalsa(); auth.definirCookie(seg, token); assert.match(seg.cab['Set-Cookie'], /; Secure$/); delete process.env.COOKIE_SECURE;

  const req = { headers: { cookie: `outro=1; sid=${token}` } };
  assert.equal(chamar(auth.carregarUsuario, req).seguiu, true);
  assert.equal(req.usuario.id, id);
  const anonimo = { headers: {} }; chamar(auth.carregarUsuario, anonimo); assert.equal(anonimo.usuario, null);
  const falso = { headers: { cookie: 'sid=' + 'a'.repeat(64) } }; chamar(auth.carregarUsuario, falso); assert.equal(falso.usuario, null);
  db.prepare('UPDATE sessoes SET expira = ? WHERE token = ?').run(new Date(Date.now() - 1000).toISOString(), token);
  const vencida = { headers: { cookie: `sid=${token}` } }; chamar(auth.carregarUsuario, vencida); assert.equal(vencida.usuario, null, 'sessão vencida não pode valer');
  const t2 = auth.criarSessao(id); auth.encerrarSessao(t2);
  const sai = { headers: { cookie: `sid=${t2}` } }; chamar(auth.carregarUsuario, sai); assert.equal(sai.usuario, null);
});

test('permissões: exigirLogin devolve 401 e exigirAdmin devolve 403 para quem não é administrador', () => {
  let r = chamar(auth.exigirLogin, { usuario: null }); assert.equal(r.seguiu, false); assert.equal(r.res.codigo, 401);
  assert.equal(chamar(auth.exigirLogin, { usuario: { id: 1 } }).seguiu, true);
  r = chamar(auth.exigirAdmin, { usuario: { id: 2, admin: 0 } }); assert.equal(r.res.codigo, 403);
  r = chamar(auth.exigirAdmin, { usuario: null }); assert.equal(r.res.codigo, 403);
  assert.equal(chamar(auth.exigirAdmin, { usuario: { id: 1, admin: 1 } }).seguiu, true);
});

test('termos: usuário só aparece como "aceitou" depois de registrar o aceite da versão atual', () => {
  const id = auth.autenticar({ email: 'beto@x.com', senha: 'senha12345' });
  const u = () => auth.usuarioPublico(db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id));
  assert.equal(u().aceitouTermos, false);
  auth.registrarAceite(id, '1.2.3.4'); auth.registrarAceite(id, '1.2.3.4'); // repetir não pode dar erro
  assert.equal(u().aceitouTermos, true);
  assert.equal(u().planoInfo.maxAlertas, 2);
  assert.equal(auth.usuarioPublico(null), null);
  assert.ok(!('senha_hash' in u()), 'a resposta pública nunca leva o hash da senha');
});

test('redefinição de senha: link de uso único, expira, troca a senha e desconecta os aparelhos', () => {
  const id = auth.autenticar({ email: 'beto@x.com', senha: 'senha12345' });
  const sessao = auth.criarSessao(id);
  const token = auth.criarTokenRedefinicao(id);
  assert.throws(() => auth.redefinirSenha('token-errado', 'novasenha123'), /inválido ou expirado/);
  assert.throws(() => auth.redefinirSenha(token, 'curta'), /pelo menos 8/);
  assert.equal(auth.redefinirSenha(token, 'novasenha123'), id);
  assert.throws(() => auth.redefinirSenha(token, 'outrasenha123'), /inválido ou expirado/, 'o link só vale uma vez');
  assert.ok(auth.autenticar({ email: 'beto@x.com', senha: 'novasenha123' }));
  assert.throws(() => auth.autenticar({ email: 'beto@x.com', senha: 'senha12345' }), /incorretos/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessoes WHERE token = ?').get(sessao).n, 0, 'as sessões antigas deveriam cair');
  const velho = auth.criarTokenRedefinicao(id);
  db.prepare('UPDATE redefinicoes_senha SET expira = ?').run(new Date(Date.now() - 1000).toISOString());
  assert.throws(() => auth.redefinirSenha(velho, 'terceirasenha1'), /inválido ou expirado/);
  const a = auth.criarTokenRedefinicao(id), b = auth.criarTokenRedefinicao(id);
  assert.throws(() => auth.redefinirSenha(a, 'quartasenha12'), /inválido ou expirado/, 'pedir outro link invalida o anterior');
  assert.equal(auth.redefinirSenha(b, 'quartasenha12'), id);
});

test('limite de pedidos por IP: bloqueia depois do máximo e é independente por IP', () => {
  const lim = auth.limitarPedidos(3, 15);
  for (let i = 0; i < 3; i++) assert.equal(chamar(lim, { ip: '9.9.9.9' }).seguiu, true);
  const r = chamar(lim, { ip: '9.9.9.9' }); assert.equal(r.seguiu, false); assert.equal(r.res.codigo, 429);
  assert.equal(chamar(lim, { ip: '8.8.8.8' }).seguiu, true);
});

test('limite de tentativas: só conta respostas de erro (10 erradas bloqueiam; as certas não contam)', () => {
  const req = { ip: '7.7.7.7' };
  for (let i = 0; i < 12; i++) { const r = chamar(auth.limitarTentativas, req); if (!r.seguiu) break; r.res.statusCode = i < 10 ? 401 : 200; r.res.ouvintes.finish(); }
  const r = chamar(auth.limitarTentativas, req); assert.equal(r.seguiu, false); assert.equal(r.res.codigo, 429);
  const ok = { ip: '6.6.6.6' };
  for (let i = 0; i < 30; i++) { const c = chamar(auth.limitarTentativas, ok); assert.equal(c.seguiu, true); c.res.statusCode = 200; c.res.ouvintes.finish(); }
});

test('perfil: valida nome e WhatsApp, guarda dados da empresa e troca de senha exige a senha atual', () => {
  const id = auth.autenticar({ email: 'ana@x.com', senha: 'senha12345' });
  const ler = () => db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id);
  assert.throws(() => auth.atualizarPerfil(id, { nome: 'A' }), /Informe seu nome/);
  auth.atualizarPerfil(id, { nome: '  Ana Maria ' }); assert.equal(ler().nome, 'Ana Maria');
  assert.throws(() => auth.atualizarPerfil(id, { whatsapp: '123' }), /WhatsApp inválido/);
  auth.atualizarPerfil(id, { whatsapp: '(48) 99999-8888'.replace(/\D/g, '').replace(/^/, '55') }); assert.equal(ler().whatsapp, '+5548999998888');
  auth.atualizarPerfil(id, { whatsapp: '' }); assert.equal(ler().whatsapp, null);
  auth.atualizarPerfil(id, { empresa: { razao: 'VOWE', cnpj: '00.000.000/0001-00', invasor: 'x', banco: 'y'.repeat(500) } });
  const emp = JSON.parse(ler().empresa); assert.equal(emp.razao, 'VOWE'); assert.equal(emp.banco.length, 200); assert.ok(!('invasor' in emp), 'campo desconhecido não pode entrar');
  assert.throws(() => auth.atualizarPerfil(id, { senhaAtual: 'errada', novaSenha: 'outrasenha123' }), /Senha atual incorreta/);
  assert.throws(() => auth.atualizarPerfil(id, { senhaAtual: 'senha12345', novaSenha: 'curta' }), /pelo menos 8/);
  auth.atualizarPerfil(id, { senhaAtual: 'senha12345', novaSenha: 'senha-nova-123' });
  assert.ok(auth.autenticar({ email: 'ana@x.com', senha: 'senha-nova-123' }));
});
