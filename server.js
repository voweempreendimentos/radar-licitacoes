import fs from 'node:fs';
import express from 'express';

// Carrega .env simples (sem dependência extra) — antes dos outros módulos
if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
}

// Uma falha solta em tarefa de segundo plano (rede do PNCP, ffmpeg, IA…) não pode derrubar o site: registra e segue
process.on('unhandledRejection', (e) => console.error('[erro não tratado]', e?.stack || e));
process.on('uncaughtException', (e) => { console.error('[exceção não tratada]', e?.stack || e); if (e?.code === 'ERR_SERVER_ALREADY_LISTEN' || e?.code === 'EADDRINUSE') process.exit(1); });

const { db, DATA_DIR, getConfig, setConfig } = await import('./lib/db.js');
const saude = await import('./lib/saude.js');
saude.instalar(); // a partir daqui, todo console.error('[tarefa] …') vai para a tela Saúde do sistema
const pncp = await import('./lib/pncp.js');
const lic = await import('./lib/licitacoes.js');
const auth = await import('./lib/auth.js');
const alertas = await import('./lib/alertas.js');
const { enviarWhatsApp, enviarEmail, emailConfigurado } = await import('./lib/notificar.js');
const documentos = await import('./lib/documentos.js');
const lances = await import('./lib/lances.js');
const itensIdx = await import('./lib/itens.js');
const mercado = await import('./lib/mercado.js');
const videoLive = await import('./lib/video-live.js');
const orcamento = await import('./lib/orcamento.js');
const sinapi = await import('./lib/sinapi.js');
const edital = await import('./lib/edital.js');
const pacote = await import('./lib/pacote.js');
const historico = await import('./lib/historico.js');
const prospeccao = await import('./lib/prospeccao.js');
const caixa = await import('./lib/caixa.js');
const resumo = await import('./lib/resumo.js');
const clientes = await import('./lib/clientes.js');
const crm = await import('./lib/crm.js');
const agenda = await import('./lib/agenda.js');
const painel = await import('./lib/painel.js');
const marketing = await import('./lib/marketing.js');
const painelDiario = await import('./lib/painel-diario.js');
const piloto = await import('./lib/piloto.js');
const importacao = await import('./lib/importacao.js');
const radarAuto = await import('./lib/radar-auto.js');
const radarmsg = await import('./lib/radarmsg.js');
const backup = await import('./lib/backup.js');
const backupExterno = await import('./lib/backup-externo.js');
const meta = await import('./lib/meta.js');
const precos = await import('./lib/precos.js');
const cadastro = await import('./lib/cadastro.js');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
// Liga o app Android (TWA) ao site: com isso o app abre em tela cheia, sem barra de endereço.
// A impressão digital é da chave que assina o APK (android/radar.jks, fora do Git); ANDROID_SHA256 troca sem mexer no código.
const ANDROID_SHA256 = (process.env.ANDROID_SHA256 || '94:5D:89:00:16:D8:3B:3A:29:F7:05:9A:86:C8:3F:51:A5:6B:5D:EA:5C:46:BF:AD:64:B5:08:F8:5E:48:FF:EE').split(',').map((x) => x.trim()).filter(Boolean);
app.get('/.well-known/assetlinks.json', (req, res) => res.json([{ relation: ['delegate_permission/common.handle_all_urls'],
  target: { namespace: 'android_app', package_name: 'app.radarlicitacoes.twa', sha256_cert_fingerprints: ANDROID_SHA256 } }]));
app.use(express.static('public'));
// imagens/vídeos dos posts agendados: endereço público (nome aleatório) para a Meta baixar na hora de publicar
app.get('/midia/:arquivo', (req, res) => {
  const v = tiktok.verificacao(); // o TikTok pede o arquivo de verificação dentro de /midia/
  if (v && req.params.arquivo === v.nome) return res.type('text/plain').send(v.conteudo);
  const c = marketing.caminhoMidia(req.params.arquivo);
  if (!c) return res.status(404).end();
  res.sendFile(c, { maxAge: '1h', headers: { 'Content-Type': c.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg' } }, (e) => { if (e && !res.headersSent) res.status(404).end(); });
});
// vídeo story das licitações abertas de hoje (para a live infinita): endereço fixo e público, o arquivo é regerado todo dia
app.get('/live/abertas.mp4', (req, res) => {
  const c = videoLive.caminho();
  if (!c) return res.status(404).type('text/plain').send('Vídeo ainda não gerado.');
  res.set('Cache-Control', 'no-cache'); res.sendFile(c, { headers: { 'Content-Type': 'video/mp4' } }, (e) => { if (e && !res.headersSent) res.status(404).end(); });
});
app.use('/vendor/bootstrap', express.static('node_modules/bootstrap/dist'));
app.use('/vendor/bootstrap-icons', express.static('node_modules/bootstrap-icons/font'));
app.use(auth.carregarUsuario);

// Modo privado (padrão): só quem já tem conta entra; novas contas ficam bloqueadas e toda a API exige login.
// O administrador liga/desliga em Administração. CADASTRO_ABERTO=1 força o modo aberto (testes locais).
const modoPrivado = () => process.env.CADASTRO_ABERTO !== '1' && getConfig('modo_privado') !== '0'
  && !!db.prepare('SELECT 1 FROM usuarios LIMIT 1').get(); // sem nenhum usuário, o primeiro cadastro (administrador) é permitido
const LIVRES_SEM_LOGIN = new Set(['/api/govimport/mercado', '/api/meta', '/api/health', '/api/login', '/api/logout', '/api/me', '/api/cadastro',
  '/api/senha/esqueci', '/api/senha/redefinir', '/api/descadastrar']);
app.use((req, res, next) => {
  if (req.usuario || !req.path.startsWith('/api/') || LIVRES_SEM_LOGIN.has(req.path) || !modoPrivado()) return next();
  res.status(401).json({ erro: 'Entre na sua conta para continuar.', privado: true });
});

// Proteção simples contra CSRF: requisições que alteram dados precisam ser JSON
// (o envio de arquivos usa um cabeçalho próprio, que outro site não consegue mandar sem permissão)
app.use((req, res, next) => {
  const upload = req.method === 'POST' && (['/api/documentos', '/api/orcamentos/ler-planilha', '/api/orcamentos/ler-edital', '/api/sinapi/importar', '/api/marketing/postar'].includes(req.path) || /^\/api\/orcamentos\/\d+\/pacote$/.test(req.path) || /^\/api\/clientes\/\d+\/(documentos|documentos\/auto|declaracoes)$/.test(req.path) || /^\/api\/marketing\/campanhas\/\d+\/posts\/\d+\/midia$/.test(req.path)) && req.get('X-Radar-Upload') === '1';
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && !upload && !req.is('application/json')) {
    return res.status(415).json({ erro: 'Envie JSON' });
  }
  next();
});

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  console.error(err);
  const instavel = /fetch failed|aborted|timeout|HTTP 5\d\d/i.test(err.message || '');
  res.status(err.status || 502).json({ erro: instavel
    ? 'O PNCP (portal do governo) não respondeu agora. Tente de novo em alguns instantes.'
    : err.message || 'Falha ao consultar o PNCP' });
});
const erro400 = (fn) => (req, res) => { try { fn(req, res); } catch (e) { res.status(400).json({ erro: e.message }); } };

/* ---------- Dados gerais ---------- */
app.get('/api/health', (req, res) => {
  // Espaço em disco do banco (para acompanhar o volume do Railway)
  let disco = {};
  try {
    const tam = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
    const base = `${DATA_DIR}/radar.db`;
    const sf = fs.statfsSync(DATA_DIR);
    disco = { bancoMB: Math.round((tam(base) + tam(`${base}-wal`)) / 1048576), livreMB: Math.round((sf.bavail * sf.bsize) / 1048576) };
  } catch { /* sem informação de disco */ }
  res.json({ ok: true, abertas: lic.totalAbertas(), ultimaSync: lic.ultimaSync(), temUsuarios: !!db.prepare('SELECT 1 FROM usuarios LIMIT 1').get(), itens: itensIdx.progresso().percentual, ...disco, email: emailConfigurado(), instagram: meta.configurado(), ffmpeg: marketing.temFfmpeg(), ia: Boolean(process.env.ANTHROPIC_API_KEY),
    historico: (() => { try { const h = historico.resumo(); return { acompanhando: h.acompanhando, precos: h.precos, desertas: h.desertas, pausadoPrecos: h.pausadoPrecos }; } catch { return null; } })() });
});
app.get('/api/meta', (req, res) => res.json({
  ufs: pncp.UFS, modalidades: pncp.MODALIDADES, planos: auth.PLANOS, contato: process.env.CONTATO_EMAIL || '',
  empresa: { nome: process.env.EMPRESA_NOME || 'Radar Licitações', cnpj: process.env.EMPRESA_CNPJ || '', cidade: process.env.EMPRESA_CIDADE || '' },
  versaoTermos: auth.VERSAO_TERMOS, privado: modoPrivado(),
}));
app.post('/api/me/aceite', auth.exigirLogin, (req, res) => { auth.registrarAceite(req.usuario.id, req.ip); res.json(auth.usuarioPublico(req.usuario)); });
app.get('/api/estatisticas', (req, res) => res.json(lic.estatisticas()));
app.get('/api/municipios', (req, res) => {
  const uf = String(req.query.uf || '');
  res.json(lic.MUNICIPIOS.filter((m) => m.uf === uf).map(({ ibge, nome }) => ({ ibge, nome })));
});

/* ---------- Link direto do pregão: a plataforma onde acontece a disputa (cache na própria licitação) ---------- */
app.get('/api/licitacao/portal', wrap(async (req, res) => {
  const id = String(req.query.id || '');
  const { portalDe, buscarLink } = await import('./lib/portais.js');
  const r = db.prepare('SELECT dados FROM licitacoes WHERE id = ?').get(id);
  const f = !r && req.usuario && db.prepare('SELECT dados FROM favoritos WHERE usuario_id = ? AND licitacao_id = ?').get(req.usuario.id, id);
  let d = JSON.parse((r || f)?.dados || '{}'); d.id = d.id || id;
  let portal = portalDe(d);
  if (!portal?.exato) {
    try {
      const l = await buscarLink(id);
      if (l && (l.linkSistemaOrigem || l.plataforma)) {
        d = { ...d, linkSistemaOrigem: l.linkSistemaOrigem || d.linkSistemaOrigem || null, plataforma: l.plataforma || d.plataforma || '' };
        if (r) db.prepare('UPDATE licitacoes SET dados = ? WHERE id = ?').run(JSON.stringify(d), id);
        portal = portalDe(d) || portal;
      }
    } catch { /* PNCP fora do ar: usa o que já sabemos */ }
  }
  res.json({ portal: portal || null });
}));

