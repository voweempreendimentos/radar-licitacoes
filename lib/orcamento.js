// Orçamento de obras/serviços: BDI (fórmula do TCU), preço com BDI, teto do referencial,
// proposta readequada após o resultado (desconto + ajuste de centavos), leitura de planilha e Excel.
import ExcelJS from 'exceljs';
import { db } from './db.js';
import { PLANOS } from './auth.js';
import * as sinapi from './sinapi.js';
import { gerarPdf } from './pdfproposta.js';

// coluna nova (bancos criados antes desta versão)
try { db.exec('ALTER TABLE orcamentos ADD COLUMN edital TEXT'); } catch { /* já existe */ }
try { db.exec('ALTER TABLE orcamentos ADD COLUMN anexos TEXT'); } catch { /* já existe */ }

/* ---------------- Cálculos ---------------- */
// Dinheiro sempre em centavos inteiros para não acumular erro de arredondamento
const cent = (v) => Math.round((Number(v) || 0) * 100);
const real = (c) => c / 100;
const arred2 = (v) => real(cent(v));

/**
 * BDI pela fórmula do TCU (Acórdão 2.622/2013):
 * BDI = ((1 + AC + S + R + G) × (1 + DF) × (1 + L)) / (1 − I) − 1,  I = PIS + COFINS + ISS + CPRB
 */
export function calcularBdi(c = {}) {
  if (Number(c.adotado) > 0) return Math.round(Number(c.adotado) * 100) / 100; // BDI declarado pelo edital prevalece
  const p = (k) => (Number(c[k]) || 0) / 100;
  const I = p('pis') + p('cofins') + p('iss') + p('cprb');
  if (I >= 1) return null;
  const bdi = ((1 + p('ac') + p('s') + p('r') + p('g')) * (1 + p('df')) * (1 + p('l'))) / (1 - I) - 1;
  return Math.round(bdi * 1e4) / 100; // em %, arredondado a 2 casas (ex.: 22.23), como nas planilhas
}

// Faixas de referência do Acórdão 2.622/2013 — "Construção de edifícios" (1º quartil, médio, 3º quartil), em %
export const REFERENCIA_TCU = {
  tipo: 'Construção de edifícios (Acórdão TCU 2.622/2013)',
  ac: [3.0, 4.0, 5.5], sg: [0.8, 0.8, 1.0], r: [0.97, 1.27, 1.27], df: [0.59, 1.23, 1.39], l: [6.16, 7.4, 8.96], bdi: [20.34, 22.12, 25.0],
};

/** Preço unitário com BDI (2 casas), total do item e alertas */
export function calcular(orc) {
  const bdi = calcularBdi(orc.bdi) ?? 0;
  const bdiMat = orc.bdiMaterial?.ativo ? (calcularBdi(orc.bdiMaterial) ?? 0) : bdi;
  let custoTotal = 0, precoTotal = 0, refTotal = 0;
  const itens = orc.itens.map((it, i) => {
    const b = it.bdiItem != null && it.bdiItem !== '' ? Number(it.bdiItem) : it.tipo === 'material' ? bdiMat : bdi;
    const q = Number(it.quantidade) || 0;
    const ref = it.referencia == null || it.referencia === '' ? null : Number(it.referencia);
    // Sem custo informado: a base do item é o preço do edital (para readequar só com o desconto vencedor)
    const semCusto = !(Number(it.custo) > 0) && ref != null;
    const precoUnit = semCusto ? arred2(ref) : arred2((Number(it.custo) || 0) * (1 + b / 100));
    const total = real(Math.round(precoUnit * 100 * q));
    custoTotal += (Number(it.custo) || 0) * q; precoTotal += total; refTotal += ref != null ? ref * q : 0;
    return { ...it, indice: i, bdiAplicado: semCusto ? null : b, semCusto, precoUnit, total,
      refTotal: ref != null ? arred2(ref * q) : null,
      acimaTeto: ref != null && precoUnit > ref,
      descontoRef: ref ? (1 - precoUnit / ref) * 100 : null };
  });
  // Curva ABC: A = itens que somam até 80% do valor, B até 95%, C o resto
  let acum = 0;
  const ordenados = [...itens].sort((a, b) => b.total - a.total);
  for (const it of ordenados) {
    acum += precoTotal ? it.total / precoTotal : 0;
    it.participacao = precoTotal ? (it.total / precoTotal) * 100 : 0;
    it.abc = acum <= 0.8 + 1e-9 ? 'A' : acum <= 0.95 + 1e-9 ? 'B' : 'C';
  }
  return {
    bdi, bdiMaterial: bdiMat, itens,
    totais: { custo: arred2(custoTotal), preco: arred2(precoTotal), referencia: refTotal ? arred2(refTotal) : null,
      descontoGlobal: refTotal ? (1 - precoTotal / refTotal) * 100 : null,
      itensAcimaTeto: itens.filter((i) => i.acimaTeto).length,
      itensSemCusto: itens.filter((i) => i.semCusto).length },
  };
}

/**
 * Proposta readequada após o resultado: ajusta os preços para que o total fique igual ao valor final
 * (lance vencedor), sem passar do teto de nenhum item.
 *  - metodo 'linear': aplica o mesmo percentual de desconto em todos os preços unitários;
 *  - metodo 'bdi': mantém os custos e reduz o BDI (o desconto sai só do BDI).
 * Depois do arredondamento, a diferença de centavos é absorvida item a item (sem ultrapassar o valor final).
 */
