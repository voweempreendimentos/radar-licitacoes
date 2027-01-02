// Análise de mercado: para um produto/serviço, busca licitações ENCERRADAS no PNCP com resultado,
// encontra os itens correspondentes e reúne quem comprou, quem venceu e por quanto (valor homologado).
// Também mostra os preços de referência das licitações ABERTAS que estão na base local.
import crypto from 'node:crypto';
import { db } from './db.js';
import { buscar, itens as itensPncp, resultadosItem } from './pncp.js';
import { agoraBR, MUNICIPIOS } from './licitacoes.js';
import { guardarDeserta, guardarPreco, registroDeResultado, precosLocais, desertasLocais } from './historico.js';

const jobs = new Map();          // id → job
const cache = new Map();         // chave → { resultado, expira }
const CACHE_MS = 6 * 3600_000;

const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const palavras = (t) => normalizar(t).match(/[a-z0-9]+/g)?.filter((w) => w.length > 1) || [];

/** O item bate se contiver todas as palavras buscadas (ignora acentos e maiúsculas) */
/** Separa "papel a4 -verge -cartao" em palavras exigidas e palavras excluídas */
function interpretar(termo) {
  const partes = String(termo || '').split(/\s+/);
  const excluir = partes.filter((p) => p.startsWith('-')).flatMap((p) => palavras(p.slice(1)));
  const exigir = palavras(partes.filter((p) => !p.startsWith('-')).join(' '));
  return { exigir, excluir, consulta: partes.filter((p) => !p.startsWith('-')).join(' ') };
}
const itemBate = (descricao, { exigir, excluir }) => {
  const d = normalizar(descricao);
  return exigir.every((w) => d.includes(w)) && !excluir.some((w) => d.includes(w));
};

export const unidadeNorm = (u) => {
  const x = normalizar(u).replace(/[^a-z]/g, '');
  const mapa = { un: 'unidade', und: 'unidade', unid: 'unidade', unidade: 'unidade', pacote: 'pacote', pc: 'peça', peca: 'peça',
    cx: 'caixa', caixa: 'caixa', caixas: 'caixa', cxa: 'caixa', pac: 'pacote', pcte: 'pacote', pct: 'pacote', pacotes: 'pacote', resmas: 'resma', rs: 'resma', folha: 'folha', folhas: 'folha', fl: 'folha', unidades: 'unidade', pecas: 'peça', litros: 'litro', metros: 'metro', galao: 'galão', frasco: 'frasco', fr: 'frasco', kg: 'kg', quilo: 'kg', quilograma: 'kg', l: 'litro', lt: 'litro', litro: 'litro', resma: 'resma', m: 'metro', metro: 'metro', mes: 'mês', servico: 'serviço' };
  if (mapa[x]) return mapa[x];
  // sujeira comum do PNCP: "unidadeun", "unidadeu", "blocobloco" (unidade escrita junto com a abreviação)
  if (x.length >= 6 && x.length % 2 === 0 && x.slice(0, x.length / 2) === x.slice(x.length / 2) && mapa[x.slice(0, x.length / 2)]) return mapa[x.slice(0, x.length / 2)];
  if (x.length >= 6 && x.length % 2 === 0 && x.slice(0, x.length / 2) === x.slice(x.length / 2)) return x.slice(0, x.length / 2); // "blocobloco" → "bloco"
  const base = Object.keys(mapa).sort((a, b) => b.length - a.length).find((k) => k.length >= 4 && x.startsWith(k) && x.length - k.length <= 4);
  return base ? mapa[base] : (x || 'não informada');
};

export function estatisticas(valores) {
  const v = valores.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!v.length) return null;
  const q = (p) => { const i = (v.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return v[lo] + (v[hi] - v[lo]) * (i - lo); };
  const q1 = q(0.25), q3 = q(0.75), iqr = q3 - q1;
  // "Média sem extremos": descarta valores fora de 1,5 × IQR (erros de digitação, unidades diferentes)
  const filtrados = v.filter((x) => x >= q1 - 1.5 * iqr && x <= q3 + 1.5 * iqr);
  const media = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  return { n: v.length, minimo: v[0], maximo: v[v.length - 1], media: media(v), mediana: q(0.5), q1, q3,
    mediaSemExtremos: media(filtrados), descartados: v.length - filtrados.length, minimoSemExtremos: filtrados[0], maximoSemExtremos: filtrados[filtrados.length - 1], limiteInferior: q1 - 1.5 * iqr, limiteSuperior: q3 + 1.5 * iqr };
}

async function pool(itens, limite, fn, job) {
  let i = 0;
  await Promise.all(Array.from({ length: limite }, async () => {
    while (i < itens.length && !job?.cancelado) { const k = i++; await fn(itens[k], k).catch(() => {}); }
  }));
}

/** Preços de referência nas licitações abertas (base local de itens) */
function referenciasAbertas(filtro, uf) {
  const termos = filtro.exigir;
  if (!termos.length) return [];
  const fts = termos.slice(0, 8).map((w) => `"${w}"*`).join(' AND ');
  return db.prepare(`SELECT i.descricao, i.quantidade, i.unidade, i.valor_unitario valorUnitario, l.dados
      FROM (SELECT rowid FROM itens_fts WHERE itens_fts MATCH ? LIMIT 5000) f
      JOIN itens i ON i.rowid = f.rowid JOIN licitacoes l ON l.id = i.licitacao_id
      ${uf ? 'WHERE l.uf = ?' : ''} LIMIT 1000`).all(...[fts, uf].filter(Boolean))
    .filter((r) => itemBate(r.descricao, filtro))
    .map((r) => { const l = JSON.parse(r.dados); return { descricao: r.descricao, quantidade: r.quantidade, unidade: unidadeNorm(r.unidade), valorUnitario: r.valorUnitario,
      orgao: l.orgao, uf: l.uf, municipio: l.municipio, encerramento: l.encerramentoPropostas, link: l.linkPncp, id: l.id, titulo: l.titulo, orgaoCnpj: l.orgaoCnpj, ano: l.ano, sequencial: l.sequencial }; });
}