/* ---------- Uma licitação (base local; se saiu da base de abertas, a cópia guardada na agenda de um cliente) ---------- */
app.get('/api/licitacao', wrap(async (req, res) => {
  const id = String(req.query.id || '');
  const r = db.prepare('SELECT dados FROM licitacoes WHERE id = ?').get(id);
  if (r) return res.json(JSON.parse(r.dados));
  const f = req.usuario && db.prepare('SELECT dados FROM favoritos WHERE usuario_id = ? AND licitacao_id = ?').get(req.usuario.id, id);
  if (f) return res.json(JSON.parse(f.dados));
  // licitação já encerrada: procura no PNCP; se não achar, monta com o que a base de preços guardou
  const m = /^(\d{14})-\d+-(\d+)\/(\d{4})$/.exec(id) || /^(\d{14})-(\d{4})-(\d+)$/.exec(id);
  if (m) {
    const [orgao, ano, seq] = id.includes('/') ? [m[1], m[3], Number(m[2])] : [m[1], m[2], Number(m[3])];
    try {
      const b = await pncp.buscar({ q: id, status: 'todos', tamPagina: 5 }, { retries: 1, ttlMs: 3600_000 });
      const achou = b.items.find((x) => x.orgaoCnpj === orgao && String(x.ano) === String(ano) && Number(x.sequencial) === seq);
      if (achou) return res.json(achou);
    } catch { /* usa a base */ }
    const p = db.prepare('SELECT * FROM precos WHERE licitacao_id = ? LIMIT 1').get(id);
    if (p) {
      const soma = db.prepare('SELECT SUM(valor_estimado * quantidade) v FROM precos WHERE licitacao_id = ?').get(id)?.v || null;
      return res.json({ id, titulo: `${p.modalidade || 'Licitação'} ${seq}/${ano}`, objeto: p.descricao || '', orgao: p.orgao, orgaoCnpj: orgao, unidade: '', municipio: p.municipio, uf: p.uf,
        esfera: p.esfera, modalidade: p.modalidade, situacao: 'Encerrada', ano, sequencial: seq, publicacao: p.data, valor: soma, linkPncp: p.link || `https://pncp.gov.br/app/editais/${orgao}/${ano}/${seq}`, temResultado: true });
    }
  }
  res.status(404).json({ erro: 'Licitação não encontrada (as propostas já podem ter encerrado).' });
}));

/* ---------- Busca ---------- */
app.get('/api/busca', wrap(async (req, res) => {
  const { q, uf, modalidade, municipio, status = 'recebendo_proposta', ordenacao, pagina, tam, valorMin, valorMax, encerraAte } = req.query;
  if (req.query.emItens === '1') {
    // Busca pelo item: só na base local (licitações abertas)
    return res.json({ ...lic.buscarLocal({ q, uf, modalidade, ibge: municipio, ordenacao, pagina, tamPagina: tam, valorMin, valorMax, encerraAte, emItens: true }), itensProgresso: itensIdx.progresso() });
  }
  // Abertas: usa a base local (rápida, com filtros de valor e prazo). Demais: consulta o PNCP ao vivo.
  if (status === 'recebendo_proposta' && lic.ultimaSync()) {
    return res.json(lic.buscarLocal({ q, uf, modalidade, ibge: municipio, ordenacao, pagina, tamPagina: tam, valorMin, valorMax, encerraAte }));
  }
  try {
    if (modalidade === 'direta') { // dispensa + inexigibilidade: duas consultas juntas
      const opc = { retries: 4 }, base = { q, uf, municipio, status, ordenacao: ['-data', 'data', 'relevancia'].includes(ordenacao) ? ordenacao : '-data', pagina, tamPagina: tam };
      const [a, b] = await Promise.all([pncp.buscar({ ...base, modalidade: 8 }, opc), pncp.buscar({ ...base, modalidade: 9 }, opc)]);
      const items = [...a.items, ...b.items].sort((x, y) => (base.ordenacao === 'data' ? 1 : -1) * String(x.publicacao || '').localeCompare(String(y.publicacao || ''))).slice(0, Number(tam) || 20);
      return res.json({ ...a, items, total: (a.total || 0) + (b.total || 0), fonte: 'pncp' });
    }
    const r = await pncp.buscar({ q, uf, modalidade, municipio, status, ordenacao: ['-data', 'data', 'relevancia'].includes(ordenacao) ? ordenacao : '-data', pagina, tamPagina: tam }, { retries: 4 });
    res.json({ ...r, fonte: 'pncp' });
  } catch (err) {
    // PNCP instável durante a primeira carga: mostra o que já existe na base local
    if (status !== 'recebendo_proposta' || lic.totalAbertas() === 0) throw err;
    res.json({ ...lic.buscarLocal({ q, uf, modalidade, ibge: municipio, ordenacao, pagina, tamPagina: tam, valorMin, valorMax, encerraAte }), fonte: 'local-parcial' });
  }
}));

app.get('/api/perto', (req, res) => {
  const { lat, lon } = req.query;
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) return res.status(400).json({ erro: 'Localização inválida' });
  res.json(lic.buscarPerto({ ...req.query, tamPagina: req.query.tam }));
});

const okId = (p) => /^\d{14}$/.test(p.cnpj) && /^\d{4}$/.test(p.ano) && /^\d{1,7}$/.test(p.seq);
app.get('/api/compra/:cnpj/:ano/:seq/itens', wrap(async (req, res) => {
  if (!okId(req.params)) return res.status(400).json({ erro: 'Parâmetros inválidos' });
  res.json(await pncp.itens(req.params.cnpj, req.params.ano, req.params.seq));
}));
// Vencedores por item (só dos itens que já têm resultado no PNCP)
app.get('/api/compra/:cnpj/:ano/:seq/resultados', wrap(async (req, res) => {
  if (!okId(req.params)) return res.status(400).json({ erro: 'Parâmetros inválidos' });
  const { cnpj, ano, seq } = req.params;
  const lista = (await pncp.itens(cnpj, ano, seq)) || [];
  const com = lista.filter((i) => i.temResultado || /homolog/i.test(i.situacaoCompraItemNome || '')).slice(0, 120);
  const porItem = {};
  let k = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (k < com.length) {
      const i = com[k++];
      try {
        const r = (await pncp.resultadosItem(cnpj, ano, seq, i.numeroItem)) || [];
        porItem[i.numeroItem] = r.filter((x) => !x.motivoCancelamento).map((x) => ({ fornecedor: x.nomeRazaoSocialFornecedor, doc: x.niFornecedor, porte: { 1: 'ME', 2: 'EPP', 3: 'Demais' }[x.porteFornecedorId] || '',
          valorUnitario: x.valorUnitarioHomologado, valorTotal: x.valorTotalHomologado, quantidade: x.quantidadeHomologada, data: x.dataResultado }));
      } catch { /* item sem resultado legível */ }
    }
  }));
  res.json({ itensComResultado: com.length, totalItens: lista.length, porItem });
}));
app.get('/api/compra/:cnpj/:ano/:seq/arquivos', wrap(async (req, res) => {
  if (!okId(req.params)) return res.status(400).json({ erro: 'Parâmetros inválidos' });
  res.json(await pncp.arquivos(req.params.cnpj, req.params.ano, req.params.seq));
}));

app.get('/api/compra/:cnpj/:ano/:seq/analise-edital', auth.exigirLogin, wrap(async (req, res) => {
  if (!okId(req.params)) return res.status(400).json({ erro: 'Parâmetros inválidos' });
  const ae = await import('./lib/analise-edital.js');
  const valor = Number(req.query.valor) || null;
  const a = await ae.analisarCompra(req.params.cnpj, req.params.ano, req.params.seq, { forcar: req.query.refazer === '1', valorEstimado: valor, titulo: String(req.query.titulo || '').slice(0, 200) });
  res.json({ ...a, iaDisponivel: ae.iaConfigurada(), texto: req.query.texto === '1' ? ae.resumoTexto(a, String(req.query.titulo || '').slice(0, 120)) : undefined });
}));

app.post('/api/compra/:cnpj/:ano/:seq/perguntar-edital', auth.exigirLogin, express.json(), wrap(async (req, res) => {
  if (!okId(req.params)) return res.status(400).json({ erro: 'Parâmetros inválidos' });
  const ae = await import('./lib/analise-edital.js');
  res.json(await ae.perguntar(req.params.cnpj, req.params.ano, req.params.seq, req.body?.pergunta, { uid: req.usuario.id, titulo: String(req.body?.titulo || '').slice(0, 200) }));
}));

