// Reequilíbrio: encontra contratos públicos já assinados (PNCP) em que a empresa contratada tem direito a reajuste,
// repactuação ou revisão (reequilíbrio) e ainda não pediu, calcula o valor com os índices oficiais e prepara o pedido.
//
// Base legal (Lei 14.133/2021): reajuste obrigatório a cada 12 meses contados da data-base (art. 25, §7º; art. 92, V e §3º),
// repactuação nos serviços com mão de obra dedicada (art. 6º, LIX; art. 25, §8º, II; art. 135), revisão por fato
// imprevisível ou fato do príncipe (art. 124, II, d) e por mudança de tributos e encargos (art. 134). O pedido de
// reequilíbrio tem de ser feito durante a vigência e antes de eventual prorrogação (art. 131, parágrafo único).
//
// Índices: Banco Central (SGS: IPCA, IPCA-E, INPC, IGP-M, IGP-DI, INCC-DI) e IBGE/SIDRA (SINAPI, custo do m² por UF).
// Os valores são ESTIMATIVAS a partir do que está publicado no PNCP; o pedido final usa as medições reais.
import { db, getConfig, setConfig } from './db.js';

const CONSULTA = 'https://pncp.gov.br/api/consulta/v1';
const PNCP = 'https://pncp.gov.br/api/pncp/v1';

/* ---------- Datas ---------- */
const iso = (d) => (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);
export const mesDe = (d) => String(d || '').slice(0, 7);
export function addMeses(data, n) {
  const [a, m, d] = String(data).slice(0, 10).split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d || 1, ultimo));
  return iso(alvo);
}
const proxMes = (mes) => addMeses(`${mes}-01`, 1).slice(0, 7);
const dias = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** Meses (com fração) entre duas datas */
export const mesesEntre = (a, b) => Math.max(0, dias(a, b) / 30.4375);
const hojeIso = () => iso(new Date(Date.now() - 3 * 3600_000));
export const fmtMes = (mes) => { const [a, m] = String(mes).split('-'); return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(m) - 1]}/${a}`; };
export const fmtData = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

/* ---------- Índices oficiais ---------- */
export const INDICES = {
  IPCA: { nome: 'IPCA', orgao: 'IBGE', sgs: 433, descricao: 'Índice Nacional de Preços ao Consumidor Amplo' },
  'IPCA-E': { nome: 'IPCA-E', orgao: 'IBGE', sgs: 10764, descricao: 'Índice Nacional de Preços ao Consumidor Amplo Especial' },
  INPC: { nome: 'INPC', orgao: 'IBGE', sgs: 188, descricao: 'Índice Nacional de Preços ao Consumidor' },
  'IGP-M': { nome: 'IGP-M', orgao: 'FGV', sgs: 189, descricao: 'Índice Geral de Preços do Mercado' },
  'IGP-DI': { nome: 'IGP-DI', orgao: 'FGV', sgs: 190, descricao: 'Índice Geral de Preços – Disponibilidade Interna' },
  'INCC-DI': { nome: 'INCC-DI', orgao: 'FGV', sgs: 192, descricao: 'Índice Nacional de Custo da Construção' },
  SINAPI: { nome: 'SINAPI', orgao: 'IBGE/Caixa', nivel: true, descricao: 'custo médio do m² da construção (SINAPI) na UF da obra' },
};
const UF_IBGE = { 11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA',
  31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF', 1: 'BR' };

db.exec('CREATE TABLE IF NOT EXISTS indices (serie TEXT NOT NULL, mes TEXT NOT NULL, valor REAL NOT NULL, PRIMARY KEY (serie, mes))');
db.exec('CREATE TABLE IF NOT EXISTS reeq_vistos (controle TEXT PRIMARY KEY, motivo TEXT, visto_em TEXT NOT NULL DEFAULT (datetime(\'now\')))');

let cacheSeries = new Map();
function serie(nome) {
  if (!cacheSeries.has(nome)) cacheSeries.set(nome, new Map(db.prepare('SELECT mes, valor FROM indices WHERE serie = ? ORDER BY mes').all(nome).map((r) => [r.mes, r.valor])));
  return cacheSeries.get(nome);
}
const nomeSerie = (indice, uf) => (indice === 'SINAPI' ? (serie(`SINAPI-${uf}`).size ? `SINAPI-${uf}` : 'SINAPI-BR') : indice);

export async function getJson(url, { tentativas = 3, timeout = 30_000 } = {}) {
  let erro;
  for (let t = 0; t < tentativas; t++) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'radar-licitacoes/1.0' }, signal: AbortSignal.timeout(timeout) });
      if (r.status === 204 || r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const txt = await r.text();
      return txt ? JSON.parse(txt) : null;
    } catch (e) { erro = e; await new Promise((ok) => setTimeout(ok, 1500 * 2 ** t)); }
  }
  throw erro;
}

export const estadoIndices = () => ({ atualizadoEm: getConfig('indices_atualizado') ? new Date(Number(getConfig('indices_atualizado'))).toISOString() : null,
  ultimos: Object.fromEntries(Object.keys(INDICES).map((k) => { const s = serie(nomeSerie(k, 'BR')); const m = [...s.keys()].pop(); return [k, m || null]; })) });

/** Baixa as séries mensais (desde 2017) — uma vez por dia */
export async function atualizarIndices({ forcar = false } = {}) {
  if (!forcar && Date.now() - Number(getConfig('indices_atualizado') || 0) < 20 * 3600_000) return estadoIndices();
  const ins = db.prepare('INSERT OR REPLACE INTO indices (serie, mes, valor) VALUES (?, ?, ?)');
  const fim = fmtData(hojeIso());
  for (const [k, v] of Object.entries(INDICES)) {
    if (!v.sgs) continue;
    try {
      const dados = await getJson(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${v.sgs}/dados?formato=json&dataInicial=01/01/2017&dataFinal=${fim}`);
      for (const p of dados || []) { const [, m, a] = String(p.data).split('/'); const val = Number(p.valor); if (a && Number.isFinite(val)) ins.run(k, `${a}-${m}`, val); }
    } catch (e) { console.error(`[reequilibrio] índice ${k}:`, e.message); }
  }
  try {
    const ate = hojeIso().slice(0, 7).replace('-', '');
    const linhas = await getJson(`https://apisidra.ibge.gov.br/values/t/2296/n1/all/n3/all/v/48/p/201701-${ate}`, { timeout: 120_000 });
    for (const r of (linhas || []).slice(1)) {
      const uf = UF_IBGE[Number(r.D1C)]; const val = Number(r.V); const p = String(r.D3C || '');
      if (uf && Number.isFinite(val) && /^\d{6}$/.test(p)) ins.run(`SINAPI-${uf}`, `${p.slice(0, 4)}-${p.slice(4)}`, val);
    }
  } catch (e) { console.error('[reequilibrio] SINAPI:', e.message); }
  cacheSeries = new Map();
  setConfig('indices_atualizado', String(Date.now()));
  return estadoIndices();
}

