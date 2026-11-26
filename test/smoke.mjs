// Teste de ponta a ponta da API.
// Uso:  npm test                       (testa http://localhost:3000)
//       npm test -- https://seu-site.up.railway.app
// Cria um usuário temporário e o exclui no final.

const BASE = (process.argv[2] || process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
let cookie = '';
let ok = 0, falhas = 0;

async function req(method, path, body, { json = true, semCookie = false } = {}) {
  const headers = {};
  if (cookie && !semCookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = json ? 'application/json' : 'application/x-www-form-urlencoded';
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : json ? JSON.stringify(body) : body });
  const set = r.headers.get('set-cookie');
  if (set && !semCookie) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: r.status, data };
}

async function teste(nome, fn) {
  try { await fn(); ok++; console.log(`  ✔ ${nome}`); }
  catch (e) { falhas++; console.log(`  ✘ ${nome}\n      ${e.message}`); }
}
function espera(cond, msg) { if (!cond) throw new Error(msg); }

console.log(`Testando ${BASE}\n`);
const email = `teste-${Date.now()}@exemplo.com`;
const senha = 'senha-teste-123';
let primeira;

console.log('Páginas e dados gerais');
await teste('página inicial e arquivos estáticos', async () => {
  for (const p of ['/', '/app.js', '/style.css', '/vendor/bootstrap/css/bootstrap.min.css', '/vendor/bootstrap/js/bootstrap.bundle.min.js', '/vendor/bootstrap-icons/bootstrap-icons.min.css']) {
    const r = await fetch(BASE + p); espera(r.ok, `${p} → HTTP ${r.status}`);
  }
});
await teste('saúde (/api/health)', async () => {
  const r = await req('GET', '/api/health'); espera(r.data?.ok === true, JSON.stringify(r.data));
  console.log(`      base local: ${r.data.abertas} licitações, última atualização ${r.data.ultimaSync || 'ainda não concluída'}`);
});
await teste('metadados (27 UFs, 13 modalidades, planos)', async () => {
  const r = await req('GET', '/api/meta');
  espera(r.data.ufs.length === 27 && Object.keys(r.data.modalidades).length === 13 && r.data.planos.pro, JSON.stringify(r.data).slice(0, 200));
});
await teste('estatísticas do painel', async () => {
  const r = await req('GET', '/api/estatisticas');
  espera(r.status === 200 && typeof r.data.abertas === 'number' && Object.keys(r.data.porUf).length === 27, JSON.stringify(r.data).slice(0, 200));
  console.log(`      abertas ${r.data.abertas}, vencendo hoje ${r.data.vencendoHoje}, publicadas hoje ${r.data.publicadasHoje}, encerradas ${r.data.encerradas}`);
});
await teste('municípios de SP', async () => {
  const r = await req('GET', '/api/municipios?uf=SP'); espera(r.data.length === 645, `esperado 645, veio ${r.data.length}`);
});