/* ---------- Conta ---------- */
app.get('/api/me', (req, res) => res.json(auth.usuarioPublico(req.usuario)));
app.post('/api/cadastro', auth.limitarTentativas, erro400((req, res) => {
  if (modoPrivado()) return res.status(403).json({ erro: 'O cadastro de novas contas está fechado.' });
  const id = auth.cadastrar(req.body || {});
  auth.registrarAceite(id, req.ip);
  auth.definirCookie(res, auth.criarSessao(id));
  res.status(201).json(auth.usuarioPublico(db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)));
}));
app.post('/api/login', auth.limitarTentativas, erro400((req, res) => {
  const id = auth.autenticar(req.body || {});
  auth.definirCookie(res, auth.criarSessao(id));
  res.json(auth.usuarioPublico(db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)));
}));
const baseUrl = (req) => (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
const linkRedefinicao = (req, token) => `${baseUrl(req)}/#redefinir?token=${token}`;

app.post('/api/senha/esqueci', auth.limitarPedidos(5, 15), wrap(async (req, res) => {
  if (!emailConfigurado()) {
    return res.status(503).json({ erro: 'O envio de e-mails ainda não foi configurado. Peça ao administrador um link para redefinir sua senha.' });
  }
  const email = String(req.body?.email || '').trim().toLowerCase();
  const u = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(email);
  if (u) {
    const link = linkRedefinicao(req, auth.criarTokenRedefinicao(u.id));
    await enviarEmail(u.email, 'Redefinir sua senha — Radar Licitações', `<div style="font-family:Arial,sans-serif;max-width:520px">
      <h2 style="color:#0f766e">Redefinir senha</h2><p>Olá, ${u.nome.replace(/[<>&]/g, '')}.</p>
      <p>Recebemos um pedido para redefinir a senha da sua conta no Radar Licitações.</p>
      <p><a href="${link}" style="background:#0f766e;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">Criar nova senha</a></p>
      <p style="color:#666;font-size:13px">O link vale por 1 hora e só pode ser usado uma vez. Se você não pediu, ignore este e-mail.</p></div>`);
  }
  // Mesma resposta exista ou não a conta, para não revelar quem é cadastrado
  res.json({ ok: true, mensagem: 'Se este e-mail estiver cadastrado, enviamos um link para criar uma nova senha. Confira também o spam.' });
}));
app.post('/api/senha/redefinir', auth.limitarTentativas, erro400((req, res) => {
  const id = auth.redefinirSenha(req.body?.token, req.body?.senha);
  auth.definirCookie(res, auth.criarSessao(id));
  res.json(auth.usuarioPublico(db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)));
}));

app.post('/api/logout', (req, res) => {
  auth.encerrarSessao(req.sessaoToken);
  auth.definirCookie(res, null);
  res.json({ ok: true });
});
app.put('/api/me', auth.exigirLogin, erro400((req, res) => {
  auth.atualizarPerfil(req.usuario.id, req.body || {});
  res.json(auth.usuarioPublico(db.prepare('SELECT * FROM usuarios WHERE id = ?').get(req.usuario.id)));
}));
app.delete('/api/me', auth.exigirLogin, (req, res) => {
  if (req.usuario.admin && db.prepare('SELECT COUNT(*) n FROM usuarios WHERE admin = 1').get().n === 1) {
    return res.status(400).json({ erro: 'Você é o único administrador e não pode excluir sua conta' });
  }
  db.prepare('DELETE FROM usuarios WHERE id = ?').run(req.usuario.id);
  documentos.removerPastaUsuario(req.usuario.id);
  auth.definirCookie(res, null);
  res.status(204).end();
});
app.post('/api/me/testar-whatsapp', auth.exigirLogin, wrap(async (req, res) => {
  const u = req.usuario;
  if (!u.whatsapp || !u.callmebot_key) return res.status(400).json({ erro: 'Salve o número e a chave primeiro' });
  await enviarWhatsApp(u.whatsapp, u.callmebot_key, '✅ Radar Licitações: seu WhatsApp está configurado para receber alertas!');
  res.json({ ok: true });
}));

/* ---------- Favoritos ---------- */
app.get('/api/favoritos', auth.exigirLogin, (req, res) => {
  res.json(db.prepare('SELECT dados FROM favoritos WHERE usuario_id = ? ORDER BY criado_em DESC').all(req.usuario.id).map((r) => JSON.parse(r.dados)));
});
app.post('/api/favoritos', auth.exigirLogin, erro400((req, res) => {
  const it = req.body || {};
  if (!it.id || typeof it.id !== 'string') throw new Error('Licitação inválida');
  db.prepare('INSERT OR REPLACE INTO favoritos (usuario_id, licitacao_id, dados) VALUES (?, ?, ?)').run(req.usuario.id, it.id, JSON.stringify(it).slice(0, 20000));
  res.status(201).json({ ok: true });
}));
app.delete('/api/favoritos', auth.exigirLogin, (req, res) => {
  db.prepare('DELETE FROM favoritos WHERE usuario_id = ? AND licitacao_id = ?').run(req.usuario.id, String(req.query.id || ''));
  res.status(204).end();
});

/* ---------- Alertas ---------- */
app.get('/api/alertas', auth.exigirLogin, (req, res) => res.json(alertas.listar(req.usuario.id)));
app.post('/api/alertas', auth.exigirLogin, erro400((req, res) => res.status(201).json(alertas.criar(req.usuario, req.body || {}))));
app.get('/api/alertas/:id/whatsapp', auth.exigirLogin, erro400((req, res) => res.json(alertas.mensagemWhatsApp(req.usuario.id, req.params.id))));
app.delete('/api/alertas/:id', auth.exigirLogin, (req, res) => { alertas.remover(req.usuario.id, Number(req.params.id)); res.status(204).end(); });

/* ---------- Documentos da empresa ---------- */
const erroStatus = (fn) => (req, res) => { try { fn(req, res); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); } };
app.get('/api/documentos/tipos', (req, res) => res.json(documentos.TIPOS));
app.get('/api/documentos', auth.exigirLogin, (req, res) => res.json(documentos.listar(req.usuario.id)));
app.post('/api/documentos', auth.exigirLogin,
  express.raw({ type: () => true, limit: documentos.TAMANHO_MAX + 1024 }),
  erroStatus((req, res) => {
    const mime = String(req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    res.status(201).json(documentos.salvar(req.usuario, req.query, req.query.nome, mime, req.body));
  }));
app.put('/api/documentos/:id', auth.exigirLogin, erroStatus((req, res) => res.json(documentos.atualizar(req.usuario.id, req.params.id, req.body || {}))));
app.delete('/api/documentos/:id', auth.exigirLogin, erroStatus((req, res) => { documentos.remover(req.usuario.id, req.params.id); res.status(204).end(); }));
app.get('/api/documentos/:id/arquivo', auth.exigirLogin, erroStatus((req, res) => {
  const a = documentos.arquivo(req.usuario.id, req.params.id);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'");
  res.setHeader('Content-Type', a.mime);
  const inline = req.query.ver === '1' && (a.mime === 'application/pdf' || a.mime.startsWith('image/'));
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
  res.sendFile(a.caminho, (err) => { if (err && !res.headersSent) res.status(404).json({ erro: 'Arquivo não encontrado' }); });
}));

/* ---------- Assistente de lances ---------- */
app.get('/api/lances', auth.exigirLogin, (req, res) => res.json(lances.listar(req.usuario.id)));
app.post('/api/lances', auth.exigirLogin, erroStatus((req, res) => res.status(201).json(lances.criar(req.usuario, req.body || {}))));
app.get('/api/lances/:id', auth.exigirLogin, erroStatus((req, res) => res.json(lances.obter(req.usuario.id, req.params.id))));
app.put('/api/lances/:id', auth.exigirLogin, erroStatus((req, res) => res.json(lances.atualizar(req.usuario.id, req.params.id, req.body || {}))));
app.delete('/api/lances/:id', auth.exigirLogin, erroStatus((req, res) => { lances.remover(req.usuario.id, req.params.id); res.status(204).end(); }));
app.post('/api/lances/:id/registros', auth.exigirLogin, erroStatus((req, res) => res.status(201).json(lances.registrarLance(req.usuario.id, req.params.id, req.body || {}))));
app.delete('/api/lances/:id/registros/:rid', auth.exigirLogin, erroStatus((req, res) => res.json(lances.removerLance(req.usuario.id, req.params.id, req.params.rid))));

/* ---------- Orçamento ---------- */
app.get('/api/orcamentos/referencia-bdi', (req, res) => res.json(orcamento.REFERENCIA_TCU));
app.get('/api/orcamentos', auth.exigirLogin, (req, res) => res.json(orcamento.listar(req.usuario.id)));
app.post('/api/orcamentos', auth.exigirLogin, erroStatus((req, res) => res.status(201).json(orcamento.criar(req.usuario, req.body || {}))));
app.post('/api/orcamentos/ler-planilha', auth.exigirLogin, express.raw({ type: () => true, limit: 10 * 1024 * 1024 }), wrap(async (req, res) => {
  try { res.json(await orcamento.lerPlanilha(req.body, String(req.query.nome || ''))); }
  catch (e) { res.status(400).json({ erro: `Não consegui ler a planilha: ${e.message}` }); }
}));
app.post('/api/orcamentos/ler-edital', auth.exigirLogin, auth.limitarPedidos(30, 60), express.raw({ type: () => true, limit: 40 * 1024 * 1024 }), wrap(async (req, res) => {
  try { res.json(await edital.lerEdital(req.body)); }
  catch (e) { res.status(400).json({ erro: `Não consegui ler o PDF: ${e.message}` }); }
}));
app.post('/api/orcamentos/:id/pacote', auth.exigirLogin, auth.limitarPedidos(40, 60), express.raw({ type: () => true, limit: 60 * 1024 * 1024 }), wrap(async (req, res) => {
  try {
    const r = await pacote.lerPacote(String(req.query.nome || 'arquivo'), req.body);
    const o = orcamento.aplicarPacote(req.usuario.id, req.params.id, r);
    res.json({ arquivos: r.arquivos, origemItens: r.origemItens, itensLidos: r.itens.length, totalItens: r.totalItens, confereComEstimado: r.confereComEstimado, outrasFontes: r.outrasFontes, orcamento: o });
  } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
}));
app.get('/api/orcamentos/:id/pdf', auth.exigirLogin, wrap(async (req, res) => {
  try {
    const { buf, nome } = await orcamento.pdfDe(req.usuario.id, req.params.id, req.query.tipo === 'proposta' ? 'proposta' : 'orcamento', auth.usuarioPublico(req.usuario).empresa);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.ver === '1' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(nome)}`);
    res.send(buf);
  } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
}));
app.post('/api/orcamentos/:id/sinapi', auth.exigirLogin, erroStatus((req, res) => res.json(orcamento.aplicarSinapi(req.usuario.id, req.params.id, req.body || {}))));
app.get('/api/orcamentos/:id', auth.exigirLogin, erroStatus((req, res) => res.json(orcamento.obter(req.usuario.id, req.params.id))));
app.put('/api/orcamentos/:id', auth.exigirLogin, erroStatus((req, res) => res.json(orcamento.atualizar(req.usuario.id, req.params.id, req.body || {}))));
app.delete('/api/orcamentos/:id', auth.exigirLogin, erroStatus((req, res) => { orcamento.remover(req.usuario.id, req.params.id); res.status(204).end(); }));
app.get('/api/orcamentos/:id/excel', auth.exigirLogin, wrap(async (req, res) => {
  try {
    const { buf, nome } = await orcamento.excelDe(req.usuario.id, req.params.id, req.query.tipo === 'proposta' ? 'proposta' : 'orcamento');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(nome)}`);
    res.send(Buffer.from(buf));
  } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
}));