/**
 * Fator de reajuste entre o mês da data-base (I0) e o mês final (I): I / I0.
 * Séries em % ao mês: produto de (1 + v) dos meses seguintes à data-base até o mês final, inclusive.
 * Se o índice do mês final ainda não saiu, usa o último publicado (parcial = true).
 */
export function fator(indice, mesBase, mesFim, uf = 'BR') {
  if (!mesBase || !mesFim || mesFim <= mesBase) return { fator: 1, mesFim: mesBase, parcial: false };
  const nome = nomeSerie(indice, uf);
  const s = serie(nome);
  if (!s.size) return { fator: 1, mesFim: mesBase, parcial: true, semDados: true };
  if (INDICES[indice]?.nivel) {
    const meses = [...s.keys()];
    const i0 = s.get(mesBase) ?? s.get(meses.find((m) => m >= mesBase));
    let mf = mesFim; while (mf > mesBase && !s.has(mf)) mf = addMeses(`${mf}-01`, -1).slice(0, 7);
    if (!i0 || mf <= mesBase) return { fator: 1, mesFim: mesBase, parcial: true };
    return { fator: s.get(mf) / i0, mesFim: mf, parcial: mf < mesFim, i0, i1: s.get(mf), serie: nome };
  }
  let f = 1, m = mesBase, ultimo = mesBase;
  while (m < mesFim) {
    m = proxMes(m);
    if (!s.has(m)) break;
    f *= 1 + s.get(m) / 100; ultimo = m;
  }
  return { fator: f, mesFim: ultimo, parcial: ultimo < mesFim, serie: nome };
}

/** Série mês a mês (para a memória de cálculo) */
export function serieMensal(indice, mesBase, mesFim, uf = 'BR') {
  const nome = nomeSerie(indice, uf), s = serie(nome), out = [];
  let m = mesBase, acum = 1;
  if (INDICES[indice]?.nivel) {
    const i0 = s.get(mesBase);
    out.push({ mes: mesBase, valor: i0 ?? null, acumulado: 1 });
    while (m < mesFim) { m = proxMes(m); if (!s.has(m)) break; out.push({ mes: m, valor: s.get(m), acumulado: i0 ? s.get(m) / i0 : null }); }
    return { nome, nivel: true, linhas: out };
  }
  out.push({ mes: mesBase, valor: s.get(mesBase) ?? null, acumulado: 1 });
  while (m < mesFim) { m = proxMes(m); if (!s.has(m)) break; acum *= 1 + s.get(m) / 100; out.push({ mes: m, valor: s.get(m), acumulado: acum }); }
  return { nome, nivel: false, linhas: out };
}

/* ---------- Classificação do contrato ---------- */
const RE_MAO_OBRA = /m[aã]o[- ]de[- ]obra|terceiriza|limpeza|conserva[cç][aã]o|asseio|vigil[aâ]ncia|seguran[cç]a (patrimonial|armada|desarmada)|portaria|porteiro|recep[cç][aã]o|recepcionista|copeir|motoristas?\b|apoio administrativo|jardinagem|zeladoria|brigad|dedica[cç][aã]o exclusiva|postos? de trabalho|servente|auxiliar(es)? de servi[cç]os|cuidador|merendeir|vigia/i;
const RE_OBRA = /\bobras?\b|rodovi[aá]ri|\brodovias?\b|\bBR-?\d{3}\b|\bestradas?\b|reforma|constru[cç]|paviment|engenharia|drenagem|amplia[cç]|recapeament|edifica|saneament|terraplen|asfalt|\bponte|cal[cç]ament|recupera[cç][aã]o (de|da|do) (estrada|via|rodovia|pr[eé]dio)/i;
const RE_DEDICADA = /dedica[cç][aã]o exclusiva|postos? de trabalho|terceiriza[cç][aã]o|m[aã]o[- ]de[- ]obra (dedicada|terceirizada|residente|exclusiva)|vigil[aâ]ncia|limpeza|portaria|recep[cç][aã]o/i;
export const RE_RODOVIARIO = /rodovi[aá]ri|\brodovias?\b|\bBR-?\d{3}\b|DNIT|DEPARTAMENTO NACIONAL DE INFRA/i;
const RE_EXCLUIR = /credenciament|arrecada[cç][aã]o|institui[cç][aã]o financeira|\bbanco\b|folha de pagamento|loca[cç][aã]o de im[oó]vel|cess[aã]o de uso|patroc[ií]nio|termo de (fomento|colabora)|conv[eê]nio|publica[cç][oõ]es? legais|energia el[eé]trica|fornecimento de [aá]gua|correios|empresa brasileira de correios/i;

