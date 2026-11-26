/* Radar Licitações — frontend (SPA com rotas por hash) */
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
let META = { ufs: [], modalidades: {}, planos: {} };
let USUARIO = null;
let FAVS = new Set();

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtNum = (n) => (n == null ? '—' : Number(n).toLocaleString('pt-BR'));
const fmtMoeda = (n) => (n == null ? 'Valor não informado' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmtData = (d) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const hojeISO = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10); // horário de Brasília

async function api(url, opts = {}) {
  if (opts.body && typeof opts.body !== 'string') {
    opts = { ...opts, body: JSON.stringify(opts.body), headers: { 'Content-Type': 'application/json', ...opts.headers } };
  }
  const r = await fetch(url, opts);
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.erro || `Erro ${r.status}`); e.status = r.status; throw e; }
  return data;
}

function toast(msg) {
  $('#toastMsg').textContent = msg;
  bootstrap.Toast.getOrCreateInstance('#toast', { delay: 3000 }).show();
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
const loading = (h = 120) => `<div class="skeleton" style="height:${h}px"></div>`;
const erro = (msg) => `<div class="alert alert-danger"><i class="bi bi-exclamation-triangle"></i> ${esc(msg)}</div>`;

function kpi(tom, icone, num, lbl, href) {
  return `<div class="col-6 col-xl-3"><a class="kpi" href="${href}">
    <div class="d-flex justify-content-between align-items-start"><span class="ico tone-${tom}"><i class="bi ${icone}"></i></span><i class="bi bi-arrow-up-right text-muted small"></i></div>
    <div class="num">${num}</div><div class="lbl">${lbl}</div>
  </a></div>`;
}

function gridUfs(stats) {
  const max = Math.max(1, ...Object.values(stats.porUf).map((n) => n || 0));
  return `<div class="uf-grid">${META.ufs.map((uf) => `
    <a class="uf-tile" href="#busca?uf=${uf}" title="Ver licitações abertas em ${uf}">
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
      <div class="foot">
        <span>Propostas até <b>${fmtData(it.encerramentoPropostas)}</b></span>
        <span class="${it.valor ? 'valor' : ''}">${fmtMoeda(it.valor)}</span>
        <div class="acoes">
          ${it.linkPncp ? `<a class="btn btn-sm btn-ghost" href="${esc(it.linkPncp)}" target="_blank" rel="noopener">PNCP <i class="bi bi-box-arrow-up-right"></i></a>` : ''}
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
    const det = e.target.closest('[data-det]');
    if (det) abrirDetalhe(byId[det.dataset.det]);
  });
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
async function abrirDetalhe(it) {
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
      <button class="btn btn-outline-primary btn-sm" id="btnPrecificar"><i class="bi bi-calculator"></i> Precificar lances</button>
    </div>
    <h6 class="section-title">Documentos e edital</h6><div id="detArq">${loading(40)}</div>
    <h6 class="section-title">Itens</h6><div id="detItens">${loading(80)}</div>`;
  bootstrap.Modal.getOrCreateInstance('#detalheModal').show();
  $('#btnPrecificar').addEventListener('click', (e) => { e.target.disabled = true; criarPlanilhaDeLicitacao(it); });

  const base = `/api/compra/${it.orgaoCnpj}/${it.ano}/${it.sequencial}`;
  api(`${base}/arquivos`).then((arqs) => {
    $('#detArq').innerHTML = arqs?.length ? `<div class="list-group" style="--bs-list-group-border-color:var(--line)">${arqs.map((a) => `
      <a class="list-group-item list-group-item-action" href="${esc(a.url)}" target="_blank" rel="noopener">
        <i class="bi bi-file-earmark-arrow-down"></i> ${esc(a.titulo)} <small class="text-muted">— ${esc(a.tipo)}</small></a>`).join('')}</div>`
      : '<p class="text-muted">Nenhum documento publicado.</p>';
  }).catch((e) => { $('#detArq').innerHTML = erro(e.message); });

  api(`${base}/itens`).then((itens) => {
    if (!itens?.length) { $('#detItens').innerHTML = '<p class="text-muted">Nenhum item informado.</p>'; return; }
    const total = itens.reduce((s, i) => s + (Number(i.valorTotal) || 0), 0);
    $('#detItens').innerHTML = `<div class="table-responsive"><table class="table table-sm align-middle small">
      <thead><tr><th>#</th><th>Descrição</th><th class="text-end">Qtd</th><th>Unid.</th><th class="text-end">Valor unit.</th><th class="text-end">Total</th><th>Benefício</th></tr></thead>
      <tbody>${itens.map((i) => `<tr><td>${i.numeroItem}</td><td>${esc(i.descricao)}</td><td class="text-end">${fmtNum(i.quantidade)}</td>
        <td>${esc(i.unidadeMedida)}</td><td class="text-end">${i.orcamentoSigiloso ? 'Sigiloso' : fmtMoeda(i.valorUnitarioEstimado)}</td>
        <td class="text-end">${i.orcamentoSigiloso ? 'Sigiloso' : fmtMoeda(i.valorTotal)}</td><td><small>${esc(i.tipoBeneficioNome)}</small></td></tr>`).join('')}</tbody>
      <tfoot><tr><th colspan="5" class="text-end">Total estimado</th><th class="text-end">${fmtMoeda(total)}</th><th></th></tr></tfoot>
    </table></div>`;
  }).catch((e) => { $('#detItens').innerHTML = erro(e.message); });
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

/* ---------- Páginas ---------- */
function pgPainel() {
  const nome = USUARIO ? `, ${esc(USUARIO.nome.split(' ')[0])}` : '';
  view.innerHTML = `${cabecalho(`Olá${nome}`, 'Licitações públicas de todo o Brasil, atualizadas a cada 3 horas.')}
    <form class="search-hero mb-4" id="heroSearch"><div class="search-pill w-100" style="width:100%!important"><i class="bi bi-search"></i>
      <input class="form-control form-control-lg" name="q" placeholder="O que sua empresa vende? Ex.: material de limpeza, pavimentação, software"></div></form>
    <div id="aviso"></div><div class="row g-3" id="kpis">${loading()}</div>
    <h2 class="section-title">Abertas por estado <a href="#estados">Ver todos</a></h2><div id="ufs">${loading(300)}</div>`;
  $('#heroSearch').addEventListener('submit', (e) => { e.preventDefault(); location.hash = 'busca?' + new URLSearchParams({ q: e.target.q.value }); });
  comStats((s) => {
    $('#aviso').innerHTML = s.sincronizando && !s.atualizadoEm
      ? `<div class="alert alert-info">Primeira carga: baixando todas as licitações abertas do PNCP (${s.progresso}%). Isso leva alguns minutos e acontece só uma vez.
         <div class="progress mt-2" style="height:6px"><div class="progress-bar" style="width:${s.progresso}%"></div></div></div>` : '';
    $('#kpis').innerHTML =
      kpi('brand', 'bi-folder2-open', fmtNum(s.abertas), 'Abertas agora', '#busca') +
      kpi('red', 'bi-alarm', fmtNum(s.vencendoHoje), 'Vencendo hoje', '#vencendo') +
      kpi('blue', 'bi-lightning-charge', fmtNum(s.publicadasHoje), 'Publicadas hoje', '#busca?ordenacao=-data') +
      kpi('amber', 'bi-archive', fmtNum(s.encerradas), 'Encerradas (histórico)', '#busca?status=encerradas');
    $('#ufs').innerHTML = gridUfs(s) + rodapeStats(s);
  }, (e) => view.insertAdjacentHTML('afterbegin', erro(e.message)));
}

function pgEstados() {
  view.innerHTML = `${cabecalho('Por estado', 'Licitações com propostas abertas em cada UF.')}<div id="ufs">${loading(300)}</div>`;
  comStats((s) => { $('#ufs').innerHTML = gridUfs(s) + rodapeStats(s); }, (e) => { $('#ufs').innerHTML = erro(e.message); });
}

function pgModalidades() {
  view.innerHTML = `${cabecalho('Por modalidade', 'Pregão, dispensa, concorrência e as demais modalidades da Lei 14.133.')}<div id="mods">${loading(300)}</div>`;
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
  view.innerHTML = `${cabecalho('Por valor', 'Pelo valor total estimado pelo órgão. Licitações com orçamento sigiloso não aparecem aqui.')}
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

async function pgBusca(params, titulo = 'Buscar licitações', sub = 'Combine filtros para encontrar oportunidades para sua empresa.') {
  const p = { q: '', uf: '', modalidade: '', municipio: '', status: 'recebendo_proposta', ordenacao: '-data', valorMin: '', valorMax: '', encerraAte: '', pagina: '1', ...params };
  const ufMap = Object.fromEntries(META.ufs.map((u) => [u, u]));
  const abertas = p.status === 'recebendo_proposta';
  view.innerHTML = `${cabecalho(titulo, sub)}
    <form class="filters" id="fBusca">
      <div class="row g-2">
        <div class="col-lg-4"><input class="form-control" name="q" value="${esc(p.q)}" placeholder="Palavra-chave (ex.: merenda, computador, obra)"></div>
        <div class="col-6 col-lg-2"><select class="form-select" name="uf">${opts(ufMap, p.uf, 'Todos os estados')}</select></div>
        <div class="col-6 col-lg-3"><select class="form-select" name="municipio" disabled><option value="">Todos os municípios</option></select></div>
        <div class="col-6 col-lg-3"><select class="form-select" name="modalidade">${opts(META.modalidades, p.modalidade, 'Todas as modalidades')}</select></div>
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
        <a class="btn btn-outline-primary ms-auto" id="criarAlerta"><i class="bi bi-bell"></i> Criar alerta com estes filtros</a>
      </div>
    </form>
    <div id="res">${loading(400)}</div>`;

  const form = $('#fBusca');
  form.querySelectorAll('.so-abertas').forEach((el) => el.classList.toggle('d-none', !abertas));
  preencherMunicipios(form.municipio, p.uf, p.municipio);
  form.uf.addEventListener('change', () => preencherMunicipios(form.municipio, form.uf.value, ''));
  form.status.addEventListener('change', () => form.requestSubmit());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    location.hash = 'busca?' + new URLSearchParams(Object.entries(fd).filter(([, v]) => v));
  });
  $('#criarAlerta').href = '#alertas?' + new URLSearchParams({ q: p.q, uf: p.uf, modalidade: p.modalidade, valorMin: p.valorMin, valorMax: p.valorMax });

  try {
    const r = await api('/api/busca?' + new URLSearchParams({ ...p, tam: 20 }));
    const pag = Number(p.pagina);
    $('#res').innerHTML = `<div class="result-count"><span><b>${fmtNum(r.total)}</b> licitação(ões)</span>
        ${r.fonte === 'pncp' && abertas ? '<span class="chip">consulta direta ao PNCP — filtros de valor disponíveis após a primeira carga</span>' : ''}
        ${r.fonte === 'local-parcial' ? '<span class="chip chip-amber">resultado parcial — a base ainda está sendo carregada</span>' : ''}</div>
      <div id="lista">${r.items.map((it) => cardLicitacao(it, p.q)).join('') || vazio('bi-search', 'Nenhuma licitação encontrada. Tente outras palavras ou menos filtros.')}</div>
      ${paginacao(r.total, pag, 20, (n) => '#busca?' + new URLSearchParams({ ...p, pagina: n }))}`;
    bindLista($('#lista'), r.items);
  } catch (e) { $('#res').innerHTML = erro(e.message); }
}

