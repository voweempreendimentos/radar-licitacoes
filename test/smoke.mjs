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

// Site em modo privado: só confere que ele está fechado (as contas de teste não podem ser criadas)
const meta0 = await fetch(`${BASE}/api/meta`).then((r) => r.json()).catch(() => ({}));
if (meta0.privado) {
  console.log('Modo privado ativo');
  await teste('página e saúde no ar', async () => {
    espera((await fetch(`${BASE}/`)).ok, 'página inicial fora do ar');
    espera((await fetch(`${BASE}/api/health`).then((r) => r.json())).ok, 'saúde');
  });
  await teste('cadastro de novas contas bloqueado', async () => {
    const r = await fetch(`${BASE}/api/cadastro`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'X', email, senha, aceite: true }) });
    espera(r.status === 403, `HTTP ${r.status}`);
  });
  await teste('dados exigem login', async () => {
    for (const p of ['/api/busca?q=papel', '/api/estatisticas', '/api/mercado/mais-comprados']) espera((await fetch(`${BASE}${p}`)).status === 401, `${p} aberto sem login`);
  });
  await teste('login continua funcionando (senha errada → 400)', async () => {
    const r = await fetch(`${BASE}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha: 'errada-123' }) });
    espera(r.status === 400, `HTTP ${r.status}`);
  });
  console.log(`\n${ok} passaram, ${falhas} falharam (modo privado: testes de conta e de dados não executados)`);
  process.exit(falhas ? 1 : 0);
}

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
  espera((await req('POST', '/api/cadastro', { nome: 'Usuário Teste', email, senha }, { semCookie: true })).status === 400, 'aceitou cadastro sem aceitar os termos');
  const r = await req('POST', '/api/cadastro', { nome: 'Usuário Teste', email, senha, aceite: true });
  espera(r.data?.aceitouTermos === true, 'aceite não registrado');
  espera(r.status === 201 && r.data.email === email && cookie, `${r.status} ${JSON.stringify(r.data)}`);
});
await teste('e-mail duplicado é recusado', async () => {
  const r = await req('POST', '/api/cadastro', { nome: 'Outro', email: email.toUpperCase(), senha, aceite: true }, { semCookie: true });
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
  espera((await req('POST', '/api/alertas', { uf: 'SP', desertas: true })).status === 400, 'aviso de desertas sem palavra-chave aceito');
});
await teste('plano Grátis: WhatsApp bloqueado e limite de 2 alertas', async () => {
  espera((await req('POST', '/api/alertas', { q: 'pneu', porWhatsapp: true, porEmail: false })).status === 400, 'aceitou WhatsApp');
  espera((await req('POST', '/api/alertas', { q: 'pneu', desertas: true })).status === 201, 'segundo alerta (com desertas) recusado');
  const r = await req('POST', '/api/alertas', { q: 'cimento' });
  espera(r.status === 400 && /plano/i.test(r.data.erro), 'passou do limite');
});
await teste('listar e excluir alerta', async () => {
  const lista = (await req('GET', '/api/alertas')).data;
  espera(lista.length === 2, 'quantidade errada');
  espera(lista.some((a) => a.q === 'pneu' && a.desertas === 1), 'aviso de desertas não ficou salvo');
  espera((await req('DELETE', `/api/alertas/${alertaId}`)).status === 204, 'não excluiu');
  espera((await req('GET', '/api/alertas')).data.length === 1, 'não sumiu');
});
console.log('\nDocumentos da empresa');
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
async function upload(params, corpo, tipo) {
  const r = await fetch(`${BASE}/api/documentos?${new URLSearchParams(params)}`, { method: 'POST', body: corpo,
    headers: { Cookie: cookie, 'Content-Type': tipo, 'X-Radar-Upload': '1' } });
  return { status: r.status, data: await r.json().catch(() => null) };
}
let docId;
await teste('enviar documento (PDF) com validade', async () => {
  const venc = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const r = await upload({ tipo: 'fgts', descricao: 'teste', emissao: '2026-11-01', validade: venc, nome: 'crf.pdf' }, pdf, 'application/pdf');
  espera(r.status === 201 && r.data.status === 'vencendo', `${r.status} ${JSON.stringify(r.data)}`);
  docId = r.data.id;
});
await teste('baixar documento devolve o mesmo arquivo', async () => {
  const r = await fetch(`${BASE}/api/documentos/${docId}/arquivo`, { headers: { Cookie: cookie } });
  const b = Buffer.from(await r.arrayBuffer());
  espera(r.ok && b.equals(pdf), `HTTP ${r.status}, ${b.length} bytes`);
  espera(/attachment/.test(r.headers.get('content-disposition')), 'não veio como download');
});
await teste('arquivo HTML é recusado (segurança)', async () => {
  const r = await upload({ tipo: 'outro', nome: 'x.html' }, Buffer.from('<script>alert(1)</script>'), 'text/html');
  espera(r.status === 400, `HTTP ${r.status}`);
});
await teste('envio sem cabeçalho de upload é bloqueado', async () => {
  const r = await fetch(`${BASE}/api/documentos?tipo=outro`, { method: 'POST', body: pdf, headers: { Cookie: cookie, 'Content-Type': 'application/pdf' } });
  espera(r.status === 415, `HTTP ${r.status}`);
});
await teste('documento sem login é bloqueado', async () => {
  const r = await fetch(`${BASE}/api/documentos/${docId}/arquivo`);
  espera(r.status === 401, `HTTP ${r.status}`);
});
await teste('editar validade e listar', async () => {
  const r = await req('PUT', `/api/documentos/${docId}`, { tipo: 'fgts', descricao: 'teste', emissao: '2026-11-01', validade: '2020-01-01' });
  espera(r.status === 200 && r.data.status === 'vencido', JSON.stringify(r.data));
  espera((await req('GET', '/api/documentos')).data.some((d) => d.id === docId), 'não listou');
});
await teste('excluir documento', async () => {
  espera((await req('DELETE', `/api/documentos/${docId}`)).status === 204, 'não excluiu');
  espera((await req('GET', `/api/documentos/${docId}/arquivo`)).status === 404, 'ainda existe');
});

console.log('\nAssistente de lances');
let planId;
await teste('criar planilha com itens', async () => {
  const r = await req('POST', '/api/lances', { titulo: 'Teste', sessaoEm: '2030-01-10T09:00',
    parametros: { impostos: 10, despesas: 5, margemMin: 5, margemAlvo: 15 }, itens: [{ descricao: 'Item A', quantidade: 2, custo: 100, referencia: 150 }] });
  espera(r.status === 201 && r.data.itens.length === 1 && r.data.parametros.impostos === 10, JSON.stringify(r.data));
  planId = r.data.id;
});
await teste('salvar alterações da planilha', async () => {
  const r = await req('PUT', `/api/lances/${planId}`, { itens: [{ descricao: 'Item A', quantidade: 3, custo: 120 }, { descricao: 'Item B', quantidade: 1, custo: 50 }] });
  espera(r.data.itens.length === 2 && r.data.itens[0].custo === 120, JSON.stringify(r.data.itens));
});
await teste('registrar e apagar lance', async () => {
  let r = await req('POST', `/api/lances/${planId}/registros`, { item: 0, valor: 140.5, posicao: 2, melhorConcorrente: 141 });
  espera(r.status === 201 && r.data.registros.length === 1, JSON.stringify(r.data));
  espera((await req('POST', `/api/lances/${planId}/registros`, { item: 9, valor: 1 })).status === 400, 'aceitou item inexistente');
  r = await req('DELETE', `/api/lances/${planId}/registros/${r.data.registros[0].id}`);
  espera(r.data.registros.length === 0, 'não apagou');
});
await teste('data de sessão inválida é recusada', async () => {
  espera((await req('PUT', `/api/lances/${planId}`, { sessaoEm: 'amanhã' })).status === 400, 'aceitou');
});
await teste('excluir planilha', async () => {
  espera((await req('DELETE', `/api/lances/${planId}`)).status === 204, 'não excluiu');
  espera((await req('GET', `/api/lances/${planId}`)).status === 404, 'ainda existe');
});

console.log('\nBusca por item e análise de mercado');
await teste('busca dentro dos itens', async () => {
  const r = await req('GET', '/api/busca?emItens=1&q=papel&tam=5');
  espera(r.status === 200 && r.data.itensProgresso, JSON.stringify(r.data).slice(0, 150));
  if (r.data.items.length) espera(r.data.items.every((i) => i.itensEncontrados?.length), 'resultado sem o item encontrado');
  console.log(`      ${r.data.total} licitações · itens indexados em ${r.data.itensProgresso.percentual}% das abertas`);
});
await teste('termos aceitos registrados na conta', async () => {
  espera((await req('GET', '/api/me')).data?.aceitouTermos === true, 'sem aceite');
});
await teste('análise de mercado (papel A4, 10 licitações)', async () => {
  let r = await req('POST', '/api/mercado', { termo: 'papel A4', amostra: 10 });
  espera(r.status === 202 && r.data.id, `${r.status} ${JSON.stringify(r.data)}`);
  const t0 = Date.now();
  while (r.data.status === 'rodando' && Date.now() - t0 < 180000) { await new Promise((ok) => setTimeout(ok, 3000)); r = await req('GET', `/api/mercado/${r.data.id}`); }
  espera(r.data.status === 'pronto', `status ${r.data.status} ${r.data.erro || ''}`);
  const m = r.data.resultado;
  espera(m.amostra.licitacoesAnalisadas > 0 && Array.isArray(m.unidades) && Array.isArray(m.compradores), 'resultado incompleto');
  espera(!m.registros.some((x) => /^\d{11}$/.test(String(x.fornecedorDoc))), 'CPF de fornecedor exposto');
  console.log(`      ${m.amostra.precosPagos} preços pagos; mediana ${m.unidades[0] ? m.unidades[0].mediana.toFixed(2) + ' por ' + m.unidades[0].unidade : '—'}`);
});
await teste('análise sem termo é recusada', async () => {
  espera((await req('POST', '/api/mercado', { termo: '  ' })).status === 400, 'aceitou');
});

console.log('\nOrçamento');
let orcId;
await teste('criar orçamento com itens', async () => {
  const r = await req('POST', '/api/orcamentos', { titulo: 'Teste orçamento', itens: [
    { codigo: '1', descricao: 'Escavação', unidade: 'm3', quantidade: 120, custo: 45.37, referencia: 60 },
    { codigo: '2', descricao: 'Placa', unidade: 'un', quantidade: 1, custo: 900, referencia: 1150 }] });
  espera(r.status === 201 && r.data.calculo?.bdi > 0, `${r.status} ${JSON.stringify(r.data).slice(0, 150)}`);
  orcId = r.data.id;
  console.log(`      BDI padrão ${r.data.calculo.bdi}% · preço global R$ ${r.data.calculo.totais.preco}`);
});
await teste('BDI pela fórmula do TCU', async () => {
  const b = { ac: 4, s: 0.4, r: 1.27, g: 0.4, df: 1.23, l: 7.4, pis: 0.65, cofins: 3, iss: 2, cprb: 0 };
  const r = await req('PUT', `/api/orcamentos/${orcId}`, { bdi: b });
  espera(r.data.calculo.bdi === 22.23, `BDI ${r.data.calculo.bdi}`);
});
await teste('proposta readequada fecha no valor final e respeita o teto', async () => {
  const r = await req('PUT', `/api/orcamentos/${orcId}`, { proposta: { valorFinal: 7000, metodo: 'linear' } });
  const p = r.data.readequada;
  espera(p && Math.abs(p.total - 7000) < 0.005, `total ${p?.total} ${p?.erro || ''}`);
  espera(p.itens.every((i) => i.precoReadequado <= i.referencia), 'item acima do teto');
});
await teste('ler planilha CSV do edital', async () => {
  const csv = 'Código;Descrição;Unidade;Quantidade;Preço unitário\n101;Tubo PVC 100mm;m;30;12,50\n';
  const r = await fetch(`${BASE}/api/orcamentos/ler-planilha?nome=p.csv`, { method: 'POST', body: csv, headers: { Cookie: cookie, 'Content-Type': 'text/csv', 'X-Radar-Upload': '1' } });
  const d = await r.json();
  espera(r.ok && d.linhas.length === 1 && d.sugestao.descricao === 1 && d.sugestao.quantidade === 3, JSON.stringify(d).slice(0, 200));
});
await teste('exportar Excel do orçamento e da proposta', async () => {
  for (const q of ['', '?tipo=proposta']) {
    const r = await fetch(`${BASE}/api/orcamentos/${orcId}/excel${q}`, { headers: { Cookie: cookie } });
    const b = Buffer.from(await r.arrayBuffer());
    espera(r.ok && b.subarray(0, 2).toString() === 'PK', `HTTP ${r.status} (${q || 'orçamento'})`);
  }
});
await teste('orçamento de outra conta/sem login é bloqueado', async () => {
  const r = await fetch(`${BASE}/api/orcamentos/${orcId}`);
  espera(r.status === 401, `HTTP ${r.status}`);
});
// PDF mínimo com texto (uma linha por instrução), para testar a leitura de edital
function pdfDeTexto(linhas) {
  const esc = (t) => t.replace(/[\\()]/g, (c) => '\\' + c);
  const conteudo = 'BT /F1 9 Tf ' + linhas.map((l, i) => `1 0 0 1 40 ${800 - i * 14} Tm (${esc(l)}) Tj`).join(' ') + ' ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(conteudo, 'latin1')} >>\nstream\n${conteudo}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  let pdf = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(pdf, 'latin1')); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}
await teste('ler edital em PDF (informações, exigências e itens)', async () => {
  const pdf = pdfDeTexto(['PREFEITURA MUNICIPAL DE TESTE', 'CONCORRENCIA ELETRONICA N. 7/2026', 'OBJETO: reforma da quadra poliesportiva da escola municipal.', '',
    'A sessao publica sera no dia 10/12/2026 as 09h00. Criterio: menor preco global.', 'Certidao Negativa de Debitos Trabalhistas (CNDT) e Certificado de Regularidade do FGTS.',
    '1.1 94965 SINAPI Concreto fck 25 MPa preparo mecanico M3 18,50 612,44 11.330,14', '1.2 88489 SINAPI Pintura latex acrilica duas demaos M2 980,00 16,31 15.983,80']);
  const r = await fetch(`${BASE}/api/orcamentos/ler-edital`, { method: 'POST', body: pdf, headers: { Cookie: cookie, 'Content-Type': 'application/pdf', 'X-Radar-Upload': '1' } });
  const d = await r.json();
  espera(r.ok, JSON.stringify(d));
  espera(d.info.numero === '7/2026' && d.info.sessao?.startsWith('10/12/2026') && /quadra/.test(d.info.objeto || ''), 'informações: ' + JSON.stringify(d.info));
  espera(d.exigencias.some((x) => x.tipo === 'cndt') && d.exigencias.some((x) => x.tipo === 'fgts'), 'exigências: ' + d.exigencias.map((x) => x.tipo));
  espera(d.itens.length === 2 && d.itens[0].codigo === '94965' && d.itens[0].quantidade === 18.5 && d.itens[1].referencia === 16.31, 'itens: ' + JSON.stringify(d.itens));
});
await teste('arquivo que não é PDF é recusado', async () => {
  const r = await fetch(`${BASE}/api/orcamentos/ler-edital`, { method: 'POST', body: 'não é pdf', headers: { Cookie: cookie, 'Content-Type': 'application/pdf', 'X-Radar-Upload': '1' } });
  espera(r.status === 400, `HTTP ${r.status}`);
});
await teste('SINAPI: só o administrador importa base; usuário consulta', async () => {
  const r = await fetch(`${BASE}/api/sinapi/importar?uf=SP&referencia=2026-10&regime=desonerado&nome=x.xlsx`, { method: 'POST', body: 'x', headers: { Cookie: cookie, 'Content-Type': 'application/octet-stream', 'X-Radar-Upload': '1' } });
  espera(r.status === 403, `importar: HTTP ${r.status}`);
  espera((await req('GET', '/api/sinapi/bases')).status === 200, 'bases');
  const a = await req('POST', `/api/orcamentos/${orcId}/sinapi`, { uf: 'SP', referencia: '1999-01', regime: 'desonerado' });
  espera(a.status === 200 && a.data.preenchidos === 0, JSON.stringify(a.data).slice(0, 150));
});
await teste('pacote do edital (ZIP com PDF + planilha) monta a planilha sozinho', async () => {
  const { default: JSZip } = await import('jszip');
  const z = new JSZip();
  z.file('Edital.pdf', pdfDeTexto(['PREFEITURA MUNICIPAL DE TESTE', 'PREGAO ELETRONICO N. 9/2026', 'OBJETO: aquisicao de tubos e conexoes para a rede de agua.', '',
    'Valor total estimado: R$ 1.500,00.', 'Certificado de Regularidade do FGTS.']));
  z.file('Anexos/Planilha.csv', 'Item;Código;Descrição;Unidade;Quantidade;Preço unitário\n1;101;Tubo PVC 100 mm;m;30;30,00\n2;102;Joelho PVC 100 mm;un;20;30,00\n');
  z.file('Anexos/projeto.dwg', 'x');
  const zip = await z.generateAsync({ type: 'nodebuffer' });
  const o = await req('POST', '/api/orcamentos', { titulo: 'Novo orçamento' });
  const r = await fetch(`${BASE}/api/orcamentos/${o.data.id}/pacote?nome=edital.zip`, { method: 'POST', body: zip, headers: { Cookie: cookie, 'Content-Type': 'application/zip', 'X-Radar-Upload': '1' } });
  const d = await r.json();
  espera(r.ok, JSON.stringify(d).slice(0, 200));
  espera(d.orcamento.itens.length === 2 && d.confereComEstimado === true, `itens ${d.orcamento.itens.length}, confere ${d.confereComEstimado}`);
  espera(/9\/2026/.test(d.orcamento.titulo), 'título não veio do edital: ' + d.orcamento.titulo);
  // ganhou com 10% de desconto: proposta de R$ 1.350,00 exatos
  const p = await req('PUT', `/api/orcamentos/${o.data.id}`, { proposta: { modo: 'desconto', desconto: 10, metodo: 'linear' } });
  espera(p.data.readequada?.total === 1350, 'total ' + JSON.stringify(p.data.readequada).slice(0, 120));
  const pdf = await fetch(`${BASE}/api/orcamentos/${o.data.id}/pdf?tipo=proposta`, { headers: { Cookie: cookie } });
  const b = Buffer.from(await pdf.arrayBuffer());
  espera(pdf.ok && b.subarray(0, 5).toString() === '%PDF-' && b.length > 1500, `PDF HTTP ${pdf.status} ${b.length} bytes`);
  await req('DELETE', `/api/orcamentos/${o.data.id}`);
});
await teste('pacote lê BDI e composições e readequa tudo no PDF/Excel', async () => {
  const { default: JSZip } = await import('jszip');
  const z = new JSZip();
  z.file('Edital.pdf', pdfDeTexto(['PREFEITURA MUNICIPAL DE TESTE', 'CONCORRENCIA N. 7/2026', 'OBJETO: reforma de escola.', 'Valor total estimado: R$ 1.250,00.']));
  z.file('BDI.pdf', pdfDeTexto(['COMPOSICAO DO BDI', 'Administracao Central (AC) 4,00%', 'Seguro e Garantia (S+G) 0,80%', 'Risco (R) 1,27%',
    'Despesas Financeiras (DF) 1,23%', 'Lucro (L) 7,40%', 'PIS 0,65%', 'COFINS 3,00%', 'ISS 2,00%', 'BDI ADOTADO 25,00%']));
  z.file('Composicoes.pdf', pdfDeTexto(['COMPOSICOES DE CUSTO UNITARIO', 'COMPOSICAO 1 PINTURA LATEX M2 10,00',
    'SINAPI 88310 PINTOR COM ENCARGOS H 0,2000 R$ 30,0000 R$ 6,00', 'SINAPI 7356 TINTA LATEX L 0,4000 R$ 10,0000 R$ 4,00']));
  z.file('Planilha.csv', 'Item;Código;Descrição;Unidade;Quantidade;Preço unitário\n1;1;Pintura latex;m2;100;12,50\n');
  const zip = await z.generateAsync({ type: 'nodebuffer' });
  const o = await req('POST', '/api/orcamentos', { titulo: 'Novo orçamento' });
  const r = await fetch(`${BASE}/api/orcamentos/${o.data.id}/pacote?nome=edital.zip`, { method: 'POST', body: zip, headers: { Cookie: cookie, 'Content-Type': 'application/zip', 'X-Radar-Upload': '1' } });
  const d = await r.json();
  espera(r.ok, JSON.stringify(d).slice(0, 200));
  const ax = d.orcamento.anexos || {};
  espera(ax.bdiEdital?.adotado === 25 || d.orcamento.bdi?.adotado === 25, 'BDI adotado: ' + JSON.stringify(ax.bdiEdital || d.orcamento.bdi).slice(0, 150));
  espera(ax.composicoes?.length === 1 && ax.composicoes[0].insumos.length === 2, 'composições: ' + JSON.stringify(ax.composicoes).slice(0, 150));
  await req('PUT', `/api/orcamentos/${o.data.id}`, { proposta: { modo: 'desconto', desconto: 20, metodo: 'linear' } });
  const x = await fetch(`${BASE}/api/orcamentos/${o.data.id}/excel?tipo=proposta`, { headers: { Cookie: cookie } });
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await x.arrayBuffer()));
  const nomes = wb.worksheets.map((w) => w.name).join(',');
  espera(/BDI/.test(nomes) && /Composi/.test(nomes), 'abas: ' + nomes);
  await req('DELETE', `/api/orcamentos/${o.data.id}`);
});
await teste('mercado: mais comprados e busca de desertas', async () => {
  const r = await req('GET', '/api/mercado/mais-comprados?uf=SP&ordem=valor');
  espera(r.status === 200 && Array.isArray(r.data.produtos), `HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  espera((await req('GET', '/api/mercado/mais-comprados?uf=XX')).status === 400, 'UF inválida aceita');
  const d = await req('POST', '/api/mercado', { tipo: 'desertas', termo: '', amostra: 10 });
  espera(d.status === 202 && d.data.id, `desertas: HTTP ${d.status}`);
  return `${r.data.produtos.length} produtos em SP (itens de ${r.data.cobertura}% das abertas)`;
});
await teste('prospecção: só o administrador acessa; descadastro com link inválido', async () => {
  espera((await req('GET', '/api/prospeccao')).status === 403, 'usuário comum acessou a prospecção');
  espera((await req('POST', '/api/prospeccao/procurar', {})).status === 403, 'usuário comum disparou a busca');
  const r = await fetch(`${BASE}/api/descadastrar?t=123.abc`);
  espera(r.ok && /inválido/i.test(await r.text()), `descadastro: HTTP ${r.status}`);
});
await teste('área de clientes: cadastro, trabalho, documento e painel', async () => {
  const c = await req('POST', '/api/clientes', { nome: 'Cliente Teste Ltda', plano: 'mensal', mensalidade: '300', diaCobranca: 5, palavras: 'pavimentação' });
  espera(c.status === 201 && c.data.id, JSON.stringify(c.data).slice(0, 150));
  const t = await req('POST', `/api/clientes/${c.data.id}/trabalhos`, { tipo: 'readequada', valor: '1500', status: 'entregue' });
  espera(t.data.trabalhos?.length === 1 && t.data.aReceber === 1500, 'trabalho: ' + JSON.stringify(t.data).slice(0, 150));
  const d = await fetch(`${BASE}/api/clientes/${c.data.id}/documentos?tipo=fgts&validade=2099-01-01`, { method: 'POST', body: '', headers: { Cookie: cookie, 'Content-Type': 'application/octet-stream', 'X-Radar-Upload': '1' } });
  espera(d.status === 201 && (await d.json()).documentos?.length === 1, `documento: HTTP ${d.status}`);
  const l = await req('GET', '/api/clientes');
  espera(l.data.painel.mensalidades === 300 && l.data.painel.aReceber === 1500, 'painel: ' + JSON.stringify(l.data.painel));
  espera((await req('DELETE', `/api/clientes/${c.data.id}`)).status === 204, 'não excluiu');
});
await teste('orçamento de produtos: preço com impostos, mínimo e proposta em PDF', async () => {
  const o = await req('POST', '/api/precos', { titulo: 'Teste produtos', config: { regime: 'simples', simples: 10, administrativas: 5, comissao: 0, outras: 0, prazoDias: 30, taxaMes: 1.5, margem: 15, freteTipo: 'percentual', frete: 3, difal: 0 },
    itens: [{ descricao: 'Papel A4', unidade: 'resma', quantidade: 100, custo: 20, referencia: 31 }] });
  espera(o.status === 201, JSON.stringify(o.data).slice(0, 150));
  const i = o.data.calculo.itens[0];
  espera(i.preco === 30.07 && i.precoMinimo === 24.67 && i.situacao === 'ok', `preço ${i.preco} mínimo ${i.precoMinimo} ${i.situacao}`);
  const pdf = await fetch(`${BASE}/api/precos/${o.data.id}/pdf`, { headers: { Cookie: cookie } });
  const b = Buffer.from(await pdf.arrayBuffer());
  espera(pdf.ok && b.subarray(0, 5).toString() === '%PDF-', `PDF HTTP ${pdf.status}`);
  espera((await req('DELETE', `/api/precos/${o.data.id}`)).status === 204, 'não excluiu');
});
await teste('dados da empresa salvos na conta', async () => {
  const r = await req('PUT', '/api/me', { empresa: { razao: 'Empresa Teste Ltda', cnpj: '00.000.000/0001-00', validade: '60' } });
  espera(r.data.empresa?.razao === 'Empresa Teste Ltda', JSON.stringify(r.data.empresa));
});
await teste('excluir orçamento', async () => {
  espera((await req('DELETE', `/api/orcamentos/${orcId}`)).status === 204, 'não excluiu');
});

await teste('excluir conta (remove alertas e favoritos)', async () => {
  espera((await req('DELETE', '/api/me')).status === 204, 'não excluiu');
  espera((await req('POST', '/api/login', { email, senha: 'nova-senha-123' }, { semCookie: true })).status === 400, 'conta ainda existe');
});

console.log(`\n${ok} passaram, ${falhas} falharam`);
process.exit(falhas ? 1 : 0);
