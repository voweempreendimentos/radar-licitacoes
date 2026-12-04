// Orçamento de PRODUTOS E MATERIAIS: calculadora de preço de venda para licitação de fornecimento.
// Preço = (custo de compra + frete) ÷ [1 − (impostos + despesas + custo financeiro + margem)]  (markup divisor)
// Preço mínimo = o mesmo sem a margem (abaixo dele, a venda dá prejuízo). Compara com o valor de referência do edital.
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { db, getConfig, setConfig } from './db.js';
import { porExtenso, tabela, assinatura, cabecalho } from './pdfproposta.js';

db.exec(`
CREATE TABLE IF NOT EXISTS orcamentos_produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL, licitacao TEXT, config TEXT NOT NULL, itens TEXT NOT NULL DEFAULT '[]',
  proposta TEXT,                                  -- validade, prazo de entrega, condições (para o PDF)
  criado_em TEXT NOT NULL DEFAULT (datetime('now')), atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_orcprod_usuario ON orcamentos_produtos(usuario_id);
`);

// Valores de partida (o usuário ajusta; o último ajuste vira o padrão dos próximos orçamentos)
export const CONFIG_PADRAO = {
  regime: 'simples',           // simples | presumido | real
  simples: 10,                 // alíquota EFETIVA do Simples Nacional (% da venda)
  pis: 0.65, cofins: 3, irpj: 1.2, csll: 1.08,   // Lucro Presumido, comércio (IRPJ 15% × 8% e CSLL 9% × 12% da receita)
  icms: 18, iss: 0,            // ICMS (ou ISS, se for serviço) sobre a venda — regime normal
  difal: 0,                    // DIFAL de ICMS na venda para órgão de outro estado (não contribuinte)
  creditoIcms: 0,              // crédito de ICMS na compra (% do custo) — só no regime normal
  comissao: 0, administrativas: 5, outras: 0,    // despesas sobre a venda (% do preço)
  prazoDias: 30, taxaMes: 1.5, // o órgão paga em X dias; o dinheiro parado custa Y% ao mês
  margem: 15,                  // lucro líquido desejado (% do preço)
  freteTipo: 'percentual', frete: 3,             // frete: % do custo ou R$ por unidade
};
const num = (v, min = 0, max = 1e12) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : 0;
};
const r2 = (v) => Math.round(v * 100) / 100;
const t = (v, n = 300) => String(v ?? '').trim().slice(0, n);

export function normalizarConfig(c = {}) {
  const x = { ...CONFIG_PADRAO, ...c };
  const p = (k, max = 100) => num(x[k], 0, max);
  return {
    regime: ['simples', 'presumido', 'real'].includes(x.regime) ? x.regime : 'simples',
    simples: p('simples', 40), pis: p('pis', 20), cofins: p('cofins', 20), irpj: p('irpj', 20), csll: p('csll', 20),
    icms: p('icms', 40), iss: p('iss', 10), difal: p('difal', 30), creditoIcms: p('creditoIcms', 40),
    comissao: p('comissao', 50), administrativas: p('administrativas', 50), outras: p('outras', 50),
    prazoDias: Math.round(num(x.prazoDias, 0, 720)), taxaMes: p('taxaMes', 20), margem: p('margem', 80),
    freteTipo: x.freteTipo === 'valor' ? 'valor' : 'percentual', frete: num(x.frete, 0, 1e9),
  };
}

/** Percentuais sobre o preço de venda */
export function percentuais(cfg) {
  const impostos = (cfg.regime === 'simples' ? cfg.simples : cfg.pis + cfg.cofins + cfg.irpj + cfg.csll + cfg.icms + cfg.iss) + cfg.difal;
  const despesas = cfg.comissao + cfg.administrativas + cfg.outras;
  const financeiro = (Math.pow(1 + cfg.taxaMes / 100, cfg.prazoDias / 30) - 1) * 100; // juros compostos pelo prazo de pagamento
  return { impostos: r2(impostos * 100) / 100, despesas: r2(despesas * 100) / 100, financeiro: Math.round(financeiro * 100) / 100 };
}