/* ---------- Situação dos itens e concorrência ---------- */
// situacaoCompraItem no PNCP: 1 em andamento, 2 homologado, 3 anulado/revogado/cancelado, 4 deserto, 5 fracassado
const SIT_INSUCESSO = new Set([4, 5]);
const NOME_SIT = { 1: 'Em andamento', 2: 'Homologado', 3: 'Cancelado', 4: 'Deserto', 5: 'Fracassado' };
// tipoBeneficio: 1 exclusiva ME/EPP, 2 subcontratação ME/EPP, 3 cota reservada ME/EPP
const BENEFICIO = { 1: 'Exclusivo ME/EPP', 2: 'Subcontratação ME/EPP', 3: 'Cota reservada ME/EPP' };

function contarSituacoes(itens) {
  const c = { total: itens.length, homologado: 0, deserto: 0, fracassado: 0, cancelado: 0, andamento: 0, exclusivoMe: 0 };
  for (const it of itens) {
    c[{ 1: 'andamento', 2: 'homologado', 3: 'cancelado', 4: 'deserto', 5: 'fracassado' }[it.situacaoCompraItem] || 'andamento']++;
    if ([1, 3].includes(it.tipoBeneficio)) c.exclusivoMe++;
  }
  const decididos = c.homologado + c.deserto + c.fracassado;
  c.taxaInsucesso = decididos ? ((c.deserto + c.fracassado) / decididos) * 100 : null;
  return c;
}

/**
 * O PNCP não publica quantas empresas disputaram cada item. Estimamos a concorrência por sinais públicos:
 * desconto obtido sobre o estimado, itens desertos/fracassados, quantos fornecedores diferentes vencem
 * e quanto o maior deles concentra.
 */
function medirConcorrencia(registros, sit) {
  const descontos = registros.filter((r) => r.valorEstimado > 0).map((r) => (1 - r.valorHomologado / r.valorEstimado) * 100);
  const descMed = estatisticas(descontos.map((d) => d + 1000))?.mediana; // desloca p/ aceitar negativos
  const descontoMediano = descMed != null ? descMed - 1000 : null;
  const quaseSemDesconto = descontos.filter((d) => d < 3).length;
  const vencedores = new Map();
  for (const r of registros) vencedores.set(r.fornecedorDoc || r.fornecedor, (vencedores.get(r.fornecedorDoc || r.fornecedor) || 0) + 1);
  const maior = Math.max(0, ...vencedores.values());
  const parteMaior = registros.length ? (maior / registros.length) * 100 : null;
  const pontos = [], motivos = [];
  const sinal = (p, txt) => { pontos.push(p); motivos.push({ pontos: p, texto: txt }); };
  if (descontoMediano != null && descontos.length >= 3) {
    const d = descontoMediano.toFixed(1).replace('.', ',');
    if (descontoMediano < 5) sinal(2, `Desconto mediano de só ${d}% sobre o estimado: os itens costumam sair quase pelo preço de referência, sinal de poucos concorrentes.`);
    else if (descontoMediano < 12) sinal(1, `Desconto mediano de ${d}% sobre o estimado: disputa moderada.`);
    else if (descontoMediano >= 25) sinal(-2, `Desconto mediano de ${d}%: disputa forte, as empresas baixam bastante o preço.`);
    else sinal(-1, `Desconto mediano de ${d}% sobre o estimado: disputa razoável.`);
  }
  if (descontos.length >= 8 && quaseSemDesconto / descontos.length >= 0.3)
    sinal(1, `${((quaseSemDesconto / descontos.length) * 100).toFixed(0)}% dos itens saíram com menos de 3% de desconto: em muitas compras houve um só interessado.`);
  if (sit.taxaInsucesso != null && sit.homologado + sit.deserto + sit.fracassado >= 5) {
    const t = sit.taxaInsucesso.toFixed(0);
    if (sit.taxaInsucesso >= 15) sinal(2, `${t}% dos itens terminaram desertos ou fracassados: muitos órgãos não conseguem comprar.`);
    else if (sit.taxaInsucesso >= 5) sinal(1, `${t}% dos itens terminaram desertos ou fracassados.`);
    else sinal(0, `Quase todos os itens foram homologados (${t}% desertos ou fracassados).`);
  }
  if (registros.length >= 8) {
    if (vencedores.size <= 3) sinal(1, `Só ${vencedores.size} fornecedor(es) diferente(s) venceram ${registros.length} itens.`);
    else if (parteMaior >= 40) sinal(1, `Um único fornecedor venceu ${parteMaior.toFixed(0)}% dos itens.`);
    else sinal(-1, `${vencedores.size} fornecedores diferentes venceram ${registros.length} itens: mercado pulverizado.`);
  }
  if (!pontos.length) return { nivel: null, motivos: [{ pontos: 0, texto: 'Dados insuficientes para estimar a concorrência. Aumente a amostra ou use um termo mais simples.' }] };
  const total = pontos.reduce((s, x) => s + x, 0);
  return { nivel: total >= 3 ? 'baixa' : total >= 0 ? 'media' : 'alta', pontos: total, descontoMediano, quaseSemDesconto,
    amostraDescontos: descontos.length, vencedoresDistintos: vencedores.size, parteMaior, motivos };
}