/** Valor final a partir da proposta salva: { modo: 'desconto', desconto } ou { valorFinal } */
export function valorFinalDe(orc, proposta) {
  if (!proposta) return null;
  if (proposta.modo === 'desconto') {
    const c = calcular(orc);
    // desconto sobre o valor do edital (referência) quando todos os itens têm referência; senão sobre o orçado
    const base = c.totais.referencia != null && c.itens.every((i) => i.referencia != null) ? c.totais.referencia : c.totais.preco;
    return Math.round(base * (1 - (Number(proposta.desconto) || 0) / 100) * 100) / 100;
  }
  return Number(proposta.valorFinal) || null;
}

export function readequar(orc, valorFinal, metodo = 'linear') {
  const base = calcular(orc);
  const alvo = cent(valorFinal);
  if (!alvo || alvo <= 0) throw new Error('Informe o valor final (lance vencedor)');
  const custoTotal = cent(base.totais.custo);
  if (alvo > cent(base.totais.preco) && base.totais.referencia == null) {
    throw new Error('O valor final é maior que a sua proposta. Confira o valor.');
  }
  const avisos = [];
  const custosDoEdital = !!orc.anexos?.custosDoEdital;
  if (alvo < custoTotal) {
    const pct = ((1 - alvo / custoTotal) * 100).toFixed(2).replace('.', ',');
    avisos.push(custosDoEdital
      ? `O valor final está ${pct}% abaixo do custo direto (sem BDI) do orçamento do edital: confira se a proposta é exequível.`
      : `O valor final está ${pct}% abaixo do custo total: a proposta readequada dá prejuízo.`);
  }
  // Lei 14.133/2021, art. 59, §4º: em obras e serviços de engenharia, proposta abaixo de 75% do valor orçado
  // pela Administração é considerada inexequível (salvo demonstração em contrário)
  const orcado = orc.edital?.info?.valorEstimado || base.totais.referencia || base.totais.preco;
  const ehEngenharia = custosDoEdital || /obra|engenharia|reforma|constru|paviment|amplia/i.test(`${orc.titulo} ${orc.edital?.info?.objeto || ''}`);
  if (ehEngenharia && orcado && alvo < cent(orcado) * 0.75) {
    avisos.push(`Atenção: o valor final corresponde a ${((alvo / cent(orcado)) * 100).toFixed(1).replace('.', ',')}% do valor orçado pela Administração (${real(cent(orcado)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}). Para obras e serviços de engenharia, a Lei 14.133/2021 (art. 59, §4º) considera inexequíveis propostas abaixo de 75% desse valor. Confira o valor digitado ou prepare a demonstração de exequibilidade.`);
  }
  const qtd = base.itens.map((it) => Number(it.quantidade) || 0);
  // "Via custo": quando todos os itens têm custo (sem BDI), o desconto é aplicado ao custo e o preço é
  // recalculado como custo × (1 + BDI), igual à planilha do edital. Assim custo, BDI e preço continuam coerentes.
  const viaCusto = metodo !== 'bdi' && base.itens.length > 0 && base.itens.every((it) => Number(it.custo) > 0 && !it.semCusto);
  const fatorBdi = base.itens.map((it) => 1 + (Number(it.bdiAplicado) || 0) / 100);
  const precoC = viaCusto ? (i, c) => Math.round(c * fatorBdi[i]) : (i, c) => c; // c = centavos do custo ou do preço
  const totalItem = (i, c) => Math.round(precoC(i, c) * qtd[i]);
  const teto = (i) => { const ref = base.itens[i].referencia; return ref != null && ref !== '' ? cent(ref) : Infinity; };
  const cabe = (i, c) => c >= 1 && precoC(i, c) <= teto(i);

  let c;
  if (metodo === 'bdi') {
    // BDI único que leva os preços ao valor final, mantendo os custos
    if (!custoTotal || base.totais.itensSemCusto) throw new Error('Para descontar só do BDI, preencha o custo de todos os itens (ou use o desconto linear)');
    const f = alvo / custoTotal; // (1 + BDI')
    c = base.itens.map((it) => cent((Number(it.custo) || 0) * f));
  } else {
    const fator = alvo / cent(base.totais.preco);
    c = base.itens.map((it) => Math.floor((viaCusto ? cent(it.custo) : cent(it.precoUnit)) * fator)); // para baixo; o ajuste devolve
  }
  // Teto: nenhum item acima do referencial do edital
  c = c.map((v, i) => { let x = v; while (x > 1 && precoC(i, x) > teto(i)) x--; return x; });

  // Ajuste de centavos (sempre recalculando o total real de cada item):
  // 1) se passou do valor final, desce 1 centavo nos itens de menor quantidade até ficar ≤ alvo;
  // 2) sobe o máximo possível, dos itens de maior quantidade para os de menor (como troco), sem passar do valor nem do teto;
  // 3) busca fina combinando ±centavos nos 3 itens de menor quantidade para zerar a sobra.
  const ativos = qtd.map((q, i) => i).filter((i) => qtd[i] > 0);
  const asc = [...ativos].sort((a, b) => qtd[a] * fatorBdi[a] - qtd[b] * fatorBdi[b]);
  const desc = [...asc].reverse();
  let diff = alvo - c.reduce((s, v, i) => s + totalItem(i, v), 0);
  for (let guarda = 0; diff < 0 && guarda < 1e6; guarda++) {
    const i = asc.find((k) => c[k] > 1);
    if (i === undefined) break;
    diff += totalItem(i, c[i]) - totalItem(i, c[i] - 1); c[i] -= 1;
  }
  for (const i of desc) {
    if (diff <= 0) break;
    let k = Math.floor(diff / (qtd[i] * (viaCusto ? fatorBdi[i] : 1))) + 1;
    while (k > 0 && (totalItem(i, c[i] + k) - totalItem(i, c[i]) > diff || !cabe(i, c[i] + k))) k--;
    if (k > 0) { diff -= totalItem(i, c[i] + k) - totalItem(i, c[i]); c[i] += k; }
  }
  if (diff > 0) {
    const peq = asc.slice(0, 3);
    const R = 30;
    let melhor = { resto: diff, d: peq.map(() => 0) };
    const tentar = (k, acum, ds) => {
      if (k === peq.length) { const resto = diff - acum; if (resto >= 0 && resto < melhor.resto) melhor = { resto, d: [...ds] }; return; }
      const i = peq[k];
      for (let d = -R; d <= R; d++) {
        const novo = c[i] + d;
        if (!cabe(i, novo)) continue;
        ds.push(d); tentar(k + 1, acum + totalItem(i, novo) - totalItem(i, c[i]), ds); ds.pop();
        if (melhor.resto === 0) return;
      }
    };
    tentar(0, 0, []);
    peq.forEach((i, k) => { c[i] += melhor.d[k]; });
    diff = melhor.resto;
  }

  const itens = base.itens.map((it, i) => {
    const preco = real(precoC(i, c[i]));
    const custoR = viaCusto ? real(c[i]) : (Number(it.custo) > 0 && it.bdiAplicado != null ? arred2(preco / fatorBdi[i]) : null);
    return {
      ...it, custoReadequado: custoR, precoReadequado: preco, totalReadequado: real(totalItem(i, c[i])),
      abaixoCusto: !custosDoEdital && preco < (Number(it.custo) || 0),
      descontoItem: it.precoUnit ? (1 - preco / it.precoUnit) * 100 : null,
    };
  });
  const totalC = c.reduce((s, v, i) => s + totalItem(i, v), 0);
  const total = real(totalC);
  diff = alvo - totalC;
  if (diff > 0) avisos.push(`Sobra de ${real(diff).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} que não pôde ser distribuída sem passar do valor final ou do teto (quantidades "redondas" ou itens no teto).`);
  const abaixo = itens.filter((i) => i.abaixoCusto).length;
  if (abaixo) avisos.push(`${abaixo} item(ns) ficaram com preço abaixo do custo.`);
  return {
    metodo, viaCusto, valorFinal: real(alvo), total, diferenca: real(alvo) - total, itens, avisos,
    descontoGlobal: base.totais.preco ? (1 - total / base.totais.preco) * 100 : 0,
    bdiResultante: metodo === 'bdi' && custoTotal ? (alvo / custoTotal - 1) * 100 : null,
  };
}