function normalizarItens(itens) {
  return (Array.isArray(itens) ? itens : []).slice(0, 2000).map((i, k) => ({
    numero: t(i.numero || k + 1, 20), descricao: t(i.descricao, 600), marca: t(i.marca, 120), fornecedor: t(i.fornecedor, 120),
    unidade: t(i.unidade, 30), quantidade: num(i.quantidade, 0, 1e9) || 1, custo: num(i.custo), ipi: num(i.ipi, 0, 100),
    frete: i.frete === '' || i.frete == null ? null : num(i.frete), // R$ por unidade (substitui o frete padrão)
    margem: i.margem === '' || i.margem == null ? null : num(i.margem, 0, 80), // margem própria do item
    referencia: i.referencia === '' || i.referencia == null ? null : num(i.referencia),
  })).filter((i) => i.descricao);
}

/** Calcula preço de venda, preço mínimo e o resultado de vender pelo valor de referência, item a item */
export function calcular(o) {
  const cfg = normalizarConfig(o.config);
  const pc = percentuais(cfg);
  const semMargem = pc.impostos + pc.despesas + pc.financeiro;
  const avisos = [];
  if (semMargem + cfg.margem >= 95) avisos.push('Impostos, despesas, custo financeiro e margem passam de 95% do preço: confira os percentuais.');
  const itens = o.itens.map((i) => {
    const custoCompra = i.custo * (1 + i.ipi / 100) - (cfg.regime === 'simples' ? 0 : i.custo * cfg.creditoIcms / 100);
    const frete = i.frete != null ? i.frete : cfg.freteTipo === 'valor' ? cfg.frete : i.custo * cfg.frete / 100;
    const base = custoCompra + frete;
    const margem = i.margem != null ? i.margem : cfg.margem;
    const divisor = 1 - (semMargem + margem) / 100, divisorMin = 1 - semMargem / 100;
    const preco = divisor > 0.05 ? r2(base / divisor) : null;
    const precoMinimo = divisorMin > 0.05 ? r2(base / divisorMin) : null;
    const comRef = i.referencia > 0 && base > 0;
    const lucroRef = comRef ? i.referencia * divisorMin - base : null; // lucro por unidade vendendo pelo valor do edital
    const margemRef = comRef ? (lucroRef / i.referencia) * 100 : null;
    return {
      ...i, custoCompra: r2(custoCompra), freteUnit: r2(frete), base: r2(base), margemAplicada: margem,
      preco, precoMinimo, total: preco != null ? r2(preco * i.quantidade) : null, totalMinimo: precoMinimo != null ? r2(precoMinimo * i.quantidade) : null,
      impostosUnit: preco != null ? r2(preco * pc.impostos / 100) : null, despesasUnit: preco != null ? r2(preco * pc.despesas / 100) : null,
      financeiroUnit: preco != null ? r2(preco * pc.financeiro / 100) : null, lucroUnit: preco != null ? r2(preco * margem / 100) : null,
      lucroRef: lucroRef != null ? r2(lucroRef) : null, margemRef: margemRef != null ? Math.round(margemRef * 10) / 10 : null,
      situacao: !comRef ? (i.custo > 0 ? 'sem_referencia' : 'sem_custo') : i.referencia < precoMinimo ? 'prejuizo' : margemRef < margem ? 'apertado' : 'ok',
    };
  });
  const soma = (f) => r2(itens.reduce((s, i) => s + (f(i) || 0), 0));
  const totais = {
    custo: soma((i) => i.base * i.quantidade), preco: soma((i) => i.total), minimo: soma((i) => i.totalMinimo),
    referencia: soma((i) => (i.referencia || 0) * i.quantidade), lucro: soma((i) => (i.lucroUnit || 0) * i.quantidade),
    lucroNaReferencia: soma((i) => (i.lucroRef || 0) * i.quantidade),
  };
  const prejuizo = itens.filter((i) => i.situacao === 'prejuizo').length, semCusto = itens.filter((i) => i.situacao === 'sem_custo').length;
  if (prejuizo) avisos.push(`${prejuizo} item(ns) com valor de referência ABAIXO do seu preço mínimo: vender por ele dá prejuízo. Negocie o custo ou não cote esses itens.`);
  if (semCusto) avisos.push(`${semCusto} item(ns) sem custo de compra: preencha o preço do fornecedor para calcular.`);
  return { config: cfg, percentuais: pc, itens, totais, avisos };
}

