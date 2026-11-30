// Orçamento de obras/serviços: BDI (fórmula do TCU), preço com BDI, teto do referencial,
// proposta readequada após o resultado (desconto + ajuste de centavos), leitura de planilha e Excel.
import ExcelJS from 'exceljs';
import { db } from './db.js';
import { PLANOS } from './auth.js';
import * as sinapi from './sinapi.js';
import { gerarPdf } from './pdfproposta.js';

// coluna nova (bancos criados antes desta versão)
try { db.exec('ALTER TABLE orcamentos ADD COLUMN edital TEXT'); } catch { /* já existe */ }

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
    const b = it.tipo === 'material' ? bdiMat : bdi;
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
  if (alvo < custoTotal) avisos.push(`O valor final está ${((1 - alvo / custoTotal) * 100).toFixed(2).replace('.', ',')}% abaixo do custo total: a proposta readequada dá prejuízo.`);

  let novos;
  if (metodo === 'bdi') {
    // BDI único que leva os preços ao valor final, mantendo os custos
    if (!custoTotal || base.totais.itensSemCusto) throw new Error('Para descontar só do BDI, preencha o custo de todos os itens (ou use o desconto linear)');
    const fatorBdi = alvo / custoTotal; // (1 + BDI')
    novos = base.itens.map((it) => arred2((Number(it.custo) || 0) * fatorBdi));
  } else {
    const fator = alvo / cent(base.totais.preco);
    novos = base.itens.map((it) => Math.floor(it.precoUnit * fator * 100) / 100); // arredonda para baixo; o ajuste devolve
  }
  // Teto: nenhum item acima do referencial do edital
  novos = novos.map((p, i) => { const ref = base.itens[i].referencia; return ref != null && ref !== '' && p > Number(ref) ? Number(ref) : p; });

  const qtd = base.itens.map((it) => Number(it.quantidade) || 0);
  const totalDe = (precos) => precos.reduce((s, p, i) => s + Math.round(cent(p) * qtd[i]), 0);

  // Ajuste de centavos (sempre recalculando o total real de cada item):
  // 1) se passou do valor final, desce 1 centavo nos itens de menor quantidade até ficar ≤ alvo;
  // 2) depois sobe o máximo possível, dos itens de maior quantidade para os de menor (como troco),
  //    sem passar do valor final nem do teto. Sobra no fim < menor variação possível.
  const totalItem = (i, c) => Math.round(c * qtd[i]);
  const teto = (i) => { const ref = base.itens[i].referencia; return ref != null && ref !== '' ? cent(ref) : Infinity; };
  const ativos = qtd.map((q, i) => i).filter((i) => qtd[i] > 0);
  const asc = [...ativos].sort((a, b) => qtd[a] - qtd[b]);
  const desc = [...asc].reverse();
  let c = novos.map(cent);
  let diff = alvo - c.reduce((s, v, i) => s + totalItem(i, v), 0);
  for (let guarda = 0; diff < 0 && guarda < 1e6; guarda++) {
    const i = asc.find((k) => c[k] > 1);
    if (i === undefined) break;
    diff += totalItem(i, c[i]) - totalItem(i, c[i] - 1); c[i] -= 1;
  }
  for (const i of desc) {
    if (diff <= 0) break;
    let k = Math.min(Math.floor(diff / qtd[i]) + 1, teto(i) - c[i]);
    while (k > 0 && totalItem(i, c[i] + k) - totalItem(i, c[i]) > diff) k--;
    if (k > 0) { diff -= totalItem(i, c[i] + k) - totalItem(i, c[i]); c[i] += k; }
  }
  // 3) Busca fina: combina ±centavos nos 3 itens de menor quantidade para zerar a sobra
  //    (ex.: itens com quantidade 6 e 18,5 juntos conseguem fechar qualquer centavo).
  if (diff > 0) {
    const peq = asc.slice(0, 3);
    const R = 30;
    let melhor = { resto: diff, d: peq.map(() => 0) };
    const tentar = (k, acum, ds) => {
      if (k === peq.length) {
        const resto = diff - acum;
        if (resto >= 0 && resto < melhor.resto) melhor = { resto, d: [...ds] };
        return;
      }
      const i = peq[k];
      for (let d = -R; d <= R; d++) {
        const novo = c[i] + d;
        if (novo < 1 || novo > teto(i)) continue;
        ds.push(d); tentar(k + 1, acum + totalItem(i, novo) - totalItem(i, c[i]), ds); ds.pop();
        if (melhor.resto === 0) return;
      }
    };
    tentar(0, 0, []);
    peq.forEach((i, k) => { c[i] += melhor.d[k]; });
    diff = melhor.resto;
  }
  novos = c.map(real);

  const itens = base.itens.map((it, i) => ({
    ...it, precoReadequado: novos[i], totalReadequado: real(Math.round(cent(novos[i]) * qtd[i])),
    abaixoCusto: novos[i] < (Number(it.custo) || 0),
    descontoItem: it.precoUnit ? (1 - novos[i] / it.precoUnit) * 100 : null,
  }));
  const total = real(totalDe(novos));
  diff = alvo - totalDe(novos);
  if (diff > 0) avisos.push(`Sobra de ${real(diff).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} que não pôde ser distribuída sem passar do valor final ou do teto (quantidades fracionadas ou itens no teto).`);
  const abaixo = itens.filter((i) => i.abaixoCusto).length;
  if (abaixo) avisos.push(`${abaixo} item(ns) ficaram com preço abaixo do custo.`);
  return {
    metodo, valorFinal: real(alvo), total, diferenca: real(alvo) - total, itens, avisos,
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
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Radar Licitações';
  const moeda = '"R$" #,##0.00';
  const ws = wb.addWorksheet(prop ? 'Proposta readequada' : 'Orçamento', { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.addRow([orc.titulo]).font = { bold: true, size: 14 };
  ws.addRow([prop
    ? `Proposta readequada ao valor final de ${prop.valorFinal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} (${prop.metodo === 'bdi' ? 'desconto sobre o BDI' : 'desconto linear'})`
    : `BDI: ${r.bdi.toFixed(2).replace('.', ',')}%${orc.bdiMaterial?.ativo ? ` · BDI materiais: ${r.bdiMaterial.toFixed(2).replace('.', ',')}%` : ''}`]);
  ws.addRow([]);
  const cols = prop
    ? ['Item', 'Código', 'Fonte', 'Descrição', 'Unid.', 'Qtd', 'Preço unit. (R$)', 'Total (R$)', 'Referência unit. (R$)']
    : ['Item', 'Código', 'Fonte', 'Descrição', 'Unid.', 'Qtd', 'Custo unit. (R$)', 'BDI %', 'Preço unit. c/ BDI (R$)', 'Total (R$)', 'Referência unit. (R$)', 'Desconto s/ ref.', 'ABC'];
  const h = ws.addRow(cols);
  h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }; c.alignment = { vertical: 'middle', wrapText: true }; });
  const itens = prop ? prop.itens : r.itens;
  itens.forEach((it, i) => {
    const linha = prop
      ? [i + 1, it.codigo, it.fonte, it.descricao, it.unidade, Number(it.quantidade), it.precoReadequado, it.totalReadequado, it.referencia ?? null]
      : [i + 1, it.codigo, it.fonte, it.descricao, it.unidade, Number(it.quantidade), Number(it.custo) || 0, it.bdiAplicado / 100, it.precoUnit, it.total, it.referencia ?? null, it.descontoRef != null ? it.descontoRef / 100 : null, it.abc];
    const row = ws.addRow(linha);
    if (!prop && it.acimaTeto) row.getCell(9).font = { color: { argb: 'FFC2410C' }, bold: true };
  });
  const tot = prop
    ? ['', '', '', 'TOTAL', '', '', '', prop.total, '']
    : ['', '', '', 'TOTAL', '', '', '', '', '', r.totais.preco, '', r.totais.descontoGlobal != null ? r.totais.descontoGlobal / 100 : null, ''];
  ws.addRow(tot).font = { bold: true };
  const larguras = prop ? [6, 12, 10, 60, 8, 10, 16, 18, 18] : [6, 12, 10, 60, 8, 10, 16, 8, 18, 18, 18, 12, 6];
  larguras.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.getColumn(4).alignment = { wrapText: true, vertical: 'top' };
  const fmt = prop ? { 7: moeda, 8: moeda, 9: moeda } : { 7: moeda, 8: '0.00%', 9: moeda, 10: moeda, 11: moeda, 12: '0.00%' };
  for (const [c, f] of Object.entries(fmt)) ws.getColumn(Number(c)).numFmt = f;

  // Composição do BDI
  const wb2 = wb.addWorksheet('BDI');
  wb2.addRow(['Composição do BDI (fórmula do TCU)']).font = { bold: true, size: 13 };
  wb2.addRow(['BDI = ((1 + AC + S + R + G) × (1 + DF) × (1 + L)) / (1 − I) − 1']);
  wb2.addRow([]);
  const nomes = { ac: 'Administração central (AC)', s: 'Seguro (S)', r: 'Risco (R)', g: 'Garantia (G)', df: 'Despesas financeiras (DF)', l: 'Lucro (L)', pis: 'PIS', cofins: 'COFINS', iss: 'ISS', cprb: 'CPRB' };
  for (const [k, n] of Object.entries(nomes)) { const row = wb2.addRow([n, (Number(orc.bdi?.[k]) || 0) / 100]); row.getCell(2).numFmt = '0.00%'; }
  const fim = wb2.addRow(['BDI', r.bdi / 100]); fim.font = { bold: true }; fim.getCell(2).numFmt = '0.00%';
  wb2.getColumn(1).width = 34; wb2.getColumn(2).width = 12;
  return wb.xlsx.writeBuffer();
}