/* ---------------- Planilha do edital ---------------- */
const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const PISTAS = {
  codigo: ['codigo', 'cod.', 'cod', 'item', 'ref'],
  fonte: ['fonte', 'banco', 'base'],
  descricao: ['descricao', 'discriminacao', 'especificacao', 'servico'],
  unidade: ['unidade', 'und', 'un.', 'unid'],
  quantidade: ['quantidade', 'quant', 'qtd', 'qtde', 'quant.'],
  referencia: ['preco unitario com bdi', 'valor unitario com bdi', 'unitario com bdi', 'preco unitario', 'valor unitario', 'unitario', 'p. unit', 'preco unit', 'custo unitario'],
};

function celulaTexto(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if ('result' in v) return v.result;
    if (v.text) return v.text;
  }
  return v;
}

export async function lerPlanilha(buffer, nome = '') {
  let linhas = [];
  const ehXlsx = buffer.subarray(0, 2).toString('latin1') === 'PK';
  if (!ehXlsx && /\.xls$/i.test(nome)) throw new Error('Formato .xls antigo: abra no Excel e salve como .xlsx (ou .csv)');
  if (!ehXlsx) {
    const texto = buffer.toString('utf8').replace(/^﻿/, '');
    const sep = (texto.split('\n')[0].match(/;/g) || []).length >= (texto.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
    linhas = texto.split(/\r?\n/).map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, '').trim()));
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    // A aba com mais linhas preenchidas costuma ser a planilha orçamentária
    const ws = [...wb.worksheets].sort((a, b) => b.actualRowCount - a.actualRowCount)[0];
    if (!ws) throw new Error('Planilha vazia');
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = []; row.eachCell({ includeEmpty: true }, (c, col) => { vals[col - 1] = celulaTexto(c.value); });
      linhas.push(Array.from(vals, (v) => (v == null ? '' : v)));
    });
  }
  linhas = linhas.filter((l) => l.some((c) => String(c).trim() !== '')).slice(0, 5000);
  if (!linhas.length) throw new Error('Não encontrei linhas na planilha');

  // Cabeçalho: a linha (entre as 30 primeiras) que mais bate com as pistas
  let melhor = 0, idxCab = 0;
  linhas.slice(0, 30).forEach((l, i) => {
    const pontos = l.reduce((s, c) => s + (Object.values(PISTAS).some((ps) => ps.some((p) => norm(c).includes(p))) ? 1 : 0), 0);
    if (pontos > melhor) { melhor = pontos; idxCab = i; }
  });
  const cab = linhas[idxCab].map((c) => String(c).trim());
  const sugestao = {};
  for (const [campo, pistas] of Object.entries(PISTAS)) {
    for (const p of pistas) {
      const i = cab.findIndex((c, k) => norm(c).includes(p) && !Object.values(sugestao).includes(k));
      if (i >= 0) { sugestao[campo] = i; break; }
    }
  }
  return { cabecalho: cab, linhas: linhas.slice(idxCab + 1, idxCab + 1 + 3000), sugestao };
}