function porMes(registros, unidade) {
  const m = {};
  for (const r of registros) if (r.unidade === unidade && r.data) (m[String(r.data).slice(0, 7)] ??= []).push(r.valorHomologado);
  return Object.entries(m).sort(([a], [b]) => a.localeCompare(b))
    .filter(([, v]) => v.length >= 2).slice(-12).map(([mes, v]) => ({ mes, n: v.length, mediana: estatisticas(v).mediana }));
}

const registroItem = (l, it) => ({
  orgao: l.orgao, orgaoCnpj: l.orgaoCnpj, uf: l.uf, municipio: l.municipio, modalidade: l.modalidade,
  data: String(it.dataAtualizacao || l.publicacao || '').slice(0, 10), descricao: it.descricao, unidade: unidadeNorm(it.unidadeMedida),
  quantidade: it.quantidade, valorUnitario: it.orcamentoSigiloso ? null : it.valorUnitarioEstimado,
  valorTotal: it.orcamentoSigiloso ? null : it.valorTotal, situacao: NOME_SIT[it.situacaoCompraItem] || it.situacaoCompraItemNome,
  beneficio: BENEFICIO[it.tipoBeneficio] || null, materialServico: it.materialOuServico === 'S' ? 'Serviço' : 'Material',
  linkPncp: l.linkPncp, titulo: l.titulo, lid: l.id, numero: it.numeroItem,
});

/* ---------- Chave de produto (agrupa descrições parecidas) ---------- */
const PARADAS = new Set('de da do das dos para com sem em no na nos nas e ou a o os as um uma tipo ref referencia marca modelo item lote conforme '
  .concat('empresa empresas especializada especializado especializadas objeto visando destinado destinada destinados referente aquisicao aquisicoes fornecimento contratacao compra compras prestacao registro preco precos futura eventual eventuais material materiais')
  .split(/\s+/));
export function chaveProduto(descricao, n = 2) {
  const ws = (normalizar(descricao).match(/[a-z0-9]+/g) || []).filter((w) => !PARADAS.has(w) && w.length > 1 && !/^\d+$/.test(w));
  return ws.slice(0, n).join(' ');
}

/** Itens desertos/fracassados: o órgão já abriu outra licitação que pode ser a repetição? (base local) */
function comRepublicacao(lista) {
  if (!lista.length) return lista;
  const porOrgao = new Map();
  for (const r of db.prepare("SELECT id, json_extract(dados, '$.orgaoCnpj') cnpj, objeto, encerramento FROM licitacoes WHERE encerramento IS NULL OR encerramento >= ?").iterate(agoraBR())) {
    if (!porOrgao.has(r.cnpj)) porOrgao.set(r.cnpj, []);
    porOrgao.get(r.cnpj).push(r);
  }
  const itensDe = db.prepare('SELECT descricao FROM itens WHERE licitacao_id = ?');
  for (const d of lista) {
    const abertas = porOrgao.get(d.orgaoCnpj) || [];
    const chave = chaveProduto(d.descricao, 2).split(' ').filter(Boolean);
    if (!chave.length) continue;
    const bate = (t) => { const x = normalizar(t); return chave.every((w) => x.includes(w)); };
    const achou = abertas.find((a) => bate(a.objeto) || itensDe.all(a.id).some((i) => bate(i.descricao)));
    if (achou) d.republicada = { id: achou.id, encerramento: achou.encerramento };
    d.orgaoTemAbertas = abertas.length;
  }
  return lista;
}

/* ---------- Oportunidades: itens desertos e fracassados recentes ---------- */
async function executarDesertas(job) {
  const { termo, uf, amostra } = job.params;
  const filtro = interpretar(termo);
  job.etapa = 'Procurando licitações encerradas no PNCP…';
  const candidatas = [];
  for (let pagina = 1; candidatas.length < amostra && pagina <= 20; pagina++) {
    let r;
    for (let t = 0; !r && t < 3; t++) {
      try { r = await buscar({ q: filtro.consulta, uf, status: 'encerradas', ordenacao: '-data', pagina, tamPagina: 100 }, { ttlMs: CACHE_MS }); }
      catch { if (t === 2 && !candidatas.length) throw new Error('o PNCP não respondeu, tente de novo em alguns minutos'); }
    }
    if (!r) break;
    job.totalPncp = r.total;
    for (const l of r.items) if (candidatas.length < amostra) candidatas.push(l);
    if (r.items.length < 100) break;
  }
  job.licitacoes = candidatas.length;
  job.etapa = 'Lendo a situação de cada item…';
  const todos = [], achados = [];
  await pool(candidatas, 5, async (l) => {
    const lista = await itensPncp(l.orgaoCnpj, l.ano, l.sequencial, { ttlMs: CACHE_MS, retries: 3 });
    for (const it of lista || []) {
      if (filtro.exigir.length && !itemBate(it.descricao, filtro)) continue;
      todos.push(it);
      if (SIT_INSUCESSO.has(it.situacaoCompraItem)) { achados.push(registroItem(l, it)); guardarDeserta(l.id, l, it); }
    }
    job.lidas++; job.itens = achados.length;
  }, job);
  job.etapa = 'Conferindo se os órgãos já repetiram a licitação…';
  return montarDesertas({ termo, uf, lista: achados, situacoes: contarSituacoes(todos),
    amostra: { fonte: 'pncp', encerradasNoPncp: job.totalPncp, licitacoesAnalisadas: candidatas.length, itensLidos: todos.length } });
}