/* ---------- Banco ---------- */
const publico = (r) => {
  const o = { id: r.id, titulo: r.titulo, licitacao: r.licitacao ? JSON.parse(r.licitacao) : null, config: normalizarConfig(JSON.parse(r.config)),
    itens: JSON.parse(r.itens), proposta: r.proposta ? JSON.parse(r.proposta) : { validade: '60', entrega: '', condicoes: '' },
    criadoEm: r.criado_em, atualizadoEm: r.atualizado_em };
  return { ...o, calculo: calcular(o) };
};
function doUsuario(usuarioId, id) {
  const r = db.prepare('SELECT * FROM orcamentos_produtos WHERE id = ? AND usuario_id = ?').get(Number(id), usuarioId);
  if (!r) throw Object.assign(new Error('Orçamento não encontrado'), { status: 404 });
  return r;
}
const padraoDoUsuario = (uid) => { try { return JSON.parse(getConfig(`precos_padrao_${uid}`) || 'null'); } catch { return null; } };

export function listar(usuarioId) {
  return db.prepare('SELECT * FROM orcamentos_produtos WHERE usuario_id = ? ORDER BY atualizado_em DESC').all(usuarioId).map((r) => {
    const o = publico(r);
    return { id: o.id, titulo: o.titulo, itens: o.itens.length, total: o.calculo.totais.preco, referencia: o.calculo.totais.referencia, atualizadoEm: o.atualizadoEm, licitacao: o.licitacao };
  });
}
export function obter(usuarioId, id) { return publico(doUsuario(usuarioId, id)); }

export function criar(usuarioId, d) {
  const titulo = t(d.titulo, 200) || 'Orçamento de produtos';
  const lic = d.licitacao && typeof d.licitacao === 'object'
    ? JSON.stringify(Object.fromEntries(['id', 'titulo', 'orgao', 'orgaoCnpj', 'ano', 'sequencial', 'municipio', 'uf', 'modalidade', 'encerramentoPropostas', 'linkPncp', 'objeto'].map((k) => [k, t(d.licitacao[k], 400)])))
    : null;
  const config = normalizarConfig(d.config || padraoDoUsuario(usuarioId) || {});
  const r = db.prepare('INSERT INTO orcamentos_produtos (usuario_id, titulo, licitacao, config, itens) VALUES (?, ?, ?, ?, ?)')
    .run(usuarioId, titulo, lic, JSON.stringify(config), JSON.stringify(normalizarItens(d.itens)));
  return obter(usuarioId, Number(r.lastInsertRowid));
}

export function atualizar(usuarioId, id, d) {
  const r = doUsuario(usuarioId, id);
  const config = d.config ? normalizarConfig(d.config) : JSON.parse(r.config);
  if (d.config) setConfig(`precos_padrao_${usuarioId}`, JSON.stringify(config)); // vira o padrão dos próximos
  const proposta = d.proposta ? JSON.stringify({ validade: t(d.proposta.validade, 40), entrega: t(d.proposta.entrega, 200), condicoes: t(d.proposta.condicoes, 1000) }) : r.proposta;
  db.prepare("UPDATE orcamentos_produtos SET titulo = ?, config = ?, itens = ?, proposta = ?, atualizado_em = datetime('now') WHERE id = ?")
    .run(t(d.titulo ?? r.titulo, 200) || r.titulo, JSON.stringify(config), d.itens ? JSON.stringify(normalizarItens(d.itens)) : r.itens, proposta, r.id);
  return obter(usuarioId, r.id);
}
export function remover(usuarioId, id) { db.prepare('DELETE FROM orcamentos_produtos WHERE id = ?').run(doUsuario(usuarioId, id).id); }

