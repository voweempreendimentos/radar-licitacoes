// Oportunidades: o que está sendo ofertado agora + quanto já foi pago por itens parecidos + preço sugerido e custo máximo para a margem desejada.
// Tudo sai da base local (licitações abertas, itens e preços pagos): instantâneo, sem rede. São estimativas — não garantem resultado.
import { db } from './db.js';
import { agoraBR, buscarLocal } from './licitacoes.js';
import { precoPago } from './mercado.js';

const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const SEM_VALOR = new Set(['de', 'da', 'do', 'das', 'dos', 'para', 'com', 'sem', 'em', 'e', 'a', 'o', 'as', 'os', 'ou', 'no', 'na', 'nos', 'nas', 'por', 'tipo', 'marca',
  'modelo', 'similar', 'conforme', 'material', 'item', 'unidade', 'aproximadamente', 'cor', 'tamanho', 'novo', 'nova']);

/** "CATMAT 123 - Cadeira de escritório giratória, com braços" → "cadeira escritorio giratoria" (poucas palavras-chave para achar preços parecidos) */
export function termoDoItem(descricao, n = 3) {
  const limpa = norm(descricao).replace(/^(catser|catmat)\s*\d*\s*[-–:]?\s*/, '');
  const palavras = (limpa.match(/[a-z0-9]+/g) || []).filter((w) => w.length >= 3 && !/^\d/.test(w) && !SEM_VALOR.has(w));
  return [...new Set(palavras)].slice(0, n).join(' ');
}

// guarda por 10 minutos: várias licitações repetem o mesmo tipo de item
const memo = new Map();
function historico(termo, uf) {
  const k = `${termo}|${uf}`, hit = memo.get(k);
  if (hit && hit.ate > Date.now()) return hit.v;
  let v = null;
  try { v = precoPago(termo, { uf, minimo: 3 }); } catch { v = null; }
  memo.set(k, { v, ate: Date.now() + 10 * 60_000 });
  if (memo.size > 500) memo.delete(memo.keys().next().value);
  return v;
}
export const _limparMemo = () => memo.clear();

/** Preço pago antes para um item: tenta 3 palavras e, se faltar base, 2 */
export function referenciaDoItem(descricao, uf = '') {
  const t3 = termoDoItem(descricao, 3), t2 = termoDoItem(descricao, 2);
  for (const t of [...new Set([t3, t2])].filter(Boolean)) {
    const local = uf ? historico(t, uf) : null, h = local || historico(t, ''); // sem base no estado: usa o Brasil
    if (h) return { ...h, escopo: local ? uf : 'Brasil' };
  }
  return null;
}

/** Preço sugerido para propor (faixa competitiva entre o 1º quartil e a mediana do que já foi pago), sem passar do estimado pelo órgão */
export function precoSugerido(ref, estimadoUnit) {
  const competitivo = (ref.q1 + ref.mediana) / 2;
  const teto = estimadoUnit > 0 ? estimadoUnit : null;
  const preco = teto ? Math.min(competitivo, teto) : competitivo;
  return { preco: r2(preco), agressivo: r2(teto ? Math.min(ref.q1, teto) : ref.q1), limitadoPeloEstimado: !!(teto && competitivo > teto), mercadoAcimaDoEstimado: !!(teto && ref.mediana > teto * 1.02) };
}

const diasAte = (iso) => (iso ? Math.ceil((Date.parse(`${String(iso).slice(0, 16)}:00Z`) - Date.parse(`${agoraBR()}Z`)) / 86400_000) : null);