/* ---------- Base SINAPI ---------- */
app.get('/api/sinapi/bases', auth.exigirLogin, (req, res) => res.json(sinapi.bases()));
app.get('/api/sinapi/pesquisar', auth.exigirLogin, (req, res) => {
  const { q, uf, referencia, regime } = req.query;
  res.json(sinapi.pesquisar(q, { uf, referencia, regime }));
});
app.post('/api/sinapi/importar', auth.exigirAdmin, express.raw({ type: () => true, limit: 120 * 1024 * 1024 }), wrap(async (req, res) => {
  const { uf, referencia, regime, nome } = req.query;
  try { res.json(await sinapi.importar(req.body, String(nome || ''), { uf, referencia, regime })); }
  catch (e) { res.status(400).json({ erro: e.message }); }
}));
app.delete('/api/sinapi/bases', auth.exigirAdmin, (req, res) => {
  const { uf, referencia, regime } = req.query;
  res.json({ removidos: sinapi.removerBase({ uf, referencia, regime }) });
});

/* ---------- Análise de mercado ---------- */
app.post('/api/mercado', auth.exigirLogin, auth.limitarPedidos(30, 60), erroStatus((req, res) => res.status(202).json(mercado.iniciar(req.usuario.id, req.body || {}))));
app.post('/api/agente/precos', auth.exigirLogin, auth.limitarPedidos(20, 60), wrap(async (req, res) => {
  const ag = await import('./lib/agente-precos.js');
  const h = Array.isArray(req.body?.historico) ? req.body.historico.slice(-8).map((m) => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', content: String(m?.content || '').slice(0, 4000) })) : [];
  try { res.json({ ...(await ag.conversar(req.usuario.id, req.body?.mensagem, h)), iaDisponivel: ag.iaConfigurada() }); }
  catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
}));
app.get('/api/oportunidades', auth.exigirLogin, auth.limitarPedidos(60, 60), wrap(async (req, res) => {
  const op = await import('./lib/oportunidades.js');
  const q = req.query;
  res.json(op.listar(req.usuario.id, { q: String(q.q || ''), uf: String(q.uf || ''), ibge: String(q.ibge || ''), direta: q.todas !== '1', margem: Number(q.margem ?? 20), ordem: String(q.ordem || 'prazo') }));
}));
app.post('/api/agentes/equipe', auth.exigirLogin, auth.limitarPedidos(10, 60), wrap(async (req, res) => {
  const eq = await import('./lib/agentes-equipe.js');
  try { res.status(202).json(eq.iniciar(req.usuario.id, req.body || {})); } catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
}));
app.get('/api/agentes/equipe/:id', auth.exigirLogin, wrap(async (req, res) => {
  const eq = await import('./lib/agentes-equipe.js');
  try { res.json(eq.consultar(req.usuario.id, req.params.id)); } catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
}));
app.get('/api/mercado/minhas', auth.exigirLogin, (req, res) => res.json(mercado.minhasGrandes(req.usuario.id)));
app.get('/api/mercado/mais-comprados', auth.exigirLogin, async (req, res) => {
  try { res.json(await mercado.maisComprados({ uf: String(req.query.uf || ''), ordem: String(req.query.ordem || '') })); }
  catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
});
app.get('/api/mercado/:id', auth.exigirLogin, erroStatus((req, res) => res.json(mercado.consultar(req.usuario.id, req.params.id))));

/* ---------- Administração ---------- */
app.get('/api/admin/usuarios', auth.exigirAdmin, (req, res) => {
  res.json(db.prepare(`SELECT u.id, u.nome, u.email, u.plano, u.admin, u.criado_em,
    (SELECT COUNT(*) FROM alertas a WHERE a.usuario_id = u.id) alertas FROM usuarios u ORDER BY u.id DESC`).all());
});
app.put('/api/admin/usuarios/:id', auth.exigirAdmin, erro400((req, res) => {
  const { plano } = req.body || {};
  if (!auth.PLANOS[plano]) throw new Error('Plano inválido');
  db.prepare('UPDATE usuarios SET plano = ? WHERE id = ?').run(plano, Number(req.params.id));
  res.json({ ok: true });
}));
app.post('/api/admin/usuarios/:id/link-senha', auth.exigirAdmin, (req, res) => {
  const u = db.prepare('SELECT id FROM usuarios WHERE id = ?').get(Number(req.params.id));
  if (!u) return res.status(404).json({ erro: 'Usuário não encontrado' });
  res.json({ link: linkRedefinicao(req, auth.criarTokenRedefinicao(u.id)), validade: '1 hora' });
});
app.get('/api/admin/privado', auth.exigirAdmin, (req, res) => res.json({ privado: modoPrivado(), forcadoAberto: process.env.CADASTRO_ABERTO === '1' }));
app.put('/api/admin/privado', auth.exigirAdmin, (req, res) => { setConfig('modo_privado', req.body?.privado ? '1' : '0'); res.json({ privado: modoPrivado() }); });
app.get('/api/admin/sync', auth.exigirAdmin, (req, res) => res.json({ ...lic.sync, ultimaSync: lic.ultimaSync(), abertas: lic.totalAbertas(), itens: itensIdx.progresso(), historico: historico.resumo() }));
app.post('/api/admin/sync', auth.exigirAdmin, (req, res) => { lic.sincronizar(); res.json({ ok: true }); });

/* ---------- Orçamento de produtos e materiais (calculadora de preço com impostos) ---------- */
const meuP = (fn) => [auth.exigirLogin, async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); } }];
app.get('/api/precos', ...meuP((req, res) => res.json(precos.listar(req.usuario.id))));
app.post('/api/precos', ...meuP((req, res) => res.status(201).json(precos.criar(req.usuario.id, req.body || {}))));
app.post('/api/precos/ler-texto', ...meuP((req, res) => res.json(precos.itensDeTexto(req.body?.texto))));
app.get('/api/precos/:id', ...meuP((req, res) => res.json(precos.obter(req.usuario.id, req.params.id))));
app.put('/api/precos/:id', ...meuP((req, res) => res.json(precos.atualizar(req.usuario.id, req.params.id, req.body || {}))));
app.delete('/api/precos/:id', ...meuP((req, res) => { precos.remover(req.usuario.id, req.params.id); res.status(204).end(); }));
app.get('/api/precos/:id/pdf', ...meuP((req, res) => {
  const o = precos.obter(req.usuario.id, req.params.id);
  const doc = precos.gerarPdf(o, auth.usuarioPublico(req.usuario).empresa || {});
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="proposta-de-precos.pdf"; filename*=UTF-8''${encodeURIComponent(`Proposta de precos - ${o.titulo}`.slice(0, 100))}.pdf`);
  doc.pipe(res);
}));
app.get('/api/precos/:id/excel', ...meuP(async (req, res) => {
  const o = precos.obter(req.usuario.id, req.params.id);
  const buf = await precos.gerarExcel(o);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="formacao-de-preco.xlsx"; filename*=UTF-8''${encodeURIComponent(`Formacao de preco - ${o.titulo}`.slice(0, 100))}.xlsx`);
  res.send(Buffer.from(buf));
}));
// manda custos e percentuais para o Assistente de lances (preço mínimo e alvo de cada item)
app.post('/api/precos/:id/lances', ...meuP((req, res) => res.status(201).json(lances.criar(req.usuario, precos.paraLances(precos.obter(req.usuario.id, req.params.id))))));