/* ---------------- Armazenamento ---------------- */
const BDI_PADRAO = { ac: 4.0, s: 0.4, r: 1.27, g: 0.4, df: 1.23, l: 7.4, pis: 0.65, cofins: 3.0, iss: 2.5, cprb: 0 };

const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
function normalizarBdi(b = {}) { return Object.fromEntries(Object.keys(BDI_PADRAO).map((k) => [k, Math.min(Math.max(num(b[k] ?? BDI_PADRAO[k]), 0), 99)])); }
function normalizarItens(itens) {
  if (!Array.isArray(itens)) return [];
  return itens.slice(0, 3000).map((i) => ({
    codigo: String(i.codigo ?? '').slice(0, 40), fonte: String(i.fonte ?? '').slice(0, 30),
    descricao: String(i.descricao ?? '').slice(0, 800), unidade: String(i.unidade ?? '').slice(0, 20),
    quantidade: Math.max(num(i.quantidade), 0), custo: Math.max(num(i.custo), 0),
    referencia: i.referencia === '' || i.referencia == null ? null : Math.max(num(i.referencia), 0),
    tipo: i.tipo === 'material' ? 'material' : 'servico',
  }));
}

const publico = (o) => ({ id: o.id, titulo: o.titulo, licitacao: o.licitacao ? JSON.parse(o.licitacao) : null,
  bdi: JSON.parse(o.bdi), bdiMaterial: JSON.parse(o.bdi_material), itens: JSON.parse(o.itens),
  proposta: o.proposta ? JSON.parse(o.proposta) : null, edital: o.edital ? JSON.parse(o.edital) : null, criadoEm: o.criado_em, atualizadoEm: o.atualizado_em });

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

