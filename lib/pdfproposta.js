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
function tabela(doc, colunas, linhas) {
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

/**
 * Gera o PDF. prop = resultado de readequar() (proposta readequada) ou null (planilha orçamentária).
 * empresa = dados do proponente cadastrados em "Minha conta".
 */
export function gerarPdf({ orc, calc, prop, empresa = {} }) {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 36, bottom: 40, left: 36, right: 36 }, info: { Title: orc.titulo, Creator: 'Radar Licitações' } });
  const partes = [];
  doc.on('data', (c) => partes.push(c));
  const fim = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))));
  const lic = orc.licitacao || {};
  const ed = orc.edital?.info || {};
  const x0 = doc.page.margins.left;
  const largura = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  if (empresa.razao) {
    doc.font('Helvetica-Bold').fontSize(10).text(empresa.razao.toUpperCase());
    doc.font('Helvetica').fontSize(8).fillColor('#333333').text([empresa.cnpj && `CNPJ: ${empresa.cnpj}`, empresa.endereco, empresa.cidade, empresa.telefone && `Tel.: ${empresa.telefone}`, empresa.email].filter(Boolean).join(' · '));
    doc.fillColor('#111111').moveDown(0.6);
  }
  doc.font('Helvetica-Bold').fontSize(13).text(prop ? 'PROPOSTA DE PREÇOS READEQUADA' : 'PLANILHA ORÇAMENTÁRIA', { align: 'center' });
  doc.moveDown(0.4).font('Helvetica').fontSize(8.5);
  const orgao = ed.orgao || lic.orgao;
  const modalidade = [ed.modalidade || lic.modalidade, ed.numero && `nº ${ed.numero}`].filter(Boolean).join(' ');
  if (orgao) doc.text(`Ao(À) ${orgao}${lic.municipio ? ` — ${lic.municipio}/${lic.uf}` : ''}`);
  if (modalidade) doc.text(`Referente: ${modalidade}`);
  doc.text(ed.objeto ? `Objeto: ${ed.objeto}` : `Referência: ${orc.titulo}`, { width: largura });
  doc.moveDown(0.6);

  if (prop) {
    tabela(doc, [
      { t: 'Item', w: 4 }, { t: 'Código', w: 8 }, { t: 'Descrição', w: 45 }, { t: 'Unid.', w: 5 }, { t: 'Qtd', w: 7, a: 'right' },
      { t: 'Preço unit. (R$)', w: 10, a: 'right' }, { t: 'Preço total (R$)', w: 11, a: 'right' },
    ], [
      ...prop.itens.map((i, k) => ({ v: [k + 1, [i.codigo, i.fonte].filter(Boolean).join(' '), i.descricao, i.unidade, fmtQ(i.quantidade), fmtR(i.precoReadequado), fmtR(i.totalReadequado)] })),
      { negrito: true, v: ['', '', 'VALOR GLOBAL DA PROPOSTA', '', '', '', fmtR(prop.total)] },
    ]);
    doc.moveDown(0.8).font('Helvetica-Bold').fontSize(9).text(`Valor global: R$ ${fmtR(prop.total)} (${porExtenso(prop.total)}).`, { width: largura });
    doc.font('Helvetica').fontSize(8.5);
    if (prop.modo === 'desconto') doc.text(`Desconto de ${String(prop.desconto).replace('.', ',')}% sobre o valor estimado, aplicado de forma linear em todos os itens.`);
    else doc.text(`Desconto global de ${prop.descontoGlobal.toFixed(2).replace('.', ',')}% sobre o valor orçado.`);
    doc.text(`Validade da proposta: ${empresa.validade || 60} dias.`);
    if (empresa.banco) doc.text(`Dados bancários: ${empresa.banco}.`);
  } else {
    tabela(doc, [
      { t: 'Item', w: 4 }, { t: 'Código', w: 8 }, { t: 'Descrição', w: 39 }, { t: 'Unid.', w: 5 }, { t: 'Qtd', w: 7, a: 'right' },
      { t: 'Custo unit. (R$)', w: 9, a: 'right' }, { t: 'Preço c/ BDI (R$)', w: 9, a: 'right' }, { t: 'Total (R$)', w: 10, a: 'right' },
    ], [
      ...calc.itens.map((i, k) => ({ v: [k + 1, [i.codigo, i.fonte].filter(Boolean).join(' '), i.descricao, i.unidade, fmtQ(i.quantidade), i.semCusto ? '—' : fmtR(Number(i.custo) || 0), fmtR(i.precoUnit), fmtR(i.total)] })),
      { negrito: true, v: ['', '', 'VALOR GLOBAL', '', '', '', '', fmtR(calc.totais.preco)] },
    ]);
    doc.moveDown(0.8).font('Helvetica-Bold').fontSize(9).text(`Valor global: R$ ${fmtR(calc.totais.preco)} (${porExtenso(calc.totais.preco)}). BDI: ${String(calc.bdi).replace('.', ',')}%.`, { width: largura });
  }

  const hoje = new Date(Date.now() - 3 * 3600_000);
  const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  if (doc.y > doc.page.height - 130) doc.addPage();
  doc.moveDown(1.2).font('Helvetica').fontSize(8.5).text(`${empresa.cidade || '______________________'}, ${hoje.getUTCDate()} de ${meses[hoje.getUTCMonth()]} de ${hoje.getUTCFullYear()}.`, x0);
  doc.moveDown(3);
  const yAss = doc.y, larg = 260;
  doc.moveTo(x0, yAss).lineTo(x0 + larg, yAss).lineWidth(0.6).strokeColor('#333333').stroke();
  doc.text(empresa.representante || 'Representante legal', x0, yAss + 4, { width: larg, align: 'center' });
  if (empresa.razao) doc.text(empresa.razao, x0, doc.y, { width: larg, align: 'center' });
  doc.end();
  return fim;
}