/* ---------- Área de clientes ---------- */
const meu = (fn) => [auth.exigirLogin, (req, res) => { try { fn(req, res); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); } }];
// Agenda dos clientes e painel
app.get('/api/agenda', ...meuP(async (req, res) => res.json(await agenda.eventos(req.usuario.id, { de: String(req.query.de || ''), ate: String(req.query.ate || ''), cliente: String(req.query.cliente || '') }))));
app.get('/api/clientes/:id/licitacoes', ...meu((req, res) => res.json(agenda.doCliente(req.usuario.id, req.params.id))));
app.post('/api/clientes/:id/licitacoes', ...meu((req, res) => res.status(201).json(agenda.vincular(req.usuario.id, req.params.id, req.body?.licitacaoId))));
const enviarZip = (res, r) => res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(r.nome)}` }).send(r.buffer);
app.get('/api/clientes/:id/licitacoes/:lid/arquivos.zip', auth.exigirLogin, async (req, res) => { try { enviarZip(res, await agenda.arquivosZip(req.usuario.id, req.params.id, req.params.lid)); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); } });
app.get('/api/clientes/:id/documentos.zip', auth.exigirLogin, async (req, res) => { try { enviarZip(res, await clientes.zipDocumentos(req.usuario.id, req.params.id)); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); } });
app.get('/api/clientes/:id/licitacoes/:lid/portal', auth.exigirLogin, async (req, res) => { try { res.json({ portal: await agenda.portal(req.usuario.id, req.params.id, req.params.lid) }); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); } });
app.put('/api/clientes/:id/licitacoes/:lid', ...meu((req, res) => res.json(agenda.atualizar(req.usuario.id, req.params.id, req.params.lid, req.body || {}))));
app.delete('/api/clientes/:id/licitacoes/:lid', ...meu((req, res) => res.json(agenda.remover(req.usuario.id, req.params.id, req.params.lid))));
app.get('/api/agenda/licitacao', ...meu((req, res) => res.json(agenda.clientesDaLicitacao(req.usuario.id, String(req.query.id || '')))));
app.get('/api/painel', ...meuP(async (req, res) => {
  const ufs = painel.ufsValidas(req.query.ufs);
  const de = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const ate = new Date(Date.parse(`${de}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
  res.json({ licitacoes: painel.licitacoes(ufs), favoritos: painel.favoritosFechando(req.usuario.id), agenda: (await agenda.eventos(req.usuario.id, { de, ate })).eventos.slice(0, 12),
    negocio: req.usuario.admin ? await painel.negocio(req.usuario.id) : null });
}));
app.get('/api/clientes', ...meu((req, res) => res.json(clientes.listar(req.usuario.id))));
app.post('/api/clientes', ...meu((req, res) => res.status(201).json(clientes.criar(req.usuario.id, req.body || {}))));
app.put('/api/clientes/:id/radar-auto', ...meu((req, res) => res.json(radarAuto.configurar(req.usuario.id, req.params.id, req.body || {}))));
app.get('/api/clientes/:id/radar-auto', ...meu((req, res) => res.json(radarAuto.estadoCliente(req.usuario.id, req.params.id))));
// Radar por CNPJ: lê a empresa na Receita e monta o radar do ramo dela (mensagem pronta para o WhatsApp)
app.get('/api/radar/cnpj', auth.exigirLogin, wrap(async (req, res) => { const { radarPorCnpj } = await import('./lib/radar-cnpj.js'); res.json(await radarPorCnpj(req.query.cnpj, { uf: String(req.query.uf || '').toUpperCase().slice(0, 2) })); }));
app.get('/api/radar/fila', ...meu((req, res) => res.json(radarAuto.fila(req.usuario.id))));
app.post('/api/radar/fila/:id/feito', ...meu((req, res) => res.json(radarAuto.feito(req.usuario.id, req.params.id, req.body?.descartar === true))));
app.post('/api/clientes/:id/radar/email', auth.exigirLogin, async (req, res) => { try {
  const c = clientes.obter(req.usuario.id, req.params.id); if (!c.email) throw new Error('Este cliente não tem e-mail cadastrado (aba Dados)');
  const texto = String(req.body?.texto || '').slice(0, 8000); if (!texto.trim()) throw new Error('Monte a mensagem antes de enviar');
  const { enviarEmail, htmlRadar } = await import('./lib/notificar.js');
  await enviarEmail(c.email, String(req.body?.assunto || `Radar de licitações para ${c.nome}`).slice(0, 150), htmlRadar(texto)); res.json({ ok: true, para: c.email });
} catch (e) { res.status(e.status || 400).json({ erro: e.message }); } });
app.get('/radar/:token', (req, res) => { const h = radarAuto.paginaPublica(req.params.token, radarmsg.limpaObjeto); if (!h) return res.status(404).send('Radar não encontrado'); res.set('Cache-Control', 'no-store').type('html').send(h); });
app.get('/api/clientes/:id/radar', ...meu((req, res) => res.json(alertas.radarDoCliente(req.usuario.id, req.params.id))));
app.get('/api/clientes/cnpj/:cnpj', auth.exigirLogin, async (req, res) => { try { res.json(await clientes.consultarCnpj(req.params.cnpj)); } catch (e) { res.status(e.status || 502).json({ erro: e.message }); } });
app.get('/api/clientes/:id', ...meu((req, res) => res.json(clientes.obter(req.usuario.id, req.params.id))));
app.put('/api/clientes/:id', ...meu((req, res) => res.json(clientes.atualizar(req.usuario.id, req.params.id, req.body || {}))));
app.delete('/api/clientes/:id', ...meu((req, res) => { clientes.remover(req.usuario.id, req.params.id); res.status(204).end(); }));
app.post('/api/clientes/:id/notas', ...meu((req, res) => res.json(clientes.anotar(req.usuario.id, req.params.id, req.body?.texto))));
app.post('/api/clientes/:id/trabalhos', ...meu((req, res) => res.json(clientes.salvarTrabalho(req.usuario.id, req.params.id, req.body || {}))));
app.put('/api/clientes/:id/trabalhos/:tid', ...meu((req, res) => res.json(clientes.salvarTrabalho(req.usuario.id, req.params.id, req.body || {}, req.params.tid))));
app.delete('/api/clientes/:id/trabalhos/:tid', ...meu((req, res) => res.json(clientes.removerTrabalho(req.usuario.id, req.params.id, req.params.tid))));
app.post('/api/clientes/:id/documentos', auth.exigirLogin, express.raw({ type: () => true, limit: clientes.TAMANHO_MAX + 1024 }), (req, res) => {
  try {
    const mime = String(req.get('Content-Type') || '').split(';')[0].trim();
    const corpo = Buffer.isBuffer(req.body) ? req.body : null;
    res.status(201).json(clientes.salvarDocumento(req.usuario.id, req.params.id, req.query, req.query.nome, mime, corpo));
  } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
});
app.post('/api/clientes/:id/documentos/auto', auth.exigirLogin, express.raw({ type: () => true, limit: clientes.TAMANHO_MAX * 4 + 1024 }), async (req, res) => {
  try {
    const mime = String(req.get('Content-Type') || '').split(';')[0].trim();
    res.status(201).json(await clientes.salvarAuto(req.usuario.id, req.params.id, String(req.query.nome || 'documento'), mime, Buffer.isBuffer(req.body) ? req.body : null));
  } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
});
app.post('/api/clientes/:id/documentos/:did/organizar', auth.exigirLogin, async (req, res) => { try { res.json(await clientes.organizarDocumento(req.usuario.id, req.params.id, req.params.did)); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); } });
app.post('/api/clientes/:id/declaracoes', auth.exigirLogin, express.raw({ type: () => true, limit: 80 * 1024 * 1024 }), async (req, res) => {
  try {
    const r = await clientes.declaracoes(req.usuario.id, req.params.id, Buffer.isBuffer(req.body) ? req.body : null);
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Content-Disposition': `attachment; filename="${r.nome}"`,
      'X-Declaracoes': encodeURIComponent(JSON.stringify({ nomes: r.nomes, lidoDoEdital: r.lidoDoEdital, semTexto: !!r.semTexto })), 'Access-Control-Expose-Headers': 'X-Declaracoes' }).send(r.buffer);
  } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
});
app.put('/api/clientes/:id/documentos/:did', ...meu((req, res) => res.json(clientes.atualizarDocumento(req.usuario.id, req.params.id, req.params.did, req.body || {}))));
app.delete('/api/clientes/:id/documentos/:did', ...meu((req, res) => res.json(clientes.removerDocumento(req.usuario.id, req.params.id, req.params.did))));
app.get('/api/clientes/:id/documentos/:did/arquivo', ...meu((req, res) => {
  const a = clientes.arquivoDocumento(req.usuario.id, req.params.id, req.params.did);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'");
  res.setHeader('Content-Type', a.mime);
  const inline = req.query.ver === '1' && (a.mime === 'application/pdf' || a.mime.startsWith('image/'));
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
  res.sendFile(a.caminho);
}));

/* ---------- Agente de prospecção (só administrador) ---------- */
const urlBase = (req) => process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
const admin = (fn) => [auth.exigirAdmin, async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); } }];
// Marketing: dados reais para os criativos
app.get('/api/marketing/painel-diario', ...admin((req, res) => res.json(painelDiario.resumo())));
app.put('/api/marketing/painel-diario', ...admin((req, res) => res.json(painelDiario.salvar(req.body || {}, `${req.protocol}://${req.get('host')}`))));
app.get('/api/marketing/painel-diario/previa.jpg', ...admin(async (req, res) => { const r = await painelDiario.executar({ simular: true }); res.set('Content-Type', 'image/jpeg').set('X-Legenda', encodeURIComponent(r.legenda)).send(r.buffer); }));
app.post('/api/marketing/painel-diario/agora', ...admin(async (req, res) => res.json(await painelDiario.conferir({ forcar: true, base: `${req.protocol}://${req.get('host')}` }))));
const baseDoPedido = (req) => `${req.protocol}://${req.get('host')}`;
app.get('/api/marketing/piloto', ...admin((req, res) => res.json(piloto.resumo())));
app.put('/api/marketing/piloto', ...admin((req, res) => res.json(piloto.salvar(req.body || {}, baseDoPedido(req)))));
app.get('/api/marketing/piloto/previa/:i.jpg', ...admin(async (req, res) => { const r = await piloto.previa(Number(req.params.i)); res.set('Content-Type', 'image/jpeg').set('X-Legenda', encodeURIComponent(r.legenda)).send(r.buffer); }));
app.post('/api/marketing/piloto/agora', ...admin(async (req, res) => res.json(await piloto.conferir({ forcar: true, base: baseDoPedido(req) }))));
app.get('/api/marketing/ramos', ...admin((req, res) => res.json(marketing.ramos())));
app.get('/api/marketing/cidades', ...admin((req, res) => res.json(marketing.cidadesAbertas({ uf: String(req.query.uf || ''), q: String(req.query.q || '') }))));
app.get('/api/marketing/dados', ...admin((req, res) => res.json(marketing.dados({ ramo: req.query.ramo, q: String(req.query.q || '').slice(0, 80), uf: String(req.query.uf || ''), cidade: String(req.query.cidade || ''), dias: req.query.dias, em: String(req.query.em || ''), painel: req.query.painel === '1' }))));
app.get('/api/marketing/licitacao', ...admin((req, res) => res.json(marketing.licitacao(String(req.query.id || '')))));
app.get('/api/marketing/campanhas', ...admin((req, res) => res.json(marketing.listarCampanhas(req.usuario.id))));
app.post('/api/marketing/campanhas', ...admin((req, res) => res.json(marketing.criarCampanha(req.usuario.id, req.body || {}))));
app.get('/api/marketing/campanhas/:id', ...admin((req, res) => res.json(marketing.obterCampanha(req.usuario.id, req.params.id))));
app.put('/api/marketing/campanhas/:id/posts/:i', ...admin((req, res) => res.json(marketing.marcarPost(req.usuario.id, req.params.id, req.params.i, req.body?.publicado))));
const tiktok = await import('./lib/tiktok.js');
const tiktokRetorno = (req) => `${baseUrl(req)}/api/tiktok/callback`;
app.get('/api/marketing/video-live', ...admin((req, res) => res.json({ ...videoLive.estado, info: videoLive.info(), url: '/live/abertas.mp4' })));
app.post('/api/marketing/video-live', ...admin((req, res) => { if (!marketing.temFfmpeg()) return res.status(400).json({ erro: 'O servidor não tem o ffmpeg para montar vídeo.' }); videoLive.gerar().catch(() => {}); res.status(202).json({ ...videoLive.estado }); }));
const relatorioSaude = () => saude.relatorio({ lic, itens: itensIdx, backup, backupExterno, video: videoLive, painelDiario, piloto,
  integracoes: { email: emailConfigurado(), ia: Boolean(process.env.ANTHROPIC_API_KEY), instagramFacebook: meta.configurado(), tiktok: tiktok.configurado(), ffmpeg: marketing.temFfmpeg() } });