/** Itens colados do Excel (colunas separadas por tabulação): descrição, unidade, quantidade, custo, [referência] */
export function itensDeTexto(texto) {
  const linhas = String(texto || '').split(/\r?\n/).map((l) => l.split(/\t|;/).map((c) => c.trim())).filter((l) => l.some(Boolean));
  if (!linhas.length) return [];
  const nums = (c) => /^-?[\d.]+(,\d+)?$|^-?\d+(\.\d+)?$/.test(String(c).replace(/R\$\s*/, ''));
  const cab = linhas[0].some((c) => /descri|produto|item|unid|quant|custo|pre[cç]o/i.test(c)) ? linhas.shift() : null;
  const idx = (re, padrao) => { const i = cab ? cab.findIndex((c) => re.test(c)) : -1; return i >= 0 ? i : padrao; };
  const cDesc = idx(/descri|produto|especifica/i, 0), cUn = idx(/unid|^un/i, 1), cQtd = idx(/quant|qtd/i, 2), cCusto = idx(/custo|fornecedor|compra/i, 3), cRef = idx(/refer|estimad|edital|m[aá]ximo/i, 4);
  return linhas.map((l, k) => ({
    numero: k + 1, descricao: l[cDesc], unidade: nums(l[cUn]) ? '' : l[cUn], quantidade: num(l[cQtd]) || 1,
    custo: num(String(l[cCusto] ?? '').replace(/R\$\s*/, '')), referencia: l[cRef] ? num(String(l[cRef]).replace(/R\$\s*/, '')) : null,
  })).filter((i) => i.descricao);
}

/* ---------- Saídas: PDF da proposta de preços e Excel ---------- */
const fmtR = (n) => (n == null ? '' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export function gerarPdf(o, empresa = {}) {
  const c = o.calculo;
  const doc = new PDFDocument({ size: 'A4', margins: { top: 40, bottom: 50, left: 40, right: 40 }, bufferPages: true, info: { Title: `Proposta de preços — ${o.titulo}` } });
  cabecalho(doc, { orc: { licitacao: o.licitacao, titulo: o.titulo, edital: { info: { objeto: o.licitacao?.objeto } } }, empresa, titulo: 'PROPOSTA DE PREÇOS' });
  const itens = c.itens.filter((i) => i.preco != null);
  tabela(doc, [{ t: 'Item', w: 6 }, { t: 'Descrição', w: 44 }, { t: 'Marca', w: 12 }, { t: 'Und', w: 7 }, { t: 'Qtd', w: 8, a: 'right' }, { t: 'Preço unit. (R$)', w: 11, a: 'right' }, { t: 'Total (R$)', w: 12, a: 'right' }],
    [...itens.map((i) => ({ v: [i.numero, i.descricao, i.marca, i.unidade, Number(i.quantidade).toLocaleString('pt-BR'), fmtR(i.preco), fmtR(i.total)] })),
      { negrito: true, v: ['', 'VALOR GLOBAL DA PROPOSTA', '', '', '', '', fmtR(c.totais.preco)] }]);
  const p = o.proposta || {};
  doc.moveDown(0.8).font('Helvetica').fontSize(8.5).fillColor('#111111');
  doc.text(`Valor global: R$ ${fmtR(c.totais.preco)} (${porExtenso(c.totais.preco)}).`);
  doc.text(`Validade da proposta: ${p.validade || empresa.validade || '60'} dias.`);
  if (p.entrega) doc.text(`Prazo de entrega: ${p.entrega}.`);
  doc.text('Nos preços estão incluídos todos os tributos, fretes, encargos e demais despesas necessárias ao fornecimento.');
  if (p.condicoes) doc.text(p.condicoes);
  if (empresa.banco) doc.text(`Dados bancários: ${empresa.banco}.`);
  assinatura(doc, empresa);
  const n = doc.bufferedPageRange().count;
  for (let k = 0; k < n; k++) {
    doc.switchToPage(k);
    const mb = doc.page.margins.bottom; doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7).fillColor('#888888').text(`Página ${k + 1} de ${n}`, 40, doc.page.height - 30, { width: doc.page.width - 80, align: 'right' });
    doc.page.margins.bottom = mb;
  }
  doc.end();
  return doc;
}

