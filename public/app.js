/* Radar Licitações — frontend (SPA com rotas por hash) */
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
let META = { ufs: [], modalidades: {}, planos: {} };
let USUARIO = null;
let FAVS = new Set();

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtCompacto = (v) => { const n = Number(v) || 0; if (n >= 1e9) return `R$ ${(n / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} bi`; if (n >= 1e6) return `R$ ${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`; if (n >= 1e3) return `R$ ${Math.round(n / 1e3).toLocaleString('pt-BR')} mil`; return `R$ ${Math.round(n).toLocaleString('pt-BR')}`; };
const fmtNum = (n) => (n == null ? '—' : Number(n).toLocaleString('pt-BR'));
const fmtMoeda = (n) => (n == null ? 'Valor não informado' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmtData = (d) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const hojeISO = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10); // horário de Brasília

async function api(url, opts = {}) {
  if (opts.body && typeof opts.body !== 'string') {
    opts = { ...opts, body: JSON.stringify(opts.body), headers: { 'Content-Type': 'application/json', ...opts.headers } };
  } else if (!opts.body && ['POST', 'PUT', 'PATCH'].includes(String(opts.method || '').toUpperCase())) {
    opts = { ...opts, body: '{}', headers: { 'Content-Type': 'application/json', ...opts.headers } }; // o servidor só aceita JSON
  }
  const r = await fetch(url, opts);
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.erro || `Erro ${r.status}`); e.status = r.status; throw e; }
  return data;
}

function toast(msg) {
  $('#toastMsg').textContent = msg;
  bootstrap.Toast.getOrCreateInstance('#toast', { delay: Math.max(3000, String(msg).length * 60) }).show();
}

/* ---------- Usuário ---------- */
async function carregarUsuario() {
  USUARIO = await api('/api/me').catch(() => null);
  FAVS = new Set();
  if (USUARIO) {
    const favs = await api('/api/favoritos').catch(() => []);
    favs.forEach((f) => FAVS.add(f.id));
  }
  renderUserArea();
  atualizarAvisoDocs();
}

function renderUserArea() {
  $('#favCount').textContent = USUARIO ? FAVS.size : '';
  $('#menuAdmin').classList.toggle('d-none', !USUARIO?.admin);
  $('#menuSaude')?.classList.toggle('d-none', !USUARIO?.admin);
  $('#menuProsp')?.classList.toggle('d-none', !USUARIO?.admin);
  $('#menuFunil')?.classList.toggle('d-none', !USUARIO?.admin);
  $('#menuMkt')?.classList.toggle('d-none', !USUARIO?.admin);
  $('#menuImp')?.classList.toggle('d-none', !USUARIO?.admin);
  $('#userArea').innerHTML = USUARIO
    ? `<div class="dropdown">
        <button class="user-btn" data-bs-toggle="dropdown" aria-label="Menu da conta"><span class="avatar">${esc(USUARIO.nome.trim()[0]?.toUpperCase() || '?')}</span>
          <span class="d-none d-sm-inline fw-medium">${esc(USUARIO.nome.split(' ')[0])}</span>
          <span class="chip ${USUARIO.plano === 'pro' ? 'chip-amber' : ''}">${esc(USUARIO.planoInfo.nome)}</span><i class="bi bi-chevron-down small text-muted"></i></button>
        <ul class="dropdown-menu dropdown-menu-end">
          <li><a class="dropdown-item" href="#conta"><i class="bi bi-gear"></i> Minha conta</a></li>
          <li><a class="dropdown-item" href="#alertas"><i class="bi bi-bell"></i> Meus alertas</a></li>
          ${USUARIO.admin ? '<li><a class="dropdown-item" href="#admin"><i class="bi bi-shield-lock"></i> Administração</a></li>' : ''}
          <li><hr class="dropdown-divider"></li>
          <li><button class="dropdown-item" id="btnSair"><i class="bi bi-box-arrow-right"></i> Sair</button></li>
        </ul></div>`
    : META?.privado ? '<a class="btn btn-sm btn-primary" href="#entrar">Entrar</a>'
    : '<a class="btn btn-sm btn-ghost me-1 d-none d-sm-inline-block" href="#entrar">Entrar</a><a class="btn btn-sm btn-primary" href="#entrar?aba=cadastro">Criar conta</a>';
  $('#btnSair')?.addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST', body: {} });
    await carregarUsuario();
    location.hash = 'painel';
  });
}

function pedirLogin(msg) {
  return `<div class="empty"><div class="ico tone-brand"><i class="bi bi-person-lock"></i></div>
    <p class="mb-3">${esc(msg)}</p>
    <a class="btn btn-primary" href="#entrar?volta=${encodeURIComponent(location.hash.slice(1))}">Entrar ou criar conta grátis</a>
  </div>`;
}

const cabecalho = (titulo, sub = '') => `<div class="page-head"><h1 class="page-title">${titulo}</h1>${sub ? `<p class="page-sub">${sub}</p>` : ''}</div>`;
const vazio = (icone, msg) => `<div class="empty"><div class="ico tone-brand"><i class="bi ${icone}"></i></div><p class="mb-0 text-muted">${msg}</p></div>`;

/* ---------- Componentes ---------- */
// Use em páginas que esperam dados: const viva = paginaViva(); ... await ...; if (!viva()) return;
const paginaViva = () => { const id = navId; return () => id === navId; };
const loading = (h = 120) => `<div class="skeleton" style="height:${h}px"></div>`;
const erro = (msg) => `<div class="alert alert-danger"><i class="bi bi-exclamation-triangle"></i> ${esc(msg)}</div>`;

function kpi(tom, icone, num, lbl, href) {
  return `<div class="col-6 col-xl-3"><a class="kpi" href="${href}">
    <div class="d-flex justify-content-between align-items-start"><span class="ico tone-${tom}"><i class="bi ${icone}"></i></span><i class="bi bi-arrow-up-right text-muted small"></i></div>
    <div class="num">${num}</div><div class="lbl">${lbl}</div>
  </a></div>`;
}

function gridUfs(stats, marcadas = []) {
  const max = Math.max(1, ...Object.values(stats.porUf).map((n) => n || 0));
  return `<div class="uf-grid">${META.ufs.map((uf) => `
    <a class="uf-tile ${marcadas.includes(uf) ? 'marcada' : ''}" href="#busca?uf=${uf}" title="Ver licitações abertas em ${uf}">
      <div class="top"><span class="sigla">${uf}</span><span class="qtd">${fmtNum(stats.porUf[uf])}</span></div>
      <div class="bar"><span style="width:${Math.max(2, ((stats.porUf[uf] || 0) / max) * 100)}%"></span></div>
    </a>`).join('')}</div>`;
}

function highlight(text, q) {
  const safe = esc(text);
  const words = (q || '').split(/\s+/).filter((w) => w.length > 2).map((w) => esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return words.length ? safe.replace(new RegExp(`(${words.join('|')})`, 'gi'), '<mark>$1</mark>') : safe;
}

function cardLicitacao(it, q) {
  const dias = it.encerramentoPropostas ? (new Date(it.encerramentoPropostas) - Date.now()) / 86_400_000 : null;
  const encHoje = it.encerramentoPropostas?.slice(0, 10) === hojeISO();
  const prazo = dias == null ? '' : dias < 0 ? '<span class="chip">Prazo encerrado</span>'
    : encHoje ? '<span class="chip chip-red"><i class="bi bi-alarm"></i> Encerra hoje</span>'
    : dias <= 2 ? `<span class="chip chip-red"><i class="bi bi-alarm"></i> ${Math.ceil(dias)} dia(s)</span>`
    : dias <= 7 ? `<span class="chip chip-amber">${Math.ceil(dias)} dias</span>`
    : `<span class="chip">${Math.ceil(dias)} dias</span>`;
  return `<article class="lic">
      <div class="meta-top">
        <span class="chip chip-brand">${esc(it.modalidade)}</span>
        <span class="chip"><i class="bi bi-geo-alt"></i> ${esc(it.municipio)}/${esc(it.uf)}</span>
        ${it.distanciaKm != null ? `<span class="chip chip-blue">${it.distanciaKm} km</span>` : ''}
        ${prazo}
        <button class="fav-btn" data-fav="${esc(it.id)}" title="Favoritar" aria-label="Favoritar"><i class="bi ${FAVS.has(it.id) ? 'bi-star-fill' : 'bi-star'}"></i></button>
      </div>
      <h3>${esc(it.titulo)}</h3>
      <div class="orgao">${esc(it.orgao)}${it.esfera ? ` · ${esc(it.esfera)}` : ''}</div>
      <p class="objeto">${highlight(it.objeto, q)}</p>
      ${it.itensEncontrados?.length ? `<div class="itens-achados">${it.itensEncontrados.map((i) => `<div><span class="text-muted">Item ${i.numero}:</span> ${highlight(i.descricao.slice(0, 160), q)}
        <span class="text-muted">· ${fmtNum(i.quantidade)} ${esc(i.unidade || '')}${i.valorUnitario ? ` · ref. ${fmtMoeda(i.valorUnitario)}/un.` : ''}</span></div>`).join('')}</div>` : ''}
      <div class="foot">
        <span>Propostas até <b>${fmtData(it.encerramentoPropostas)}</b></span>
        <span class="${it.valor ? 'valor' : ''}">${fmtMoeda(it.valor)}</span>
        <div class="acoes">
          ${it.linkPncp ? `<a class="btn btn-sm btn-ghost" href="${esc(it.linkPncp)}" target="_blank" rel="noopener">PNCP <i class="bi bi-box-arrow-up-right"></i></a>` : ''}
          ${it.linkSistemaOrigem ? `<a class="btn btn-sm btn-outline-success" href="${esc(it.linkSistemaOrigem)}" target="_blank" rel="noopener" title="Abrir a plataforma onde acontece o pregão"><i class="bi bi-lightning-charge"></i> Pregão</a>` : `<button class="btn btn-sm btn-outline-success" data-pregao="${esc(it.id)}" title="Abrir a plataforma onde acontece o pregão"><i class="bi bi-lightning-charge"></i> Pregão</button>`}
          <button class="btn btn-sm btn-ghost" data-zap="${esc(it.id)}" title="Resumo dos itens para mandar no WhatsApp"><i class="bi bi-whatsapp text-success"></i></button>
          <button class="btn btn-sm btn-outline-primary" data-det="${esc(it.id)}">Ver detalhes</button>
        </div>
      </div>
    </article>`;
}

function bindLista(container, items) {
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  container.addEventListener('click', async (e) => {
    const fav = e.target.closest('[data-fav]');
    if (fav) {
      if (!USUARIO) { toast('Entre na sua conta para salvar favoritos'); return; }
      const id = fav.dataset.fav;
      try {
        if (FAVS.has(id)) { await api('/api/favoritos?id=' + encodeURIComponent(id), { method: 'DELETE' }); FAVS.delete(id); }
        else { await api('/api/favoritos', { method: 'POST', body: byId[id] }); FAVS.add(id); }
        fav.innerHTML = `<i class="bi ${FAVS.has(id) ? 'bi-star-fill' : 'bi-star'}"></i>`;
        $('#favCount').textContent = FAVS.size;
      } catch (err) { toast(err.message); }
      return;
    }
    const preg = e.target.closest('[data-pregao]');
    if (preg) { irAoPregao(preg); return; }
    const zap = e.target.closest('[data-zap]');
    if (zap) { abrirDetalhe(byId[zap.dataset.zap], { resumo: true }); return; }
    const det = e.target.closest('[data-det]');
    if (det) abrirDetalhe(byId[det.dataset.det]);
  });
}

// abre o link direto da plataforma do pregão; sem link exato, abre a página do portal e avisa
async function irAoPregao(btn) {
  const aba = window.open('', '_blank'); // abre já, no clique, para o navegador não bloquear
  const html = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Pregão';
  try {
    const { portal } = await Promise.race([api('/api/licitacao/portal?id=' + encodeURIComponent(btn.dataset.pregao)), new Promise((_, rej) => setTimeout(() => rej(new Error('A consulta demorou. Tente de novo ou abra pelo botão PNCP.')), 14000))]);
    if (portal?.url) {
      if (aba) aba.location = portal.url; else window.open(portal.url, '_blank');
      toast(portal.exato ? `Abrindo ${portal.nome}` : `Abrindo ${portal.nome} (página inicial: o PNCP não informou o link direto desta licitação — procure pelo número do edital)`);
    } else {
      if (aba) aba.close();
      toast(portal?.nome ? `Plataforma: ${portal.nome}. Sem link — abra pelo PNCP.` : 'O órgão ainda não informou a plataforma no PNCP. Abra pelo botão PNCP.');
    }
  } catch (err) { if (aba) aba.close(); toast(err.message); }
  btn.disabled = false; btn.innerHTML = html;
}

function paginacao(total, pagina, tam, link) {
  const totalPag = Math.min(Math.ceil(total / tam), 500);
  if (totalPag <= 1) return '';
  return `<nav><ul class="pagination justify-content-center">
    <li class="page-item ${pagina <= 1 ? 'disabled' : ''}"><a class="page-link" href="${link(pagina - 1)}">« Anterior</a></li>
    <li class="page-item disabled"><span class="page-link">Página ${pagina} de ${fmtNum(totalPag)}</span></li>
    <li class="page-item ${pagina >= totalPag ? 'disabled' : ''}"><a class="page-link" href="${link(pagina + 1)}">Próxima »</a></li>
  </ul></nav>`;
}

/* ---------- Detalhe ---------- */
/** Termo curto para procurar fornecedor: o começo da descrição do item, sem medidas e códigos */
const termoFornecedor = (desc) => String(desc || '').replace(/\s+/g, ' ').split(/[,;:(\-–]|\s\d/)[0].trim().split(' ').slice(0, 7).join(' ').toLowerCase();
const buscaFornecedores = (descricao, cidade, uf) => {
  const termo = termoFornecedor(descricao); if (!termo) return '';
  const q = encodeURIComponent, g = (t) => `https://www.google.com/search?q=${q(t)}`;
  const links = [
    ['Google: fornecedor / atacado', g(`${termo} fornecedor atacado`)], ['Google Maps: perto do órgão', `https://www.google.com/maps/search/${q(`${termo} ${cidade || ''} ${uf || ''}`)}`],
    ['Mercado Livre', `https://lista.mercadolivre.com.br/${q(termo).replace(/%20/g, '-')}`], ['Alibaba (importar)', `https://www.alibaba.com/trade/search?SearchText=${q(termo)}`],
    ['Quem já vendeu isso ao governo', `#mercado?aba=produto&termo=${q(termo)}`]];
  return `<details style="font-size:.78rem" class="mt-1"><summary class="text-primary" style="cursor:pointer"><i class="bi bi-shop"></i> Buscar fornecedores</summary>
    <div class="mt-1 d-flex flex-wrap gap-1">${links.map(([t, u]) => `<a class="btn btn-sm btn-outline-secondary py-0" href="${esc(u)}" ${u.startsWith('http') ? 'target="_blank" rel="noopener"' : ''}>${t}</a>`).join('')}</div>
    <div class="text-muted mt-1">Busca por: <b>${esc(termo)}</b></div></details>`;
};

/** Markdown mínimo (## títulos, listas com -, **negrito**) com escape de HTML */
function mdSimples(t) {
  return esc(t).split('\n').map((l) => /^##\s+/.test(l) ? `<div class="fw-semibold mt-2">${l.replace(/^##\s+/, '')}</div>` : /^\s*[-*]\s+/.test(l) ? `<div class="ms-3">• ${l.replace(/^\s*[-*]\s+/, '')}</div>` : l.trim() ? `<div>${l}</div>` : '').join('').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

/** Análise do edital: lê o edital publicado no PNCP e destaca prazos, garantias, exigências e pontos de atenção */
async function analisarEdital(it, btn, refazer = false) {
  const alvo = $('#detAnalise');
  if (!USUARIO) { alvo.innerHTML = erro('Entre na sua conta para analisar o edital.'); return; }
  btn.disabled = true;
  alvo.innerHTML = `<div class="alert alert-light border small mt-3"><span class="spinner-border spinner-border-sm"></span> Baixando e lendo o edital (com IA, se ligada)… (pode levar até 1 minuto em editais grandes)</div>`;
  try {
    const q = new URLSearchParams({ valor: it.valor || '', titulo: `${it.titulo} — ${it.orgao}`, texto: '1' });
    if (refazer) q.set('refazer', '1');
    const a = await api(`/api/compra/${it.orgaoCnpj}/${it.ano}/${it.sequencial}/analise-edital?${q}`);
    const cor = { alto: 'danger', medio: 'warning', baixo: 'secondary' }, rot = { alto: 'Atenção', medio: 'Confira', baixo: 'Nota' };
    const dica = (t) => (t ? ` title="${esc(t)}"` : '');
    const bloco = (titulo, lista) => !lista?.length ? '' : `<h6 class="small fw-semibold mt-3 mb-2" style="color:var(--ink)">${titulo}</h6>
      <div class="row g-2">${lista.map((x) => Array.isArray(x.valor)
        ? `<div class="col-12"><div class="small text-muted">${esc(x.rotulo)}</div><div>${x.valor.map((d) => `<span class="badge text-bg-light border me-1 mb-1">${esc(d)}</span>`).join('')}</div></div>`
        : `<div class="col-6 col-md-4"${dica(x.trecho)}><div class="small text-muted">${esc(x.rotulo)}</div><div class="fw-medium" style="color:var(--ink)">${esc(x.valor)}</div></div>`).join('')}</div>`;
    alvo.innerHTML = `<div class="card mt-3"><div class="card-body">
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h6 class="section-title m-0"><i class="bi bi-stars"></i> Análise do edital</h6>
        <div class="d-flex gap-2"><button class="btn btn-sm btn-outline-success" id="btnAnZap"><i class="bi bi-clipboard"></i> Copiar resumo</button>
        <button class="btn btn-sm btn-ghost" id="btnAnRefazer"><i class="bi bi-arrow-repeat"></i> Refazer</button></div></div>
      <div class="small text-muted mb-2">Leitura automática de ${esc((a.arquivos || []).join(', ') || 'edital')}. Passe o mouse sobre um dado para ver o trecho do edital; confira sempre no documento antes de decidir.</div>
      ${a.ia?.texto ? `<div class="border rounded p-3 mb-3 small" style="background:var(--bg-soft,#f8f9fa);color:var(--ink)"><div class="text-muted mb-2"><i class="bi bi-stars"></i> Parecer da IA — confira no edital</div>${mdSimples(a.ia.texto)}</div>` : a.iaDisponivel ? '<div class="small text-muted mb-2">A IA não respondeu desta vez; use “Refazer” para tentar de novo.</div>' : ''}
      ${a.alertas?.length ? `<h6 class="small fw-semibold mb-2" style="color:var(--ink)">Pontos de atenção</h6>${a.alertas.map((x) => `<div class="alert alert-${cor[x.nivel]} py-2 small mb-2"${dica(x.trecho)}><strong>${rot[x.nivel]}: ${esc(x.titulo)}.</strong> ${esc(x.detalhe)}</div>`).join('')}` : ''}
      ${a.iaDisponivel ? `<div class="mt-3"><h6 class="small fw-semibold mb-2" style="color:var(--ink)"><i class="bi bi-chat-dots"></i> Pergunte sobre o edital</h6>
        <form id="fPergEdital" class="d-flex gap-2"><input class="form-control form-control-sm" id="qPergEdital" maxlength="600" placeholder="Ex.: precisa de visita técnica? qual a garantia? aceita consórcio?"><button class="btn btn-sm btn-primary text-nowrap">Perguntar</button></form>
        <div id="rPergEdital" class="mt-2 small"></div></div>` : ''}
      ${bloco('Resumo', a.resumo)}${bloco('Prazos', a.prazos)}${bloco('Garantias', a.garantias)}${bloco('Participação', a.participacao)}${bloco('Documentos de habilitação', a.habilitacao)}${bloco('Qualificação técnica', a.tecnica)}${bloco('Qualificação econômico-financeira', a.financeira)}
    </div></div>`;
    $('#fPergEdital')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const q = $('#qPergEdital').value.trim(), out = $('#rPergEdital'), bt = ev.currentTarget.querySelector('button');
      if (q.length < 4) return;
      bt.disabled = true; out.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Lendo o edital…';
      try {
        const r = await api(`/api/compra/${it.orgaoCnpj}/${it.ano}/${it.sequencial}/perguntar-edital`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pergunta: q, titulo: `${it.titulo} — ${it.orgao}` }) });
        out.innerHTML = `<div class="border rounded p-2" style="color:var(--ink)"><div class="text-muted">${esc(q)}</div>${mdSimples(r.resposta)}</div>`;
      } catch (e) { out.innerHTML = erro(e.message); }
      bt.disabled = false;
    });
    $('#btnAnRefazer').onclick = (e) => { e.currentTarget.disabled = true; analisarEdital(it, btn, true); };
    $('#btnAnZap').onclick = async (e) => { try { await navigator.clipboard.writeText(a.texto || ''); e.currentTarget.innerHTML = '<i class="bi bi-check2"></i> Copiado'; } catch { prompt('Copie o resumo:', a.texto || ''); } };
  } catch (e) { alvo.innerHTML = erro(e.message); }
  btn.disabled = false;
}

async function abrirDetalhe(it, { resumo = false } = {}) {
  $('#detTitulo').textContent = `${it.titulo} — ${it.orgao}`;
  const info = [
    ['Órgão', `${it.orgao} (CNPJ ${it.orgaoCnpj})`], ['Unidade', it.unidade], ['Local', `${it.municipio}/${it.uf}`],
    ['Modalidade', it.modalidade], ['Situação', it.situacao], ['Registro de preços', it.srp ? 'Sim' : 'Não'],
    ['Publicação', fmtData(it.publicacao)], ['Abertura das propostas', fmtData(it.aberturaPropostas)],
    ['Encerramento das propostas', fmtData(it.encerramentoPropostas)], ['Valor estimado', fmtMoeda(it.valor)],
    ['Nº controle PNCP', it.id],
  ];
  $('#detCorpo').innerHTML = `
    <p class="mb-4" style="color:var(--ink)">${esc(it.objeto)}</p>
    <div class="row g-3 mb-3">${info.map(([k, v]) => `<div class="col-6 col-md-4"><div class="small text-muted">${k}</div><div class="fw-medium" style="color:var(--ink)">${esc(v)}</div></div>`).join('')}</div>
    <div class="d-flex flex-wrap gap-2">
      ${it.linkSistemaOrigem ? `<a class="btn btn-primary btn-sm" href="${esc(it.linkSistemaOrigem)}" target="_blank" rel="noopener"><i class="bi bi-send"></i> Participar no sistema de origem</a>` : ''}
      <button class="btn btn-outline-primary btn-sm" id="btnOrcar"><i class="bi bi-clipboard-data"></i> Montar orçamento (obra)</button>
      <button class="btn btn-outline-primary btn-sm" id="btnProdutos"><i class="bi bi-box-seam"></i> Calcular preço (produtos)</button>
      <button class="btn btn-outline-primary btn-sm" id="btnPrecificar"><i class="bi bi-calculator"></i> Precificar lances</button>
      <button class="btn btn-outline-primary btn-sm" id="btnAnalise"><i class="bi bi-stars"></i> Analisar edital</button>
      <button class="btn btn-outline-success btn-sm" id="btnZap" disabled><i class="bi bi-whatsapp"></i> Resumo no WhatsApp</button>
    </div>
    <div id="detCliente" class="mt-2"></div>
    <div id="detZap"></div>
    <div id="detAnalise"></div>
    <h6 class="section-title">Documentos e edital</h6><div id="detArq">${loading(40)}</div>
    <h6 class="section-title">Itens</h6><div id="detItens">${loading(80)}</div>`;
  bootstrap.Modal.getOrCreateInstance('#detalheModal').show();
  $('#btnPrecificar').addEventListener('click', (e) => { e.target.disabled = true; criarPlanilhaDeLicitacao(it); });
  $('#btnOrcar').addEventListener('click', (e) => { e.target.disabled = true; criarOrcamentoDeLicitacao(it); });
  $('#btnProdutos').addEventListener('click', (e) => { e.target.disabled = true; criarPrecosDeLicitacao(it); });
  if (USUARIO) montarDetCliente(it);
  $('#btnAnalise').addEventListener('click', (e) => analisarEdital(it, e.currentTarget));

  const base = `/api/compra/${it.orgaoCnpj}/${it.ano}/${it.sequencial}`;
  api(`${base}/arquivos`).then((arqs) => {
    $('#detArq').innerHTML = arqs?.length ? `<div class="list-group" style="--bs-list-group-border-color:var(--line)">${arqs.map((a) => `
      <a class="list-group-item list-group-item-action" href="${esc(a.url)}" target="_blank" rel="noopener">
        <i class="bi bi-file-earmark-arrow-down"></i> ${esc(a.titulo)} <small class="text-muted">— ${esc(a.tipo)}</small></a>`).join('')}</div>`
      : '<p class="text-muted">Nenhum documento publicado.</p>';
  }).catch((e) => { $('#detArq').innerHTML = erro(e.message); });

  api(`${base}/itens`).then((itens) => {
    $('#btnZap').disabled = false;
    $('#btnZap').onclick = () => mostrarResumoZap(it, itens || []);
    if (resumo) mostrarResumoZap(it, itens || []);
    if (!itens?.length) { $('#detItens').innerHTML = '<p class="text-muted">Nenhum item informado.</p>'; return; }
    const total = itens.reduce((s, i) => s + (Number(i.valorTotal) || 0), 0);
    $('#detItens').innerHTML = `<div id="detVenc" class="small mb-2"></div><div class="table-responsive"><table class="table table-sm align-middle small">
      <thead><tr><th>#</th><th>Descrição</th><th class="text-end">Qtd</th><th>Unid.</th><th class="text-end">Valor unit.</th><th class="text-end">Total</th><th>Benefício</th><th>Vencedor</th></tr></thead>
      <tbody>${itens.map((i) => `<tr><td>${i.numeroItem}</td><td>${esc(i.descricao)}${buscaFornecedores(i.descricao, it.municipio, it.uf)}</td><td class="text-end">${fmtNum(i.quantidade)}</td>
        <td>${esc(i.unidadeMedida)}</td><td class="text-end">${i.orcamentoSigiloso ? 'Sigiloso' : fmtMoeda(i.valorUnitarioEstimado)}</td>
        <td class="text-end">${i.orcamentoSigiloso ? 'Sigiloso' : fmtMoeda(i.valorTotal)}</td><td><small>${esc(i.tipoBeneficioNome)}</small>${i.situacaoCompraItemNome && !/em andamento/i.test(i.situacaoCompraItemNome) ? `<div class="text-muted" style="font-size:.72rem">${esc(i.situacaoCompraItemNome)}</div>` : ''}</td><td data-venc="${i.numeroItem}" style="min-width:150px"><span class="text-muted">…</span></td></tr>`).join('')}</tbody>
      <tfoot><tr><th colspan="5" class="text-end">Total estimado</th><th class="text-end">${fmtMoeda(total)}</th><th colspan="2"></th></tr></tfoot>
    </table></div>`;
    api(`${base}/resultados`).then((rs) => {
      const nomes = new Map();
      document.querySelectorAll('#detItens [data-venc]').forEach((td) => {
        const lst = rs.porItem?.[td.dataset.venc];
        td.innerHTML = lst?.length ? lst.map((v) => `<div><b>${esc(v.fornecedor || '')}</b>${v.porte ? ` <span class="chip">${esc(v.porte)}</span>` : ''}<div class="text-muted">${fmtMoeda(v.valorUnitario)}/un.${v.valorTotal ? ` · total ${fmtMoeda(v.valorTotal)}` : ''}</div></div>`).join('') : '<span class="text-muted">—</span>';
        for (const v of lst || []) { const k = v.doc || v.fornecedor; const o = nomes.get(k) || { nome: v.fornecedor, itens: 0, total: 0 }; o.itens++; o.total += Number(v.valorTotal) || 0; nomes.set(k, o); }
      });
      const sit = [...new Set(itens.map((i) => i.situacaoCompraItemNome).filter(Boolean))].join(' · ');
      $('#detVenc').innerHTML = nomes.size
        ? `<div class="p-2 rounded-2" style="background:#e8f7ee"><b><i class="bi bi-trophy"></i> Vencedores (${rs.itensComResultado} de ${rs.totalItens} itens com resultado)</b><ul class="mb-0 ps-3">${[...nomes.values()].sort((a, b) => b.total - a.total).map((o) => `<li>${esc(o.nome || '')} — ${o.itens} item(ns)${o.total ? ` · ${fmtMoeda(o.total)}` : ''}</li>`).join('')}</ul></div>`
        : `<div class="p-2 rounded-2 text-muted" style="background:var(--bg)"><i class="bi bi-hourglass-split"></i> Nenhum item com resultado publicado no PNCP ainda${sit ? ` (situação dos itens: ${esc(sit)})` : ''}. O órgão precisa registrar o resultado lá; quando isso acontecer, os vencedores aparecem aqui.</div>`;
    }).catch(() => { $('#detVenc').innerHTML = '<span class="text-muted">Não foi possível consultar os resultados agora.</span>'; });
  }).catch((e) => { $('#detItens').innerHTML = erro(e.message); });
}

/* ---------- Resumo da licitação para o WhatsApp ---------- */
function textoResumoZap(it, itens, max = 30) {
  const cap = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const curto = (t, n) => { const x = cap(t); return x.length > n ? `${x.slice(0, n - 1).replace(/[\s,;.:-]+\S*$/, '')}…` : x; };
  // TEXTO TODO EM MAIÚSCULAS fica difícil de ler no celular: vira "Texto em frase"
  const frase = (t) => { const x = cap(t); return x.length > 12 && x === x.toUpperCase() ? x.toLowerCase().replace(/(^|[.!?]\s+)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/(?<!\p{L})(btus?|pmoc|led|pvc|abnt|nbr|epi|usb|hd|ssd|ram|gb|tb|kva|kw|r-\d+\w*)(?!\p{L})/giu, (w) => w.toUpperCase()) : x; };
  const unid = (u, q) => {
    const x = cap(u).toLowerCase();
    if (!x || /^(unidade|und?|un\.?|unid\.?)$/.test(x)) return q === 1 ? 'unidade' : 'unidades';
    if (/^servi[cç]os?$/.test(x)) return q === 1 ? 'serviço' : 'serviços';
    if (/^horas?$/.test(x)) return q === 1 ? 'hora' : 'horas';
    return x;
  };
  const porUnid = (u) => { const x = cap(u).toLowerCase(); return !x || x.length > 10 || /^(unidade|und?|un\.?|unid\.?)$/.test(x) ? 'un.' : x.replace(/s$/, ''); };
  const objeto = cap(it.objeto).replace(/^\[[^\]]+\]\s*-\s*/, '');
  const total = itens.reduce((s, i) => s + (Number(i.valorTotal) || 0), 0);
  const linhas = [
    `*${cap(it.modalidade)} ${cap(it.titulo).replace(/^Edital\s*/i, '')}*`,
    `${cap(it.orgao)} — ${cap(it.municipio)}/${it.uf}`,
    '',
    `*Objeto:* ${curto(objeto, 400)}`,
    '',
    `📅 *Propostas até:* ${fmtData(it.encerramentoPropostas)}`,
    `💰 *Valor estimado:* ${it.valor ? fmtMoeda(it.valor) : total ? fmtMoeda(total) : 'sigiloso / não informado'}`,
    it.srp ? '📋 Registro de preços' : null,
  ].filter((l) => l != null);
  if (itens.length) {
    linhas.push('', '━━━━━━━━━━━━', `*ITENS (${itens.length})*`, '━━━━━━━━━━━━');
    for (const i of itens.slice(0, max)) {
      const q = Number(i.quantidade) || 0;
      const valores = i.orcamentoSigiloso ? 'Valor sigiloso'
        : i.valorUnitarioEstimado ? `${fmtMoeda(i.valorUnitarioEstimado)}/${porUnid(i.unidadeMedida)}${i.valorTotal && q > 1 ? ` · total ${fmtMoeda(i.valorTotal)}` : ''}` : '';
      const ben = /exclusiv|cota/i.test(i.tipoBeneficioNome || '') ? `_${cap(i.tipoBeneficioNome)}_` : '';
      linhas.push('', `*${i.numeroItem}.* ${curto(frase(i.descricao), 130)}`, `     ${fmtNum(q)} ${unid(i.unidadeMedida, q)}${valores ? ` · ${valores}` : ''}`);
      if (ben) linhas.push(`     ${ben}`);
    }
    if (itens.length > max) linhas.push('', `… e mais ${itens.length - max} itens (lista completa no edital)`);
  }
  if (it.linkPncp) linhas.push('', `🔗 ${it.linkPncp}`);
  return linhas.join('\n').trim();
}

/* Licitação → agenda de um cliente */
async function montarDetCliente(it) {
  const box = $('#detCliente'); if (!box) return;
  let lista, ja;
  try { [lista, ja] = await Promise.all([api('/api/clientes'), api(`/api/agenda/licitacao?id=${encodeURIComponent(it.id)}`)]); } catch { return; }
  const ativos = (lista.clientes || []).filter((c) => c.status !== 'encerrado');
  if (!ativos.length) { box.innerHTML = '<div class="small text-muted"><i class="bi bi-calendar-plus"></i> Cadastre seus clientes em <a href="#clientes">Clientes</a> para pôr licitações na agenda deles.</div>'; return; }
  const jaIds = new Set(ja.map((c) => c.id));
  box.innerHTML = `<div class="d-flex flex-wrap align-items-center gap-2 small">
    <i class="bi bi-calendar-plus text-primary"></i> <span>Pôr na agenda do cliente:</span>
    <select class="form-select form-select-sm" style="width:auto" id="selCliLic"><option value="">Escolha o cliente…</option>${ativos.filter((c) => !jaIds.has(c.id)).map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join('')}</select>
    <button class="btn btn-sm btn-primary" id="btnCliLic"><i class="bi bi-plus-lg"></i> Adicionar</button>
    ${ja.length ? `<span class="text-success"><i class="bi bi-check2-circle"></i> Já na agenda de: ${ja.map((c) => `<a href="#cliente?id=${c.id}">${esc(c.nome)}</a>`).join(', ')}</span>` : ''}</div>`;
  $('#btnCliLic').addEventListener('click', async () => {
    const id = $('#selCliLic').value; if (!id) return toast('Escolha o cliente');
    try { await api(`/api/clientes/${id}/licitacoes`, { method: 'POST', body: { licitacaoId: it.id } }); toast('Licitação adicionada à agenda do cliente'); montarDetCliente(it); } catch (e) { toast(e.message); }
  });
}

function mostrarResumoZap(it, itens) {
  const box = $('#detZap');
  if (!box) return;
  const max = itens.length > 30 ? 30 : itens.length;
  box.innerHTML = `<div class="panel p-3 mt-3" style="border-color:#25d366">
    <div class="d-flex flex-wrap align-items-center gap-2 mb-2"><b style="color:var(--ink)"><i class="bi bi-whatsapp text-success"></i> Resumo para o WhatsApp</b>
      ${itens.length > 30 ? `<label class="small text-muted ms-auto">Itens no resumo <select class="form-select form-select-sm d-inline-block" style="width:auto" id="zapMax">${[10, 30, 60, 100].filter((n) => n < itens.length).concat(itens.length).map((n) => `<option value="${n}" ${n === max ? 'selected' : ''}>${n === itens.length ? `todos (${n})` : n}</option>`).join('')}</select></label>` : ''}</div>
    <textarea class="form-control form-control-sm" rows="10" id="zapTexto"></textarea>
    <div class="d-flex flex-wrap gap-2 mt-2">
      <a class="btn btn-success btn-sm" id="zapAbrir" target="_blank" rel="noopener"><i class="bi bi-whatsapp"></i> Enviar no WhatsApp</a>
      <button class="btn btn-outline-secondary btn-sm" id="zapCopiar"><i class="bi bi-clipboard"></i> Copiar</button>
      ${navigator.share ? '<button class="btn btn-outline-secondary btn-sm" id="zapShare"><i class="bi bi-share"></i> Compartilhar</button>' : ''}
      <span class="small text-muted align-self-center">Você pode editar o texto antes de enviar.</span></div></div>`;
  const ta = $('#zapTexto');
  const atualizarLink = () => { $('#zapAbrir').href = `https://api.whatsapp.com/send?text=${encodeURIComponent(ta.value)}`; };
  const gerar = (n) => { ta.value = textoResumoZap(it, itens, n); atualizarLink(); };
  gerar(max);
  ta.addEventListener('input', atualizarLink);
  $('#zapMax')?.addEventListener('change', (e) => gerar(Number(e.target.value)));
  $('#zapCopiar').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand('copy'); }
    toast('Resumo copiado — cole no WhatsApp');
  });
  $('#zapShare')?.addEventListener('click', () => navigator.share({ text: ta.value }).catch(() => {}));
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- Estatísticas (atualiza enquanto sincroniza) ---------- */
let statsTimer;
async function comStats(render, onErr) {
  clearTimeout(statsTimer);
  const rotaAtual = location.hash;
  try {
    const s = await api('/api/estatisticas');
    if (location.hash !== rotaAtual) return;
    render(s);
    if (s.sincronizando || s.encerradas == null) statsTimer = setTimeout(() => location.hash === rotaAtual && comStats(render, onErr), 5000);
  } catch (e) { onErr(e); }
}
const rodapeStats = (s) => `<p class="small text-muted mt-3 mb-0">${s.sincronizando
  ? `<span class="spinner-border spinner-border-sm"></span> Baixando licitações do PNCP… ${s.progresso}%`
  : `Base atualizada em ${fmtData(s.atualizadoEm)}`}</p>`;

/* Atalhos de busca (juntos numa barra, no lugar de vários itens no menu) */
function atalhosBusca(ativo) {
  const itens = [['busca', 'bi-search', 'Todas'], ['vencendo', 'bi-alarm', 'Vencendo hoje'], ['perto', 'bi-geo-alt', 'Perto de você'],
    ['estados', 'bi-map', 'Por estado'], ['modalidades', 'bi-diagram-3', 'Modalidade'], ['preco', 'bi-cash-stack', 'Por valor']];
  return `<nav class="atalhos mb-3">${itens.map(([k, i, t]) => `<a href="#${k}" class="${k === ativo ? 'ativo' : ''}"><i class="bi ${i}"></i> ${t}</a>`).join('')}</nav>`;
}

/* ---------- Páginas ---------- */
/* ---------- Painel ---------- */
const lerUfsPainel = () => { try { return JSON.parse(localStorage.getItem('painelUfs') || '[]').filter((u) => META.ufs.includes(u)); } catch { return []; } };
const linhaLic = (x) => `<a class="raiox-item d-block text-reset text-decoration-none" href="#licitacao?id=${encodeURIComponent(x.id)}">
  <div class="d-flex gap-2"><span class="flex-grow-1">${esc(x.objeto.slice(0, 140))}${x.objeto.length > 140 ? '…' : ''}</span><span class="fw-semibold text-nowrap">${x.valor ? fmtR(x.valor) : ''}</span></div>
  <div class="text-muted">${esc(x.municipio)}/${esc(x.uf)}${x.encerramento ? ` · propostas até <b>${fmtData(x.encerramento)}</b>` : ''}</div></a>`;
const CONF = { alta: ['conf-alta', 'bi-shield-check', 'Confiança alta'], media: ['conf-media', 'bi-shield', 'Confiança média'], baixa: ['conf-baixa', 'bi-shield-exclamation', 'Confiança baixa'] };
const seloContatado = (l) => (l.contatadoEm ? `<div class="small mt-2"><span class="chip chip-green" title="Esta empresa já recebeu mensagem"><i class="bi bi-check2-all"></i> Mensagem enviada em ${esc(fmtData(String(l.contatadoEm).replace(' ', 'T') + 'Z'))}</span></div>` : '');
const linhaDoTempo = (evs) => (evs && evs.length ? `<details class="small mt-2" ${evs.some((e) => /recurso|reclass/.test(e.evento)) ? 'open' : ''}><summary class="text-muted" style="cursor:pointer"><i class="bi bi-clock-history"></i> O que aconteceu no certame (${evs.length})${evs.some((e) => /recurso/.test(e.evento)) ? ' · <b>teve recurso</b>' : ' · não recorreu'}</summary>
  <ul class="mb-0 ps-3 mt-1">${evs.map((e) => `<li><b>${esc(e.data)}</b> · ${esc(e.evento)}<div class="text-muted">${esc(String(e.texto || '').slice(0, 280))}${String(e.texto || '').length > 280 ? '…' : ''}</div></li>`).join('')}</ul></details>` : '');
const seloConfianca = (cf) => (cf && CONF[cf.nivel] ? `<span class="chip ${CONF[cf.nivel][0]}" title="${esc((cf.motivos || []).map((m) => `${m.tipo === 'pro' ? '+' : m.tipo === 'contra' ? '−' : '•'} ${m.texto}`).join('\n'))}"><i class="bi ${CONF[cf.nivel][1]}"></i> ${CONF[cf.nivel][2]}</span>` : '');
const motivosConfianca = (cf) => (cf?.motivos?.length ? `<details class="small mt-1"><summary class="text-muted" style="cursor:pointer">Por que confiança ${cf.nivel === 'media' ? 'média' : cf.nivel}?</summary>
  <ul class="mb-0 ps-3">${cf.motivos.map((m) => `<li class="${m.tipo === 'pro' ? 'text-success' : m.tipo === 'contra' ? 'text-danger' : 'text-muted'}">${esc(m.texto)}</li>`).join('')}</ul></details>` : '');
const COR_EVENTO = { licitacao: ['ev-lic', 'bi-megaphone', 'Licitação do cliente'], trabalho: ['ev-trab', 'bi-briefcase', 'Prazo de trabalho'], documento: ['ev-doc', 'bi-file-earmark-x', 'Documento vencendo'],
  cobranca: ['ev-cob', 'bi-cash-coin', 'Cobrança'], reuniao: ['ev-reu', 'bi-calendar-event', 'Reunião'], passo: ['ev-reu', 'bi-arrow-right-circle', 'Próximo passo'], post: ['ev-post', 'bi-megaphone', 'Post de marketing'] };
const linkEvento = (e) => (e.tipo === 'post' ? `#marketing?aba=campanhas&c=${e.campanhaId}` : e.tipo === 'licitacao' ? `#licitacao?id=${encodeURIComponent(e.licitacaoId)}` : e.leadId ? `#funil?etapa=ativos&abrir=${e.leadId}` : `#cliente?id=${e.clienteId}`);

function pgPainel() {
  const nome = USUARIO ? `, ${esc(USUARIO.nome.split(' ')[0])}` : '';
  let ufs = lerUfsPainel();
  let abertoUfs = false; try { abertoUfs = localStorage.getItem('painelUfsAberto') === '1'; } catch { /* sem armazenamento */ } // começa fechado: 27 quadros de estados poluíam a tela
  view.innerHTML = `${cabecalho(`Olá${nome}`, 'O que importa hoje: seu negócio e as licitações dos seus estados.')}
    <form class="search-hero mb-3" id="heroSearch"><div class="search-pill w-100" style="width:100%!important"><i class="bi bi-search"></i>
      <input class="form-control form-control-lg" name="q" placeholder="O que sua empresa vende? Ex.: material de limpeza, pavimentação, software"></div></form>
    <a class="panel p-3 mb-3 d-flex align-items-center gap-3 text-decoration-none" href="#oportunidades"><span class="fs-3 text-success"><i class="bi bi-bullseye"></i></span><span class="flex-grow-1"><b class="text-body">Oportunidades</b><span class="d-block small text-muted">Veja o que está sendo ofertado, quanto já pagaram antes e o preço que cabe na sua margem.</span></span><i class="bi bi-arrow-right text-muted"></i></a>
    <div id="aviso"></div>
    <div id="negocio"></div>
    <div class="d-flex flex-wrap align-items-center gap-2 mt-2 mb-2"><h2 class="section-title m-0 flex-grow-1" id="tituloLic">Licitações</h2>
      <button class="btn btn-sm btn-ghost" id="btnUfs"><i class="bi bi-geo-alt"></i> <span id="txtUfs"></span></button></div>
    <div id="escolheUfs" class="panel p-3 mb-3 d-none"></div>
    <div class="row g-3" id="kpis">${loading()}</div>
    <div class="row g-3 mt-1" id="listasLic"></div>
    <details class="mt-4" id="boxUfs" ${abertoUfs ? 'open' : ''}><summary class="section-title" style="cursor:pointer">Abertas por estado <a href="#estados">Ver todos</a></summary><div id="ufs">${loading(300)}</div></details>`;
  $('#heroSearch').addEventListener('submit', (e) => { e.preventDefault(); location.hash = 'busca?' + new URLSearchParams({ q: e.target.q.value }); });
  $('#boxUfs').addEventListener('toggle', () => { try { localStorage.setItem('painelUfsAberto', $('#boxUfs').open ? '1' : '0'); } catch { /* sem armazenamento */ } });
  const rotaAtual = location.hash;
  const desenharEscolha = () => {
    $('#txtUfs').textContent = ufs.length ? (ufs.length > 4 ? `${ufs.length} estados` : ufs.join(', ')) : 'Brasil todo — escolher estados';
    $('#escolheUfs').innerHTML = `<div class="small text-muted mb-2">Escolha os estados que você atende. Os números e as listas do painel passam a mostrar só eles.</div>
      <div class="d-flex flex-wrap gap-1">${META.ufs.map((u) => `<button type="button" class="btn btn-sm ${ufs.includes(u) ? 'btn-primary' : 'btn-ghost'}" data-uf="${u}">${u}</button>`).join('')}</div>
      <div class="d-flex gap-2 mt-2"><button class="btn btn-sm btn-ghost" data-uf="">Brasil todo</button><button class="btn btn-sm btn-primary ms-auto" id="okUfs">Pronto</button></div>`;
  };
  desenharEscolha();
  $('#btnUfs').addEventListener('click', () => $('#escolheUfs').classList.toggle('d-none'));
  $('#escolheUfs').addEventListener('click', (e) => {
    if (e.target.id === 'okUfs') { $('#escolheUfs').classList.add('d-none'); return; }
    const b = e.target.closest('[data-uf]'); if (!b) return;
    const u = b.dataset.uf;
    ufs = !u ? [] : ufs.includes(u) ? ufs.filter((x) => x !== u) : [...ufs, u];
    try { localStorage.setItem('painelUfs', JSON.stringify(ufs)); } catch { /* sem armazenamento */ }
    desenharEscolha(); carregar();
  });

  const carregar = async () => {
    if (!USUARIO) { // visitante: só os números gerais
      comStats((s) => { $('#kpis').innerHTML = kpi('brand', 'bi-folder2-open', fmtNum(s.abertas), 'Abertas agora', '#busca') + kpi('red', 'bi-alarm', fmtNum(s.vencendoHoje), 'Vencendo hoje', '#vencendo')
        + kpi('blue', 'bi-lightning-charge', fmtNum(s.publicadasHoje), 'Publicadas hoje', '#busca?ordenacao=-data') + kpi('amber', 'bi-archive', fmtNum(s.encerradas), 'Encerradas (histórico)', '#busca?status=encerradas'); }, () => {});
      return;
    }
    let d; try { d = await api('/api/painel?' + new URLSearchParams({ ufs: ufs.join(',') })); } catch (e) { $('#kpis').innerHTML = erro(e.message); return; }
    if (location.hash !== rotaAtual) return;
    const L = d.licitacoes, um = ufs.length === 1 ? `&uf=${ufs[0]}` : '';
    $('#tituloLic').textContent = ufs.length ? `Licitações em ${ufs.length > 6 ? `${ufs.length} estados` : ufs.join(', ')}` : 'Licitações no Brasil';
    $('#kpis').innerHTML = kpi('brand', 'bi-folder2-open', fmtNum(L.abertas), 'Abertas agora', `#busca?${um.slice(1)}`)
      + kpi('green', 'bi-cash-stack', fmtCompacto(L.valorAbertas), 'Em disputa (valor estimado)', `#busca?ordenacao=-valor${um}`)
      + kpi('red', 'bi-alarm', fmtNum(L.vencendoHoje), 'Vencendo hoje', '#vencendo')
      + kpi('blue', 'bi-lightning-charge', fmtNum(L.publicadasHoje), 'Publicadas hoje', `#busca?ordenacao=-data${um}`);
    $('#listasLic').innerHTML = `
      <div class="col-lg-6"><div class="panel p-3 h-100"><div class="fw-semibold mb-2"><i class="bi bi-hourglass-split text-danger"></i> Propostas fechando até depois de amanhã <span class="small text-muted fw-normal">(as maiores)</span></div>
        ${L.fechando.length ? L.fechando.map(linhaLic).join('') : '<div class="small text-muted">Nada fechando nesses dias.</div>'}</div></div>
      <div class="col-lg-6"><div class="panel p-3 h-100"><div class="fw-semibold mb-2"><i class="bi bi-stars text-primary"></i> Novas nas últimas 24 horas <span class="small text-muted fw-normal">(as maiores)</span></div>
        ${L.novasMaiores.length ? L.novasMaiores.map(linhaLic).join('') : '<div class="small text-muted">Nenhuma nova nas últimas 24 horas.</div>'}</div></div>
      ${d.favoritos.length ? `<div class="col-12"><div class="panel p-3"><div class="fw-semibold mb-2"><i class="bi bi-star-fill text-warning"></i> Seus favoritos fechando nos próximos 3 dias</div>${d.favoritos.map(linhaLic).join('')}</div></div>` : ''}`;
    // seu negócio
    const n = d.negocio;
    const ag = d.agenda;
    const agendaHtml = `<div class="panel p-3 h-100"><div class="d-flex fw-semibold mb-2"><span class="flex-grow-1"><i class="bi bi-calendar3"></i> Próximos 7 dias</span><a class="small fw-normal" href="#agenda">Abrir agenda</a></div>
      ${ag.length ? ag.map((e) => { const c = COR_EVENTO[e.tipo] || COR_EVENTO.passo; return `<a class="agenda-item" href="${linkEvento(e)}"><span class="ev-dot ${c[0]}"></span>
        <span class="flex-grow-1"><b>${esc(e.cliente || '')}</b> · ${esc(String(e.titulo).slice(0, 90))}</span><span class="small text-muted text-nowrap">${fmtDia(e.data.slice(0, 10))}${e.data.length > 10 ? ` ${e.data.slice(11, 16)}` : ''}</span></a>`; }).join('')
        : '<div class="small text-muted">Nada marcado. Ponha as licitações dos clientes na agenda pelo botão "Pôr na agenda do cliente" nos detalhes da licitação.</div>'}</div>`;
    if (!n) { $('#negocio').innerHTML = `<div class="row g-3 mb-2"><div class="col-12">${agendaHtml}</div></div>`; return; }
    const r = n.reequilibrio || {};
    // percentual de êxito: o último usado no gerador de contrato (padrão 20%)
    let pctHon = 20; try { const v = Number(String(localStorage.getItem('radar-honorarios-reequilibrio') || '').replace(',', '.')); if (v > 0 && v <= 100) pctHon = v; } catch { /* sem armazenamento */ }
    $('#negocio').innerHTML = `<h2 class="section-title mt-0">Seu negócio hoje</h2>
      <div class="row g-3">
        ${kpi('amber', 'bi-calendar-check', fmtNum(n.funil.totalAgenda || 0), 'Para fazer hoje no funil', '#funil')}
        ${kpi('green', 'bi-reply', fmtNum(n.leads.responderam), `Responderam${n.respostas24h ? ` · ${n.respostas24h} nas últimas 24 h` : ''}`, '#prospeccao?status=respondeu')}
        ${kpi('red', 'bi-graph-up-arrow', fmtCompacto(r.valor || 0), `Oportunidades de reajuste${r.confiaveis ? ` (${fmtNum(r.confiaveis)} contratos de confiança alta/média)` : ''} — o que as empresas podem pedir${r.valor && pctHon ? `. Seus honorários, se fechar todos: ~${fmtCompacto(r.valor * pctHon / 100)} (${String(pctHon).replace('.', ',')}%)` : ''}`, '#prospeccao?tipo=reequilibrio&reeq=confiavel')}
        ${kpi('blue', 'bi-envelope', `${n.envios.email}/${n.envios.limite}`, `E-mails hoje · automático ${n.envios.automatico ? 'ligado' : 'desligado'}${n.envios.whatsapp ? ` · ${n.envios.whatsapp} WhatsApp` : ''}`, '#prospeccao')}
      </div>
      <div class="row g-3 mt-1">
        <div class="col-lg-6">${agendaHtml}</div>
        <div class="col-lg-6"><div class="panel p-3 h-100">
          <div class="fw-semibold mb-2"><i class="bi bi-briefcase"></i> Carteira</div>
          <div class="raiox-kpis mb-2">
            <div><span>${fmtNum(n.clientes.ativos)}</span>clientes ativos</div>
            <div><span>${fmtR(n.clientes.mensalidades)}</span>mensalidades/mês</div>
            <div><span>${fmtNum(n.funil.ativos)}</span>no funil${n.funil.emNegociacao ? ` · ${fmtCompacto(n.funil.emNegociacao)} em proposta` : ''}</div>
            <div><span>${fmtNum(n.leads.novos)}</span>empresas novas para contatar</div>
          </div>
          ${n.clientes.aReceber || n.clientes.docsVencendo || n.clientes.cobrancasSemana ? `<div class="small">${[n.clientes.aReceber ? `<a href="#clientes"><i class="bi bi-cash"></i> ${fmtR(n.clientes.aReceber)} a receber de trabalhos</a>` : '', n.clientes.cobrancasSemana ? `<a href="#agenda"><i class="bi bi-cash-coin"></i> ${n.clientes.cobrancasSemana} cobrança(s) nesta semana</a>` : '', n.clientes.docsVencendo ? `<a href="#clientes"><i class="bi bi-file-earmark-x"></i> ${n.clientes.docsVencendo} documento(s) de clientes vencendo</a>` : ''].filter(Boolean).join(' · ')}</div>` : ''}
          ${(r.top || []).length ? `<div class="fw-semibold small mt-3 mb-1">Maiores oportunidades de reajuste <span class="fw-normal text-muted">(quanto a empresa pode pedir${pctHon ? ` · seus ${String(pctHon).replace('.', ',')}%` : ''})</span></div>${r.top.map((x) => `<a class="agenda-item" href="#prospeccao?tipo=reequilibrio&lead=${x.id}"><i class="bi bi-graph-up-arrow"></i><span class="flex-grow-1"><b>${esc(x.empresa)}</b> · ${esc(x.orgao)}/${esc(x.uf)} ${seloConfianca({ nivel: x.confianca })}</span><span class="small fw-semibold text-end text-nowrap">${fmtCompacto(x.total)}${pctHon ? `<div class="text-muted fw-normal">você: ~${fmtCompacto(x.total * pctHon / 100)}</div>` : ''}</span></a>`).join('')}` : ''}
        </div></div>
      </div>`;
  };
  carregar();
  comStats((s) => {
    $('#aviso').innerHTML = s.sincronizando && !s.atualizadoEm
      ? `<div class="alert alert-info">Primeira carga: baixando todas as licitações abertas do PNCP (${s.progresso}%). Isso leva alguns minutos e acontece só uma vez.
         <div class="progress mt-2" style="height:6px"><div class="progress-bar" style="width:${s.progresso}%"></div></div></div>` : '';
    $('#ufs').innerHTML = gridUfs(s, ufs) + rodapeStats(s);
  }, (e) => view.insertAdjacentHTML('afterbegin', erro(e.message)));
}

/* ---------- Uma licitação (links de outras telas) ---------- */
async function pgLicitacao(params) {
  view.innerHTML = `${cabecalho('Licitação')}<div id="lista">${loading(160)}</div>`;
  let it; try { it = await api(`/api/licitacao?id=${encodeURIComponent(params.id || '')}`); } catch (e) { $('#lista').innerHTML = erro(e.message); return; }
  $('#lista').innerHTML = cardLicitacao(it);
  bindLista($('#lista'), [it]);
  abrirDetalhe(it);
}

/* ---------- Marketing: criativos com as oportunidades reais ---------- */
const MKT_MODELOS = {
  semana: ['bi-collection', 'Oportunidades da semana', 'Quantas licitações estão abertas no ramo, quanto somam e as maiores.'],
  destaque: ['bi-star', 'Licitação em destaque', 'Uma licitação aberta, com objeto, cidade, valor e prazo.'],
  fechando: ['bi-hourglass-split', 'Últimos dias', 'As que fecham nos próximos dias: "ainda dá tempo".'],
  numeros: ['bi-bar-chart', 'O governo está comprando', 'O tamanho do mercado no estado: licitações, valor e cidades.'],
  reajuste: ['bi-graph-up-arrow', 'Reajuste de contrato', 'Educativo, sem números: quem tem contrato público pode ter reajuste parado.'],
  pergunta: ['bi-question-circle', 'Você sabia?', 'Pergunta de impacto com o número real de licitações abertas no ramo.'],
  passos: ['bi-list-ol', 'Como funciona', 'Os 3 passos para a empresa começar a vender para o governo.'],
  tudo: ['bi-check2-square', 'Cuidamos de tudo', 'Lista do que o serviço faz: cadastro, documentos, busca e proposta.'],
  risco: ['bi-shield-check', 'Sem risco', 'Só cobramos se a empresa vencer; ajustes sem custo.'],
  painel: ['bi-trophy', 'Painel de licitações', 'O número de licitações abertas e as maiores, num visual limpo: fundo liso e uma cor.'],
};
const MKT_ESTATICOS = ['reajuste', 'passos', 'tudo', 'risco'];
const MKT_UFS = { AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins' };
const MKT_CONTATO_PADRAO = '554835190231'; // contato fixo das peças (não usar o celular do perfil)
const MKT_FORMATOS = { feed: [1080, 1350, 'Feed (4:5)'], quadrado: [1080, 1080, 'Quadrado'], story: [1080, 1920, 'Story / status'], tiktok: [1080, 1920, 'TikTok (9:16)'] };
const MKT_TEMAS = {
  verde: { fundo: ['#0f766e', '#064e3b'], texto: '#ffffff', suave: 'rgba(255,255,255,.78)', destaque: '#fbbf24', cartao: 'rgba(255,255,255,.10)', tag: '#fbbf24', tagTexto: '#1f2937' },
  escuro: { fundo: ['#0b1220', '#111c33'], texto: '#ffffff', suave: 'rgba(255,255,255,.72)', destaque: '#34d399', cartao: 'rgba(255,255,255,.07)', tag: '#34d399', tagTexto: '#052e1c' },
  claro: { fundo: ['#f8fafc', '#e2f3ef'], texto: '#0f172a', suave: '#475569', destaque: '#0f766e', cartao: '#ffffff', tag: '#0f766e', tagTexto: '#ffffff' },
  azul: { fundo: ['#1e3a8a', '#0f172a'], texto: '#ffffff', suave: 'rgba(255,255,255,.76)', destaque: '#facc15', cartao: 'rgba(255,255,255,.09)', tag: '#facc15', tagTexto: '#1f2937' },
  vinho: { fundo: ['#5a1530', '#1d0610'], texto: '#ffffff', suave: 'rgba(255,255,255,.76)', destaque: '#fbbf24', cartao: 'rgba(255,255,255,.09)', tag: '#fbbf24', tagTexto: '#2a0714' },
  roxo: { fundo: ['#3b1a6e', '#120626'], texto: '#ffffff', suave: 'rgba(255,255,255,.76)', destaque: '#f472b6', cartao: 'rgba(255,255,255,.09)', tag: '#f472b6', tagTexto: '#2a0a3f' },
  ciano: { fundo: ['#0a3a66', '#021426'], texto: '#ffffff', suave: 'rgba(255,255,255,.76)', destaque: '#22d3ee', cartao: 'rgba(255,255,255,.09)', tag: '#22d3ee', tagTexto: '#062a40' },
  laranja: { fundo: ['#2b2f3a', '#0b0d12'], texto: '#ffffff', suave: 'rgba(255,255,255,.76)', destaque: '#fb923c', cartao: 'rgba(255,255,255,.09)', tag: '#fb923c', tagTexto: '#2a1204' },
  claroazul: { fundo: ['#f7f9fe', '#cfdcf3'], texto: '#0b1b3a', suave: '#475569', destaque: '#2563eb', cartao: '#ffffff', tag: '#2563eb', tagTexto: '#ffffff' },
  claroverde: { fundo: ['#f6fbf8', '#c8e6d4'], texto: '#0b2e1c', suave: '#3f5a4a', destaque: '#15803d', cartao: '#ffffff', tag: '#15803d', tagTexto: '#ffffff' },
  clarorosa: { fundo: ['#fff8fb', '#f8cfe1'], texto: '#3d0a22', suave: '#6b3a4f', destaque: '#be185d', cartao: '#ffffff', tag: '#be185d', tagTexto: '#ffffff' },
  claroroxo: { fundo: ['#faf8ff', '#d9cdf5'], texto: '#1f0b45', suave: '#4b3a73', destaque: '#6d28d9', cartao: '#ffffff', tag: '#6d28d9', tagTexto: '#ffffff' },
  clarolaranja: { fundo: ['#fffaf5', '#fbd9b8'], texto: '#3a1604', suave: '#6b4630', destaque: '#c2410c', cartao: '#ffffff', tag: '#c2410c', tagTexto: '#ffffff' },
};
const MKT_CHAMADA = { semana: 'Quer participar? Nós cuidamos da sua proposta.', destaque: 'Quer participar? Nós cuidamos da sua proposta.', fechando: 'Chame a gente e preparamos a sua proposta a tempo.', numeros: 'Quer vender para o governo? Fale com a gente.', reajuste: 'Quer saber se a sua empresa tem? Fale com a gente.', pergunta: 'Quer disputar? Nós cuidamos da sua proposta.', passos: 'Quer começar? Fale com a gente.', tudo: 'Quer vender para o governo? Fale com a gente.', risco: 'Quer começar sem risco? Fale com a gente.', painel: 'Precisa de ajuda para vencer essas licitações?' };
const mktValor = (v) => { const n = Number(v) || 0; if (n >= 1e9) return `R$ ${(n / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} bilhões`; if (n >= 1e6) return `R$ ${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} milhões`; if (n >= 1e3) return `R$ ${Math.round(n / 1e3).toLocaleString('pt-BR')} mil`; return n ? `R$ ${Math.round(n)}` : ''; };
const MKT_PREFIXOS = [
  /^\[[^\]]+\]\s*-\s*/, /^licita[cç][aã]o\s+\S+\s+n[ºo°.]*\s*[\d/.-]+\s*(-\s*[\w/]+\s*)?-\s*/i,
  /^despesa\s+referente\s+ao\s+pagamento\s+d[aeo]\s+/i,
  /^(registro\s+de\s+pre[cç]os?|rp)\s*(-|:)?\s*/i, /^(visando|objetivando|para|referente)\s+((a|à|ao)\s+)?/i,
  /^(futuras?|eventua(l|is)|parcelad[ao]s?)\b\s*(,|e\b)?\s*/i,
  /^(contrata[cç][aã]o|credenciamento)(\s+semi-?\s?integrada|\s+integrada)?\s*/i,
  /^(de\s+)?(empresas?|pessoas?\s+jur[ií]dicas?|institui[cç](ão|ões|ao|oes))(\s*\(s\))?\s*/i,
  /^(especializadas?|de\s+engenharia)(\s*\(s\))?\s*/i,
  /^,?\s*ou\s+cons[oó]rcios?\s*,?\s*/i, /^(com\s+vistas?\s+[àa]o?|visando\s+[àa]o?|objetivando\s+[àa]o?)\s+/i,
  /^(em|para|na|no|nos|nas|de|d[ao]s?)\s+(a\s+|o\s+)?(?=\S)/i,
  /^(presta[cç][aã]o|execu[cç][aã]o|realiza[cç][aã]o|fornecimento|aquisi[cç](ã|a)o|aquisi[cç](õ|o)es|aquis\.?)\s+(de|da|do|dos|das)\s+/i,
  /^obras?\s+de\s+engenharia\s+(para|de)\s+(a\s+|o\s+)?(?=\S)/i,
  /^servi[cç]os?\s+de\s+engenharia\s+(para|na|no)\s+(a\s+|o\s+)?/i,
  /^(o\s+)?objeto\s+(da\s+presente\s+(licita[cç][aã]o|contrata[cç][aã]o|dispensa|concorr[eê]ncia|preg[aã]o)\s+)?([eé]|consiste\s+(em|na|no)|ser[aá]|:)\s*(a\s+|o\s+|as\s+|os\s+)?/i,
  /^(a\s+)?presente\s+(licita[cç][aã]o|contrata[cç][aã]o|dispensa|concorr[eê]ncia|preg[aã]o)\s+(tem|possui)\s+(por\s+)?objeto\s*(a\s+|o\s+|:)?\s*/i,
  /^constitui\s+objeto\s+(da\s+presente\s+\S+\s+)?(a\s+|o\s+|:)?\s*/i,
  /^(execu[cç][aã]o|presta[cç][aã]o)\s+(eventual|continuada|parcelada|futura)\s+(e\s+\S+\s+)?(de\s+)?/i,
  /^(pessoas?\s+f[ií]sicas?\s+e\s+jur[ií]dicas?|pessoas?\s+f[ií]sicas?\s+ou\s+jur[ií]dicas?)\s+(para|na|no)\s+/i,
  /^((em|na\s+[aá]rea\s+de)\s+)?engenharia(\s+civil)?(\s+e\/ou\s+constru[cç][aã]o\s+civil)?\s+(para|visando)\s+(a\s+|o\s+)?(execu[cç][aã]o|realiza[cç][aã]o)\s+(d[aeo]s?\s+)?/i,
  /^(sistema\s+de\s+registro\s+de\s+pre[cç]os?|ata\s+de\s+registro\s+de\s+pre[cç]os?|srp)\s*(\(\s*srp\s*\))?\s*[-–:,]?\s*(srp\s*)?((para|de|visando)\s+((a|o|à|ao)\s+)?)?/i,
  /^(mediante|por\s+meio\s+d[eo])\s+/i,
  /^pelo\s+(tipo|regime|crit[eé]rio)\s+(de\s+)?(empreitada|menor|maior|execu[cç][aã]o)[^,;]*[,;]\s*(de\s+|para\s+)?/i,
  /^(sob|no|em)\s+(o\s+)?regime\s+(de\s+)?(execu[cç][aã]o\s+(de\s+)?)?(empreitada|menor|maior)[^,;]*[,;]\s*(de\s+|para\s+)?/i,
  /^(a\s+|o\s+)?(escolha|sele[cç][aã]o)\s+(da\s+proposta\s+mais\s+vantajosa\s+)?(para\s+)?(a\s+)?/i,
];
// o final do objeto costuma ser texto-padrão ("aos órgãos e entidades…", "conforme edital…"): corta para sobrar o que importa
const MKT_CAUDAS = /\s*(,|;|\.|\s)\s*((sob|no|em)\s+(o\s+)?regime\s+(de\s+)?(execu[cç][aã]o\s+(de\s+)?)?empreitada|execu[cç][aã]o\s+em\s+regime|por\s+(menor|maior)\s+pre[cç]o|aos?\s+[óo]rg[aã]os?\s+e\s+entidades?|para\s+atender\s+(a|às|as|o|aos)\s+(necessidades?|demandas?|exig[eê]ncias?)|conforme\s+(especifica[cç][oõ]es|edital|termo|quantidades?|descri[cç][aã]o)|de\s+acordo\s+com\s+(o|as|a)\s+(edital|termo|especifica)|nas?\s+condi[cç][oõ]es\s+(e\s+\S+\s+)?(estabelecidas|previstas|constantes)|constante[s]?\s+(d[ao]\s+)?(edital|termo|anexo)|\(?\s*(anexo|termo\s+de\s+refer[eê]ncia)\b).*$/i;
/** Objeto sem o "Contratação de empresa especializada para…": vai direto ao que será feito/comprado */
function mktObjeto(t) {
  const orig = String(t || '').replace(/\s+/g, ' ').trim();
  let s = orig, antes;
  do { antes = s; for (const re of MKT_PREFIXOS) s = s.replace(re, '').replace(/^[,;:.\-–\s]+/, '').trim(); } while (s !== antes);
  s = s.replace(/^[,;:.\-–\s]+/, '');
  s = s.replace(/\b(,?\s*(para|visando)\s+)?(o\s+)?(sistema\s+de\s+)?registro\s+de\s+pre[cç]os?\s+(para|de|visando)\s+((a|o)\s+)?/gi, ' ').replace(/\s{2,}/g, ' ').trim();
  const podado = s.replace(MKT_CAUDAS, '').trim();
  if (podado.length >= 12) s = podado;
  return s.length >= 5 ? s : orig.replace(MKT_PREFIXOS[0], '');
}
const mktCurto = (t, n) => { const s = mktObjeto(t); const f = s.charAt(0).toUpperCase() + (s === s.toUpperCase() ? s.slice(1).toLowerCase() : s.slice(1)); return f.length > n ? `${f.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : f; };
const mktCidade = (x) => `${String(x.municipio || '').toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos)\b/g, (w) => w.toLowerCase())}/${x.uf}`;
const mktDia = (d) => (d ? String(d).slice(0, 10).split('-').reverse().slice(0, 2).join('/') : '');

// ilustração automática: ícone do produto/serviço pelo texto (fonte Bootstrap Icons desenhada no canvas)
const MKT_ICONES = [
  [/fotovolt|solar/i, ''], [/paviment|asfalt|recape|estrada|rodovi|calçament|calcament|\bvias?\b|tapa-buraco/i, ''],
  [/manuten|conserva|reparo|corretiva|preventiva/i, ''], [/projet|arquitet|topograf|levantamento|sondagem|fiscaliza/i, ''], [/el[eé]tric|ilumina|energia|subesta/i, ''],
  [/hidr[aá]ul|[aá]gua|saneament|esgot|drenag|abastecimento/i, ''], [/medicament|f[aá]rmac|comprimido|c[aá]psula|\bmg\b/i, ''],
  [/sa[uú]de|m[eé]dic|hospital|exame|odonto|enfermag|cl[ií]nic/i, ''], [/aliment|merenda|refei|g[eê]neros|hortifr|carne|p[aã]o|lanche/i, ''],
  [/combust|gasolina|diesel|etanol/i, ''], [/transporte escolar|[oô]nibus|micro-?[oô]nibus/i, ''], [/ve[ií]cul|autom[oó]v|caminh|frota|pneu/i, ''],
  [/inform[aá]tic|computad|notebook|software|sistema de gest|\bti\b|tecnologia|impressora/i, ''], [/limpeza|res[ií]duo|lixo|coleta|varri/i, ''],
  [/vigil[aâ]n|seguran[cç]a|monitoramento/i, ''], [/escolar|uniforme|ensino|educa|did[aá]tic|livro/i, ''], [/gr[aá]fic|impress/i, ''],
  [/inc[eê]ndio|bombeir|extintor/i, ''], [/pintura/i, ''],
  [/reforma|constru|obra|edifica|amplia|alvenaria|engenharia|demoli/i, ''], [/mobili|cadeira|mesa|arm[aá]rio/i, ''],
];
const mktIcone = (t) => (MKT_ICONES.find(([re]) => re.test(String(t || ''))) || [0, ''])[1];
// foto própria (dos seus produtos/obras), guardada só neste navegador
let MKT_FOTO = null;
const mktCarregarFoto = (url) => new Promise((ok) => { if (!url) { MKT_FOTO = null; return ok(null); } const im = new Image(); im.onload = () => { MKT_FOTO = im; ok(im); }; im.onerror = () => { MKT_FOTO = null; ok(null); }; im.src = url; });
// biblioteca de fotos por setor (guardada neste navegador): a peça usa a foto do setor que está na busca
const mktFotosLer = () => { try { return JSON.parse(localStorage.getItem('mktFotos') || '[]'); } catch { return []; } };
const mktFotosGravar = (l) => { try { localStorage.setItem('mktFotos', JSON.stringify(l)); return true; } catch { return false; } };
const mktSemAc = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const mktFotoDoSetor = (o) => {
  const l = mktFotosLer(); if (o.fotoSetor === '__nenhuma') return null; if (o.fotoSetor) return l.find((x) => x.nome === o.fotoSetor) || null;
  const txt = mktSemAc(`${o.setorTitulo || ''} ${o.dados?.rotulo || ''} ${o.q || ''}`);
  return l.find((x) => mktSemAc(x.nome).split(/[\s,\/-]+/).filter((w) => w.length >= 4).some((w) => txt.includes(w.slice(0, 6)))) || null;
};
const mktFotoSalva = () => { try { return localStorage.getItem('mktFoto') || ''; } catch { return ''; } };
const mktFontes = async () => { try { await MKT_LOGO.decode(); } catch { /* sem logo */ } try { await Promise.all([document.fonts.load('800 60px Inter'), document.fonts.load('600 30px Inter'), document.fonts.load('60px bootstrap-icons', '')]); } catch { /* fonte do sistema */ } if (!MKT_FOTO && mktFotoSalva()) await mktCarregarFoto(mktFotoSalva()); };

function mktLinhas(ctx, texto, largura, max) {
  const palavras = String(texto || '').split(/\s+/).filter(Boolean), linhas = [];
  let atual = '';
  for (const p of palavras) {
    const t = atual ? `${atual} ${p}` : p;
    if (ctx.measureText(t).width > largura && atual) { linhas.push(atual); atual = p; } else atual = t;
  }
  if (atual) linhas.push(atual);
  if (linhas.length > max) { linhas.length = max; let u = linhas[max - 1]; while (ctx.measureText(`${u}…`).width > largura && u.includes(' ')) u = u.replace(/\s+\S*$/, ''); linhas[max - 1] = `${u}…`; }
  return linhas;
}
function mktRet(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

// partes de um valor para animar a contagem sem trocar a unidade no meio ("1,4" + "bilhões")
const mktPartes = (v) => { const n = Number(v) || 0; const [d, u] = n >= 1e9 ? [1e9, 'bilhões'] : n >= 1e6 ? [1e6, 'milhões'] : n >= 1e3 ? [1e3, 'mil'] : [1, '']; return { d, u, casas: d >= 1e6 ? 1 : 0 }; };
// duração do vídeo: cada elemento entra 0,5 s depois do anterior, e a peça completa fica 4 s na tela
const mktTempo = (n) => 0.4 + Math.max(0, n - 1) * 0.5 + 0.6 + 4;

/** Desenha o criativo no canvas. Com `t` (segundos), desenha o quadro da animação; devolve quantos elementos entram. */
const MKT_LOGO = new Image(); MKT_LOGO.src = 'logo-govimport.png';
function mktDesenhar(cv, o, t) {
  const [W, H] = MKT_FORMATOS[o.formato]; if (cv.width !== W) cv.width = W; if (cv.height !== H) cv.height = H;
  if (o.modelo === 'painel') return mktPainel(cv, o, t);
  const ctx = cv.getContext('2d'), T = MKT_TEMAS[o.tema], P = 84, LW = W - 2 * P, F = 'Inter, system-ui, Arial, sans-serif';
  const g = ctx.createLinearGradient(0, 0, W * 0.4, H); g.addColorStop(0, T.fundo[0]); g.addColorStop(1, T.fundo[1]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // detalhe gráfico discreto
  const mov = t == null ? 0 : t;
  ctx.globalAlpha = 0.08; ctx.fillStyle = T.destaque; ctx.beginPath(); ctx.arc(W - 60 - Math.sin(mov * 0.6) * 30, 120 + mov * 6, 260 + Math.sin(mov) * 10, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc(80 + Math.sin(mov * 0.5) * 24, H - 80 - mov * 5, 180, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
  // animação: cada elemento entra em sequência (aparece subindo); sem `t`, tudo já está no lugar
  let seq = 0;
  const entra = (fn) => {
    const ini = 0.4 + seq++ * 0.5, p = t == null ? 1 : Math.min(1, Math.max(0, (t - ini) / 0.6)), e = 1 - (1 - p) ** 3;
    ctx.save(); ctx.globalAlpha = p; ctx.translate(0, (1 - e) * 40); fn(e); ctx.restore();
  };
  const story = o.formato === 'story' || o.formato === 'tiktok';
  let y = story ? 200 : P + 10;
  const fonte = (peso, tam) => { ctx.font = `${peso} ${tam}px ${F}`; };
  const D0 = o.dados || {};
  const assunto = o.modelo === 'destaque' ? o.lic?.objeto : [o.q, D0.rotulo, ...(D0.exemplos || []).slice(0, 3).map((x) => x.objeto)].join(' ');
  const foto = o.usarFoto !== false && !MKT_ESTATICOS.includes(o.modelo) ? (o.foto || MKT_FOTO) : null;
  if (foto) {
    // foto no topo (corte que preenche a faixa), com degradê para o fundo da peça
    const hb = story ? 640 : o.formato === 'quadrado' ? 300 : 380;
    const k = Math.max(W / foto.width, hb / foto.height), fw = foto.width * k, fh = foto.height * k;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, hb); ctx.clip();
    ctx.drawImage(foto, (W - fw) / 2, (hb - fh) / 2 - (t == null ? 0 : Math.min(t, 6) * 4), fw, fh); ctx.restore();
    const gf = ctx.createLinearGradient(0, hb * 0.35, 0, hb); gf.addColorStop(0, 'rgba(0,0,0,0)'); gf.addColorStop(1, T.fundo[0]);
    ctx.fillStyle = gf; ctx.fillRect(0, 0, W, hb + 1);
    y = hb - 70;
  } else if (!MKT_ESTATICOS.includes(o.modelo)) {
    // sem foto: ilustração grande do assunto no canto
    const tam = story ? 420 : 330;
    ctx.save(); ctx.globalAlpha = o.tema === 'claro' ? 0.10 : 0.13; ctx.fillStyle = T.destaque; ctx.font = `${tam}px bootstrap-icons`; ctx.textBaseline = 'alphabetic';
    ctx.fillText(mktIcone(assunto), W - tam * 0.92, (story ? 160 : 40) + tam * 0.95); ctx.restore();
  }
  const cabe = (t, peso, tam, larg = LW, min = 40) => { let z = tam; fonte(peso, z); while (z > min && ctx.measureText(t).width > larg) { z -= 4; fonte(peso, z); } return z; };
  const texto = (t, x, yy, cor) => { ctx.fillStyle = cor; ctx.fillText(t, x, yy); };
  const tag = (t) => entra(() => { fonte(700, 30); const w = ctx.measureText(t).width + 48; ctx.fillStyle = T.tag; mktRet(ctx, P, y, w, 58, 29); ctx.fill(); texto(t, P + 24, y + 40, T.tagTexto); y += 58 + 48; });
  const bloco = (t, peso, tam, cor, max, entre = 1.18) => entra(() => { fonte(peso, tam); for (const l of mktLinhas(ctx, mktSemRamos(t), LW, max)) { y += tam; texto(l, P, y, cor); y += tam * (entre - 1); } });
  // rodapé (fixo embaixo): chamada + marca
  const yb = H - (story ? 230 : P);
  // logo da GovImport embaixo, à direita, numa placa branca (legível em qualquer tema); a chamada fica mais estreita para não encostar nela
  const comLogo = o.logo !== false && MKT_LOGO.complete && MKT_LOGO.naturalWidth;
  const lgW = 150, lgPad = 10, lgH = comLogo ? Math.round(lgW * MKT_LOGO.naturalHeight / MKT_LOGO.naturalWidth) : 0;
  if (comLogo) {
    const px = W - P - lgW - lgPad * 2, py = yb - lgH - lgPad * 2 + 20;
    ctx.save(); ctx.fillStyle = '#fff'; mktRet(ctx, px, py, lgW + lgPad * 2, lgH + lgPad * 2, 22); ctx.fill(); ctx.drawImage(MKT_LOGO, px + lgPad, py + lgPad, lgW, lgH); ctx.restore();
  }
  fonte(800, 44); const cta = mktLinhas(ctx, o.chamada, comLogo ? LW - lgW - lgPad * 2 - 30 : LW, 2);
  const limite = yb - 46 - 26 - cta.length * 54 - 70; // limite de altura para o conteúdo
  const rodape = () => entra(() => {
    let yy = yb - 46 - 26 - cta.length * 54;
    ctx.fillStyle = T.destaque; ctx.fillRect(P, yy - 30, 90, 8);
    fonte(800, 44); for (const l of cta) { yy += 50; texto(l, P, yy, T.texto); yy += 4; }
    fonte(600, 30); yy += 50;
    let linhaMarca = [o.marca, mktFone(o.contato)].filter(Boolean).join('  ·  '); const maxMarca = comLogo ? LW - lgW - lgPad * 2 - 30 : LW;
    if (ctx.measureText(linhaMarca).width > maxMarca) { // não deixa a marca encostar na logo: encurta a marca, o contato fica inteiro
      const ct = o.contato ? `  ·  ${mktFone(o.contato)}` : ''; let m = String(o.marca || '');
      while (m.length > 4 && ctx.measureText(`${m}…${ct}`).width > maxMarca) m = m.slice(0, -1);
      linhaMarca = `${m.trim()}…${ct}`;
    }
    texto(linhaMarca, P, yy, T.suave);
  });
  // cartão: valor grande no topo (o que chama atenção), o que é em seguida, cidade e prazo embaixo
  // quantas licitações cabem: normal (cartões grandes), compacto (cartões menores) ou lista (uma linha por licitação)
  const dens0 = o.densidade || 'normal', dens = dens0;
  const icone = (x, cx, cy, r) => {
    ctx.save(); ctx.globalAlpha = 0.18; ctx.fillStyle = T.destaque; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    ctx.save(); ctx.fillStyle = T.destaque; ctx.font = `${Math.round(r * 1.05)}px bootstrap-icons`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(mktIcone(x.objeto), cx, cy + 3); ctx.restore();
  };
  const cartoes = (lista, meta, forca) => {
    const dens = forca || dens0;
    if (dens === 'lista') {
      // tabela: valor à esquerda (coluna fixa), o que é + cidade/prazo à direita
      const cv1 = 330, h = 82;
      for (const [k, x] of lista.entries()) {
        if (y + h > limite + 40) break;
        entra(() => {
          if (k % 2 === 0) { ctx.fillStyle = T.cartao; mktRet(ctx, P, y, LW, h, 16); ctx.fill(); }
          const valor = mktValor(x.valor);
          if (valor) { cabe(valor, 800, 38, cv1 - 44, 24); texto(valor, P + 20, y + 54, T.destaque); } else { fonte(600, 24); texto('valor sigiloso', P + 20, y + 52, T.suave); }
          fonte(600, 25); const l1 = mktLinhas(ctx, mktCurto(x.objeto, 90), LW - cv1 - 24, 1)[0] || '';
          texto(l1, P + cv1, y + 36, T.texto);
          fonte(500, 21); texto(meta(x), P + cv1, y + 66, T.suave);
        });
        y += h + 6;
      }
      return;
    }
    const c = dens === 'compacto';
    const tv = c ? 44 : 58, to = c ? 28 : 32, tm = c ? 23 : 27, nl = c ? 1 : 2, r = c ? 34 : 46;
    for (const x of lista) {
      const valor = mktValor(x.valor);
      fonte(600, to); const linhas = mktLinhas(ctx, mktCurto(x.objeto, 140), LW - 72 - r * 2 - 12, nl);
      const h = (c ? 20 : 30) + (valor ? tv + 8 : 0) + linhas.length * (to + 8) + (c ? 40 : 50);
      if (y + h > limite + (c ? 40 : 0)) break;
      entra(() => {
        ctx.fillStyle = T.cartao; mktRet(ctx, P, y, LW, h, c ? 18 : 24); ctx.fill();
        ctx.fillStyle = T.destaque; mktRet(ctx, P, y, c ? 10 : 12, h, 6); ctx.fill();
        let yy = y + (c ? 18 : 26);
        if (valor) { cabe(valor, 800, tv, LW - 72 - r * 2 - 12); yy += tv * 0.93; texto(valor, P + 36, yy, T.destaque); yy += c ? 6 : 12; }
        fonte(600, to); for (const l of linhas) { yy += to + 4; texto(l, P + 36, yy, T.texto); yy += 4; }
        fonte(500, tm); texto(meta(x), P + 36, yy + (c ? 32 : 40), T.suave);
        icone(x, P + LW - 30 - r, y + h / 2, r);
      });
      y += h + (c ? 12 : 18);
    }
  };
  // "Últimos dias": linha do tempo, uma linha por licitação com a data de fechamento em destaque à esquerda
  const MES3 = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
  const agenda = (lista) => {
    const ord = lista.filter((x) => x.encerramento).sort((a, b) => String(a.encerramento).localeCompare(String(b.encerramento)));
    const h = dens === 'compacto' ? 104 : story ? 150 : 124, bw = story ? 122 : 108;
    for (const x of ord) {
      if (y + h > limite + 40) break;
      entra(() => {
        ctx.fillStyle = T.cartao; mktRet(ctx, P, y, LW, h, 22); ctx.fill();
        const [dd, mm] = mktDia(x.encerramento).split('/'), bh = h - 28;
        ctx.fillStyle = T.destaque; mktRet(ctx, P + 14, y + 14, bw, bh, 16); ctx.fill();
        ctx.textAlign = 'center'; fonte(800, story ? 58 : 50); texto(dd, P + 14 + bw / 2, y + 14 + bh * 0.58, T.tagTexto); fonte(800, 24); texto(MES3[(Number(mm) || 1) - 1] || '', P + 14 + bw / 2, y + 14 + bh * 0.88, T.tagTexto); ctx.textAlign = 'left';
        const v = mktValor(x.valor); let wv = 0;
        if (v) { fonte(800, story ? 34 : 30); wv = ctx.measureText(v).width; ctx.textAlign = 'right'; texto(v, P + LW - 24, y + h / 2 + 11, T.destaque); ctx.textAlign = 'left'; }
        const xt = P + 14 + bw + 24, lt = P + LW - 24 - wv - 20 - xt, tam = story ? 30 : 27;
        fonte(700, tam); const ln = mktLinhas(ctx, mktCurto(x.objeto, 110), lt, 2);
        const alt = ln.length * (tam + 6) + 30, y0 = y + (h - alt) / 2 + tam;
        ln.forEach((l, k) => texto(l, xt, y0 + k * (tam + 6), T.texto));
        fonte(500, 22); texto(mktCidade(x), xt, y0 + (ln.length - 1) * (tam + 6) + 30, T.suave);
      });
      y += h + 12;
    }
  };
  // modelos de oferta: marca de "ok", linha do tempo, grade de itens e escudo
  const marca = (cx, cy, r) => { ctx.fillStyle = T.destaque; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.save(); ctx.strokeStyle = T.tagTexto; ctx.lineWidth = r * 0.28; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(cx - r * 0.42, cy + r * 0.02); ctx.lineTo(cx - r * 0.1, cy + r * 0.34); ctx.lineTo(cx + r * 0.44, cy - r * 0.32); ctx.stroke(); ctx.restore(); };
  const linhasCheck = (lista, tam, peso = 700, cor = T.texto) => {
    for (const txt of lista) {
      fonte(peso, tam); const ls = mktLinhas(ctx, txt, LW - 150, 4), h = ls.length * (tam + 10) + 46;
      if (y + h > limite + 40) break;
      entra(() => { ctx.fillStyle = T.cartao; mktRet(ctx, P, y, LW, h, 24); ctx.fill(); marca(P + 28 + 32, y + h / 2, 32); fonte(peso, tam); ls.forEach((l, k) => texto(l, P + 28 + 64 + 24, y + 23 + tam + k * (tam + 10) - 2, cor)); });
      y += h + 16;
    }
  };
  const passos = (lista) => { // linha do tempo: círculos numerados ligados por uma linha
    const h = story ? 178 : 146, r = 42, cx = P + r + 6;
    for (const [k, txt] of lista.entries()) {
      if (y + h > limite + 40) break;
      entra(() => {
        const cy = y + h / 2 - 6;
        if (k < lista.length - 1) { ctx.save(); ctx.fillStyle = T.destaque; ctx.globalAlpha *= 0.45; ctx.fillRect(cx - 3, cy, 6, h); ctx.restore(); }
        ctx.fillStyle = T.fundo[0]; ctx.beginPath(); ctx.arc(cx, cy, r + 8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = T.destaque; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
        fonte(800, 46); ctx.textAlign = 'center'; texto(String(k + 1), cx, cy + 16, T.tagTexto); ctx.textAlign = 'left';
        fonte(700, story ? 46 : 41); const ls = mktLinhas(ctx, txt, LW - r * 2 - 60, 3); let yy = cy - (ls.length - 1) * 25 + 15;
        for (const l of ls) { texto(l, P + r * 2 + 40, yy, T.texto); yy += 52; }
      });
      y += h;
    }
  };
  const grade = (lista) => { // 2 colunas de cartões com ok
    const gw = (LW - 18) / 2, h = story ? 320 : 250, tam = story ? 36 : 31;
    for (let k = 0; k < lista.length; k += 2) {
      if (y + h > limite + 40) break;
      entra(() => {
        for (const j of [0, 1]) {
          const txt = lista[k + j]; if (!txt) continue;
          const x = P + j * (gw + 18); ctx.fillStyle = T.cartao; mktRet(ctx, x, y, gw, h, 28); ctx.fill();
          marca(x + 24 + 34, y + 24 + 34, 34); fonte(700, tam); mktLinhas(ctx, txt, gw - 48, 4).forEach((l, n) => texto(l, x + 24, y + 24 + 68 + 22 + tam + n * (tam + 8), T.texto));
        }
      });
      y += h + 18;
    }
  };
  const escudo = (x, yy, w) => {
    const h = w * 1.15; ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 22; ctx.fillStyle = T.destaque; ctx.beginPath();
    ctx.moveTo(x + w / 2, yy); ctx.bezierCurveTo(x + w * 0.75, yy + h * 0.1, x + w * 0.92, yy + h * 0.12, x + w, yy + h * 0.14); ctx.lineTo(x + w, yy + h * 0.5);
    ctx.bezierCurveTo(x + w, yy + h * 0.78, x + w * 0.7, yy + h * 0.93, x + w / 2, yy + h); ctx.bezierCurveTo(x + w * 0.3, yy + h * 0.93, x, yy + h * 0.78, x, yy + h * 0.5);
    ctx.lineTo(x, yy + h * 0.14); ctx.bezierCurveTo(x + w * 0.08, yy + h * 0.12, x + w * 0.25, yy + h * 0.1, x + w / 2, yy); ctx.fill(); ctx.restore();
    ctx.save(); ctx.strokeStyle = T.tagTexto; ctx.lineWidth = w * 0.09; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(x + w * 0.27, yy + h * 0.5); ctx.lineTo(x + w * 0.45, yy + h * 0.66); ctx.lineTo(x + w * 0.74, yy + h * 0.34); ctx.stroke(); ctx.restore();
  };
  const D = o.dados || {}, onde = D.uf ? `em ${D.uf}` : 'no Brasil';
  if (o.modelo === 'semana') {
    tag(o.titulo || 'OPORTUNIDADES ABERTAS');
    // cartão-capa na cor de destaque com o total; abaixo, duas pastilhas (valor em disputa e as que fecham logo)
    const hh = dens === 'normal' ? (story ? 340 : 256) : (story ? 270 : 206);
    entra((e) => {
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 24; ctx.fillStyle = T.destaque; mktRet(ctx, P, y, LW, hh, 36); ctx.fill(); ctx.restore();
      const n = fmtNum(D.total || 0), z = cabe(n, 800, story ? 200 : 156, LW - 70, 60); texto(fmtNum(Math.round((D.total || 0) * e)), P + 36, y + 30 + z * 0.88, T.tagTexto);
      fonte(700, story ? 40 : 34); mktLinhas(ctx, mktSemRamos(`licitações abertas para ${D.rotulo} ${onde}`), LW - 72, 2).forEach((l, k, a) => texto(l, P + 36, y + hh - 28 - (a.length - 1 - k) * (story ? 46 : 40), T.tagTexto));
      y += hh + 16;
    });
    const chips = [D.valorTotal && [mktValor(D.valorTotal), 'em disputa'], D.fechamSemana && [fmtNum(D.fechamSemana), `fecham em ${D.dias} dias`]].filter(Boolean);
    if (chips.length) entra(() => {
      const w = (LW - (chips.length - 1) * 14) / chips.length, h = story ? 128 : 112;
      chips.forEach(([v, r], k) => { const x = P + k * (w + 14); ctx.fillStyle = T.cartao; mktRet(ctx, x, y, w, h, 24); ctx.fill(); cabe(v, 800, story ? 48 : 42, w - 40, 26); texto(v, x + 22, y + h * 0.50, T.destaque); fonte(600, 25); texto(r, x + 22, y + h - 24, T.suave); });
      y += h + (dens === 'normal' ? 30 : 18);
    });
    y += dens === 'normal' ? 40 : 24; cartoes(D.exemplos || [], (x) => [mktCidade(x), x.encerramento ? `propostas até ${mktDia(x.encerramento)}` : ''].filter(Boolean).join('  ·  '));
  } else if (o.modelo === 'destaque') {
    const x = o.lic || {};
    tag(o.titulo || 'LICITAÇÃO ABERTA');
    // 1) o que está sendo contratado, em letra grande
    bloco(mktCurto(x.objeto, 200), 800, story ? 62 : 54, T.texto, story ? (foto ? 5 : 7) : (foto ? 3 : 4), 1.14);
    y += 26;
    // 2) valor estimado em cartão na cor de destaque
    if (x.valor) entra(() => {
      const v = mktValor(x.valor), hh = story ? 250 : 200;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.28)'; ctx.shadowBlur = 24; ctx.fillStyle = T.destaque; mktRet(ctx, P, y, LW, hh, 34); ctx.fill(); ctx.restore();
      fonte(700, 28); texto('VALOR ESTIMADO', P + 36, y + 52, T.tagTexto); const z = cabe(v, 800, story ? 120 : 100, LW - 72, 50); texto(v, P + 36, y + hh - 40, T.tagTexto); y += hh + 18;
    });
    // 3) onde, quando e quem compra, em pastilhas
    const infos = [['ONDE', mktCidade(x)], ['PROPOSTAS ATÉ', x.encerramento ? fmtData(x.encerramento) : '']].filter((q) => q[1]);
    if (infos.length) entra(() => {
      const w = (LW - (infos.length - 1) * 14) / infos.length, h = story ? 150 : 128;
      infos.forEach(([r, v], k) => { const xx = P + k * (w + 14); ctx.fillStyle = T.cartao; mktRet(ctx, xx, y, w, h, 24); ctx.fill(); ctx.fillStyle = T.destaque; mktRet(ctx, xx, y, 10, h, 5); ctx.fill(); fonte(600, 22); texto(r, xx + 30, y + 40, T.suave); const z = cabe(v, 800, story ? 44 : 38, w - 54, 22); texto(v, xx + 30, y + h - 34, T.texto); });
      y += h + 14;
    });
    const org = String(x.orgao || '').trim(), mod = String(x.modalidade || '').trim();
    if ((org || mod) && y + 110 < limite + 40) entra(() => {
      const tc = (t) => String(t).toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a1, b) => a1 + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (w) => w.toLowerCase()); const t2 = [org && mktCurto(tc(org), 70), mod].filter(Boolean).join('  ·  '); fonte(600, 28); const ls = mktLinhas(ctx, t2, LW - 60, 2), h = ls.length * 36 + 34;
      ctx.fillStyle = T.cartao; mktRet(ctx, P, y, LW, h, 22); ctx.fill(); fonte(600, 28); ls.forEach((l, k) => texto(l, P + 30, y + 17 + 28 + k * 36, T.suave)); y += h + 14;
    });
  } else if (o.modelo === 'fechando') {
    tag(o.titulo || 'ÚLTIMOS DIAS');
    if (D.valorFechando) {
      const pv = mktPartes(D.valorFechando);
      const final = `R$ ${(D.valorFechando / pv.d).toLocaleString('pt-BR', { minimumFractionDigits: pv.casas, maximumFractionDigits: pv.casas })}${pv.u ? ` ${pv.u}` : ''}`;
      entra((e) => { const z = cabe(final, 800, dens === 'normal' ? (story ? 150 : 124) : (story ? 120 : 96)); y += z * 0.92; texto(`R$ ${(D.valorFechando * e / pv.d).toLocaleString('pt-BR', { minimumFractionDigits: pv.casas, maximumFractionDigits: pv.casas })}${pv.u ? ` ${pv.u}` : ''}`, P, y, T.destaque); y += 22; });
      bloco(`em ${fmtNum(D.fechamSemana)} licitações de ${D.rotulo} ${onde} que fecham nos próximos ${D.dias} dias. Ainda dá tempo:`, 700, dens === 'normal' ? 40 : 32, T.texto, 3);
    } else bloco(`Ainda dá tempo: licitações de ${D.rotulo} ${onde} que fecham nos próximos ${D.dias} dias`, 800, 52, T.texto, 4);
    y += dens === 'normal' ? 30 : 18; agenda(D.fechando || []);
  } else if (o.modelo === 'numeros') {
    tag(o.titulo || 'O GOVERNO ESTÁ COMPRANDO');
    bloco(`Agora, ${onde}, para ${D.rotulo}:`, 700, 42, T.suave, 2);
    y += 22;
    // painel de indicadores: um número grande e dois menores; cada um conta do zero até o valor real
    const pv = D.valorTotal ? mktPartes(D.valorTotal) : null, gw = (LW - 18) / 2, hT = story ? 230 : 176, hS = story ? 200 : 150;
    const tile = (x, yy, w, h, fmt, rot, tamN) => { ctx.fillStyle = T.cartao; mktRet(ctx, x, yy, w, h, 26); ctx.fill(); ctx.fillStyle = T.destaque; mktRet(ctx, x, yy, 10, h, 5); ctx.fill(); const n = fmt(1); const z = cabe(n, 800, tamN, w - 60, 30); texto(fmt(tile.e), x + 34, yy + h * 0.60, T.destaque); fonte(600, 28); texto(rot, x + 34, yy + h - 24, T.texto); };
    entra((e) => { tile.e = e; tile(P, y, LW, hT, (k) => fmtNum(Math.round((D.total || 0) * k)), 'licitações abertas', story ? 120 : 104); y += hT + 18; });
    if (pv || D.cidades) entra((e) => {
      tile.e = e; let x = P;
      if (pv) { tile(x, y, D.cidades ? gw : LW, hS, (k) => `R$ ${(D.valorTotal * k / pv.d).toLocaleString('pt-BR', { minimumFractionDigits: pv.casas, maximumFractionDigits: pv.casas })}`, `${pv.u ? `${pv.u} ` : 'reais '}em disputa`, story ? 64 : 54); x += gw + 18; }
      if (D.cidades) tile(pv ? x : P, y, pv ? gw : LW, hS, (k) => fmtNum(Math.round(D.cidades * k)), 'cidades comprando', story ? 84 : 70);
      y += hS + 22;
    });
    if ((D.exemplos || []).length) { bloco('As maiores agora', 800, 34, T.suave, 1); y += 8; cartoes((D.exemplos || []).slice(0, 4), (x) => [mktCidade(x), x.encerramento ? `propostas até ${mktDia(x.encerramento)}` : ''].filter(Boolean).join('  ·  '), 'lista'); }
  } else if (o.modelo === 'reajuste') {
    tag(o.titulo || 'CONTRATO PÚBLICO');
    bloco('Sua empresa tem contrato com o governo há mais de 1 ano?', 800, story ? 78 : 66, T.texto, 4, 1.12);
    y += 28;
    entra(() => { // aviso de prazo em cartão na cor de destaque
      fonte(800, story ? 52 : 46); const ls = mktLinhas(ctx, 'Pode haver um reajuste parado — e esse pedido tem prazo.', LW - 72, 4), h = ls.length * (story ? 60 : 54) + 56;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 22; ctx.fillStyle = T.destaque; mktRet(ctx, P, y, LW, h, 32); ctx.fill(); ctx.restore();
      fonte(800, story ? 52 : 46); ls.forEach((l, k) => texto(l, P + 36, y + 28 + (k + 1) * (story ? 60 : 54) - 10, T.tagTexto)); y += h + 24;
    });
    linhasCheck(['Muita empresa nem sabe que pode pedir.', 'Analisamos o seu contrato e, se houver direito, cuidamos do pedido junto ao órgão.'], story ? 36 : 32, 600);
  }
  if (o.modelo === 'pergunta') {
    tag(o.titulo || 'VOCÊ SABIA?');
    entra(() => { ctx.save(); ctx.globalAlpha = 0.10; ctx.fillStyle = T.destaque; ctx.font = `800 ${story ? 900 : 640}px ${F}`; ctx.textAlign = 'right'; ctx.fillText('?', W - 20, y + (story ? 760 : 520)); ctx.restore(); });
    bloco('O governo tem', 700, 46, T.suave, 1);
    entra((e) => { const n = fmtNum(D.total || 0), z = cabe(n, 800, story ? 230 : 190, LW, 90); y += z * 0.95; texto(fmtNum(Math.round((D.total || 0) * e)), P, y, T.destaque); y += 12; });
    bloco(mktSemRamos(`licitações abertas para ${D.rotulo} ${onde}`), 800, story ? 66 : 56, T.texto, 3, 1.14);
    if (D.valorTotal) entra(() => { y += 22; fonte(800, 40); const t2 = `${mktValor(D.valorTotal)} em disputa`, w = ctx.measureText(t2).width + 56; ctx.fillStyle = T.tag; mktRet(ctx, P, y, w, 70, 35); ctx.fill(); texto(t2, P + 28, y + 49, T.tagTexto); y += 70 + 40; });
    entra(() => { fonte(800, story ? 56 : 50); const ls = mktLinhas(ctx, 'A sua empresa está disputando alguma?', LW - 70, 3), h = ls.length * (story ? 64 : 58) + 50; ctx.fillStyle = T.cartao; mktRet(ctx, P, y, LW, h, 28); ctx.fill(); ctx.fillStyle = T.destaque; mktRet(ctx, P, y, 12, h, 6); ctx.fill(); ls.forEach((l, k) => texto(l, P + 40, y + 24 + (k + 1) * (story ? 64 : 58) - 12, T.texto)); y += h + 20; });
  } else if (o.modelo === 'passos') {
    tag(o.titulo || 'COMO FUNCIONA');
    bloco('Vender para o governo em 3 passos', 800, story ? 78 : 66, T.texto, 3, 1.12); y += 36;
    passos(['Cadastramos a sua empresa no SICAF e nas plataformas', 'Achamos as licitações certas para o seu ramo', 'Montamos e enviamos a proposta junto com você']);
  } else if (o.modelo === 'tudo') {
    tag(o.titulo || 'CUIDAMOS DE TUDO');
    bloco('Você só se preocupa em entregar.', 800, story ? 78 : 66, T.texto, 3, 1.12); y += 36;
    grade(['Cadastro no SICAF e nas plataformas de compras', 'Documentação de habilitação', 'Busca das licitações certas para o seu ramo', 'Proposta e disputa de cada uma']);
  } else if (o.modelo === 'risco') {
    tag(o.titulo || 'SEM RISCO');
    const ew = story ? 230 : 190;
    entra(() => { escudo(P, y, ew); fonte(800, story ? 74 : 62); const ls = mktLinhas(ctx, 'Só cobramos se a sua empresa vencer.', LW - ew - 40, 5); ls.forEach((l, k) => texto(l, P + ew + 40, y + 70 + k * (story ? 82 : 70), T.texto)); y += ew * 1.15 + 40; });
    linhasCheck(['Preparamos a sua empresa, disputamos junto e você só paga quando vencer a primeira licitação.', 'Se o órgão pedir qualquer correção, ajustamos sem custo.'], story ? 38 : 34, 600);
  }
  rodape();
  return seq;
}

const mktFone = (t) => { const d = String(t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : String(t || ''); };
/** Painel azul e dourado (estilo "Novas licitações"): título do ramo + foto, faixa do estado e as maiores licitações com o valor de cada uma */
// paletas do painel de licitações (mesmo estilo, cores diferentes): a = degradê do destaque (claro, médio, escuro), rgb = destaque em r,g,b, card = cartões, ink = texto sobre o destaque, hero = fundo sem foto
const MKT_CORES_PAINEL = {
  ouro: { nome: 'Ouro e azul', a: ['#fde68a', '#f5b81c', '#b8780a'], rgb: '245,184,28', bg: ['#0a2352', '#071a3e', '#030b1f'], card: '8,27,66', ink: '#0b1b3a', hero: ['#13367a', '#081a40'], txt: '#ffffff', tr: '255,255,255' },
  verde: { nome: 'Verde e dourado', a: ['#fde68a', '#f5b81c', '#b8780a'], rgb: '245,184,28', bg: ['#0b4a3c', '#073328', '#021a14'], card: '4,40,31', ink: '#06251c', hero: ['#0f6b57', '#04281f'], txt: '#ffffff', tr: '255,255,255' },
  vinho: { nome: 'Vinho e dourado', a: ['#fde68a', '#f5b81c', '#b8780a'], rgb: '245,184,28', bg: ['#5a1530', '#3d0e20', '#1d0610'], card: '48,10,24', ink: '#2a0714', hero: ['#7a1d40', '#2a0714'], txt: '#ffffff', tr: '255,255,255' },
  roxo: { nome: 'Roxo e rosa', a: ['#fbcfe8', '#f472b6', '#be185d'], rgb: '244,114,182', bg: ['#3b1a6e', '#27104d', '#120626'], card: '32,14,66', ink: '#2a0a3f', hero: ['#5b2aa0', '#1f0b45'], txt: '#ffffff', tr: '255,255,255' },
  ciano: { nome: 'Azul e ciano', a: ['#a5f3fc', '#22d3ee', '#0e7490'], rgb: '34,211,238', bg: ['#0a3a66', '#072a4d', '#021426'], card: '6,32,60', ink: '#062a40', hero: ['#0e5a96', '#05213f'], txt: '#ffffff', tr: '255,255,255' },
  laranja: { nome: 'Grafite e laranja', a: ['#fed7aa', '#fb923c', '#c2410c'], rgb: '251,146,60', bg: ['#2b2f3a', '#1b1e27', '#0b0d12'], card: '20,22,30', ink: '#2a1204', hero: ['#3b4150', '#12141b'], txt: '#ffffff', tr: '255,255,255' },
  onix: { nome: 'Preto e dourado', a: ['#fff1b8', '#e6b422', '#8a6508'], rgb: '230,180,34', bg: ['#1c1c1f', '#101012', '#050506'], card: '22,22,25', ink: '#141414', hero: ['#2c2c31', '#0c0c0e'], txt: '#ffffff', tr: '255,255,255' },
  rubi: { nome: 'Vermelho e branco', a: ['#ffffff', '#fecaca', '#f87171'], rgb: '248,113,113', bg: ['#8f1423', '#5e0b17', '#2a0408'], card: '60,8,16', ink: '#5e0b17', hero: ['#b3192d', '#3a060e'], txt: '#ffffff', tr: '255,255,255' },
  turquesa: { nome: 'Petróleo e menta', a: ['#d1fae5', '#5eead4', '#0d9488'], rgb: '94,234,212', bg: ['#0f4c5c', '#0a343f', '#041b22'], card: '6,40,50', ink: '#052e2b', hero: ['#14707f', '#06242c'], txt: '#ffffff', tr: '255,255,255' },
  lima: { nome: 'Grafite e verde-limão', a: ['#ecfccb', '#a3e635', '#4d7c0f'], rgb: '163,230,53', bg: ['#26292e', '#181a1e', '#0a0b0d'], card: '20,22,26', ink: '#1a2e05', hero: ['#363b43', '#101215'], txt: '#ffffff', tr: '255,255,255' },
  marinhoLaranja: { nome: 'Marinho e laranja', a: ['#ffedd5', '#fb923c', '#ea580c'], rgb: '251,146,60', bg: ['#0f2a55', '#0a1d3d', '#040d1f'], card: '8,22,50', ink: '#2a1204', hero: ['#183c78', '#071530'], txt: '#ffffff', tr: '255,255,255' },
  claroCiano: { nome: 'Claro (branco e azul-céu)', a: ['#38bdf8', '#0284c7', '#0c4a6e'], rgb: '2,132,199', bg: ['#f5fbff', '#e0f2fe', '#bae6fd'], card: '255,255,255', ink: '#ffffff', hero: ['#d3eefc', '#a9dcf7'], txt: '#082f49', tr: '8,47,73', claro: true },
  claroOuro: { nome: 'Claro (creme e dourado)', a: ['#d4a017', '#a8780a', '#6b4a04'], rgb: '168,120,10', bg: ['#fffdf6', '#fbf3da', '#f3e2ae'], card: '255,255,255', ink: '#ffffff', hero: ['#f8ecc4', '#eed98c'], txt: '#3a2a02', tr: '58,42,2', claro: true },
  claro: { nome: 'Claro (branco e azul)', a: ['#3b82f6', '#2563eb', '#1e3a8a'], rgb: '37,99,235', bg: ['#f7f9fe', '#e8eefa', '#cfdcf3'], card: '255,255,255', ink: '#ffffff', hero: ['#dbe7fb', '#b9cdf0'], txt: '#0b1b3a', tr: '11,27,58', claro: true },
  claroVerde: { nome: 'Claro (branco e verde)', a: ['#22a06b', '#15803d', '#14532d'], rgb: '21,128,61', bg: ['#f6fbf8', '#e4f3ea', '#c8e6d4'], card: '255,255,255', ink: '#ffffff', hero: ['#d5eedf', '#b2dcc3'], txt: '#0b2e1c', tr: '11,46,28', claro: true },
  claroRosa: { nome: 'Claro (branco e rosa)', a: ['#ec4899', '#be185d', '#831843'], rgb: '190,24,93', bg: ['#fff8fb', '#fde8f1', '#f8cfe1'], card: '255,255,255', ink: '#ffffff', hero: ['#fbdcea', '#f4bad5'], txt: '#3d0a22', tr: '61,10,34', claro: true },
  claroRoxo: { nome: 'Claro (branco e roxo)', a: ['#8b5cf6', '#6d28d9', '#3b0764'], rgb: '109,40,217', bg: ['#faf8ff', '#ece6fb', '#d9cdf5'], card: '255,255,255', ink: '#ffffff', hero: ['#e4dbf9', '#cbbcf0'], txt: '#1f0b45', tr: '31,11,69', claro: true },
  claroLaranja: { nome: 'Claro (branco e laranja)', a: ['#f97316', '#c2410c', '#7c2d12'], rgb: '194,65,12', bg: ['#fffaf5', '#feeedd', '#fbd9b8'], card: '255,255,255', ink: '#ffffff', hero: ['#fde3c8', '#f9c796'], txt: '#3a1604', tr: '58,22,4', claro: true },
};
// estilo "limpo": fundo liso, uma cor de destaque, muito espaço e poucos elementos (número grande, três licitações e o WhatsApp)
const MKT_LIMPO = {
  limpoClaro: { nome: 'Claro', bg: '#f7f6f2', ink: '#14213d', mut: 'rgba(20,33,61,.62)', linha: 'rgba(20,33,61,.14)', acc: '#0f766e', btn: '#14213d', btnTxt: '#ffffff', caixa: '#ffffff' },
  limpoEscuro: { nome: 'Azul-marinho', bg: '#0f1b2d', ink: '#f4f1ea', mut: 'rgba(244,241,234,.62)', linha: 'rgba(244,241,234,.16)', acc: '#e0b354', btn: '#e0b354', btnTxt: '#0f1b2d', caixa: '#ffffff' },
  limpoVerde: { nome: 'Verde-escuro', bg: '#0d2b26', ink: '#f2f5f3', mut: 'rgba(242,245,243,.62)', linha: 'rgba(242,245,243,.16)', acc: '#7fd1b9', btn: '#7fd1b9', btnTxt: '#0d2b26', caixa: '#ffffff' },
};
const mktBolinhasCor = (o) => (o.estilo === 'limpo'
  ? Object.entries(MKT_LIMPO).map(([k, c]) => `<button type="button" class="mkt-tema ${k === o.corPainel ? 'ativo' : ''}" data-cor="${k}" style="background:${c.bg};border-color:${k === o.corPainel ? '' : 'rgba(0,0,0,.15)'}" title="${c.nome}"><span style="background:${c.acc}"></span></button>`)
  : Object.entries(MKT_CORES_PAINEL).map(([k, c]) => `<button type="button" class="mkt-tema ${k === o.corPainel ? 'ativo' : ''}" data-cor="${k}" style="background:linear-gradient(135deg,${c.bg[0]},${c.bg[2]})" title="${c.nome}"><span style="background:${c.a[1]}"></span></button>`)).join('');
function mktPainelLimpo(cv, o, t) {
  const [W, H] = MKT_FORMATOS[o.formato], ctx = cv.getContext('2d'), F = 'Inter, system-ui, Arial, sans-serif', P = 76, LW = W - 2 * P, D = o.dados || {};
  const story = o.formato === 'story' || o.formato === 'tiktok', quad = o.formato === 'quadrado';
  const C = MKT_LIMPO[o.corPainel] || MKT_LIMPO.limpoClaro;
  const fonte = (peso, tam) => { ctx.font = `${peso} ${tam}px ${F}`; };
  const txt = (s2, x, y, cor, al = 'left') => { ctx.fillStyle = cor; ctx.textAlign = al; ctx.fillText(s2, x, y); ctx.textAlign = 'left'; };
  const cabe = (s2, peso, tam, larg, min = 18) => { let z = tam; fonte(peso, z); while (z > min && ctx.measureText(s2).width > larg) { z -= 2; fonte(peso, z); } return z; };
  const reaisCurto = (v) => (v >= 1e9 ? `R$ ${(v / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} bilhões` : v >= 1e6 ? `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} milhões` : `R$ ${Math.round(v).toLocaleString('pt-BR')}`);
  const reais = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  let seq = 0;
  const entra = (fn) => { const ini = 0.2 + seq++ * 0.4, p = t == null ? 1 : Math.min(1, Math.max(0, (t - ini) / 0.55)), e = 1 - (1 - p) ** 3; ctx.save(); ctx.globalAlpha = p; ctx.translate(0, (1 - e) * 26); fn(e); ctx.restore(); };
  const cidade = D.cidade ? `${D.cidade}${D.cidadeUf ? ` (${D.cidadeUf})` : ''}` : '', uf = D.uf;
  const onde = cidade ? `em ${cidade}` : uf ? `em ${MKT_UFS[uf] || uf}` : 'no Brasil';
  const setor = String(o.setorTitulo || (D.rotulo && D.rotulo !== 'todos os ramos' ? D.rotulo : '') || o.q || '').trim();
  const total = Number(D.total) || 0, soma = Number(D.valorTotal) || 0;
  const hFoot = 76, hCta = story ? 150 : 128, yFoot = H - 56 - hFoot, yCta = yFoot - 30 - hCta;
  // 1) marca
  let y = story ? 120 : 84;
  entra(() => { fonte(800, 40); txt(String(o.marca || 'GovImport'), P, y, C.ink); const w = ctx.measureText(String(o.marca || 'GovImport')).width; ctx.fillStyle = C.acc; ctx.beginPath(); ctx.arc(P + w + 18, y - 9, 7, 0, Math.PI * 2); ctx.fill(); fonte(600, 26); txt('LICITAÇÕES PÚBLICAS', W - P, y - 4, C.mut, 'right'); });
  // 2) número grande
  y += story ? 150 : quad ? 84 : 110;
  const tamNum = story ? 260 : quad ? 150 : 210;
  entra((e) => {
    if (setor) { fonte(700, 30); const st = setor.toUpperCase(), w = ctx.measureText(st).width + 44; ctx.fillStyle = 'transparent'; ctx.strokeStyle = C.acc; ctx.lineWidth = 3; mktRet(ctx, P, y - 34, w, 58, 29); ctx.stroke(); txt(st, P + 22, y + 6, C.acc); y += 40; }
    const n = Math.round(total * (t == null ? 1 : e)); const ns = n.toLocaleString('pt-BR'); let z = tamNum; fonte(800, z); while (z > 100 && ctx.measureText(total.toLocaleString('pt-BR')).width > LW) { z -= 6; fonte(800, z); }
    y += z * 0.82; txt(ns, P - 6, y, C.acc);
    y += 22; fonte(600, story ? 52 : quad ? 40 : 46); const l1 = `licitações abertas ${onde}`; const zl = cabe(l1, 600, story ? 52 : quad ? 40 : 46, LW, 28); txt(l1, P, y + zl, C.ink); y += zl + 22;
    if (soma) { fonte(500, story ? 36 : 32); txt(`somando ${reaisCurto(soma * (t == null ? 1 : e))}`, P, y + 36, C.mut); y += 44; }
  });
  // 3) lista: as maiores, três linhas (sem caixas, só traços finos)
  y += story ? 64 : 48;
  const base = (D.exemplos || []).filter((x) => x.valor > 0), rowH = story ? 176 : quad ? 112 : 140, topoLista = y + 64, espaco = yCta - 34 - topoLista;
  const n = Math.max(0, Math.min(story ? 4 : 3, Math.floor(espaco / rowH), base.length)), lista = base.slice(0, n);
  const nRows = lista.length;
  if (nRows) entra(() => { fonte(700, 24); txt('MAIORES OPORTUNIDADES ABERTAS', P, y + 6, C.mut); ctx.fillStyle = C.linha; ctx.fillRect(P, y + 26, LW, 2); });
  for (const [i, x] of lista.entries()) {
    entra(() => {
      const top = topoLista + i * rowH, v = reais(x.valor); fonte(800, story ? 40 : 36); const zv = cabe(v, 800, story ? 40 : 36, LW * 0.36, 22), wv = ctx.measureText(v).width;
      txt(v, W - P, top + rowH / 2 + zv * 0.2, C.acc, 'right');
      const lt = LW - wv - 40, tam = story ? 34 : quad ? 28 : 31; fonte(700, tam); const ln = mktLinhas(ctx, mktCurto(x.objeto, 110), lt, 2);
      const prazo = x.encerramento ? `propostas até ${mktDia(x.encerramento)}` : '', sub = D.cidade ? prazo.replace(/^./, (c) => c.toUpperCase()) : [mktCidade(x).replace('/', ' – '), prazo].filter(Boolean).join('  ·  ');
      const alt = ln.length * tam * 1.2 + (quad ? 36 : 40), y0 = top + (rowH - alt) / 2 + tam * 0.95;
      fonte(700, tam); ln.forEach((l, k) => txt(l, P, y0 + k * tam * 1.2, C.ink));
      fonte(500, story ? 27 : quad ? 22 : 24); txt(mktLinhas(ctx, sub, lt, 1)[0] || '', P, y0 + (ln.length - 1) * tam * 1.2 + (quad ? 36 : 40), C.mut);
      ctx.fillStyle = C.linha; ctx.fillRect(P, top + rowH - 1, LW, 2);
    });
  }
  if (!nRows) entra(() => { fonte(600, 32); txt('Nenhuma licitação com valor estimado nesta busca.', P, y + 40, C.mut); });
  // 4) chamada: um botão só
  entra(() => {
    ctx.fillStyle = C.btn; mktRet(ctx, P, yCta, LW, hCta, hCta / 2); ctx.fill();
    const fone = mktFone(o.contato), rot = o.botao || (fone ? 'Chame no WhatsApp' : 'Fale com a gente');
    const z1 = cabe(rot, 600, story ? 34 : 30, LW - 120, 20); txt(rot, W / 2, yCta + hCta * (fone && !o.botao ? 0.36 : 0.6), C.btnTxt, 'center');
    if (fone && !o.botao) { const z2 = cabe(fone, 800, story ? 62 : 54, LW - 120, 30); txt(fone, W / 2, yCta + hCta * 0.78 + z2 * 0.12, C.btnTxt, 'center'); }
  });
  // 5) rodapé: marca pequena e logo
  entra(() => {
    const comLogo = o.logo !== false && MKT_LOGO.complete && MKT_LOGO.naturalWidth, lgH = hFoot, lgW = comLogo ? Math.round(lgH * MKT_LOGO.naturalWidth / MKT_LOGO.naturalHeight) : 0;
    if (comLogo) { const px = W - P - lgW - 16; ctx.fillStyle = C.caixa; mktRet(ctx, px, yFoot - 8, lgW + 16, lgH + 16, 16); ctx.fill(); ctx.drawImage(MKT_LOGO, px + 8, yFoot, lgW, lgH); }
    const m = o.rodape ?? 'Assessoria em licitações e importação'; fonte(500, 26); txt(mktLinhas(ctx, m, LW - lgW - 60, 1)[0] || '', P, yFoot + lgH / 2 + 9, C.mut);
  });
  return seq;
}
function mktPainel(cv, o, t) {
  if (o.estilo === 'limpo') return mktPainelLimpo(cv, o, t);
  const [W, H] = MKT_FORMATOS[o.formato], ctx = cv.getContext('2d'), F = 'Inter, system-ui, Arial, sans-serif', P = 56, LW = W - 2 * P, story = o.formato === 'story' || o.formato === 'tiktok';
  const C = MKT_CORES_PAINEL[o.corPainel] || MKT_CORES_PAINEL.ouro, OURO = C.a, D = o.dados || {};
  const fonte = (peso, tam, it) => { ctx.font = `${it ? 'italic ' : ''}${peso} ${tam}px ${F}`; };
  const dourado = (x0, y0, x1, y1) => { const g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, OURO[0]); g.addColorStop(0.45, OURO[1]); g.addColorStop(1, OURO[2]); return g; };
  const mov = t == null ? 0 : t;
  // fundo azul-marinho com brilhos dourados
  const g = ctx.createLinearGradient(0, 0, W * 0.6, H); g.addColorStop(0, C.bg[0]); g.addColorStop(0.5, C.bg[1]); g.addColorStop(1, C.bg[2]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (const [cx, cy, r, a] of [[W * 0.95, H * 0.2 + Math.sin(mov) * 10, 420, 0.16], [W * 0.02, H * 0.78, 360, 0.12]]) { const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r); rg.addColorStop(0, `rgba(${C.rgb},${a})`); rg.addColorStop(1, `rgba(${C.rgb},0)`); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H); }
  ctx.save(); ctx.shadowColor = `rgba(${C.rgb},.7)`; ctx.shadowBlur = 26; ctx.strokeStyle = dourado(0, 0, W, H); ctx.lineWidth = 6; mktRet(ctx, 14, 14, W - 28, H - 28, 34); ctx.stroke(); ctx.restore();
  let seq = 0;
  const entra = (fn) => { const ini = 0.3 + seq++ * 0.45, p = t == null ? 1 : Math.min(1, Math.max(0, (t - ini) / 0.55)), e = 1 - (1 - p) ** 3; ctx.save(); ctx.globalAlpha = p; ctx.translate(0, (1 - e) * 36); fn(e); ctx.restore(); };
  const txt = (s, x, y, cor, al = 'left') => { ctx.fillStyle = cor; ctx.textAlign = al; ctx.fillText(s, x, y); ctx.textAlign = 'left'; };
  const cabe = (s, peso, tam, larg, min = 18, it) => { let z = tam; fonte(peso, z, it); while (z > min && ctx.measureText(s).width > larg) { z -= 2; fonte(peso, z, it); } return z; };
  const pino = (cx, cy, r, cor) => { ctx.save(); ctx.fillStyle = cor; ctx.beginPath(); ctx.arc(cx, cy - r * 0.2, r * 0.7, Math.PI * 0.82, Math.PI * 2.18); ctx.lineTo(cx, cy + r); ctx.closePath(); ctx.fill(); ctx.fillStyle = '#071a3e'; ctx.beginPath(); ctx.arc(cx, cy - r * 0.2, r * 0.28, 0, Math.PI * 2); ctx.fill(); ctx.restore(); };
  const martelo = (cx, cy, s) => { ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.6); ctx.fillStyle = dourado(-s, -s, s, s); mktRet(ctx, -s * 0.55, -s * 0.9, s * 1.1, s * 0.6, s * 0.12); ctx.fill(); mktRet(ctx, -s * 0.09, -s * 0.35, s * 0.18, s * 1.3, s * 0.06); ctx.fill(); ctx.restore(); };
  const fotoAtiva = o.usarFoto !== false ? (o.foto || MKT_FOTO) : null, xHero = W * 0.46, wHero = W - P - xHero;
  if (!fotoAtiva) entra(() => { // sem foto: o ícone do setor vira um plano de fundo dourado e discreto, com feixes de luz; o espaço fica para as licitações
    ctx.save(); ctx.beginPath(); ctx.rect(22, 22, W - 44, H - 44); ctx.clip();
    ctx.lineWidth = 1.6; for (let k = 0; k < 34; k++) { ctx.strokeStyle = `rgba(${C.rgb},${0.04 + (k % 5) * 0.025})`; ctx.beginPath(); ctx.moveTo(W + 40, -40 + k * 6); ctx.bezierCurveTo(W * 0.75, H * 0.12 + k * 3, W * 0.45, H * 0.3 + k * 9, W * 0.1 - k * 4, H * 0.5); ctx.stroke(); }
    const ic = mktIcone([o.setorTitulo, D.rotulo, o.q, ...(D.exemplos || []).slice(0, 3).map((x) => x.objeto)].join(' '));
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.shadowColor = `rgba(${C.rgb},.4)`; ctx.shadowBlur = 60; ctx.fillStyle = dourado(W * 0.1, H * 0.2, W * 0.9, H * 0.8);
    ctx.globalAlpha *= 0.12; ctx.font = `${Math.round(Math.min(W * 1.15, H * 0.62))}px bootstrap-icons`; ctx.fillText(ic, W * 0.6, H * 0.5);
    ctx.globalAlpha *= 0.8; ctx.font = `${Math.round(W * 0.32)}px bootstrap-icons`; ctx.fillText(ic, W * 0.14, H * 0.9);
    ctx.restore();
  });
  let y = story ? 96 : 66;
  // 1) cabeçalho: marca + especialidade, separados por uma linha dourada
  entra(() => {
    const m = String(o.marca || 'Sua empresa'); const z = cabe(m, 800, 56, LW * 0.5 - 20, 28);
    txt(m, P, y + 56, dourado(P, y, P + LW * 0.45, y + 70)); fonte(500, 26); txt(mktFone(o.contato), P, y + 94, `rgba(${C.tr},.72)`);
    ctx.fillStyle = dourado(0, y, 0, y + 100); ctx.fillRect(W / 2 - 4, y + 4, 5, 92);
    { const c1 = o.cab1 ?? 'Especialistas em', c2 = o.cab2 ?? 'licitações públicas', lw = W - P - (W / 2 + 28); cabe(c1 || ' ', 800, 36, lw, 20); txt(c1, W / 2 + 28, y + 44, C.txt); cabe(c2 || ' ', 800, 36, lw, 20); txt(c2, W / 2 + 28, y + 90, `${C.a[1]}`); }
    if (z < 0) return;
  });
  y += 124;
  // 2) selo "NOVAS LICITAÇÕES" + título do ramo; com foto, a foto fica à direita; sem foto, o título usa a largura toda e o resto do espaço é das licitações
  const rot = String(o.setorTitulo || (D.rotulo === 'todos os ramos' ? '' : D.rotulo) || o.q || 'Licitações abertas').toUpperCase(), palavras = rot.split(/\s+/), lim = fotoAtiva ? xHero - P - 20 : LW, maxLin = fotoAtiva ? (story ? 6 : 5) : 2;
  let tam = fotoAtiva ? (story ? 84 : 64) : (story ? 76 : 62); fonte(800, tam, true);
  while (tam > 34 && (palavras.some((w2) => ctx.measureText(w2).width > lim) || mktLinhas(ctx, rot, lim, 9).length > maxLin)) { tam -= 2; fonte(800, tam, true); }
  const ls = mktLinhas(ctx, rot, lim, maxLin), bloco = 90 + 26 + ls.length * tam * 0.98;
  const alturaHero = fotoAtiva ? (story ? 560 : o.formato === 'quadrado' ? 300 : 370) : Math.round(bloco + 34);
  entra(() => {
    const folga = Math.max(0, (alturaHero - 20 - bloco) / 2), y0 = y + folga; // centraliza selo + título na altura da foto
    const sel = (o.selo || 'NOVAS LICITAÇÕES').toUpperCase(); const zs = cabe(sel, 800, 44, xHero - P - 190, 26, true); const w = Math.min(ctx.measureText(sel).width + 130, xHero - P - 24);
    ctx.fillStyle = dourado(P, y0, P + w, y0 + 90); mktRet(ctx, P + 24, y0, w - 24, 90, 45); ctx.fill(); martelo(P + 50, y0 + 62, 40);
    txt(sel, P + 104, y0 + 45 + zs * 0.35, `${C.ink}`);
    { const sx = P + w + 4, sy = y0 + 6; ctx.save(); ctx.fillStyle = `${C.a[0]}`; ctx.shadowColor = `${C.a[1]}`; ctx.shadowBlur = 14; ctx.beginPath(); for (let a = 0; a < 8; a++) { const r = a % 2 ? 4 : 17, t2 = a * Math.PI / 4; ctx.lineTo(sx + Math.sin(t2) * r, sy - Math.cos(t2) * r); } ctx.closePath(); ctx.fill(); ctx.restore(); }
    fonte(800, tam, true); let yy = y0 + 90 + 26;
    ls.forEach((l, i2) => { yy += tam * 0.98; txt(l, P, yy, i2 === ls.length - 1 && ls.length > 1 ? `${C.a[1]}` : C.txt); });
  });
  if (fotoAtiva) entra(() => {
    ctx.save(); mktRet(ctx, xHero, y, wHero, alturaHero - 20, 30); ctx.clip();
    const foto = fotoAtiva;
    if (foto) { const k = Math.max(wHero / foto.width, (alturaHero - 20) / foto.height), fw = foto.width * k, fh = foto.height * k; ctx.drawImage(foto, xHero + (wHero - fw) / 2, y + (alturaHero - 20 - fh) / 2, fw, fh); }
    else {
      const hh = alturaHero - 20, cx = xHero + wHero / 2, cy = y + hh / 2;
      const gg = ctx.createLinearGradient(xHero, y, xHero + wHero, y + hh); gg.addColorStop(0, `${C.hero[0]}`); gg.addColorStop(1, `${C.hero[1]}`); ctx.fillStyle = gg; ctx.fillRect(xHero, y, wHero, hh);
      const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, wHero * 0.7); rg.addColorStop(0, `rgba(${C.rgb},.38)`); rg.addColorStop(1, `rgba(${C.rgb},0)`); ctx.fillStyle = rg; ctx.fillRect(xHero, y, wHero, hh);
      ctx.strokeStyle = `rgba(${C.rgb},.22)`; ctx.lineWidth = 3; for (const r of [0.30, 0.46, 0.62]) { ctx.beginPath(); ctx.arc(cx, cy, wHero * r, 0, Math.PI * 2); ctx.stroke(); }
      ctx.fillStyle = `rgba(${C.tr},.07)`; for (let gx = xHero + 18; gx < xHero + wHero; gx += 36) for (let gy = y + 18; gy < y + hh; gy += 36) ctx.fillRect(gx, gy, 3, 3);
      ctx.save(); ctx.shadowColor = `rgba(${C.rgb},.8)`; ctx.shadowBlur = 40; ctx.fillStyle = dourado(xHero, y, xHero + wHero, y + hh); ctx.font = `${Math.round(Math.min(wHero, hh) * 0.62)}px bootstrap-icons`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(mktIcone([o.setorTitulo, D.rotulo, o.q, ...(D.exemplos || []).slice(0, 3).map((x) => x.objeto)].join(' ')), cx, cy); ctx.restore(); }
    const fd = ctx.createLinearGradient(xHero, 0, xHero + wHero * 0.35, 0); fd.addColorStop(0, `rgba(${C.card},.95)`); fd.addColorStop(1, `rgba(${C.card},0)`); ctx.fillStyle = fd; ctx.fillRect(xHero, y, wHero * 0.35, alturaHero);
    ctx.restore(); ctx.save(); ctx.shadowColor = `rgba(${C.rgb},.6)`; ctx.shadowBlur = 22; ctx.strokeStyle = dourado(xHero, y, xHero + wHero, y + alturaHero); ctx.lineWidth = 4; mktRet(ctx, xHero, y, wHero, alturaHero - 20, 30); ctx.stroke(); ctx.restore();
  });
  y += alturaHero + 14;
  // 3) licitações (as maiores com valor), que cabem no espaço
  const comLogo = o.logo !== false && MKT_LOGO.complete && MKT_LOGO.naturalWidth, lgW = 112, lgPad = 8, lgH = comLogo ? Math.round(lgW * MKT_LOGO.naturalHeight / MKT_LOGO.naturalWidth) : 0;
  const hFoot = 84, hCta = 170, yFoot = H - 34 - hFoot, yCta = yFoot - 18 - hCta, hBanda = 118, rowH0 = story ? 138 : 116, gap = 12, estilo = ['destaque', 'ranking'].includes(o.estilo) ? o.estilo : 'cartoes';
  const espaco = yCta - 22 - (y + hBanda + 18), hHero = story ? 420 : o.formato === 'quadrado' ? 340 : 372, rowC = story ? 108 : 94;
  const base = (D.exemplos || []).filter((x) => x.valor > 0);
  let lista, rowH;
  if (estilo === 'destaque') { const n2 = Math.max(0, Math.min(story ? 6 : 4, Math.floor((espaco - hHero - gap + gap) / (rowC + gap)))); lista = base.slice(0, base[0] ? 1 + n2 : 0); rowH = rowC; }
  else { const n = Math.max(0, Math.min(story ? 9 : 7, Math.floor((espaco + gap) / (rowH0 + gap)))); lista = base.slice(0, n); rowH = lista.length ? Math.max(rowH0, Math.min(story ? 170 : 140, Math.floor((espaco + gap) / lista.length) - gap)) : rowH0; }
  const nAtivas = Number(D.total) || lista.length, soma = D.total ? (Number(D.valorTotal) || 0) : lista.reduce((a, x) => a + (Number(x.valor) || 0), 0), reais = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  entra((e) => {
    ctx.save(); ctx.shadowColor = `rgba(${C.rgb},.55)`; ctx.shadowBlur = 30; ctx.fillStyle = dourado(P, y, W - P, y + hBanda); mktRet(ctx, P, y, LW, hBanda, 36); ctx.fill(); ctx.restore();
    const uf = D.uf, nome = D.cidade ? `${D.cidade}${D.cidadeUf ? ` (${D.cidadeUf})` : ''}` : uf ? `${MKT_UFS[uf] || uf} (${uf})` : 'BRASIL';
    pino(P + 52, y + hBanda / 2, 30, `${C.ink}`);
    ctx.save(); ctx.fillStyle = `${C.ink}`; const wEsq = LW * 0.40; const zn = cabe(nome.toUpperCase(), 800, 46, wEsq - 100, 24, true); txt(nome.toUpperCase(), P + 100, y + hBanda / 2 + zn * 0.34, `${C.ink}`); ctx.restore();
    const xd = P + LW * 0.44; ctx.fillStyle = 'rgba(11,27,58,.45)'; ctx.fillRect(xd, y + 22, 3, hBanda - 44);
    cabe(`${nAtivas.toLocaleString('pt-BR')} LICITAÇ${nAtivas === 1 ? 'ÃO ATIVA' : 'ÕES ATIVAS'}`, 800, 36, LW - (xd - P) - 50, 22); txt(`${nAtivas.toLocaleString('pt-BR')} LICITAÇ${nAtivas === 1 ? 'ÃO ATIVA' : 'ÕES ATIVAS'}`, xd + 28, y + 50, `${C.ink}`); fonte(700, 24); txt('VALOR TOTAL:', xd + 28, y + 86, `${C.ink}`);
    const vt = reais(soma * (t == null ? 1 : e)); const pw = LW - (xd - P) - 28; ctx.fillStyle = `${C.ink}`; mktRet(ctx, xd + 28 + 182, y + 56, pw - 182 - 6, 46, 23); ctx.fill(); const zv = cabe(vt, 800, 30, pw - 182 - 36, 16); txt(vt, xd + 28 + 182 + (pw - 182 - 6) / 2, y + 56 + 23 + zv * 0.35, C.claro ? C.a[1] : C.a[0], 'center');
  });
  y += hBanda + 18;
  const prazoDe = (x) => (x.encerramento ? `propostas até ${mktDia(x.encerramento)}` : '');
  const subDe = (x) => (D.cidade ? prazoDe(x).replace(/^./, (c) => c.toUpperCase()) : [mktCidade(x).replace('/', ' – '), prazoDe(x)].filter(Boolean).join('  ·  '));
  for (const [idx, x] of lista.entries()) {
    const hero = estilo === 'destaque' && idx === 0, hh = hero ? Math.max(hHero, Math.min(Math.round(hHero * 1.3), espaco - (lista.length - 1) * (rowC + gap))) : rowH, compacto = estilo === 'destaque' && !hero;
    entra(() => {
      if (hero) { // licitação principal em grande, com valor em destaque
        ctx.save(); ctx.shadowColor = `rgba(${C.rgb},.6)`; ctx.shadowBlur = 26; const gh = ctx.createLinearGradient(P, y, W - P, y + hh); gh.addColorStop(0, `${C.hero[0]}`); gh.addColorStop(1, `${C.hero[1]}`); ctx.fillStyle = gh; mktRet(ctx, P, y, LW, hh, 36); ctx.fill(); ctx.strokeStyle = dourado(P, y, W - P, y + hh); ctx.lineWidth = 4; ctx.stroke(); ctx.restore();
        const tg = 'MAIOR OPORTUNIDADE'; fonte(800, 26, true); const wt = ctx.measureText(tg).width + 48; ctx.fillStyle = dourado(P + 30, y + 26, P + 30 + wt, y + 70); mktRet(ctx, P + 30, y + 26, wt, 44, 22); ctx.fill(); txt(tg, P + 54, y + 57, `${C.ink}`);
        const ich = mktIcone(x.objeto); if (ich) { ctx.save(); ctx.fillStyle = dourado(W - P - 160, y, W - P, y + 130); ctx.font = `${story ? 96 : 84}px bootstrap-icons`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(ich, W - P - 34, y + 62); ctx.restore(); }
        const tam = story ? 52 : 46; fonte(800, tam); const ln = mktLinhas(ctx, mktCurto(x.objeto, 150), LW - 70, story ? 3 : 2);
        ln.forEach((l, k) => txt(l, P + 34, y + 124 + tam * 0.8 + k * tam * 1.15, C.txt));
        const v = reais(x.valor); const zv = cabe(v, 800, story ? 72 : 64, LW - 70, 36); fonte(800, zv); txt(v, P + 34, y + hh - 62, dourado(P, y, P + 500, y + hh));
        fonte(600, story ? 28 : 25); txt(subDe(x), P + 34, y + hh - 22, `rgba(${C.tr},.85)`);
        return;
      }
      if (estilo === 'ranking') { // lista numerada, sem caixas: número grande, objeto e valor em dourado
        const v = reais(x.valor); const zv = cabe(v, 800, story ? 38 : 34, LW * 0.36, 20); const wv = ctx.measureText(v).width;
        fonte(800, story ? 92 : 80, true); txt(String(idx + 1), P + 6, y + hh / 2 + (story ? 32 : 28), dourado(P, y, P + 90, y + hh));
        fonte(800, zv); txt(v, W - P - 6, y + hh / 2 + zv * 0.35, dourado(W - P - wv, y, W - P, y + hh), 'right');
        const xt = P + 110, lt = W - P - wv - 28 - xt, tam = story ? 34 : 30; fonte(800, tam); const ln = mktLinhas(ctx, mktCurto(x.objeto, 120), lt, 2);
        const alt = ln.length * tam * 1.14 + 36, y0 = y + (hh - alt) / 2 + tam; ln.forEach((l, k) => txt(l, xt, y0 + k * tam * 1.14, C.txt));
        fonte(600, story ? 26 : 23); txt(mktLinhas(ctx, subDe(x), lt, 1)[0] || '', xt, y0 + (ln.length - 1) * tam * 1.14 + 34, `rgba(${C.tr},.8)`);
        ctx.fillStyle = `rgba(${C.rgb},.35)`; ctx.fillRect(P, y + hh + gap / 2 - 1, LW, 2);
        return;
      }
      ctx.save(); ctx.fillStyle = `rgba(${C.card},.88)`; mktRet(ctx, P, y, LW, rowH, 30); ctx.fill(); ctx.shadowColor = `rgba(${C.rgb},.6)`; ctx.shadowBlur = 20; ctx.strokeStyle = dourado(P, y, W - P, y + rowH); ctx.lineWidth = 3.5; ctx.stroke(); ctx.restore();
      const icn = mktIcone(x.objeto);
      if (icn) { ctx.save(); ctx.fillStyle = `${C.a[1]}`; ctx.font = `${story ? 52 : 46}px bootstrap-icons`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(icn, P + 52, y + rowH / 2); ctx.restore(); } else pino(P + 48, y + rowH / 2 - 4, 26, `${C.a[1]}`);
      const v = reais(x.valor), wv = Math.min(LW * 0.4, 330); fonte(800, 34); const zv = cabe(v, 800, 34, wv - 36, 18);
      const wPill = Math.min(wv, ctx.measureText(v).width + 44); ctx.fillStyle = dourado(W - P - wPill - 20, y, W - P - 20, y + rowH); mktRet(ctx, W - P - wPill - 20, y + rowH / 2 - 30, wPill, 60, 30); ctx.fill(); txt(v, W - P - 20 - wPill / 2, y + rowH / 2 + zv * 0.35, `${C.ink}`, 'center');
      // destaque = a licitação (o que será contratado); embaixo, onde e até quando
      const xt = P + 104, lt = W - P - wPill - 20 - 24 - xt, tam = story ? 33 : 30;
      fonte(800, tam); const linhas = mktLinhas(ctx, mktCurto(x.objeto, 120), lt, compacto ? 1 : 2);
      const prazo = x.encerramento ? `propostas até ${mktDia(x.encerramento)}` : '', sub = D.cidade ? prazo.replace(/^./, (c) => c.toUpperCase()) : [mktCidade(x).replace('/', ' – '), prazo].filter(Boolean).join('  ·  ');
      const alt = linhas.length * tam * 1.14 + 36, y0 = y + (rowH - alt) / 2 + tam;
      linhas.forEach((l, k) => txt(l, xt, y0 + k * tam * 1.14, C.txt));
      fonte(600, story ? 26 : 23); const sl = mktLinhas(ctx, sub, lt, 1)[0] || ''; txt(sl, xt, y0 + (linhas.length - 1) * tam * 1.14 + 34, `rgba(${C.tr},.8)`);
    });
    y += hh + gap;
  }
  if (!lista.length) entra(() => { fonte(700, 34); txt('Nenhuma licitação com valor estimado nesta busca.', P, y + 60, `rgba(${C.tr},.75)`); });
  // 4) chamada para ação
  entra(() => {
    ctx.save(); ctx.fillStyle = `rgba(${C.card},.9)`; mktRet(ctx, P, yCta, LW, hCta, 36); ctx.fill(); ctx.shadowColor = `rgba(${C.rgb},.6)`; ctx.shadowBlur = 24; ctx.strokeStyle = dourado(P, yCta, W - P, yCta + hCta); ctx.lineWidth = 4; ctx.stroke(); ctx.restore();
    // balão de conversa
    ctx.save(); ctx.strokeStyle = `${C.a[1]}`; ctx.lineWidth = 7; mktRet(ctx, P + 34, yCta + 52, 100, 78, 26); ctx.stroke(); ctx.beginPath(); ctx.moveTo(P + 60, yCta + 130); ctx.lineTo(P + 52, yCta + 156); ctx.lineTo(P + 88, yCta + 132); ctx.stroke(); ctx.fillStyle = `${C.a[1]}`; for (const dx of [58, 84, 110]) { ctx.beginPath(); ctx.arc(P + 34 + dx - 8, yCta + 91, 6.5, 0, Math.PI * 2); ctx.fill(); } ctx.restore();
    const xc = P + 170, lc = LW - 170 - 30; const cham = o.chamada || MKT_CHAMADA.painel; cabe(cham, 800, 40, lc, 26); const l1 = mktLinhas(ctx, cham, lc, 1)[0]; let yy = yCta + 66; txt(l1, xc, yy, C.txt);
    const pill = o.botao || (o.contato ? `Fale no WhatsApp: ${mktFone(o.contato)}` : 'Me chame agora!'), ico = !o.botao && o.contato ? 46 : 0; const zp = cabe(pill, 800, 36, lc - 40 - ico, 20); const wp = Math.min(lc, ctx.measureText(pill).width + 56 + ico); ctx.fillStyle = dourado(xc, yCta + 94, xc + wp, yCta + 150); mktRet(ctx, xc, yCta + 94, wp, 56, 28); ctx.fill();
    if (ico) { ctx.save(); ctx.fillStyle = `${C.ink}`; ctx.font = '34px bootstrap-icons'; ctx.textBaseline = 'middle'; ctx.fillText('\uf618', xc + 20, yCta + 94 + 29); ctx.restore(); }
    txt(pill, xc + ico / 2 + wp / 2, yCta + 94 + 28 + zp * 0.35, `${C.ink}`, 'center');
  });
  // 5) rodapé: marca e logo (embaixo, à direita)
  entra(() => {
    if (comLogo) { const px = W - P - lgW - lgPad * 2, py = yFoot + (hFoot - lgH - lgPad * 2) / 2; ctx.save(); ctx.fillStyle = '#fff'; mktRet(ctx, px, py, lgW + lgPad * 2, lgH + lgPad * 2, 18); ctx.fill(); ctx.drawImage(MKT_LOGO, px + lgPad, py + lgPad, lgW, lgH); ctx.restore(); }
    const lf = LW - (comLogo ? lgW + lgPad * 2 + 24 : 0); const m = [o.marca, o.rodape ?? 'Suporte especializado em licitações públicas', mktFone(o.contato)].filter(Boolean).join('  ·  '); cabe(m, 600, 28, lf, 16); txt(m, P, yFoot + hFoot / 2 + 8, `rgba(${C.tr},.8)`);
  });
  return seq;
}

/** Toca a animação no canvas (prévia) ou grava como vídeo. Devolve o arquivo quando grava. */
const MKT_VIDEO = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
const mktMimeVideo = () => (window.MediaRecorder ? MKT_VIDEO.find((m) => MediaRecorder.isTypeSupported(m)) : null);
async function mktAnimar(cv, o, { gravar = false, aoProgredir } = {}) {
  const dur = mktTempo(mktDesenhar(cv, o, 0));
  let rec, partes = [], parou, stream;
  const mime = gravar ? mktMimeVideo() : null;
  if (gravar) {
    if (!mime || !cv.captureStream) throw new Error('Este navegador não grava vídeo. Use o Chrome (computador ou Android) ou o Safari atualizado.');
    stream = cv.captureStream(30);
    rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8e6 });
    rec.ondataavailable = (e) => { if (e.data.size) partes.push(e.data); };
    parou = new Promise((ok) => { rec.onstop = ok; });
    rec.start(250);
  }
  const t0 = performance.now();
  await new Promise((ok) => {
    const passo = () => { const t = (performance.now() - t0) / 1000; mktDesenhar(cv, o, Math.min(t, dur)); aoProgredir?.(Math.min(1, t / dur)); if (t < dur) requestAnimationFrame(passo); else ok(); };
    requestAnimationFrame(passo);
  });
  if (!gravar) return null;
  rec.stop(); await parou; stream.getTracks().forEach((k) => k.stop());
  const tipo = mime.split(';')[0], ext = tipo === 'video/mp4' ? 'mp4' : 'webm';
  return new File([new Blob(partes, { type: tipo })], `video-${o.modelo}-${o.formato}.${ext}`, { type: tipo });
}
const mktBaixarArquivo = (file) => { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 8000); };

const mktSemRamos = (t) => String(t).replace(/\s+(?:para|de)\s+todos os ramos/gi, '').replace(/\s+([.,:;!?])/g, '$1').replace(/,([.:;!?])/g, '$1').replace(/ {2,}/g, ' ');
function mktLegenda(o) {
  const D = o.dados || {}, onde = D.uf ? `em ${D.uf}` : 'no Brasil';
  const tagRamo = String(D.rotulo || '').split(/\s+e\s+|,\s*/)[0].normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '');
  const tags = ['#licitacao', '#licitacoes', '#pregaoeletronico', '#vendaparaogoverno', tagRamo && `#${tagRamo.toLowerCase()}`, D.uf && `#${D.uf.toLowerCase()}`].filter(Boolean).join(' ');
  const contato = [o.contato && `📲 ${o.contato}`].filter(Boolean).join('\n');
  const ex = (D.exemplos || []).slice(0, 3).map((x) => `• ${x.valor ? `💰 ${mktValor(x.valor)} — ` : ''}${mktCurto(x.objeto, 90)} (${mktCidade(x)})`).join('\n');
  const x = o.lic || {};
  const lp = (D.exemplos || []).filter((e) => e.valor > 0).slice(0, 5);
  const corpo = {
    painel: `⚖️ NOVAS LICITAÇÕES${(o.setorTitulo || o.q || (D.rotulo !== 'todos os ramos' && D.rotulo)) ? ' — ' : ''}${String(o.setorTitulo || (D.rotulo === 'todos os ramos' ? '' : D.rotulo) || o.q || '').toUpperCase()}${D.uf ? ` (${D.uf})` : ''}\n\n${lp.map((e) => `📍 ${mktCidade(e)} — ${mktCurto(e.objeto, 70)}\n💰 R$ ${Number(e.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`).join('\n\n')}\n\nPrecisa de ajuda para vencer essas licitações? Me chame agora!`,
    semana: `📢 ${fmtNum(D.total)} licitações abertas agora para ${D.rotulo} ${onde}${D.valorTotal ? `, somando ${mktValor(D.valorTotal)}` : ''}.\n\nAlgumas delas:\n${ex}\n\nSua empresa pode estar disputando essas vendas. ${o.chamada}`,
    destaque: `📢 Licitação aberta${x.valor ? ` de ${mktValor(x.valor)}` : ''}: ${mktCurto(x.objeto, 200)}\n\n📍 ${mktCidade(x)}${x.valor ? `\n💰 Valor estimado: ${mktValor(x.valor)}` : ''}${x.encerramento ? `\n📅 Propostas até ${fmtData(x.encerramento)}` : ''}\n\n${o.chamada}`,
    fechando: `⏳ Ainda dá tempo! ${D.valorFechando ? `${mktValor(D.valorFechando)} em ${fmtNum(D.fechamSemana)} licitações` : 'Licitações'} de ${D.rotulo} ${onde} que fecham nos próximos ${D.dias} dias:\n${(D.fechando || []).slice(0, 4).map((y) => `• ${y.valor ? `💰 ${mktValor(y.valor)} — ` : ''}${mktCurto(y.objeto, 80)} (${mktCidade(y)}, até ${mktDia(y.encerramento)})`).join('\n')}\n\n${o.chamada}`,
    numeros: `🏛️ O governo está comprando: ${fmtNum(D.total)} licitações abertas ${onde} para ${D.rotulo}${D.valorTotal ? `, ${mktValor(D.valorTotal)} em disputa` : ''}${D.cidades ? `, em ${fmtNum(D.cidades)} cidades` : ''}.\n\nVender para o governo é para empresas de todos os tamanhos. ${o.chamada}`,
    pergunta: `🏛️ Você sabia? O governo tem ${fmtNum(D.total)} licitações abertas para ${D.rotulo} ${onde}${D.valorTotal ? `, ${mktValor(D.valorTotal)} em disputa` : ''}.\n\nA sua empresa está disputando alguma?\n\nAlgumas delas:\n${ex}\n\nA gente cuida do cadastro, da documentação e da proposta.`,
    passos: '📋 Vender para o governo em 3 passos:\n\n1️⃣ Cadastramos a sua empresa no SICAF e nas plataformas\n2️⃣ Achamos as licitações certas para o seu ramo\n3️⃣ Montamos e enviamos a proposta junto com você\n\nChame a gente e comece.',
    tudo: '✅ Você só se preocupa em entregar. A gente cuida de:\n\n• Cadastro no SICAF e nas plataformas de compras\n• Documentação de habilitação\n• Busca das licitações certas para o seu ramo\n• Proposta e disputa de cada uma\n\nChame a gente e comece.',
    risco: '🛡️ Só cobramos se a sua empresa vencer.\n\nPreparamos a sua empresa, disputamos junto e você só paga quando vencer a primeira licitação. Se o órgão pedir qualquer correção, ajustamos sem custo.\n\nChame a gente e comece sem risco.',
    reajuste: '📄 Sua empresa tem contrato com o governo há mais de 1 ano?\n\nPode haver um reajuste parado — e esse pedido tem prazo. Muita empresa nem sabe que pode pedir.\n\nAnalisamos o seu contrato e, se houver direito, cuidamos de todo o pedido junto ao órgão. ' + o.chamada,
  }[o.modelo];
  return mktSemRamos(`${corpo}\n\n${contato}${contato ? '\n\n' : ''}${tags}\n\nFonte: Portal Nacional de Contratações Públicas (PNCP).`);
}

const mktAbas = (ativa) => `<ul class="nav nav-pills mb-3 gap-1">${[['piloto', '#marketing', 'bi-robot', 'Piloto automático'], ['peca', '#marketing?aba=peca', 'bi-image', 'Criar peça'], ['campanhas', '#marketing?aba=campanhas', 'bi-calendar-week', 'Campanhas']].map(([k, h, ic, t]) => `<li class="nav-item"><a class="nav-link ${ativa === k ? 'active' : ''}" href="${h}"><i class="bi ${ic}"></i> ${t}</a></li>`).join('')}</ul>`;
// setores prontos: um toque troca o título da arte e a busca (cidades e valores abertos daquele setor)
const MKT_SETORES = [
  { n: 'Pavimentação', titulo: 'Obras de pavimentação asfáltica (CBUQ)', q: 'pavimentação' },
  { n: 'Obras e reformas', titulo: 'Obras e reformas', ramo: 'construção e reformas' },
  { n: 'Infraestrutura', titulo: 'Obras de infraestrutura', ramo: 'obras de infraestrutura' },
  { n: 'Engenharia', titulo: 'Engenharia e projetos', ramo: 'arquitetura e engenharia' },
  { n: 'Saúde', titulo: 'Material médico-hospitalar', ramo: 'material médico-hospitalar' },
  { n: 'Medicamentos', titulo: 'Medicamentos', ramo: 'medicamentos' },
  { n: 'Alimentação', titulo: 'Gêneros alimentícios', ramo: 'gêneros alimentícios' },
  { n: 'Informática', titulo: 'Informática e tecnologia', ramo: 'informática' },
  { n: 'Limpeza', titulo: 'Limpeza e conservação', ramo: 'limpeza e conservação' },
  { n: 'Veículos', titulo: 'Locação de veículos', ramo: 'locação de veículos' },
  { n: 'Transporte escolar', titulo: 'Transporte escolar', ramo: 'transporte escolar' },
  { n: 'Elétrica', titulo: 'Instalações elétricas', ramo: 'instalações elétricas' },
  { n: 'Móveis', titulo: 'Móveis', ramo: 'móveis' },
  { n: 'Vigilância', titulo: 'Vigilância e segurança', ramo: 'vigilância e segurança' },
  { n: 'Uniformes', titulo: 'Uniformes e vestuário', ramo: 'uniformes e vestuário' },
];
const mktSalvo = () => { try { return JSON.parse(localStorage.getItem('mkt') || '{}'); } catch { return {}; } };


/** Saúde do sistema (administrador): semáforo, alertas, tarefas e erros recentes */
async function pgSaude() {
  view.innerHTML = `${cabecalho('Saúde do sistema', 'O que está funcionando, o que falhou e o que precisa de atenção. Atualiza sozinha a cada 30 segundos.')}<div id="corpo"></div>`;
  if (!USUARIO?.admin) { $('#corpo').innerHTML = erro('Área restrita ao administrador.'); return; }
  const viva = paginaViva();
  const cor = { verde: ['success', 'Tudo certo'], amarelo: ['warning', 'Atenção'], vermelho: ['danger', 'Problema'] };
  const dur = (s) => (s >= 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)} min`);
  const quando = (iso) => (iso ? fmtData(iso) : '—');
  const ms = (v) => (v == null ? '—' : v >= 60000 ? `${Math.round(v / 60000)} min` : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v} ms`);
  const sim = (v) => (v ? '<span class="badge text-bg-success">ligada</span>' : '<span class="badge text-bg-secondary">desligada</span>');
  async function pintar() {
    let r; try { r = await api('/api/saude'); } catch (e) { if (viva()) $('#corpo').innerHTML = erro(e.message); return; }
    if (!viva()) return;
    const [c, rot] = cor[r.geral], s = r.servidor, d = r.dados, b = r.backup, i = r.integracoes;
    $('#corpo').innerHTML = `
      <div class="alert alert-${c} d-flex align-items-center gap-2"><i class="bi bi-heart-pulse fs-4"></i><div><b>${rot}</b>${r.alertas.length ? '' : ' · nenhum alerta agora.'}</div></div>
      ${r.alertas.length ? `<ul class="list-group mb-3">${r.alertas.map((a) => `<li class="list-group-item d-flex gap-2"><span class="badge text-bg-${a.nivel === 'vermelho' ? 'danger' : 'warning'}">${a.nivel === 'vermelho' ? 'urgente' : 'atenção'}</span><span>${esc(a.texto)}</span></li>`).join('')}</ul>` : ''}
      <div class="row g-3 mb-3">
        <div class="col-md-6 col-lg-3"><div class="panel p-3 h-100"><div class="small text-muted">Servidor</div><div><b>${dur(s.noAr)}</b> no ar</div><div class="small">Memória: ${s.memoriaMB} MB</div><div class="small">Maior travada (5 min): ${ms(s.picoAtrasoMs)}</div></div></div>
        <div class="col-md-6 col-lg-3"><div class="panel p-3 h-100"><div class="small text-muted">Licitações</div><div><b>${fmtNum(d.abertas)}</b> abertas · ${fmtNum(d.licitacoes)} na base</div><div class="small">Atualizada: ${quando(d.ultimaSync)}${d.sincronizando ? ' (atualizando agora…)' : ''}</div><div class="small">Itens indexados: ${d.itensIndexados}%${d.itensRodando ? ' (rodando)' : ''}${d.pausadoPorDisco ? ' · pausado por falta de disco' : ''}</div></div></div>
        <div class="col-md-6 col-lg-3"><div class="panel p-3 h-100"><div class="small text-muted">Disco</div><div>Livre: <b>${d.livreMB != null ? fmtNum(d.livreMB) + ' MB' : '—'}</b></div><div class="small">Banco: ${d.bancoMB != null ? fmtNum(d.bancoMB) + ' MB' : '—'}</div><div class="small">Documentos: ${fmtNum(b.documentosMB || 0)} MB</div></div></div>
        <div class="col-md-6 col-lg-3"><div class="panel p-3 h-100"><div class="small text-muted">Backup</div><div>Última cópia: <b>${esc(b.ultima || 'nenhuma')}</b></div><div class="small">${b.copias} cópia(s) guardada(s)</div>${b.erro ? `<div class="small text-danger">${esc(b.erro)}</div>` : ''}<div class="small text-muted mt-1">Fica no mesmo volume do Railway.</div></div></div>
      </div>
      <div class="panel p-3 mb-3"><b>Integrações</b>
        <div class="d-flex flex-wrap gap-3 mt-2 small"><span>E-mail ${sim(i.email)}</span><span>IA (Anthropic) ${sim(i.ia)}</span><span>Instagram/Facebook ${sim(i.instagramFacebook)}</span><span>TikTok ${sim(i.tiktok)}</span><span>ffmpeg (vídeos) ${sim(i.ffmpeg)}</span></div>
        <div class="small mt-2">Vídeo da live: ${r.video.rodando ? `<span class="spinner-border spinner-border-sm"></span> ${esc(r.video.etapa)}` : r.video.geradoEm ? `gerado em ${quando(r.video.geradoEm)}` : 'ainda não gerado'}${r.video.erro ? ` · <span class="text-danger">${esc(r.video.erro)}</span>` : ''}</div></div>
      <div class="panel p-3 mb-3"><b>Tarefas automáticas</b> <span class="small text-muted">(desde que o servidor ligou)</span>
        ${r.tarefas.length ? `<div class="table-responsive mt-2"><table class="table table-sm align-middle mb-0"><thead><tr><th>Tarefa</th><th>Última execução</th><th>Duração</th><th>Resultado</th><th class="text-end">Vezes</th></tr></thead><tbody>${r.tarefas.map((t) => `<tr><td>${esc(t.nome)}</td><td>${quando(t.ultimaExecucao)}</td><td>${t.rodando ? '<span class="spinner-border spinner-border-sm"></span>' : ms(t.duracaoMs)}</td><td>${t.rodando ? 'rodando' : t.ok === false ? `<span class="text-danger">falhou: ${esc(t.erro)}</span>` : t.ok ? '<span class="text-success">ok</span>' : '—'}</td><td class="text-end">${t.execucoes}${t.falhas ? ` <span class="text-danger">(${t.falhas} falha${t.falhas > 1 ? 's' : ''})</span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="small text-muted mt-2">Nenhuma tarefa rodou ainda desde que o servidor ligou.</div>'}</div>
      <div class="panel p-3"><div class="d-flex align-items-center"><b>Erros recentes</b><button class="btn btn-sm btn-ghost ms-auto" id="saudeLimpar" ${r.erros.length ? '' : 'disabled'}><i class="bi bi-trash"></i> Limpar</button></div>
        ${r.erros.length ? `<div class="table-responsive mt-2"><table class="table table-sm align-middle mb-0"><thead><tr><th>Quando</th><th>Origem</th><th>O que aconteceu</th></tr></thead><tbody>${r.erros.map((e) => `<tr><td class="text-nowrap">${quando(e.ultima || e.em)}</td><td class="text-nowrap">${esc(e.origem)}</td><td class="small">${esc(e.mensagem)}${e.vezes > 1 ? ` <span class="badge text-bg-secondary">${e.vezes}×</span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="small text-muted mt-2">Nenhum erro registrado.</div>'}</div>`;
    $('#saudeLimpar')?.addEventListener('click', async () => { if (!confirm('Limpar a lista de erros?')) return; try { await api('/api/saude/erros', { method: 'DELETE' }); } catch (e) { toast(e.message); } pintar(); });
    setTimeout(() => { if (viva() && location.hash.startsWith('#saude')) pintar(); }, 30000);
  }
  pintar();
}

/** Vídeo story das licitações abertas de hoje, para colocar numa live infinita (o servidor monta e renova todo dia) */
async function mktCartaoLive() {
  let box = $('#liveCard'); if (!box) return;
  const pintar = async () => {
    const s = await api('/api/marketing/video-live').catch(() => null); if (!s || !$('#liveCard')) return;
    const aberto = box.querySelector('details')?.open || s.rodando, i = s.info, url = `${location.origin}${s.url}`;
    box.innerHTML = `<details class="panel p-3 mb-3" ${aberto ? 'open' : ''}><summary class="fw-semibold" style="cursor:pointer"><i class="bi bi-broadcast"></i> Vídeo para live infinita <span class="small text-muted fw-normal">— opcional</span></summary>
      <p class="small text-muted mt-2 mb-2">Um story 9:16 com todas as licitações abertas hoje (Brasil, estados, setores e cidades), com transição e emenda no começo para repetir sem corte. O servidor renova todo dia.</p>
      <div class="d-flex flex-wrap align-items-center gap-2">
        <button class="btn btn-sm btn-primary" id="liveGerar" ${s.rodando ? 'disabled' : ''}><i class="bi bi-film"></i> ${i ? 'Gerar de novo agora' : 'Gerar o vídeo'}</button>
        ${i ? `<a class="btn btn-sm btn-outline-primary" href="${esc(s.url)}" download="licitacoes-abertas-story.mp4"><i class="bi bi-download"></i> Baixar (${fmtNum(i.duracaoS)} s, ${fmtNum(i.tamanhoMB)} MB)</a>
          <button class="btn btn-sm btn-ghost" id="liveCopiar"><i class="bi bi-link-45deg"></i> Copiar endereço fixo</button>` : ''}
        <span class="small text-muted" id="liveMsg">${s.rodando ? `<span class="spinner-border spinner-border-sm"></span> ${esc(s.etapa)}` : s.erro ? `<span class="text-danger">${esc(s.erro)}</span>` : i ? `Gerado em ${fmtData(i.geradoEm)}` : 'Leva de 10 a 20 minutos; pode fechar a página.'}</span></div></details>`;
    $('#liveGerar')?.addEventListener('click', async () => { try { await api('/api/marketing/video-live', { method: 'POST', body: {} }); } catch (e) { toast(e.message); } pintar(); });
    $('#liveCopiar')?.addEventListener('click', async (e) => { try { await navigator.clipboard.writeText(url); e.currentTarget.innerHTML = '<i class="bi bi-check2"></i> Copiado'; } catch { prompt('Endereço do vídeo:', url); } });
    if (s.rodando) setTimeout(() => { if (location.hash.startsWith('#marketing') && $('#liveCard')) pintar(); }, 5000);
  };
  pintar();
}

/** Piloto automático: liga/desliga, quantas publicações por dia, horário, destinos e o que saiu hoje */
const PIL_FORMATO = { feed: ['bi-image', 'Imagem'], story: ['bi-phone', 'Story'], reel: ['bi-camera-reels', 'Vídeo (Reels)'] };
const PIL_QUANTAS = { leve: ['2 por dia', 'uma imagem e um story'], normal: ['4 por dia', 'imagem, story, vídeo (Reels) e uma dica'], intenso: ['6 por dia', 'imagens, stories, dicas e vídeo'] };
function pilStatus(s) {
  if (s.ok) { const links = [s.resultado?.instagram?.link && ['Instagram', s.resultado.instagram.link], s.resultado?.facebook?.link && ['Facebook', s.resultado.facebook.link]].filter(Boolean); return `<span class="chip chip-green"><i class="bi bi-check2-circle"></i> Publicado ${esc(String(s.em || '').slice(11, 16))}</span>${links.map(([n, u]) => ` <a class="small" target="_blank" rel="noopener" href="${esc(u)}">${n}</a>`).join('')}`; }
  if (s.perdido) return '<span class="chip">Não saiu (passou do horário)</span>';
  if (s.erro) return (s.tentativas || 0) >= 3 ? `<span class="chip chip-red" title="${esc(s.erro)}"><i class="bi bi-x-circle"></i> Falhou</span> <span class="small text-muted">${esc(s.erro)}</span>` : `<span class="chip chip-amber" title="${esc(s.erro)}">Tentando de novo</span> <span class="small text-muted">${esc(s.erro)}</span>`;
  return '<span class="chip">Aguardando o horário</span>';
}
async function pgPiloto() {
  const viva = paginaViva();
  const pintar = async () => {
    let r; try { r = await api('/api/marketing/piloto'); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
    if (!viva()) return;
    const c = r.config;
    $('#corpo').innerHTML = `<form class="panel p-3 mb-3" id="fPil">
      <div class="d-flex flex-wrap align-items-center gap-3">
        <div class="form-check form-switch fs-5 mb-0"><input class="form-check-input" type="checkbox" id="pAtivo" name="ativo" ${c.ativo ? 'checked' : ''}><label class="form-check-label fw-semibold" for="pAtivo">Postar sozinho todos os dias</label></div>
        <span class="chip ${c.ativo ? 'chip-green' : ''}">${c.ativo ? 'Ligado' : 'Desligado'}</span></div>
      <p class="small text-muted mt-2 mb-3">O servidor cria e publica sozinho imagens, stories e vídeos (Reels) com as licitações abertas de verdade e dicas sobre licitações, cada um num modelo e cor diferentes. Só usa dados reais e o telefone (48) 3519-0231. Não precisa deixar o navegador aberto.</p>
      ${r.metaOk ? '' : '<div class="alert alert-warning py-2 small">O Instagram/Facebook ainda não está ligado neste servidor (falta o META_TOKEN no Railway). Dá para ajustar tudo daqui, mas só posta depois de ligar.</div>'}
      <div class="small fw-semibold mb-1">Quantas publicações por dia</div>
      <div class="pil-opcoes mb-3">${Object.entries(r.intensidades).map(([k]) => `<label class="pil-opcao ${k === c.intensidade ? 'ativo' : ''}"><input type="radio" name="intensidade" value="${k}" ${k === c.intensidade ? 'checked' : ''}><b>${PIL_QUANTAS[k][0]}</b><small>${PIL_QUANTAS[k][1]}</small></label>`).join('')}</div>
      <div class="row g-3 align-items-end">
        <div class="col-6 col-md-2"><label class="small text-muted">A partir das</label><input class="form-control form-control-sm" type="time" name="inicio" value="${esc(c.inicio)}" required></div>
        <div class="col-6 col-md-2"><label class="small text-muted">Até as</label><input class="form-control form-control-sm" type="time" name="fim" value="${esc(c.fim)}" required></div>
        <div class="col-12 col-md-8"><label class="small text-muted d-block">Onde publicar</label><div class="d-flex flex-wrap gap-3 pt-1">
          <div class="form-check"><input class="form-check-input" type="checkbox" id="pIg" name="instagram" ${c.instagram ? 'checked' : ''}><label class="form-check-label" for="pIg"><i class="bi bi-instagram"></i> Instagram</label></div>
          <div class="form-check"><input class="form-check-input" type="checkbox" id="pFb" name="facebook" ${c.facebook ? 'checked' : ''}><label class="form-check-label" for="pFb"><i class="bi bi-facebook"></i> Facebook</label></div>
          <div class="form-check"><input class="form-check-input" type="checkbox" id="pTt" name="tiktok" ${c.tiktok ? 'checked' : ''}><label class="form-check-label" for="pTt"><i class="bi bi-tiktok"></i> TikTok <span class="text-muted small">(só imagens)</span></label></div>
          <div class="form-check"><input class="form-check-input" type="checkbox" id="pUt" name="diasUteis" ${c.diasUteis ? 'checked' : ''}><label class="form-check-label" for="pUt">Só de segunda a sexta</label></div></div></div>
      </div>
      <div class="d-flex flex-wrap gap-2 mt-3"><button class="btn btn-sm btn-primary"><i class="bi bi-check2"></i> Salvar</button></div></form>
    <div class="panel p-3 mb-3"><div class="d-flex flex-wrap align-items-center gap-2 mb-2"><b>Hoje</b><span class="small text-muted">${r.hoje.length} publicações planejadas</span>
        <button class="btn btn-sm btn-ghost ms-auto" id="pAgora"><i class="bi bi-send"></i> Postar a próxima agora</button></div>
      <div id="pConfirma"></div>
      ${r.hoje.map((s) => `<div class="pil-linha"><div class="pil-hora">${esc(s.hora)}</div><div class="flex-grow-1"><div><i class="bi ${PIL_FORMATO[s.formato][0]}"></i> <b>${PIL_FORMATO[s.formato][1]}</b> <span class="text-muted">· ${esc(s.rotulo)}</span></div>
        <div class="small">${pilStatus(s)}</div>${s.titulo ? `<div class="small text-muted">${esc(s.titulo)}</div>` : ''}<div id="pPrevia${s.i}"></div></div>
        <button class="btn btn-sm btn-ghost" data-previa="${s.i}" title="Ver como vai ficar"><i class="bi bi-eye"></i> Prévia</button></div>`).join('')}
      <div class="small text-muted mt-2"><b>Amanhã:</b> ${r.amanha.map((s) => `${esc(s.hora)} ${PIL_FORMATO[s.formato][1].toLowerCase()}`).join(' · ')}</div></div>
    <div id="liveCard"></div>`;
    const f = $('#fPil'), dados = () => { const d = Object.fromEntries(new FormData(f)); for (const k of ['ativo', 'instagram', 'facebook', 'tiktok', 'diasUteis']) d[k] = !!f.elements[k].checked; return d; };
    const salvar = async (aviso) => { try { const x = await api('/api/marketing/piloto', { method: 'PUT', body: dados() }); toast(aviso ? (x.config.ativo ? 'Piloto automático ligado' : 'Piloto automático desligado') : 'Salvo'); } catch (er) { toast(er.message); } pintar(); };
    f.addEventListener('submit', (ev) => { ev.preventDefault(); salvar(false); });
    $('#pAtivo').addEventListener('change', () => salvar(true));
    f.querySelectorAll('.pil-opcao input').forEach((i) => i.addEventListener('change', () => f.querySelectorAll('.pil-opcao').forEach((l) => l.classList.toggle('ativo', l.querySelector('input').checked))));
    $('#pAgora').addEventListener('click', () => {
      $('#pConfirma').innerHTML = `<div class="alert alert-warning py-2 small">Publicar <b>agora</b>, nas redes marcadas, a próxima publicação que ainda não saiu hoje? Um vídeo pode levar alguns minutos.<button type="button" class="btn btn-sm btn-primary ms-2" id="pSim">Sim, publicar</button> <button type="button" class="btn btn-sm btn-ghost" id="pNao">Cancelar</button></div>`;
      $('#pNao').onclick = () => { $('#pConfirma').innerHTML = ''; };
      $('#pSim').onclick = async () => { $('#pConfirma').innerHTML = loading(40); try { const x = await api('/api/marketing/piloto/agora', { method: 'POST', body: {} }); toast(x.feito ? `Publicado: ${x.titulo}` : (x.erro || 'Nada pendente para publicar agora')); } catch (er) { toast(er.message); } pintar(); };
    });
    f.closest('#corpo').querySelectorAll('[data-previa]').forEach((b) => b.addEventListener('click', async () => {
      const alvo = $(`#pPrevia${b.dataset.previa}`); if (alvo.innerHTML) { alvo.innerHTML = ''; return; }
      alvo.innerHTML = loading(40);
      try { const resp = await fetch(`/api/marketing/piloto/previa/${b.dataset.previa}.jpg`, { headers: { Accept: 'image/jpeg' } }); if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).erro || 'Não consegui montar a prévia'); const url = URL.createObjectURL(await resp.blob()); alvo.innerHTML = `<img src="${url}" class="pil-previa" alt="Prévia"><div class="small text-muted mt-1" style="white-space:pre-line">${esc(decodeURIComponent(resp.headers.get('X-Legenda') || ''))}</div>`; }
      catch (er) { alvo.innerHTML = erro(er.message); }
    }));
    mktCartaoLive();
  };
  await pintar();
}

async function pgMarketing(params) {
  view.innerHTML = `${cabecalho('Marketing', 'O piloto automático publica sozinho. Aqui você também cria peças à mão e planeja campanhas.')}<div id="abas"></div><div id="corpo">${loading(300)}</div>`;
  if (!USUARIO?.admin) { $('#corpo').innerHTML = erro('Área restrita ao administrador.'); return; }
  const aba = params.aba === 'campanhas' ? 'campanhas' : (params.aba === 'peca' || params.campanha || params.modelo || params.id) ? 'peca' : 'piloto';
  $('#abas').innerHTML = mktAbas(aba);
  if (aba === 'piloto') return pgPiloto();
  if (aba === 'campanhas') return pgCampanhas(params);
  const viva = paginaViva();
  let ramos, camp = null; try { ramos = await api('/api/marketing/ramos'); if (params.campanha) camp = await api(`/api/marketing/campanhas/${encodeURIComponent(params.campanha)}`); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  const salvo = mktSalvo();
  // abrindo um post de campanha: usa o que a campanha definiu
  const post = camp?.posts?.[Number(params.post)];
  if (camp && post) Object.assign(salvo, { modelo: post.modelo, formato: post.formato, tema: camp.config.tema, ramo: camp.config.ramo, q: camp.config.q, uf: camp.config.uf, marca: camp.config.marca || salvo.marca, contato: camp.config.contato || salvo.contato });
  if (post?.licId) params.id = post.licId;
  const o = { modelo: (post && post.modelo) || params.modelo || salvo.modelo || 'semana', formato: salvo.formato || 'feed', tema: salvo.tema || 'verde', ramo: salvo.ramo ?? '', q: salvo.q || '', uf: salvo.uf ?? (USUARIO.empresa?.cidade ? '' : ''),
    dias: salvo.dias || 7, densidade: salvo.densidade || 'normal', marca: salvo.marca || USUARIO.empresa?.razao || '', contato: (salvo.contato && String(salvo.contato).replace(/\D/g, '') !== String(USUARIO.empresa?.telefone || '').replace(/\D/g, '')) ? salvo.contato : MKT_CONTATO_PADRAO, titulo: '',
    chamadas: salvo.chamadas || {}, setorTitulo: salvo.setorTitulo || '', corPainel: salvo.corPainel || ((salvo.estilo || 'limpo') === 'limpo' ? 'limpoClaro' : 'ouro'), estilo: salvo.estilo || 'limpo', cidade: salvo.cidade || '', cab1: salvo.cab1, cab2: salvo.cab2, selo: salvo.selo || '', botao: salvo.botao || '', rodape: salvo.rodape, dados: null, lic: null, licId: params.id || '' };
  $('#corpo').innerHTML = `<div class="row g-4">
    <div class="col-lg-5"><form class="panel p-3" id="fMkt">
      <div class="small fw-semibold mb-1">Setor <span class="text-muted fw-normal">— toque e a arte mostra as cidades e valores abertos</span></div>
      <div class="d-flex flex-wrap gap-1 mb-3" id="mktSetores">${MKT_SETORES.map((x, i) => `<button type="button" class="btn btn-sm ${o.setorTitulo === x.titulo ? 'btn-primary' : 'btn-ghost'}" data-setor="${i}">${esc(x.n)}</button>`).join('')}</div>
      <div data-so="painel"><div class="small fw-semibold mb-1">Estilo da lista</div>
      <div class="btn-group btn-group-sm mb-3 w-100" id="mktEstilos">${[['limpo', 'Limpo'], ['cartoes', 'Cartões'], ['destaque', 'Destaque'], ['ranking', 'Ranking']].map(([k, t]) => `<button type="button" class="btn ${k === (o.estilo || 'limpo') ? 'btn-primary' : 'btn-ghost'}" data-estilo="${k}">${t}</button>`).join('')}</div>
      <details class="mkt-adv mb-3"><summary>Cor do painel</summary>
      <div class="d-flex flex-wrap gap-2 mt-2" id="mktCores">${mktBolinhasCor(o)}</div></details></div>
      <details class="mkt-adv mb-3"><summary>Modelo: <b id="mktModeloNome">${esc((MKT_MODELOS[o.modelo] || [])[1] || '')}</b></summary>
      <div class="mkt-modelos mt-2">${Object.entries(MKT_MODELOS).map(([k, [i, t, d]]) => `<button type="button" class="mkt-modelo ${k === o.modelo ? 'ativo' : ''}" data-modelo="${k}"><i class="bi ${i}"></i><b>${t}</b><small>${d}</small></button>`).join('')}</div></details>
      <div class="row g-2">
        <div class="col-7" data-so="semana fechando numeros destaque pergunta painel"><label class="form-label small mb-1">Ramo</label><select class="form-select form-select-sm" name="ramo"><option value="">Todos os ramos</option>${ramos.map((r) => `<option value="${r.id}" ${String(r.id) === String(o.ramo) ? 'selected' : ''}>${esc(r.rotulo)}</option>`).join('')}</select></div>
        <div class="col-5" data-so="semana fechando numeros destaque pergunta painel"><label class="form-label small mb-1">Estado</label><select class="form-select form-select-sm" name="uf"><option value="">Brasil todo</option>${META.ufs.map((u) => `<option ${u === o.uf ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
        <div class="col-12" data-so="semana fechando numeros destaque pergunta painel"><label class="form-label small mb-1">Cidade <span class="text-muted fw-normal">(opcional)</span></label><input class="form-control form-control-sm" name="cidade" list="mktCidades" autocomplete="off" maxlength="60" value="${esc(o.cidade || '')}" placeholder="Digite a cidade (ex.: Curitiba) ou deixe vazio"><datalist id="mktCidades"></datalist></div>
        <div class="col-12" data-so="semana fechando numeros destaque pergunta painel"><input class="form-control form-control-sm" name="q" value="${esc(o.q)}" placeholder="…ou palavras próprias (ex.: transporte escolar). Vazio = usa o ramo"></div>
        <div class="col-12" data-so="destaque"><label class="form-label small mb-1">Licitação em destaque</label><select class="form-select form-select-sm" name="licId"></select></div>
        <div class="col-6" data-so="fechando semana"><label class="form-label small mb-1">"Fecham em"</label><select class="form-select form-select-sm" name="dias">${[3, 7, 15].map((d) => `<option value="${d}" ${Number(o.dias) === d ? 'selected' : ''}>${d} dias</option>`).join('')}</select></div>
        <div class="col-6" data-so="fechando semana"><label class="form-label small mb-1">Licitações na peça</label><select class="form-select form-select-sm" name="densidade">${[["normal", "Poucas, bem grandes"], ["compacto", "Mais (cartões menores)"], ["lista", "Máximo (lista)"]].map(([k, t]) => `<option value="${k}" ${k === o.densidade ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        <div class="col-6"><label class="form-label small mb-1">Formato</label><select class="form-select form-select-sm" name="formato">${Object.entries(MKT_FORMATOS).map(([k, f]) => `<option value="${k}" ${k === o.formato ? 'selected' : ''}>${f[2]}</option>`).join('')}</select></div>
        <div class="col-12"><details class="mkt-adv"><summary>Ajustes avançados <span class="small text-muted fw-normal">cores, foto, textos, marca e contato</span></summary><div class="row g-2 mt-1">
        <div class="col-12" data-so="semana destaque fechando numeros reajuste pergunta passos tudo risco"><label class="form-label small mb-1">Cores</label><div class="d-flex flex-wrap gap-2">${Object.entries(MKT_TEMAS).map(([k, t]) => `<button type="button" class="mkt-tema ${k === o.tema ? 'ativo' : ''}" data-tema="${k}" style="background:linear-gradient(135deg,${t.fundo[0]},${t.fundo[1]})" title="${k}"><span style="background:${t.destaque}"></span></button>`).join('')}</div></div>
        <div class="col-12"><label class="form-label small mb-1">Foto dos seus produtos / obras (opcional)</label>
          <div class="d-flex flex-wrap gap-2 align-items-center"><select class="form-select form-select-sm" id="mktFotoSetor" style="max-width:220px" title="Foto do setor"></select><label class="btn btn-sm btn-ghost mb-0"><i class="bi bi-image"></i> Adicionar foto de um setor<input type="file" accept="image/*" id="mktFotoArq" hidden></label>
            <label class="small ms-2"><input type="checkbox" class="form-check-input me-1" id="mktUsarLogo" checked>logo GovImport</label>
            <span id="mktFotoInfo" class="small text-muted"></span></div>
          <div class="form-text">Guarde uma foto para cada setor (obras, saúde, alimentação…): ao trocar a busca, a peça já usa a foto certa. Sem foto, a peça usa uma ilustração do produto/serviço (obra, saúde, alimentação, veículos…). Use fotos suas ou com direito de uso.</div></div>
        <div class="col-12"><label class="form-label small mb-1">Etiqueta do topo (opcional)</label><input class="form-control form-control-sm" name="titulo" maxlength="34" placeholder="padrão do modelo"></div>
        <div class="col-12"><label class="form-label small mb-1">Chamada</label><input class="form-control form-control-sm" name="chamada" maxlength="90" value=""></div>
        <div class="col-6" data-so="painel"><label class="form-label small mb-1">Cabeçalho — linha 1</label><input class="form-control form-control-sm" name="cab1" maxlength="30" value="${esc(o.cab1 ?? 'Especialistas em')}"></div>
        <div class="col-6" data-so="painel"><label class="form-label small mb-1">Cabeçalho — linha 2</label><input class="form-control form-control-sm" name="cab2" maxlength="30" value="${esc(o.cab2 ?? 'licitações públicas')}"></div>
        <div class="col-12" data-so="painel"><label class="form-label small mb-1">Selo do título</label><input class="form-control form-control-sm" name="selo" maxlength="26" value="${esc(o.selo || 'NOVAS LICITAÇÕES')}"></div>
        <div class="col-12" data-so="painel"><label class="form-label small mb-1">Botão (parte de baixo)</label><input class="form-control form-control-sm" name="botao" maxlength="46" value="${esc(o.botao || '')}" placeholder="vazio = Fale no WhatsApp: seu número"></div>
        <div class="col-12" data-so="painel"><label class="form-label small mb-1">Rodapé</label><input class="form-control form-control-sm" name="rodape" maxlength="80" value="${esc(o.rodape ?? 'Suporte especializado em licitações públicas')}"></div>
        <div class="col-7"><label class="form-label small mb-1">Sua marca</label><input class="form-control form-control-sm" name="marca" maxlength="40" value="${esc(o.marca)}" placeholder="Nome da empresa"></div>
        <div class="col-5"><label class="form-label small mb-1">Contato</label><input class="form-control form-control-sm" name="contato" maxlength="40" value="${esc(o.contato)}" placeholder="WhatsApp ou @instagram"></div>
      </div></details></div>
      </div></form></div>
    <div class="col-lg-7">${camp && post ? `<div class="alert alert-info py-2 small mb-2"><i class="bi bi-calendar-week"></i> Post de <b>${mktData(post.dia)}</b> da campanha <a href="#marketing?aba=campanhas&c=${camp.id}">${esc(camp.nome)}</a> · ${post.tipo === 'video' ? 'vídeo' : 'imagem'}</div>` : ''}<div class="mkt-palco"><canvas id="cvMkt"></canvas></div>
      <div class="d-flex flex-wrap gap-2 mt-3 align-items-center"><button class="btn btn-primary" id="mktBaixar"><i class="bi bi-download"></i> Baixar imagem</button>
        <button class="btn btn-primary" id="mktVideo"><i class="bi bi-camera-reels"></i> Baixar vídeo</button>
        ${navigator.canShare ? '<button class="btn btn-success" id="mktShare"><i class="bi bi-share"></i> Compartilhar</button>' : ''}
        <span class="small text-muted" id="mktInfo"></span></div>
      <div class="d-flex flex-wrap gap-2 mt-2 align-items-center"><span class="small text-muted">Postar agora:</span>
        <button class="btn btn-sm btn-ghost" id="mktPostIg"><i class="bi bi-instagram"></i> Instagram</button>
        <button class="btn btn-sm btn-ghost" id="mktPostFb"><i class="bi bi-facebook"></i> Facebook</button>
        <button class="btn btn-sm btn-ghost" id="mktPostTt"><i class="bi bi-tiktok"></i> TikTok</button>
        <button class="btn btn-sm btn-ghost ms-auto" id="mktPlay"><i class="bi bi-play-circle"></i> Ver animação</button></div>
      <div class="small text-muted mt-1">Vídeo de ~8 a 10 s, sem música: no Instagram/WhatsApp você pode pôr a música do próprio app. Deixe esta aba aberta enquanto grava.</div>
      <div class="small fw-semibold mt-3 mb-1">Legenda</div><textarea class="form-control form-control-sm" rows="9" id="mktLegenda"></textarea>
      <button class="btn btn-sm btn-ghost mt-2" id="mktCopiar"><i class="bi bi-clipboard"></i> Copiar legenda</button></div>
  </div>`;
  const f = $('#fMkt'), cv = $('#cvMkt');
  $('#mktUsarLogo').checked = o.logo !== false;
  $('#mktUsarLogo').addEventListener('change', (e) => { o.logo = e.target.checked; desenhar(); });
  const fotoUi = () => {
    const l = mktFotosLer(), auto = mktFotoDoSetor({ ...o, fotoSetor: '' });
    $('#mktFotoSetor').innerHTML = `<option value="">Automática${auto ? ` (${esc(auto.nome)})` : ''}</option>${l.map((x) => `<option value="${esc(x.nome)}" ${o.fotoSetor === x.nome ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}<option value="__nenhuma" ${o.fotoSetor === '__nenhuma' ? 'selected' : ''}>Sem foto (ilustração)</option>`;
    const atual = mktFotoDoSetor(o);
    $('#mktFotoInfo').innerHTML = atual ? `<a href="#" id="mktTirarFoto">apagar "${esc(atual.nome)}"</a>` : '';
    $('#mktTirarFoto')?.addEventListener('click', async (e) => { e.preventDefault(); mktFotosGravar(mktFotosLer().filter((x) => x.nome !== atual.nome)); if (o.fotoSetor === atual.nome) o.fotoSetor = ''; await aplicarFoto(); fotoUi(); desenhar(); });
  };
  // carrega no desenho a foto do setor escolhida (ou a única foto antiga, se não houver biblioteca)
  const aplicarFoto = async () => {
    const f1 = mktFotoDoSetor(o);
    if (f1) await mktCarregarFoto(f1.dado); else if (o.fotoSetor === '__nenhuma') await mktCarregarFoto(null); else await mktCarregarFoto(mktFosAntiga());
    o.usarFoto = o.fotoSetor !== '__nenhuma';
  };
  const mktFosAntiga = () => (mktFotosLer().length ? '' : mktFotoSalva());
  $('#mktFotoSetor').addEventListener('change', async (e) => { o.fotoSetor = e.target.value; await aplicarFoto(); fotoUi(); desenhar(); });
  $('#mktFotoArq').addEventListener('change', async (e) => {
    const arq = e.target.files?.[0]; if (!arq) return;
    const nome = (prompt('Para qual setor é esta foto? (ex.: Pavimentação asfáltica, Material hospitalar)', o.dados?.rotulo || o.q || '') || '').trim().slice(0, 60);
    if (!nome) { e.target.value = ''; return; }
    // reduz para 1080 px de largura (JPEG) antes de guardar
    const url = URL.createObjectURL(arq); const im = await mktCarregarFoto(url); URL.revokeObjectURL(url);
    if (!im) { toast('Não consegui abrir essa imagem.'); return; }
    const c2 = document.createElement('canvas'), k = Math.min(1, 1080 / im.width); c2.width = Math.round(im.width * k); c2.height = Math.round(im.height * k);
    c2.getContext('2d').drawImage(im, 0, 0, c2.width, c2.height);
    const dado = c2.toDataURL('image/jpeg', 0.8);
    const l = mktFotosLer().filter((x) => mktSemAc(x.nome) !== mktSemAc(nome)); l.push({ nome, dado });
    if (!mktFotosGravar(l) && !(l.length > 1 && mktFotosGravar(l.slice(1)))) toast('Foto usada agora, mas não coube para guardar neste navegador: apague alguma foto antiga.');
    o.fotoSetor = nome; await aplicarFoto(); fotoUi(); desenhar(); e.target.value = '';
  });
  // cada modelo tem a sua chamada padrão; o que o usuário escrever fica guardado só para aquele modelo
  const acertarChamada = () => { o.chamada = o.chamadas[o.modelo] || MKT_CHAMADA[o.modelo]; f.chamada.value = o.chamada; f.chamada.placeholder = MKT_CHAMADA[o.modelo]; };
  acertarChamada();
  const mostrarCampos = () => { const nm = $('#mktModeloNome'); if (nm) nm.textContent = (MKT_MODELOS[o.modelo] || [])[1] || ''; f.querySelectorAll('[data-so]').forEach((el) => el.classList.toggle('d-none', !el.dataset.so.split(' ').includes(o.modelo) || (o.modelo === 'destaque' && el.querySelector('[name="dias"]')))) };
  const desenhar = () => { mktDesenhar(cv, o); $('#mktLegenda').value = mktLegenda(o); };
  const salvar = () => { try { localStorage.setItem('mkt', JSON.stringify({ modelo: o.modelo, formato: o.formato, tema: o.tema, ramo: o.ramo, q: o.q, uf: o.uf, dias: o.dias, densidade: o.densidade, marca: o.marca, contato: o.contato, chamadas: o.chamadas, setorTitulo: o.setorTitulo, cidade: o.cidade || '', corPainel: o.corPainel, estilo: o.estilo, cab1: o.cab1, cab2: o.cab2, selo: o.selo, botao: o.botao, rodape: o.rodape })); } catch { /* sem armazenamento */ } };
  let pedido = 0;
  const buscar = async () => {
    const n = ++pedido; $('#mktInfo').innerHTML = '<span class="spinner-border spinner-border-sm"></span> Contando as licitações…';
    try {
      o.dados = await api('/api/marketing/dados?' + new URLSearchParams({ ramo: o.ramo, q: o.q, uf: o.uf, cidade: o.cidade || '', dias: o.dias, ...(o.modelo === 'painel' ? { painel: '1' } : {}) }));
      if (n !== pedido) return;
      const sel = f.licId, lista = [...(o.dados.exemplos || []), ...(o.dados.fechando || [])].filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i);
      if (o.licId && !lista.some((x) => x.id === o.licId)) { try { lista.unshift(await api(`/api/marketing/licitacao?id=${encodeURIComponent(o.licId)}`)); } catch { /* fora da base */ } }
      sel.innerHTML = lista.map((x) => `<option value="${esc(x.id)}" ${x.id === o.licId ? 'selected' : ''}>${esc(mktCurto(x.objeto, 70))} — ${esc(mktCidade(x))}${x.valor ? ` · ${mktValor(x.valor)}` : ''}</option>`).join('') || '<option value="">Nenhuma licitação com esse filtro</option>';
      o.lic = lista.find((x) => x.id === (o.licId || sel.value)) || lista[0] || null;
      $('#mktInfo').textContent = `${fmtNum(o.dados.total)} licitações abertas encontradas`;
    } catch (e) { $('#mktInfo').textContent = e.message; }
    await aplicarFoto(); fotoUi(); desenhar();
  };
  f.addEventListener('click', (e) => {
    const sb = e.target.closest('[data-setor]');
    if (sb) {
      const x = MKT_SETORES[Number(sb.dataset.setor)], rm = x.ramo ? ramos.find((r) => r.rotulo === x.ramo) : null;
      o.setorTitulo = x.titulo; o.q = x.q || ''; o.ramo = rm ? String(rm.id) : ''; f.q.value = o.q; f.ramo.value = o.ramo; o.fotoSetor = '';
      if (o.modelo !== 'painel') { o.modelo = 'painel'; f.querySelectorAll('[data-modelo]').forEach((b) => b.classList.toggle('ativo', b.dataset.modelo === 'painel')); mostrarCampos(); acertarChamada(); }
      f.querySelectorAll('[data-setor]').forEach((b) => { b.classList.toggle('btn-primary', b === sb); b.classList.toggle('btn-ghost', b !== sb); });
      salvar(); buscar(); return;
    }
    const m = e.target.closest('[data-modelo]'), t = e.target.closest('[data-tema]');
    if (m) { const eraPainel = o.modelo === 'painel'; o.modelo = m.dataset.modelo; f.querySelectorAll('[data-modelo]').forEach((b) => b.classList.toggle('ativo', b === m)); mostrarCampos(); acertarChamada(); salvar(); if (eraPainel !== (o.modelo === 'painel')) buscar(); else desenhar(); }
    const cr = e.target.closest('[data-cor]');
    const es = e.target.closest('[data-estilo]'); if (es) { o.estilo = es.dataset.estilo; if ((o.estilo === 'limpo') !== String(o.corPainel).startsWith('limpo')) { o.corPainel = o.estilo === 'limpo' ? 'limpoClaro' : 'ouro'; $('#mktCores').innerHTML = mktBolinhasCor(o); } f.querySelectorAll('[data-estilo]').forEach((b) => { b.classList.toggle('btn-primary', b === es); b.classList.toggle('btn-ghost', b !== es); }); salvar(); desenhar(); return; }
    if (cr) { o.corPainel = cr.dataset.cor; f.querySelectorAll('[data-cor]').forEach((b) => b.classList.toggle('ativo', b === cr)); salvar(); desenhar(); return; }
    if (t) { o.tema = t.dataset.tema; f.querySelectorAll('[data-tema]').forEach((b) => b.classList.toggle('ativo', b === t)); salvar(); desenhar(); }
  });
  let tq;
  f.addEventListener('input', (e) => {
    const k = e.target.name; if (!k) return;
    o[k] = e.target.value;
    if (k === 'chamada') { if (o.chamada.trim() && o.chamada !== MKT_CHAMADA[o.modelo]) o.chamadas[o.modelo] = o.chamada; else { delete o.chamadas[o.modelo]; o.chamada = MKT_CHAMADA[o.modelo]; } }
    if (['ramo', 'q'].includes(k)) { o.setorTitulo = ''; f.querySelectorAll('[data-setor]').forEach((b) => { b.classList.remove('btn-primary'); b.classList.add('btn-ghost'); }); }
    if (k === 'licId') { o.lic = [...(o.dados?.exemplos || []), ...(o.dados?.fechando || [])].find((x) => x.id === o.licId) || o.lic; desenhar(); return; }
    salvar();
    if (k === 'cidade') { clearTimeout(tq); tq = setTimeout(async () => { try { const l = await api('/api/marketing/cidades?' + new URLSearchParams({ uf: o.uf, q: o.cidade })); const dl = $('#mktCidades'); if (dl) dl.innerHTML = l.map((c) => `<option value="${esc(c.municipio)}">${esc(c.uf)} · ${c.n} licitações</option>`).join(''); } catch { /* sem sugestões */ } buscar(); }, 500); return; }
    if (['ramo', 'uf', 'dias'].includes(k)) buscar(); else if (k === 'q') { clearTimeout(tq); tq = setTimeout(buscar, 500); } else desenhar();
  });
  const arquivo = () => new Promise((ok) => cv.toBlob((b) => ok(new File([b], `criativo-${o.modelo}-${o.formato}.png`, { type: 'image/png' })), 'image/png'));
  $('#mktBaixar').addEventListener('click', async () => { const a = document.createElement('a'); a.href = URL.createObjectURL(await arquivo()); a.download = `criativo-${o.modelo}-${o.formato}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); });
  let ocupado = false;
  const animar = async (gravar) => {
    if (ocupado) return; ocupado = true;
    const bt = gravar ? $('#mktVideo') : $('#mktPlay'), txt = bt.innerHTML;
    try {
      const file = await mktAnimar(cv, o, { gravar, aoProgredir: (p) => { bt.innerHTML = `<span class="spinner-border spinner-border-sm"></span> ${gravar ? 'Gravando' : 'Tocando'} ${Math.round(p * 100)}%`; } });
      if (file) {
        if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) navigator.share({ files: [file], text: $('#mktLegenda').value }).catch(() => mktBaixarArquivo(file));
        else mktBaixarArquivo(file);
        toast(file.name.endsWith('.webm') ? 'Vídeo salvo em WebM (este navegador não grava MP4). O WhatsApp aceita; para o Instagram, prefira o Chrome atualizado ou o Safari.' : 'Vídeo MP4 salvo');
      }
    } catch (e) { toast(e.message); } finally { bt.innerHTML = txt; ocupado = false; desenhar(); }
  };
  $('#mktVideo').addEventListener('click', () => animar(true));
  $('#mktPlay').addEventListener('click', () => animar(false));
  // Postar direto: confirmação na própria página (sem caixa do navegador, que alguns navegadores/automações bloqueiam) e resultado sempre visível
  const caixaPost = document.createElement('div'); caixaPost.id = 'mktPostRes'; caixaPost.className = 'w-100 d-none'; $('#mktInfo').parentElement.appendChild(caixaPost);
  const aviso = (cls, html) => { caixaPost.className = `alert alert-${cls} small py-2 mb-0 mt-2 w-100`; caixaPost.innerHTML = html; caixaPost.scrollIntoView({ block: 'nearest' }); };
  const postar = async (ig, fb, tt) => {
    const bt = [$('#mktPostIg'), $('#mktPostFb'), $('#mktPostTt')]; bt.forEach((b) => { b.disabled = true; });
    aviso('info', '<span class="spinner-border spinner-border-sm"></span> Publicando… (pode levar alguns segundos)');
    try {
      mktDesenhar(cv, o); const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.92));
      const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 90000);
      const r = await fetch(`/api/marketing/postar?formato=${o.formato === 'story' || o.formato === 'tiktok' ? 'story' : 'feed'}&instagram=${ig ? 1 : 0}&facebook=${fb ? 1 : 0}&tiktok=${tt ? 1 : 0}`, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'image/jpeg', 'X-Radar-Upload': '1', 'X-Legenda': encodeURIComponent($('#mktLegenda')?.value || '') }, body: blob }).finally(() => clearTimeout(to));
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.erro || j.error || j.message || `Não foi possível publicar (erro ${r.status})`);
      aviso('success', `<i class="bi bi-check-circle"></i> <b>Publicado!</b> ${[j.instagram && (j.instagram.link ? `<a href="${esc(j.instagram.link)}" target="_blank" rel="noopener">Ver no Instagram</a>` : 'Instagram (story publicado)'), j.facebook?.link && `<a href="${esc(j.facebook.link)}" target="_blank" rel="noopener">Ver no Facebook</a>`, j.facebookAviso && esc(j.facebookAviso), j.tiktok && (j.tiktok.publicado ? 'TikTok (publicado)' : 'TikTok (enviado, processando)') + (j.tiktok.aviso ? ` — ${esc(j.tiktok.aviso)}` : ''), j.tiktokErro && `<span class="text-danger">TikTok não saiu: ${esc(j.tiktokErro)}</span>`].filter(Boolean).join(' · ')}`);
    } catch (e) { aviso('danger', `<i class="bi bi-x-circle"></i> <b>Não publicou:</b> ${esc(e.name === 'AbortError' ? 'demorou demais; confira no Instagram se saiu antes de tentar de novo' : e.message)}`); } finally { bt.forEach((b) => { b.disabled = false; }); }
  };
  const pedir = (ig, fb, tt) => { const nome = tt ? 'o TikTok' : ig && fb ? 'Instagram e Facebook' : ig ? 'o Instagram' : 'o Facebook'; aviso('warning', `Publicar esta imagem agora em <b>${nome}</b>? <button type="button" class="btn btn-sm btn-primary ms-2" id="mktPostSim">Sim, publicar</button> <button type="button" class="btn btn-sm btn-ghost" id="mktPostNao">Cancelar</button>`); $('#mktPostSim').addEventListener('click', () => postar(ig, fb, tt)); $('#mktPostNao').addEventListener('click', () => { caixaPost.className = 'd-none'; }); };
  $('#mktPostIg').addEventListener('click', () => pedir(true, false, false));
  $('#mktPostFb').addEventListener('click', () => pedir(false, true, false));
  $('#mktPostTt').addEventListener('click', async () => {
    const st = await api('/api/tiktok/estado').catch(() => null);
    if (!st?.configurado) { aviso('warning', `O TikTok ainda não está ligado: crie o app em <b>developers.tiktok.com</b> (produto <i>Content Posting API</i>) e ponha <code>TIKTOK_CLIENT_KEY</code> e <code>TIKTOK_CLIENT_SECRET</code> no Railway. Endereço de retorno (redirect): <code>${esc(st?.retorno || '')}</code> · site a verificar: <code>${esc(st?.prefixoMidia || '')}</code>`); return; }
    if (!st.conectado) { aviso('warning', 'Conta do TikTok ainda não conectada. <a class="btn btn-sm btn-primary ms-2" href="/api/tiktok/conectar">Conectar TikTok</a>'); return; }
    if (o.formato !== 'tiktok' && o.formato !== 'story') { aviso('warning', 'O TikTok pede imagem vertical: troque o formato para <b>TikTok (9:16)</b>.'); return; }
    pedir(false, false, true);
  });
  $('#mktShare')?.addEventListener('click', async () => { const file = await arquivo(); if (navigator.canShare({ files: [file] })) navigator.share({ files: [file], text: $('#mktLegenda').value }).catch(() => {}); else toast('Este aparelho não compartilha imagens; use "Baixar imagem".'); });
  $('#mktCopiar').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#mktLegenda').value); toast('Legenda copiada'); } catch { $('#mktLegenda').select(); document.execCommand('copy'); } });
  mostrarCampos();
  await mktFontes(); fotoUi();
  buscar();
}

/* ---------- Marketing: campanhas (plano de posts com as peças prontas) ---------- */
const MKT_PASSOS_META = `<ol class="mt-2 mb-1 ps-3">
  <li>O Instagram precisa ser <b>Profissional</b> (Empresa ou Criador) e estar <b>ligado a uma Página do Facebook</b> (no app do Instagram: Configurações → Central de contas, ou na Página: Configurações → Contas vinculadas).</li>
  <li>Em <b>developers.facebook.com</b> → Meus apps → Criar app (tipo <i>Empresa</i>). Adicione os produtos <i>Instagram</i> e <i>Login do Facebook para empresas</i>. Pode ficar em modo de desenvolvimento: ele já publica nas suas próprias contas.</li>
  <li>No <b>Explorador da Graph API</b> (developers.facebook.com/tools/explorer), escolha o app e gere um token de usuário com as permissões <code>pages_show_list</code>, <code>pages_read_engagement</code>, <code>pages_manage_posts</code>, <code>instagram_basic</code>, <code>instagram_content_publish</code> e <code>business_management</code>.</li>
  <li>Troque por um token de longa duração (no <b>Depurador de token de acesso</b> → "Estender token de acesso") e, com ele, consulte <code>me/accounts</code> no Explorador: o <code>access_token</code> da sua Página <b>não expira</b>.</li>
  <li>No <b>Railway</b> → serviço → Variables, crie <code>META_TOKEN</code> com esse token da Página e confira se <code>BASE_URL</code> tem o endereço do site (https://…railway.app). Não cole o token aqui no chat.</li>
</ol>`;
// onde mais procurar o contato: o site e o Instagram achados + buscas prontas (você abre e confere)
function buscaContato(l, c) {
  const nome = c.fantasia || l.empresa || '', cidade = c.cidade || l.licitacao?.municipio || '';
  const q = encodeURIComponent(`${nome} ${cidade} ${c.uf || l.licitacao?.uf || ''}`.trim());
  const achados = [c.site && `<a href="${esc(c.site)}" target="_blank" rel="noopener"><i class="bi bi-globe"></i> site</a>`, c.instagram && `<a href="${esc(c.instagram)}" target="_blank" rel="noopener"><i class="bi bi-instagram"></i> Instagram</a>`, c.whatsappSite && '<span class="text-success"><i class="bi bi-whatsapp"></i> WhatsApp tirado do site da empresa</span>'].filter(Boolean);
  const precisa = !c.celulares?.length || !c.email;
  return `<div class="small mt-1 d-flex flex-wrap gap-2 align-items-center">${achados.join(' · ')}${precisa ? `${achados.length ? ' · ' : ''}<span class="text-muted">Procurar:</span>
    <a href="https://www.google.com/search?q=${q}%20whatsapp" target="_blank" rel="noopener">Google</a>
    <a href="https://www.google.com/maps/search/${q}" target="_blank" rel="noopener">Maps</a>
    <a href="https://www.google.com/search?q=site%3Ainstagram.com%20${encodeURIComponent(nome)}" target="_blank" rel="noopener">Instagram</a>
    <a href="https://www.google.com/search?q=site%3Alinkedin.com%2Fcompany%20${encodeURIComponent(nome)}" target="_blank" rel="noopener">LinkedIn</a>` : ''}</div>`;
}
const mktData = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
const DIA_SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
async function pgCampanhas(params) {
  const viva = paginaViva();
  let lista, ramos;
  try { [lista, ramos] = await Promise.all([api('/api/marketing/campanhas'), api('/api/marketing/ramos')]); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  if (params.c) return campanhaDetalhe(params.c, viva);
  const sv = mktSalvo(), hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  $('#corpo').innerHTML = `<div class="row g-4">
    <div class="col-lg-5"><form class="panel p-3" id="fCamp">
      <div class="fw-semibold mb-1"><i class="bi bi-magic"></i> Nova campanha</div>
      <div class="small text-muted mb-3">O sistema monta o calendário: em que dia postar, qual peça (imagem ou vídeo, feed ou story) e quais licitações destacar — escolhendo as que ainda estarão abertas no dia do post.</div>
      <div class="row g-2">
        <div class="col-12"><label class="form-label small mb-1">Nome (opcional)</label><input class="form-control form-control-sm" name="nome" maxlength="80" placeholder="ex.: Obras SC — dezembro"></div>
        <div class="col-7"><label class="form-label small mb-1">Ramo</label><select class="form-select form-select-sm" name="ramo"><option value="">Todos os ramos</option>${ramos.map((r) => `<option value="${r.id}" ${String(r.id) === String(sv.ramo ?? '') ? 'selected' : ''}>${esc(r.rotulo)}</option>`).join('')}</select></div>
        <div class="col-5"><label class="form-label small mb-1">Estado</label><select class="form-select form-select-sm" name="uf"><option value="">Brasil todo</option>${META.ufs.map((u) => `<option ${u === sv.uf ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
        <div class="col-12"><input class="form-control form-control-sm" name="q" value="${esc(sv.q || '')}" placeholder="…ou palavras próprias (vazio = usa o ramo)"></div>
        <div class="col-6"><label class="form-label small mb-1">Começa em</label><input type="date" class="form-control form-control-sm" name="inicio" value="${hoje}" min="${hoje}"></div>
        <div class="col-6"><label class="form-label small mb-1">Duração</label><select class="form-select form-select-sm" name="semanas">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${n === 2 ? 'selected' : ''}>${n} semana${n > 1 ? 's' : ''}</option>`).join('')}</select></div>
        <div class="col-6"><label class="form-label small mb-1">Posts por semana</label><select class="form-select form-select-sm" name="porSemana">${[[3, '3 (seg, qua, sex)'], [4, '4'], [5, '5 (seg a sex)'], [7, '7 (todo dia)']].map(([n, t]) => `<option value="${n}" ${n === 5 ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="col-6"><label class="form-label small mb-1">Cores</label><select class="form-select form-select-sm" name="tema">${Object.keys(MKT_TEMAS).map((k) => `<option ${k === (sv.tema || 'verde') ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
        <div class="col-7"><label class="form-label small mb-1">Sua marca</label><input class="form-control form-control-sm" name="marca" maxlength="40" value="${esc(sv.marca || USUARIO.empresa?.razao || '')}"></div>
        <div class="col-5"><label class="form-label small mb-1">Contato</label><input class="form-control form-control-sm" name="contato" maxlength="40" value="${esc(sv.contato || USUARIO.empresa?.telefone || '')}"></div>
        <div class="col-12"><div class="form-check"><input class="form-check-input" type="checkbox" name="video" id="cpVideo" checked><label class="form-check-label small" for="cpVideo">Usar vídeos nos stories e no post de números</label></div>
          <div class="form-check"><input class="form-check-input" type="checkbox" name="reajuste" id="cpReaj" checked><label class="form-check-label small" for="cpReaj">Incluir post de reajuste de contrato (para quem já tem contrato público)</label></div></div>
        <div class="col-12"><button class="btn btn-primary w-100"><i class="bi bi-magic"></i> Montar campanha</button></div>
      </div></form></div>
    <div class="col-lg-7"><div class="fw-semibold mb-2">Suas campanhas</div>
      ${lista.length ? lista.map((c) => `<div class="panel p-3 mb-2 d-flex align-items-center gap-3 flex-wrap"><div class="flex-grow-1"><a class="fw-semibold" href="#marketing?aba=campanhas&c=${c.id}">${esc(c.nome)}</a>
        <div class="small text-muted">${mktData(c.config.inicio)} a ${mktData(c.config.fim)} · ${c.total} posts · ${esc(c.config.rotulo)}${c.config.uf ? ` · ${c.config.uf}` : ''}</div>
        <div class="progress mt-1" style="height:6px"><div class="progress-bar bg-success" style="width:${Math.round(100 * c.publicados / c.total)}%"></div></div><div class="small text-muted">${c.publicados} de ${c.total} publicados</div></div>
        <a class="btn btn-sm btn-primary" href="#marketing?aba=campanhas&c=${c.id}">Abrir</a><button class="btn btn-sm btn-ghost text-danger" data-del="${c.id}" title="Excluir"><i class="bi bi-trash"></i></button></div>`).join('')
        : '<div class="panel p-4 text-center text-muted small">Nenhuma campanha ainda. Monte a primeira ao lado.</div>'}</div></div>`;
  $('#fCamp').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, bt = f.querySelector('button');
    const body = Object.fromEntries(new FormData(f)); body.video = f.video.checked; body.reajuste = f.reajuste.checked;
    bt.disabled = true; bt.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Montando…';
    try { const c = await api('/api/marketing/campanhas', { method: 'POST', body }); location.hash = `#marketing?aba=campanhas&c=${c.id}`; }
    catch (err) { toast(err.message); bt.disabled = false; bt.innerHTML = '<i class="bi bi-magic"></i> Montar campanha'; }
  });
  $('#corpo').addEventListener('click', async (e) => {
    const d = e.target.closest('[data-del]'); if (!d) return;
    if (!confirm('Excluir esta campanha? Os posts saem da agenda.')) return;
    try { await api(`/api/marketing/campanhas/${d.dataset.del}`, { method: 'DELETE' }); pgMarketing({ aba: 'campanhas' }); } catch (err) { toast(err.message); }
  });
}

async function campanhaDetalhe(id, viva) {
  let c; try { c = await api(`/api/marketing/campanhas/${encodeURIComponent(id)}`); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  const cf = c.config, sv = mktSalvo(), chamadas = sv.chamadas || {};
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const semanas = []; c.posts.forEach((p, i) => { const k = Math.floor((Date.parse(p.dia) - Date.parse(cf.inicio)) / (7 * 86400_000)); (semanas[k] ||= []).push([p, i]); });
  const card = (p, i) => { const [ic, nome] = MKT_MODELOS[p.modelo] || ['bi-image', p.modelo]; const dt = new Date(`${p.dia}T12:00:00Z`);
    return `<div class="camp-post ${p.publicado ? 'feito' : ''} ${p.dia === hoje ? 'hoje' : ''}" data-i="${i}">
      <div class="camp-thumb ${p.formato}"><img alt="" data-thumb="${i}"></div>
      <div class="flex-grow-1 min-w-0">
        <div class="small text-muted">${DIA_SEM[dt.getUTCDay()]}, ${p.dia.split('-').reverse().slice(0, 2).join('/')} · ${p.hora}${p.dia === hoje ? ' · <b class="text-success">hoje</b>' : ''}</div>
        <div class="fw-semibold"><i class="bi ${ic}"></i> ${nome}</div>
        <div class="small"><span class="chip">${p.tipo === 'video' ? '<i class="bi bi-camera-reels"></i> vídeo' : '<i class="bi bi-image"></i> imagem'}</span> <span class="chip">${MKT_FORMATOS[p.formato][2]}</span></div>
        ${p.licTitulo ? `<div class="small text-muted text-truncate" title="${esc(p.licTitulo)}">${esc(mktCurto(p.licTitulo, 90))}</div>` : ''}
        <div class="small text-danger d-none" data-aviso="${i}"></div>
        <div data-st="${i}"></div>
        <div class="d-flex flex-wrap gap-1 mt-2">
          <button class="btn btn-sm btn-primary" data-baixar="${i}"><i class="bi bi-download"></i> ${p.tipo === 'video' ? 'Vídeo' : 'Imagem'}</button>
          <button class="btn btn-sm btn-ghost" data-alt="${i}">${p.tipo === 'video' ? 'Imagem' : 'Vídeo'}</button>
          <button class="btn btn-sm btn-ghost" data-legenda="${i}"><i class="bi bi-clipboard"></i> Legenda</button>
          <a class="btn btn-sm btn-ghost" href="#marketing?campanha=${c.id}&post=${i}"><i class="bi bi-pencil"></i> Editar</a>
          <label class="btn btn-sm btn-ghost mb-0"><input type="checkbox" class="form-check-input me-1" data-pub="${i}" ${p.publicado ? 'checked' : ''}>Publicado</label>
        </div><div class="d-flex flex-wrap gap-1 mt-1" data-ag="${i}"></div></div></div>`; };
  $('#corpo').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-2 mb-3"><a class="btn btn-sm btn-ghost" href="#marketing?aba=campanhas"><i class="bi bi-arrow-left"></i></a>
      <div class="flex-grow-1"><div class="fw-semibold fs-5">${esc(c.nome)}</div><div class="small text-muted">${mktData(cf.inicio)} a ${mktData(cf.fim)} · ${esc(cf.rotulo)}${cf.uf ? ` · ${cf.uf}` : ' · Brasil'} · <span id="campProg">${c.publicados} de ${c.total} publicados</span> · os posts também aparecem na <a href="#agenda">Agenda</a></div></div></div>
    <div id="metaBox"></div>
    <div class="alert alert-light border small py-2"><i class="bi bi-info-circle"></i> Os números de cada peça são calculados para o dia e a hora do post (licitações ainda abertas naquele momento). Ao abrir esta tela, as peças agendadas para os próximos 2 dias são refeitas com os dados mais novos.</div>
    <div id="campCorpo">${semanas.map((ps, k) => ps ? `<div class="small fw-semibold text-muted mt-3 mb-2">Semana ${k + 1}</div><div class="camp-grade">${ps.map(([p, i]) => card(p, i)).join('')}</div>` : '').join('')}</div>`;
  // dados atuais e licitações em destaque
  const metaSt = await api('/api/marketing/meta').catch(() => ({ configurado: false }));
  const conectado = metaSt.configurado && !metaSt.erro && metaSt.instagram;
  $('#metaBox').innerHTML = conectado
    ? `<div class="alert alert-success small py-2"><i class="bi bi-instagram"></i> Publicação automática ligada: Instagram <b>@${esc(metaSt.instagram.usuario)}</b> · Página <b>${esc(metaSt.pagina.nome)}</b>. Use <b>Agendar publicação</b> em cada post (ou <b>Agendar todos</b>) e o sistema posta sozinho no dia e hora. <button class="btn btn-sm btn-success ms-2" id="agTodos"><i class="bi bi-calendar-check"></i> Agendar todos</button></div>`
    : metaSt.configurado ? `<div class="alert alert-warning small py-2"><i class="bi bi-exclamation-triangle"></i> Meta configurada, mas com problema: ${esc(metaSt.erro || 'a Página não tem Instagram Profissional ligado')}.</div>`
    : `<details class="alert alert-light border small py-2"><summary><i class="bi bi-instagram"></i> <b>Publicação automática no Instagram/Facebook: não conectada.</b> Ver como ligar</summary>${MKT_PASSOS_META}</details>`;
  const cacheDados = {};
  const dadosDe = (p) => { const em = `${p.dia}T${p.hora}`; return (cacheDados[em] ||= api('/api/marketing/dados?' + new URLSearchParams({ ramo: cf.ramo, q: cf.q, uf: cf.uf, dias: 7, em })).catch(() => null)); };
  const dadosPost = {};
  await Promise.all(c.posts.map(async (p, i) => { dadosPost[i] = await dadosDe(p); }));
  const lics = {};
  await Promise.all(c.posts.filter((p) => p.licId).map(async (p) => { lics[p.licId] = await api(`/api/marketing/licitacao?id=${encodeURIComponent(p.licId)}`).catch(() => null); }));
  if (!viva()) return;
  const peca = (p) => ({ modelo: p.modelo, formato: p.formato, tema: cf.tema, densidade: mktSalvo().densidade || 'normal', dados: dadosPost[c.posts.indexOf(p)], lic: p.licId ? lics[p.licId] : null, marca: cf.marca, contato: cf.contato, titulo: '', chamada: chamadas[p.modelo] || MKT_CHAMADA[p.modelo] });
  // um canvas só (fora da tela) para desenhar, gravar e gerar as miniaturas
  const cv = document.createElement('canvas'); cv.style.cssText = 'position:fixed;left:-99999px;top:0'; document.body.appendChild(cv);
  const sair = () => { if (!viva()) { cv.remove(); return true; } return false; };
  await mktFontes();
  const mini = document.createElement('canvas');
  for (const [i, p] of c.posts.entries()) {
    if (sair()) return;
    if (p.licId && !lics[p.licId]) { const a = $(`[data-aviso="${i}"]`); a.textContent = 'Esta licitação saiu da base (encerrou ou foi cancelada): troque em Editar.'; a.classList.remove('d-none'); }
    mktDesenhar(cv, peca(p)); mini.width = 216; mini.height = Math.round(216 * cv.height / cv.width); mini.getContext('2d').drawImage(cv, 0, 0, mini.width, mini.height);
    const img = $(`[data-thumb="${i}"]`); if (img) img.src = mini.toDataURL('image/jpeg', 0.8);
    await new Promise((ok) => setTimeout(ok, 0));
  }
  let ocupado = false;
  // situação de cada post na publicação automática
  const SIT = { agendado: ['chip-green', 'bi-calendar-check', 'Agendado'], processando: ['chip-amber', 'bi-hourglass-split', 'Instagram processando o vídeo'], publicado: ['chip-green', 'bi-check-circle', 'Publicado automaticamente'], erro: ['chip-red', 'bi-x-circle', 'Não publicou'] };
  const pintar = () => c.posts.forEach((p, i) => {
    const st = $(`[data-st="${i}"]`), ag = $(`[data-ag="${i}"]`); if (!st) return;
    const sit = p.agendado || p.situacao === 'publicado' ? SIT[p.situacao] : null;
    const dest = [p.destinos?.instagram && 'Instagram', p.destinos?.facebook && 'Facebook'].filter(Boolean).join(' + ');
    st.innerHTML = sit ? `<div class="small mt-1"><span class="chip ${sit[0]}"><i class="bi ${sit[1]}"></i> ${sit[2]}</span> ${p.situacao === 'publicado' ? [p.igLink && `<a href="${esc(p.igLink)}" target="_blank" rel="noopener">ver no Instagram</a>`, p.fbLink && `<a href="${esc(p.fbLink)}" target="_blank" rel="noopener">ver no Facebook</a>`].filter(Boolean).join(' · ') : `<span class="text-muted">${dest}${p.midia?.geradoEm ? ` · peça de ${mktData(p.midia.geradoEm)} ${p.midia.geradoEm.slice(11, 16)}` : ''}</span>`}
      ${p.erro ? `<div class="text-danger">${esc(p.erro)}</div>` : ''}</div>` : '';
    c.posts[i].publicado && (($(`[data-pub="${i}"]`) || {}).checked = true);
    const fb = p.formato !== 'story', igAntes = $(`[data-ig="${i}"]`)?.checked ?? true, fbAntes = $(`[data-fb="${i}"]`)?.checked ?? false;
    ag.innerHTML = !conectado || p.publicado ? '' : p.agendado && p.situacao !== 'erro'
      ? `<button class="btn btn-sm btn-ghost text-danger" data-cancelar="${i}"><i class="bi bi-calendar-x"></i> Cancelar agendamento</button>`
      : `<label class="small d-flex align-items-center gap-1"><input type="checkbox" class="form-check-input" data-ig="${i}" ${igAntes ? 'checked' : ''}> Instagram</label>
         ${fb ? `<label class="small d-flex align-items-center gap-1 ms-1"><input type="checkbox" class="form-check-input" data-fb="${i}" ${fbAntes ? 'checked' : ''}> Facebook</label>` : ''}
         <button class="btn btn-sm btn-success ms-1" data-agendar="${i}"><i class="bi bi-calendar-check"></i> ${p.situacao === 'erro' ? 'Tentar de novo' : 'Agendar publicação'}</button>`;
  });
  pintar();
  // gera a peça (com os números do dia do post) e envia ao servidor
  const enviarPeca = async (i, aoProgredir) => {
    const p = c.posts[i], o = peca(p);
    let file;
    if (p.tipo === 'video') file = await mktAnimar(cv, o, { gravar: true, aoProgredir });
    else { mktDesenhar(cv, o); const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.92)); file = new File([blob], 'peca.jpg', { type: 'image/jpeg' }); }
    const r = await fetch(`/api/marketing/campanhas/${c.id}/posts/${i}/midia`, { method: 'POST', headers: { 'Content-Type': file.type, 'X-Radar-Upload': '1' }, body: file });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`);
    c = j; return mktLegenda(o);
  };
  const agendar = async (i, b) => {
    const p = c.posts[i], ig = $(`[data-ig="${i}"]`)?.checked ?? (p.destinos?.instagram ?? true), fb = $(`[data-fb="${i}"]`)?.checked ?? (p.destinos?.facebook ?? false);
    if (!ig && !fb) { toast('Marque Instagram e/ou Facebook'); return false; }
    const txt = b?.innerHTML;
    try {
      const legenda = await enviarPeca(i, (x) => { if (b) b.innerHTML = `<span class="spinner-border spinner-border-sm"></span> Gravando ${Math.round(x * 100)}%`; });
      if (b) b.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Agendando…';
      c = await api(`/api/marketing/campanhas/${c.id}/posts/${i}/agendar`, { method: 'PUT', body: { agendado: true, legenda, instagram: ig, facebook: fb } });
      return true;
    } catch (err) { toast(err.message); if (b) b.innerHTML = txt; return false; } finally { pintar(); }
  };
  $('#campCorpo').addEventListener('click', async (e) => {
    const ag = e.target.closest('[data-agendar]'), ca = e.target.closest('[data-cancelar]');
    if (ag || ca) {
      if (ocupado) { toast('Aguarde: ainda gerando outra peça.'); return; }
      ocupado = true;
      try {
        if (ag) { if (await agendar(Number(ag.dataset.agendar), ag)) toast('Agendado: o sistema publica sozinho no dia e hora do post.'); }
        else { c = await api(`/api/marketing/campanhas/${c.id}/posts/${ca.dataset.cancelar}/agendar`, { method: 'PUT', body: { agendado: false } }); pintar(); }
      } catch (err) { toast(err.message); } finally { ocupado = false; }
      return;
    }
  });
  $('#agTodos')?.addEventListener('click', async (e) => {
    if (ocupado) return; ocupado = true; const b = e.target.closest('button'), txt = b.innerHTML;
    const hojeH = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 16);
    const fila = c.posts.map((p, i) => [p, i]).filter(([p]) => !p.publicado && !(p.agendado && p.situacao !== 'erro') && `${p.dia}T${p.hora}` > hojeH);
    let ok = 0;
    for (const [n, [, i]] of fila.entries()) { if (sair()) return; b.innerHTML = `<span class="spinner-border spinner-border-sm"></span> ${n + 1} de ${fila.length}…`; if (await agendar(i)) ok++; }
    b.innerHTML = txt; ocupado = false; toast(`${ok} post(s) agendado(s).`);
  });
  // peças agendadas para os próximos 2 dias e feitas há mais de 12 h: refaz com os números de agora
  (async () => {
    const agoraMs = Date.now() - 3 * 3600_000, em2 = new Date(agoraMs + 2 * 86400_000).toISOString().slice(0, 10), velho = new Date(agoraMs - 12 * 3600_000).toISOString().slice(0, 19);
    const fila = c.posts.map((p, i) => [p, i]).filter(([p]) => p.agendado && !p.publicado && p.situacao === 'agendado' && p.dia <= em2 && p.midia && p.midia.geradoEm < velho);
    for (const [, i] of fila) {
      if (sair() || ocupado) return;
      ocupado = true;
      try { const legenda = await enviarPeca(i); c = await api(`/api/marketing/campanhas/${c.id}/posts/${i}/agendar`, { method: 'PUT', body: { agendado: true, legenda, instagram: c.posts[i].destinos?.instagram, facebook: c.posts[i].destinos?.facebook } }); pintar(); }
      catch { /* tenta na próxima vez que abrir */ } finally { ocupado = false; }
    }
  })();
  $('#campCorpo').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-baixar],[data-alt],[data-legenda]'); if (!b) return;
    const i = Number(b.dataset.baixar ?? b.dataset.alt ?? b.dataset.legenda), p = c.posts[i], o = peca(p);
    if (b.dataset.legenda != null) { const t = mktLegenda(o); try { await navigator.clipboard.writeText(t); toast('Legenda copiada'); } catch { prompt('Copie a legenda:', t); } return; }
    const video = b.dataset.baixar != null ? p.tipo === 'video' : p.tipo !== 'video';
    if (ocupado) { toast('Aguarde: ainda gravando outro vídeo.'); return; }
    ocupado = true; const txt = b.innerHTML;
    try {
      if (video) {
        const file = await mktAnimar(cv, o, { gravar: true, aoProgredir: (x) => { b.innerHTML = `<span class="spinner-border spinner-border-sm"></span> ${Math.round(x * 100)}%`; } });
        mktBaixarArquivo(new File([file], `${p.dia}-${file.name}`, { type: file.type }));
      } else {
        mktDesenhar(cv, o); const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
        mktBaixarArquivo(new File([blob], `${p.dia}-criativo-${p.modelo}-${p.formato}.png`, { type: 'image/png' }));
      }
    } catch (err) { toast(err.message); } finally { b.innerHTML = txt; ocupado = false; }
  });
  $('#campCorpo').addEventListener('change', async (e) => {
    const x = e.target.closest('[data-pub]'); if (!x) return;
    try { c = await api(`/api/marketing/campanhas/${c.id}/posts/${x.dataset.pub}`, { method: 'PUT', body: { publicado: x.checked } }); x.closest('.camp-post').classList.toggle('feito', x.checked); $('#campProg').textContent = `${c.publicados} de ${c.total} publicados`; }
    catch (err) { toast(err.message); x.checked = !x.checked; }
  });
}

/* ---------- Agenda dos clientes (calendário) ---------- */
async function pgAgenda(params) {
  view.innerHTML = `${cabecalho('Agenda', 'As licitações de cada cliente (data das propostas), prazos dos trabalhos, documentos vencendo, cobranças e reuniões do funil.')}<div id="corpo">${loading(300)}</div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para ver a agenda dos seus clientes.'); return; }
  const viva = paginaViva();
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const mes = /^\d{4}-\d{2}$/.test(params.mes || '') ? params.mes : hoje.slice(0, 7);
  const [ano, m] = mes.split('-').map(Number);
  const primeiro = new Date(Date.UTC(ano, m - 1, 1));
  const inicio = new Date(primeiro.getTime() - primeiro.getUTCDay() * 86400_000); // domingo antes
  const dias = Array.from({ length: 42 }, (_, i) => new Date(inicio.getTime() + i * 86400_000).toISOString().slice(0, 10));
  const cliente = params.cliente || '';
  let d; try { d = await api('/api/agenda?' + new URLSearchParams({ de: dias[0], ate: dias[41], cliente })); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  const porDia = {}; for (const e of d.eventos) (porDia[e.data.slice(0, 10)] ||= []).push(e);
  const mesNav = (k) => { const x = new Date(Date.UTC(ano, m - 1 + k, 1)); return `#agenda?${new URLSearchParams({ mes: x.toISOString().slice(0, 7), ...(cliente ? { cliente } : {}) })}`; };
  const nomeMes = primeiro.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const proximos = d.eventos.filter((e) => e.data.slice(0, 10) >= hoje).slice(0, 30);
  $('#corpo').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-2 mb-3">
      <a class="btn btn-sm btn-ghost" href="${mesNav(-1)}"><i class="bi bi-chevron-left"></i></a>
      <h2 class="m-0 fs-5" style="min-width:170px;text-align:center">${esc(nomeMes.charAt(0).toUpperCase() + nomeMes.slice(1))}</h2>
      <a class="btn btn-sm btn-ghost" href="${mesNav(1)}"><i class="bi bi-chevron-right"></i></a>
      <a class="btn btn-sm btn-ghost" href="#agenda${cliente ? `?cliente=${cliente}` : ''}">Hoje</a>
      <select class="form-select form-select-sm ms-auto" style="width:auto" id="selCliAg"><option value="">Todos os clientes</option>${d.clientes.map((c) => `<option value="${c.id}" ${String(c.id) === String(cliente) ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></div>
    <div class="d-flex flex-wrap gap-3 small mb-2">${Object.entries(COR_EVENTO).filter(([k]) => k !== 'passo').map(([, [c, , t]]) => `<span><span class="ev-dot ${c}"></span> ${t}</span>`).join('')}</div>
    <div class="cal">
      ${['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((x) => `<div class="cal-cab">${x}</div>`).join('')}
      ${dias.map((dia) => { const evs = porDia[dia] || []; return `<div class="cal-dia ${dia.slice(0, 7) !== mes ? 'fora' : ''} ${dia === hoje ? 'hoje' : ''}">
        <div class="cal-num">${Number(dia.slice(8))}</div>
        ${evs.slice(0, 3).map((e) => { const c = COR_EVENTO[e.tipo] || COR_EVENTO.passo; return `<a class="cal-ev ${c[0]}" href="${linkEvento(e)}" title="${esc(`${e.cliente || ''} — ${e.titulo}${e.detalhe ? ` (${e.detalhe})` : ''}${e.statusNome ? ` · ${e.statusNome}` : ''}`)}">${e.data.length > 10 ? `${e.data.slice(11, 16)} ` : ''}${esc(e.cliente || e.titulo)}</a>`; }).join('')}
        ${evs.length > 3 ? `<div class="cal-mais">+${evs.length - 3}</div>` : ''}</div>`; }).join('')}
    </div>
    <h2 class="section-title">Próximos</h2>
    ${proximos.length ? `<div class="panel p-2">${proximos.map((e) => { const c = COR_EVENTO[e.tipo] || COR_EVENTO.passo; return `<a class="agenda-item" href="${linkEvento(e)}"><span class="ev-dot ${c[0]}"></span>
      <span class="text-nowrap small fw-semibold" style="min-width:128px">${fmtDia(e.data.slice(0, 10))}${e.data.length > 10 ? ` ${e.data.slice(11, 16)}` : ''}</span>
      <span class="flex-grow-1"><b>${esc(e.cliente || '')}</b> · ${esc(String(e.titulo).slice(0, 140))}<div class="small text-muted">${esc(e.detalhe || '')}${e.statusNome ? ` · ${esc(e.statusNome)}` : ''}</div></span></a>`; }).join('')}</div>`
      : vazio('bi-calendar3', 'Nada marcado. Abra uma licitação e use "Pôr na agenda do cliente", ou adicione pela ficha do cliente (aba Licitações).')}`;
  $('#selCliAg').addEventListener('change', (e) => { location.hash = `agenda?${new URLSearchParams({ mes, ...(e.target.value ? { cliente: e.target.value } : {}) })}`; });
}

function pgEstados() {
  view.innerHTML = `${cabecalho('Por estado', 'Licitações com propostas abertas em cada UF.')}${atalhosBusca('estados')}<div id="ufs">${loading(300)}</div>`;
  comStats((s) => { $('#ufs').innerHTML = gridUfs(s) + rodapeStats(s); }, (e) => { $('#ufs').innerHTML = erro(e.message); });
}

function pgModalidades() {
  view.innerHTML = `${cabecalho('Por modalidade', 'Pregão, dispensa, concorrência e as demais modalidades da Lei 14.133.')}${atalhosBusca('modalidades')}<div id="mods">${loading(300)}</div>`;
  comStats((s) => {
    $('#mods').innerHTML = `<div class="row g-3">${[...s.porModalidade].sort((a, b) => b.total - a.total).map((m) => `
      <div class="col-sm-6 col-xl-4"><a class="tile" href="#busca?modalidade=${m.id}">
        <span class="ico tone-brand"><i class="bi bi-diagram-3"></i></span><span class="t">${esc(m.nome)}</span><span class="n">${fmtNum(m.total)}</span>
      </a></div>`).join('')}</div>` + rodapeStats(s);
  }, (e) => { $('#mods').innerHTML = erro(e.message); });
}

function pgPreco() {
  const faixas = [
    ['Até R$ 50 mil', '', 50000], ['R$ 50 mil a R$ 200 mil', 50000, 200000], ['R$ 200 mil a R$ 1 milhão', 200000, 1000000],
    ['R$ 1 a 5 milhões', 1000000, 5000000], ['R$ 5 a 20 milhões', 5000000, 20000000], ['Acima de R$ 20 milhões', 20000000, ''],
  ];
  view.innerHTML = `${cabecalho('Por valor', 'Pelo valor total estimado pelo órgão. Licitações com orçamento sigiloso não aparecem aqui.')}${atalhosBusca('preco')}
    <div class="row g-3">${faixas.map(([nome, min, max]) => `
      <div class="col-sm-6 col-xl-4"><a class="tile" href="#busca?${new URLSearchParams({ valorMin: min, valorMax: max, ordenacao: '-valor' })}">
        <span class="ico tone-brand"><i class="bi bi-cash-stack"></i></span><div><div class="t">${nome}</div><div class="s">Ver licitações</div></div><i class="bi bi-chevron-right ms-auto text-muted"></i></a></div>`).join('')}</div>`;
}

function opts(map, sel, vazio) {
  return `<option value="">${vazio}</option>` + Object.entries(map).map(([v, t]) => `<option value="${esc(v)}" ${String(sel) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('');
}

async function preencherMunicipios(select, uf, sel) {
  if (!uf) { select.innerHTML = '<option value="">Todos os municípios</option>'; select.disabled = true; return; }
  const lista = await api('/api/municipios?uf=' + uf).catch(() => []);
  select.innerHTML = opts(Object.fromEntries(lista.map((m) => [m.ibge, m.nome])), sel, 'Todos os municípios');
  select.disabled = false;
}

async function pgBusca(params, titulo = 'Buscar licitações', sub = 'Combine filtros para encontrar oportunidades para sua empresa.', atalho = 'busca') {
  const p = { q: '', uf: '', modalidade: '', municipio: '', status: 'recebendo_proposta', ordenacao: '-data', valorMin: '', valorMax: '', encerraAte: '', emItens: '', pagina: '1', ...params };
  if (p.emItens) p.status = 'recebendo_proposta';
  const ufMap = Object.fromEntries(META.ufs.map((u) => [u, u]));
  const abertas = p.status === 'recebendo_proposta';
  const chipStatus = (st, nome, ic) => { const q = new URLSearchParams(Object.fromEntries(Object.entries({ ...p, status: st, emItens: st === 'recebendo_proposta' ? p.emItens : '', pagina: '1' }).filter(([, v]) => v))); const ativo = p.status === st;
    return `<a class="btn btn-sm ${ativo ? 'btn-primary' : 'btn-outline-secondary'}" href="#${esc(atalho)}?${q}"><i class="bi ${ic}"></i> ${nome}</a>`; };
  view.innerHTML = `${cabecalho(titulo, sub)}${atalhosBusca(atalho)}
    <div class="d-flex flex-wrap gap-2 mb-2">${chipStatus('recebendo_proposta', 'Abertas', 'bi-unlock')}${chipStatus('encerradas', 'Encerradas', 'bi-lock')}${chipStatus('todos', 'Todas', 'bi-collection')}</div>
    <form class="filters" id="fBusca">
      <div class="row g-2">
        <div class="col-lg-4"><div class="input-group"><input class="form-control" name="q" value="${esc(p.q)}" placeholder="${p.emItens ? 'Item (ex.: cartucho HP 664, papel A4)' : 'Palavra-chave (ex.: merenda, computador, obra)'}">
          <select class="form-select" name="emItens" style="max-width:118px" title="Onde procurar"><option value="">no objeto</option><option value="1" ${p.emItens ? 'selected' : ''}>nos itens</option></select></div></div>
        <div class="col-6 col-lg-2"><select class="form-select" name="uf">${opts(ufMap, p.uf, 'Todos os estados')}</select></div>
        <div class="col-6 col-lg-3"><select class="form-select" name="municipio" disabled><option value="">Todos os municípios</option></select></div>
        <div class="col-6 col-lg-3"><select class="form-select" name="modalidade">${atalho === 'dispensas' ? opts({ 8: 'Só dispensa', 9: 'Só inexigibilidade' }, p.modalidade, 'Dispensa e inexigibilidade') : opts(META.modalidades, p.modalidade, 'Todas as modalidades')}</select></div>
        <div class="col-6 col-lg-2"><select class="form-select" name="status">${opts({ recebendo_proposta: 'Abertas', encerradas: 'Encerradas', todos: 'Todas' }, p.status, 'Abertas').replace('<option value="">Abertas</option>', '')}</select></div>
        <div class="col-6 col-lg-2 so-abertas"><input class="form-control" name="valorMin" type="number" min="0" step="1000" value="${esc(p.valorMin)}" placeholder="Valor mín. R$"></div>
        <div class="col-6 col-lg-2 so-abertas"><input class="form-control" name="valorMax" type="number" min="0" step="1000" value="${esc(p.valorMax)}" placeholder="Valor máx. R$"></div>
        <div class="col-6 col-lg-3 so-abertas"><div class="input-group"><span class="input-group-text small">Encerra até</span><input class="form-control" name="encerraAte" type="date" value="${esc(p.encerraAte)}"></div></div>
        <div class="col-6 col-lg-3"><select class="form-select" name="ordenacao">${opts(abertas
          ? { '-data': 'Mais recentes', data: 'Mais antigas', encerramento: 'Prazo mais próximo', '-valor': 'Maior valor', valor: 'Menor valor' }
          : { '-data': 'Mais recentes', data: 'Mais antigas', relevancia: 'Relevância' }, p.ordenacao, 'Ordenar').replace('<option value="">Ordenar</option>', '')}</select></div>
      </div>
      <div class="mt-3 d-flex flex-wrap gap-2">
        <button class="btn btn-primary"><i class="bi bi-search"></i> Buscar</button>
        <a class="btn btn-ghost" href="#busca">Limpar</a>
        <a class="btn btn-ghost ms-auto" id="verMercado"><i class="bi bi-graph-up"></i> Preços pagos</a>
        <a class="btn btn-outline-primary" id="criarAlerta"><i class="bi bi-bell"></i> Criar alerta com estes filtros</a>
      </div>
    </form>
    <div id="res">${loading(400)}</div>`;

  const form = $('#fBusca');
  form.querySelectorAll('.so-abertas').forEach((el) => el.classList.toggle('d-none', !abertas));
  preencherMunicipios(form.municipio, p.uf, p.municipio);
  form.uf.addEventListener('change', () => preencherMunicipios(form.municipio, form.uf.value, ''));
  form.status.addEventListener('change', () => form.requestSubmit());
  form.emItens.addEventListener('change', () => { if (form.emItens.value) form.status.value = 'recebendo_proposta'; });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    location.hash = `${atalho === 'dispensas' ? 'dispensas' : 'busca'}?` + new URLSearchParams(Object.entries(fd).filter(([, v]) => v));
  });
  $('#verMercado').href = '#mercado?' + new URLSearchParams({ termo: p.q, uf: p.uf });
  $('#verMercado').classList.toggle('d-none', !p.q);
  $('#criarAlerta').href = '#alertas?' + new URLSearchParams({ q: p.q, uf: p.uf, modalidade: p.modalidade === 'direta' ? '' : p.modalidade, valorMin: p.valorMin, valorMax: p.valorMax });

  const viva = paginaViva();
  try {
    const r = await api('/api/busca?' + new URLSearchParams({ ...p, tam: 20 }));
    if (!viva()) return;
    const pag = Number(p.pagina);
    $('#res').innerHTML = `<div class="result-count"><span><b>${fmtNum(r.total)}</b> licitação(ões)</span>
        ${r.fonte === 'pncp' && abertas ? '<span class="chip">consulta direta ao PNCP — filtros de valor disponíveis após a primeira carga</span>' : ''}
        ${r.fonte === 'local-parcial' ? '<span class="chip chip-amber">resultado parcial — a base ainda está sendo carregada</span>' : ''}
        ${r.itensProgresso && r.itensProgresso.percentual < 98 ? `<span class="chip chip-amber" title="Os itens são baixados do PNCP aos poucos">itens indexados em ${r.itensProgresso.percentual}% das licitações abertas</span>` : ''}</div>
      <div id="lista">${r.items.map((it) => cardLicitacao(it, p.q)).join('') || vazio('bi-search', 'Nenhuma licitação encontrada. Tente outras palavras ou menos filtros.')}</div>
      ${paginacao(r.total, pag, 20, (n) => '#busca?' + new URLSearchParams({ ...p, pagina: n }))}`;
    bindLista($('#lista'), r.items);
  } catch (e) { if (viva()) $('#res').innerHTML = erro(e.message); }
}

function pgVencendo(params) {
  return pgBusca({ encerraAte: hojeISO(), ordenacao: 'encerramento', ...params }, 'Vencendo hoje', 'Propostas que fecham hoje, em ordem de horário.', 'vencendo');
}

function pgDispensas(params) {
  return pgBusca({ ...params, modalidade: params.modalidade || 'direta' }, 'Dispensas e contratação direta', 'Só dispensas e inexigibilidades: compras diretas, sem pregão, com disputa menor. Boas para pequenas empresas.', 'dispensas');
}


/* ---------- Agente de preços: pergunta em linguagem natural, resposta com o que o governo pagou ---------- */
let agenteHistorico = [];
/* ---------- Oportunidades: o que está sendo ofertado, quanto já foi pago, preço sugerido e custo máximo ---------- */
const opoLer = () => { try { return JSON.parse(localStorage.getItem('opo') || '{}'); } catch { return {}; } };
const opoGravar = (f) => { try { localStorage.setItem('opo', JSON.stringify(f)); } catch { /* sem armazenamento */ } };
const OPO_SINAL = {
  boa: ['chip-green', 'bi-emoji-smile', 'Boa folga', 'O órgão estima acima do que o mercado costuma pagar: há espaço para propor com desconto e manter margem.'],
  ok: ['chip-blue', 'bi-dash-circle', 'Margem justa', 'O estimado pelo órgão está perto do que o mercado paga.'],
  apertada: ['chip-amber', 'bi-exclamation-circle', 'Estimado abaixo do mercado', 'O órgão estima menos do que o mercado costuma pagar: só vale se o seu custo for bem baixo.'],
  'sem-dados': ['', 'bi-question-circle', 'Sem histórico de preço', 'Ainda não há compras parecidas na base para comparar.'],
};
const opoPrazo = (d) => (d == null ? '' : d <= 0 ? '<span class="chip chip-red"><i class="bi bi-alarm"></i> Encerra hoje</span>' : d === 1 ? '<span class="chip chip-amber"><i class="bi bi-alarm"></i> Encerra amanhã</span>'
  : `<span class="chip ${d <= 3 ? 'chip-amber' : ''}"><i class="bi bi-clock"></i> Em ${d} dias</span>`);
const opoPct = (v) => (v == null ? '—' : `${String(Math.abs(v).toFixed(1)).replace('.', ',')}%`);

function opoCartao(o, margem) {
  const sinal = OPO_SINAL[o.sinal] || OPO_SINAL['sem-dados'], t = o.totais, base = o.itens.find((i) => i.pago && i.sugerido) || null;
  const desc = t?.descontoSobreEstimadoPct;
  const linhas = o.itens.map((i, k) => `<tr data-k="${k}" data-q="${i.quantidade || 0}" data-p="${i.sugerido?.unit ?? ''}">
      <td class="small"><div class="opo-desc" title="${esc(i.descricao)}">${esc(i.descricao)}</div></td><td class="text-end text-nowrap">${i.quantidade != null ? fmtNum(i.quantidade) : '—'} <span class="text-muted small">${esc(i.unidade)}</span></td>
      <td class="text-end">${i.estimadoUnit != null ? fmtMoeda(i.estimadoUnit) : '<span class="text-muted">sigiloso</span>'}</td>
      <td class="text-end">${i.pago ? `${fmtMoeda(i.pago.mediana)}<div class="text-muted small">${i.pago.n} compras · ${fmtMoeda(i.pago.minimo)} a ${fmtMoeda(i.pago.maximo)}</div>` : '<span class="text-muted">—</span>'}</td>
      <td class="text-end fw-semibold">${i.sugerido ? fmtMoeda(i.sugerido.unit) : '—'}</td>
      <td class="text-end">${i.sugerido ? fmtMoeda(i.sugerido.custoMaxUnit) : '—'}</td>
      <td class="text-end" style="min-width:110px">${i.sugerido ? `<input class="form-control form-control-sm text-end opo-custo" inputmode="decimal" placeholder="R$" aria-label="Meu custo por unidade">` : ''}</td>
      <td class="text-end small opo-res"></td></tr>`).join('');
  const venc = base?.pago?.vencedores?.length ? `<div class="small mt-2"><b>Quem ganhou antes:</b> ${base.pago.vencedores.map((v) => `${esc(v.nome)}${v.porte ? ` (${esc(v.porte)})` : ''} — ${v.compras}x, média ${fmtMoeda(v.precoMedio)}`).join(' · ')}</div>` : '';
  const hist = base?.pago ? `<div class="small text-muted mt-1">Base: ${base.pago.compras} licitações ${base.pago.escopo === 'Brasil' ? 'no Brasil' : `em ${esc(base.pago.escopo)}`}${base.pago.desde ? `, de ${fmtDia(base.pago.desde)} a ${fmtDia(base.pago.ate)}` : ''}${base.pago.descontoMedio != null ? ` · desconto médio sobre o estimado: ${opoPct(base.pago.descontoMedio)}` : ''}.</div>` : '';
  return `<article class="opo opo-${o.sinal}" data-id="${esc(o.id)}">
    <div class="opo-topo"><span class="chip ${sinal[0]}" title="${esc(sinal[3])}"><i class="bi ${sinal[1]}"></i> ${sinal[2]}</span>${opoPrazo(o.prazoDias)}<span class="chip">${esc(o.modalidade)}</span>
      <span class="text-muted small ms-auto">${esc(o.orgao)} · ${esc(o.municipio)}/${esc(o.uf)}</span></div>
    <h3 class="opo-titulo">${esc(o.objeto)}</h3>
    ${t ? `<div class="opo-num">
      <div><span>Órgão estima</span><b>${fmtMoeda(t.estimado)}</b><small>${o.itensComHistorico} ${o.itensComHistorico === 1 ? 'item' : 'itens'} que você vende</small></div>
      <div><span>Mercado pagou</span><b>${base ? fmtMoeda(base.pago.mediana) : '—'}</b><small>${base ? `por ${esc(base.pago.unidade)} · ${base.pago.n} compras` : ''}</small></div>
      <div class="opo-dest"><span>Preço sugerido</span><b>${fmtMoeda(t.sugerido)}</b><small>${desc == null ? '' : desc > 0.05 ? `${opoPct(desc)} abaixo do estimado` : 'no valor do estimado'}</small></div>
      <div><span>Custo máximo p/ ${margem}% de margem</span><b>${fmtMoeda(t.custoMaximo)}</b><small>${base?.sugerido?.custoMaxUnit != null ? `${fmtMoeda(base.sugerido.custoMaxUnit)} por ${esc(base.pago.unidade)}` : ''}</small></div>
    </div>` : `<div class="opo-vazio small text-muted"><i class="bi bi-info-circle"></i> Ainda não há compras parecidas na base para calcular um preço. Veja os itens abaixo e use o Agente de preços para pesquisar.</div>`}
    <details class="opo-det"><summary>Ver itens e calcular com o meu custo</summary>
      <div class="table-responsive mt-2"><table class="table table-sm align-middle mb-0 opo-tab"><thead><tr><th>Item</th><th class="text-end">Qtd.</th><th class="text-end">Estimado (un.)</th><th class="text-end">Já pago (mediana)</th>
        <th class="text-end">Sugerido (un.)</th><th class="text-end">Custo máx. (un.)</th><th class="text-end">Meu custo (un.)</th><th class="text-end">Minha margem</th></tr></thead><tbody>${linhas}</tbody></table></div>
      <div class="opo-soma small mt-2"></div>${venc}${hist}
      <div class="mt-2 d-flex flex-wrap gap-2">${o.link ? `<a class="btn btn-sm btn-outline-primary" target="_blank" rel="noopener" href="${esc(o.link)}"><i class="bi bi-box-arrow-up-right"></i> Edital no PNCP</a>` : ''}
        <a class="btn btn-sm btn-ghost" href="#licitacao?id=${encodeURIComponent(o.id)}"><i class="bi bi-eye"></i> Detalhes no Radar</a></div>
    </details></article>`;
}

/** Margem real a partir do custo digitado: linha a linha e no total (só das linhas preenchidas) */
function opoCalcular(art, margem) {
  let receita = 0, custo = 0, preenchidas = 0;
  art.querySelectorAll('tbody tr').forEach((tr) => {
    const inp = tr.querySelector('.opo-custo'), res = tr.querySelector('.opo-res'); if (!inp) return;
    const c = Number(String(inp.value).replace(/\./g, '').replace(',', '.')), p = Number(tr.dataset.p), q = Number(tr.dataset.q) || 1;
    if (!(c > 0) || !(p > 0)) { res.innerHTML = ''; return; }
    const m = ((p - c) / p) * 100; preenchidas++; receita += p * q; custo += c * q;
    res.innerHTML = `<b class="${m >= margem ? 'text-success' : m >= 0 ? 'text-warning' : 'text-danger'}">${opoPct(m).replace(/^/, m < 0 ? '−' : '')}</b>`;
  });
  const soma = art.querySelector('.opo-soma');
  soma.innerHTML = preenchidas ? `<b>No total:</b> você receberia ${fmtMoeda(receita)}, gastaria ${fmtMoeda(custo)} e ficaria com <b>${fmtMoeda(receita - custo)}</b> (${opoPct(((receita - custo) / receita) * 100).replace(/^/, receita < custo ? '−' : '')} de margem; sua meta é ${margem}%).` : '';
}

async function pgOportunidades(params) {
  const salvo = opoLer();
  const f = { q: params.q ?? salvo.q ?? '', uf: params.uf ?? salvo.uf ?? '', ibge: params.ibge ?? (params.uf ? '' : salvo.ibge) ?? '', todas: (params.todas ?? salvo.todas ?? '0') === '1' ? '1' : '0', margem: Number(params.margem ?? salvo.margem ?? 20) || 20, ordem: params.ordem ?? salvo.ordem ?? 'prazo' };
  view.innerHTML = `${cabecalho('Oportunidades', 'O que está sendo ofertado agora para o que você vende, quanto já foi pago antes e o preço que cabe na sua margem.')}
    <form class="filters mb-3" id="fOpo"><div class="row g-2 align-items-end">
      <div class="col-lg-4"><label class="form-label small mb-1">O que a sua empresa vende?</label><div class="input-group"><span class="input-group-text"><i class="bi bi-search"></i></span>
        <input class="form-control" name="q" value="${esc(f.q)}" placeholder="Ex.: cadeira de escritório, papel A4, material de limpeza" maxlength="80" autocomplete="off"></div></div>
      <div class="col-6 col-lg-2"><label class="form-label small mb-1">Estado</label><select class="form-select" name="uf">${opts(Object.fromEntries(META.ufs.map((u) => [u, u])), f.uf, 'Brasil todo')}</select></div>
      <div class="col-6 col-lg-3"><label class="form-label small mb-1">Cidade</label><select class="form-select" name="ibge" title="Escolha um estado para filtrar por cidade" ${f.uf ? '' : 'disabled'}><option value="">${f.uf ? 'Todas as cidades' : 'Todas'}</option></select></div>
      <div class="col-12 col-lg-3"><label class="form-label small mb-1">Tipo</label><select class="form-select" name="todas"><option value="0" ${f.todas === '0' ? 'selected' : ''}>Compra direta</option><option value="1" ${f.todas === '1' ? 'selected' : ''}>Todas as modalidades</option></select></div>
      <div class="col-6 col-lg-3"><label class="form-label small mb-1">Margem desejada</label><div class="input-group"><input class="form-control px-2" type="number" name="margem" min="0" max="60" step="1" value="${f.margem}"><span class="input-group-text px-2">%</span></div></div>
      <div class="col-6 col-lg-3"><label class="form-label small mb-1">Ordenar</label><select class="form-select" name="ordem"><option value="prazo" ${f.ordem === 'prazo' ? 'selected' : ''}>Prazo</option><option value="folga" ${f.ordem === 'folga' ? 'selected' : ''}>Maior folga</option><option value="valor" ${f.ordem === 'valor' ? 'selected' : ''}>Maior valor</option></select></div>
    </div><div class="d-flex flex-wrap align-items-center gap-2 mt-3"><button class="btn btn-primary" type="submit"><i class="bi bi-bullseye"></i> Ver oportunidades</button><span id="opoSug" class="d-flex flex-wrap gap-1"></span></div></form>
    <div id="opoRes"></div>`;
  if (!USUARIO) { $('#opoRes').innerHTML = pedirLogin('Entre na sua conta para ver as oportunidades.'); return; }
  const viva = paginaViva(), res = $('#opoRes'), form = $('#fOpo');
  const selCidade = form.querySelector('select[name="ibge"]');
  const carregarCidades = async (uf, atual) => {
    if (!uf) { selCidade.innerHTML = '<option value="">Todas</option>'; selCidade.disabled = true; return; }
    const lista = await api('/api/municipios?uf=' + encodeURIComponent(uf)).catch(() => []);
    if (!viva() || form.uf.value !== uf) return;
    selCidade.innerHTML = '<option value="">Todas as cidades</option>' + lista.map((m) => `<option value="${esc(m.ibge)}" ${String(m.ibge) === String(atual) ? 'selected' : ''}>${esc(m.nome)}</option>`).join('');
    selCidade.disabled = false;
  };
  const localDe = (v) => { const nome = v.ibge ? selCidade.selectedOptions[0]?.textContent : ''; return nome ? `${nome}/${v.uf}` : v.uf; };
  const ler = () => { const d = Object.fromEntries(new FormData(form)); return { q: String(d.q || '').trim(), uf: d.uf || '', ibge: d.uf ? (d.ibge || '') : '', todas: d.todas === '1' ? '1' : '0', margem: Math.min(60, Math.max(0, Number(d.margem) || 0)), ordem: d.ordem || 'prazo' }; };
  async function buscar() {
    const v = ler(); opoGravar(v);
    if (v.q.length < 3) { res.innerHTML = vazio('bi-bullseye', 'Digite o que a sua empresa vende (ex.: cadeira de escritório) para ver as oportunidades abertas.'); return; }
    res.innerHTML = loading(220);
    let r; try { r = await api(`/api/oportunidades?${new URLSearchParams(v)}`); } catch (e) { if (viva()) res.innerHTML = erro(e.message); return; }
    if (!viva()) return;
    if (r.sugestoes?.length) $('#opoSug').innerHTML = r.sugestoes.filter((s) => s !== v.q).map((s) => `<button type="button" class="chip chip-brand border-0" data-s="${esc(s)}">${esc(s)}</button>`).join('');
    if (!r.itens.length) { res.innerHTML = vazio('bi-emoji-neutral', `Nenhuma ${v.todas === '1' ? 'licitação' : 'compra direta'} aberta com itens de “${esc(v.q)}”${v.uf ? ` em ${esc(localDe(v))}` : ''}. Tente um nome mais simples${v.ibge ? ' ou escolha “Todas as cidades”' : ''}${v.todas === '1' ? '' : ' ou escolha “Todas as modalidades”'}.`); return; }
    const s = r.resumo;
    res.innerHTML = `<div class="opo-resumo"><span><b>${fmtNum(r.total)}</b> abertas para “${esc(v.q)}”${v.uf ? ` em ${esc(localDe(v))}` : ''}</span><span><b>${s.comHistorico}</b> com preço pago antes para comparar</span>
      ${s.folgaMediaPct != null ? `<span>Folga média sobre o estimado: <b>${opoPct(s.folgaMediaPct)}</b></span>` : ''}</div>
      ${r.itens.map((o) => opoCartao(o, r.filtros.margem)).join('')}
      <p class="small text-muted mt-3"><i class="bi bi-info-circle"></i> Valores são estimativas feitas com compras anteriores registradas no PNCP (mediana e 1º quartil do que foi pago). O preço sugerido nunca passa do estimado pelo órgão. Confira o edital e o seu custo real antes de propor; nada aqui garante resultado.</p>`;
    res.querySelectorAll('.opo').forEach((art) => art.addEventListener('input', (e) => { if (e.target.classList.contains('opo-custo')) opoCalcular(art, r.filtros.margem); }));
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); buscar(); });
  form.uf.addEventListener('change', () => { selCidade.value = ''; carregarCidades(form.uf.value, ''); });
  form.addEventListener('change', (e) => { if (e.target.name !== 'q') buscar(); });
  $('#opoSug').addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (b) { form.q.value = b.dataset.s; buscar(); } });
  const ini = await api('/api/oportunidades?q=').catch(() => null);
  if (!viva()) return;
  if (ini?.sugestoes?.length) $('#opoSug').innerHTML = ini.sugestoes.map((x) => `<button type="button" class="chip chip-brand border-0" data-s="${esc(x)}">${esc(x)}</button>`).join('');
  if (!f.q && ini?.sugestoes?.length) { form.q.value = ini.sugestoes[0]; }
  if (f.uf) await carregarCidades(f.uf, f.ibge);
  if (!viva()) return;
  buscar();
}

function pgAgente() {
  view.innerHTML = `${cabecalho('Agente de preços', 'Diga o produto ou serviço. O agente pesquisa nas licitações quanto o governo pagou, quem ganhou e com que desconto.')}
    ${USUARIO ? '' : pedirLogin('Entre para usar o agente.')}
    <div class="panel p-3 mb-3"><form id="fAgente" class="d-flex gap-2"><input class="form-control" id="qAgente" maxlength="600" autocomplete="off" placeholder="Ex.: quanto o governo paga por papel A4 em SC? / quem vende mais merenda escolar?"><button class="btn btn-primary text-nowrap"><i class="bi bi-search"></i> Pesquisar</button></form>
      <div class="d-flex flex-wrap gap-2 mt-2">${['papel A4 em Santa Catarina', 'cartucho HP 664', 'uniforme escolar', 'locação de ônibus', 'merenda escolar em SP'].map((t) => `<button type="button" class="btn btn-sm btn-outline-secondary" data-ex="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>
    <div id="chatAgente"></div>`;
  agenteHistorico = [];
  const chat = $('#chatAgente'), f = $('#fAgente');
  const tabela = (d) => !d?.registros?.length ? '' : `<div class="small fw-semibold mt-3 mb-1">Últimos preços pagos</div><div class="table-responsive"><table class="table table-sm small align-middle">
    <thead><tr class="text-muted"><th>Data</th><th>Órgão</th><th>Item</th><th class="text-end">Qtd</th><th class="text-end">Preço pago</th><th>Vencedor</th><th></th></tr></thead><tbody>${d.registros.map((x) => `<tr${x.foraDaFaixa ? ' class="text-muted" title="Preço fora da faixa normal desta unidade (possível erro ou item diferente)"' : ''}><td class="text-nowrap">${esc(fmtDia(x.data))}</td>
      <td>${esc(x.orgao)}<div class="text-muted">${esc(x.cidade || '')}/${esc(x.uf || '')}</div></td><td>${esc(String(x.descricao).slice(0, 110))}</td><td class="text-end">${fmtNum(x.quantidade)} ${esc(String(x.unidade || '').toLowerCase())}</td>
      <td class="text-end fw-semibold text-nowrap">${fmtR(x.valorPago)}${x.valorEstimado ? `<div class="text-muted fw-normal">est. ${fmtR(x.valorEstimado)}</div>` : ''}</td><td>${esc(x.vencedor || '')}</td>
      <td class="text-nowrap">${x.licitacaoId ? `<a href="#licitacao?id=${encodeURIComponent(x.licitacaoId)}" target="_blank" rel="noopener">Itens e edital</a>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  const resumo = (d) => !d ? '' : `<div class="row g-2 mt-1">${(d.precosPorUnidade || []).map((u) => `<div class="col-12 col-md-6"><div class="border rounded p-2 small"><div class="fw-semibold">Por ${esc(String(u.unidade || 'unidade').toLowerCase())} · ${fmtNum(u.compras)} compras</div>
      <div>Mediana <b>${fmtR(u.mediana)}</b> · faixa usual ${fmtR(u.minimo)} a ${fmtR(u.maximo)}${u.valoresExtremosDescartados ? ` <span class="text-muted">(${u.valoresExtremosDescartados} valor(es) extremo(s) ignorado(s))</span>` : ''}</div><div class="text-muted">Média sem extremos ${fmtR(u.mediaSemExtremos)}${u.descontoMedioSobreEstimado != null ? ` · desconto médio ${fmtNum(u.descontoMedioSobreEstimado)}%` : ''}</div></div></div>`).join('')}</div>
    ${d.principaisVencedores?.length ? `<div class="small mt-2"><span class="fw-semibold">Quem mais ganha:</span> ${d.principaisVencedores.slice(0, 5).map((v) => `${esc(v.nome)} (${v.compras})`).join(' · ')}</div>` : ''}
    <div class="small text-muted mt-1">Fonte: ${esc(d.fonte)}${d.amostra?.limpeza?.foraDoFoco ? ` · ${d.amostra.limpeza.foraDoFoco} item(ns) fora do assunto removido(s)` : ''}${d.amostra?.licitacoesAnalisadas ? ` · ${fmtNum(d.amostra.licitacoesAnalisadas)} licitações` : ''}. Para gráficos e filtros, abra em <a href="#mercado?${new URLSearchParams({ termo: d.termo, uf: d.uf && d.uf !== 'Brasil' ? d.uf : '' })}">Análise de mercado</a>.</div>`;
  const bolha = (cls, html) => { const el = document.createElement('div'); el.className = `panel p-3 mb-3 ${cls}`; el.innerHTML = html; chat.append(el); el.scrollIntoView({ block: 'nearest' }); return el; };
  async function perguntar(texto) {
    if (!USUARIO) return;
    bolha('', `<div class="small text-muted mb-1">Você</div><div style="color:var(--ink)">${esc(texto)}</div>`);
    const esp = bolha('', '<span class="spinner-border spinner-border-sm"></span> Pesquisando nas licitações… (pode levar até 1 ou 2 minutos)');
    f.querySelector('button').disabled = true;
    try {
      const r = await api('/api/agente/precos', { method: 'POST', body: { mensagem: texto, historico: agenteHistorico } });
      agenteHistorico.push({ role: 'user', content: texto }, { role: 'assistant', content: r.resposta || `Pesquisei ${r.dados?.termo || texto}.` });
      esp.innerHTML = `<div class="small text-muted mb-1"><i class="bi bi-robot"></i> Agente</div><div class="small" style="color:var(--ink)">${r.resposta ? mdSimples(r.resposta) : ''}</div>${resumo(r.dados)}${tabela(r.dados)}
        ${r.semIA ? '<div class="alert alert-light border small mt-2 mb-0">A IA ainda não foi ligada (falta a chave no servidor), então mostrei só os números da pesquisa. Com a IA, o agente explica e responde perguntas de acompanhamento.</div>' : ''}`;
    } catch (e) { esp.innerHTML = erro(e.message); }
    f.querySelector('button').disabled = false;
  }
  f.addEventListener('submit', (e) => { e.preventDefault(); const t = $('#qAgente').value.trim(); if (t.length < 3) return; $('#qAgente').value = ''; perguntar(t); });
  view.querySelectorAll('[data-ex]').forEach((b) => { b.onclick = () => perguntar(b.dataset.ex); });
}

/* ---------- Equipe de agentes: preços + margem e demanda + marketing, com um juiz que confere tudo ---------- */
function pgEquipe() {
  view.innerHTML = `${cabecalho('Equipe de agentes', 'Diga o produto ou serviço. O agente de preços pesquisa, o de margem e demanda avalia, o de marketing monta a campanha e o juiz confere se todos trabalharam certo.')}
    ${USUARIO ? '' : pedirLogin('Entre para usar a equipe de agentes.')}
    <div class="panel p-3 mb-3"><form id="fEquipe" class="row g-2">
      <div class="col-lg-6"><input class="form-control" name="pedido" required maxlength="300" placeholder="Produto ou serviço (ex.: papel A4, uniforme escolar, merenda)"></div>
      <div class="col-6 col-lg-2"><select class="form-select" name="uf">${opts(Object.fromEntries(META.ufs.map((u) => [u, u])), '', 'Brasil todo')}</select></div>
      <div class="col-6 col-lg-2"><input class="form-control" name="custo" inputmode="decimal" placeholder="Seu custo (R$/un)" title="Opcional: com o custo, o agente calcula sua margem"></div>
      <div class="col-lg-2 d-grid"><button class="btn btn-primary"><i class="bi bi-play-fill"></i> Rodar equipe</button></div></form>
      <div class="small text-muted mt-2">Leva de 2 a 6 minutos. Sem o custo, o agente mostra as faixas de preço e o custo máximo para cada margem.</div></div>
    <div id="resEquipe"></div>`;
  const out = $('#resEquipe'), f = $('#fEquipe');
  const COR = { 'APROVADO': 'success', 'APROVADO COM RESSALVAS': 'warning', 'REPROVADO': 'danger' };
  const nota = (n) => (Number.isFinite(Number(n)) ? `${Number(n).toFixed(1).replace('.', ',')}/10` : '—');
  const desenhar = (r) => {
    const j = r.juiz || {}, c = r.calculos || {}, cor = COR[j.veredito] || 'secondary';
    const ag = (k, nome, ic) => { const a = j.agentes?.[k]; return a ? `<div class="col-md-6"><div class="border rounded p-2 small h-100"><div class="fw-semibold"><i class="bi ${ic}"></i> ${nome}: <span class="text-${a.aprovado ? 'success' : 'danger'}">${a.aprovado ? 'trabalhou certo' : 'precisa corrigir'}</span> · ${nota(a.nota)}</div><div class="text-muted">${esc(a.resumo || '')}</div></div></div>` : ''; };
    const kpi = (t, v) => v == null ? '' : `<div class="col-6 col-md-3"><div class="small text-muted">${t}</div><div class="fw-semibold" style="color:var(--ink)">${v}</div></div>`;
    const fp = c.faixaDePreco, mg = c.margem, dm = c.demanda || {};
    const numeros = `<div class="panel p-3 mb-3"><div class="fw-semibold mb-2"><i class="bi bi-calculator"></i> Números (calculados pelo sistema, sem IA)</div><div class="row g-2">
      ${kpi('Compras na amostra', dm.comprasNaAmostra != null ? fmtNum(dm.comprasNaAmostra) : null)}${kpi('Compradores distintos', dm.compradoresDistintos ? fmtNum(dm.compradoresDistintos) : null)}${kpi('Abertas agora', dm.abertasAgora != null ? fmtNum(dm.abertasAgora) : null)}${kpi('Concorrência', dm.concorrencia ? esc(dm.concorrencia) : null)}
      ${fp ? kpi(`Preço agressivo (por ${esc(c.unidade || 'un')})`, fmtR(fp.agressivo)) + kpi('Preço competitivo', fmtR(fp.competitivo)) + kpi('Mediana', fmtR(fp.mediana)) + kpi('Desconto médio s/ estimado', fp.descontoMedioSobreEstimado != null ? `${fmtNum(fp.descontoMedioSobreEstimado)}%` : null) : ''}
      ${mg ? kpi('Margem no preço competitivo', `${fmtNum(mg.noCompetitivo.margemPct)}% (${fmtR(mg.noCompetitivo.margemUnitaria)}/un)`) + kpi('Margem no agressivo', `${fmtNum(mg.noAgressivo.margemPct)}%`) + kpi('Viável?', esc(mg.viavel)) : ''}</div></div>`;
    if (r.semIA) { out.innerHTML = `${numeros}<div class="alert alert-light border small">A IA ainda não foi ligada (falta a chave no servidor): mostrei só os números. Com a IA, entram o agente de margem e demanda, o de marketing e o juiz.</div>`; return; }
    out.innerHTML = `<div class="panel p-3 mb-3 border-${cor}"><div class="d-flex flex-wrap align-items-center gap-2 mb-2"><span class="badge text-bg-${cor} fs-6"><i class="bi bi-hammer"></i> Juiz: ${esc(j.veredito || '—')}</span>
        ${r.historico?.length > 1 ? `<span class="chip chip-amber">refeito após correção do juiz</span>` : ''}</div>
      <div style="color:var(--ink)">${esc(j.decisao || '')}</div>
      <div class="row g-2 mt-1">${ag('margem_demanda', 'Margem e demanda', 'bi-graph-up-arrow')}${ag('marketing', 'Marketing', 'bi-megaphone')}</div>
      ${j.criterios?.length ? `<div class="small mt-3 fw-semibold">Critérios</div><div class="row g-1 small">${j.criterios.map((k) => `<div class="col-md-6"><b>${nota(k.nota)}</b> ${esc(k.nome)} <span class="text-muted">— ${esc(k.comentario || '')}</span></div>`).join('')}</div>` : ''}
      ${j.problemas?.length ? `<div class="small mt-3 fw-semibold">Problemas que o juiz apontou</div>${j.problemas.map((p) => `<div class="small"><span class="badge text-bg-${p.gravidade === 'alta' ? 'danger' : p.gravidade === 'media' ? 'warning' : 'secondary'}">${esc(p.gravidade)}</span> <b>${p.agente === 'marketing' ? 'Marketing' : 'Margem e demanda'}:</b> ${esc(p.descricao)} <span class="text-muted">→ ${esc(p.correcao || '')}</span></div>`).join('')}` : '<div class="small text-success mt-2">Nenhum problema apontado.</div>'}
      ${j.problemasRodada1?.length ? `<details class="small mt-2"><summary>O que o juiz mandou corrigir na 1ª rodada (${j.problemasRodada1.length})</summary>${j.problemasRodada1.map((p) => `<div>• ${esc(p.descricao)} → ${esc(p.correcao || '')}</div>`).join('')}</details>` : ''}
      ${r.checagensAutomaticas?.length ? `<details class="small mt-2"><summary>Checagens automáticas (${r.checagensAutomaticas.length})</summary>${r.checagensAutomaticas.map((x) => `<div>• ${esc(x)}</div>`).join('')}</details>` : ''}</div>
      ${numeros}
      <div class="panel p-3 mb-3 small"><div class="fw-semibold mb-1"><i class="bi bi-graph-up-arrow"></i> Agente de margem e demanda</div>${mdSimples(r.margemDemanda)}</div>
      <div class="panel p-3 mb-3 small"><div class="d-flex justify-content-between"><div class="fw-semibold mb-1"><i class="bi bi-megaphone"></i> Agente de marketing</div><button class="btn btn-sm btn-ghost" id="cpMkt"><i class="bi bi-clipboard"></i> Copiar</button></div>${mdSimples(r.marketing)}</div>
      <div class="small text-muted">Fonte dos preços: ${esc(r.dados?.fonte || '')}${r.dados?.amostra?.licitacoesAnalisadas ? ` · ${fmtNum(r.dados.amostra.licitacoesAnalisadas)} licitações` : ''}. Conteúdo gerado por IA: confira antes de publicar.</div>`;
    $('#cpMkt')?.addEventListener('click', async (e) => { try { await navigator.clipboard.writeText(r.marketing); e.currentTarget.innerHTML = '<i class="bi bi-check2"></i> Copiado'; } catch { prompt('Copie:', r.marketing); } });
  };
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); if (!USUARIO) return;
    const d = Object.fromEntries(new FormData(f)), bt = f.querySelector('button'); bt.disabled = true;
    out.innerHTML = '<div class="panel p-4 text-center"><div class="spinner-border text-primary mb-3"></div><div class="fw-semibold" id="etapaEq">Iniciando…</div></div>';
    const rota = location.hash;
    try {
      let j = await api('/api/agentes/equipe', { method: 'POST', body: { pedido: d.pedido, uf: d.uf, custo: d.custo } });
      while (j.status === 'rodando') {
        if (location.hash !== rota) return;
        const el = $('#etapaEq'); if (el) el.textContent = j.etapa;
        await new Promise((r) => setTimeout(r, 2500));
        j = await api(`/api/agentes/equipe/${j.id}`);
      }
      if (j.status === 'erro') out.innerHTML = erro(j.erro); else desenhar(j.resultado);
    } catch (er) { out.innerHTML = erro(er.message); }
    bt.disabled = false;
  });
}

function pgPerto(params) {
  const p = { raio: '50', q: '', pagina: '1', ...params };
  view.innerHTML = `${cabecalho('Perto de você', 'Licitações abertas nos municípios ao seu redor. Sua localização não é salva.')}${atalhosBusca('perto')}
    <form class="filters" id="fPerto">
      <div class="row g-2 align-items-center">
        <div class="col-lg-5"><input class="form-control" name="q" value="${esc(p.q)}" placeholder="Palavra-chave (opcional)"></div>
        <div class="col-6 col-lg-3"><select class="form-select" name="raio">${opts({ 20: 'Até 20 km', 50: 'Até 50 km', 100: 'Até 100 km', 200: 'Até 200 km', 400: 'Até 400 km' }, p.raio, 'Raio').replace('<option value="">Raio</option>', '')}</select></div>
        <div class="col-6 col-lg-4 d-grid"><button class="btn btn-primary"><i class="bi bi-crosshair"></i> Usar minha localização</button></div>
      </div>
    </form>
    <div id="res">${p.lat ? loading(300) : vazio('bi-geo-alt', 'Clique em "Usar minha localização" para ver as licitações por perto.')}</div>`;

  $('#fPerto').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    if (!navigator.geolocation) { $('#res').innerHTML = erro('Seu navegador não permite localização.'); return; }
    $('#res').innerHTML = '<p class="text-muted"><span class="spinner-border spinner-border-sm"></span> Obtendo sua localização…</p>';
    navigator.geolocation.getCurrentPosition(
      (pos) => { location.hash = 'perto?' + new URLSearchParams({ ...fd, lat: pos.coords.latitude.toFixed(3), lon: pos.coords.longitude.toFixed(3) }); },
      () => { $('#res').innerHTML = erro('Não foi possível obter sua localização. Autorize o acesso no navegador.'); },
      { timeout: 15000 });
  });

  if (!p.lat) return;
  const viva = paginaViva();
  api('/api/perto?' + new URLSearchParams({ ...p, tam: 20 })).then((r) => {
    if (!viva()) return;
    $('#res').innerHTML = `<div class="result-count"><span><b>${fmtNum(r.total)}</b> licitação(ões) em ${fmtNum(r.municipios)} município(s) até ${esc(p.raio)} km${r.cidadeMaisProxima ? ` de <b>${esc(r.cidadeMaisProxima)}</b>` : ''}</span></div>
      <div id="lista">${r.items.map((it) => cardLicitacao(it, p.q)).join('') || vazio('bi-geo', 'Nenhuma licitação aberta por perto. Tente um raio maior.')}</div>
      ${paginacao(r.total, Number(p.pagina), 20, (n) => '#perto?' + new URLSearchParams({ ...p, pagina: n }))}`;
    bindLista($('#lista'), r.items);
  }).catch((e) => { $('#res').innerHTML = erro(e.message); });
}

async function pgFavoritos() {
  view.innerHTML = `${cabecalho('Favoritos', 'Licitações que você salvou para acompanhar.')}<div id="lista"></div>`;
  if (!USUARIO) { $('#lista').innerHTML = pedirLogin('Entre na sua conta para salvar e ver suas licitações favoritas.'); return; }
  const viva = paginaViva();
  const items = await api('/api/favoritos').catch(() => []);
  if (!viva()) return;
  $('#lista').innerHTML = items.map((it) => cardLicitacao(it)).join('') || vazio('bi-star', 'Clique na estrela de uma licitação para salvá-la aqui.');
  bindLista($('#lista'), items);
}

async function pgAlertas(params) {
  view.innerHTML = `${cabecalho('Alertas', 'Receba por e-mail ou WhatsApp as novas licitações que combinam com sua empresa.')}<div id="corpo"></div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Crie uma conta grátis para receber alertas de licitações.'); return; }
  const ufMap = Object.fromEntries(META.ufs.map((u) => [u, u]));
  const podeWpp = USUARIO.planoInfo.whatsapp;
  $('#corpo').innerHTML = `
    <div class="filters mb-3" id="radarCnpj">
      <div class="fw-semibold mb-1" style="color:var(--ink)"><i class="bi bi-whatsapp text-success"></i> Radar por CNPJ</div>
      <div class="small text-muted mb-2">Digite o CNPJ da empresa: o sistema descobre o ramo dela e acha as licitações abertas. Você confere e manda pelo WhatsApp.</div>
      <div class="row g-2">
        <div class="col-lg-4"><input class="form-control" id="rcCnpj" inputmode="numeric" placeholder="CNPJ (ex.: 00.000.000/0001-00)"></div>
        <div class="col-6 col-lg-3"><select class="form-select" id="rcUf"><option value="">Estado da empresa</option><option value="BR">Brasil todo</option>${META.ufs.map((u) => `<option value="${u}">${u}</option>`).join('')}</select></div>
        <div class="col-6 col-lg-2"><button class="btn btn-primary w-100" id="rcBuscar" type="button"><i class="bi bi-search"></i> Buscar</button></div>
      </div>
      <div id="rcRes" class="mt-3"></div>
    </div>
    <form class="filters" id="fAlerta">
      <div class="fw-semibold mb-2" style="color:var(--ink)">Novo alerta</div>
      <div class="row g-2">
        <div class="col-lg-4"><input class="form-control" name="q" value="${esc(params.q || '')}" placeholder="Palavra-chave (ex.: material de limpeza)"></div>
        <div class="col-6 col-lg-2"><select class="form-select" name="uf">${opts(ufMap, params.uf, 'Todos os estados')}</select></div>
        <div class="col-6 col-lg-2"><select class="form-select" name="modalidade">${opts(META.modalidades, params.modalidade, 'Todas modalidades')}</select></div>
        <div class="col-6 col-lg-2"><input class="form-control" name="valorMin" type="number" min="0" value="${esc(params.valorMin || '')}" placeholder="Valor mín. R$"></div>
        <div class="col-6 col-lg-2"><input class="form-control" name="valorMax" type="number" min="0" value="${esc(params.valorMax || '')}" placeholder="Valor máx. R$"></div>
      </div>
      <div class="d-flex flex-wrap align-items-center gap-3 mt-3">
        <div class="form-check"><input class="form-check-input" type="checkbox" name="porEmail" id="cEmail" checked><label class="form-check-label" for="cEmail">E-mail <span class="text-muted">(${esc(USUARIO.email)})</span></label></div>
        <div class="form-check"><input class="form-check-input" type="checkbox" name="porWhatsapp" id="cWpp" ${podeWpp && USUARIO.whatsappConfigurado ? '' : 'disabled'}>
          <label class="form-check-label" for="cWpp">WhatsApp
          ${!podeWpp ? '<a href="#planos" class="chip chip-amber">Pro</a>' : !USUARIO.whatsappConfigurado ? '<a href="#conta" class="small">configurar</a>' : `<span class="text-muted">(${esc(USUARIO.whatsapp)})</span>`}</label></div>
        <button class="btn btn-primary ms-auto"><i class="bi bi-bell"></i> Criar alerta</button>
      </div>
      <div class="form-check mt-2"><input class="form-check-input" type="checkbox" name="desertas" id="cDesertas" ${params.desertas ? 'checked' : ''}>
        <label class="form-check-label" for="cDesertas">Avisar também <b>itens desertos ou fracassados</b> com essa palavra-chave
        <span class="text-muted small">— licitações que ficaram sem vencedor; o órgão costuma repetir e a concorrência é pequena</span></label></div>
      <div class="d-flex flex-wrap align-items-center gap-2 mt-2">
        <label class="small fw-semibold" for="cCliente"><i class="bi bi-people"></i> Cliente</label>
        <select class="form-select form-select-sm" style="width:auto;max-width:280px" name="clienteId" id="cCliente"><option value="">Nenhum (só avisar para mim)</option></select>
        <span class="text-muted small">— as licitações desse alerta entram sozinhas na lista de licitações do cliente (as que já estão abertas e as novas).</span></div>
      <div id="msgAlerta" class="mt-2"></div>
    </form>
    <div id="radarFilaGeral"></div>
    <h2 class="section-title">Meus alertas <span class="small text-muted fw-normal" id="qtdAlertas"></span></h2><div id="listaAlertas">${loading(80)}</div>`;
  const filaRadar = async () => { const l = await api('/api/radar/fila').catch(() => []), el = $('#radarFilaGeral'); if (!el) return; el.innerHTML = l.length ? `<div class="panel p-3 mb-3"><div class="fw-semibold mb-2"><i class="bi bi-broadcast"></i> Radares da semana prontos para enviar (${l.length})</div>${radarFilaHtml(l)}</div>` : ''; if (l.length) radarFilaLigar(el, l, filaRadar); };
  filaRadar();
  // Radar por CNPJ: busca a empresa e as licitações do ramo; mostra a mensagem para conferir e abre o WhatsApp
  (() => {
    const cnpj = $('#rcCnpj'), res = $('#rcRes');
    cnpj.addEventListener('input', () => { const d = cnpj.value.replace(/\D/g, '').slice(0, 14); cnpj.value = d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2'); });
    const buscar = async () => {
      const bt = $('#rcBuscar'), html = bt.innerHTML; bt.disabled = true; bt.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Buscando…'; res.innerHTML = '';
      try {
        const r = await api('/api/radar/cnpj?' + new URLSearchParams({ cnpj: cnpj.value, uf: $('#rcUf').value }));
        const e = r.empresa;
        const quem = e ? `<div class="mb-2"><b>${esc(e.fantasia || e.razao)}</b> <span class="text-muted small">${esc(e.razao && e.fantasia ? e.razao + ' · ' : '')}${esc(e.cidade)}/${esc(e.uf)} · ${esc(e.atividade)}${e.situacao && !/ativa/i.test(e.situacao) ? ` · <span class="text-danger">${esc(e.situacao)}</span>` : ''}</span></div>` : '';
        if (!r.ok) { res.innerHTML = `${quem}<div class="alert alert-warning mb-0">${esc(r.motivo)}</div>`; return; }
        res.innerHTML = `${quem}<div class="small mb-2">Ramo: <b>${esc(r.ramos.join(' / '))}</b> · ${fmtNum(r.total)} licitações abertas${r.uf === 'BR' ? ' no Brasil' : ` em ${esc(r.uf)}`}</div>
          <ul class="small ps-3 mb-2">${r.itens.slice(0, 5).map((x) => `<li>${esc(String(x.objeto || '').slice(0, 110))} — ${esc(x.municipio)}/${esc(x.uf)}${x.valor ? ` · ${esc(fmtMoeda(x.valor))}` : ''}</li>`).join('')}</ul>
          <label class="form-label small mb-1">Mensagem (pode editar antes de enviar)</label>
          <textarea class="form-control form-control-sm mb-2" rows="9" id="rcTexto">${esc(r.texto)}</textarea>
          <div class="row g-2 align-items-center"><div class="col-sm-5"><input class="form-control" id="rcTel" inputmode="tel" placeholder="WhatsApp com DDD" value="${esc(r.telefone || radarTelSalvo())}"></div>
            <div class="col-auto"><button class="btn btn-success" id="rcWpp" type="button"><i class="bi bi-whatsapp"></i> Enviar pelo WhatsApp</button></div>
            <div class="col-auto"><button class="btn btn-ghost" id="rcCopiar" type="button"><i class="bi bi-clipboard"></i> Copiar</button></div></div>
          <div class="form-text">${r.telefone ? 'Telefone tirado da Receita: confira se é o WhatsApp certo.' : 'A Receita não tem celular desta empresa: digite o WhatsApp.'}</div>`;
        $('#rcWpp').addEventListener('click', () => {
          const num = radarNumero($('#rcTel').value); if (!num) { toast('Digite o WhatsApp com DDD (10 ou 11 números)'); return; }
          try { localStorage.setItem('radarTesteTel', num); } catch { /* sem armazenamento */ }
          abrirWhats(linkWhats(num, $('#rcTexto').value, modoWhats()), modoWhats());
        });
        $('#rcCopiar').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#rcTexto').value); toast('Mensagem copiada'); } catch { $('#rcTexto').select(); document.execCommand('copy'); } });
      } catch (err) { res.innerHTML = `<div class="alert alert-danger mb-0">${esc(err.message)}</div>`; } finally { bt.disabled = false; bt.innerHTML = html; }
    };
    $('#rcBuscar').addEventListener('click', buscar);
    cnpj.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); buscar(); } });
  })();

  const viva = paginaViva();
  api('/api/clientes').then((cs) => { const sel = $('#cCliente'); if (sel) sel.insertAdjacentHTML('beforeend', (cs.clientes || cs || []).filter((c) => c.status !== 'encerrado').map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join('')); }).catch(() => {});
  const carregar = async () => {
    const list = await api('/api/alertas');
    if (!viva()) return;
    $('#qtdAlertas').textContent = `${list.length} de ${USUARIO.planoInfo.maxAlertas} no plano ${USUARIO.planoInfo.nome}`;
    $('#listaAlertas').innerHTML = list.length ? `<div class="panel">${list.map((a, i) => `
      <div class="d-flex flex-wrap align-items-center gap-3 p-3 ${i ? 'border-top' : ''}">
        <span class="ico tone-brand rounded-3 d-grid" style="width:38px;height:38px;place-items:center"><i class="bi bi-bell"></i></span>
        <div class="flex-grow-1"><div class="fw-semibold" style="color:var(--ink)">${esc(a.descricao)}</div>
          <small class="text-muted">${a.cliente_nome ? `<span class="chip chip-green"><i class="bi bi-people"></i> para o cliente ${esc(a.cliente_nome)}</span> ` : ''}${a.desertas ? '<span class="chip chip-amber">+ desertas</span> ' : ''}${[a.por_email && 'E-mail', a.por_whatsapp && 'WhatsApp'].filter(Boolean).join(' e ') || (a.cliente_nome ? 'sem aviso (só alimenta o cliente)' : '')} · verificado ${fmtData(a.ultima_verificacao && a.ultima_verificacao + 'Z')}</small></div>
        <div class="input-group input-group-sm" style="width:290px" title="Encaminhar as licitações abertas deste alerta por WhatsApp"><input class="form-control" inputmode="tel" data-alerta-tel="${a.id}" placeholder="WhatsApp (DDD + número)" value="${esc(celularWhats(a.cliente_telefone) || radarTelSalvo())}"><button class="btn btn-success" data-alerta-wpp="${a.id}"><i class="bi bi-whatsapp"></i> Enviar</button></div>
        <a class="btn btn-sm btn-ghost" href="#busca?${new URLSearchParams({ q: a.q, uf: a.uf, modalidade: a.modalidade, valorMin: a.valor_min || '', valorMax: a.valor_max || '' })}">Ver</a>
        <button class="btn btn-sm btn-ghost text-danger" data-del="${a.id}" aria-label="Excluir"><i class="bi bi-trash"></i></button>
      </div>`).join('')}</div>` : vazio('bi-bell', 'Nenhum alerta ainda. Crie o primeiro acima.');
  };
  $('#listaAlertas').addEventListener('click', async (e) => {
    const w = e.target.closest('[data-alerta-wpp]');
    if (w) { w.disabled = true; try { await radarEnviar(`/api/alertas/${w.dataset.alertaWpp}/whatsapp`, $(`[data-alerta-tel="${w.dataset.alertaWpp}"]`).value); } catch (er) { toast(er.message); } finally { w.disabled = false; } return; }
    const b = e.target.closest('[data-del]');
    if (b && confirm('Excluir este alerta?')) { await api(`/api/alertas/${b.dataset.del}`, { method: 'DELETE' }); carregar(); }
  });
  $('#fAlerta').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, btn = e.submitter; btn.disabled = true;
    try {
      const body = { q: f.q.value, uf: f.uf.value, modalidade: f.modalidade.value, valorMin: f.valorMin.value, valorMax: f.valorMax.value, porEmail: f.porEmail.checked, porWhatsapp: f.porWhatsapp.checked, desertas: f.desertas.checked, clienteId: f.clienteId.value };
      const a = await api('/api/alertas', { method: 'POST', body });
      $('#msgAlerta').innerHTML = `<div class="alert alert-success mb-0">Alerta criado. Hoje há ${fmtNum(a.abertasAgora)} licitações abertas com esses filtros${a.nocliente ? `; <b>${fmtNum(a.nocliente)}</b> já entraram na lista do cliente${a.abertasAgora > a.nocliente ? ' (limite de 200 de uma vez: use filtros mais específicos para listas menores)' : ''}` : ''}; você receberá as <b>novas</b>${body.desertas ? ' e os itens que ficarem desertos ou fracassados' : ''}.</div>`;
      carregar();
    } catch (err) { $('#msgAlerta').innerHTML = erro(err.message); } finally { btn.disabled = false; }
  });
  carregar().catch((e) => { $('#listaAlertas').innerHTML = erro(e.message); });
}

const logoGrande = `<img src="logo.svg" width="44" height="44" alt="" class="mb-3">`;

function pgEntrar(params) {
  if (USUARIO) { location.hash = params.volta || 'painel'; return; }
  const cad = params.aba === 'cadastro' && !META?.privado;
  view.innerHTML = `<div class="auth-wrap"><div class="auth-card">
      <div class="text-center">${logoGrande}<h1 class="page-title fs-4">${cad ? 'Crie sua conta grátis' : 'Bem-vindo de volta'}</h1>
      <p class="page-sub mb-4">${cad ? 'Comece a receber alertas de licitações em minutos.' : 'Entre para ver seus alertas e favoritos.'}</p></div>
      <ul class="nav nav-pills nav-fill mb-4 p-1 rounded-3 ${META?.privado ? 'd-none' : ''}" style="background:var(--bg)" role="tablist">
        <li class="nav-item"><button class="nav-link ${cad ? '' : 'active'}" data-bs-toggle="pill" data-bs-target="#tLogin">Entrar</button></li>
        <li class="nav-item"><button class="nav-link ${cad ? 'active' : ''}" data-bs-toggle="pill" data-bs-target="#tCad">Criar conta</button></li>
      </ul>
      <div class="tab-content">
        <form class="tab-pane fade ${cad ? '' : 'show active'}" id="tLogin">
          <div class="mb-3"><label class="form-label small fw-medium">E-mail</label><input class="form-control" type="email" name="email" required autocomplete="email"></div>
          <div class="mb-2"><label class="form-label small fw-medium">Senha</label><input class="form-control" type="password" name="senha" required autocomplete="current-password"></div>
          <div class="text-end mb-3"><a href="#esqueci" class="small">Esqueci minha senha</a></div>
          <button class="btn btn-primary w-100">Entrar</button>
        </form>
        <form class="tab-pane fade ${cad ? 'show active' : ''}" id="tCad">
          <div class="mb-3"><label class="form-label small fw-medium">Nome</label><input class="form-control" name="nome" required autocomplete="name"></div>
          <div class="mb-3"><label class="form-label small fw-medium">E-mail</label><input class="form-control" type="email" name="email" required autocomplete="email"></div>
          <div class="mb-3"><label class="form-label small fw-medium">Senha <span class="text-muted fw-normal">(mín. 8 caracteres)</span></label><input class="form-control" type="password" name="senha" minlength="8" required autocomplete="new-password"></div>
          <div class="form-check mb-3 small"><input class="form-check-input" type="checkbox" name="aceite" id="cAceite" required>
            <label class="form-check-label text-muted" for="cAceite">Li e concordo com os <a href="#termos" target="_blank">Termos de Uso</a> e a <a href="#privacidade" target="_blank">Política de Privacidade</a></label></div>
          <button class="btn btn-primary w-100">Criar conta</button>
        </form>
      </div>
      <div id="msgAuth" class="mt-3"></div>
    </div></div>`;
  const enviar = (url) => async (e) => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true;
    try {
      await api(url, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      await carregarUsuario();
      location.hash = params.volta || 'painel';
    } catch (err) { $('#msgAuth').innerHTML = erro(err.message); } finally { btn.disabled = false; }
  };
  $('#tLogin').addEventListener('submit', enviar('/api/login'));
  $('#tCad').addEventListener('submit', enviar('/api/cadastro'));
}

function pgEsqueci() {
  view.innerHTML = `<div class="auth-wrap"><div class="auth-card">
      <div class="text-center">${logoGrande}<h1 class="page-title fs-4">Esqueceu a senha?</h1>
      <p class="page-sub mb-4">Informe seu e-mail e enviaremos um link para criar uma nova senha.</p></div>
      <form id="fEsqueci">
        <div class="mb-3"><label class="form-label small fw-medium">E-mail</label><input class="form-control" type="email" name="email" required autocomplete="email"></div>
        <button class="btn btn-primary w-100">Enviar link</button>
      </form>
      <div id="msgEsq" class="mt-3"></div>
      <div class="text-center mt-3"><a href="#entrar" class="small"><i class="bi bi-arrow-left"></i> Voltar para o login</a></div>
    </div></div>`;
  $('#fEsqueci').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true;
    try {
      const r = await api('/api/senha/esqueci', { method: 'POST', body: { email: e.target.email.value } });
      $('#msgEsq').innerHTML = `<div class="alert alert-success mb-0">${esc(r.mensagem)}</div>`;
      e.target.reset();
    } catch (err) { $('#msgEsq').innerHTML = erro(err.message); } finally { btn.disabled = false; }
  });
}

function pgRedefinir(params) {
  if (!params.token) { location.hash = 'esqueci'; return; }
  view.innerHTML = `<div class="auth-wrap"><div class="auth-card">
      <div class="text-center">${logoGrande}<h1 class="page-title fs-4">Criar nova senha</h1>
      <p class="page-sub mb-4">Escolha uma senha com pelo menos 8 caracteres.</p></div>
      <form id="fRedef">
        <div class="mb-3"><label class="form-label small fw-medium">Nova senha</label><input class="form-control" type="password" name="senha" minlength="8" required autocomplete="new-password"></div>
        <div class="mb-3"><label class="form-label small fw-medium">Repita a nova senha</label><input class="form-control" type="password" name="senha2" minlength="8" required autocomplete="new-password"></div>
        <button class="btn btn-primary w-100">Salvar nova senha</button>
      </form>
      <div id="msgRedef" class="mt-3"></div>
    </div></div>`;
  $('#fRedef').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.senha.value !== f.senha2.value) { $('#msgRedef').innerHTML = erro('As senhas não são iguais.'); return; }
    const btn = e.submitter; btn.disabled = true;
    try {
      await api('/api/senha/redefinir', { method: 'POST', body: { token: params.token, senha: f.senha.value } });
      history.replaceState(null, '', '#painel'); // tira o token da barra de endereço
      await carregarUsuario();
      toast('Senha alterada. Você já está conectado.');
      router();
    } catch (err) { $('#msgRedef').innerHTML = erro(err.message); } finally { btn.disabled = false; }
  });
}

function pgConta() {
  view.innerHTML = `${cabecalho('Minha conta')}<div id="corpo"></div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para ver sua conta.'); return; }
  $('#corpo').innerHTML = `<div class="row g-4">
    <div class="col-lg-6"><form class="panel p-4 h-100" id="fPerfil">
      <div class="d-flex align-items-center gap-3 mb-4"><span class="avatar" style="width:48px;height:48px;font-size:1.1rem">${esc(USUARIO.nome.trim()[0]?.toUpperCase() || '?')}</span>
        <div><div class="fw-semibold" style="color:var(--ink)">${esc(USUARIO.nome)}</div><div class="small text-muted">${esc(USUARIO.email)} · <a href="#planos" class="chip ${USUARIO.plano === 'pro' ? 'chip-amber' : ''}" title="Ver planos">${esc(USUARIO.planoInfo.nome)}</a></div></div></div>
      <div class="mb-3"><label class="form-label small fw-medium">Nome</label><input class="form-control" name="nome" value="${esc(USUARIO.nome)}"></div>
      <div class="small fw-medium mb-2">Alterar senha</div>
      <div class="row g-2"><div class="col"><input class="form-control" type="password" name="senhaAtual" placeholder="Senha atual" autocomplete="current-password"></div>
        <div class="col"><input class="form-control" type="password" name="novaSenha" placeholder="Nova senha" autocomplete="new-password"></div></div>
      <div class="d-flex align-items-center gap-2 mt-3"><button class="btn btn-primary">Salvar</button>
        <button type="button" class="btn btn-sm btn-link text-danger ms-auto" id="excluirConta">Excluir minha conta</button></div>
      <div class="msg mt-2"></div>
    </form></div>
    <div class="col-lg-6"><form class="panel p-4 h-100" id="fWpp">
      <div class="d-flex align-items-center gap-2 mb-3"><i class="bi bi-whatsapp fs-5" style="color:#16a34a"></i><span class="fw-semibold" style="color:var(--ink)">Alertas por WhatsApp</span>
        ${USUARIO.planoInfo.whatsapp ? '' : '<a href="#planos" class="chip chip-amber">Pro</a>'}</div>
      <ol class="small text-muted ps-3 mb-3">
        <li>Salve o número <b>+34 644 51 95 23</b> (CallMeBot) nos seus contatos.</li>
        <li>Envie pelo WhatsApp: <code>I allow callmebot to send me messages</code></li>
        <li>Você receberá uma <b>apikey</b>. Cole abaixo junto com seu número.</li>
      </ol>
      <div class="mb-3"><label class="form-label small fw-medium">Seu WhatsApp</label><input class="form-control" name="whatsapp" value="${esc(USUARIO.whatsapp)}" placeholder="+5511999998888"></div>
      <div class="mb-3"><label class="form-label small fw-medium">Apikey do CallMeBot</label><input class="form-control" name="callmebotKey" placeholder="${USUARIO.whatsappConfigurado ? '•••••• (já salva; preencha só para trocar)' : 'ex.: 123456'}"></div>
      <div class="d-flex gap-2"><button class="btn btn-primary">Salvar</button>
        <button type="button" class="btn btn-ghost" id="testarWpp" ${USUARIO.whatsappConfigurado ? '' : 'disabled'}>Enviar teste</button></div>
      <div class="msg mt-2"></div>
    </form></div></div>
    <div class="panel p-4 mt-4" id="boxApp"></div>
    <h2 class="section-title">Dados da empresa <span class="small text-muted fw-normal">saem no cabeçalho e na assinatura das propostas em PDF</span></h2>
    <div id="boxEmpConta">${formEmpresa(USUARIO.empresa || {})}</div>`;
  ligarFormEmpresa($('#boxEmpConta'));
  montarCardApp($('#boxApp'));

  const salvar = (form, campos) => async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(campos.map((c) => [c, form[c].value]));
    try {
      USUARIO = await api('/api/me', { method: 'PUT', body });
      renderUserArea();
      form.querySelector('.msg').innerHTML = '<div class="alert alert-success py-2 mb-0">Salvo!</div>';
      if (campos.includes('novaSenha')) { form.senhaAtual.value = ''; form.novaSenha.value = ''; }
      $('#testarWpp').disabled = !USUARIO.whatsappConfigurado;
    } catch (err) { form.querySelector('.msg').innerHTML = erro(err.message); }
  };
  const fp = $('#fPerfil'), fw = $('#fWpp');
  fp.addEventListener('submit', salvar(fp, ['nome', 'senhaAtual', 'novaSenha']));
  fw.addEventListener('submit', salvar(fw, ['whatsapp', 'callmebotKey']));
  $('#excluirConta').addEventListener('click', async () => {
    if (!confirm('Excluir sua conta, alertas e favoritos? Esta ação não pode ser desfeita.')) return;
    try { await api('/api/me', { method: 'DELETE' }); await carregarUsuario(); location.hash = 'painel'; toast('Conta excluída'); }
    catch (err) { toast(err.message); }
  });
  $('#testarWpp').addEventListener('click', async () => {
    try { await api('/api/me/testar-whatsapp', { method: 'POST', body: {} }); toast('Mensagem de teste enviada!'); }
    catch (err) { fw.querySelector('.msg').innerHTML = erro(err.message); }
  });
}

function pgPlanos() {
  const atual = USUARIO?.plano;
  const card = (id, preco, desc, itens, destaque) => `<div class="col-md-6 col-xl-5"><div class="plan ${destaque ? 'destaque' : ''}">
    <div class="d-flex align-items-center gap-2"><span class="fw-semibold fs-5" style="color:var(--ink)">${esc(META.planos[id].nome)}</span>
      ${destaque ? '<span class="chip chip-brand">Recomendado</span>' : ''}${atual === id ? '<span class="chip">Seu plano</span>' : ''}</div>
    <div class="text-muted small mt-1">${desc}</div>
    <div class="preco">${preco}</div>
    <ul>${itens.map((i) => `<li><i class="bi bi-check2"></i> ${i}</li>`).join('')}</ul>
    <div class="mt-auto">${id === 'pro' && atual !== 'pro'
      ? `<a class="btn btn-primary w-100" href="mailto:${esc(META.contato || '')}?subject=Quero%20o%20plano%20Pro">Quero o Pro</a>`
      : id === 'gratis' && !USUARIO ? '<a class="btn btn-ghost w-100" href="#entrar?aba=cadastro">Começar grátis</a>' : ''}</div></div></div>`;
  view.innerHTML = `${cabecalho('Planos', 'Comece grátis. Mude para o Pro quando precisar de mais alertas e WhatsApp.')}<div class="row g-3">
    ${card('gratis', 'R$ 0', 'Para conhecer o sistema', ['Busca completa e painel', 'Filtros por valor, município e prazo', 'Licitações perto de você', 'Favoritos', `Até ${META.planos.gratis.maxAlertas} alertas por e-mail`])}
    ${card('pro', 'R$ 49<span class="fs-6 fw-normal text-muted">/mês</span>', 'Para quem participa de licitações', ['Tudo do Grátis', `Até ${META.planos.pro.maxAlertas} alertas`, 'Alertas por WhatsApp', 'Suporte prioritário'], true)}
  </div>`;
}

async function pgAdmin() {
  view.innerHTML = `${cabecalho('Administração')}<div id="corpo"></div>`;
  if (!USUARIO?.admin) { $('#corpo').innerHTML = erro('Acesso restrito ao administrador.'); return; }
  $('#corpo').innerHTML = `<div class="panel p-3 p-md-4 mb-4" id="privBox">${loading(30)}</div>
    <div class="panel p-3 p-md-4 mb-4" id="syncBox">${loading(40)}</div>
    <div class="panel p-3 p-md-4 mb-4" id="backupBox">${loading(40)}</div>
    <h2 class="section-title">Base SINAPI</h2><div id="sinapiBox">${loading(60)}</div>
    <h2 class="section-title">Usuários</h2><div id="usuarios">${loading(100)}</div>`;
  const viva = paginaViva();
  const carregarPriv = async () => {
    const pv = await api('/api/admin/privado');
    if (!viva()) return;
    $('#privBox').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-3">
      <span class="ico tone-brand rounded-3 d-grid" style="width:40px;height:40px;place-items:center"><i class="bi ${pv.privado ? 'bi-lock' : 'bi-unlock'}"></i></span>
      <div class="flex-grow-1"><div class="fw-semibold" style="color:var(--ink)">${pv.privado ? 'Modo privado: só você e as contas que já existem entram' : 'Site aberto: qualquer pessoa pode criar conta'}</div>
        <div class="small text-muted">${pv.privado ? 'Novos cadastros bloqueados e todas as páginas exigem login.' : 'A página de apresentação e o cadastro estão públicos.'}${pv.forcadoAberto ? ' (aberto à força pela variável CADASTRO_ABERTO)' : ''}</div></div>
      <div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" id="swPriv" ${pv.privado ? 'checked' : ''} ${pv.forcadoAberto ? 'disabled' : ''}>
        <label class="form-check-label small" for="swPriv">Modo privado</label></div></div>`;
    $('#swPriv').addEventListener('change', async (e) => {
      if (!e.target.checked && !confirm('Abrir o site? Qualquer pessoa poderá criar uma conta e usar o sistema.')) { e.target.checked = true; return; }
      await api('/api/admin/privado', { method: 'PUT', body: { privado: e.target.checked } });
      META = await api('/api/meta'); carregarPriv();
    });
  };
  carregarPriv().catch((e) => { $('#privBox').innerHTML = erro(e.message); });
  const tam = (b) => b >= 1048576 ? `${(b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
  const carregarBackup = async () => {
    const b = await api('/api/backup');
    if (!viva()) return;
    const ult = b.copias[0];
    $('#backupBox').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-3">
      <span class="ico tone-brand rounded-3 d-grid" style="width:40px;height:40px;place-items:center"><i class="bi bi-shield-check"></i></span>
      <div class="flex-grow-1"><div class="fw-semibold" style="color:var(--ink)">Backup dos seus dados</div>
        <div class="small text-muted">${ult ? `Última cópia automática: ${fmtDia(ult.data)} (${tam(ult.tamanho)})` : 'Nenhuma cópia automática ainda'} · uma por dia, guarda as últimas ${b.manter}.
          Clientes, documentos, funil, leads, orçamentos, importação e configurações. As licitações públicas o sistema baixa de novo sozinho.</div>
        ${b.estado.erro ? `<div class="small text-danger mt-1">Erro na última cópia: ${esc(b.estado.erro)}</div>` : ''}</div>
      <div class="d-flex flex-wrap gap-2">
        <a class="btn btn-primary btn-sm" href="/api/backup/baixar" download><i class="bi bi-download me-1"></i>Baixar backup (ZIP)</a>
        <button class="btn btn-ghost btn-sm" id="bkAgora"><i class="bi bi-arrow-repeat me-1"></i>Fazer cópia agora</button></div></div>
      <div class="mt-3 p-3 rounded-3" style="background:var(--surface-2,#f4f6f8)"><div class="fw-semibold"><i class="bi bi-cloud-arrow-up"></i> Cópia fora do Railway ${b.externo?.configurado ? '<span class="badge text-bg-success">ligada</span>' : '<span class="badge text-bg-warning">desligada</span>'}</div>
        ${b.externo?.configurado ? `<div class="small mt-1">Destino: <code>${esc(b.externo.destino)}</code> · uma cópia a cada ${b.externo.aCadaDias} dias, guarda as últimas ${b.externo.manter}.<br>
          ${b.externo.ultimo ? `Último envio: ${fmtData(b.externo.ultimo.em)} (${esc(b.externo.ultimo.arquivo)}, ${tam(b.externo.ultimo.tamanho)})` : 'Ainda não enviou nenhuma cópia.'}
          ${b.externo.erro ? `<div class="text-danger">Erro: ${esc(b.externo.erro)}</div>` : ''}</div>
          <button class="btn btn-ghost btn-sm mt-2" id="bkFora" ${b.externo.rodando ? 'disabled' : ''}><i class="bi bi-cloud-upload me-1"></i>Enviar uma cópia agora</button>`
        : `<div class="small mt-1">Hoje as cópias ficam no mesmo volume do banco: se ele se perder, perde-se tudo. Para guardar uma cópia por semana num lugar separado, crie um espaço de armazenamento compatível com S3 (Cloudflare R2 tem plano gratuito; Backblaze B2 também funciona) e cadastre no Railway as variáveis
          <code>BACKUP_S3_ENDPOINT</code>, <code>BACKUP_S3_BUCKET</code>, <code>BACKUP_S3_KEY_ID</code> e <code>BACKUP_S3_SECRET</code> (opcionais: <code>BACKUP_S3_REGION</code>, <code>BACKUP_S3_PREFIXO</code>). Não cole essas chaves em conversas.</div>`}</div>
      <div class="small text-muted mt-2">O ZIP leva o banco com os seus dados${b.documentos ? ` e os arquivos de documentos (${tam(b.documentos)})` : ''}, com um LEIA-ME explicando como restaurar. Guarde no seu computador ou no Google Drive.</div>
      ${b.copias.length ? `<details class="mt-2"><summary class="small">Cópias guardadas no servidor (${b.copias.length})</summary>
        <div class="d-flex flex-wrap gap-2 mt-2">${b.copias.map((c) => `<a class="btn btn-light btn-sm" href="/api/backup/copias/${encodeURIComponent(c.nome)}" download><i class="bi bi-file-earmark-zip me-1"></i>${fmtDia(c.data)} · ${tam(c.tamanho)}</a>`).join('')}</div></details>` : ''}`;
    $('#bkFora')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try { await api('/api/backup/externo/agora', { method: 'POST' }); toast('Cópia enviada para fora do Railway.'); } catch (er) { alert(er.message); }
      carregarBackup();
    });
    $('#bkAgora').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try { await api('/api/backup/agora', { method: 'POST' }); toast('Cópia feita.'); } catch (er) { alert(er.message); }
      carregarBackup();
    });
  };
  carregarBackup().catch((e) => { $('#backupBox').innerHTML = erro(e.message); });
  const carregarSync = async () => {
    const s = await api('/api/admin/sync');
    if (!viva()) return;
    $('#syncBox').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-3">
      <span class="ico tone-brand rounded-3 d-grid" style="width:40px;height:40px;place-items:center"><i class="bi bi-database"></i></span>
      <div><div class="fw-semibold" style="color:var(--ink)">${fmtNum(s.abertas)} licitações abertas na base</div>
      <div class="small text-muted">${s.rodando ? `<span class="spinner-border spinner-border-sm"></span> Atualizando… ${s.ufsConcluidas}/27 estados` : `Última atualização ${fmtData(s.ultimaSync)}`}</div>
      ${s.erros?.length ? `<div class="small text-danger">Falhas: ${esc(s.erros.join('; '))}</div>` : ''}
      ${s.itens ? `<div class="small text-muted">Itens indexados: ${s.itens.percentual}% das licitações (${fmtNum(s.itens.itens)} itens) · disco livre: ${fmtNum(s.itens.discoLivreMB)} MB</div>` : ''}
      ${s.itens?.pausadoPorDisco ? '<div class="small text-danger"><i class="bi bi-exclamation-triangle"></i> Indexação de itens pausada por falta de espaço em disco. Aumente o volume no Railway.</div>' : ''}
      ${s.historico ? `<div class="small text-muted">Histórico de resultados: ${fmtNum(s.historico.precos)} preços pagos · ${fmtNum(s.historico.desertas)} itens desertos/fracassados · ${fmtNum(s.historico.acompanhando)} licitações encerradas na fila${s.historico.ultima ? ` · última rodada ${fmtData(s.historico.ultima)}` : ''}</div>` : ''}
      ${s.historico?.pausadoPrecos ? '<div class="small text-danger"><i class="bi bi-exclamation-triangle"></i> Coleta de preços pagos pausada por falta de espaço (as desertas continuam). Aumente o volume no Railway.</div>' : ''}</div>
      <button class="btn btn-ghost ms-auto" id="btnSync" ${s.rodando ? 'disabled' : ''}><i class="bi bi-arrow-repeat"></i> Atualizar agora</button></div>`;
    $('#btnSync')?.addEventListener('click', async () => { await api('/api/admin/sync', { method: 'POST', body: {} }); carregarSync(); });
    if (s.rodando) setTimeout(() => location.hash === '#admin' && carregarSync(), 5000);
  };
  const carregarUsuarios = async () => {
    const us = await api('/api/admin/usuarios');
    if (!viva()) return;
    $('#usuarios').innerHTML = `<div class="panel table-responsive"><table class="table align-middle mb-0">
      <thead><tr class="small text-muted"><th class="fw-medium ps-3">Nome</th><th class="fw-medium">E-mail</th><th class="fw-medium">Cadastro</th><th class="fw-medium">Alertas</th><th class="fw-medium">Plano</th><th></th></tr></thead>
      <tbody>${us.map((u) => `<tr><td class="ps-3">${esc(u.nome)} ${u.admin ? '<span class="chip chip-brand">admin</span>' : ''}</td><td>${esc(u.email)}</td>
        <td class="text-muted">${fmtData(u.criado_em + 'Z')}</td><td>${u.alertas}</td>
        <td style="min-width:110px"><select class="form-select form-select-sm" data-plano="${u.id}">${opts(Object.fromEntries(Object.entries(META.planos).map(([k, v]) => [k, v.nome])), u.plano, '').replace('<option value=""></option>', '')}</select></td>
        <td class="text-end pe-3"><button class="btn btn-sm btn-ghost text-nowrap" data-link="${u.id}" title="Gera um link para o usuário criar nova senha"><i class="bi bi-key"></i> Link de senha</button></td></tr>`).join('')}</tbody>
    </table></div><div id="linkBox" class="mt-3"></div>`;
  };
  $('#usuarios').addEventListener('change', async (e) => {
    const s = e.target.closest('[data-plano]');
    if (!s) return;
    try { await api(`/api/admin/usuarios/${s.dataset.plano}`, { method: 'PUT', body: { plano: s.value } }); toast('Plano atualizado'); await carregarUsuario(); }
    catch (err) { toast(err.message); }
  });
  $('#usuarios').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-link]');
    if (!b) return;
    try {
      const r = await api(`/api/admin/usuarios/${b.dataset.link}/link-senha`, { method: 'POST', body: {} });
      $('#linkBox').innerHTML = `<div class="panel p-3"><div class="small fw-medium mb-2">Envie este link ao usuário (vale por ${esc(r.validade)} e só pode ser usado uma vez):</div>
        <div class="input-group"><input class="form-control" readonly value="${esc(r.link)}" id="linkSenha"><button class="btn btn-primary" id="copiarLink">Copiar</button></div></div>`;
      $('#copiarLink').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(r.link); toast('Link copiado'); } catch { $('#linkSenha').select(); }
      });
    } catch (err) { toast(err.message); }
  });

  // Base SINAPI (arquivo oficial da Caixa)
  const carregarSinapi = async () => {
    const bases = await api('/api/sinapi/bases');
    if (!viva()) return;
    const ufMap = Object.fromEntries(META.ufs.map((u) => [u, u]));
    const mesAtual = hojeISO().slice(0, 7);
    $('#sinapiBox').innerHTML = `<div class="panel p-3 mb-3"><div class="fw-semibold mb-1" style="color:var(--ink)">Enviar arquivo da SINAPI</div>
      <div class="small text-muted mb-2">Baixe no site da Caixa (Poder Público → SINAPI → Referências de preços) o arquivo .xlsx do mês — o novo arquivo nacional (abas ISD/ICD/CSD/CCD) ou os relatórios de insumos/composições da UF. Se vier em .zip, descompacte antes. Arquivos grandes levam até 1 minuto.</div>
      <form class="row g-2 align-items-end" id="fSinapi">
        <div class="col-lg-4"><input class="form-control form-control-sm" type="file" name="arquivo" accept=".xlsx" required></div>
        <div class="col-4 col-lg-2"><select class="form-select form-select-sm" name="uf" required>${opts(ufMap, 'SP', 'UF')}</select></div>
        <div class="col-4 col-lg-2"><input class="form-control form-control-sm" type="month" name="referencia" value="${mesAtual}" required></div>
        <div class="col-4 col-lg-2"><select class="form-select form-select-sm" name="regime"><option value="nao_desonerado">Não desonerado</option><option value="desonerado">Desonerado</option></select></div>
        <div class="col-lg-2 d-grid"><button class="btn btn-sm btn-primary">Enviar</button></div>
      </form><div class="form-text">O regime só vale para arquivos que não informam isso nas abas ou no nome. No arquivo nacional, só a coluna da UF escolhida é importada.</div><div id="msgSinapi" class="mt-2"></div></div>
      ${bases.length ? `<div class="panel table-responsive"><table class="table table-sm small align-middle mb-0"><thead><tr class="text-muted"><th class="fw-medium ps-3">UF</th><th class="fw-medium">Mês</th><th class="fw-medium">Regime</th><th class="fw-medium text-end">Composições</th><th class="fw-medium text-end">Insumos</th><th></th></tr></thead>
        <tbody>${bases.map((b, i) => `<tr><td class="ps-3 fw-medium">${esc(b.uf)}</td><td>${esc(b.referencia.split('-').reverse().join('/'))}</td><td>${b.regime === 'desonerado' ? 'Desonerado' : 'Não desonerado'}</td>
          <td class="text-end">${fmtNum(b.composicoes)}</td><td class="text-end">${fmtNum(b.insumos)}</td><td class="text-end pe-3"><button class="btn btn-sm btn-link text-danger p-0" data-del-base="${i}">Excluir</button></td></tr>`).join('')}</tbody></table></div>`
        : '<p class="text-muted small">Nenhuma base carregada.</p>'}`;
    $('#fSinapi').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, arq = f.arquivo.files[0], btn = e.submitter; btn.disabled = true;
      $('#msgSinapi').innerHTML = '<span class="spinner-border spinner-border-sm"></span> Importando…';
      try {
        const r = await fetch('/api/sinapi/importar?' + new URLSearchParams({ uf: f.uf.value, referencia: f.referencia.value, regime: f.regime.value, nome: arq.name }),
          { method: 'POST', body: arq, headers: { 'Content-Type': 'application/octet-stream', 'X-Radar-Upload': '1' } });
        const d = await r.json(); if (!r.ok) throw new Error(d.erro);
        toast(`${fmtNum(d.importados)} preços importados`);
        carregarSinapi();
      } catch (err) { $('#msgSinapi').innerHTML = erro(err.message); btn.disabled = false; }
    });
    $('#sinapiBox').querySelectorAll('[data-del-base]').forEach((b) => b.addEventListener('click', async () => {
      const x = bases[Number(b.dataset.delBase)];
      if (!confirm(`Excluir a base SINAPI ${x.uf} ${x.referencia} (${x.regime})?`)) return;
      await api('/api/sinapi/bases?' + new URLSearchParams({ uf: x.uf, referencia: x.referencia, regime: x.regime }), { method: 'DELETE' });
      carregarSinapi();
    }));
  };
  carregarSync().catch((e) => { $('#syncBox').innerHTML = erro(e.message); });
  carregarSinapi().catch((e) => { $('#sinapiBox').innerHTML = erro(e.message); });
  carregarUsuarios().catch((e) => { $('#usuarios').innerHTML = erro(e.message); });
}

/* ---------- Documentos da empresa ---------- */
let TIPOS_DOC = null;
const fmtDia = (d) => (d ? d.split('-').reverse().join('/') : '—');
const fmtTam = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function chipValidade(d) {
  if (d.status === 'sem_validade') return '<span class="chip">Sem validade</span>';
  if (d.status === 'vencido') return `<span class="chip chip-red"><i class="bi bi-x-circle"></i> Vencido há ${Math.abs(d.dias)} dia(s)</span>`;
  if (d.status === 'vencendo') return `<span class="chip chip-amber"><i class="bi bi-exclamation-circle"></i> ${d.dias === 0 ? 'Vence hoje' : `Vence em ${d.dias} dia(s)`}</span>`;
  return `<span class="chip chip-brand"><i class="bi bi-check-circle"></i> Em dia</span>`;
}

async function atualizarAvisoDocs() {
  if (!USUARIO) { $('#docAviso').textContent = ''; return; }
  const docs = await api('/api/documentos').catch(() => []);
  const n = docs.filter((d) => d.status === 'vencido' || d.status === 'vencendo').length;
  $('#docAviso').textContent = n || '';
  $('#docAviso').classList.toggle('chip-red', n > 0);
}

async function pgDocumentos() {
  view.innerHTML = `${cabecalho('Documentos da empresa', 'Guarde certidões e documentos de habilitação e seja avisado antes de vencerem.')}<div id="corpo"></div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para organizar os documentos da sua empresa.'); return; }
  const viva = paginaViva();
  TIPOS_DOC ??= await api('/api/documentos/tipos');
  if (!viva()) return;
  const grupos = {};
  for (const [k, t] of Object.entries(TIPOS_DOC)) (grupos[t.grupo] ??= []).push([k, t]);
  const optsTipo = '<option value="">Tipo de documento…</option>' + Object.entries(grupos).map(([g, ts]) =>
    `<optgroup label="${esc(g)}">${ts.map(([k, t]) => `<option value="${k}">${esc(t.nome)}</option>`).join('')}</optgroup>`).join('');

  $('#corpo').innerHTML = `<div class="row g-3 mb-4" id="resumoDocs">${loading(90)}</div>
    <form class="filters" id="fDoc">
      <div class="d-flex align-items-center mb-2"><span class="fw-semibold" style="color:var(--ink)" id="fDocTitulo">Adicionar documento</span>
        <button type="button" class="btn btn-sm btn-link ms-auto d-none" id="cancelarEdicao">Cancelar edição</button></div>
      <div class="row g-2">
        <div class="col-lg-4"><select class="form-select" name="tipo" required>${optsTipo}</select></div>
        <div class="col-lg-4"><input class="form-control" name="descricao" maxlength="200" placeholder="Descrição (opcional, ex.: Prefeitura de Salvador)"></div>
        <div class="col-6 col-lg-2"><div class="form-floating"><input class="form-control" type="date" name="emissao" id="dEmissao"><label for="dEmissao">Emissão</label></div></div>
        <div class="col-6 col-lg-2"><div class="form-floating"><input class="form-control" type="date" name="validade" id="dValidade"><label for="dValidade">Validade</label></div></div>
        <div class="col-lg-8" id="campoArquivo"><input class="form-control" type="file" name="arquivo" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.zip"></div>
        <div class="col-lg-4 d-grid"><button class="btn btn-primary"><i class="bi bi-upload"></i> <span>Enviar documento</span></button></div>
      </div>
      <div class="small text-muted mt-2" id="dicaValidade">PDF, imagem, Word, Excel ou ZIP de até 15 MB.</div>
      <div id="msgDoc" class="mt-2"></div>
    </form>
    <div id="listaDocs">${loading(200)}</div>`;

  const f = $('#fDoc');
  let editando = null;
  const sugerirValidade = () => {
    const t = TIPOS_DOC[f.tipo.value];
    if (!t?.dias) { $('#dicaValidade').textContent = 'PDF, imagem, Word, Excel ou ZIP de até 15 MB.'; return; }
    $('#dicaValidade').textContent = `Validade típica: ${t.dias} dias a partir da emissão. Confira a data no documento.`;
    if (f.emissao.value && !f.validade.value) {
      const d = new Date(`${f.emissao.value}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + t.dias);
      f.validade.value = d.toISOString().slice(0, 10);
    }
  };
  f.tipo.addEventListener('change', sugerirValidade);
  f.emissao.addEventListener('change', sugerirValidade);

  const modoEdicao = (doc) => {
    editando = doc;
    $('#fDocTitulo').textContent = doc ? `Editando: ${doc.nomeOriginal}` : 'Adicionar documento';
    $('#cancelarEdicao').classList.toggle('d-none', !doc);
    $('#campoArquivo').classList.toggle('d-none', !!doc);
    f.querySelector('button.btn-primary span').textContent = doc ? 'Salvar alterações' : 'Enviar documento';
    if (doc) { f.tipo.value = doc.tipo; f.descricao.value = doc.descricao || ''; f.emissao.value = doc.emissao || ''; f.validade.value = doc.validade || ''; f.scrollIntoView({ behavior: 'smooth' }); }
    else f.reset();
  };
  $('#cancelarEdicao').addEventListener('click', () => modoEdicao(null));

  let docs = [];
  const carregar = async () => {
    docs = await api('/api/documentos');
    if (!viva()) return;
    const c = (s) => docs.filter((d) => d.status === s).length;
    const tile = (tom, icone, n, lbl) => `<div class="col-6 col-xl-3"><div class="kpi"><span class="ico tone-${tom}"><i class="bi ${icone}"></i></span><div class="num">${n}</div><div class="lbl">${lbl}</div></div></div>`;
    $('#resumoDocs').innerHTML = tile('brand', 'bi-check-circle', c('em_dia'), 'Em dia') + tile('amber', 'bi-exclamation-circle', c('vencendo'), 'Vencem em até 15 dias')
      + tile('red', 'bi-x-circle', c('vencido'), 'Vencidos') + tile('blue', 'bi-files', docs.length, `Documentos (máx. ${USUARIO.planoInfo.maxDocumentos})`);
    if (!docs.length) { $('#listaDocs').innerHTML = vazio('bi-folder2-open', 'Nenhum documento ainda. Comece pelas certidões: CND Federal, FGTS e CNDT.'); return; }
    const porGrupo = {};
    for (const d of docs) (porGrupo[d.grupo] ??= []).push(d);
    $('#listaDocs').innerHTML = Object.entries(porGrupo).map(([g, ds]) => `<h2 class="section-title">${esc(g)}</h2><div class="panel">${ds.map((d, i) => `
      <div class="d-flex flex-wrap align-items-center gap-3 p-3 ${i ? 'border-top' : ''}">
        <span class="ico tone-${d.status === 'vencido' ? 'red' : d.status === 'vencendo' ? 'amber' : 'brand'} rounded-3 d-grid" style="width:40px;height:40px;place-items:center">
          <i class="bi ${d.mime === 'application/pdf' ? 'bi-file-earmark-pdf' : d.mime.startsWith('image/') ? 'bi-file-earmark-image' : 'bi-file-earmark'}"></i></span>
        <div class="flex-grow-1" style="min-width:200px"><div class="fw-semibold" style="color:var(--ink)">${esc(d.tipoNome)}${d.descricao ? ` <span class="fw-normal text-muted">· ${esc(d.descricao)}</span>` : ''}</div>
          <div class="small text-muted">${esc(d.nomeOriginal)} · ${fmtTam(d.tamanho)} · emissão ${fmtDia(d.emissao)} · validade <b>${fmtDia(d.validade)}</b></div></div>
        ${chipValidade(d)}
        <div class="d-flex gap-1">
          ${d.mime === 'application/pdf' || d.mime.startsWith('image/') ? `<a class="btn btn-sm btn-ghost" href="/api/documentos/${d.id}/arquivo?ver=1" target="_blank" rel="noopener" title="Abrir"><i class="bi bi-eye"></i></a>` : ''}
          <a class="btn btn-sm btn-ghost" href="/api/documentos/${d.id}/arquivo" title="Baixar"><i class="bi bi-download"></i></a>
          <button class="btn btn-sm btn-ghost" data-editar="${d.id}" title="Editar"><i class="bi bi-pencil"></i></button>
          <button class="btn btn-sm btn-ghost text-danger" data-apagar="${d.id}" title="Excluir"><i class="bi bi-trash"></i></button>
        </div>
      </div>`).join('')}</div>`).join('');
  };

  $('#listaDocs').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-editar]');
    if (ed) { modoEdicao(docs.find((d) => d.id === Number(ed.dataset.editar))); return; }
    const ap = e.target.closest('[data-apagar]');
    if (ap && confirm('Excluir este documento? O arquivo será apagado.')) {
      try { await api(`/api/documentos/${ap.dataset.apagar}`, { method: 'DELETE' }); await carregar(); atualizarAvisoDocs(); } catch (err) { toast(err.message); }
    }
  });

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true;
    $('#msgDoc').innerHTML = '';
    const meta = { tipo: f.tipo.value, descricao: f.descricao.value, emissao: f.emissao.value, validade: f.validade.value };
    try {
      if (editando) {
        await api(`/api/documentos/${editando.id}`, { method: 'PUT', body: meta });
        toast('Documento atualizado');
      } else {
        const arq = f.arquivo.files[0];
        if (!arq) throw new Error('Escolha o arquivo');
        if (arq.size > 15 * 1024 * 1024) throw new Error('Arquivo maior que 15 MB');
        const r = await fetch('/api/documentos?' + new URLSearchParams({ ...meta, nome: arq.name }), {
          method: 'POST', body: arq, headers: { 'Content-Type': arq.type || 'application/octet-stream', 'X-Radar-Upload': '1' },
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.erro || `Erro ${r.status}`);
        toast('Documento enviado');
      }
      modoEdicao(null);
      await carregar();
      atualizarAvisoDocs();
    } catch (err) { $('#msgDoc').innerHTML = erro(err.message); } finally { btn.disabled = false; }
  });

  carregar().catch((e) => { $('#listaDocs').innerHTML = erro(e.message); });
}

/* ---------- Assistente de lances ---------- */
// Preço de venda pelo divisor: (custo + despesas) / (1 − impostos% − margem%)
function precoVenda(custo, p, margem) {
  const div = 1 - (Number(p.impostos) + Number(margem)) / 100;
  if (!custo || div <= 0) return null;
  return (custo * (1 + Number(p.despesas) / 100)) / div;
}
const fmtR = (n) => (n == null || !Number.isFinite(n) ? '—' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmtPct = (n) => (n == null || !Number.isFinite(n) ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(1).replace('.', ',')}%`);

async function criarPlanilhaDeLicitacao(it) {
  if (!USUARIO) { location.hash = 'entrar?volta=lances'; return; }
  try {
    let itens = [];
    try {
      const lista = await api(`/api/compra/${it.orgaoCnpj}/${it.ano}/${it.sequencial}/itens`);
      itens = (lista || []).map((i) => ({ numero: i.numeroItem, descricao: i.descricao, unidade: i.unidadeMedida, quantidade: i.quantidade,
        referencia: i.orcamentoSigiloso ? null : i.valorUnitarioEstimado, custo: 0 }));
    } catch { /* sem itens: o usuário preenche */ }
    const p = await api('/api/lances', { method: 'POST', body: { titulo: `${it.titulo} — ${it.orgao}`.slice(0, 200), licitacao: it, itens } });
    bootstrap.Modal.getInstance('#detalheModal')?.hide();
    location.hash = `lance?id=${p.id}`;
  } catch (err) { toast(err.message); }
}

async function pgLances() {
  view.innerHTML = `${cabecalho('Assistente de lances', 'Calcule seu preço mínimo, acompanhe a sessão e registre seus lances. Você dá os lances no portal; o assistente faz as contas.')}<div id="corpo"></div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para usar o assistente de lances.'); return; }
  $('#corpo').innerHTML = `<form class="filters" id="fNova">
      <div class="fw-semibold mb-2" style="color:var(--ink)">Nova planilha</div>
      <div class="row g-2">
        <div class="col-lg-6"><input class="form-control" name="titulo" required maxlength="200" placeholder="Nome (ex.: Pregão 12/2026 — Prefeitura de Salvador)"></div>
        <div class="col-lg-3"><div class="form-floating"><input class="form-control" type="datetime-local" name="sessaoEm" id="nSessao"><label for="nSessao">Sessão pública (opcional)</label></div></div>
        <div class="col-lg-3 d-grid"><button class="btn btn-primary"><i class="bi bi-plus-lg"></i> Criar planilha</button></div>
      </div>
      <div class="small text-muted mt-2">Dica: abra uma licitação e clique em <b>Precificar lances</b> para trazer os itens e valores de referência automaticamente.</div>
      <div id="msgNova" class="mt-2"></div>
    </form>
    <div id="listaPlan">${loading(150)}</div>`;
  $('#fNova').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const p = await api('/api/lances', { method: 'POST', body: { titulo: e.target.titulo.value, sessaoEm: e.target.sessaoEm.value, itens: [{ descricao: '', quantidade: 1, custo: 0 }] } });
      location.hash = `lance?id=${p.id}`;
    } catch (err) { $('#msgNova').innerHTML = erro(err.message); }
  });
  const viva = paginaViva();
  try {
    const lista = await api('/api/lances');
    if (!viva()) return;
    $('#listaPlan').innerHTML = lista.length ? `<div class="panel">${lista.map((p, i) => `
      <a class="d-flex flex-wrap align-items-center gap-3 p-3 ${i ? 'border-top' : ''}" style="color:inherit" href="#lance?id=${p.id}">
        <span class="ico tone-brand rounded-3 d-grid" style="width:40px;height:40px;place-items:center"><i class="bi bi-calculator"></i></span>
        <div class="flex-grow-1" style="min-width:200px"><div class="fw-semibold" style="color:var(--ink)">${esc(p.titulo)}</div>
          <div class="small text-muted">${p.itens.length} item(ns) · ${p.lances} lance(s) registrado(s)</div></div>
        ${p.sessaoEm ? `<span class="chip ${p.sessaoEm.slice(0, 10) === hojeISO() ? 'chip-red' : ''}"><i class="bi bi-calendar-event"></i> ${fmtDia(p.sessaoEm.slice(0, 10))} ${p.sessaoEm.slice(11, 16)}</span>` : '<span class="chip">Sem data de sessão</span>'}
        <i class="bi bi-chevron-right text-muted"></i></a>`).join('')}</div>` : vazio('bi-calculator', 'Nenhuma planilha ainda.');
  } catch (e) { $('#listaPlan').innerHTML = erro(e.message); }
}

async function pgLance(params) {
  view.innerHTML = `<div id="corpo">${loading(400)}</div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para usar o assistente de lances.'); return; }
  let P;
  const viva = paginaViva();
  try { P = await api(`/api/lances/${encodeURIComponent(params.id)}`); } catch (e) { if (viva()) $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  const rota = location.hash;
  let timer, itemSel = 0;

  const salvar = () => {
    clearTimeout(timer);
    $('#statusSalvo').textContent = 'Salvando…';
    timer = setTimeout(async () => {
      try {
        const r = await api(`/api/lances/${P.id}`, { method: 'PUT', body: { titulo: P.titulo, sessaoEm: P.sessaoEm || '', lembreteMin: P.lembreteMin, parametros: P.parametros, itens: P.itens } });
        P.registros = r.registros;
        if (viva()) $('#statusSalvo').innerHTML = '<i class="bi bi-check2"></i> Salvo';
      } catch (err) { $('#statusSalvo').textContent = 'Erro ao salvar'; toast(err.message); }
    }, 700);
  };

  const lic = P.licitacao;
  $('#corpo').innerHTML = `
    <div class="d-flex flex-wrap align-items-start gap-2 mb-3">
      <a href="#lances" class="btn btn-sm btn-ghost"><i class="bi bi-arrow-left"></i></a>
      <div class="flex-grow-1" style="min-width:240px">
        <input class="form-control border-0 bg-transparent p-0 page-title" id="tTitulo" value="${esc(P.titulo)}" maxlength="200" aria-label="Nome da planilha">
        ${lic ? `<div class="page-sub">${esc(lic.orgao)} · ${esc(lic.municipio)}/${esc(lic.uf)} · ${esc(lic.modalidade)}</div>` : ''}
      </div>
      <span class="small text-muted align-self-center" id="statusSalvo"><i class="bi bi-check2"></i> Salvo</span>
      ${lic?.linkSistemaOrigem ? `<a class="btn btn-sm btn-primary" href="${esc(lic.linkSistemaOrigem)}" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right"></i> Abrir portal</a>` : ''}
      <button class="btn btn-sm btn-ghost" id="exportar"><i class="bi bi-filetype-csv"></i> Exportar</button>
      <button class="btn btn-sm btn-ghost text-danger" id="excluirPlan" title="Excluir planilha"><i class="bi bi-trash"></i></button>
    </div>

    <div class="row g-3 mb-3">
      <div class="col-lg-7"><div class="panel p-3 h-100">
        <div class="fw-semibold mb-2" style="color:var(--ink)">Seus custos e margens</div>
        <div class="row g-2" id="params">
          ${[['impostos', 'Impostos sobre venda (%)', 'Ex.: Simples ~6 a 15%'], ['despesas', 'Despesas sobre custo (%)', 'Frete, embalagem, administrativo'],
            ['margemMin', 'Margem mínima (%)', 'Abaixo disso você não cobre'], ['margemAlvo', 'Margem desejada (%)', 'Seu lance inicial']].map(([k, l, d]) => `
            <div class="col-6 col-md-3"><label class="form-label small fw-medium mb-1">${l}</label><input class="form-control" type="number" step="0.1" data-param="${k}" value="${P.parametros[k]}"><div class="form-text" style="font-size:.72rem">${d}</div></div>`).join('')}
        </div>
      </div></div>
      <div class="col-lg-5"><div class="panel p-3 h-100">
        <div class="fw-semibold mb-2" style="color:var(--ink)">Sessão pública</div>
        <div class="row g-2">
          <div class="col-7"><label class="form-label small fw-medium mb-1">Data e hora (Brasília)</label><input class="form-control" type="datetime-local" id="tSessao" value="${esc(P.sessaoEm || '')}"></div>
          <div class="col-5"><label class="form-label small fw-medium mb-1">Lembrete</label><select class="form-select" id="tLembrete">
            ${[[15, '15 min antes'], [30, '30 min antes'], [60, '1 h antes'], [180, '3 h antes'], [1440, '1 dia antes']].map(([v, t]) => `<option value="${v}" ${P.lembreteMin === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        </div>
        <div class="form-text">Enviamos o lembrete por e-mail${USUARIO.planoInfo.whatsapp ? ' e WhatsApp' : ''}.</div>
        <div class="fw-semibold mt-3 mb-1 small" style="color:var(--ink)">Redução por lance</div>
        <div class="input-group input-group-sm"><input class="form-control" type="number" step="0.01" min="0" data-param="decremento" value="${P.parametros.decremento}">
          <select class="form-select" data-param="decrementoTipo" style="max-width:120px"><option value="percentual" ${P.parametros.decrementoTipo === 'percentual' ? 'selected' : ''}>%</option><option value="valor" ${P.parametros.decrementoTipo === 'valor' ? 'selected' : ''}>R$</option></select></div>
      </div></div>
    </div>

    <div class="panel mb-3">
      <div class="d-flex flex-wrap align-items-center gap-2 p-3 pb-2"><span class="fw-semibold" style="color:var(--ink)">Itens e preços</span>
        <span class="small text-muted">Preencha o <b>custo unitário</b>. Os preços são calculados na hora.</span>
        <button class="btn btn-sm btn-ghost ms-auto" id="addItem"><i class="bi bi-plus-lg"></i> Item</button></div>
      <div class="table-responsive"><table class="table align-middle mb-0 small" id="tabItens"></table></div>
    </div>

    <div class="panel p-3" id="sessao"></div>`;

  const desenharItens = () => {
    const p = P.parametros;
    let tMin = 0, tAlvo = 0, tRef = 0;
    const linhas = P.itens.map((it, i) => {
      const min = precoVenda(it.custo, p, p.margemMin), alvo = precoVenda(it.custo, p, p.margemAlvo);
      const q = it.quantidade || 1;
      tMin += (min || 0) * q; tAlvo += (alvo || 0) * q; tRef += (it.referencia || 0) * q;
      const dif = min && it.referencia ? ((it.referencia - min) / it.referencia) * 100 : null;
      return `<tr data-i="${i}">
        <td class="ps-3 text-muted">${esc(it.numero || i + 1)}</td>
        <td style="min-width:220px"><input class="form-control form-control-sm" data-campo="descricao" value="${esc(it.descricao)}" placeholder="Descrição do item"></td>
        <td style="width:90px"><input class="form-control form-control-sm text-end" type="number" min="0" step="any" data-campo="quantidade" value="${it.quantidade}"></td>
        <td class="text-muted">${esc(it.unidade || '')}</td>
        <td style="width:130px"><input class="form-control form-control-sm text-end" type="number" min="0" step="0.01" data-campo="custo" value="${it.custo || ''}" placeholder="0,00"></td>
        <td style="width:130px"><input class="form-control form-control-sm text-end" type="number" min="0" step="0.01" data-campo="referencia" value="${it.referencia ?? ''}" placeholder="—"></td>
        <td class="text-end">${fmtR(alvo)}</td>
        <td class="text-end fw-semibold" style="color:var(--ink)">${fmtR(min)}</td>
        <td class="text-end">${dif == null ? '—' : `<span class="chip ${dif < 0 ? 'chip-red' : dif < 5 ? 'chip-amber' : 'chip-brand'}" title="Folga entre a referência do órgão e o seu mínimo">${fmtPct(dif)}</span>`}</td>
        <td class="pe-3"><button class="btn btn-sm btn-link text-muted p-0" data-remover="${i}" title="Remover item"><i class="bi bi-x-lg"></i></button></td></tr>`;
    }).join('');
    $('#tabItens').innerHTML = `<thead><tr class="text-muted"><th class="ps-3 fw-medium">#</th><th class="fw-medium">Descrição</th><th class="fw-medium text-end">Qtd</th><th class="fw-medium">Unid.</th>
        <th class="fw-medium text-end">Custo unit.</th><th class="fw-medium text-end" title="Valor unitário estimado pelo órgão">Referência</th><th class="fw-medium text-end">Lance inicial</th>
        <th class="fw-medium text-end">Mínimo</th><th class="fw-medium text-end" title="Quanto o seu mínimo está abaixo da referência">Folga</th><th></th></tr></thead>
      <tbody>${linhas}</tbody>
      <tfoot><tr class="fw-semibold"><td colspan="5" class="ps-3 text-end">Totais (× quantidade)</td><td class="text-end">${tRef ? fmtR(tRef) : '—'}</td><td class="text-end">${fmtR(tAlvo)}</td><td class="text-end" style="color:var(--brand)">${fmtR(tMin)}</td><td colspan="2"></td></tr></tfoot>`;
    if (Number(p.impostos) + Math.max(Number(p.margemMin), Number(p.margemAlvo)) >= 100) toast('Impostos + margem precisam ficar abaixo de 100%');
  };

  const desenharSessao = () => {
    const p = P.parametros, it = P.itens[itemSel];
    if (!it) { $('#sessao').innerHTML = '<div class="text-muted small">Adicione itens para usar o painel da sessão.</div>'; return; }
    const min = precoVenda(it.custo, p, p.margemMin), alvo = precoVenda(it.custo, p, p.margemAlvo);
    const meus = P.registros.filter((r) => r.item === itemSel);
    $('#sessao').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-2 mb-3"><span class="fw-semibold" style="color:var(--ink)"><i class="bi bi-broadcast"></i> Painel da sessão</span>
        <select class="form-select form-select-sm ms-auto" id="itemSel" style="max-width:360px">${P.itens.map((x, i) => `<option value="${i}" ${i === itemSel ? 'selected' : ''}>Item ${esc(x.numero || i + 1)} — ${esc((x.descricao || 'sem descrição').slice(0, 60))}</option>`).join('')}</select></div>
      <div class="row g-3">
        <div class="col-md-4"><div class="kpi"><div class="lbl">Seu mínimo (unitário)</div><div class="num" style="margin-top:.3rem">${fmtR(min)}</div><div class="lbl">Lance inicial sugerido: ${fmtR(alvo)}</div></div></div>
        <div class="col-md-8"><div class="kpi">
          <label class="lbl d-block mb-1" for="concorrente">Melhor lance dos concorrentes agora (unitário)</label>
          <div class="input-group"><span class="input-group-text">R$</span><input class="form-control form-control-lg" type="number" step="0.01" min="0" id="concorrente" placeholder="Digite o valor que aparece no portal"></div>
          <div id="sugestao" class="mt-2 small text-muted">${min ? 'Digite o melhor lance para ver a sugestão.' : 'Preencha o custo deste item na tabela acima.'}</div>
        </div></div>
      </div>
      <form class="row g-2 align-items-end mt-2" id="fLance">
        <div class="col-6 col-md-3"><label class="form-label small fw-medium mb-1">Meu lance (unitário)</label><input class="form-control" type="number" step="0.01" min="0" name="valor" required></div>
        <div class="col-6 col-md-2"><label class="form-label small fw-medium mb-1">Posição</label><input class="form-control" type="number" min="1" name="posicao" placeholder="ex.: 1"></div>
        <div class="col-md-4"><label class="form-label small fw-medium mb-1">Observação</label><input class="form-control" name="observacao" maxlength="300" placeholder="opcional"></div>
        <div class="col-md-3 d-grid"><button class="btn btn-primary"><i class="bi bi-journal-plus"></i> Registrar lance</button></div>
      </form>
      ${meus.length ? `<div class="table-responsive mt-3"><table class="table table-sm small align-middle mb-0"><thead><tr class="text-muted"><th class="fw-medium">Hora</th><th class="fw-medium text-end">Meu lance</th><th class="fw-medium text-end">Concorrente</th><th class="fw-medium">Posição</th><th class="fw-medium">Margem real</th><th class="fw-medium">Obs.</th><th></th></tr></thead>
        <tbody>${meus.map((r) => {
          const margemReal = it.custo ? (1 - Number(p.impostos) / 100 - (it.custo * (1 + Number(p.despesas) / 100)) / r.valor) * 100 : null;
          return `<tr><td>${fmtData(r.criado_em + 'Z')}</td><td class="text-end fw-semibold">${fmtR(r.valor)}</td><td class="text-end">${fmtR(r.melhor_concorrente)}</td><td>${r.posicao ? `${r.posicao}º` : '—'}</td>
          <td>${margemReal == null ? '—' : `<span class="chip ${margemReal < Number(p.margemMin) ? 'chip-red' : 'chip-brand'}">${margemReal.toFixed(1).replace('.', ',')}%</span>`}</td><td>${esc(r.observacao)}</td>
          <td class="text-end"><button class="btn btn-sm btn-link text-muted p-0" data-apagar-lance="${r.id}" title="Apagar registro"><i class="bi bi-x-lg"></i></button></td></tr>`; }).join('')}</tbody></table></div>` : ''}`;

    let ultimoConcorrente = null;
    $('#itemSel').addEventListener('change', (e) => { itemSel = Number(e.target.value); desenharSessao(); });
    $('#concorrente').addEventListener('input', (e) => {
      const c = Number(e.target.value);
      ultimoConcorrente = c || null;
      if (!c || !min) { $('#sugestao').innerHTML = min ? 'Digite o melhor lance para ver a sugestão.' : 'Preencha o custo deste item na tabela acima.'; return; }
      const dec = p.decrementoTipo === 'percentual' ? c * (Number(p.decremento) / 100) : Number(p.decremento);
      const prox = Math.floor((c - (dec || 0.01)) * 100) / 100;
      if (prox >= min) {
        $('#sugestao').innerHTML = `<span class="chip chip-brand"><i class="bi bi-check-circle"></i> Pode cobrir</span> Próximo lance sugerido: <b style="color:var(--ink)">${fmtR(prox)}</b>. Ainda sobra ${fmtR(prox - min)} acima do seu mínimo.`;
        $('#fLance').valor.value = prox.toFixed(2);
      } else {
        $('#sugestao').innerHTML = `<span class="chip chip-red"><i class="bi bi-x-circle"></i> Não cubra</span> Para cobrir você teria que ir a ${fmtR(prox)}, abaixo do seu mínimo de ${fmtR(min)}.`;
        $('#fLance').valor.value = '';
      }
    });
    $('#fLance').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, v = Number(f.valor.value);
      if (min && v < min && !confirm(`Este lance (${fmtR(v)}) está abaixo do seu mínimo (${fmtR(min)}). Registrar mesmo assim?`)) return;
      try {
        P = { ...P, ...(await api(`/api/lances/${P.id}/registros`, { method: 'POST', body: { item: itemSel, valor: v, posicao: f.posicao.value, observacao: f.observacao.value, melhorConcorrente: ultimoConcorrente } })) };
        desenharSessao();
      } catch (err) { toast(err.message); }
    });
    $('#sessao').querySelectorAll('[data-apagar-lance]').forEach((b) => b.addEventListener('click', async () => {
      try { P = { ...P, ...(await api(`/api/lances/${P.id}/registros/${b.dataset.apagarLance}`, { method: 'DELETE' })) }; desenharSessao(); } catch (err) { toast(err.message); }
    }));
  };

  // Eventos de edição
  $('#tTitulo').addEventListener('input', (e) => { P.titulo = e.target.value; salvar(); });
  $('#tSessao').addEventListener('change', (e) => { P.sessaoEm = e.target.value; salvar(); });
  $('#tLembrete').addEventListener('change', (e) => { P.lembreteMin = Number(e.target.value); salvar(); });
  $('#corpo').querySelectorAll('[data-param]').forEach((el) => el.addEventListener('input', () => {
    P.parametros[el.dataset.param] = el.dataset.param === 'decrementoTipo' ? el.value : Number(el.value);
    desenharItens(); desenharSessao(); salvar();
  }));
  $('#tabItens').addEventListener('change', (e) => {
    const campo = e.target.dataset.campo, tr = e.target.closest('tr[data-i]');
    if (!campo || !tr) return;
    const it = P.itens[Number(tr.dataset.i)];
    it[campo] = campo === 'descricao' ? e.target.value : e.target.value === '' ? (campo === 'referencia' ? null : 0) : Number(e.target.value);
    desenharItens(); desenharSessao(); salvar();
  });
  $('#tabItens').addEventListener('click', (e) => {
    const b = e.target.closest('[data-remover]');
    if (!b || !confirm('Remover este item?')) return;
    P.itens.splice(Number(b.dataset.remover), 1);
    itemSel = 0; desenharItens(); desenharSessao(); salvar();
  });
  $('#addItem').addEventListener('click', () => { P.itens.push({ numero: String(P.itens.length + 1), descricao: '', quantidade: 1, custo: 0, referencia: null }); desenharItens(); desenharSessao(); salvar(); });
  $('#excluirPlan').addEventListener('click', async () => {
    if (!confirm('Excluir esta planilha e todos os lances registrados?')) return;
    await api(`/api/lances/${P.id}`, { method: 'DELETE' }); location.hash = 'lances';
  });
  $('#exportar').addEventListener('click', () => {
    const p = P.parametros, sep = ';', n = (v) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(2).replace('.', ','));
    const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const linhas = [['Item', 'Descrição', 'Quantidade', 'Unidade', 'Custo unitário', 'Referência', 'Lance inicial', 'Mínimo', 'Mínimo total'].join(sep)]
      .concat(P.itens.map((it, i) => { const min = precoVenda(it.custo, p, p.margemMin);
        return [it.numero || i + 1, csvEsc(it.descricao), String(it.quantidade).replace('.', ','), csvEsc(it.unidade), n(it.custo), n(it.referencia), n(precoVenda(it.custo, p, p.margemAlvo)), n(min), n(min * (it.quantidade || 1))].join(sep); }));
    const blob = new Blob(['﻿' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${P.titulo.slice(0, 60).replace(/[^\w\- ]+/g, '_')}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  desenharItens();
  desenharSessao();
}

/* ---------- Análise de mercado ---------- */
let mercadoTimer;
/** Análises grandes rodam no servidor: aqui o usuário vê o andamento e volta ao resultado depois */
async function mostrarGrandes() {
  const lista = await api('/api/mercado/minhas').catch(() => []);
  if (!lista.length || !$('#avisoGrandes') && !view.querySelector('#corpo')) return;
  let box = $('#avisoGrandes');
  if (!box) { box = document.createElement('div'); box.id = 'avisoGrandes'; view.querySelector('#corpo').before(box); }
  const link = (j) => '#mercado?' + new URLSearchParams(Object.fromEntries(Object.entries({ aba: j.params.tipo === 'desertas' ? 'desertas' : 'produto', buscar: '1', termo: j.params.termo, uf: j.params.uf, amostra: j.params.amostra, municipio: j.params.municipio, orgao: j.params.orgao, vencedor: j.params.vencedor, de: j.params.de, ate: j.params.ate }).filter(([, v]) => v)));
  box.innerHTML = `<div class="alert alert-info small py-2">${lista.map((j) => `<div><i class="bi bi-hourglass-split"></i> <b>${esc(j.params.termo || 'Desertas')}</b> (${fmtNum(j.params.amostra)} licitações): ${j.status === 'pronto' ? `<b>pronta</b> — <a href="${esc(link(j))}">abrir resultado</a>` : `em andamento — ${esc(j.etapa)}${j.licitacoes ? ` (${j.lidas}/${j.licitacoes})` : ''} · <a href="${esc(link(j))}">acompanhar</a>`}</div>`).join('')}</div>`;
  if (lista.some((j) => j.status === 'rodando')) setTimeout(() => { if (location.hash.startsWith('#mercado') && $('#avisoGrandes')) mostrarGrandes(); }, 8000);
}
async function pgMercado(params) {
  clearTimeout(mercadoTimer);
  const aba = ['produto', 'comprados', 'desertas'].includes(params.aba) ? params.aba : 'produto';
  view.innerHTML = `${cabecalho('Análise de mercado', 'Descubra o que o governo mais compra, onde há pouca concorrência e quanto ele paga.')}
    <ul class="nav nav-pills mb-3 p-1 rounded-3 d-inline-flex flex-wrap" style="background:#fff;border:1px solid var(--line)">
      ${[['produto', 'bi-graph-up', 'Preços e concorrência'], ['comprados', 'bi-trophy', 'Mais comprados agora'], ['desertas', 'bi-door-open', 'Desertas e fracassadas']]
        .map(([k, ic, t]) => `<li class="nav-item"><a class="nav-link ${k === aba ? 'active' : ''}" href="#mercado?aba=${k}${params.uf ? `&uf=${esc(params.uf)}` : ''}"><i class="bi ${ic}"></i> ${t}</a></li>`).join('')}
    </ul><div id="corpo"></div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para fazer análises de mercado.'); return; }
  mostrarGrandes();
  if (aba === 'comprados') return abaMaisComprados(params);
  if (aba === 'desertas') return abaDesertas(params);
  const ufMap = Object.fromEntries(META.ufs.map((u) => [u, u]));
  $('#corpo').innerHTML = `<form class="filters" id="fMerc">
      <div class="row g-2">
        <div class="col-lg-4"><input class="form-control" name="termo" required maxlength="120" value="${esc(params.termo || '')}" placeholder="Produto ou serviço (ex.: papel A4, cartucho HP 664, merenda)"></div>
        <div class="col-6 col-lg-2"><select class="form-select" name="uf">${opts(ufMap, params.uf, 'Todo o Brasil')}</select></div>
        <div class="col-6 col-lg-2"><select class="form-select" name="ano" title="Analisar todas as compras de um ano (usa o histórico de preços da nossa base)">${(() => { const a = new Date().getFullYear(), sel = (/^(\d{4})-01-01$/.exec(params.de || '') || [])[1] === (/^(\d{4})-12-31$/.exec(params.ate || '') || [])[1] ? (/^(\d{4})-01-01$/.exec(params.de || '') || [])[1] : ''; return `<option value="">Últimas licitações</option>${Array.from({ length: 2 }, (_, i) => a - i).map((y) => `<option value="${y}" ${String(y) === sel ? 'selected' : ''}>Ano de ${y}${y === a ? ' (até hoje)' : ''}</option>`).join('')}`; })()}</select></div>
        <div class="col-6 col-lg-2"><select class="form-select" name="amostra" title="Quantas licitações encerradas analisar (sem ano escolhido)">${opts({ 40: '40 licitações', 80: '80 licitações', 150: '150 licitações', 300: '300 licitações', 500: '500 licitações (mais lento)', 1000: '1.000 (segundo plano)', 2000: '2.000 (segundo plano)' }, params.amostra || '40', '').replace('<option value=""></option>', '')}</select></div>
        <div class="col-lg-2 d-grid"><button class="btn btn-primary"><i class="bi bi-graph-up"></i> Analisar</button></div>
      </div>
      <details class="mt-2" ${params.municipio || params.orgao || params.vencedor || params.de || params.ate ? 'open' : ''}><summary class="small text-muted" style="cursor:pointer"><i class="bi bi-funnel"></i> Mais filtros (cidade, órgão, vencedor, datas)</summary>
        <div class="row g-2 mt-1">
          <div class="col-6 col-lg-3"><select class="form-select form-select-sm" name="municipio" ${params.uf ? '' : 'disabled'}><option value="">${params.uf ? 'Todas as cidades' : 'Cidade (escolha o estado)'}</option>${params.municipio ? `<option value="${esc(params.municipio)}" selected>${esc(params.municipio)}</option>` : ''}</select></div>
          <div class="col-6 col-lg-3"><input class="form-control form-control-sm" name="orgao" placeholder="Órgão (ex.: prefeitura, hospital)" value="${esc(params.orgao || '')}"></div>
          <div class="col-12 col-lg-3"><input class="form-control form-control-sm" name="vencedor" placeholder="Quem venceu (fornecedor)" value="${esc(params.vencedor || '')}"></div>
          <div class="col-6 col-lg-3"><div class="input-group input-group-sm"><span class="input-group-text">De</span><input type="date" class="form-control" name="de" value="${esc(params.de || '')}"></div></div>
          <div class="col-6 col-lg-3"><div class="input-group input-group-sm"><span class="input-group-text">Até</span><input type="date" class="form-control" name="ate" value="${esc(params.ate || '')}"></div></div>
          <div class="col-12 col-lg-9 small text-muted align-self-center">Com ano ou filtros, a análise usa o histórico de preços pagos da nossa base, na hora, e considera todas as compras do período (não só 40 licitações). A base guarda os últimos 24 meses.</div>
        </div></details>
      <div class="small text-muted mt-2">Mostra preço pago, quem compra, quem vence, nível de concorrência e itens desertos. Para tirar produtos parecidos, use o sinal de menos: <code>papel A4 -verge -fotográfico</code>.</div>
    </form>
    <div id="resMerc">${params.termo ? '' : vazio('bi-graph-up', 'Digite um produto e clique em Analisar. Leva de 20 segundos a 2 minutos. Sem ideia do que vender? Veja a aba <a href="#mercado?aba=comprados">Mais comprados agora</a>.')}</div>`;
  const selCidade = $('#fMerc select[name="municipio"]'), selUf = $('#fMerc select[name="uf"]');
  const carregarCidades = async (uf, atual) => {
    if (!uf) { selCidade.innerHTML = '<option value="">Cidade (escolha o estado)</option>'; selCidade.disabled = true; return; }
    const lista = await api('/api/municipios?uf=' + uf).catch(() => []);
    selCidade.innerHTML = '<option value="">Todas as cidades</option>' + lista.map((m) => `<option value="${esc(m.nome)}" ${m.nome === atual ? 'selected' : ''}>${esc(m.nome)}</option>`).join('');
    selCidade.disabled = false;
  };
  selUf.addEventListener('change', () => carregarCidades(selUf.value, ''));
  $('#fMerc select[name="ano"]').addEventListener('change', (e) => { const y = e.target.value; $('#fMerc input[name="de"]').value = y ? `${y}-01-01` : ''; $('#fMerc input[name="ate"]').value = y ? `${y}-12-31` : ''; });
  if (params.uf) carregarCidades(params.uf, params.municipio || '');
  $('#fMerc').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (f.ano) { f.de = `${f.ano}-01-01`; f.ate = `${f.ano}-12-31`; }
    delete f.ano;
    location.hash = 'mercado?' + new URLSearchParams({ aba: 'produto', ...f });
  });
  if (!params.termo) return;
  const r = await rodarMercado({ tipo: 'produto', termo: params.termo, uf: params.uf || '', amostra: params.amostra || 40, atualizar: !!params.atualizar, municipio: params.municipio || '', orgao: params.orgao || '', vencedor: params.vencedor || '', de: params.de || '', ate: params.ate || '' });
  if (r) desenharMercado(r, params);
}

/** Inicia a análise no servidor e acompanha o progresso; devolve o resultado (ou null se o usuário saiu da página) */
async function rodarMercado(body) {
  const rota = location.hash;
  const mostrar = (j) => {
    $('#resMerc').innerHTML = `<div class="panel p-4 text-center"><div class="spinner-border text-primary mb-3"></div>
      <div class="fw-semibold" style="color:var(--ink)">${esc(j.etapa)}</div>
      <div class="small text-muted mt-1">${j.licitacoes ? `${j.lidas} de ${j.licitacoes} licitações lidas` : ''}${j.itens ? ` · ${j.itens} itens encontrados` : ''}${j.resultadosLidos ? ` · ${j.resultadosLidos} resultados lidos` : ''}</div></div>`;
  };
  try {
    let j = await api('/api/mercado', { method: 'POST', body });
    while (j.status === 'rodando') {
      if (location.hash !== rota) return null;
      mostrar(j);
      await new Promise((r) => { mercadoTimer = setTimeout(r, 2000); });
      j = await api(`/api/mercado/${j.id}`);
    }
    if (location.hash !== rota) return null;
    if (j.status === 'erro') { $('#resMerc').innerHTML = erro(j.erro); return null; }
    return j.resultado;
  } catch (e) { if (location.hash === rota) $('#resMerc').innerHTML = erro(e.message); return null; }
}

const NIVEL_CONC = {
  baixa: ['Baixa concorrência', 'success', 'bi-emoji-smile', 'Boa oportunidade: os órgãos têm dificuldade de comprar e os preços saem perto do estimado.'],
  media: ['Concorrência média', 'warning', 'bi-emoji-neutral', 'Disputa moderada: dá para vencer com preço bem calculado.'],
  alta: ['Alta concorrência', 'danger', 'bi-emoji-frown', 'Muitas empresas disputam e o preço cai bastante. Margem apertada.'],
};

function tabelaDesertas(itens) {
  if (!itens.length) return '';
  return `<div class="panel table-responsive"><table class="table table-sm small align-middle mb-0">
    <thead><tr class="text-muted"><th class="fw-medium ps-3">Data</th><th class="fw-medium">Órgão</th><th class="fw-medium">Item</th><th class="fw-medium text-end">Qtd</th>
      <th class="fw-medium text-end">Estimado (un.)</th><th class="fw-medium">Situação</th><th class="fw-medium pe-3">Repetição</th></tr></thead>
    <tbody>${itens.map((x) => `<tr><td class="ps-3 text-nowrap">${fmtDia(x.data)}</td>
      <td>${esc(x.orgao)}<div class="text-muted" style="font-size:.75rem">${esc(x.municipio || '')}/${esc(x.uf || '')}</div></td>
      <td style="min-width:240px">${esc(String(x.descricao).slice(0, 150))}${String(x.descricao).length > 150 ? '…' : ''}
        <div style="font-size:.75rem">${x.beneficio ? `<span class="chip">${esc(x.beneficio)}</span> ` : ''}<span class="text-muted">${esc(x.materialServico || '')}</span>
        ${x.linkPncp ? ` · <a href="${esc(x.linkPncp)}" target="_blank" rel="noopener">ver no PNCP</a>` : ''}</div>
        <details style="font-size:.78rem" class="mt-1"><summary class="text-primary" style="cursor:pointer"><i class="bi bi-card-list"></i> Detalhes do item</summary>
          <div class="mt-1 p-2 rounded-2" style="background:var(--bg)">
            <div style="white-space:pre-line">${esc(String(x.descricao || ''))}</div>
            <div class="row g-1 mt-1">${[['Licitação', x.titulo], ['Modalidade', x.modalidade], ['Item nº', x.numero], ['Órgão (CNPJ)', x.orgaoCnpj ? `${x.orgao} · ${fmtDoc(x.orgaoCnpj)}` : x.orgao],
              ['Quantidade', `${fmtNum(x.quantidade)} ${x.unidade || ''}`], ['Valor unitário estimado', x.valorUnitario != null ? fmtR(x.valorUnitario) : 'sigiloso'],
              ['Valor total estimado', x.valorTotal != null ? fmtR(x.valorTotal) : 'sigiloso'], ['Situação', x.situacao], ['Benefício ME/EPP', x.beneficio || 'ampla participação'], ['Tipo', x.materialServico]]
              .filter(([, v]) => v != null && v !== '').map(([k, v]) => `<div class="col-6"><span class="text-muted">${k}:</span> <b>${esc(String(v))}</b></div>`).join('')}</div>
            ${x.lid ? `<a class="btn btn-sm btn-outline-primary mt-2" href="#licitacao?id=${encodeURIComponent(x.lid)}"><i class="bi bi-search"></i> Abrir a licitação completa (itens e edital)</a>` : ''}
          </div></details></td>
      <td class="text-end text-nowrap">${fmtNum(x.quantidade)} ${esc(x.unidade)}</td>
      <td class="text-end">${fmtR(x.valorUnitario)}</td>
      <td><span class="badge ${x.situacao === 'Deserto' ? 'text-bg-warning' : 'text-bg-danger'}">${esc(x.situacao)}</span></td>
      <td class="pe-3">${x.republicada ? `<a href="#licitacao?id=${encodeURIComponent(x.republicada.id)}" class="text-success fw-medium"><i class="bi bi-arrow-repeat"></i> Aberta de novo</a><div class="text-muted" style="font-size:.75rem">até ${fmtData(x.republicada.encerramento)}</div>`
        : x.orgaoTemAbertas ? `<span class="text-muted">${x.orgaoTemAbertas} licitação(ões) aberta(s) do órgão</span>` : '<span class="text-muted">ainda não</span>'}</td></tr>`).join('')}</tbody></table></div>`;
}

async function abaMaisComprados(params) {
  const ufMap = Object.fromEntries(META.ufs.map((u) => [u, u]));
  $('#corpo').innerHTML = `<form class="filters" id="fMais"><div class="row g-2">
      <div class="col-6 col-lg-3"><select class="form-select" name="uf">${opts(ufMap, params.uf, 'Todo o Brasil')}</select></div>
      <div class="col-6 col-lg-3"><select class="form-select" name="ordem">${opts({ licitacoes: 'Mais licitações', valor: 'Maior valor estimado', orgaos: 'Mais órgãos comprando' }, params.ordem || 'licitacoes', '').replace('<option value=""></option>', '')}</select></div>
      <div class="col-lg-6 small text-muted d-flex align-items-center">Produtos e serviços que aparecem em mais licitações abertas agora. Clique para ver preços pagos e concorrência.</div>
    </div></form><div id="resMerc"><div class="panel p-4 text-center"><div class="spinner-border text-primary"></div></div></div>`;
  $('#fMais').addEventListener('change', (e) => { location.hash = 'mercado?' + new URLSearchParams({ aba: 'comprados', ...Object.fromEntries(new FormData(e.currentTarget)) }); });
  const rota = location.hash;
  let r;
  try { r = await api('/api/mercado/mais-comprados?' + new URLSearchParams({ uf: params.uf || '', ordem: params.ordem || 'licitacoes' })); }
  catch (e) { if (location.hash === rota) $('#resMerc').innerHTML = erro(e.message); return; }
  if (location.hash !== rota) return;
  if (!r.produtos.length) { $('#resMerc').innerHTML = vazio('bi-hourglass-split', `Os itens das licitações abertas ainda estão sendo lidos (${r.cobertura}% prontos). Volte em alguns minutos.`); return; }
  const max = Math.max(...r.produtos.map((x) => x[r.ordem]));
  $('#resMerc').innerHTML = `<div class="result-count"><span><b>${fmtNum(r.totalProdutos)}</b> produtos em ${fmtNum(r.itensLidos)} itens de licitações abertas${params.uf ? ` em ${esc(params.uf)}` : ''}</span>
      ${r.cobertura < 95 ? `<span class="chip">itens lidos de ${r.cobertura}% das licitações abertas</span>` : ''}</div>
    <div class="panel table-responsive"><table class="table table-sm small align-middle mb-0">
      <thead><tr class="text-muted"><th class="fw-medium ps-3">#</th><th class="fw-medium">Produto</th><th class="fw-medium text-end">Licitações</th><th class="fw-medium text-end">Órgãos</th>
        <th class="fw-medium text-end">Valor estimado</th><th class="fw-medium text-end">Preço de referência</th><th class="fw-medium">Próximo prazo</th><th class="fw-medium pe-3"></th></tr></thead>
      <tbody>${r.produtos.map((x, k) => `<tr><td class="ps-3 text-muted">${k + 1}</td>
        <td style="min-width:240px"><div class="fw-semibold text-capitalize" style="color:var(--ink)">${esc(x.produto)}</div>
          <div class="text-muted" style="font-size:.75rem">${esc(x.exemplo)}</div>
          <div class="bar mt-1" style="max-width:220px"><span style="width:${(x[r.ordem] / max) * 100}%"></span></div></td>
        <td class="text-end">${fmtNum(x.licitacoes)}</td><td class="text-end">${fmtNum(x.orgaos)}${x.ufs > 1 ? `<div class="text-muted" style="font-size:.75rem">${x.ufs} UFs</div>` : ''}</td>
        <td class="text-end">${fmtR(x.valorTotal)}</td><td class="text-end text-nowrap">${fmtR(x.precoMediano)}<div class="text-muted" style="font-size:.75rem">por ${esc(x.unidade)}</div></td>
        <td class="text-nowrap">${fmtData(x.proximoEncerramento)}</td>
        <td class="pe-3 text-nowrap"><a class="btn btn-sm btn-ghost" title="Preços pagos e concorrência" href="#mercado?${new URLSearchParams({ aba: 'produto', termo: x.produto, uf: params.uf || '' })}"><i class="bi bi-graph-up"></i></a>
          <a class="btn btn-sm btn-ghost" title="Ver licitações abertas" href="#busca?${new URLSearchParams({ q: x.produto, emItens: '1', uf: params.uf || '' })}"><i class="bi bi-search"></i></a></td></tr>`).join('')}</tbody></table></div>
    <p class="small text-muted mt-3">Produtos agrupados pelas primeiras palavras da descrição do item. Valor estimado = soma de quantidade × preço de referência dos órgãos. Atualizado a cada hora.</p>`;
}

async function abaDesertas(params) {
  const ufMap = Object.fromEntries(META.ufs.map((u) => [u, u]));
  $('#corpo').innerHTML = `<form class="filters" id="fDes"><div class="row g-2">
      <div class="col-lg-6"><input class="form-control" name="termo" maxlength="120" value="${esc(params.termo || '')}" placeholder="Produto ou serviço (opcional — em branco procura tudo)"></div>
      <div class="col-6 col-lg-2"><select class="form-select" name="uf">${opts(ufMap, params.uf, 'Todo o Brasil')}</select></div>
      <div class="col-6 col-lg-2"><select class="form-select" name="amostra">${opts({ 80: '80 licitações', 150: '150 licitações', 300: '300 licitações', 500: '500 licitações (mais lento)', 1000: '1.000 (segundo plano)', 2000: '2.000 (segundo plano)' }, params.amostra || '150', '').replace('<option value=""></option>', '')}</select></div>
      <div class="col-lg-2 d-grid"><button class="btn btn-primary"><i class="bi bi-search"></i> Procurar</button></div></div>
      <div class="small text-muted mt-2"><b>Deserta</b>: nenhuma empresa apareceu. <b>Fracassada</b>: ninguém foi aceito (preço alto, documento faltando). O órgão continua precisando e costuma repetir a licitação — e na repetição a concorrência é pequena.</div>
    </form><div id="resMerc">${params.buscar ? '' : vazio('bi-door-open', 'Procure itens que ficaram sem vencedor nas licitações encerradas mais recentes. Leva de 30 segundos a 3 minutos.')}</div>`;
  $('#fDes').addEventListener('submit', (e) => { e.preventDefault(); location.hash = 'mercado?' + new URLSearchParams({ aba: 'desertas', buscar: '1', ...Object.fromEntries(new FormData(e.target)) }); });
  if (!params.buscar) return;
  const r = await rodarMercado({ tipo: 'desertas', termo: params.termo || '', uf: params.uf || '', amostra: params.amostra || 150, atualizar: !!params.atualizar });
  if (!r) return;
  const daBase = r.amostra.fonte === 'base';
  const linkAtualizar = '#mercado?' + new URLSearchParams({ aba: 'desertas', buscar: '1', termo: params.termo || '', uf: params.uf || '', amostra: params.amostra || 150, atualizar: '1' });
  const linkAlerta = '#alertas?' + new URLSearchParams({ q: params.termo || '', uf: params.uf || '', desertas: '1' });
  const st = r.situacoes;
  const republicadas = r.itens.filter((x) => x.republicada).length;
  $('#resMerc').innerHTML = `<div class="panel p-3 mb-3 d-flex flex-wrap align-items-center gap-2 small">
      <i class="bi ${daBase ? 'bi-database-check' : 'bi-cloud-check'} text-success"></i>
      <span>${daBase ? `Da nossa base: itens que ficaram sem vencedor nos <b>últimos ${r.amostra.dias} dias</b> (atualizada a cada 10 min).` : `Consulta feita agora no PNCP em ${fmtNum(r.amostra.licitacoesAnalisadas)} licitações encerradas.`}</span>
      <span class="ms-auto d-flex gap-2">${daBase ? `<a class="btn btn-sm btn-ghost" href="${linkAtualizar}"><i class="bi bi-arrow-clockwise"></i> Varrer o PNCP agora</a>` : ''}
      ${params.termo ? `<a class="btn btn-sm btn-outline-primary" href="${linkAlerta}"><i class="bi bi-bell"></i> Me avise das próximas</a>` : ''}</span></div>
    <div class="row g-3">
      ${[daBase ? ['Na base', fmtNum(r.amostra.total), 'itens sem vencedor'] : ['Itens lidos', fmtNum(r.amostra.itensLidos), `${fmtNum(r.amostra.licitacoesAnalisadas)} licitações encerradas`],
        ['Desertos', fmtNum(st.deserto), 'nenhuma empresa participou'],
        ['Fracassados', fmtNum(st.fracassado), 'nenhuma proposta aceita'],
        ['Já abertas de novo', fmtNum(republicadas), 'o mesmo órgão tem licitação aberta com o item']]
        .map(([t, n, d]) => `<div class="col-6 col-lg-3"><div class="kpi"><span class="lbl">${t}</span><div class="num">${n}</div><div class="lbl">${d}</div></div></div>`).join('')}
    </div>
    ${r.produtos.length ? `<h2 class="section-title">Produtos que mais ficam sem vencedor</h2>
      <div class="panel p-3"><div class="d-flex flex-wrap gap-2">${r.produtos.map((g) => `<a class="chip text-decoration-none text-capitalize" href="#mercado?${new URLSearchParams({ aba: 'produto', termo: g.produto, uf: r.uf || '' })}" title="${g.desertos} deserto(s), ${g.fracassados} fracassado(s) · ${g.orgaos} órgão(s)">${esc(g.produto)} <b>${g.itens}</b></a>`).join('')}</div></div>` : ''}
    <h2 class="section-title">Itens desertos e fracassados <span class="small text-muted fw-normal">maiores valores primeiro</span></h2>
    ${r.itens.length ? tabelaDesertas(r.itens) : vazio('bi-check2-circle', 'Nenhum item deserto ou fracassado nessa amostra. Tente aumentar a amostra ou mudar o produto/estado.')}
    <p class="small text-muted mt-3">"Aberta de novo" compara com as licitações abertas na nossa base: mesmo órgão e item com as mesmas palavras. Confira o edital antes de participar.</p>`;
}

function desenharMercado(r, params) {
  const a = r.amostra;
  if (!a.precosPagos && !r.desertas?.length) {
    $('#resMerc').innerHTML = vazio('bi-search', `Não encontramos preços pagos para "${esc(r.termo)}" nas ${a.licitacoesAnalisadas} licitações encerradas analisadas. Tente um termo mais simples (ex.: "papel A4" em vez da descrição completa).`);
    return;
  }
  const faixa = (u) => `${fmtR(u.q1)} a ${fmtR(u.q3)}`;
  const cardsPreco = r.unidades.slice(0, 3).map((u) => `<div class="col-md-4"><div class="kpi">
      <div class="d-flex justify-content-between"><span class="lbl">Preço pago por <b style="color:var(--ink)">${esc(u.unidade)}</b></span><span class="chip">${u.n} preço(s)</span></div>
      <div class="num" style="margin-top:.4rem">${fmtR(u.mediana)}</div>
      <div class="lbl">mediana · metade dos preços fica entre ${faixa(u)}</div>
      ${u.maximo > u.minimo ? (() => { const pc = (v) => Math.max(0, Math.min(100, ((v - u.minimo) / (u.maximo - u.minimo)) * 100)); return `<div class="mt-2" style="position:relative;height:10px;background:var(--line,#e5e7eb);border-radius:99px" title="Faixa dos preços pagos: do menor ao maior; o trecho forte é onde ficam metade dos preços"><div style="position:absolute;left:${pc(u.q1)}%;width:${Math.max(2, pc(u.q3) - pc(u.q1))}%;top:0;bottom:0;background:var(--brand);opacity:.35;border-radius:99px"></div><div style="position:absolute;left:calc(${pc(u.mediana)}% - 3px);width:6px;top:-3px;bottom:-3px;background:var(--brand);border-radius:3px"></div></div><div class="d-flex justify-content-between text-muted" style="font-size:.7rem"><span>${fmtR(u.minimo)}</span><span>${fmtR(u.maximo)}</span></div>`; })() : ''}
      <div class="small mt-2" style="display:grid;gap:.15rem">
        <span class="text-muted">Média sem extremos: <b style="color:var(--ink)">${fmtR(u.mediaSemExtremos)}</b></span>
        <span class="text-muted">Menor e maior: ${fmtR(u.minimo)} – ${fmtR(u.maximo)}</span>
        ${u.descontoMedio != null ? `<span class="text-muted">Desconto médio sobre o estimado: <b style="color:var(--brand)">${u.descontoMedio.toFixed(1).replace('.', ',')}%</b></span>` : ''}
      </div></div></div>`).join('');

  const abertasUn = r.abertas.unidades?.[0];
  const linkAbertas = '#busca?' + new URLSearchParams({ q: r.termo.split(/\s+/).filter((w) => !w.startsWith('-')).join(' '), emItens: '1', uf: r.uf || '' });
  const tabela = (titulo, linhas, colNome) => `<div class="col-lg-6"><h2 class="section-title">${titulo}</h2><div class="panel table-responsive"><table class="table table-sm small align-middle mb-0">
      <thead><tr class="text-muted"><th class="fw-medium ps-3">${colNome}</th><th class="fw-medium text-end">Itens</th><th class="fw-medium text-end">Preço médio</th><th class="fw-medium text-end pe-3">Total</th></tr></thead>
      <tbody>${linhas.map((x) => `<tr><td class="ps-3"><div class="fw-medium" style="color:var(--ink)">${esc(x.nome)}</div><div class="text-muted" style="font-size:.75rem">${esc(fmtDoc(x.doc))}${x.ufs ? ` · ${esc(x.ufs)}` : ''}</div><div class="bar mt-1" style="height:4px" title="${Math.round((x.valorTotal / Math.max(1, linhas.reduce((t, y) => t + y.valorTotal, 0))) * 100)}% do valor desta lista"><span style="width:${(x.valorTotal / Math.max(1, linhas[0]?.valorTotal || 1)) * 100}%"></span></div></td>
        <td class="text-end">${x.compras}</td><td class="text-end">${fmtR(x.precoMedio)}</td><td class="text-end pe-3">${fmtR(x.valorTotal)}</td></tr>`).join('')}</tbody></table></div></div>`;
  const maxUf = Math.max(1, ...r.porUf.map((x) => x.compras));
  const cc = r.concorrencia || {}, st = r.situacoes || {};
  const [nivelTxt, nivelCor, nivelIco, nivelDica] = NIVEL_CONC[cc.nivel] || ['Concorrência indefinida', 'secondary', 'bi-question-circle', ''];
  const pct = (n) => (st.total ? `${((n / st.total) * 100).toFixed(0)}%` : '—');
  const blocoConc = `<h2 class="section-title" id="mConc">Concorrência</h2>
    <div class="row g-3">
      <div class="col-lg-5"><div class="panel p-3 h-100">
        <div class="d-flex align-items-center gap-3"><span class="ico rounded-3 d-grid text-bg-${nivelCor}" style="width:48px;height:48px;place-items:center;font-size:1.4rem"><i class="bi ${nivelIco}"></i></span>
          <div><div class="fw-bold fs-5" style="color:var(--ink)">${nivelTxt}</div><div class="small text-muted">${nivelDica}</div></div></div>
        <ul class="small mt-3 mb-0 ps-3" style="display:grid;gap:.3rem">${(cc.motivos || []).map((m) => `<li>${esc(m.texto)}</li>`).join('')}</ul>
        <div class="text-muted mt-2" style="font-size:.75rem">Estimativa: o PNCP não informa quantas empresas disputaram cada item.</div></div></div>
      <div class="col-lg-7"><div class="panel p-3 h-100"><div class="small fw-semibold mb-2" style="color:var(--ink)">O que aconteceu com ${fmtNum(st.total)} itens de "${esc(r.termo)}"</div>
        ${[['Homologados (com vencedor)', st.homologado, 'var(--brand)'], ['Desertos (ninguém participou)', st.deserto, '#d39e00'], ['Fracassados (nenhuma proposta aceita)', st.fracassado, '#dc3545'], ['Cancelados', st.cancelado, '#adb5bd'], ['Em andamento', st.andamento, '#9ec5fe']]
          .map(([t, n, c]) => `<div class="small d-flex justify-content-between"><span>${t}</span><span class="text-muted">${fmtNum(n || 0)} · ${pct(n || 0)}</span></div>
            <div class="bar mb-2" style="height:6px"><span style="width:${st.total ? ((n || 0) / st.total) * 100 : 0}%;background:${c}"></span></div>`).join('')}
        <div class="small text-muted mt-2">${st.exclusivoMe ? `<i class="bi bi-shop"></i> ${pct(st.exclusivoMe)} dos itens são exclusivos ou com cota para ME/EPP.` : ''}
          ${cc.quaseSemDesconto ? ` · ${cc.quaseSemDesconto} de ${cc.amostraDescontos} itens saíram com menos de 3% de desconto.` : ''}</div></div></div>
    </div>
    ${r.desertas?.length ? `<h2 class="section-title">Desertos e fracassados de "${esc(r.termo)}" <span class="small text-muted fw-normal">o órgão ainda precisa comprar</span></h2>${tabelaDesertas(r.desertas.slice(0, 50))}` : ''}`;
  const maxMes = Math.max(0, ...(r.porMes || []).map((m) => m.mediana)), baseMes = Math.min(...(r.porMes || [{ mediana: 0 }]).map((m) => m.mediana)) * 0.8; // eixo não começa no zero: as diferenças aparecem
  const blocoMes = (r.porMes || []).length >= 2 ? `<h2 class="section-title" id="mMes">Preço pago por mês <span class="small text-muted fw-normal">mediana por ${esc(r.unidades[0].unidade)}</span></h2>
    <div class="panel p-3"><div class="d-flex align-items-end gap-2" style="height:150px">${r.porMes.map((m) => `<div class="flex-fill text-center small" title="${m.n} preço(s)">
      <div class="text-muted" style="font-size:.7rem">${fmtR(m.mediana)}</div>
      <div style="height:${Math.max(6, ((m.mediana - baseMes) / Math.max(1, maxMes - baseMes)) * 100)}px;background:var(--brand);border-radius:4px 4px 0 0;opacity:.85"></div>
      <div class="text-muted" style="font-size:.7rem">${m.mes.slice(5)}/${m.mes.slice(2, 4)}</div></div>`).join('')}</div></div>` : '';

  const u0 = r.unidades[0], mesesOk = (r.porMes || []).filter((m) => m.mediana > 0), tend = mesesOk.length >= 2 ? ((mesesOk[mesesOk.length - 1].mediana / mesesOk[0].mediana) - 1) * 100 : null;
  const gasto = r.registros.reduce((t, x) => t + (x.valorTotal || 0), 0), kp = (ico, tom, tit, num, sub) => `<div class="col-6 col-lg-3"><div class="kpi h-100"><span class="lbl"><i class="bi ${ico}"></i> ${tit}</span><div class="num" style="margin-top:.3rem;${tom ? `color:${tom}` : ''}">${num}</div><div class="lbl">${sub}</div></div></div>`;
  const resumoTopo = u0 ? `<div class="row g-3">
    ${kp('bi-tag', '', 'Preço de referência', fmtR(u0.mediana), `por ${esc(u0.unidade)} · metade pagou entre ${fmtR(u0.q1)} e ${fmtR(u0.q3)}`)}
    ${kp(tend == null ? 'bi-activity' : tend >= 0 ? 'bi-graph-up-arrow' : 'bi-graph-down-arrow', tend == null ? '' : tend > 3 ? '#198754' : tend < -3 ? '#dc3545' : '', 'Tendência', tend == null ? '—' : `${tend > 0 ? '+' : ''}${tend.toFixed(0)}%`, tend == null ? 'poucos meses para comparar' : `mediana de ${mesesOk[0].mes.slice(5)}/${mesesOk[0].mes.slice(2, 4)} a ${mesesOk[mesesOk.length - 1].mes.slice(5)}/${mesesOk[mesesOk.length - 1].mes.slice(2, 4)}`)}
    ${kp(nivelIco, '', 'Concorrência', nivelTxt.replace(/^Concorrência\s*/i, '') || nivelTxt, `${st.total ? `${pct(st.homologado || 0)} dos itens com vencedor` : ''}${st.deserto ? ` · ${pct(st.deserto)} desertos` : ''}`)}
    ${kp('bi-cash-coin', '', 'Mercado (compras listadas)', fmtCompacto(gasto), `${fmtNum(a.precosPagos)} preços · ${fmtNum(r.abertas.total)} item(ns) em licitações abertas`)}
  </div>` : '';
  $('#resMerc').innerHTML = `
    <div class="result-count"><span><b>${fmtNum(a.precosPagos)}</b> preços pagos em <b>${fmtNum(a.licitacoesAnalisadas)}</b> licitações encerradas${r.uf ? ` em ${esc(r.uf)}` : ''}</span>${a.servicosOcultos ? `<span class="badge text-bg-light ms-2" title="Aluguel, preço por hora e serviços não entram: não são venda de produto. Para ver, busque por exemplo &quot;locação de ${esc(r.termo || '')}&quot;.">${fmtNum(a.servicosOcultos)} de aluguel/serviço ocultados</span>` : ''}
      ${a.fonte === 'base' ? `<span class="chip"><i class="bi bi-database-check"></i> nossa base · ${fmtDia(a.desde)} a ${fmtDia(a.ate)}</span>
        <a class="btn btn-sm btn-ghost" href="#mercado?${new URLSearchParams({ aba: 'produto', termo: r.termo, uf: r.uf || '', amostra: params.amostra || 40, atualizar: '1' })}" title="Consultar o PNCP agora (leva até 2 minutos)"><i class="bi bi-arrow-clockwise"></i> Atualizar com o PNCP</a>`
        : `<span class="chip">${fmtNum(a.encerradasNoPncp)} licitações com "${esc(r.termo)}" no PNCP</span>`}
      <a class="btn btn-sm btn-ghost" href="#alertas?${new URLSearchParams({ q: r.termo, uf: r.uf || '', desertas: '1' })}"><i class="bi bi-bell"></i> Alerta</a>
      <button class="btn btn-sm btn-ghost ms-auto" id="expMerc"><i class="bi bi-filetype-csv"></i> Exportar</button></div>
    ${resumoTopo}
    <div class="d-flex flex-wrap gap-2 my-3" id="mercAtalhos">${[['Preços', 'mPrecos'], ['Concorrência', 'mConc'], ['Evolução', 'mMes'], ['Quem compra e vende', 'mQuem'], ['Estados', 'mUf'], ['Compras', 'mReg']].map(([t, id]) => `<button type="button" class="chip border-0" data-ir="${id}">${t}</button>`).join('')}</div>
    <div id="mercChina"></div>
    <div class="row g-3" id="mPrecos">${cardsPreco}</div>
    ${r.unidades.length > 3 ? `<div class="small text-muted mt-2">Outras unidades: ${r.unidades.slice(3).map((u) => `${esc(u.unidade)} (${u.n}, mediana ${fmtR(u.mediana)})`).join(' · ')}</div>` : ''}

    <div class="panel p-3 mt-3 d-flex flex-wrap align-items-center gap-3">
      <span class="ico tone-blue rounded-3 d-grid" style="width:40px;height:40px;place-items:center"><i class="bi bi-folder2-open"></i></span>
      <div class="flex-grow-1"><div class="fw-semibold" style="color:var(--ink)">${fmtNum(r.abertas.total)} item(ns) parecido(s) em licitações abertas agora</div>
        <div class="small text-muted">${abertasUn ? `Preço de referência dos órgãos: mediana ${fmtR(abertasUn.mediana)} por ${esc(abertasUn.unidade)}` : 'Os itens das licitações abertas ainda estão sendo indexados.'}</div></div>
      <a class="btn btn-sm btn-outline-primary" href="${linkAbertas}">Ver licitações abertas</a></div>
    ${blocoConc}
    ${blocoMes}

    <div class="row g-3" id="mQuem">${tabela('Quem compra', r.compradores, 'Órgão')}${tabela('Quem vende (vencedores)', r.fornecedores, 'Fornecedor')}</div>

    <h2 class="section-title" id="mUf">Por estado <span class="small text-muted fw-normal">onde o governo paga mais e menos</span></h2>
    <div class="panel p-3" id="mUfBox"></div>

    <h2 class="section-title" id="mReg">Preços pagos <span class="small text-muted fw-normal">os ${Math.min(r.registros.length, 300)} mais recentes</span></h2>
    <div class="panel table-responsive"><table class="table table-sm small align-middle mb-0">
      <thead><tr class="text-muted"><th class="fw-medium ps-3">Data</th><th class="fw-medium">Comprador</th><th class="fw-medium">Item</th><th class="fw-medium text-end">Qtd</th>
        <th class="fw-medium text-end">Estimado</th><th class="fw-medium text-end">Pago</th><th class="fw-medium">Vencedor</th><th class="pe-3"></th></tr></thead>
      <tbody>${r.registros.map((x) => `<tr><td class="ps-3 text-nowrap">${fmtDia(x.data)}</td><td>${esc(x.orgao)}<div class="text-muted" style="font-size:.75rem">${esc(x.municipio)}/${esc(x.uf)}</div></td>
        <td style="min-width:220px">${esc(String(x.descricao).slice(0, 140))}</td><td class="text-end text-nowrap">${fmtNum(x.quantidade)} ${esc(x.unidade)}</td>
        <td class="text-end">${fmtR(x.valorEstimado)}</td><td class="text-end fw-semibold" style="color:var(--ink)">${fmtR(x.valorHomologado)}</td>
        <td>${esc(x.fornecedor)}${x.porte ? ` <span class="chip">${esc(x.porte)}</span>` : ''}</td>
        <td class="pe-3">${x.lid ? `<a class="btn btn-sm btn-outline-primary text-nowrap" href="#licitacao?id=${encodeURIComponent(x.lid)}"><i class="bi bi-search"></i> Detalhes</a>` : ''}</td></tr>`).join('')}</tbody></table></div>
    <p class="small text-muted mt-3">Fonte: resultados publicados no PNCP. Unidades de medida diferentes (caixa, pacote, resma) são separadas; a mediana é o valor mais confiável quando há preços fora do padrão.</p>`;

  { // gráfico por estado: mapa em quadrados (cada quadrado é um estado) + ranking
    const POS = { RR: [0, 3], AP: [0, 4], AM: [1, 2], PA: [1, 3], MA: [1, 4], CE: [1, 5], RN: [1, 6], AC: [2, 1], RO: [2, 2], TO: [2, 3], PI: [2, 4], PE: [2, 5], PB: [2, 6], MT: [3, 3], GO: [3, 4], BA: [3, 5], AL: [3, 6], MS: [4, 3], DF: [4, 4], MG: [4, 5], SE: [4, 6], SP: [5, 4], RJ: [5, 5], ES: [5, 6], PR: [6, 4], SC: [7, 4], RS: [8, 4] };
    const box = $('#mUfBox'), dados = Object.fromEntries(r.porUf.filter((x) => x.mediana > 0).map((x) => [x.uf, x]));
    const nac = u0 ? u0.mediana : null, vals = Object.values(dados).map((x) => x.mediana);
    let modo = 'preco';
    const desenhar = () => {
      const preco = modo === 'preco', ref = (x) => (preco ? x.mediana : x.compras), lista = Object.values(dados).sort((x, y) => (preco ? ref(x) - ref(y) : ref(y) - ref(x)));
      const mn = Math.min(...lista.map(ref)), mx = Math.max(...lista.map(ref)), t = (v) => (mx > mn ? (v - mn) / (mx - mn) : 0.5);
      const cor = (x) => { const k = t(ref(x)); return preco ? `rgba(${Math.round(25 + 205 * k)},${Math.round(135 - 70 * k)},${Math.round(84 - 30 * k)},0.85)` : `rgba(13,110,100,${0.18 + 0.72 * k})`; };
      const fm = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')}mi` : v >= 1e3 ? `${Math.round(v / 1e3)}mil` : String(Math.round(v)));
      const dif = (x) => (nac ? ((x.mediana / nac) - 1) * 100 : null);
      box.innerHTML = `<div class="d-flex flex-wrap align-items-center gap-2 mb-3"><div class="btn-group btn-group-sm" role="group"><button type="button" class="btn ${preco ? 'btn-primary' : 'btn-outline-primary'}" data-m="preco">Preço mediano</button><button type="button" class="btn ${preco ? 'btn-outline-primary' : 'btn-primary'}" data-m="compras">Nº de compras</button></div>
        <span class="small text-muted">${preco ? 'Verde = onde o governo paga menos · vermelho = onde paga mais. Quanto maior o preço, melhor para quem vende.' : 'Quanto mais escuro, mais compras do produto no estado.'}</span></div>
        <div class="row g-4"><div class="col-lg-5"><div style="display:grid;grid-template-columns:repeat(6,1fr);grid-auto-rows:46px;gap:5px;max-width:380px;margin:auto">${Object.entries(POS).map(([uf, [lin, col]]) => { const x = dados[uf]; return `<div title="${esc(uf)}${x ? `: ${x.compras} compra(s), mediana ${fmtR(x.mediana)}` : ': sem compras na amostra'}" style="grid-row:${lin + 1};grid-column:${col};border-radius:8px;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1.1;background:${x ? cor(x) : 'var(--line,#e9ecef)'};color:${x ? '#fff' : '#9aa3ad'};font-size:.72rem;font-weight:700"><span>${uf}</span>${x ? `<span style="font-weight:500;font-size:.62rem">${preco ? fm(x.mediana) : x.compras}</span>` : ''}</div>`; }).join('')}</div></div>
        <div class="col-lg-7"><div style="display:grid;gap:.45rem">${lista.map((x) => { const d = dif(x); return `<div class="small"><div class="d-flex justify-content-between"><b style="color:var(--ink)">${esc(x.uf)}</b><span class="text-muted">${preco ? `${fmtR(x.mediana)}${d != null ? ` · <span class="${d > 3 ? 'text-success' : d < -3 ? 'text-danger' : ''}">${d > 0 ? '+' : ''}${d.toFixed(0)}% vs. geral</span>` : ''} · ${x.compras} compra(s)` : `${x.compras} compra(s) · mediana ${fmtR(x.mediana)}`}</span></div><div class="mt-1" style="height:6px;background:var(--line,#e9ecef);border-radius:99px;overflow:hidden"><span style="display:block;height:100%;width:${Math.max(3, (ref(x) / mx) * 100)}%;background:var(--brand);border-radius:99px"></span></div></div>`; }).join('')}</div></div></div>`;
      box.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => { modo = b.dataset.m; desenhar(); }));
    };
    if (vals.length) desenhar(); else box.innerHTML = '<div class="small text-muted">Sem dados por estado nesta amostra.</div>';
  }
  $('#mercAtalhos')?.addEventListener('click', (e) => { const b = e.target.closest('[data-ir]'); if (b) document.getElementById(b.dataset.ir)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  const linhasReg = [...document.querySelectorAll('#mReg ~ .panel tbody tr')];
  if (linhasReg.length > 25) { linhasReg.slice(25).forEach((tr) => { tr.style.display = 'none'; }); const mais = document.createElement('button'); mais.className = 'btn btn-sm btn-ghost mt-2'; mais.textContent = `Mostrar as ${linhasReg.length - 25} restantes`; mais.onclick = () => { linhasReg.forEach((tr) => { tr.style.display = ''; }); mais.remove(); }; linhasReg[0].closest('.panel').after(mais); }
  if (USUARIO?.admin && u0) { // quanto custaria trazer da China (mesma conta da aba Importação > Comparar preços)
    const box = $('#mercChina'); const termo = r.termo.split(/\s+/).filter((w) => !w.startsWith('-')).join(' ');
    box.innerHTML = '<div class="panel p-3 small text-muted"><span class="spinner-border spinner-border-sm"></span> Calculando quanto custaria importar…</div>';
    api(`/api/importacao/comparar?${new URLSearchParams({ q: termo })}`).then((c) => {
      const m = c.ncms.find((x) => x.ncm === c.melhor), base = c.gov?.mediano ?? u0.mediana, custo = m?.custoBrasil, marg = custo ? Math.round((1 - custo / base) * 100) : null;
      box.innerHTML = `<div class="panel p-3 d-flex flex-wrap align-items-center gap-3"><span class="ico tone-blue rounded-3 d-grid" style="width:40px;height:40px;place-items:center"><i class="bi bi-globe-asia-australia"></i></span>
        <div class="flex-grow-1">${custo ? `<div class="fw-semibold" style="color:var(--ink)">Importando da China custa ≈ ${fmtR(custo)} por unidade${marg != null ? ` · <span class="${marg >= 30 ? 'text-success' : marg > 0 ? 'text-warning' : 'text-danger'}">margem ${marg}%</span>` : ''}</div>
          <div class="small text-muted">Contra ${fmtR(base)} que o governo paga (mediana). NCM ${esc(m.ncm)}: ${esc(String(m.descricao || '').slice(0, 70))}. Estimativa pela média do Comex Stat: confira com cotação real.</div>`
          : '<div class="fw-semibold" style="color:var(--ink)">Compare com o preço da China</div><div class="small text-muted">Não achei o custo de importação sozinho para este produto. Informe a sua cotação na aba Comparar preços.</div>'}</div>
        <a class="btn btn-sm btn-outline-primary" href="#importacao?aba=comparar&q=${encodeURIComponent(termo)}">Comparar com a China</a></div>`;
    }).catch(() => { box.innerHTML = ''; });
  }
  $('#expMerc').addEventListener('click', () => {
    const n = (v) => (v == null ? '' : String(Number(v).toFixed(2)).replace('.', ','));
    const c = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const linhas = [['Data', 'Órgão', 'CNPJ órgão', 'UF', 'Município', 'Item', 'Quantidade', 'Unidade', 'Valor estimado', 'Valor pago', 'Fornecedor', 'CNPJ fornecedor', 'Porte'].join(';')]
      .concat(r.registros.map((x) => [x.data, c(x.orgao), x.orgaoCnpj, x.uf, c(x.municipio), c(x.descricao), String(x.quantidade).replace('.', ','), c(x.unidade), n(x.valorEstimado), n(x.valorHomologado), c(x.fornecedor), x.fornecedorDoc, x.porte].join(';')));
    const blob = new Blob(['﻿' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const el = document.createElement('a'); el.href = URL.createObjectURL(blob); el.download = `mercado-${r.termo.replace(/[^\w\- ]+/g, '_').slice(0, 40)}.csv`; el.click();
    setTimeout(() => URL.revokeObjectURL(el.href), 1000);
  });
}

const fmtDoc = (d) => {
  const x = String(d || '').replace(/\D/g, '');
  if (x.length === 14) return x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (String(d).startsWith('PF-')) return 'Pessoa física';
  return d || '';
};

/* ---------- Prospecção (agente que oferece a proposta readequada para quem venceu obras) ---------- */
const STATUS_LEAD = { novo: ['Novos', 'secondary'], contatado: ['Contatados', 'primary'], respondeu: ['Responderam', 'info'], cliente: ['Clientes', 'success'], descartado: ['Descartados', 'light'] };
const QUALIDADE = { boa: ['Prévia pronta', 'success', 'A soma dos itens confere com o valor do edital.'], revisar: ['Prévia: revisar', 'warning', 'Parte da planilha pode não ter sido lida. Confira antes de mandar.'], ruim: ['Prévia: leitura errada', 'danger', 'As colunas do PDF foram lidas errado. Monte a planilha manualmente.'],
  resumo: ['Prévia: só o valor global', 'secondary', 'O órgão não publicou a planilha orçamentária no PNCP (só a capa ou os lotes). Peça a planilha ao vencedor quando ele responder.'] };
const fmtTel = (t) => (t ? String(t).replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '');
// mesmo critério do servidor: celular antigo de 8 dígitos ganha o 9; fixo não tem WhatsApp
const celularWhats = (t) => {
  let d = String(t || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11 && d[2] === '9') return d;
  if (d.length === 10 && '6789'.includes(d[2])) return `${d.slice(0, 2)}9${d.slice(2)}`;
  return null;
};
// respostas prontas para quando a empresa responde com uma pergunta (profissionais, sem explicar o método de cálculo)
const RESPOSTAS_PRONTAS = [
  { nome: 'Qual o procedimento?', texto: (emp) => `Olá${emp ? `, equipe da ${emp}` : ''}! Obrigado pelo retorno.\n\nO nosso *jurídico cuida de todo o procedimento*: analisa o contrato e os documentos publicados, apura o valor a que a empresa tem direito e elabora o pedido formal ao órgão, com a fundamentação legal necessária. Depois acompanhamos o andamento até a decisão.\n\nPara vocês é simples:\n1️⃣ Vocês nos autorizam a verificar o contrato (sem custo e sem compromisso);\n2️⃣ Nosso jurídico apura o valor e prepara o pedido completo;\n3️⃣ Vocês assinam e protocolamos junto ao órgão;\n4️⃣ Acompanhamos até a liberação.\n\nComo o prazo para esse tipo de pedido é limitado, quanto antes começarmos, menor o risco de perder o direito.\n\nPosso iniciar a verificação do contrato hoje?` },
  { nome: 'Quanto custa / como cobram?', texto: (emp) => `Olá${emp ? `, equipe da ${emp}` : ''}!\n\nNão há custo para verificar o contrato. Se houver valor a receber e o pedido for feito, nós só recebemos *se o órgão conceder*: um percentual do valor efetivamente liberado. Se não sair, vocês não pagam nada.\n\nQualquer correção que o órgão peça no pedido, ajustamos sem custo.\n\nPosso começar a verificação?` },
  { nome: 'Como vocês calcularam?', texto: (emp) => `Olá${emp ? `, equipe da ${emp}` : ''}!\n\nFazemos uma análise individual de cada contrato, com base no que está publicado (contrato, aditivos e índices oficiais). Se houver valor a receber, apresentamos o resultado *com a memória de cálculo completa* junto com o pedido, para vocês conferirem tudo antes de assinar.\n\nPosso iniciar a verificação do contrato?` },
  { nome: 'Vou pensar / falar com o sócio', texto: (emp) => `Claro${emp ? `, equipe da ${emp}` : ''}, sem pressa na decisão. Só lembro que esse tipo de pedido tem prazo e, depois dele, o valor pode se perder. Se quiserem, já deixamos a verificação do contrato pronta (sem custo) para vocês avaliarem com calma. Posso adiantar isso?` },
];
const ABRIR_WA = { app: 'Aplicativo do computador', web: 'WhatsApp Web', celular: 'Celular / navegador' };
const linkWhats = (numero, texto, modo) => {
  const q = `phone=55${numero}&text=${encodeURIComponent(texto)}`;
  return modo === 'app' ? `whatsapp://send?${q}` : modo === 'web' ? `https://web.whatsapp.com/send?${q}` : `https://wa.me/55${numero}?text=${encodeURIComponent(texto)}`;
};
/** Abre a conversa: o WhatsApp Web sempre na MESMA aba (nome fixo), para não pedir "usar aqui" e não abrir uma aba nova a cada empresa */
const abrirWhats = (url, modo) => {
  if (modo === 'app') { location.href = url; return; }
  const j = window.open(url, modo === 'web' ? 'radar_whatsapp' : '_blank');
  if (!j) alert('O navegador bloqueou a nova aba. Permita pop-ups para este site (ícone na barra de endereço) e clique de novo.');
  else try { j.focus(); } catch { /* segue */ }
};
/** Radar por WhatsApp: pega a mensagem pronta (rota) e abre o WhatsApp no número digitado */
const radarTelSalvo = () => { try { return localStorage.getItem('radarTesteTel') || ''; } catch { return ''; } };
const radarNumero = (txt) => { let t = String(txt || '').replace(/\D/g, ''); if (t.length >= 12 && t.startsWith('55')) t = t.slice(2); return t.length === 10 || t.length === 11 ? t : ''; };
async function radarEnviar(rota, tel, { copiar = false } = {}) {
  const num = radarNumero(tel);
  if (!copiar && !num) { toast('Digite o WhatsApp com DDD (10 ou 11 números)'); return; }
  const r = await api(rota);
  if (!r.ok) { toast(r.motivo || 'Não deu para montar o radar'); return; }
  if (copiar) { await navigator.clipboard.writeText(r.texto); toast(`Radar copiado (${r.total} licitações)`); return; }
  try { localStorage.setItem('radarTesteTel', num); } catch { /* sem armazenamento */ }
  abrirWhats(linkWhats(num, r.texto, modoWhats()), modoWhats()); toast(`Radar pronto: ${r.total} licitações. Toque em enviar no WhatsApp.`);
}
const NO_CELULAR = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const modoWhats = () => { const p = NO_CELULAR ? 'celular' : 'web'; try { return localStorage.getItem('modoWhats2') || p; } catch { return p; } };

/* "Cliente respondeu?": acha a empresa em todas as abas pelo número do WhatsApp, e-mail, CNPJ ou nome */
const NOME_ABA = { desclassificado: 'Perderam', empresa: 'Novos clientes', vencedor: 'Venceram', reequilibrio: 'Reequilíbrio' };
function ligarAchar() {
  const inp = $('#qAchar'), box = $('#acharRes');
  if (!inp) return;
  let t, seq = 0;
  const buscar = async () => {
    const q = inp.value.trim(), meu = ++seq;
    if (q.length < 3) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="small text-muted mt-2"><span class="spinner-border spinner-border-sm"></span> Procurando…</div>`;
    try {
      const r = await api('/api/prospeccao/achar?' + new URLSearchParams({ q }));
      if (meu !== seq) return;
      if (!r.length) { box.innerHTML = `<div class="small text-muted mt-2">Nenhuma empresa encontrada. Tente só os últimos 8 dígitos do número, ou uma palavra do nome da empresa.</div>`; return; }
      box.innerHTML = `<div class="achar-lista mt-2">${r.map((a) => {
        const l = a.licitacao, st = STATUS_LEAD[a.status]?.[0] || a.status;
        return `<div class="achar-item">
          <div class="d-flex flex-wrap align-items-center gap-1 mb-1">
            <span class="chip">${esc(NOME_ABA[a.tipo] || a.tipo)}</span><span class="chip">${esc(st)}</span>
            ${a.contatadoEm ? `<span class="small text-muted">mensagem em ${esc(fmtData(a.contatadoEm.replace(' ', 'T') + 'Z'))}</span>` : ''}
            <span class="small text-muted ms-auto">achada pelo ${esc(a.como)}</span></div>
          <div class="fw-semibold" style="color:var(--ink)">${esc(a.empresa)}</div>
          <div class="small" style="color:var(--ink-2)">${esc([l.modalidade, l.titulo].filter(Boolean).join(' ') || 'Licitação')} · ${esc(l.orgao)}${l.municipio ? ` · ${esc(l.municipio)}/${esc(l.uf)}` : ''}</div>
          ${l.objeto ? `<div class="small text-muted">${esc(l.objeto)}</div>` : ''}
          <div class="d-flex flex-wrap gap-2 mt-2">
            <a class="btn btn-sm btn-primary" href="#prospeccao?tipo=${a.tipo}&lead=${a.id}"><i class="bi bi-box-arrow-in-right"></i> Abrir</a>
            ${a.status !== 'respondeu' && a.status !== 'cliente' ? `<button class="btn btn-sm btn-outline-primary" data-respondeu="${a.id}" data-tipo="${a.tipo}"><i class="bi bi-reply"></i> Respondeu: pôr no funil</button>` : `<a class="btn btn-sm btn-outline-primary" href="#funil?etapa=todas&abrir=${a.id}"><i class="bi bi-funnel"></i> Ver no funil</a>`}
            ${l.url ? `<a class="btn btn-sm btn-ghost" href="${esc(l.url)}" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right"></i> Edital no PNCP</a>` : ''}
          </div></div>`;
      }).join('')}</div>`;
      box.querySelectorAll('[data-respondeu]').forEach((b) => b.addEventListener('click', async () => {
        b.disabled = true;
        try { await api(`/api/prospeccao/${b.dataset.respondeu}`, { method: 'PUT', body: { status: 'respondeu' } }); location.hash = `funil?abrir=${b.dataset.respondeu}`; }
        catch (e) { b.disabled = false; toast(e.message); }
      }));
    } catch (e) { if (meu === seq) box.innerHTML = erro(e.message); }
  };
  inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(buscar, 300); });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(t); buscar(); } });
}

/* Situação do envio de e-mail: de onde sai, para onde vão as respostas, teste */
async function painelEmail() {
  const box = $('#boxEmail');
  if (!box) return;
  let e;
  try { e = await api('/api/prospeccao/email'); } catch { return; }
  if (!box.isConnected) return;
  const ok = e.configurado && e.conexao?.ok;
  const situacao = !e.configurado ? '<span class="badge text-bg-danger">não configurado</span>'
    : e.conexao?.smtpBloqueado ? '<span class="badge text-bg-danger">bloqueado pelo Railway</span>'
    : ok ? '<span class="badge text-bg-success"><i class="bi bi-check-circle"></i> funcionando</span>'
    : `<span class="badge text-bg-danger">com erro</span>`;
  box.innerHTML = `<details class="panel p-3 email-box" ${ok ? '' : 'open'}>
    <summary class="d-flex flex-wrap align-items-center gap-2" style="cursor:pointer">
      <span class="fw-semibold" style="color:var(--ink)"><i class="bi bi-envelope-check"></i> E-mail de envio</span> ${situacao}
      ${e.remetente ? `<span class="small text-muted">sai de <b>${esc(e.remetente)}</b></span>` : ''}
      <span class="small text-muted ms-auto">hoje ${e.enviadosHoje}/${e.limiteDia}</span></summary>
    <div class="small mt-2" style="color:var(--ink-2)">
      ${e.conexao?.smtpBloqueado || !e.configurado ? `<div class="alert alert-warning py-2 small mb-2">
          ${e.conexao?.smtpBloqueado ? '<b>O Railway bloqueia envio por SMTP</b> nos planos Free, Trial e Hobby (só libera no Pro). Por isso o e-mail não sai.' : '<b>O envio de e-mail ainda não está configurado.</b>'}
          Solução grátis, sem mudar de plano: enviar pela <b>Brevo</b> (até 300 e-mails/dia):
          <ol class="mb-0 mt-1 ps-3">
            <li>Crie a conta em <b>brevo.com</b>.</li>
            <li>Em <b>Senders, Domains &amp; Dedicated IPs → Senders</b>, adicione o seu e-mail de envio e confirme pelo link que chega nele.</li>
            <li>Em <b>SMTP &amp; API → API Keys</b>, gere uma chave.</li>
            <li>No Railway → <b>Variables</b>: <code>BREVO_API_KEY</code> = a chave, e <code>EMAIL_FROM</code> = <code>Seu Nome &lt;seu-email@gmail.com&gt;</code> (o mesmo e-mail confirmado).</li>
          </ol></div>` : ''}
      ${e.configurado ? `<div><b>Envio por:</b> ${{ brevo: 'Brevo (API)', resend: 'Resend (API)', smtp: 'SMTP' }[e.provedor] || '—'}</div>
           <div><b>Remetente (quem a empresa vê):</b> ${esc(e.remetente || '—')}</div>
           <div><b>Respostas vão para:</b> ${esc(e.responderPara || '—')} <span class="text-muted">(muda em "Sua oferta", campo e-mail para respostas)</span></div>
           ${e.conexao && !e.conexao.ok && !e.conexao.smtpBloqueado ? `<div class="text-danger mt-1"><i class="bi bi-exclamation-triangle"></i> ${esc(e.conexao.erro)}. Confira as variáveis de e-mail no Railway.</div>` : ''}
           <div class="mt-1"><b>Enviados:</b> ${e.totalEnviados} no total${e.ultimos.length ? ` · último para ${esc(e.ultimos[0].empresa || e.ultimos[0].para)} em ${esc(fmtData(String(e.ultimos[0].em).replace(' ', 'T') + 'Z'))}` : ' · nenhum ainda'}</div>
           ${e.falhas ? `<div class="text-danger"><b>${e.falhas} falha(s) nos últimos 7 dias</b>${e.ultimaFalha ? `: ${esc(e.ultimaFalha.erro)}` : ''}</div>` : ''}` : ''}
    </div>
    ${e.configurado ? `<form class="d-flex flex-wrap gap-2 mt-2" id="fTesteEmail"><input class="form-control form-control-sm" style="max-width:280px" name="para" type="email" value="${esc(USUARIO?.email || '')}" placeholder="seu e-mail">
      <button class="btn btn-sm btn-outline-primary"><i class="bi bi-send"></i> Enviar e-mail de teste</button><span class="small align-self-center" id="testeMsg"></span></form>` : ''}
  </details>`;
  $('#fTesteEmail')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = ev.target.querySelector('button'), msg = $('#testeMsg');
    b.disabled = true; msg.innerHTML = '<span class="spinner-border spinner-border-sm"></span> enviando…';
    try { const r = await api('/api/prospeccao/email/teste', { method: 'POST', body: { para: ev.target.para.value } }); msg.innerHTML = `<span class="text-success"><i class="bi bi-check-circle"></i> Enviado para ${esc(r.para)}. Veja a caixa de entrada (e o spam).</span>`; }
    catch (err) { msg.innerHTML = `<span class="text-danger">${esc(err.message)}</span>`; }
    finally { b.disabled = false; }
  });
}

async function pgProspeccao(params) {
  view.innerHTML = `${cabecalho('Prospecção', 'Quem perdeu licitação (principalmente quem estava ganhando no lance), empresas que ainda não vendem para o governo, quem acabou de vencer obras e contratos com reajuste a receber.')}<div id="corpo"></div>`;
  if (!USUARIO?.admin) { $('#corpo').innerHTML = vazio('bi-lock', 'Área restrita ao administrador.'); return; }
  const status = STATUS_LEAD[params.status] ? params.status : 'novo';
  let tipoSalvo = ''; try { tipoSalvo = localStorage.getItem('prospTipo') || ''; } catch {}
  const tipo = ['vencedor', 'empresa', 'reequilibrio'].includes(params.tipo || tipoSalvo) ? (params.tipo || tipoSalvo) : 'desclassificado'; // padrão: quem perdeu
  try { localStorage.setItem('prospTipo', tipo); } catch {}
  const servicoFiltro = params.servico || '';
  const setorFiltro = params.setor || '';
  const ufFiltro = /^[A-Z]{2}$/.test(params.uf || '') ? params.uf : '';
  const ganhandoFiltro = tipo === 'desclassificado' && params.ganhando === '1';
  const semPropostaFiltro = tipo === 'vencedor' && params.semProposta === '1';
  const semPlanilhaFiltro = tipo === 'desclassificado' && params.semPlanilha === '1';
  const reeqFiltro = tipo === 'reequilibrio' && ['pendente', 'urgente', 'em_breve'].includes(params.reeq) ? params.reeq : '';
  const hashCom = (extra) => '#prospeccao?' + new URLSearchParams({ tipo, status, ...(servicoFiltro ? { servico: servicoFiltro } : {}), ...(setorFiltro ? { setor: setorFiltro } : {}), ...(ufFiltro ? { uf: ufFiltro } : {}), ...(ganhandoFiltro ? { ganhando: '1' } : {}), ...(semPropostaFiltro ? { semProposta: '1' } : {}), ...(semPlanilhaFiltro ? { semPlanilha: '1' } : {}), ...(reeqFiltro ? { reeq: reeqFiltro } : {}), ...(extra.ganhando === '1' || extra.semPlanilha === '1' || extra.semProposta === '1' ? { ganhando: '', semPlanilha: '', semProposta: '' } : {}), ...extra }).toString().replace(/[^&=]+=(&|$)/g, '');
  const viva = paginaViva();
  const leadUnico = Number(params.lead) > 0 ? params.lead : '';
  $('#corpo').innerHTML = `
    <div class="achar-box mb-3">
      <label class="small fw-semibold mb-1" for="qAchar" style="color:var(--ink)"><i class="bi bi-reply"></i> Cliente respondeu? Ache a licitação dele</label>
      <div class="search-pill w-100" style="width:100%!important"><i class="bi bi-search"></i>
        <input class="form-control" id="qAchar" autocomplete="off" placeholder="Cole o número do WhatsApp, o e-mail ou o nome da empresa"></div>
      <div id="acharRes"></div>
    </div>
    <div id="boxEmail" class="mb-3"></div>
    <div class="seg-tipo mb-3" role="group">
      <a class="${tipo === 'desclassificado' ? 'ativo' : ''}" href="#prospeccao?tipo=desclassificado"><i class="bi bi-x-octagon"></i> Perderam <span class="badge" data-tipo="desclassificado"></span></a>
      <a class="${tipo === 'empresa' ? 'ativo' : ''}" href="#prospeccao?tipo=empresa"><i class="bi bi-shop"></i> Novos clientes <span class="badge" data-tipo="empresa"></span></a>
      <a class="${tipo === 'vencedor' ? 'ativo' : ''}" href="#prospeccao?tipo=vencedor"><i class="bi bi-trophy"></i> Venceram <span class="badge" data-tipo="vencedor"></span></a>
      <a class="${tipo === 'reequilibrio' ? 'ativo' : ''}" href="#prospeccao?tipo=reequilibrio"><i class="bi bi-graph-up-arrow"></i> Reequilíbrio <span class="badge" data-tipo="reequilibrio"></span></a>
    </div>
    ${tipo === 'reequilibrio' ? '<div class="small text-muted mb-2">Contratos públicos já assinados (PNCP) em que a empresa tem direito a <b>reajuste ou repactuação</b> a cada 12 meses e, pelo que está publicado, ainda não recebeu. O valor é calculado com os índices oficiais (Banco Central e IBGE) e o pedido sai pronto: requerimento em Word, memória de cálculo em Excel e roteiro de conferência.</div><div class="d-flex flex-wrap gap-2 mb-2" id="boxReeq"></div><div class="small text-muted mb-3" id="reeqBusca"></div>' : ''}
    ${tipo === 'empresa' ? '<div class="small text-muted mb-2">Empresas do seu interesse que ainda <b>não</b> são fornecedoras do governo (não estão no SICAF) — tiradas do cadastro de CNPJ da Receita Federal. Oferta: começar a vender para o governo.</div><div id="boxCadastro" class="mb-3"></div>' : ''}
    ${tipo === 'desclassificado' ? `<div class="d-flex flex-wrap gap-2 mb-3" id="boxGanhando"></div>` : ''}
    ${tipo === 'vencedor' ? `<div class="d-flex gap-2 mb-3" id="boxSemProposta"></div>` : ''}
    <div class="abas-rolam mb-2" id="abasLead">
      ${Object.entries(STATUS_LEAD).map(([k, [t]]) => `<a class="${k === status ? 'ativo' : ''}" href="${hashCom({ status: k })}">${t} <span data-cont="${k}"></span></a>`).join('')}
    </div>
    <div class="row g-2 mb-2">
      ${tipo !== 'vencedor' ? `<div class="col-6 col-md-3"><select class="form-select form-select-sm" id="selSetor" aria-label="Setor"></select></div>` : ''}
      ${tipo === 'desclassificado' ? `<div class="col-6 col-md-3"><select class="form-select form-select-sm" id="selServico" aria-label="Serviço"></select></div>` : ''}
      <div class="col-6 col-md-2"><select class="form-select form-select-sm" id="selUf" aria-label="Estado"><option value="">Todos os estados</option></select></div>
      <div class="col-12 col-md"><input class="form-control form-control-sm" id="qLead" placeholder="Filtrar empresa, cidade, órgão, CNPJ…" value="${esc(params.q || '')}"></div>
    </div>
    <div class="d-flex flex-wrap gap-2 mb-3">
      <button class="btn btn-success btn-sm" id="btnSeq" title="Uma empresa por vez: abre o WhatsApp com a mensagem pronta e já passa para a próxima"><i class="bi bi-whatsapp"></i> WhatsApp em sequência</button>
      <button class="btn btn-ghost btn-sm ${tipo === 'empresa' ? 'd-none' : ''}" id="btnProcurar"><i class="bi bi-search"></i> ${tipo === 'reequilibrio' ? 'Buscar mais contratos agora' : 'Procurar agora'}</button>
    </div>
    <div id="seqBox"></div>
    ${leadUnico ? `<div class="alert alert-info py-2 small d-flex align-items-center gap-2 mb-3"><i class="bi bi-funnel"></i> Mostrando só a empresa que você procurou. <a class="ms-auto" href="#prospeccao?tipo=${tipo}">Ver todas</a></div>` : ''}
    <div id="jobBox"></div><div id="listaLeads">${loading(120)}</div>
    <details class="panel p-3 mt-4 mb-2" id="boxResultados"><summary class="fw-semibold" style="color:var(--ink);cursor:pointer"><i class="bi bi-bar-chart"></i> Resultados dos contatos</summary><div id="painelResultados" class="mt-3"></div></details>
    <details class="panel p-3 mb-3" id="boxOferta"><summary class="fw-semibold" style="color:var(--ink);cursor:pointer"><i class="bi bi-sliders"></i> Sua oferta e filtros do agente</summary><div id="formOferta" class="mt-3">${loading(60)}</div></details>`;

  // oferta
  const of = await api('/api/prospeccao/oferta');
  if (!viva()) return;
  const campo = (n, rot, tipo = 'text', extra = '') => `<div class="col-md-${tipo === 'textarea' ? 12 : 4}"><label class="form-label small text-muted mb-1">${rot}</label>${tipo === 'textarea'
    ? `<textarea class="form-control form-control-sm" rows="2" name="${n}">${esc(of[n] ?? '')}</textarea>` : `<input class="form-control form-control-sm" type="${tipo}" name="${n}" value="${esc(Array.isArray(of[n]) ? of[n].join(' ') : of[n] ?? '')}" ${extra}>`}</div>`;
  $('#formOferta').innerHTML = `<form id="fOferta" class="row g-2">
      <div class="col-12"><div class="fw-semibold small mb-1" style="color:var(--ink)">Serviços que você oferece</div>
        <div class="small text-muted mb-2">Cada empresa recebe o serviço que resolve o problema dela (o sistema escolhe pelo motivo da desclassificação; você pode trocar na hora de mandar). Desmarque o que você não faz: essas empresas não entram no envio automático.</div>
        ${Object.entries(of.catalogo || {}).map(([k, sv]) => `<div class="border rounded-3 p-2 mb-2" data-servico="${k}">
          <div class="d-flex flex-wrap align-items-center gap-2"><div class="form-check m-0"><input class="form-check-input" type="checkbox" id="sv_${k}" data-sv="ativo" ${sv.ativo ? 'checked' : ''}>
            <label class="form-check-label fw-semibold small" for="sv_${k}">${esc(sv.nome)}</label></div><span class="small text-muted">para: ${esc(sv.publico)}</span></div>
          <textarea class="form-control form-control-sm mt-1" rows="2" data-sv="texto">${esc(sv.texto)}</textarea>
          <div class="row g-1 mt-1"><div class="col-md-6"><input class="form-control form-control-sm" data-sv="prazo" value="${esc(sv.prazo || '')}" placeholder="Prazo deste serviço (vazio = o prazo geral)"></div>
            <div class="col-md-6"><input class="form-control form-control-sm" data-sv="preco" value="${esc(sv.preco || '')}" placeholder="Preço deste serviço (vazio = o preço geral)"></div></div></div>`).join('')}</div>
      ${campo('prazo', 'Prazo geral (ex.: Entrega em até 24 horas.)')}${campo('preco', 'Preço geral (opcional, ex.: A partir de R$ 800.)')}${campo('telefone', 'Seu WhatsApp para resposta')}
      <div class="col-12"><div class="border rounded-3 p-2">
        <div class="d-flex flex-wrap align-items-center gap-2"><div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" name="exito" id="cExito" ${of.exito !== false ? 'checked' : ''}>
          <label class="form-check-label fw-semibold small" for="cExito">Só paga no êxito</label></div><span class="small text-muted">entra em todas as mensagens, com a garantia logo depois</span></div>
        <div class="row g-1 mt-1">
          <div class="col-md-4"><label class="small text-muted">Para quem venceu</label><textarea class="form-control form-control-sm" rows="3" data-exito="vencedor">${esc(of.exitoTexto?.vencedor || '')}</textarea></div>
          <div class="col-md-4"><label class="small text-muted">Para quem perdeu</label><textarea class="form-control form-control-sm" rows="3" data-exito="desclassificado">${esc(of.exitoTexto?.desclassificado || '')}</textarea></div>
          <div class="col-md-4"><label class="small text-muted">Para novos clientes</label><textarea class="form-control form-control-sm" rows="3" data-exito="empresa">${esc(of.exitoTexto?.empresa || '')}</textarea></div>
          <div class="col-md-12"><label class="small text-muted">Para reequilíbrio (contratos sem reajuste)</label><textarea class="form-control form-control-sm" rows="2" data-exito="reequilibrio">${esc(of.exitoTexto?.reequilibrio || '')}</textarea></div>
          <div class="col-12"><label class="small text-muted">Garantia (vazio = não fala de garantia)</label><textarea class="form-control form-control-sm" rows="2" name="garantia">${esc(of.garantia ?? '')}</textarea></div></div></div></div>
      ${campo('assinatura', 'Assinatura (nome, empresa, CREA/CAU)', 'textarea')}
      ${campo('emailResposta', 'E-mail para respostas', 'email')}${campo('valorMinimo', 'Valor mínimo da obra (R$)', 'number', 'min="0" step="1000"')}${campo('descontoMinimo', 'Desconto mínimo (%)', 'number', 'min="0" max="90" step="0.5"')}
      <div class="col-12 small fw-semibold mt-2" style="color:var(--ink)">Reequilíbrio</div>
      ${campo('reeqValorMinimo', 'Contratos a partir de (R$)', 'number', 'min="0" step="10000"')}${campo('reeqUfs', 'Estados dos contratos (vazio = Brasil todo)')}
      <div class="col-12 small fw-semibold mt-2" style="color:var(--ink)">Vencedores de obras</div>
      ${campo('ufs', 'Estados (vazio = Brasil todo; ex.: SC RS PR)')}${campo('dias', 'Licitações dos últimos (dias)', 'number', 'min="7" max="180"')}${campo('limiteDia', 'Máximo de e-mails por dia', 'number', 'min="1" max="200"')}
      <div class="col-12"><div class="p-3 rounded-3" style="background:var(--bg)">
        <div class="d-flex flex-wrap align-items-center gap-3">
          <div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" name="envioAutomatico" id="cAuto" ${of.envioAutomatico ? 'checked' : ''}>
            <label class="form-check-label fw-semibold" for="cAuto">Envio automático de e-mail</label></div>
          <select class="form-select form-select-sm" style="width:auto" name="envioTipos">${opts({ ambos: 'Todos (vencedores, desclassificadas, novos clientes e reequilíbrio)', vencedor: 'Só vencedores', desclassificado: 'Só desclassificadas', empresa: 'Só novos clientes', reequilibrio: 'Só reequilíbrio' }, of.envioTipos, '').replace('<option value=""></option>', '')}</select>
          <div class="form-check m-0"><input class="form-check-input" type="checkbox" name="envioContabilidade" id="cContab" ${of.envioContabilidade ? 'checked' : ''}><label class="form-check-label small" for="cContab">Mandar também para e-mails de contabilidade</label></div>
        </div>
        <div class="small text-muted mt-2">De segunda a sexta, das 8h às 18h, o sistema manda sozinho para as empresas <b>novas</b> que têm e-mail, espalhando os envios ao longo do dia até o "máximo de e-mails por dia". Nunca manda duas vezes para a mesma empresa; quem responder pedindo para sair não recebe mais. As empresas enviadas passam para "Contatados".</div>
        <div class="small mt-1" id="autoStatus"></div>
        <hr class="my-2">
        <div class="d-flex flex-wrap align-items-center gap-3">
          <div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" name="lerCaixa" id="cCaixa" ${of.lerCaixa !== false ? 'checked' : ''}>
            <label class="form-check-label fw-semibold" for="cCaixa">Ler a caixa de entrada</label></div>
          <button type="button" class="btn btn-sm btn-ghost" id="btnCaixa"><i class="bi bi-inbox"></i> Ler agora</button></div>
        <div class="small text-muted mt-1">A cada 15 minutos o sistema olha o seu Gmail (só leitura: não marca como lido, não move e não apaga nada) e encontra quem <b>respondeu</b> (a empresa vai para "Responderam"), quem pediu para <b>sair</b> (não recebe mais nada) e os e-mails que <b>voltaram</b> (endereço errado sai da fila).</div>
        <div class="small mt-1" id="caixaStatus"></div>
        <hr class="my-2">
        <div class="d-flex flex-wrap align-items-center gap-2">
          <div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" name="resumoAtivo" id="cResumo" ${of.resumoAtivo !== false ? 'checked' : ''}>
            <label class="form-check-label fw-semibold" for="cResumo">Resumo diário</label></div>
          <span class="small">às</span><select class="form-select form-select-sm" style="width:auto" name="resumoHora">${[5, 6, 7, 8, 9, 10, 11, 12].map((h) => `<option value="${h}" ${Number(of.resumoHora ?? 7) === h ? 'selected' : ''}>${h}h</option>`).join('')}</select>
          <span class="small">para</span><input class="form-control form-control-sm" style="max-width:240px" type="email" name="resumoEmail" value="${esc(of.resumoEmail || '')}" placeholder="${esc(USUARIO.email)}">
          <div class="form-check m-0"><input class="form-check-input" type="checkbox" name="resumoWhatsApp" id="cResumoWpp" ${of.resumoWhatsApp !== false ? 'checked' : ''} ${USUARIO.whatsappConfigurado ? '' : 'disabled'}>
            <label class="form-check-label small" for="cResumoWpp">também no WhatsApp${USUARIO.whatsappConfigurado ? '' : ' (<a href="#conta">configurar</a>)'}</label></div>
          <a class="btn btn-sm btn-ghost" href="/api/prospeccao/resumo" target="_blank" rel="noopener"><i class="bi bi-eye"></i> Ver prévia</a>
          <button type="button" class="btn btn-sm btn-ghost" id="btnResumo"><i class="bi bi-send"></i> Enviar agora</button><span class="small" id="msgResumo"></span></div>
        <div class="small text-muted mt-1">Todo dia, no horário escolhido: quem respondeu (com o trecho), empresas novas, e-mails enviados, a fila e qualquer problema que precise da sua atenção.</div>
        <hr class="my-2">
        <div class="d-flex flex-wrap align-items-center gap-2">
          <div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" name="followup" id="cFollow" ${of.followup ? 'checked' : ''}>
            <label class="form-check-label fw-semibold" for="cFollow">Follow-up automático</label></div>
          <span class="small">para quem não respondeu em</span><input class="form-control form-control-sm" style="width:70px" type="number" min="2" max="30" name="followupDias" value="${esc(of.followupDias || 5)}"><span class="small">dias</span></div>
        <div class="small text-muted mt-1">Um segundo e-mail, curto, na mesma conversa do primeiro (só um por empresa, no mesmo horário e dentro do mesmo limite diário). Pode usar: {empresa} {data} {licitacao} {servico} {exito} {assinatura} {whatsapp}.</div>
        <textarea class="form-control form-control-sm mt-1" rows="4" name="followupTexto">${esc(of.followupTexto || '')}</textarea></div></div>
      <div class="col-12"><div class="fw-semibold small mb-1" style="color:var(--ink)">Setores das desclassificadas</div>
        <div class="small text-muted mb-1">Marque os tipos de licitação em que você quer encontrar empresas desclassificadas. Os desmarcados não são buscados nem entram no envio automático.</div>
        <div class="d-flex flex-wrap gap-3" id="setoresDes">${Object.entries(of.setores || {}).map(([k, nome]) => `<div class="form-check m-0"><input class="form-check-input" type="checkbox" id="st_${k}" data-setor="${k}" ${!of.setoresDesclassificados?.length || of.setoresDesclassificados.includes(k) ? 'checked' : ''}>
          <label class="form-check-label small" for="st_${k}">${esc(nome)}</label></div>`).join('')}
          <button type="button" class="btn btn-sm btn-ghost py-0" id="stTodos">marcar todos</button></div></div>
      <div class="col-12"><div class="fw-semibold small mb-1" style="color:var(--ink)">Novos clientes (empresas que não vendem para o governo)</div>
        <div class="small text-muted mb-1">Ramos e estados das empresas separadas do cadastro da Receita. O sistema mantém um estoque de empresas prontas e consulta o SICAF de cada uma antes.</div>
        <div class="d-flex flex-wrap gap-3 mb-2" id="segNovos">${Object.entries(of.segmentos || {}).map(([k, nome]) => `<div class="form-check m-0"><input class="form-check-input" type="checkbox" id="sg_${k}" data-segmento="${k}" ${!of.segmentosNovos?.length || of.segmentosNovos.includes(k) ? 'checked' : ''}>
          <label class="form-check-label small" for="sg_${k}">${esc(nome)}</label></div>`).join('')}</div>
        <div class="row g-2"><div class="col-md-6"><label class="form-label small text-muted mb-1">Estados (vazio = Brasil todo; ex.: PA AM)</label><input class="form-control form-control-sm" name="ufsNovos" value="${esc((of.ufsNovos || []).join(' '))}"></div>
          <div class="col-md-6"><label class="form-label small text-muted mb-1">Manter quantas empresas novas prontas (0 = parar)</label><input class="form-control form-control-sm" type="number" min="0" max="500" name="estoqueNovos" value="${esc(of.estoqueNovos ?? 40)}"></div></div></div>
      <div class="col-12 d-flex flex-wrap align-items-center gap-3"><div class="form-check"><input class="form-check-input" type="checkbox" name="incluirAssinados" id="cAssin" ${of.incluirAssinados ? 'checked' : ''}>
        <label class="form-check-label small" for="cAssin">Incluir obras com contrato já assinado (oferecer planilha de medição/aditivo)</label></div>
        <button class="btn btn-sm btn-primary ms-auto">Salvar</button><span id="msgOferta" class="small"></span></div></form>`;
  $('#stTodos')?.addEventListener('click', () => document.querySelectorAll('#setoresDes [data-setor]').forEach((x) => { x.checked = true; }));
  $('#btnResumo')?.addEventListener('click', async (e) => {
    e.target.disabled = true; $('#msgResumo').innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
    try { const r = await api('/api/prospeccao/resumo', { method: 'POST', body: {} }); $('#msgResumo').innerHTML = `<span class="text-success">Enviado para ${esc(r.enviadoPara.join(' e '))}</span>`; }
    catch (err) { $('#msgResumo').innerHTML = `<span class="text-danger">${esc(err.message)}</span>`; }
    e.target.disabled = false;
  });
  $('#btnCaixa')?.addEventListener('click', async (e) => {
    e.target.disabled = true; $('#caixaStatus').innerHTML = '<span class="spinner-border spinner-border-sm"></span> Lendo a caixa…';
    try { await api('/api/prospeccao/caixa', { method: 'POST', body: {} }); } catch (err) { $('#caixaStatus').innerHTML = erro(err.message); }
    e.target.disabled = false; carregar();
  });
  $('#fOferta').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, body = Object.fromEntries(new FormData(f));
    body.servicos = Object.fromEntries([...f.querySelectorAll('[data-servico]')].map((el) => [el.dataset.servico, {
      ativo: el.querySelector('[data-sv="ativo"]').checked, texto: el.querySelector('[data-sv="texto"]').value,
      prazo: el.querySelector('[data-sv="prazo"]').value, preco: el.querySelector('[data-sv="preco"]').value }])); body.incluirAssinados = f.incluirAssinados.checked; body.setoresDesclassificados = [...f.querySelectorAll('[data-setor]')].filter((x) => x.checked).map((x) => x.dataset.setor);
    body.segmentosNovos = [...f.querySelectorAll('[data-segmento]')].filter((x) => x.checked).map((x) => x.dataset.segmento);
    if (!body.segmentosNovos.length) { $('#msgOferta').innerHTML = '<span class="text-danger">Marque ao menos um ramo dos novos clientes.</span>'; return; }
    if (!body.setoresDesclassificados.length) { $('#msgOferta').innerHTML = '<span class="text-danger">Marque ao menos um setor.</span>'; return; }
    body.envioAutomatico = f.envioAutomatico.checked; body.envioContabilidade = f.envioContabilidade.checked;
    body.lerCaixa = f.lerCaixa.checked; body.followup = f.followup.checked;
    body.exito = f.exito.checked; body.exitoTexto = Object.fromEntries([...f.querySelectorAll('[data-exito]')].map((x) => [x.dataset.exito, x.value]));
    body.resumoAtivo = f.resumoAtivo.checked; body.resumoWhatsApp = f.resumoWhatsApp.checked;
    if (body.envioAutomatico && !of.envioAutomatico && !confirm(`Ligar o envio automático? Até ${body.limiteDia || of.limiteDia} e-mails por dia serão enviados sozinhos para empresas novas.`)) { f.envioAutomatico.checked = false; body.envioAutomatico = false; }
    of.envioAutomatico = body.envioAutomatico;
    try { await api('/api/prospeccao/oferta', { method: 'PUT', body }); $('#msgOferta').innerHTML = '<span class="text-success">Salvo</span>'; } catch (err) { $('#msgOferta').innerHTML = `<span class="text-danger">${esc(err.message)}</span>`; }
  });
  if (!of.assinatura || !of.telefone) $('#boxOferta').querySelector('summary').insertAdjacentHTML('beforeend', ' <span class="badge text-bg-warning">preencha sua assinatura e telefone</span>');

  let dados;
  const desenharJob = (j) => {
    $('#btnProcurar').disabled = !!j?.rodando;
    if (tipo === 'reequilibrio') {
      $('#jobBox').innerHTML = j?.rodando ? `<div class="alert alert-info py-2 small"><span class="spinner-border spinner-border-sm"></span> Lendo ${esc(j.etapa || 'contratos')} · ${j.contratosLidos || 0} contratos lidos · ${j.candidatos || 0} analisados · ${j.novos || 0} com reajuste a receber</div>`
        : j?.erro ? `<div class="alert alert-danger py-2 small">A última busca falhou: ${esc(j.erro)}</div>`
        : j?.fim ? `<div class="small text-muted mb-2">Última rodada: ${fmtData(j.fim)} · ${j.diasLidos} dia(s) de publicações · ${j.contratosLidos} contratos lidos · ${j.novos} novo(s) com reajuste a receber.</div>` : '';
      return;
    }
    $('#jobBox').innerHTML = j?.rodando ? `<div class="alert alert-info py-2 small"><span class="spinner-border spinner-border-sm"></span> ${esc(j.etapa)} ${j.candidatas ? `· ${j.candidatas} obras com resultado` : ''}${j.lidas ? ` · ${j.lidas} lidas · ${j.novos} empresas novas` : ''}${j.atas ? ` · ${j.atas} atas lidas (${j.desclassificados} desclassificadas/inabilitadas)` : ''}${j.contatos ? ` · ${j.contatos} contatos` : ''}</div>`
      : j?.erro ? `<div class="alert alert-danger py-2 small">A última busca falhou: ${esc(j.erro)}</div>`
      : j?.fim ? `<div class="small text-muted mb-2">Última busca: ${fmtData(j.fim)} · ${j.novos} empresa(s) nova(s). O agente procura sozinho uma vez por dia.</div>` : '';
  };
  // painel de resultados: funil de contatos, respostas e clientes do tipo que está na tela
  const desenharResultados = (r) => {
    const g = r.grupos[tipo], pct = (v) => (v == null ? '—' : `${v}%`);
    const card = (rot, valor, sub) => `<div class="col-6 col-md"><div class="panel p-3 h-100"><div class="small text-muted">${rot}</div><div class="fs-4 fw-semibold" style="color:var(--ink)">${valor}</div><div class="small text-muted">${sub}</div></div></div>`;
    const lista = r.recentes.filter((x) => x.tipo === tipo);
    const servs = Object.entries(r.porServico || {}).filter(([k, v]) => v.total && (tipo === 'vencedor' ? k === 'readequada' : tipo === 'reequilibrio' ? k === 'reequilibrio' : !['readequada', 'reequilibrio'].includes(k)));
    $('#painelResultados').innerHTML = `<div class="row g-2 mb-2">
        ${card('Contatados', g.contatados, `${g.novos} ainda sem contato`)}
        ${card('Responderam', g.responderam, `${pct(g.taxaResposta)} dos contatados`)}
        ${card('Clientes', g.clientes, `${pct(g.taxaCliente)} dos contatados`)}
        ${card('Sem resposta', g.semResposta, `há mais de ${r.semRespostaDias} dias`)}
        ${card('E-mails enviados', r.porCanal.email.envios, `${r.porCanal.email.empresas} empresa(s) · WhatsApp: ${r.porCanal.whatsapp.empresas}`)}
      </div>
      ${tipo !== 'vencedor' && servs.length ? `<div class="panel p-3 mb-2"><div class="fw-semibold mb-2" style="color:var(--ink)">Por serviço oferecido</div>
        <div class="table-responsive"><table class="table table-sm small mb-0"><thead><tr class="text-muted"><th class="fw-medium">Serviço</th><th class="fw-medium text-end">Empresas</th><th class="fw-medium text-end">Contatadas</th><th class="fw-medium text-end">Responderam</th><th class="fw-medium text-end">Clientes</th><th class="fw-medium text-end">Resposta</th></tr></thead>
        <tbody>${servs.sort((a, b) => b[1].total - a[1].total).map(([k, v]) => `<tr><td><a href="#prospeccao?tipo=${tipo}&servico=${k}">${esc(v.nome)}</a></td><td class="text-end">${v.total}</td><td class="text-end">${v.contatados}</td><td class="text-end">${v.responderam}</td><td class="text-end">${v.clientes}</td><td class="text-end">${pct(v.taxaResposta)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
      ${lista.length ? `<div class="panel p-3"><div class="fw-semibold mb-2" style="color:var(--ink)">Últimas respostas e clientes</div>
        <ul class="list-group list-group-flush">${lista.map((x) => `<li class="list-group-item px-0 d-flex justify-content-between align-items-start gap-2">
          <span><a class="fw-semibold" href="#prospeccao?tipo=${tipo}&status=${x.status}">${esc(x.empresa)}</a> <span class="small text-muted">${esc(x.municipio)}${x.uf ? `/${esc(x.uf)}` : ''} — ${esc(String(x.objeto).slice(0, 120))}</span></span>
          <span class="badge ${x.status === 'cliente' ? 'text-bg-success' : 'text-bg-info'}">${x.status === 'cliente' ? 'Cliente' : 'Respondeu'}</span></li>`).join('')}</ul></div>`
        : `<div class="small text-muted">Ainda não há respostas nem clientes nesta lista. Quando uma empresa responder, marque o status dela como "Respondeu" ou "Cliente" para aparecer aqui.</div>`}`;
  };
  const carregar = async () => {
    const [d, r] = await Promise.all([api('/api/prospeccao?' + new URLSearchParams({ status, tipo, servico: servicoFiltro, setor: setorFiltro, ganhando: ganhandoFiltro ? '1' : '', semProposta: semPropostaFiltro ? '1' : '', semPlanilha: semPlanilhaFiltro ? '1' : '', reeq: reeqFiltro, uf: ufFiltro, q: $('#qLead')?.value || '', ...(leadUnico ? { lead: leadUnico } : {}) })), api('/api/prospeccao/resultados')]);
    dados = d;
    if (!viva()) return;
    desenharResultados(r);
    if ($('#boxCadastro')) desenharCadastro(dados.cadastro || {});
    for (const t of ['vencedor', 'desclassificado', 'empresa', 'reequilibrio']) { const el = document.querySelector(`[data-tipo="${t}"]`); if (el) el.textContent = dados.porTipo?.[t] || ''; }
    for (const [k] of Object.entries(STATUS_LEAD)) { const el = document.querySelector(`[data-cont="${k}"]`); if (el) el.textContent = dados.contagem[k] || ''; }
    desenharJob(tipo === 'reequilibrio' ? dados.reeqBusca : dados.job);
    if ($('#boxReeq')) {
      const t = dados.reeqTotais || {};
      const filtro = (k, icone, num, texto, sub, cls = '') => `<a class="filtro-ganhando ${cls} ${reeqFiltro === k ? 'ativo' : ''}" href="${hashCom({ reeq: reeqFiltro === k ? '' : k })}"><i class="bi ${icone}"></i><span><b>${num}</b> ${texto}<small>${reeqFiltro === k ? 'mostrando só esses — toque para ver todos' : sub}</small></span></a>`;
      $('#boxReeq').innerHTML = filtro('confiavel', 'bi-shield-check', t.confiaveis || 0, `com confiança alta ou média · ${fmtR(t.valor || 0)}`, `o que as empresas podem pedir (${t.alta || 0} com confiança alta)`)
        + filtro('pendente', 'bi-cash-coin', t.pendente || 0, `${(t.pendente || 0) === 1 ? 'contrato' : 'contratos'} com reajuste pendente`, `inclui ${fmtR(t.valorBaixa || 0)} de confiança baixa (confira antes)`)
        + filtro('urgente', 'bi-alarm-fill', t.urgente || 0, 'com prazo correndo', 'vigência acabando ou já prorrogado sem reajuste: o direito pode se perder', 'filtro-planilha')
        + filtro('em_breve', 'bi-calendar-event', t.emBreve || 0, 'fazem aniversário em até 120 dias', 'dá para deixar o pedido pronto antes');
      const b = dados.reeqBusca || {}, ix = dados.indices || {};
      $('#reeqBusca').innerHTML = `<i class="bi bi-info-circle"></i> O agente lê os contratos publicados no PNCP aos poucos, de hora em hora${b.fundo ? ` — já leu de ${fmtDia(b.fundo)} até ${fmtDia(b.topo)} (meta: últimos ${b.janelaMeses} meses)` : ' — a primeira leitura começa em alguns minutos'}. Índices atualizados${ix.atualizadoEm ? ` em ${fmtData(ix.atualizadoEm)} (IPCA até ${ix.ultimos?.IPCA ? ix.ultimos.IPCA.split('-').reverse().join('/') : '—'})` : ': ainda não'}.`;
    }
    if ($('#selSetor')) {
      const pst = Object.entries(dados.porSetor || {}).sort((x, y) => y[1] - x[1]);
      const sel = $('#selSetor');
      sel.innerHTML = `<option value="">${tipo === 'empresa' ? 'Todos os ramos' : 'Todos os setores'}</option>${pst.map(([k, n]) => `<option value="${k}" ${setorFiltro === k ? 'selected' : ''}>${esc(dados.setores?.[k] || k)} (${n})${dados.setoresAtivos?.length && !dados.setoresAtivos.includes(k) ? ' ⊘' : ''}</option>`).join('')}`;
      sel.onchange = () => { location.hash = hashCom({ setor: sel.value }); };
    }
    if ($('#selUf')) {
      const su = $('#selUf'), pu = dados.porUf || {};
      su.innerHTML = `<option value="">Todos os estados</option>${META.ufs.filter((u) => pu[u] || u === ufFiltro).map((u) => `<option value="${u}" ${u === ufFiltro ? 'selected' : ''}>${u} (${pu[u] || 0})</option>`).join('')}`;
      su.onchange = () => { location.hash = hashCom({ uf: su.value }); };
    }
    if ($('#selServico')) {
      const ps = Object.entries(dados.porServico || {}).sort((x, y) => y[1] - x[1]);
      const ss = $('#selServico');
      ss.innerHTML = `<option value="">Todos os serviços</option>${ps.map(([k, n]) => `<option value="${k}" ${servicoFiltro === k ? 'selected' : ''}>${esc(dados.servicos[k]?.nome || k)} (${n})${dados.servicos[k]?.ativo === false ? ' ⊘' : ''}</option>`).join('')}`;
      ss.onchange = () => { location.hash = hashCom({ servico: ss.value }); };
    }
    if ($('#boxSemProposta')) {
      const n = dados.semPropostaTotal || 0;
      $('#boxSemProposta').innerHTML = `<a class="filtro-ganhando ${semPropostaFiltro ? 'ativo' : ''}" href="${hashCom({ semProposta: semPropostaFiltro ? '' : '1' })}">
        <i class="bi bi-hourglass-split"></i><span><b>${n}</b> ainda não enviaram a proposta readequada<small>${semPropostaFiltro ? 'mostrando só essas — toque para ver todas' : 'quem já enviou tem quem faça: fica no fim da lista e fora do envio automático'}</small></span></a>`;
    }
    if ($('#boxGanhando')) {
      const n = dados.ganhandoTotal || 0;
      $('#boxGanhando').innerHTML = `<a class="filtro-ganhando ${ganhandoFiltro ? 'ativo' : ''}" href="${hashCom({ ganhando: ganhandoFiltro ? '' : '1' })}">
        <i class="bi bi-trophy-fill"></i><span><b>${n}</b> estavam ganhando no lance (ou mais baratas que o vencedor) e perderam<small>${ganhandoFiltro ? 'mostrando só essas — toque para ver todas' : n ? 'toque para ver só essas' : 'nenhuma ainda nesta lista'}</small></span></a>`
        + `<a class="filtro-ganhando filtro-planilha ${semPlanilhaFiltro ? 'ativo' : ''}" href="${hashCom({ semPlanilha: semPlanilhaFiltro ? '' : '1' })}">
        <i class="bi bi-file-earmark-x-fill"></i><span><b>${dados.semPlanilhaTotal || 0}</b> perderam por não enviar a planilha / proposta ajustada<small>${semPlanilhaFiltro ? 'mostrando só essas — toque para ver todas' : dados.semPlanilhaTotal ? 'é exatamente o serviço que você faz — toque para ver só essas' : 'nenhuma ainda nesta lista'}</small></span></a>`;
    }
    const cx = dados.caixa || {};
    if ($('#caixaStatus')) $('#caixaStatus').innerHTML = !cx.configurada ? '<span class="text-muted">Precisa do e-mail (SMTP) configurado no Railway.</span>'
      : cx.erro ? `<span class="text-danger"><i class="bi bi-exclamation-triangle"></i> ${esc(cx.erro)}</span>`
      : cx.rodando ? '<span class="text-muted"><span class="spinner-border spinner-border-sm"></span> Lendo a caixa…</span>'
      : cx.ultima ? `<span class="text-success"><i class="bi bi-check-circle"></i> Última leitura ${fmtData(cx.ultima)}</span> · ${cx.lidas} e-mail(s) lidos desde que o site iniciou: ${cx.respostas} resposta(s), ${cx.sair} pedido(s) para sair, ${cx.voltaram} e-mail(s) que voltaram`
      : '<span class="text-muted">Primeira leitura em alguns minutos.</span>';
    const a = dados.automatico || {};
    if ($('#autoStatus')) $('#autoStatus').innerHTML = !a.ativo ? '<span class="text-muted">Desligado.</span>'
      : !dados.emailConfigurado ? '<span class="text-danger"><i class="bi bi-exclamation-triangle"></i> Ligado, mas esperando o SMTP ser configurado no Railway.</span>'
      : `<span class="text-success"><i class="bi bi-check-circle"></i> Ligado</span> · ${dados.enviadosHoje}/${dados.limiteDia} nas últimas 24 h · ${a.naFila} empresa(s) na fila${a.ultimoEnvio ? ` · último envio ${fmtData(a.ultimoEnvio)}` : ''}${a.erro ? ` · <span class="text-danger">${esc(a.erro)}</span>` : ''}`;
    $('#listaLeads').innerHTML = dados.leads.length ? dados.leads.map(cartaoLead).join('')
      : ($('#qLead')?.value || ufFiltro || setorFiltro) ? vazio('bi-funnel', `Nenhuma empresa com esses filtros${ufFiltro ? ` em ${ufFiltro}` : ''}${$('#qLead')?.value ? ` para "${esc($('#qLead').value)}"` : ''}. Tente menos palavras, outro estado ou "Todos os setores".`)
      : vazio('bi-send', status === 'novo' ? 'Nenhuma oportunidade nova. Clique em "Procurar agora" — a busca leva de 5 a 20 minutos (lê as atas das sessões).' : 'Nada aqui ainda.');
    if (dados.job?.rodando) setTimeout(() => viva() && carregar(), 4000);
  };
  const cartaoLead = (l) => {
    const lic = l.licitacao, c = l.contato || {}, pv = l.previa, q = pv && QUALIDADE[pv.qualidade];
    if (l.tipo === 'empresa') return cartaoEmpresa(l);
    if (l.tipo === 'reequilibrio') return cartaoReeq(l);
    if (l.tipo !== 'vencedor') return cartaoPerdeu(l);
    const pa = l.propostaArquivo;
    const seloProposta = l.propostaEnviada === true
      ? `<div class="small mb-2 p-2 rounded-2" style="background:var(--bg)"><i class="bi bi-check2-circle text-success"></i> <b>${pa?.contrato ? 'Contrato já publicado' : 'Já enviou a proposta readequada'}</b> — já tem quem faça.
          ${pa?.url ? `<a href="${esc(pa.url)}" target="_blank" rel="noopener">${esc(String(pa.titulo || 'ver arquivo').slice(0, 60))}</a>` : ''}${pa?.data ? ` · ${fmtDia(pa.data)}` : ''}</div>`
      : l.propostaEnviada === false ? '<div class="mb-2"><span class="selo-ganhando"><i class="bi bi-hourglass-split"></i> Ainda não enviou a proposta readequada</span></div>'
      : '<div class="small text-muted mb-2"><i class="bi bi-clock"></i> conferindo se já enviou a proposta…</div>';
    return `<div class="panel p-3 mb-2 ${l.propostaEnviada === false ? 'card-ganhando' : ''}" data-lead="${l.id}" ${l.propostaEnviada === true ? 'style="opacity:.7"' : ''}>
      ${seloProposta}
      <div class="d-flex flex-wrap gap-3">
        <div class="flex-grow-1" style="min-width:260px">
          <div class="fw-semibold" style="color:var(--ink)">${esc(c.fantasia || l.empresa)} ${l.porte ? `<span class="chip">${esc(l.porte)}</span>` : ''}</div>
          <div class="small text-muted">${esc(l.empresa)} · CNPJ ${esc(fmtDoc(c.cnpjCorrigido?.para || l.cnpj))}${c.cidade ? ` · ${esc(c.cidade)}/${esc(c.uf)}` : ''}</div>
          <div class="small mt-2">${esc(String(lic.objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, '').slice(0, 220))}</div>
          <div class="small text-muted">${esc(lic.modalidade || '')} · ${esc(lic.orgao)} · ${esc(lic.municipio)}/${esc(lic.uf)} · <a href="${esc(lic.linkPncp)}" target="_blank" rel="noopener">PNCP</a></div>
        </div>
        ${l.tipo === 'vencedor' ? `<div class="text-end small ms-auto" style="min-width:170px">
          <div class="fw-bold fs-6" style="color:var(--ink)">${fmtR(l.valorHomologado)}</div>
          ${l.desconto != null ? `<div class="${l.desconto >= 15 ? 'text-success fw-semibold' : 'text-muted'}">${String(l.desconto.toFixed(1)).replace('.', ',')}% de desconto</div>` : ''}
          <div class="text-muted">resultado ${fmtDia(l.dataResultado)}</div>
          ${l.contratoAssinado ? '<span class="chip">contrato assinado</span>' : '<span class="chip chip-amber">contrato pendente</span>'}
        </div>` : `<div class="text-end small ms-auto" style="min-width:170px">
          <span class="badge ${l.tipo === 'inabilitada' ? 'text-bg-warning' : 'text-bg-danger'}">${l.tipo === 'inabilitada' ? 'Inabilitada' : 'Desclassificada'}</span>
          <div class="text-muted mt-1">${fmtDia(l.dataResultado)}</div>
          ${l.ataUrl ? `<a href="${esc(l.ataUrl)}" target="_blank" rel="noopener">ver a ata</a>` : ''}
        </div>`}
      </div>
      ${l.resposta && l.resposta.tipo !== 'voltou' ? `<div class="small mt-2 p-2 rounded-2 ${l.resposta.tipo === 'sair' ? 'text-muted' : ''}" style="background:${l.resposta.tipo === 'sair' ? 'var(--bg)' : '#e8f7ee'}">
        <b>${l.resposta.tipo === 'sair' ? '<i class="bi bi-slash-circle"></i> Pediu para não receber mais' : '<i class="bi bi-reply"></i> Respondeu'}</b> ${fmtData(l.resposta.data)} · ${esc(l.resposta.de || '')}
        ${l.resposta.trecho && l.resposta.tipo !== 'sair' ? `<div class="mt-1" style="white-space:pre-line">${esc(l.resposta.trecho.slice(0, 400))}${l.resposta.trecho.length > 400 ? '…' : ''}</div>` : ''}</div>` : ''}
      ${l.tipo !== 'vencedor' ? `<div class="small mt-2"><span class="chip" title="Setor da licitação"><i class="bi bi-tag"></i> ${esc(dados.setores?.[l.setor] || '')}</span> <span class="chip">${esc(dados.categorias?.[l.categoria] || '')}</span> → <span class="chip chip-amber">${esc(dados.servicos?.[l.servico]?.nome || '')}</span>${dados.servicos?.[l.servico]?.ativo === false ? ' <span class="text-danger small">(você marcou que não oferece)</span>' : ''}</div>` : ''}
      ${l.tipo !== 'vencedor' ? `<div class="small mt-2 p-2 rounded-2" style="background:var(--bg)"><b>Motivo:</b> ${l.motivo ? esc(l.motivo.slice(0, 500)) + (l.motivo.length > 500 ? '…' : '') : '<span class="text-muted">não registrado na ata — veja o documento</span>'}</div>` : ''}
      ${l.tipo !== 'vencedor' ? linhaDoTempo(l.eventos) : ''}
      ${seloContatado(l)}
      <div class="d-flex flex-wrap align-items-center gap-2 mt-2 pt-2 border-top small">
        ${c.celulares?.length ? `<span title="Celular (WhatsApp)"><i class="bi bi-whatsapp text-success"></i> ${c.celulares.map(fmtTel).join(' · ')}</span>` : ''}
        ${c.fixos?.length ? `<span class="text-muted" title="Telefone fixo — normalmente sem WhatsApp"><i class="bi bi-telephone"></i> ${c.fixos.map(fmtTel).join(' · ')} <span class="chip">fixo</span></span>` : ''}
        ${!c.celulares?.length && !c.fixos?.length ? '<span class="text-muted">sem telefone</span>' : ''}${c.cnpjInvalido ? '<div class="small text-danger"><i class="bi bi-exclamation-triangle"></i> O CNPJ que veio na ata tem dígito errado e não deu para achar o certo: confira o CNPJ na ata e procure a empresa pelo nome.</div>' : c.cnpjCorrigido ? `<div class="small text-muted"><i class="bi bi-check2"></i> CNPJ corrigido: a ata trazia ${esc(fmtDoc(c.cnpjCorrigido.de))} (dígito errado).</div>` : ''}${buscaContato(l, c)}
        ${c.email ? `<span title="${c.emailFonte ? `Fonte: ${esc(c.emailFonte)}` : ''}"><i class="bi bi-envelope"></i> ${esc(c.email)}${c.emailInvalido === c.email ? ' <span class="badge text-bg-danger" title="O e-mail voltou: endereço inválido ou caixa cheia">voltou</span>' : ''}${c.emailContador ? ' <span class="chip chip-amber" title="Parece ser o e-mail do escritório de contabilidade">contabilidade</span>' : ''}</span>` : ''}
        ${q ? `<a class="badge text-bg-${q[1]} text-decoration-none" href="#orcamento?id=${pv.orcamentoId}" title="${esc(q[2])}">${q[0]}${pv.diferenca != null ? ` (${pv.diferenca > 0 ? '+' : ''}${String(pv.diferenca).replace('.', ',')}%)` : ''}</a>` : ''}
        <span class="ms-auto d-flex flex-wrap gap-2">
          ${l.tipo !== 'vencedor' ? '' : `<button class="btn btn-sm btn-ghost" data-acao="previa" title="Baixa o edital do PNCP e monta a proposta readequada no valor vencedor"><i class="bi bi-magic"></i> ${pv ? 'Abrir prévia' : 'Gerar prévia'}</button>`}
          <button class="btn btn-sm btn-warning" data-acao="oferecer" title="Tudo o que dá para oferecer a esta empresa (reajuste, prorrogação, recurso, licitações do ramo…), com a mensagem pronta"><i class="bi bi-lightbulb"></i> O que oferecer</button>
          <button class="btn btn-sm btn-ghost" data-acao="pregao" title="Abre o pregão: página no PNCP, portal da disputa e todos os documentos (edital, ata, resultado)"><i class="bi bi-box-arrow-up-right"></i> Pregão</button>
          <button class="btn btn-sm btn-ghost" data-acao="raiox" title="Contratos da empresa no PNCP (com reajuste a receber?) e licitações abertas no ramo dela, com mensagem pronta"><i class="bi bi-search"></i> Raio-X</button>
          <button class="btn btn-sm btn-ghost" data-acao="proposta" title="Proposta comercial em PDF: serviço, prazo, preço e condições de Sua oferta, com os dados da sua empresa"><i class="bi bi-file-earmark-pdf"></i> Proposta</button>
          <button class="btn btn-sm btn-ghost" data-acao="contrato" title="Contrato de prestação de serviços em Word, com os dados das duas empresas, pronto para assinar"><i class="bi bi-file-earmark-text"></i> Contrato</button>
          <button class="btn btn-sm btn-primary" data-acao="msg"><i class="bi bi-chat-text"></i> Mensagem</button>
          <select class="form-select form-select-sm" style="width:auto" data-acao="status">${Object.entries(STATUS_LEAD).map(([k, [t]]) => `<option value="${k}" ${k === l.status ? 'selected' : ''}>${t.replace(/s$/, '').replace('Responderam', 'Respondeu')}</option>`).join('')}</select>
        </span>
      </div>
      <div data-painel></div></div>`;
  };
  // novos clientes: estado do cadastro da Receita e botão para separar mais empresas
  const desenharCadastro = (c) => {
    const imp = c.importacao || {}, nv = c.novos || {};
    $('#boxCadastro').innerHTML = `<div class="panel p-3 small">
      ${c.total ? `<div><b>${Number(c.total).toLocaleString('pt-BR')}</b> empresas no cadastro${c.mes ? ` (Receita, ${esc(c.mes)})` : ''} · <b>${c.leads}</b> já separadas · ${c.jaFornecem} já eram fornecedoras (saíram)</div>`
        : '<div>O cadastro de empresas ainda não foi baixado. Ele é importado sozinho de madrugada, uma vez por mês (leva de 1 a 2 horas).</div>'}
      ${imp.rodando ? `<div class="mt-1 text-muted"><span class="spinner-border spinner-border-sm"></span> ${esc(imp.etapa)} ${esc(imp.arquivo || '')} · ${Number(imp.linhas).toLocaleString('pt-BR')} lidas · ${Number(imp.guardadas).toLocaleString('pt-BR')} guardadas</div>` : imp.erro ? `<div class="mt-1 text-danger">Importação falhou: ${esc(imp.erro)}</div>` : ''}
      ${nv.rodando ? `<div class="mt-1 text-muted"><span class="spinner-border spinner-border-sm"></span> Consultando o SICAF… ${nv.checadas} consultadas · ${nv.criadas} novas · ${nv.jaFornecem} já fornecem</div>` : nv.erro ? `<div class="mt-1 text-danger">${esc(nv.erro)}</div>` : ''}
      <div class="d-flex flex-wrap gap-2 mt-2">
        ${c.total ? `<button class="btn btn-sm btn-primary" id="btnNovos" ${nv.rodando ? 'disabled' : ''}><i class="bi bi-plus-lg"></i> Separar mais 30 empresas</button>` : ''}
        ${!imp.rodando ? `<button class="btn btn-sm btn-ghost" id="btnImportar">${c.total ? 'Atualizar cadastro agora' : 'Baixar o cadastro agora'}</button>` : ''}
      </div></div>`;
    $('#btnNovos')?.addEventListener('click', async () => { await api('/api/prospeccao/novos/preparar', { method: 'POST', body: { quantas: 30 } }); toast('Separando empresas: leva uns 2 minutos (consulta o SICAF uma por uma).'); setTimeout(() => viva() && carregar(), 3000); });
    $('#btnImportar')?.addEventListener('click', async () => { if (!confirm('Baixar o cadastro de CNPJ da Receita agora? Leva de 1 a 2 horas e roda no servidor; você pode fechar a página.')) return; await api('/api/prospeccao/cadastro/importar', { method: 'POST', body: {} }); setTimeout(() => viva() && carregar(), 3000); });
    if ((imp.rodando || nv.rodando) && !dados.job?.rodando) setTimeout(() => viva() && carregar(), 8000);
  };
  const cartaoEmpresa = (l) => {
    const lic = l.licitacao, c = l.contato || {}, pv = l.previa, q = pv && QUALIDADE[pv.qualidade];
    const anos = lic.abertura ? Math.floor((Date.now() - Date.parse(`${lic.abertura.slice(0, 4)}-${lic.abertura.slice(4, 6)}-${lic.abertura.slice(6, 8)}`)) / (365.25 * 86400_000)) : null;
    return `<div class="panel p-3 mb-2" data-lead="${l.id}">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
        <span class="chip"><i class="bi bi-tag"></i> ${esc(dados.setores?.[l.setor] || '')}</span>
        ${l.porte ? `<span class="chip">${esc(l.porte)}</span>` : ''}
        <span class="badge text-bg-light ms-auto" title="Consultado no SICAF">fora do SICAF</span>
      </div>
      <div class="fw-semibold fs-6" style="color:var(--ink)">${esc(c.fantasia || l.empresa)}</div>
      <div class="small text-muted">${c.fantasia ? `${esc(l.empresa)} · ` : ''}CNPJ ${esc(fmtDoc(c.cnpjCorrigido?.para || l.cnpj))}${lic.municipio ? ` · ${esc(lic.municipio)}/${esc(lic.uf)}` : ''}${anos != null ? ` · ${anos} ano(s) de empresa` : ''}${lic.capital ? ` · capital ${fmtR(lic.capital)}` : ''}</div>
      <div class="small mt-2">${esc(String(lic.objeto || ''))}</div>
      <div class="small mt-2">Oferecer: <span class="chip chip-amber">${esc(dados.servicos?.[l.servico]?.nome || '')}</span></div>
      ${l.resposta && l.resposta.tipo !== 'voltou' ? `<div class="small mt-2 p-2 rounded-2 ${l.resposta.tipo === 'sair' ? 'text-muted' : ''}" style="background:${l.resposta.tipo === 'sair' ? 'var(--bg)' : '#e8f7ee'}">
        <b>${l.resposta.tipo === 'sair' ? '<i class="bi bi-slash-circle"></i> Pediu para não receber mais' : '<i class="bi bi-reply"></i> Respondeu'}</b> ${fmtData(l.resposta.data)} · ${esc(l.resposta.de || '')}
        ${l.resposta.trecho && l.resposta.tipo !== 'sair' ? `<div class="mt-1" style="white-space:pre-line">${esc(l.resposta.trecho.slice(0, 400))}${l.resposta.trecho.length > 400 ? '…' : ''}</div>` : ''}</div>` : ''}
      <div class="d-flex flex-wrap align-items-center gap-2 mt-2 pt-2 border-top small">
        ${c.celulares?.length ? `<span title="Celular (WhatsApp)"><i class="bi bi-whatsapp text-success"></i> ${c.celulares.map(fmtTel).join(' · ')}</span>` : ''}
        ${c.fixos?.length ? `<span class="text-muted" title="Telefone fixo — normalmente sem WhatsApp"><i class="bi bi-telephone"></i> ${c.fixos.map(fmtTel).join(' · ')} <span class="chip">fixo</span></span>` : ''}
        ${!c.celulares?.length && !c.fixos?.length ? '<span class="text-muted">sem telefone</span>' : ''}${c.cnpjInvalido ? '<div class="small text-danger"><i class="bi bi-exclamation-triangle"></i> O CNPJ que veio na ata tem dígito errado e não deu para achar o certo: confira o CNPJ na ata e procure a empresa pelo nome.</div>' : c.cnpjCorrigido ? `<div class="small text-muted"><i class="bi bi-check2"></i> CNPJ corrigido: a ata trazia ${esc(fmtDoc(c.cnpjCorrigido.de))} (dígito errado).</div>` : ''}${buscaContato(l, c)}
        ${c.email ? `<span title="${c.emailFonte ? `Fonte: ${esc(c.emailFonte)}` : ''}"><i class="bi bi-envelope"></i> ${esc(c.email)}${c.emailInvalido === c.email ? ' <span class="badge text-bg-danger" title="O e-mail voltou: endereço inválido ou caixa cheia">voltou</span>' : ''}${c.emailContador ? ' <span class="chip chip-amber" title="Parece ser o e-mail do escritório de contabilidade">contabilidade</span>' : ''}</span>` : ''}
        ${q ? `<a class="badge text-bg-${q[1]} text-decoration-none" href="#orcamento?id=${pv.orcamentoId}" title="${esc(q[2])}">${q[0]}${pv.diferenca != null ? ` (${pv.diferenca > 0 ? '+' : ''}${String(pv.diferenca).replace('.', ',')}%)` : ''}</a>` : ''}
        <span class="ms-auto d-flex flex-wrap gap-2">
          ${l.tipo !== 'vencedor' ? '' : `<button class="btn btn-sm btn-ghost" data-acao="previa" title="Baixa o edital do PNCP e monta a proposta readequada no valor vencedor"><i class="bi bi-magic"></i> ${pv ? 'Abrir prévia' : 'Gerar prévia'}</button>`}
          <button class="btn btn-sm btn-warning" data-acao="oferecer" title="Tudo o que dá para oferecer a esta empresa (reajuste, prorrogação, recurso, licitações do ramo…), com a mensagem pronta"><i class="bi bi-lightbulb"></i> O que oferecer</button>
          <button class="btn btn-sm btn-ghost" data-acao="pregao" title="Abre o pregão: página no PNCP, portal da disputa e todos os documentos (edital, ata, resultado)"><i class="bi bi-box-arrow-up-right"></i> Pregão</button>
          <button class="btn btn-sm btn-ghost" data-acao="raiox" title="Contratos da empresa no PNCP (com reajuste a receber?) e licitações abertas no ramo dela, com mensagem pronta"><i class="bi bi-search"></i> Raio-X</button>
          <button class="btn btn-sm btn-ghost" data-acao="proposta" title="Proposta comercial em PDF: serviço, prazo, preço e condições de Sua oferta, com os dados da sua empresa"><i class="bi bi-file-earmark-pdf"></i> Proposta</button>
          <button class="btn btn-sm btn-ghost" data-acao="contrato" title="Contrato de prestação de serviços em Word, com os dados das duas empresas, pronto para assinar"><i class="bi bi-file-earmark-text"></i> Contrato</button>
          <button class="btn btn-sm btn-primary" data-acao="msg"><i class="bi bi-chat-text"></i> Mensagem</button>
          <select class="form-select form-select-sm" style="width:auto" data-acao="status">${Object.entries(STATUS_LEAD).map(([k, [t]]) => `<option value="${k}" ${k === l.status ? 'selected' : ''}>${t.replace(/s$/, '').replace('Responderam', 'Respondeu')}</option>`).join('')}</select>
        </span>
      </div>
      <div data-painel></div></div>`;
  };

  // card do reequilíbrio: quanto a empresa tem a receber, por quê e até quando pedir
  const INDICES_REEQ = { IPCA: 'IPCA', 'IPCA-E': 'IPCA-E', INPC: 'INPC', 'IGP-M': 'IGP-M', 'IGP-DI': 'IGP-DI', 'INCC-DI': 'INCC-DI', SINAPI: 'SINAPI (m² na UF)' };
  const cartaoReeq = (l) => {
    const lic = l.licitacao, c = l.contato || {}, a = l.analise || {}, ct = l.reeq?.contrato || {}, est = a.estimativa || {};
    const pend = (a.ciclos || []).filter((x) => !x.concedido);
    const urg = (a.alertas || []).some((x) => /prorrogad|termina em/.test(x));
    const cl = a.clausula;
    const selo = a.situacao === 'pendente' ? `<span class="selo-ganhando ${urg ? 'selo-planilha' : ''}"><i class="bi ${urg ? 'bi-alarm-fill' : 'bi-cash-coin'}"></i> ${a.regime === 'repactuacao' ? 'Repactuação' : 'Reajuste'} não concedido${pend.length > 1 ? ` · ${pend.length} ciclos` : ''}</span>`
      : a.situacao === 'em_breve' ? `<span class="chip"><i class="bi bi-calendar-event"></i> Aniversário em ${fmtDia(a.proximo)}</span>`
      : a.situacao === 'em_dia' ? '<span class="chip">Reajuste já concedido</span>' : a.situacao === 'encerrado' ? '<span class="chip">Contrato encerrado</span>' : '';
    return `<div class="panel p-3 mb-2 ${a.situacao === 'pendente' ? 'card-ganhando' : ''}" data-lead="${l.id}" ${['em_dia', 'encerrado'].includes(a.situacao) ? 'style="opacity:.7"' : ''}>
      <div class="d-flex flex-wrap align-items-center gap-2 mb-2">${selo}${['pendente', 'em_breve'].includes(a.situacao) ? seloConfianca(a.confianca) : ''}
        <span class="chip">${a.lei === '8666' ? 'Lei 8.666' : a.lei === '13303' ? 'Lei 13.303' : 'Lei 14.133'}</span>
        <span class="badge text-bg-light ms-auto">${esc(ct.categoria || '')}</span></div>
      <div class="fw-semibold fs-6" style="color:var(--ink)">${esc(c.fantasia || l.empresa)}</div>
      <div class="small text-muted">${c.fantasia ? `${esc(l.empresa)} · ` : ''}CNPJ ${esc(fmtDoc(c.cnpjCorrigido?.para || l.cnpj))}${c.cidade ? ` · ${esc(c.cidade)}/${esc(c.uf)}` : ''}</div>
      ${est.total > 0 ? `<div class="mt-2 p-2 rounded-2" style="background:var(--amber-50)"><span class="small text-muted">A empresa pode pedir (estimado):</span> <b class="fs-5" style="color:var(--ink)">${fmtR(est.total)}</b>
        <div class="small text-muted">${fmtR(est.retroativo)} de diferenças já vencidas + ${fmtR(est.futuro)} até o fim do contrato (${fmtDia(a.fim)})</div>${motivosConfianca(a.confianca)}</div>` : ''}
      <div class="small mt-2"><b>Contrato ${esc(ct.numero || '')}</b> · ${esc(lic.orgao)} · ${esc(lic.municipio)}/${esc(lic.uf)} · ${fmtR(ct.valorInicial)} · vigência ${fmtDia(a.inicio)} a ${fmtDia(a.fim)}${a.prorrogacoes ? ` (${a.prorrogacoes} prorrogação(ões))` : ''}</div>
      <div class="small text-muted">${esc(String(ct.objeto || lic.objeto || '').slice(0, 160))}${String(ct.objeto || '').length > 160 ? '…' : ''} · <a href="${esc(lic.linkPncp)}" target="_blank" rel="noopener">contrato no PNCP</a>${lic.editalPncp ? ` · <a href="${esc(lic.editalPncp)}" target="_blank" rel="noopener">edital</a>` : ''}</div>
      <div class="d-flex flex-wrap align-items-center gap-2 small mt-2">
        <span>Data-base <input type="month" class="form-control form-control-sm d-inline-block py-0" style="width:auto" data-acao="base" value="${esc(String(a.base || '').slice(0, 7))}" title="Mês da proposta ou do orçamento estimado, conforme o contrato"> <span class="text-muted">(${esc(a.baseFonte || '')})</span></span> ·
        <span>Índice <select class="form-select form-select-sm d-inline-block py-0" style="width:auto" data-acao="indice">${Object.entries(INDICES_REEQ).map(([k, n]) => `<option value="${k}" ${k === a.indice ? 'selected' : ''}>${n}</option>`).join('')}</select></span>
        ${cl?.indice ? `<span class="text-success" title="${esc(cl.trecho || '')}"><i class="bi bi-check-circle"></i> ${cl.fonte === 'edital' ? `lido na minuta/edital${cl.documento ? ` (${esc(mktCurto(cl.documento, 40))})` : ''}` : 'lido no contrato'}: ${esc(cl.indice)}</span>` : cl?.erro ? `<span class="text-muted" title="${esc(cl.erro)}">cláusula não lida: ${esc(cl.erro)}${(cl.v || 1) < 2 ? ' — vou tentar de novo pelo edital' : ''}</span>` : cl ? '<span class="text-muted">índice não achado no contrato</span>' : '<span class="text-muted">índice padrão do tipo de contrato — confira no contrato</span>'}
      </div>
      ${(a.ciclos || []).length ? `<div class="small mt-1">${a.ciclos.map((x) => `<span class="chip ${x.concedido ? '' : 'chip-amber'}">${x.k}º ciclo ${fmtDia(x.aniversario)}: ${fmtPct(x.percentual * 100)}${x.concedido ? ' · concedido' : ''}</span>`).join(' ')}</div>` : ''}
      ${a.regime === 'repactuacao' ? '<div class="small text-muted mt-1">Mão de obra dedicada: repactuação pela convenção coletiva (estimativa pelo INPC).</div>' : ''}
      ${a.reoneracao ? '<div class="small mt-1"><i class="bi bi-plus-circle"></i> Pode somar a revisão pela reoneração da folha (Lei 14.973/2024), se a empresa recolhia a CPRB.</div>' : ''}
      ${(a.alertas || []).length ? `<div class="small mt-2 ${urg ? 'text-danger' : 'text-muted'}">${a.alertas.map((x) => `<div><i class="bi bi-exclamation-triangle"></i> ${esc(x)}</div>`).join('')}</div>` : ''}
      ${l.resposta && l.resposta.tipo !== 'voltou' ? `<div class="small mt-2 p-2 rounded-2 ${l.resposta.tipo === 'sair' ? 'text-muted' : ''}" style="background:${l.resposta.tipo === 'sair' ? 'var(--bg)' : '#e8f7ee'}">
        <b>${l.resposta.tipo === 'sair' ? '<i class="bi bi-slash-circle"></i> Pediu para não receber mais' : '<i class="bi bi-reply"></i> Respondeu'}</b> ${fmtData(l.resposta.data)} · ${esc(l.resposta.de || '')}
        ${l.resposta.trecho && l.resposta.tipo !== 'sair' ? `<div class="mt-1" style="white-space:pre-line">${esc(l.resposta.trecho.slice(0, 400))}${l.resposta.trecho.length > 400 ? '…' : ''}</div>` : ''}</div>` : ''}
      <div class="d-flex flex-wrap align-items-center gap-2 mt-2 pt-2 border-top small">
        ${c.celulares?.length ? `<span title="Celular (WhatsApp)"><i class="bi bi-whatsapp text-success"></i> ${c.celulares.map(fmtTel).join(' · ')}</span>` : ''}
        ${c.fixos?.length ? `<span class="text-muted" title="Telefone fixo — normalmente sem WhatsApp"><i class="bi bi-telephone"></i> ${c.fixos.map(fmtTel).join(' · ')} <span class="chip">fixo</span></span>` : ''}
        ${!c.celulares?.length && !c.fixos?.length ? '<span class="text-muted">sem telefone</span>' : ''}${c.cnpjInvalido ? '<div class="small text-danger"><i class="bi bi-exclamation-triangle"></i> O CNPJ que veio na ata tem dígito errado e não deu para achar o certo: confira o CNPJ na ata e procure a empresa pelo nome.</div>' : c.cnpjCorrigido ? `<div class="small text-muted"><i class="bi bi-check2"></i> CNPJ corrigido: a ata trazia ${esc(fmtDoc(c.cnpjCorrigido.de))} (dígito errado).</div>` : ''}${buscaContato(l, c)}
        ${c.email ? `<span><i class="bi bi-envelope"></i> ${esc(c.email)}${c.emailInvalido === c.email ? ' <span class="badge text-bg-danger">voltou</span>' : ''}${c.emailContador ? ' <span class="chip chip-amber">contabilidade</span>' : ''}</span>` : ''}
        <span class="ms-auto d-flex flex-wrap gap-2">
          <button class="btn btn-sm btn-ghost" data-acao="analise" title="Análise em Word para encaminhar ao jurídico: dados do contrato, índice, valor, confiança, riscos, prazo e o que pedir à empresa"><i class="bi bi-file-earmark-text"></i> Análise p/ jurídico</button>
          <button class="btn btn-sm btn-ghost" data-acao="pedido" title="Requerimento em Word, memória de cálculo em Excel e roteiro de conferência"><i class="bi bi-file-earmark-zip"></i> Pedido pronto</button>
          <button class="btn btn-sm btn-warning" data-acao="oferecer" title="Tudo o que dá para oferecer a esta empresa (reajuste, prorrogação, recurso, licitações do ramo…), com a mensagem pronta"><i class="bi bi-lightbulb"></i> O que oferecer</button>
          <button class="btn btn-sm btn-ghost" data-acao="pregao" title="Abre o pregão: página no PNCP, portal da disputa e todos os documentos (edital, ata, resultado)"><i class="bi bi-box-arrow-up-right"></i> Pregão</button>
          <button class="btn btn-sm btn-ghost" data-acao="raiox" title="Contratos da empresa no PNCP (com reajuste a receber?) e licitações abertas no ramo dela, com mensagem pronta"><i class="bi bi-search"></i> Raio-X</button>
          <button class="btn btn-sm btn-ghost" data-acao="proposta" title="Proposta comercial em PDF: serviço, prazo, preço e condições de Sua oferta, com os dados da sua empresa"><i class="bi bi-file-earmark-pdf"></i> Proposta</button>
          <button class="btn btn-sm btn-ghost" data-acao="contrato" title="Contrato de prestação de serviços em Word, com os dados das duas empresas, pronto para assinar"><i class="bi bi-file-earmark-text"></i> Contrato</button>
          <button class="btn btn-sm btn-primary" data-acao="msg"><i class="bi bi-chat-text"></i> Mensagem</button>
          <select class="form-select form-select-sm" style="width:auto" data-acao="status">${Object.entries(STATUS_LEAD).map(([k, [t]]) => `<option value="${k}" ${k === l.status ? 'selected' : ''}>${t.replace(/s$/, '').replace('Responderam', 'Respondeu')}</option>`).join('')}</select>
        </span>
      </div>
      <div data-painel></div></div>`;
  };

  // card de quem perdeu: primeiro se estava ganhando no lance, o lance e o motivo
  const cartaoPerdeu = (l) => {
    const lic = l.licitacao, c = l.contato || {}, pv = l.previa, q = pv && QUALIDADE[pv.qualidade];
    const empate = l.lanceOutro && Math.abs(l.lanceOutro - l.lance) < 0.005;
    const ref = !l.lanceOutro ? '' : l.lancePosicao === 1 ? (empate ? `empatado com o 2º colocado (${fmtR(l.lanceOutro)})` : `o 2º colocado ofereceu ${fmtR(l.lanceOutro)}`) : `o melhor lance foi ${fmtR(l.lanceOutro)}`;
    // o lance é de um item; o valor homologado é a licitação toda: só compara quando estão na mesma escala
    const comparavel = l.valorHomologado && l.lance && l.lance < l.valorHomologado && l.lance > l.valorHomologado * 0.4;
    const homolog = comparavel ? `o vencedor levou por ${fmtR(l.valorHomologado)}` : '';
    const total = l.valorHomologado && !comparavel ? `<div class="small text-muted">Valor homologado da licitação (todos os itens): ${fmtR(l.valorHomologado)}</div>` : '';
    return `<div class="panel p-3 mb-2 ${l.ganhandoLance || l.semPlanilha ? 'card-ganhando' : ''}" data-lead="${l.id}">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
        ${l.semPlanilha ? '<span class="selo-ganhando selo-planilha"><i class="bi bi-file-earmark-x-fill"></i> Não enviou a planilha</span>' : ''}
        ${l.ganhandoLance ? `<span class="selo-ganhando"><i class="bi bi-trophy-fill"></i> ${l.lancePosicao === 1 ? `Estava ganhando no lance${l.lanceParticipantes ? ` · 1º de ${l.lanceParticipantes}` : ''}` : `Mais barata que o vencedor${l.lancePosicao ? ` · ${l.lancePosicao}º no lance` : ''}`}</span>`
          : l.lancePosicao ? `<span class="chip">${l.lancePosicao}º de ${l.lanceParticipantes} no lance</span>` : ''}
        <span class="badge ${l.tipo === 'inabilitada' ? 'text-bg-warning' : 'text-bg-danger'} ms-auto">${l.tipo === 'inabilitada' ? 'Inabilitada' : 'Desclassificada'}</span>
      </div>
      <div class="fw-semibold fs-6" style="color:var(--ink)">${esc(c.fantasia || l.empresa)} ${l.porte ? `<span class="chip">${esc(l.porte)}</span>` : ''}</div>
      <div class="small text-muted">${c.fantasia ? `${esc(l.empresa)} · ` : ''}CNPJ ${esc(fmtDoc(c.cnpjCorrigido?.para || l.cnpj))}${c.cidade ? ` · ${esc(c.cidade)}/${esc(c.uf)}` : ''}</div>
      ${l.lance ? `<div class="mt-2"><span class="small text-muted">Lance${l.lanceItem ? ` no ${esc(l.lanceItem)}` : ' (no item disputado)'}:</span> <b style="color:var(--ink)">${fmtR(l.lance)}</b>${ref || homolog ? ` <span class="small text-muted">· ${[ref, homolog].filter(Boolean).join(' · ')}</span>` : ''}</div>${total}` : ''}
      <div class="small mt-2 p-2 rounded-2" style="background:var(--bg)"><b>Perdeu por:</b> ${l.motivo ? esc(l.motivo.slice(0, 260)) + (l.motivo.length > 260 ? '…' : '') : '<span class="text-muted">motivo não escrito na ata — veja o documento</span>'}</div>
      ${linhaDoTempo(l.eventos)}
      ${seloContatado(l)}
      <div class="small text-muted mt-2">${esc(String(lic.objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, '').slice(0, 140))}${String(lic.objeto || '').length > 140 ? '…' : ''}</div>
      <div class="small text-muted">${esc(lic.orgao)} · ${esc(lic.municipio)}/${esc(lic.uf)} · ${fmtDia(l.dataResultado)} · <a href="${esc(lic.linkPncp)}" target="_blank" rel="noopener">PNCP</a>${l.ataUrl ? ` · <a href="${esc(l.ataUrl)}" target="_blank" rel="noopener">ata</a>` : ''}</div>
      <div class="small mt-2">Oferecer: <span class="chip chip-amber">${esc(dados.servicos?.[l.servico]?.nome || '')}</span>${dados.servicos?.[l.servico]?.ativo === false ? ' <span class="text-danger small">(você marcou que não oferece)</span>' : ''}</div>
      ${l.resposta && l.resposta.tipo !== 'voltou' ? `<div class="small mt-2 p-2 rounded-2 ${l.resposta.tipo === 'sair' ? 'text-muted' : ''}" style="background:${l.resposta.tipo === 'sair' ? 'var(--bg)' : '#e8f7ee'}">
        <b>${l.resposta.tipo === 'sair' ? '<i class="bi bi-slash-circle"></i> Pediu para não receber mais' : '<i class="bi bi-reply"></i> Respondeu'}</b> ${fmtData(l.resposta.data)} · ${esc(l.resposta.de || '')}
        ${l.resposta.trecho && l.resposta.tipo !== 'sair' ? `<div class="mt-1" style="white-space:pre-line">${esc(l.resposta.trecho.slice(0, 400))}${l.resposta.trecho.length > 400 ? '…' : ''}</div>` : ''}</div>` : ''}
      <div class="d-flex flex-wrap align-items-center gap-2 mt-2 pt-2 border-top small">
        ${c.celulares?.length ? `<span title="Celular (WhatsApp)"><i class="bi bi-whatsapp text-success"></i> ${c.celulares.map(fmtTel).join(' · ')}</span>` : ''}
        ${c.fixos?.length ? `<span class="text-muted" title="Telefone fixo — normalmente sem WhatsApp"><i class="bi bi-telephone"></i> ${c.fixos.map(fmtTel).join(' · ')} <span class="chip">fixo</span></span>` : ''}
        ${!c.celulares?.length && !c.fixos?.length ? '<span class="text-muted">sem telefone</span>' : ''}${c.cnpjInvalido ? '<div class="small text-danger"><i class="bi bi-exclamation-triangle"></i> O CNPJ que veio na ata tem dígito errado e não deu para achar o certo: confira o CNPJ na ata e procure a empresa pelo nome.</div>' : c.cnpjCorrigido ? `<div class="small text-muted"><i class="bi bi-check2"></i> CNPJ corrigido: a ata trazia ${esc(fmtDoc(c.cnpjCorrigido.de))} (dígito errado).</div>` : ''}${buscaContato(l, c)}
        ${c.email ? `<span title="${c.emailFonte ? `Fonte: ${esc(c.emailFonte)}` : ''}"><i class="bi bi-envelope"></i> ${esc(c.email)}${c.emailInvalido === c.email ? ' <span class="badge text-bg-danger" title="O e-mail voltou: endereço inválido ou caixa cheia">voltou</span>' : ''}${c.emailContador ? ' <span class="chip chip-amber" title="Parece ser o e-mail do escritório de contabilidade">contabilidade</span>' : ''}</span>` : ''}
        ${q ? `<a class="badge text-bg-${q[1]} text-decoration-none" href="#orcamento?id=${pv.orcamentoId}" title="${esc(q[2])}">${q[0]}${pv.diferenca != null ? ` (${pv.diferenca > 0 ? '+' : ''}${String(pv.diferenca).replace('.', ',')}%)` : ''}</a>` : ''}
        <span class="ms-auto d-flex flex-wrap gap-2">
          ${l.tipo !== 'vencedor' ? '' : `<button class="btn btn-sm btn-ghost" data-acao="previa" title="Baixa o edital do PNCP e monta a proposta readequada no valor vencedor"><i class="bi bi-magic"></i> ${pv ? 'Abrir prévia' : 'Gerar prévia'}</button>`}
          <button class="btn btn-sm btn-warning" data-acao="oferecer" title="Tudo o que dá para oferecer a esta empresa (reajuste, prorrogação, recurso, licitações do ramo…), com a mensagem pronta"><i class="bi bi-lightbulb"></i> O que oferecer</button>
          <button class="btn btn-sm btn-ghost" data-acao="pregao" title="Abre o pregão: página no PNCP, portal da disputa e todos os documentos (edital, ata, resultado)"><i class="bi bi-box-arrow-up-right"></i> Pregão</button>
          <button class="btn btn-sm btn-ghost" data-acao="raiox" title="Contratos da empresa no PNCP (com reajuste a receber?) e licitações abertas no ramo dela, com mensagem pronta"><i class="bi bi-search"></i> Raio-X</button>
          <button class="btn btn-sm btn-ghost" data-acao="proposta" title="Proposta comercial em PDF: serviço, prazo, preço e condições de Sua oferta, com os dados da sua empresa"><i class="bi bi-file-earmark-pdf"></i> Proposta</button>
          <button class="btn btn-sm btn-ghost" data-acao="contrato" title="Contrato de prestação de serviços em Word, com os dados das duas empresas, pronto para assinar"><i class="bi bi-file-earmark-text"></i> Contrato</button>
          <button class="btn btn-sm btn-primary" data-acao="msg"><i class="bi bi-chat-text"></i> Mensagem</button>
          <select class="form-select form-select-sm" style="width:auto" data-acao="status">${Object.entries(STATUS_LEAD).map(([k, [t]]) => `<option value="${k}" ${k === l.status ? 'selected' : ''}>${t.replace(/s$/, '').replace('Responderam', 'Respondeu')}</option>`).join('')}</select>
        </span>
      </div>
      <div data-painel></div></div>`;
  };

  // Resumo para a empresa: o que aconteceu de verdade no pregão, em texto pronto para o WhatsApp
  const resumoPregao = (l, r) => {
    const lic = l.licitacao || {}, c = l.contato || {}, nome = c.fantasia || l.empresa || 'sua empresa';
    const todos = r.itens.flatMap((it) => it.resultados.map((x) => ({ ...x, item: it.numero })));
    const minha = todos.filter((x) => x.cnpj === r.meuCnpj), venc = todos.filter((x) => x.classificacao === 1 && x.cnpj !== r.meuCnpj);
    const L = [`Olá! Sou da GovImport. Conferi o que aconteceu no pregão ${[r.modalidade, r.numero && `nº ${r.numero}`].filter(Boolean).join(' ')} de ${r.orgao || lic.orgao || 'o órgão'}${lic.municipio ? ` (${lic.municipio}/${lic.uf})` : ''}, de que a ${nome} participou.`];
    L.push(`Objeto: ${String(r.objeto || lic.objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, '').slice(0, 160)}`);
    if (r.valorEstimado) L.push(`Valor estimado pelo órgão: ${fmtR(r.valorEstimado)}${r.valorHomologado ? ` · homologado: ${fmtR(r.valorHomologado)}` : ''}.`);
    if (l.tipo === 'vencedor' || minha.some((x) => x.classificacao === 1)) {
      const m = minha[0];
      L.push(`✅ A ${nome} ficou em 1º lugar${m?.valorTotal ? ` com ${fmtR(m.valorTotal)}` : l.valorHomologado ? ` com ${fmtR(l.valorHomologado)}` : ''}${m?.desconto ? ` (${String(m.desconto).replace('.', ',')}% de desconto)` : ''}${(m?.data || l.dataResultado) ? `, resultado em ${fmtDia(m?.data || l.dataResultado)}` : ''}.`);
      L.push(l.contratoAssinado ? 'O contrato já foi assinado.' : 'O contrato ainda não consta como assinado: vale conferir o prazo do órgão para a assinatura e a proposta readequada, se pedida.');
    } else {
      L.push(`❌ A ${nome} não ficou em 1º lugar${l.tipo === 'inabilitada' ? ' (foi inabilitada)' : l.tipo === 'desclassificada' ? ' (foi desclassificada)' : ''}.`);
      if (l.motivo) L.push(`Motivo registrado na ata: ${String(l.motivo).slice(0, 300)}`);
      if (l.lance) L.push(`O lance da empresa foi de ${fmtR(l.lance)}${l.lancePosicao ? ` (${l.lancePosicao}º${l.lanceParticipantes ? ` de ${l.lanceParticipantes}` : ''} no lance)` : ''}.`);
      if (venc[0]) L.push(`Quem venceu: ${venc[0].empresa}${venc[0].valorTotal ? ` com ${fmtR(venc[0].valorTotal)}` : ''}${venc[0].desconto ? ` (${String(venc[0].desconto).replace('.', ',')}% de desconto)` : ''}.`);
      if (minha[0]?.classificacao > 1) L.push(`Na classificação final do PNCP, a empresa ficou em ${minha[0].classificacao}º lugar.`);
    }
    const rec = r.historico.filter((h) => /recurso|impugna|suspens|revog|anul|cancel/i.test(h.o_que)).slice(0, 3);
    if (rec.length) L.push(`Movimentações no PNCP: ${rec.map((h) => `${h.o_que} (${h.data.slice(0, 10).split('-').reverse().join('/')})`).join('; ')}.`);
    L.push(`Dá para ver tudo, com edital, ata e resultado, aqui: ${r.pncp}`, '', 'Se quiser, explico o que dá para fazer a partir daqui.');
    return L.join('\n');
  };
  // Pregão: links diretos para a licitação (PNCP, portal da disputa) e todos os documentos publicados
  const abrirPregao = async (card, id) => {
    const painel = card.querySelector('[data-painel]');
    if (painel.innerHTML && painel.dataset.tipo === 'pregao') { painel.innerHTML = ''; return; }
    painel.dataset.tipo = 'pregao'; painel.innerHTML = '<div class="small text-muted mt-2">Buscando o pregão no PNCP…</div>';
    try {
      const r = await api(`/api/prospeccao/${id}/pregao`);
      const lead = dados.leads.find((x) => String(x.id) === String(id));
      if (!r.ok) { painel.innerHTML = `<div class="small text-warning mt-2">${esc(r.motivo)}</div>`; return; }
      const meta = [r.modalidade, r.numero && `nº ${r.numero}`, r.situacao, r.processo && `processo ${r.processo}`].filter(Boolean).map(esc).join(' · ');
      const vals = [r.valorEstimado && `estimado ${fmtR(r.valorEstimado)}`, r.valorHomologado && `homologado ${fmtR(r.valorHomologado)}`, r.abertura && `propostas a partir de ${fmtDia(r.abertura)}`, r.encerramento && `até ${fmtDia(r.encerramento)}`].filter(Boolean).join(' · ');
      painel.innerHTML = `<div class="mt-2 p-2 rounded-3 border bg-white small"><div class="fw-semibold" style="color:var(--ink)">${esc(r.orgao)}</div><div class="text-muted">${meta}</div>${vals ? `<div class="text-muted">${vals}</div>` : ''}
        ${r.alertas.map((a) => `<div class="p-2 rounded-2 my-1 ${a.nivel === 'perigo' ? 'bg-danger-subtle text-danger-emphasis' : a.nivel === 'aviso' ? 'bg-warning-subtle text-warning-emphasis' : 'bg-light'}"><i class="bi ${a.nivel === 'perigo' ? 'bi-exclamation-octagon' : 'bi-hourglass-split'}"></i> ${esc(a.texto)}</div>`).join('')}
        ${r.prazos.map((x) => `<div class="text-muted"><i class="bi bi-calendar-event"></i> ${esc(x.tipo)}: ${x.aberto ? `<b>até ${fmtDia(x.ate)}</b>` : `encerrou em ${fmtDia(x.ate)}`} <span title="${esc(x.base)}">(prazo estimado)</span></div>`).join('')}
        <div class="d-flex flex-wrap gap-2 my-2"><a class="btn btn-sm btn-primary" href="${esc(r.pncp)}" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right"></i> Abrir o pregão no PNCP</a>${r.portal ? `<a class="btn btn-sm btn-success" href="${esc(r.portal)}" target="_blank" rel="noopener"><i class="bi bi-hammer"></i> Portal da disputa</a>` : '<span class="text-muted align-self-center">o órgão não informou o portal da disputa: veja no edital</span>'}</div>
        <details class="mb-2" open><summary class="fw-semibold" style="cursor:pointer">Resumo para a empresa</summary>
          <textarea class="form-control form-control-sm my-1" rows="9" data-resumo>${esc(lead ? resumoPregao(lead, r) : '')}</textarea>
          <div class="d-flex flex-wrap gap-2"><button class="btn btn-sm btn-success" data-resumo-zap><i class="bi bi-whatsapp"></i> Enviar no WhatsApp</button><button class="btn btn-sm btn-ghost" data-resumo-copiar><i class="bi bi-clipboard"></i> Copiar</button></div></details>
        ${r.itens.length ? `<details class="mb-2"><summary class="fw-semibold" style="cursor:pointer">Itens e resultado da disputa (${r.totalItens})</summary>${r.itens.map((it) => `<div class="border-top py-1"><b>Item ${it.numero}</b> · ${esc(String(it.descricao).slice(0, 110))}${String(it.descricao).length > 110 ? '…' : ''}
          <div class="text-muted">${[it.quantidade && `${esc(it.quantidade)} ${esc(it.unidade)}`, it.valorTotal && `estimado ${fmtR(it.valorTotal)}`, it.situacao].filter(Boolean).join(' · ')}</div>
          ${it.resultados.map((x) => `<div class="${x.cnpj === r.meuCnpj ? 'fw-semibold text-success' : ''}"><i class="bi bi-trophy"></i> ${esc(x.empresa)}${x.cnpj === r.meuCnpj ? ' (esta empresa)' : ''} · ${x.valorTotal ? fmtR(x.valorTotal) : ''}${x.desconto ? ` · ${String(x.desconto).replace('.', ',')}% de desconto` : ''}${x.classificacao > 1 ? ` · ${x.classificacao}º` : ''}${x.data ? ` · ${fmtDia(x.data)}` : ''}</div>`).join('') || '<div class="text-muted">sem resultado publicado</div>'}</div>`).join('')}${r.totalItens > r.itens.length ? `<div class="text-muted">…e mais ${r.totalItens - r.itens.length} itens: veja no PNCP.</div>` : ''}</details>` : ''}
        ${r.historico.length ? `<details class="mb-2"><summary class="fw-semibold" style="cursor:pointer">O que aconteceu (histórico)</summary><ul class="mb-0 ps-3">${r.historico.map((h) => `<li><span class="text-muted">${esc(h.data)}</span> ${esc(h.acao)} · ${esc(h.o_que)}${h.item ? ` (item ${h.item})` : ''}${h.justificativa ? ` — <i>${esc(h.justificativa)}</i>` : ''}</li>`).join('')}</ul></details>` : ''}
        ${r.documentos.length ? `<div class="fw-semibold">Documentos (${r.documentos.length})</div><ul class="mb-0 ps-3">${r.documentos.map((d) => `<li><a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.titulo)}</a> <span class="text-muted">${esc(d.tipo)}${d.data ? ` · ${fmtDia(d.data)}` : ''}</span></li>`).join('')}</ul>` : '<div class="text-muted">Nenhum documento publicado no PNCP.</div>'}</div>`;
      const ta = painel.querySelector('[data-resumo]'), cel = (lead?.contato?.celulares || [])[0] || '';
      painel.querySelector('[data-resumo-copiar]').onclick = async () => { await navigator.clipboard.writeText(ta.value); toast('Resumo copiado'); };
      painel.querySelector('[data-resumo-zap]').onclick = () => { const num = radarNumero(cel) || radarNumero(prompt('WhatsApp da empresa (DDD + número):') || ''); if (!num) { toast('Sem WhatsApp válido'); return; } abrirWhats(linkWhats(num, ta.value, modoWhats()), modoWhats()); };
    } catch (er) { painel.innerHTML = `<div class="small text-danger mt-2">${esc(er.message)}</div>`; }
  };

  // Raio-X: contratos da empresa no PNCP (com reajuste a receber?) + licitações abertas no ramo dela + mensagem pronta
  const abrirOferecer = async (card, id, forcar = false) => {
    const painel = card.querySelector('[data-painel]');
    if (!forcar && painel.innerHTML && painel.dataset.tipo === 'oferecer') { painel.innerHTML = ''; return; }
    painel.dataset.tipo = 'oferecer';
    painel.innerHTML = `<div class="small text-muted mt-3"><span class="spinner-border spinner-border-sm"></span> Olhando os contratos da empresa, a licitação que ela disputou e as abertas no ramo… (até 1 minuto)</div>`;
    let r;
    try { r = await api(`/api/prospeccao/${id}/oferecer${forcar ? '?forcar=1' : ''}`); } catch (e) { painel.innerHTML = erro(e.message); return; }
    const lead = dados.leads.find((x) => String(x.id) === String(id)) || {};
    const cel = (lead.contato?.celulares || [])[0];
    const cor = (p) => (p <= 1 ? 'quente' : p <= 2 ? 'morno' : '');
    const contrato = (x) => `<div class="small d-flex flex-wrap gap-2 align-items-center border-top pt-1 mt-1">
        <span class="flex-grow-1">${x.numero ? `<b>${esc(x.numero)}</b> · ` : ''}${esc(x.orgao)}${x.fim ? ` · até ${fmtDia(x.fim)}` : ''}${x.estimativa ? ` · <b>~${fmtR(x.estimativa)}</b>` : x.valor ? ` · ${fmtR(x.valor)}` : ''}</span>
        ${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">PNCP</a>` : ''}
        ${x.leadReeq ? `<a class="btn btn-sm btn-ghost" href="#prospeccao?tipo=reequilibrio&lead=${x.leadReeq}">Ver no Reequilíbrio</a>` : x.estimativa ? `<button class="btn btn-sm btn-primary" data-acao="rx-reeq" data-controle="${esc(x.controle)}"><i class="bi bi-graph-up-arrow"></i> Levar para o Reequilíbrio</button>` : ''}</div>`;
    painel.innerHTML = `<div class="raiox mt-3">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-2"><b><i class="bi bi-lightbulb"></i> O que oferecer a esta empresa</b>
        <span class="small text-muted">${r.totais ? `${r.totais.contratos} contratos públicos · ${r.totais.ativos} vigentes` : ''}</span>
        <button class="btn btn-sm btn-ghost ms-auto" data-acao="of-atualizar"><i class="bi bi-arrow-clockwise"></i> Atualizar</button></div>
      ${r.erroRaiox ? `<div class="alert alert-warning py-2 small">${esc(r.erroRaiox)}</div>` : ''}
      ${r.itens.length ? r.itens.map((x, i) => `<div class="raiox-item ${x.prioridade <= 1 ? 'destaque' : ''}">
          <div class="d-flex flex-wrap gap-2 align-items-baseline"><span class="badge text-bg-${x.prioridade <= 1 ? 'danger' : x.prioridade <= 2 ? 'warning' : 'light'}">${i + 1}</span><b>${esc(x.titulo)}</b>
            <span class="chip ms-auto">${esc(x.servicoNome)}</span></div>
          <div class="small text-muted mt-1">${esc(x.porque)}</div>
          ${(x.contratos || []).map(contrato).join('')}
          ${(x.exemplos || []).map((e) => `<div class="small border-top pt-1 mt-1"><a href="#licitacao?id=${encodeURIComponent(e.id)}">${esc(String(e.objeto).slice(0, 110))}</a> · ${esc(e.municipio)}/${esc(e.uf)} · <b>${fmtR(e.valor)}</b>${e.encerramento ? ` · até ${fmtDia(e.encerramento)}` : ''}</div>`).join('')}
          <div class="mt-2"><button class="btn btn-sm btn-ghost" data-acao="of-serv" data-servico="${esc(x.servico)}"><i class="bi bi-chat-text"></i> Mensagem só deste serviço</button></div>
          ${x.servico === 'radar' ? `<div class="mt-2 small fw-semibold">Testar o radar</div><div class="small text-muted">Monta o aviso que a empresa receberia (licitações abertas do ramo e estado dela) e abre o WhatsApp no número que você colocar — pode ser o seu, para ver como fica.</div>
            <div class="input-group input-group-sm mt-1" style="max-width:440px"><span class="input-group-text"><i class="bi bi-whatsapp"></i></span><input class="form-control" inputmode="tel" data-campo="radartel" placeholder="WhatsApp que recebe o teste (DDD + número)" value="${esc((() => { try { return localStorage.getItem('radarTesteTel') || ''; } catch { return ''; } })())}"><button class="btn btn-success" data-acao="radar-teste"><i class="bi bi-send"></i> Testar radar</button></div>` : ''}</div>`).join('')
        : '<div class="small text-muted">Não apareceu nenhuma oportunidade clara nos dados públicos desta empresa. Use a mensagem padrão do serviço.</div>'}
      ${r.mensagem ? `<div class="small fw-semibold mt-3 mb-1"><i class="bi bi-chat-text"></i> Mensagem com as principais oportunidades</div>
        <textarea class="form-control form-control-sm" rows="11" data-campo="ofmsg">${esc(r.mensagem)}</textarea>
        <div class="d-flex flex-wrap gap-2 mt-2">
          ${cel ? `<a class="btn btn-sm btn-success" data-acao="of-wa" data-cel="${esc(celularWhats(cel) || '')}" href="#"><i class="bi bi-whatsapp"></i> Abrir no WhatsApp</a>` : ''}
          <button class="btn btn-sm btn-ghost" data-acao="copiar" data-alvo="ofmsg"><i class="bi bi-clipboard"></i> Copiar</button></div>` : ''}
    </div>`;
  };
  const abrirRaiox = async (card, id, forcar = false) => {
    const painel = card.querySelector('[data-painel]');
    if (!forcar && painel.innerHTML && painel.dataset.tipo === 'raiox') { painel.innerHTML = ''; return; }
    painel.dataset.tipo = 'raiox';
    painel.innerHTML = `<div class="small text-muted mt-3"><span class="spinner-border spinner-border-sm"></span> Procurando os contratos da empresa no PNCP e as licitações abertas no ramo dela… (até 1 minuto)</div>`;
    let r;
    try { r = await api(`/api/prospeccao/${id}/raiox${forcar ? '?forcar=1' : ''}`); } catch (e) { painel.innerHTML = erro(e.message); return; }
    const lead = dados.leads.find((x) => String(x.id) === String(id)) || {};
    const cel = (lead.contato?.celulares || [])[0];
    const t = r.totais, ab = r.abertas;
    const SIT = { pendente: ['chip-amber', 'Reajuste a receber'], em_breve: ['', 'Reajuste em breve'], concedido: ['', 'Reajuste já concedido'], sem_direito: ['', 'Ainda sem reajuste (menos de 1 ano)'], encerrado: ['', 'Encerrado'] };
    const linhaContrato = (x) => {
      const sit = x.analise && SIT[x.analise.situacao];
      const reaj = x.analise && ['pendente', 'em_breve'].includes(x.analise.situacao);
      return `<div class="raiox-item ${reaj ? 'destaque' : ''}">
        <div class="d-flex flex-wrap gap-2 align-items-baseline"><b>${esc(x.orgao)}</b><span class="text-muted">${esc(x.municipio)}/${esc(x.uf)}</span>
          <span class="ms-auto fw-semibold">${fmtR(x.valor)}</span></div>
        <div class="text-muted">${esc(x.objeto.slice(0, 180))}${x.objeto.length > 180 ? '…' : ''}</div>
        <div class="d-flex flex-wrap gap-2 align-items-center mt-1">
          <span class="chip ${x.ativo ? 'chip-green' : ''}">${x.ativo ? 'Vigente' : 'Encerrado'} · ${fmtDia(x.inicio || x.assinatura)} a ${fmtDia(x.fim)}</span>
          ${sit ? `<span class="chip ${sit[0]}">${sit[1]}${reaj && x.analise.total ? `: ~${fmtR(x.analise.total)}` : ''}</span>` : ''}${reaj ? seloConfianca(x.analise.confianca) : ''}
          <a href="${esc(x.link)}" target="_blank" rel="noopener">PNCP</a>
          ${x.leadReeq ? `<a class="btn btn-sm btn-ghost ms-auto" href="#prospeccao?tipo=reequilibrio&lead=${x.leadReeq}"><i class="bi bi-box-arrow-up-right"></i> Ver no Reequilíbrio</a>`
            : reaj ? `<button class="btn btn-sm btn-primary ms-auto" data-acao="rx-reeq" data-controle="${esc(x.controle)}"><i class="bi bi-graph-up-arrow"></i> Levar para o Reequilíbrio</button>` : ''}
        </div></div>`;
    };
    painel.innerHTML = `<div class="raiox mt-3">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-2"><b><i class="bi bi-search"></i> Raio-X da empresa</b>
        <span class="small text-muted">${esc(r.empresa.atividade || '')}${r.empresa.cidade ? ` · ${esc(r.empresa.cidade)}/${esc(r.empresa.uf)}` : ''}</span>
        <button class="btn btn-sm btn-ghost ms-auto" data-acao="rx-atualizar"><i class="bi bi-arrow-clockwise"></i> Atualizar</button></div>
      <div class="raiox-kpis">
        <div><span>${t.contratos}</span>contratos públicos${t.valor ? ` · ${fmtR(t.valor)}` : ''}</div>
        <div><span>${t.ativos}</span>vigentes</div>
        <div class="${t.comReajuste ? 'quente' : ''}"><span>${t.comReajuste}</span>com reajuste provável (confiança alta/média)${t.valorReajuste ? ` · ~${fmtR(t.valorReajuste)}` : ''}</div>
        <div><span>${fmtNum(ab.total)}</span>licitações abertas no ramo${ab.uf ? ` em ${esc(ab.uf)}` : ''}${ab.totalBrasil ? ` (${fmtNum(ab.totalBrasil)} no Brasil)` : ''}</div>
      </div>
      ${r.mensagem ? `<div class="small fw-semibold mt-3 mb-1"><i class="bi bi-chat-text"></i> Mensagem pronta oferecendo o que apareceu</div>
        <textarea class="form-control form-control-sm" rows="9" data-campo="rxmsg">${esc(r.mensagem)}</textarea>
        <div class="d-flex flex-wrap gap-2 mt-2">
          ${cel ? `<a class="btn btn-sm btn-success" data-acao="rx-wa" data-cel="${esc(celularWhats(cel) || '')}" href="#"><i class="bi bi-whatsapp"></i> Abrir no WhatsApp</a>` : ''}
          <button class="btn btn-sm btn-ghost" data-acao="copiar" data-alvo="rxmsg"><i class="bi bi-clipboard"></i> Copiar</button></div>` : ''}
      <div class="small fw-semibold mt-3 mb-1"><i class="bi bi-file-earmark-text"></i> Contratos no PNCP${t.analisados ? ` <span class="text-muted fw-normal">(reajuste conferido nos ${t.analisados} maiores recentes)</span>` : ''}</div>
      ${r.erroContratos ? '<div class="small text-danger">O PNCP não respondeu agora. Clique em "Atualizar" daqui a pouco.</div>'
        : r.contratos.length ? r.contratos.map(linhaContrato).join('') : '<div class="small text-muted">Nenhum contrato desta empresa publicado no PNCP.</div>'}
      <div class="small fw-semibold mt-3 mb-1"><i class="bi bi-megaphone"></i> Licitações abertas para ${esc(ab.rotulo || 'o ramo dela')}${ab.total >= 3 ? ` em ${esc(ab.uf)}` : ' no Brasil'}</div>
      ${ab.exemplos.length ? ab.exemplos.map((x) => `<a class="raiox-item d-block text-reset text-decoration-none" href="#licitacao?id=${encodeURIComponent(x.id)}">
          <div class="d-flex gap-2"><span>${esc(x.objeto)}</span><span class="ms-auto fw-semibold text-nowrap">${x.valor ? fmtR(x.valor) : ''}</span></div>
          <div class="text-muted">${esc(x.orgao)} · ${esc(x.municipio)}/${esc(x.uf)}${x.encerramento ? ` · até ${fmtData(x.encerramento)}` : ''}</div></a>`).join('')
        : '<div class="small text-muted">Não achei o ramo desta empresa para buscar licitações.</div>'}
    </div>`;
  };

  /** Roteiro para quem vai ligar: contexto, abertura, motivo, perguntas, oferta, objeções e próximo passo */
  const roteiroLigacao = (lead, m) => {
    const lic = lead.licitacao || {}, c = lead.contato || {}, nome = c.fantasia || lead.empresa || 'a empresa';
    const sv = dados.servicos?.[lead.servico] || null, objeto = String(lic.objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, '').slice(0, 110);
    const onde = [lic.orgao, lic.municipio && `${lic.municipio}/${lic.uf}`].filter(Boolean).join(' · ');
    const t = lead.tipo, venceu = t === 'vencedor', reeq = t === 'reequilibrio', emp = t === 'empresa';
    const ctx = [`Empresa: ${lead.empresa}${c.cidade ? ` (${c.cidade}/${c.uf})` : ''}`,
      venceu ? `Venceu: ${objeto} — ${onde}${lead.valorHomologado ? ` — ${fmtR(lead.valorHomologado)}` : ''}${lead.desconto ? ` (${String(lead.desconto).replace('.', ',')}% de desconto)` : ''}. ${lead.contratoAssinado ? 'Contrato assinado.' : 'Contrato ainda pendente.'}`
        : reeq ? `Contrato público: ${lead.reeq?.contrato?.objeto ? String(lead.reeq.contrato.objeto).slice(0, 110) : objeto} — ${onde}`
        : emp ? `Empresa ainda sem venda ao governo${lic.objeto ? ` — ramo: ${objeto}` : ''}`
        : `${t === 'inabilitada' ? 'Foi inabilitada' : 'Foi desclassificada'} em: ${objeto} — ${onde}`,
      !venceu && !reeq && !emp && lead.motivo ? `Motivo (ata): ${String(lead.motivo).slice(0, 220)}` : '',
      sv ? `Oferecer: ${sv.nome}` : ''].filter(Boolean);
    const motivo = venceu ? `ver se já conseguiram protocolar a proposta readequada e o contrato de ${objeto || 'essa licitação'}. Estamos ajudando empresas que acabaram de vencer a não perder prazo nessa fase.`
      : reeq ? 'avisar que vimos o contrato de vocês com o órgão e, pelo que está publicado, pode haver um reajuste a receber. Queria entender se já pediram.'
      : emp ? 'apresentar a GovImport: achamos as licitações abertas do ramo de vocês e cuidamos da proposta, da documentação e do pregão.'
      : `falar da licitação de ${objeto || 'que vocês participaram'}: vi que a empresa ${t === 'inabilitada' ? 'foi inabilitada' : 'foi desclassificada'} e acho que dá para evitar isso nas próximas.`;
    const gancho = sv?.gancho || sv?.texto || '';
    const perguntas = venceu ? ['Já assinaram o contrato com o órgão? Quando foi/será?', 'Já enviaram a proposta readequada? Pediram algum ajuste a vocês?', 'Quem na empresa cuida das propostas e da documentação?']
      : reeq ? ['O contrato tem mais de 12 meses? O órgão já deu algum reajuste ou aditivo?', 'Quem cuida do contrato aí (sócio ou financeiro)?', 'Posso mandar a análise por WhatsApp?']
      : emp ? ['Vocês já venderam para prefeitura, estado ou federal?', 'O que a empresa vende hoje?', 'Alguém aí já tentou participar de pregão?']
      : ['Como foi a participação no pregão? Quem preparou os documentos/proposta?', 'Isso já aconteceu em outras licitações?', 'Vocês participam de muitas por mês?'];
    const objecoes = [['"Não tenho interesse"', 'Sem problema. Só pergunto: hoje vocês já vendem para o governo ou querem começar? (se não, agradeça e ofereça mandar uma mensagem curta para consultar depois)'],
      ['"Manda por WhatsApp"', 'Claro, mando agora. Qual o melhor número? Já aviso: é uma mensagem curta, com o que vimos da empresa de vocês.'],
      ['"Quanto custa?"', 'Verificar não tem custo. Cobramos só se o trabalho der resultado, e o valor é combinado antes (não prometa preço sem alinhar).'],
      ['"Vou pensar / falar com o sócio"', 'Combinado. Deixo as informações no WhatsApp, e posso ligar de novo em [dia] para saber a decisão. Qual o melhor horário?']];
    const abertura = `Bom dia/Boa tarde! Falo com ${c.contatoNome || 'o responsável'} da ${nome}? Aqui é [seu nome], da GovImport, assessoria em licitações. Tem 1 minutinho?`;
    const fecho = 'Então combinamos assim: eu te mando agora no WhatsApp o resumo e você me confirma até [dia]. Pode ser? (anote o combinado e marque o status depois)';
    const tels = [...new Set([...(c.celulares || []), ...(c.fixos || []), m?.telefone, ...(m?.fixos || [])].filter(Boolean).map((x) => String(x).replace(/\D/g, '')))];
    return { ctx, abertura, motivo, gancho, perguntas, objecoes, fecho, tels, texto: [`ROTEIRO DE LIGAÇÃO — ${lead.empresa}`, '', ...ctx, '', `1) ABERTURA\n${abertura}`, `2) MOTIVO\n${motivo}`, gancho && `3) POR QUE IMPORTA\n${gancho}`, `PERGUNTAS\n- ${perguntas.join('\n- ')}`, `SE DISSER…\n${objecoes.map(([a, b]) => `${a}: ${b}`).join('\n')}`, `FECHAMENTO\n${fecho}`].filter(Boolean).join('\n\n') };
  };
  const roteiroHtml = (r) => `<div class="small">
      <div class="p-2 rounded-3 mb-2" style="background:var(--bg)"><div class="fw-semibold mb-1">Antes de ligar</div>${r.ctx.map((x) => `<div>${esc(x)}</div>`).join('')}</div>
      ${r.tels.length ? `<div class="d-flex flex-wrap gap-2 mb-2">${r.tels.map((t) => `<a class="btn btn-sm btn-success" href="tel:+55${esc(String(t).replace(/\D/g, ''))}"><i class="bi bi-telephone"></i> Ligar ${esc(fmtTel(t))}</a>`).join('')}</div>` : '<div class="text-warning mb-2">Sem telefone no cadastro: procure no Google ou no site da empresa.</div>'}
      <ol class="ps-3 mb-2">
        <li class="mb-2"><b>Abertura</b> (até 15 s)<div class="p-2 rounded-2 border bg-white mt-1">${esc(r.abertura)}</div></li>
        <li class="mb-2"><b>Motivo da ligação</b><div class="p-2 rounded-2 border bg-white mt-1">Estou ligando para ${esc(r.motivo)}</div></li>
        ${r.gancho ? `<li class="mb-2"><b>Por que importa</b><div class="p-2 rounded-2 border bg-white mt-1">${esc(r.gancho)}</div></li>` : ''}
        <li class="mb-2"><b>Perguntas</b> (ouça mais do que fale)<ul class="mb-0">${r.perguntas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></li>
        <li class="mb-2"><b>Se a pessoa disser…</b>${r.objecoes.map(([a, b]) => `<div class="mt-1"><span class="text-muted">${esc(a)}</span> → ${esc(b)}</div>`).join('')}</li>
        <li><b>Fechamento</b><div class="p-2 rounded-2 border bg-white mt-1">${esc(r.fecho)}</div></li></ol>
      <div class="d-flex flex-wrap gap-2"><button class="btn btn-sm btn-ghost" data-acao="copiar-roteiro"><i class="bi bi-clipboard"></i> Copiar roteiro</button><button class="btn btn-sm btn-primary" data-acao="ir-msg"><i class="bi bi-chat-text"></i> Depois da ligação: enviar a mensagem</button></div></div>`;
  const abrirMensagem = async (card, id) => {
    const painel = card.querySelector('[data-painel]');
    if (painel.innerHTML && painel.dataset.tipo !== 'raiox') { painel.innerHTML = ''; return; }
    painel.dataset.tipo = 'msg';
    painel.innerHTML = loading(80);
    const m = await api(`/api/prospeccao/${id}/mensagem`);
    if (m.leadId && String(m.leadId) !== String(id)) { toast('Esta empresa estava repetida nesta licitação (CNPJ errado na ata): juntei os dois cards num só.'); window.dispatchEvent(new HashChangeEvent('hashchange')); return; }
    const lead = dados.leads.find((x) => String(x.id) === String(id));
    const rot = lead ? roteiroLigacao(lead, m) : null;
    painel.innerHTML = `<div class="seg-tipo mt-2" role="group" data-abas-contato><a href="#" class="ativo" data-aba="msg"><i class="bi bi-chat-text"></i> Mensagem</a><a href="#" data-aba="lig"><i class="bi bi-telephone"></i> Ligação</a></div>
      <div data-painel-lig class="d-none mt-2">${rot ? roteiroHtml(rot) : ''}</div><div data-painel-msg>${lead && lead.tipo !== 'vencedor' && lead.tipo !== 'reequilibrio' ? `<div class="d-flex flex-wrap align-items-center gap-2 mt-2 small"><span class="text-muted">Serviço oferecido nesta mensagem:</span>
        <select class="form-select form-select-sm" style="width:auto" data-acao="servico">${Object.entries(dados.servicos).filter(([k]) => k !== 'readequada').map(([k, sv]) => `<option value="${k}" ${k === lead.servico ? 'selected' : ''}>${esc(sv.nome)}${k === lead.servicoSugerido ? ' (sugerido)' : ''}</option>`).join('')}</select></div>` : ''}
      <div class="row g-3 mt-1">
      <div class="col-lg-6"><div class="small fw-semibold mb-1"><i class="bi bi-whatsapp text-success"></i> WhatsApp</div>
        <div class="input-group input-group-sm mb-2"><span class="input-group-text">Celular</span><input class="form-control" data-campo="telefone" value="${esc(fmtTel(m.telefone))}" placeholder="DDD + número do celular">
          <select class="form-select" style="max-width:190px" data-campo="modo" title="Onde abrir a conversa">${Object.entries(ABRIR_WA).map(([k, t]) => `<option value="${k}" ${k === modoWhats() ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        ${!m.telefone ? `<div class="alert alert-warning py-2 small">${m.fixos?.length ? `O cadastro da Receita só tem <b>telefone fixo</b>: ${m.fixos.map(fmtTel).join(' · ')}. Fixo normalmente não tem WhatsApp — ligue, ou procure o WhatsApp da empresa no Google/Instagram e digite acima.` : 'Sem celular no cadastro da Receita. Procure o WhatsApp da empresa no Google/Instagram e digite acima.'}</div>` : ''}
        <select class="form-select form-select-sm mb-2" data-resposta title="Quando a empresa responde com uma dúvida, escolha a resposta pronta: ela troca o texto abaixo"><option value="">Resposta pronta (quando a empresa perguntar…)</option>${RESPOSTAS_PRONTAS.map((r, k) => `<option value="${k}">${esc(r.nome)}</option>`).join('')}</select>
        <textarea class="form-control form-control-sm" rows="9" data-campo="wa">${esc(m.textoWhatsApp)}</textarea>
        <div class="d-flex gap-2 mt-2"><button class="btn btn-sm btn-success" data-acao="wa"><i class="bi bi-whatsapp"></i> Abrir no WhatsApp</button>
          <button class="btn btn-sm btn-ghost" data-acao="copiar" data-alvo="wa"><i class="bi bi-clipboard"></i> Copiar</button></div>
        <div class="form-text">Abre a conversa com a mensagem pronta; você confere e aperta Enter. "Aplicativo do computador" abre direto o WhatsApp instalado.</div></div>
      <div class="col-lg-6"><div class="small fw-semibold mb-1"><i class="bi bi-envelope"></i> E-mail</div>
        <div class="input-group input-group-sm mb-2"><span class="input-group-text">Para</span><input class="form-control" data-campo="email" value="${esc(m.para)}" placeholder="Sem e-mail no SICAF nem na Receita: procure no site da empresa"></div>
        <input class="form-control form-control-sm mb-2" data-campo="assunto" value="${esc(m.assunto)}">
        <textarea class="form-control form-control-sm" rows="7" data-campo="texto">${esc(m.texto.split('\n\n—\n')[0])}</textarea>
        <div class="d-flex gap-2 mt-2"><button class="btn btn-sm btn-primary" data-acao="email" ${dados.emailConfigurado ? '' : 'disabled title="Configure o envio de e-mail no Railway"'}><i class="bi bi-send"></i> Enviar e-mail</button>
          <button class="btn btn-sm ${dados.emailConfigurado ? 'btn-ghost' : 'btn-outline-primary'}" data-acao="gmail" title="Abre o Gmail com o destinatário, o assunto e o texto prontos: é só apertar Enviar (funciona mesmo sem o envio automático do sistema)"><i class="bi bi-envelope-at"></i> Abrir no Gmail</button>
          <button class="btn btn-sm btn-ghost" data-acao="copiar" data-alvo="texto"><i class="bi bi-clipboard"></i> Copiar</button>
          <span class="small text-muted align-self-center">${dados.enviadosHoje}/${dados.limiteDia} hoje</span></div></div>
      <div class="col-12" data-msg></div></div></div>`;
    const abas = painel.querySelector('[data-abas-contato]');
    abas.onclick = (ev) => { const a = ev.target.closest('[data-aba]'); if (!a) return; ev.preventDefault(); abas.querySelectorAll('a').forEach((x) => x.classList.toggle('ativo', x === a)); painel.querySelector('[data-painel-lig]').classList.toggle('d-none', a.dataset.aba !== 'lig'); painel.querySelector('[data-painel-msg]').classList.toggle('d-none', a.dataset.aba !== 'msg'); };
    painel.querySelector('[data-painel-lig]').onclick = async (ev) => {
      const b = ev.target.closest('[data-acao]'); if (!b) return;
      if (b.dataset.acao === 'copiar-roteiro') { await navigator.clipboard.writeText(rot.texto); toast('Roteiro copiado'); }
      if (b.dataset.acao === 'ir-msg') abas.querySelector('[data-aba="msg"]').click();
    };
  };

  $('#listaLeads').addEventListener('change', async (e) => {
    const ix = e.target.closest('[data-acao="indice"], [data-acao="base"]');
    if (ix) { await api(`/api/prospeccao/${ix.closest('[data-lead]').dataset.lead}/indice`, { method: 'PUT', body: ix.dataset.acao === 'base' ? { base: ix.value } : { indice: ix.value } }); return carregar(); }
    const sv = e.target.closest('[data-acao="servico"]');
    if (sv) {
      const card = sv.closest('[data-lead]'), id = card.dataset.lead;
      await api(`/api/prospeccao/${id}`, { method: 'PUT', body: { servico: sv.value } });
      const l = dados.leads.find((x) => String(x.id) === id); if (l) l.servico = sv.value;
      card.querySelector('[data-painel]').innerHTML = '';
      return abrirMensagem(card, id);
    }
    const sel = e.target.closest('[data-acao="status"]'); if (!sel) return;
    const id = sel.closest('[data-lead]').dataset.lead;
    const r = await api(`/api/prospeccao/${id}`, { method: 'PUT', body: { status: sel.value } });
    if (r.clienteId && confirm('Ficha do cliente criada na área de Clientes. Abrir agora?')) { location.hash = `cliente?id=${r.clienteId}`; return; }
    carregar();
  });
  $('#listaLeads').addEventListener('change', (e) => {
    const sel = e.target.closest('[data-resposta]'); if (!sel || sel.value === '') return;
    const card = sel.closest('[data-lead]'), l = dados.leads.find((x) => String(x.id) === card.dataset.lead), ta = card.querySelector('[data-campo="wa"]');
    if (ta) ta.value = RESPOSTAS_PRONTAS[Number(sel.value)].texto(l?.contato?.fantasia || l?.empresa || '');
    sel.value = '';
  });
  $('#listaLeads').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-acao]'); if (!b || b.tagName === 'SELECT') return;
    const card = b.closest('[data-lead]'), id = card.dataset.lead, l = dados.leads.find((x) => String(x.id) === id);
    const msg = (h) => { const el = card.querySelector('[data-msg]'); if (el) el.innerHTML = h; };
    const val = (c) => card.querySelector(`[data-campo="${c}"]`)?.value ?? '';
    try {
      if (b.dataset.acao === 'msg') return abrirMensagem(card, id);
      if (b.dataset.acao === 'pregao') return abrirPregao(card, id);
      if (b.dataset.acao === 'raiox') return abrirRaiox(card, id);
      if (b.dataset.acao === 'oferecer') return abrirOferecer(card, id);
      if (b.dataset.acao === 'of-atualizar') return abrirOferecer(card, id, true);
      if (b.dataset.acao === 'radar-teste') {
        let tel = String(val('radartel')).replace(/\D/g, ''); if (tel.length >= 12 && tel.startsWith('55')) tel = tel.slice(2);
        if (tel.length < 10 || tel.length > 11) { toast('Digite o WhatsApp com DDD (10 ou 11 números)'); return; }
        try { localStorage.setItem('radarTesteTel', tel); } catch { /* sem armazenamento */ }
        b.disabled = true; const r = await api(`/api/prospeccao/${id}/radar-teste`).finally(() => { b.disabled = false; });
        if (!r.ok) { toast(r.motivo || 'Não deu para montar o teste'); return; }
        abrirWhats(linkWhats(tel, r.texto, modoWhats()), modoWhats()); toast(`Teste do radar pronto: ${r.total} licitações em ${r.ramo}${r.uf ? `/${r.uf}` : ''}. Toque em enviar no WhatsApp.`); return;
      }
      if (b.dataset.acao === 'of-wa') { e.preventDefault(); abrirWhats(linkWhats(b.dataset.cel, val('ofmsg'), modoWhats()), modoWhats()); return; }
      if (b.dataset.acao === 'of-serv') {
        await api(`/api/prospeccao/${id}`, { method: 'PUT', body: { servico: b.dataset.servico } });
        if (l) l.servico = b.dataset.servico;
        card.querySelector('[data-painel]').innerHTML = '';
        return abrirMensagem(card, id);
      }
      if (b.dataset.acao === 'rx-atualizar') return abrirRaiox(card, id, true);
      if (b.dataset.acao === 'rx-wa') { e.preventDefault(); abrirWhats(linkWhats(b.dataset.cel, val('rxmsg'), modoWhats()), modoWhats()); return; }
      if (b.dataset.acao === 'rx-reeq') {
        b.disabled = true; b.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Lendo o contrato…';
        const r = await api(`/api/prospeccao/${id}/raiox/reequilibrio`, { method: 'POST', body: { controle: b.dataset.controle } });
        toast(r.jaExistia ? 'Esse contrato já estava no Reequilíbrio.' : 'Contrato levado para o Reequilíbrio: lá você gera o pedido pronto e o contrato de serviço.');
        location.hash = `prospeccao?tipo=reequilibrio&lead=${r.id}`; return;
      }
      if (b.dataset.acao === 'analise') {
        const antes = b.innerHTML;
        b.disabled = true; b.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Analisando o contrato…';
        try {
          const r = await fetch(`/api/prospeccao/${id}/analise`);
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || `Erro ${r.status}`);
          const nome = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || 'analise.docx';
          const url = URL.createObjectURL(await r.blob());
          const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
          toast('Análise baixada: é só encaminhar ao jurídico');
        } finally { b.disabled = false; b.innerHTML = antes; }
        return;
      }
      if (b.dataset.acao === 'pedido') {
        const antes = b.innerHTML;
        b.disabled = true; b.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Lendo o contrato e montando o pedido…';
        try {
          const r = await fetch(`/api/prospeccao/${id}/pedido`);
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || `Erro ${r.status}`);
          const nome = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || 'pedido.zip';
          const url = URL.createObjectURL(await r.blob());
          const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
          toast('Pedido pronto baixado: análise + requerimento (Word) + memória (Excel) + roteiro');
        } finally { b.disabled = false; b.innerHTML = antes; }
        return carregar();
      }
      if (b.dataset.acao === 'proposta') {
        const antes = b.innerHTML;
        b.disabled = true; b.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Montando a proposta…';
        try {
          const r = await fetch(`/api/prospeccao/${id}/proposta`);
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || `Erro ${r.status}`);
          const cd = r.headers.get('Content-Disposition') || '';
          const nome = decodeURIComponent((/filename\*=UTF-8''([^;]+)/.exec(cd) || [])[1] || 'proposta.pdf');
          const falta = decodeURIComponent(r.headers.get('X-Faltando') || '');
          const url = URL.createObjectURL(await r.blob());
          const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
          toast(falta ? 'Proposta baixada. Preencha em Minha conta → Dados da empresa o que falta para sair completa (razão social, CNPJ, cidade, representante).' : 'Proposta baixada: confira e mande para a empresa.');
        } finally { b.disabled = false; b.innerHTML = antes; }
        return;
      }
      if (b.dataset.acao === 'contrato') {
        const chave = `radar-honorarios-${l.tipo}`;
        let salvo = ''; try { salvo = localStorage.getItem(chave) || ''; } catch { /* sem armazenamento */ }
        const pct = prompt('Honorários de êxito (%) que vão no contrato.\nDeixe em branco para sair um campo amarelo para preencher no Word.', salvo || (l.tipo === 'reequilibrio' ? '20' : ''));
        if (pct === null) return;
        try { localStorage.setItem(chave, pct.trim()); } catch { /* sem armazenamento */ }
        const antes = b.innerHTML;
        b.disabled = true; b.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Montando o contrato…';
        try {
          const r = await fetch(`/api/prospeccao/${id}/contrato?honorarios=${encodeURIComponent(pct.trim())}`);
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || `Erro ${r.status}`);
          const nome = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || 'contrato.docx';
          const falta = decodeURIComponent(r.headers.get('X-Faltando') || '');
          const url = URL.createObjectURL(await r.blob());
          const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
          toast(falta ? `Contrato baixado. Saiu em amarelo para preencher: ${falta} — preencha em Minha conta → Dados da empresa para vir pronto.` : 'Contrato baixado: confira os campos em amarelo (representante da empresa) e assine.');
        } finally { b.disabled = false; b.innerHTML = antes; }
        return;
      }
      if (b.dataset.acao === 'previa') {
        if (l.previa?.orcamentoId) { location.hash = `orcamento?id=${l.previa.orcamentoId}`; return; }
        b.disabled = true; b.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Baixando o edital…';
        const r = await api(`/api/prospeccao/${id}/previa`, { method: 'POST', body: {} });
        alert(`${QUALIDADE[r.qualidade]?.[0] || 'Prévia'}: ${r.itens} itens lidos de ${r.arquivos} arquivo(s). ${QUALIDADE[r.qualidade]?.[2] || ''}`);
        return carregar();
      }
      if (b.dataset.acao === 'copiar') { await navigator.clipboard.writeText(val(b.dataset.alvo)); b.innerHTML = '<i class="bi bi-check2"></i> Copiado'; return; }
      if (b.dataset.acao === 'wa') {
        const tel = celularWhats(val('telefone'));
        if (!tel) return msg(erro('Esse número não é de celular. Informe o celular/WhatsApp com DDD (ex.: 21 99021-9579).'));
        const modo = val('modo') || 'app';
        try { localStorage.setItem('modoWhats2', modo); } catch {}
        if (tel !== (l.contato?.celulares || [])[0]) await api(`/api/prospeccao/${id}`, { method: 'PUT', body: { telefone: tel } });
        const url = linkWhats(tel, val('wa'), modo);
        abrirWhats(url, modo);
        await api(`/api/prospeccao/${id}/whatsapp`, { method: 'POST', body: {} });
        return msg('<div class="alert alert-success py-2 small mb-0">Marcado como contatado. Quando a empresa responder, mude o status para "Respondeu".</div>');
      }
      if (b.dataset.acao === 'gmail') {
        const para = val('email').trim();
        if (!para) return msg(erro('Esta empresa não tem e-mail no cadastro: procure no site e digite no campo "Para".'));
        const q = new URLSearchParams({ view: 'cm', fs: '1', to: para, su: val('assunto'), body: val('texto') });
        const j = window.open(`https://mail.google.com/mail/?${q}`, '_blank');
        if (!j) { alert('O navegador bloqueou a nova aba. Permita pop-ups para este site e clique de novo.'); return; }
        if (para !== (l.contato?.email || '')) api(`/api/prospeccao/${id}`, { method: 'PUT', body: { email: para } }).catch(() => {});
        await api(`/api/prospeccao/${id}`, { method: 'PUT', body: { status: 'contatado' } }).catch(() => {});
        return msg('<div class="alert alert-success py-2 small mb-0">Gmail aberto com a mensagem pronta: aperte <b>Enviar</b> lá. A empresa já ficou como "Contatado".</div>');
      }
      if (b.dataset.acao === 'email') {
        const para = val('email').trim();
        if (para !== (l.contato?.email || '')) await api(`/api/prospeccao/${id}`, { method: 'PUT', body: { email: para } });
        b.disabled = true;
        await api(`/api/prospeccao/${id}/enviar`, { method: 'POST', body: { assunto: val('assunto'), texto: val('texto') } });
        msg('<div class="alert alert-success py-2 small mb-0">E-mail enviado.</div>'); setTimeout(carregar, 1500);
      }
    } catch (err) { msg(erro(err.message)); if (b.dataset.acao === 'previa') { alert(err.message); carregar(); } b.disabled = false; }
  });
  // ---- WhatsApp em sequência: uma empresa por vez ----
  let seq = null;
  const desenharSeq = async () => {
    const box = $('#seqBox');
    if (!seq) { box.innerHTML = ''; return; }
    while (seq.i < seq.fila.length) {
      const l = seq.fila[seq.i];
      box.innerHTML = `<div class="panel p-3 mb-3 border-success">${loading(40)}</div>`;
      try { seq.m = await api(`/api/prospeccao/${l.id}/mensagem`); } catch { seq.m = null; }
      if (seq.m?.telefone) break;
      seq.semCelular++; seq.i++; // sem celular (só fixo): pula sozinho
    }
    if (!seq) return;
    if (seq.i >= seq.fila.length) {
      box.innerHTML = `<div class="alert alert-success d-flex align-items-center gap-2"><i class="bi bi-check2-circle fs-5"></i><div class="flex-grow-1">Sequência terminada: <b>${seq.enviados}</b> enviada(s), ${seq.pulados} pulada(s), ${seq.semCelular} sem celular (use o e-mail para essas).</div><button class="btn btn-sm btn-ghost" id="seqFechar">Fechar</button></div>`;
      $('#seqFechar').onclick = () => { seq = null; desenharSeq(); carregar(); };
      return;
    }
    const l = seq.fila[seq.i], c = l.contato || {}, m = seq.m;
    box.innerHTML = `<div class="panel p-3 mb-3" style="border:2px solid #25d366">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
        <span class="fw-semibold" style="color:var(--ink)"><i class="bi bi-whatsapp text-success"></i> Em sequência — ${seq.i + 1} de ${seq.fila.length}</span>
        <span class="small text-muted">${seq.enviados} enviada(s) · ${seq.pulados} pulada(s) · ${seq.semCelular} sem celular</span>
        <button class="btn btn-sm btn-ghost ms-auto" data-seq="parar"><i class="bi bi-x-lg"></i> Parar</button></div>
      <div class="fw-semibold">${esc(c.fantasia || l.empresa)} <span class="small text-muted">· ${esc(l.licitacao.municipio)}/${esc(l.licitacao.uf)}${l.tipo === 'vencedor' ? ` · ${fmtR(l.valorHomologado)}` : l.tipo === 'reequilibrio' ? ` · a receber ${fmtR(l.analise?.estimativa?.total)}` : l.tipo === 'empresa' ? '' : ` · ${l.tipo === 'inabilitada' ? 'inabilitada' : 'desclassificada'}`}</span></div>
      <div class="input-group input-group-sm my-2" style="max-width:460px"><span class="input-group-text">Celular</span><input class="form-control" id="seqTel" value="${esc(fmtTel(m.telefone))}">
        <select class="form-select" id="seqModo" style="max-width:190px">${Object.entries(ABRIR_WA).map(([k, t]) => `<option value="${k}" ${k === modoWhats() ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <textarea class="form-control form-control-sm" rows="7" id="seqTexto">${esc(m.textoWhatsApp)}</textarea>
      <div class="d-flex flex-wrap gap-2 mt-2">
        <button class="btn btn-success" data-seq="enviar"><i class="bi bi-whatsapp"></i> Abrir no WhatsApp e ir para a próxima</button>
        <button class="btn btn-ghost" data-seq="pular">Pular</button>
        <button class="btn btn-ghost text-danger" data-seq="descartar">Descartar empresa</button></div>
      <div class="form-text">Depois que a conversa abrir, aperte <b>Enter</b> no WhatsApp para enviar e volte para esta aba: a próxima empresa já estará aqui.</div></div>`;
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  $('#seqBox').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-seq]'); if (!b || !seq) return;
    const l = seq.fila[seq.i];
    if (b.dataset.seq === 'parar') { seq = null; desenharSeq(); carregar(); return; }
    if (b.dataset.seq === 'enviar') {
      const tel = celularWhats($('#seqTel').value);
      if (!tel) { alert('Esse número não é de celular. Corrija ou clique em Pular.'); return; }
      const modo = $('#seqModo').value;
      try { localStorage.setItem('modoWhats2', modo); } catch {}
      const url = linkWhats(tel, $('#seqTexto').value, modo);
      abrirWhats(url, modo);
      if (tel !== seq.m.telefone) api(`/api/prospeccao/${l.id}`, { method: 'PUT', body: { telefone: tel } }).catch(() => {});
      await api(`/api/prospeccao/${l.id}/whatsapp`, { method: 'POST', body: {} }).catch(() => {});
      seq.enviados++;
    } else if (b.dataset.seq === 'descartar') {
      await api(`/api/prospeccao/${l.id}`, { method: 'PUT', body: { status: 'descartado' } }).catch(() => {});
      seq.pulados++;
    } else seq.pulados++;
    seq.i++;
    desenharSeq();
  });
  $('#btnSeq').addEventListener('click', () => {
    const fila = (dados?.leads || []).filter((l) => l.status === 'novo');
    if (!fila.length) { alert('Não há empresas novas nesta aba.'); return; }
    seq = { fila, i: 0, enviados: 0, pulados: 0, semCelular: 0 };
    desenharSeq();
  });

  $('#btnProcurar').addEventListener('click', async () => { desenharJob(await api(tipo === 'reequilibrio' ? '/api/prospeccao/reequilibrio/procurar' : '/api/prospeccao/procurar', { method: 'POST', body: {} })); setTimeout(carregar, 1500); });
  let t; $('#qLead').addEventListener('input', () => { clearTimeout(t); t = setTimeout(carregar, 350); });
  ligarAchar();
  painelEmail();
  carregar().then(() => { if (leadUnico) $('#listaLeads')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }).catch((e) => { $('#listaLeads').innerHTML = erro(e.message); });
}

/* ---------- Orçamento de produtos e materiais ---------- */
const SIT_PROD = { ok: ['Margem boa', 'success'], apertado: ['Margem abaixo da desejada', 'warning'], prejuizo: ['Prejuízo na referência', 'danger'], sem_referencia: ['Sem referência', 'light'], sem_custo: ['Falta o custo', 'secondary'] };
const fmtPct1 = (n) => (n == null ? '—' : `${String(Number(n).toFixed(1)).replace('.', ',')}%`);
const numBRi = (v) => { const s = String(v ?? '').trim(); if (!s) return ''; const n = Number(s.replace(/R\$\s*/, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? n : ''; };

async function pgProdutos(params) {
  view.innerHTML = `<div id="corpo">${loading(300)}</div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para montar orçamentos.'); return; }
  const viva = paginaViva();
  let O;
  try { O = await api(`/api/precos/${Number(params.id)}`); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  let timer;
  const cfgCampo = (k, rot, dica = '') => `<div class="col-6 col-md-3"><label class="form-label small text-muted mb-1" title="${esc(dica)}">${rot}</label><div class="input-group input-group-sm"><input class="form-control" data-cfg="${k}" value="${esc(String(O.config[k] ?? '').replace('.', ','))}"><span class="input-group-text">%</span></div></div>`;
  const desenhar = () => {
    const c = O.calculo, cfg = O.config, lic = O.licitacao;
    $('#corpo').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-2 mb-2"><a class="btn btn-sm btn-ghost" href="#orcamentos?tipo=produtos"><i class="bi bi-arrow-left"></i></a>
        <input class="form-control form-control-lg fw-semibold flex-grow-1" style="max-width:720px;border:none;background:transparent;color:var(--ink)" id="pTitulo" value="${esc(O.titulo)}">
        <span class="small text-muted" id="pStatus">Salvo</span>
        <a class="btn btn-sm btn-primary" href="/api/precos/${O.id}/pdf"><i class="bi bi-file-earmark-pdf"></i> Proposta de preços (PDF)</a>
        <a class="btn btn-sm btn-ghost" href="/api/precos/${O.id}/excel"><i class="bi bi-file-earmark-excel"></i> Excel</a>
        <button class="btn btn-sm btn-ghost" id="pLances" title="Cria a planilha do Assistente de lances com o preço mínimo e o alvo de cada item"><i class="bi bi-hammer"></i> Mandar para os lances</button>
        <button class="btn btn-sm btn-ghost text-danger" id="pExcluir" title="Excluir"><i class="bi bi-trash"></i></button></div>
      ${lic ? `<div class="small text-muted mb-3">${esc(lic.modalidade || '')} · ${esc(lic.orgao || '')} · ${esc(lic.municipio || '')}/${esc(lic.uf || '')}${lic.encerramentoPropostas ? ` · propostas até ${fmtData(lic.encerramentoPropostas)}` : ''}${lic.linkPncp ? ` · <a href="${esc(lic.linkPncp)}" target="_blank" rel="noopener">PNCP</a>` : ''}</div>` : ''}
      <details class="panel p-3 mb-3" id="pCfgBox" ${O.itens.some((i) => i.custo > 0) ? '' : 'open'}><summary class="fw-semibold" style="cursor:pointer;color:var(--ink)"><i class="bi bi-percent"></i> Impostos, despesas e margem da sua empresa
          <span class="small text-muted fw-normal ms-2" id="pResumoCfg"></span></summary>
        <div class="row g-2 mt-2">
          <div class="col-md-3"><label class="form-label small text-muted mb-1">Regime tributário</label><select class="form-select form-select-sm" data-cfg="regime">
            ${[['simples', 'Simples Nacional'], ['presumido', 'Lucro Presumido'], ['real', 'Lucro Real']].map(([k, t]) => `<option value="${k}" ${cfg.regime === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
          ${cfg.regime === 'simples' ? cfgCampo('simples', 'Alíquota efetiva do Simples', 'Veja no seu último DAS ou pergunte ao contador (comércio: em geral de 4% a 12%)')
            : `${cfgCampo('pis', 'PIS', 'Presumido 0,65% · Real 1,65% (com créditos)')}${cfgCampo('cofins', 'COFINS', 'Presumido 3% · Real 7,6% (com créditos)')}${cfgCampo('irpj', 'IRPJ', 'Presumido comércio: 1,2% da venda')}${cfgCampo('csll', 'CSLL', 'Presumido comércio: 1,08% da venda')}
               ${cfgCampo('icms', 'ICMS na venda', 'Alíquota do seu estado (ex.: 17% a 20%)')}${cfgCampo('iss', 'ISS (se for serviço)')}${cfgCampo('creditoIcms', 'Crédito de ICMS na compra', '% do custo que você recupera')}`}
          ${cfgCampo('difal', 'DIFAL (órgão de outro estado)', 'Diferença entre a alíquota interna do estado do órgão e a interestadual (ex.: 18% − 12% = 6%)')}
          ${cfgCampo('administrativas', 'Despesas administrativas', 'Aluguel, pessoal, contador… rateados nas vendas')}${cfgCampo('comissao', 'Comissão')}${cfgCampo('outras', 'Outras despesas', 'Garantia, seguros, embalagem…')}
          <div class="col-6 col-md-3"><label class="form-label small text-muted mb-1">O órgão paga em</label><div class="input-group input-group-sm"><input class="form-control" data-cfg="prazoDias" value="${esc(cfg.prazoDias)}"><span class="input-group-text">dias</span></div></div>
          ${cfgCampo('taxaMes', 'Custo do dinheiro (ao mês)', 'Juros do capital de giro ou o que o dinheiro renderia')}
          ${cfgCampo('margem', 'Margem de lucro desejada', 'Lucro líquido sobre o preço de venda')}
          <div class="col-6 col-md-3"><label class="form-label small text-muted mb-1">Frete</label><div class="input-group input-group-sm"><input class="form-control" data-cfg="frete" value="${esc(String(cfg.frete).replace('.', ','))}">
            <select class="form-select" style="max-width:110px" data-cfg="freteTipo"><option value="percentual" ${cfg.freteTipo === 'percentual' ? 'selected' : ''}>% do custo</option><option value="valor" ${cfg.freteTipo === 'valor' ? 'selected' : ''}>R$/unid.</option></select></div></div>
        </div>
        <div class="small text-muted mt-2">Os valores que você ajustar aqui viram o padrão dos próximos orçamentos de produtos. Preço = (custo + frete) ÷ [1 − (impostos + despesas + custo financeiro + margem)].</div></details>
      <div class="row g-2 mb-2" id="pCards"></div><div id="pAvisos"></div>
      <div class="d-flex flex-wrap gap-2 align-items-center mb-2"><button class="btn btn-sm btn-ghost" id="pNovoItem"><i class="bi bi-plus-lg"></i> Item</button>
        <button class="btn btn-sm btn-ghost" id="pColarBtn"><i class="bi bi-clipboard"></i> Colar do Excel</button>
        <span class="small text-muted">Preencha o <b>custo do fornecedor</b> de cada item; o resto é calculado. Margem, frete e IPI podem ser ajustados por item.</span></div>
      <div id="pColar" class="panel p-3 mb-2 d-none"><div class="small text-muted mb-1">Copie as colunas do Excel (descrição, unidade, quantidade, custo e, se tiver, valor de referência) e cole abaixo:</div>
        <textarea class="form-control form-control-sm" rows="5" id="pColarTxt"></textarea><button class="btn btn-sm btn-primary mt-2" id="pColarOk">Adicionar itens</button></div>
      <div class="panel table-responsive"><table class="table table-sm small align-middle mb-0 tabela-cartoes" id="pTabela"><thead><tr class="text-muted">
        <th class="ps-3 fw-medium">#</th><th class="fw-medium" style="min-width:220px">Descrição</th><th class="fw-medium">Marca</th><th class="fw-medium">Und</th><th class="fw-medium">Qtd</th>
        <th class="fw-medium">Custo unit.</th><th class="fw-medium">IPI %</th><th class="fw-medium">Frete unit.</th><th class="fw-medium">Margem %</th><th class="fw-medium">Referência</th>
        <th class="fw-medium text-end">Preço venda</th><th class="fw-medium text-end">Preço mínimo</th><th class="fw-medium">Na referência</th><th class="pe-3"></th></tr></thead><tbody></tbody></table></div>
      <div class="panel p-3 mt-3"><div class="fw-semibold small mb-2" style="color:var(--ink)">Dados da proposta (PDF)</div><div class="row g-2">
        <div class="col-md-2"><label class="form-label small text-muted mb-1">Validade (dias)</label><input class="form-control form-control-sm" data-prop="validade" value="${esc(O.proposta.validade || '60')}"></div>
        <div class="col-md-4"><label class="form-label small text-muted mb-1">Prazo de entrega</label><input class="form-control form-control-sm" data-prop="entrega" value="${esc(O.proposta.entrega || '')}" placeholder="ex.: até 15 dias após a ordem de fornecimento"></div>
        <div class="col-md-6"><label class="form-label small text-muted mb-1">Condições (opcional)</label><input class="form-control form-control-sm" data-prop="condicoes" value="${esc(O.proposta.condicoes || '')}"></div></div>
        <div class="small text-muted mt-1">Razão social, CNPJ, endereço e assinatura vêm de <a href="#conta">Minha conta → Dados da empresa</a>.</div></div>`;
    desenharLinhas(); desenharCalculo(); ligar();
  };
  const linha = (i, k) => `<tr data-i="${k}"><td class="ps-3 text-muted cel-num">${esc(i.numero)}</td>
      <td data-l="Descrição"><textarea class="form-control form-control-sm" rows="1" data-it="descricao" style="min-width:220px">${esc(i.descricao)}</textarea></td>
      <td data-l="Marca"><input class="form-control form-control-sm" data-it="marca" value="${esc(i.marca || '')}" style="width:90px"></td>
      <td data-l="Unidade"><input class="form-control form-control-sm" data-it="unidade" value="${esc(i.unidade || '')}" style="width:60px"></td>
      <td data-l="Qtd"><input class="form-control form-control-sm" data-it="quantidade" value="${esc(String(i.quantidade).replace('.', ','))}" style="width:70px"></td>
      <td data-l="Custo unit."><input class="form-control form-control-sm ${i.custo > 0 ? '' : 'border-warning'}" data-it="custo" value="${i.custo ? esc(String(i.custo).replace('.', ',')) : ''}" style="width:90px" placeholder="R$"></td>
      <td data-l="IPI %"><input class="form-control form-control-sm" data-it="ipi" value="${i.ipi ? esc(String(i.ipi).replace('.', ',')) : ''}" style="width:55px"></td>
      <td data-l="Frete unit."><input class="form-control form-control-sm" data-it="frete" value="${i.frete != null ? esc(String(i.frete).replace('.', ',')) : ''}" style="width:75px" data-auto-frete></td>
      <td data-l="Margem %"><input class="form-control form-control-sm" data-it="margem" value="${i.margem != null ? esc(String(i.margem).replace('.', ',')) : ''}" style="width:60px" placeholder="${esc(String(O.config.margem).replace('.', ','))}"></td>
      <td data-l="Referência"><input class="form-control form-control-sm" data-it="referencia" value="${i.referencia != null ? esc(String(i.referencia).replace('.', ',')) : ''}" style="width:90px"></td>
      <td class="text-end fw-semibold" data-l="Preço venda" data-calc="preco" style="color:var(--ink)"></td><td class="text-end" data-l="Preço mínimo" data-calc="minimo"></td><td data-l="Na referência" data-calc="ref"></td>
      <td class="pe-3 cel-del"><button class="btn btn-sm btn-ghost text-danger" data-del-item title="Remover"><i class="bi bi-x-lg"></i></button></td></tr>`;
  const desenharLinhas = () => { $('#pTabela tbody').innerHTML = O.itens.length ? O.itens.map(linha).join('') : `<tr><td colspan="14">${vazio('bi-box-seam', 'Nenhum item. Clique em "Item" ou "Colar do Excel".')}</td></tr>`; };
  const desenharCalculo = () => {
    const c = O.calculo, pc = c.percentuais;
    $('#pResumoCfg').textContent = `impostos ${fmtPct1(pc.impostos)} · despesas ${fmtPct1(pc.despesas)} · financeiro ${fmtPct1(pc.financeiro)} · margem ${fmtPct1(c.config.margem)}`;
    const card = (rot, valor, sub, cor = '') => `<div class="col-6 col-md"><div class="panel p-3 h-100"><div class="small text-muted">${rot}</div><div class="fs-5 fw-semibold" style="color:${cor || 'var(--ink)'}">${valor}</div><div class="small text-muted">${sub}</div></div></div>`;
    const t = c.totais;
    $('#pCards').innerHTML = `${card('Custo total', fmtR(t.custo), 'compra + frete')}${card('Preço de venda', fmtR(t.preco), `lucro de ${fmtR(t.lucro)}`)}
      ${card('Preço mínimo', fmtR(t.minimo), 'abaixo disso, prejuízo')}${card('Referência do edital', t.referencia ? fmtR(t.referencia) : '—', t.referencia ? 'valor estimado pelo órgão' : 'preencha a referência')}
      ${t.referencia ? card('Vendendo pela referência', fmtR(t.lucroNaReferencia), t.referencia ? `lucro (${fmtPct1((t.lucroNaReferencia / t.referencia) * 100)})` : '', t.lucroNaReferencia < 0 ? '#b91c1c' : '#15803d') : ''}`;
    $('#pAvisos').innerHTML = c.avisos.map((a) => `<div class="alert alert-${/PREJU|ABAIXO/i.test(a) ? 'danger' : 'warning'} py-2 small">${esc(a)}</div>`).join('');
    document.querySelectorAll('#pTabela tbody tr[data-i]').forEach((tr) => {
      const i = c.itens[Number(tr.dataset.i)]; if (!i) return;
      tr.querySelector('[data-calc="preco"]').innerHTML = i.preco != null ? `${fmtR(i.preco)}<div class="text-muted fw-normal" style="font-size:.72rem">total ${fmtR(i.total)}</div>` : '—';
      tr.querySelector('[data-calc="minimo"]').textContent = i.precoMinimo != null ? fmtR(i.precoMinimo) : '—';
      const s = SIT_PROD[i.situacao];
      tr.querySelector('[data-calc="ref"]').innerHTML = `<span class="badge text-bg-${s[1]}" title="${esc(s[0])}">${i.margemRef != null ? fmtPct1(i.margemRef) : s[0]}</span>`;
      const fr = tr.querySelector('[data-auto-frete]'); if (fr && fr.value === '') fr.placeholder = fmtR(i.freteUnit);
    });
  };
  const coletar = () => {
    const config = { ...O.config };
    document.querySelectorAll('[data-cfg]').forEach((el) => { config[el.dataset.cfg] = el.tagName === 'SELECT' ? el.value : numBRi(el.value) === '' ? 0 : numBRi(el.value); });
    const itens = [...document.querySelectorAll('#pTabela tbody tr[data-i]')].map((tr) => {
      const v = (k) => tr.querySelector(`[data-it="${k}"]`).value;
      const base = O.itens[Number(tr.dataset.i)] || {};
      return { ...base, descricao: v('descricao'), marca: v('marca'), unidade: v('unidade'), quantidade: numBRi(v('quantidade')) || 1, custo: numBRi(v('custo')) || 0,
        ipi: numBRi(v('ipi')) || 0, frete: numBRi(v('frete')), margem: numBRi(v('margem')), referencia: numBRi(v('referencia')) };
    });
    const proposta = {}; document.querySelectorAll('[data-prop]').forEach((el) => { proposta[el.dataset.prop] = el.value; });
    return { titulo: $('#pTitulo').value, config, itens, proposta };
  };
  const salvar = (redesenhar = false) => {
    clearTimeout(timer);
    $('#pStatus').textContent = 'Salvando…';
    timer = setTimeout(async () => {
      try {
        const regimeAntes = O.config.regime;
        O = await api(`/api/precos/${O.id}`, { method: 'PUT', body: coletar() });
        if (!viva()) return;
        $('#pStatus').textContent = 'Salvo';
        if (redesenhar || O.config.regime !== regimeAntes) { const aberto = $('#pCfgBox')?.open; desenhar(); if (aberto) $('#pCfgBox').open = true; } else desenharCalculo();
      } catch (e) { $('#pStatus').textContent = e.message; }
    }, 500);
  };
  const ligar = () => {
    $('#corpo').addEventListener('input', (e) => { if (e.target.matches('[data-cfg],[data-it],[data-prop],#pTitulo')) salvar(); });
    $('#corpo').addEventListener('change', (e) => { if (e.target.matches('select[data-cfg]')) salvar(e.target.dataset.cfg === 'regime'); });
    $('#pNovoItem').onclick = () => { O.itens = [...coletar().itens, { numero: O.itens.length + 1, descricao: 'Novo item', unidade: 'un', quantidade: 1, custo: 0 }]; O.calculo.itens.push({ situacao: 'sem_custo' }); desenharLinhas(); salvar(true); };
    $('#corpo').addEventListener('click', (e) => {
      const b = e.target.closest('[data-del-item]'); if (!b) return;
      const k = Number(b.closest('tr').dataset.i); const atual = coletar().itens; atual.splice(k, 1); O.itens = atual; desenharLinhas(); salvar(true);
    });
    $('#pColarBtn').onclick = () => $('#pColar').classList.toggle('d-none');
    $('#pColarOk').onclick = async () => {
      const novos = await api('/api/precos/ler-texto', { method: 'POST', body: { texto: $('#pColarTxt').value } });
      if (!novos.length) { alert('Não reconheci itens no texto colado.'); return; }
      const atual = coletar().itens.filter((i) => i.descricao !== 'Novo item');
      O.itens = [...atual, ...novos.map((n, k) => ({ ...n, numero: atual.length + k + 1 }))];
      desenharLinhas(); salvar(true);
    };
    $('#pLances').onclick = async () => {
      try { const p = await api(`/api/precos/${O.id}/lances`, { method: 'POST', body: {} }); location.hash = `lance?id=${p.id}`; } catch (e) { alert(e.message); }
    };
    $('#pExcluir').onclick = async () => { if (confirm('Excluir este orçamento de produtos?')) { await api(`/api/precos/${O.id}`, { method: 'DELETE' }); location.hash = 'orcamentos?tipo=produtos'; } };
  };
  desenhar();
}

/* ---------- Área de clientes ---------- */
const STATUS_CLI = { ativo: ['Ativo', 'success'], pausado: ['Pausado', 'warning'], encerrado: ['Encerrado', 'secondary'] };
const STATUS_TRAB = { orcado: ['Orçado', 'secondary'], andamento: ['Em andamento', 'primary'], entregue: ['Entregue (a receber)', 'warning'], pago: ['Pago', 'success'], cancelado: ['Cancelado', 'light'] };
const linkWhatsCliente = (tel) => { const t = celularWhats(tel); return t ? `https://wa.me/55${t}` : null; };
const formCliente = (c = {}) => `<form class="row g-2" data-form-cliente>
    <div class="col-md-6"><label class="form-label small text-muted mb-1">Nome da empresa *</label><input class="form-control form-control-sm" name="nome" required value="${esc(c.nome || '')}"></div>
    <div class="col-md-3"><label class="form-label small text-muted mb-1">CNPJ</label><input class="form-control form-control-sm" name="cnpj" value="${esc(c.cnpj ? fmtDoc(c.cnpj) : '')}" inputmode="numeric" placeholder="Digite para buscar na Receita"></div>
    <div class="col-12 small d-none" data-cnpj-info></div>
    <div class="col-md-3"><label class="form-label small text-muted mb-1">Status</label><select class="form-select form-select-sm" name="status">${Object.entries(STATUS_CLI).map(([k, [t]]) => `<option value="${k}" ${k === (c.status || 'ativo') ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    <div class="col-md-4"><label class="form-label small text-muted mb-1">Contato (nome)</label><input class="form-control form-control-sm" name="contatoNome" value="${esc(c.contatoNome || '')}"></div>
    <div class="col-md-4"><label class="form-label small text-muted mb-1">Telefone / WhatsApp</label><input class="form-control form-control-sm" name="telefone" value="${esc(c.telefone ? fmtTel(c.telefone) : '')}"></div>
    <div class="col-md-4"><label class="form-label small text-muted mb-1">E-mail</label><input class="form-control form-control-sm" type="email" name="email" value="${esc(c.email || '')}"></div>
    <div class="col-md-4"><label class="form-label small text-muted mb-1">Cidade</label><input class="form-control form-control-sm" name="cidade" value="${esc(c.cidade || '')}"></div>
    <div class="col-md-2"><label class="form-label small text-muted mb-1">UF</label><input class="form-control form-control-sm" name="uf" maxlength="2" value="${esc(c.uf || '')}"></div>
    <div class="col-md-2"><label class="form-label small text-muted mb-1">Plano</label><select class="form-select form-select-sm" name="plano"><option value="avulso" ${c.plano !== 'mensal' ? 'selected' : ''}>Avulso</option><option value="mensal" ${c.plano === 'mensal' ? 'selected' : ''}>Mensal</option></select></div>
    <div class="col-md-2"><label class="form-label small text-muted mb-1">Mensalidade (R$)</label><input class="form-control form-control-sm" name="mensalidade" value="${esc(c.mensalidade ? String(c.mensalidade).replace('.', ',') : '')}"></div>
    <div class="col-md-2"><label class="form-label small text-muted mb-1">Dia da cobrança</label><input class="form-control form-control-sm" type="number" min="1" max="28" name="diaCobranca" value="${esc(c.diaCobranca || '')}"></div>
    <div class="col-md-8"><label class="form-label small text-muted mb-1">O que o cliente vende (para achar licitações para ele — separe por vírgula)</label><input class="form-control form-control-sm" name="palavras" value="${esc(c.palavras || '')}" placeholder="ex.: pavimentação, reforma de escola, drenagem"></div>
    <div class="col-md-4"><label class="form-label small text-muted mb-1">Estados onde ele atende</label><input class="form-control form-control-sm" name="ufs" value="${esc(c.ufs || '')}" placeholder="ex.: SC RS (vazio = todos)"></div>
    <div class="col-12"><label class="form-label small text-muted mb-1">Anotações</label><textarea class="form-control form-control-sm" rows="2" name="notas">${esc(c.notas || '')}</textarea></div>
    <div class="col-12 d-flex align-items-center gap-2"><button class="btn btn-sm btn-primary">${c.id ? 'Salvar' : 'Cadastrar cliente'}</button><span class="small" data-msg-cliente></span></div></form>`;
const dadosForm = (f) => Object.fromEntries(new FormData(f));
/** Ao digitar um CNPJ de 14 números na ficha do cliente: busca na Receita, preenche o que está vazio e mostra os CNAEs (só sugestão, tudo editável) */
document.addEventListener('input', async (e) => {
  const inp = e.target; if (!inp?.matches?.('[data-form-cliente] [name=cnpj]')) return;
  const num = inp.value.replace(/\D/g, ''), form = inp.form, box = form.querySelector('[data-cnpj-info]');
  if (num.length !== 14) { box.classList.add('d-none'); return; }
  if (inp.dataset.busca === num) return; inp.dataset.busca = num;
  box.className = 'col-12 small text-muted'; box.textContent = 'Buscando o CNPJ na Receita…';
  try {
    const r = await api(`/api/clientes/cnpj/${num}`);
    if (inp.value.replace(/\D/g, '') !== num) return;
    if (r.naoEncontrado) { box.className = 'col-12 small text-warning'; box.textContent = 'CNPJ não encontrado na Receita. Preencha os dados à mão.'; return; }
    const poe = (nome, v) => { const el = form.elements[nome]; if (el && v && !el.value.trim()) el.value = v; };
    poe('nome', r.fantasia || r.razao); poe('email', r.email); poe('telefone', r.telefone ? fmtTel(r.telefone) : ''); poe('cidade', r.cidade ? r.cidade.toLowerCase().replace(/(^|\s)(\p{L})/gu, (x, a, b) => a + b.toUpperCase()) : ''); poe('uf', r.uf);
    poe('palavras', r.palavras.join(', ')); poe('ufs', r.uf);
    const lista = r.cnaes.map((x) => `<li><span class="text-muted">${esc(x.codigo)}</span> ${esc(x.descricao)}${x.principal ? ' <span class="badge text-bg-secondary">principal</span>' : ''}</li>`).join('');
    box.className = 'col-12 small'; box.innerHTML = `<div class="border rounded-3 p-2 bg-white"><b>${esc(r.razao)}</b>${r.situacao ? ` · ${esc(r.situacao)}` : ''}<div class="text-muted">Preenchi só o que estava vazio. Confira "O que o cliente vende": é uma sugestão pelos CNAEs e você pode editar.</div>${lista ? `<details class="mt-1"><summary>CNAEs da empresa (${r.cnaes.length})</summary><ul class="mb-0 ps-3">${lista}</ul></details>` : ''}</div>`;
  } catch (er) { box.className = 'col-12 small text-danger'; box.textContent = `${er.message}. Preencha os dados à mão.`; inp.dataset.busca = ''; }
});

/* ---------- Funil de vendas (CRM) ---------- */
const abasClientes = (ativa) => USUARIO?.admin ? `<div class="seg-tipo mb-3" role="group">
    <a class="${ativa === 'clientes' ? 'ativo' : ''}" href="#clientes"><i class="bi bi-people"></i> Clientes</a>
    <a class="${ativa === 'funil' ? 'ativo' : ''}" href="#funil"><i class="bi bi-funnel"></i> Funil de vendas <span class="badge" id="badgeFunil"></span></a></div>` : '';
const ETAPA_COR = { respondeu: 'info', conversando: 'primary', reuniao: 'warning', proposta: 'amber', fechado: 'success', perdido: 'secondary' };
const ETAPA_ICO = { respondeu: 'bi-reply', conversando: 'bi-chat-dots', reuniao: 'bi-calendar-event', proposta: 'bi-file-earmark-text', fechado: 'bi-trophy', perdido: 'bi-x-circle' };
const fmtQuando = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}${s.length > 10 ? ` às ${s.slice(11, 16)}` : ''}` : '');
const NOME_SIT = { atrasado: 'atrasado', hoje: 'hoje' };
// link do Google Agenda para a reunião (abre já preenchido; nada é enviado pelo sistema)
function linkAgenda(x) {
  if (!x.reuniaoEm) return '';
  const ini = x.reuniaoEm.length > 10 ? x.reuniaoEm : `${x.reuniaoEm}T09:00`;
  const d = new Date(`${ini}:00-03:00`), f = new Date(d.getTime() + 3600_000);
  const z = (t) => t.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', text: `Reunião — ${x.empresa}`, dates: `${z(d)}/${z(f)}`,
    details: [x.licitacao.modalidade && `${x.licitacao.modalidade} ${x.licitacao.numero} · ${x.licitacao.municipio}/${x.licitacao.uf}`, x.servico && `Oferta: ${x.servico}`, x.celular && `WhatsApp: ${fmtTel(x.celular)}`].filter(Boolean).join('\n'),
    location: x.reuniaoLocal || '' });
}

async function pgFunil(params) {
  view.innerHTML = `${cabecalho('Clientes', 'Do primeiro "oi" até fechar: acompanhe quem respondeu, as reuniões e as propostas.')}${abasClientes('funil')}<div id="corpo"></div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para ver o funil.'); return; }
  if (!USUARIO.admin) { $('#corpo').innerHTML = vazio('bi-funnel', 'O funil de vendas é da área de prospecção.'); return; }
  const etapa = params.etapa || 'ativos';
  const viva = paginaViva();
  $('#corpo').innerHTML = loading(200);
  let d;
  try { d = await api('/api/crm?' + new URLSearchParams({ etapa })); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  $('#badgeFunil').textContent = d.ativos || '';
  const abas = [['ativos', 'Em andamento', d.ativos], ...Object.entries(d.etapas).map(([k, t]) => [k, t, d.contagem[k]])];
  const opEtapas = (sel) => Object.entries(d.etapas).map(([k, t]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${t}</option>`).join('');
  $('#corpo').innerHTML = `
    <div class="row g-2 mb-3">
      ${[['Em andamento', d.ativos, 'empresas no funil'], ['Reuniões', d.contagem.reuniao, 'marcadas'], ['Em negociação', fmtR(d.emNegociacao), 'propostas enviadas'], ['Fechados', d.contagem.fechado, d.fechadoValor ? fmtR(d.fechadoValor) : 'viraram clientes']]
        .map(([r, v, s]) => `<div class="col-6 col-md-3"><div class="panel p-3 h-100"><div class="small text-muted">${r}</div><div class="fs-4 fw-semibold" style="color:var(--ink)">${v}</div><div class="small text-muted">${s}</div></div></div>`).join('')}
    </div>
    ${d.agenda.length ? `<div class="panel p-3 mb-3 agenda-hoje"><div class="fw-semibold mb-2" style="color:var(--ink)"><i class="bi bi-calendar-check"></i> Para hoje</div>
      ${d.agenda.map((a) => `<a class="agenda-item" href="#funil?etapa=ativos&abrir=${a.leadId}"><i class="bi ${a.tipo === 'reuniao' ? 'bi-calendar-event' : 'bi-arrow-right-circle'}"></i>
        <span class="flex-grow-1"><b>${esc(a.empresa)}</b> · ${esc(a.texto)}</span><span class="small ${a.situacao === 'atrasado' ? 'text-danger fw-semibold' : 'text-muted'}">${a.situacao === 'atrasado' ? `atrasado (${fmtQuando(a.quando)})` : a.quando.length > 10 ? a.quando.slice(11, 16) : 'hoje'}</span></a>`).join('')}</div>`
      : d.ativos ? `<div class="small text-muted mb-3"><i class="bi bi-check2-circle"></i> Nada atrasado nem marcado para hoje.${d.semPasso ? ` ${d.semPasso} empresa(s) estão sem próximo passo: defina um para não esquecer.` : ''}</div>` : ''}
    <div class="abas-rolam mb-3">${abas.map(([k, t, n]) => `<a class="${k === etapa ? 'ativo' : ''}" href="#funil?etapa=${k}">${t} <span>${n || 0}</span></a>`).join('')}</div>
    <div id="listaFunil">${d.itens.length ? d.itens.map((x) => cartaoFunil(x, opEtapas)).join('') : vazio('bi-funnel', etapa === 'ativos'
      ? 'Ninguém no funil ainda. Quando uma empresa responder (pelo e-mail, sozinho, ou marcando "Respondeu" na Prospecção), ela aparece aqui.'
      : 'Nenhuma empresa nesta etapa.')}</div>`;
  ligarFunil(params);
}

function cartaoFunil(x, opEtapas) {
  const l = x.licitacao, cel = celularWhats(x.celular);
  const passo = x.proximoEm || x.proximoPasso
    ? `<div class="small mt-2 ${x.passo === 'atrasado' ? 'text-danger fw-semibold' : x.passo === 'hoje' ? 'fw-semibold' : ''}" style="${x.passo ? '' : 'color:var(--ink-2)'}"><i class="bi bi-arrow-right-circle"></i> Próximo passo: ${esc(x.proximoPasso || 'retornar o contato')}${x.proximoEm ? ` · ${fmtQuando(x.proximoEm)}` : ''}${x.passo === 'atrasado' ? ' (atrasado)' : x.passo === 'hoje' ? ' (hoje)' : ''}</div>`
    : ['fechado', 'perdido'].includes(x.etapa) ? '' : '<div class="small mt-2 text-muted"><i class="bi bi-exclamation-circle"></i> Sem próximo passo — defina abaixo para não esquecer.</div>';
  return `<div class="panel p-3 mb-2 cartao-funil etapa-${x.etapa}" data-lead="${x.leadId}">
    <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
      <span class="badge text-bg-${ETAPA_COR[x.etapa] === 'amber' ? 'warning' : ETAPA_COR[x.etapa]}"><i class="bi ${ETAPA_ICO[x.etapa]}"></i> ${esc(x.etapaNome)}</span>
      ${x.servico ? `<span class="chip">${esc(x.servico)}</span>` : ''}
      ${x.valor != null ? `<span class="chip chip-amber">${fmtR(x.valor)}</span>` : ''}
      <select class="form-select form-select-sm ms-auto" style="width:auto" data-campo="etapa" aria-label="Etapa">${opEtapas(x.etapa)}</select>
    </div>
    <div class="fw-semibold" style="color:var(--ink)">${esc(x.empresa)}</div>
    <div class="small" style="color:var(--ink-2)">${esc([l.modalidade, l.numero].filter(Boolean).join(' ') || 'Licitação')} · ${esc(l.orgao)}${l.municipio ? ` · ${esc(l.municipio)}/${esc(l.uf)}` : ''}</div>
    ${x.motivo ? `<div class="small text-muted">Perdeu por: ${esc(x.motivo.slice(0, 160))}</div>` : ''}
    ${x.ultimaResposta?.trecho ? `<div class="small mt-1 resposta-trecho">“${esc(x.ultimaResposta.trecho.slice(0, 220))}”</div>` : ''}
    ${x.reuniaoEm ? `<div class="small mt-2 ${x.reuniao === 'hoje' ? 'fw-semibold' : ''}" style="color:var(--ink)"><i class="bi bi-calendar-event"></i> Reunião: ${fmtQuando(x.reuniaoEm)}${x.reuniaoLocal ? ` · ${esc(x.reuniaoLocal)}` : ''}${x.reuniao === 'hoje' ? ' (hoje)' : ''}</div>` : ''}
    ${passo}
    ${x.etapa === 'perdido' && x.motivoPerda ? `<div class="small mt-1 text-muted">Motivo: ${esc(x.motivoPerda)}</div>` : ''}
    ${x.ultimaNota ? `<div class="small mt-1 text-muted"><i class="bi bi-sticky"></i> ${esc(x.ultimaNota.texto.slice(0, 160))}</div>` : ''}
    <div class="d-flex flex-wrap gap-2 mt-2">
      ${cel ? `<a class="btn btn-sm btn-success" href="https://wa.me/55${cel}" target="_blank" rel="noopener"><i class="bi bi-whatsapp"></i> ${fmtTel(cel)}</a>` : x.telefone ? `<a class="btn btn-sm btn-ghost" href="tel:${esc(x.telefone)}"><i class="bi bi-telephone"></i> ${fmtTel(x.telefone)}</a>` : ''}
      ${x.email ? `<a class="btn btn-sm btn-ghost" href="mailto:${esc(x.email)}"><i class="bi bi-envelope"></i> E-mail</a>` : ''}
      ${!['fechado', 'perdido'].includes(x.etapa) ? `<button class="btn btn-sm btn-outline-success" data-rapido="fechado"><i class="bi bi-trophy"></i> Fechou</button><button class="btn btn-sm btn-ghost" data-rapido="perdido"><i class="bi bi-x-circle"></i> Perdeu</button>` : ''}
      ${x.tipo === 'importacao' ? `<a class="btn btn-sm btn-ghost" href="#importacao?q=${x.cnpj}&todas=1" title="Ver o comparativo e o estudo na Importação"><i class="bi bi-airplane"></i> Importação</a>`
        : `<a class="btn btn-sm btn-ghost" href="#prospeccao?tipo=${x.tipo}&lead=${x.leadId}" title="Ver o cartão completo na Prospecção"><i class="bi bi-box-arrow-in-right"></i> Licitação</a>`}
    </div>
    <details class="mt-2" data-detalhe><summary class="small fw-semibold" style="cursor:pointer;color:var(--brand)">Agendar, anotar e histórico</summary>
      <form class="row g-2 mt-1" data-form-funil>
        <div class="col-12 col-md-7"><label class="small text-muted">Próximo passo</label><input class="form-control form-control-sm" name="proximoPasso" value="${esc(x.proximoPasso)}" placeholder="Ex.: ligar para confirmar, mandar proposta, cobrar documentos"></div>
        <div class="col-12 col-md-5"><label class="small text-muted">Quando</label><input class="form-control form-control-sm" type="datetime-local" name="proximoEm" value="${esc(x.proximoEm.length === 10 ? x.proximoEm + 'T09:00' : x.proximoEm)}"></div>
        <div class="col-12 col-md-5"><label class="small text-muted">Reunião</label><input class="form-control form-control-sm" type="datetime-local" name="reuniaoEm" value="${esc(x.reuniaoEm.length === 10 ? x.reuniaoEm + 'T09:00' : x.reuniaoEm)}"></div>
        <div class="col-12 col-md-7"><label class="small text-muted">Onde (endereço, Meet, WhatsApp…)</label><input class="form-control form-control-sm" name="reuniaoLocal" value="${esc(x.reuniaoLocal)}"></div>
        <div class="col-6 col-md-5"><label class="small text-muted">Valor da proposta (R$)</label><input class="form-control form-control-sm" name="valor" inputmode="decimal" value="${x.valor != null ? String(x.valor).replace('.', ',') : ''}" placeholder="0,00"></div>
        ${x.etapa === 'perdido' ? `<div class="col-6 col-md-7"><label class="small text-muted">Motivo da perda</label><input class="form-control form-control-sm" name="motivoPerda" value="${esc(x.motivoPerda)}"></div>` : ''}
        <div class="col-12 d-flex flex-wrap gap-2"><button class="btn btn-sm btn-primary"><i class="bi bi-check2"></i> Salvar</button>
          ${x.reuniaoEm ? `<a class="btn btn-sm btn-ghost" href="${esc(linkAgenda(x))}" target="_blank" rel="noopener"><i class="bi bi-calendar-plus"></i> Pôr no Google Agenda</a>` : ''}</div>
      </form>
      <form class="d-flex gap-2 mt-3" data-form-nota><input class="form-control form-control-sm" name="texto" placeholder="Anotação (o que conversaram, o que ficou combinado…)"><button class="btn btn-sm btn-outline-primary text-nowrap"><i class="bi bi-plus"></i> Anotar</button></form>
      <div class="historico mt-2" data-historico></div>
    </details>
  </div>`;
}

const ICO_HIST = { nota: 'bi-sticky', etapa: 'bi-signpost', envio: 'bi-send', resposta: 'bi-reply' };
function desenharHistorico(box, lista, leadId) {
  box.innerHTML = lista.length ? lista.map((h) => `<div class="hist-item"><i class="bi ${ICO_HIST[h.tipo] || 'bi-dot'}"></i>
      <div class="flex-grow-1"><div class="small" style="color:var(--ink)">${esc(h.texto)}</div><div class="small text-muted">${fmtData(String(h.em).replace(' ', 'T') + 'Z')}</div></div>
      ${h.tipo === 'nota' && h.id ? `<button class="btn btn-sm btn-link text-muted p-0" data-apagar-nota="${h.id}" title="Apagar"><i class="bi bi-trash"></i></button>` : ''}</div>`).join('')
    : '<div class="small text-muted">Sem histórico ainda.</div>';
  box.querySelectorAll('[data-apagar-nota]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Apagar esta anotação?')) return;
    desenharHistorico(box, await api(`/api/crm/${leadId}/nota/${b.dataset.apagarNota}`, { method: 'DELETE' }), leadId);
  }));
}

function ligarFunil(params) {
  const recarregar = () => router();
  const salvar = async (id, body, msg) => {
    const r = await api(`/api/crm/${id}`, { method: 'PUT', body });
    if (r.clienteId) toast('Fechou! A ficha do cliente foi criada na aba Clientes.');
    else if (msg) toast(msg);
    return r;
  };
  document.querySelectorAll('#listaFunil [data-lead]').forEach((card) => {
    const id = card.dataset.lead;
    card.querySelector('[data-campo="etapa"]').addEventListener('change', async (e) => {
      const etapa = e.target.value, body = { etapa };
      if (etapa === 'perdido') { const m = prompt('Por que não fechou? (opcional)'); if (m === null) { recarregar(); return; } body.motivoPerda = m; }
      try { await salvar(id, body, 'Etapa atualizada'); recarregar(); } catch (err) { toast(err.message); }
    });
    card.querySelectorAll('[data-rapido]').forEach((b) => b.addEventListener('click', async () => {
      const body = { etapa: b.dataset.rapido };
      if (body.etapa === 'perdido') { const m = prompt('Por que não fechou? (opcional)'); if (m === null) return; body.motivoPerda = m; }
      if (body.etapa === 'fechado') { const v = prompt('Valor fechado (R$), opcional:', card.querySelector('[name=valor]').value); if (v === null) return; if (v.trim()) body.valor = v; }
      try { await salvar(id, body); if (body.etapa !== 'fechado') toast('Marcado como perdido'); recarregar(); } catch (err) { toast(err.message); }
    }));
    card.querySelector('[data-form-funil]').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await salvar(id, Object.fromEntries(new FormData(e.target)), 'Salvo'); recarregar(); } catch (err) { toast(err.message); }
    });
    const det = card.querySelector('[data-detalhe]'), hist = card.querySelector('[data-historico]');
    const carregarHist = async () => { hist.innerHTML = loading(40); try { desenharHistorico(hist, await api(`/api/crm/${id}/historico`), id); } catch (err) { hist.innerHTML = erro(err.message); } };
    det.addEventListener('toggle', () => { if (det.open && !hist.dataset.ok) { hist.dataset.ok = '1'; carregarHist(); } });
    card.querySelector('[data-form-nota]').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { desenharHistorico(hist, await api(`/api/crm/${id}/nota`, { method: 'POST', body: { texto: e.target.texto.value } }), id); hist.dataset.ok = '1'; e.target.reset(); toast('Anotado'); }
      catch (err) { toast(err.message); }
    });
    if (String(params.abrir) === id) { det.open = true; setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); }
  });
}

async function pgClientes(params) {
  view.innerHTML = `${cabecalho('Clientes', 'As empresas que contrataram você: mensalidades, trabalhos, documentos dos clientes e licitações para levar a eles.')}${abasClientes('clientes')}<div id="corpo"></div>`;
  if (USUARIO?.admin) api('/api/crm').then((f) => { const b = $('#badgeFunil'); if (b) b.textContent = f.ativos || ''; }).catch(() => {});
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para ver seus clientes.'); return; }
  const filtro = ['ativo', 'pausado', 'encerrado'].includes(params.status) ? params.status : params.status === 'todos' ? 'todos' : 'ativo';
  const viva = paginaViva();
  $('#corpo').innerHTML = loading(160);
  const d = await api('/api/clientes');
  if (!viva()) return;
  const p = d.painel;
  const card = (rot, valor, sub) => `<div class="col-6 col-md"><div class="panel p-3 h-100"><div class="small text-muted">${rot}</div><div class="fs-4 fw-semibold" style="color:var(--ink)">${valor}</div><div class="small text-muted">${sub}</div></div></div>`;
  const lista = d.clientes.filter((c) => filtro === 'todos' || c.status === filtro);
  $('#corpo').innerHTML = `<div class="row g-2 mb-3">
      ${card('Clientes ativos', p.ativos, `${d.clientes.length} no total`)}
      ${card('Mensalidades', fmtR(p.mensalidades), 'receita recorrente por mês')}
      ${card('A receber', fmtR(p.aReceber), 'trabalhos entregues e não pagos')}
      ${card('Cobranças', p.cobrancasSemana, 'nos próximos 7 dias')}
      ${card('Documentos', p.docsVencendo, 'vencidos ou vencendo (15 dias)')}</div>
    <details class="panel p-3 mb-3" ${d.clientes.length ? '' : 'open'}><summary class="fw-semibold" style="cursor:pointer;color:var(--ink)"><i class="bi bi-person-plus"></i> Novo cliente</summary><div class="mt-3">${formCliente()}</div>
      <div class="small text-muted mt-2">Dica: na Prospecção, ao mudar o status de uma empresa para "Cliente", a ficha é criada sozinha com os dados dela.</div></details>
    <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
      <ul class="nav nav-pills p-1 rounded-3 d-inline-flex flex-wrap" style="background:#fff;border:1px solid var(--line)">
        ${[['ativo', 'Ativos'], ['pausado', 'Pausados'], ['encerrado', 'Encerrados'], ['todos', 'Todos']].map(([k, t]) => `<li class="nav-item"><a class="nav-link ${k === filtro ? 'active' : ''}" href="#clientes?status=${k}">${t} <span class="badge text-bg-light">${k === 'todos' ? d.clientes.length : d.clientes.filter((c) => c.status === k).length}</span></a></li>`).join('')}
      </ul><input class="form-control form-control-sm" style="max-width:240px" id="qCli" placeholder="Filtrar por nome ou cidade…"></div>
    <div id="listaCli">${lista.length ? lista.map((c) => `<a class="panel p-3 mb-2 d-block text-decoration-none" href="#cliente?id=${c.id}" data-nome="${esc((c.nome + ' ' + (c.cidade || '')).toLowerCase())}">
        <div class="d-flex flex-wrap align-items-center gap-3">
          <div class="flex-grow-1" style="min-width:220px"><div class="fw-semibold" style="color:var(--ink)">${esc(c.nome)} <span class="badge text-bg-${STATUS_CLI[c.status][1]}">${STATUS_CLI[c.status][0]}</span></div>
            <div class="small text-muted">${[c.cnpj && fmtDoc(c.cnpj), c.cidade && `${esc(c.cidade)}${c.uf ? `/${esc(c.uf)}` : ''}`, c.contatoNome && esc(c.contatoNome)].filter(Boolean).join(' · ')}</div></div>
          <div class="small text-end" style="min-width:170px">${c.plano === 'mensal' ? `<b style="color:var(--ink)">${fmtR(c.mensalidade)}/mês</b>${c.proximaCobranca ? `<div class="text-muted">cobrar em ${fmtDia(c.proximaCobranca)}</div>` : ''}` : '<span class="text-muted">avulso</span>'}</div>
          <div class="small d-flex flex-wrap gap-1" style="min-width:160px">
            ${c.aReceber ? `<span class="chip chip-amber">a receber ${fmtR(c.aReceber)}</span>` : ''}
            ${c.emAndamento ? `<span class="chip">${c.emAndamento} trabalho(s) aberto(s)</span>` : ''}
            ${c.docsVencidos ? `<span class="badge text-bg-danger">${c.docsVencidos} doc. vencido(s)</span>` : ''}${c.docsVencendo ? `<span class="badge text-bg-warning">${c.docsVencendo} vencendo</span>` : ''}</div>
        </div></a>`).join('') : vazio('bi-people', d.clientes.length ? 'Nenhum cliente neste filtro.' : 'Nenhum cliente ainda. Cadastre acima ou marque uma empresa como "Cliente" na Prospecção.')}</div>`;
  $('#qCli').addEventListener('input', (e) => { const q = e.target.value.toLowerCase(); document.querySelectorAll('#listaCli [data-nome]').forEach((el) => { el.style.display = el.dataset.nome.includes(q) ? '' : 'none'; }); });
  document.querySelector('[data-form-cliente]').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const c = await api('/api/clientes', { method: 'POST', body: dadosForm(e.target) }); location.hash = `cliente?id=${c.id}`; }
    catch (err) { e.target.querySelector('[data-msg-cliente]').innerHTML = `<span class="text-danger">${esc(err.message)}</span>`; }
  });
}

const painelRadarCliente = (c) => `<div class="panel p-3 mb-3" id="radarBox"><div class="fw-semibold mb-1"><i class="bi bi-broadcast"></i> Radar de licitações para este cliente</div>
  <div class="small text-muted mb-2">Monta o aviso só com as licitações abertas do que ${esc(c.nome)} vende (palavras e estados da aba Dados; sem locação/aluguel, a menos que ele venda isso). Confira e <b>edite o texto</b> antes de enviar.${c.palavras ? '' : ' <b>Preencha em Dados o que ele vende</b> para o radar achar as licitações.'}</div>
  <div class="d-flex flex-wrap gap-2 mb-2"><div class="input-group input-group-sm" style="max-width:340px"><span class="input-group-text"><i class="bi bi-whatsapp"></i></span><input class="form-control" inputmode="tel" id="radarTel" placeholder="WhatsApp (DDD + número)" value="${esc(celularWhats(c.telefone) || radarTelSalvo())}"></div>
    <button class="btn btn-sm btn-primary" id="radarMontar"><i class="bi bi-magic"></i> Montar mensagem</button></div>
  <textarea class="form-control form-control-sm d-none mb-2" rows="20" id="radarTexto"></textarea>
  <div class="d-flex flex-wrap gap-2 d-none" id="radarAcoes">
    <button class="btn btn-sm btn-success" id="radarZap"><i class="bi bi-whatsapp"></i> Enviar no WhatsApp</button>
    <button class="btn btn-sm btn-primary" id="radarMail"><i class="bi bi-envelope"></i> Enviar por e-mail${c.email ? ` (${esc(c.email)})` : ''}</button>
    <button class="btn btn-sm btn-ghost" id="radarCopiar"><i class="bi bi-clipboard"></i> Copiar</button></div>
  <hr class="my-3"><div id="radarAutoBox" class="small text-muted">Carregando o envio automático…</div></div>`;
const gmailLink = (para, assunto, corpo) => `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(para || '')}&su=${encodeURIComponent(assunto)}&body=${encodeURIComponent(String(corpo).replace(/\*/g, ''))}`;
/** Radares prontos (fila): abre o WhatsApp com o texto, e marca como enviado para não repetir na semana seguinte */
function radarFilaHtml(lista) {
  return lista.map((f) => `<div class="border rounded-3 p-2 mb-2 bg-white" data-fila="${f.id}" data-tel="${esc(f.telefone || '')}"><div class="small"><b>${esc(f.cliente || '')}</b> · ${f.total} licitações novas <span class="text-muted">· pronto desde ${new Date(f.criado.replace(' ', 'T') + 'Z').toLocaleDateString('pt-BR')}</span></div>
    <textarea class="form-control form-control-sm my-1" rows="5" data-fila-texto>${esc(f.texto)}</textarea>
    <div class="d-flex flex-wrap gap-2"><button class="btn btn-sm btn-success" data-fila-zap><i class="bi bi-whatsapp"></i> Abrir no WhatsApp e marcar enviado</button><button class="btn btn-sm btn-ghost" data-fila-feito>Já enviei</button><button class="btn btn-sm btn-ghost text-danger" data-fila-descartar>Descartar</button></div></div>`).join('');
}
function radarFilaLigar(el, lista, aoMudar) {
  el.onclick = async (e) => {
    const card = e.target.closest('[data-fila]'); if (!card) return;
    const id = card.dataset.fila, tel = radarNumero(card.dataset.tel);
    try {
      if (e.target.closest('[data-fila-zap]')) { if (!tel) { toast('Cliente sem WhatsApp válido na ficha'); return; } abrirWhats(linkWhats(tel, card.querySelector('[data-fila-texto]').value, modoWhats()), modoWhats()); await api(`/api/radar/fila/${id}/feito`, { method: 'POST', body: {} }); }
      else if (e.target.closest('[data-fila-feito]')) await api(`/api/radar/fila/${id}/feito`, { method: 'POST', body: {} });
      else if (e.target.closest('[data-fila-descartar]')) { if (!confirm('Descartar este radar? As licitações voltam a entrar no próximo.')) return; await api(`/api/radar/fila/${id}/feito`, { method: 'POST', body: { descartar: true } }); }
      else return;
      aoMudar();
    } catch (er) { toast(er.message); }
  };
}
const ligarRadarCliente = (c) => {
  const box = $('#radarBox'); if (!box) return;
  let info = { email: c.email || '', assunto: `Radar de licitações para ${c.nome}` };
  const texto = () => $('#radarTexto').value;
  const montar = async () => {
    const b = $('#radarMontar'); b.disabled = true;
    try { const r = await api(`/api/clientes/${c.id}/radar`); if (!r.ok) { toast(r.motivo || 'Não deu para montar o radar'); return; } $('#radarTexto').value = r.texto; $('#radarTexto').classList.remove('d-none'); $('#radarAcoes').classList.remove('d-none'); toast(`${r.total} licitações no radar. Confira o texto e envie.`); }
    catch (er) { toast(er.message); } finally { b.disabled = false; }
  };
  $('#radarMontar').onclick = montar;
  $('#radarZap').onclick = () => { const num = radarNumero($('#radarTel').value); if (!num) { toast('Digite o WhatsApp com DDD (10 ou 11 números)'); return; } try { localStorage.setItem('radarTesteTel', num); } catch { /* sem armazenamento */ } abrirWhats(linkWhats(num, texto(), modoWhats()), modoWhats()); };
  $('#radarCopiar').onclick = async () => { await navigator.clipboard.writeText(texto()); toast('Radar copiado'); };
  $('#radarMail').onclick = async (ev) => {
    const bt = ev.currentTarget; bt.disabled = true;
    try { await api(`/api/clientes/${c.id}/radar/email`, { method: 'POST', body: { texto: texto(), assunto: info.assunto } }); toast(`E-mail enviado para ${info.email}`); }
    catch (er) { window.open(gmailLink(info.email, info.assunto, texto()), '_blank'); toast(`Não saiu pelo servidor (${er.message}). Abri o Gmail com o texto pronto: é só enviar.`); }
    finally { bt.disabled = false; }
  };
  const auto = async () => {
    const st = await api(`/api/clientes/${c.id}/radar-auto`).catch(() => null), el = $('#radarAutoBox'); if (!st || !el) return;
    const dias = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
    const zap = st.canal !== 'email', mail = st.canal !== 'whatsapp';
    el.innerHTML = `<div class="d-flex flex-wrap align-items-center gap-2"><div class="form-check form-switch mb-0"><input class="form-check-input" type="checkbox" id="radarAuto" ${st.ativo ? 'checked' : ''}><label class="form-check-label fw-semibold text-body" for="radarAuto">Enviar automaticamente toda semana</label></div>
        <select class="form-select form-select-sm" style="width:auto" id="radarDia">${dias.map((d, i) => `<option value="${i}" ${i === st.dia ? 'selected' : ''}>${d}</option>`).join('')}</select>
        <select class="form-select form-select-sm" style="width:auto" id="radarCanal">${[['whatsapp', 'por WhatsApp'], ['email', 'por e-mail'], ['ambos', 'WhatsApp e e-mail']].map(([k, t]) => `<option value="${k}" ${k === st.canal ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <ul class="mt-2 mb-2 ps-3">
        <li>Vai só o que é <b>novo</b> desde o último envio${st.ultimo ? ` (último: ${new Date(`${st.ultimo}T12:00:00`).toLocaleDateString('pt-BR')})` : ''}. Sem novidade, não manda nada.</li>
        ${zap ? `<li>WhatsApp: ${st.whatsappAutomatico ? '<span class="text-success">API oficial ligada — sai sozinho.</span>' : 'sem a API oficial do WhatsApp o sistema <b>deixa o radar pronto</b> aqui e em <a href="#alertas">Alertas</a> e te avisa; você toca em enviar (1 toque).'}${st.temTelefone ? '' : ' <span class="text-danger">Falta o telefone do cliente.</span>'}</li>` : ''}
        ${mail ? `<li>E-mail: ${st.temEmail ? (st.emailAutomatico ? '<span class="text-success">sai sozinho.</span>' : '<span class="text-warning">o envio de e-mail do servidor não está configurado — o radar fica pronto na fila.</span>') : '<span class="text-danger">falta o e-mail do cliente (aba Dados).</span>'}</li>` : ''}
      </ul>
      ${st.fila.length ? `<div class="fw-semibold text-body mb-1">Pronto para enviar</div><div id="radarFila">${radarFilaHtml(st.fila.map((f) => ({ ...f, cliente: c.nome })))}</div>` : ''}`;
    const salvar = async () => { try { await api(`/api/clientes/${c.id}/radar-auto`, { method: 'PUT', body: { ativo: $('#radarAuto').checked, dia: Number($('#radarDia').value), canal: $('#radarCanal').value } }); toast('Envio automático salvo'); auto(); } catch (er) { toast(er.message); } };
    for (const id of ['radarAuto', 'radarDia', 'radarCanal']) $(`#${id}`).onchange = salvar;
    if (st.fila.length) radarFilaLigar($('#radarFila'), st.fila, auto);
  };
  auto();
};
async function pgCliente(params) {
  view.innerHTML = `<div id="corpo">${loading(200)}</div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para ver seus clientes.'); return; }
  const viva = paginaViva();
  let c, tipos;
  try { [c, tipos] = await Promise.all([api(`/api/clientes/${Number(params.id)}`), api('/api/clientes')]); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  let aba = ['trabalhos', 'documentos', 'licitacoes', 'historico', 'dados'].includes(params.aba) ? params.aba : 'trabalhos';
  const wpp = linkWhatsCliente(c.telefone);
  const desenhar = () => {
    $('#corpo').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-2 mb-2"><a class="btn btn-sm btn-ghost" href="#clientes"><i class="bi bi-arrow-left"></i></a>
        <h1 class="page-title mb-0 flex-grow-1">${esc(c.nome)} <span class="badge text-bg-${STATUS_CLI[c.status][1]} align-middle" style="font-size:.8rem">${STATUS_CLI[c.status][0]}</span></h1>
        ${wpp ? `<a class="btn btn-sm btn-success" href="${wpp}" target="_blank" rel="noopener"><i class="bi bi-whatsapp"></i> WhatsApp</a>` : ''}
        ${c.email ? `<a class="btn btn-sm btn-ghost" href="mailto:${esc(c.email)}"><i class="bi bi-envelope"></i> E-mail</a>` : ''}
        ${c.telefone ? `<a class="btn btn-sm btn-ghost" href="tel:+55${esc(String(c.telefone).replace(/\D/g, ''))}"><i class="bi bi-telephone"></i> Ligar</a>` : ''}</div>
      <div class="small text-muted mb-3">${[c.cnpj && `CNPJ ${fmtDoc(c.cnpj)}`, c.contatoNome && esc(c.contatoNome), c.telefone && fmtTel(c.telefone), c.email && esc(c.email), c.cidade && `${esc(c.cidade)}${c.uf ? `/${esc(c.uf)}` : ''}`].filter(Boolean).join(' · ')}
        ${c.plano === 'mensal' ? ` · <b>${fmtR(c.mensalidade)}/mês</b>${c.proximaCobranca ? `, próxima cobrança ${fmtDia(c.proximaCobranca)}` : ''}` : ''}</div>
      ${c.origem ? `<div class="panel p-2 px-3 mb-3 small"><i class="bi bi-send"></i> Veio da Prospecção: ${c.origem.tipo === 'vencedor' ? 'venceu' : `foi ${esc(c.origem.tipo)} em`} ${esc(c.origem.licitacao.modalidade || 'licitação')} de ${esc(c.origem.licitacao.municipio || '')}/${esc(c.origem.licitacao.uf || '')}${c.origem.motivo ? ` — motivo: ${esc(c.origem.motivo.slice(0, 160))}` : ''}${c.origem.licitacao.linkPncp ? ` · <a href="${esc(c.origem.licitacao.linkPncp)}" target="_blank" rel="noopener">PNCP</a>` : ''}</div>` : ''}
      <ul class="nav nav-pills mb-3 p-1 rounded-3 d-inline-flex flex-wrap" style="background:#fff;border:1px solid var(--line)" id="abasCli">
        ${[['trabalhos', 'bi-briefcase', `Trabalhos (${c.trabalhos.length})`], ['documentos', 'bi-folder2', `Documentos (${c.documentos.length})${c.docsVencidos + c.docsVencendo ? ' ⚠️' : ''}`], ['licitacoes', 'bi-calendar-event', `Licitações (${c.licitacoes.length} na agenda)`], ['historico', 'bi-clock-history', 'Histórico'], ['dados', 'bi-pencil', 'Dados']]
          .map(([k, i, t]) => `<li class="nav-item"><button class="nav-link ${k === aba ? 'active' : ''}" data-aba="${k}"><i class="bi ${i}"></i> ${t}</button></li>`).join('')}
      </ul><div id="abaCli"></div>`;
    $('#abasCli').addEventListener('click', (e) => { const b = e.target.closest('[data-aba]'); if (b) { aba = b.dataset.aba; desenhar(); } });
    desenharAba();
  };
  const atualizar = (novo) => { c = novo; desenhar(); };
  const desenharAba = () => {
    const el = $('#abaCli');
    if (aba === 'dados') {
      el.innerHTML = `<div class="panel p-3">${formCliente(c)}</div><div class="mt-3"><button class="btn btn-sm btn-ghost text-danger" id="excluirCli"><i class="bi bi-trash"></i> Excluir cliente</button></div>`;
      el.querySelector('[data-form-cliente]').addEventListener('submit', async (e) => {
        e.preventDefault();
        try { atualizar(await api(`/api/clientes/${c.id}`, { method: 'PUT', body: dadosForm(e.target) })); } catch (err) { e.target.querySelector('[data-msg-cliente]').innerHTML = `<span class="text-danger">${esc(err.message)}</span>`; }
      });
      $('#excluirCli').onclick = async () => { if (confirm(`Excluir ${c.nome}, com trabalhos, documentos e histórico? Não dá para desfazer.`)) { await api(`/api/clientes/${c.id}`, { method: 'DELETE' }); location.hash = 'clientes'; } };
    }
    if (aba === 'trabalhos') {
      const tt = tipos.tiposTrabalho;
      el.innerHTML = `${painelRadarCliente(c)}
        <form class="panel p-3 mb-3 row g-2 align-items-end" id="fTrab">
          <div class="col-md-3"><label class="form-label small text-muted mb-1">Serviço</label><select class="form-select form-select-sm" name="tipo">${Object.entries(tt).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></div>
          <div class="col-md-4"><label class="form-label small text-muted mb-1">Descrição</label><input class="form-control form-control-sm" name="descricao" placeholder="ex.: Concorrência 10/2026 de Tapiraí"></div>
          <div class="col-md-2"><label class="form-label small text-muted mb-1">Valor (R$)</label><input class="form-control form-control-sm" name="valor"></div>
          <div class="col-md-2"><label class="form-label small text-muted mb-1">Prazo</label><input class="form-control form-control-sm" type="date" name="prazo"></div>
          <div class="col-md-1 d-grid"><button class="btn btn-sm btn-primary">Adicionar</button></div></form>
        ${c.trabalhos.length ? `<div class="panel table-responsive"><table class="table table-sm small align-middle mb-0"><thead><tr class="text-muted"><th class="fw-medium ps-3">Serviço</th><th class="fw-medium">Valor</th><th class="fw-medium">Prazo</th><th class="fw-medium">Situação</th><th class="fw-medium pe-3"></th></tr></thead><tbody>
          ${c.trabalhos.map((x) => `<tr data-trab="${x.id}"><td class="ps-3"><b>${esc(x.tipoNome)}</b><div class="text-muted">${esc(x.descricao || '')}${x.orcamentoId ? ` · <a href="#orcamento?id=${x.orcamentoId}">orçamento</a>` : ''}</div></td>
            <td class="text-nowrap">${fmtR(x.valor)}</td><td class="text-nowrap">${fmtDia(x.prazo)}</td>
            <td><select class="form-select form-select-sm" style="width:auto" data-status-trab>${Object.entries(STATUS_TRAB).map(([k, [t]]) => `<option value="${k}" ${k === x.status ? 'selected' : ''}>${t}</option>`).join('')}</select>
              <div class="text-muted" style="font-size:.75rem">${x.pagoEm ? `pago em ${fmtDia(x.pagoEm)}` : x.entregueEm ? `entregue em ${fmtDia(x.entregueEm)}` : ''}</div></td>
            <td class="pe-3 text-end"><button class="btn btn-sm btn-ghost text-danger" data-del-trab title="Excluir"><i class="bi bi-trash"></i></button></td></tr>`).join('')}</tbody></table></div>
          <div class="small text-muted mt-2">Recebido: <b>${fmtR(c.recebido)}</b> · A receber: <b>${fmtR(c.aReceber)}</b></div>` : vazio('bi-briefcase', 'Nenhum trabalho ainda. Adicione o primeiro acima.')}`;
      ligarRadarCliente(c);
      $('#fTrab').addEventListener('submit', async (e) => { e.preventDefault(); atualizar(await api(`/api/clientes/${c.id}/trabalhos`, { method: 'POST', body: dadosForm(e.target) })); });
      el.addEventListener('change', async (e) => {
        const s = e.target.closest('[data-status-trab]'); if (!s) return;
        const x = c.trabalhos.find((t) => String(t.id) === s.closest('[data-trab]').dataset.trab);
        atualizar(await api(`/api/clientes/${c.id}/trabalhos/${x.id}`, { method: 'PUT', body: { ...x, status: s.value } }));
      });
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-del-trab]'); if (!b || !confirm('Excluir este trabalho?')) return;
        atualizar(await api(`/api/clientes/${c.id}/trabalhos/${b.closest('[data-trab]').dataset.trab}`, { method: 'DELETE' }));
      });
    }
    if (aba === 'documentos') {
      const td = tipos.tiposDocumento;
      const corDoc = { vencido: 'danger', vencendo: 'warning', em_dia: 'success', sem_validade: 'light' };
      el.innerHTML = `<div class="row g-3 mb-3">
          <div class="col-lg-7"><div class="panel p-3 h-100">
            <div class="fw-semibold mb-1"><i class="bi bi-magic"></i> Subir vários de uma vez: o sistema lê e organiza</div>
            <div class="small text-muted mb-2">Escolha os arquivos, uma pasta inteira ou um ZIP. Cada PDF é lido: o sistema descobre o tipo (CND federal, estadual, municipal, FGTS, CNDT, falência, balanço, contrato social, atestado…), a validade escrita no documento e confere se o CNPJ é do cliente.</div>
            <div class="d-flex flex-wrap gap-2"><label class="btn btn-sm btn-primary mb-0"><i class="bi bi-files"></i> Escolher arquivos<input type="file" multiple hidden id="docAuto"></label>
              <label class="btn btn-sm btn-ghost mb-0"><i class="bi bi-folder2-open"></i> Escolher pasta<input type="file" multiple webkitdirectory hidden id="docPasta"></label>
              ${c.documentos.some((x) => x.temArquivo) ? `<a class="btn btn-sm btn-ghost ms-auto" href="/api/clientes/${c.id}/documentos.zip" download><i class="bi bi-file-earmark-zip"></i> Baixar todos (ZIP)</a>` : ''}</div>
            <div id="docAutoRes" class="small mt-2"></div></div></div>
          <div class="col-lg-5"><div class="panel p-3 h-100">
            <div class="fw-semibold mb-1"><i class="bi bi-file-earmark-text"></i> Declarações prontas pelo edital</div>
            <div class="small text-muted mb-2">Suba o edital em PDF: o sistema vê quais declarações ele pede e monta todas em Word, com os dados do cliente e da licitação. O que faltar (CPF, cargo) sai em amarelo.</div>
            <label class="btn btn-sm btn-primary mb-0"><i class="bi bi-upload"></i> Subir o edital (PDF)<input type="file" accept="application/pdf,.pdf" hidden id="declEdital"></label>
            <div id="declRes" class="small mt-2"></div></div></div></div>
        <form class="panel p-3 mb-3 row g-2 align-items-end" id="fDocCli">
          <div class="col-md-3"><label class="form-label small text-muted mb-1">Documento</label><select class="form-select form-select-sm" name="tipo">${Object.entries(td).map(([k, t]) => `<option value="${k}" data-dias="${t.dias || ''}">${esc(t.nome)}</option>`).join('')}</select></div>
          <div class="col-md-3"><label class="form-label small text-muted mb-1">Descrição</label><input class="form-control form-control-sm" name="descricao"></div>
          <div class="col-md-2"><label class="form-label small text-muted mb-1">Validade</label><input class="form-control form-control-sm" type="date" name="validade"></div>
          <div class="col-md-3"><label class="form-label small text-muted mb-1">Arquivo (opcional)</label><input class="form-control form-control-sm" type="file" name="arquivo"></div>
          <div class="col-md-1 d-grid"><button class="btn btn-sm btn-primary">Salvar</button></div>
          <div class="col-12 small text-muted">Guarde as certidões e os atestados do cliente com a validade: o resumo diário avisa antes de vencer, e você renova antes da próxima licitação dele.</div></form>
        ${c.documentos.length ? `<div class="panel">${c.documentos.map((x, i) => `<div class="d-flex flex-wrap align-items-center gap-2 p-3 ${i ? 'border-top' : ''}" data-doc="${x.id}">
            <div class="flex-grow-1" data-titulo><b>${esc(x.tipoNome)}</b> ${x.descricao ? `<span class="text-muted small">· ${esc(x.descricao)}</span>` : ''}
              <button class="btn btn-sm btn-link p-0 ms-1 align-baseline" data-editar-doc title="Editar o tipo e a descrição"><i class="bi bi-pencil"></i></button>
              ${x.temArquivo ? `<div class="small"><a href="/api/clientes/${c.id}/documentos/${x.id}/arquivo?ver=1" target="_blank" rel="noopener"><i class="bi bi-paperclip"></i> ${esc(x.nomeOriginal || 'arquivo')}</a></div>` : ''}</div>
            ${x.temArquivo && (x.zip || x.tipo === 'outro') ? `<button class="btn btn-sm btn-primary" data-organizar title="Lê o arquivo e organiza (ZIP vira um documento para cada arquivo)"><i class="bi bi-magic"></i> Ler e organizar</button>` : ''}
            <input class="form-control form-control-sm" style="width:auto" type="date" value="${esc(x.validade || '')}" data-validade>
            <span class="badge text-bg-${corDoc[x.status]}">${x.status === 'vencido' ? `vencido há ${-x.dias} dia(s)` : x.status === 'vencendo' ? `vence em ${x.dias} dia(s)` : x.status === 'em_dia' ? 'em dia' : 'sem validade'}</span>
            <button class="btn btn-sm btn-ghost text-danger" data-del-doc title="Excluir"><i class="bi bi-trash"></i></button></div>`).join('')}</div>` : vazio('bi-folder2', 'Nenhum documento do cliente ainda.')}`;
      const mostrarLidos = (lidos) => lidos.map((x) => x.erro ? `<div class="text-danger"><i class="bi bi-x-circle"></i> ${esc(x.nome)}: ${esc(x.erro)}</div>`
        : `<div><i class="bi bi-check-circle text-success"></i> ${esc(x.nome)} → <b>${esc(x.tipoNome)}</b>${x.validade ? ` · válido até ${x.validade.split("-").reverse().join("/")}${x.estimada ? ' (estimado pela emissão)' : ''}` : x.tipo === 'outro' ? ' · <span class="text-warning">não reconheci o tipo: confira</span>' : ''}${x.semTexto ? ' · <span class="text-muted">PDF de imagem (lido pelo nome)</span>' : ''}${x.outraEmpresa ? ' · <span class="text-danger">o CNPJ do documento não é deste cliente!</span>' : ''}</div>`).join('');
      const subirVarios = async (arqs) => {
        const lista = [...arqs].filter((a) => !/(^|\/)\./.test(a.webkitRelativePath || a.name) && a.size > 0);
        if (!lista.length) return;
        const res = $('#docAutoRes'); const lidos = []; let ultimo = null;
        for (const [i, a] of lista.entries()) {
          res.innerHTML = `<span class="spinner-border spinner-border-sm"></span> Lendo ${i + 1} de ${lista.length}: ${esc(a.name)}…` + mostrarLidos(lidos);
          if (a.size > 60 * 1024 * 1024) { lidos.push({ nome: a.name, erro: 'maior que 60 MB' }); continue; }
          try {
            const r = await fetch(`/api/clientes/${c.id}/documentos/auto?nome=${encodeURIComponent(a.name)}`, { method: 'POST', headers: { 'Content-Type': a.type || 'application/octet-stream', 'X-Radar-Upload': '1' }, body: a });
            const d = await r.json(); if (!r.ok) throw new Error(d.erro || `Erro ${r.status}`);
            lidos.push(...d.lidos); ultimo = d.cliente;
          } catch (e) { lidos.push({ nome: a.name, erro: e.message }); }
        }
        if (ultimo) { atualizar(ultimo); setTimeout(() => { const r2 = $('#docAutoRes'); if (r2) r2.innerHTML = `<div class="fw-semibold">${lidos.filter((x) => !x.erro).length} documento(s) organizados:</div>` + mostrarLidos(lidos); }, 50); }
        else res.innerHTML = mostrarLidos(lidos);
      };
      $('#docAuto').addEventListener('change', (e) => subirVarios(e.target.files));
      $('#docPasta').addEventListener('change', (e) => subirVarios(e.target.files));
      $('#declEdital').addEventListener('change', async (e) => {
        const a = e.target.files[0]; if (!a) return; const res = $('#declRes');
        res.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Lendo o edital e montando as declarações…';
        try {
          const r = await fetch(`/api/clientes/${c.id}/declaracoes`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Radar-Upload': '1' }, body: a });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || `Erro ${r.status}`);
          const info = JSON.parse(decodeURIComponent(r.headers.get('X-Declaracoes') || '%7B%7D'));
          const nome = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || 'declaracoes.docx';
          const url = URL.createObjectURL(await r.blob()); const l = document.createElement('a'); l.href = url; l.download = nome; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
          res.innerHTML = `<div class="text-success fw-semibold"><i class="bi bi-download"></i> ${info.nomes?.length || 0} declarações baixadas em Word</div>
            <div class="text-muted">${info.semTexto ? 'O PDF parece digitalizado (sem texto): montei o pacote padrão da Lei 14.133. ' : info.lidoDoEdital ? 'Conforme o que o edital pede, mais as obrigatórias da Lei 14.133. ' : 'Pacote padrão da Lei 14.133. '}Se o edital tiver modelo próprio (anexo), confira o texto com o do anexo.</div>
            <ul class="mb-0 ps-3">${(info.nomes || []).map((n) => `<li>${esc(n.toLowerCase().replace(/^declaração de /, ''))}</li>`).join('')}</ul>`;
        } catch (err) { res.innerHTML = `<span class="text-danger">${esc(err.message)}</span>`; }
        e.target.value = '';
      });
      const f = $('#fDocCli');
      f.tipo.addEventListener('change', () => { const dias = Number(f.tipo.selectedOptions[0].dataset.dias); if (dias && !f.validade.value) f.validade.value = new Date(Date.now() + dias * 86400_000).toISOString().slice(0, 10); });
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const arq = f.arquivo.files[0];
        if (arq && arq.size > 15 * 1024 * 1024) { alert('Arquivo maior que 15 MB'); return; }
        const qs = new URLSearchParams({ tipo: f.tipo.value, descricao: f.descricao.value, validade: f.validade.value, nome: arq?.name || '' });
        const r = await fetch(`/api/clientes/${c.id}/documentos?${qs}`, { method: 'POST', headers: { 'Content-Type': arq?.type || 'application/octet-stream', 'X-Radar-Upload': '1' }, body: arq || new Blob([]) });
        const d = await r.json();
        if (!r.ok) { alert(d.erro || 'Não foi possível salvar'); return; }
        atualizar(d);
      });
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('[data-ed-desc]')) { e.preventDefault(); e.target.closest('[data-doc]').querySelector('[data-ed-salvar]').click(); } });
      el.addEventListener('change', async (e) => {
        const v = e.target.closest('[data-validade]'); if (!v) return;
        atualizar(await api(`/api/clientes/${c.id}/documentos/${v.closest('[data-doc]').dataset.doc}`, { method: 'PUT', body: { validade: v.value } }));
      });
      el.addEventListener('click', async (e) => {
        const ed = e.target.closest('[data-editar-doc]');
        if (ed) {
          const linha = ed.closest('[data-doc]'), x = c.documentos.find((d) => String(d.id) === linha.dataset.doc);
          linha.querySelector('[data-titulo]').innerHTML = `<div class="d-flex flex-wrap gap-2 align-items-center">
            <select class="form-select form-select-sm" style="width:auto" data-ed-tipo>${Object.entries(td).map(([k, t]) => `<option value="${k}" ${k === x.tipo ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select>
            <input class="form-control form-control-sm" style="max-width:320px" data-ed-desc maxlength="200" value="${esc(x.descricao || '')}" placeholder="Descrição">
            <button class="btn btn-sm btn-primary" data-ed-salvar>Salvar</button><button class="btn btn-sm btn-ghost" data-ed-cancelar>Cancelar</button></div>
            ${x.temArquivo ? `<div class="small mt-1"><a href="/api/clientes/${c.id}/documentos/${x.id}/arquivo?ver=1" target="_blank" rel="noopener"><i class="bi bi-paperclip"></i> ${esc(x.nomeOriginal || 'arquivo')}</a></div>` : ''}`;
          linha.querySelector('[data-ed-desc]').focus();
          return;
        }
        if (e.target.closest('[data-ed-cancelar]')) return atualizar(c);
        if (e.target.closest('[data-ed-salvar]')) {
          const linha = e.target.closest('[data-doc]');
          return atualizar(await api(`/api/clientes/${c.id}/documentos/${linha.dataset.doc}`, { method: 'PUT', body: { tipo: linha.querySelector('[data-ed-tipo]').value, descricao: linha.querySelector('[data-ed-desc]').value } }));
        }
        const og = e.target.closest('[data-organizar]');
        if (og) {
          og.disabled = true; og.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Lendo…';
          try { const d = await api(`/api/clientes/${c.id}/documentos/${og.closest('[data-doc]').dataset.doc}/organizar`, { method: 'POST', body: {} }); atualizar(d.cliente); setTimeout(() => { const r2 = $('#docAutoRes'); if (r2) r2.innerHTML = `<div class="fw-semibold">${d.lidos.filter((x) => !x.erro).length} documento(s) organizados:</div>` + mostrarLidos(d.lidos); }, 50); }
          catch (err) { toast(err.message); og.disabled = false; og.innerHTML = '<i class="bi bi-magic"></i> Ler e organizar'; }
          return;
        }
        const b = e.target.closest('[data-del-doc]'); if (!b || !confirm('Excluir este documento?')) return;
        atualizar(await api(`/api/clientes/${c.id}/documentos/${b.closest('[data-doc]').dataset.doc}`, { method: 'DELETE' }));
      });
    }
    if (aba === 'licitacoes') {
      const o = c.oportunidades;
      const naAgenda = new Set(c.licitacoes.map((x) => x.licitacaoId));
      const agendaHtml = `<h2 class="section-title mt-0">Na agenda do cliente <a href="#agenda?cliente=${c.id}">Ver no calendário</a></h2>
        ${c.licitacoes.length ? `<div class="panel mb-4">${c.licitacoes.map((x, i) => `<div class="p-3 ${i ? 'border-top' : ''}" data-cli-lic="${x.id}">
          <div class="d-flex flex-wrap gap-2 align-items-center"><span class="chip ${x.encerramento && x.encerramento < new Date().toISOString() ? '' : 'chip-amber'}"><i class="bi bi-calendar-event"></i> ${x.encerramento ? fmtData(x.encerramento) : 'sem data'}</span>
            <a class="fw-semibold flex-grow-1" href="#licitacao?id=${encodeURIComponent(x.licitacaoId)}">${esc(x.objeto.slice(0, 140))}</a>
            ${x.portal?.exato ? `<a class="btn btn-sm btn-success" href="${esc(x.portal.url)}" target="_blank" rel="noopener" title="Abrir a disputa no ${esc(x.portal.nome)}"><i class="bi bi-hammer"></i> Disputa · ${esc(x.portal.nome)}</a>`
              : `<button class="btn btn-sm btn-success" data-lic-portal title="${x.portal ? `Portal: ${esc(x.portal.nome)}` : 'Descobrir o portal da disputa'}"><i class="bi bi-hammer"></i> Disputa${x.portal ? ` · ${esc(x.portal.nome)}` : ''}</button>`}
            <button class="btn btn-sm btn-ghost" data-lic-zip title="Baixar o edital e todos os anexos publicados no PNCP (ZIP)"><i class="bi bi-file-earmark-zip"></i> Edital e anexos</button>
            <button class="btn btn-sm btn-ghost" data-lic-link title="${x.linkDisputa ? 'Trocar o link da disputa' : 'Colar o link da disputa'}"><i class="bi bi-link-45deg"></i></button>
            <select class="form-select form-select-sm" style="width:auto" data-lic-status>${Object.entries(c.statusLicitacao).map(([k, t]) => `<option value="${k}" ${k === x.status ? 'selected' : ''}>${t}</option>`).join('')}</select>
            <button class="btn btn-sm btn-ghost text-danger" data-lic-del title="Tirar da agenda"><i class="bi bi-x-lg"></i></button></div>
          <div class="small text-muted">${esc(x.orgao)} · ${esc(x.municipio)}/${esc(x.uf)}${x.valor ? ` · ${fmtR(x.valor)}` : ''}${x.linkPncp ? ` · <a href="${esc(x.linkPncp)}" target="_blank" rel="noopener">PNCP</a>` : ''}</div></div>`).join('')}</div>`
          : '<div class="small text-muted mb-4">Nenhuma licitação na agenda ainda. Use "+ Agenda" abaixo, ou o botão "Pôr na agenda do cliente" nos detalhes de qualquer licitação.</div>'}
        ${painelRadarCliente(c)}
        <h2 class="section-title">Licitações abertas para ele</h2>`;
      ligarRadarCliente(c);
      el.onclick = async (e) => {
        const add = e.target.closest('[data-add-lic]');
        if (add) { add.disabled = true; try { c.licitacoes = await api(`/api/clientes/${c.id}/licitacoes`, { method: 'POST', body: { licitacaoId: add.dataset.addLic } }); toast('Adicionada à agenda do cliente'); desenhar(); } catch (er) { toast(er.message); add.disabled = false; } return; }
        const linhaLic = e.target.closest('[data-cli-lic]'), lic = linhaLic && c.licitacoes.find((y) => String(y.id) === linhaLic.dataset.cliLic);
        const pedirLink = async (aviso = '') => {
          const l = prompt(`${aviso}Cole o link da licitação no portal da disputa (fica salvo para esta licitação):`, lic.linkDisputa || lic.portal?.url || '');
          if (l === null) return;
          try { c.licitacoes = await api(`/api/clientes/${c.id}/licitacoes/${lic.id}`, { method: 'PUT', body: { linkDisputa: l } }); toast(l.trim() ? 'Link da disputa salvo' : 'Link removido'); desenhar(); } catch (er) { toast(er.message); }
        };
        if (e.target.closest('[data-lic-link]')) return pedirLink();
        const bz = e.target.closest('[data-lic-zip]');
        if (bz) {
          const antes = bz.innerHTML; bz.disabled = true; bz.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Baixando do PNCP…';
          try {
            const r = await fetch(`/api/clientes/${c.id}/licitacoes/${lic.id}/arquivos.zip`);
            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || `Erro ${r.status}`);
            const nome = decodeURIComponent((/filename\*=UTF-8''([^;]+)/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || 'edital.zip');
            const url = URL.createObjectURL(await r.blob()); const l = document.createElement('a'); l.href = url; l.download = nome; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 8000);
            toast('Edital e anexos baixados');
          } catch (er) { toast(er.message); } finally { bz.disabled = false; bz.innerHTML = antes; }
          return;
        }
        const bp = e.target.closest('[data-lic-portal]');
        if (bp) {
          const janela = window.open('about:blank', '_blank');
          bp.disabled = true;
          try {
            const { portal } = await api(`/api/clientes/${c.id}/licitacoes/${lic.id}/portal`);
            if (portal?.url) {
              if (janela) janela.location.href = portal.url; else window.open(portal.url, '_blank');
              if (!portal.exato) toast(`O PNCP não traz o link direto: abri a página do ${portal.nome}. Procure pelo nº da licitação lá, ou cole o link com o botão 🔗.`);
              c.licitacoes = await api(`/api/clientes/${c.id}/licitacoes`); desenhar();
            } else { janela?.close(); await pedirLink(portal?.nome ? `Portal: ${portal.nome}, mas sem endereço conhecido. ` : 'O PNCP não informa onde é a disputa desta licitação. '); }
          } catch (er) { janela?.close(); toast(er.message); } finally { bp.disabled = false; }
          return;
        }
        const del = e.target.closest('[data-lic-del]');
        if (del && confirm('Tirar esta licitação da agenda do cliente?')) { c.licitacoes = await api(`/api/clientes/${c.id}/licitacoes/${del.closest('[data-cli-lic]').dataset.cliLic}`, { method: 'DELETE' }); desenhar(); }
      };
      el.onchange = async (e) => {
        const st = e.target.closest('[data-lic-status]'); if (!st) return;
        c.licitacoes = await api(`/api/clientes/${c.id}/licitacoes/${st.closest('[data-cli-lic]').dataset.cliLic}`, { method: 'PUT', body: { status: st.value } }); toast('Situação atualizada');
      };
      el.innerHTML = agendaHtml + (!o.palavras.length ? `<div class="panel p-3">${vazio('bi-search', 'Diga o que o cliente vende (aba <b>Dados</b>, campo "O que o cliente vende") e os estados onde ele atende: aqui aparecem as licitações abertas para você levar a ele.')}</div>`
        : `<div class="small text-muted mb-2">Licitações abertas com ${o.palavras.map((x) => `"${esc(x)}"`).join(', ')}${c.ufs ? ` em ${esc(c.ufs)}` : ''}, as que encerram primeiro no topo.</div>
          ${o.itens.length ? `<div class="panel">${o.itens.map((l, i) => `<div class="p-3 ${i ? 'border-top' : ''}">
            <div class="d-flex flex-wrap gap-2 align-items-center"><a class="fw-semibold flex-grow-1" href="#licitacao?id=${encodeURIComponent(l.id)}">${esc(l.titulo || '')}</a><span class="small text-nowrap">${l.encerramentoPropostas ? `até <b>${fmtData(l.encerramentoPropostas)}</b>` : ''}</span>
              ${naAgenda.has(l.id) ? '<span class="chip chip-green"><i class="bi bi-check2"></i> na agenda</span>' : `<button class="btn btn-sm btn-outline-primary" data-add-lic="${esc(l.id)}"><i class="bi bi-calendar-plus"></i> Agenda</button>`}</div>
            <div class="small">${esc(String(l.objeto || '').slice(0, 220))}</div>
            <div class="small text-muted">${esc(l.orgao || '')} · ${esc(l.municipio || '')}/${esc(l.uf || '')} · ${fmtR(l.valor)} · <span class="chip">${esc(l.palavra)}</span>${l.linkPncp ? ` · <a href="${esc(l.linkPncp)}" target="_blank" rel="noopener">PNCP</a>` : ''}</div></div>`).join('')}</div>`
            : vazio('bi-search', 'Nenhuma licitação aberta com essas palavras agora. Tente palavras mais simples.')}`);
      ligarRadarCliente(c); // a lista refaz a tela: religa os botões do radar
    }
    if (aba === 'historico') {
      const icone = { nota: 'bi-chat-left-text', sistema: 'bi-gear', trabalho: 'bi-briefcase', envio: 'bi-send', resposta: 'bi-reply' };
      el.innerHTML = `<form class="panel p-3 mb-3 d-flex gap-2" id="fNota"><textarea class="form-control form-control-sm" rows="2" name="texto" placeholder="Anotar uma conversa, um combinado, um retorno…"></textarea><button class="btn btn-sm btn-primary align-self-end">Anotar</button></form>
        ${c.historico.length ? `<div class="panel">${c.historico.map((h, i) => `<div class="d-flex gap-2 p-3 small ${i ? 'border-top' : ''}"><i class="bi ${icone[h.tipo] || 'bi-dot'} text-muted"></i>
          <div class="flex-grow-1" style="white-space:pre-line">${esc(h.texto)}</div><span class="text-muted text-nowrap">${fmtData(String(h.data).includes('T') ? h.data : `${String(h.data).replace(' ', 'T')}Z`)}</span></div>`).join('')}</div>` : vazio('bi-clock-history', 'Sem histórico ainda.')}`;
      $('#fNota').addEventListener('submit', async (e) => { e.preventDefault(); atualizar(await api(`/api/clientes/${c.id}/notas`, { method: 'POST', body: { texto: e.target.texto.value } })); });
    }
  };
  desenhar();
}

/* ---------- Página de apresentação ---------- */
function pgInicio() {
  const recursos = [
    ['bi-search', 'brand', 'Todas as licitações do Brasil', 'Busca no PNCP, a fonte oficial: objeto, itens, órgão, cidade, valor e prazo, atualizado a cada 3 horas.'],
    ['bi-bell', 'amber', 'Alertas por e-mail e WhatsApp', 'Cadastre o que sua empresa vende e receba só as licitações novas que combinam com você.'],
    ['bi-graph-up', 'blue', 'Análise de mercado', 'Veja quem compra, quem vence e quanto o governo pagou: média, mediana e desconto sobre o estimado.'],
    ['bi-calculator', 'brand', 'Assistente de lances', 'Calcule seu preço mínimo e saiba na hora da disputa se ainda dá para cobrir o lance.'],
    ['bi-folder2', 'red', 'Documentos em dia', 'Guarde suas certidões e seja avisado antes de vencerem. Nunca mais perca uma licitação por CND vencida.'],
    ['bi-geo-alt', 'blue', 'Perto de você', 'Encontre oportunidades nos municípios ao seu redor, onde a logística é mais barata.'],
  ];
  view.innerHTML = `
    <section class="hero">
      <span class="chip chip-brand mb-3"><i class="bi bi-broadcast"></i> Dados oficiais do PNCP</span>
      <h1>Encontre licitações certas para sua empresa e <span style="color:var(--brand)">venda mais para o governo</span></h1>
      <p class="lead">Busca, alertas, análise de preços e assistente de lances em um só lugar. Comece grátis, sem cartão.</p>
      <div class="d-flex flex-wrap gap-2 justify-content-center">
        <a class="btn btn-primary btn-lg px-4" href="#entrar?aba=cadastro">Criar conta grátis</a>
        <a class="btn btn-ghost btn-lg px-4" href="#painel">Ver licitações abertas</a>
      </div>
      <div class="hero-nums" id="heroNums"></div>
    </section>

    <h2 class="section-title justify-content-center">Tudo o que você precisa para licitar</h2>
    <div class="row g-3">${recursos.map(([i, tom, t, d]) => `<div class="col-md-6 col-xl-4"><div class="panel p-4 h-100">
      <span class="ico tone-${tom} rounded-3 d-inline-grid mb-3" style="width:44px;height:44px;place-items:center;font-size:1.2rem"><i class="bi ${i}"></i></span>
      <div class="fw-semibold mb-1" style="color:var(--ink)">${t}</div><div class="text-muted small">${d}</div></div></div>`).join('')}</div>

    <h2 class="section-title justify-content-center mt-5">Como funciona</h2>
    <div class="row g-3 text-center">${[
      ['1', 'Crie sua conta', 'Leva menos de 1 minuto. O plano Grátis não tem prazo.'],
      ['2', 'Diga o que você vende', 'Crie alertas com palavras-chave, estados e faixa de valor.'],
      ['3', 'Receba e dispute', 'Abra o edital, calcule seu preço mínimo e participe no portal do órgão.'],
    ].map(([n, t, d]) => `<div class="col-md-4"><div class="passo">${n}</div><div class="fw-semibold mt-2" style="color:var(--ink)">${t}</div><div class="text-muted small">${d}</div></div>`).join('')}</div>

    <h2 class="section-title justify-content-center mt-5">Perguntas frequentes</h2>
    <div class="accordion faq" id="faq">${[
      ['De onde vêm as licitações?', 'Do Portal Nacional de Contratações Públicas (PNCP), onde todos os órgãos públicos são obrigados a publicar suas contratações pela Lei 14.133/2021.'],
      ['O sistema dá lances por mim?', 'Não. Os lances são dados por você no portal da licitação (Compras.gov.br, BLL, Licitanet e outros). O assistente calcula seu preço mínimo e avisa se um lance ainda cobre seus custos.'],
      ['Preciso pagar para usar?', 'Não. O plano Grátis inclui busca completa, favoritos, análise de mercado e até 2 alertas. O Pro libera mais alertas, WhatsApp e mais documentos.'],
      ['Meus documentos ficam seguros?', 'Só você acessa os arquivos da sua conta. Você pode excluir documentos ou a conta inteira a qualquer momento. Veja a Política de Privacidade.'],
    ].map(([q, a], i) => `<div class="accordion-item"><h3 class="accordion-header"><button class="accordion-button collapsed" type="button" data-bs-toggle="collapse" data-bs-target="#faq${i}">${q}</button></h3>
      <div id="faq${i}" class="accordion-collapse collapse" data-bs-parent="#faq"><div class="accordion-body text-muted">${a}</div></div></div>`).join('')}</div>

    <div class="cta-final"><div class="fw-semibold fs-5" style="color:var(--ink)">Pronto para encontrar sua próxima venda?</div>
      <a class="btn btn-primary btn-lg px-4 mt-3" href="#entrar?aba=cadastro">Começar grátis</a></div>
    ${rodapeLegal()}`;
  const viva = paginaViva();
  api('/api/estatisticas').then((s) => {
    if (!viva()) return;
    $('#heroNums').innerHTML = [[fmtNum(s.abertas), 'licitações abertas agora'], [fmtNum(s.publicadasHoje), 'publicadas hoje'], ['27', 'estados monitorados']]
      .map(([n, l]) => `<div><div class="n">${n}</div><div class="l">${l}</div></div>`).join('');
  }).catch(() => {});
}

const rodapeLegal = () => `<footer class="rodape"><span>© ${new Date().getFullYear()} ${esc(META.empresa?.nome || 'Radar Licitações')}</span>
  <a href="#termos">Termos de Uso</a><a href="#privacidade">Privacidade</a>${META.contato ? `<a href="mailto:${esc(META.contato)}">Contato</a>` : ''}</footer>`;

/* ---------- Termos de Uso e Política de Privacidade ---------- */
function controlador() {
  const e = META.empresa || {};
  return `<b>${esc(e.nome || 'Radar Licitações')}</b>${e.cnpj ? `, inscrita no CNPJ ${esc(e.cnpj)}` : ''}${e.cidade ? `, com sede em ${esc(e.cidade)}` : ''}`;
}
const dataVersao = () => fmtDia(META.versaoTermos || '');

function pgTermos() {
  view.innerHTML = `<article class="legal">${cabecalho('Termos de Uso', `Versão de ${dataVersao()}`)}
    <p>Estes Termos regulam o uso do Radar Licitações, serviço oferecido por ${controlador()} ("nós"). Ao criar uma conta, você declara que leu e concorda com estes Termos e com a <a href="#privacidade">Política de Privacidade</a>.</p>
    <h2>1. O serviço</h2>
    <p>O Radar Licitações reúne informações públicas sobre licitações e contratações publicadas no Portal Nacional de Contratações Públicas (PNCP) e oferece ferramentas de busca, alertas, análise de mercado, organização de documentos e cálculo de preços para participar de licitações.</p>
    <h2>2. Origem e exatidão das informações</h2>
    <p>Os dados de licitações vêm do PNCP e de outras fontes públicas, são atualizados periodicamente e podem conter atrasos, falhas ou divergências em relação à publicação oficial. <b>O edital e os documentos publicados pelo órgão sempre prevalecem.</b> Confira prazos, condições e exigências diretamente na fonte oficial antes de tomar qualquer decisão.</p>
    <h2>3. Sua conta</h2>
    <p>Você é responsável pelas informações que cadastra, pela guarda da sua senha e por tudo o que for feito com a sua conta. Avise-nos se suspeitar de uso indevido. A conta é pessoal; o uso por empresas deve ser feito por representante autorizado.</p>
    <h2>4. Planos e pagamento</h2>
    <p>O plano Grátis pode ser usado sem prazo, com os limites informados na página de <a href="#planos">Planos</a>. Planos pagos são cobrados conforme as condições apresentadas na contratação e podem ser cancelados a qualquer momento, valendo até o fim do período já pago. Podemos alterar preços e limites com aviso prévio de 30 dias.</p>
    <h2>5. Assistente de lances</h2>
    <p>O assistente apenas faz cálculos e registros a partir dos dados que você informa. <b>Ele não envia lances nem acessa os portais de compras em seu nome.</b> A decisão sobre cada lance, preço ou proposta é exclusivamente sua.</p>
    <h2>6. Análise de mercado</h2>
    <p>As análises são estatísticas feitas a partir de resultados publicados e servem como referência. Elas não garantem preço, vitória ou resultado em nenhuma licitação.</p>
    <h2>7. Documentos enviados por você</h2>
    <p>Você é responsável pela veracidade, validade e legalidade dos documentos que envia e declara ter o direito de armazená-los. Os avisos de vencimento são uma ajuda e não substituem o seu controle: confira sempre a validade no próprio documento. Mantenha cópias dos seus arquivos.</p>
    <h2>8. Uso permitido</h2>
    <p>É proibido usar o serviço para fins ilegais; tentar acessar dados de outros usuários; sobrecarregar, copiar em massa ou revender o conteúdo do serviço por meios automatizados; ou enviar arquivos com vírus ou conteúdo ilícito. Podemos suspender contas que violem estes Termos.</p>
    <h2>9. Disponibilidade e responsabilidade</h2>
    <p>Trabalhamos para manter o serviço disponível e correto, mas ele é oferecido "no estado em que se encontra", podendo ter interrupções para manutenção ou por falhas de terceiros (inclusive do PNCP). Na máxima extensão permitida pela lei, não respondemos por lucros cessantes, perda de oportunidade de negócio ou prejuízos decorrentes de informações incorretas na fonte oficial, de decisões tomadas com base no serviço ou de indisponibilidade temporária. Nada nestes Termos afasta direitos garantidos pelo Código de Defesa do Consumidor quando aplicável.</p>
    <h2>10. Encerramento</h2>
    <p>Você pode excluir sua conta a qualquer momento em <a href="#conta">Minha conta</a>. Os dados serão tratados conforme a Política de Privacidade.</p>
    <h2>11. Alterações</h2>
    <p>Podemos atualizar estes Termos. Quando a mudança for relevante, avisaremos e pediremos um novo aceite.</p>
    <h2>12. Lei e foro</h2>
    <p>Aplica-se a lei brasileira. Fica eleito o foro do domicílio do consumidor ou, nas demais relações, o da sede da empresa.</p>
    ${META.contato ? `<p>Dúvidas: <a href="mailto:${esc(META.contato)}">${esc(META.contato)}</a></p>` : ''}
  </article>${rodapeLegal()}`;
}

function pgPrivacidade() {
  view.innerHTML = `<article class="legal">${cabecalho('Política de Privacidade', `Versão de ${dataVersao()}`)}
    <p>Esta Política explica como ${controlador()}, controladora dos dados, trata dados pessoais no Radar Licitações, de acordo com a Lei Geral de Proteção de Dados (Lei 13.709/2018 — LGPD).</p>
    <h2>1. Dados que coletamos</h2>
    <ul>
      <li><b>Cadastro:</b> nome, e-mail e senha (guardada apenas de forma criptografada, sem possibilidade de leitura).</li>
      <li><b>Preferências e uso:</b> alertas, favoritos, planilhas de lances e análises que você cria.</li>
      <li><b>WhatsApp (opcional):</b> número e chave de envio, se você ativar os avisos por WhatsApp.</li>
      <li><b>Documentos (opcional):</b> arquivos que você envia e as datas informadas. Podem conter dados de sócios e da empresa.</li>
      <li><b>Dados técnicos:</b> endereço IP, data e hora de acesso e de aceite destes termos, e um cookie de sessão para manter você conectado.</li>
      <li><b>Localização:</b> usada só no momento da busca "Perto de você", com sua autorização no navegador. <b>Não é armazenada.</b></li>
    </ul>
    <h2>2. Para que usamos e com qual base legal</h2>
    <ul>
      <li>Prestar o serviço contratado — criar a conta, enviar alertas e avisos, guardar seus documentos e planilhas (<i>execução de contrato</i>, art. 7º, V).</li>
      <li>Segurança, prevenção a fraudes e melhoria do serviço (<i>legítimo interesse</i>, art. 7º, IX).</li>
      <li>Cumprir obrigações legais, como a guarda de registros de acesso exigida pelo Marco Civil da Internet (<i>obrigação legal</i>, art. 7º, II).</li>
    </ul>
    <p>Não vendemos seus dados e não os usamos para publicidade de terceiros.</p>
    <h2>3. Dados públicos de licitações</h2>
    <p>As informações sobre licitações, órgãos e fornecedores vêm de bases públicas oficiais (PNCP). Quando um fornecedor é pessoa física, não exibimos o CPF.</p>
    <h2>4. Com quem compartilhamos</h2>
    <p>Apenas com prestadores necessários para o funcionamento do serviço: hospedagem e armazenamento (Railway), envio de e-mails (provedor de e-mail configurado) e envio de WhatsApp (CallMeBot ou outro provedor, se você ativar). Alguns desses provedores ficam fora do Brasil; nesses casos a transferência ocorre para a execução do contrato com você (art. 33, IX da LGPD), com medidas de segurança adequadas. Também podemos compartilhar dados por ordem judicial ou exigência legal.</p>
    <h2>5. Por quanto tempo guardamos</h2>
    <p>Enquanto sua conta estiver ativa. Ao excluir a conta, apagamos seus dados e arquivos, exceto registros que a lei manda guardar (registros de acesso por 6 meses) e eventuais dados necessários para defesa em processos. Cópias de segurança são sobrescritas em até 30 dias.</p>
    <h2>6. Seus direitos</h2>
    <p>Você pode, a qualquer momento: confirmar se tratamos seus dados, acessá-los, corrigi-los, pedir a portabilidade, a anonimização ou a exclusão, saber com quem os compartilhamos e revogar consentimentos (art. 18 da LGPD). Muitas dessas ações você faz sozinho em <a href="#conta">Minha conta</a> — inclusive excluir a conta. Para as demais, escreva para ${META.contato ? `<a href="mailto:${esc(META.contato)}">${esc(META.contato)}</a>` : 'o contato informado no site'}. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).</p>
    <h2>7. Segurança</h2>
    <p>Usamos conexão criptografada (HTTPS), senhas com hash, cookies de sessão protegidos e acesso aos documentos restrito ao dono da conta. Nenhum sistema é 100% seguro; em caso de incidente relevante, comunicaremos você e a ANPD conforme a lei.</p>
    <h2>8. Cookies</h2>
    <p>Usamos apenas um cookie essencial de sessão, necessário para o login. Não usamos cookies de publicidade. As fontes do site são carregadas do Google Fonts, que pode registrar o acesso conforme a política do Google.</p>
    <h2>9. Encarregado (DPO) e contato</h2>
    <p>Para assuntos de privacidade: ${META.contato ? `<a href="mailto:${esc(META.contato)}">${esc(META.contato)}</a>` : 'use o contato informado no site'}.</p>
    <h2>10. Alterações</h2>
    <p>Podemos atualizar esta Política. Mudanças relevantes serão avisadas no site ou por e-mail.</p>
  </article>${rodapeLegal()}`;
}

/** Pede o aceite dos termos atuais a quem ainda não aceitou (ex.: contas antigas) */
function verificarAceite() {
  if (!USUARIO || USUARIO.aceitouTermos || $('#avisoTermos')) return;
  document.body.insertAdjacentHTML('beforeend', `<div class="aviso-termos" id="avisoTermos">
    <div>Atualizamos nossos <a href="#termos">Termos de Uso</a> e nossa <a href="#privacidade">Política de Privacidade</a>. Para continuar, confirme que leu e concorda.</div>
    <button class="btn btn-primary btn-sm text-nowrap" id="btnAceite">Li e concordo</button></div>`);
  $('#btnAceite').addEventListener('click', async () => {
    try { USUARIO = await api('/api/me/aceite', { method: 'POST', body: {} }); $('#avisoTermos').remove(); } catch (e) { toast(e.message); }
  });
}

/* ---------- Dados da empresa (proponente nas propostas) ---------- */
const CAMPOS_EMP = [
  ['razao', 'Razão social', 'col-md-6'], ['cnpj', 'CNPJ', 'col-md-3'], ['telefone', 'Telefone', 'col-md-3'],
  ['endereco', 'Endereço', 'col-md-6'], ['cidade', 'Cidade/UF', 'col-md-3'], ['email', 'E-mail', 'col-md-3'],
  ['representante', 'Representante legal (nome — cargo)', 'col-md-6'], ['banco', 'Dados bancários (banco, agência, conta)', 'col-md-4'], ['validade', 'Validade (dias)', 'col-md-2'],
];
function formEmpresa(emp = {}) {
  return `<form class="panel p-3" data-form-empresa><div class="row g-2">${CAMPOS_EMP.map(([k, l, col]) => `<div class="${col}"><label class="form-label small fw-medium mb-1">${l}</label>
    <input class="form-control form-control-sm" name="${k}" value="${esc(emp[k] ?? (k === 'validade' ? '60' : ''))}" ${k === 'validade' ? 'type="number" min="1"' : ''}></div>`).join('')}</div>
    <div class="d-flex align-items-center gap-2 mt-2"><button class="btn btn-sm btn-primary">Salvar dados da empresa</button><span class="small text-muted">Aparecem no cabeçalho e na assinatura das propostas em PDF.</span></div><div class="msg mt-2"></div></form>`;
}
function ligarFormEmpresa(raiz, depois) {
  const f = raiz.querySelector('[data-form-empresa]');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const empresa = Object.fromEntries(CAMPOS_EMP.map(([k]) => [k, f[k].value]));
    try { USUARIO = await api('/api/me', { method: 'PUT', body: { empresa } }); toast('Dados da empresa salvos'); depois?.(); }
    catch (err) { f.querySelector('.msg').innerHTML = erro(err.message); }
  });
}

/* ---------- Orçamento (BDI, planilha, proposta readequada) ---------- */
const fmtP = (n, c = 2) => (n == null || !Number.isFinite(Number(n)) ? '—' : `${Number(n).toFixed(c).replace('.', ',')}%`);
const BDI_CAMPOS = [
  ['ac', 'Administração central (AC)'], ['s', 'Seguro (S)'], ['g', 'Garantia (G)'], ['r', 'Risco (R)'],
  ['df', 'Despesas financeiras (DF)'], ['l', 'Lucro (L)'], ['pis', 'PIS'], ['cofins', 'COFINS'], ['iss', 'ISS'], ['cprb', 'CPRB (desoneração)'],
];
let REF_TCU = null;

async function criarOrcamentoDeLicitacao(it) {
  if (!USUARIO) { location.hash = 'entrar?volta=orcamentos'; return; }
  try {
    let itens = [];
    try {
      const lista = await api(`/api/compra/${it.orgaoCnpj}/${it.ano}/${it.sequencial}/itens`);
      itens = (lista || []).map((i) => ({ codigo: String(i.numeroItem), descricao: i.descricao, unidade: i.unidadeMedida, quantidade: i.quantidade,
        referencia: i.orcamentoSigiloso ? null : i.valorUnitarioEstimado, custo: 0 }));
    } catch { /* sem itens: preenche depois */ }
    const o = await api('/api/orcamentos', { method: 'POST', body: { titulo: `${it.titulo} — ${it.orgao}`.slice(0, 200), licitacao: it, itens } });
    bootstrap.Modal.getInstance('#detalheModal')?.hide();
    location.hash = `orcamento?id=${o.id}`;
  } catch (err) { toast(err.message); }
}

async function criarPrecosDeLicitacao(it) {
  if (!USUARIO) { location.hash = 'entrar?volta=orcamentos'; return; }
  try {
    let itens = [];
    try {
      const lista = await api(`/api/compra/${it.orgaoCnpj}/${it.ano}/${it.sequencial}/itens`);
      itens = (lista || []).map((i) => ({ numero: String(i.numeroItem), descricao: i.descricao, unidade: i.unidadeMedida, quantidade: i.quantidade,
        referencia: i.orcamentoSigiloso ? null : i.valorUnitarioEstimado, custo: 0 }));
    } catch { /* sem itens: preenche depois */ }
    const o = await api('/api/precos', { method: 'POST', body: { titulo: `${it.titulo} — ${it.orgao}`.slice(0, 200), licitacao: it, itens } });
    bootstrap.Modal.getInstance('#detalheModal')?.hide();
    location.hash = `produtos?id=${o.id}`;
  } catch (err) { toast(err.message); }
}

const abasOrcamento = (ativa) => `<ul class="nav nav-pills mb-3 p-1 rounded-3 d-inline-flex flex-wrap" style="background:#fff;border:1px solid var(--line)">
  <li class="nav-item"><a class="nav-link ${ativa === 'obras' ? 'active' : ''}" href="#orcamentos"><i class="bi bi-building"></i> Obras e engenharia</a></li>
  <li class="nav-item"><a class="nav-link ${ativa === 'produtos' ? 'active' : ''}" href="#orcamentos?tipo=produtos"><i class="bi bi-box-seam"></i> Produtos e materiais</a></li></ul>`;

async function pgOrcamentosProdutos() {
  view.innerHTML = `${cabecalho('Orçamento', 'Produtos e materiais: calcule o preço de venda com impostos, frete, despesas e margem, e saiba o seu preço mínimo em cada item.')}${abasOrcamento('produtos')}<div id="corpo"></div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para montar orçamentos.'); return; }
  $('#corpo').innerHTML = `<div class="d-flex flex-wrap gap-2 align-items-center mb-3"><button class="btn btn-primary btn-sm" id="novoProd"><i class="bi bi-plus-lg"></i> Novo orçamento de produtos</button>
      <span class="small text-muted">Dica: nos detalhes de uma licitação, o botão <b>Calcular preço (produtos)</b> já traz os itens e os valores de referência do PNCP.</span></div><div id="listaProd">${loading(120)}</div>`;
  $('#novoProd').addEventListener('click', async () => { const o = await api('/api/precos', { method: 'POST', body: { titulo: 'Orçamento de produtos' } }); location.hash = `produtos?id=${o.id}`; });
  const viva = paginaViva();
  const lista = await api('/api/precos');
  if (!viva()) return;
  $('#listaProd').innerHTML = lista.length ? `<div class="panel">${lista.map((o, i) => `<a class="d-flex flex-wrap align-items-center gap-3 p-3 ${i ? 'border-top' : ''}" style="color:inherit" href="#produtos?id=${o.id}">
      <span class="ico tone-brand rounded-3 d-grid" style="width:40px;height:40px;place-items:center"><i class="bi bi-box-seam"></i></span>
      <div class="flex-grow-1" style="min-width:200px"><div class="fw-semibold" style="color:var(--ink)">${esc(o.titulo)}</div><div class="small text-muted">${o.itens} item(ns) · atualizado ${fmtData(o.atualizadoEm + 'Z')}${o.referencia ? ` · referência do edital ${fmtR(o.referencia)}` : ''}</div></div>
      <span class="fw-semibold" style="color:var(--ink)">${fmtR(o.total)}</span><i class="bi bi-chevron-right text-muted"></i></a>`).join('')}</div>`
    : vazio('bi-box-seam', 'Nenhum orçamento de produtos ainda.');
}

async function pgOrcamentos(params = {}) {
  if (params.tipo === 'produtos') return pgOrcamentosProdutos();
  view.innerHTML = `${cabecalho('Orçamento', 'Monte o orçamento com BDI, confira o teto do edital e gere a proposta readequada depois do resultado.')}${abasOrcamento('obras')}<div id="corpo"></div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para montar orçamentos.'); return; }
  $('#corpo').innerHTML = `
    <label class="soltar mb-2" id="zonaNovo">
      <input type="file" id="arqNovo" accept=".pdf,.zip,.xlsx,.csv,application/pdf,application/zip" multiple hidden>
      <i class="bi bi-cloud-arrow-up"></i>
      <div class="fw-semibold" style="color:var(--ink)">Arraste aqui o edital (PDF ou ZIP com os anexos) para criar um orçamento</div>
      <div class="small text-muted">Lemos o edital e as planilhas, montamos tudo e deixamos a proposta esperando só o seu desconto vencedor.</div>
    </label>
    <div id="msgNovoOrc" class="mb-3"></div>
    <div class="small text-muted mb-4">Prefere começar do zero? <a href="#" id="novoBranco">Criar orçamento em branco</a> · Dica: nos detalhes de uma licitação, o botão <b>Montar orçamento</b> já traz os itens do PNCP.</div>
    <div id="listaOrc">${loading(150)}</div>`;
  const criarEEnviar = async (files) => {
    if (!files.length) return;
    $('#msgNovoOrc').innerHTML = '<div class="panel p-3 small"><span class="spinner-border spinner-border-sm"></span> Criando o orçamento e lendo os arquivos…</div>';
    try {
      const o = await api('/api/orcamentos', { method: 'POST', body: { titulo: 'Novo orçamento' } });
      let lidos = 0, ultimoErro = null;
      for (const f of files) {
        $('#msgNovoOrc').innerHTML = `<div class="panel p-3 small"><span class="spinner-border spinner-border-sm"></span> Lendo <b>${esc(f.name)}</b>… (${lidos + 1} de ${files.length})</div>`;
        const r = await fetch(`/api/orcamentos/${o.id}/pacote?` + new URLSearchParams({ nome: f.name }), { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream', 'X-Radar-Upload': '1' } });
        if (!r.ok) ultimoErro = (await r.json().catch(() => ({}))).erro || `Erro ${r.status}`;
        lidos++;
      }
      if (ultimoErro && lidos === 1) { $('#msgNovoOrc').innerHTML = erro(ultimoErro); return; }
      location.hash = `orcamento?id=${o.id}&aba=edital`;
    } catch (err) { $('#msgNovoOrc').innerHTML = erro(err.message); }
  };
  const zona = $('#zonaNovo');
  $('#arqNovo').addEventListener('change', (e) => criarEEnviar([...e.target.files]));
  zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('arrastando'); });
  zona.addEventListener('dragleave', () => zona.classList.remove('arrastando'));
  zona.addEventListener('drop', (e) => { e.preventDefault(); zona.classList.remove('arrastando'); criarEEnviar([...e.dataTransfer.files]); });
  $('#novoBranco').addEventListener('click', async (e) => {
    e.preventDefault();
    try { const o = await api('/api/orcamentos', { method: 'POST', body: { titulo: 'Novo orçamento' } }); location.hash = `orcamento?id=${o.id}&aba=planilha&importar=1`; }
    catch (err) { $('#msgNovoOrc').innerHTML = erro(err.message); }
  });
  const viva = paginaViva();
  try {
    const lista = await api('/api/orcamentos');
    if (!viva()) return;
    $('#listaOrc').innerHTML = lista.length ? `<div class="panel">${lista.map((o, i) => `
      <a class="d-flex flex-wrap align-items-center gap-3 p-3 ${i ? 'border-top' : ''}" style="color:inherit" href="#orcamento?id=${o.id}">
        <span class="ico tone-brand rounded-3 d-grid" style="width:40px;height:40px;place-items:center"><i class="bi bi-clipboard-data"></i></span>
        <div class="flex-grow-1" style="min-width:200px"><div class="fw-semibold" style="color:var(--ink)">${esc(o.titulo)}</div>
          <div class="small text-muted">${o.itens} item(ns) · BDI ${fmtP(o.bdi)} · atualizado ${fmtData(o.atualizadoEm + 'Z')}</div></div>
        ${o.temProposta ? '<span class="chip chip-brand">Proposta readequada</span>' : ''}
        <span class="fw-semibold" style="color:var(--ink)">${fmtR(o.total)}</span><i class="bi bi-chevron-right text-muted"></i></a>`).join('')}</div>`
      : vazio('bi-clipboard-data', 'Nenhum orçamento ainda.');
  } catch (e) { $('#listaOrc').innerHTML = erro(e.message); }
}

async function pgOrcamento(params) {
  view.innerHTML = `<div id="corpo">${loading(400)}</div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Entre para montar orçamentos.'); return; }
  let O;
  const viva = paginaViva();
  try { O = await api(`/api/orcamentos/${encodeURIComponent(params.id)}`); REF_TCU ??= await api('/api/orcamentos/referencia-bdi'); }
  catch (e) { if (viva()) $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  const rota = location.hash;
  let aba = params.aba || (O.itens.length ? 'edital' : 'edital');
  let timer;

  const salvar = (imediato = false) => {
    clearTimeout(timer);
    $('#statusOrc').textContent = 'Salvando…';
    const enviar = async () => {
      try {
        const r = await api(`/api/orcamentos/${O.id}`, { method: 'PUT', body: { titulo: O.titulo, bdi: O.bdi, bdiMaterial: O.bdiMaterial, itens: O.itens, proposta: O.proposta } });
        O.calculo = r.calculo; O.readequada = r.readequada;
        if (!viva()) return;
        $('#statusOrc').innerHTML = '<i class="bi bi-check2"></i> Salvo';
        desenharAba(true);
      } catch (err) { $('#statusOrc').textContent = 'Erro ao salvar'; toast(err.message); }
    };
    if (imediato) enviar(); else timer = setTimeout(enviar, 600);
  };

  const lic = O.licitacao;
  $('#corpo').innerHTML = `
    <div class="d-flex flex-wrap align-items-start gap-2 mb-3">
      <a href="#orcamentos" class="btn btn-sm btn-ghost"><i class="bi bi-arrow-left"></i></a>
      <div class="flex-grow-1" style="min-width:240px">
        <input class="form-control border-0 bg-transparent p-0 page-title" id="oTitulo" value="${esc(O.titulo)}" maxlength="200" aria-label="Nome do orçamento">
        ${lic ? `<div class="page-sub">${esc(lic.orgao)} · ${esc(lic.municipio)}/${esc(lic.uf)} · ${esc(lic.modalidade)}</div>` : ''}
      </div>
      <span class="small text-muted align-self-center" id="statusOrc"><i class="bi bi-check2"></i> Salvo</span>
      <div class="dropdown"><button class="btn btn-sm btn-ghost dropdown-toggle" data-bs-toggle="dropdown"><i class="bi bi-download"></i> Exportar</button>
        <ul class="dropdown-menu dropdown-menu-end">
          <li><a class="dropdown-item" href="/api/orcamentos/${O.id}/excel"><i class="bi bi-file-earmark-excel"></i> Orçamento (Excel)</a></li>
          <li><a class="dropdown-item" href="/api/orcamentos/${O.id}/pdf" id="pdfOrc"><i class="bi bi-file-earmark-pdf"></i> Orçamento (PDF)</a></li>
          <li><hr class="dropdown-divider"></li>
          <li><a class="dropdown-item" href="/api/orcamentos/${O.id}/excel?tipo=proposta" id="xlsProp"><i class="bi bi-file-earmark-excel"></i> Proposta readequada (Excel)</a></li>
          <li><a class="dropdown-item" href="/api/orcamentos/${O.id}/pdf?tipo=proposta" id="pdfProp"><i class="bi bi-file-earmark-pdf"></i> Proposta readequada (PDF)</a></li>
        </ul></div>
      <button class="btn btn-sm btn-ghost text-danger" id="excluirOrc" title="Excluir orçamento"><i class="bi bi-trash"></i></button>
    </div>
    <ul class="nav nav-pills mb-3 p-1 rounded-3 d-inline-flex flex-wrap" style="background:#fff;border:1px solid var(--line)" id="abasOrc">
      ${[['painel', 'bi-speedometer2', 'Painel'], ['edital', 'bi-file-earmark-pdf', 'Edital'], ['planilha', 'bi-table', 'Planilha'], ['bdi', 'bi-percent', 'BDI'], ['proposta', 'bi-arrow-down-up', 'Proposta readequada']]
        .map(([k, i, t]) => `<li class="nav-item"><button class="nav-link" data-aba="${k}"><i class="bi ${i}"></i> ${t}</button></li>`).join('')}
    </ul>
    <div id="abaOrc"></div>`;

  $('#oTitulo').addEventListener('input', (e) => { O.titulo = e.target.value; salvar(); });
  $('#abasOrc').addEventListener('click', (e) => { const b = e.target.closest('[data-aba]'); if (b) { aba = b.dataset.aba; desenharAba(); } });
  $('#excluirOrc').addEventListener('click', async () => {
    if (!confirm('Excluir este orçamento?')) return;
    await api(`/api/orcamentos/${O.id}`, { method: 'DELETE' }); location.hash = 'orcamentos';
  });
  const semProposta = (e) => { if (!O.readequada || O.readequada.erro) { e.preventDefault(); toast('Informe o desconto ou o valor final (aba Edital ou Proposta readequada)'); } };
  $('#pdfProp').addEventListener('click', semProposta);
  $('#xlsProp').addEventListener('click', semProposta);

  function desenharAba(soAtualizar = false) {
    $('#abasOrc').querySelectorAll('[data-aba]').forEach((b) => b.classList.toggle('active', b.dataset.aba === aba));
    const c = O.calculo;
    if (aba === 'painel') abaPainel(c);
    else if (aba === 'planilha') { if (!soAtualizar || !$('#tabOrc')) abaPlanilha(c); else atualizarCalculados(c); }
    else if (aba === 'bdi') { if (!soAtualizar || !$('#bdiPrincipal')) abaBdi(c); else $('#bdiResultado').innerHTML = resultadoBdi(c); }
    else if (aba === 'proposta') { if (!soAtualizar || !$('#fProp')) abaProposta(c); else desenharReadequada(); }
    else if (aba === 'edital') { if (!soAtualizar || !$('#arqEdital')) abaEdital(); }
  }

  /* --- Painel --- */
  function abaPainel(c) {
    const t = c.totais;
    const card = (tom, ic, v, l) => `<div class="col-6 col-xl-3"><div class="kpi"><span class="ico tone-${tom}"><i class="bi ${ic}"></i></span><div class="num">${v}</div><div class="lbl">${l}</div></div></div>`;
    const abc = { A: c.itens.filter((i) => i.abc === 'A'), B: c.itens.filter((i) => i.abc === 'B'), C: c.itens.filter((i) => i.abc === 'C') };
    const top = [...c.itens].sort((a, b) => b.total - a.total).slice(0, 12);
    $('#abaOrc').innerHTML = !O.itens.length ? vazio('bi-table', 'Importe a planilha orçamentária na aba <b>Planilha</b> para ver o painel.') : `
      <div class="row g-3">
        ${card('brand', 'bi-cash-stack', fmtR(t.preco), 'Preço global com BDI')}
        ${card('blue', 'bi-box-seam', fmtR(t.custo), 'Custo direto total')}
        ${card('amber', 'bi-percent', fmtP(c.bdi), `BDI${O.bdiMaterial?.ativo ? ` · materiais ${fmtP(c.bdiMaterial)}` : ''}`)}
        ${card(t.descontoGlobal != null && t.descontoGlobal < 0 ? 'red' : 'brand', 'bi-graph-down-arrow', t.referencia ? fmtP(t.descontoGlobal) : '—', t.referencia ? `Desconto sobre o referencial (${fmtR(t.referencia)})` : 'Sem preço de referência')}
      </div>
      ${t.itensAcimaTeto ? `<div class="alert alert-danger mt-3 mb-0"><i class="bi bi-exclamation-triangle"></i> <b>${t.itensAcimaTeto} item(ns) acima do preço de referência do edital.</b> Propostas com preço unitário acima do teto costumam ser desclassificadas. Veja na aba Planilha (marcados em vermelho).</div>` : ''}
      ${c.itens.some((i) => !i.custo) ? `<div class="alert alert-warning mt-3 mb-0">${c.itens.filter((i) => !i.custo).length} item(ns) ainda sem custo. Preencha na aba Planilha.</div>` : ''}
      <div class="row g-3 mt-1">
        <div class="col-lg-7"><h2 class="section-title">Itens que mais pesam (curva ABC)</h2><div class="panel table-responsive"><table class="table table-sm small align-middle mb-0">
          <thead><tr class="text-muted"><th class="fw-medium ps-3">Item</th><th class="fw-medium text-end">Total</th><th class="fw-medium" style="width:35%">Participação</th><th class="fw-medium pe-3">Classe</th></tr></thead>
          <tbody>${top.map((i) => `<tr><td class="ps-3">${esc((i.descricao || '').slice(0, 70))}</td><td class="text-end text-nowrap">${fmtR(i.total)}</td>
            <td><div class="uf-tile p-0 border-0 bg-transparent"><div class="bar m-0"><span style="width:${Math.max(1, i.participacao)}%"></span></div></div><span class="text-muted" style="font-size:.72rem">${fmtP(i.participacao, 1)}</span></td>
            <td class="pe-3"><span class="chip ${i.abc === 'A' ? 'chip-red' : i.abc === 'B' ? 'chip-amber' : ''}">${i.abc}</span></td></tr>`).join('')}</tbody></table></div></div>
        <div class="col-lg-5"><h2 class="section-title">Resumo ABC</h2><div class="panel p-3">${['A', 'B', 'C'].map((k) => {
          const soma = abc[k].reduce((s, i) => s + i.total, 0);
          return `<div class="d-flex justify-content-between align-items-center py-2 ${k !== 'A' ? 'border-top' : ''}"><div><span class="chip ${k === 'A' ? 'chip-red' : k === 'B' ? 'chip-amber' : ''}">Classe ${k}</span>
            <span class="small text-muted ms-2">${abc[k].length} item(ns)</span></div><div class="text-end"><div class="fw-semibold" style="color:var(--ink)">${fmtR(soma)}</div><div class="small text-muted">${fmtP(t.preco ? (soma / t.preco) * 100 : 0, 1)} do total</div></div></div>`;
        }).join('')}<div class="small text-muted mt-2">Classe A: poucos itens que somam ~80% do valor. Negocie esses primeiro.</div></div></div>
      </div>`;
  }

  /* --- Planilha --- */
  function abaPlanilha(c) {
    $('#abaOrc').innerHTML = `
      <div class="d-flex flex-wrap gap-2 mb-2">
        <button class="btn btn-sm btn-primary" id="btnImportar"><i class="bi bi-upload"></i> Importar planilha do edital</button>
        <button class="btn btn-sm btn-ghost" id="btnSinapi"><i class="bi bi-database"></i> Custos pela SINAPI</button>
        <button class="btn btn-sm btn-ghost" id="addItemOrc"><i class="bi bi-plus-lg"></i> Item</button>
        <span class="small text-muted align-self-center ms-auto">Preencha o <b>custo unitário</b> (sem BDI). A <b>referência</b> é o preço unitário do edital (teto).</span>
      </div>
      <div id="painelImport" class="d-none mb-3"></div>
      <div class="panel table-responsive"><table class="table table-sm align-middle mb-0 small" id="tabOrc"></table></div>`;
    $('#btnImportar').addEventListener('click', abrirImportacao);
    $('#btnSinapi').addEventListener('click', abrirSinapi);
    $('#addItemOrc').addEventListener('click', () => { O.itens.push({ codigo: '', fonte: '', descricao: '', unidade: '', quantidade: 1, custo: 0, referencia: null, tipo: 'servico' }); salvar(true); abaPlanilha(c); });
    desenharTabela(c);
    if (params.importar) { delete params.importar; abrirImportacao(); }
  }

  function desenharTabela(c) {
    const inp = (i, campo, v, extra = '') => `<input class="form-control form-control-sm ${extra}" data-campo="${campo}" value="${esc(v ?? '')}" ${['quantidade', 'custo', 'referencia'].includes(campo) ? 'type="number" step="any" min="0"' : ''}>`;
    $('#tabOrc').innerHTML = `<thead><tr class="text-muted">
        <th class="fw-medium ps-2">Código</th><th class="fw-medium">Descrição</th><th class="fw-medium">Unid.</th><th class="fw-medium text-end">Qtd</th>
        <th class="fw-medium text-end">Custo unit.</th><th class="fw-medium">Tipo</th><th class="fw-medium text-end">Preço c/ BDI</th>
        <th class="fw-medium text-end">Referência</th><th class="fw-medium text-end">Total</th><th></th></tr></thead>
      <tbody>${O.itens.map((it, i) => { const k = c.itens[i] || {}; return `<tr data-i="${i}">
        <td class="ps-2" style="width:90px">${inp(i, 'codigo', it.codigo)}<div class="text-muted" style="font-size:.7rem">${esc(it.fonte || '')}</div></td>
        <td style="min-width:240px">${inp(i, 'descricao', it.descricao)}</td>
        <td style="width:70px">${inp(i, 'unidade', it.unidade)}</td>
        <td style="width:90px">${inp(i, 'quantidade', it.quantidade, 'text-end')}</td>
        <td style="width:110px">${inp(i, 'custo', it.custo || '', 'text-end')}</td>
        <td style="width:110px"><select class="form-select form-select-sm" data-campo="tipo"><option value="servico" ${it.tipo !== 'material' ? 'selected' : ''}>Serviço</option><option value="material" ${it.tipo === 'material' ? 'selected' : ''}>Material</option></select></td>
        <td class="text-end text-nowrap fw-semibold" data-calc="preco" style="color:${k.acimaTeto ? 'var(--red)' : 'var(--ink)'}">${fmtR(k.precoUnit)}${k.acimaTeto ? ' <i class="bi bi-exclamation-triangle" title="Acima do preço de referência do edital"></i>' : ''}</td>
        <td style="width:110px">${inp(i, 'referencia', it.referencia ?? '', 'text-end')}</td>
        <td class="text-end text-nowrap" data-calc="total">${fmtR(k.total)}</td>
        <td class="pe-2"><button class="btn btn-sm btn-link text-muted p-0" data-remover="${i}" title="Remover"><i class="bi bi-x-lg"></i></button></td></tr>`; }).join('')}</tbody>
      <tfoot><tr class="fw-semibold"><td colspan="8" class="text-end">Preço global com BDI</td><td class="text-end text-nowrap" style="color:var(--brand)" id="totOrc">${fmtR(c.totais.preco)}</td><td></td></tr></tfoot>`;
    $('#tabOrc').onchange = (e) => {
      const campo = e.target.dataset.campo, tr = e.target.closest('tr[data-i]');
      if (!campo || !tr) return;
      const it = O.itens[Number(tr.dataset.i)];
      const v = e.target.value;
      it[campo] = ['quantidade', 'custo'].includes(campo) ? Number(v) || 0 : campo === 'referencia' ? (v === '' ? null : Number(v)) : v;
      salvar();
    };
    $('#tabOrc').onclick = (e) => {
      const b = e.target.closest('[data-remover]');
      if (!b || !confirm('Remover este item?')) return;
      O.itens.splice(Number(b.dataset.remover), 1); salvar(true); desenharTabela(O.calculo);
    };
  }

  function atualizarCalculados(c) {
    if (c.itens.length !== $('#tabOrc tbody').children.length) { desenharTabela(c); return; }
    c.itens.forEach((k, i) => {
      const tr = $(`#tabOrc tr[data-i="${i}"]`); if (!tr) return;
      const p = tr.querySelector('[data-calc="preco"]');
      p.innerHTML = `${fmtR(k.precoUnit)}${k.acimaTeto ? ' <i class="bi bi-exclamation-triangle" title="Acima do preço de referência do edital"></i>' : ''}`;
      p.style.color = k.acimaTeto ? 'var(--red)' : 'var(--ink)';
      tr.querySelector('[data-calc="total"]').textContent = fmtR(k.total);
    });
    $('#totOrc').textContent = fmtR(c.totais.preco);
  }

  function abrirImportacao() {
    const box = $('#painelImport');
    box.classList.remove('d-none');
    box.innerHTML = `<div class="panel p-3"><div class="fw-semibold mb-2" style="color:var(--ink)">Importar planilha orçamentária</div>
      <input class="form-control" type="file" id="arqPlan" accept=".xlsx,.csv">
      <div class="small text-muted mt-1">Excel (.xlsx) ou CSV. Reconhecemos as colunas sozinhos; confira antes de importar.</div><div id="prevPlan" class="mt-3"></div></div>`;
    $('#arqPlan').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      $('#prevPlan').innerHTML = loading(80);
      try {
        const r = await fetch('/api/orcamentos/ler-planilha?' + new URLSearchParams({ nome: f.name }), { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream', 'X-Radar-Upload': '1' } });
        const d = await r.json(); if (!r.ok) throw new Error(d.erro);
        mostrarMapeamento(d);
      } catch (err) { $('#prevPlan').innerHTML = erro(err.message); }
    });
  }

  function mostrarMapeamento(d) {
    const campos = [['codigo', 'Código'], ['fonte', 'Fonte (SINAPI…)'], ['descricao', 'Descrição *'], ['unidade', 'Unidade'], ['quantidade', 'Quantidade *'], ['referencia', 'Preço unitário do edital'], ['custo', 'Custo unitário (se houver)']];
    const optsCol = (sel) => `<option value="">—</option>` + d.cabecalho.map((c, i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${esc(c || `Coluna ${i + 1}`)}</option>`).join('');
    $('#prevPlan').innerHTML = `<div class="row g-2">${campos.map(([k, l]) => `<div class="col-6 col-md-3"><label class="form-label small fw-medium mb-1">${l}</label>
        <select class="form-select form-select-sm" data-map="${k}">${optsCol(d.sugestao[k])}</select></div>`).join('')}
        <div class="col-6 col-md-3"><label class="form-label small fw-medium mb-1">Ao importar</label><select class="form-select form-select-sm" id="modoImp"><option value="substituir">Substituir itens</option><option value="somar">Somar aos atuais</option></select></div></div>
      <div class="table-responsive mt-3"><table class="table table-sm small mb-2"><thead><tr>${d.cabecalho.map((c) => `<th class="text-muted fw-medium">${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>${d.linhas.slice(0, 6).map((l) => `<tr>${d.cabecalho.map((c, i) => `<td>${esc(String(l[i] ?? '').slice(0, 60))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <button class="btn btn-primary btn-sm" id="confImp">Importar itens</button> <span class="small text-muted" id="infoImp"></span>`;
    const ler = (l, i) => (i === '' || i == null ? '' : l[Number(i)]);
    const numBR = (v) => { if (typeof v === 'number') return v; const s = String(v ?? '').replace(/[R$\s]/g, ''); const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(n) ? n : 0; };
    $('#confImp').addEventListener('click', () => {
      const m = Object.fromEntries([...$('#prevPlan').querySelectorAll('[data-map]')].map((s) => [s.dataset.map, s.value]));
      if (m.descricao === '' || m.quantidade === '') { toast('Escolha as colunas de descrição e quantidade'); return; }
      const novos = d.linhas.map((l) => ({
        codigo: String(ler(l, m.codigo) ?? ''), fonte: String(ler(l, m.fonte) ?? ''), descricao: String(ler(l, m.descricao) ?? '').trim(),
        unidade: String(ler(l, m.unidade) ?? ''), quantidade: numBR(ler(l, m.quantidade)),
        referencia: m.referencia === '' ? null : numBR(ler(l, m.referencia)) || null, custo: m.custo === '' ? 0 : numBR(ler(l, m.custo)), tipo: 'servico',
      })).filter((i) => i.descricao && i.quantidade > 0); // pula títulos de etapas e linhas de total
      if (!novos.length) { toast('Nenhuma linha com descrição e quantidade'); return; }
      O.itens = $('#modoImp').value === 'somar' ? O.itens.concat(novos) : novos;
      toast(`${novos.length} itens importados`);
      salvar(true);
      abaPlanilha(O.calculo);
    });
  }

  /* --- BDI --- */
  function resultadoBdi(c) {
    const [q1, med, q3] = REF_TCU.bdi;
    const fora = c.bdi < q1 || c.bdi > q3;
    return `<div class="num" style="font-size:2.2rem">${fmtP(c.bdi)}</div>
      <div class="small ${fora ? 'text-danger' : 'text-muted'}">${fora ? `<i class="bi bi-exclamation-triangle"></i> Fora da faixa de referência do TCU (${fmtP(q1)} a ${fmtP(q3)}). Justifique no orçamento.` : `Dentro da faixa de referência do TCU (${fmtP(q1)} a ${fmtP(q3)}; médio ${fmtP(med)}).`}</div>
      ${O.bdiMaterial?.ativo ? `<div class="mt-2 small">BDI de materiais: <b>${fmtP(c.bdiMaterial)}</b></div>` : ''}`;
  }
  function camposBdi(obj, id) {
    const ref = { ac: REF_TCU.ac, s: null, g: null, r: REF_TCU.r, df: REF_TCU.df, l: REF_TCU.l };
    return `<div class="row g-2" id="${id}">${BDI_CAMPOS.map(([k, n]) => `<div class="col-6 col-md-4 col-xl-3"><label class="form-label small fw-medium mb-1">${n}</label>
      <div class="input-group input-group-sm"><input class="form-control text-end" type="number" step="0.01" min="0" data-bdi="${k}" value="${obj[k] ?? 0}"><span class="input-group-text">%</span></div>
      ${ref[k] ? `<div class="form-text" style="font-size:.7rem">TCU: ${fmtP(ref[k][0])} a ${fmtP(ref[k][2])}</div>` : k === 's' ? `<div class="form-text" style="font-size:.7rem">S + G no TCU: ${fmtP(REF_TCU.sg[0])} a ${fmtP(REF_TCU.sg[2])}</div>` : ''}</div>`).join('')}</div>`;
  }
  function abaBdi(c) {
    $('#abaOrc').innerHTML = `<div class="row g-3">
      <div class="col-lg-8"><div class="panel p-3"><div class="fw-semibold mb-1" style="color:var(--ink)">Composição do BDI</div>
        <div class="small text-muted mb-3">Fórmula do TCU (Acórdão 2.622/2013): BDI = ((1 + AC + S + R + G) × (1 + DF) × (1 + L)) ÷ (1 − I) − 1, onde I = PIS + COFINS + ISS + CPRB.</div>
        ${camposBdi(O.bdi, 'bdiPrincipal')}
        <div class="form-check form-switch mt-4"><input class="form-check-input" type="checkbox" id="bdiMatAtivo" ${O.bdiMaterial?.ativo ? 'checked' : ''}>
          <label class="form-check-label" for="bdiMatAtivo">Usar BDI diferenciado (menor) para itens de <b>fornecimento de materiais</b></label></div>
        <div id="boxBdiMat" class="${O.bdiMaterial?.ativo ? '' : 'd-none'} mt-2">${camposBdi(O.bdiMaterial, 'bdiMat')}</div>
      </div></div>
      <div class="col-lg-4"><div class="kpi"><div class="lbl">BDI calculado</div><div id="bdiResultado">${resultadoBdi(c)}</div>
        <div class="small text-muted mt-3">Faixas de referência: ${esc(REF_TCU.tipo)}. Para outros tipos de obra os percentuais do acórdão são diferentes — confira.</div></div></div></div>`;
    const ligar = (sel, alvo) => $(sel).addEventListener('input', (e) => { const k = e.target.dataset.bdi; if (!k) return; alvo()[k] = Number(e.target.value) || 0; salvar(); });
    ligar('#bdiPrincipal', () => O.bdi);
    ligar('#bdiMat', () => O.bdiMaterial);
    $('#bdiMatAtivo').addEventListener('change', (e) => { O.bdiMaterial.ativo = e.target.checked; $('#boxBdiMat').classList.toggle('d-none', !e.target.checked); salvar(true); });
  }

  /* --- Proposta readequada --- */
  function abaProposta(c) {
    $('#abaOrc').innerHTML = `<form class="filters" id="fProp">
      <div class="fw-semibold mb-1" style="color:var(--ink)">Readequar a proposta ao resultado</div>
      <div class="small text-muted mb-3">Depois da disputa, informe o desconto vencedor (sobre o valor do edital) ou o valor final. O sistema recalcula os preços unitários para fechar nesse valor, sem passar do teto de nenhum item, e ajusta os centavos.</div>
      <div class="row g-2 align-items-end">
        <div class="col-md-2"><label class="form-label small fw-medium mb-1">Informar</label><select class="form-select" name="modo">
          <option value="desconto" ${O.proposta?.modo !== 'valor' ? 'selected' : ''}>Desconto (%)</option><option value="valor" ${O.proposta?.modo === 'valor' ? 'selected' : ''}>Valor final (R$)</option></select></div>
        <div class="col-md-3"><label class="form-label small fw-medium mb-1">&nbsp;</label>
          <input class="form-control" type="number" step="0.01" min="0" name="numero" value="${O.proposta?.modo === 'valor' ? (O.proposta?.valorFinal ?? '') : (O.proposta?.desconto ?? '')}" placeholder="${c.totais.preco.toFixed(2)}"></div>
        <div class="col-md-4"><label class="form-label small fw-medium mb-1">Como aplicar o desconto</label><select class="form-select" name="metodo">
          <option value="linear" ${O.proposta?.metodo !== 'bdi' ? 'selected' : ''}>Desconto linear em todos os preços unitários</option>
          <option value="bdi" ${O.proposta?.metodo === 'bdi' ? 'selected' : ''}>Desconto sobre o BDI (mantém os custos)</option></select></div>
        <div class="col-md-3 d-grid"><button class="btn btn-primary">Readequar</button></div>
      </div></form><div id="resProp"></div>`;
    $('#fProp').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target, v = Number(String(f.numero.value).replace(',', '.'));
      O.proposta = !(v >= 0) || f.numero.value === '' ? null
        : f.modo.value === 'valor' ? { modo: 'valor', valorFinal: v, metodo: f.metodo.value } : { modo: 'desconto', desconto: v, metodo: f.metodo.value };
      salvar(true);
    });
    desenharReadequada();
  }
  function desenharReadequada() {
    const r = O.readequada;
    if (!r) { $('#resProp').innerHTML = vazio('bi-arrow-down-up', 'Informe o valor final e clique em Readequar.'); return; }
    if (r.erro) { $('#resProp').innerHTML = erro(r.erro); return; }
    $('#resProp').innerHTML = `
      <div class="row g-3 mb-3">
        <div class="col-6 col-xl-3"><div class="kpi"><div class="lbl">Total readequado</div><div class="num" style="margin-top:.3rem">${fmtR(r.total)}</div><div class="lbl">${Math.abs(r.diferenca) < 0.005 ? 'fecha exatamente no valor final' : `diferença de ${fmtR(r.diferenca)}`}</div></div></div>
        <div class="col-6 col-xl-3"><div class="kpi"><div class="lbl">Desconto sobre o orçado</div><div class="num" style="margin-top:.3rem">${fmtP(r.descontoGlobal)}</div><div class="lbl">${r.metodo === 'bdi' ? `BDI resultante: ${fmtP(r.bdiResultante)}` : 'aplicado em todos os itens'}</div></div></div>
      </div>
      <div class="d-flex gap-2 mb-3"><a class="btn btn-sm btn-primary" href="/api/orcamentos/${O.id}/pdf?tipo=proposta"><i class="bi bi-download"></i> Baixar proposta (PDF)</a>
        <a class="btn btn-sm btn-ghost" href="/api/orcamentos/${O.id}/excel?tipo=proposta"><i class="bi bi-file-earmark-excel"></i> Excel</a></div>
      ${r.avisos.map((a) => `<div class="alert ${/prejuízo|abaixo do custo/.test(a) ? 'alert-danger' : 'alert-warning'} py-2">${esc(a)}</div>`).join('')}
      <div class="panel table-responsive"><table class="table table-sm small align-middle mb-0">
        <thead><tr class="text-muted"><th class="fw-medium ps-3">Item</th><th class="fw-medium text-end">Qtd</th><th class="fw-medium text-end">Preço orçado</th>
          <th class="fw-medium text-end">Preço readequado</th><th class="fw-medium text-end">Desconto</th><th class="fw-medium text-end">Total</th><th class="fw-medium text-end pe-3">Teto</th></tr></thead>
        <tbody>${r.itens.map((i) => `<tr><td class="ps-3">${esc((i.codigo ? i.codigo + ' · ' : '') + (i.descricao || '').slice(0, 70))}</td><td class="text-end">${fmtNum(i.quantidade)} ${esc(i.unidade || '')}</td>
          <td class="text-end">${fmtR(i.precoUnit)}</td><td class="text-end fw-semibold" style="color:${i.abaixoCusto ? 'var(--red)' : 'var(--ink)'}">${fmtR(i.precoReadequado)}${i.abaixoCusto ? ' <i class="bi bi-exclamation-triangle" title="Abaixo do custo"></i>' : ''}</td>
          <td class="text-end">${fmtP(i.descontoItem)}</td><td class="text-end">${fmtR(i.totalReadequado)}</td><td class="text-end pe-3 text-muted">${i.referencia != null ? fmtR(i.referencia) : '—'}</td></tr>`).join('')}</tbody>
        <tfoot><tr class="fw-semibold"><td colspan="5" class="text-end">Total</td><td class="text-end" style="color:var(--brand)">${fmtR(r.total)}</td><td></td></tr></tfoot></table></div>`;
  }

  /* --- Custos pela SINAPI --- */
  async function abrirSinapi() {
    const box = $('#painelImport');
    box.classList.remove('d-none');
    box.innerHTML = `<div class="panel p-3">${loading(40)}</div>`;
    const bases = await api('/api/sinapi/bases').catch(() => []);
    if (!viva()) return;
    if (!bases.length) {
      box.innerHTML = `<div class="panel p-3"><div class="fw-semibold mb-1" style="color:var(--ink)">Custos pela SINAPI</div>
        <div class="text-muted small">Nenhuma base SINAPI foi carregada ainda. ${USUARIO.admin ? 'Envie o arquivo da Caixa em <a href="#admin">Administração → Base SINAPI</a>.' : 'Peça ao administrador do sistema para carregar a base do seu estado.'}</div></div>`;
      return;
    }
    const uf = O.licitacao?.uf;
    const rotulo = (b) => `${b.uf} · ${b.referencia.split('-').reverse().join('/')} · ${b.regime === 'desonerado' ? 'desonerado' : 'não desonerado'} (${fmtNum(b.composicoes)} composições, ${fmtNum(b.insumos)} insumos)`;
    const ordenadas = [...bases].sort((a, b) => (b.uf === uf) - (a.uf === uf) || b.referencia.localeCompare(a.referencia));
    box.innerHTML = `<div class="panel p-3"><div class="fw-semibold mb-1" style="color:var(--ink)">Preencher custos pela SINAPI</div>
      <div class="small text-muted mb-2">Usa o código de cada item (coluna Código) para buscar o custo unitário sem BDI. Itens de outras fontes (SICRO, composições próprias) não são alterados.</div>
      <div class="row g-2 align-items-end"><div class="col-lg-7"><select class="form-select form-select-sm" id="baseSin">${ordenadas.map((b, i) => `<option value="${i}">${esc(rotulo(b))}</option>`).join('')}</select></div>
        <div class="col-lg-3"><div class="form-check"><input class="form-check-input" type="checkbox" id="soVazios" checked><label class="form-check-label small" for="soVazios">Só itens sem custo</label></div></div>
        <div class="col-lg-2 d-grid"><button class="btn btn-sm btn-primary" id="aplicarSin">Aplicar</button></div></div>
      <div id="resSin" class="mt-2 small"></div></div>`;
    $('#aplicarSin').addEventListener('click', async () => {
      const b = ordenadas[Number($('#baseSin').value)];
      try {
        clearTimeout(timer);
        await api(`/api/orcamentos/${O.id}`, { method: 'PUT', body: { titulo: O.titulo, bdi: O.bdi, bdiMaterial: O.bdiMaterial, itens: O.itens, proposta: O.proposta } });
        const r = await api(`/api/orcamentos/${O.id}/sinapi`, { method: 'POST', body: { uf: b.uf, referencia: b.referencia, regime: b.regime, soVazios: $('#soVazios').checked } });
        Object.assign(O, { itens: r.orcamento.itens, calculo: r.orcamento.calculo, readequada: r.orcamento.readequada });
        desenharTabela(O.calculo);
        $('#resSin').innerHTML = `<span class="chip chip-brand">${r.preenchidos} custo(s) preenchido(s)</span> ${r.naoEncontrados.length ? `<span class="text-muted">Não encontrados nesta base: ${esc(r.naoEncontrados.slice(0, 20).join(', '))}${r.naoEncontrados.length > 20 ? '…' : ''}</span>` : ''}`;
      } catch (err) { $('#resSin').innerHTML = erro(err.message); }
    });
  }

  /* --- Edital (PDF) --- */
  function abaEdital() {
    $('#abaOrc').innerHTML = `
      <label class="soltar" id="zonaEdital">
        <input type="file" id="arqEdital" accept=".pdf,.zip,.xlsx,.csv,application/pdf,application/zip" multiple hidden>
        <i class="bi bi-cloud-arrow-up"></i>
        <div class="fw-semibold" style="color:var(--ink)">Arraste aqui o edital (PDF ou ZIP com os anexos)</div>
        <div class="small text-muted">ou clique para escolher. Pode mandar vários arquivos: edital, planilha em Excel, anexos. Lemos tudo e montamos a planilha sozinhos.</div>
      </label>
      <div id="lendoEdital" class="mt-2"></div>
      <div id="resEdital" class="mt-3"></div>`;
    const zona = $('#zonaEdital');
    const enviar = async (files) => {
      if (!files.length) return;
      const linhas = [];
      const status = () => { $('#lendoEdital').innerHTML = `<div class="panel p-3 small">${linhas.join('<br>')}</div>`; };
      let ultimo = null;
      for (const f of files) {
        if (f.size > 60 * 1024 * 1024) { linhas.push(`<span class="text-danger">${esc(f.name)}: maior que 60 MB</span>`); status(); continue; }
        linhas.push(`<span class="spinner-border spinner-border-sm"></span> Lendo <b>${esc(f.name)}</b>…`); status();
        try {
          const r = await fetch(`/api/orcamentos/${O.id}/pacote?` + new URLSearchParams({ nome: f.name }), { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream', 'X-Radar-Upload': '1' } });
          const d = await r.json(); if (!r.ok) throw new Error(d.erro);
          linhas[linhas.length - 1] = `<i class="bi bi-check-circle text-success"></i> <b>${esc(f.name)}</b>: ${d.arquivos.map((a) => `${esc(a.arquivo.split('/').pop())} (${esc(a.resultado)})`).join(' · ')}`;
          ultimo = d;
        } catch (err) { linhas[linhas.length - 1] = `<i class="bi bi-x-circle text-danger"></i> <b>${esc(f.name)}</b>: ${esc(err.message)}`; }
        status();
        if (!viva()) return;
      }
      if (ultimo) {
        Object.assign(O, { titulo: ultimo.orcamento.titulo, itens: ultimo.orcamento.itens, edital: ultimo.orcamento.edital, calculo: ultimo.orcamento.calculo, readequada: ultimo.orcamento.readequada });
        $('#oTitulo').value = O.titulo;
        O.ultimaLeitura = ultimo;
        desenharEdital();
      }
    };
    $('#arqEdital').addEventListener('change', (e) => enviar([...e.target.files]));
    zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('arrastando'); });
    zona.addEventListener('dragleave', () => zona.classList.remove('arrastando'));
    zona.addEventListener('drop', (e) => { e.preventDefault(); zona.classList.remove('arrastando'); enviar([...e.dataTransfer.files]); });
    if (O.edital || O.itens.length) desenharEdital();
    if (params.arquivos) { delete params.arquivos; }
  }

  async function desenharEdital() {
    const e = O.edital || { info: {}, exigencias: [] };
    const i = e.info || {};
    const c = O.calculo;
    const campo = (rot, v) => (v ? `<div class="col-6 col-lg-4"><div class="small text-muted">${rot}</div><div class="fw-medium" style="color:var(--ink)">${esc(v)}</div></div>` : '');
    const docs = await api('/api/documentos').catch(() => []);
    TIPOS_DOC ??= await api('/api/documentos/tipos').catch(() => ({}));
    if (!viva()) return;
    const situacaoDoc = (tipo) => {
      const meus = docs.filter((d) => d.tipo === tipo);
      if (!meus.length) return '<span class="chip chip-red"><i class="bi bi-x-circle"></i> Não está na sua pasta</span>';
      if (meus.some((d) => d.status === 'em_dia' || d.status === 'sem_validade')) return '<span class="chip chip-brand"><i class="bi bi-check-circle"></i> Em dia</span>';
      if (meus.some((d) => d.status === 'vencendo')) return '<span class="chip chip-amber"><i class="bi bi-exclamation-circle"></i> Vencendo</span>';
      return '<span class="chip chip-red"><i class="bi bi-x-circle"></i> Vencido</span>';
    };
    const valorEdital = i.valorEstimado || c.totais.referencia || c.totais.preco;
    const ax = O.anexos || {};
    const pecas = [
      `planilha com ${O.itens.length} itens`,
      ax.bdiEdital && `BDI ${fmtP(c.bdi)}`,
      ax.composicoes?.length && `${ax.composicoes.length} composições`,
      ax.cronograma && `cronograma de ${ax.cronograma.meses} meses`,
    ].filter(Boolean);
    const somaItens = c.totais.referencia ?? c.totais.preco;
    const confere = i.valorEstimado && somaItens ? Math.abs(somaItens - i.valorEstimado) < Math.max(1, i.valorEstimado * 0.0005) : null;
    const p = O.proposta || {};
    const emp = USUARIO.empresa || {};
    $('#resEdital').innerHTML = `
      ${O.itens.length ? `<div class="panel p-3 mb-3 pronto">
        <div class="d-flex flex-wrap align-items-center gap-3">
          <span class="ico tone-brand rounded-3 d-grid" style="width:44px;height:44px;place-items:center;font-size:1.3rem"><i class="bi bi-check2-circle"></i></span>
          <div class="flex-grow-1"><div class="fw-semibold" style="color:var(--ink)">Pronto: ${pecas.join(' · ')}</div>
            <div class="small" style="color:var(--ink)">Valor do edital: <b>${fmtR(valorEdital)}</b>${c.totais.custo ? ` · custo direto (sem BDI): ${fmtR(c.totais.custo)}` : ''}</div>
            <div class="small text-muted">${e.origemItens ? `Itens lidos de "${esc(e.origemItens.split('/').pop())}". ` : ''}${confere === true ? '<span class="text-success"><i class="bi bi-check-circle"></i> A soma confere com o valor estimado do edital.</span>' : confere === false ? `<span class="text-danger"><i class="bi bi-exclamation-triangle"></i> A soma dos itens (${fmtR(somaItens)}) não confere com o valor estimado do edital (${fmtR(i.valorEstimado)}). Confira os itens na aba Planilha.</span>` : 'Confira os itens na aba Planilha.'}</div></div>
          <button class="btn btn-sm btn-ghost" data-ir="planilha">Ver planilha</button>
        </div>
        ${(ax.avisos || []).map((a) => `<div class="alert alert-warning py-2 small mt-2 mb-0"><i class="bi bi-exclamation-triangle"></i> ${esc(a)}</div>`).join('')}
        <hr>
        <div class="fw-semibold mb-2" style="color:var(--ink)">Ganhou? Informe o resultado e baixe a proposta readequada</div>
        <form class="row g-2 align-items-end" id="fRapida">
          <div class="col-md-4"><div class="btn-group w-100" role="group">
            <input type="radio" class="btn-check" name="modo" id="mDesc" value="desconto" ${p.modo !== 'valor' ? 'checked' : ''}><label class="btn btn-outline-primary btn-sm" for="mDesc">Desconto (%)</label>
            <input type="radio" class="btn-check" name="modo" id="mValor" value="valor" ${p.modo === 'valor' ? 'checked' : ''}><label class="btn btn-outline-primary btn-sm" for="mValor">Valor final (R$)</label></div></div>
          <div class="col-md-3"><input class="form-control" type="number" step="0.01" min="0" name="numero" required placeholder="ex.: 12,5" value="${p.modo === 'valor' ? (p.valorFinal ?? '') : (p.desconto ?? '')}"></div>
          <div class="col-md-5 d-grid"><button class="btn btn-primary"><i class="bi bi-file-earmark-pdf"></i> Gerar proposta em PDF</button></div>
        </form>
        <div id="resRapida" class="mt-2"></div>
        ${emp.razao ? `<div class="small text-muted mt-2">Proponente no PDF: <b>${esc(emp.razao)}</b> · <a href="#" id="editEmp">alterar dados da empresa</a></div>`
          : '<div class="small mt-2"><i class="bi bi-info-circle"></i> <a href="#" id="editEmp">Preencha os dados da sua empresa</a> para saírem no cabeçalho e na assinatura do PDF.</div>'}
        <div id="boxEmp" class="d-none mt-2"></div>
      </div>` : ''}
      ${Object.keys(i).length ? `<div class="panel p-3 mb-3"><div class="fw-semibold mb-2" style="color:var(--ink)">Resumo do edital ${e.arquivo ? `<span class="small text-muted fw-normal">${esc(e.arquivo.split('/').pop())}</span>` : ''}</div>
        ${i.objeto ? `<p class="mb-3">${esc(i.objeto)}</p>` : ''}
        <div class="row g-3">${campo('Órgão', i.orgao)}${campo('Modalidade', [i.modalidade, i.numero && `nº ${i.numero}`].filter(Boolean).join(' '))}${campo('Sessão pública', i.sessao)}
          ${campo('Critério de julgamento', i.criterio)}${campo('Modo de disputa', i.modoDisputa)}${campo('Valor estimado', i.valorEstimado != null ? fmtR(i.valorEstimado) : '')}
          ${campo('BDI do edital', i.bdiEdital != null ? fmtP(i.bdiEdital) : '')}${campo('Garantia', i.garantia)}${campo('Capital/patrimônio mínimo', i.capitalMinimo)}${campo('Participação', i.exclusivoMeEpp ? 'Exclusiva para ME/EPP' : '')}</div></div>` : ''}
      ${e.exigencias?.length ? `<h2 class="section-title">Documentos de habilitação citados no edital</h2><div class="panel">${e.exigencias.map((x, k) => `<div class="d-flex flex-wrap align-items-center gap-3 p-3 ${k ? 'border-top' : ''}">
          <div class="flex-grow-1" style="min-width:220px"><div class="fw-semibold" style="color:var(--ink)">${esc(TIPOS_DOC[x.tipo]?.nome || x.tipo)}</div><div class="small text-muted">pág. ${x.pagina}: "${esc(String(x.trecho).slice(0, 160))}…"</div></div>
          <div class="ms-auto">${situacaoDoc(x.tipo)}</div></div>`).join('')}</div>
        <div class="small text-muted mt-2">Comparado com a sua pasta de <a href="#documentos">Documentos</a>. Confira a lista completa no edital.</div>` : ''}`;

    $('#resEdital').querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => { aba = b.dataset.ir; desenharAba(); }));
    const f = $('#fRapida');
    if (f) {
      const ajustarCampo = () => { f.numero.placeholder = f.modo.value === 'valor' ? `ex.: ${(valorEdital * 0.88).toFixed(2)}` : 'ex.: 12,5'; };
      f.querySelectorAll('[name=modo]').forEach((r) => r.addEventListener('change', () => { f.numero.value = ''; ajustarCampo(); }));
      ajustarCampo();
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const btn = ev.submitter; btn.disabled = true;
        const v = Number(String(f.numero.value).replace(',', '.'));
        O.proposta = f.modo.value === 'valor' ? { modo: 'valor', valorFinal: v, metodo: 'linear' } : { modo: 'desconto', desconto: v, metodo: 'linear' };
        try {
          clearTimeout(timer);
          const r = await api(`/api/orcamentos/${O.id}`, { method: 'PUT', body: { titulo: O.titulo, bdi: O.bdi, bdiMaterial: O.bdiMaterial, itens: O.itens, proposta: O.proposta } });
          O.calculo = r.calculo; O.readequada = r.readequada;
          const rd = r.readequada;
          if (!rd || rd.erro) throw new Error(rd?.erro || 'Não foi possível readequar');
          $('#resRapida').innerHTML = `<div class="alert alert-success mb-0 d-flex flex-wrap align-items-center gap-2"><div><b>Proposta pronta: ${fmtR(rd.total)}</b> ${Math.abs(rd.diferenca) < 0.005 ? '(fecha exatamente no valor)' : `(sobra de ${fmtR(rd.diferenca)})`} · desconto ${fmtP(rd.descontoGlobal)}</div>
            <div class="ms-auto d-flex gap-2"><a class="btn btn-sm btn-primary" href="/api/orcamentos/${O.id}/pdf?tipo=proposta" title="Planilha readequada${ax.bdiEdital ? ', BDI' : ''}${ax.composicoes?.length ? ', composições' : ''}${ax.cronograma ? ', cronograma' : ''}"><i class="bi bi-download"></i> PDF completo</a>
            <a class="btn btn-sm btn-ghost" href="/api/orcamentos/${O.id}/excel?tipo=proposta"><i class="bi bi-file-earmark-excel"></i> Excel</a>
            <button type="button" class="btn btn-sm btn-ghost" data-ir="proposta">Ver itens</button></div></div>
            ${rd.avisos.map((a) => `<div class="alert ${/inexequ|abaixo do custo/.test(a) ? 'alert-danger' : 'alert-warning'} py-2 mt-2 mb-0 small">${esc(a)}</div>`).join('')}
            <div class="small text-muted mt-2">O PDF e o Excel trazem: planilha orçamentária readequada${ax.bdiEdital ? ', composição do BDI' : ''}${ax.composicoes?.length ? `, ${ax.composicoes.length} composições de custo unitário readequadas` : ''}${ax.cronograma ? ', cronograma físico-financeiro readequado' : ''}.</div>`;
          $('#resRapida').querySelector('[data-ir]').addEventListener('click', () => { aba = 'proposta'; desenharAba(); });
          // baixa o PDF na hora
          const a = document.createElement('a'); a.href = `/api/orcamentos/${O.id}/pdf?tipo=proposta`; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
        } catch (err) { $('#resRapida').innerHTML = erro(err.message); } finally { btn.disabled = false; }
      });
    }
    $('#editEmp')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      const box = $('#boxEmp'); box.classList.toggle('d-none');
      box.innerHTML = formEmpresa(emp);
      ligarFormEmpresa(box, () => desenharEdital());
    });
  }


  desenharAba();
}


/* ---------- Roteador ---------- */
/* ---------- Importação: quem vende ao governo produtos que dá para trazer da China ---------- */
const IMP_STATUS = { novo: 'Novo', contatado: 'Contatado', respondeu: 'Respondeu', cliente: 'Cliente', descartado: 'Descartado' };
const impAbas = (ativa) => `<ul class="nav nav-pills mb-3 gap-1"><li class="nav-item"><a class="nav-link ${ativa === 'empresas' ? 'active' : ''}" href="#importacao"><i class="bi bi-building"></i> Empresas</a></li><li class="nav-item"><a class="nav-link ${ativa === 'produtos' ? 'active' : ''}" href="#importacao?aba=produtos"><i class="bi bi-box-seam"></i> Produtos e fornecedores</a></li><li class="nav-item"><a class="nav-link ${ativa === 'comparar' ? 'active' : ''}" href="#importacao?aba=comparar"><i class="bi bi-arrow-left-right"></i> Comparar preços</a></li></ul>`;
const impUsd = (v) => (v == null ? '—' : `US$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

async function pgImportacao(params) {
  view.innerHTML = `${cabecalho('Importação', 'Empresas que já vendem ao governo produtos que dá para trazer da China, e quanto elas deixam na mesa por não importar. Ofereça a sua assessoria com os números delas.')}<div id="abas"></div><div id="corpo">${loading(300)}</div>`;
  if (!USUARIO?.admin) { $('#corpo').innerHTML = erro('Área restrita ao administrador.'); return; }
  $('#abas').innerHTML = impAbas(params.aba === 'produtos' ? 'produtos' : params.aba === 'comparar' ? 'comparar' : 'empresas');
  return params.aba === 'produtos' ? impProdutos() : params.aba === 'comparar' ? impComparar(params) : impEmpresas(params);
}

function impJob(j) {
  const el = $('#impJob'); if (!el || !j) return;
  el.innerHTML = j.rodando ? `<span class="spinner-border spinner-border-sm"></span> ${esc(j.etapa)} · ${fmtNum(j.licitacoes)} licitações lidas · ${fmtNum(j.vendas)} vendas novas`
    : j.fim ? `Última busca: ${new Date(j.fim).toLocaleString('pt-BR')} · ${fmtNum(j.vendas)} vendas novas${j.erro ? ` · <span class="text-danger">${esc(j.erro)}</span>` : ''}` : '';
}

async function impEmpresas(params) {
  const viva = paginaViva();
  const f = { uf: params.uf || '', produto: params.produto || '', status: params.status || '', q: params.q || '', todas: params.todas === '1', ordem: params.ordem || 'mesa', excluidas: params.excluidas === '1', favoritas: params.favoritas === '1' };
  let r; try { r = await api(`/api/importacao/empresas?${new URLSearchParams({ uf: f.uf, produto: f.produto, status: f.status, q: f.q, todas: f.todas ? '1' : '', ordem: f.ordem, excluidas: f.excluidas ? '1' : '', favoritas: f.favoritas ? '1' : '' })}`); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  const opt = (o, v) => Object.entries(o).map(([k, n]) => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const ufs = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
  $('#corpo').innerHTML = `
    <div class="row g-3 mb-3">
      ${kpi('green', 'bi-cash-stack', fmtCompacto(r.totais.naMesa), 'Deixado na mesa (estimativa, 12 meses): o que essas empresas ganhariam a mais importando', '#importacao')}
      ${kpi('blue', 'bi-building', fmtNum(r.totais.empresas), 'Empresas que vendem produtos importáveis ao governo', '#importacao')}
      ${kpi('amber', 'bi-bag-check', fmtCompacto(r.totais.faturamento), 'Quanto elas venderam desses produtos', '#importacao')}
      ${kpi('red', 'bi-currency-dollar', `R$ ${Number(r.cambio).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, `Dólar PTAX. No Brasil = FOB × ${r.multiplicador}`, '#importacao?aba=produtos')}
    </div>
    <div class="panel p-3 mb-3">
      <form class="d-flex flex-wrap gap-2 align-items-center" id="impFiltro">
        <input class="form-control form-control-sm" style="max-width:220px" name="q" placeholder="Empresa ou CNPJ" value="${esc(f.q)}">
        <select class="form-select form-select-sm" style="width:auto" name="produto"><option value="">Todos os produtos</option>${impOpcoesPorSetor(r.produtos, f.produto)}</select>
        <select class="form-select form-select-sm" style="width:auto" name="uf"><option value="">Todas as UFs</option>${opt(Object.fromEntries(ufs.map((u) => [u, u])), f.uf)}</select>
        <select class="form-select form-select-sm" style="width:auto" name="status"><option value="">Todos os status</option>${opt(IMP_STATUS, f.status)}</select>
        <select class="form-select form-select-sm" style="width:auto" name="ordem" title="Ordenar">${opt({ mesa: 'Ordenar: mais dinheiro na mesa', vendeu: 'Ordenar: quem mais vendeu', margem: 'Ordenar: maior margem', vendas: 'Ordenar: mais vendas', recente: 'Ordenar: venda mais recente' }, f.ordem)}</select>
        <label class="small d-flex align-items-center gap-1"><input type="checkbox" name="todas" ${f.todas ? 'checked' : ''}> Mostrar também quem já importa</label>
        <label class="small d-flex align-items-center gap-1"><input type="checkbox" name="favoritas" ${f.favoritas ? 'checked' : ''}> <i class="bi bi-star-fill text-warning"></i> Só favoritas</label>
        <label class="small d-flex align-items-center gap-1"><input type="checkbox" name="excluidas" ${f.excluidas ? 'checked' : ''}> Ver excluídas</label>
        <button class="btn btn-sm btn-ghost"><i class="bi bi-funnel"></i> Filtrar</button>
        <button type="button" class="btn btn-sm btn-success ms-auto" id="impSeqBtn" title="Uma empresa por vez: abre o WhatsApp com a mensagem pronta e passa para a próxima"><i class="bi bi-whatsapp"></i> WhatsApp em sequência</button>
        <button type="button" class="btn btn-sm btn-primary" id="impProcurar"><i class="bi bi-search"></i> Buscar mais vendas no PNCP</button>
      </form>
      <div class="small text-muted mt-2" id="impJob"></div>
    </div>
    <div id="impSeqBox"></div>
    <details class="panel p-3 mb-3" id="impAuto"><summary class="fw-semibold"><i class="bi bi-envelope-paper"></i> Envio automático de e-mail <span class="badge ms-1" id="impAutoSelo"></span></summary><div class="mt-2" id="impAutoCorpo">${loading(60)}</div></details>
    <div class="small text-muted mb-2 d-flex flex-wrap align-items-center gap-2"><span class="flex-grow-1">Quem <b>provavelmente já importa</b> fica escondido: nome com import/export/trading ou atividade de importação na Receita, e as que você marcar como "já importa". <span class="badge text-bg-warning">pode importar</span> = vende quase pelo custo de importar. O sistema consulta a Receita de 15 empresas por hora sozinho. A lista oficial de importadoras por CNPJ não é mais pública, então confirme na conversa.</span>
      <button type="button" class="btn btn-sm btn-ghost" id="impVerificar"><i class="bi bi-search"></i> Verificar agora</button></div>
    <div id="impLista">${r.empresas.length ? r.empresas.map(impCartao).join('') : `<div class="panel p-4 text-center text-muted">Nenhuma empresa ainda. Clique em <b>Buscar mais vendas no PNCP</b>: o sistema lê as licitações encerradas dos produtos do catálogo e encontra quem venceu.</div>`}</div>`;
  impJob(r.job);
  $('#impFiltro [name="ordem"]').addEventListener('change', () => $('#impFiltro').requestSubmit());
  $('#impFiltro').addEventListener('submit', (e) => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); location.hash = `importacao?${new URLSearchParams({ ...d, todas: d.todas ? '1' : '', excluidas: d.excluidas ? '1' : '', favoritas: d.favoritas ? '1' : '' })}`; });
  $('#impVerificar')?.addEventListener('click', async (e) => { e.target.disabled = true; try { await api('/api/importacao/verificar', { method: 'POST' }); toast('Consultando a Receita de até 40 empresas em segundo plano. Atualize a lista em alguns minutos.'); } catch (x) { toast(x.message); e.target.disabled = false; } });
  const acompanhar = async () => { if (!viva()) return; const j = await api('/api/importacao/job').catch(() => null); impJob(j); if (j?.rodando) setTimeout(acompanhar, 3000); else if (j?.vendas) toast(`Busca concluída: ${j.vendas} vendas novas. Atualize a lista (F5).`); };
  if (r.job?.rodando) setTimeout(acompanhar, 3000);
  $('#impProcurar').addEventListener('click', async () => { impJob(await api('/api/importacao/procurar', { method: 'POST', body: { produtos: f.produto ? [f.produto] : [], uf: f.uf } })); setTimeout(acompanhar, 2000); });
  $('#impLista').addEventListener('click', impAcoes);
  impSequencia(r.empresas, viva);
  impAutoPainel();
  $('#impLista').addEventListener('change', async (e) => {
    const s = e.target.closest('[data-imp-status]'); if (!s) return;
    await api(`/api/importacao/empresas/${s.dataset.impStatus}`, { method: 'PUT', body: { status: s.value } }).then(() => toast('Status atualizado')).catch((x) => toast(x.message));
  });
}

// WhatsApp em sequência (Importação): uma empresa por vez, com a mensagem pronta; marca como contatada e passa para a próxima
function impSequencia(empresas, viva) {
  const box = $('#impSeqBox'); if (!box) return;
  let seq = null;
  const cel = (e) => (e.contato?.celulares || []).map(celularWhats).find(Boolean) || '';
  const desenhar = async () => {
    if (!seq) { box.innerHTML = ''; return; }
    if (seq.i >= seq.fila.length) {
      box.innerHTML = `<div class="alert alert-success d-flex align-items-center gap-2"><i class="bi bi-check2-circle fs-5"></i><div class="flex-grow-1">Sequência terminada: <b>${seq.enviados}</b> aberta(s) e marcada(s) como contatada(s), ${seq.pulados} pulada(s).</div><button class="btn btn-sm btn-ghost" data-iseq="fechar">Fechar</button></div>`;
      return;
    }
    const e = seq.fila[seq.i];
    box.innerHTML = `<div class="panel p-3 mb-3">${loading(40)}</div>`;
    try { seq.m = await api(`/api/importacao/empresas/${e.cnpj}/mensagem`); } catch (x) { seq.m = null; toast(x.message); seq.pulados++; seq.i++; return desenhar(); }
    if (!seq || !viva()) return;
    const c = e.contato || {};
    box.innerHTML = `<div class="panel p-3 mb-3" style="border:2px solid #25d366">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
        <span class="fw-semibold" style="color:var(--ink)"><i class="bi bi-whatsapp text-success"></i> Em sequência — ${seq.i + 1} de ${seq.fila.length}</span>
        <span class="small text-muted">${seq.enviados} aberta(s) · ${seq.pulados} pulada(s)</span>
        <button class="btn btn-sm btn-ghost ms-auto" data-iseq="parar"><i class="bi bi-x-lg"></i> Parar</button></div>
      <div class="fw-semibold">${e.favorita ? '<i class="bi bi-star-fill text-warning"></i> ' : ''}${esc(c.fantasia || e.empresa)} <span class="small text-muted">· ${esc(e.ufs || '')} · vendeu ${fmtR(e.faturamento)} · na mesa ${fmtR(e.naMesa)}</span></div>
      <div class="input-group input-group-sm my-2" style="max-width:460px"><span class="input-group-text">Celular</span><input class="form-control" id="iseqTel" value="${esc(fmtTel(cel(e)))}">
        <select class="form-select" id="iseqModo" style="max-width:190px">${Object.entries(ABRIR_WA).map(([k, t]) => `<option value="${k}" ${k === modoWhats() ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <textarea class="form-control form-control-sm" rows="9" id="iseqTexto">${esc(seq.m.texto)}</textarea>
      <div class="d-flex flex-wrap gap-2 mt-2">
        <button class="btn btn-success" data-iseq="enviar"><i class="bi bi-whatsapp"></i> Abrir no WhatsApp e ir para a próxima</button>
        <button class="btn btn-ghost" data-iseq="pular">Pular</button>
        <button class="btn btn-ghost text-danger" data-iseq="descartar">Descartar empresa</button></div>
      <div class="form-text">Quando a conversa abrir, aperte <b>Enter</b> no WhatsApp para enviar e volte para esta aba: a próxima empresa já estará aqui.</div></div>`;
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-iseq]'); if (!b) return;
    if (b.dataset.iseq === 'fechar') { seq = null; desenhar(); return; }
    if (b.dataset.iseq === 'parar') { seq = null; desenhar(); return; }
    if (!seq) return;
    const e = seq.fila[seq.i];
    if (b.dataset.iseq === 'enviar') {
      const tel = celularWhats($('#iseqTel').value);
      if (!tel) { alert('Esse número não é de celular. Corrija ou clique em Pular.'); return; }
      const modo = $('#iseqModo').value;
      try { localStorage.setItem('modoWhats2', modo); } catch { /* sem armazenamento */ }
      abrirWhats(linkWhats(tel, $('#iseqTexto').value, modo), modo);
      await api(`/api/importacao/empresas/${e.cnpj}`, { method: 'PUT', body: { status: 'contatado' } }).catch(() => {});
      const card = $(`[data-imp="${e.cnpj}"]`); const sel = card && $('[data-imp-status]', card); if (sel) sel.value = 'contatado';
      seq.enviados++;
    } else if (b.dataset.iseq === 'descartar') {
      await api(`/api/importacao/empresas/${e.cnpj}`, { method: 'PUT', body: { status: 'descartado' } }).catch(() => {});
      seq.pulados++;
    } else seq.pulados++;
    seq.i++;
    desenhar();
  });
  $('#impSeqBtn')?.addEventListener('click', () => {
    const fila = empresas.filter((e) => e.status === 'novo' && !e.excluida && cel(e));
    if (!fila.length) { alert('Não há empresas novas com celular nesta lista. Use "Buscar contato" nos cards ou mude os filtros.'); return; }
    seq = { fila, i: 0, enviados: 0, pulados: 0 };
    desenhar();
  });
}

async function impAutoPainel() {
  const el = $('#impAutoCorpo'); if (!el) return;
  let a; try { a = await api('/api/importacao/auto'); } catch (e) { el.innerHTML = erro(e.message); return; }
  const c = a.config;
  $('#impAutoSelo').className = `badge ms-1 ${c.ativo ? 'text-bg-success' : 'text-bg-secondary'}`; $('#impAutoSelo').textContent = c.ativo ? 'ligado' : 'desligado';
  el.innerHTML = `<div class="small text-muted mb-2">De segunda a sexta, das 8h às 18h, o sistema manda o e-mail pronto (com os números da empresa e o link para sair da lista) para as empresas da lista que passam nos filtros abaixo. Ele busca o e-mail na Receita quando falta, nunca manda duas vezes para a mesma empresa e marca a empresa como <b>Contatado</b>. Quem pede para sair não recebe mais. WhatsApp continua um clique por empresa (o automático só é permitido pela API oficial).</div>
    <form class="row g-2 align-items-end" id="impAutoForm">
      <div class="col-12"><label class="d-flex align-items-center gap-2"><input type="checkbox" name="ativo" ${c.ativo ? 'checked' : ''}> <b>Ligar o envio automático</b></label></div>
      <div class="col-6 col-md-3"><label class="small text-muted">E-mails por dia</label><input class="form-control form-control-sm" name="limiteDia" inputmode="numeric" value="${c.limiteDia}"></div>
      <div class="col-6 col-md-3"><label class="small text-muted">Margem mínima (%)</label><input class="form-control form-control-sm" name="margemMin" inputmode="decimal" value="${c.margemMin}"></div>
      <div class="col-6 col-md-3"><label class="small text-muted">Na mesa mínimo (R$)</label><input class="form-control form-control-sm" name="naMesaMin" inputmode="decimal" value="${c.naMesaMin}"></div>
      <div class="col-6 col-md-3"><label class="small text-muted">Lembrete depois de (dias)</label><input class="form-control form-control-sm" name="lembreteDias" inputmode="numeric" value="${c.lembreteDias ?? 5}" title="0 = sem lembrete"></div>
      <div class="col-12 col-md-3 d-flex gap-2"><button class="btn btn-sm btn-primary flex-grow-1">Salvar</button></div>
      <div class="col-12 small text-muted">Lembrete: quem não respondeu recebe um 2º e-mail curto, na mesma conversa, depois desses dias (só um; 0 = não manda). Quem responde vai sozinho para o <a href="#funil">Funil</a>.</div>
    </form>
    <div class="small mt-2"><b>${fmtNum(a.fila)}</b> empresa(s) na fila agora · enviados hoje: <b>${fmtNum(a.enviadosHoje)}</b> de ${fmtNum(c.limiteDia)} · automáticos no total: ${fmtNum(a.totalAutomaticos)} · lembretes na fila: ${fmtNum(a.lembretesNaFila || 0)} (enviados: ${fmtNum(a.lembretesEnviados || 0)})${a.ultimaRodada ? ` · última rodada ${new Date(a.ultimaRodada).toLocaleString('pt-BR')}` : ''}</div>
    ${a.erro ? `<div class="alert alert-warning py-1 px-2 small mt-2 mb-0">${esc(a.erro)}</div>` : ''}
    <div class="small mt-2">${a.caixa?.configurada ? `<i class="bi bi-inbox text-success"></i> Respostas ligadas sozinhas: o sistema lê a sua caixa de entrada a cada 15 min e marca <b>Respondeu</b> (ou tira da lista quem pede para sair)${a.caixa.ultima ? ` · última leitura ${new Date(a.caixa.ultima).toLocaleString('pt-BR')}` : ''}.${a.caixa.erro ? ` <span class="text-danger">${esc(a.caixa.erro)}</span>` : ''}` : '<i class="bi bi-inbox text-warning"></i> Para as respostas ligarem sozinhas, falta a leitura da caixa de entrada: no Railway, IMAP_HOST, IMAP_USER e IMAP_PASS (no Gmail: imap.gmail.com, o seu e-mail e uma senha de app). É a mesma leitura usada pela Prospecção.'}</div>
    ${a.ultimos?.length ? `<div class="small text-muted mt-2">Últimos: ${a.ultimos.map((x) => `${esc(x.empresa)} (${esc(x.para)})${x.lembrete ? ' — lembrete' : ''}`).join(' · ')}</div>` : ''}
    ${c.ativo ? '<button class="btn btn-sm btn-ghost mt-2" id="impAutoAgora"><i class="bi bi-send"></i> Mandar o lote de hoje agora</button>' : ''}`;
  $('#impAutoForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); d.ativo = !!d.ativo;
    if (d.ativo && !confirm(`Ligar o envio automático? Até ${d.limiteDia} e-mails por dia, de segunda a sexta, para as empresas da fila.`)) return;
    try { await api('/api/importacao/auto', { method: 'PUT', body: d }); toast(d.ativo ? 'Envio automático ligado' : 'Envio automático desligado'); impAutoPainel(); } catch (x) { toast(x.message); }
  });
  $('#impAutoAgora')?.addEventListener('click', async (e) => {
    if (!confirm('Mandar agora os e-mails que faltam hoje (até o limite do dia)?')) return;
    e.target.disabled = true;
    try { const r = await api('/api/importacao/auto/agora', { method: 'POST' }); toast(r.erro ? r.erro : `Enviados hoje: ${r.enviadosHoje}`); impAutoPainel(); } catch (x) { toast(x.message); e.target.disabled = false; }
  });
}

function impRaiox(r) {
  const t = r.totais, ab = r.abertas || { exemplos: [] }, v = r.vendas || {};
  const SIT = { pendente: ['chip-amber', 'Reajuste a receber'], em_breve: ['', 'Reajuste em breve'], concedido: ['', 'Reajuste já concedido'], sem_direito: ['', 'Menos de 1 ano'], encerrado: ['', 'Encerrado'] };
  return `<div class="raiox mt-3">
    <div class="d-flex flex-wrap align-items-center gap-2 mb-2"><b><i class="bi bi-search"></i> Raio-X da empresa</b>
      <span class="small text-muted">${esc(r.empresa?.atividade || '')}${r.empresa?.cidade ? ` · ${esc(r.empresa.cidade)}/${esc(r.empresa.uf)}` : ''}</span>
      <button class="btn btn-sm btn-ghost ms-auto" data-imp-acao="rx-atualizar"><i class="bi bi-arrow-clockwise"></i> Atualizar</button></div>
    <div class="raiox-kpis">
      <div><span>${fmtNum(t.contratos)}</span>contratos públicos${t.valor ? ` · ${fmtR(t.valor)}` : ''}</div>
      <div><span>${fmtNum(t.ativos)}</span>vigentes agora</div>
      <div><span>${fmtR(v.total || 0)}</span>vendido em ${fmtNum(v.itens || 0)} itens de licitação (${fmtNum(v.orgaos || 0)} órgãos)</div>
      <div><span>${fmtNum(ab.total || 0)}</span>licitações abertas no ramo${ab.uf ? ` em ${esc(ab.uf)}` : ''}</div>
    </div>
    ${v.porAno?.length ? `<div class="small mt-2"><b>Vendas por ano:</b> ${v.porAno.map((x) => `${esc(x.ano)}: ${fmtR(x.total)} (${fmtNum(x.itens)} itens)`).join(' · ')}</div>` : ''}
    ${t.comReajuste ? `<div class="small mt-2 text-success"><i class="bi bi-graph-up-arrow"></i> ${t.comReajuste} contrato(s) com reajuste provável${t.valorReajuste ? ` (~${fmtR(t.valorReajuste)})` : ''}: dá para oferecer o pedido de reajuste também.</div>` : ''}
    <div class="small fw-semibold mt-3 mb-1"><i class="bi bi-file-earmark-text"></i> Contratos no PNCP</div>
    ${r.erroContratos ? '<div class="small text-danger">O PNCP não respondeu agora. Toque em "Atualizar" daqui a pouco.</div>'
      : r.contratos.length ? r.contratos.slice(0, 25).map((x) => { const sit = x.analise && SIT[x.analise.situacao]; return `<div class="raiox-item">
        <div class="d-flex flex-wrap gap-2 align-items-baseline"><b>${esc(x.orgao)}</b><span class="text-muted">${esc(x.municipio)}/${esc(x.uf)}</span><span class="ms-auto fw-semibold">${fmtR(x.valor)}</span></div>
        <div class="text-muted">${esc(x.objeto.slice(0, 180))}${x.objeto.length > 180 ? '…' : ''}</div>
        <div class="d-flex flex-wrap gap-2 align-items-center mt-1"><span class="chip ${x.ativo ? 'chip-green' : ''}">${x.ativo ? 'Vigente' : 'Encerrado'} · ${fmtDia(x.inicio || x.assinatura)} a ${fmtDia(x.fim)}</span>
          ${sit ? `<span class="chip ${sit[0]}">${sit[1]}</span>` : ''}<a href="${esc(x.link)}" target="_blank" rel="noopener">PNCP</a></div></div>`; }).join('')
      : '<div class="small text-muted">Nenhum contrato desta empresa publicado no PNCP.</div>'}
    ${v.principais?.length ? `<div class="small fw-semibold mt-3 mb-1"><i class="bi bi-bag-check"></i> Maiores vendas em itens de licitação</div>
      ${v.principais.map((x) => `<div class="raiox-item"><div class="d-flex gap-2"><span style="white-space:pre-line">${esc(x.descricao)}</span><span class="ms-auto fw-semibold text-nowrap">${fmtR(x.total)}</span></div>
        <div class="text-muted">${fmtNum(x.quantidade)} ${esc(String(x.unidade || 'un').toLowerCase())} × ${fmtR(x.valor_homologado)} · ${esc(x.orgao || '')}${x.uf ? `/${esc(x.uf)}` : ''} · ${fmtDia(String(x.data || '').slice(0, 10))}${x.licitacao_id ? ` · <a href="#licitacao?id=${encodeURIComponent(x.licitacao_id)}" target="_blank" rel="noopener"><i class="bi bi-file-earmark-text"></i> Ver itens e edital</a>` : ''}${x.link ? ` · <a href="${esc(x.link)}" target="_blank" rel="noopener">PNCP</a>` : ''}</div></div>`).join('')}` : ''}
    ${ab.exemplos?.length ? `<div class="small fw-semibold mt-3 mb-1"><i class="bi bi-megaphone"></i> Licitações abertas para ${esc(ab.rotulo || 'o ramo dela')}</div>
      ${ab.exemplos.map((x) => `<a class="raiox-item d-block text-reset text-decoration-none" href="#licitacao?id=${encodeURIComponent(x.id)}"><div class="d-flex gap-2"><span>${esc(x.objeto)}</span><span class="ms-auto fw-semibold text-nowrap">${x.valor ? fmtR(x.valor) : ''}</span></div>
        <div class="text-muted">${esc(x.orgao)} · ${esc(x.municipio)}/${esc(x.uf)}${x.encerramento ? ` · até ${fmtData(x.encerramento)}` : ''}</div></a>`).join('')}` : ''}
  </div>`;
}

function impSelos(e) {
  const i = e.importa || {}, dica = esc((i.motivos || []).join(' · '));
  return (i.nivel === 'provavel' && !e.jaImporta ? `<span class="badge text-bg-secondary" title="${dica}">provável importadora</span> ` : '')
    + (i.nivel === 'possivel' ? `<span class="badge text-bg-warning" title="${dica}">pode importar</span> ` : '')
    + (i.fabricante ? `<span class="badge text-bg-light" title="${esc(e.contato?.atividade || '')}">fabricante</span> ` : '');
}

function impCartao(e) {
  const c = e.contato || {};
  const tel = (c.celulares || [])[0];
  return `<div class="panel p-3 mb-2" data-imp="${e.cnpj}">
    <div class="d-flex flex-wrap gap-3 align-items-start">
      <div class="flex-grow-1" style="min-width:260px">
        <div class="fw-semibold">${e.favorita ? '<i class="bi bi-star-fill text-warning" title="Favorita"></i> ' : ''}${esc(c.fantasia || e.empresa)} ${e.porte ? `<span class="badge text-bg-light">${esc(e.porte)}</span>` : ''} ${e.excluida ? '<span class="badge text-bg-dark">excluída</span> ' : ''}${e.jaImporta ? '<span class="badge text-bg-secondary">já importa</span> ' : ''}${impSelos(e)}</div>
        <div class="small text-muted">CNPJ ${esc(e.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5'))} · ${esc(e.ufs)} · ${fmtNum(e.vendas)} vendas para ${fmtNum(e.orgaos)} órgão(s) · última em ${esc(String(e.ultima || '').split('-').reverse().join('/'))}</div>
        <div class="small mt-1">Vendeu <b>${fmtR(e.faturamento)}</b> ao governo nestes produtos:</div>
        <div class="d-flex flex-column gap-1 mt-1">${e.produtos.slice(0, 4).map((p) => { const cor = p.conferir || p.margemPct == null ? 'text-muted' : p.margemPct >= 30 ? 'text-success' : p.margemPct > 0 ? 'text-warning' : 'text-danger';
          return `<div class="small border rounded px-2 py-1"><b>${esc(p.nome)}</b> · ${fmtNum(p.quantidade)} un · vendeu a <b>${fmtR(p.precoMedio)}</b>/un · no Brasil (FOB × 2) ${p.custoMedio ? `<b>${fmtR(p.custoMedio)}</b>` : '—'} · margem <b class="${cor}">${p.conferir ? 'cotar antes' : p.margemPct == null ? '—' : `${p.margemPct}% (${fmtR(p.precoMedio - p.custoMedio)}/un)`}</b></div>`; }).join('')}${e.produtos.length > 4 ? `<div class="small text-muted">+ ${e.produtos.length - 4} produto(s) no Comparativo</div>` : ''}</div>
        ${e.resposta ? `<div class="small mt-2 p-2 rounded ${e.resposta.tipo === 'resposta' ? 'border border-success' : e.resposta.tipo === 'sair' ? 'border border-danger' : 'border border-warning'}" style="background:var(--brand-50,#ecfdf9)">
          <b>${e.resposta.tipo === 'resposta' ? '<i class="bi bi-reply-fill text-success"></i> Respondeu' : e.resposta.tipo === 'sair' ? '<i class="bi bi-x-circle text-danger"></i> Pediu para não receber mais' : '<i class="bi bi-exclamation-triangle text-warning"></i> E-mail voltou'}</b>
          <span class="text-muted">· ${esc(new Date(e.resposta.data).toLocaleString('pt-BR'))}${e.resposta.de && e.resposta.tipo !== 'voltou' ? ` · ${esc(e.resposta.de)}` : ''}</span>
          ${e.resposta.trecho ? `<div class="mt-1" style="white-space:pre-line">${esc(String(e.resposta.trecho).slice(0, 400))}</div>` : ''}</div>` : ''}
        ${c.email || c.telefones?.length ? `<div class="small mt-1"><i class="bi bi-person-lines-fill"></i> ${[c.email && esc(c.email), ...(c.telefones || []).map((t) => esc(t))].filter(Boolean).join(' · ')}${c.emailFonte ? ` <span class="text-muted">(e-mail: ${esc(c.emailFonte)})</span>` : ''}${c.site ? ` · <a href="${esc(c.site)}" target="_blank" rel="noopener">site</a>` : ''}${c.instagram ? ` · <a href="${esc(c.instagram)}" target="_blank" rel="noopener">Instagram</a>` : ''}</div>`
          : c.fontes ? '<div class="small mt-1 text-muted"><i class="bi bi-person-x"></i> Nenhuma fonte pública (SICAF, Receita, site) tem e-mail ou telefone desta empresa. Procure no Google ou no Instagram.</div>' : ''}
      </div>
      <div class="text-end"><div class="small text-muted">deixa na mesa (estimativa)</div><div class="fs-4 fw-bold" style="color:var(--brand,#0f766e)">${fmtR(e.naMesa)}</div>${e.margemPct != null ? `<div class="small">margem média <b class="${e.margemPct >= 30 ? 'text-success' : e.margemPct > 0 ? 'text-warning' : 'text-danger'}">${e.margemPct}%</b></div>` : ''}</div>
    </div>
    <div class="d-flex flex-wrap gap-2 mt-2 align-items-center">
      <button class="btn btn-sm btn-ghost" data-imp-acao="abrir"><i class="bi bi-table"></i> Comparativo</button>
      <button class="btn btn-sm btn-ghost" data-imp-acao="itens" title="Todos os itens que ela vendeu ao governo, com a descrição completa"><i class="bi bi-list-ul"></i> Itens</button>
      <button class="btn btn-sm btn-ghost" data-imp-acao="raiox" title="Contratos da empresa no PNCP, quanto ela já vendeu ao governo e licitações abertas no ramo dela"><i class="bi bi-search"></i> Raio-X</button>
      <button class="btn btn-sm btn-success" data-imp-acao="msg"><i class="bi bi-chat-dots"></i> Mensagem</button>
      <a class="btn btn-sm btn-ghost" href="/api/importacao/empresas/${e.cnpj}/estudo.pdf" download><i class="bi bi-file-earmark-pdf"></i> Estudo (PDF)</a>
      ${c.email || c.telefones?.length ? '' : '<button class="btn btn-sm btn-ghost" data-imp-acao="contato"><i class="bi bi-telephone"></i> Buscar contato</button>'}
      ${tel ? '' : `<a class="btn btn-sm btn-ghost" target="_blank" rel="noopener" href="https://www.google.com/search?q=${encodeURIComponent(`"${c.fantasia || e.empresa}" ${c.cidade || ''} whatsapp telefone`)}"><i class="bi bi-google"></i> Google</a>`}
      ${c.instagram ? '' : `<a class="btn btn-sm btn-ghost" target="_blank" rel="noopener" href="https://www.google.com/search?q=${encodeURIComponent(`site:instagram.com "${c.fantasia || e.empresa}" ${c.cidade || ''}`)}"><i class="bi bi-instagram"></i> Instagram</a>`}
      ${tel ? `<a class="btn btn-sm btn-ghost" target="_blank" rel="noopener" href="https://wa.me/55${esc(tel)}"><i class="bi bi-whatsapp"></i> ${esc(tel)}</a>` : ''}
      ${e.funil ? `<a class="btn btn-sm btn-outline-primary" href="#funil?etapa=${['fechado', 'perdido'].includes(e.funil.etapa) ? e.funil.etapa : 'ativos'}&abrir=${e.funil.leadId}"><i class="bi bi-funnel"></i> No Funil${e.funil.etapaNome ? `: ${esc(e.funil.etapaNome)}` : ''}</a>`
        : '<button class="btn btn-sm btn-outline-primary" data-imp-acao="funil"><i class="bi bi-funnel"></i> Levar para o Funil</button>'}
      <button class="btn btn-sm btn-ghost" data-imp-acao="importa">${e.jaImporta ? '<i class="bi bi-arrow-counterclockwise"></i> Não importa' : '<i class="bi bi-airplane"></i> Já importa'}</button>
      <button class="btn btn-sm btn-ghost" data-imp-acao="favorita" title="Marcar para acompanhar: fica no topo e nunca some da lista">${e.favorita ? '<i class="bi bi-star-fill text-warning"></i> Favorita' : '<i class="bi bi-star"></i> Favorito'}</button>
      <button class="btn btn-sm btn-ghost ${e.excluida ? '' : 'text-danger'}" data-imp-acao="excluir" title="${e.excluida ? 'Voltar para a lista' : 'Tirar da lista (dá para ver em “Ver excluídas”)'}">${e.excluida ? '<i class="bi bi-arrow-counterclockwise"></i> Restaurar' : '<i class="bi bi-trash"></i> Excluir'}</button>
      <select class="form-select form-select-sm ms-auto" style="width:auto" data-imp-status="${e.cnpj}">${Object.entries(IMP_STATUS).map(([k, n]) => `<option value="${k}" ${k === e.status ? 'selected' : ''}>${n}</option>`).join('')}</select>
    </div>
    <div data-imp-painel></div>
  </div>`;
}

function impTabela(e) {
  return `<div class="table-responsive mt-2"><table class="table table-sm small align-middle mb-1">
    <thead><tr><th>Produto</th><th class="text-end">Qtd.</th><th class="text-end">Preço vendido</th><th class="text-end">FOB China</th><th class="text-end">No Brasil (FOB × 2)</th><th class="text-end">Margem</th><th class="text-end">Na mesa</th></tr></thead>
    <tbody>${e.produtos.map((p) => `<tr><td>${esc(p.nome)}${p.china?.fonte === 'cotacao' ? ' <span class="badge text-bg-success">sua cotação</span>' : ''}${p.china?.fornecedor ? `<div class="text-muted">${esc(p.china.fornecedor)}</div>` : ''}</td>
      <td class="text-end">${fmtNum(p.quantidade)}</td><td class="text-end">${fmtR(p.precoMedio)}</td>
      <td class="text-end">${p.china?.fobUsd ? `${impUsd(p.china.fobUsd)}<div class="text-muted">${fmtR(p.china.fobBrl)}</div>` : '—'}</td>
      <td class="text-end">${fmtR(p.custoMedio)}</td>
      <td class="text-end ${p.margemPct == null ? '' : p.margemPct >= 30 ? 'text-success' : p.margemPct > 0 ? 'text-warning' : 'text-danger'}">${p.margemPct == null || p.conferir ? '—' : `${p.margemPct}%`}</td>
      <td class="text-end fw-semibold">${p.conferir ? '<span class="badge text-bg-warning" title="O preço médio do NCM ficou muito abaixo do vendido: provavelmente outro padrão de produto. Coloque a sua cotação em Produtos e fornecedores.">cotar antes</span>' : fmtR(p.naMesa)}</td></tr>
      ${p.exemplos.map((x) => `<tr class="text-muted"><td colspan="7" class="ps-3" style="font-size:.75rem">↳ ${esc(String(x.data).split('-').reverse().join('/'))} · ${esc(x.orgao)} (${esc(x.municipio)}/${esc(x.uf)}) · ${fmtNum(x.quantidade)} ${esc(x.unidade || 'un')} × ${fmtR(x.valorUnit)} — ${esc(String(x.descricao))} ${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">PNCP</a>` : ''}</td></tr>`).join('')}`).join('')}</tbody></table></div>
    <div class="small text-muted">FOB = preço médio por kg que as empresas brasileiras pagaram à China por esse NCM (Comex Stat, 12 meses) × peso típico, ou a sua cotação. No Brasil = FOB × 2. São estimativas: a conta exata sai com a cotação.</div>`;
}

async function impAcoes(ev) {
  const b = ev.target.closest('[data-imp-acao]'); if (!b) return;
  const card = b.closest('[data-imp]'), cnpj = card.dataset.imp, painel = $('[data-imp-painel]', card), acao = b.dataset.impAcao;
  try {
    if (acao === 'abrir') {
      if (painel.dataset.aberto === 'tab') { painel.innerHTML = ''; painel.dataset.aberto = ''; return; }
      painel.innerHTML = loading(80); painel.innerHTML = impTabela(await api(`/api/importacao/empresas/${cnpj}`)); painel.dataset.aberto = 'tab';
    } else if (acao === 'msg') {
      if (painel.dataset.aberto === 'msg') { painel.innerHTML = ''; painel.dataset.aberto = ''; return; }
      painel.innerHTML = loading(80);
      const m = await api(`/api/importacao/empresas/${cnpj}/mensagem`);
      painel.dataset.aberto = 'msg';
      painel.innerHTML = `<div class="raiox mt-2">
        <label class="small text-muted">Assunto</label><input class="form-control form-control-sm mb-2" data-imp-campo="assunto" value="${esc(m.assunto)}">
        <textarea class="form-control form-control-sm" rows="14" data-imp-campo="texto">${esc(m.texto)}</textarea>
        <div class="d-flex flex-wrap gap-2 mt-2">
          ${m.whatsapp ? `<a class="btn btn-sm btn-success" data-imp-acao="wa" target="_blank" rel="noopener" href="${esc(m.whatsapp)}"><i class="bi bi-whatsapp"></i> WhatsApp</a>` : '<span class="small text-muted align-self-center">Sem celular no cadastro.</span>'}
          ${m.email ? `<button class="btn btn-sm btn-primary" data-imp-acao="email"><i class="bi bi-envelope"></i> Enviar e-mail para ${esc(m.email)}</button>` : '<button class="btn btn-sm btn-ghost" data-imp-acao="contato"><i class="bi bi-telephone"></i> Buscar contato</button>'}
          <button class="btn btn-sm btn-ghost" data-imp-acao="copiar"><i class="bi bi-clipboard"></i> Copiar</button>
        </div></div>`;
    } else if (acao === 'wa') {
      const t = $('[data-imp-campo="texto"]', card).value; b.href = b.href.replace(/text=.*$/, `text=${encodeURIComponent(t)}`);
      api(`/api/importacao/empresas/${cnpj}`, { method: 'PUT', body: { status: $('[data-imp-status]', card).value === 'novo' ? 'contatado' : $('[data-imp-status]', card).value } }).then(() => { const s = $('[data-imp-status]', card); if (s.value === 'novo') s.value = 'contatado'; }).catch(() => {});
      return;
    } else if (acao === 'copiar') {
      await navigator.clipboard.writeText($('[data-imp-campo="texto"]', card).value); toast('Mensagem copiada');
    } else if (acao === 'email') {
      if (!confirm('Enviar este e-mail agora?')) return;
      b.disabled = true;
      const r = await api(`/api/importacao/empresas/${cnpj}/email`, { method: 'POST', body: { assunto: $('[data-imp-campo="assunto"]', card).value, texto: $('[data-imp-campo="texto"]', card).value } });
      toast(`E-mail enviado para ${r.para}`); const s = $('[data-imp-status]', card); if (s.value === 'novo') s.value = 'contatado';
    } else if (acao === 'contato') {
      b.disabled = true; b.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Buscando…';
      const c = await api(`/api/importacao/empresas/${cnpj}/contato`, { method: 'POST' });
      toast(c.email || c.telefones?.length ? `Contato encontrado${c.celulares?.length ? ' (com celular/WhatsApp)' : ''}` : 'Nenhuma fonte pública tem e-mail ou telefone. Procure no Google ou no Instagram.');
      const e = await api(`/api/importacao/empresas/${cnpj}`); card.outerHTML = impCartao(e);
    } else if (acao === 'itens') {
      if (painel.dataset.aberto === 'itens') { painel.innerHTML = ''; painel.dataset.aberto = ''; return; }
      painel.dataset.aberto = 'itens'; painel.innerHTML = loading(80);
      const r = await api(`/api/importacao/empresas/${cnpj}/itens`);
      painel.innerHTML = `<div class="raiox mt-3"><div class="d-flex flex-wrap align-items-center gap-2 mb-2"><b><i class="bi bi-list-ul"></i> Itens vendidos ao governo</b>
          <span class="small text-muted">${fmtNum(r.itens.length)} itens · ${fmtR(r.total)}</span></div>
        ${r.itens.map((x) => `<div class="raiox-item"><div class="d-flex gap-2"><b>${esc(x.produtoNome)}</b><span class="ms-auto fw-semibold text-nowrap">${fmtR(x.valor_total)}</span></div>
          <div style="white-space:pre-line">${esc(x.descricao)}</div>
          <div class="text-muted small mt-1">${fmtNum(x.quantidade)} ${esc(String(x.unidade || 'un').toLowerCase())} × ${fmtR(x.valor_unit)} · ${esc(x.orgao || '')}${x.uf ? ` (${esc(x.municipio || '')}/${esc(x.uf)})` : ''} · ${esc(fmtDia(String(x.data || '').slice(0, 10)))}${x.licitacao_id ? ` · <a href="#licitacao?id=${encodeURIComponent(x.licitacao_id)}" target="_blank" rel="noopener"><i class="bi bi-file-earmark-text"></i> Ver itens e edital</a>` : ''}${x.link ? ` · <a href="${esc(x.link)}" target="_blank" rel="noopener">PNCP</a>` : ''}</div></div>`).join('') || '<div class="small text-muted">Nenhum item.</div>'}</div>`;
    } else if (acao === 'raiox' || acao === 'rx-atualizar') {
      if (acao === 'raiox' && painel.dataset.aberto === 'raiox') { painel.innerHTML = ''; painel.dataset.aberto = ''; return; }
      painel.dataset.aberto = 'raiox';
      painel.innerHTML = '<div class="small text-muted mt-3"><span class="spinner-border spinner-border-sm"></span> Procurando os contratos da empresa no PNCP e o que ela já vendeu… (até 1 minuto)</div>';
      painel.innerHTML = impRaiox(await api(`/api/importacao/empresas/${cnpj}/raiox${acao === 'rx-atualizar' ? '?forcar=1' : ''}`));
    } else if (acao === 'excluir') {
      const excluir = !b.textContent.includes('Restaurar');
      if (excluir && !confirm('Excluir esta empresa da lista? Ela não recebe e-mail automático (dá para restaurar em “Ver excluídas”).')) return;
      await api(`/api/importacao/empresas/${cnpj}`, { method: 'PUT', body: { excluida: excluir } });
      card.remove(); toast(excluir ? 'Empresa excluída da lista' : 'Empresa de volta na lista');
    } else if (acao === 'favorita') {
      const marcar = !b.textContent.includes('Favorita');
      await api(`/api/importacao/empresas/${cnpj}`, { method: 'PUT', body: { favorita: marcar } });
      const e = await api(`/api/importacao/empresas/${cnpj}`); card.outerHTML = impCartao(e);
      toast(marcar ? 'Favorita: fica no topo da lista' : 'Tirada dos favoritos');
    } else if (acao === 'funil') {
      b.disabled = true;
      await api(`/api/importacao/empresas/${cnpj}/funil`, { method: 'POST' });
      toast('No Funil: defina o próximo passo lá para aparecer na Agenda.');
      const e = await api(`/api/importacao/empresas/${cnpj}`); card.outerHTML = impCartao(e);
    } else if (acao === 'importa') {
      const marcar = !b.textContent.includes('Não importa');
      await api(`/api/importacao/empresas/${cnpj}`, { method: 'PUT', body: { jaImporta: marcar } });
      if (marcar) { card.remove(); toast('Marcada como "já importa": sai da lista (marque "Mostrar também quem já importa" para ver).'); } else { const e = await api(`/api/importacao/empresas/${cnpj}`); card.outerHTML = impCartao(e); }
    }
  } catch (x) { toast(x.message); b.disabled = false; }
}

async function impSugestoes(forcar = false) {
  const el = $('#impSug'); if (!el) return;
  $('#impForm').innerHTML = '';
  el.innerHTML = `<div class="panel p-3 mb-3">${loading(80)}</div>`;
  let r; try { r = await api(`/api/importacao/sugestoes${forcar ? '?forcar=1' : ''}`); } catch (e) { el.innerHTML = erro(e.message); return; }
  el.innerHTML = `<div class="panel p-3 mb-3">
    <div class="d-flex flex-wrap align-items-center gap-2 mb-2"><div class="fw-semibold flex-grow-1"><i class="bi bi-lightbulb"></i> O que o governo mais compra e ainda não está no seu catálogo</div>
      <button class="btn btn-sm btn-ghost" id="impSugFechar">Fechar</button></div>
    <div class="small text-muted mb-2">Dos ${fmtNum(r.itens)} itens com preço homologado guardados no sistema (últimos 12 meses), agrupados pelo nome do produto, do maior valor comprado para o menor. Ficam de fora serviços, obras, alimentos, remédios, combustível e material de construção básico. Veja se dá para importar e toque em <b>Adicionar</b>: o NCM é procurado na hora. A base cresce sozinha todo dia.</div>
    ${r.sugestoes.length ? `<div class="d-flex flex-column gap-2">${r.sugestoes.map((x) => `<div class="border rounded p-2 small" data-sug="${esc(x.chave)}">
      <div class="d-flex flex-wrap align-items-center gap-2"><b class="fs-6">${esc(x.nome)}</b>
        <span class="text-muted">${fmtNum(x.vendas)} vendas · ${fmtNum(x.empresas)} empresas · <b>${fmtR(x.faturamento)}</b> · preço típico ${fmtR(x.precoMediano)}${x.unidade ? `/${esc(x.unidade.toLowerCase())}` : ''}</span>
        <span class="ms-auto d-flex gap-1"><button class="btn btn-sm btn-primary" data-sug-add><i class="bi bi-plus-lg"></i> Adicionar</button><button class="btn btn-sm btn-ghost" data-sug-ign title="Não mostrar mais"><i class="bi bi-eye-slash"></i></button></span></div>
      <details class="text-muted mt-1" style="font-size:.75rem"><summary>ver exemplos</summary>${x.exemplos.map((t) => `↳ ${esc(t)}`).join('<br>')}</details></div>`).join('')}</div>`
      : '<div class="small text-muted">Nenhuma sugestão agora. O histórico de preços ainda está pequeno; ele cresce sozinho.</div>'}
    ${r.ignoradas ? `<div class="small text-muted mt-2">${fmtNum(r.ignoradas)} escondida(s) por você.</div>` : ''}</div>`;
  $('#impSugFechar').addEventListener('click', () => { el.innerHTML = ''; });
  el.onclick = async (e) => {
    const card = e.target.closest('[data-sug]'); if (!card) return;
    const x = r.sugestoes.find((s) => s.chave === card.dataset.sug);
    if (e.target.closest('[data-sug-add]')) { el.innerHTML = ''; impFormProduto({ nome: x.nome, palavras: x.nome.toLowerCase(), sugestao: x.chave }); }
    else if (e.target.closest('[data-sug-ign]')) { await api('/api/importacao/sugestoes/ignorar', { method: 'POST', body: { chave: x.chave } }).catch(() => {}); card.remove(); }
  };
}

function impFormProduto(p = null) {
  const el = $('#impForm'); if (!el) return;
  el.innerHTML = `<div class="panel p-3 mb-3"><form id="impFormProd" class="row g-2">
    <div class="col-12 fw-semibold">${p?.chave ? `Editar "${esc(p.nome)}"` : 'Adicionar produto ao catálogo'}</div>
    <div class="col-md-4"><label class="small text-muted">Nome</label><input class="form-control form-control-sm" name="nome" required value="${esc(p?.nome || '')}" placeholder="Ex.: Bicicleta"></div>
    <div class="col-md-8"><label class="small text-muted">Palavras que aparecem na descrição do item da licitação (separe por vírgula)</label>
      <input class="form-control form-control-sm" name="palavras" value="${esc(p?.palavras || '')}" placeholder="Ex.: bicicleta, bike aro 29"></div>
    <div class="col-md-12"><label class="small text-muted">Palavras que excluem (opcional): itens com elas não contam</label>
      <input class="form-control form-control-sm" name="fora" value="${esc(p?.foraTexto || '')}" placeholder="Ex.: pneu, câmara, peça, capacete"><div class="small text-muted">Serviço, manutenção, instalação e locação já ficam de fora sozinhos.</div></div>
    <div class="col-md-6"><label class="small text-muted">NCM (para o preço médio da China)</label>
      <div class="input-group input-group-sm"><input class="form-control" name="ncmBusca" placeholder="Procure pelo nome (ex.: bicicleta) ou digite o código"><button type="button" class="btn btn-ghost" id="impNcmBuscar"><i class="bi bi-search"></i> Procurar</button></div>
      <div id="impNcmLista" class="mt-1"></div></div>
    <div class="col-6 col-md-3"><label class="small text-muted">NCM escolhido</label><input class="form-control form-control-sm" name="ncm" value="${esc(p?.ncm || '')}" placeholder="0000.00.00"></div>
    <div class="col-6 col-md-3"><label class="small text-muted">Peso de 1 unidade (kg)</label><input class="form-control form-control-sm" name="peso" inputmode="decimal" value="${p?.peso ?? ''}" placeholder="Ex.: 14"></div>
    <div class="col-12 small" id="impNcmInfo"></div>
    <div class="col-12 small text-muted">Sem NCM também dá: coloque a sua cotação FOB (US$ por unidade) na tabela depois de salvar.</div>
    <div class="col-12 d-flex gap-2"><button class="btn btn-sm btn-primary"><i class="bi bi-check2"></i> ${p?.chave ? 'Salvar' : 'Adicionar e buscar vendas'}</button><button type="button" class="btn btn-sm btn-ghost" id="impFormFechar">Cancelar</button></div>
  </form></div>`;
  const f = $('#impFormProd');
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#impFormFechar').addEventListener('click', () => { el.innerHTML = ''; });
  const info = async (ncm) => {
    $('#impNcmInfo').innerHTML = '<span class="spinner-border spinner-border-sm"></span> Buscando o preço médio no Comex Stat…';
    try {
      const i = await api(`/api/importacao/ncm/${ncm.replace(/\D/g, '')}`);
      if (i.semDados) { $('#impNcmInfo').innerHTML = '<span class="text-warning">O Brasil não importou esse NCM da China nos últimos 12 meses. Use a sua cotação FOB.</span>'; return; }
      if (i.pesoSugerido && !f.peso.value) f.peso.value = String(i.pesoSugerido).replace('.', ',');
      $('#impNcmInfo').innerHTML = `<b>${esc(i.descricao)}</b> · média paga à China: US$ ${String(i.usdKg).replace('.', ',')}/kg${i.pesoSugerido ? ` · média de <b>${String(i.pesoSugerido).replace('.', ',')} kg</b> por unidade (US$ ${String(i.fobUnidade).replace('.', ',')} FOB; no Brasil ≈ ${fmtR(i.custoBrasil)}). Se o seu produto for maior ou menor, ajuste o peso.` : '. Informe o peso de uma unidade.'}`;
    } catch (x) { $('#impNcmInfo').innerHTML = `<span class="text-danger">${esc(x.message)}</span>`; }
  };
  if (p?.ncm) info(p.ncm);
  const procurarNcm = async () => {
    const q = f.ncmBusca.value.trim(); if (q.length < 3) return;
    if (/^\d{4}\.?\d{2}\.?\d{2}$/.test(q)) { f.ncm.value = q.replace(/\D/g, ''); info(f.ncm.value); return; }
    $('#impNcmLista').innerHTML = loading(30);
    try {
      const l = await api(`/api/importacao/ncm?${new URLSearchParams({ q })}`);
      $('#impNcmLista').innerHTML = l.length ? `<div class="list-group small" style="max-height:220px;overflow:auto">${l.map((x) => `<button type="button" class="list-group-item list-group-item-action py-1" data-ncm="${x.ncm}"><b>${x.ncm.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3')}</b> ${esc(x.descricao)} <span class="text-muted">(${esc(x.unidade.toLowerCase())})</span></button>`).join('')}</div>` : '<div class="small text-muted">Nada encontrado. Tente outra palavra.</div>';
    } catch (x) { $('#impNcmLista').innerHTML = `<div class="small text-danger">${esc(x.message)}</div>`; }
  };
  $('#impNcmBuscar').addEventListener('click', procurarNcm);
  f.ncmBusca.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); procurarNcm(); } });
  $('#impNcmLista').addEventListener('click', (e) => { const b = e.target.closest('[data-ncm]'); if (!b) return; f.ncm.value = b.dataset.ncm; f.peso.value = ''; $('#impNcmLista').innerHTML = ''; info(b.dataset.ncm); });
  f.ncm.addEventListener('change', () => { if (f.ncm.value.replace(/\D/g, '').length === 8) info(f.ncm.value); });
  if (p?.sugestao && !p.ncm) { f.ncmBusca.value = p.nome; procurarNcm(); } // sugestão: já procura o NCM pelo nome
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = { chave: p?.chave, nome: f.nome.value, palavras: f.palavras.value || f.nome.value, fora: f.fora.value, ncm: f.ncm.value, peso: f.peso.value };
    try {
      await api('/api/importacao/proprios', { method: 'POST', body: d });
      if (p?.sugestao) api('/api/importacao/sugestoes/ignorar', { method: 'POST', body: { chave: p.sugestao } }).catch(() => {}); // já virou produto
      toast(p?.chave ? 'Produto salvo. Procurando vendas de novo no PNCP…' : 'Produto adicionado. Procurando as vendas dele no PNCP (alguns minutos); as empresas aparecem na aba Empresas.');
      impProdutos();
    } catch (x) { toast(x.message); }
  });
}

// opções do menu de produtos agrupadas por setor
function impOpcoesPorSetor(lista, atual) {
  const g = {};
  for (const p of lista) (g[p.setor || 'Outros'] ||= []).push(p);
  return Object.keys(g).sort((a, b) => a.localeCompare(b)).map((st) => `<optgroup label="${esc(st)}">${g[st].sort((a, b) => a.nome.localeCompare(b.nome)).map((p) => `<option value="${esc(p.chave)}" ${p.chave === atual ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</optgroup>`).join('');
}
async function impProdutos() {
  const viva = paginaViva();
  let r; try { r = await api('/api/importacao/catalogo'); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
  if (!viva()) return;
  let ordem = 'vendeu'; try { ordem = localStorage.getItem('radar-imp-ordem') || 'vendeu'; } catch { /* sem armazenamento */ }
  const ORD = { vendeu: ['Mais vendidos (R$)', (a, b) => b.faturamento - a.faturamento], vendas: ['Mais vendas (quantidade de licitações)', (a, b) => b.vendas - a.vendas || b.faturamento - a.faturamento],
    margem: ['Maior margem (%)', (a, b) => Number(a.conferir) - Number(b.conferir) || (b.margemPct ?? -1e9) - (a.margemPct ?? -1e9)], margemUn: ['Maior margem (R$ por unidade)', (a, b) => Number(a.conferir) - Number(b.conferir) || (b.margemUnit ?? -1e12) - (a.margemUnit ?? -1e12)],
    empresas: ['Mais empresas vendendo', (a, b) => b.empresas - a.empresas || b.faturamento - a.faturamento], nome: ['Nome (A–Z)', (a, b) => a.nome.localeCompare(b.nome)] };
  r.produtos.sort((ORD[ordem] || ORD.vendeu)[1]);
  let verExcl = false; try { verExcl = sessionStorage.getItem('radar-imp-excl') === '1'; } catch { /* sem armazenamento */ }
  const nExcl = r.produtos.filter((p) => p.excluido).length;
  if (verExcl && !nExcl) verExcl = false; // restaurou o último: volta ao catálogo
  r.produtos = r.produtos.filter((p) => !!p.excluido === verExcl);
  let setorSel = ''; try { setorSel = sessionStorage.getItem('radar-imp-setor') || ''; } catch { /* sem armazenamento */ }
  const setores = [...new Set(r.produtos.map((p) => p.setor || 'Outros'))].sort((a, b) => a.localeCompare(b));
  if (!setores.includes(setorSel)) setorSel = '';
  if (setorSel) r.produtos = r.produtos.filter((p) => (p.setor || 'Outros') === setorSel);
  $('#corpo').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-2 mb-2"><label class="small text-muted" for="impOrdem">Ordenar por</label>
      <select class="form-select form-select-sm" style="width:auto" id="impSetor"><option value="">Todos os setores (${setores.length})</option>${setores.map((x) => `<option ${x === setorSel ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
      <select class="form-select form-select-sm" style="width:auto" id="impOrdem">${Object.entries(ORD).map(([k, [n]]) => `<option value="${k}" ${k === ordem ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <label class="small d-flex align-items-center gap-1 ms-2"><input type="checkbox" id="impSoMargem" ${r.soMargem ? 'checked' : ''}> Só com margem positiva</label>
      <button class="btn btn-sm btn-primary ms-auto" id="impNovo"><i class="bi bi-plus-lg"></i> Adicionar produto</button>
      <button class="btn btn-sm btn-outline-primary" id="impSugBtn"><i class="bi bi-lightbulb"></i> Sugestões</button>
      ${nExcl || verExcl ? `<button class="btn btn-sm btn-ghost" id="impVerExcl">${verExcl ? '<i class="bi bi-arrow-left"></i> Voltar ao catálogo' : `<i class="bi bi-trash"></i> Excluídos (${nExcl})`}</button>` : ''}</div>
    <div id="impForm"></div><div id="impSug"></div>
    ${verExcl ? '<div class="alert alert-secondary small py-2">Produtos excluídos: não entram na busca do PNCP nem nas contas das empresas. Clique em <b>Restaurar</b> para voltar.</div>' : ''}
    <div class="panel p-3 mb-3 small">
      <b>Como o preço China é calculado:</b> média do que as empresas brasileiras pagaram por kg ao importar esse NCM da China (Comex Stat/MDIC, ${esc(r.produtos.find((p) => p.preco?.periodo)?.preco.periodo || 'últimos 12 meses')}) × peso típico do produto. <b>Preço médio vendido</b> = média do que os órgãos pagaram por unidade nas licitações (12 meses); <b>margem</b> = quanto desse preço sobra depois do valor no Brasil (FOB × 2).
      Quando você coloca a <b>sua cotação FOB</b> (US$ por unidade), ela substitui a média. <b>No Brasil = FOB × ${r.multiplicador}</b>. Dólar PTAX R$ ${Number(r.cambio.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}${r.cambio.data ? ` (${esc(r.cambio.data)})` : ''}.
    </div>
    <div class="table-responsive panel p-0"><table class="table table-sm small align-middle mb-0">
      <thead><tr><th>Usar</th><th class="imp-fixo">Produto</th><th>NCM</th><th class="text-end">Peso típico</th><th class="text-end">FOB médio China</th><th class="text-end">No Brasil (FOB × 2)</th><th class="text-end">Preço médio vendido (licitações)</th><th class="text-end">Margem importando</th><th style="min-width:110px">Sua cotação FOB (US$/un)</th><th style="min-width:200px">Fornecedor</th><th class="text-end">Vendas ao governo (12m)</th><th></th></tr></thead>
      <tbody>${r.produtos.map((p) => `<tr data-prod="${p.chave}" data-margem="${p.margemPct ?? ''}">
        <td><input type="checkbox" data-c="ativo" ${p.ativo ? 'checked' : ''}></td>
        <td class="fw-semibold imp-fixo">${esc(p.nome)}${p.proprio ? ' <span class="badge text-bg-info" title="Produto que você adicionou">seu</span>' : ''}<div class="text-muted fw-normal">${esc(p.setor || '')}</div></td>
        <td title="${esc(p.ncmDescricao)}">${p.ncm ? esc(p.ncm.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3')) : '<span class="text-muted">sem NCM</span>'}</td>
        <td class="text-end text-nowrap">${String(p.peso).replace('.', ',')} kg</td>
        <td class="text-end text-nowrap">${p.preco?.fonte === 'comex' || p.preco?.fonte === 'cotacao' ? `${impUsd(p.preco.fobUsd)}<div class="text-muted">${p.preco.fonte === 'cotacao' ? 'sua cotação' : `${impUsd(p.preco.usdKg)}/kg`}</div>` : '—'}</td>
        <td class="text-end text-nowrap fw-semibold">${p.preco?.custoBrasil ? fmtR(p.preco.custoBrasil) : '—'}</td>
        <td class="text-end text-nowrap">${p.vendidoMedio ? fmtR(p.vendidoMedio) : '—'}</td>
        <td class="text-end text-nowrap fw-semibold ${p.margemPct == null ? '' : p.margemPct >= 30 ? 'text-success' : p.margemPct > 0 ? 'text-warning' : 'text-danger'}">${p.margemPct == null ? '—' : `${p.margemPct}%<div class="fw-normal small">${fmtR(p.margemUnit)}/un</div>${p.conferir ? '<span class="badge text-bg-warning" title="O valor no Brasil ficou abaixo de 8% do preço vendido: as licitações devem ser de kits ou modelos bem diferentes da média. Coloque a sua cotação.">cotar antes</span>' : ''}`}</td>
        <td><input class="form-control form-control-sm" data-c="fobCotado" inputmode="decimal" placeholder="vazio = média" value="${p.fobCotado ?? ''}"></td>
        <td><input class="form-control form-control-sm" data-c="fornecedor" placeholder="nome, contato, link…" value="${esc(p.fornecedor)}"></td>
        <td class="text-end text-nowrap">${p.vendas ? `${fmtNum(p.vendas)} · ${fmtNum(p.empresas)} empresas<div class="text-muted">${fmtCompacto(p.faturamento)}</div>` : '—'}</td>
        <td class="text-nowrap">${p.excluido ? '<button class="btn btn-sm btn-ghost" data-excluir="0" title="Restaurar"><i class="bi bi-arrow-counterclockwise"></i> Restaurar</button>'
          : (p.proprio ? '<button class="btn btn-sm btn-ghost" data-editar title="Editar produto"><i class="bi bi-pencil"></i></button>' : '') + '<button class="btn btn-sm btn-ghost" data-salvar title="Salvar"><i class="bi bi-check2"></i></button><button class="btn btn-sm btn-ghost text-danger" data-excluir="1" title="Excluir produto"><i class="bi bi-trash"></i></button>'}</td></tr>`).join('') || `<tr><td colspan="13" class="text-center text-muted p-3">${verExcl ? 'Nenhum produto excluído.' : 'Nenhum produto.'}</td></tr>`}</tbody></table></div>`;
  $('#impVerExcl')?.addEventListener('click', () => { try { sessionStorage.setItem('radar-imp-excl', verExcl ? '' : '1'); } catch { /* sem armazenamento */ } impProdutos(); });
  $('#impNovo').addEventListener('click', () => impFormProduto());
  $('#impSugBtn').addEventListener('click', () => impSugestoes());
  $('#corpo').onclick = async (e) => { // onclick (e não addEventListener): a tela é redesenhada a cada salvar, sem acumular cliques
    const ed = e.target.closest('[data-editar]');
    if (ed) { impFormProduto(r.produtos.find((p) => p.chave === ed.closest('[data-prod]').dataset.prod)); return; }
    const x = e.target.closest('[data-excluir]');
    if (x) {
      const tr = x.closest('[data-prod]'), excluir = x.dataset.excluir === '1', nome = $('.imp-fixo', tr)?.textContent || '';
      if (excluir && !confirm(`Excluir "${nome}" do catálogo? Ele sai da busca e das contas das empresas (dá para restaurar em "Excluídos").`)) return;
      try { await api(`/api/importacao/produtos/${tr.dataset.prod}`, { method: 'PUT', body: { excluido: excluir } }); toast(excluir ? 'Produto excluído' : 'Produto restaurado'); impProdutos(); } catch (er) { toast(er.message); }
      return;
    }
    const b = e.target.closest('[data-salvar]'); if (!b) return;
    const tr = b.closest('[data-prod]');
    try {
      await api(`/api/importacao/produtos/${tr.dataset.prod}`, { method: 'PUT', body: { ativo: $('[data-c="ativo"]', tr).checked, fobCotado: $('[data-c="fobCotado"]', tr).value, fornecedor: $('[data-c="fornecedor"]', tr).value } });
      toast('Salvo'); impProdutos();
    } catch (er) { toast(er.message); }
  };
  $('#corpo').onchange = (e) => { if (e.target.matches('[data-c="ativo"]')) e.target.closest('tr').querySelector('[data-salvar]')?.click(); };
  $('#impSetor').addEventListener('change', (e) => { try { sessionStorage.setItem('radar-imp-setor', e.target.value); } catch { /* sem armazenamento */ } impProdutos(); });
  $('#impOrdem').addEventListener('change', (e) => { try { localStorage.setItem('radar-imp-ordem', e.target.value); } catch { /* sem armazenamento */ } impProdutos(); });
  const filtrarMargem = () => { const so = $('#impSoMargem').checked; document.querySelectorAll('[data-prod]').forEach((tr) => { tr.style.display = so && !(Number(tr.dataset.margem) > 0) ? 'none' : ''; }); try { localStorage.setItem('radar-imp-somargem', so ? '1' : ''); } catch { /* sem armazenamento */ } };
  try { $('#impSoMargem').checked = localStorage.getItem('radar-imp-somargem') === '1'; } catch { /* sem armazenamento */ }
  $('#impSoMargem').addEventListener('change', filtrarMargem); filtrarMargem();
}

/* ---------- Comparar preços: governo (Brasil) × China, automático ---------- */
const impCor = (m) => (m == null ? '' : m >= 30 ? 'text-success' : m > 0 ? 'text-warning' : 'text-danger');
function impCompararHtml(r) {
  const g = r.gov, mel = r.ncms.find((x) => x.ncm === r.melhor);
  const resumo = g && mel ? `<div class="alert alert-${mel.margemPct >= 30 ? 'success' : mel.margemPct > 0 ? 'warning' : 'danger'} py-2 mb-2"><b>${esc(r.q)}</b>: o governo paga <b>${fmtR(g.mediano)}</b> por ${esc(g.unidade.toLowerCase())}; importando custa ≈ <b>${fmtR(mel.custoBrasil)}</b>. Sobra <b>${fmtR(mel.margemUnit)}</b> por unidade (<b>${mel.margemPct}%</b>).</div>`
    : g ? '<div class="alert alert-secondary py-2 mb-2">Achei o preço do governo, mas não consegui calcular o custo da China sozinho. Informe a sua cotação FOB (US$) ou o peso da unidade abaixo.</div>'
    : '<div class="alert alert-secondary py-2 mb-2">Não achei esse produto no histórico de preços do sistema (últimos 12 meses). Tente um nome mais simples.</div>';
  return `${resumo}${r.aviso ? `<div class="small text-warning mb-2">${esc(r.aviso)}</div>` : ''}
    <div class="row g-3"><div class="col-lg-5"><div class="panel p-3 h-100"><div class="fw-semibold mb-2"><i class="bi bi-bank"></i> O que o governo pagou (12 meses)</div>
      ${g ? `<div class="small mb-2">${fmtNum(g.vendas)} vendas · ${fmtNum(g.empresas)} empresas · ${fmtCompacto(g.faturamento)} no total</div>
      <div class="d-flex flex-wrap gap-3 mb-2"><div><div class="text-muted small">Típico (mediana)</div><div class="fs-5 fw-bold">${fmtR(g.mediano)}</div></div><div><div class="text-muted small">Média ponderada</div><div class="fs-6 fw-semibold">${fmtR(g.medio)}</div></div><div><div class="text-muted small">Faixa</div><div class="fs-6">${fmtR(g.minimo)} – ${fmtR(g.maximo)}</div></div></div>
      <div class="small text-muted mb-1">Últimas compras</div>${g.recentes.map((x) => `<div class="small border-top py-1">${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(x.descricao)}</a>` : esc(x.descricao)}<div class="text-muted">${fmtR(x.preco)} · ${esc(x.orgao || '')} ${esc(x.uf || '')} · ${esc(String(x.data || '').split('-').reverse().join('/'))}</div></div>`).join('')}` : '<span class="text-muted small">Sem registros.</span>'}</div></div>
    <div class="col-lg-7"><div class="panel p-3 h-100"><div class="fw-semibold mb-2"><i class="bi bi-globe-asia-australia"></i> Custo importando da China <span class="text-muted fw-normal small">(NCMs prováveis, achados sozinhos)</span></div>
      ${r.ncms.length ? `<div class="table-responsive"><table class="table table-sm small align-middle mb-2"><thead><tr><th>NCM</th><th class="text-end">US$/kg</th><th class="text-end">Peso/un</th><th class="text-end">FOB/un</th><th class="text-end">No Brasil (×${r.multiplicador})</th><th class="text-end">Margem</th></tr></thead><tbody>
        ${r.ncms.map((x) => `<tr class="${x.ncm === r.melhor ? 'table-active' : ''}"><td><b>${esc(x.ncm.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3'))}</b>${x.ncm === r.melhor ? ' <span class="badge text-bg-success">melhor palpite</span>' : ''}<div class="text-muted" style="max-width:260px">${esc(String(x.descricao || '').slice(0, 90))}</div></td>
        ${x.semDados ? '<td colspan="5" class="text-muted">sem importação da China nos últimos 12 meses</td>' : `<td class="text-end">${impUsd(x.usdKg)}</td><td class="text-end">${x.pesoUnidade ? `${String(x.pesoUnidade).replace('.', ',')} kg` : '—'}</td><td class="text-end">${x.fobUnidade ? impUsd(x.fobUnidade) : '—'}${x.fonte === 'cotacao' ? '<div class="text-muted">sua cotação</div>' : ''}</td><td class="text-end fw-semibold">${x.custoBrasil ? fmtR(x.custoBrasil) : '—'}</td><td class="text-end fw-semibold ${impCor(x.margemPct)}">${x.margemPct == null ? '—' : `${x.margemPct}%`}</td>`}</tr>`).join('')}</tbody></table></div>` : '<div class="small text-muted mb-2">Nenhum NCM encontrado.</div>'}
      <div class="small text-muted mb-2">Custo no Brasil = preço FOB × ${r.multiplicador} (já cobre frete, impostos e despesas). Dólar PTAX R$ ${Number(r.cambio).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}. A média do NCM mistura modelos: <b>confira com uma cotação real</b>.</div>
      <form class="row g-2 align-items-end" id="impCmpAjuste"><div class="col-6 col-md-3"><label class="small text-muted">Sua cotação FOB (US$/un)</label><input class="form-control form-control-sm" name="fob" inputmode="decimal" value="${r.fobInformado ?? ''}" placeholder="ex.: 18,50"></div>
        <div class="col-6 col-md-3"><label class="small text-muted">Peso de 1 un (kg)</label><input class="form-control form-control-sm" name="peso" inputmode="decimal" placeholder="ex.: 12"></div>
        <div class="col-12 col-md-6 d-flex gap-2"><button class="btn btn-sm btn-primary"><i class="bi bi-calculator"></i> Recalcular</button><a class="btn btn-sm btn-ghost" target="_blank" rel="noopener" href="${esc(r.alibaba)}"><i class="bi bi-box-arrow-up-right"></i> Ver no Alibaba</a></div></form>
    </div></div></div>`;
}
async function impComparar(params) {
  const viva = paginaViva();
  const q0 = params.q || '';
  $('#corpo').innerHTML = `<form class="d-flex flex-wrap gap-2 mb-3" id="impCmpForm"><input class="form-control" style="max-width:420px" name="q" value="${esc(q0)}" placeholder="Produto (ex.: cadeira giratória, notebook, ventilador)" required>
      <button class="btn btn-primary"><i class="bi bi-search"></i> Comparar</button><button type="button" class="btn btn-outline-primary ms-auto" id="impCmpAuto"><i class="bi bi-magic"></i> Comparar os mais comprados automaticamente</button></form>
    <div id="impCmpRes">${q0 ? '' : '<div class="text-muted small">Digite um produto: o sistema busca o preço que o governo pagou, acha o NCM e calcula quanto custaria importar e a margem. Ou clique no botão ao lado para comparar sozinho os produtos que o governo mais compra.</div>'}</div><div id="impCmpLista"></div>`;
  const rodar = async (q, extra = {}) => {
    const el = $('#impCmpRes'); el.innerHTML = `<div class="text-center text-muted py-4"><span class="spinner-border spinner-border-sm"></span> Comparando "${esc(q)}"… (consulta o Comex Stat, pode levar uns segundos)</div>`;
    try {
      const r = await api(`/api/importacao/comparar?${new URLSearchParams({ q, ...extra })}`); if (!viva()) return;
      el.innerHTML = impCompararHtml(r);
      $('#impCmpAjuste').addEventListener('submit', (e) => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); rodar(q, { fob: d.fob, peso: d.peso }); });
    } catch (x) { el.innerHTML = erro(x.message); }
  };
  $('#impCmpForm').addEventListener('submit', (e) => { e.preventDefault(); const q = new FormData(e.target).get('q').trim(); history.replaceState(null, '', `#importacao?aba=comparar&q=${encodeURIComponent(q)}`); $('#impCmpLista').innerHTML = ''; rodar(q); });
  if (q0) rodar(q0);
  $('#impCmpAuto').addEventListener('click', async (e) => {
    const bt = e.target.closest('button'); bt.disabled = true; $('#impCmpRes').innerHTML = '';
    const lista = $('#impCmpLista'); lista.innerHTML = loading(60);
    let sug, cat; try { [sug, cat] = await Promise.all([api('/api/importacao/sugestoes'), api('/api/importacao/catalogo')]); } catch (x) { lista.innerHTML = erro(x.message); bt.disabled = false; return; }
    const doCat = cat.produtos.filter((p) => !p.excluido && p.vendas > 0).sort((a, b) => b.faturamento - a.faturamento).slice(0, 10).map((p) => ({ nome: p.nome, vendas: p.vendas, faturamento: p.faturamento }));
    const alvo = [...doCat, ...sug.sugestoes.slice(0, 10)], linhas = [];
    if (!alvo.length) { lista.innerHTML = '<div class="alert alert-secondary small">Ainda não há compras suficientes no histórico de preços para comparar sozinho. Use o campo acima para comparar um produto.</div>'; bt.disabled = false; return; }
    const desenhar = (fim) => {
      const ord = [...linhas].sort((a, b) => (b.margem ?? -1e9) - (a.margem ?? -1e9));
      lista.innerHTML = `<div class="small text-muted mb-2">${fim ? 'Pronto' : `<span class="spinner-border spinner-border-sm"></span> Comparando ${linhas.length} de ${alvo.length}…`} · produtos que o governo mais compra, ordenados pela margem importando. Clique no produto para ver os detalhes.</div>
        <div class="table-responsive panel p-0"><table class="table table-sm small align-middle mb-0"><thead><tr><th>Produto</th><th class="text-end">Governo paga</th><th class="text-end">Importando custa</th><th class="text-end">Margem</th><th class="text-end">Vendas (12m)</th><th>NCM usado</th></tr></thead><tbody>
        ${ord.map((x) => `<tr><td><a href="#" data-cmp="${esc(x.nome)}" class="fw-semibold">${esc(x.nome)}</a></td><td class="text-end">${x.gov ? fmtR(x.gov) : '—'}</td><td class="text-end">${x.custo ? fmtR(x.custo) : '<span class="text-muted">sem estimativa</span>'}</td><td class="text-end fw-semibold ${impCor(x.margem)}">${x.margem == null ? '—' : `${x.margem}% <span class="fw-normal">(${fmtR(x.unit)}/un)</span>`}</td><td class="text-end">${fmtNum(x.vendas)} · ${fmtCompacto(x.fat)}</td><td class="text-muted" style="max-width:240px">${x.ncm ? esc(x.ncm.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3')) + ' ' + esc(String(x.ncmDesc || '').slice(0, 50)) : '—'}</td></tr>`).join('')}</tbody></table></div>`;
    };
    for (const s of alvo) {
      if (!viva()) return;
      try {
        const r = await api(`/api/importacao/comparar?${new URLSearchParams({ q: s.nome })}`), m = r.ncms.find((x) => x.ncm === r.melhor);
        linhas.push({ nome: s.nome, gov: r.gov?.mediano, custo: m?.custoBrasil, margem: m?.margemPct ?? null, unit: m?.margemUnit, vendas: r.gov?.vendas || s.vendas, fat: r.gov?.faturamento || s.faturamento, ncm: m?.ncm, ncmDesc: m?.descricao });
      } catch { linhas.push({ nome: s.nome, vendas: s.vendas, fat: s.faturamento }); }
      desenhar(false);
    }
    desenhar(true); bt.disabled = false;
    lista.onclick = (ev) => { const a = ev.target.closest('[data-cmp]'); if (!a) return; ev.preventDefault(); $('#impCmpForm').q.value = a.dataset.cmp; $('#impCmpForm').requestSubmit(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  });
}

/* ---------- Postagem diária automática do painel (o servidor desenha e publica sozinho, com o navegador fechado) ---------- */

const rotas = {
  painel: pgPainel, oportunidades: pgOportunidades, estados: pgEstados, modalidades: pgModalidades, preco: pgPreco, busca: pgBusca, dispensas: pgDispensas, agente: pgAgente, equipe: pgEquipe, saude: pgSaude, vencendo: pgVencendo,
  perto: pgPerto, favoritos: pgFavoritos, alertas: pgAlertas, entrar: pgEntrar, esqueci: pgEsqueci, redefinir: pgRedefinir,
  conta: pgConta, planos: pgPlanos, admin: pgAdmin, prospeccao: pgProspeccao, produtos: pgProdutos, clientes: pgClientes, funil: pgFunil, cliente: pgCliente, agenda: pgAgenda, licitacao: pgLicitacao, marketing: pgMarketing, importacao: pgImportacao, documentos: pgDocumentos, lances: pgLances, lance: pgLance, mercado: pgMercado, inicio: pgInicio, termos: pgTermos, privacidade: pgPrivacidade, orcamentos: pgOrcamentos, orcamento: pgOrcamento,
};
let navId = 0; // muda a cada troca de página: respostas atrasadas de uma página antiga são descartadas
/** Menu em grupos recolhíveis: o estado fica lembrado e o grupo da página aberta sempre aparece aberto */
const menuLer = () => { try { return JSON.parse(localStorage.getItem('menuGrupos') || '{}'); } catch { return {}; } };
function menuGrupo(nome, aberto, lembrar = true) {
  const btn = document.querySelector(`#menu .menu-grupo[data-grupo="${nome}"]`), box = document.querySelector(`#menu .menu-itens[data-grupo="${nome}"]`); if (!btn || !box) return;
  btn.setAttribute('aria-expanded', String(aberto)); box.classList.toggle('fechado', !aberto);
  if (lembrar) { try { localStorage.setItem('menuGrupos', JSON.stringify({ ...menuLer(), [nome]: aberto })); } catch { /* sem armazenamento: não lembra */ } }
}
function menuIniciar() {
  const salvo = menuLer();
  document.querySelectorAll('#menu .menu-grupo').forEach((b) => {
    const n = b.dataset.grupo; menuGrupo(n, n in salvo ? salvo[n] : b.getAttribute('aria-expanded') === 'true', false);
    b.addEventListener('click', () => menuGrupo(n, b.getAttribute('aria-expanded') !== 'true'));
  });
}
function menuAbrirAtivo() {
  const a = document.querySelector('#menu .nav-link.active'), g = a?.closest('.menu-itens')?.dataset.grupo;
  if (g) menuGrupo(g, true, false);
}

function router() {
  navId++;
  clearTimeout(statsTimer);
  clearTimeout(mercadoTimer);
  let [rota, qs] = (location.hash.slice(1) || (USUARIO ? 'painel' : META?.privado ? 'entrar' : 'inicio')).split('?');
  if (!USUARIO && META?.privado && !['entrar', 'esqueci', 'redefinir', 'termos', 'privacidade'].includes(rota)) {
    if (rota && rota !== 'inicio' && rota !== 'painel') qs = new URLSearchParams({ volta: location.hash.slice(1) }).toString();
    rota = 'entrar';
  }
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  document.querySelectorAll('#menu .nav-link').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#' + ({ lance: 'lances', orcamento: 'orcamentos', cliente: 'clientes', agenda: 'agenda', produtos: 'orcamentos', planos: 'conta', vencendo: 'busca', perto: 'busca', estados: 'busca', modalidades: 'busca', preco: 'busca' }[rota] || rota)));
  menuAbrirAtivo();
  bootstrap.Offcanvas.getInstance('#sidebar')?.hide();
  bootstrap.Modal.getInstance('#detalheModal')?.hide();
  window.scrollTo(0, 0);
  (rotas[rota] || pgPainel)(params);
  verificarAceite();
}

$('#topSearch').addEventListener('submit', (e) => {
  e.preventDefault();
  location.hash = 'busca?' + new URLSearchParams({ q: e.target.q.value });
});

// ---- App no celular (PWA) ----
let pedidoInstalar = null;
const appInstalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); pedidoInstalar = e; const b = $('#boxApp'); if (b) montarCardApp(b); });
window.addEventListener('appinstalled', () => { pedidoInstalar = null; toast('App instalado! Procure o ícone "Radar" na tela inicial.'); const b = $('#boxApp'); if (b) montarCardApp(b); });
// versão nova publicada: o service worker novo assume e a página recarrega sozinha (confere a cada 5 min e ao voltar para a aba)
if ('serviceWorker' in navigator) {
  const tinha = !!navigator.serviceWorker.controller;
  let recarregou = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!tinha || recarregou) return;
    recarregou = true;
    const digitando = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.value;
    if (digitando) toast('Saiu uma versão nova do Radar. Recarregue a página (F5) quando terminar.'); else location.reload();
  });
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
    const checar = () => reg.update().catch(() => {});
    setInterval(checar, 5 * 60_000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checar(); });
  }).catch(() => {}));
}

function montarCardApp(box) {
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const titulo = '<div class="d-flex align-items-center gap-2 mb-2"><i class="bi bi-phone fs-5" style="color:var(--brand,#0f766e)"></i><span class="fw-semibold" style="color:var(--ink)">App no celular</span></div>';
  let corpo;
  if (appInstalado()) corpo = '<div class="small text-success"><i class="bi bi-check-circle"></i> Você está usando o app instalado.</div>';
  else if (pedidoInstalar) corpo = '<p class="small text-muted mb-3">Instale o Radar como app: fica com ícone na tela inicial e abre em tela cheia, sem a barra do navegador.</p><button class="btn btn-primary" id="btnInstalar"><i class="bi bi-download"></i> Instalar app</button>';
  else if (/Android/i.test(navigator.userAgent)) corpo = '<p class="small text-muted mb-3">Baixe o app Android (APK). Na primeira vez, o celular pede para permitir instalar de fontes desconhecidas: permita para o Chrome.</p><a class="btn btn-primary" href="/app/radar-licitacoes.apk" download><i class="bi bi-android2"></i> Baixar app Android (APK)</a><div class="small text-muted mt-2">Ou pelo Chrome: menu <b>⋮</b> → <b>Instalar app</b>.</div>';
  else if (ios) corpo = '<ol class="small text-muted ps-3 mb-0"><li>Abra este site no <b>Safari</b>.</li><li>Toque em <b>Compartilhar</b> <i class="bi bi-box-arrow-up"></i> (embaixo da tela).</li><li>Escolha <b>Adicionar à Tela de Início</b> e toque em <b>Adicionar</b>.</li></ol>';
  else corpo = '<ol class="small text-muted ps-3 mb-0"><li>Abra este site no <b>Chrome</b> do celular.</li><li>Toque no menu <b>⋮</b> (canto de cima).</li><li>Escolha <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.</li></ol><div class="small text-muted mt-2">No computador, o Chrome e o Edge mostram um ícone de instalar na barra de endereço. App Android: <a href="/app/radar-licitacoes.apk" download>baixar APK</a>.</div>';
  box.innerHTML = titulo + corpo;
  const b = box.querySelector('#btnInstalar');
  if (b) b.addEventListener('click', async () => { const p = pedidoInstalar; if (!p) return; p.prompt(); await p.userChoice.catch(() => {}); pedidoInstalar = null; montarCardApp(box); });
}

(async () => {
  try { META = await api('/api/meta'); } catch {}
  await carregarUsuario();
  menuIniciar();
  window.addEventListener('hashchange', router);
  router();
})();
