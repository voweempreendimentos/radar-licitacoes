// Proposta comercial de prestação de serviços (PDF) para a empresa do lead: serviço, prazo, investimento e condições
// tirados de "Sua oferta"; dados da sua empresa de "Minha conta → Dados da empresa". Não promete resultado.
import PDFDocument from 'pdfkit';
import { assinatura } from './pdfproposta.js';

const titulo = (s) => String(s || '').toLowerCase().replace(/(^|\s|\/|-)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (w) => w.toLowerCase()).replace(/\b(Ltda|Me|Epp|Eireli|S\/?a)\b/g, (w) => w.toUpperCase());
const fmtCnpj = (c) => { const d = String(c || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : String(c || ''); };
const fmtR = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const hojeBR = () => new Date(Date.now() - 3 * 3600_000);

/** Linhas da referência (licitação, contrato ou início em licitações), conforme o tipo do lead */
export function referencia(l = {}) {
  const lic = l.licitacao || {}, c = l.reeq?.contrato || {};
  const orgao = titulo(lic.orgao || lic.unidade || c.unidade || '');
  const local = lic.municipio ? `${titulo(lic.municipio)}/${lic.uf}` : lic.uf || '';
  const objeto = String(lic.objeto || c.objeto || '').replace(/\s+/g, ' ').trim();
  if (l.tipo === 'empresa') return [['Assunto', 'Preparação da empresa para vender ao governo (licitações públicas)']];
  if (l.tipo === 'reequilibrio') return [
    ['Contrato', [c.numero && `nº ${c.numero}`, orgao && `com ${orgao}`, local && `(${local})`].filter(Boolean).join(' ') || 'contrato administrativo'],
    objeto && ['Objeto', objeto.slice(0, 400)],
  ].filter(Boolean);
  const lic1 = [lic.modalidade, lic.numero && `nº ${lic.numero}`].filter(Boolean).join(' ');
  return [
    ['Licitação', [lic1 || 'licitação', orgao && `do(a) ${orgao}`, local && `(${local})`].filter(Boolean).join(' ')],
    objeto && ['Objeto', objeto.slice(0, 400)],
    l.tipo === 'vencedor' && l.valorHomologado ? ['Valor vencedor', fmtR(l.valorHomologado)] : null,
    l.lanceItem ? ['Item disputado', l.lanceItem] : null,
  ].filter(Boolean);
}

/**
 * Gera o PDF. contratante = dados da Receita da empresa do lead; contratada = sua empresa;
 * servico = servicoDe(); condicoes = texto de êxito + garantia; estimativa = faixa de valor (reequilíbrio), opcional.
 */
export function gerar({ lead, contratante = {}, contratada = {}, servico, cfg = {}, condicoes = '', estimativa = '' }) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 50, bottom: 50, left: 56, right: 56 }, info: { Title: `Proposta - ${servico.nome}`, Creator: 'Radar Licitações' } });
  const partes = [];
  doc.on('data', (c) => partes.push(c));
  const fim = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))));
  const larg = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const x0 = doc.page.margins.left;
  const verde = '#0f766e';
  const hoje = hojeBR();

  // cabeçalho com a sua empresa
  if (contratada.razao) {
    doc.font('Helvetica-Bold').fontSize(12).fillColor('#111111').text(String(contratada.razao).toUpperCase());
    doc.font('Helvetica').fontSize(8.5).fillColor('#444444').text([contratada.cnpj && `CNPJ ${fmtCnpj(contratada.cnpj)}`, contratada.endereco, contratada.cidade, contratada.telefone && `Tel. ${contratada.telefone}`, contratada.email].filter(Boolean).join(' · '));
  }
  doc.moveTo(x0, doc.y + 6).lineTo(x0 + larg, doc.y + 6).lineWidth(1.2).strokeColor(verde).stroke();
  doc.moveDown(1.4).font('Helvetica-Bold').fontSize(14).fillColor('#111111').text('PROPOSTA COMERCIAL DE PRESTAÇÃO DE SERVIÇOS', { align: 'center' });
  doc.font('Helvetica').fontSize(9).fillColor('#555555').text(`Nº ${lead.id}/${hoje.getUTCFullYear()} · ${hoje.toISOString().slice(0, 10).split('-').reverse().join('/')}`, { align: 'center' });
  doc.moveDown(1);

  const secao = (t) => { if (doc.y > doc.page.height - 130) doc.addPage(); doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10.5).fillColor(verde).text(t.toUpperCase(), x0); doc.moveDown(0.25).fillColor('#111111'); };
  const texto = (t) => doc.font('Helvetica').fontSize(10).fillColor('#111111').text(String(t), x0, doc.y, { width: larg, align: 'justify', lineGap: 2 });
  const campo = (rot, val) => { doc.font('Helvetica-Bold').fontSize(10).fillColor('#111111').text(`${rot}: `, x0, doc.y, { continued: true, width: larg }).font('Helvetica').text(String(val), { width: larg }); };

  secao('Para');
  campo('Empresa', titulo(contratante.razao || lead.empresa || ''));
  if (lead.cnpj) campo('CNPJ', fmtCnpj(lead.cnpj));
  const cidade = contratante.cidade ? `${titulo(contratante.cidade)}${contratante.uf ? `/${contratante.uf}` : ''}` : lead.contato?.cidade || '';
  if (cidade) campo('Cidade', cidade);

  const ref = referencia(lead);
  if (ref.length) { secao('Referência'); for (const [r, v] of ref) campo(r, v); }

  secao(`Serviço: ${servico.nome}`);
  texto(servico.texto);
  if (estimativa) { doc.moveDown(0.4); texto(`Estimativa preliminar do valor envolvido: ${estimativa}. É uma estimativa feita com os dados públicos do contrato e os índices oficiais; o valor final depende da análise completa e da decisão do órgão.`); }

  secao('Prazo');
  texto(servico.prazo || cfg.prazo || 'A combinar, de acordo com o prazo dado pelo órgão.');

  secao('Investimento');
  texto(servico.preco || cfg.preco || 'A combinar.');
  if (condicoes) { doc.moveDown(0.4); for (const p of String(condicoes).split(/\n\n+/)) { texto(p); doc.moveDown(0.3); } }

  secao('Observações');
  texto('O serviço é de meio: fazemos o trabalho técnico com cuidado e dentro das regras do edital e da lei, mas o resultado depende da análise e da decisão do órgão público, que não podemos garantir.');
  doc.moveDown(0.3);
  texto('Documentos e informações da empresa usados no serviço são tratados com sigilo e só para esta finalidade.');

  secao('Validade');
  texto('Esta proposta vale por 15 (quinze) dias a partir da data acima.');

  const contato = [cfg.telefone && `WhatsApp ${cfg.telefone}`, cfg.emailResposta || contratada.email].filter(Boolean).join(' · ');
  if (contato) { secao('Para aceitar ou tirar dúvidas'); texto(contato); }

  assinatura(doc, { ...contratada, cnpj: contratada.cnpj ? fmtCnpj(contratada.cnpj) : "" });
  doc.end();
  return fim;
}