export function perfil({ categoria = '', objeto = '' }) {
  const compra = categoria === 'Compras' || /^(\[[^\]]*\]\s*-\s*)?(registro de pre[cç]os?\s*(para|visando)?\s*(a\s+|futura\s+|e\s+|eventual\s+)*)?(aquisi[cç]|fornecimento|compra)/i.test(objeto);
  // "conservação", "manutenção" e até "mão de obra" aparecem em objetos de obra (ex.: conservação rodoviária, "materiais e mão de obra"):
  // num objeto de obra, só é mão de obra dedicada se disser (postos de trabalho, dedicação exclusiva, terceirização)
  const maoDeObra = categoria === 'Mão de Obra' || (!compra && RE_MAO_OBRA.test(objeto) && (!RE_OBRA.test(objeto) || RE_DEDICADA.test(objeto)));
  // "Serviços de Engenharia" no PNCP inclui manutenção de aeronaves, sistemas etc.: só é obra se o objeto disser
  const obra = categoria === 'Obras' || (!compra && !maoDeObra && RE_OBRA.test(objeto));
  return { maoDeObra, obra, indicePadrao: obra ? 'INCC-DI' : maoDeObra ? 'INPC' : 'IPCA', regimePadrao: maoDeObra ? 'repactuacao' : 'reajuste' };
}

function leiDe(amparo = '') {
  const a = String(amparo);
  if (/14\.?133/.test(a)) return '14133';
  if (/8\.?666|10\.?520|12\.?462/.test(a)) return '8666';
  if (/13\.?303/.test(a)) return '13303';
  return '14133';
}

/**
 * Análise do direito (recalculada sempre com a data de hoje e os índices mais recentes).
 * Ciclos: a cada 12 meses da data-base nasce um reajuste; os já concedidos (termos com reajuste no PNCP) são descontados.
 * Valor estimado: valor inicial ÷ meses da vigência original = valor por mês; cada mês após o aniversário recebe a variação acumulada.
 */
export function analisar(dados, lic = {}, hoje = hojeIso()) {
  const c = dados.contrato || {}, cp = dados.compra || {}, termos = dados.termos || [];
  const p = perfil({ categoria: c.categoria, objeto: c.objeto || lic.objeto });
  const baseClausula = !dados.baseEscolhida && dados.clausula?.base && (!c.assinatura || dados.clausula.base <= c.assinatura) ? dados.clausula.base : null;
  const base = dados.baseEscolhida || baseClausula || cp.abertura || cp.publicacao || (c.assinatura ? addMeses(c.assinatura, -1) : null);
  const baseFonte = dados.baseEscolhida ? 'informada conforme o contrato' : baseClausula ? `data-base lida no ${dados.clausula.fonte === 'edital' ? 'edital/minuta' : 'contrato'}` : cp.abertura ? 'data de abertura das propostas' : cp.publicacao ? 'data de publicação do edital' : 'um mês antes da assinatura (estimada)';
  const lei = dados.lei || leiDe(cp.amparo);
  const regime = dados.clausula?.regime || p.regimePadrao;
  const indice = dados.indiceEscolhido || dados.clausula?.indice || p.indicePadrao;
  const uf = lic.uf || 'BR';
  const inicio = c.inicio || c.assinatura;
  const fimOriginal = c.fimOriginal || inicio;
  const fim = [fimOriginal, ...termos.map((t) => t.fim).filter(Boolean)].sort().pop();
  const reajustes = termos.filter((t) => t.reajuste).sort((a, b) => String(a.data).localeCompare(String(b.data)));
  const prorrogacoes = termos.filter((t) => t.vigencia).sort((a, b) => String(a.data).localeCompare(String(b.data)));
  const mesesOrig = Math.max(1, mesesEntre(inicio, fimOriginal));
  const mensal = (Number(c.valorInicial) || Number(c.valorGlobal) || 0) / mesesOrig;
  const out = { base, baseFonte, lei, regime, indice, indiceNome: INDICES[indice]?.nome || indice, uf, inicio, fim, fimOriginal, mensal, obra: p.obra, maoDeObra: p.maoDeObra,
    vigente: !!fim && fim >= hoje, diasParaFim: fim ? dias(hoje, fim) : null, ciclos: [], concedidos: reajustes.length, prorrogacoes: prorrogacoes.length,
    estimativa: { retroativo: 0, futuro: 0, total: 0 }, percentual: 0, alertas: [], proximo: null, situacao: 'sem_direito', clausula: dados.clausula || null };
  if (!base || !inicio) return out;
  const limite = fim && fim < hoje ? fim : hoje;
  const mBase = mesDe(base);
  let fatorConcedido = 1;
  for (let k = 1; k <= 10; k++) {
    const aniv = addMeses(base, 12 * k);
    if (aniv > (fim || hoje)) break;
    if (aniv > limite) { out.proximo = aniv; break; }
    // o último ciclo vale até o fim do contrato (o próximo reajuste ainda não tem índice): estimativa conservadora
    const proxAniv = addMeses(base, 12 * (k + 1));
    const fimCiclo = proxAniv > hoje ? (fim || proxAniv) : [proxAniv, fim].filter(Boolean).sort()[0];
    const f = fator(indice, mBase, mesDe(aniv), uf);
    const concedido = k <= reajustes.length;
    if (concedido) { fatorConcedido = f.fator; out.ciclos.push({ k, aniversario: aniv, fator: f.fator, percentual: f.fator - 1, concedido: true }); continue; }
    const rel = f.fator / fatorConcedido; // o que falta sobre o último reajuste concedido
    const ini = aniv > inicio ? aniv : inicio;
    const retroMeses = mesesEntre(ini, [fimCiclo, hoje].sort()[0]);
    const futMeses = hoje < fimCiclo ? mesesEntre([ini, hoje].sort().pop(), fimCiclo) : 0;
    const retro = mensal * retroMeses * (rel - 1), fut = mensal * futMeses * (rel - 1);
    out.ciclos.push({ k, aniversario: aniv, fimCiclo, fator: f.fator, percentual: rel - 1, parcial: f.parcial, mesIndice: f.mesFim, concedido: false, retroMeses, futMeses, retroativo: retro, futuro: fut });
    out.estimativa.retroativo += retro; out.estimativa.futuro += fut;
  }
  if (!out.proximo) { const k = out.ciclos.length + 1; const aniv = addMeses(base, 12 * k); if (fim && aniv <= fim) out.proximo = aniv; }
  out.estimativa.total = out.estimativa.retroativo + out.estimativa.futuro;
  const pend = out.ciclos.filter((x) => !x.concedido);
  out.pendentes = pend.length;
  out.percentual = pend.length ? pend[pend.length - 1].percentual : 0;
  out.situacao = !out.vigente ? 'encerrado' : pend.length ? 'pendente' : out.proximo && dias(hoje, out.proximo) <= 120 ? 'em_breve' : reajustes.length ? 'em_dia' : 'sem_direito';
  // alertas de prazo (o direito se perde se o pedido não for feito a tempo)
  const primeiroPend = pend[0];
  if (primeiroPend && prorrogacoes.some((t) => t.data && t.data > primeiroPend.aniversario))
    out.alertas.push('Já foi prorrogado depois do aniversário sem reajuste: peça antes da próxima prorrogação (risco de perder o direito).');
  if (out.vigente && out.diasParaFim != null && out.diasParaFim <= 90 && pend.length) out.alertas.push(`A vigência termina em ${out.diasParaFim} dias: o pedido precisa ser protocolado antes.`);
  if (out.situacao === 'em_breve') out.alertas.push(`Faz aniversário em ${fmtData(out.proximo)}: dá para preparar o pedido antes.`);
  if (pend.some((x) => x.parcial)) out.alertas.push('O índice do último mês ainda não foi publicado: usada a última variação disponível.');
  // tese tributária: reoneração gradual da folha (Lei 14.973/2024), para obras com proposta anterior a 16/09/2024
  out.reoneracao = p.obra && base < '2024-09-16' && (fim || '') > '2025-01-01';
  out.confianca = confianca(dados, out, hoje);
  return out;
}

