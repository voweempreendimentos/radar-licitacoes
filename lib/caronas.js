// Caronas: atas de registro de preços do PNCP que aceitam adesão ("carona") e o que a lei exige para aderir.
// Base legal: Lei 14.133/2021, art. 86, §§ 2º a 4º, e Decreto 11.462/2023, arts. 31 a 33 (federal).
//  - O PNCP tem um campo "possibilidadeAdesao" (o órgão gerenciador marca se aceita adesão); só guardamos as marcadas "sim".
//  - O PNCP lista ~480 mil atas vigentes e responde devagar (~20 s por página de 500). Por isso a varredura é gradual, retomável
//    e começa pelas publicações mais novas; a tela mostra quanto da base já foi lida.
//  - Região (UF/esfera) e quantidades dos itens vêm da compra de origem e são lidas aos poucos (e na hora, ao abrir uma ata).
import { db, getConfig, setConfig } from './db.js';
import { getJson } from './reequilibrio.js';

db.exec(`CREATE TABLE IF NOT EXISTS atas_carona (
  id TEXT PRIMARY KEY, cnpj TEXT, orgao TEXT, unidade TEXT, numero TEXT, ano INTEGER, assinatura TEXT, vig_ini TEXT, vig_fim TEXT,
  objeto TEXT, busca TEXT, compra_id TEXT, publicada TEXT, uf TEXT, municipio TEXT, esfera TEXT, valor REAL, link TEXT, itens TEXT, enriquecida TEXT
);
CREATE INDEX IF NOT EXISTS ix_atas_carona_vig ON atas_carona(vig_fim);
CREATE INDEX IF NOT EXISTS ix_atas_carona_uf ON atas_carona(uf);`);

const BASE = 'https://pncp.gov.br/api/consulta/v1';
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const hojeISO = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const dias = (de, ate) => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86400_000);
const ESFERAS = { F: 'Federal', E: 'Estadual', M: 'Municipal', D: 'Distrital' };

export const varredura = { rodando: false, pagina: 0, total: 0, lidas: 0, guardadas: 0, inicio: null, fim: null, erro: '' };
let enriquecendo = false;