/* ---------- Mais comprados: o que está sendo licitado agora (base local) ---------- */
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const cacheRanking = new Map();
export async function maisComprados({ uf = '', ordem = 'licitacoes' } = {}) {
  if (uf && !UFS.has(uf)) throw Object.assign(new Error('UF inválida'), { status: 400 });
  const chave = uf || 'BR';
  let base = cacheRanking.get(chave);
  if (!base || base.expira < Date.now()) {
    const grupos = new Map();
    let ultimo = 0, lidos = 0;
    const agora = agoraBR();
    const lote = db.prepare(`SELECT i.rowid r, i.licitacao_id lid, i.descricao, i.quantidade q, i.unidade, i.valor_unitario v, l.uf, l.encerramento enc,
        json_extract(l.dados, '$.orgaoCnpj') orgao
      FROM itens i JOIN licitacoes l ON l.id = i.licitacao_id
      WHERE i.rowid > ? ${uf ? 'AND l.uf = ?' : ''} AND (l.encerramento IS NULL OR l.encerramento >= ?) ORDER BY i.rowid LIMIT 20000`);
    for (;;) {
      const rows = lote.all(...[ultimo, uf].filter((x) => x !== ''), agora);
      if (!rows.length) break;
      for (const x of rows) {
        const k = chaveProduto(x.descricao);
        if (!k || k.length < 4) continue;
        let g = grupos.get(k);
        if (!g) { g = { produto: k, exemplo: x.descricao, lic: new Set(), orgaos: new Set(), ufs: new Set(), itens: 0, valorTotal: 0, unidades: {}, proximo: x.enc }; grupos.set(k, g); }
        g.lic.add(x.lid); g.orgaos.add(x.orgao); g.ufs.add(x.uf); g.itens++;
        if (x.v > 0 && x.q > 0) g.valorTotal += x.v * x.q;
        const u = unidadeNorm(x.unidade); (g.unidades[u] ??= []).push(x.v);
        if (x.enc && (!g.proximo || x.enc < g.proximo)) g.proximo = x.enc;
      }
      ultimo = rows[rows.length - 1].r; lidos += rows.length;
      await new Promise((r) => setImmediate(r));
    }
    const lista = [...grupos.values()].filter((g) => g.lic.size >= 2).map((g) => {
      const [unidade, vals] = Object.entries(g.unidades).sort((a, b) => b[1].length - a[1].length)[0];
      return { produto: g.produto, exemplo: String(g.exemplo).slice(0, 120), licitacoes: g.lic.size, orgaos: g.orgaos.size, ufs: g.ufs.size,
        itens: g.itens, valorTotal: Math.round(g.valorTotal * 100) / 100, unidade, precoMediano: estatisticas(vals)?.mediana ?? null, proximoEncerramento: g.proximo };
    });
    const cobertura = db.prepare(`SELECT (SELECT COUNT(*) FROM itens_status s JOIN licitacoes l ON l.id = s.licitacao_id ${uf ? 'WHERE l.uf = ?' : ''}) * 100.0 /
      MAX(1, (SELECT COUNT(*) FROM licitacoes ${uf ? 'WHERE uf = ?' : ''})) p`).get(...(uf ? [uf, uf] : [])).p;
    base = { lista, itensLidos: lidos, cobertura: Math.min(100, Math.round(cobertura)), geradoEm: new Date().toISOString(), expira: Date.now() + 3600_000 };
    cacheRanking.set(chave, base);
  }
  const campo = { licitacoes: 'licitacoes', valor: 'valorTotal', orgaos: 'orgaos' }[ordem] || 'licitacoes';
  return { uf, ordem: campo, itensLidos: base.itensLidos, cobertura: base.cobertura, geradoEm: base.geradoEm, totalProdutos: base.lista.length,
    produtos: [...base.lista].sort((a, b) => b[campo] - a[campo]).slice(0, 100) };
}

/* ---------- Respostas instantâneas pela base local (histórico) ---------- */
const MIN_LOCAL = Number(process.env.MERCADO_MIN_LOCAL || 20);
const desertaDeLinha = (d) => ({ orgao: d.orgao, orgaoCnpj: d.orgao_cnpj, uf: d.uf, municipio: d.municipio, modalidade: d.modalidade, data: d.data,
  descricao: d.descricao, unidade: unidadeNorm(d.unidade), quantidade: d.quantidade, valorUnitario: d.valor_unitario, valorTotal: d.valor_total,
  situacao: d.situacao, beneficio: d.beneficio, materialServico: d.material, linkPncp: d.link, titulo: d.titulo, lid: d.licitacao_id, numero: d.numero });

/** Filtros extras da tela (cidade, órgão, vencedor, período); vazio = sem filtro */
const limparFiltros = (f = {}) => {
  const t = (v) => normalizar(String(v || '').trim()).slice(0, 80);
  const d = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
  return { municipio: t(f.municipio), orgao: t(f.orgao), vencedor: t(f.vencedor), de: d(f.de), ate: d(f.ate) };
};
const temFiltros = (f) => !!(f.municipio || f.orgao || f.vencedor || f.de || f.ate);
const passaFiltros = (r, f) => (!f.municipio || normalizar(r.municipio).includes(f.municipio)) && (!f.orgao || normalizar(r.orgao).includes(f.orgao))
  && (!f.vencedor || normalizar(r.fornecedor).includes(f.vencedor)) && (!f.de || String(r.data || '').slice(0, 10) >= f.de) && (!f.ate || String(r.data || '').slice(0, 10) <= f.ate);

