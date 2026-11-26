// Análise de mercado: para um produto/serviço, busca licitações ENCERRADAS no PNCP com resultado,
// encontra os itens correspondentes e reúne quem comprou, quem venceu e por quanto (valor homologado).
// Também mostra os preços de referência das licitações ABERTAS que estão na base local.
import crypto from 'node:crypto';
import { db } from './db.js';
import { buscar, itens as itensPncp, resultadosItem } from './pncp.js';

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

const unidadeNorm = (u) => {
  const x = normalizar(u).replace(/[^a-z]/g, '');
  const mapa = { un: 'unidade', und: 'unidade', unid: 'unidade', unidade: 'unidade', pacote: 'pacote', pc: 'peça', peca: 'peça',
    cx: 'caixa', caixa: 'caixa', caixas: 'caixa', cxa: 'caixa', pac: 'pacote', pcte: 'pacote', pct: 'pacote', pacotes: 'pacote', resmas: 'resma', rs: 'resma', folha: 'folha', folhas: 'folha', fl: 'folha', unidades: 'unidade', pecas: 'peça', litros: 'litro', metros: 'metro', galao: 'galão', frasco: 'frasco', fr: 'frasco', kg: 'kg', quilo: 'kg', quilograma: 'kg', l: 'litro', lt: 'litro', litro: 'litro', resma: 'resma', m: 'metro', metro: 'metro', mes: 'mês', servico: 'serviço' };
  return mapa[x] || (x || 'não informada');
};

function estatisticas(valores) {
  const v = valores.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!v.length) return null;
  const q = (p) => { const i = (v.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return v[lo] + (v[hi] - v[lo]) * (i - lo); };
  const q1 = q(0.25), q3 = q(0.75), iqr = q3 - q1;
  // "Média sem extremos": descarta valores fora de 1,5 × IQR (erros de digitação, unidades diferentes)
  const filtrados = v.filter((x) => x >= q1 - 1.5 * iqr && x <= q3 + 1.5 * iqr);
  const media = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  return { n: v.length, minimo: v[0], maximo: v[v.length - 1], media: media(v), mediana: q(0.5), q1, q3,
    mediaSemExtremos: media(filtrados), descartados: v.length - filtrados.length };
}

async function pool(itens, limite, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: limite }, async () => {
    while (i < itens.length) { const k = i++; await fn(itens[k], k).catch(() => {}); }
  }));
}

/** Preços de referência nas licitações abertas (base local de itens) */
function referenciasAbertas(filtro, uf) {
  const termos = filtro.exigir;
  if (!termos.length) return [];
  const fts = termos.slice(0, 8).map((w) => `"${w}"*`).join(' AND ');
  return db.prepare(`SELECT i.descricao, i.quantidade, i.unidade, i.valor_unitario valorUnitario, l.dados FROM itens_fts f
      JOIN itens i ON i.licitacao_id = f.licitacao_id AND i.numero = f.numero
      JOIN licitacoes l ON l.id = f.licitacao_id
      WHERE itens_fts MATCH ? ${uf ? 'AND l.uf = ?' : ''} LIMIT 1000`).all(...[fts, uf].filter(Boolean))
    .filter((r) => itemBate(r.descricao, filtro))
    .map((r) => { const l = JSON.parse(r.dados); return { descricao: r.descricao, quantidade: r.quantidade, unidade: unidadeNorm(r.unidade), valorUnitario: r.valorUnitario,
      orgao: l.orgao, uf: l.uf, municipio: l.municipio, encerramento: l.encerramentoPropostas, link: l.linkPncp, id: l.id, titulo: l.titulo, orgaoCnpj: l.orgaoCnpj, ano: l.ano, sequencial: l.sequencial }; });
}