resumo.definirAlertasExtras(() => saude.problemasResumo(relatorioSaude()));
app.get('/api/saude', ...admin((req, res) => res.json(relatorioSaude())));
app.delete('/api/saude/erros', ...admin((req, res) => { saude.limparErros(); res.json({ ok: true }); }));
app.get('/api/tiktok/estado', ...admin(async (req, res) => res.json({ ...(await tiktok.status()), retorno: tiktokRetorno(req), prefixoMidia: `${baseUrl(req)}/midia/`, verificacao: tiktok.verificacao()?.nome || null })));
app.get('/api/tiktok/conectar', ...admin((req, res) => res.redirect(tiktok.urlConectar(tiktokRetorno(req)))));
app.get('/api/tiktok/callback', auth.exigirAdmin, async (req, res) => {
  try {
    if (req.query.error) throw new Error(`O TikTok não autorizou: ${req.query.error_description || req.query.error}`);
    await tiktok.concluirConexao({ code: req.query.code, state: req.query.state, redirectUri: tiktokRetorno(req) });
    res.redirect('/#marketing?tiktok=ok');
  } catch (e) { res.status(400).send(`<meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">Não conectou o TikTok: ${String(e.message).replace(/[<>&]/g, '')}<br><br><a href="/#marketing">Voltar</a></p>`); }
});
app.post('/api/tiktok/desconectar', ...admin((req, res) => { tiktok.desconectar(); res.json({ ok: true }); }));
app.get(/^\/(tiktok[\w.-]+\.txt)$/, (req, res) => { const v = tiktok.verificacao(); if (v && req.params[0] === v.nome) return res.type('text/plain').send(v.conteudo); res.status(404).end(); });
app.get('/api/marketing/meta', ...admin(async (req, res) => res.json(await meta.status())));
app.post('/api/marketing/campanhas/:id/posts/:i/midia', express.raw({ type: ['image/jpeg', 'video/mp4', 'video/webm'], limit: '60mb' }), ...admin(async (req, res) => res.json(await marketing.guardarMidia(req.usuario.id, req.params.id, req.params.i, { buffer: Buffer.isBuffer(req.body) ? req.body : null, tipoConteudo: String(req.get('Content-Type') || '').split(';')[0], base: `${req.protocol}://${req.get('host')}` }))));
app.post('/api/marketing/postar', express.raw({ type: 'image/jpeg', limit: '12mb' }), ...admin(async (req, res) => res.json(await marketing.postarAgora({ buffer: Buffer.isBuffer(req.body) ? req.body : null, base: `${req.protocol}://${req.get('host')}`, legenda: decodeURIComponent(String(req.get('X-Legenda') || '')), formato: req.query.formato === 'story' ? 'story' : 'feed', instagram: req.query.instagram === '1', facebook: req.query.facebook === '1', tiktok: req.query.tiktok === '1' }))));
app.put('/api/marketing/campanhas/:id/posts/:i/agendar', ...admin((req, res) => res.json(marketing.agendarPost(req.usuario.id, req.params.id, req.params.i, req.body || {}))));
app.post('/api/marketing/publicar-agora', ...admin(async (req, res) => res.json(await marketing.publicarAgendados())));
app.delete('/api/marketing/campanhas/:id', ...admin((req, res) => res.json(marketing.excluirCampanha(req.usuario.id, req.params.id))));
/* ---------- Importação: empresas que vendem ao governo produtos importáveis ---------- */
app.get('/api/importacao/empresas', ...admin(async (req, res) => res.json(await importacao.empresas({ uf: String(req.query.uf || ''), produto: String(req.query.produto || ''), status: String(req.query.status || ''),
  q: String(req.query.q || '').slice(0, 80), ocultarImportadoras: req.query.todas !== '1', meses: Number(req.query.meses) || 12, ordem: String(req.query.ordem || 'mesa'), excluidas: req.query.excluidas === '1', favoritas: req.query.favoritas === '1' }))));