export async function gerarExcel(o) {
  const c = o.calculo, wb = new ExcelJS.Workbook();
  wb.creator = 'Radar Licitações';
  const ws = wb.addWorksheet('Formação de preço', { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.addRow([o.titulo]).font = { bold: true, size: 13 };
  ws.addRow([`Impostos ${c.percentuais.impostos}% · despesas ${c.percentuais.despesas}% · custo financeiro ${c.percentuais.financeiro}% · margem ${c.config.margem}% (${c.config.regime === 'simples' ? 'Simples Nacional' : c.config.regime === 'presumido' ? 'Lucro Presumido' : 'Lucro Real'})`]);
  const h = ws.addRow(['Item', 'Descrição', 'Marca', 'Fornecedor', 'Und', 'Qtd', 'Custo unit.', 'IPI %', 'Frete unit.', 'Custo + frete', 'Impostos', 'Despesas', 'Financeiro', 'Lucro', 'Preço unit.', 'Total', 'Preço mínimo', 'Referência edital', 'Margem na referência %', 'Situação']);
  h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h.eachCell((x) => { x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }; x.alignment = { wrapText: true, vertical: 'middle' }; });
  const sit = { ok: 'OK', apertado: 'Margem abaixo da desejada', prejuizo: 'PREJUÍZO na referência', sem_referencia: 'Sem referência', sem_custo: 'Sem custo' };
  for (const i of c.itens) {
    const row = ws.addRow([i.numero, i.descricao, i.marca, i.fornecedor, i.unidade, i.quantidade, i.custo, i.ipi / 100, i.freteUnit, i.base, i.impostosUnit, i.despesasUnit, i.financeiroUnit, i.lucroUnit, i.preco, i.total, i.precoMinimo, i.referencia, i.margemRef != null ? i.margemRef / 100 : null, sit[i.situacao]]);
    if (i.situacao === 'prejuizo') row.getCell(20).font = { color: { argb: 'FFB91C1C' }, bold: true };
  }
  const tot = ws.addRow(['', 'TOTAIS', '', '', '', '', '', '', '', c.totais.custo, '', '', '', c.totais.lucro, '', c.totais.preco, c.totais.minimo, c.totais.referencia, '', '']);
  tot.font = { bold: true };
  [6, 50, 14, 18, 7, 9, 12, 7, 11, 13, 11, 11, 11, 11, 13, 14, 13, 14, 12, 22].forEach((w, k) => { ws.getColumn(k + 1).width = w; });
  for (const col of [7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]) ws.getColumn(col).numFmt = '#,##0.00';
  for (const col of [8, 19]) ws.getColumn(col).numFmt = '0.00%';
  ws.getColumn(2).alignment = { wrapText: true, vertical: 'top' };
  return wb.xlsx.writeBuffer();
}

/** Itens no formato do Assistente de lances (custo = custo + frete; impostos e despesas em %) */
export function paraLances(o) {
  const c = o.calculo;
  return {
    titulo: `Lances — ${o.titulo}`.slice(0, 200), licitacao: o.licitacao,
    // no assistente, "despesas" é % do custo; aqui tudo é % do preço: vai junto em "impostos" para o preço bater igual
    parametros: { impostos: Math.round((c.percentuais.impostos + c.percentuais.despesas + c.percentuais.financeiro) * 100) / 100, despesas: 0,
      margemMin: 0, margemAlvo: c.config.margem },
    itens: c.itens.filter((i) => i.base > 0).map((i) => ({ numero: i.numero, descricao: i.descricao, unidade: i.unidade, quantidade: i.quantidade, custo: i.base, referencia: i.referencia })),
  };
}