async function executar(job) {
  const { termo, uf, amostra } = job.params;
  const filtro = interpretar(termo);
  job.etapa = 'Procurando licitações encerradas no PNCP…';

  // 1) Licitações encerradas com resultado (mais recentes primeiro)
  const candidatas = [];
  for (let pagina = 1; candidatas.length < amostra && pagina <= 5; pagina++) {
    let r;
    for (let tentativa = 0; !r && tentativa < 3; tentativa++) {
      try { r = await buscar({ q: filtro.consulta, uf, status: 'encerradas', ordenacao: '-data', pagina, tamPagina: 100 }, { ttlMs: CACHE_MS }); }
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
  const alvos = [];
  await pool(candidatas, 4, async (l) => {
    const lista = await itensPncp(l.orgaoCnpj, l.ano, l.sequencial, { ttlMs: CACHE_MS, retries: 3 });
    for (const it of lista || []) if (it.temResultado && itemBate(it.descricao, filtro)) alvos.push({ l, it });
    job.lidas++;
  });
  job.itens = alvos.length;

  // 3) Resultado (vencedor e valor homologado) de cada item
  job.etapa = 'Buscando vencedores e preços pagos…';
  const registros = [];
  await pool(alvos.slice(0, 400), 4, async ({ l, it }) => {
    const res = await resultadosItem(l.orgaoCnpj, l.ano, l.sequencial, it.numeroItem, { ttlMs: CACHE_MS });
    for (const r of res || []) {
      if (r.motivoCancelamento || !r.valorUnitarioHomologado) continue;
      registros.push({
        orgao: l.orgao, orgaoCnpj: l.orgaoCnpj, uf: l.uf, municipio: l.municipio, esfera: l.esfera, modalidade: l.modalidade,
        data: r.dataResultado || l.publicacao?.slice(0, 10), descricao: it.descricao, unidade: unidadeNorm(it.unidadeMedida),
        quantidade: r.quantidadeHomologada ?? it.quantidade, valorEstimado: it.orcamentoSigiloso ? null : it.valorUnitarioEstimado,
        valorHomologado: r.valorUnitarioHomologado, valorTotal: r.valorTotalHomologado,
        fornecedor: r.nomeRazaoSocialFornecedor,
        // Pessoa física: não expõe o CPF (LGPD); usa um identificador interno só para agrupar
        fornecedorDoc: String(r.niFornecedor || '').length === 11 ? `PF-${crypto.createHash('sha256').update(String(r.niFornecedor)).digest('hex').slice(0, 8)}` : r.niFornecedor, porte: { 1: 'ME', 2: 'EPP', 3: 'Demais' }[r.porteFornecedorId] || '',
        linkPncp: l.linkPncp,
      });
    }
    job.resultadosLidos++;
  });

  // 4) Agregações
  job.etapa = 'Calculando…';
  const porUnidade = {};
  for (const r of registros) (porUnidade[r.unidade] ??= []).push(r);
  const unidades = Object.entries(porUnidade).map(([unidade, rs]) => {
    const st = estatisticas(rs.map((r) => r.valorHomologado));
    const desc = rs.filter((r) => r.valorEstimado > 0).map((r) => (1 - r.valorHomologado / r.valorEstimado) * 100);
    return { unidade, ...st, descontoMedio: desc.length ? desc.reduce((s, x) => s + x, 0) / desc.length : null,
      quantidadeTotal: rs.reduce((s, r) => s + (r.quantidade || 0), 0) };
  }).sort((a, b) => b.n - a.n);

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
    termo, uf, geradoEm: new Date().toISOString(),
    amostra: { encerradasNoPncp: job.totalPncp, licitacoesAnalisadas: candidatas.length, itensEncontrados: alvos.length, precosPagos: registros.length },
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

export function iniciar(usuarioId, { termo, uf = '', amostra = 60 }) {
  termo = String(termo || '').trim().slice(0, 120);
  if (interpretar(termo).exigir.length === 0) throw new Error('Digite o produto ou serviço (ex.: papel A4, cartucho, merenda)');
  if (uf && !/^[A-Z]{2}$/.test(uf)) throw new Error('UF inválida');
  amostra = Math.min(Math.max(Number(amostra) || 60, 10), 150);
  const chave = `${normalizar(termo)}|${uf}|${amostra}`;
  const emCache = cache.get(chave);
  const id = crypto.randomBytes(8).toString('hex');
  const job = { id, usuarioId, params: { termo, uf, amostra }, status: 'rodando', etapa: 'Iniciando…', licitacoes: 0, lidas: 0, itens: 0, resultadosLidos: 0, criado: Date.now() };
  jobs.set(id, job);
  // limpa trabalhos antigos
  for (const [k, j] of jobs) if (Date.now() - j.criado > 3600_000) jobs.delete(k);
  if (emCache && emCache.expira > Date.now()) { Object.assign(job, { status: 'pronto', resultado: emCache.resultado, doCache: true }); return publico(job); }
  if ([...jobs.values()].some((j) => j.usuarioId === usuarioId && j.status === 'rodando' && j.id !== id)) {
    jobs.delete(id); throw new Error('Você já tem uma análise em andamento. Aguarde ela terminar.');
  }
  executar(job).then((resultado) => {
    Object.assign(job, { status: 'pronto', resultado });
    cache.set(chave, { resultado, expira: Date.now() + CACHE_MS });
  }).catch((e) => Object.assign(job, { status: 'erro', erro: /fetch failed|aborted|timeout/i.test(e.message)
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
