// Pedido pronto de reajuste / repactuação: requerimento em Word (editável), memória de cálculo em Excel
// (com a série oficial do índice e a planilha de medições para trocar pelos valores reais) e um roteiro de conferência.
import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, ShadingType, BorderStyle } from 'docx';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { INDICES, serieMensal, fmtMes, fmtData, mesDe, addMeses } from './reequilibrio.js';

const fmtR = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtP = (f) => `${(Number(f || 0) * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const porExtenso = (d) => { const [a, m, dd] = String(d).split('-').map(Number); return `${dd} de ${MESES[m - 1]} de ${a}`; };
const titulo = (s) => String(s || '').toLowerCase().replace(/(^|\s|\/|-)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (w) => w.toLowerCase());
const fmtCnpj = (c) => String(c || '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
const hoje = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

/* ---------- Word ---------- */
// partes de texto: string normal, { b: 'negrito' }, { campo: 'A PREENCHER' } (fundo amarelo)
function par(partes, { alinhar = AlignmentType.JUSTIFIED, antes = 0, depois = 160, recuo = 0, tamanho = 24 } = {}) {
  const runs = (Array.isArray(partes) ? partes : [partes]).filter((p) => p !== null && p !== undefined && p !== '').map((p) => {
    if (typeof p === 'string') return new TextRun({ text: p, size: tamanho, font: 'Arial' });
    if (p.campo) return new TextRun({ text: `[${p.campo}]`, size: tamanho, font: 'Arial', bold: true, highlight: 'yellow' });
    return new TextRun({ text: p.b ?? p.i ?? p.t, bold: !!p.b, italics: !!p.i, size: tamanho, font: 'Arial' });
  });
  return new Paragraph({ children: runs, alignment: alinhar, spacing: { before: antes, after: depois, line: 300 }, indent: recuo ? { firstLine: recuo } : undefined });
}
const secao = (t) => par([{ b: t }], { alinhar: AlignmentType.LEFT, antes: 240, depois: 120 });
const celula = (t, { negrito = false, fundo = null, direita = false } = {}) => new TableCell({
  children: [new Paragraph({ alignment: direita ? AlignmentType.RIGHT : AlignmentType.LEFT, children: [new TextRun({ text: String(t), bold: negrito, size: 18, font: 'Arial' })] })],
  shading: fundo ? { type: ShadingType.CLEAR, color: 'auto', fill: fundo } : undefined,
  margins: { top: 60, bottom: 60, left: 80, right: 80 },
});
function tabela(cab, linhas, totais = null) {
  const borda = { style: BorderStyle.SINGLE, size: 4, color: 'BBBBBB' };
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: borda, bottom: borda, left: borda, right: borda, insideHorizontal: borda, insideVertical: borda },
    rows: [
      new TableRow({ tableHeader: true, children: cab.map((c) => celula(c, { negrito: true, fundo: 'E8EEF3' })) }),
      ...linhas.map((l) => new TableRow({ children: l.map((c, i) => celula(c, { direita: i >= 3 })) })),
      ...(totais ? [new TableRow({ children: totais.map((c, i) => celula(c, { negrito: true, fundo: 'F3F4F6', direita: i >= 3 })) })] : []),
    ],
  });
}

function fundamentos(a) {
  const servico = !a.obra;
  if (a.lei === '8666') {
    return a.regime === 'repactuacao' ? [
      'A Constituição Federal (art. 37, XXI) assegura que as obrigações de pagamento mantenham as condições efetivas da proposta.',
      'A Lei nº 8.666/1993 exige que o edital e o contrato estabeleçam o critério de reajuste dos preços (art. 40, XI, e art. 55, III), e a Lei nº 10.192/2001 garante a recomposição anual (arts. 2º e 3º).',
      'Nos serviços contínuos com dedicação exclusiva de mão de obra, a recomposição se faz por repactuação, a partir da demonstração analítica da variação dos custos e do novo acordo, convenção ou dissídio coletivo, observado o interregno mínimo de um ano (Decreto nº 9.507/2018, art. 12).',
      'A variação do valor contratual para fazer face ao reajuste previsto no próprio contrato pode ser registrada por simples apostila (art. 65, § 8º, da Lei nº 8.666/1993).',
    ] : [
      'A Constituição Federal (art. 37, XXI) assegura que as obrigações de pagamento mantenham as condições efetivas da proposta.',
      'A Lei nº 8.666/1993 exige que o edital e o contrato estabeleçam o critério de reajuste dos preços, desde a data prevista para apresentação da proposta, ou do orçamento a que essa proposta se referir, até a data do adimplemento de cada parcela (art. 40, XI, e art. 55, III).',
      'A Lei nº 10.192/2001 admite o reajuste com periodicidade anual, contada a partir da data limite para apresentação da proposta ou do orçamento a que essa se referir (arts. 2º e 3º, § 1º).',
      'A variação do valor contratual para fazer face ao reajuste previsto no próprio contrato não caracteriza alteração contratual e pode ser registrada por simples apostila (art. 65, § 8º, da Lei nº 8.666/1993).',
    ];
  }
  if (a.lei === '13303') {
    return [
      'A Constituição Federal (art. 37, XXI) assegura que as obrigações de pagamento mantenham as condições efetivas da proposta.',
      'A Lei nº 13.303/2016 inclui entre as cláusulas necessárias dos contratos os critérios, a data-base e a periodicidade do reajustamento de preços (art. 69, III).',
      'A Lei nº 10.192/2001 garante o reajuste com periodicidade anual, contada a partir da data limite para apresentação da proposta ou do orçamento a que essa se referir (arts. 2º e 3º, § 1º).',
    ];
  }
  if (a.regime === 'repactuacao') {
    return [
      'A Constituição Federal (art. 37, XXI) assegura que as obrigações de pagamento mantenham as condições efetivas da proposta.',
      'A Lei nº 14.133/2021 define a repactuação como a forma de manutenção do equilíbrio econômico-financeiro dos serviços contínuos com regime de dedicação exclusiva ou predominância de mão de obra, por meio da análise da variação dos custos contratuais, com data vinculada à apresentação das propostas, para os custos decorrentes do mercado, e ao acordo, convenção ou dissídio coletivo ao qual o orçamento esteja vinculado, para os custos de mão de obra (art. 6º, LIX).',
      'Nos serviços contínuos com dedicação exclusiva ou predominância de mão de obra, observado o interregno mínimo de 1 (um) ano, o critério de reajustamento é a repactuação, mediante demonstração analítica da variação dos custos (art. 25, § 8º, II, e art. 135).',
      'A repactuação prevista no próprio contrato é formalizada por simples apostila (art. 136, I).',
      'Cabe à Administração decidir expressamente o pedido; concluída a instrução, o prazo é de 1 (um) mês, admitida prorrogação motivada por igual período (art. 123, parágrafo único).',
    ];
  }
  return [
    'A Constituição Federal (art. 37, XXI) assegura que as obrigações de pagamento mantenham as condições efetivas da proposta.',
    'A Lei nº 14.133/2021 define o reajustamento em sentido estrito como a aplicação do índice de correção monetária previsto no contrato, que deve retratar a variação efetiva do custo de produção (art. 6º, LVIII), e torna obrigatória, independentemente do prazo de duração do contrato, a previsão de índice de reajustamento com data-base vinculada à data do orçamento estimado (art. 25, § 7º, e art. 92, V e § 3º). Por ser cláusula obrigatória, o direito subsiste ainda que o instrumento seja omisso.',
    servico ? 'Nos serviços contínuos sem dedicação exclusiva de mão de obra, observado o interregno mínimo de 1 (um) ano, o critério é o reajustamento em sentido estrito (art. 25, § 8º, I).' : null,
    'O reajuste previsto no próprio contrato é formalizado por simples apostila, sem necessidade de termo aditivo (art. 136, I).',
    'Cabe à Administração decidir expressamente o pedido; concluída a instrução, o prazo é de 1 (um) mês, admitida prorrogação motivada por igual período (art. 123, parágrafo único).',
  ].filter(Boolean);
}

export async function requerimento({ lead, a, empresa = {} }) {
  const lic = lead.licitacao, c = lead.reeq?.contrato || {}, cp = lead.reeq?.compra || {};
  const pend = a.ciclos.filter((x) => !x.concedido);
  const repac = a.regime === 'repactuacao';
  const ind = INDICES[a.indice] || { nome: a.indice, orgao: '', descricao: '' };
  const indiceConfirmado = !!a.clausula?.indice && a.clausula.indice === a.indice;
  const razao = empresa.razao || lead.empresa;
  const endereco = empresa.endereco || null;
  const cidade = titulo(empresa.cidade || lead.contato?.cidade || '');
  const art = a.lei === '8666' ? 'art. 65, § 8º, da Lei nº 8.666/1993' : a.lei === '13303' ? 'contrato' : 'art. 136, I, da Lei nº 14.133/2021';
  const fundLegal = a.lei === '8666' ? 'no art. 37, XXI, da Constituição Federal, nos arts. 40, XI, 55, III, e 65, § 8º, da Lei nº 8.666/1993 e na Lei nº 10.192/2001'
    : a.lei === '13303' ? 'no art. 37, XXI, da Constituição Federal, no art. 69, III, da Lei nº 13.303/2016 e na Lei nº 10.192/2001'
    : repac ? 'no art. 37, XXI, da Constituição Federal e nos arts. 6º, LIX, 25, § 8º, II, 135 e 136, I, da Lei nº 14.133/2021'
    : 'no art. 37, XXI, da Constituição Federal e nos arts. 25, § 7º, 92, V e § 3º, e 136, I, da Lei nº 14.133/2021';
  const nome = repac ? 'REPACTUAÇÃO' : 'REAJUSTE';
  const ciclosTxt = pend.length > 1 ? `${pend.length} ciclos anuais (${pend.map((x) => fmtData(x.aniversario)).join(', ')})` : pend.length ? `ciclo anual de ${fmtData(pend[0].aniversario)}` : `ciclo anual de ${fmtData(a.proximo)}`;
  const ultimo = pend[pend.length - 1];
  const filhos = [
    par([{ b: `Ao(À) ${lic.orgao}` }], { alinhar: AlignmentType.LEFT, depois: 0 }),
    par(lic.unidade && lic.unidade !== lic.orgao ? lic.unidade : '', { alinhar: AlignmentType.LEFT, depois: 0 }),
    par(`${titulo(lic.municipio)}/${lic.uf}`, { alinhar: AlignmentType.LEFT, depois: 240 }),
    par([{ b: 'Ref.: ' }, `Contrato nº ${c.numero || { campo: 'nº do contrato' }}`, c.processo ? ` — Processo nº ${c.processo}` : '', ` — PNCP nº ${c.controle || ''}`], { alinhar: AlignmentType.LEFT, depois: 0 }),
    par([{ b: 'Assunto: ' }, `${repac ? 'Repactuação' : 'Reajuste'} de preços — ${ciclosTxt}`], { alinhar: AlignmentType.LEFT, depois: 360 }),
    par([{ b: razao }, `, inscrita no CNPJ sob o nº ${fmtCnpj(lead.cnpj)}, com sede em `, endereco || { campo: 'endereço completo' }, ', neste ato representada por ', { campo: 'NOME DO REPRESENTANTE LEGAL' }, ', ', { campo: 'cargo' },
      `, vem, respeitosamente, com fundamento ${fundLegal}, requerer ${repac ? 'a' : 'o'} `, { b: `${nome} DOS PREÇOS` }, ' do contrato em referência, pelos fatos e fundamentos a seguir expostos.'], { recuo: 720 }),
    secao('1. DOS FATOS'),
    par(['1.1. A Requerente é contratada por esse(a) órgão para ', { i: String(c.objeto || lic.objeto || '').replace(/\s+/g, ' ').trim().replace(/[.;,\s]+$/, '') }, `, conforme o Contrato nº ${c.numero || '___'}, assinado em ${fmtData(c.assinatura)}, no valor de ${fmtR(c.valorInicial)}, com vigência a partir de ${fmtData(a.inicio)}${a.fim ? ` até ${fmtData(a.fim)}` : ''}${a.prorrogacoes ? `, prorrogada por ${a.prorrogacoes} termo(s) aditivo(s)` : ''}.`]),
    par([a.baseTexto || `1.2. A proposta da Requerente refere-se a ${fmtMes(mesDe(a.base))} (${a.baseFonte}${cp.numero ? ` da ${cp.modalidade || 'licitação'} nº ${cp.numero}` : ''}), que se adota como data-base`, a.baseTexto ? '' : a.lei === '14133' ? ', ressalvada a data do orçamento estimado, se anterior' : '',
      pend.length ? `. Em ${fmtData(pend[0].aniversario)} completou-se o interregno de 12 (doze) meses${pend.length > 1 ? `, e em ${pend.slice(1).map((x) => fmtData(x.aniversario)).join(' e ')} os ciclos seguintes` : ''}, sem que os preços tenham sido ${repac ? 'repactuados' : 'reajustados'}.` : `. Em ${fmtData(a.proximo)} completa-se o interregno de 12 (doze) meses.`]),
  ];
  if (repac) {
    filhos.push(par(['1.3. A convenção coletiva de trabalho aplicável à categoria (', { campo: 'nº / registro no MTE' }, '), com data-base em ', { campo: 'mês/ano' }, ', reajustou os salários e benefícios em ', { campo: '__%' },
      `, com repercussão direta nos custos de mão de obra do contrato. Para os demais insumos (custos decorrentes do mercado), o ${ind.nome} (${ind.orgao}) acumulou ${fmtP(ultimo?.percentual || 0)} desde a data da proposta, conforme a memória de cálculo anexa.`]));
  } else {
    filhos.push(par([`1.3. No período, o ${ind.nome} — ${ind.descricao} (${ind.orgao})`, indiceConfirmado ? ', índice previsto no contrato,' : [', ', { campo: 'CONFIRA: índice previsto na cláusula de reajuste do contrato' }, ','],
      ` acumulou variação de ${fmtP(ultimo?.percentual || 0)}, conforme a memória de cálculo anexa, elaborada com a série oficial publicada pelo ${INDICES[a.indice]?.sgs ? 'Banco Central do Brasil (Sistema Gerenciador de Séries Temporais)' : 'IBGE (SIDRA)'}.`].flat()));
  }
  filhos.push(par('1.4. A manutenção dos preços originais após essa variação rompe as condições efetivas da proposta, impondo a recomposição prevista em lei e no contrato.'));
  filhos.push(secao('2. DO DIREITO'));
  fundamentos(a).forEach((t, i) => filhos.push(par(`2.${i + 1}. ${t}`)));

  filhos.push(secao('3. DO CÁLCULO'));
  filhos.push(par(repac
    ? `3.1. Para os custos de mercado, aplica-se a variação do ${ind.nome}: R = V × (I − I₀) / I₀. Para os custos de mão de obra, aplica-se a variação da convenção coletiva sobre a planilha de custos e formação de preços (anexo). Estimativa com base no ${ind.nome}:`
    : `3.1. O reajuste é calculado pela fórmula R = V × (I − I₀) / I₀, em que V é o valor a reajustar, I₀ o índice do mês da data-base e I o índice do mês do aniversário:`));
  filhos.push(tabela(['Ciclo', 'Aniversário', 'Período de aplicação', 'Variação', 'Valor estimado do período', 'Reajuste estimado'],
    pend.map((x) => [`${x.k}º`, fmtData(x.aniversario), `${fmtData(x.aniversario)} a ${fmtData(x.fimCiclo)}`, fmtP(x.percentual), fmtR(a.mensal * (x.retroMeses + x.futMeses)), fmtR(x.retroativo + x.futuro)]),
    ['Total', '', '', '', '', fmtR(a.estimativa.total)]));
  filhos.push(par(`3.2. Do total, ${fmtR(a.estimativa.retroativo)} referem-se a parcelas já executadas desde o primeiro aniversário (diferenças a pagar) e ${fmtR(a.estimativa.futuro)} às parcelas a executar até o término da vigência. Os valores foram estimados pelo valor mensal médio do contrato (${fmtR(a.mensal)}); o valor definitivo será apurado sobre as medições/faturas efetivamente emitidas, conforme a planilha anexa.`, { antes: 160 }));

  if (a.reoneracao) {
    filhos.push(secao('4. DA REVISÃO POR ALTERAÇÃO DE ENCARGO LEGAL'));
    filhos.push(par([{ campo: 'MANTENHA SÓ SE A EMPRESA RECOLHIA A CPRB (DESONERAÇÃO DA FOLHA) NA PROPOSTA; SE NÃO, APAGUE ESTA SEÇÃO E O PEDIDO "g"' }]));
    filhos.push(par(`4.1. Após a apresentação da proposta, a Lei nº 14.973/2024 reinstituiu gradualmente, a partir de 2025, a contribuição previdenciária patronal sobre a folha de pagamento para as empresas que recolhiam a contribuição sobre a receita bruta (CPRB), entre elas as da construção civil. A alteração de encargo legal posterior à proposta, com repercussão comprovada nos preços, impõe a revisão do contrato (${a.lei === '8666' ? 'art. 65, § 5º, da Lei nº 8.666/1993' : 'art. 134 da Lei nº 14.133/2021'}), a ser demonstrada na composição do BDI e dos encargos sociais anexa.`));
  }

  filhos.push(secao(`${a.reoneracao ? 5 : 4}. DOS PEDIDOS`));
  filhos.push(par('Diante do exposto, requer:'));
  const pedidos = [
    `o reconhecimento do direito ${repac ? 'à repactuação' : 'ao reajuste'} dos preços contratuais a partir de ${fmtData(pend[0]?.aniversario || a.proximo)}${pend.length > 1 ? `, com os ciclos subsequentes a partir de ${pend.slice(1).map((x) => fmtData(x.aniversario)).join(' e ')}` : ''};`,
    repac ? 'a repactuação dos custos de mão de obra conforme a convenção coletiva e a planilha de custos e formação de preços anexas, e dos demais custos pela variação do índice contratual;'
      : `a aplicação do ${ind.nome}, com variação acumulada de ${fmtP(ultimo?.percentual || 0)} (${fmtMes(mesDe(a.base))} a ${fmtMes(ultimo?.mesIndice || mesDe(ultimo?.aniversario || a.base))}), sobre os preços unitários contratados;`,
    `o pagamento das diferenças sobre as medições/faturas emitidas desde ${fmtData(pend[0]?.aniversario || a.proximo)}, estimadas em ${fmtR(a.estimativa.retroativo)}, a serem apuradas conforme a memória de cálculo;`,
    `a atualização dos valores das parcelas futuras, com impacto estimado de ${fmtR(a.estimativa.futuro)} até o término da vigência;`,
    `a formalização por apostila (${art});`,
    'a decisão expressa no prazo legal.',
  ];
  if (a.reoneracao) pedidos.push('a revisão dos preços na proporção do aumento do encargo previdenciário, conforme a seção 4 e a planilha anexa.');
  pedidos.forEach((t, i) => filhos.push(par(`${'abcdefg'[i]}) ${i === pedidos.length - 1 ? t.replace(/[;.]$/, '.') : t.replace(/[;.]$/, ';')}`, { recuo: 360 })));
  filhos.push(par('Nestes termos, pede deferimento.', { antes: 240 }));
  filhos.push(par([cidade || { campo: 'cidade' }, `, ${porExtenso(hoje())}.`], { alinhar: AlignmentType.RIGHT, antes: 240, depois: 600 }));
  filhos.push(par('_____________________________________________', { alinhar: AlignmentType.CENTER, depois: 0 }));
  filhos.push(par([{ b: razao }], { alinhar: AlignmentType.CENTER, depois: 0 }));
  filhos.push(par(`CNPJ ${fmtCnpj(lead.cnpj)}`, { alinhar: AlignmentType.CENTER, depois: 0 }));
  filhos.push(par([{ campo: 'NOME DO REPRESENTANTE LEGAL' }, ' — ', { campo: 'cargo' }], { alinhar: AlignmentType.CENTER, depois: 360 }));
  filhos.push(par([{ b: 'Anexos:' }], { alinhar: AlignmentType.LEFT, depois: 60 }));
  ['I – Memória de cálculo (planilha)', `II – Série oficial do ${ind.nome} (${INDICES[a.indice]?.sgs ? 'Banco Central do Brasil — SGS' : 'IBGE — SIDRA'})`, 'III – Cópia do contrato e dos termos aditivos', 'IV – Contrato social / procuração do signatário',
    ...(repac ? ['V – Convenção coletiva de trabalho e planilha de custos e formação de preços'] : []), ...(a.reoneracao ? [`${repac ? 'VI' : 'V'} – Composição do BDI e dos encargos sociais (antes e depois)`] : [])]
    .forEach((t) => filhos.push(par(t, { alinhar: AlignmentType.LEFT, depois: 0, tamanho: 20 })));

  const doc = new Document({ creator: razao, title: `${repac ? 'Repactuação' : 'Reajuste'} – Contrato ${c.numero || ''}`,
    sections: [{ properties: { page: { margin: { top: 1134, bottom: 1134, left: 1418, right: 1134 } } }, children: filhos }] });
  return Packer.toBuffer(doc);
}


/* ---------- Análise para encaminhar ao jurídico ---------- */
/** Parecer prévio em Word: o que foi apurado, em que se baseia, quão firme é, riscos, prazo e o que falta conferir/pedir à empresa */
export async function analiseJuridico({ lead, a, empresa = {} }) {
  const lic = lead.licitacao || {}, c = lead.reeq?.contrato || {}, cp = lead.reeq?.compra || {}, termos = lead.reeq?.termos || [];
  const repac = a.regime === 'repactuacao';
  const ind = INDICES[a.indice] || { nome: a.indice };
  const razao = empresa.razao || lead.empresa;
  const lei = a.lei === '8666' ? 'Lei nº 8.666/1993 (+ Lei nº 10.192/2001)' : a.lei === '13303' ? 'Lei nº 13.303/2016 (estatais)' : 'Lei nº 14.133/2021';
  const pend = a.ciclos.filter((x) => !x.concedido);
  const f = [];
  f.push(par([{ b: `ANÁLISE PRÉVIA — PEDIDO DE ${repac ? 'REPACTUAÇÃO' : 'REAJUSTE'}` }], { alinhar: AlignmentType.CENTER, depois: 60, tamanho: 28 }));
  f.push(par(`Para encaminhamento ao jurídico · elaborada em ${fmtData(hoje())} · estimativa com dados públicos (PNCP, BCB, IBGE), a confirmar com os documentos da empresa.`, { alinhar: AlignmentType.CENTER, depois: 240, tamanho: 18 }));

  f.push(secao('1. Partes e contrato'));
  f.push(tabela(['Item', 'Informação'], [
    ['Empresa contratada', `${razao} — CNPJ ${fmtCnpj(lead.cnpj)}`],
    ['Órgão contratante', `${lic.orgao || c.orgao || ''}${lic.municipio ? ` — ${lic.municipio}/${lic.uf}` : ''}`],
    ['Contrato', `nº ${c.numero || '—'}${c.assinatura ? ` · assinado em ${fmtData(c.assinatura)}` : ''}`],
    ['Objeto', String(c.objeto || lic.objeto || '—').slice(0, 400)],
    ['Valor inicial / global', `${fmtR(c.valorInicial || c.valorGlobal)}${c.valorGlobal && c.valorInicial && c.valorGlobal !== c.valorInicial ? ` (global atual ${fmtR(c.valorGlobal)})` : ''}`],
    ['Vigência', `${fmtData(a.inicio)} a ${fmtData(a.fim)}${a.vigente ? ` (vigente${a.diasParaFim != null ? `, faltam ${a.diasParaFim} dias` : ''})` : ' (encerrado)'}`],
    ['Licitação de origem', [cp.modalidade, cp.numero].filter(Boolean).join(' nº ') || lic.modalidade || '—'],
    ['Termos aditivos publicados', termos.length ? `${termos.length} (${a.concedidos} de reajuste, ${a.prorrogacoes} de prorrogação)` : 'nenhum publicado no PNCP'],
  ]));

  f.push(secao('2. Enquadramento e base do cálculo'));
  f.push(par([{ b: 'Regime: ' }, repac ? 'repactuação (serviço contínuo com dedicação exclusiva de mão de obra).' : 'reajuste por índice.', ' ', { b: 'Lei aplicável: ' }, `${lei}.`]));
  f.push(par([{ b: 'Índice: ' }, `${ind.nome}`, a.clausula?.indice && a.clausula.indice === a.indice ? ' — lido na cláusula do contrato.' : ' — NÃO confirmado na cláusula (padrão do tipo de contrato): conferir no contrato assinado.']));
  f.push(par([{ b: 'Data-base: ' }, `${fmtData(a.base)} — ${a.baseFonte}.`, ' Conferir se o contrato fixa a data do orçamento estimado ou da proposta (muda o resultado).']));

  f.push(secao('3. Valor apurado (estimativa)'));
  if (pend.length) {
    f.push(tabela(['Ciclo', 'Aniversário', 'Variação a receber', 'Retroativo', 'Futuro até o fim'], pend.map((x) => [String(x.k), fmtData(x.aniversario), fmtP(x.percentual), fmtR(x.retroativo), fmtR(x.futuro)]),
      ['', 'Total', fmtP(a.percentual), fmtR(a.estimativa.retroativo), fmtR(a.estimativa.futuro)]));
    f.push(par([{ b: `Total estimado: ${fmtR(a.estimativa.total)}` }, '. Premissa: valor mensal médio do contrato × meses de cada ciclo × variação do índice; o valor real depende das medições efetivamente pagas.'], { antes: 120 }));
  } else f.push(par('Não há ciclo de reajuste pendente na data desta análise.'));

  f.push(secao('4. Grau de confiança'));
  const cf = a.confianca || {};
  f.push(par([{ b: `${String(cf.nivel || 'n/d').toUpperCase()}` }, ' — motivos considerados:'], { depois: 60 }));
  for (const m of cf.motivos || []) f.push(par(`${m.tipo === 'pro' ? '(+)' : m.tipo === 'contra' ? '(−)' : '(•)'} ${m.texto}`, { alinhar: AlignmentType.LEFT, depois: 40, tamanho: 20 }));

  f.push(secao('5. Prazo e riscos'));
  const riscos = [...(a.alertas || [])];
  if (!termos.length) riscos.push('Sem termos aditivos no PNCP: pode ter havido apostila de reajuste não publicada — pedir à empresa a cópia de todas as apostilas e aditivos.');
  riscos.push('Risco de preclusão: se o contrato foi prorrogado ou aditivado sem ressalva ao reajuste, o órgão pode alegar renúncia (verificar a jurisprudência do TCU/TCE aplicável e a cláusula do contrato).');
  if (a.reoneracao) riscos.push('Tese adicional (reoneração da folha, Lei 14.973/2024): só cabe se a empresa recolhia CPRB na proposta — confirmar a composição de encargos.');
  riscos.forEach((t) => f.push(par(`• ${t}`, { alinhar: AlignmentType.LEFT, depois: 60, tamanho: 20 })));

  f.push(secao('6. O que o jurídico precisa conferir e pedir à empresa'));
  ['Contrato assinado e todos os termos aditivos/apostilas (inclusive os não publicados no PNCP);',
    'Cláusula de reajuste: índice, periodicidade e data-base (proposta ou orçamento estimado);',
    'Planilha de medições e notas fiscais pagas, para trocar a estimativa pelos valores reais;',
    ...(repac ? ['Convenção coletiva vigente e planilha de custos e formação de preços (antes e depois);'] : []),
    'Contrato social e procuração do representante que vai assinar o requerimento;',
    'Confirmar com a empresa se já houve algum pedido ou resposta do órgão sobre reajuste.'].forEach((t) => f.push(par(`☐ ${t}`, { alinhar: AlignmentType.LEFT, depois: 40, tamanho: 20 })));

  f.push(secao('7. Encaminhamento recomendado'));
  f.push(par(a.situacao === 'pendente'
    ? 'Verificar os documentos acima e, confirmado o direito, protocolar o requerimento anexo (Word) com a memória de cálculo (Excel) antes do fim da vigência e de qualquer nova prorrogação.'
    : a.situacao === 'em_breve' ? `Deixar o pedido preparado e protocolar logo após o aniversário em ${fmtData(a.proximo)}.` : 'Sem reajuste pendente: apenas acompanhar o próximo aniversário.'));
  f.push(par('Os arquivos 1 (requerimento) e 2 (memória de cálculo) deste pacote são o ponto de partida; este documento resume a base e os pontos de atenção.', { tamanho: 20 }));

  const doc = new Document({ creator: 'Radar Licitações', title: `Análise – Contrato ${c.numero || ''}`,
    sections: [{ properties: { page: { margin: { top: 1134, bottom: 1134, left: 1418, right: 1134 } } }, children: f }] });
  return Packer.toBuffer(doc);
}

/* ---------- Excel ---------- */
export async function memoria({ lead, a }) {
  const wb = new ExcelJS.Workbook();
  const c = lead.reeq?.contrato || {};
  const ind = INDICES[a.indice] || { nome: a.indice };
  const pend = a.ciclos.filter((x) => !x.concedido);
  const moeda = '"R$" #,##0.00', pct = '0.00%', amarelo = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2B3' } }, cab = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF3' } };

  const r = wb.addWorksheet('Resumo');
  r.columns = [{ width: 34 }, { width: 22 }, { width: 22 }, { width: 18 }, { width: 22 }, { width: 22 }];
  r.addRow([`${a.regime === 'repactuacao' ? 'Repactuação' : 'Reajuste'} de preços — memória de cálculo`]).font = { bold: true, size: 14 };
  r.addRow([]);
  [['Contratada', `${lead.empresa} — CNPJ ${fmtCnpj(lead.cnpj)}`], ['Contratante', lead.licitacao.orgao], ['Contrato', `${c.numero || ''} (PNCP ${c.controle || ''})`], ['Objeto', String(c.objeto || '').slice(0, 250)],
    ['Assinatura', fmtData(c.assinatura)], ['Vigência', `${fmtData(a.inicio)} a ${fmtData(a.fim)}`], ['Valor inicial', c.valorInicial], ['Valor mensal médio (estimado)', a.mensal],
    ['Data-base (proposta)', `${fmtMes(mesDe(a.base))} — ${a.baseFonte}`], ['Índice', `${ind.nome} (${ind.orgao || ''})${a.clausula?.indice === a.indice ? ' — conforme o contrato' : ' — confira no contrato'}`],
    ['Fórmula', 'R = V × (I − I₀) / I₀'], ['Reajustes já concedidos (PNCP)', a.concedidos]]
    .forEach(([k, v]) => { const row = r.addRow([k, v]); row.getCell(1).font = { bold: true }; if (typeof v === 'number' && k !== 'Reajustes já concedidos (PNCP)') row.getCell(2).numFmt = moeda; });
  r.addRow([]);
  const h = r.addRow(['Ciclo', 'Aniversário', 'Fim do período', 'Variação', 'Reajuste retroativo', 'Reajuste futuro']);
  h.eachCell((cl) => { cl.font = { bold: true }; cl.fill = cab; });
  const ini = r.rowCount + 1;
  for (const x of pend) { const row = r.addRow([`${x.k}º`, fmtData(x.aniversario), fmtData(x.fimCiclo), x.percentual, x.retroativo, x.futuro]); row.getCell(4).numFmt = pct; row.getCell(5).numFmt = moeda; row.getCell(6).numFmt = moeda; }
  const tot = r.addRow(['Total', '', '', '', { formula: `SUM(E${ini}:E${r.rowCount})` }, { formula: `SUM(F${ini}:F${r.rowCount})` }]);
  tot.font = { bold: true }; tot.getCell(5).numFmt = moeda; tot.getCell(6).numFmt = moeda;
  r.addRow([]);
  r.addRow(['O retroativo definitivo é o total da aba "Medições" (troque os valores amarelos pelas medições/faturas reais).']).font = { italic: true };

  // série do índice com o fator acumulado em fórmula (confere com a fonte oficial)
  const ultimoMes = pend.length ? pend[pend.length - 1].mesIndice || mesDe(pend[pend.length - 1].aniversario) : mesDe(a.proximo || a.base);
  const s = serieMensal(a.indice, mesDe(a.base), ultimoMes, a.uf);
  const wi = wb.addWorksheet('Índice');
  wi.columns = [{ width: 14 }, { width: 20 }, { width: 20 }];
  wi.addRow([`${ind.nome} — fonte: ${INDICES[a.indice]?.sgs ? `Banco Central do Brasil, SGS série ${INDICES[a.indice].sgs}` : `IBGE/SIDRA tabela 2296 (${s.nome})`}`]).font = { bold: true };
  const hi = wi.addRow(['Mês', s.nivel ? 'Custo do m² (R$)' : 'Variação no mês (%)', 'Fator acumulado (I/I₀)']);
  hi.eachCell((cl) => { cl.font = { bold: true }; cl.fill = cab; });
  s.linhas.forEach((l, i) => {
    const n = wi.rowCount + 1;
    const f = i === 0 ? 1 : s.nivel ? { formula: `B${n}/B${hi.number + 1}` } : { formula: `C${n - 1}*(1+B${n}/100)` };
    const row = wi.addRow([fmtMes(l.mes), i === 0 && !s.nivel ? null : l.valor, f]);
    row.getCell(3).numFmt = '0.000000';
  });

  // medições: um mês por linha desde o primeiro aniversário pendente; o fator é o do ciclo em que o mês cai
  const wm = wb.addWorksheet('Medições');
  wm.columns = [{ width: 14 }, { width: 22 }, { width: 10 }, { width: 16 }, { width: 22 }, { width: 14 }];
  wm.addRow(['Troque os valores em amarelo pelas medições/faturas reais de cada mês. O reajuste devido é calculado sozinho.']).font = { italic: true };
  const hm = wm.addRow(['Mês', 'Valor faturado', 'Ciclo', 'Variação', 'Reajuste devido', 'Situação']);
  hm.eachCell((cl) => { cl.font = { bold: true }; cl.fill = cab; });
  const ini2 = wm.rowCount + 1;
  const hojeM = mesDe(hoje());
  for (const x of pend) {
    let m = mesDe(x.aniversario);
    while (m < mesDe(x.fimCiclo) && m <= mesDe(a.fim || hoje())) {
      const n = wm.rowCount + 1;
      const row = wm.addRow([fmtMes(m), Math.round(a.mensal * 100) / 100, `${x.k}º`, x.percentual, { formula: `B${n}*D${n}` }, m <= hojeM ? 'executado' : 'a executar']);
      row.getCell(2).numFmt = moeda; row.getCell(2).fill = amarelo; row.getCell(4).numFmt = pct; row.getCell(5).numFmt = moeda;
      m = addMeses(`${m}-01`, 1).slice(0, 7);
    }
  }
  const fimM = wm.rowCount;
  const t1 = wm.addRow(['Retroativo (executado)', '', '', '', { formula: `SUMIF(F${ini2}:F${fimM},"executado",E${ini2}:E${fimM})` }]);
  const t2 = wm.addRow(['Futuro (a executar)', '', '', '', { formula: `SUMIF(F${ini2}:F${fimM},"a executar",E${ini2}:E${fimM})` }]);
  for (const t of [t1, t2]) { t.font = { bold: true }; t.getCell(5).numFmt = moeda; }
  return wb.xlsx.writeBuffer();
}

export function roteiro({ lead, a }) {
  const c = lead.reeq?.contrato || {};
  return [
    `PEDIDO DE ${a.regime === 'repactuacao' ? 'REPACTUAÇÃO' : 'REAJUSTE'} — ${lead.empresa} — Contrato ${c.numero || ''} (${lead.licitacao.orgao})`,
    '',
    'ANTES DE PROTOCOLAR, CONFIRA:',
    `1. Cláusula de reajuste do contrato: índice (${a.indiceNome}${a.clausula?.indice ? ' — lido no PDF do contrato' : ' — padrão do tipo de contrato, não confirmado no PDF'}) e data-base. Se for outro índice, troque no sistema e gere de novo.`,
    /^data-base lida/.test(a.baseFonte || '') || /informada/.test(a.baseFonte || '')
      ? `2. Data-base: ${fmtData(a.base)} (${a.baseFonte}). Confirme no contrato assinado que é a data que a cláusula manda contar (orçamento estimado ou proposta); se for outra, informe no sistema e gere de novo.`
      : `2. Data-base: usamos ${fmtData(a.base)} (${a.baseFonte}) porque a cláusula não traz a data. Se o contrato fixar a data do orçamento estimado, use essa (o reajuste fica maior).`,
    '3. Se já houve apostila de reajuste que não foi publicada no PNCP, desconte esse ciclo.',
    '4. Troque, na aba "Medições" da planilha, os valores amarelos pelas medições/faturas reais.',
    '5. Preencha no Word os campos em amarelo (representante, cargo, endereço, se faltar) e assine.',
    a.regime === 'repactuacao' ? '6. Repactuação: junte a convenção coletiva nova e a planilha de custos e formação de preços (antes e depois).' : '6. Junte a cópia do contrato, os termos aditivos e o contrato social / procuração.',
    a.reoneracao ? '7. Reoneração da folha (Lei 14.973/2024): mantenha a seção 4 só se a empresa recolhia a CPRB na proposta.' : '',
    '',
    'PRAZO:',
    a.alertas.length ? a.alertas.map((x) => `- ${x}`).join('\n') : '- Protocole o quanto antes: o pedido deve ser feito durante a vigência e antes de nova prorrogação.',
    '',
    `Valores estimados em ${fmtData(hoje())}: retroativo ${fmtR(a.estimativa.retroativo)}, futuro ${fmtR(a.estimativa.futuro)}, total ${fmtR(a.estimativa.total)}.`,
  ].filter((l) => l !== null).join('\r\n');
}

/** Pacote completo (.zip): requerimento (Word), memória de cálculo (Excel) e roteiro de conferência */
export async function pacote({ lead, a, empresa }) {
  const zip = new JSZip();
  const nome = (lead.empresa || 'empresa').replace(/[^\p{L}\d]+/gu, '-').slice(0, 40);
  const tipo = a.regime === 'repactuacao' ? 'Repactuacao' : 'Reajuste';
  zip.file('0-Analise-para-o-juridico.docx', await analiseJuridico({ lead, a, empresa }));
  zip.file(`1-Requerimento-${tipo}.docx`, await requerimento({ lead, a, empresa }));
  zip.file('2-Memoria-de-calculo.xlsx', Buffer.from(await memoria({ lead, a })));
  zip.file('3-LEIA-ANTES.txt', roteiro({ lead, a }));
  return { buffer: await zip.generateAsync({ type: 'nodebuffer' }), nome: `${tipo}-${nome}-contrato-${String(lead.reeq?.contrato?.numero || lead.id).replace(/[^\w]+/g, '-')}.zip` };
}