const registroDeLinha = (r) => ({ lid: r.licitacao_id, numero: r.numero, orgao: r.orgao, orgaoCnpj: r.orgao_cnpj, uf: r.uf, municipio: r.municipio,
  esfera: r.esfera, modalidade: r.modalidade, data: r.data, descricao: r.descricao, unidade: unidadeNorm(r.unidade), quantidade: r.quantidade,
  valorEstimado: r.valor_estimado, valorHomologado: r.valor_homologado, valorTotal: r.valor_total, fornecedor: r.fornecedor,
  fornecedorDoc: r.fornecedor_doc, porte: r.porte, exclusivoMe: !!r.exclusivo_me, linkPncp: r.link });

/**
 * Quanto já foi pago por um item, só pela base local (rápido, sem rede): pega a unidade de medida mais comum e devolve faixa de preço,
 * desconto médio sobre o estimado e quem costuma vencer. `null` se houver menos de `minimo` compras parecidas.
 */
export function precoPago(termo, { uf = '', meses = 18, minimo = 3 } = {}) {
  const filtro = interpretar(termo);
  if (!filtro.exigir.length) return null;
  const linhas = precosLocais(filtro.exigir, { uf, meses, limite: 3000 }).filter((r) => itemBate(r.descricao, filtro));
  if (linhas.length < minimo) return null;
  let registros = limparRegistros(linhas.map(registroDeLinha), filtro, termo).registros;
  if (!DESC_SERVICO.test(normalizar(termo || ''))) { const vendas = registros.filter((r) => !ehServico(r)); if (vendas.length) registros = vendas; }
  const porUnidade = {};
  for (const r of registros) (porUnidade[r.unidade] ??= []).push(r);
  const [unidade, rs] = Object.entries(porUnidade).sort((a, b) => b[1].length - a[1].length)[0] || [];
  if (!rs || rs.length < minimo) return null;
  const st = estatisticas(rs.map((r) => r.valorHomologado));
  if (!st) return null;
  const desc = rs.filter((r) => r.valorEstimado > 0).map((r) => (1 - r.valorHomologado / r.valorEstimado) * 100);
  const vencedores = new Map();
  for (const r of rs) {
    const k = r.fornecedorDoc || r.fornecedor || '—', g = vencedores.get(k) || { nome: r.fornecedor || '—', porte: r.porte || '', compras: 0, soma: 0 };
    g.compras++; g.soma += r.valorHomologado; vencedores.set(k, g);
  }
  const datas = rs.map((r) => String(r.data || '').slice(0, 10)).filter(Boolean).sort();
  return { termo, unidade, n: st.n, compras: new Set(rs.map((r) => r.lid)).size, minimo: st.minimoSemExtremos ?? st.minimo, q1: st.q1, mediana: st.mediana,
    media: st.mediaSemExtremos ?? st.media, maximo: st.maximoSemExtremos ?? st.maximo, descontoMedio: desc.length ? desc.reduce((a, x) => a + x, 0) / desc.length : null,
    desde: datas[0] || null, ate: datas[datas.length - 1] || null, outrasUnidades: Object.keys(porUnidade).length - 1,
    vencedores: [...vencedores.values()].sort((a, b) => b.compras - a.compras || a.soma - b.soma).slice(0, 3).map((g) => ({ nome: g.nome, porte: g.porte, compras: g.compras, precoMedio: g.soma / g.compras })) };
}

function analiseLocal(termo, uf, filtros = {}) {
  const filtro = interpretar(termo);
  const fx = limparFiltros(filtros), filtrado = temFiltros(fx);
  const meses = fx.de ? Math.min(120, Math.max(18, Math.ceil((Date.now() - new Date(fx.de).getTime()) / (30 * 86400_000)) + 1)) : 18;
  let precos = precosLocais(filtro.exigir, { uf, meses }).filter((r) => itemBate(r.descricao, filtro));
  if (filtrado) {
    precos = precos.filter((r) => passaFiltros({ municipio: r.municipio, orgao: r.orgao, fornecedor: r.fornecedor, data: r.data }, fx));
    if (!precos.length) throw Object.assign(new Error('Nenhum preço pago encontrado com esses filtros. Tire algum (cidade, órgão, vencedor ou datas) e tente de novo.'), { status: 400, semBase: true });
  } else if (precos.length < MIN_LOCAL) return null;
  const registros = precos.map(registroDeLinha);
  const desertas = desertasLocais(filtro.exigir, { uf, dias: 540 }).filter((d) => itemBate(d.descricao, filtro)).filter((d) => !filtrado || (!fx.vencedor && passaFiltros({ municipio: d.municipio, orgao: d.orgao, fornecedor: '', data: d.data }, fx))).map(desertaDeLinha);
  const homologados = new Map(registros.map((r) => [`${r.lid}|${r.numero}`, r]));
  const sit = { total: homologados.size + desertas.length, homologado: homologados.size, deserto: desertas.filter((d) => d.situacao === 'Deserto').length,
    fracassado: desertas.filter((d) => d.situacao !== 'Deserto').length, cancelado: 0, andamento: 0,
    exclusivoMe: [...homologados.values()].filter((r) => r.exclusivoMe).length + desertas.filter((d) => /exclusivo|cota/i.test(d.beneficio || '')).length };
  sit.taxaInsucesso = sit.total ? ((sit.deserto + sit.fracassado) / sit.total) * 100 : null;
  const datas = registros.map((r) => r.data).filter(Boolean).sort();
  return montarProduto({ termo, uf, filtro, registros, situacoes: sit, desertas,
    amostra: { fonte: 'base', precosPagos: registros.length, licitacoesAnalisadas: new Set(registros.map((r) => r.lid)).size,
      itensEncontrados: homologados.size, desde: datas[0], ate: datas[datas.length - 1] } });
}

