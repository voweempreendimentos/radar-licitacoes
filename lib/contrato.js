// Contrato de prestação de serviços (Word, editável) entre a sua empresa (CONTRATADA, de "Minha conta → Dados da empresa")
// e a empresa do lead (CONTRATANTE, dados da Receita). Campos que faltam saem em amarelo para preencher.
// Remuneração no êxito, como nas mensagens; obrigação de meio (não promete resultado).
import { Document, Packer, Paragraph, TextRun, AlignmentType, Table, TableRow, TableCell, WidthType, BorderStyle } from 'docx';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const hoje = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const porExtenso = (d) => { const [a, m, dd] = String(d).split('-').map(Number); return `${dd} de ${MESES[m - 1]} de ${a}`; };
const fmtData = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const titulo = (s) => String(s || '').toLowerCase().replace(/(^|\s|\/|-)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (w) => w.toLowerCase()).replace(/\b(Ltda|Me|Epp|Eireli|S\/?a)\b/g, (w) => w.toUpperCase());
const fmtCnpj = (c) => { const d = String(c || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : String(c || ''); };
const NUM = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove', 'vinte',
  'vinte e um', 'vinte e dois', 'vinte e três', 'vinte e quatro', 'vinte e cinco', 'vinte e seis', 'vinte e sete', 'vinte e oito', 'vinte e nove', 'trinta'];
const pctTxt = (p) => { const n = Number(p); const s = String(n).replace('.', ','); return Number.isInteger(n) && NUM[n] ? `${s}% (${NUM[n]} por cento)` : `${s}%`; };

/** Percentual de honorários: o informado, ou o que estiver no preço do serviço em "Sua oferta" (ex.: "20% do valor concedido") */
export function percentualHonorarios(honorarios, sv = {}, cfg = {}) {
  const n = Number(String(honorarios ?? '').replace(',', '.'));
  if (n > 0 && n <= 100) return n;
  const m = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/.exec(`${sv.preco || ''} ${cfg.preco || ''}`);
  return m ? Number(m[1].replace(',', '.')) : null;
}

function par(partes, { alinhar = AlignmentType.JUSTIFIED, antes = 0, depois = 140, tamanho = 22, recuo = 0 } = {}) {
  const runs = (Array.isArray(partes) ? partes.flat() : [partes]).filter((p) => p !== null && p !== undefined && p !== '' && p !== false).map((p) => {
    if (typeof p === 'string') return new TextRun({ text: p, size: tamanho, font: 'Arial' });
    if (p.campo) return new TextRun({ text: `[${p.campo}]`, size: tamanho, font: 'Arial', bold: true, highlight: 'yellow' });
    return new TextRun({ text: p.b ?? p.i, bold: !!p.b, italics: !!p.i, size: tamanho, font: 'Arial' });
  });
  return new Paragraph({ children: runs, alignment: alinhar, spacing: { before: antes, after: depois, line: 300 }, indent: recuo ? { left: recuo } : undefined });
}
const clausula = (t) => par([{ b: t }], { alinhar: AlignmentType.LEFT, antes: 220, depois: 100 });
const ou = (v, campo) => (v ? String(v) : { campo });