function pgVencendo(params) {
  return pgBusca({ encerraAte: hojeISO(), ordenacao: 'encerramento', ...params }, 'Vencendo hoje', 'Propostas que fecham hoje, em ordem de horário.');
}

function pgPerto(params) {
  const p = { raio: '50', q: '', pagina: '1', ...params };
  view.innerHTML = `${cabecalho('Perto de você', 'Licitações abertas nos municípios ao seu redor. Sua localização não é salva.')}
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
  api('/api/perto?' + new URLSearchParams({ ...p, tam: 20 })).then((r) => {
    $('#res').innerHTML = `<div class="result-count"><span><b>${fmtNum(r.total)}</b> licitação(ões) em ${fmtNum(r.municipios)} município(s) até ${esc(p.raio)} km${r.cidadeMaisProxima ? ` de <b>${esc(r.cidadeMaisProxima)}</b>` : ''}</span></div>
      <div id="lista">${r.items.map((it) => cardLicitacao(it, p.q)).join('') || vazio('bi-geo', 'Nenhuma licitação aberta por perto. Tente um raio maior.')}</div>
      ${paginacao(r.total, Number(p.pagina), 20, (n) => '#perto?' + new URLSearchParams({ ...p, pagina: n }))}`;
    bindLista($('#lista'), r.items);
  }).catch((e) => { $('#res').innerHTML = erro(e.message); });
}

async function pgFavoritos() {
  view.innerHTML = `${cabecalho('Favoritos', 'Licitações que você salvou para acompanhar.')}<div id="lista"></div>`;
  if (!USUARIO) { $('#lista').innerHTML = pedirLogin('Entre na sua conta para salvar e ver suas licitações favoritas.'); return; }
  const items = await api('/api/favoritos').catch(() => []);
  $('#lista').innerHTML = items.map((it) => cardLicitacao(it)).join('') || vazio('bi-star', 'Clique na estrela de uma licitação para salvá-la aqui.');
  bindLista($('#lista'), items);
}

async function pgAlertas(params) {
  view.innerHTML = `${cabecalho('Alertas', 'Receba por e-mail ou WhatsApp as novas licitações que combinam com sua empresa.')}<div id="corpo"></div>`;
  if (!USUARIO) { $('#corpo').innerHTML = pedirLogin('Crie uma conta grátis para receber alertas de licitações.'); return; }
  const ufMap = Object.fromEntries(META.ufs.map((u) => [u, u]));
  const podeWpp = USUARIO.planoInfo.whatsapp;
  $('#corpo').innerHTML = `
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
      <div id="msgAlerta" class="mt-2"></div>
    </form>
    <h2 class="section-title">Meus alertas <span class="small text-muted fw-normal" id="qtdAlertas"></span></h2><div id="listaAlertas">${loading(80)}</div>`;

  const carregar = async () => {
    const list = await api('/api/alertas');
    $('#qtdAlertas').textContent = `${list.length} de ${USUARIO.planoInfo.maxAlertas} no plano ${USUARIO.planoInfo.nome}`;
    $('#listaAlertas').innerHTML = list.length ? `<div class="panel">${list.map((a, i) => `
      <div class="d-flex align-items-center gap-3 p-3 ${i ? 'border-top' : ''}">
        <span class="ico tone-brand rounded-3 d-grid" style="width:38px;height:38px;place-items:center"><i class="bi bi-bell"></i></span>
        <div class="flex-grow-1"><div class="fw-semibold" style="color:var(--ink)">${esc(a.descricao)}</div>
          <small class="text-muted">${[a.por_email && 'E-mail', a.por_whatsapp && 'WhatsApp'].filter(Boolean).join(' e ')} · verificado ${fmtData(a.ultima_verificacao && a.ultima_verificacao + 'Z')}</small></div>
        <a class="btn btn-sm btn-ghost" href="#busca?${new URLSearchParams({ q: a.q, uf: a.uf, modalidade: a.modalidade, valorMin: a.valor_min || '', valorMax: a.valor_max || '' })}">Ver</a>
        <button class="btn btn-sm btn-ghost text-danger" data-del="${a.id}" aria-label="Excluir"><i class="bi bi-trash"></i></button>
      </div>`).join('')}</div>` : vazio('bi-bell', 'Nenhum alerta ainda. Crie o primeiro acima.');
  };
  $('#listaAlertas').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]');
    if (b && confirm('Excluir este alerta?')) { await api(`/api/alertas/${b.dataset.del}`, { method: 'DELETE' }); carregar(); }
  });
  $('#fAlerta').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, btn = e.submitter; btn.disabled = true;
    try {
      const body = { q: f.q.value, uf: f.uf.value, modalidade: f.modalidade.value, valorMin: f.valorMin.value, valorMax: f.valorMax.value, porEmail: f.porEmail.checked, porWhatsapp: f.porWhatsapp.checked };
      const a = await api('/api/alertas', { method: 'POST', body });
      $('#msgAlerta').innerHTML = `<div class="alert alert-success mb-0">Alerta criado. Hoje há ${fmtNum(a.abertasAgora)} licitações abertas com esses filtros; você receberá as <b>novas</b>.</div>`;
      carregar();
    } catch (err) { $('#msgAlerta').innerHTML = erro(err.message); } finally { btn.disabled = false; }
  });
  carregar().catch((e) => { $('#listaAlertas').innerHTML = erro(e.message); });
}

const logoGrande = `<img src="logo.svg" width="44" height="44" alt="" class="mb-3">`;

function pgEntrar(params) {
  if (USUARIO) { location.hash = params.volta || 'painel'; return; }
  const cad = params.aba === 'cadastro';
  view.innerHTML = `<div class="auth-wrap"><div class="auth-card">
      <div class="text-center">${logoGrande}<h1 class="page-title fs-4">${cad ? 'Crie sua conta grátis' : 'Bem-vindo de volta'}</h1>
      <p class="page-sub mb-4">${cad ? 'Comece a receber alertas de licitações em minutos.' : 'Entre para ver seus alertas e favoritos.'}</p></div>
      <ul class="nav nav-pills nav-fill mb-4 p-1 rounded-3" style="background:var(--bg)" role="tablist">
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
        <div><div class="fw-semibold" style="color:var(--ink)">${esc(USUARIO.nome)}</div><div class="small text-muted">${esc(USUARIO.email)} · <span class="chip ${USUARIO.plano === 'pro' ? 'chip-amber' : ''}">${esc(USUARIO.planoInfo.nome)}</span></div></div></div>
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
    </form></div></div>`;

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
  $('#corpo').innerHTML = `<div class="panel p-3 p-md-4 mb-4" id="syncBox">${loading(40)}</div>
    <h2 class="section-title">Usuários</h2><div id="usuarios">${loading(100)}</div>`;
  const carregarSync = async () => {
    const s = await api('/api/admin/sync');
    $('#syncBox').innerHTML = `<div class="d-flex flex-wrap align-items-center gap-3">
      <span class="ico tone-brand rounded-3 d-grid" style="width:40px;height:40px;place-items:center"><i class="bi bi-database"></i></span>
      <div><div class="fw-semibold" style="color:var(--ink)">${fmtNum(s.abertas)} licitações abertas na base</div>
      <div class="small text-muted">${s.rodando ? `<span class="spinner-border spinner-border-sm"></span> Atualizando… ${s.ufsConcluidas}/27 estados` : `Última atualização ${fmtData(s.ultimaSync)}`}</div>
      ${s.erros?.length ? `<div class="small text-danger">Falhas: ${esc(s.erros.join('; '))}</div>` : ''}</div>
      <button class="btn btn-ghost ms-auto" id="btnSync" ${s.rodando ? 'disabled' : ''}><i class="bi bi-arrow-repeat"></i> Atualizar agora</button></div>`;
    $('#btnSync')?.addEventListener('click', async () => { await api('/api/admin/sync', { method: 'POST', body: {} }); carregarSync(); });
    if (s.rodando) setTimeout(() => location.hash === '#admin' && carregarSync(), 5000);
  };
  const carregarUsuarios = async () => {
    const us = await api('/api/admin/usuarios');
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
  carregarSync().catch((e) => { $('#syncBox').innerHTML = erro(e.message); });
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
  TIPOS_DOC ??= await api('/api/documentos/tipos');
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
  try {
    const lista = await api('/api/lances');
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
  try { P = await api(`/api/lances/${encodeURIComponent(params.id)}`); } catch (e) { $('#corpo').innerHTML = erro(e.message); return; }
  const rota = location.hash;
  let timer, itemSel = 0;

  const salvar = () => {
    clearTimeout(timer);
    $('#statusSalvo').textContent = 'Salvando…';
    timer = setTimeout(async () => {
      try {
        const r = await api(`/api/lances/${P.id}`, { method: 'PUT', body: { titulo: P.titulo, sessaoEm: P.sessaoEm || '', lembreteMin: P.lembreteMin, parametros: P.parametros, itens: P.itens } });
        P.registros = r.registros;
        if (location.hash === rota) $('#statusSalvo').innerHTML = '<i class="bi bi-check2"></i> Salvo';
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

/* ---------- Roteador ---------- */
const rotas = {
  painel: pgPainel, estados: pgEstados, modalidades: pgModalidades, preco: pgPreco, busca: pgBusca, vencendo: pgVencendo,
  perto: pgPerto, favoritos: pgFavoritos, alertas: pgAlertas, entrar: pgEntrar, esqueci: pgEsqueci, redefinir: pgRedefinir,
  conta: pgConta, planos: pgPlanos, admin: pgAdmin, documentos: pgDocumentos, lances: pgLances, lance: pgLance,
};
function router() {
  clearTimeout(statsTimer);
  const [rota, qs] = (location.hash.slice(1) || 'painel').split('?');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  document.querySelectorAll('#menu .nav-link').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#' + (rota === 'lance' ? 'lances' : rota)));
  bootstrap.Offcanvas.getInstance('#sidebar')?.hide();
  bootstrap.Modal.getInstance('#detalheModal')?.hide();
  window.scrollTo(0, 0);
  (rotas[rota] || pgPainel)(params);
}

$('#topSearch').addEventListener('submit', (e) => {
  e.preventDefault();
  location.hash = 'busca?' + new URLSearchParams({ q: e.target.q.value });
});

(async () => {
  try { META = await api('/api/meta'); } catch {}
  await carregarUsuario();
  window.addEventListener('hashchange', router);
  router();
})();