const ins = db.prepare(`INSERT OR IGNORE INTO atas_carona (id, cnpj, orgao, unidade, numero, ano, assinatura, vig_ini, vig_fim, objeto, busca, compra_id, publicada)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const atualizaVig = db.prepare('UPDATE atas_carona SET vig_fim = ? WHERE id = ?');

const url = (pag, extra = '') => { const h = hojeISO().replace(/-/g, ''); return `${BASE}/atas?dataInicial=${h}&dataFinal=${h}&pagina=${pag}&tamanhoPagina=500${extra}`; };

/** Guarda as atas de uma página que aceitam adesão e ainda estão vigentes */
function guardar(lista) {
  const hoje = hojeISO(), limite = `${Number(hoje.slice(0, 4)) + 6}-12-31`;
  let n = 0;
  for (const a of lista || []) {
    if (a.possibilidadeAdesao !== true || a.cancelado || !a.vigenciaFim || a.vigenciaFim < hoje || a.vigenciaFim > limite) continue;
    const obj = String(a.objetoContratacao || '').replace(/\s+/g, ' ').trim();
    const r = ins.run(a.numeroControlePNCPAta, a.cnpjOrgao, a.nomeOrgao, a.nomeUnidadeOrgao || '', a.numeroAtaRegistroPreco, a.anoAta, a.dataAssinatura, a.vigenciaInicio, a.vigenciaFim, obj,
      semAcento(`${obj} ${a.nomeOrgao}`), a.numeroControlePNCPCompra, a.dataPublicacaoPncp);
    if (r.changes) n++; else atualizaVig.run(a.vigenciaFim, a.numeroControlePNCPAta);
  }
  return n;
}

/**
 * Varre o PNCP da última página (publicações mais novas) para a primeira. Retomável: guarda a próxima página.
 * Depois de concluída, a cada 20 h relê só as ~40 últimas páginas (as novidades).
 */
export async function varrer({ forcar = false } = {}) {
  if (varredura.rodando) return varredura;
  Object.assign(varredura, { rodando: true, lidas: 0, guardadas: 0, erro: '', inicio: new Date().toISOString(), fim: null });
  try {
    const primeira = await getJson(url(1), { timeout: 120_000, tentativas: 3 });
    const total = primeira?.totalPaginas || 0; varredura.total = total;
    if (!total) throw new Error('o PNCP não devolveu atas');
    const ultimaCompleta = getConfig('caronas_completa') || '';
    const parcial = getConfig('caronas_prox');
    let de, ate;
    if (parcial && Number(parcial) > 0) { de = Math.min(Number(parcial), total); ate = 1; }
    else if (forcar || !ultimaCompleta) { de = total; ate = 1; }
    else if (Date.now() - Date.parse(ultimaCompleta) > 20 * 3600_000) { de = total; ate = Math.max(1, total - 40); }
    else { varredura.pagina = 0; return varredura; }
    let prox = de;
    const trabalhar = async () => {
      while (prox >= ate) {
        const p = prox--; varredura.pagina = p;
        try {
          const r = await getJson(url(p), { timeout: 120_000, tentativas: 3 });
          varredura.lidas += r?.data?.length || 0; varredura.guardadas += guardar(r?.data);
        } catch (e) { varredura.erro = e.message; }
        setConfig('caronas_prox', String(Math.max(0, p - 1)));
      }
    };
    await Promise.all([trabalhar(), trabalhar(), trabalhar()]);
    if (prox < ate) { setConfig('caronas_prox', ''); setConfig('caronas_completa', new Date().toISOString()); }
  } catch (e) { varredura.erro = e.message; }
  varredura.rodando = false; varredura.fim = new Date().toISOString();
  return varredura;
}

/** "cnpj-1-000015/2023-000001" → partes para os links e consultas do PNCP */
export function partes(id) {
  const m = /^(\d{14})-\d-(\d+)\/(\d{4})-(\d+)$/.exec(String(id || ''));
  return m ? { cnpj: m[1], seqCompra: Number(m[2]), ano: Number(m[3]), seqAta: Number(m[4]) } : null;
}
const linkAta = (id) => { const p = partes(id); return p ? `https://pncp.gov.br/app/atas/${p.cnpj}/${p.ano}/${p.seqCompra}/${p.seqAta}` : ''; };
const linkCompra = (id) => { const p = partes(id); return p ? `https://pncp.gov.br/app/editais/${p.cnpj}/${p.ano}/${p.seqCompra}` : ''; };

const upEnriq = db.prepare('UPDATE atas_carona SET uf = ?, municipio = ?, esfera = ?, valor = ?, link = ?, enriquecida = ? WHERE id = ?');
const upItens = db.prepare('UPDATE atas_carona SET itens = ? WHERE id = ?');

/** Lê a compra de origem: estado, município, esfera, valor e link do sistema */
async function enriquecerUma(row) {
  const p = partes(row.id); if (!p) return;
  const c = await getJson(`${BASE}/orgaos/${p.cnpj}/compras/${p.ano}/${p.seqCompra}`, { timeout: 40_000, tentativas: 2 }).catch(() => null);
  upEnriq.run(c?.unidadeOrgao?.ufSigla || c?.orgaoEntidade?.ufSigla || '', c?.unidadeOrgao?.municipioNome || '', c?.orgaoEntidade?.esferaId || '', c?.valorTotalEstimado ?? null, c?.linkSistemaOrigem || '', new Date().toISOString(), row.id);
}

async function emLote(rows, fn, simultaneas = 5) {
  const fila = [...rows];
  await Promise.all(Array.from({ length: simultaneas }, async () => { while (fila.length) { const r = fila.shift(); try { await fn(r); } catch { /* segue */ } } }));
}

/** Classifica aos poucos (mais novas primeiro) as atas ainda sem estado/esfera */
export async function enriquecer(max = 400) {
  if (enriquecendo) return 0; enriquecendo = true;
  try {
    const rows = db.prepare('SELECT id FROM atas_carona WHERE enriquecida IS NULL ORDER BY publicada DESC LIMIT ?').all(max);
    await emLote(rows, enriquecerUma, 5); return rows.length;
  } finally { enriquecendo = false; }
}

/** Itens da compra (descrição, quantidade, valor unitário), guardados na ata */
async function lerItens(row) {
  const p = partes(row.id); if (!p) return [];
  const itens = [];
  for (let pg = 1; pg <= 4; pg++) {
    const r = await getJson(`https://pncp.gov.br/api/pncp/v1/orgaos/${p.cnpj}/compras/${p.ano}/${p.seqCompra}/itens?pagina=${pg}&tamanhoPagina=100`, { timeout: 40_000, tentativas: 2 }).catch(() => null);
    if (!Array.isArray(r) || !r.length) break;
    for (const x of r) itens.push({ n: x.numeroItem, descricao: String(x.descricao || '').replace(/\s+/g, ' ').trim(), unidade: x.unidadeMedida || '', quantidade: Number(x.quantidade) || 0, unitario: Number(x.valorUnitarioEstimado) || 0, situacao: x.situacaoCompraItemNome || '' });
    if (r.length < 100) break;
  }
  upItens.run(JSON.stringify(itens), row.id);
  return itens;
}

/** O que a lei exige: situação desta ata + requisitos que o órgão que vai aderir precisa cumprir */
export function conferir(a, itens = [], { esferaAderente = '' } = {}) {
  const hoje = hojeISO(), restam = a.vig_fim ? dias(hoje, a.vig_fim) : null, total = a.vig_ini && a.vig_fim ? dias(a.vig_ini, a.vig_fim) : null;
  const item = (ok, titulo, detalhe, base) => ({ ok, titulo, detalhe, base });
  const lista = [
    item(true, 'O órgão gerenciador admite adesão', 'O PNCP marca esta ata com "possibilidade de adesão". Confira também no edital — a adesão só é permitida se estiver prevista nele.', 'Lei 14.133, art. 86, § 2º'),
    item(restam == null ? null : restam > 0, restam == null ? 'Vigência desconhecida' : restam > 0 ? `Ata vigente: faltam ${restam} dias (até ${a.vig_fim.split('-').reverse().join('/')})` : 'Ata vencida', 'A adesão só vale com a ata vigente — o ideal é pedir, receber o aceite e contratar antes do fim. Lembre que o prazo do contrato decorrente é contado a partir da assinatura dele.', 'Lei 14.133, art. 84'),
  ];
  if (total != null && total > 800) lista.push(item(null, `Vigência incomum (${Math.round(total / 365 * 10) / 10} anos)`, 'A ata dura no máximo 1 ano, prorrogável por mais 1. Vigência maior costuma ser erro de digitação no PNCP: confirme no documento da ata.', 'Lei 14.133, art. 84'));
  const esf = a.esfera;
  if (esf) {
    if (esferaAderente === 'F' && esf !== 'F') lista.push(item(false, 'Órgão federal não pode aderir a ata estadual, distrital ou municipal', `Esta ata é ${ESFERAS[esf] || esf}.`, 'Decreto 11.462/2023, art. 33'));
    else lista.push(item(null, `Ata ${ESFERAS[esf] || esf}`, esf === 'F' ? 'Ata federal: em princípio, órgãos de qualquer esfera podem pedir adesão, se o edital permitir.' : 'Órgãos federais não podem aderir a ata de outra esfera. Para estados e municípios, há divergência sobre a "carona" entre entes diferentes: veja a norma do seu ente e o entendimento do seu Tribunal de Contas.', 'Decreto 11.462/2023, art. 33; Lei 14.133, art. 86'));
  }
  const requisitos = [
    'Justificativa da vantagem de aderir (comparar com licitar sozinho).',
    'Demonstração de que os preços da ata são compatíveis com os praticados no mercado (pesquisa de preços).',
    'Consulta prévia e aceitação do órgão gerenciador E do fornecedor — o fornecedor não é obrigado a aceitar.',
    'Limite por órgão aderente: até 50% da quantidade de cada item (instrumento convocatório e ata).',
    'Limite total das adesões: até o dobro da quantidade de cada item, somando todos os órgãos que aderirem.',
    'Publicar no PNCP o ato de adesão e o contrato; a contratação segue as regras da ata (preço, prazo, objeto).',
  ];
  const limites = itens.filter((x) => x.quantidade > 0).map((x) => ({ n: x.n, descricao: x.descricao, unidade: x.unidade, quantidade: x.quantidade, unitario: x.unitario, maxPorOrgao: Math.floor(x.quantidade * 0.5), maxTotalAdesoes: Math.floor(x.quantidade * 2), maxValorPorOrgao: Math.round(Math.floor(x.quantidade * 0.5) * x.unitario * 100) / 100 }));
  const cor = restam == null ? 'amarelo' : restam <= 15 ? 'vermelho' : restam <= 60 ? 'amarelo' : 'verde';
  const impede = lista.some((x) => x.ok === false);
  return { restam, cor: impede ? 'vermelho' : cor, impede, checklist: lista, requisitos, limites,
    aviso: 'O PNCP não informa o saldo da ata (quanto já foi consumido nem as adesões anteriores): peça essa posição ao órgão gerenciador antes de decidir. Isto é um apoio à análise, não parecer jurídico.' };
}

const linha = (r) => ({ id: r.id, orgao: r.orgao, unidade: r.unidade, numero: r.numero, ano: r.ano, objeto: String(r.objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, ''), vigFim: r.vig_fim, vigIni: r.vig_ini, restam: dias(hojeISO(), r.vig_fim), uf: r.uf || '', municipio: r.municipio || '', esfera: r.esfera || '', esferaNome: ESFERAS[r.esfera] || '', valor: r.valor, publicada: r.publicada });

/** Lista com filtros: palavras no objeto/órgão, estado, esfera e dias mínimos de vigência restante */
export async function listar({ q = '', uf = '', esfera = '', minDias = 30, ordem = 'novas', pagina = 1 } = {}) {
  const hoje = hojeISO(), ate = new Date(Date.parse(`${hoje}T12:00:00Z`) + Math.max(0, Number(minDias) || 0) * 86400_000).toISOString().slice(0, 10);
  const where = ['vig_fim >= ?'], args = [ate];
  for (const w of semAcento(q).split(/\s+/).filter((x) => x.length >= 2).slice(0, 6)) { where.push('busca LIKE ?'); args.push(`%${w}%`); }
  if (/^[A-Za-z]{2}$/.test(uf)) { where.push('uf = ?'); args.push(uf.toUpperCase()); }
  if (/^[FEMD]$/.test(esfera)) { where.push('esfera = ?'); args.push(esfera); }
  const w = where.join(' AND '), pg = Math.max(1, Number(pagina) || 1), por = 20;
  const total = db.prepare(`SELECT COUNT(*) n FROM atas_carona WHERE ${w}`).get(...args).n;
  const ord = ordem === 'vence' ? 'vig_fim ASC' : ordem === 'valor' ? 'valor DESC' : 'publicada DESC';
  let rows = db.prepare(`SELECT * FROM atas_carona WHERE ${w} ORDER BY ${ord} LIMIT ? OFFSET ?`).all(...args, por, (pg - 1) * por);
  // classifica na hora as da página que ainda não têm estado (para mostrar a região)
  const faltam = rows.filter((r) => !r.enriquecida);
  if (faltam.length) { await emLote(faltam, enriquecerUma, 6); rows = db.prepare(`SELECT * FROM atas_carona WHERE id IN (${rows.map(() => '?').join(',')})`).all(...rows.map((r) => r.id)).sort((a, b) => rows.findIndex((x) => x.id === a.id) - rows.findIndex((x) => x.id === b.id)); }
  const base = db.prepare('SELECT COUNT(*) n, SUM(enriquecida IS NOT NULL) e FROM atas_carona WHERE vig_fim >= ?').get(hoje);
  return { total, pagina: pg, paginas: Math.max(1, Math.ceil(total / por)), atas: rows.map(linha), base: { atas: base.n, classificadas: base.e || 0, completa: getConfig('caronas_completa') || '', paginaAtual: varredura.pagina, totalPaginas: varredura.total, rodando: varredura.rodando, erro: varredura.erro } };
}

/** Uma ata em detalhe: confere a lei, lista os itens com os limites de adesão e monta o link do PNCP */
export async function detalhe(id, { esferaAderente = '' } = {}) {
  const r = db.prepare('SELECT * FROM atas_carona WHERE id = ?').get(String(id || ''));
  if (!r) throw Object.assign(new Error('ata não encontrada'), { status: 404 });
  if (!r.enriquecida) await enriquecerUma(r);
  let itens = []; try { itens = r.itens ? JSON.parse(r.itens) : await lerItens(r); } catch { itens = []; }
  const nova = db.prepare('SELECT * FROM atas_carona WHERE id = ?').get(r.id);
  return { ...linha(nova), itens, conferencia: conferir(nova, itens, { esferaAderente }), linkAta: linkAta(r.id), linkCompra: linkCompra(r.id), linkSistema: nova.link || '' };
}

/** Modelo de pedido de adesão ao órgão gerenciador (texto para copiar e ajustar) */
export async function pedido(id, { orgao = '[ÓRGÃO ADERENTE]', cnpj = '[CNPJ]', responsavel = '[AUTORIDADE]', itens = [] } = {}) {
  const d = await detalhe(id);
  const sel = d.conferencia.limites.filter((l) => !itens.length || itens.includes(l.n));
  const quad = sel.length ? sel.slice(0, 30).map((l) => `  Item ${l.n} — ${l.descricao.slice(0, 120)}: até ${l.maxPorOrgao.toLocaleString('pt-BR')} ${l.unidade} (limite de 50% de ${l.quantidade.toLocaleString('pt-BR')})`).join('\n') : '  [indicar itens e quantidades — no máximo 50% da quantidade registrada de cada item]';
  return `AO ${d.orgao.toUpperCase()}${d.unidade ? ` — ${d.unidade}` : ''}
Assunto: Solicitação de adesão à Ata de Registro de Preços nº ${d.numero}/${d.ano} (carona)

O ${orgao}${cnpj ? `, CNPJ ${cnpj},` : ''} vem, por meio de ${responsavel}, solicitar autorização para aderir, na condição de órgão não participante, à Ata de Registro de Preços nº ${d.numero}/${d.ano}, cujo objeto é: ${d.objeto.slice(0, 400)}${d.objeto.length > 400 ? '…' : ''}

Fundamento: art. 86, § 2º, da Lei nº 14.133/2021, considerando que o edital admite a adesão (PNCP: ${d.linkAta}).

Itens e quantidades pretendidos:
${quad}

Instruímos o pedido com: (i) justificativa da vantagem da adesão; (ii) pesquisa de preços que demonstra a compatibilidade dos valores registrados com os de mercado; e (iii) declaração de que a soma das nossas contratações não ultrapassará 50% da quantidade de cada item.

Solicitamos, ainda: a posição do saldo da ata e das adesões já autorizadas (o total das adesões não pode passar do dobro do quantitativo de cada item); e a consulta e a manifestação de aceite do fornecedor registrado, nos termos do art. 86, § 2º, III.

Atenciosamente,
${responsavel}
${orgao}`;
}

export function estado() {
  const hoje = hojeISO();
  const b = db.prepare('SELECT COUNT(*) n, SUM(enriquecida IS NOT NULL) e FROM atas_carona WHERE vig_fim >= ?').get(hoje);
  return { ...varredura, atas: b.n, classificadas: b.e || 0, completa: getConfig('caronas_completa') || '', retomar: getConfig('caronas_prox') || '' };
}