// O que a CONTRATADA faz e quando ganha, conforme o serviço do lead
function escopo(lead, sv) {
  const lic = lead.licitacao || {}, c = lead.reeq?.contrato || {};
  const orgao = titulo(lic.orgao), local = [titulo(lic.municipio), lic.uf].filter(Boolean).join('/');
  if (lead.tipo === 'reequilibrio') {
    const contrato = `Contrato nº ${c.numero || '___'}${c.assinatura ? `, assinado em ${fmtData(c.assinatura)}` : ''}, firmado entre a CONTRATANTE e o(a) ${orgao}${local ? ` (${local})` : ''}${c.objeto || lic.objeto ? `, cujo objeto é ${String(c.objeto || lic.objeto).replace(/\s+/g, ' ').trim().replace(/[.;,\s]+$/, '').toLowerCase()}` : ''}`;
    return {
      nome: 'ASSESSORIA PARA REAJUSTE E REEQUILÍBRIO DE CONTRATO ADMINISTRATIVO',
      objeto: `assessoria técnica para o levantamento, o cálculo, a elaboração e o protocolo do(s) pedido(s) de reajuste, repactuação e/ou reequilíbrio econômico-financeiro do ${contrato} ("Contrato Administrativo"), bem como o acompanhamento do processo administrativo até a decisão final do órgão.`,
      tarefas: [
        'analisar o Contrato Administrativo, os termos aditivos e as publicações oficiais, e apurar os valores a que a CONTRATANTE tem direito;',
        'elaborar o requerimento, a memória de cálculo e os demais documentos técnicos necessários, prontos para assinatura e protocolo;',
        'protocolar o pedido junto ao órgão, ou orientar a CONTRATANTE a fazê-lo, dentro dos prazos aplicáveis;',
        'acompanhar o processo administrativo e responder às diligências, pedidos de esclarecimento e correções solicitados pelo órgão;',
        'elaborar recurso administrativo, se o pedido for indeferido no todo ou em parte e houver fundamento para recorrer.',
      ],
      base: 'sobre o total dos valores efetivamente concedidos pelo órgão em razão do trabalho objeto deste contrato, compreendendo (a) as diferenças retroativas pagas e (b) o acréscimo nas parcelas a vencer até o término da vigência do Contrato Administrativo em curso na data da concessão',
      quando: 'à medida que a CONTRATANTE receber os valores do órgão, em até 5 (cinco) dias úteis de cada recebimento, mediante nota fiscal emitida pela CONTRATADA',
      exito: 'Se o órgão não conceder nenhum valor, nada será devido pela CONTRATANTE, nem a título de despesas.',
      documentos: 'cópia do Contrato Administrativo, dos termos aditivos e apostilas, das medições, notas fiscais e comprovantes de recebimento, do contrato social e procuração ou assinatura do representante legal nos documentos a protocolar',
    };
  }
  const ref = lic.objeto ? ` (referência: ${orgao}${local ? ` — ${local}` : ''}, ${String(lic.objeto).replace(/\s+/g, ' ').trim().slice(0, 200).replace(/[.;,\s]+$/, '').toLowerCase()})` : '';
  const vencedor = lead.tipo === 'vencedor';
  return {
    nome: String(sv.nome || 'Assessoria em licitações').toUpperCase(),
    objeto: `prestação de serviços de ${String(sv.nome || 'assessoria em licitações').toLowerCase()}${ref}, conforme descrito a seguir: ${String(sv.texto || '').replace(/^Nós /, '').replace(/\s+/g, ' ').trim()}`,
    tarefas: [
      'executar os serviços descritos no objeto de acordo com o edital e a legislação aplicável;',
      'entregar os documentos e arquivos prontos para assinatura e protocolo, dentro dos prazos da licitação;',
      'corrigir, sem custo adicional, o que o órgão solicitar no trabalho entregue pela CONTRATADA, quantas vezes for necessário.',
    ],
    base: vencedor ? 'sobre o valor do contrato administrativo assinado pela CONTRATANTE com o órgão na licitação de referência' : 'sobre o valor do contrato administrativo que a CONTRATANTE vier a assinar em licitação na qual a CONTRATADA tenha atuado',
    quando: 'em até 10 (dez) dias úteis após o recebimento, pela CONTRATANTE, do primeiro pagamento do órgão, mediante nota fiscal emitida pela CONTRATADA',
    exito: vencedor ? 'Se o órgão não aceitar a proposta ou o contrato não for assinado com a CONTRATANTE, nada será devido.' : 'Se a CONTRATANTE não vencer, nada será devido pela licitação em questão.',
    documentos: 'edital, documentos de habilitação, informações de custos e demais dados necessários à execução dos serviços',
  };
}