console.log('\nBusca');
await teste('busca por palavra-chave', async () => {
  const r = await req('GET', '/api/busca?q=material&tam=5');
  espera(r.status === 200 && r.data.total > 0 && r.data.items.length > 0, JSON.stringify(r.data).slice(0, 200));
  primeira = r.data.items[0];
  console.log(`      ${r.data.total} resultados (fonte: ${r.data.fonte})`);
});
await teste('busca sem acento encontra palavra acentuada', async () => {
  const r = await req('GET', '/api/busca?q=construcao&tam=20');
  espera(r.data.total > 0, 'nenhum resultado');
  if (r.data.fonte === 'local') espera(r.data.items.some((i) => /constru[çc][ãa]o/i.test(i.objeto + i.orgao + i.municipio)), 'nenhum item com "construção"');
});
await teste('filtro por estado', async () => {
  const r = await req('GET', '/api/busca?uf=MG&tam=20');
  espera(r.data.items.length && r.data.items.every((i) => i.uf === 'MG'), 'item de outro estado');
});
await teste('filtro por município (Salvador)', async () => {
  const r = await req('GET', '/api/busca?uf=BA&municipio=2927408&tam=20');
  espera(r.data.items.every((i) => i.municipio === 'Salvador'), 'item de outro município');
});
await teste('filtro por modalidade (Pregão Eletrônico)', async () => {
  const r = await req('GET', '/api/busca?modalidade=6&tam=20');
  espera(r.data.items.length && r.data.items.every((i) => String(i.modalidadeId) === '6'), 'modalidade errada');
});
await teste('filtro por valor e ordenação por maior valor', async () => {
  const r = await req('GET', '/api/busca?valorMin=100000&valorMax=500000&ordenacao=-valor&tam=20');
  if (r.data.fonte !== 'local') { console.log('      (pulado: base local ainda carregando)'); return; }
  espera(r.data.items.every((i) => i.valor >= 100000 && i.valor <= 500000), 'valor fora da faixa');
  for (let k = 1; k < r.data.items.length; k++) espera(r.data.items[k - 1].valor >= r.data.items[k].valor, 'fora de ordem');
});
await teste('vencendo hoje (só as que ainda não fecharam)', async () => {
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const agora = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 19);
  const r = await req('GET', `/api/busca?encerraAte=${hoje}&ordenacao=encerramento&tam=50`);
  if (r.data.fonte !== 'local') { console.log('      (pulado: base local ainda carregando)'); return; }
  espera(r.data.items.every((i) => i.encerramentoPropostas.slice(0, 10) <= hoje && i.encerramentoPropostas >= agora), 'prazo errado');
});
await teste('licitações encerradas (consulta ao PNCP)', async () => {
  const r = await req('GET', '/api/busca?status=encerradas&q=merenda&tam=2');
  espera(r.status === 200 && r.data.total > 0, `${r.status} ${JSON.stringify(r.data).slice(0, 150)}`);
});
await teste('paginação', async () => {
  const a = await req('GET', '/api/busca?tam=5&pagina=1'), b = await req('GET', '/api/busca?tam=5&pagina=2');
  espera(a.data.items[0]?.id !== b.data.items[0]?.id, 'página 2 igual à 1');
});
await teste('perto de você (São Paulo, 30 km)', async () => {
  const r = await req('GET', '/api/perto?lat=-23.55&lon=-46.63&raio=30&tam=5');
  espera(r.status === 200 && r.data.cidadeMaisProxima === 'São Paulo/SP', JSON.stringify(r.data).slice(0, 200));
  espera(r.data.items.every((i) => i.distanciaKm <= 30), 'distância acima do raio');
  console.log(`      ${r.data.total} licitações em ${r.data.municipios} municípios`);
});
await teste('entrada maliciosa na busca não quebra', async () => {
  for (const q of ['"; DROP TABLE usuarios; --', '*', 'AND OR NOT', '((((', '%']) {
    const r = await req('GET', '/api/busca?q=' + encodeURIComponent(q)); espera(r.status === 200, `${q} → ${r.status}`);
  }
});
await teste('itens e documentos de uma licitação', async () => {
  espera(primeira, 'sem licitação para testar');
  const base = `/api/compra/${primeira.orgaoCnpj}/${primeira.ano}/${primeira.sequencial}`;
  const [i, a] = await Promise.all([req('GET', `${base}/itens`), req('GET', `${base}/arquivos`)]);
  espera(i.status === 200 && Array.isArray(i.data), `itens ${i.status}`);
  espera(a.status === 200 && Array.isArray(a.data), `arquivos ${a.status}`);
  console.log(`      ${i.data.length} itens, ${a.data.length} documentos`);
});
await teste('parâmetros inválidos são recusados', async () => {
  const r = await req('GET', '/api/compra/abc/2026/1/itens'); espera(r.status === 400, `HTTP ${r.status}`);
});