/**
 * Nota de confiança da estimativa (alta / média / baixa): o quanto dá para contar com esse reajuste
 * antes de ver os documentos. Soma pontos a favor e contra; os motivos aparecem para o usuário.
 */
export function confianca(dados, a, hoje = hojeIso()) {
  const c = dados.contrato || {}, cp = dados.compra || {}, cl = dados.clausula || null;
  const motivos = [];
  let pts = 0;
  const pro = (n, t) => { pts += n; motivos.push({ tipo: 'pro', texto: t }); };
  const contra = (n, t) => { pts -= n; motivos.push({ tipo: 'contra', texto: t }); };
  if (a.situacao !== 'pendente' && a.situacao !== 'em_breve') return { nivel: 'baixa', pontos: 0, motivos: [{ tipo: 'contra', texto: 'Sem reajuste pendente agora.' }] };
  // regra do contrato
  if (dados.indiceEscolhido) pro(2, 'Índice confirmado por você.');
  else if (cl?.indice && cl.indice === a.indice) pro(cl.fonte === 'edital' ? 1 : 2, cl.fonte === 'edital' ? `Índice lido na minuta/edital (${cl.indice}): o contrato assinado costuma repetir a cláusula.` : `Índice lido no PDF do contrato (${cl.indice}).`);
  else if (cl && !cl.erro) motivos.push({ tipo: 'neutro', texto: 'Contrato lido, mas o índice não foi achado: usado o padrão do tipo de contrato.' });
  else motivos.push({ tipo: 'neutro', texto: 'PDF do contrato ainda não lido: índice padrão do tipo de contrato, sem confirmação (o agente lê os maiores aos poucos).' });
  // obra rodoviária (DNIT e DERs): índices próprios de obras rodoviárias e reajuste em geral calculado direto nas medições
  if (c.orgaoCnpj === '04892707000100' || RE_RODOVIARIO.test(`${c.objeto || ''} ${c.unidade || ''}`)) contra(1, 'Obra rodoviária: o DNIT/DER usa índices próprios (FGV) e costuma calcular o reajustamento direto nas medições. Confirme com a empresa se já está recebendo antes de oferecer.');
  // data-base
  if (!dados.baseEscolhida && dados.clausula?.base && dados.clausula.base === a.base) pro(2, `Data-base lida na cláusula do ${dados.clausula.fonte === 'edital' ? 'edital/minuta' : 'contrato'} (${fmtData(dados.clausula.base)}).`);
  else if (dados.clausula?.baseTipo === 'orcamento' && !dados.baseEscolhida) contra(1, 'A cláusula manda contar do orçamento estimado (data que o PNCP não traz): confira no edital, pode aumentar o valor.');
  else if (dados.baseEscolhida || cp.abertura) pro(1, dados.baseEscolhida ? 'Data-base informada por você.' : 'Data-base pela abertura das propostas.');
  else if (!cp.publicacao) contra(1, 'Data-base estimada (um mês antes da assinatura).');
  // o órgão publica os termos no PNCP? então um reajuste concedido provavelmente apareceria
  const termos = dados.termos || [];
  if (dados.checadoEm && termos.length) pro(1, `O órgão publica os termos aditivos no PNCP (${termos.length}): se tivesse dado o reajuste, provavelmente apareceria.`);
  else if (dados.checadoEm) motivos.push({ tipo: 'neutro', texto: 'Nenhum termo aditivo publicado: o reajuste pode ter saído por apostila não publicada.' });
  if ((a.pendentes || 0) >= 3) contra(1, `${a.pendentes} anos sem reajuste publicado: é comum o órgão ter concedido sem publicar.`);
  // prazo
  if (a.alertas.some((x) => /prorrogado depois do aniversário/.test(x))) contra(2, 'Prorrogado depois do aniversário sem pedir: o órgão pode alegar que a empresa abriu mão.');
  if (a.diasParaFim != null && a.diasParaFim <= 30) contra(1, `Vigência termina em ${a.diasParaFim} dias.`);
  // valor plausível
  const valor = Number(c.valorInicial) || Number(c.valorGlobal) || 0;
  if (valor > 300e6 || a.mensal > 10e6) contra(2, 'Valor do contrato muito alto: confira no PNCP se não é erro de digitação ou ata de registro de preços.');
  if (a.percentual > 0 && a.percentual < 0.015) contra(1, 'Variação pequena (menos de 1,5%): pode não compensar o pedido.');
  if (a.situacao === 'em_breve') motivos.push({ tipo: 'neutro', texto: 'O aniversário ainda vai chegar: o valor é o que vai nascer.' });
  const nivel = pts >= 3 ? 'alta' : pts >= 1 ? 'media' : 'baixa';
  return { nivel, pontos: pts, motivos };
}

