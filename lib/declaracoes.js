// Declarações para licitação (Word editável), a partir do edital: o sistema lê o PDF, vê quais declarações ele pede
// e monta cada uma com os dados do cliente (razão social, CNPJ, endereço) e da licitação (órgão, modalidade, número).
// Campos que faltam (CPF do representante, cargo…) saem em amarelo para preencher. Textos com base na Lei 14.133/2021.
import { Document, Packer, Paragraph, TextRun, AlignmentType, PageBreak } from 'docx';
import { norm } from './leitordocs.js';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const fmtCnpj = (c) => { const d = String(c || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : String(c || ''); };

// [chave, título, detecção no edital, texto (a empresa "declara, sob as penas da lei, …")]
export const DECLARACOES = [
  ['habilitacao', 'DECLARAÇÃO DE CUMPRIMENTO DOS REQUISITOS DE HABILITAÇÃO', /requisitos de habilitacao|art\.? ?63,? (inciso )?i\b/,
    'que cumpre plenamente os requisitos de habilitação exigidos no edital, nos termos do art. 63, inciso I, da Lei nº 14.133/2021, e que responde pela veracidade das informações prestadas, na forma da lei.'],
  ['custos', 'DECLARAÇÃO DE QUE A PROPOSTA COMPREENDE TODOS OS CUSTOS TRABALHISTAS', /integralidade dos custos|direitos trabalhistas assegurados|art\.? ?63,? ?§ ?1/,
    'que a sua proposta econômica compreende a integralidade dos custos para atendimento dos direitos trabalhistas assegurados na Constituição Federal, nas leis trabalhistas, nas normas infralegais, nas convenções coletivas de trabalho e nos termos de ajustamento de conduta vigentes na data de entrega da proposta, nos termos do art. 63, § 1º, da Lei nº 14.133/2021.'],
  ['menor', 'DECLARAÇÃO DE NÃO EMPREGO DE MENOR', /menor de (dezoito|18)|noturno, perigoso ou insalubre|inciso xxxiii/,
    'que não emprega menor de 18 (dezoito) anos em trabalho noturno, perigoso ou insalubre e não emprega menor de 16 (dezesseis) anos, salvo na condição de aprendiz, a partir de 14 (quatorze) anos, nos termos do art. 7º, inciso XXXIII, da Constituição Federal e do art. 68, inciso VI, da Lei nº 14.133/2021.'],
  ['reserva', 'DECLARAÇÃO DE CUMPRIMENTO DA RESERVA DE CARGOS', /reserva de cargos|pessoa com deficiencia|reabilitado/,
    'que cumpre as exigências de reserva de cargos para pessoa com deficiência e para reabilitado da Previdência Social previstas em lei e em outras normas específicas (art. 93 da Lei nº 8.213/1991), nos termos do art. 63, inciso IV, da Lei nº 14.133/2021.'],
  ['impeditivo', 'DECLARAÇÃO DE INEXISTÊNCIA DE FATO IMPEDITIVO', /fatos? impeditivos?|fatos? supervenientes?/,
    'que até a presente data inexistem fatos impeditivos para a sua habilitação neste processo licitatório, ciente da obrigatoriedade de declarar ocorrências posteriores, e que não está suspensa de licitar nem impedida de contratar com a Administração Pública, nem foi declarada inidônea.'],
  ['independente', 'DECLARAÇÃO DE ELABORAÇÃO INDEPENDENTE DE PROPOSTA', /elaboracao independente/,
    'que a proposta apresentada foi elaborada de maneira independente, que o seu conteúdo não foi, no todo ou em parte, direta ou indiretamente, informado, discutido ou recebido de qualquer outro participante potencial ou de fato desta licitação, e que não tentou, por qualquer meio ou por qualquer pessoa, influir na decisão de qualquer outro participante quanto a participar ou não da licitação.'],
  ['forcado', 'DECLARAÇÃO DE INEXISTÊNCIA DE TRABALHO DEGRADANTE OU FORÇADO', /trabalho degradante|trabalho forcado|analog[oa] (ao|a) de escravo/,
    'que não possui, em sua cadeia produtiva, empregados executando trabalho degradante ou forçado, observando o disposto nos incisos III e IV do art. 1º e no inciso III do art. 5º da Constituição Federal.'],
  ['vinculo', 'DECLARAÇÃO DE INEXISTÊNCIA DE VÍNCULO COM A ADMINISTRAÇÃO', /parentesco|nepotismo|vinculo.{0,60}(servidor|agente publico)|art\.? ?14,? (inciso )?iv/,
    'que não possui em seu quadro societário, de administradores ou de responsáveis técnicos, pessoa que seja agente público do órgão licitante, nem cônjuge, companheiro ou parente em linha reta, colateral ou por afinidade, até o terceiro grau, de agente público que atue na licitação ou na fiscalização ou gestão do contrato, nos termos do art. 14, inciso IV, da Lei nº 14.133/2021.'],
  ['me_epp', 'DECLARAÇÃO DE ENQUADRAMENTO COMO MICROEMPRESA OU EMPRESA DE PEQUENO PORTE', /microempresa|empresa de pequeno porte|lei complementar (n.? ?)?123/,
    'que se enquadra como [MICROEMPRESA / EMPRESA DE PEQUENO PORTE], nos termos do art. 3º da Lei Complementar nº 123/2006, que não se enquadra em nenhuma das vedações do § 4º desse artigo e que, no ano-calendário de realização desta licitação, ainda não celebrou contratos com a Administração Pública cujos valores somados extrapolem a receita bruta máxima admitida para fins de enquadramento como empresa de pequeno porte (art. 4º, § 2º, da Lei nº 14.133/2021), estando apta a usufruir do tratamento favorecido.'],
  ['vistoria', 'DECLARAÇÃO DE CONHECIMENTO DAS CONDIÇÕES LOCAIS', /vistoria|visita tecnica|condicoes (e peculiaridades )?locais/,
    'que tem pleno conhecimento das condições e peculiaridades inerentes à natureza do objeto, inclusive dos locais de execução, assumindo total responsabilidade por esse fato e não utilizando esse motivo para quaisquer reclamações futuras que impliquem ônus para a Administração, nos termos do art. 63, §§ 2º e 3º, da Lei nº 14.133/2021.'],
  ['aceite', 'DECLARAÇÃO DE CONCORDÂNCIA COM OS TERMOS DO EDITAL', /(aceita|concorda|aceitacao|concordancia).{0,50}(termos|condicoes) (do|deste) edital/,
    'que conhece e aceita todas as condições estabelecidas no edital e em seus anexos, e que se submete integralmente às suas disposições.'],
  ['aprendiz', 'DECLARAÇÃO DE CUMPRIMENTO DA COTA DE APRENDIZAGEM', /aprendiz(es|agem)|art\.? ?429/,
    'que cumpre a cota de aprendizagem prevista no art. 429 da Consolidação das Leis do Trabalho, ou que dela está dispensada na forma da lei.'],
  ['tecnico', 'DECLARAÇÃO DE DISPONIBILIDADE DE PESSOAL TÉCNICO, INSTALAÇÕES E EQUIPAMENTOS', /(indicacao|relacao) (do |da |de )?(pessoal|equipe) tecnic|aparelhamento|instalacoes e equipamentos|disponibilidade de (pessoal|equipamentos)/,
    'que disporá, para a execução do objeto, das instalações, do aparelhamento e do pessoal técnico adequados e disponíveis, e indica como responsável técnico [NOME DO RESPONSÁVEL TÉCNICO], registro profissional nº [Nº DO REGISTRO], que participará da execução dos serviços.'],
];
// as que a Lei 14.133 pede em quase todo edital (entram mesmo que o texto não tenha sido lido)
const BASICAS = ['habilitacao', 'custos', 'menor', 'reserva', 'impeditivo', 'independente', 'forcado', 'vinculo'];

/** Quais declarações o edital pede (pelo texto); sem texto suficiente, o pacote básico da Lei 14.133 */
export function exigidas(texto, { porte = '' } = {}) {
  const t = norm(texto);
  const achadas = t.length > 2000 ? DECLARACOES.filter(([, , re]) => re.test(t)).map(([k]) => k) : [];
  const set = new Set([...BASICAS, ...achadas]);
  if (/micro|pequeno porte|\bme\b|\bepp\b/i.test(porte)) set.add('me_epp');
  return { chaves: DECLARACOES.map(([k]) => k).filter((k) => set.has(k)), lidoDoEdital: achadas.length > 0 };
}

function par(partes, { alinhar = AlignmentType.JUSTIFIED, antes = 0, depois = 160, tamanho = 22, negrito = false } = {}) {
  const runs = (Array.isArray(partes) ? partes : [partes]).filter((p) => p !== '' && p != null).flatMap((p) => {
    if (typeof p !== 'string') return [new TextRun({ text: `[${p.campo}]`, bold: true, highlight: 'yellow', size: tamanho, font: 'Arial' })];
    // trechos [ASSIM] dentro do texto viram campo amarelo
    return p.split(/(\[[^\]]+\])/).filter(Boolean).map((s) => (/^\[.+\]$/.test(s)
      ? new TextRun({ text: s, bold: true, highlight: 'yellow', size: tamanho, font: 'Arial' })
      : new TextRun({ text: s, bold: negrito, size: tamanho, font: 'Arial' })));
  });
  return new Paragraph({ children: runs, alignment: alinhar, spacing: { before: antes, after: depois, line: 320 } });
}