function montarDesertas({ termo, uf, lista, amostra, situacoes }) {
  lista = comRepublicacao(lista).sort((a, b) => (b.valorTotal || 0) - (a.valorTotal || 0));
  const grupos = new Map();
  for (const d of lista) {
    const k = chaveProduto(d.descricao) || '—';
    const g = grupos.get(k) || { produto: k, itens: 0, desertos: 0, fracassados: 0, valorTotal: 0, orgaos: new Set() };
    g.itens++; g[d.situacao === 'Deserto' ? 'desertos' : 'fracassados']++; g.valorTotal += d.valorTotal || 0; g.orgaos.add(d.orgaoCnpj);
    grupos.set(k, g);
  }
  return { tipo: 'desertas', termo, uf, geradoEm: new Date().toISOString(), amostra, situacoes,
    produtos: [...grupos.values()].map((g) => ({ ...g, orgaos: g.orgaos.size })).sort((a, b) => b.itens - a.itens || b.valorTotal - a.valorTotal).slice(0, 30),
    itens: lista.slice(0, 300) };
}

function desertasDaBase(termo, uf, dias = 60) {
  const filtro = interpretar(termo);
  const lista = desertasLocais(filtro.exigir, { uf, dias }).filter((d) => !filtro.exigir.length || itemBate(d.descricao, filtro)).map(desertaDeLinha);
  if (!lista.length) return null;
  const sit = { deserto: lista.filter((d) => d.situacao === 'Deserto').length, fracassado: lista.filter((d) => d.situacao !== 'Deserto').length };
  return montarDesertas({ termo, uf, lista, situacoes: sit, amostra: { fonte: 'base', dias, total: lista.length } });
}

async function executar(job) {
  if (job.params.tipo === 'desertas') return executarDesertas(job);
  const { termo, uf, amostra } = job.params;
  const fx = job.params.filtros || limparFiltros();
  const ibge = fx.municipio ? (MUNICIPIOS.find((m) => (!uf || m.uf === uf) && normalizar(m.nome) === fx.municipio)?.ibge || '') : '';
  const filtro = interpretar(termo);
  job.etapa = 'Procurando licitações encerradas no PNCP…';

  // 1) Licitações encerradas com resultado (mais recentes primeiro)
  const candidatas = [];
  for (let pagina = 1; candidatas.length < amostra && pagina <= 20; pagina++) {
    let r;
    for (let tentativa = 0; !r && tentativa < 3; tentativa++) {
      try { r = await buscar({ q: filtro.consulta, uf, municipio: ibge, status: 'encerradas', ordenacao: '-data', pagina, tamPagina: 100 }, { ttlMs: CACHE_MS }); }
      catch (e) { if (tentativa === 2 && !candidatas.length) throw new Error('o PNCP não respondeu, tente de novo em alguns minutos'); }
    }
    if (!r) break;
    job.totalPncp = r.total;
    for (const l of r.items) if (l.temResultado !== false && candidatas.length < amostra) candidatas.push(l);
    if (r.items.length < 100) break;
  }
  job.licitacoes = candidatas.length;

  // 2) Itens de cada licitação que batem com o termo
  job.etapa = 'Lendo os itens das licitações…';
  const alvos = [], todos = [];
  await pool(candidatas, 4, async (l) => {
    const lista = await itensPncp(l.orgaoCnpj, l.ano, l.sequencial, { ttlMs: CACHE_MS, retries: 3 });
    for (const it of lista || []) {
      if (!itemBate(it.descricao, filtro)) continue;
      todos.push({ l, it });
      if (it.temResultado) alvos.push({ l, it });
      if (SIT_INSUCESSO.has(it.situacaoCompraItem)) guardarDeserta(l.id, l, it);
    }
    job.lidas++;
  }, job);
  job.itens = alvos.length;

  // 3) Resultado (vencedor e valor homologado) de cada item
  job.etapa = 'Buscando vencedores e preços pagos…';
  const registros = [];
  await pool(alvos.slice(0, 400), 4, async ({ l, it }) => {
    const res = await resultadosItem(l.orgaoCnpj, l.ano, l.sequencial, it.numeroItem, { ttlMs: CACHE_MS });
    for (const r of res || []) {
      if (r.motivoCancelamento || !r.valorUnitarioHomologado) continue;
      const reg = { ...registroDeResultado(l.id, l, it, r), unidade: unidadeNorm(it.unidadeMedida) };
      guardarPreco(reg); // alimenta o histórico local
      if (temFiltros(fx) && !passaFiltros(reg, fx)) continue;
      registros.push(reg);
    }
    job.resultadosLidos++;
  }, job);

  // 4) Agregações
  job.etapa = 'Calculando…';
  if (temFiltros(fx) && !registros.length) throw new Error('Não achei preço pago com esses filtros nas licitações recentes do PNCP. Tire algum filtro (órgão, vencedor ou datas) ou tente outra cidade.');
  const situacoes = contarSituacoes(todos.map((x) => x.it));
  const fracassos = todos.filter(({ it }) => SIT_INSUCESSO.has(it.situacaoCompraItem)).map(({ l, it }) => registroItem(l, it));
  return montarProduto({ termo, uf, filtro, registros, situacoes, desertas: fracassos,
    amostra: { fonte: 'pncp', encerradasNoPncp: job.totalPncp, licitacoesAnalisadas: candidatas.length, itensEncontrados: alvos.length, precosPagos: registros.length } });
}

