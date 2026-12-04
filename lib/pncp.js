// Cliente da API pública do PNCP (Portal Nacional de Contratações Públicas)
// Documentação: https://www.gov.br/pncp/pt-br/acesso-a-informacao/dados-abertos

const SEARCH_URL = 'https://pncp.gov.br/api/search/';
const PNCP_API = 'https://pncp.gov.br/api/pncp/v1';

export const UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

export const MODALIDADES = {
  1: 'Leilão Eletrônico',
  2: 'Diálogo Competitivo',
  3: 'Concurso',
  4: 'Concorrência Eletrônica',
  5: 'Concorrência Presencial',
  6: 'Pregão Eletrônico',
  7: 'Pregão Presencial',
  8: 'Dispensa',
  9: 'Inexigibilidade',
  10: 'Manifestação de Interesse',
  11: 'Pré-qualificação',
  12: 'Credenciamento',
  13: 'Leilão Presencial',
};

// Cache simples em memória
const cache = new Map();
function cacheGet(key) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  cache.delete(key);
  return undefined;
}
function cacheSet(key, value, ttlMs) {
  cache.set(key, { value, expires: Date.now() + ttlMs });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
}

async function fetchJson(url, { retries = 5, ttlMs = 5 * 60_000 } = {}) {
  const cached = cacheGet(url);
  if (cached !== undefined) return cached;

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'radar-licitacoes/1.0' },
        signal: AbortSignal.timeout(45_000),
      });
      if (res.status === 204) { cacheSet(url, [], ttlMs); return []; }
      if (!res.ok) throw new Error(`PNCP respondeu HTTP ${res.status}`);
      const text = await res.text();
      const data = text ? JSON.parse(text) : null;
      cacheSet(url, data, ttlMs);
      return data;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
  throw lastErr;
}

/**
 * Busca editais no PNCP.
 * status: recebendo_proposta | encerradas | todos
 * ordenacao: -data (mais recentes) | data | relevancia
 */
export async function buscar({
  q = '', uf = '', modalidade = '', municipio = '', status = 'recebendo_proposta',
  ordenacao = '-data', pagina = 1, tamPagina = 20,
} = {}, opts = {}) {
  const params = new URLSearchParams({
    q, tipos_documento: 'edital', ordenacao, pagina: String(pagina),
    tam_pagina: String(Math.min(Number(tamPagina) || 20, 100)),
  });
  if (status && status !== 'todos') params.set('status', status);
  if (uf) params.set('ufs', uf);
  if (modalidade) params.set('modalidades', modalidade);
  if (municipio) params.set('municipios', municipio);

  const data = await fetchJson(`${SEARCH_URL}?${params}`, opts);
  return {
    total: data?.total ?? 0,
    items: (data?.items ?? []).map(normalizar),
  };
}

function normalizar(it) {
  return {
    id: it.numero_controle_pncp,
    titulo: it.title,
    objeto: it.description,
    orgao: it.orgao_nome,
    orgaoCnpj: it.orgao_cnpj,
    unidade: it.unidade_nome,
    municipio: it.municipio_nome,
    ibge: it.codigo_ibge || null,
    uf: it.uf,
    esfera: it.esfera_nome,
    modalidade: it.modalidade_licitacao_nome,
    modalidadeId: it.modalidade_licitacao_id,
    situacao: it.situacao_nome,
    ano: it.ano,
    sequencial: it.numero_sequencial,
    publicacao: it.data_publicacao_pncp,
    aberturaPropostas: it.data_inicio_vigencia,
    encerramentoPropostas: it.data_fim_vigencia,
    valor: it.valor_global,
    srp: it.srp,
    cancelado: it.cancelado,
    temResultado: it.tem_resultado,
    // só nas que já têm resultado (as abertas ficam menores no banco)
    ...(it.tem_resultado ? { valorEstimado: it.valor_total_estimado, valorHomologado: it.valor_total_homologado, temContrato: !!it.tem_contrato_empenho,
      atualizacao: it.data_atualizacao_pncp, plataforma: it.usuario_nome || '' } : {}),
    linkPncp: it.item_url ? `https://pncp.gov.br/app/editais/${it.orgao_cnpj}/${it.ano}/${it.numero_sequencial}` : null,
  };
}