/** Gera o .docx. contratada = dados da sua empresa ("Minha conta"); contratante = dados da Receita do lead */
export async function contrato({ lead, contratante = {}, contratada = {}, servico: sv = {}, cfg = {}, honorarios }) {
  const e = escopo(lead, sv);
  const pct = percentualHonorarios(honorarios, sv, cfg);
  const razaoCte = titulo(contratante.razao || lead.empresa);
  const razaoCda = contratada.razao || '';
  const foro = titulo(contratada.cidade || '');
  const filhos = [];
  filhos.push(par([{ b: 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS' }], { alinhar: AlignmentType.CENTER, depois: 0, tamanho: 26 }));
  filhos.push(par([{ b: e.nome }], { alinhar: AlignmentType.CENTER, depois: 360, tamanho: 22 }));
  filhos.push(par('Pelo presente instrumento particular, as partes abaixo qualificadas:'));
  filhos.push(par([{ b: 'CONTRATANTE: ' }, { b: razaoCte }, `, pessoa jurídica de direito privado, inscrita no CNPJ sob o nº ${fmtCnpj(lead.cnpj)}, com sede em `, ou(contratante.endereco, 'endereço completo'),
    ', neste ato representada por ', { campo: 'NOME DO REPRESENTANTE LEGAL' }, ', ', { campo: 'cargo' }, ';'], { recuo: 360 }));
  filhos.push(par([{ b: 'CONTRATADA: ' }, razaoCda ? { b: razaoCda } : { campo: 'RAZÃO SOCIAL DA SUA EMPRESA' }, ', pessoa jurídica de direito privado, inscrita no CNPJ sob o nº ', ou(contratada.cnpj && fmtCnpj(contratada.cnpj), '00.000.000/0000-00'),
    ', com sede em ', ou(contratada.endereco && [contratada.endereco, contratada.cidade && !String(contratada.endereco).toLowerCase().includes(String(contratada.cidade).toLowerCase()) ? contratada.cidade : ''].filter(Boolean).join(', '), 'endereço completo'),
    ', neste ato representada por ', ou(contratada.representante, 'NOME DO REPRESENTANTE LEGAL'), ';'], { recuo: 360 }));
  filhos.push(par('têm entre si justo e contratado o seguinte:', { depois: 120 }));

  let n = 0;
  const C = (t) => { n += 1; filhos.push(clausula(`CLÁUSULA ${['PRIMEIRA', 'SEGUNDA', 'TERCEIRA', 'QUARTA', 'QUINTA', 'SEXTA', 'SÉTIMA', 'OITAVA', 'NONA', 'DÉCIMA', 'DÉCIMA PRIMEIRA', 'DÉCIMA SEGUNDA', 'DÉCIMA TERCEIRA'][n - 1]} — ${t}`)); };

  C('DO OBJETO');
  filhos.push(par(`1.1. O presente contrato tem por objeto a ${e.objeto}`));

  C('DAS OBRIGAÇÕES DA CONTRATADA');
  filhos.push(par('2.1. São obrigações da CONTRATADA:'));
  e.tarefas.forEach((t, i) => filhos.push(par(`${'abcdefg'[i]}) ${t}`, { recuo: 360 })));
  filhos.push(par('2.2. A CONTRATADA executará os serviços com zelo e técnica, mantendo a CONTRATANTE informada sobre o andamento do trabalho.'));

  C('DAS OBRIGAÇÕES DA CONTRATANTE');
  filhos.push(par(`3.1. São obrigações da CONTRATANTE: (a) fornecer, nos prazos solicitados, ${e.documentos}; (b) assinar os documentos a protocolar e informar à CONTRATADA, em até 2 (dois) dias úteis, qualquer comunicação, diligência ou decisão recebida do órgão; (c) informar à CONTRATADA cada valor recebido do órgão em razão do objeto deste contrato; (d) pagar a remuneração na forma da Cláusula Quarta.`));
  filhos.push(par('3.2. A exatidão das informações e documentos fornecidos é de responsabilidade da CONTRATANTE.'));

  C('DA REMUNERAÇÃO');
  filhos.push(par(['4.1. Pelos serviços, a CONTRATANTE pagará à CONTRATADA honorários de êxito de ', pct ? { b: pctTxt(pct) } : { campo: '__% (__ por cento)' }, ` ${e.base}.`]));
  filhos.push(par([`4.2. Os honorários serão pagos ${e.quando}, por PIX ou transferência para `, ou(contratada.banco, 'banco, agência e conta ou chave PIX da CONTRATADA'), '.']));
  filhos.push(par(`4.3. ${e.exito} A CONTRATADA não cobra valor de entrada, mensalidade ou reembolso de despesas.`));
  filhos.push(par('4.4. O atraso no pagamento sujeitará a CONTRATANTE a multa de 2% (dois por cento), juros de 1% (um por cento) ao mês e correção monetária pelo IPCA sobre o valor devido.'));
  filhos.push(par('4.5. Os honorários continuarão devidos se a CONTRATANTE desistir dos serviços após a entrega do trabalho, ou obtiver o resultado diretamente, por si ou por terceiros, valendo-se do trabalho elaborado pela CONTRATADA.'));

  C('DA NATUREZA DOS SERVIÇOS');
  filhos.push(par('5.1. A obrigação da CONTRATADA é de meio: o deferimento depende de decisão do órgão, que não está sob o controle das partes, e por isso a CONTRATADA não garante o resultado. A remuneração no êxito existe justamente para que a CONTRATANTE só pague se houver resultado.'));
  filhos.push(par('5.2. Os serviços são técnicos e administrativos. Se for necessária medida judicial, ela será objeto de contratação à parte, com profissional habilitado.'));

  C('DA CONFIDENCIALIDADE E DOS DADOS');
  filhos.push(par('6.1. As partes manterão sigilo sobre as informações e documentos a que tiverem acesso em razão deste contrato, usando-os somente para a sua execução, e tratarão eventuais dados pessoais conforme a Lei nº 13.709/2018 (LGPD).'));

  C('DA VIGÊNCIA E DA RESCISÃO');
  filhos.push(par('7.1. Este contrato vigora a partir da assinatura até a decisão final do órgão e o pagamento integral dos honorários devidos.'));
  filhos.push(par('7.2. Qualquer das partes poderá rescindi-lo mediante aviso por escrito com 10 (dez) dias de antecedência, ressalvado o disposto no item 4.5.'));

  C('DO FORO');
  filhos.push(par(['8.1. Fica eleito o foro da comarca de ', ou(foro, 'cidade da CONTRATADA'), ' para dirimir as questões decorrentes deste contrato, com renúncia a qualquer outro.']));

  filhos.push(par('E, por estarem de acordo, as partes assinam este contrato em 2 (duas) vias de igual teor, ou eletronicamente.', { antes: 200 }));
  filhos.push(par([ou(foro, 'cidade'), `, ${porExtenso(hoje())}.`], { alinhar: AlignmentType.RIGHT, antes: 200, depois: 500 }));

  const semBorda = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const bloco = (rot, nome, doc) => new TableCell({ width: { size: 50, type: WidthType.PERCENTAGE }, children: [
    par('_________________________________', { alinhar: AlignmentType.CENTER, depois: 0 }),
    par([{ b: rot }], { alinhar: AlignmentType.CENTER, depois: 0, tamanho: 20 }),
    par(nome, { alinhar: AlignmentType.CENTER, depois: 0, tamanho: 20 }),
    par(doc, { alinhar: AlignmentType.CENTER, depois: 300, tamanho: 20 }),
  ] });
  const tabelaAss = (linhas) => new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: { top: semBorda, bottom: semBorda, left: semBorda, right: semBorda, insideHorizontal: semBorda, insideVertical: semBorda }, rows: linhas.map((l) => new TableRow({ children: l })) });
  filhos.push(tabelaAss([[
    bloco('CONTRATANTE', [{ b: razaoCte }], `CNPJ ${fmtCnpj(lead.cnpj)}`),
    bloco('CONTRATADA', razaoCda ? [{ b: razaoCda }] : [{ campo: 'RAZÃO SOCIAL' }], contratada.cnpj ? `CNPJ ${fmtCnpj(contratada.cnpj)}` : [{ campo: 'CNPJ' }]),
  ]]));
  filhos.push(par([{ b: 'Testemunhas:' }], { alinhar: AlignmentType.LEFT, antes: 200, depois: 300, tamanho: 20 }));
  filhos.push(tabelaAss([[bloco('1.', [{ campo: 'nome' }], [{ campo: 'documento' }]), bloco('2.', [{ campo: 'nome' }], [{ campo: 'documento' }])]]));

  const doc = new Document({ creator: razaoCda || 'Radar Licitações', title: `Contrato de prestação de serviços – ${razaoCte}`,
    sections: [{ properties: { page: { margin: { top: 1134, bottom: 1134, left: 1418, right: 1134 } } }, children: filhos }] });
  const nome = `Contrato-servicos-${razaoCte.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}.docx`;
  return { buffer: await Packer.toBuffer(doc), nome, faltando: [!razaoCda && 'razão social', !contratada.cnpj && 'CNPJ', !contratada.endereco && 'endereço', !contratada.representante && 'representante', !contratada.banco && 'dados bancários', !pct && 'percentual'].filter(Boolean) };
}