/* ---------- Leitura da cláusula no PDF do contrato ---------- */
const NOMES_INDICE = [['IPCA-E', /\bIPCA[-\s]?E\b|\bIPCA[-\s]?15\b/i], ['IPCA', /\bIPCA\b(?![-\s]?(E\b|15))/i], ['INPC', /\bINPC\b/i], ['IGP-M', /\bIGP[-\s]?M\b/i],
  ['IGP-DI', /\bIGP[-\s]?DI\b/i], ['INCC-DI', /\bINCC\b/i], ['SINAPI', /\bSINAPI\b|Sistema Nacional de Pesquisa de Custos/i]];
const RE_NAO_REAJUSTE = /corre[cç][aã]o monet|atualiza[cç][aã]o monet|atraso|em mora|compensa[cç][aã]o financeira|encargos morat|juros|multa/i;

const MESES_TXT = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const semAcento = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Primeira data (dd/mm/aaaa, "dd de mês de aaaa", "mês/aaaa" ou "mês de aaaa") no começo do trecho, como AAAA-MM-DD; mês sem dia = dia 1 */
function dataNoTrecho(trecho) {
  const t = semAcento(trecho).replace(/(\d)\s+(?=\d)/g, '$1').replace(/(\d)\s*([\/.-])\s*(?=\d)/g, '$1$2').replace(/(\d)\s+\/\s*(?=\d)/g, '$1/');
  const m1 = /(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/.exec(t);
  const m2 = /(\d{1,2})\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(\d{4})/.exec(t);
  const m3 = /(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de|\/|\s)\s*(\d{4})/.exec(t);
  const m4 = /\b(\d{1,2})\/(\d{4})\b/.exec(t);
  const cand = [];
  if (m1) cand.push([m1.index, `${m1[3]}-${String(m1[2]).padStart(2, '0')}-${String(m1[1]).padStart(2, '0')}`]);
  if (m2) cand.push([m2.index, `${m2[3]}-${String(MESES_TXT[m2[2]]).padStart(2, '0')}-${String(m2[1]).padStart(2, '0')}`]);
  if (m3) cand.push([m3.index, `${m3[2]}-${String(MESES_TXT[m3[1]]).padStart(2, '0')}-01`]);
  if (m4 && Number(m4[1]) >= 1 && Number(m4[1]) <= 12) cand.push([m4.index, `${m4[2]}-${String(m4[1]).padStart(2, '0')}-01`]);
  cand.sort((a, b) => a[0] - b[0]);
  const d = cand[0]?.[1];
  return d && d >= '2000-01-01' && d <= '2100-01-01' && !Number.isNaN(Date.parse(d)) ? d : null;
}
/** Data-base do reajuste dita pelo contrato: data explícita ("data-base: 10/05/2023") ou só o critério (proposta / orçamento estimado) */
export function detectarDataBase(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  for (const m of t.matchAll(/data[\s-]*base|or[cç]amento\s+(?:estimado|b[aá]sico)|data[\s-]*limite\s+para\s+(?:a\s+)?apresenta[cç][aã]o\s+(?:d[ao]s?\s+)?propostas?|data\s+d[ao]\s+(?:or[cç]amento|proposta)/gi)) {
    const janela = t.slice(m.index, m.index + 220);
    if (!/reajust|[ií]ndice|periodicidade|anual|interregno|12\s*(?:meses|\(?doze)|um\s+ano|data[\s-]*base/i.test(t.slice(Math.max(0, m.index - 300), m.index + 300))) continue;
    const d = dataNoTrecho(janela.slice(m[0].length));
    if (d) return { base: d, baseTipo: /or[cç]amento/i.test(m[0]) ? 'orcamento' : 'texto', baseTrecho: t.slice(Math.max(0, m.index - 40), m.index + 200).trim() };
  }
  const orc = /(?:a\s+partir\s+d[ao]|contad[ao]s?\s+d[ao]|data\s+d[ao])\s+(?:or[cç]amento\s+(?:estimado|b[aá]sico|base)|planilha\s+or[cç]ament[aá]ria)/i.exec(t);
  if (orc) return { base: null, baseTipo: 'orcamento', baseTrecho: t.slice(Math.max(0, orc.index - 60), orc.index + 220).trim() };
  const prop = /(?:a\s+partir\s+d[ao]|contad[ao]s?\s+d[ao]|data\s+d[ao])\s+(?:data\s+(?:limite\s+)?(?:para\s+)?)?(?:proposta|apresenta[cç][aã]o\s+d[ao]s?\s+propostas?)/i.exec(t);
  if (prop) return { base: null, baseTipo: 'proposta', baseTrecho: t.slice(Math.max(0, prop.index - 60), prop.index + 220).trim() };
  return null;
}

/** Acha o índice de reajuste e o regime (reajuste ou repactuação) no texto do contrato */
export function detectarClausula(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  const pontos = Object.fromEntries(NOMES_INDICE.map(([k]) => [k, 0]));
  let melhor = null;
  for (const m of t.matchAll(/reajust/gi)) {
    const janela = t.slice(m.index, m.index + 450);
    for (const [k, re] of NOMES_INDICE) {
      const achou = re.exec(janela);
      if (!achou) continue;
      const antes = janela.slice(Math.max(0, achou.index - 160), achou.index);
      if (RE_NAO_REAJUSTE.test(antes)) continue;
      pontos[k] += 1 + (/[ií]ndice|varia[cç][aã]o/i.test(antes) ? 1 : 0);
      if (!melhor || pontos[k] > pontos[melhor.k]) melhor = { k, trecho: t.slice(Math.max(0, m.index - 60), m.index + 420) };
    }
  }
  const repactuacao = /repactua[cç][aã]o/i.test(t) && /(conven[cç][aã]o|acordo|diss[ií]dio) coletiv/i.test(t);
  const indice = melhor && pontos[melhor.k] > 0 ? melhor.k : null;
  const trechoRepac = repactuacao ? (/[^.]{0,200}repactua[cç][aã]o[^.]{0,300}\./i.exec(t) || [''])[0] : '';
  return { indice, regime: repactuacao && !indice ? 'repactuacao' : repactuacao ? 'misto' : 'reajuste', trecho: (melhor?.trecho || trechoRepac || '').trim().slice(0, 600), ...(detectarDataBase(t) || {}) };
}

/** Baixa um PDF do PNCP e devolve o texto (ou o motivo de não ter lido) */
async function textoDoPdf(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(90_000), headers: { 'User-Agent': 'radar-licitacoes/1.0' } });
    if (!r.ok) return { erro: `arquivo HTTP ${r.status}` };
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 30 * 1024 * 1024 || buf.slice(0, 4).toString() !== '%PDF') return { erro: 'arquivo não é PDF de texto' };
    const { extrairLinhas } = await import('./edital.js');
    const lido = await extrairLinhas(buf);
    const texto = (lido.linhas || lido).map((l) => l.texto).join(' ');
    return texto.length < 500 ? { erro: 'PDF digitalizado (sem texto)' } : { texto };
  } catch (e) { return { erro: e.message }; }
}
// misto (repactuação da mão de obra + índice para os custos de mercado): o regime fica pelo tipo de contrato
const normalizar = (d) => ({ ...d, regime: d.regime === 'misto' ? null : d.regime, misto: d.regime === 'misto' });
export const VERSAO_LEITURA = 4; // 3: passou a ler também a data-base; 4: data com dígitos separados e "orçamento estimado, em dd/mm/aaaa"