/* ---------------- Excel ---------------- */
export async function gerarExcel(orc, tipo = 'orcamento') {
  const r = calcular(orc);
  const vf = tipo === 'proposta' ? valorFinalDe(orc, orc.proposta) : null;
  const prop = vf ? readequar(orc, vf, orc.proposta.metodo) : null;
  const anexos = prop ? readequarAnexos(orc, prop) : null;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Radar Licitações';
  const moeda = '#,##0.00';
  const fmtBRL = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const cabecalhoTabela = (ws, cols) => {
    const h = ws.addRow(cols);
    h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    h.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }; c.alignment = { vertical: 'middle', wrapText: true }; });
  };
  const destaque = (row) => { row.font = { bold: true }; row.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4F1' } }; }); };
  const nomesEtapa = Object.fromEntries((orc.anexos?.cronograma?.etapas || []).map((e) => [String(e.item), e.descricao]));

  // 1) Planilha orçamentária (readequada ou original), com etapas e subtotais
  const ws = wb.addWorksheet(prop ? 'Proposta readequada' : 'Orçamento', { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.addRow([orc.titulo]).font = { bold: true, size: 13 };
  ws.addRow([prop ? `Proposta readequada ao valor final de ${fmtBRL(prop.total)}${prop.viaCusto ? ' — desconto aplicado sobre o custo, BDI mantido' : prop.metodo === 'bdi' ? ' — desconto sobre o BDI' : ' — desconto linear'}` : `BDI: ${r.bdi.toFixed(2).replace('.', ',')}%`]);
  ws.addRow([]);
  cabecalhoTabela(ws, ['Item', 'Fonte', 'Código', 'Descrição', 'Und', 'Qtd', 'Custo unit. s/ BDI', 'BDI', 'Preço unit. c/ BDI', 'Total', 'Referência do edital (c/ BDI)']);
  const itens = prop ? prop.itens : r.itens;
  let etapa = null, subtotal = 0;
  const fechar = () => { if (etapa != null) destaque(ws.addRow(['', '', '', `SUBTOTAL ${etapa}${nomesEtapa[etapa] ? ` — ${nomesEtapa[etapa]}` : ''}`, '', '', '', '', '', subtotal, ''])); };
  itens.forEach((it, i) => {
    const e = String(it.numero || '').split('.')[0] || null;
    if (e && e !== etapa && nomesEtapa[e]) { fechar(); etapa = e; subtotal = 0; destaque(ws.addRow([e, '', '', nomesEtapa[e], '', '', '', '', '', '', ''])); }
    const total = prop ? it.totalReadequado : it.total;
    subtotal = Math.round((subtotal + total) * 100) / 100;
    const custo = prop ? it.custoReadequado : (Number(it.custo) > 0 ? Number(it.custo) : null);
    const row = ws.addRow([it.numero || i + 1, it.fonte, it.codigo, it.descricao, it.unidade, Number(it.quantidade), custo, it.bdiAplicado != null ? it.bdiAplicado / 100 : null,
      prop ? it.precoReadequado : it.precoUnit, total, it.referencia ?? null]);
    if (!prop && it.acimaTeto) row.getCell(9).font = { color: { argb: 'FFC2410C' }, bold: true };
  });
  fechar();
  destaque(ws.addRow(['', '', '', prop ? 'VALOR GLOBAL DA PROPOSTA' : 'VALOR GLOBAL', '', '', '', '', '', prop ? prop.total : r.totais.preco, '']));
  [8, 9, 10, 60, 7, 10, 14, 8, 14, 16, 16].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.getColumn(4).alignment = { wrapText: true, vertical: 'top' };
  for (const c of [7, 9, 10, 11]) ws.getColumn(c).numFmt = moeda;
  ws.getColumn(8).numFmt = '0.00%';

  // 2) Composição do BDI
  const b = anexos?.bdi || orc.anexos?.bdiEdital || orc.bdi;
  const wb2 = wb.addWorksheet('BDI');
  wb2.addRow(['Composição do BDI']).font = { bold: true, size: 13 };
  wb2.addRow(['Fórmula (Acórdão TCU 2.622/2013): BDI = ((1 + AC + S + R + G) × (1 + DF) × (1 + L)) / (1 - (PIS + COFINS + ISS + CPRB)) - 1']);
  wb2.addRow([]);
  cabecalhoTabela(wb2, ['Parcela', 'Percentual']);
  const nomes = [['ac', 'Administração central (AC)'], ['s', b.g ? 'Seguro (S)' : 'Seguro e garantia (S+G)'], ['g', 'Garantia (G)'], ['r', 'Risco (R)'], ['df', 'Despesas financeiras (DF)'], ['l', 'Lucro (L)'], ['pis', 'PIS'], ['cofins', 'COFINS'], ['iss', 'ISS'], ['cprb', 'CPRB (desoneração)']].filter(([k]) => k !== 'g' || b.g);
  for (const [k, n] of nomes) { const row = wb2.addRow([n, (Number(b?.[k]) || 0) / 100]); row.getCell(2).numFmt = '0.00%'; }
  const fim = wb2.addRow([prop?.metodo === 'bdi' ? 'BDI readequado' : 'BDI adotado', (prop?.metodo === 'bdi' ? prop.bdiResultante : r.bdi) / 100]); destaque(fim); fim.getCell(2).numFmt = '0.00%';
  wb2.getColumn(1).width = 36; wb2.getColumn(2).width = 14;

  // 3) Composições de custo unitário (readequadas)
  const comps = anexos?.composicoes || (orc.anexos?.composicoes || []).map((c) => ({ ...c, totalReadequado: c.total, insumos: c.insumos.map((x) => ({ ...x, precoReadequado: x.preco, totalReadequado: x.total })) }));
  if (comps.length) {
    const wc = wb.addWorksheet('Composições', { views: [{ state: 'frozen', ySplit: 3 }] });
    wc.addRow([prop ? 'Composições de custo unitário — readequadas (sem BDI)' : 'Composições de custo unitário (sem BDI)']).font = { bold: true, size: 13 };
    wc.addRow([]);
    cabecalhoTabela(wc, ['Fonte', 'Código', 'Descrição', 'Und', 'Coeficiente', 'Preço unit.', 'Total', 'Item da planilha']);
    for (const c of comps) {
      destaque(wc.addRow([`COMPOSIÇÃO ${c.codigo}`, '', c.descricao, c.unidade, '', '', c.totalReadequado, c.item || '']));
      for (const x of c.insumos) wc.addRow([x.fonte, x.codigo, x.descricao, x.unidade, x.coef, x.precoReadequado, x.totalReadequado, '']);
    }
    [12, 10, 70, 7, 12, 14, 14, 14].forEach((w, i) => { wc.getColumn(i + 1).width = w; });
    wc.getColumn(3).alignment = { wrapText: true, vertical: 'top' };
    wc.getColumn(6).numFmt = '#,##0.00##'; wc.getColumn(7).numFmt = moeda;
  }

  // 4) Cronograma físico-financeiro (readequado)
  const cr = anexos?.cronograma;
  if (cr) {
    const wk = wb.addWorksheet('Cronograma');
    wk.addRow(['Cronograma físico-financeiro — readequado']).font = { bold: true, size: 13 };
    wk.addRow([]);
    cabecalhoTabela(wk, ['Item', 'Etapa', 'Valor', ...Array.from({ length: cr.meses }, (_, m) => [`Mês ${String(m + 1).padStart(2, '0')} (R$)`, '%']).flat()]);
    for (const e of cr.etapas) wk.addRow([e.item, e.descricao, e.valor, ...e.meses.map((v, m) => [e.percentuais[m] ? v : null, e.percentuais[m] ? e.percentuais[m] / 100 : null]).flat()]);
    destaque(wk.addRow(['', 'TOTAL NO MÊS', cr.total, ...cr.totalMeses.map((v) => [v, v / cr.total]).flat()]));
    let ac = 0;
    destaque(wk.addRow(['', 'ACUMULADO', '', ...cr.totalMeses.map((v) => { ac += v; return [ac, ac / cr.total]; }).flat()]));
    wk.getColumn(1).width = 6; wk.getColumn(2).width = 44; wk.getColumn(3).width = 16; wk.getColumn(3).numFmt = moeda;
    for (let m = 0; m < cr.meses; m++) { wk.getColumn(4 + m * 2).width = 15; wk.getColumn(4 + m * 2).numFmt = moeda; wk.getColumn(5 + m * 2).width = 8; wk.getColumn(5 + m * 2).numFmt = '0.0%'; }
  }
  return wb.xlsx.writeBuffer();
}

/* ---------------- Armazenamento ---------------- */
const BDI_PADRAO = { ac: 4.0, s: 0.4, r: 1.27, g: 0.4, df: 1.23, l: 7.4, pis: 0.65, cofins: 3.0, iss: 2.5, cprb: 0 };

const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
function normalizarBdi(b = {}) {
  const r = Object.fromEntries(Object.keys(BDI_PADRAO).map((k) => [k, Math.min(Math.max(num(b[k] ?? BDI_PADRAO[k]), 0), 99)]));
  if (num(b.adotado) > 0) r.adotado = Math.min(num(b.adotado), 99); // BDI declarado pelo edital (prevalece sobre a fórmula)
  return r;
}
function normalizarItens(itens) {
  if (!Array.isArray(itens)) return [];
  return itens.slice(0, 3000).map((i) => ({
    codigo: String(i.codigo ?? '').slice(0, 40), fonte: String(i.fonte ?? '').slice(0, 30),
    descricao: String(i.descricao ?? '').slice(0, 800), unidade: String(i.unidade ?? '').slice(0, 20),
    numero: String(i.numero ?? '').slice(0, 20),
    quantidade: Math.max(num(i.quantidade), 0), custo: Math.max(num(i.custo), 0),
    bdiItem: i.bdiItem === '' || i.bdiItem == null ? null : Math.min(Math.max(num(i.bdiItem), 0), 99),
    referencia: i.referencia === '' || i.referencia == null ? null : Math.max(num(i.referencia), 0),
    tipo: i.tipo === 'material' ? 'material' : 'servico',
  }));
}

const publico = (o) => ({ id: o.id, titulo: o.titulo, licitacao: o.licitacao ? JSON.parse(o.licitacao) : null,
  bdi: JSON.parse(o.bdi), bdiMaterial: JSON.parse(o.bdi_material), itens: JSON.parse(o.itens),
  proposta: o.proposta ? JSON.parse(o.proposta) : null, edital: o.edital ? JSON.parse(o.edital) : null, anexos: o.anexos ? JSON.parse(o.anexos) : null, criadoEm: o.criado_em, atualizadoEm: o.atualizado_em });

function doUsuario(usuarioId, id) {
  const o = db.prepare('SELECT * FROM orcamentos WHERE id = ? AND usuario_id = ?').get(Number(id), usuarioId);
  if (!o) { const e = new Error('Orçamento não encontrado'); e.status = 404; throw e; }
  return o;
}

export function listar(usuarioId) {
  return db.prepare('SELECT * FROM orcamentos WHERE usuario_id = ? ORDER BY atualizado_em DESC').all(usuarioId).map((o) => {
    const p = publico(o); const c = calcular(p);
    return { id: p.id, titulo: p.titulo, licitacao: p.licitacao, itens: p.itens.length, total: c.totais.preco, bdi: c.bdi, atualizadoEm: p.atualizadoEm, temProposta: !!p.proposta };
  });
}

export function obter(usuarioId, id) {
  const o = publico(doUsuario(usuarioId, id));
  const vf = valorFinalDe(o, o.proposta);
  return { ...o, calculo: calcular(o), readequada: vf ? (() => { try { return { ...readequar(o, vf, o.proposta.metodo), modo: o.proposta.modo, desconto: o.proposta.desconto ?? null }; } catch (e) { return { erro: e.message }; } })() : null };
}

export function criar(usuario, dados) {
  const plano = PLANOS[usuario.plano] || PLANOS.gratis;
  const max = plano.maxOrcamentos ?? (usuario.plano === 'pro' ? 200 : 3);
  const qtd = db.prepare('SELECT COUNT(*) n FROM orcamentos WHERE usuario_id = ?').get(usuario.id).n;
  if (qtd >= max) throw new Error(`Seu plano ${plano.nome} permite até ${max} orçamentos. Faça upgrade para o Pro.`);
  const titulo = String(dados.titulo || '').trim().slice(0, 200);
  if (!titulo) throw new Error('Dê um nome para o orçamento');
  const lic = dados.licitacao && typeof dados.licitacao === 'object'
    ? JSON.stringify(Object.fromEntries(['id', 'titulo', 'orgao', 'orgaoCnpj', 'ano', 'sequencial', 'municipio', 'uf', 'modalidade', 'encerramentoPropostas', 'linkPncp'].map((k) => [k, String(dados.licitacao[k] ?? '').slice(0, 300)])))
    : null;
  const r = db.prepare('INSERT INTO orcamentos (usuario_id, titulo, licitacao, bdi, bdi_material, itens) VALUES (?, ?, ?, ?, ?, ?)')
    .run(usuario.id, titulo, lic, JSON.stringify(normalizarBdi(dados.bdi)), JSON.stringify({ ativo: false, ...normalizarBdi({ ...BDI_PADRAO, l: 5, ac: 3 }) }), JSON.stringify(normalizarItens(dados.itens)));
  return obter(usuario.id, Number(r.lastInsertRowid));
}

export function atualizar(usuarioId, id, dados) {
  const o = doUsuario(usuarioId, id);
  const bdiMat = dados.bdiMaterial ? { ativo: !!dados.bdiMaterial.ativo, ...normalizarBdi(dados.bdiMaterial) } : JSON.parse(o.bdi_material);
  let proposta = o.proposta;
  if (dados.proposta !== undefined) {
    const pr = dados.proposta;
    const metodo = pr?.metodo === 'bdi' ? 'bdi' : 'linear';
    proposta = pr && pr.modo === 'desconto' && num(pr.desconto) >= 0 && num(pr.desconto) < 100 && String(pr.desconto ?? '') !== ''
      ? JSON.stringify({ modo: 'desconto', desconto: num(pr.desconto), metodo })
      : pr && num(pr.valorFinal) > 0 ? JSON.stringify({ modo: 'valor', valorFinal: num(pr.valorFinal), metodo }) : null;
  }
  const edital = dados.edital === undefined ? o.edital : dados.edital ? JSON.stringify({ info: dados.edital.info || {}, exigencias: (dados.edital.exigencias || []).slice(0, 30), arquivo: String(dados.edital.arquivo || '').slice(0, 200), paginas: Number(dados.edital.paginas) || null }).slice(0, 50000) : null;
  db.prepare(`UPDATE orcamentos SET titulo = ?, bdi = ?, bdi_material = ?, itens = ?, proposta = ?, edital = ?, atualizado_em = datetime('now') WHERE id = ?`).run(
    String(dados.titulo ?? o.titulo).trim().slice(0, 200) || o.titulo,
    dados.bdi ? JSON.stringify(normalizarBdi(dados.bdi)) : o.bdi,
    JSON.stringify(bdiMat),
    dados.itens ? JSON.stringify(normalizarItens(dados.itens)) : o.itens,
    proposta, edital, o.id);
  return obter(usuarioId, o.id);
}

/** Preenche o custo dos itens pelos códigos SINAPI de uma base (UF, mês, regime) */
export function aplicarSinapi(usuarioId, id, { uf, referencia, regime, soVazios = true }) {
  const o = publico(doUsuario(usuarioId, id));
  const precos = sinapi.precosPorCodigo(o.itens.map((i) => i.codigo), { uf, referencia, regime });
  let preenchidos = 0;
  const naoEncontrados = [];
  for (const it of o.itens) {
    const cod = sinapi.codigoNorm(it.codigo);
    if (!cod) continue;
    if (it.fonte && !/sinapi/i.test(it.fonte)) continue; // itens de outras fontes (SICRO, próprias…) não são mexidos
    const p = precos.get(cod);
    if (!p) { naoEncontrados.push(it.codigo); continue; }
    if (soVazios && Number(it.custo) > 0) continue;
    it.custo = p.preco; it.fonte = 'SINAPI';
    if (!it.unidade) it.unidade = p.unidade;
    if (!it.descricao) it.descricao = p.descricao;
    preenchidos++;
  }
  db.prepare("UPDATE orcamentos SET itens = ?, atualizado_em = datetime('now') WHERE id = ?").run(JSON.stringify(normalizarItens(o.itens)), o.id);
  return { preenchidos, naoEncontrados: naoEncontrados.slice(0, 100), base: { uf, referencia, regime }, orcamento: obter(usuarioId, o.id) };
}

/**
 * Readequa os anexos ao resultado: composições (mesmos coeficientes, preços dos insumos ajustados para fechar
 * no novo custo do item) e cronograma (mesmos percentuais por mês, sobre os novos totais de cada etapa).
 */
export function readequarAnexos(orc, prop) {
  const anexos = orc.anexos || {};
  const r2 = (v) => Math.round(v * 100) / 100;
  const somaCustoOrig = prop.itens.reduce((t, i) => t + (Number(i.custo) || 0) * (Number(i.quantidade) || 0), 0);
  const somaCustoNovo = prop.itens.reduce((t, i) => t + (Number(i.custoReadequado) || 0) * (Number(i.quantidade) || 0), 0);
  const fatorGeral = somaCustoOrig ? somaCustoNovo / somaCustoOrig : prop.total / (calcular(orc).totais.preco || prop.total);

  const composicoes = (anexos.composicoes || []).map((c) => {
    // ligação: item do orçamento com fonte "composição", mesmo código e mesmo custo (a numeração se repete por disciplina)
    const item = prop.itens.find((i) => /compos|cpu|comp\b/i.test(i.fonte || '') && String(i.codigo).trim() === String(c.codigo).trim() && Math.abs((Number(i.custo) || 0) - c.total) < 0.06);
    const novoTotal = item?.custoReadequado != null ? item.custoReadequado : r2(c.total * fatorGeral);
    const f = c.total ? novoTotal / c.total : 1;
    const insumos = c.insumos.map((x) => { const preco = r2(x.preco * f); return { ...x, precoReadequado: preco, totalReadequado: r2(x.coef * preco) }; });
    // centavos: a diferença vai para o insumo de maior valor (o preço dele é recalculado com 4 casas)
    const dif = r2(novoTotal - insumos.reduce((t, x) => t + x.totalReadequado, 0));
    if (Math.abs(dif) >= 0.01 && insumos.length) {
      const k = insumos.reduce((m, x, i) => (x.totalReadequado > insumos[m].totalReadequado ? i : m), 0);
      insumos[k].totalReadequado = r2(insumos[k].totalReadequado + dif);
      insumos[k].precoReadequado = insumos[k].coef ? Math.round((insumos[k].totalReadequado / insumos[k].coef) * 10000) / 10000 : insumos[k].precoReadequado;
    }
    return { ...c, item: item?.numero || null, vinculada: !!item, totalReadequado: novoTotal, insumos };
  });

  let cronograma = null;
  if (anexos.cronograma?.etapas?.length) {
    const cr = anexos.cronograma;
    const etapas = cr.etapas.map((e) => {
      const doItem = prop.itens.filter((i) => String(i.numero || '').split('.')[0] === String(e.item));
      const valor = doItem.length ? r2(doItem.reduce((t, i) => t + i.totalReadequado, 0)) : r2((e.valor || 0) * (prop.total / (calcular(orc).totais.preco || prop.total)));
      let pcts = e.meses.map(Number);
      if (!pcts.reduce((t, v) => t + v, 0)) pcts = pcts.map((v, i) => (i === pcts.length - 1 ? 100 : 0)); // sem distribuição: último mês
      const meses = pcts.map((p) => r2((valor * p) / 100));
      const ult = pcts.map((p, i) => (p ? i : -1)).filter((i) => i >= 0).pop();
      if (ult != null) meses[ult] = r2(meses[ult] + valor - meses.reduce((t, v) => t + v, 0)); // centavos no último mês com valor
      return { item: e.item, descricao: e.descricao, valorOriginal: e.valor, valor, percentuais: pcts, meses };
    });
    const totalMeses = Array.from({ length: cr.meses }, (_, m) => r2(etapas.reduce((t, e) => t + (e.meses[m] || 0), 0)));
    cronograma = { meses: cr.meses, etapas, totalMeses, total: r2(etapas.reduce((t, e) => t + e.valor, 0)) };
  }
  return { composicoes, cronograma, bdi: anexos.bdiEdital || orc.bdi, bdiValor: calcular(orc).bdi };
}

/** Grava o que foi lido do pacote do edital: itens (se encontrados) e resumo do edital */
export function aplicarPacote(usuarioId, id, r) {
  const o = publico(doUsuario(usuarioId, id));
  const itens = r.itens.length ? normalizarItens(r.itens) : o.itens;
  // anexos: BDI do edital, composições e cronograma (junta com o que já havia)
  const ant = o.anexos || {};
  const anexos = {
    bdiEdital: r.anexos?.bdi || ant.bdiEdital || null,
    composicoes: r.anexos?.composicoes?.length ? r.anexos.composicoes : ant.composicoes || [],
    cronograma: r.anexos?.cronograma || ant.cronograma || null,
    avisos: [...new Set([...(r.itens.length ? [] : ant.avisos || []), ...(r.anexos?.avisos || [])])],
    custosDoEdital: r.itens.length ? r.itens.some((i) => Number(i.custo) > 0) : !!ant.custosDoEdital,
  };
  const bdi = anexos.bdiEdital ? normalizarBdi(anexos.bdiEdital) : o.bdi;
  const atual = o.edital || { info: {}, exigencias: [] };
  // junta com o que já havia (vários arquivos enviados em sequência)
  const info = Object.keys(r.edital.info).length >= Object.keys(atual.info || {}).length ? { ...atual.info, ...r.edital.info } : { ...r.edital.info, ...atual.info };
  const exig = new Map((atual.exigencias || []).map((e) => [e.tipo, e])); for (const e of r.edital.exigencias) if (!exig.has(e.tipo)) exig.set(e.tipo, e);
  const edital = { info, exigencias: [...exig.values()].slice(0, 30), arquivo: r.edital.arquivo || atual.arquivo || '', paginas: r.edital.paginas || atual.paginas || null, origemItens: r.origemItens || atual.origemItens || null };
  let titulo = o.titulo;
  if (/^novo orçamento$/i.test(titulo) && (info.numero || info.orgao)) titulo = [info.modalidade, info.numero && `nº ${info.numero}`, info.orgao && `— ${info.orgao}`].filter(Boolean).join(' ').slice(0, 200);
  db.prepare("UPDATE orcamentos SET titulo = ?, itens = ?, edital = ?, anexos = ?, bdi = ?, atualizado_em = datetime('now') WHERE id = ?")
    .run(titulo, JSON.stringify(itens), JSON.stringify(edital).slice(0, 60000), JSON.stringify(anexos), JSON.stringify(bdi), o.id);
  return obter(usuarioId, o.id);
}

export async function pdfDe(usuarioId, id, tipo, empresa) {
  const o = publico(doUsuario(usuarioId, id));
  const calc = calcular(o);
  let prop = null;
  if (tipo === 'proposta') {
    const vf = valorFinalDe(o, o.proposta);
    if (!vf) { const e = new Error('Informe o desconto ou o valor final para gerar a proposta'); e.status = 400; throw e; }
    prop = { ...readequar(o, vf, o.proposta.metodo), modo: o.proposta.modo, desconto: o.proposta.desconto };
  }
  const anexos = prop ? readequarAnexos(o, prop) : null;
  const buf = await gerarPdf({ orc: o, calc, prop, empresa: empresa || {}, anexos });
  return { buf, nome: `${o.titulo.replace(/[^\w\- ]+/g, '_').slice(0, 60)}${prop ? ' - proposta readequada' : ' - planilha'}.pdf` };
}

export function remover(usuarioId, id) {
  db.prepare('DELETE FROM orcamentos WHERE id = ?').run(doUsuario(usuarioId, id).id);
}

export function excelDe(usuarioId, id, tipo) {
  const o = publico(doUsuario(usuarioId, id));
  if (tipo === 'proposta' && !valorFinalDe(o, o.proposta)) throw new Error('Informe o desconto ou o valor final para gerar a proposta readequada');
  return gerarExcel(o, tipo).then((buf) => ({ buf, nome: `${o.titulo.replace(/[^\w\- ]+/g, '_').slice(0, 60)}${tipo === 'proposta' ? ' - proposta readequada' : ''}.xlsx` }));
}