/** Monta a oportunidade de uma licitação a partir dos itens que batem com o que a empresa vende */
export function montarOportunidade(l, itens, { margem, uf }) {
  const linhas = [];
  for (const it of itens.slice(0, 6)) {
    const qtd = Number(it.quantidade) > 0 ? Number(it.quantidade) : null;
    const est = Number(it.valorUnitario) > 0 ? Number(it.valorUnitario) : null;
    const ref = referenciaDoItem(it.descricao, uf || l.uf || '');
    const sug = ref ? precoSugerido(ref, est) : null;
    linhas.push({ numero: it.numero, descricao: String(it.descricao || '').slice(0, 160), quantidade: qtd, unidade: it.unidade || '', estimadoUnit: r2(est),
      estimadoTotal: qtd && est ? r2(qtd * est) : null,
      pago: ref ? { n: ref.n, compras: ref.compras, unidade: ref.unidade, minimo: r2(ref.minimo), q1: r2(ref.q1), mediana: r2(ref.mediana), maximo: r2(ref.maximo), descontoMedio: r2(ref.descontoMedio),
        desde: ref.desde, ate: ref.ate, escopo: ref.escopo, vencedores: ref.vencedores.map((v) => ({ ...v, precoMedio: r2(v.precoMedio) })) } : null,
      sugerido: sug ? { unit: sug.preco, total: qtd ? r2(qtd * sug.preco) : null, agressivo: sug.agressivo, custoMaxUnit: r2(sug.preco * (1 - margem / 100)),
        custoMaxTotal: qtd ? r2(qtd * sug.preco * (1 - margem / 100)) : null, limitadoPeloEstimado: sug.limitadoPeloEstimado, mercadoAcimaDoEstimado: sug.mercadoAcimaDoEstimado } : null });
  }
  linhas.sort((a, b) => (a.sugerido ? 0 : 1) - (b.sugerido ? 0 : 1)); // primeiro os itens que têm preço de comparação
  const comBase = linhas.filter((x) => x.sugerido && x.quantidade);
  const estimadoBase = comBase.reduce((s, x) => s + (x.estimadoTotal || 0), 0);
  const sugerido = comBase.reduce((s, x) => s + (x.sugerido.total || 0), 0);
  const custoMax = comBase.reduce((s, x) => s + (x.sugerido.custoMaxTotal || 0), 0);
  const comEstimado = comBase.filter((x) => x.estimadoTotal);
  const estComp = comEstimado.reduce((s, x) => s + x.estimadoTotal, 0), sugComp = comEstimado.reduce((s, x) => s + x.sugerido.total, 0);
  const folga = estComp > 0 ? ((estComp - sugComp) / estComp) * 100 : null; // quanto o órgão estima acima do preço sugerido
  let sinal = 'sem-dados';
  if (comBase.length) {
    if (comBase.some((x) => x.sugerido.mercadoAcimaDoEstimado)) sinal = 'apertada';
    else if (folga == null) sinal = 'ok';
    else sinal = folga >= 8 ? 'boa' : folga >= 0 ? 'ok' : 'apertada';
  }
  const encerra = l.encerramentoPropostas || null;
  return { id: l.id, titulo: l.titulo || '', objeto: String(l.objeto || '').replace(/\s+/g, ' ').trim().slice(0, 260), orgao: l.orgao || '', municipio: l.municipio || '', uf: l.uf || '',
    modalidade: l.modalidade || '', encerramento: encerra, prazoDias: diasAte(encerra), link: l.linkPncp || '', valorLicitacao: r2(l.valor),
    sinal, folgaPct: r2(folga), itensComHistorico: comBase.length, itensTotal: linhas.length,
    totais: comBase.length ? { estimado: r2(estimadoBase), sugerido: r2(sugerido), descontoSobreEstimadoPct: estimadoBase > 0 ? r2(((estimadoBase - sugerido) / estimadoBase) * 100) : null, custoMaximo: r2(custoMax), margemPct: margem } : null,
    itens: linhas };
}

/** Termos que o usuário já usa nos alertas (para sugerir o que pesquisar) */
export function sugestoes(usuarioId) {
  try {
    return [...new Set(db.prepare("SELECT q FROM alertas WHERE usuario_id = ? AND TRIM(COALESCE(q, '')) <> '' ORDER BY id DESC LIMIT 8").all(usuarioId).map((r) => String(r.q).trim()))].slice(0, 6);
  } catch { return []; }
}

const ORDEM = {
  prazo: (a, b) => String(a.encerramento || '9').localeCompare(String(b.encerramento || '9')),
  folga: (a, b) => (b.folgaPct ?? -1e9) - (a.folgaPct ?? -1e9),
  valor: (a, b) => (b.totais?.sugerido ?? b.valorLicitacao ?? 0) - (a.totais?.sugerido ?? a.valorLicitacao ?? 0),
};

/**
 * Lista as oportunidades abertas para o que a empresa vende.
 * `q`: o que vende (obrigatório; sem ele sugere os termos dos alertas). `direta`: só dispensa/inexigibilidade.
 */
export function listar(usuarioId, { q = '', uf = '', ibge = '', direta = true, margem = 20, ordem = 'prazo', limite = 24 } = {}) {
  const termo = String(q || '').trim().slice(0, 80), sug = sugestoes(usuarioId);
  const m = Math.min(60, Math.max(0, Number(margem))), marg = Number.isFinite(m) ? m : 20;
  const cidade = /^\d{7}$/.test(String(ibge || '')) ? String(ibge) : '';
  const base = { filtros: { q: termo, uf: String(uf || '').toUpperCase().slice(0, 2), ibge: cidade, direta: !!direta, margem: marg, ordem: ORDEM[ordem] ? ordem : 'prazo' }, sugestoes: sug, geradoEm: new Date().toISOString() };
  if (termo.length < 3) return { ...base, precisa: 'q', total: 0, itens: [] };
  const busca = buscarLocal({ q: termo, uf: base.filtros.uf, ibge: cidade, modalidade: direta ? 'direta' : '', emItens: true, ordenacao: 'encerramento', tamPagina: Math.min(60, Math.max(limite, 1) * 2) });
  const itens = busca.items.filter((l) => l.itensEncontrados?.length).map((l) => montarOportunidade(l, l.itensEncontrados, { margem: marg, uf: base.filtros.uf }));
  itens.sort(ORDEM[base.filtros.ordem]);
  const recorte = itens.slice(0, limite);
  const comHist = recorte.filter((o) => o.itensComHistorico);
  const folgas = comHist.map((o) => o.folgaPct).filter((x) => x != null);
  return { ...base, total: busca.total, mostrando: recorte.length, resumo: { comHistorico: comHist.length, boas: recorte.filter((o) => o.sinal === 'boa').length,
    folgaMediaPct: folgas.length ? r2(folgas.reduce((s, x) => s + x, 0) / folgas.length) : null }, itens: recorte };
}