/** Lê a cláusula de reajuste: no PDF do contrato e, se o órgão não publicou o contrato (ou ele não traz o índice),
 *  na minuta do contrato / edital da licitação, que trazem a mesma cláusula. */
export async function lerClausula(dados) {
  const c = dados.contrato || {}, cp = dados.compra || {};
  if (!c.orgaoCnpj || !c.ano || !c.seq) return null;
  const base = { lidoEm: hojeIso(), v: VERSAO_LEITURA };
  const lista = await getJson(`${PNCP}/orgaos/${c.orgaoCnpj}/contratos/${c.ano}/${c.seq}/arquivos`).catch(() => null);
  const arq = (lista || []).filter((a) => a.statusAtivo !== false).sort((a, b) => Number(/contrato/i.test(b.tipoDocumentoNome || b.titulo)) - Number(/contrato/i.test(a.tipoDocumentoNome || a.titulo)))[0];
  const doContrato = arq?.url ? await textoDoPdf(arq.url) : { erro: 'o órgão não publicou o arquivo do contrato no PNCP' };
  let noContrato = null;
  if (doContrato.texto) {
    noContrato = normalizar(detectarClausula(doContrato.texto));
    if (noContrato.indice || noContrato.regime === 'repactuacao') return { ...noContrato, ...base, fonte: 'contrato', url: arq.url };
  }
  // edital: minuta do contrato primeiro, depois o edital e o termo de referência
  let tentouEdital = 0;
  if (cp.cnpj && cp.ano && cp.seq) {
    const arqs = await getJson(`${PNCP}/orgaos/${cp.cnpj}/compras/${cp.ano}/${cp.seq}/arquivos`, { tentativas: 2, timeout: 20_000 }).catch(() => null) || [];
    const peso = (a) => { const n = `${a.tipoDocumentoNome || ''} ${a.titulo || ''}`; return /minuta/i.test(n) ? 4 : /contrato/i.test(n) ? 3 : /edital/i.test(n) ? 2 : /termo de refer|projeto b[aá]sico/i.test(n) ? 1 : 0; };
    const ordem = arqs.filter((a) => a.statusAtivo !== false && a.url && peso(a) > 0).sort((a, b) => peso(b) - peso(a)).slice(0, 3);
    for (const a of ordem) {
      const t = await textoDoPdf(a.url); tentouEdital++;
      if (!t.texto) continue;
      const d = normalizar(detectarClausula(t.texto));
      if (d.indice || d.regime === 'repactuacao') return { ...d, ...base, fonte: 'edital', documento: String(a.titulo || a.tipoDocumentoNome || 'edital').slice(0, 120), url: a.url };
    }
  }
  if (noContrato) return { ...noContrato, ...base, fonte: 'contrato', url: arq.url };
  return { ...base, erro: `${doContrato.erro}${tentouEdital ? '; o edital também não trouxe o índice' : '; sem edital legível no PNCP'}`, url: arq?.url || '' };
}