/** Grava o que foi lido do pacote do edital: itens (se encontrados) e resumo do edital */
export function aplicarPacote(usuarioId, id, r) {
  const o = publico(doUsuario(usuarioId, id));
  const itens = r.itens.length ? normalizarItens(r.itens) : o.itens;
  const atual = o.edital || { info: {}, exigencias: [] };
  // junta com o que já havia (vários arquivos enviados em sequência)
  const info = Object.keys(r.edital.info).length >= Object.keys(atual.info || {}).length ? { ...atual.info, ...r.edital.info } : { ...r.edital.info, ...atual.info };
  const exig = new Map((atual.exigencias || []).map((e) => [e.tipo, e])); for (const e of r.edital.exigencias) if (!exig.has(e.tipo)) exig.set(e.tipo, e);
  const edital = { info, exigencias: [...exig.values()].slice(0, 30), arquivo: r.edital.arquivo || atual.arquivo || '', paginas: r.edital.paginas || atual.paginas || null, origemItens: r.origemItens || atual.origemItens || null };
  let titulo = o.titulo;
  if (/^novo orçamento$/i.test(titulo) && (info.numero || info.orgao)) titulo = [info.modalidade, info.numero && `nº ${info.numero}`, info.orgao && `— ${info.orgao}`].filter(Boolean).join(' ').slice(0, 200);
  db.prepare("UPDATE orcamentos SET titulo = ?, itens = ?, edital = ?, atualizado_em = datetime('now') WHERE id = ?").run(titulo, JSON.stringify(itens), JSON.stringify(edital).slice(0, 60000), o.id);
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
  const buf = await gerarPdf({ orc: o, calc, prop, empresa: empresa || {} });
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