export async function itens(cnpj, ano, seq, { ttlMs = 30 * 60_000, retries = 5 } = {}) {
  return fetchJson(`${PNCP_API}/orgaos/${cnpj}/compras/${ano}/${seq}/itens?pagina=1&tamanhoPagina=500`, { ttlMs, retries });
}

/** Resultado de um item: fornecedor vencedor e valor homologado */
export async function resultadosItem(cnpj, ano, seq, numeroItem, { ttlMs = 6 * 3600_000 } = {}) {
  return fetchJson(`${PNCP_API}/orgaos/${cnpj}/compras/${ano}/${seq}/itens/${numeroItem}/resultados`, { ttlMs, retries: 3 });
}

export async function arquivos(cnpj, ano, seq) {
  const list = await fetchJson(`${PNCP_API}/orgaos/${cnpj}/compras/${ano}/${seq}/arquivos`, { ttlMs: 30 * 60_000 });
  return (list || []).filter((a) => a.statusAtivo !== false).map((a) => ({
    titulo: a.titulo, tipo: a.tipoDocumentoNome, url: a.url, data: a.dataPublicacaoPncp,
  }));
}

/**
 * Licitações com propostas abertas de uma UF pela API de busca (rápida: ~1 s por 100).
 * A API limita pagina × tamanho a 10.000; acima disso a sincronização divide por modalidade.
 */
export async function abertasBusca({ uf, modalidade = '', pagina = 1 }) {
  return buscar({ uf, modalidade, status: 'recebendo_proposta', ordenacao: '-data', pagina, tamPagina: 100 }, { ttlMs: 0, retries: 6 });
}

/** Conta resultados no PNCP (usado para "licitações encerradas" no painel) */
export async function contar(params) {
  const r = await buscar({ ...params, tamPagina: 1 }, { ttlMs: 60 * 60_000 });
  return r.total;
}

const ESFERAS = { F: 'Federal', E: 'Estadual', M: 'Municipal', D: 'Distrital' };

/**
 * API de consulta: contratações com propostas abertas, por UF.
 * Traz valor total estimado, município (código IBGE) e datas — usada na sincronização local.
 */
export async function propostasAbertas(uf, pagina, dataFinal) {
  const url = `https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${dataFinal}&uf=${uf}&pagina=${pagina}&tamanhoPagina=50`;
  const d = await fetchJson(url, { ttlMs: 0, retries: 6 });
  return {
    totalPaginas: d?.totalPaginas ?? 0,
    items: (d?.data ?? []).map((c) => ({
      id: c.numeroControlePNCP,
      titulo: `${c.tipoInstrumentoConvocatorioNome || 'Edital'} nº ${c.numeroCompra}/${c.anoCompra}`,
      objeto: c.objetoCompra,
      orgao: c.orgaoEntidade?.razaoSocial,
      orgaoCnpj: c.orgaoEntidade?.cnpj,
      unidade: c.unidadeOrgao?.nomeUnidade,
      municipio: c.unidadeOrgao?.municipioNome,
      ibge: c.unidadeOrgao?.codigoIbge,
      uf: c.unidadeOrgao?.ufSigla || uf,
      esfera: ESFERAS[c.orgaoEntidade?.esferaId] || '',
      modalidade: c.modalidadeNome,
      modalidadeId: String(c.modalidadeId),
      situacao: c.situacaoCompraNome,
      ano: String(c.anoCompra),
      sequencial: String(c.sequencialCompra),
      publicacao: c.dataPublicacaoPncp,
      aberturaPropostas: c.dataAberturaProposta,
      encerramentoPropostas: c.dataEncerramentoProposta,
      valor: c.valorTotalEstimado || null,
      srp: !!c.srp,
      linkPncp: `https://pncp.gov.br/app/editais/${c.orgaoEntidade?.cnpj}/${c.anoCompra}/${c.sequencialCompra}`,
      linkSistemaOrigem: c.linkSistemaOrigem || null,
    })),
  };
}