/* ---------- Busca de contratos no PNCP ---------- */
const docOk = (ni) => /^\d{14}$/.test(String(ni || ''));
function controleParts(controle) { const m = /^(\d{14})-\d-0*(\d+)\/(\d{4})$/.exec(String(controle || '')); return m ? { cnpj: m[1], seq: Number(m[2]), ano: Number(m[3]) } : null; }

export function candidato(c, cfg, hoje = hojeIso()) {
  const cat = c.categoriaProcesso?.nome || '';
  const inicio = c.dataVigenciaInicio || c.dataAssinatura;
  if (!docOk(c.niFornecedor) || c.tipoPessoa !== 'PJ' || c.receita) return false;
  if (!/contrato|carta/i.test(c.tipoContrato?.nome || '') || /empenho/i.test(c.tipoContrato?.nome || '')) return false;
  if (/Loca[cç][aã]o Im[oó]veis|Cess[aã]o|Aliena/i.test(cat)) return false;
  if ((Number(c.valorGlobal) || 0) < (cfg.valorMinimo ?? 200000)) return false;
  if (!inicio || !c.dataVigenciaFim || dias(inicio, c.dataVigenciaFim) < 300) return false;
  if (c.dataVigenciaFim < addMeses(hoje, -14)) return false; // pode ter sido prorrogado: os termos dizem
  if (RE_EXCLUIR.test(c.objetoContrato || '')) return false;
  const uf = c.unidadeOrgao?.ufSigla;
  if (cfg.ufs?.length && !cfg.ufs.includes(uf)) return false;
  return true;
}

function resumoTermo(t) {
  return { numero: t.numeroTermoContrato || '', data: t.dataAssinatura || String(t.dataPublicacaoPncp || '').slice(0, 10), tipo: t.tipoTermoContratoNome || '',
    reajuste: !!t.qualificacaoReajuste || /reajust|repactua|reequil[ií]brio|revis[aã]o de pre[cç]/i.test(t.objetoTermoContrato || ''),
    vigencia: !!t.qualificacaoVigencia || !!t.prazoAditadoDias, fim: t.dataVigenciaFim || null, valor: Number(t.valorAcrescido) || 0, objeto: String(t.objetoTermoContrato || '').slice(0, 300) };
}

export async function termosDoContrato(dados) {
  const c = dados.contrato;
  const lista = await getJson(`${PNCP}/orgaos/${c.orgaoCnpj}/contratos/${c.ano}/${c.seq}/termos`);
  return (lista || []).map(resumoTermo);
}

/** Data de publicação do edital pelos arquivos da compra (consulta rápida) */
async function publicacaoDoEdital(cp) {
  const arqs = await getJson(`${PNCP}/orgaos/${cp.cnpj}/compras/${cp.ano}/${cp.seq}/arquivos`, { tentativas: 2, timeout: 20_000 }).catch(() => null);
  const datas = (arqs || []).filter((a) => a.statusAtivo !== false).map((a) => ({ edital: /edital|aviso|termo de refer/i.test(`${a.tipoDocumentoNome} ${a.titulo}`), data: String(a.dataPublicacaoPncp || '').slice(0, 10) })).filter((a) => a.data);
  return (datas.filter((a) => a.edital).sort((a, b) => a.data.localeCompare(b.data))[0] || datas.sort((a, b) => a.data.localeCompare(b.data))[0])?.data || null;
}

/** Dados completos da compra (abertura das propostas e lei). A API de consulta leva de 15 a 30 s: só para quem já mostrou direito. */
export async function completarCompra(dados) {
  const cp = controleParts(dados.compra?.controle);
  if (!cp) return dados;
  const compra = await getJson(`${CONSULTA}/orgaos/${cp.cnpj}/compras/${cp.ano}/${cp.seq}`, { tentativas: 2, timeout: 75_000 }).catch(() => null);
  if (!compra) return dados;
  dados.compra = { ...dados.compra, abertura: String(compra.dataAberturaProposta || '').slice(0, 10) || null, publicacao: String(compra.dataPublicacaoPncp || '').slice(0, 10) || dados.compra.publicacao,
    amparo: compra.amparoLegal?.nome || '', modalidade: compra.modalidadeNome || '', numero: compra.numeroCompra ? `${compra.numeroCompra}/${compra.anoCompra}` : '', link: compra.linkSistemaOrigem || '', completa: true };
  dados.lei = leiDe(dados.compra.amparo);
  return dados;
}

/** Monta os dados de um contrato candidato (rápido): termos aditivos e data de publicação do edital */
export async function montarDados(c) {
  const cp = controleParts(c.numeroControlePncpCompra);
  const publicacao = cp ? await publicacaoDoEdital(cp) : null;
  const compra = cp ? { publicacao } : null;
  const dados = {
    contrato: { controle: c.numeroControlePNCP, numero: c.numeroContratoEmpenho || '', processo: c.processo || '', orgaoCnpj: c.orgaoEntidade?.cnpj, ano: c.anoContrato, seq: c.sequencialContrato,
      assinatura: c.dataAssinatura, inicio: c.dataVigenciaInicio || c.dataAssinatura, fimOriginal: c.dataVigenciaFim, valorInicial: Number(c.valorInicial) || Number(c.valorGlobal) || 0,
      valorGlobal: Number(c.valorGlobal) || 0, categoria: c.categoriaProcesso?.nome || '', objeto: c.objetoContrato || '', unidade: c.unidadeOrgao?.nomeUnidade || '' },
    compra: compra ? { controle: c.numeroControlePncpCompra, abertura: null, publicacao: compra.publicacao, amparo: '', modalidade: '', numero: '', link: '',
      linkPncp: `https://pncp.gov.br/app/editais/${cp.cnpj}/${cp.ano}/${cp.seq}` } : null,
    termos: [], checadoEm: hojeIso(),
  };
  dados.termos = await termosDoContrato(dados).catch(() => []);
  // lei provável pela data (a Lei 8.666 deixou de valer para novas licitações em 30/12/2023); a consulta completa confirma
  dados.lei = (publicacao || c.dataAssinatura || '') < '2024-01-01' ? '8666' : '14133';
  return dados;
}