console.log('\nConta e segurança');
const saude = (await req('GET', '/api/health')).data;
if (!saude?.temUsuarios) {
  console.log('\n  ⚠ Nenhuma conta cadastrada ainda. O primeiro cadastro vira administrador,');
  console.log('    então crie a SUA conta no site antes de rodar os testes de conta.\n');
  console.log(`${ok} passaram, ${falhas} falharam (testes de conta não executados)`);
  process.exit(falhas ? 1 : 0);
}
await teste('área restrita exige login', async () => {
  for (const p of ['/api/alertas', '/api/favoritos']) { const r = await req('GET', p); espera(r.status === 401, `${p} → ${r.status}`); }
});
await teste('cadastro valida dados', async () => {
  espera((await req('POST', '/api/cadastro', { nome: 'X', email: 'invalido', senha: '12345678' })).status === 400, 'aceitou e-mail inválido');
  espera((await req('POST', '/api/cadastro', { nome: 'Teste', email, senha: '123' })).status === 400, 'aceitou senha curta');
});
await teste('cadastro', async () => {
  const r = await req('POST', '/api/cadastro', { nome: 'Usuário Teste', email, senha });
  espera(r.status === 201 && r.data.email === email && cookie, `${r.status} ${JSON.stringify(r.data)}`);
});
await teste('e-mail duplicado é recusado', async () => {
  const r = await req('POST', '/api/cadastro', { nome: 'Outro', email: email.toUpperCase(), senha }, { semCookie: true });
  espera(r.status === 400, `HTTP ${r.status}`);
});
await teste('logout e login', async () => {
  await req('POST', '/api/logout', {});
  espera((await req('GET', '/api/me')).data === null, 'continuou logado após sair');
  espera((await req('POST', '/api/login', { email, senha: 'errada-123' })).status === 400, 'aceitou senha errada');
  const r = await req('POST', '/api/login', { email, senha });
  espera(r.status === 200 && (await req('GET', '/api/me')).data?.email === email, 'login falhou');
});
await teste('formulário sem JSON é bloqueado (proteção CSRF)', async () => {
  const r = await req('POST', '/api/alertas', 'q=teste', { json: false }); espera(r.status === 415, `HTTP ${r.status}`);
});
await teste('usuário comum não acessa administração', async () => {
  espera((await req('GET', '/api/admin/usuarios')).status === 403, 'acessou');
  espera((await req('POST', '/api/admin/sync', {})).status === 403, 'acessou sync');
});
await teste('editar perfil e trocar senha', async () => {
  let r = await req('PUT', '/api/me', { nome: 'Teste Editado' }); espera(r.data.nome === 'Teste Editado', 'nome não mudou');
  r = await req('PUT', '/api/me', { senhaAtual: 'errada', novaSenha: 'nova-senha-123' }); espera(r.status === 400, 'trocou com senha errada');
  r = await req('PUT', '/api/me', { senhaAtual: senha, novaSenha: 'nova-senha-123' }); espera(r.status === 200, 'não trocou');
  await req('POST', '/api/logout', {});
  espera((await req('POST', '/api/login', { email, senha: 'nova-senha-123' })).status === 200, 'nova senha não funciona');
});
await teste('WhatsApp: valida número', async () => {
  espera((await req('PUT', '/api/me', { whatsapp: '123' })).status === 400, 'aceitou número inválido');
});

console.log('\nFavoritos e alertas');
await teste('favoritar, listar e remover', async () => {
  espera((await req('POST', '/api/favoritos', primeira)).status === 201, 'não salvou');
  espera((await req('GET', '/api/favoritos')).data.some((f) => f.id === primeira.id), 'não listou');
  espera((await req('DELETE', '/api/favoritos?id=' + encodeURIComponent(primeira.id))).status === 204, 'não removeu');
  espera((await req('GET', '/api/favoritos')).data.length === 0, 'ainda listado');
});
let alertaId;
await teste('criar alerta', async () => {
  const r = await req('POST', '/api/alertas', { q: 'merenda', uf: 'SP', valorMin: 1000, porEmail: true });
  espera(r.status === 201 && r.data.id, JSON.stringify(r.data));
  alertaId = r.data.id;
  console.log(`      "${r.data.descricao}" — ${r.data.abertasAgora} abertas agora`);
});
await teste('alerta sem filtro é recusado', async () => {
  espera((await req('POST', '/api/alertas', { porEmail: true })).status === 400, 'aceitou');
});
await teste('plano Grátis: WhatsApp bloqueado e limite de 2 alertas', async () => {
  espera((await req('POST', '/api/alertas', { q: 'pneu', porWhatsapp: true, porEmail: false })).status === 400, 'aceitou WhatsApp');
  espera((await req('POST', '/api/alertas', { q: 'pneu' })).status === 201, 'segundo alerta recusado');
  const r = await req('POST', '/api/alertas', { q: 'cimento' });
  espera(r.status === 400 && /plano/i.test(r.data.erro), 'passou do limite');
});
await teste('listar e excluir alerta', async () => {
  espera((await req('GET', '/api/alertas')).data.length === 2, 'quantidade errada');
  espera((await req('DELETE', `/api/alertas/${alertaId}`)).status === 204, 'não excluiu');
  espera((await req('GET', '/api/alertas')).data.length === 1, 'não sumiu');
});
await teste('excluir conta (remove alertas e favoritos)', async () => {
  espera((await req('DELETE', '/api/me')).status === 204, 'não excluiu');
  espera((await req('POST', '/api/login', { email, senha: 'nova-senha-123' }, { semCookie: true })).status === 400, 'conta ainda existe');
});

console.log(`\n${ok} passaram, ${falhas} falharam`);
process.exit(falhas ? 1 : 0);
