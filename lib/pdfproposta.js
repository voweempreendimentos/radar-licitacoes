// PDF da proposta readequada (e da planilha orçamentária), gerado no servidor.
import PDFDocument from 'pdfkit';

const fmtR = (n) => (n == null ? '' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtQ = (n) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/* ---------- Valor por extenso (reais e centavos) ---------- */
const UN = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZ = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CEN = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
function ate999(n) {
  if (n === 0) return '';
  if (n === 100) return 'cem';
  const c = Math.floor(n / 100), r = n % 100, partes = [];
  if (c) partes.push(CEN[c]);
  if (r) partes.push(r < 20 ? UN[r] : DEZ[Math.floor(r / 10)] + (r % 10 ? ` e ${UN[r % 10]}` : ''));
  return partes.join(' e ');
}
function inteiroPorExtenso(n) {
  if (n === 0) return 'zero';
  const nomes = [['', ''], ['mil', 'mil'], ['milhão', 'milhões'], ['bilhão', 'bilhões']];
  const blocos = [];
  let resto = n;
  while (resto > 0) { blocos.push(resto % 1000); resto = Math.floor(resto / 1000); }
  const partes = [];
  for (let i = blocos.length - 1; i >= 0; i--) {
    const b = blocos[i];
    if (!b) continue;
    const txt = i === 0 ? ate999(b) : i === 1 ? (b === 1 ? 'mil' : `${ate999(b)} mil`) : `${ate999(b)} ${b === 1 ? nomes[i][0] : nomes[i][1]}`;
    partes.push({ txt, b, i });
  }
  // "e" antes do último grupo quando ele é menor que 100 ou centena redonda (mil e duzentos; dois mil e cinquenta)
  return partes.map((p, k) => (k === 0 ? p.txt : (k === partes.length - 1 && (p.b < 100 || p.b % 100 === 0) ? ' e ' : ' ') + p.txt)).join('');
}
export function porExtenso(valor) {
  const centavos = Math.round(Number(valor) * 100);
  const reais = Math.floor(centavos / 100), cent = centavos % 100;
  const r = reais ? `${inteiroPorExtenso(reais)}${reais >= 1000000 && reais % 1000000 === 0 ? ' de' : ''} ${reais === 1 ? 'real' : 'reais'}` : '';
  const c = cent ? `${inteiroPorExtenso(cent)} ${cent === 1 ? 'centavo' : 'centavos'}` : '';
  return [r, c].filter(Boolean).join(' e ') || 'zero reais';
}

/* ---------- Tabela com quebra de página ---------- */
export function tabela(doc, colunas, linhas) {
  const x0 = doc.page.margins.left;
  const largura = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const soma = colunas.reduce((s, c) => s + c.w, 0);
  const ws = colunas.map((c) => (c.w / soma) * largura);
  const cab = () => {
    const y = doc.y, h = 18;
    doc.save().rect(x0, y, largura, h).fill('#0f766e').restore();
    let x = x0;
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#ffffff');
    colunas.forEach((c, i) => { doc.text(c.t, x + 3, y + 5, { width: ws[i] - 6, align: c.a || 'left', lineBreak: false }); x += ws[i]; });
    doc.fillColor('#111111');
    doc.y = y + h;
  };
  cab();
  linhas.forEach((l, k) => {
    doc.font(l.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
    const h = Math.max(...colunas.map((c, i) => doc.heightOfString(String(l.v[i] ?? ''), { width: ws[i] - 6 }))) + 6;
    if (doc.y + h > doc.page.height - doc.page.margins.bottom - 10) { doc.addPage(); cab(); doc.font(l.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5); }
    const y = doc.y;
    if (l.negrito) doc.save().rect(x0, y, largura, h).fill('#e6f4f1').restore();
    else if (k % 2 === 1) doc.save().rect(x0, y, largura, h).fill('#f3f6f8').restore();
    let x = x0;
    colunas.forEach((c, i) => { doc.fillColor('#111111').text(String(l.v[i] ?? ''), x + 3, y + 3, { width: ws[i] - 6, align: c.a || 'left' }); x += ws[i]; });
    doc.moveTo(x0, y + h).lineTo(x0 + largura, y + h).lineWidth(0.3).strokeColor('#d0d7de').stroke();
    doc.y = y + h;
  });
  doc.x = x0;
}

const fmtP = (n) => `${Number(n).toFixed(2).replace('.', ',')}%`;

export function assinatura(doc, empresa) {
  const x0 = doc.page.margins.left;
  const hoje = new Date(Date.now() - 3 * 3600_000);
  const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  if (doc.y > doc.page.height - 120) doc.addPage();
  doc.moveDown(1).font('Helvetica').fontSize(8.5).fillColor('#111111')
    .text(`${empresa.cidade || '______________________'}, ${hoje.getUTCDate()} de ${meses[hoje.getUTCMonth()]} de ${hoje.getUTCFullYear()}.`, x0);
  doc.moveDown(2.5);
  const yAss = doc.y, larg = 260;
  doc.moveTo(x0, yAss).lineTo(x0 + larg, yAss).lineWidth(0.6).strokeColor('#333333').stroke();
  doc.text(empresa.representante || 'Representante legal', x0, yAss + 4, { width: larg, align: 'center' });
  if (empresa.razao) doc.text(empresa.razao, x0, doc.y, { width: larg, align: 'center' });
  if (empresa.cnpj) doc.text(`CNPJ ${empresa.cnpj}`, x0, doc.y, { width: larg, align: 'center' });
}

export function cabecalho(doc, { orc, empresa, titulo }) {
  const lic = orc.licitacao || {};
  const ed = orc.edital?.info || {};
  const largura = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  if (empresa.razao) {
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#111111').text(empresa.razao.toUpperCase());
    doc.font('Helvetica').fontSize(8).fillColor('#333333').text([empresa.cnpj && `CNPJ: ${empresa.cnpj}`, empresa.endereco, empresa.cidade, empresa.telefone && `Tel.: ${empresa.telefone}`, empresa.email].filter(Boolean).join(' · '));
    doc.fillColor('#111111').moveDown(0.5);
  }
  doc.font('Helvetica-Bold').fontSize(12.5).text(titulo, { align: 'center' });
  doc.moveDown(0.3).font('Helvetica').fontSize(8.5);
  const orgao = ed.orgao || lic.orgao;
  const modalidade = [ed.modalidade || lic.modalidade, ed.numero && `nº ${ed.numero}`].filter(Boolean).join(' ');
  if (orgao) doc.text(`Ao(À) ${orgao}${lic.municipio ? ` — ${lic.municipio}/${lic.uf}` : ''}`);
  if (modalidade) doc.text(`Referente: ${modalidade}`);
  doc.text(ed.objeto ? `Objeto: ${ed.objeto}` : `Referência: ${orc.titulo}`, { width: largura });
  doc.moveDown(0.5);
}

/**
 * Gera o PDF. prop = resultado de readequar() (proposta readequada) ou null (planilha orçamentária).
 * anexos = resultado de readequarAnexos() (composições, cronograma, BDI) — opcional.
 * empresa = dados do proponente cadastrados em "Minha conta".
 */
export function gerarPdf({ orc, calc, prop, empresa = {}, anexos = null }) {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 36, bottom: 40, left: 36, right: 36 }, info: { Title: orc.titulo, Creator: 'Radar Licitações' }, bufferPages: true });
  const partes = [];
  doc.on('data', (c) => partes.push(c));
  const fim = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))));
  const largura = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const nomesEtapa = Object.fromEntries((anexos?.cronograma?.etapas || orc.anexos?.cronograma?.etapas || []).map((e) => [String(e.item), e.descricao]));

  // 1) Planilha (proposta readequada ou orçamento)
  cabecalho(doc, { orc, empresa, titulo: prop ? 'PROPOSTA DE PREÇOS READEQUADA — PLANILHA ORÇAMENTÁRIA' : 'PLANILHA ORÇAMENTÁRIA' });
  const itens = prop ? prop.itens : calc.itens;
  const temCusto = itens.some((i) => (prop ? i.custoReadequado : Number(i.custo)) > 0);
  const linhas = [];
  let etapaAtual = null, subtotal = 0;
  const fecharEtapa = () => { if (etapaAtual != null) linhas.push({ negrito: true, v: ['', '', '', `SUBTOTAL ${etapaAtual}${nomesEtapa[etapaAtual] ? ` — ${nomesEtapa[etapaAtual]}` : ''}`, '', '', '', '', '', fmtR(subtotal)] }); };
  itens.forEach((i, k) => {
    const etapa = String(i.numero || '').split('.')[0] || null;
    if (etapa && etapa !== etapaAtual && nomesEtapa[etapa]) { fecharEtapa(); etapaAtual = etapa; subtotal = 0; linhas.push({ negrito: true, v: [etapa, '', '', nomesEtapa[etapa], '', '', '', '', '', ''] }); }
    const total = prop ? i.totalReadequado : i.total;
    subtotal += total;
    linhas.push({ v: [i.numero || k + 1, i.fonte || '', i.codigo || '', i.descricao, i.unidade, fmtQ(i.quantidade),
      temCusto ? fmtR(prop ? i.custoReadequado : Number(i.custo) || null) : '—', i.bdiAplicado != null ? fmtP(i.bdiAplicado) : '—',
      fmtR(prop ? i.precoReadequado : i.precoUnit), fmtR(total)] });
  });
  if (etapaAtual != null) fecharEtapa();
  const total = prop ? prop.total : calc.totais.preco;
  linhas.push({ negrito: true, v: ['', '', '', prop ? 'VALOR GLOBAL DA PROPOSTA' : 'VALOR GLOBAL', '', '', '', '', '', fmtR(total)] });
  tabela(doc, [
    { t: 'Item', w: 5 }, { t: 'Fonte', w: 6 }, { t: 'Código', w: 7 }, { t: 'Descrição', w: 38 }, { t: 'Und', w: 4 }, { t: 'Qtd', w: 6, a: 'right' },
    { t: 'Custo unit. s/ BDI', w: 8, a: 'right' }, { t: 'BDI', w: 5, a: 'right' }, { t: 'Preço unit. c/ BDI', w: 8, a: 'right' }, { t: 'Total (R$)', w: 9, a: 'right' },
  ], linhas);
  doc.moveDown(0.8).font('Helvetica-Bold').fontSize(9).text(`Valor global: R$ ${fmtR(total)} (${porExtenso(total)}).`, { width: largura });
  doc.font('Helvetica').fontSize(8.5);
  if (prop) {
    if (prop.modo === 'desconto') doc.text(`Desconto de ${String(prop.desconto).replace('.', ',')}% sobre o valor estimado, aplicado de forma linear em todos os itens.`);
    else doc.text(`Desconto global de ${prop.descontoGlobal.toFixed(2).replace('.', ',')}% sobre o valor orçado${prop.viaCusto ? ', aplicado sobre o custo de cada item e mantido o BDI' : ''}.`);
    doc.text(`Validade da proposta: ${empresa.validade || 60} dias.`);
    if (empresa.banco) doc.text(`Dados bancários: ${empresa.banco}.`);
  } else doc.text(`BDI: ${fmtP(calc.bdi)}.`);
  assinatura(doc, empresa);

  // 2) Composição do BDI
  const b = anexos?.bdi || orc.anexos?.bdiEdital;
  if (prop && b) {
    doc.addPage();
    cabecalho(doc, { orc, empresa, titulo: 'COMPOSIÇÃO DO BDI' });
    const nomes = [['ac', 'Administração Central (AC)'], ['s', b.g ? 'Seguro (S)' : 'Seguro e Garantia (S+G)'], ['g', 'Garantia (G)'], ['r', 'Risco (R)'], ['df', 'Despesas Financeiras (DF)'], ['l', 'Lucro (L)'],
      ['pis', 'PIS'], ['cofins', 'COFINS'], ['iss', 'ISS'], ['cprb', 'CPRB (desoneração)']].filter(([k]) => k !== 'g' || b.g);
    tabela(doc, [{ t: 'Parcela', w: 60 }, { t: 'Percentual', w: 20, a: 'right' }], [
      ...nomes.map(([k, n]) => ({ v: [n, fmtP(Number(b[k]) || 0)] })),
      { negrito: true, v: ['BDI ADOTADO', fmtP(anexos?.bdiValor ?? calc.bdi)] },
    ]);
    doc.moveDown(0.6).font('Helvetica').fontSize(8).text('Fórmula (Acórdão TCU 2.622/2013): BDI = ((1 + AC + S + R + G) × (1 + DF) × (1 + L)) ÷ (1 - (PIS + COFINS + ISS + CPRB))  - 1. ' +
      `O BDI ${prop.metodo === 'bdi' ? `foi reduzido para ${fmtP(prop.bdiResultante)} na readequação` : 'foi mantido na readequação; o desconto foi aplicado sobre os custos'}.`, { width: largura });
    assinatura(doc, empresa);
  }

  // 3) Composições de custo unitário readequadas
  if (prop && anexos?.composicoes?.length) {
    doc.addPage();
    cabecalho(doc, { orc, empresa, titulo: 'COMPOSIÇÕES DE CUSTO UNITÁRIO — READEQUADAS' });
    const linhasC = [];
    for (const c of anexos.composicoes) {
      linhasC.push({ negrito: true, v: [`COMPOSIÇÃO ${c.codigo}`, '', `${c.descricao}${c.item ? `  (item ${c.item} da planilha)` : ''}`, c.unidade, '', '', fmtR(c.totalReadequado)] });
      for (const x of c.insumos) linhasC.push({ v: [x.fonte, x.codigo, x.descricao, x.unidade, fmtQ(x.coef), fmtR(x.precoReadequado), fmtR(x.totalReadequado)] });
    }
    tabela(doc, [{ t: 'Fonte', w: 9 }, { t: 'Código', w: 7 }, { t: 'Descrição', w: 50 }, { t: 'Und', w: 5 }, { t: 'Coeficiente', w: 8, a: 'right' }, { t: 'Preço unit. s/ BDI', w: 9, a: 'right' }, { t: 'Total s/ BDI', w: 9, a: 'right' }], linhasC);
    const naoVinc = anexos.composicoes.filter((c) => !c.vinculada).length;
    doc.moveDown(0.5).font('Helvetica').fontSize(8).text(`Coeficientes mantidos; preços dos insumos ajustados para que cada composição feche no custo unitário readequado do item correspondente (diferença de centavos no insumo de maior valor).${naoVinc ? ` ${naoVinc} composição(ões) sem item correspondente na planilha foram ajustadas pelo fator médio da proposta.` : ''}`, { width: largura });
    assinatura(doc, empresa);
  }

  // 4) Cronograma físico-financeiro readequado
  const cr = anexos?.cronograma;
  if (prop && cr) {
    doc.addPage();
    cabecalho(doc, { orc, empresa, titulo: 'CRONOGRAMA FÍSICO-FINANCEIRO — READEQUADO' });
    const colsMes = Array.from({ length: cr.meses }, (_, m) => ({ t: `Mês ${String(m + 1).padStart(2, '0')}`, w: 10, a: 'right' }));
    const acum = []; let soma = 0; cr.totalMeses.forEach((v) => { soma += v; acum.push(soma); });
    tabela(doc, [{ t: 'Item', w: 4 }, { t: 'Etapa', w: 26 }, { t: 'Valor (R$)', w: 11, a: 'right' }, ...colsMes], [
      ...cr.etapas.map((e) => ({ v: [e.item, e.descricao, fmtR(e.valor), ...e.meses.map((v, m) => (e.percentuais[m] ? `${fmtR(v)}\n${String(e.percentuais[m]).replace('.', ',')}%` : '—'))] })),
      { negrito: true, v: ['', 'TOTAL NO MÊS', fmtR(cr.total), ...cr.totalMeses.map((v) => fmtR(v))] },
      { negrito: true, v: ['', 'ACUMULADO', '', ...acum.map((v) => `${fmtR(v)}\n${((v / cr.total) * 100).toFixed(1).replace('.', ',')}%`)] },
    ]);
    assinatura(doc, empresa);
  }

  // numeração das páginas
  const n = doc.bufferedPageRange().count;
  for (let p = 0; p < n; p++) {
    doc.switchToPage(p);
    const mb = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // escrever no rodapé sem abrir página nova
    doc.font('Helvetica').fontSize(7).fillColor('#777777').text(`Página ${p + 1} de ${n}`, doc.page.margins.left, doc.page.height - 28, { width: largura, align: 'right', lineBreak: false });
    doc.page.margins.bottom = mb;
  }
  doc.end();
  return fim;
}