/** Monta o resultado da análise de um produto (vale para dados do PNCP ao vivo e para a base local) */
const UN_SERVICO = /^(hora|horas|horah|h|hr|hrs|diaria|diarias|dia|dias|mes|meses|mensal|anual|ano|servico|servicos|sv|serv|vb|verba|global|km|sessao|evento)$/;
const DESC_SERVICO = /locacao|aluguel|hora[ -]?maquina|prestacao de servi|contratacao de empresa|mao de obra|diaria/;
/** Aluguel de máquina, hora trabalhada, serviço: não é venda de produto, e o preço por hora não compara com o preço de compra */
const ehServico = (r) => UN_SERVICO.test(normalizar(r.unidade || '').replace(/[^a-z]/g, '')) || DESC_SERVICO.test(normalizar(r.descricao || ''));

/** Limpeza dos preços pagos antes das estatísticas: tira repetidos, preços inválidos e itens em que o produto só aparece
 * dentro de uma especificação longa (ex.: "kit educacional … formato A4" numa busca por papel A4). */
export function limparRegistros(registros, filtro, termo) {
  const antes = registros.length, vistos = new Set();
  let r = registros.filter((x) => {
    if (!(x.valorHomologado > 0)) return false;
    const k = `${x.lid}|${x.numero}|${x.fornecedorDoc}|${x.valorHomologado}`;
    if (vistos.has(k)) return false;
    vistos.add(k); return true;
  });
  const invalidosOuRepetidos = antes - r.length;
  r = r.map((x) => (x.unidade === 'unidade' && /\bresmas?\b/.test(normalizar(x.descricao || '')) ? { ...x, unidade: 'resma' } : x)); // "…75g, resma." cadastrado como unidade
  let foraDoFoco = 0;
  if (filtro.exigir.length) {
    const limpo = (t) => normalizar(t || '').replace(/^(catser|catmat)\s*\d*\s*[-–]?\s*/, ''); // prefixo de catálogo não é descrição
    const noInicio = (x) => { const d = limpo(x.descricao).slice(0, 130); return filtro.exigir.every((w) => d.includes(w)); };
    // termos com mais de uma palavra ("papel a4"): precisam aparecer juntos (janela curta), não espalhados numa especificação
    const juntos = (x) => {
      const d = limpo(x.descricao).slice(0, 130); if (filtro.exigir.length < 2) return true;
      const w0 = filtro.exigir[0]; let i = d.indexOf(w0);
      while (i >= 0) { const trecho = d.slice(Math.max(0, i - 18), i + w0.length + 30); if (filtro.exigir.every((w) => trecho.includes(w))) return true; i = d.indexOf(w0, i + 1); }
      return false;
    };
    for (const teste of [(x) => noInicio(x) && juntos(x), noInicio]) {
      const foco = r.filter(teste);
      if (foco.length >= 5 && foco.length >= r.length * 0.2) { foraDoFoco = r.length - foco.length; r = foco; break; }
    }
  }
  return { registros: r, limpeza: { invalidosOuRepetidos, foraDoFoco } };
}

function montarProduto({ termo, uf, filtro, registros, situacoes, desertas, amostra }) {
  const lp = limparRegistros(registros, filtro, termo); registros = lp.registros; amostra = { ...amostra, limpeza: lp.limpeza, precosPagos: registros.length };
  if (!DESC_SERVICO.test(normalizar(termo || ''))) { // quem procura "locação de…" quer o serviço; os demais querem a venda do produto
    const vendas = registros.filter((r) => !ehServico(r));
    if (vendas.length) { amostra = { ...amostra, servicosOcultos: registros.length - vendas.length, precosPagos: vendas.length }; registros = vendas; }
  }
  const porUnidade = {};
  for (const r of registros) (porUnidade[r.unidade] ??= []).push(r);
  const unidades = Object.entries(porUnidade).map(([unidade, rs]) => {
    const st = estatisticas(rs.map((r) => r.valorHomologado));
    const desc = rs.filter((r) => r.valorEstimado > 0).map((r) => (1 - r.valorHomologado / r.valorEstimado) * 100);
    return { unidade, ...st, descontoMedio: desc.length ? desc.reduce((s, x) => s + x, 0) / desc.length : null,
      quantidadeTotal: rs.reduce((s, r) => s + (r.quantidade || 0), 0) };
  }).sort((a, b) => b.n - a.n);

  for (const u of unidades) for (const r of porUnidade[u.unidade]) r.foraDaFaixa = u.n >= 8 && (r.valorHomologado < u.limiteInferior || r.valorHomologado > u.limiteSuperior);
  const agrupar = (chave, nome) => {
    const m = new Map();
    for (const r of registros) {
      const k = r[chave] || '—';
      const g = m.get(k) || { nome: r[nome], doc: k, compras: 0, valorTotal: 0, precos: [], ufs: new Set() };
      g.compras++; g.valorTotal += r.valorTotal || 0; g.precos.push(r.valorHomologado); g.ufs.add(r.uf);
      m.set(k, g);
    }
    return [...m.values()].map((g) => ({ nome: g.nome, doc: g.doc, compras: g.compras, valorTotal: g.valorTotal,
      precoMedio: g.precos.reduce((s, x) => s + x, 0) / g.precos.length, ufs: [...g.ufs].join(', ') }))
      .sort((a, b) => b.valorTotal - a.valorTotal).slice(0, 15);
  };
  const porUf = {};
  for (const r of registros) { porUf[r.uf] ??= { uf: r.uf, compras: 0, precos: [] }; porUf[r.uf].compras++; porUf[r.uf].precos.push(r.valorHomologado); }

  const abertas = referenciasAbertas(filtro, uf);
  const resultado = {
    situacoes,
    concorrencia: medirConcorrencia(registros, situacoes),
    desertas: comRepublicacao(desertas.slice(0, 200)),
    porMes: porMes(registros, unidades[0]?.unidade),
    termo, uf, geradoEm: new Date().toISOString(),
    amostra,
    unidades,
    compradores: agrupar('orgaoCnpj', 'orgao'),
    fornecedores: agrupar('fornecedorDoc', 'fornecedor'),
    porUf: Object.values(porUf).map((x) => ({ uf: x.uf, compras: x.compras, mediana: estatisticas(x.precos)?.mediana })).sort((a, b) => b.compras - a.compras),
    registros: registros.sort((a, b) => String(b.data).localeCompare(String(a.data))).slice(0, 300),
    abertas: {
      total: abertas.length,
      // Preço de referência (estimado pelo órgão) por unidade, para comparar com o que foi pago
      unidades: Object.entries(abertas.reduce((m, a) => ((m[a.unidade] ??= []).push(a.valorUnitario), m), {}))
        .map(([unidade, v]) => ({ unidade, ...estatisticas(v) })).filter((u) => u.n).sort((a, b) => b.n - a.n),
      itens: abertas.sort((a, b) => String(a.encerramento).localeCompare(String(b.encerramento))).slice(0, 50),
    },
  };
  return resultado;
}