// números do mercado para o site público da GovImport (sem login; só totais)
app.get('/api/govimport/mercado', wrap(async (req, res) => res.json(await importacao.mercadoPublico())));
app.get('/api/importacao/catalogo', ...admin(async (req, res) => res.json(await importacao.catalogo())));
app.get('/api/importacao/sugestoes', ...admin((req, res) => res.json(importacao.sugestoes({ forcar: req.query.forcar === '1' }))));
app.post('/api/importacao/sugestoes/ignorar', ...admin((req, res) => res.json(importacao.ignorarSugestao(String(req.body?.chave || ''), req.body?.ignorar !== false))));
app.get('/api/importacao/comparar', ...admin(async (req, res) => res.json(await importacao.comparar({ q: String(req.query.q || ''), fob: req.query.fob, peso: req.query.peso }))));
app.get('/api/importacao/ncm', ...admin(async (req, res) => res.json(await importacao.buscarNcm(String(req.query.q || '').slice(0, 80)))));
app.get('/api/importacao/ncm/:ncm', ...admin(async (req, res) => res.json(await importacao.infoNcm(req.params.ncm))));
app.post('/api/importacao/proprios', ...admin(async (req, res) => {
  const r = importacao.salvarProprio(req.body || {});
  importacao.procurar({ produtos: [r.chave], porProduto: 40 }).catch((e) => console.error('[importacao]', e.message)); // já procura as vendas dele
  res.json(r);
}));
app.put('/api/importacao/produtos/:chave', ...admin((req, res) => res.json(importacao.salvarProduto(req.params.chave, req.body || {}))));
app.post('/api/importacao/procurar', ...admin((req, res) => {
  const b = req.body || {};
  importacao.procurar({ produtos: Array.isArray(b.produtos) && b.produtos.length ? b.produtos.map(String) : null, porProduto: Math.min(Math.max(Number(b.porProduto) || 40, 5), 100), uf: String(b.uf || '') }).catch((e) => console.error('[importacao]', e.message));
  res.json(importacao.job);
}));
app.get('/api/importacao/job', ...admin((req, res) => res.json(importacao.job)));
app.get('/api/importacao/auto', ...admin(async (req, res) => res.json({ ...importacao.estadoAuto(), fila: (await importacao.filaAuto()).length, caixa: { configurada: caixa.caixaConfigurada(), erro: caixa.estado.erro, ultima: caixa.estado.ultima } })));
app.put('/api/importacao/auto', ...admin(async (req, res) => res.json({ ...importacao.salvarAuto(req.body || {}), fila: (await importacao.filaAuto()).length })));
app.post('/api/importacao/verificar', ...admin((req, res) => { importacao.verificarEmpresas(40).catch(() => {}); res.json({ ok: true, ...importacao.verificacao }); }));
app.post('/api/importacao/empresas/:cnpj/funil', ...admin(async (req, res) => res.json(await importacao.levarParaFunil(req.params.cnpj))));
app.post('/api/importacao/auto/agora', ...admin(async (req, res) => res.json(await importacao.envioAutomatico(`${req.protocol}://${req.get('host')}`, { ignorarHorario: true }))));
// Backup dos seus dados (cópia diária no volume + ZIP para baixar)
app.get('/api/backup', ...admin((req, res) => res.json({ ...backup.listar(), externo: backupExterno.resumo() })));
app.post('/api/backup/externo/agora', ...admin(async (req, res) => {
  if (!backupExterno.configurado()) throw new Error('O backup externo ainda não está configurado no Railway (veja as instruções na tela).');
  const r = await backupExterno.semanal({ forcar: true });
  if (r.erro) throw new Error(r.erro);
  res.json({ ...r, externo: backupExterno.resumo() });
}));
app.post('/api/backup/agora', ...admin((req, res) => res.json(backup.copiaDiaria({ forcar: true }))));
app.get('/api/backup/baixar', ...admin(async (req, res) => {
  const z = await backup.zipCompleto();
  res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${z.nome}"`, 'Cache-Control': 'no-store' }).send(z.buffer);
}));
app.get('/api/backup/copias/:nome', ...admin((req, res) => {
  const p = backup.caminhoCopia(req.params.nome);
  if (!p) return res.status(404).json({ erro: 'Cópia não encontrada.' });
  res.set('Cache-Control', 'no-store').download(p, req.params.nome);
}));
app.get('/api/importacao/empresas/:cnpj', ...admin(async (req, res) => res.json(await importacao.empresa(req.params.cnpj))));
app.put('/api/importacao/empresas/:cnpj', ...admin((req, res) => res.json(importacao.atualizarEmpresa(req.params.cnpj, req.body || {}))));
app.get('/api/importacao/empresas/:cnpj/itens', ...admin((req, res) => res.json(importacao.itensDaEmpresa(req.params.cnpj))));
app.get('/api/importacao/empresas/:cnpj/raiox', ...admin(async (req, res) => res.json(await importacao.raioxEmpresa(req.params.cnpj, { forcar: req.query.forcar === '1' }))));
app.put('/api/importacao/empresas/:cnpj/contato', ...admin(async (req, res) => res.json(await importacao.contatoManual(req.params.cnpj, req.body || {}))));
app.post('/api/importacao/empresas/:cnpj/contato', ...admin(async (req, res) => res.json(await importacao.buscarContato(req.params.cnpj))));
app.get('/api/importacao/empresas/:cnpj/mensagem', ...admin(async (req, res) => res.json(await importacao.mensagem(req.params.cnpj))));
app.post('/api/importacao/empresas/:cnpj/email', ...admin(async (req, res) => res.json(await importacao.enviarEmailEmpresa(req.params.cnpj, `${req.protocol}://${req.get('host')}`, req.body || {}))));
app.get('/api/importacao/empresas/:cnpj/estudo.pdf', ...admin(async (req, res) => {
  const { buffer, nome } = await importacao.estudo(req.params.cnpj, auth.usuarioPublico(req.usuario).empresa || {});
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${nome}"` }).send(buffer);
}));
app.get('/api/prospeccao', ...admin((req, res) => res.json({ caixa: { ...caixa.estado, configurada: caixa.caixaConfigurada() }, ...prospeccao.listar({ status: String(req.query.status || ''), uf: String(req.query.uf || ''), q: String(req.query.q || ''), tipo: String(req.query.tipo || 'vencedor'), servico: String(req.query.servico || ''), setor: String(req.query.setor || ''), ganhando: req.query.ganhando === '1' ? '1' : '', semProposta: req.query.semProposta === '1' ? '1' : '', semPlanilha: req.query.semPlanilha === '1' ? '1' : '', reeqFiltro: ['pendente', 'urgente', 'em_breve'].includes(req.query.reeq) ? req.query.reeq : '', lead: String(req.query.lead || '') }) })));
// Funil de vendas (CRM) das empresas que responderam
app.get('/api/crm', ...admin((req, res) => res.json(crm.listar({ etapa: String(req.query.etapa || '') }))));
app.put('/api/crm/:id', ...admin((req, res) => {
  const r = crm.atualizar(req.params.id, req.body || {});
  const cliente = r.virouCliente ? clientes.deLead(req.usuario.id, r.lead) : null; // fechou: cria a ficha do cliente
  res.json({ ...r.item, clienteId: cliente?.id || null });
}));
app.get('/api/crm/:id/historico', ...admin((req, res) => res.json(crm.historico(req.params.id))));
app.post('/api/crm/:id/nota', ...admin((req, res) => res.json(crm.anotar(req.params.id, req.body?.texto))));
app.delete('/api/crm/:id/nota/:nota', ...admin((req, res) => res.json(crm.apagarNota(req.params.id, req.params.nota))));
app.get('/api/prospeccao/email', ...admin(async (req, res) => res.json(await prospeccao.estadoEmail())));
app.post('/api/prospeccao/email/teste', ...admin(async (req, res) => res.json(await prospeccao.emailTeste(String(req.body?.para || req.usuario.email).trim()))));
app.get('/api/prospeccao/achar', ...admin((req, res) => res.json(prospeccao.achar(req.query.q))));
// Resumo diário: prévia (HTML) e envio agora
app.get('/api/prospeccao/resumo', ...admin((req, res) => res.type('html').send(resumo.html(resumo.dados(), urlBase(req)))));
app.post('/api/prospeccao/resumo', ...admin(async (req, res) => res.json(await resumo.enviar(urlBase(req)))));
app.post('/api/prospeccao/caixa', ...admin(async (req, res) => res.json(await caixa.lerCaixa())));
app.get('/api/prospeccao/:id/respostas', ...admin((req, res) => res.json(prospeccao.respostasDe(req.params.id))));
app.get('/api/prospeccao/resultados', ...admin((req, res) => res.json(prospeccao.resultados())));
// novos clientes: separa mais empresas (consulta o SICAF) e importação do cadastro da Receita
app.post('/api/prospeccao/novos/preparar', ...admin((req, res) => { prospeccao.prepararEmpresas(Math.min(100, Number(req.body?.quantas) || 30)).catch(() => {}); res.status(202).json(prospeccao.novos); }));
app.get('/api/prospeccao/cadastro', ...admin((req, res) => res.json({ ...prospeccao.estadoCadastro(), importacao: cadastro.importacao })));
app.post('/api/prospeccao/cadastro/importar', ...admin((req, res) => { cadastro.importar().catch(() => {}); res.status(202).json(cadastro.importacao); }));
app.post('/api/prospeccao/reequilibrio/procurar', ...admin((req, res) => { prospeccao.procurarReequilibrio().catch((e) => console.error('[reequilibrio]', e.message)); res.status(202).json(prospeccao.estadoReequilibrio()); }));
app.get('/api/prospeccao/reequilibrio/estado', ...admin((req, res) => res.json(prospeccao.estadoReequilibrio())));
app.put('/api/prospeccao/:id/indice', ...admin((req, res) => res.json(prospeccao.definirIndice(req.params.id, req.body?.indice === undefined ? undefined : String(req.body.indice || ''), req.body?.base === undefined ? undefined : String(req.body.base || '')))));
app.get('/api/prospeccao/:id/pedido', ...admin(async (req, res) => {
  const { buffer, nome } = await prospeccao.pacoteReequilibrio(req.params.id);
  res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${nome}"` }).send(buffer);
}));
app.get('/api/prospeccao/:id/analise', ...admin(async (req, res) => {
  const { buffer, nome } = await prospeccao.analiseReequilibrio(req.params.id);
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Content-Disposition': `attachment; filename="${nome}"` }).send(buffer);
}));
app.get('/api/prospeccao/:id/oferecer', ...admin(async (req, res) => res.json(await prospeccao.oQueOferecer(req.params.id, { forcar: req.query.forcar === '1' }))));
app.get('/api/prospeccao/:id/radar-teste', ...admin(async (req, res) => res.json(await prospeccao.radarTeste(req.params.id, `${req.protocol}://${req.get('host')}`))));
app.get('/api/prospeccao/:id/raiox', ...admin(async (req, res) => res.json(await prospeccao.raioxEmpresa(req.params.id, { forcar: req.query.forcar === '1' }))));
app.get('/api/prospeccao/:id/pregao', auth.exigirLogin, async (req, res) => { try { res.json(await prospeccao.pregaoDoLead(req.params.id)); } catch (e) { res.status(e.status || 502).json({ erro: e.message }); } });
app.post('/api/prospeccao/:id/raiox/reequilibrio', ...admin(async (req, res) => res.json(await prospeccao.raioxParaReequilibrio(req.params.id, req.body?.controle))));
app.get('/api/prospeccao/:id/proposta', ...admin(async (req, res) => {
  const { buffer, nome, faltando } = await prospeccao.propostaServico(req.params.id, auth.usuarioPublico(req.usuario).empresa || {});
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(nome)}`, 'X-Faltando': encodeURIComponent(faltando.join(', ')), 'Access-Control-Expose-Headers': 'X-Faltando' }).send(buffer);
}));
app.get('/api/prospeccao/:id/contrato', ...admin(async (req, res) => {
  const { buffer, nome, faltando } = await prospeccao.contratoServico(req.params.id, auth.usuarioPublico(req.usuario).empresa || {}, { honorarios: req.query.honorarios });
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Content-Disposition': `attachment; filename="${nome}"`, 'X-Faltando': encodeURIComponent(faltando.join(', ')), 'Access-Control-Expose-Headers': 'X-Faltando' }).send(buffer);
}));
app.post('/api/prospeccao/procurar', ...admin((req, res) => { prospeccao.procurar().catch((e) => console.error('[prospeccao]', e.message)); res.status(202).json(prospeccao.job); }));
app.get('/api/prospeccao/oferta', ...admin((req, res) => res.json({ ...prospeccao.oferta(), setores: prospeccao.SETORES, segmentos: Object.fromEntries(Object.entries(cadastro.SEGMENTOS).map(([k, v]) => [k, v.nome])), catalogo: Object.fromEntries(Object.keys(prospeccao.SERVICOS).map((k) => [k, { ...prospeccao.servicoDe(k), publico: prospeccao.SERVICOS[k].publico }])) })));
app.put('/api/prospeccao/oferta', ...admin((req, res) => res.json(prospeccao.salvarOferta(req.body || {}))));
app.put('/api/prospeccao/:id', ...admin((req, res) => {
  const lead = prospeccao.atualizarLead(req.params.id, req.body || {});
  // virou cliente: cria a ficha na área de clientes (ou reaproveita a que já existe)
  const cliente = req.body?.status === 'cliente' ? clientes.deLead(req.usuario.id, lead) : null;
  res.json({ ...lead, clienteId: cliente?.id || null });
}));
app.get('/api/prospeccao/:id/mensagem', ...admin(async (req, res) => { const id = (await prospeccao.garantirContato(req.params.id)) || req.params.id; res.json({ ...prospeccao.mensagem(id, urlBase(req)), leadId: Number(id) }); }));
app.post('/api/prospeccao/:id/enviar', auth.limitarPedidos(60, 60), ...admin(async (req, res) => res.json(await prospeccao.enviar(req.params.id, urlBase(req), req.body || {}))));
app.post('/api/prospeccao/:id/whatsapp', ...admin((req, res) => res.json(prospeccao.registrarWhatsApp(req.params.id))));
// Prévia: baixa o edital do PNCP, lê o pacote e monta a proposta readequada no valor vencedor
app.post('/api/prospeccao/:id/previa', ...admin(async (req, res) => {
  const lead = prospeccao.obterLead(req.params.id);
  if (lead.orcamentoId && db.prepare('SELECT 1 FROM orcamentos WHERE id = ? AND usuario_id = ?').get(lead.orcamentoId, req.usuario.id)) return res.json({ ...(lead.previa || {}), orcamentoId: lead.orcamentoId, jaExistia: true });
  const { buffer, arquivos } = await prospeccao.arquivosDoEdital(lead.licitacao);
  const r = await pacote.lerPacote('edital.zip', buffer, { valorEstimado: lead.valorEstimado });
  if (!r.itens.length) throw new Error(`Baixei ${arquivos} arquivo(s) do edital, mas não encontrei a planilha orçamentária (pode ser PDF digitalizado ou planilha em outro formato).`);
  const o = orcamento.criar(req.usuario, { titulo: 'Novo orçamento', licitacao: lead.licitacao });
  orcamento.aplicarPacote(req.usuario.id, o.id, r);
  orcamento.atualizar(req.usuario.id, o.id, { proposta: { modo: 'valor', valorFinal: lead.valorHomologado, metodo: 'linear' } });
  const info = { orcamentoId: o.id, arquivos, ...prospeccao.qualidadePrevia(r.itens, lead.valorEstimado, { resumo: r.resumo }), composicoes: r.anexos?.composicoes?.length || 0,
    cronograma: !!r.anexos?.cronograma, bdi: !!r.anexos?.bdi, avisos: (r.anexos?.avisos || []).slice(0, 5) };
  prospeccao.salvarPrevia(lead.id, info);
  res.json(info);
}));
app.get('/api/descadastrar', (req, res) => {
  const ok = prospeccao.descadastrar(String(req.query.t || ''));
  res.type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Descadastro</title>
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:15vh auto;padding:0 16px;color:#1f2937"><h2>${ok ? 'Pronto, você não receberá mais mensagens nossas.' : 'Link inválido.'}</h2>
    <p style="color:#6b7280">${ok ? 'Seu CNPJ e e-mail foram removidos da nossa lista de contatos.' : 'Se quiser deixar de receber mensagens, responda o e-mail pedindo a remoção.'}</p></div>`);
});