export function licitacaoDoContrato(c, dados) {
  return { objeto: c.objetoContrato || '', orgao: c.orgaoEntidade?.razaoSocial || '', orgaoCnpj: c.orgaoEntidade?.cnpj || '', unidade: c.unidadeOrgao?.nomeUnidade || '',
    municipio: c.unidadeOrgao?.municipioNome || '', uf: c.unidadeOrgao?.ufSigla || '', modalidade: dados.compra?.modalidade || '', titulo: `Contrato ${c.numeroContratoEmpenho || c.numeroControlePNCP}`,
    linkPncp: `https://pncp.gov.br/app/contratos/${c.orgaoEntidade?.cnpj}/${c.anoContrato}/${c.sequencialContrato}`, editalPncp: dados.compra?.linkPncp || '' };
}

export const job = { rodando: false, etapa: '', diasLidos: 0, contratosLidos: 0, candidatos: 0, novos: 0, erro: null, inicio: null, fim: null };
export const estadoBusca = () => ({ ...job, topo: getConfig('reeq_topo') || null, fundo: getConfig('reeq_fundo') || null, janelaMeses: JANELA_MESES });
const JANELA_MESES = 40; // contratos publicados nos últimos 40 meses (até 11 meses atrás)

/** Dias a ler nesta rodada: primeiro os que acabaram de completar 11 meses, depois o passado (até 40 meses) */
function diasDaRodada(n, hoje = hojeIso()) {
  const maisNovo = addMeses(hoje, -11), maisVelho = addMeses(hoje, -JANELA_MESES);
  let topo = getConfig('reeq_topo'), fundo = getConfig('reeq_fundo');
  const lista = [];
  if (!topo) { topo = addMeses(maisNovo, 0); fundo = topo; lista.push(topo); }
  let d = topo;
  while (lista.length < n && d < maisNovo) { d = iso(new Date(Date.parse(d) + 86_400_000)); lista.push(d); }
  let f = fundo;
  while (lista.length < n && f > maisVelho) { f = iso(new Date(Date.parse(f) - 86_400_000)); lista.push(f); }
  return lista;
}

/**
 * Uma rodada de busca: lê alguns dias de contratos publicados no PNCP, separa os candidatos e analisa cada um.
 * criarLead(c, dados, analise) é passado pelo módulo de prospecção (que é dono da tabela de leads).
 */
export async function buscarContratos({ diasPorRodada = Number(process.env.REEQ_DIAS_POR_RODADA || 8), cfg = {}, criarLead, jaExiste } = {}) {
  if (job.rodando) return job;
  Object.assign(job, { rodando: true, etapa: 'índices', diasLidos: 0, contratosLidos: 0, candidatos: 0, novos: 0, erro: null, inicio: new Date().toISOString(), fim: null });
  try {
    await atualizarIndices();
    const visto = db.prepare('SELECT 1 FROM reeq_vistos WHERE controle = ?');
    const marcar = db.prepare('INSERT OR REPLACE INTO reeq_vistos (controle, motivo) VALUES (?, ?)');
    for (const dia of diasDaRodada(diasPorRodada)) {
      job.etapa = `contratos publicados em ${fmtData(dia)}`;
      const d8 = dia.replace(/-/g, '');
      let pagina = 1, total = 1;
      while (pagina <= total) {
        const r = await getJson(`${CONSULTA}/contratos?dataInicial=${d8}&dataFinal=${d8}&pagina=${pagina}&tamanhoPagina=500`, { tentativas: 5 });
        total = r?.totalPaginas || 0;
        job.contratosLidos += (r?.data || []).length;
        const fila = (r?.data || []).filter((c) => candidato(c, cfg) && !visto.get(c.numeroControlePNCP) && !jaExiste?.(c.numeroControlePNCP, c.niFornecedor));
        job.candidatos += fila.length;
        let i = 0;
        await Promise.all(Array.from({ length: 3 }, async () => {
          while (i < fila.length) {
            const c = fila[i++];
            try {
              let dados = await montarDados(c);
              let lic = licitacaoDoContrato(c, dados);
              let a = analisar(dados, lic);
              if (a.situacao === 'pendente' || a.situacao === 'em_breve') {
                dados = await completarCompra(dados); lic = licitacaoDoContrato(c, dados); a = analisar(dados, lic);
              }
              if (a.situacao === 'pendente' || a.situacao === 'em_breve') { criarLead(c, dados, lic, a); job.novos++; marcar.run(c.numeroControlePNCP, 'lead'); }
              else marcar.run(c.numeroControlePNCP, a.situacao);
            } catch (e) { /* tenta de novo numa próxima rodada */ }
          }
        }));
        pagina++;
      }
      // dia lido: avança o topo ou o fundo
      const topo = getConfig('reeq_topo');
      if (!topo || dia > topo) setConfig('reeq_topo', dia);
      const fundo = getConfig('reeq_fundo');
      if (!fundo || dia < fundo) setConfig('reeq_fundo', dia);
      job.diasLidos++;
    }
    db.prepare("DELETE FROM reeq_vistos WHERE visto_em < datetime('now', '-120 days')").run(); // revê de tempos em tempos (pode ter sido prorrogado)
  } catch (e) { job.erro = e.message; console.error('[reequilibrio]', e.message); }
  finally { job.rodando = false; job.etapa = ''; job.fim = new Date().toISOString(); }
  return job;
}