export function iniciar(usuarioId, { termo, uf = '', amostra = 60, tipo = 'produto', atualizar = false, ...extras }) {
  const fx = limparFiltros(extras);
  termo = String(termo || '').trim().slice(0, 120);
  tipo = tipo === 'desertas' ? 'desertas' : 'produto';
  if (tipo === 'produto' && interpretar(termo).exigir.length === 0) throw new Error('Digite o produto ou serviço (ex.: papel A4, cartucho, merenda)');
  if (uf && !UFS.has(uf)) throw new Error('UF inválida');
  amostra = Math.min(Math.max(Number(amostra) || 60, 10), 2000);
  const chave = `${tipo}|${normalizar(termo)}|${uf}|${amostra}|${JSON.stringify(fx)}`;
  const emCache = cache.get(chave);
  for (const j of jobs.values()) if (j.usuarioId === usuarioId && j.status === 'rodando' && j.chave === chave && !j.cancelado) return publico(j); // mesma análise já rodando: acompanha a que existe
  const id = crypto.randomBytes(8).toString('hex');
  const job = { id, chave, usuarioId, params: { termo, uf, amostra, tipo, filtros: fx }, status: 'rodando', etapa: 'Iniciando…', licitacoes: 0, lidas: 0, itens: 0, resultadosLidos: 0, criado: Date.now() };
  jobs.set(id, job);
  // limpa trabalhos antigos
  for (const [k, j] of jobs) if (Date.now() - j.criado > (j.params.amostra > 500 ? 6 : 1) * 3600_000) jobs.delete(k);
  if (emCache && emCache.expira > Date.now() && !atualizar) { Object.assign(job, { status: 'pronto', resultado: emCache.resultado, doCache: true }); return publico(job); }
  // Base local (histórico de resultados): resposta na hora; "atualizar" força a consulta ao PNCP
  if (!atualizar) {
    if (tipo === 'produto' && temFiltros(fx)) { // com filtros tenta a base (na hora); se não tiver nada, varre o PNCP já filtrando
      try { Object.assign(job, { status: 'pronto', resultado: analiseLocal(termo, uf, fx) }); return publico(job); }
      catch (e) { if (!e.semBase) throw e; }
    } else try {
      const local = tipo === 'produto' ? analiseLocal(termo, uf) : desertasDaBase(termo, uf);
      if (local) { Object.assign(job, { status: 'pronto', resultado: local }); return publico(job); }
    } catch (e) { console.error('[mercado] base local:', e.message); }
  }
  // uma análise por usuário: a nova cancela a anterior (o usuário trocou de aba ou de produto)
  for (const j of jobs.values()) if (j.usuarioId === usuarioId && j.status === 'rodando' && j.id !== id && !(j.params.amostra > 500)) Object.assign(j, { cancelado: true, status: 'erro', erro: 'Análise substituída por uma nova.' });
  executar(job).then((resultado) => {
    if (job.cancelado) return;
    Object.assign(job, { status: 'pronto', resultado });
    cache.set(chave, { resultado, expira: Date.now() + CACHE_MS });
  }).catch((e) => !job.cancelado && Object.assign(job, { status: 'erro', erro: /fetch failed|aborted|timeout/i.test(e.message)
    ? 'O PNCP (portal do governo) não respondeu agora. Tente de novo em alguns minutos.' : `Não foi possível concluir: ${e.message}` }));
  return publico(job);
}

const publico = (j) => ({ id: j.id, status: j.status, etapa: j.etapa, licitacoes: j.licitacoes, lidas: j.lidas, itens: j.itens,
  resultadosLidos: j.resultadosLidos, erro: j.erro, resultado: j.resultado, doCache: !!j.doCache });

export function consultar(usuarioId, id) {
  const j = jobs.get(id);
  if (!j || j.usuarioId !== usuarioId) { const e = new Error('Análise não encontrada (pode ter expirado). Rode de novo.'); e.status = 404; throw e; }
  return publico(j);
}

/** Análises grandes (mais de 500 licitações) do usuário: seguem rodando no servidor mesmo que ele saia da página */
export function minhasGrandes(usuarioId) {
  return [...jobs.values()].filter((j) => j.usuarioId === usuarioId && j.params.amostra > 500 && j.status !== 'erro')
    .sort((a, b) => b.criado - a.criado).slice(0, 5)
    .map((j) => ({ id: j.id, status: j.status, etapa: j.etapa, licitacoes: j.licitacoes, lidas: j.lidas, criado: j.criado, params: { tipo: j.params.tipo, termo: j.params.termo, uf: j.params.uf, amostra: j.params.amostra, ...j.params.filtros } }));
}