/* ---------- Início ---------- */
lic.aoSincronizar((info) => alertas.verificarTodos(info));
// Depois de cada atualização, baixa os itens das licitações novas (sem bloquear)
lic.aoSincronizar(async () => { itensIdx.indexar().catch((e) => console.error('[itens]', e.message)); });

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => {
  console.log(`Radar Licitações rodando em http://localhost:${PORT}`);
  if (!emailConfigurado()) console.log('Aviso: envio de e-mail não configurado (.env) — alertas não enviarão e-mail.');
  const intervalo = Number(process.env.SYNC_INTERVAL_MIN || 180) * 60_000;
  const ultima = lic.ultimaSync();
  const sincronizar = saude.tarefa('Atualização das licitações (PNCP)', () => lic.sincronizar());
  if (!ultima || Date.now() - new Date(ultima).getTime() > intervalo) sincronizar();
  // confere a cada 10 min se já passou o intervalo desde a última carga (reiniciar o servidor não atrasa a atualização)
  setInterval(() => {
    const u = lic.ultimaSync();
    if (!lic.sync.rodando && (!u || Date.now() - new Date(u).getTime() > intervalo)) sincronizar();
  }, 10 * 60_000);
  // Lembretes de sessão (a cada 5 min) e avisos de documentos vencendo (a cada 6 h)
  const seguro = (fn) => () => fn().catch((e) => console.error(e));
  const T = saude.tarefa;
  setInterval(seguro(T('Lembretes de sessão', lances.enviarLembretes)), 5 * 60_000);
  // Posts agendados das campanhas de marketing (Instagram/Facebook): confere a cada minuto
  const conferirVideo = T('Vídeo da live (renovação diária)', () => videoLive.conferirDiario());
  setInterval(() => { try { conferirVideo(); } catch (e) { console.error('[video-live]', e.message); } }, 30 * 60_000);
  const conferirPiloto = T('Piloto automático de marketing', () => piloto.conferir());
  setInterval(() => conferirPiloto().catch((e) => console.error('[piloto]', e.message)), 60_000);
  const conferirPainel = T('Postagem diária (verificação)', () => painelDiario.conferir());
  setInterval(() => conferirPainel().catch((e) => console.error('[painel-diario]', e.message)), 60_000);
  const publicar = T('Posts agendados (verificação)', () => marketing.publicarAgendados());
  setInterval(() => publicar().then((r) => r.feitos && console.log('[marketing] publicados', r.feitos)).catch((e) => console.error('[marketing]', e.message)), 60_000);
  setTimeout(seguro(documentos.avisarVencimentos), 60_000);
  // Indexação de itens: começa 2 min após subir e é retomada a cada 30 min (não roda junto com a carga principal)
  const indexar = T('Indexação de itens', () => itensIdx.indexar());
  const indexarItens = () => { if (!lic.sync.rodando) indexar().catch((e) => console.error('[itens]', e.message)); };
  setTimeout(indexarItens, 2 * 60_000);
  setInterval(indexarItens, 30 * 60_000);
  // Histórico de resultados (desertas e preços pagos das licitações encerradas) a cada 10 min, fora da carga principal
  const rodarHistorico = async () => {
    if (lic.sync.rodando || process.env.HISTORICO_DESLIGADO) return;
    try { await T('Histórico de resultados', async () => { await historico.processar(); await alertas.verificarDesertas(); })(); } catch (e) { console.error('[historico]', e.message); }
  };
  setTimeout(rodarHistorico, 4 * 60_000);
  // Agente de prospecção: uma busca por dia (confere de hora em hora), fora da carga principal
  const rodarProspeccao = () => {
    if (lic.sync.rodando || process.env.PROSPECCAO_DESLIGADA) return;
    prospeccao.contatosPendentes().catch((e) => console.error('[prospeccao] contatos', e.message));
    prospeccao.manterEstoqueNovos().catch((e) => console.error('[prospeccao] novos clientes', e.message));
    prospeccao.verificarPropostas(40).catch((e) => console.error('[prospeccao] propostas', e.message));
    // reequilíbrio: alguns dias de contratos por hora (varre os últimos 40 meses aos poucos) e mantém os já achados em dia
    if (!process.env.REEQUILIBRIO_DESLIGADO) prospeccao.procurarReequilibrio().then(() => prospeccao.manterReequilibrio()).catch((e) => console.error('[reequilibrio]', e.message));
    radarAuto.rodar(process.env.BASE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '')).catch((e) => console.error('[radar-auto]', e.message));
    const base = process.env.BASE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${process.env.PORT || 3000}`);
    prospeccao.envioAutomatico(base).catch((e) => console.error('[prospeccao] envio automático', e.message));
    importacao.envioAutomatico(base).catch((e) => console.error('[importacao] envio automático', e.message));
    const ultima = Number(getConfig('prospeccao_ultima') || 0);
    if (Date.now() - ultima < 20 * 3600_000) return;
    setConfig('prospeccao_ultima', String(Date.now()));
    T('Prospecção diária (busca de empresas)', () => prospeccao.procurar())().catch((e) => console.error('[prospeccao]', e.message));
  };
  setTimeout(rodarProspeccao, 15 * 60_000);
  // cadastro da Receita (novos clientes): uma vez por mês, de madrugada (leva 1 a 2 horas)
  setInterval(() => {
    const hora = new Date(Date.now() - 3 * 3600_000).getUTCHours();
    if (process.env.CADASTRO_DESLIGADO || lic.sync.rodando || cadastro.importacao.rodando || hora > 5 || !cadastro.precisaImportar()) return;
    cadastro.importar().then((r) => console.log('[cadastro]', r.etapa, r.guardadas, r.erro || '')).catch((e) => console.error('[cadastro]', e.message));
  }, 30 * 60_000);
  // lances das desclassificadas que já estavam no banco antes dessa leitura existir (relê as atas uma vez)
  setTimeout(() => prospeccao.completarLances(200).then((r) => r.atas && console.log('[prospeccao] lances completados', r)).catch((e) => console.error('[prospeccao] lances', e.message)), 2 * 60_000);
  // Atas de sessão (desclassificadas): rodada extra a cada 6 horas
  setInterval(() => {
    if (lic.sync.rodando || process.env.PROSPECCAO_DESLIGADA) return;
    if (Date.now() - Number(getConfig('prospeccao_atas_ultima') || 0) < 6 * 3600_000) return;
    setConfig('prospeccao_atas_ultima', String(Date.now()));
    prospeccao.procurarAtas().catch((e) => console.error('[prospeccao] atas', e.message));
  }, 30 * 60_000);
  // Caixa de entrada (só leitura): respostas, e-mails que voltaram e pedidos de SAIR, a cada 15 min
  const lerCaixa = T('Caixa de entrada', () => caixa.lerCaixa());
  const rodarCaixa = () => { if (emailConfigurado()) lerCaixa().catch((e) => console.error('[caixa]', e.message)); };
  setTimeout(rodarCaixa, 3 * 60_000);
  // Resumo diário para o administrador (confere a cada 10 min; manda uma vez por dia a partir do horário escolhido)
  setInterval(() => {
    const base = process.env.BASE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${process.env.PORT || 3000}`);
    T('Resumo diário do administrador', () => resumo.talvezEnviar(base))().catch((e) => console.error('[resumo]', e.message));
  }, 10 * 60_000);
  setInterval(rodarCaixa, 15 * 60_000);
  setInterval(rodarProspeccao, 3600_000);
  setInterval(rodarHistorico, 10 * 60_000);
  // Compacta o arquivo de transações do banco para não crescer sem limite
  setInterval(() => { try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) { console.error('[db]', e.message); } }, 10 * 60_000);
  setInterval(seguro(T('Avisos de documentos vencendo', documentos.avisarVencimentos)), 6 * 3600_000);
  // Importação: uma busca por dia das vendas de produtos importáveis (licitações encerradas no PNCP)
  const rodarImportacao = () => {
    if (lic.sync.rodando || process.env.IMPORTACAO_DESLIGADA || importacao.job.rodando) return;
    if (Date.now() - Number(getConfig('importacao_ultima') || 0) < 22 * 3600_000) return;
    setConfig('importacao_ultima', String(Date.now()));
    T('Importação diária (vendas)', () => importacao.procurar({ porProduto: 20 }))().then((j) => console.log('[importacao] vendas novas', j.vendas, j.erro || '')).catch((e) => console.error('[importacao]', e.message));
  };
  setTimeout(rodarImportacao, 25 * 60_000);
  setInterval(rodarImportacao, 3600_000);
  // Importação: consulta a Receita de até 15 empresas por hora (reconhece quem já importa e deixa o e-mail pronto)
  setInterval(() => { if (!process.env.IMPORTACAO_DESLIGADA) importacao.verificarEmpresas(15).catch((e) => console.error('[importacao] verificar', e.message)); }, 3600_000);
  // Backup: uma cópia por dia dos seus dados (guarda as últimas 14)
  const copiar = T('Backup do banco', () => backup.copiaDiaria());
  setTimeout(copiar, 10 * 60_000);
  setInterval(copiar, 6 * 3600_000);
  const copiarFora = saude.tarefa('Backup externo (semanal)', () => backupExterno.semanal());
  setTimeout(copiarFora, 15 * 60_000);
  setInterval(copiarFora, 6 * 3600_000);
});