/**
 * Gera o Word com as declarações escolhidas. empresa = { razao, cnpj, endereco, cidade, uf, representante };
 * edital = { orgao, modalidade, numero, objeto }.
 */
export async function gerar({ chaves, empresa = {}, edital = {} }) {
  const hoje = new Date(Date.now() - 3 * 3600_000);
  const data = `${hoje.getUTCDate()} de ${MESES[hoje.getUTCMonth()]} de ${hoje.getUTCFullYear()}`;
  const ref = [edital.modalidade, edital.numero && `nº ${edital.numero}`].filter(Boolean).join(' ');
  const filhos = [];
  const lista = DECLARACOES.filter(([k]) => chaves.includes(k));
  lista.forEach(([, titulo, , texto], i) => {
    if (i) filhos.push(new Paragraph({ children: [new PageBreak()] }));
    filhos.push(par([empresa.razao ? String(empresa.razao).toUpperCase() : { campo: 'RAZÃO SOCIAL' }], { alinhar: AlignmentType.CENTER, depois: 0, tamanho: 20, negrito: true }));
    filhos.push(par([empresa.cnpj ? `CNPJ ${fmtCnpj(empresa.cnpj)}` : { campo: 'CNPJ' }, empresa.endereco ? ` · ${empresa.endereco}` : ''], { alinhar: AlignmentType.CENTER, depois: 360, tamanho: 18 }));
    filhos.push(par(['Ao(À) ', edital.orgao || { campo: 'ÓRGÃO LICITANTE' }], { alinhar: AlignmentType.LEFT, depois: 60 }));
    filhos.push(par(['Ref.: ', ref || { campo: 'MODALIDADE E Nº DA LICITAÇÃO' }], { alinhar: AlignmentType.LEFT, depois: 60 }));
    if (edital.objeto) filhos.push(par([`Objeto: ${String(edital.objeto).slice(0, 400)}`], { alinhar: AlignmentType.LEFT, depois: 360, tamanho: 20 }));
    else filhos.push(par([''], { depois: 200 }));
    filhos.push(par([titulo], { alinhar: AlignmentType.CENTER, depois: 360, negrito: true, tamanho: 24 }));
    filhos.push(par([
      empresa.razao || { campo: 'RAZÃO SOCIAL' }, ', inscrita no CNPJ sob o nº ', empresa.cnpj ? fmtCnpj(empresa.cnpj) : { campo: 'CNPJ' },
      ', com sede em ', empresa.endereco || { campo: 'ENDEREÇO COMPLETO' }, ', por intermédio de seu representante legal, ',
      empresa.representante || { campo: 'NOME DO REPRESENTANTE' }, ', portador(a) do CPF nº ', { campo: 'CPF' }, ', DECLARA, sob as penas da lei, ', texto,
    ]));
    filhos.push(par([`${empresa.cidade ? `${empresa.cidade}${empresa.uf ? `/${empresa.uf}` : ''}` : '[CIDADE/UF]'}, ${data}.`], { alinhar: AlignmentType.LEFT, antes: 360, depois: 720 }));
    filhos.push(par(['_______________________________________________'], { alinhar: AlignmentType.CENTER, depois: 0 }));
    filhos.push(par([empresa.representante || { campo: 'NOME DO REPRESENTANTE' }], { alinhar: AlignmentType.CENTER, depois: 0 }));
    filhos.push(par([{ campo: 'CARGO' }, ' · CPF ', { campo: 'CPF' }], { alinhar: AlignmentType.CENTER, depois: 0, tamanho: 20 }));
    filhos.push(par([empresa.razao || { campo: 'RAZÃO SOCIAL' }], { alinhar: AlignmentType.CENTER, depois: 0, tamanho: 20 }));
  });
  const doc = new Document({ creator: empresa.razao || 'Radar Licitações', title: 'Declarações para licitação',
    sections: [{ properties: { page: { margin: { top: 1134, bottom: 1134, left: 1418, right: 1134 } } }, children: filhos }] });
  return Packer.toBuffer(doc);
}
