// Agente de prospecção: encontra licitações de engenharia/obras que acabaram de ter vencedor (com desconto e,
// de preferência, contrato ainda não assinado), identifica a empresa vencedora, busca o contato público dela
// (cadastro do CNPJ na Receita, via BrasilAPI) e prepara a oferta do serviço de planilhas readequadas.
// O envio é sempre aprovado pelo usuário, um a um, com limite diário e link de descadastro.
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { db, getConfig, setConfig } from './db.js';
import { buscar, itens as itensPncp, resultadosItem, arquivos as arquivosPncp } from './pncp.js';
import { enviarEmail, emailConfigurado, remetenteEmail, verificarEmail, provedorEmail } from './notificar.js';
import { extrairLinhas } from './edital.js';
import { lerAta, lerEventos, eventosDaEmpresa } from './atas.js';
import { tipoOffice } from './tabela.js';
import { SEGMENTOS, ramoDe } from './cadastro.js';
import { abertasPorTermos } from './licitacoes.js';
import { mensagemRadar } from './radarmsg.js';
import * as reeq from './reequilibrio.js';

db.exec(`
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  licitacao_id TEXT NOT NULL,
  cnpj TEXT NOT NULL,
  empresa TEXT,
  licitacao TEXT NOT NULL,          -- resumo da licitação (JSON)
  valor_estimado REAL, valor_homologado REAL, desconto REAL,
  data_resultado TEXT, contrato_assinado INTEGER NOT NULL DEFAULT 0, porte TEXT,
  contato TEXT,                     -- dados públicos do CNPJ (JSON): fantasia, e-mail, telefones, cidade
  contato_buscado INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'novo', -- novo | contatado | respondeu | cliente | descartado
  notas TEXT DEFAULT '',
  orcamento_id INTEGER,             -- prévia da proposta readequada gerada para este lead
  contatado_em TEXT, criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (licitacao_id, cnpj)
);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
CREATE TABLE IF NOT EXISTS leads_bloqueio (chave TEXT PRIMARY KEY, criado_em TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS leads_envios (lead_id INTEGER, canal TEXT, para TEXT, enviado_em TEXT NOT NULL DEFAULT (datetime('now')));
`);

try { db.exec('ALTER TABLE leads ADD COLUMN previa TEXT'); } catch { /* já existe */ }
// desclassificadas/inabilitadas (lidas das atas de sessão)
for (const c of ["tipo TEXT NOT NULL DEFAULT 'vencedor'", 'motivo TEXT', 'ata_url TEXT', 'contato_ata TEXT', 'servico TEXT', 'eventos TEXT']) {
  try { db.exec(`ALTER TABLE leads ADD COLUMN ${c}`); } catch { /* já existe */ }
}
// lance da desclassificada na disputa (lido da ata): valor, posição entre os participantes do item/lote e o menor valor dos outros
// vencedor: a proposta readequada já foi publicada pelo órgão no PNCP? (1 = sim, 0 = ainda não, NULL = não conferido)
for (const c of ['proposta_enviada INTEGER', 'proposta_arquivo TEXT', 'proposta_checada_em TEXT']) {
  try { db.exec(`ALTER TABLE leads ADD COLUMN ${c}`); } catch { /* já existe */ }
}
for (const c of ['lance_item TEXT', 'lance REAL', 'lance_posicao INTEGER', 'lance_participantes INTEGER', 'lance_outro REAL', 'lance_lido INTEGER NOT NULL DEFAULT 0']) {
  try { db.exec(`ALTER TABLE leads ADD COLUMN ${c}`); } catch { /* já existe */ }
}
// leads novos com lance lido antes de guardarmos o item: relê a ata uma vez para saber qual item foi
if (getConfig('lance_item_v1') !== '1') {
  try { db.exec("UPDATE leads SET lance_lido = 0 WHERE lance IS NOT NULL AND lance_item IS NULL AND status = 'novo' AND ata_url IS NOT NULL"); } catch { /* sem leads */ }
  setConfig('lance_item_v1', '1');
}
// reequilíbrio: dados do contrato no PNCP (compra, termos aditivos, cláusula lida no PDF)
try { db.exec('ALTER TABLE leads ADD COLUMN reeq TEXT'); } catch { /* já existe */ }
for (const c of ['msg_id TEXT', 'assunto TEXT']) { try { db.exec(`ALTER TABLE leads_envios ADD COLUMN ${c}`); } catch { /* já existe */ } }
db.exec(`CREATE TABLE IF NOT EXISTS leads_respostas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL, tipo TEXT NOT NULL, -- resposta | sair | voltou
  de TEXT, assunto TEXT, trecho TEXT, data TEXT, chave TEXT UNIQUE, registrado_em TEXT NOT NULL DEFAULT (datetime('now')))`);
db.exec('CREATE INDEX IF NOT EXISTS idx_respostas_lead ON leads_respostas(lead_id)');
db.exec('CREATE TABLE IF NOT EXISTS atas_lidas (licitacao_id TEXT PRIMARY KEY, achados INTEGER NOT NULL DEFAULT 0, lida_em TEXT NOT NULL DEFAULT (datetime(\'now\')))');

/** Qualidade da leitura da planilha: soma dos itens (preço de referência × quantidade) contra o valor estimado */
export function qualidadePrevia(itens, valorEstimado, { resumo = false } = {}) {
  if (resumo) return { qualidade: 'resumo', soma: itens.reduce((t, i) => t + (Number(i.quantidade) || 0) * (Number(i.referencia) || 0), 0), diferenca: null, itens: itens.length };
  const soma = itens.reduce((s, i) => s + (Number(i.quantidade) || 0) * (Number(i.referencia ?? i.precoUnitario) || 0), 0);
  if (itens.length < 5) return { qualidade: 'resumo', soma, diferenca: null, itens: itens.length }; // só o valor global, sem a planilha
  if (!(valorEstimado > 0) || !soma) return { qualidade: 'revisar', soma, diferenca: null, itens: itens.length };
  const diferenca = ((soma - valorEstimado) / valorEstimado) * 100;
  const qualidade = Math.abs(diferenca) <= 2 ? 'boa' : Math.abs(diferenca) <= 15 ? 'revisar' : 'ruim';
  return { qualidade, soma: Math.round(soma * 100) / 100, diferenca: Math.round(diferenca * 10) / 10, itens: itens.length };
}
export function salvarPrevia(id, info) { db.prepare('UPDATE leads SET orcamento_id = ?, previa = ? WHERE id = ?').run(info.orcamentoId, JSON.stringify(info), Number(id)); }

/* ---------- Telefones ---------- */
// O cadastro da Receita guarda muitos celulares no formato antigo (8 dígitos, sem o 9) e mistura fixos.
// O WhatsApp só encontra o celular com o 9 na frente; fixo normalmente não tem WhatsApp.
export function normalizarTelefone(t) {
  let d = String(t || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  if (!/^[1-9][1-9]/.test(d)) return null;                       // DDD válido
  if (d.length === 11 && d[2] === '9') return { numero: d, tipo: 'celular' };
  if (d.length === 10 && '6789'.includes(d[2])) return { numero: `${d.slice(0, 2)}9${d.slice(2)}`, tipo: 'celular', corrigido: true };
  if (d.length === 10 && '2345'.includes(d[2])) return { numero: d, tipo: 'fixo' };
  return null;
}
/** Separa celulares (para WhatsApp) e fixos; celulares primeiro */
export function organizarContato(c) {
  if (!c) return c;
  const vistos = new Set(), celulares = [], fixos = [];
  for (const t of c.telefones || []) {
    const n = normalizarTelefone(t);
    if (!n || vistos.has(n.numero)) continue;
    vistos.add(n.numero);
    (n.tipo === 'celular' ? celulares : fixos).push(n.numero);
  }
  return { ...c, telefones: [...celulares, ...fixos], celulares, fixos };
}

/* ---------- Configuração da oferta ---------- */
/* ---------- Serviços oferecidos e classificação do motivo ---------- */
// Cada empresa recebe o serviço que resolve o problema dela. O texto, o prazo e o preço de cada um ficam em "Sua oferta".
export const SERVICOS = {
  readequada: { nome: 'Proposta readequada', publico: 'Vencedores de obras',
    texto: 'Nós fazemos esse trabalho para a sua empresa: você recebe todos os arquivos prontos para protocolar (PDF assinável e Excel), conferidos item a item com o edital.' },
  habilitacao: { nome: 'Assessoria em habilitação', publico: 'Desclassificadas por documentação',
    gancho: 'Ser inabilitada por documento é perder a licitação no detalhe, depois de todo o trabalho de preço e lance. É o erro mais comum — e o mais fácil de eliminar.',
    texto: 'Nós cuidamos da documentação da sua empresa: montamos e mantemos em dia certidões, atestados, balanço e declarações, e conferimos tudo contra o edital antes de cada licitação.' },
  propostas: { nome: 'Elaboração de propostas e planilhas', publico: 'Desclassificadas por preço ou proposta',
    gancho: 'Proposta recusada por preço ou planilha é contrato deixado na mesa: quase sempre é erro de cálculo ou de formato, que se acerta antes de enviar.',
    texto: 'Nós montamos a proposta e as planilhas de preço da sua empresa de acordo com o edital, com a comprovação de exequibilidade quando o órgão pedir.' },
  edital: { nome: 'Análise de edital e especificação', publico: 'Desclassificadas por motivo técnico',
    gancho: 'Quando o produto não bate com o termo de referência, o problema raramente é o produto: é a leitura do edital. E isso se corrige antes da proposta.',
    texto: 'Nós analisamos o edital antes da proposta e conferimos se o que a sua empresa oferta atende a cada exigência técnica (catálogo, ficha técnica, garantia, amostra).' },
  sessoes: { nome: 'Acompanhamento de sessões e prazos', publico: 'Desclassificadas por prazo',
    gancho: 'O pregoeiro dá poucas horas para responder a uma convocação. Se ninguém está olhando, o contrato vai direto para o próximo colocado.',
    texto: 'Nós acompanhamos as sessões por você e respondemos às convocações e diligências dentro do prazo, com a documentação pronta.' },
  engenharia: { nome: 'Planilhas de engenharia', publico: 'Obras desclassificadas por preço ou planilha',
    gancho: 'Em obra, quem perde por preço quase sempre perdeu na planilha: composição, BDI ou cronograma fora do que o edital pede. É exatamente o que fazemos.',
    texto: 'Nós montamos a planilha orçamentária, as composições de custo unitário, o BDI e o cronograma de acordo com o edital, prontos para protocolar.' },
  iniciar: { nome: 'Começar a vender para o governo', publico: 'Empresas que ainda não participam de licitações',
    gancho: 'Enquanto a sua empresa não está cadastrada, os seus concorrentes estão vendendo para o governo — que compra de tudo, o ano inteiro.',
    texto: 'Nós cuidamos de tudo para a sua empresa começar: cadastro no SICAF e nas plataformas de compras, documentação de habilitação, busca das licitações certas para o seu ramo e a proposta de cada uma.' },
  reequilibrio: { nome: 'Reajuste e reequilíbrio de contratos', publico: 'Empresas com contrato público sem reajuste',
    gancho: 'Muita empresa deixa de pedir o reajuste por falta de tempo ou por achar que o órgão vai negar — e perde dinheiro todo mês. O reajuste anual é direito garantido em lei.',
    texto: 'Nós cuidamos de tudo: levantamos o que a empresa tem a receber, preparamos o pedido completo e acompanhamos junto ao órgão até o valor ser liberado.' },
  contrato: { nome: 'Gestão do contrato', publico: 'Quem acabou de vencer (serviços e fornecimento)',
    gancho: 'Ganhar é metade do caminho: depois vêm a garantia contratual, os documentos para assinar, as medições e notas, os aditivos e o reajuste de cada ano. É aí que muita empresa perde margem — ou leva multa por prazo.',
    texto: 'Nós cuidamos do contrato depois da vitória: garantia contratual, documentos para a assinatura, controle de prazos e entregas, medições e faturamento, aditivos de prazo e valor, e o pedido de reajuste na data certa.' },
  carona: { nome: 'Adesão à ata (carona)', publico: 'Vencedores de registro de preços',
    gancho: 'Uma ata de registro de preços pode ser usada por outros órgãos que compram o mesmo item — é venda nova sem precisar disputar outra licitação.',
    texto: 'Nós levamos a sua ata até outros órgãos que compram o mesmo item e cuidamos dos pedidos de adesão, dentro dos limites que a lei permite para cada ata.' },
  recurso: { nome: 'Recurso e defesa administrativa', publico: 'Desclassificadas que estavam ganhando',
    gancho: 'Nem toda desclassificação é definitiva: falha formal que não muda a proposta pode ser corrigida em diligência, e a decisão do pregoeiro pode ser contestada no recurso — mas o prazo é curto.',
    texto: 'Nós analisamos a ata e o edital e, se houver fundamento, preparamos o recurso ou as contrarrazões dentro do prazo. Também fazemos a defesa em processos de multa e penalidade.' },
  radar: { nome: 'Radar de licitações (mensal)', publico: 'Qualquer empresa que quer vender mais para o governo',
    gancho: 'O governo publica milhares de licitações por semana: quem não acompanha todo dia perde as boas no prazo.',
    texto: 'Todo mês acompanhamos as licitações do seu ramo e região: avisamos as que valem a pena, com o edital resumido, o valor e o prazo de cada uma — você só decide em qual entrar, e nós podemos montar a proposta.' },
  geral: { nome: 'Assessoria em licitações', publico: 'Desclassificadas sem motivo claro',
    gancho: 'Perder por detalhe depois de disputar é o pior jeito de perder. Quase sempre é documento, proposta ou planilha — e dá para não perder a próxima.',
    texto: 'Nós cuidamos disso para a sua empresa: revisamos a documentação de habilitação e montamos a proposta de acordo com o edital, para não perder a próxima por detalhe.' },
};
export const CATEGORIAS = { planilha: 'Não enviou a planilha', documentacao: 'Documentação', preco: 'Preço/proposta', tecnico: 'Técnico', prazo: 'Prazo', sem: 'Outros', vencedor: 'Venceu', empresa: 'Ainda não vende ao governo', reequilibrio: 'Contrato sem reajuste' };

const RE_TECNICO = /cat[aá]logo|ficha t[eé]cnica|especifica[cç]|n[aã]o atende (ao|aos|[aà]s?) (descritivo|termo|especifica|exig[eê]ncias t[eé]cnicas)|marca|modelo|amostra|garantia|produto ofertado|item ofertado|equipamento ofertado|laudo|anvisa|prospecto|descritivo t[eé]cnico/i;
const RE_PRECO = /inexequ|exequibilidade|acima do (valor )?(estimado|or[cç]ado|refer|m[aá]ximo)|pre[cç]o (excessivo|superior|acima|unit[aá]rio superior)|valor (global |unit[aá]rio )?superior|planilha|composi[cç][aã]o de (custo|pre[cç])|\bbdi\b|viabilidade dos pre[cç]os|proposta (readequada|ajustada)|percentual de desconto|valor negativo|desconto superior|propostas? superior(es)? ao|superior(es)? ao (valor )?(estimado|or[cç]ado|refer[eê]ncia|m[aá]ximo)/i;
const RE_DOC = /certid|atestado|acervo|capacidade (t[eé]cnica|operacional)|balan[cç]o|habilita[cç]|documenta[cç]|documentos|sicaf|\bcnd\b|fgts|trabalhist|regularidade|qualifica[cç][aã]o|contrato social|\bcrea\b|\bcau\b|conselho (regional|de classe)|capital social|patrim[oô]nio l[ií]quido|declara[cç][aã]o|alvar[aá]|licen[cç]a|profissiona|respons[aá]vel t[eé]cnico|exig[eê]ncias do edital/i;
const RE_PRAZO = /in[eé]rcia|n[aã]o se manifest|deixou de (enviar|anexar|apresentar|responder)|fora do prazo|prazo (estabelecido|concedido|estipulado)|decorrido o prazo|n[aã]o (enviou|anexou|respondeu)|abandon|n[aã]o compareceu|n[aã]o atendeu (a|[aà]) convoca/i;
// não enviou a planilha / proposta ajustada depois da disputa (perdeu por isso, não por preço)
const NEG_PLANILHA = String.raw`n[aã]o (?:\S+ )?(?:envi|apresent|anex|encaminh|junt|inser|remet|protocol|entreg|reenvi)\w*|deixou de (?:envi|apresent|anex|encaminh|junt|inser|entreg)\w*|aus[eê]ncia d[aoe]s?|sem (?:o )?(?:envio|apresenta[cç][aã]o)|falta d[aoe]s?|in[eé]rcia|n[aã]o atend\w* (?:[aà]|a) (?:convoca|solicita|dilig)\w*|aus[eê]ncia de envio|n[aã]o (?:houve|ocorreu) (?:o )?(?:envio|apresenta)`;
const OBJ_PLANILHA = String.raw`planilhas?|propostas? (?:de pre[cç]os? )?(?:comercia\w+ )?(?:final|readequad\w*|ajustad\w*|atualizad\w*|realinhad\w*|reformulad\w*|adequad\w*|consolidad\w*|definitiv\w*|vencedor\w*)|propostas? (?:de pre[cç]os? )?(?:com )?(?:os )?valores? (?:ajustad|readequad|negociad)\w*|composi[cç](?:[aã]o|[oõ]es) (?:de |dos )?(?:custos?|pre[cç]os?|unit[aá]ri)|\bbdi\b|cronograma|encargos sociais|propostas? (?:de pre[cç]os? )?(?:no|dentro do) prazo|propostas? (?:de pre[cç]os? )?ap[oó]s (?:a |o )?(?:etapa|fase|disputa|lance|negocia)`;
const RE_SEM_PLANILHA = new RegExp(`(?:${NEG_PLANILHA})[^.;]{0,120}?(?:${OBJ_PLANILHA})|(?:${OBJ_PLANILHA})[^.;]{0,60}?(?:n[aã]o (?:foi|foram) (?:\\S+ )?(?:envi|apresent|anex|encaminh|junt|inser)\\w*|n[aã]o (?:envi|apresent|anex|encaminh)\\w*)`, 'i');
// "não enviou a proposta" depois de convocado também conta (no pregão é a proposta ajustada ao lance)
const RE_SEM_PROPOSTA_CONVOCADA = /(n[aã]o (?:\S+ )?(?:envi|apresent|anex|encaminh)\w*|deixou de (?:envi|apresent|anex|encaminh)\w*|aus[eê]ncia d[ae]) (?:a |da |de )?propostas?(?! t[eé]cnica)(?=[^.;]{0,80}(?:prazo|convoca|solicita|sistema|chat|horas|minutos|lance|negocia|arremat))/i;
export const semPlanilha = (motivo) => { const m = String(motivo || ''); return m.length >= 8 && (RE_SEM_PLANILHA.test(m) || RE_SEM_PROPOSTA_CONVOCADA.test(m)); };
const RE_OBRA = /\bobras?\b|reforma|constru[cç]|paviment|engenharia|drenagem|amplia[cç]|recapeament|edifica|saneament|terraplen|asfalt|\bponte|cal[cç]ament/i;

/** Classifica o motivo da desclassificação e sugere o serviço */
export function classificar({ tipo, motivo, objeto }) {
  if (tipo === 'vencedor') {
    // obra: proposta readequada; registro de preços de bens/serviços: levar a ata a outros órgãos; o resto: gestão do contrato
    const o = String(objeto || '');
    return { categoria: 'vencedor', servico: !o.trim() || RE_OBRA.test(o) ? 'readequada' : /registro de pre[cç]o/i.test(o) ? 'carona' : 'contrato' };
  }
  if (tipo === 'empresa') return { categoria: 'empresa', servico: 'iniciar' };
  if (tipo === 'reequilibrio') return { categoria: 'reequilibrio', servico: 'reequilibrio' };
  const m = String(motivo || '');
  const obra = RE_OBRA.test(String(objeto || ''));
  let categoria = 'sem';
  if (m.length >= 8) {
    // a ordem importa: "não enviou a planilha" vem antes de tudo; "não apresentou catálogo no prazo" é técnico; "não apresentou atestado" é documentação
    if (semPlanilha(m)) categoria = 'planilha';
    else if (RE_TECNICO.test(m)) categoria = 'tecnico';
    else if (RE_PRECO.test(m)) categoria = 'preco';
    else if (RE_DOC.test(m)) categoria = 'documentacao';
    else if (RE_PRAZO.test(m)) categoria = 'prazo';
  }
  const servico = { planilha: obra ? 'engenharia' : 'propostas', tecnico: 'edital', preco: obra ? 'engenharia' : 'propostas', documentacao: 'habilitacao', prazo: 'sessoes', sem: 'geral' }[categoria];
  return { categoria, servico };
}

/** Texto, prazo e preço do serviço (o que o usuário escreveu em "Sua oferta" ou o padrão) */
const TEXTOS_ANTIGOS = { reequilibrio: 'Nós preparamos o pedido completo: requerimento fundamentado, memória de cálculo com o índice oficial e o acompanhamento junto ao órgão até a apostila.' };
export function servicoDe(id, cfg = oferta()) {
  const base = SERVICOS[id] || SERVICOS.geral;
  const s = cfg.servicos?.[id] || {};
  const textoSalvo = s.texto === TEXTOS_ANTIGOS[id] ? '' : s.texto; // texto padrão antigo salvo no formulário: usa o novo
  return { id: SERVICOS[id] ? id : 'geral', nome: base.nome, gancho: base.gancho || '', texto: textoSalvo || base.texto,
    prazo: s.prazo ?? '', preco: s.preco ?? '', ativo: s.ativo !== false };
}

/* ---------- Setores (pelo objeto da licitação) ---------- */
export const SETORES = {
  obras: 'Obras e engenharia', servicos: 'Serviços', saude: 'Saúde', alimentacao: 'Alimentação', ti: 'Informática e tecnologia',
  veiculos: 'Veículos, peças e combustível', moveis: 'Móveis e equipamentos', material: 'Outros materiais', outros: 'Outros',
};
// produtos (quando o objeto é compra) e serviços (quando é contratação) de cada setor
const SET_SAUDE_PROD = /medicament|f[aá]rmac|hospitalar|odontol[oó]g|laborat[oó]ri|material m[eé]dico|insumos? (m[eé]dic|hospital|de sa[uú]de|para (a )?sa[uú]de)|enfermagem|cir[uú]rgic|ortop[eé]d|[oó]rtese|pr[oó]tese|vacina|oxig[eê]nio medicinal|curativ|seringa|luva(s)? (de )?procedimento|fralda/i;
const SET_SAUDE_SERV = /servi[cç]os? (m[eé]dic|de sa[uú]de|na [aá]rea d[ae] sa[uú]de|hospitala|ambulatori|odontol|de enfermagem|de fisioterap|de psicolog)|consultas? m[eé]dic|exames? (laborator|de imagem|m[eé]dic|cl[ií]nic)|ultrassom|ultrassonografia|mamografia|tomografia|resson[aâ]ncia|raio[- ]?x|plant[aã]o|hemodi[aá]lise|cirurgias?|procedimentos? (m[eé]dic|cir[uú]rg|hospital)|terapias?|psic[oó]log|fonoaudi|fisioterap|nutricionista|m[eé]dicos?\b/i;
const SET_ALIM = /g[eê]neros aliment|aliment[ií]c|merenda|refei[cç][oõ]es|refei[cç][aã]o|lanche|hortifr|carnes?\b|\bp[aã]es\b|leite|caf[eé]\b|kit aliment|cesta b[aá]sica|[aá]gua mineral|alimenta[cç][aã]o escolar|frutas|verduras/i;
const SET_TI = /inform[aá]tica|software|computador|notebook|impressora|toner|cartucho|tecnologia da informa|rede l[oó]gica|licen[cç]as? de uso|sistemas? (de gest|integrad|informatizad|de informa)|tablet|link de (dados|internet)|acesso [aà] internet|nobreak|projetor|servidor(es)? de (rede|dados)|desenvolvimento de sistema|solu[cç][aã]o tecnol[oó]gica|suporte t[eé]cnico (em|de) inform/i;
const SET_VEIC = /ve[ií]culos?\b|pneus?\b|pe[cç]as (automotiv|mec[aâ]nic|e acess[oó]rios para ve)|combust[ií]vel|combust[ií]veis|gasolina|diesel|etanol|lubrificante|ambul[aâ]ncia|[oô]nibus|caminh[aã]o|motocicleta|m[aá]quinas? (pesad|agr[ií]col|rodovi)|retroescavadeira|motoniveladora|frota|loca[cç][aã]o de (ve[ií]culo|m[aá]quina)|manuten[cç][aã]o (preventiva e corretiva )?(da frota|de ve[ií]culo|mec[aâ]nica)/i;
const SET_MOVEIS = /m[oó]veis|mobili[aá]rio|cadeiras?\b|mesas?\b|arm[aá]rios?|estantes?|eletrodom[eé]st|ar[- ]condicionado|condicionadores de ar|climatizador|equipamentos?|eletroeletr[oô]n|geladeira|refrigerador|fog[aã]o|bebedouro|ventilador/i;
// o objeto COMEÇA com compra/fornecimento (com ou sem "registro de preços para futura e eventual")
const SET_AQUIS = /^(\[[^\]]*\]\s*-\s*)?(pr[eé][- ]?qualifica[cç][aã]o\s*(-|para)?\s*)?((o )?objeto (do presente|da presente|deste|desta)?\s*\w*\s*(é|e) (a )?)?(processo (de|para) )?(registro de pre[cç]os?\s*(para|visando|objetivando)?\s*(a\s+|à\s+|o\s+|as\s+|futura\s+|futuras\s+|e\s+|eventual\s+|eventuais\s+)*)?(aquisi[cç]|fornecimento|compra)/i;

/** Setor de uma licitação pelo texto do objeto */
export function setorDe(objeto) {
  const o = String(objeto || '').replace(/\s+/g, ' ').trim();
  if (o.length < 8) return 'outros';
  if (SET_AQUIS.test(o) || /^.{0,60}?\baquisi[cç](ão|ao|ões|oes)\b/i.test(o) || /^.{0,40}?\b(fornecimento|compra) de\b/i.test(o)) {
    // compra de produtos
    if (SET_SAUDE_PROD.test(o)) return 'saude';
    if (SET_ALIM.test(o)) return 'alimentacao';
    if (SET_VEIC.test(o)) return 'veiculos';
    if (SET_TI.test(o)) return 'ti';
    if (SET_MOVEIS.test(o)) return 'moveis';
    return 'material';
  }
  // contratação de obra ou de serviço (credenciamento, prestação de serviço, locação…)
  if (RE_OBRA.test(o)) return 'obras';
  if (SET_SAUDE_SERV.test(o) || SET_SAUDE_PROD.test(o)) return 'saude';
  if (SET_TI.test(o)) return 'ti';
  if (SET_VEIC.test(o)) return 'veiculos';
  if (SET_ALIM.test(o) || /fornec\w* (de )?(refei|alimenta|merenda|lanche)|preparo (e distribui[cç][aã]o )?de (refei|alimenta)/i.test(o)) return 'alimentacao';
  if (/organiza[cç](ão|oes|ões) da sociedade civil|\boscs?\b|ades[aã]o (a|à) ata|^x+$|chamamento p[uú]blico (para|visando) (a )?sele[cç][aã]o de (entidade|organiza)/i.test(o)) return 'outros';
  return 'servicos';
}

const OFERTA_PADRAO = {
  servicoDesclassificados: 'Nós cuidamos disso para a sua empresa: revisamos a documentação de habilitação e montamos a proposta e as planilhas (custos, BDI e composições) de acordo com o edital, para não perder a próxima por detalhe.',
  desclassificadosEngenharia: false,
  setoresDesclassificados: [], // vazio = todos os setores
  segmentosNovos: [], ufsNovos: [], estoqueNovos: 40,
  reeqValorMinimo: 200000, reeqUfs: [], // reequilíbrio: contratos a partir deste valor; vazio = Brasil todo // novos clientes (cadastro da Receita): vazio = todos
  servico: 'Nós fazemos esse trabalho para a sua empresa: você recebe todos os arquivos prontos para protocolar (PDF assinável e Excel), conferidos item a item com o edital.',
  prazo: 'Entrega em até 24 horas.',
  exito: true,                // "só paga no êxito" nas mensagens
  exitoTexto: {
    vencedor: 'O risco é todo nosso: só recebemos se o órgão aceitar a proposta readequada e o contrato for assinado com a sua empresa. Se não der certo, você não paga nada.',
    desclassificado: 'O risco é todo nosso: só recebemos em caso de vitória. Trabalhamos junto com a sua empresa na próxima licitação e só cobramos se vocês vencerem. Não ganhou, não paga nada.',
    empresa: 'O risco é todo nosso: só recebemos em caso de vitória. Preparamos a sua empresa, disputamos junto e só cobramos quando vocês vencerem a primeira licitação. Até lá, não paga nada.',
    reequilibrio: 'O risco é todo nosso: só recebemos em caso de vitória — um percentual do valor que o órgão efetivamente conceder. Se o reajuste não sair, você não paga nada.',
  },
  garantia: 'Se o órgão pedir qualquer correção no que fizemos, ajustamos sem custo, quantas vezes for preciso.',
  preco: '',
  assinatura: '',
  telefone: '',
  emailResposta: '',
  valorMinimo: 150000,
  descontoMinimo: 5,
  ufs: [],
  incluirAssinados: false,
  limiteDia: 30,
  dias: 45,
  envioAutomatico: false,     // e-mail automático (dias úteis, 8h–18h, espalhado até o limite diário)
  envioTipos: 'ambos',        // ambos | vencedor | desclassificado
  envioContabilidade: false,  // mandar também para e-mails que parecem ser da contabilidade
  lerCaixa: true,             // lê a caixa de entrada (só leitura) para achar respostas, e-mails que voltaram e pedidos de SAIR
  resumoAtivo: true,          // resumo diário por e-mail para o administrador
  resumoHora: 7,
  resumoEmail: '',            // vazio = e-mail da conta do administrador
  resumoWhatsApp: true,       // também no WhatsApp, se o CallMeBot estiver configurado na conta
  followup: false,            // segundo e-mail para quem não respondeu
  followupDias: 5,
  followupTexto: 'Olá, equipe da {empresa}! Retomando a mensagem que enviei em {data} sobre {licitacao}.\n\n{servico}\n\n{exito}\n\nOu seja: vocês não têm nada a perder. É só responder este e-mail{whatsapp}.\n\n{assinatura}',
};
export function oferta() {
  let o;
  try { o = { ...OFERTA_PADRAO, ...JSON.parse(getConfig('prospeccao_oferta') || '{}') }; } catch { o = { ...OFERTA_PADRAO }; }
  // textos padrão de versões anteriores que ficaram gravados ao salvar "Sua oferta" passam para o padrão atual
  if (o.exitoTexto) o.exitoTexto = Object.fromEntries(Object.keys(OFERTA_PADRAO.exitoTexto).map((k) => [k, !o.exitoTexto[k] || /^Você só paga no êxito: cobramos somente/.test(o.exitoTexto[k]) ? OFERTA_PADRAO.exitoTexto[k] : o.exitoTexto[k]]));
  if (/^E tem garantia: se (a planilha ou a documentação|o órgão pedir qualquer correção)/.test(o.garantia || '')) o.garantia = OFERTA_PADRAO.garantia;
  if (/^Olá, equipe da \{empresa\}! (Só retomando|Retomando) a mensagem que enviei em \{data\} sobre \{licitacao\}\.\n\n\{servico\}\n\n(\{exito\}\n\nVocê não tem nada a perder|Faz sentido conversarmos)/.test(o.followupTexto || '')) o.followupTexto = OFERTA_PADRAO.followupTexto;
  if (o.desclassificadosEngenharia && !o.setoresDesclassificados?.length) o.setoresDesclassificados = ['obras'];
  // configuração antiga (um texto para vencedores e um para desclassificadas) vira o texto dos serviços correspondentes
  if (!o.servicos) {
    o.servicos = {};
    if (o.servico && o.servico !== OFERTA_PADRAO.servico) o.servicos.readequada = { texto: o.servico };
    if (o.servicoDesclassificados && o.servicoDesclassificados !== OFERTA_PADRAO.servicoDesclassificados) o.servicos.geral = { texto: o.servicoDesclassificados };
  }
  return o;
}
export function salvarOferta(d = {}) {
  const t = (v, n = 1500) => String(v ?? '').trim().slice(0, n);
  const o = {
    servico: t(d.servico) || OFERTA_PADRAO.servico, servicoDesclassificados: t(d.servicoDesclassificados) || OFERTA_PADRAO.servicoDesclassificados,
    servicos: Object.fromEntries(Object.keys(SERVICOS).map((k) => {
      const x = d.servicos?.[k] || {};
      return [k, { ativo: x.ativo !== false, texto: t(x.texto) && t(x.texto) !== SERVICOS[k].texto ? t(x.texto) : '', prazo: t(x.prazo, 300), preco: t(x.preco, 300) }];
    })),
    desclassificadosEngenharia: false,
    setoresDesclassificados: (Array.isArray(d.setoresDesclassificados) ? d.setoresDesclassificados : []).filter((k) => SETORES[k]).length === Object.keys(SETORES).length
      ? [] : (Array.isArray(d.setoresDesclassificados) ? d.setoresDesclassificados : []).filter((k) => SETORES[k]),
    prazo: t(d.prazo, 300), preco: t(d.preco, 300), assinatura: t(d.assinatura, 500),
    exito: d.exito !== false && d.exito !== 'false', garantia: t(d.garantia ?? OFERTA_PADRAO.garantia, 400),
    exitoTexto: Object.fromEntries(Object.keys(OFERTA_PADRAO.exitoTexto).map((k) => [k, t(d.exitoTexto?.[k], 400) || OFERTA_PADRAO.exitoTexto[k]])),
    telefone: t(d.telefone, 40), emailResposta: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t(d.emailResposta, 200)) ? t(d.emailResposta, 200) : '',
    valorMinimo: Math.max(0, Number(d.valorMinimo) || 0), descontoMinimo: Math.min(90, Math.max(0, Number(d.descontoMinimo) || 0)),
    ufs: (Array.isArray(d.ufs) ? d.ufs : String(d.ufs || '').split(/[\s,;]+/)).map((u) => String(u).toUpperCase()).filter((u) => /^[A-Z]{2}$/.test(u)).slice(0, 27),
    envioAutomatico: !!d.envioAutomatico, envioTipos: ['ambos', 'vencedor', 'desclassificado', 'empresa', 'reequilibrio'].includes(d.envioTipos) ? d.envioTipos : 'ambos',
    segmentosNovos: (Array.isArray(d.segmentosNovos) ? d.segmentosNovos : []).filter((k) => SEGMENTOS[k]).length === Object.keys(SEGMENTOS).length ? []
      : (Array.isArray(d.segmentosNovos) ? d.segmentosNovos : []).filter((k) => SEGMENTOS[k]),
    ufsNovos: (Array.isArray(d.ufsNovos) ? d.ufsNovos : String(d.ufsNovos || '').split(/[\s,;]+/)).map((u) => String(u).toUpperCase()).filter((u) => /^[A-Z]{2}$/.test(u)).slice(0, 27),
    estoqueNovos: Math.min(500, Math.max(0, Number(d.estoqueNovos ?? 40) || 0)),
    reeqValorMinimo: Math.max(0, Number(d.reeqValorMinimo ?? 200000) || 0),
    reeqUfs: (Array.isArray(d.reeqUfs) ? d.reeqUfs : String(d.reeqUfs || '').split(/[\s,;]+/)).map((u) => String(u).toUpperCase()).filter((u) => /^[A-Z]{2}$/.test(u)).slice(0, 27),
    envioContabilidade: !!d.envioContabilidade,
    resumoAtivo: d.resumoAtivo !== false, resumoHora: Math.min(12, Math.max(5, Number(d.resumoHora) || 7)),
    resumoEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t(d.resumoEmail, 200)) ? t(d.resumoEmail, 200) : '', resumoWhatsApp: d.resumoWhatsApp !== false,
    lerCaixa: d.lerCaixa !== false, followup: !!d.followup, followupDias: Math.min(30, Math.max(2, Number(d.followupDias) || 5)),
    followupTexto: t(d.followupTexto, 2000) || OFERTA_PADRAO.followupTexto,
    incluirAssinados: !!d.incluirAssinados, limiteDia: Math.min(200, Math.max(1, Number(d.limiteDia) || 30)), dias: Math.min(180, Math.max(7, Number(d.dias) || 45)),
  };
  setConfig('prospeccao_oferta', JSON.stringify(o));
  return o;
}

/* ---------- Busca de oportunidades ---------- */
// termos usados na busca do PNCP (cada um é uma consulta) e filtro fino no objeto
const TERMOS = ['obra', 'reforma', 'pavimentação', 'construção', 'engenharia', 'drenagem', 'ampliação', 'recapeamento', 'edificação', 'saneamento'];
const RE_ENGENHARIA = /\bobras?\b|reforma|constru[cç]|paviment|engenharia|drenagem|amplia[cç]|recapeament|edifica|saneament|terraplen|asfalt|\bponte|cal[cç]ament|esgot|abasteciment|contenc[aã]o|urbaniza|revitaliza/i;
const RE_FORA = /aquisi[cç][aã]o de|loca[cç][aã]o d|fornecimento de (material|pe[cç]as|combust)|consultoria|elabora[cç][aã]o de projeto|projeto executivo|fiscaliza[cç][aã]o|gerenciamento|software|ve[ií]culo|medicament/i;
// modalidades em que há proposta readequada: concorrência (4, 5) e pregão eletrônico (6) de serviços de engenharia
const MODALIDADES = ['4', '5', '6'];

export const job = { rodando: false, etapa: '', lidas: 0, candidatas: 0, novos: 0, contatos: 0, atas: 0, desclassificados: 0, erro: null, inicio: null, fim: null };

const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const docOk = (ni) => /^\d{14}$/.test(String(ni || '')); // só pessoa jurídica (CPF nunca é usado: LGPD)

async function pool(lista, limite, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: limite }, async () => { while (i < lista.length) { const k = i++; await fn(lista[k]).catch(() => {}); } }));
}

/** Vencedores de uma compra: lê os itens e o resultado de alguns (início, meio e fim — em obra global é o mesmo) */
async function vencedores(l) {
  const lista = await itensPncp(l.orgaoCnpj, l.ano, l.sequencial, { ttlMs: 6 * 3600_000, retries: 3 });
  const comResultado = (lista || []).filter((it) => it.temResultado);
  if (!comResultado.length) return [];
  const amostra = [...new Set([0, Math.floor(comResultado.length / 2), comResultado.length - 1])].map((k) => comResultado[k]);
  const porCnpj = new Map();
  for (const it of amostra) {
    const res = await resultadosItem(l.orgaoCnpj, l.ano, l.sequencial, it.numeroItem, { ttlMs: 6 * 3600_000 }).catch(() => null);
    for (const r of res || []) {
      if (r.motivoCancelamento || !docOk(r.niFornecedor)) continue;
      const v = porCnpj.get(r.niFornecedor) || { cnpj: r.niFornecedor, empresa: r.nomeRazaoSocialFornecedor, porte: { 1: 'ME', 2: 'EPP', 3: 'Demais' }[r.porteFornecedorId] || '', data: r.dataResultado };
      if (r.dataResultado > (v.data || '')) v.data = r.dataResultado;
      porCnpj.set(r.niFornecedor, v);
    }
  }
  return [...porCnpj.values()];
}

/** Dados públicos do CNPJ (Receita Federal): BrasilAPI e, se ela falhar, outras bases abertas da Receita
 *  (minhareceita.org e cnpj.ws). Não guarda sócios (dados pessoais). */
export async function contatoCnpj(cnpj) {
  const cab = { 'User-Agent': 'RadarLicitacoes/1.0', Accept: 'application/json' };
  const tel = (x) => String(x || '').replace(/\D/g, '');
  let d = null, erro = null;
  for (const url of [`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, `https://minhareceita.org/${cnpj}`]) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: cab });
      if (r.status === 404) return { naoEncontrado: true };
      if (r.status === 400) throw Object.assign(new Error('CNPJ inválido'), { definitivo: true });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      d = await r.json(); if (d?.razao_social) break; d = null;
    } catch (e) { if (e.definitivo) throw e; erro = e; }
  }
  if (!d) {
    // cnpj.ws tem outro formato (e limite de 3 consultas por minuto): última tentativa
    try {
      const r = await fetch(`https://publica.cnpj.ws/cnpj/${cnpj}`, { signal: AbortSignal.timeout(20_000), headers: cab });
      if (r.status === 404) return { naoEncontrado: true };
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const w = await r.json(), e = w.estabelecimento || {};
      d = { razao_social: w.razao_social, nome_fantasia: e.nome_fantasia, email: e.email, ddd_telefone_1: `${e.ddd1 || ''}${e.telefone1 || ''}`, ddd_telefone_2: `${e.ddd2 || ''}${e.telefone2 || ''}`,
        municipio: e.cidade?.nome, uf: e.estado?.sigla, cnae_fiscal_descricao: e.atividade_principal?.descricao, descricao_situacao_cadastral: e.situacao_cadastral };
    } catch (e) { throw new Error(`Receita indisponível (${(erro || e).message})`); }
  }
  return {
    razao: d.razao_social || '', fantasia: d.nome_fantasia || '', email: String(d.email || '').toLowerCase(),
    telefones: [tel(d.ddd_telefone_1), tel(d.ddd_telefone_2)].filter((t) => t.length >= 10),
    cidade: d.municipio || '', uf: d.uf || '', atividade: d.cnae_fiscal_descricao || '', situacao: d.descricao_situacao_cadastral || '',
  };
}

/** Cadastro de fornecedores do governo federal (SICAF, dados abertos do Compras.gov.br): e-mail e telefone */
export async function contatoSicaf(cnpj) {
  const u = `https://dadosabertos.compras.gov.br/modulo-fornecedor/1_consultarFornecedor?${new URLSearchParams({ cnpj, ativo: 'true', pagina: '1' })}`;
  const r = await fetch(u, { signal: AbortSignal.timeout(40_000), headers: { 'User-Agent': 'RadarLicitacoes/1.0', Accept: 'application/json' } });
  if (!r.ok) throw new Error(`SICAF HTTP ${r.status}`);
  const x = ((await r.json())?.resultado || [])[0];
  if (!x) return null;
  return { email: String(x.email || '').trim().toLowerCase(), telefone: String(x.telefone || '').replace(/\D/g, ''), fantasia: x.nomeFantasia || '', habilitado: x.statusHabilitacaoGeral || '' };
}

/* ---------- CNPJ com dígito errado (digitado errado na ata ou lido errado do PDF) ---------- */
export function cnpjValido(c) {
  const d = String(c || '').replace(/\D/g, '');
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  return d.slice(12) === dvCnpj(d.slice(0, 12));
}
export function dvCnpj(base12) {
  const n = String(base12).split('').map(Number), calc = (arr, pesos) => { const s = arr.reduce((t, x, i) => t + x * pesos[i], 0) % 11; return s < 2 ? 0 : 11 - s; };
  const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], d1 = calc(n, p1), d2 = calc([...n, d1], [6, ...p1]);
  return `${d1}${d2}`;
}
const palavrasNome = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/^\d+\s*[º°ª]?\s*/, '')
  .split(/[^A-Z0-9]+/).filter((w) => w.length >= 3 && !/^(LTDA|EIRELI|COMERCIO|SERVICOS|EPP|DOS|DAS|COM|PARA)$/.test(w));
const mesmoNome = (a, b) => { const x = palavrasNome(a), y = new Set(palavrasNome(b)); return x.length > 0 && x.slice(0, 2).every((w) => y.has(w)); };
/** Tenta achar o CNPJ certo: outro lead com a mesma raiz e o mesmo nome, ou o dígito recalculado conferido na Receita */
async function corrigirCnpj(cnpj, empresa) {
  const d = String(cnpj).replace(/\D/g, '');
  if (d.length !== 14) return null;
  const irmao = db.prepare('SELECT cnpj, empresa FROM leads WHERE substr(cnpj, 1, 8) = ? AND cnpj <> ?').all(d.slice(0, 8), d).find((x) => cnpjValido(x.cnpj) && mesmoNome(empresa, x.empresa));
  if (irmao) return { cnpj: irmao.cnpj, receita: null };
  const cand = d.slice(0, 12) + dvCnpj(d.slice(0, 12));
  const receita = await contatoCnpj(cand).catch(() => null);
  if (receita?.razao && mesmoNome(empresa, receita.razao)) return { cnpj: cand, receita };
  return null;
}

/** Junta as fontes: SICAF (mais atualizado), Receita (BrasilAPI) e o que veio na ata. Não guarda sócios (dados pessoais). */
export async function montarContato(cnpj, contatoAta) {
  const [receita, sicaf] = await Promise.all([contatoCnpj(cnpj).catch(() => null), contatoSicaf(cnpj).catch(() => undefined)]);
  if (!receita && sicaf === undefined) throw new Error('nenhuma fonte respondeu');
  const ata = contatoAta ? JSON.parse(contatoAta) : {};
  const c = { ...(receita || {}) };
  const email = sicaf?.email || c.email || ata.email || '';
  c.email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.toLowerCase() : '';
  c.emailFonte = sicaf?.email ? 'SICAF' : c.email ? 'ata' : '';
  c.emailContador = /contab|contador|escritorio/i.test(c.email);
  c.telefones = [sicaf?.telefone, ...(c.telefones || []), String(ata.telefone || '').replace(/\D/g, '')].filter((t) => t && t.length >= 10);
  if (!c.fantasia && sicaf?.fantasia) c.fantasia = sicaf.fantasia;
  c.sicaf = sicaf ? (sicaf.habilitado || 'cadastrada') : (sicaf === null ? 'não cadastrada' : 'não consultado');
  // cadastro da Receita importado na própria base (quando a empresa estiver nele)
  try {
    const loc = db.prepare('SELECT email, telefone, telefone2, fantasia FROM cadastro_empresas WHERE cnpj = ?').get(cnpj);
    if (loc) {
      c.telefones.push(...[loc.telefone, loc.telefone2].map((t) => String(t || '').replace(/\D/g, '')).filter((t) => t.length >= 10));
      if (!c.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loc.email || '')) { c.email = loc.email.toLowerCase(); c.emailFonte = 'Receita'; }
      if (!c.fantasia && loc.fantasia) c.fantasia = loc.fantasia;
    }
  } catch { /* sem cadastro importado */ }
  // site da empresa (pelo domínio do e-mail): WhatsApp, telefones, e-mails e Instagram publicados pela própria empresa
  const emails = [sicaf?.email, receita?.email, ata.email].map((e) => String(e || '').toLowerCase()).filter(Boolean);
  const dominio = emails.map(dominioEmpresa).find(Boolean);
  if (dominio && !organizarContato(c).celulares.length) {
    const site = await Promise.race([contatoDoSite(dominio).catch(() => null), new Promise((ok) => setTimeout(() => ok(null), 20_000))]); // no máximo 20 s
    if (site) {
      c.site = site.site; if (site.instagram) c.instagram = site.instagram;
      c.telefones.unshift(...site.whatsapp); c.telefones.push(...site.telefones);
      const melhor = site.emails.sort((a, b) => Number(/licita|comercial|contato|vendas/.test(b)) - Number(/licita|comercial|contato|vendas/.test(a)))[0];
      if (melhor && (!c.email || c.emailContador)) { c.email = melhor; c.emailFonte = 'site'; c.emailContador = false; }
      c.whatsappSite = site.whatsapp.length > 0;
    }
  }
  c.fontes = 3;
  return c;
}

/* ---------- Site da empresa ---------- */
const PROVEDORES_SITE = /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|bol|uol|terra|ig|globo|globomail|r7|zipmail|icloud|me|aol|protonmail|proton|gmx|zoho|yandex|mail|email|oi|veloxmail|brturbo|pop|superig|click21|ibest|itelefonica|sercomtel|onda)\./i;
/** Domínio próprio da empresa a partir do e-mail (não serve gmail/hotmail nem escritório de contabilidade) */
export function dominioEmpresa(email) {
  const d = String(email || '').toLowerCase().split('@')[1] || '';
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) || PROVEDORES_SITE.test(d) || /contab|contador|escritorio|assessoria/.test(d)) return null;
  return d;
}
// só endereços públicos: o domínio vem de cadastro público e poderia apontar para a rede interna do servidor
async function hostPublico(host) {
  const { lookup } = await import('node:dns/promises');
  const ips = await lookup(host, { all: true }).catch(() => []);
  if (!ips.length) return false;
  return ips.every(({ address: a }) => !/^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|f[cd]|fe80:|::ffff:(10|127|192\.168|169\.254)\.)/i.test(a));
}
async function baixarPagina(url, saltos = 3) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol) || !(await hostPublico(u.hostname))) return null;
  const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'Mozilla/5.0 (RadarLicitacoes/1.0)', Accept: 'text/html' } });
  if (r.status >= 300 && r.status < 400 && r.headers.get('location') && saltos > 0) return baixarPagina(new URL(r.headers.get('location'), u).href, saltos - 1);
  if (!r.ok || !/html/i.test(r.headers.get('content-type') || '')) return null;
  const txt = (await r.text()).slice(0, 1_500_000);
  return { url: r.url || u.href, html: txt };
}
/** Lê a página inicial e a de contato do site: links de WhatsApp, telefones, e-mails do domínio e o Instagram */
export function extrairContatosHtml(html, dominio) {
  const h = String(html || '').replace(/&amp;/g, '&');
  const whatsapp = [...h.matchAll(/(?:wa\.me\/|whatsapp\.com\/send\/?\?(?:[^"'\s]*&)?phone=|api\.whatsapp\.com\/send\?(?:[^"'\s]*&)?phone=)\+?(\d{10,13})/gi)].map((m) => m[1]);
  const telefones = [...h.matchAll(/href=["']tel:([+\d\s().-]{10,20})["']/gi)].map((m) => m[1].replace(/\D/g, ''));
  const base = dominio.replace(/^www\./, '');
  const emails = [...new Set([...h.matchAll(/[a-z0-9._%+-]+@([a-z0-9.-]+\.[a-z]{2,})/gi)].filter((m) => m[1].toLowerCase().endsWith(base)).map((m) => m[0].toLowerCase()))]
    .filter((e) => !/\.(png|jpe?g|gif|webp|svg)$/.test(e)).slice(0, 5);
  const ig = /instagram\.com\/(?!p\/|reel|explore|sharer|accounts|stories)([a-z0-9_.]{2,30})/i.exec(h);
  return { whatsapp: [...new Set(whatsapp)], telefones: [...new Set(telefones)], emails, instagram: ig ? `https://instagram.com/${ig[1].replace(/\.$/, '')}` : '' };
}
export async function contatoDoSite(dominio) {
  const out = { site: '', whatsapp: [], telefones: [], emails: [], instagram: '' };
  let inicial = null;
  for (const u of [`https://${dominio}`, `https://www.${dominio}`, `http://${dominio}`]) { inicial = await baixarPagina(u).catch(() => null); if (inicial) break; }
  if (!inicial) return null;
  out.site = new URL(inicial.url).origin;
  const juntar = (x) => { out.whatsapp.push(...x.whatsapp); out.telefones.push(...x.telefones); out.emails.push(...x.emails); out.instagram ||= x.instagram; };
  juntar(extrairContatosHtml(inicial.html, dominio));
  if (!out.whatsapp.length) {
    // página de contato: o link que o próprio site oferece, ou os endereços mais comuns
    const link = /href=["']([^"'#]*(?:contato|fale-conosco|contact)[^"'#]*)["']/i.exec(inicial.html)?.[1];
    for (const u of [link && new URL(link, out.site).href, `${out.site}/contato`, `${out.site}/fale-conosco`].filter(Boolean).slice(0, 2)) {
      if (new URL(u).hostname.replace(/^www\./, '') !== new URL(out.site).hostname.replace(/^www\./, '')) continue;
      const p = await baixarPagina(u).catch(() => null);
      if (p) { juntar(extrairContatosHtml(p.html, dominio)); if (out.whatsapp.length) break; }
    }
  }
  out.whatsapp = [...new Set(out.whatsapp)]; out.telefones = [...new Set(out.telefones)]; out.emails = [...new Set(out.emails)];
  return out;
}

/** Contato do lead; se o CNPJ tiver dígito errado e der para achar o certo, corrige o lead (quando não duplica outro) */
async function contatoComCorrecao(p) {
  if (cnpjValido(p.cnpj)) return montarContato(p.cnpj, p.contato_ata);
  const emp = p.empresa ?? db.prepare('SELECT empresa FROM leads WHERE id = ?').get(p.id)?.empresa;
  const certo = await corrigirCnpj(p.cnpj, emp);
  if (!certo) {
    const c = await montarContato(p.cnpj, p.contato_ata).catch(() => ({ telefones: [], email: '', fontes: 2 }));
    return { ...c, cnpjInvalido: true };
  }
  const c = { ...(await montarContato(certo.cnpj, p.contato_ata)), cnpjCorrigido: { de: p.cnpj, para: certo.cnpj } };
  const lid = db.prepare('SELECT licitacao_id FROM leads WHERE id = ?').get(p.id)?.licitacao_id;
  const dup = db.prepare('SELECT id FROM leads WHERE licitacao_id = ? AND cnpj = ?').get(lid, certo.cnpj);
  if (!dup) db.prepare('UPDATE leads SET cnpj = ? WHERE id = ?').run(certo.cnpj, p.id);
  else { mesclarLeads(p.id, dup.id, c); c.mescladoEm = dup.id; }
  return c;
}

/** A mesma empresa na mesma licitação, duas vezes (uma com o CNPJ errado da ata): vira um lead só.
 *  Fica o de CNPJ certo, com o melhor lance/motivo dos dois, o status mais avançado e todo o histórico. */
const ORDEM_STATUS = { novo: 0, descartado: 0, contatado: 1, respondeu: 2, cliente: 3 };
export function mesclarLeads(errId, certoId, contato = null) {
  const e = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(errId)), k = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(certoId));
  if (!e || !k || e.id === k.id) return null;
  db.exec('BEGIN');
  try {
    const melhorLance = e.lance != null && (k.lance == null || (e.lance_posicao ?? 99) < (k.lance_posicao ?? 99));
    const motivoMelhor = (semPlanilha(e.motivo) && !semPlanilha(k.motivo)) || (!k.motivo && e.motivo);
    const set = {};
    if (melhorLance) Object.assign(set, { lance: e.lance, lance_posicao: e.lance_posicao, lance_participantes: e.lance_participantes, lance_outro: e.lance_outro, lance_item: e.lance_item });
    if (melhorLance || motivoMelhor) Object.assign(set, { tipo: e.tipo, motivo: e.motivo, ata_url: e.ata_url || k.ata_url });
    if ((ORDEM_STATUS[e.status] ?? 0) > (ORDEM_STATUS[k.status] ?? 0)) Object.assign(set, { status: e.status, contatado_em: e.contatado_em || k.contatado_em });
    if (e.notas && e.notas !== k.notas) set.notas = [k.notas, e.notas].filter(Boolean).join('\n');
    if (contato) Object.assign(set, { contato: JSON.stringify(contato), contato_buscado: 1 });
    else if (!k.contato && e.contato) set.contato = e.contato;
    if (e.servico && !k.servico) set.servico = e.servico;
    if (e.eventos && !k.eventos) set.eventos = e.eventos;
    const cols = Object.keys(set);
    if (cols.length) db.prepare(`UPDATE leads SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => set[c]), k.id);
    // histórico: envios, respostas, funil e notas passam para o lead que fica
    const existe = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
    for (const t of ['leads_envios', 'leads_respostas', 'crm_notas', 'clientes', 'cadastro_empresas']) if (existe(t)) db.prepare(`UPDATE ${t} SET lead_id = ? WHERE lead_id = ?`).run(k.id, e.id);
    if (existe('crm')) {
      if (!db.prepare('SELECT 1 FROM crm WHERE lead_id = ?').get(k.id)) db.prepare('UPDATE crm SET lead_id = ? WHERE lead_id = ?').run(k.id, e.id);
      db.prepare('DELETE FROM crm WHERE lead_id = ?').run(e.id);
    }
    db.prepare('DELETE FROM leads WHERE id = ?').run(e.id);
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return k.id;
}

async function buscarContatos(limite = 60) {
  const pend = db.prepare('SELECT id, cnpj, empresa, contato_ata FROM leads WHERE contato_buscado <= 0 AND contato_buscado > -3 ORDER BY id DESC LIMIT ?').all(limite);
  const salvar = db.prepare('UPDATE leads SET contato = ?, contato_buscado = 1 WHERE id = ?');
  const falhou = db.prepare('UPDATE leads SET contato_buscado = contato_buscado - 1 WHERE id = ?');
  for (const p of pend) {
    try { salvar.run(JSON.stringify(await contatoComCorrecao(p)), p.id); job.contatos++; }
    catch { falhou.run(p.id); } // tenta de novo numa próxima rodada (até ficar muito negativo)
    await new Promise((r) => setTimeout(r, 1200)); // respeita os serviços públicos (≈1 consulta/s)
  }
  db.prepare('UPDATE leads SET contato_buscado = 1 WHERE contato_buscado <= -3').run();
}

// leads novos sem celular buscados antes das novas fontes (site da empresa, outras bases da Receita) voltam para a fila uma vez
for (const x of db.prepare("SELECT id, contato FROM leads WHERE status = 'novo' AND contato_buscado = 1 AND contato IS NOT NULL AND COALESCE(json_extract(contato, '$.fontes'), 0) < 3 AND json_extract(contato, '$.manual') IS NULL").all()) {
  if (!organizarContato(JSON.parse(x.contato)).celulares.length) db.prepare('UPDATE leads SET contato_buscado = 0 WHERE id = ?').run(x.id);
}
// nomes lidos da ata com a posição na frente ("6º EMPRESA LTDA")
for (const x of db.prepare("SELECT id, empresa FROM leads WHERE empresa GLOB '[0-9]*' ").all()) {
  const limpo = String(x.empresa).replace(/^\s*\d{1,3}\s*[º°ª]\s*(lugar|colocad[oa])?\s*[-–:]?\s*/i, '');
  if (limpo !== x.empresa && limpo.length >= 4) db.prepare('UPDATE leads SET empresa = ? WHERE id = ?').run(limpo, x.id);
}
// leads com CNPJ de dígito errado (buscados antes da correção) voltam para a fila uma vez
for (const x of db.prepare("SELECT id, cnpj, contato FROM leads WHERE contato_buscado = 1 AND (contato IS NULL OR json_extract(contato, '$.cnpjInvalido') IS NULL)").all()) {
  if (!cnpjValido(x.cnpj)) db.prepare('UPDATE leads SET contato_buscado = 0 WHERE id = ?').run(x.id);
}
// leads com contato buscado antes do SICAF voltam para a fila (uma vez; depois ficam com fontes = 2)
db.exec("UPDATE leads SET contato_buscado = 0 WHERE contato_buscado = 1 AND (contato IS NULL OR json_extract(contato, '$.fontes') IS NULL)");

/** Atualiza os contatos pendentes fora da busca diária (chamado de hora em hora pelo servidor) */
export async function contatosPendentes(limite = 80) {
  if (job.rodando || job.contatosRodando) return;
  job.contatosRodando = true;
  try { await buscarContatos(limite); } finally { job.contatosRodando = false; }
}

/** Atualiza na hora o contato de um lead buscado antes do SICAF (ao abrir a mensagem) */
export async function garantirContato(id) {
  const r = db.prepare('SELECT id, cnpj, empresa, contato, contato_ata FROM leads WHERE id = ?').get(Number(id));
  if (!r) return;
  const atual = r.contato ? JSON.parse(r.contato) : null;
  if (atual?.fontes >= 3 && (cnpjValido(r.cnpj) || atual.cnpjInvalido)) return;
  try {
    const c = await contatoComCorrecao(r);
    if (c.mescladoEm) return c.mescladoEm; // virou um lead só com o de CNPJ certo
    // preserva o que o usuário digitou à mão
    if (atual?.manual?.email) c.email = atual.email;
    if (atual?.manual?.telefone) c.telefones = [...(atual.telefones || []).slice(0, 1), ...c.telefones];
    db.prepare('UPDATE leads SET contato = ?, contato_buscado = 1 WHERE id = ?').run(JSON.stringify({ ...c, manual: atual?.manual }), r.id);
  } catch { /* fica com o que já tinha */ }
}

/** Procura vencedores recentes de obras e serviços de engenharia e cria os leads */
export { procurarDesclassificados };
/* ---------- Novos clientes: empresas do cadastro da Receita que não estão no SICAF ---------- */
export const novos = { rodando: false, ultima: null, checadas: 0, jaFornecem: 0, criadas: 0, erro: null };
export function estadoCadastro() {
  const r = db.prepare('SELECT COUNT(*) total, SUM(sicaf = 1) fornecem, SUM(lead_id IS NOT NULL) leads FROM cadastro_empresas').get();
  return { total: r.total || 0, jaFornecem: r.fornecem || 0, leads: r.leads || 0, mes: getConfig('cadastro_mes') || '', importadoEm: Number(getConfig('cadastro_importado') || 0) || null, novos: { ...novos } };
}
/**
 * Separa as próximas empresas para contato: sorteia no cadastro (ramos e estados de "Sua oferta"), consulta o SICAF
 * e só vira oportunidade quem NÃO é fornecedor do governo federal. Devagar de propósito (1 consulta por segundo).
 */
export async function prepararEmpresas(quantas = 30) {
  if (novos.rodando) return novos;
  const cfg = oferta();
  Object.assign(novos, { rodando: true, checadas: 0, jaFornecem: 0, criadas: 0, erro: null });
  try {
    const where = ['lead_id IS NULL', 'sicaf IS NULL', 'razao IS NOT NULL'], args = [];
    if (cfg.segmentosNovos?.length) { where.push(`segmento IN (${cfg.segmentosNovos.map(() => '?').join(',')})`); args.push(...cfg.segmentosNovos); }
    if (cfg.ufsNovos?.length) { where.push(`uf IN (${cfg.ufsNovos.map(() => '?').join(',')})`); args.push(...cfg.ufsNovos); }
    // sorteio barato numa tabela grande: começa num CNPJ aleatório e segue em ordem
    const inicio = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
    let cands = db.prepare(`SELECT * FROM cadastro_empresas WHERE ${where.join(' AND ')} AND cnpj >= ? ORDER BY cnpj LIMIT ?`).all(...args, inicio, quantas * 3);
    if (cands.length < quantas) cands = cands.concat(db.prepare(`SELECT * FROM cadastro_empresas WHERE ${where.join(' AND ')} AND cnpj < ? ORDER BY cnpj LIMIT ?`).all(...args, inicio, quantas * 3));
    const marcar = db.prepare("UPDATE cadastro_empresas SET sicaf = ?, sicaf_em = datetime('now'), lead_id = ? WHERE cnpj = ?");
    const ins = db.prepare(`INSERT OR IGNORE INTO leads (licitacao_id, cnpj, empresa, licitacao, data_resultado, tipo, porte, contato, contato_buscado, lance_lido)
      VALUES ('cadastro', ?, ?, ?, date('now'), 'empresa', ?, ?, 1, 1)`);
    const bloqueado = db.prepare('SELECT 1 FROM leads_bloqueio WHERE chave IN (?, ?)');
    const munNome = db.prepare('SELECT nome FROM cadastro_municipios WHERE codigo = ?');
    for (const c of cands) {
      if (novos.criadas >= quantas) break;
      if (bloqueado.get(c.cnpj, c.email)) { marcar.run(1, null, c.cnpj); continue; }
      let sicaf;
      try { sicaf = await contatoSicaf(c.cnpj); } catch (e) { novos.erro = `SICAF: ${e.message}`; break; } // fora do ar: tenta na próxima hora
      novos.checadas++;
      await new Promise((ok) => setTimeout(ok, 1000));
      if (sicaf) { novos.jaFornecem++; marcar.run(1, null, c.cnpj); continue; }
      const municipio = munNome.get(c.municipio)?.nome || '';
      const lic = { objeto: `${SEGMENTOS[c.segmento]?.nome || ''}${ramoDe(c.cnae) ? ` · ${ramoDe(c.cnae).rotulo}` : ''}`, segmento: c.segmento, cnae: c.cnae, municipio, uf: c.uf,
        orgao: '', abertura: c.abertura, capital: c.capital };
      const contato = { fantasia: c.fantasia || '', razao: c.razao, email: c.email, emailFonte: 'Receita', emailContador: /contab|contador|escritorio/i.test(c.email),
        telefones: [c.telefone, c.telefone2].filter(Boolean), cidade: municipio, uf: c.uf, fontes: 2, sicaf: 'não cadastrada' };
      const r = ins.run(c.cnpj, c.razao, JSON.stringify(lic), c.porte || '', JSON.stringify(contato));
      const id = r.changes ? Number(r.lastInsertRowid) : db.prepare("SELECT id FROM leads WHERE licitacao_id = 'cadastro' AND cnpj = ?").get(c.cnpj)?.id;
      marcar.run(0, id || null, c.cnpj);
      if (r.changes) novos.criadas++;
    }
  } catch (e) { novos.erro = e.message; } finally { novos.rodando = false; novos.ultima = new Date().toISOString(); }
  return novos;
}
/** Mantém um estoque de empresas novas prontas para contato (chamado de hora em hora) */
export async function manterEstoqueNovos() {
  const cfg = oferta();
  if (!cfg.estoqueNovos || !servicoDe('iniciar', cfg).ativo) return;
  if (!db.prepare('SELECT 1 FROM cadastro_empresas LIMIT 1').get()) return;
  const n = db.prepare("SELECT COUNT(*) n FROM leads WHERE tipo = 'empresa' AND status = 'novo'").get().n;
  if (n < cfg.estoqueNovos) await prepararEmpresas(Math.min(50, cfg.estoqueNovos - n));
}

/* ---------- Vencedores: a proposta readequada já foi enviada? ---------- */
// arquivos que o órgão publica no PNCP depois do resultado com a proposta final do vencedor
const RE_PROPOSTA_FINAL = /(proposta|planilha|cronograma|bdi|encargos|composi[cç])[\s_-]*.*(readequad|ajustad|final|vencedor|reformulad|realinhad|adequad|atualizad|consolidad)/i;
const RE_NAO_PROPOSTA = /edital|termo[\s_-]*de[\s_-]*refer|^tr[\s_-]|or[cç]amento[\s_-]*(base|estimativo|referencial|sint[eé]tico)|modelo|minuta|estudo|projeto|memorial|aviso|errata|impugna/i;
const RE_CONTRATO = /(^|[^a-z])contrato(?![\s_-]*social)/i;
/** Olha os arquivos da compra: proposta final publicada depois do resultado, ou contrato já publicado */
export function propostaPublicada(arqs, dataResultado) {
  const desde = dataResultado ? new Date(Date.parse(String(dataResultado).slice(0, 10)) - 86400_000).toISOString().slice(0, 10) : '';
  const depois = (a) => !desde || !a.data || String(a.data).slice(0, 10) >= desde;
  const nome = (a) => decodeURIComponent(String(a.titulo || '')).replace(/_/g, ' ').trim();
  const contrato = arqs.find((a) => depois(a) && RE_CONTRATO.test(nome(a)) && !/minuta|modelo/i.test(nome(a)) || /^contrato$/i.test(String(a.tipo || '')));
  const proposta = arqs.find((a) => depois(a) && RE_PROPOSTA_FINAL.test(nome(a)) && !RE_NAO_PROPOSTA.test(nome(a)));
  const a = proposta || contrato;
  return a ? { enviada: true, contrato: !proposta, titulo: nome(a), url: a.url, data: a.data || null } : { enviada: false };
}
/** Confere os vencedores ainda não marcados (de 12 em 12 horas cada um) */
export async function verificarPropostas(limite = 40) {
  const pend = db.prepare(`SELECT id, licitacao, data_resultado FROM leads WHERE tipo = 'vencedor' AND status IN ('novo', 'contatado') AND COALESCE(proposta_enviada, 0) = 0
    AND (proposta_checada_em IS NULL OR proposta_checada_em < datetime('now', '-12 hours')) ORDER BY proposta_checada_em IS NOT NULL, proposta_checada_em LIMIT ?`).all(limite);
  const upd = db.prepare("UPDATE leads SET proposta_enviada = ?, proposta_arquivo = ?, proposta_checada_em = datetime('now'), contrato_assinado = MAX(contrato_assinado, ?) WHERE licitacao_id = (SELECT licitacao_id FROM leads WHERE id = ?) AND tipo = 'vencedor'");
  let enviadas = 0;
  for (const r of pend) {
    const lic = JSON.parse(r.licitacao);
    let arqs;
    try { arqs = (await arquivosPncp(lic.orgaoCnpj, lic.ano, lic.sequencial)) || []; } catch { continue; } // PNCP fora: tenta na próxima
    const p = propostaPublicada(arqs, r.data_resultado);
    upd.run(p.enviada ? 1 : 0, p.enviada ? JSON.stringify({ titulo: p.titulo, url: p.url, data: p.data, contrato: p.contrato }) : null, p.contrato ? 1 : 0, r.id);
    if (p.enviada) enviadas++;
  }
  return { conferidos: pend.length, enviadas };
}

/** Completa o lance das desclassificadas encontradas antes desta leitura existir (relê cada ata uma vez) */
export async function completarLances(limite = 60) {
  const pendentes = db.prepare("SELECT DISTINCT ata_url FROM leads WHERE tipo <> 'vencedor' AND lance_lido = 0 AND ata_url IS NOT NULL LIMIT ?").all(limite);
  const upd = db.prepare('UPDATE leads SET lance = ?, lance_posicao = ?, lance_participantes = ?, lance_outro = ?, lance_item = ?, lance_lido = 1 WHERE id = ?');
  let completados = 0;
  for (const { ata_url: url } of pendentes) {
    const leads = db.prepare("SELECT id, cnpj, licitacao FROM leads WHERE ata_url = ? AND tipo <> 'vencedor'").all(url);
    let empresas = [];
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      const buf = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
      if (buf && buf.subarray(0, 4).toString() === '%PDF') {
        const ex = await extrairLinhas(buf);
        empresas = lerAta(ex.linhas || ex, { ignorar: [JSON.parse(leads[0].licitacao).orgaoCnpj] });
      }
    } catch { /* ata fora do ar: marca como lida para não tentar sempre */ }
    for (const l of leads) {
      const e = empresas.find((x) => x.cnpj === l.cnpj) || {};
      upd.run(e.lance ?? null, e.posicao ?? null, e.participantes ?? null, e.menorOutro ?? null, e.item || null, l.id);
      if (e.lance != null) completados++;
    }
  }
  return { atas: pendentes.length, completados };
}

/** Rodada só de atas (desclassificadas), fora da busca diária — chamada a cada 6 horas */
export async function procurarAtas() {
  if (job.rodando) return job;
  Object.assign(job, { rodando: true, etapa: 'Procurando atas de sessão…', lidas: 0, candidatas: 0, novos: 0, contatos: 0, atas: 0, desclassificados: 0, erro: null, inicio: new Date().toISOString(), fim: null });
  try {
    await procurarDesclassificados();
    job.etapa = 'Lendo os lances das desclassificadas antigas…';
    await completarLances(200);
    job.etapa = 'Buscando o contato público das empresas (CNPJ)…';
    await buscarContatos(200);
    job.etapa = 'Pronto';
  } catch (e) { job.erro = e.message; } finally { job.rodando = false; job.fim = new Date().toISOString(); }
  return job;
}

export async function procurar({ paginas = 3 } = {}) {
  if (job.rodando) return job;
  Object.assign(job, { rodando: true, etapa: 'Etapa 1 de 2: obras já vencidas (proposta readequada)…', lidas: 0, candidatas: 0, novos: 0, contatos: 0, atas: 0, desclassificados: 0, erro: null, inicio: new Date().toISOString(), fim: null });
  try {
    const cfg = oferta();
    const desde = new Date(Date.now() - cfg.dias * 86400_000).toISOString().slice(0, 10);
    const vistos = new Set(), candidatas = [];
    const ufs = cfg.ufs.length ? cfg.ufs : [''];
    for (const termo of TERMOS) for (const uf of ufs) for (const mod of MODALIDADES) {
      for (let pagina = 1; pagina <= paginas; pagina++) {
        let r;
        try { r = await buscar({ q: termo, uf, modalidade: mod, status: 'encerradas', ordenacao: '-data', pagina, tamPagina: 100 }, { ttlMs: 3600_000, retries: 3 }); }
        catch { break; }
        let antigas = 0;
        for (const l of r.items) {
          if (vistos.has(l.id)) continue;
          vistos.add(l.id);
          if (String(l.publicacao || '').slice(0, 10) < desde) { antigas++; continue; }
          if (!l.temResultado || !(l.valorHomologado > 0) || l.cancelado) continue;
          if (!RE_ENGENHARIA.test(l.objeto || '') || RE_FORA.test(l.objeto || '')) continue;
          if (!cfg.incluirAssinados && l.temContrato) continue;
          const est = Number(l.valorEstimado) || 0, hom = Number(l.valorHomologado);
          const desconto = est > 0 ? (1 - hom / est) * 100 : null;
          if (Math.max(est, hom) < cfg.valorMinimo) continue;
          if (desconto != null && desconto < cfg.descontoMinimo) continue;
          candidatas.push({ ...l, desconto });
        }
        job.candidatas = candidatas.length;
        if (r.items.length < 100 || antigas > 60) break;
      }
    }
    job.etapa = 'Identificando as empresas vencedoras…';
    const existe = db.prepare("SELECT 1 FROM leads WHERE licitacao_id = ? AND tipo = 'vencedor' LIMIT 1");
    const ins = db.prepare(`INSERT OR IGNORE INTO leads (licitacao_id, cnpj, empresa, licitacao, valor_estimado, valor_homologado, desconto, data_resultado, contrato_assinado, porte)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const bloqueado = db.prepare('SELECT 1 FROM leads_bloqueio WHERE chave = ?');
    await pool(candidatas.filter((l) => !existe.get(l.id)), 3, async (l) => {
      const vs = await vencedores(l);
      job.lidas++;
      for (const v of vs) {
        if (bloqueado.get(v.cnpj)) continue;
        const resumo = JSON.stringify({ id: l.id, titulo: l.titulo, objeto: String(l.objeto || '').slice(0, 600), orgao: l.orgao, orgaoCnpj: l.orgaoCnpj, ano: l.ano, sequencial: l.sequencial,
          municipio: l.municipio, uf: l.uf, modalidade: l.modalidade, linkPncp: l.linkPncp, publicacao: l.publicacao });
        job.novos += Number(ins.run(l.id, v.cnpj, v.empresa, resumo, l.valorEstimado || null, l.valorHomologado, l.desconto, v.data || null, l.temContrato ? 1 : 0, v.porte).changes);
      }
    });
    job.etapa = 'Conferindo se os vencedores já enviaram a proposta readequada…';
    await verificarPropostas(200);
    await procurarDesclassificados();
    job.etapa = 'Buscando o contato público das empresas (CNPJ)…';
    await buscarContatos(150);
    job.etapa = 'Pronto';
  } catch (e) {
    job.erro = e.message;
  } finally {
    job.rodando = false; job.fim = new Date().toISOString();
  }
  return job;
}

/* ---------- Desclassificadas e inabilitadas (atas de sessão publicadas no PNCP) ---------- */
const RE_ATA = /\bata\b|atas|sess[aã]o|julgament|relat[oó]rio|disputa|lances|habilita|propostas|desclassif|inabilit|parecer|an[aá]lise/i;
const RE_NAO_ATA = /registro de pre|minuta|^edital|termo de refer|estudo|etp|errata|aviso|contrato|dfd|mapa de risco|pesquisa de pre|projeto|planilha|memorial|cronograma/i;

// Plataformas que anexam a ata da sessão no PNCP (as primeiras da fila) e as que nunca anexam (puladas)
const PLAT_COM_ATA = /portal de compras p[uú]blicas|bll|licitar digital|digifred|ecustomize|megasoft|licitanet|bbmnet|publicenter|governan[cç]abrasil|ipm|betha|fiorilli|elotech|equiplano|govbr|cidade compras/i;
const PLAT_SEM_ATA = /^compras\.gov\.br$/i;
const MODALIDADES_ATAS = ['6', '4', '7', '5']; // pregão eletrônico, concorrência eletrônica, pregão presencial, concorrência presencial

async function procurarDesclassificados({ maxCompras = Number(process.env.ATAS_MAX_COMPRAS || 1500), paginas = Number(process.env.ATAS_PAGINAS || 25) } = {}) {
  const cfg = oferta();
  job.etapa = 'Etapa 2 de 2: atas de sessão de todos os setores (desclassificadas e inabilitadas)…';
  // as atas servem por mais tempo que a proposta readequada: olha pelo menos 180 dias para trás
  const desde = new Date(Date.now() - Math.max(cfg.dias, Number(process.env.ATAS_DIAS || 180)) * 86400_000).toISOString().slice(0, 10);
  const lida = db.prepare('SELECT 1 FROM atas_lidas WHERE licitacao_id = ?');
  const marcar = db.prepare('INSERT OR REPLACE INTO atas_lidas (licitacao_id, achados) VALUES (?, ?)');
  const compras = [], vistos = new Set();
  let antigas = 0;
  for (const uf of cfg.ufs.length ? cfg.ufs : ['']) for (const mod of MODALIDADES_ATAS) for (let pagina = 1; pagina <= paginas && compras.length < maxCompras * 2; pagina++) {
    let r;
    try { r = await buscar({ q: '', uf, modalidade: mod, status: 'encerradas', ordenacao: '-data', pagina, tamPagina: 100 }, { ttlMs: 3600_000, retries: 3 }); } catch { break; }
    const antigasAntes = antigas;
    for (const l of r.items) {
      if (vistos.has(l.id) || !l.temResultado || l.cancelado || lida.get(l.id)) continue;
      vistos.add(l.id);
      if (String(l.publicacao || '').slice(0, 10) < desde) { antigas++; continue; }
      if (PLAT_SEM_ATA.test(String(l.plataforma || '').trim())) continue; // nunca anexa a ata no PNCP
      if (cfg.setoresDesclassificados?.length && !cfg.setoresDesclassificados.includes(setorDe(l.objeto))) continue;
      compras.push(l);
    }
    job.candidatas = compras.length;
    if (r.items.length < 100 || antigas - antigasAntes > 60) break; // acabou ou já passou da janela de dias
  }
  // primeiro as plataformas que costumam anexar a ata
  compras.sort((a, b) => Number(PLAT_COM_ATA.test(b.plataforma || '')) - Number(PLAT_COM_ATA.test(a.plataforma || '')));
  compras.splice(maxCompras);
  job.atas = 0; job.desclassificados = 0;
  const ins = db.prepare(`INSERT OR IGNORE INTO leads (licitacao_id, cnpj, empresa, licitacao, valor_estimado, valor_homologado, data_resultado, tipo, motivo, ata_url, contato_ata,
    lance, lance_posicao, lance_participantes, lance_outro, lance_item, lance_lido)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`);
  const bloqueado = db.prepare('SELECT 1 FROM leads_bloqueio WHERE chave = ?');
  await pool(compras, 6, async (l) => {
    let achados = 0;
    try {
      const arqs = (await arquivosPncp(l.orgaoCnpj, l.ano, l.sequencial)) || [];
      const atas = arqs.filter((a) => { const t = decodeURIComponent(a.titulo || ''); return RE_ATA.test(t) && !RE_NAO_ATA.test(t); }).slice(0, 4);
      for (const a of atas) {
        const r = await fetch(a.url, { signal: AbortSignal.timeout(90_000) });
        if (!r.ok || Number(r.headers.get('content-length') || 0) > 15e6) continue;
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.subarray(0, 4).toString() !== '%PDF' || buf.length > 15e6) continue;
        job.atas++;
        const ex = await extrairLinhas(buf);
        const empresas = lerAta(ex.linhas || ex, { ignorar: [l.orgaoCnpj] });
        if (process.env.ATAS_DEBUG) { const tx = (ex.linhas || ex).map((x) => x.texto).join(' '); console.error('[ata]', a.url.split('/orgaos/')[1], (l.plataforma || '?').slice(0, 22).padEnd(22), decodeURIComponent(a.titulo || '').slice(0, 45).padEnd(45), (ex.linhas || ex).length, 'linhas', /desclassificad|inabilitad/i.test(tx) ? 'TEM desclass/inabil' : '-', '→', empresas.length, empresas.filter((x) => x.cnpj).length); }
        const resumo = JSON.stringify({ id: l.id, titulo: l.titulo, objeto: String(l.objeto || '').slice(0, 600), orgao: l.orgao, orgaoCnpj: l.orgaoCnpj, ano: l.ano, sequencial: l.sequencial,
          municipio: l.municipio, uf: l.uf, modalidade: l.modalidade, linkPncp: l.linkPncp, publicacao: l.publicacao });
        const eventosAta = lerEventos(ex.linhas || ex);
        for (const e of empresas) {
          if (!e.cnpj || bloqueado.get(e.cnpj)) continue; // sem CNPJ não há como achar o contato
          const evs = eventosAta.length ? JSON.stringify(eventosDaEmpresa(eventosAta, e.empresa).slice(0, 14)) : null;
          // o cadastro pode já existir (o mesmo certame com outro formato de id): completa o motivo e a linha do tempo em vez de ignorar
          const ja = leadDaCompra(l.orgaoCnpj, l.ano, l.sequencial, e.cnpj);
          if (ja) {
            const novoMotivo = e.motivo.slice(0, 1500);
            const trocaMotivo = novoMotivo && (!ja.motivo || (eventosAta.length && ja.motivo !== novoMotivo));
            db.prepare('UPDATE leads SET motivo = CASE WHEN ? THEN ? ELSE motivo END, ata_url = CASE WHEN ? THEN ? ELSE ata_url END, tipo = CASE WHEN ? THEN ? ELSE tipo END, eventos = COALESCE(?, eventos) WHERE id = ?')
              .run(trocaMotivo ? 1 : 0, novoMotivo, trocaMotivo ? 1 : 0, a.url, trocaMotivo ? 1 : 0, e.tipo, evs, ja.id);
            continue;
          }
          const n = Number(ins.run(l.id, e.cnpj, e.empresa.slice(0, 200), resumo, l.valorEstimado || null, l.valorHomologado || null,
            String(l.atualizacao || l.publicacao || '').slice(0, 10), e.tipo, e.motivo.slice(0, 1500), a.url,
            JSON.stringify({ email: e.email || '', telefone: e.telefone || '' }), e.lance ?? null, e.posicao ?? null, e.participantes ?? null, e.menorOutro ?? null, e.item || null).changes);
          if (n && evs) db.prepare('UPDATE leads SET eventos = ? WHERE licitacao_id = ? AND cnpj = ?').run(evs, l.id, e.cnpj);
          achados += n; job.desclassificados += n; job.novos += n;
        }
      }
    } catch (e) { if (process.env.ATAS_DEBUG) console.error("[atas]", l.id, e.message); /* ata que não abriu: segue */ }
    marcar.run(l.id, achados);
    job.lidas++;
  });
  db.prepare("DELETE FROM atas_lidas WHERE lida_em < datetime('now', '-200 days')").run();
  try { juntarDuplicados(); } catch { /* segue */ }
  setConfig('prospeccao_atas_ultima', String(Date.now()));
}

/* ---------- Leads ---------- */
const STATUS = ['novo', 'contatado', 'respondeu', 'cliente', 'descartado'];
/** Mesma compra em formatos diferentes de id ("CNPJ-2026-74" e "CNPJ-1-000074/2026") */
export function chaveCompra(id) {
  const t = String(id || '');
  let m = /^(\d{14})-\d+-(\d+)\/(\d{4})$/.exec(t); if (m) return `${m[1]}-${m[3]}-${Number(m[2])}`;
  m = /^(\d{14})-(\d{4})-(\d+)$/.exec(t); if (m) return `${m[1]}-${m[2]}-${Number(m[3])}`;
  return t;
}
function leadDaCompra(orgaoCnpj, ano, sequencial, cnpj) {
  const chave = `${String(orgaoCnpj).replace(/\D/g, '')}-${ano}-${Number(sequencial)}`;
  return db.prepare("SELECT id, licitacao_id, motivo FROM leads WHERE cnpj = ? AND tipo <> 'vencedor' AND tipo <> 'empresa' AND licitacao_id LIKE ?").all(cnpj, `${String(orgaoCnpj).replace(/\D/g, '')}-%`)
    .find((r) => chaveCompra(r.licitacao_id) === chave) || null;
}
/** Junta os cadastros repetidos da mesma empresa no mesmo certame (ids em formatos diferentes) */
export function juntarDuplicados() {
  const grupos = new Map();
  for (const r of db.prepare("SELECT id, cnpj, licitacao_id FROM leads WHERE tipo <> 'vencedor' AND tipo <> 'empresa' AND tipo <> 'importacao' AND tipo <> 'reequilibrio' ORDER BY id").all()) {
    const k = `${r.cnpj}|${chaveCompra(r.licitacao_id)}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(r.id);
  }
  let juntados = 0;
  for (const ids of grupos.values()) for (const extra of ids.slice(1)) { try { if (mesclarLeads(extra, ids[0])) juntados++; } catch { /* segue */ } }
  return juntados;
}
/** A desclassificada tinha o melhor lance: 1º lugar na disputa do item/lote, ou mais barata que o valor homologado do vencedor */
const ganhandoLance = (r) => r.tipo !== 'vencedor' && r.lance > 0 && (r.lance_posicao === 1 && r.lance_participantes >= 2
  || (r.valor_homologado > 0 && r.lance < r.valor_homologado * 0.999 && r.lance > r.valor_homologado * 0.4));
const publicoLead = (r) => r && comServico({
  id: r.id, cnpj: r.cnpj, empresa: r.empresa, licitacao: JSON.parse(r.licitacao), valorEstimado: r.valor_estimado, valorHomologado: r.valor_homologado,
  desconto: r.desconto, dataResultado: r.data_resultado, tipo: r.tipo || 'vencedor', motivo: r.motivo || '', eventos: r.eventos ? JSON.parse(r.eventos) : [], ataUrl: r.ata_url || '', contratoAssinado: !!r.contrato_assinado, porte: r.porte,
  propostaEnviada: r.proposta_enviada == null ? null : !!r.proposta_enviada, propostaArquivo: r.proposta_arquivo ? JSON.parse(r.proposta_arquivo) : null,
  reeq: r.reeq ? JSON.parse(r.reeq) : null,
  lance: r.lance, lancePosicao: r.lance_posicao, lanceParticipantes: r.lance_participantes, lanceOutro: r.lance_outro, lanceItem: r.lance_item || '', ganhandoLance: ganhandoLance(r), semPlanilha: r.tipo !== 'vencedor' && r.tipo !== 'empresa' && semPlanilha(r.motivo),
  contato: r.contato ? organizarContato(JSON.parse(r.contato)) : null, previa: r.previa ? JSON.parse(r.previa) : null, status: r.status, notas: r.notas, orcamentoId: r.orcamento_id, contatadoEm: r.contatado_em, criadoEm: r.criado_em,
}, r.servico);
const ultimaResposta = db.prepare('SELECT tipo, de, assunto, trecho, data FROM leads_respostas WHERE lead_id = ? ORDER BY id DESC LIMIT 1');
function comServico(l, escolhido) {
  if (l.tipo === 'reequilibrio' && l.reeq) l.analise = reeq.analisar(l.reeq, l.licitacao);
  l.resposta = ultimaResposta.get(l.id) || null;
  l.setor = l.tipo === 'empresa' ? (l.licitacao?.segmento || 'outros') : setorDe(l.licitacao?.objeto);
  if (l.tipo === 'empresa' && l.licitacao) l.licitacao.objeto = `${SEGMENTOS[l.licitacao.segmento]?.nome || ''}${ramoDe(l.licitacao.cnae) ? ` · ${ramoDe(l.licitacao.cnae).rotulo}` : ''}`;
  const c = classificar({ tipo: l.tipo, motivo: l.motivo, objeto: l.licitacao?.objeto });
  return { ...l, categoria: c.categoria, servicoSugerido: c.servico, servico: SERVICOS[escolhido] ? escolhido : c.servico };
}

export function listar({ status = '', uf = '', q = '', tipo = 'vencedor', servico = '', setor = '', ganhando = '', semProposta = '', semPlanilha: soSemPlanilha = '', reeqFiltro = '', lead = '' } = {}) {
  const where = [tipo === 'desclassificado' ? "tipo IN ('desclassificada', 'inabilitada')" : tipo === 'empresa' ? "tipo = 'empresa'" : tipo === 'reequilibrio' ? "tipo = 'reequilibrio'" : "tipo = 'vencedor'"], args = [];
  if (STATUS.includes(status)) { where.push('status = ?'); args.push(status); } else where.push("status <> 'descartado'");
  if (Number(lead) > 0) { where.length = 1; where.push('id = ?'); args.length = 0; args.push(Number(lead)); } // só uma empresa (vinda do "Achar")
  const linhas = db.prepare(`SELECT * FROM leads ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY COALESCE(data_resultado, criado_em) DESC, id DESC LIMIT 5000`).all(...args).map(publicoLead);
  const porServico = {}, porSetor = {};
  const porUf = {};
  for (const l of linhas) { porServico[l.servico] = (porServico[l.servico] || 0) + 1; porSetor[l.setor] = (porSetor[l.setor] || 0) + 1; for (const u of new Set([l.licitacao?.uf, l.contato?.uf].filter(Boolean))) porUf[u] = (porUf[u] || 0) + 1; }
  const nq = normalizar(q);
  const ganhandoTotal = linhas.filter((l) => l.ganhandoLance).length;
  // quem estava ganhando no lance vem primeiro; depois por posição na disputa e data
  // vencedores: quem ainda não enviou a proposta readequada primeiro; quem já enviou vai para o fim
  if (tipo === 'vencedor') linhas.sort((a, b) => Number(a.propostaEnviada === true) - Number(b.propostaEnviada === true));
  const semPropostaTotal = tipo === 'vencedor' ? linhas.filter((l) => l.propostaEnviada === false).length : 0;
  const semPlanilhaTotal = tipo === 'desclassificado' ? linhas.filter((l) => l.semPlanilha).length : 0;
  // perderam: quem estava ganhando no lance e quem perdeu por não enviar a planilha vêm primeiro
  if (tipo === 'desclassificado') linhas.sort((a, b) => (Number(b.ganhandoLance) + Number(b.semPlanilha)) - (Number(a.ganhandoLance) + Number(a.semPlanilha)) || Number(b.ganhandoLance) - Number(a.ganhandoLance) || (a.lancePosicao || 99) - (b.lancePosicao || 99));
  // reequilíbrio: maior valor a recuperar primeiro; quem tem prazo correndo ganha destaque
  const urgente = (l) => l.analise?.situacao === 'pendente' && l.analise.alertas.some((x) => /prorrogad|termina em/.test(x));
  const reeqTotais = tipo === 'reequilibrio' ? { pendente: linhas.filter((l) => l.analise?.situacao === 'pendente').length, urgente: linhas.filter(urgente).length,
    emBreve: linhas.filter((l) => l.analise?.situacao === 'em_breve').length, valor: linhas.filter((l) => l.analise?.situacao === 'pendente' && l.analise.confianca?.nivel !== 'baixa').reduce((t, l) => t + (l.analise.estimativa.total || 0), 0),
    valorBaixa: linhas.filter((l) => l.analise?.situacao === 'pendente' && l.analise.confianca?.nivel === 'baixa').reduce((t, l) => t + (l.analise.estimativa.total || 0), 0),
    confiaveis: linhas.filter((l) => l.analise?.situacao === 'pendente' && l.analise.confianca?.nivel !== 'baixa').length,
    alta: linhas.filter((l) => l.analise?.situacao === 'pendente' && l.analise.confianca?.nivel === 'alta').length } : undefined;
  const NIVEL = { alta: 2, media: 1, baixa: 0 };
  if (tipo === 'reequilibrio') linhas.sort((a, b) => Number(b.analise?.situacao === 'pendente') - Number(a.analise?.situacao === 'pendente') || (NIVEL[b.analise?.confianca?.nivel] ?? 0) - (NIVEL[a.analise?.confianca?.nivel] ?? 0) || (b.analise?.estimativa.total || 0) - (a.analise?.estimativa.total || 0));
  const filtrados0 = linhas.filter((l) => (!reeqFiltro || (reeqFiltro === 'urgente' ? urgente(l) : reeqFiltro === 'confiavel' ? l.analise?.situacao === 'pendente' && l.analise.confianca?.nivel !== 'baixa' : l.analise?.situacao === reeqFiltro)) && (!SERVICOS[servico] || l.servico === servico) && (!(SETORES[setor] || SEGMENTOS[setor]) || l.setor === setor) && (!ganhando || l.ganhandoLance) && (!semProposta || l.propostaEnviada === false) && (!soSemPlanilha || l.semPlanilha));
  // busca: todas as palavras precisam aparecer (empresa, objeto, órgão, unidade, cidade); sigla de estado (SC, RS…) compara com a UF
  const ufs = (l) => [l.licitacao?.uf, l.contato?.uf].filter(Boolean).map((u) => String(u).toUpperCase());
  const UFS_BR = /^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/i;
  const palavras = nq.split(/[\s,;/-]+/).filter(Boolean);
  const ufFiltro = /^[A-Z]{2}$/.test(uf) ? uf : '';
  const filtrados = filtrados0.filter((l) => {
    if (ufFiltro && !ufs(l).includes(ufFiltro)) return false;
    if (!palavras.length) return true;
    const texto = normalizar(`${l.empresa} ${l.contato?.fantasia || ''} ${l.cnpj} ${l.licitacao.objeto} ${l.licitacao.orgao} ${l.licitacao.unidade || ''} ${l.licitacao.municipio} ${l.contato?.cidade || ''} ${l.reeq?.contrato?.objeto || ''} ${l.reeq?.contrato?.unidade || ''}`);
    return palavras.every((w) => (w.length === 2 && UFS_BR.test(w) ? ufs(l).includes(w.toUpperCase()) || new RegExp(`\\b${w}\\b`).test(texto) : texto.includes(w)));
  }).slice(0, 500);
  const contagem = Object.fromEntries(db.prepare(`SELECT status, COUNT(*) n FROM leads WHERE ${where[0]} GROUP BY status`).all().map((r) => [r.status, r.n]));
  const porTipo = Object.fromEntries(db.prepare("SELECT CASE WHEN tipo IN ('vencedor', 'empresa', 'reequilibrio') THEN tipo ELSE 'desclassificado' END t, COUNT(*) n FROM leads WHERE status <> 'descartado' AND tipo <> 'importacao' GROUP BY t").all().map((r) => [r.t, r.n]));
  return { leads: filtrados, porUf, contagem, porTipo, ganhandoTotal, semPropostaTotal, semPlanilhaTotal, reeqTotais, reeqBusca: tipo === 'reequilibrio' ? reeq.estadoBusca() : undefined, indices: tipo === 'reequilibrio' ? reeq.estadoIndices() : undefined, porServico, porSetor, setores: tipo === 'empresa' ? Object.fromEntries(Object.entries(SEGMENTOS).map(([k, v]) => [k, v.nome])) : SETORES,
    cadastro: tipo === 'empresa' ? estadoCadastro() : undefined, setoresAtivos: oferta().setoresDesclassificados || [], servicos: Object.fromEntries(Object.keys(SERVICOS).map((k) => [k, servicoDe(k)])), categorias: CATEGORIAS, enviadosHoje: enviadosHoje(), limiteDia: oferta().limiteDia, emailConfigurado: emailConfigurado(), job,
    automatico: { ...auto, ativo: oferta().envioAutomatico, naFila: filaAutomatica(oferta()).length } };
}

/** Acha a empresa de uma resposta (WhatsApp, e-mail, ligação) em todas as abas: pelo número, CNPJ, e-mail ou nome */
export function achar(q) {
  const termo = String(q || '').trim().slice(0, 120);
  if (termo.length < 3) return [];
  const digitos = termo.replace(/\D/g, '');
  const soNumero = digitos.length >= 8 && !/[a-zà-ú]{3}/i.test(termo.replace(/@.*/, ''));
  const fim8 = (t) => String(t || '').replace(/\D/g, '').slice(-8); // ignora +55, DDD e o 9º dígito
  const alvo = digitos.slice(-8);
  const email = /@/.test(termo) ? termo.toLowerCase() : '';
  const palavras = normalizar(termo).split(/\s+/).filter((w) => w.length >= 2);
  const enviosPara = new Map();
  for (const e of db.prepare("SELECT lead_id, para, canal, MAX(enviado_em) em FROM leads_envios GROUP BY lead_id, para").all()) {
    const lista = enviosPara.get(e.lead_id) || []; lista.push(e); enviosPara.set(e.lead_id, lista);
  }
  const achados = [], outros = [], cnpjs = new Set();
  const item = (r, lic, envios, como) => {
    const ultimo = envios.map((e) => e.em).sort().pop() || r.contatado_em || null;
    return { id: r.id, tipo: ['vencedor', 'empresa', 'reequilibrio'].includes(r.tipo) ? r.tipo : 'desclassificado', motivo: r.tipo, status: r.status, empresa: r.empresa,
      como, contatadoEm: ultimo, valor: r.valor_homologado || null,
      licitacao: { titulo: String(lic.titulo || '').replace(/^Edital\s*/i, '').split('|')[0].trim(), modalidade: lic.modalidade || '', objeto: String(lic.objeto || '').slice(0, 220), orgao: lic.orgao || '', municipio: lic.municipio || '', uf: lic.uf || '', url: lic.url || '' } };
  };
  for (const r of db.prepare('SELECT id, tipo, status, empresa, cnpj, licitacao, contato, contato_ata, contatado_em, valor_homologado FROM leads WHERE tipo <> \'importacao\'').all()) {
    let c = {}, ata = {}, lic = {};
    try { c = r.contato ? JSON.parse(r.contato) : {}; } catch {}
    try { ata = r.contato_ata ? JSON.parse(r.contato_ata) : {}; } catch {}
    try { lic = JSON.parse(r.licitacao || '{}'); } catch {}
    const envios = enviosPara.get(r.id) || [];
    let como = '';
    if (soNumero) {
      const tels = [...(c.telefones || []), ata.telefone, ...envios.filter((e) => e.canal === 'whatsapp').map((e) => e.para)];
      if (alvo.length === 8 && tels.some((t) => fim8(t) === alvo)) como = 'telefone';
      else if (digitos.length >= 8 && String(r.cnpj || '').includes(digitos)) como = 'CNPJ';
    } else if (email) {
      if ([c.email, ata.email, ...envios.map((e) => e.para)].some((x) => String(x || '').toLowerCase() === email)) como = 'e-mail';
    } else if (palavras.length) {
      const texto = normalizar(`${r.empresa} ${c.fantasia || ''} ${lic.objeto || ''} ${lic.orgao || ''} ${lic.municipio || ''} ${lic.numero || ''} ${lic.modalidade || ''}`);
      if (palavras.every((w) => texto.includes(w))) como = 'nome';
    }
    if (!como) { if (r.cnpj) outros.push({ r, lic, envios }); continue; }
    if (r.cnpj && como !== 'nome') cnpjs.add(r.cnpj);
    achados.push(item(r, lic, envios, como));
  }
  // outras licitações da mesma empresa (o número/e-mail costuma estar gravado em só uma delas)
  for (const o of outros) if (cnpjs.has(o.r.cnpj)) achados.push(item(o.r, o.lic, o.envios, 'CNPJ (mesma empresa)'));
  // quem já recebeu mensagem vem primeiro (é quem pode ter respondido), depois o envio mais recente
  const direto = (a) => Number(!/mesma empresa/.test(a.como));
  achados.sort((a, b) => Number(!!b.contatadoEm) - Number(!!a.contatadoEm) || direto(b) - direto(a) || String(b.contatadoEm || '').localeCompare(String(a.contatadoEm || '')) || b.id - a.id);
  return achados.slice(0, 15);
}

/** Painel de resultados: funil de contatos, respostas e clientes, separado por vencedores e desclassificadas */
const SEM_RESPOSTA_DIAS = 7;
const percentual = (parte, base) => (base > 0 ? Math.round((parte / base) * 100) : null);
export function resultados() {
  const linhas = db.prepare('SELECT id, empresa, licitacao, tipo, status, contatado_em, valor_homologado, motivo, servico FROM leads WHERE tipo <> \'importacao\'').all();
  const porServico = Object.fromEntries(Object.keys(SERVICOS).map((k) => [k, { nome: SERVICOS[k].nome, total: 0, contatados: 0, responderam: 0, clientes: 0 }]));
  const limite = Date.now() - SEM_RESPOSTA_DIAS * 86_400_000;
  const grupos = { vencedor: { total: 0, novos: 0, contatados: 0, responderam: 0, clientes: 0, descartados: 0, semResposta: 0 }, desclassificado: { total: 0, novos: 0, contatados: 0, responderam: 0, clientes: 0, descartados: 0, semResposta: 0 },
    empresa: { total: 0, novos: 0, contatados: 0, responderam: 0, clientes: 0, descartados: 0, semResposta: 0 },
    reequilibrio: { total: 0, novos: 0, contatados: 0, responderam: 0, clientes: 0, descartados: 0, semResposta: 0 } };
  const recentes = [];
  for (const r of linhas) {
    const g = grupos[['vencedor', 'empresa', 'reequilibrio'].includes(r.tipo) ? r.tipo : 'desclassificado'];
    const contatou = !!r.contatado_em || ['contatado', 'respondeu', 'cliente'].includes(r.status);
    g.total++;
    const sv = porServico[SERVICOS[r.servico] ? r.servico : classificar({ tipo: r.tipo, motivo: r.motivo, objeto: JSON.parse(r.licitacao || '{}').objeto }).servico];
    sv.total++;
    if (contatou) sv.contatados++;
    if (r.status === 'respondeu' || r.status === 'cliente') sv.responderam++;
    if (r.status === 'cliente') sv.clientes++;
    if (r.status === 'novo') g.novos++;
    if (r.status === 'descartado') g.descartados++;
    if (contatou) g.contatados++;
    if (r.status === 'contatado' && r.contatado_em && Date.parse(`${r.contatado_em.replace(' ', 'T')}Z`) <= limite) g.semResposta++;
    if (r.status === 'respondeu' || r.status === 'cliente') g.responderam++;
    if (r.status === 'cliente') g.clientes++;
    if (r.status === 'respondeu' || r.status === 'cliente') {
      const lic = JSON.parse(r.licitacao || '{}');
      recentes.push({ id: r.id, tipo: ['vencedor', 'empresa', 'reequilibrio'].includes(r.tipo) ? r.tipo : 'desclassificado', empresa: r.empresa, status: r.status, objeto: lic.objeto || '', municipio: lic.municipio || '', uf: lic.uf || '', contatadoEm: r.contatado_em || null });
    }
  }
  for (const g of Object.values(grupos)) {
    g.taxaResposta = percentual(g.responderam, g.contatados);
    g.taxaCliente = percentual(g.clientes, g.contatados);
  }
  const envios = db.prepare("SELECT canal, COUNT(*) envios, COUNT(DISTINCT lead_id) empresas FROM leads_envios WHERE canal IN ('email', 'whatsapp') GROUP BY canal").all();
  const porCanal = Object.fromEntries(['email', 'whatsapp'].map((c) => [c, { envios: 0, empresas: 0 }]));
  for (const e of envios) porCanal[e.canal] = { envios: e.envios, empresas: e.empresas };
  recentes.sort((a, b) => (b.contatadoEm || '').localeCompare(a.contatadoEm || '') || b.id - a.id);
  for (const v of Object.values(porServico)) v.taxaResposta = percentual(v.responderam, v.contatados);
  return { grupos, porCanal, porServico, semRespostaDias: SEM_RESPOSTA_DIAS, recentes: recentes.slice(0, 15) };
}

export function obterLead(id) {
  const l = publicoLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(id)));
  if (!l) throw Object.assign(new Error('Oportunidade não encontrada'), { status: 404 });
  return l;
}

export function atualizarLead(id, d = {}) {
  const l = obterLead(id);
  // e-mail/telefone informados à mão (o cadastro público do CNPJ quase nunca traz e-mail)
  const contato = { ...(l.contato || {}) };
  if (d.email !== undefined) {
    const e = String(d.email).trim().toLowerCase();
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('E-mail inválido');
    contato.email = e;
    contato.manual = { ...(contato.manual || {}), email: true };
  }
  if (d.telefone !== undefined) {
    const n = String(d.telefone).trim() ? normalizarTelefone(d.telefone) : null;
    if (String(d.telefone).trim() && !n) throw new Error('Telefone inválido (use DDD + número)');
    if (n) contato.manual = { ...(contato.manual || {}), telefone: true };
    if (n) contato.telefones = [n.numero, ...(contato.telefones || []).filter((x) => normalizarTelefone(x)?.numero !== n.numero)].slice(0, 4);
  }
  const servico = d.servico !== undefined ? (SERVICOS[d.servico] ? d.servico : null) : (db.prepare('SELECT servico FROM leads WHERE id = ?').get(l.id)?.servico ?? null);
  db.prepare('UPDATE leads SET status = ?, notas = ?, contato = ?, servico = ? WHERE id = ?')
    .run(STATUS.includes(d.status) ? d.status : l.status, d.notas !== undefined ? String(d.notas).slice(0, 2000) : l.notas, JSON.stringify(contato), servico, l.id);
  return obterLead(id);
}

/* ---------- Mensagem ---------- */
const fmtR = (n) => (n == null ? '—' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmtP = (n) => Number(n).toFixed(1).replace('.', ',');
const titulo = (s) => String(s || '').toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(Ltda|Me|Epp|S\/a|Eireli)\b/g, (m) => m.toUpperCase());

const segredo = () => {
  let s = getConfig('prospeccao_segredo');
  if (!s) { s = crypto.randomBytes(24).toString('hex'); setConfig('prospeccao_segredo', s); }
  return s;
};
export const tokenDescadastro = (cnpj) => `${cnpj}.${crypto.createHmac('sha256', segredo()).update(String(cnpj)).digest('hex').slice(0, 20)}`;

export function mensagem(id, baseUrl) {
  const l = obterLead(id), cfg = oferta(), lic = l.licitacao;
  const nome = titulo(l.contato?.fantasia || l.empresa || l.contato?.razao || '');
  const objeto = String(lic.objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, '').replace(/\s+/g, ' ').trim();
  const objetoCurto = corta(objeto, 180);
  const numero = String(lic.titulo || '').replace(/^Edital\s*/i, '').split('|')[0].trim();
  const desc = l.desconto != null && l.desconto > 0 ? ` (${fmtP(l.desconto)}% abaixo do orçamento de ${fmtR(l.valorEstimado)})` : '';
  const quando = l.contratoAssinado
    ? 'Para as medições, reajustes e eventuais aditivos, a planilha precisa estar readequada ao valor contratado'
    : 'Antes da assinatura do contrato, o órgão costuma exigir a proposta readequada ao valor vencedor';
  const linkSair = `${baseUrl}/api/descadastrar?t=${encodeURIComponent(tokenDescadastro(l.cnpj))}`;
  const sv = servicoDe(l.servico, cfg);
  if (l.tipo === 'empresa') return mensagemEmpresa({ l, cfg, sv, lic, nome, linkSair });
  if (l.tipo === 'reequilibrio') return mensagemReequilibrio({ l, cfg, sv, lic, nome, objetoCurto, linkSair });
  if (l.tipo !== 'vencedor') return mensagemDesclassificada({ l, cfg, sv, lic, nome, objetoCurto, numero, linkSair });
  const assunto = `Proposta readequada — ${lic.modalidade || 'licitação'}${numero ? ` ${numero}` : ''} · ${titulo(lic.municipio)}/${lic.uf}`;
  const paragrafos = [
    `Olá, equipe da ${nome}!`,
    `Parabéns pelo resultado ${na(lic.modalidade)} ${lic.modalidade || 'licitação'}${numero ? ` ${numero}` : ''} do(a) ${titulo(lic.orgao)} (${titulo(lic.municipio)}/${lic.uf}): ${objetoCurto} — valor vencedor de ${fmtR(l.valorHomologado)}${desc}.`,
    `${quando}: planilha orçamentária, composições de custo unitário, BDI e cronograma físico-financeiro, todos ajustados ao novo valor e fechando exatamente no centavo.`,
    l.contratoAssinado ? '' : 'O prazo do órgão costuma ser curto. Readequada entregue fora do prazo ou com erro pode custar o contrato e ainda gerar sanção para a empresa. Não vale arriscar.',
    sv.texto,
    [sv.prazo || cfg.prazo, sv.preco || cfg.preco].filter(Boolean).join(' '),
    condicoes(cfg, 'vencedor'),
    `Já podemos te mandar uma prévia com base no orçamento do edital. ${ctaEmail(cfg)}`,
    cfg.assinatura || 'Atenciosamente,',
  ].filter(Boolean);
  const texto = paragrafos.join('\n\n');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = htmlDe(paragrafos);
  const tel = (l.contato?.celulares || [])[0];
  const textoWhatsApp = [
    `Olá, equipe da ${nome}! Parabéns pelo resultado ${na(lic.modalidade)} ${lic.modalidade || 'licitação'}${numero ? ` ${numero}` : ''} de ${titulo(lic.municipio)}/${lic.uf} (${fmtR(l.valorHomologado)}${l.desconto > 0 ? `, ${fmtP(l.desconto)}% de desconto` : ''}).`,
    `${quando}${l.contratoAssinado ? '' : ' — e o prazo costuma ser curto. Errou ou atrasou, pode perder o contrato'}. ${sv.texto}`,
    [sv.prazo || cfg.prazo, sv.preco || cfg.preco].filter(Boolean).join(' '),
    condicoes(cfg, 'vencedor'),
    'Posso te mandar agora uma prévia já ajustada ao valor vencedor?',
    cfg.assinatura,
  ].filter(Boolean).join('\n\n');
  const whatsapp = tel ? `https://wa.me/55${tel}?text=${encodeURIComponent(textoWhatsApp)}` : null;
  return { assunto, texto, html, para: l.contato?.email || '', telefone: tel || '', fixos: l.contato?.fixos || [], whatsapp, textoWhatsApp, linkSair, rodape: RODAPE.vencedor };
}

/** "Só paga no êxito" + garantia, conforme o tipo de empresa (texto de "Sua oferta") */
function condicoes(cfg, tipo) {
  const k = ['vencedor', 'empresa', 'reequilibrio'].includes(tipo) ? tipo : 'desclassificado';
  return [cfg.exito !== false ? (cfg.exitoTexto?.[k] || OFERTA_PADRAO.exitoTexto[k]) : '', cfg.garantia || ''].filter(Boolean).join('\n\n');
}
const ctaEmail = (cfg) => `Responda este e-mail${cfg.telefone ? ` ou chame no WhatsApp ${cfg.telefone}` : ''} e começamos hoje.`;
const masculino = (m) => /^(preg|leil|concurso|di[aá]logo|credenciamento)/i.test(String(m || ''));
const na = (m) => (masculino(m) ? 'no' : 'na');
const da = (m) => (masculino(m) ? 'do' : 'da');
const aArt = (m) => (masculino(m) ? 'o' : 'a');

const RODAPE = {
  empresa: 'Você recebeu esta mensagem porque a sua empresa tem cadastro ativo na Receita Federal em um ramo que fornece para o governo.',
  vencedor: 'Você recebeu esta mensagem porque a sua empresa venceu uma licitação pública divulgada no PNCP.',
  outros: 'Você recebeu esta mensagem porque a sua empresa participou de uma licitação pública divulgada no PNCP.',
};
// corta no fim de uma palavra (não no meio de "nº" ou de um número) e tira sobras de pontuação
const corta = (t, n) => { t = String(t || '').trim(); if (t.length <= n) return t; const c = t.slice(0, n - 1); const i = c.lastIndexOf(' '); return `${(i > n * 0.6 ? c.slice(0, i) : c).replace(/[\s,;:.\-–—]+(n[º°o]?|nr|art)?\.?$/i, '')}…`; };
const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// sem rodapé visível de descadastro: o link continua só no cabeçalho List-Unsubscribe (o Gmail mostra "Cancelar inscrição" ao lado do remetente)
const htmlDe = (paragrafos) => {
  // saudação em destaque, valores em negrito, assinatura separada; só HTML simples (sem imagens) para não cair em spam
  const corpo = (t) => escHtml(t).replace(/\n/g, '<br>').replace(/(R\$&nbsp;?[\d.,]+|R\$ ?[\d.,]+)/g, '<strong>$1</strong>');
  const ps = paragrafos.slice(), ass = ps.length > 2 ? ps.pop() : '';
  const [ola, ...meio] = ps;
  return `<div style="background:#f3f4f6;padding:24px 12px;font-family:Arial,Helvetica,sans-serif">
<div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e5e7eb">
<div style="height:5px;background:#0f766e"></div>
<div style="padding:26px 28px;font-size:15px;line-height:1.65;color:#1f2937">
${ola ? `<p style="margin:0 0 16px;font-size:16px;color:#111827">${corpo(ola)}</p>` : ''}
${meio.map((p) => `<p style="margin:0 0 14px">${corpo(p)}</p>`).join('\n')}
${ass ? `<p style="margin:22px 0 0;padding-top:14px;border-top:1px solid #e5e7eb;color:#374151">${corpo(ass)}</p>` : ''}
</div></div>
<p style="max-width:620px;margin:12px auto 0;font-size:11px;color:#9ca3af;text-align:center;line-height:1.5">VOWE TECH SOLUÇÕES LTDA - ME · Para não receber mais mensagens como esta, responda "sair" ou use "Cancelar inscrição" no topo do e-mail.</p>
</div>`;
};

/** Oportunidades abertas agora no ramo e no estado da empresa (contadas no banco do próprio sistema) */
export function oportunidadesDoRamo(cnae, uf) {
  const ramo = ramoDe(cnae);
  if (!ramo) return { rotulo: '', total: 0, exemplos: [], totalBrasil: 0 };
  const noEstado = abertasPorTermos(ramo.fts, uf, 8);
  const brasil = noEstado.total < 5 ? abertasPorTermos(ramo.fts, '', 8) : null;
  return { rotulo: ramo.rotulo, total: noEstado.total, exemplos: noEstado.total ? noEstado.exemplos : (brasil?.exemplos || []), totalBrasil: brasil?.total ?? null };
}
const fmtN = (n) => Number(n || 0).toLocaleString('pt-BR');

function mensagemEmpresa({ l, cfg, sv, lic, nome, linkSair }) {
  const op = oportunidadesDoRamo(lic.cnae, lic.uf);
  const ramo = op.rotulo || (SEGMENTOS[lic.segmento]?.nome || '').toLowerCase();
  const vistos = new Set();
  const exemplos = op.exemplos.filter((x) => { const k = String(x.objeto || '').slice(0, 80).toLowerCase(); if (vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 3).map((x) => `• ${String(x.objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, '').replace(/\s+/g, ' ').slice(0, 110)}${String(x.objeto || '').length > 110 ? '…' : ''} — ${titulo(x.municipio)}/${x.uf}`);
  const gancho = op.total >= 5
    ? `Hoje há ${fmtN(op.total)} licitações abertas no PNCP para ${ramo} só em ${lic.uf} — órgãos públicos comprando agora o que a ${nome} já oferece.`
    : op.totalBrasil ? `Hoje há ${fmtN(op.totalBrasil)} licitações abertas no PNCP para ${ramo} no Brasil — órgãos públicos comprando agora o que a ${nome} já oferece.`
    : `Prefeituras, câmaras e órgãos públicos compram ${ramo || 'produtos e serviços como os seus'} o ano inteiro, por licitação.`;
  const assunto = op.total >= 5 ? `${fmtN(op.total)} licitações abertas para ${ramo} em ${lic.uf}` : `Vender para o governo — ${titulo(lic.municipio || '')}${lic.uf ? `/${lic.uf}` : ''}`;
  const paragrafos = [
    `Olá, equipe da ${nome}!`,
    gancho,
    exemplos.length ? `Alguns exemplos abertos agora:\n${exemplos.join('\n')}` : '',
    sv.gancho,
    sv.texto,
    [sv.prazo, sv.preco].filter(Boolean).join(' '),
    condicoes(cfg, 'empresa'),
    `Quer saber quais dessas licitações a sua empresa pode disputar já? ${ctaEmail(cfg)}`,
    cfg.assinatura || 'Atenciosamente,',
  ].filter(Boolean);
  const texto = paragrafos.join('\n\n');
  const tel = (l.contato?.celulares || [])[0];
  const textoWhatsApp = [
    `Olá, equipe da ${nome}! ${gancho}`,
    sv.texto,
    [sv.prazo, sv.preco].filter(Boolean).join(' '),
    condicoes(cfg, 'empresa'),
    'Quer que eu te mostre quais a sua empresa pode disputar já?',
    cfg.assinatura,
  ].filter(Boolean).join('\n\n');
  const whatsapp = tel ? `https://wa.me/55${tel}?text=${encodeURIComponent(textoWhatsApp)}` : null;
  return { assunto, texto, html: htmlDe(paragrafos), para: l.contato?.email || '', telefone: tel || '', fixos: l.contato?.fixos || [], whatsapp, textoWhatsApp, linkSair, rodape: RODAPE.empresa, oportunidades: op };
}

const GANCHO_PLANILHA = 'Perder um contrato já disputado só porque a planilha / proposta ajustada não foi enviada é o prejuízo mais fácil de evitar. Isso não pode se repetir — e é exatamente o que fazemos: a planilha pronta e entregue dentro do prazo da convocação.';
function mensagemDesclassificada({ l, cfg, sv, lic, nome, objetoCurto, numero, linkSair }) {
  const situacao = l.tipo === 'inabilitada' ? 'inabilitada' : 'desclassificada';
  const planilha = semPlanilha(l.motivo);
  // o tamanho do prejuízo, quando a ata e o PNCP mostram: contrato que foi para outra empresa e o lance que era o melhor
  const ganhando = l.ganhandoLance;
  const perda = [
    l.valorHomologado > 0 ? `Esse contrato de ${fmtR(l.valorHomologado)} ficou com outra empresa.` : '',
    ganhando && l.lance > 0 ? `E o lance da ${nome}, de ${fmtR(l.lance)}, ${l.lancePosicao === 1 ? 'era o melhor da disputa' : 'era mais barato que o do vencedor'}.` : '',
  ].filter(Boolean).join(' ');
  const motivo = String(l.motivo || '').replace(/\s+/g, ' ').trim();
  const motivoCurto = corta(motivo, 220);
  const onde = `${lic.modalidade || 'licitação'}${numero ? ` ${numero}` : ''} do(a) ${titulo(lic.orgao)} (${titulo(lic.municipio)}/${lic.uf})`;
  const assunto = `Sobre ${aArt(lic.modalidade)} ${lic.modalidade || 'licitação'}${numero ? ` ${numero}` : ''} · ${titulo(lic.municipio)}/${lic.uf}`;
  const paragrafos = [
    `Olá, equipe da ${nome}!`,
    `Vimos na ata ${da(lic.modalidade)} ${onde} — ${objetoCurto} — que a sua empresa foi ${situacao}${motivoCurto ? `. O motivo registrado foi: "${motivoCurto}"` : ''}.`,
    perda,
    planilha ? GANCHO_PLANILHA : sv.gancho,
    sv.texto,
    [sv.prazo || cfg.prazo, sv.preco || cfg.preco].filter(Boolean).join(' '),
    condicoes(cfg, l.tipo),
    `Não deixe a próxima escapar. ${ctaEmail(cfg)}`,
    cfg.assinatura || 'Atenciosamente,',
  ].filter(Boolean);
  const texto = paragrafos.join('\n\n');
  const tel = (l.contato?.celulares || [])[0];
  const textoWhatsApp = [
    `Olá, equipe da ${nome}! Vi na ata ${da(lic.modalidade)} ${lic.modalidade || 'licitação'}${numero ? ` ${numero}` : ''} de ${titulo(lic.municipio)}/${lic.uf} que a sua empresa foi ${situacao}${motivoCurto ? ` ("${motivoCurto.slice(0, 140)}${motivoCurto.length > 140 ? '…' : ''}")` : ''}.`,
    perda,
    planilha ? `${GANCHO_PLANILHA} ${sv.texto}` : sv.texto,
    [sv.prazo || cfg.prazo, sv.preco || cfg.preco].filter(Boolean).join(' '),
    condicoes(cfg, l.tipo),
    'Vamos garantir que a próxima não escape?',
    cfg.assinatura,
  ].filter(Boolean).join('\n\n');
  const whatsapp = tel ? `https://wa.me/55${tel}?text=${encodeURIComponent(textoWhatsApp)}` : null;
  return { assunto, texto, html: htmlDe(paragrafos), para: l.contato?.email || '', telefone: tel || '', fixos: l.contato?.fixos || [], whatsapp, textoWhatsApp, linkSair, rodape: RODAPE.outros };
}

/* ---------- Reequilíbrio (contratos sem reajuste) ---------- */
// valor arredondado para baixo ("mais de R$ 8 milhões"): mostra o tamanho da oportunidade sem entregar a conta
export function faixaValor(v) {
  if (!(v > 1000)) return '';
  const passo = v >= 1e6 ? (v >= 1e7 ? 1e6 : 1e5) : v >= 1e5 ? 5e4 : v >= 1e4 ? 5e3 : 1e3;
  const n = Math.floor(v / passo) * passo;
  const fmt = n >= 1e6 ? `${String(+(n / 1e6).toFixed(1)).replace('.', ',')} ${n >= 2e6 ? 'milhões' : 'milhão'}` : `${Math.round(n / 1e3)} mil`;
  return `mais de R$ ${fmt}`;
}

// Mensagem de reajuste: aponta a oportunidade sem detalhar índice, percentual, lei ou datas — esse caminho fica com a gente
function mensagemReequilibrio({ l, cfg, sv, lic, nome, objetoCurto, linkSair }) {
  const a = l.analise || {}, c = l.reeq?.contrato || {};
  const est = a.estimativa || {};
  const faixa = faixaValor(est.total);
  const orgao = titulo(lic.orgao || lic.unidade || c.unidade || 'órgão público');
  const local = lic.municipio ? ` (${titulo(lic.municipio)}/${lic.uf})` : lic.uf ? ` (${lic.uf})` : '';
  const contrato = `o contrato${c.numero ? ` nº ${c.numero}` : ''} da ${nome} com o(a) ${orgao}${local}`;
  const assunto = `Contrato${c.numero ? ` ${c.numero}` : ''} com ${orgao}${lic.municipio ? ` (${titulo(lic.municipio)})` : ''}: valores a receber`;
  const fatos = a.situacao === 'em_breve'
    ? `Analisamos ${contrato} — ${objetoCurto.replace(/[.;,\s]+$/, '')} — e ele está chegando no momento de a empresa pedir o reajuste.`
    : `Analisamos ${contrato} — ${objetoCurto.replace(/[.;,\s]+$/, '')} — e, pelo que está publicado, a empresa tem um reajuste a receber que ainda não foi pedido.`;
  const valor = faixa && a.situacao !== 'em_breve'
    ? `Pelas nossas contas, é um valor relevante: ${faixa} entre o que já ficou para trás e o que ainda vem até o fim do contrato.`
    : 'Preparando o pedido com antecedência, a empresa não perde nenhum mês de diferença.';
  const prazo = (a.alertas || []).find((x) => /prorrogad|termina em/.test(x))
    ? 'Esse pedido tem prazo, e no caso de vocês ele está perto de acabar. Depois disso o valor pode se perder.'
    : 'Esse pedido tem prazo: quanto antes for feito, mais a empresa recebe.';
  const fecho = 'Muita empresa nem sabe que tem esse valor parado. O caminho certo para pedir — e conseguir — é o que a gente faz todos os dias.';
  const paragrafos = [`Olá, equipe da ${nome}!`, fatos, valor, prazo, fecho, sv.texto, condicoes(cfg, 'reequilibrio'), `Quer que a gente verifique o contrato de vocês? ${ctaEmail(cfg)}`, cfg.assinatura || 'Atenciosamente,'].filter(Boolean);
  const tel = (l.contato?.celulares || [])[0];
  const textoWhatsApp = [`Olá, equipe da ${nome}! ${fatos}`, valor, prazo, fecho, sv.texto, condicoes(cfg, 'reequilibrio'), 'Posso verificar o contrato de vocês?', cfg.assinatura].filter(Boolean).join('\n\n');
  const whatsapp = tel ? `https://wa.me/55${tel}?text=${encodeURIComponent(textoWhatsApp)}` : null;
  return { assunto, texto: paragrafos.join('\n\n'), html: htmlDe(paragrafos), para: l.contato?.email || '', telefone: tel || '', fixos: l.contato?.fixos || [], whatsapp, textoWhatsApp, linkSair, rodape: '' };
}

/** Uma rodada de busca de contratos sem reajuste no PNCP (de hora em hora, alguns dias por vez) */
export async function procurarReequilibrio(opcoes = {}) {
  const cfg = oferta();
  const existe = db.prepare("SELECT 1 FROM leads WHERE licitacao_id = ? AND cnpj = ?");
  const ins = db.prepare(`INSERT OR IGNORE INTO leads (licitacao_id, cnpj, empresa, licitacao, valor_estimado, valor_homologado, data_resultado, tipo, reeq, servico)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'reequilibrio', ?, 'reequilibrio')`);
  return reeq.buscarContratos({ ...opcoes, cfg: { valorMinimo: cfg.reeqValorMinimo, ufs: cfg.reeqUfs },
    jaExiste: (controle, cnpj) => !!existe.get(controle, cnpj),
    criarLead: (c, dados, lic) => ins.run(c.numeroControlePNCP, c.niFornecedor, c.nomeRazaoSocialFornecedor || '', JSON.stringify(lic), dados.contrato.valorGlobal, dados.contrato.valorGlobal, dados.contrato.assinatura, JSON.stringify(dados)) });
}
export const estadoReequilibrio = () => reeq.estadoBusca();

/** Mantém os contratos em dia: relê os termos aditivos (reajuste concedido? prorrogado?) e lê a cláusula no PDF do contrato */
export async function manterReequilibrio({ termos = 25, clausulas = 6 } = {}) {
  await reeq.atualizarIndices().catch(() => {});
  const salvar = db.prepare('UPDATE leads SET reeq = ? WHERE id = ?');
  const lista = db.prepare("SELECT id, reeq FROM leads WHERE tipo = 'reequilibrio' AND status NOT IN ('descartado') AND reeq IS NOT NULL").all()
    .map((r) => ({ id: r.id, d: JSON.parse(r.reeq) }));
  const velhos = lista.filter((x) => !x.d.checadoEm || x.d.checadoEm < new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10)).slice(0, termos);
  for (const x of velhos) {
    try { x.d.termos = await reeq.termosDoContrato(x.d); x.d.checadoEm = new Date().toISOString().slice(0, 10); salvar.run(JSON.stringify(x.d), x.id); } catch { /* tenta depois */ }
    await new Promise((ok) => setTimeout(ok, 500));
  }
  const semClausula = lista.filter((x) => !x.d.clausula || ((x.d.clausula.v || 1) < reeq.VERSAO_LEITURA)).map((x) => ({ ...x, l: obterLead(x.id) })).sort((a, b) => (b.l.analise?.estimativa.total || 0) - (a.l.analise?.estimativa.total || 0)).slice(0, clausulas);
  for (const x of semClausula) {
    try { x.d.clausula = await reeq.lerClausula(x.d); salvar.run(JSON.stringify(x.d), x.id); } catch (e) { x.d.clausula = { erro: e.message, lidoEm: new Date().toISOString().slice(0, 10) }; salvar.run(JSON.stringify(x.d), x.id); }
  }
}

/** Troca o índice usado no cálculo (quando o contrato prevê outro) */
export function definirIndice(id, indice, base) {
  const r = db.prepare("SELECT reeq FROM leads WHERE id = ? AND tipo = 'reequilibrio'").get(Number(id));
  if (!r) throw Object.assign(new Error('Contrato não encontrado'), { status: 404 });
  const d = JSON.parse(r.reeq);
  if (indice && !reeq.INDICES[indice]) throw Object.assign(new Error('Índice desconhecido'), { status: 400 });
  if (indice !== undefined) d.indiceEscolhido = indice || undefined;
  if (base !== undefined) {
    if (base && !/^\d{4}-\d{2}(-\d{2})?$/.test(base)) throw Object.assign(new Error('Data-base inválida'), { status: 400 });
    d.baseEscolhida = base ? (base.length === 7 ? `${base}-01` : base) : undefined;
  }
  db.prepare('UPDATE leads SET reeq = ? WHERE id = ?').run(JSON.stringify(d), Number(id));
  return obterLead(id);
}

/** Pacote pronto do pedido (.zip): lê a cláusula se ainda não leu e completa o endereço da empresa pela Receita */
/** Razão social e endereço da empresa do lead pela Receita (BrasilAPI). Sem sócios: só os dados da PJ. */
async function dadosReceita(l) {
  let empresa = { razao: l.contato?.razao || l.empresa, cidade: l.contato?.cidade || '' };
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${l.cnpj}`, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'RadarLicitacoes/1.0', Accept: 'application/json' } });
    if (r.ok) {
      const d = await r.json();
      const end = [[d.descricao_tipo_de_logradouro, d.logradouro].filter(Boolean).join(' '), d.numero, d.complemento, d.bairro, d.municipio && `${titulo(d.municipio)}/${d.uf}`, d.cep && `CEP ${String(d.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2')}`].filter(Boolean).join(', ');
      empresa = { razao: d.razao_social || empresa.razao, cidade: d.municipio || empresa.cidade, uf: d.uf || '', endereco: titulo(end).replace(/\bCep\b/, 'CEP') };
    }
  } catch { /* fica com o campo amarelo para preencher */ }
  return empresa;
}

/** Contrato de prestação de serviços (Word) entre a sua empresa e a empresa do lead */
export async function contratoServico(id, contratada = {}, { honorarios } = {}) {
  const l = obterLead(id), cfg = oferta(), sv = servicoDe(l.servico || 'geral', cfg);
  const contratante = await dadosReceita(l);
  const { contrato } = await import('./contrato.js');
  return contrato({ lead: l, contratante, contratada, servico: sv, cfg, honorarios });
}

/** Proposta comercial do serviço em PDF (para mandar à empresa do lead antes do contrato) */
export async function propostaServico(id, contratada = {}) {
  const l = obterLead(id), cfg = oferta();
  const sv = servicoDe(l.servico, cfg);
  const contratante = await dadosReceita(l);
  const { gerar } = await import('./propostaservico.js');
  const estimativa = l.tipo === 'reequilibrio' && l.analise?.situacao !== 'em_breve' ? faixaValor(l.analise?.estimativa?.total) : '';
  const buffer = await gerar({ lead: l, contratante, contratada, servico: sv, cfg, condicoes: condicoes(cfg, l.tipo), estimativa });
  const nome = `Proposta - ${sv.nome} - ${String(contratante.razao || l.empresa || 'empresa').replace(/[^\p{L}\d\- ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 50)}.pdf`;
  const faltando = ['razao', 'cnpj', 'cidade', 'representante'].filter((k) => !contratada[k]);
  return { buffer, nome, faltando };
}

export async function pacoteReequilibrio(id) {
  let l = obterLead(id);
  if (l.tipo !== 'reequilibrio') throw Object.assign(new Error('Só para contratos do Reequilíbrio'), { status: 400 });
  await reeq.atualizarIndices().catch(() => {});
  if (!l.reeq.clausula || l.reeq.clausula.erro) {
    const cl = await reeq.lerClausula(l.reeq).catch((e) => ({ erro: e.message }));
    if (cl) { l.reeq.clausula = { ...cl, lidoEm: new Date().toISOString().slice(0, 10) }; db.prepare('UPDATE leads SET reeq = ? WHERE id = ?').run(JSON.stringify(l.reeq), l.id); l = obterLead(id); }
  }
  const empresa = await dadosReceita(l);
  const { pacote } = await import('./reequilibrio-doc.js');
  return pacote({ lead: l, a: l.analise, empresa });
}

/** Só a análise para o jurídico (Word), sem o resto do pacote */
export async function analiseReequilibrio(id) {
  let l = obterLead(id);
  if (l.tipo !== 'reequilibrio') throw Object.assign(new Error('Só para contratos do Reequilíbrio'), { status: 400 });
  await reeq.atualizarIndices().catch(() => {});
  if (!l.reeq.clausula || l.reeq.clausula.erro) {
    const cl = await reeq.lerClausula(l.reeq).catch((e) => ({ erro: e.message }));
    if (cl) { l.reeq.clausula = { ...cl, lidoEm: new Date().toISOString().slice(0, 10) }; db.prepare('UPDATE leads SET reeq = ? WHERE id = ?').run(JSON.stringify(l.reeq), l.id); l = obterLead(id); }
  }
  const empresa = await dadosReceita(l);
  const { analiseJuridico } = await import('./reequilibrio-doc.js');
  const nome = String(l.empresa || 'empresa').replace(/[^\p{L}\d]+/gu, '-').slice(0, 40);
  return { buffer: await analiseJuridico({ lead: l, a: l.analise, empresa }), nome: `Analise-juridico-${nome}-contrato-${String(l.reeq?.contrato?.numero || l.id).replace(/[^\w]+/g, '-')}.docx` };
}

const enviadosHoje = () => db.prepare("SELECT COUNT(*) n FROM leads_envios WHERE canal IN ('email', 'email-followup') AND enviado_em >= datetime('now', '-1 day')").get().n;

export async function enviar(id, baseUrl, { assunto, texto } = {}) {
  const l = obterLead(id), cfg = oferta();
  if (!emailConfigurado()) throw new Error('Configure o envio de e-mail no Railway (veja o quadro "E-mail de envio" no topo da Prospecção). Enquanto isso, use "Copiar" ou o WhatsApp.');
  const m = mensagem(id, baseUrl);
  if (!m.para) throw new Error('Esta empresa não tem e-mail no cadastro do CNPJ. Use o telefone/WhatsApp.');
  if (db.prepare('SELECT 1 FROM leads_bloqueio WHERE chave IN (?, ?)').get(l.cnpj, m.para)) throw new Error('Esta empresa pediu para não receber mensagens.');
  if (enviadosHoje() >= cfg.limiteDia) throw new Error(`Limite de ${cfg.limiteDia} e-mails por dia atingido (evita que seu e-mail seja marcado como spam).`);
  // o usuário pode ter editado o texto: converte em parágrafos
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = texto
    ? htmlDe(String(texto).replace(/\n+—\n(Você recebeu esta mensagem|Para não receber)[\s\S]*$/, '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean))
    : m.html;
  if (l.contato?.emailInvalido && l.contato.emailInvalido === m.para) throw new Error('Este e-mail voltou (endereço inválido). Corrija o e-mail ou use o WhatsApp.');
  const assuntoFinal = String(assunto || m.assunto).slice(0, 200);
  const info = await enviarEmail(m.para, assuntoFinal, html, {
    ...(cfg.emailResposta ? { replyTo: cfg.emailResposta } : {}),
    headers: { 'List-Unsubscribe': `<${m.linkSair}>` },
  });
  db.prepare("INSERT INTO leads_envios (lead_id, canal, para, msg_id, assunto) VALUES (?, 'email', ?, ?, ?)").run(l.id, m.para, info?.messageId || null, assuntoFinal);
  db.prepare("UPDATE leads SET status = CASE WHEN status = 'novo' THEN 'contatado' ELSE status END, contatado_em = datetime('now') WHERE id = ?").run(l.id);
  return obterLead(id);
}

/** Situação do envio de e-mail: de qual endereço sai, para onde vão as respostas, envios e falhas recentes */
export async function estadoEmail() {
  const cfg = oferta();
  const remetente = remetenteEmail();
  const ultimos = db.prepare("SELECT e.para, e.enviado_em em, l.empresa FROM leads_envios e LEFT JOIN leads l ON l.id = e.lead_id WHERE e.canal IN ('email', 'email-followup') ORDER BY e.rowid DESC LIMIT 5").all();
  const falhas = db.prepare("SELECT para erro, enviado_em em FROM leads_envios WHERE canal LIKE 'email%falhou' AND enviado_em >= datetime('now', '-7 day') ORDER BY rowid DESC").all();
  return {
    configurado: emailConfigurado(), provedor: provedorEmail(), conexao: emailConfigurado() ? await verificarEmail() : null,
    remetente, responderPara: cfg.emailResposta || remetente, enviadosHoje: enviadosHoje(), limiteDia: cfg.limiteDia,
    totalEnviados: db.prepare("SELECT COUNT(*) n FROM leads_envios WHERE canal IN ('email', 'email-followup')").get().n,
    ultimos, falhas: falhas.length, ultimaFalha: falhas[0] || null,
  };
}

/** E-mail de teste para o próprio usuário: mostra como a mensagem chega e de qual endereço sai */
export async function emailTeste(para) {
  if (!emailConfigurado()) throw new Error('O envio de e-mail não está configurado no Railway.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(para || ''))) throw new Error('E-mail de destino inválido');
  const cfg = oferta();
  const paragrafos = [
    'Olá! Este é um e-mail de teste do Radar Licitações.',
    `As mensagens da prospecção saem deste endereço: ${remetenteEmail()}.`,
    `Quando a empresa clicar em "Responder", a resposta vai para: ${cfg.emailResposta || remetenteEmail()}.`,
    'Se este e-mail caiu no spam, marque como "Não é spam" e adicione o remetente aos contatos.',
    cfg.assinatura || 'Atenciosamente,',
  ];
  const info = await enviarEmail(para, 'Teste de envio — Radar Licitações', htmlDe(paragrafos), cfg.emailResposta ? { replyTo: cfg.emailResposta } : {});
  return { ok: true, para, remetente: remetenteEmail(), aceito: info?.accepted || [] };
}

export function registrarWhatsApp(id) {
  const l = obterLead(id);
  db.prepare("INSERT INTO leads_envios (lead_id, canal, para) VALUES (?, 'whatsapp', ?)").run(l.id, (l.contato?.celulares || [])[0] || '');
  db.prepare("UPDATE leads SET status = CASE WHEN status = 'novo' THEN 'contatado' ELSE status END, contatado_em = datetime('now') WHERE id = ?").run(l.id);
  return obterLead(id);
}

/** Descadastro (link no rodapé): bloqueia o CNPJ e o e-mail para sempre */
export function descadastrar(token) {
  const [cnpj] = String(token || '').split('.');
  if (!docOk(cnpj) || tokenDescadastro(cnpj) !== token) return false;
  const ins = db.prepare('INSERT OR IGNORE INTO leads_bloqueio (chave) VALUES (?)');
  ins.run(cnpj);
  for (const r of db.prepare('SELECT contato FROM leads WHERE cnpj = ?').all(cnpj)) { const e = r.contato && JSON.parse(r.contato).email; if (e) ins.run(e); }
  db.prepare("UPDATE leads SET status = 'descartado', notas = TRIM(notas || ' [pediu para não receber mensagens]') WHERE cnpj = ?").run(cnpj);
  return true;
}

/* ---------- Prévia: baixa o edital do PNCP e monta a proposta readequada no valor vencedor ---------- */
const EXT_OK = /\.(pdf|zip|xlsx|xls|csv|docx)$/i;
export async function arquivosDoEdital(lic, { maxMB = 60 } = {}) {
  const lista = await arquivosPncp(lic.orgaoCnpj, lic.ano, lic.sequencial);
  if (!lista?.length) throw new Error('O órgão não publicou arquivos desta licitação no PNCP.');
  const zip = new JSZip();
  let total = 0, n = 0;
  for (const a of lista.slice(0, 25)) {
    try {
      const r = await fetch(a.url, { signal: AbortSignal.timeout(90_000) });
      if (!r.ok) continue;
      const nomeHdr = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(r.headers.get('content-disposition') || '')?.[1];
      let nome = decodeURIComponent(nomeHdr || '') || a.titulo || `arquivo${n + 1}`;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!EXT_OK.test(nome)) {
        const ini = buf.subarray(0, 4).toString('latin1');
        nome += ini.startsWith('%PDF') ? '.pdf' : ini.startsWith('PK') ? `.${(await tipoOffice(buf)) || 'zip'}` : '';
      }
      if (!EXT_OK.test(nome)) continue;
      total += buf.length;
      if (total > maxMB * 1048576) break;
      zip.file(`${String(n + 1).padStart(2, '0')}-${nome.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120)}`, buf);
      n++;
    } catch { /* arquivo que não baixou: segue com os outros */ }
  }
  if (!n) throw new Error('Não consegui baixar os arquivos do edital no PNCP (tente de novo mais tarde).');
  return { buffer: await zip.generateAsync({ type: 'nodebuffer' }), arquivos: n };
}

/* ---------- Envio automático de e-mail ---------- */
export const auto = { ultimaRodada: null, ultimoEnvio: null, enviadosNaRodada: 0, erro: null, rodando: false };

/** Empresas que podem receber o e-mail automático agora (novas, com e-mail, nunca enviadas, não bloqueadas) */
function filaAutomatica(cfg) {
  const tipos = cfg.envioTipos === 'vencedor' ? "('vencedor')" : cfg.envioTipos === 'desclassificado' ? "('desclassificada', 'inabilitada')" : cfg.envioTipos === 'empresa' ? "('empresa')" : cfg.envioTipos === 'reequilibrio' ? "('reequilibrio')" : "('vencedor', 'desclassificada', 'inabilitada', 'empresa', 'reequilibrio')";
  return db.prepare(`SELECT l.id, l.cnpj, l.contato FROM leads l WHERE l.status = 'novo' AND l.tipo IN ${tipos}
      AND json_extract(l.contato, '$.email') <> '' AND json_extract(l.contato, '$.fontes') >= 2
      AND COALESCE(json_extract(l.contato, '$.emailInvalido'), '') <> json_extract(l.contato, '$.email')
      AND NOT EXISTS (SELECT 1 FROM leads_envios e WHERE e.lead_id = l.id AND e.canal IN ('email', 'email-falhou'))
      AND NOT EXISTS (SELECT 1 FROM leads_bloqueio b WHERE b.chave = l.cnpj OR b.chave = json_extract(l.contato, '$.email'))
    ORDER BY COALESCE(l.data_resultado, l.criado_em) DESC, l.id DESC LIMIT 500`).all()
    .filter((r) => cfg.envioContabilidade || !JSON.parse(r.contato).emailContador)
    .filter((r) => { const l = obterLead(r.id); return servicoDe(l.servico, cfg).ativo // empresa cujo serviço você não oferece fica de fora
      && !(l.tipo === 'vencedor' && l.propostaEnviada === true) // já enviou a proposta readequada: já tem quem faça
      && !(l.tipo === 'reequilibrio' && l.analise?.situacao !== 'pendente') // só quem já tem reajuste a receber
      && (l.tipo === 'vencedor' || l.tipo === 'empresa' || l.tipo === 'reequilibrio' || !cfg.setoresDesclassificados?.length || cfg.setoresDesclassificados.includes(l.setor)); });
}

/**
 * Chamado de hora em hora pelo servidor. Em dias úteis, das 8h às 18h (Brasília), manda uma parte do limite
 * diário a cada hora, com intervalo entre um e-mail e outro (não parece disparo em massa).
 */
export async function envioAutomatico(baseUrl, { ignorarHorario = false, intervaloMs = null } = {}) {
  const cfg = oferta();
  if ((!cfg.envioAutomatico && !cfg.followup) || auto.rodando) return;
  if (!emailConfigurado()) { auto.erro = 'Envio de e-mail não configurado no Railway: o envio automático está esperando.'; return; }
  const agora = new Date(Date.now() - 3 * 3600_000);
  const hora = agora.getUTCHours(), diaSemana = agora.getUTCDay();
  auto.ultimaRodada = new Date().toISOString();
  if (!ignorarHorario && (diaSemana === 0 || diaSemana === 6 || hora < 8 || hora >= 18)) { auto.erro = null; return; }
  const restante = cfg.limiteDia - enviadosHoje();
  if (restante <= 0) return;
  const lote = Math.ceil(restante / Math.max(1, 18 - Math.min(Math.max(hora, 8), 17)));
  // follow-ups primeiro (empresas que já conhecem a mensagem), depois as novas
  const fila = [...(cfg.followup ? filaFollowup(cfg).map((r) => ({ ...r, followup: true })) : []),
    ...(cfg.envioAutomatico ? filaAutomatica(cfg) : [])].slice(0, lote);
  auto.rodando = true; auto.enviadosNaRodada = 0; auto.erro = null;
  try {
    for (const r of fila) {
      try {
        if (r.followup) await enviarFollowup(r.id, baseUrl); else await enviar(r.id, baseUrl);
        auto.enviadosNaRodada++; auto.ultimoEnvio = new Date().toISOString();
      }
      catch (e) {
        if (/SMTP|Invalid login|auth|ECONN|ETIMEDOUT|timeout|limite|HTTP 40[13]|recusou|configurado/i.test(e.message)) { auto.erro = e.message; break; } // problema geral: para a rodada
        db.prepare("INSERT INTO leads_envios (lead_id, canal, para) VALUES (?, 'email-falhou', ?)").run(r.id, String(e.message).slice(0, 200));
      }
      await new Promise((res) => setTimeout(res, intervaloMs ?? 20_000 + Math.random() * 40_000)); // 20 a 60 s entre e-mails
    }
  } finally { auto.rodando = false; }
}

/* ---------- Follow-up: segundo e-mail, na mesma conversa, para quem não respondeu ---------- */
function filaFollowup(cfg) {
  return db.prepare(`SELECT l.id FROM leads l
      JOIN leads_envios e ON e.lead_id = l.id AND e.canal = 'email'
      WHERE l.status = 'contatado' AND e.enviado_em <= datetime('now', ?)
        AND NOT EXISTS (SELECT 1 FROM leads_envios f WHERE f.lead_id = l.id AND f.canal IN ('email-followup', 'email-followup-falhou'))
        AND NOT EXISTS (SELECT 1 FROM leads_respostas r WHERE r.lead_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM leads_bloqueio b WHERE b.chave = l.cnpj OR b.chave = e.para)
        AND COALESCE(json_extract(l.contato, '$.emailInvalido'), '') <> e.para
      GROUP BY l.id ORDER BY MIN(e.enviado_em) LIMIT 300`).all(`-${cfg.followupDias} days`)
    .filter((r) => servicoDe(obterLead(r.id).servico, cfg).ativo);
}

export function textoFollowup(id, baseUrl) {
  const l = obterLead(id), cfg = oferta(), lic = l.licitacao;
  const env = db.prepare("SELECT para, msg_id, assunto, enviado_em FROM leads_envios WHERE lead_id = ? AND canal = 'email' ORDER BY rowid LIMIT 1").get(l.id);
  if (!env) throw new Error('Esta empresa ainda não recebeu o primeiro e-mail.');
  const sv = servicoDe(l.servico, cfg);
  const numero = String(lic.titulo || '').replace(/^Edital\s*/i, '').split('|')[0].trim();
  const dataEnvio = new Date(`${env.enviado_em.replace(' ', 'T')}Z`).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const vars = {
    empresa: titulo(l.contato?.fantasia || l.empresa), data: dataEnvio,
    licitacao: `${aArt(lic.modalidade)} ${lic.modalidade || 'licitação'}${numero ? ` ${numero}` : ''} de ${titulo(lic.municipio)}/${lic.uf}`,
    servico: sv.texto, exito: condicoes(cfg, l.tipo), assinatura: cfg.assinatura || 'Atenciosamente,', whatsapp: cfg.telefone ? ` ou chamar no WhatsApp ${cfg.telefone}` : '',
  };
  const texto = String(cfg.followupTexto || OFERTA_PADRAO.followupTexto).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  const linkSair = `${baseUrl}/api/descadastrar?t=${encodeURIComponent(tokenDescadastro(l.cnpj))}`;
  return { para: env.para, msgId: env.msg_id, assunto: /^re:/i.test(env.assunto || '') ? env.assunto : `Re: ${env.assunto || 'nossa mensagem'}`,
    texto, html: htmlDe(texto.split(/\n{2,}/)), linkSair };
}

export async function enviarFollowup(id, baseUrl) {
  const l = obterLead(id), cfg = oferta();
  if (!emailConfigurado()) throw new Error('Envio de e-mail não configurado');
  if (enviadosHoje() >= cfg.limiteDia) throw new Error(`Limite de ${cfg.limiteDia} e-mails por dia atingido.`);
  const f = textoFollowup(id, baseUrl);
  if (db.prepare('SELECT 1 FROM leads_bloqueio WHERE chave IN (?, ?)').get(l.cnpj, f.para)) throw new Error('Esta empresa pediu para não receber mensagens.');
  try {
    const info = await enviarEmail(f.para, f.assunto, f.html, {
      ...(cfg.emailResposta ? { replyTo: cfg.emailResposta } : {}),
      ...(f.msgId ? { inReplyTo: f.msgId, references: [f.msgId] } : {}), // cai na mesma conversa do primeiro e-mail
      headers: { 'List-Unsubscribe': `<${f.linkSair}>` },
    });
    db.prepare("INSERT INTO leads_envios (lead_id, canal, para, msg_id, assunto) VALUES (?, 'email-followup', ?, ?, ?)").run(l.id, f.para, info?.messageId || null, f.assunto);
  } catch (e) {
    if (!/SMTP|Invalid login|auth|ECONN|ETIMEDOUT|timeout|HTTP 40[13]|recusou|configurado/i.test(e.message)) db.prepare("INSERT INTO leads_envios (lead_id, canal, para) VALUES (?, 'email-followup-falhou', ?)").run(l.id, String(e.message).slice(0, 200));
    throw e;
  }
}

/* ---------- Respostas (usadas pela leitura da caixa de entrada) ---------- */
const PROVEDORES = /^(gmail|hotmail|outlook|live|yahoo|bol|uol|terra|ig|icloud|me|msn|globo|zipmail|r7|protonmail)\./i;
const dominio = (e) => String(e || '').toLowerCase().split('@')[1] || '';

/** Encontra o lead de um e-mail recebido: pelo id da mensagem respondida, pelo endereço ou pelo domínio da empresa */
export function leadDaMensagem({ de, idsRelacionados = [] }) {
  for (const id of idsRelacionados) {
    const r = db.prepare('SELECT lead_id FROM leads_envios WHERE msg_id = ? LIMIT 1').get(id);
    if (r) return r.lead_id;
  }
  const email = String(de || '').toLowerCase();
  if (!email) return null;
  const porEndereco = db.prepare("SELECT lead_id FROM leads_envios WHERE lower(para) = ? AND canal LIKE 'email%' ORDER BY rowid DESC LIMIT 1").get(email);
  if (porEndereco) return porEndereco.lead_id;
  const dom = dominio(email);
  if (!dom || PROVEDORES.test(dom)) return null; // gmail/hotmail não identificam a empresa
  const porDominio = db.prepare("SELECT lead_id FROM leads_envios WHERE lower(para) LIKE ? AND canal LIKE 'email%' ORDER BY rowid DESC LIMIT 1").get(`%@${dom}`);
  return porDominio?.lead_id ?? null;
}

export const RE_SAIR = /^\s*(sair|remover|remova|descadastr\w*|cancelar|parar|stop|unsubscribe)\b|n[aã]o (tenho|temos) interesse|n[aã]o quero (mais )?receber|n[aã]o (me |nos )?(envie|mande)m?|pare(m)? de (enviar|mandar)|(retire|remova|tirem?) (meu|nosso|o) (e-?mail|contato|nome)|n[aã]o desejo receber/i;

/** Registra uma resposta ou um pedido de SAIR (chave = identificador único da mensagem, evita duplicar) */
export function registrarResposta(leadId, { de, assunto, trecho, data, chave }) {
  const sair = RE_SAIR.test(String(trecho || '')) || RE_SAIR.test(String(assunto || '').replace(/^(re|res|enc|fw|fwd):\s*/i, ''));
  const r = db.prepare('INSERT OR IGNORE INTO leads_respostas (lead_id, tipo, de, assunto, trecho, data, chave) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(leadId, sair ? 'sair' : 'resposta', de, String(assunto || '').slice(0, 300), String(trecho || '').slice(0, 1000), data, chave);
  if (!r.changes) return null;
  if (sair) {
    const l = db.prepare('SELECT cnpj FROM leads WHERE id = ?').get(leadId);
    const ins = db.prepare('INSERT OR IGNORE INTO leads_bloqueio (chave) VALUES (?)');
    if (l) ins.run(l.cnpj);
    if (de) ins.run(String(de).toLowerCase());
    db.prepare("UPDATE leads SET status = 'descartado', notas = TRIM(COALESCE(notas, '') || ' [pediu para não receber mensagens]') WHERE id = ?").run(leadId);
  } else {
    db.prepare("UPDATE leads SET status = 'respondeu' WHERE id = ? AND status IN ('novo', 'contatado')").run(leadId);
  }
  return sair ? 'sair' : 'resposta';
}

/** E-mail que voltou (endereço inválido): marca no contato e tira da fila automática */
export function registrarEmailVoltou(email, { assunto, data, chave }) {
  const e = String(email || '').toLowerCase();
  const leads = db.prepare("SELECT DISTINCT lead_id FROM leads_envios WHERE lower(para) = ? AND canal LIKE 'email%'").all(e);
  let n = 0;
  for (const { lead_id: id } of leads) {
    const r = db.prepare('INSERT OR IGNORE INTO leads_respostas (lead_id, tipo, de, assunto, trecho, data, chave) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, 'voltou', e, String(assunto || '').slice(0, 300), `O e-mail para ${e} voltou: endereço inválido ou caixa cheia.`, data, `${chave}:${id}`);
    if (!r.changes) continue;
    const row = db.prepare('SELECT contato FROM leads WHERE id = ?').get(id);
    const c = row?.contato ? JSON.parse(row.contato) : {};
    c.emailInvalido = e;
    db.prepare('UPDATE leads SET contato = ? WHERE id = ?').run(JSON.stringify(c), id);
    n++;
  }
  return n;
}

export function respostasDe(id) {
  return db.prepare('SELECT tipo, de, assunto, trecho, data FROM leads_respostas WHERE lead_id = ? ORDER BY id DESC').all(Number(id));
}

/* ---------- Raio-X da empresa ---------- */
/** Raio-X + mensagem pronta oferecendo o que apareceu (licitações abertas no ramo e reajuste a receber) */
export async function raioxEmpresa(id, { forcar = false } = {}) {
  const l = obterLead(id), cfg = oferta();
  const { raiox } = await import('./raiox.js');
  const r = await raiox(l, { forcar });
  return { ...r, mensagem: mensagemRaiox(l, r, cfg) };
}
/** Texto do Raio-X: licitações abertas no ramo e contratos com reajuste (dizendo quais) */
export function mensagemRaiox(l, r, cfg = oferta()) {
  const nome = titulo(l.contato?.fantasia || l.empresa || r.empresa?.razao || '');
  const ab = r.abertas, t = r.totais;
  const partes = [];
  const exemplos = ab.exemplos.slice(0, 3).map((x) => `• ${x.objeto.slice(0, 110)}${x.objeto.length > 110 ? '…' : ''} — ${titulo(x.municipio)}/${x.uf}`);
  if (ab.total >= 3) partes.push(`Hoje há ${fmtN(ab.total)} licitações abertas para ${ab.rotulo} em ${ab.uf}. Algumas delas:\n${exemplos.join('\n')}`);
  else if (ab.totalBrasil) partes.push(`Hoje há ${fmtN(ab.totalBrasil)} licitações abertas no Brasil para ${ab.rotulo}. Algumas delas:\n${exemplos.join('\n')}`);
  if (t.comReajuste) {
    // diz quais contratos: número, órgão, cidade e o que é (sem índice, percentual ou datas)
    const comR = (r.contratos || []).filter((x) => x.analise && ['pendente', 'em_breve'].includes(x.analise.situacao) && x.analise.confianca?.nivel !== 'baixa')
      .sort((a, b) => (b.analise.total || 0) - (a.analise.total || 0));
    const linhas = comR.slice(0, 3).map((x) => `• Contrato${x.numero ? ` ${String(x.numero).replace(/^contrato\s*/i, '')}` : ''} com ${titulo(x.orgao)}${x.municipio ? ` (${titulo(x.municipio)}/${x.uf})` : ''}${x.objeto ? ` — ${x.objeto.slice(0, 90)}${x.objeto.length > 90 ? '…' : ''}` : ''}${x.analise.situacao === 'em_breve' ? ' (o direito nasce em breve)' : ''}`);
    partes.push(`Olhando os contratos públicos de vocês, ${t.comReajuste > 1 ? `${t.comReajuste} deles têm` : 'um deles tem'} reajuste a receber que ainda não foi pedido${faixaValor(t.valorReajuste) ? ` — pelas nossas contas, ${faixaValor(t.valorReajuste)} no total` : ''}:\n${linhas.join('\n')}${comR.length > 3 ? `\n• e mais ${comR.length - 3}` : ''}\n\nEsse pedido tem prazo.`);
  }
  const oferecer = [ab.total || ab.totalBrasil ? 'montar as propostas dessas licitações' : '', t.comReajuste ? 'fazer o pedido de reajuste' : ''].filter(Boolean).join(' e ');
  const texto = partes.length ? [
    `Olá, equipe da ${nome}! Obrigado pelo retorno.`,
    `Fiz um levantamento rápido da empresa de vocês e encontrei ${partes.length > 1 ? 'duas oportunidades' : 'uma oportunidade'} que pode${partes.length > 1 ? 'm' : ''} interessar:`,
    ...partes.map((p, i) => (partes.length > 1 ? `${i + 1}) ${p}` : p)),
    `Podemos ${oferecer} para vocês, no mesmo modelo: só recebemos em caso de vitória.`,
    'Quer que eu mande a lista completa?',
    cfg.assinatura || '',
  ].filter(Boolean).join('\n\n') : '';
  return texto;
}
/**
 * Tudo para abrir o pregão de um lead: página da licitação no PNCP, portal onde a disputa acontece (Compras.gov, BLL, BNC…),
 * situação, valores e os documentos publicados (edital, ata, resultado…), cada um com link direto.
 */
/** Soma dias úteis (sábado e domingo não contam; feriados não entram na conta: o prazo real pode ser um dia maior) */
function somaDiasUteis(isoData, n) {
  const d = new Date(`${isoData}T12:00:00Z`);
  for (let i = 0; i < n;) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) i++; }
  return d.toISOString().slice(0, 10);
}
export async function pregaoDoLead(id) {
  const l = obterLead(id);
  if (!l) throw Object.assign(new Error('Lead não encontrado'), { status: 404 });
  const lic = l.licitacao || {};
  const achar = (t) => /editais\/(\d{14})\/(\d{4})\/(\d+)/.exec(String(t || ''));
  let m = achar(lic.editalPncp) || achar(lic.linkPncp) || achar(l.reeq?.compra?.linkPncp);
  if (!m) { const c = /^(\d{14})-\d-(\d+)\/(\d{4})$/.exec(String(l.reeq?.compra?.controle || '')); if (c) m = [null, c[1], c[3], String(Number(c[2]))]; }
  if (!m) return { ok: false, motivo: 'Esta licitação não tem o endereço do pregão no PNCP.' };
  const [, cnpj, ano, seq] = m;
  const pncp = `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}`;
  const base = 'https://pncp.gov.br/api';
  const get = async (u) => { try { const r = await fetch(u, { signal: AbortSignal.timeout(30_000), headers: { Accept: 'application/json', 'User-Agent': 'RadarLicitacoes/1.0' } }); return r.ok ? await r.json() : null; } catch { return null; } };
  const pn = `${base}/pncp/v1/orgaos/${cnpj}/compras/${ano}/${seq}`;
  const [compra, arqs, itensBrutos, hist] = await Promise.all([get(`${base}/consulta/v1/orgaos/${cnpj}/compras/${ano}/${seq}`), get(`${pn}/arquivos`), get(`${pn}/itens`), get(`${pn}/historico`)]);
  const dia = (x) => String(x || '').slice(0, 10) || null;
  const documentos = (arqs || []).filter((a) => a.statusAtivo !== false).map((a) => ({ titulo: a.titulo || a.tipoDocumentoNome || 'Documento', tipo: a.tipoDocumentoNome || '', data: dia(a.dataPublicacaoPncp),
    url: a.url || a.uri || `${base}/pncp/v1/orgaos/${cnpj}/compras/${ano}/${seq}/arquivos/${a.sequencialDocumento}` })).sort((a, b) => String(b.data).localeCompare(String(a.data)));
  // itens da licitação e, de cada um, quem venceu e por quanto (a sessão da disputa): até 40 itens
  const itens = await Promise.all((itensBrutos || []).slice(0, 40).map(async (it) => {
    const res = it.temResultado ? await get(`${pn}/itens/${it.numeroItem}/resultados`) : null;
    return { numero: it.numeroItem, descricao: it.descricao || '', quantidade: it.quantidade, unidade: it.unidadeMedida || '', valorUnitario: Number(it.valorUnitarioEstimado) || null, valorTotal: Number(it.valorTotal) || null, situacao: it.situacaoCompraItemNome || '',
      resultados: (res || []).filter((x) => !x.dataCancelamento).map((x) => ({ empresa: x.nomeRazaoSocialFornecedor || '', cnpj: String(x.niFornecedor || '').replace(/\D/g, ''), valorTotal: Number(x.valorTotalHomologado) || null, valorUnitario: Number(x.valorUnitarioHomologado) || null,
        desconto: x.percentualDesconto != null ? Number(x.percentualDesconto) : null, quantidade: x.quantidadeHomologada, data: dia(x.dataResultado), classificacao: x.ordemClassificacaoSrp || null, porte: x.porteFornecedorNome || '' })) };
  }));
  const historico = (hist || []).map((h) => ({ data: String(h.logManutencaoDataInclusao || '').slice(0, 16).replace('T', ' '), acao: h.tipoLogManutencaoNome || '', o_que: h.documentoTitulo ? `${h.documentoTipo || 'Documento'}: ${h.documentoTitulo}` : h.categoriaLogManutencaoNome || '', item: h.itemNumero || null, justificativa: h.justificativa || '' }))
    .sort((a, b) => b.data.localeCompare(a.data)).slice(0, 30);
  // avisos: recurso, impugnação, suspensão, anulação e prazos abertos (prazos legais contados do resultado; feriados não entram na conta)
  const hoje = new Date().toISOString().slice(0, 10);
  const lei8666 = /8\.?666/.test(compra?.amparoLegal?.nome || '');
  const diasRec = lei8666 ? 5 : 3;
  const datas = itens.flatMap((it) => it.resultados.map((x) => x.data)).filter(Boolean).sort();
  const dataResultado = datas.length ? datas[datas.length - 1] : (l.dataResultado ? String(l.dataResultado).slice(0, 10) : null);
  const alertas = [], prazos = [];
  if (dataResultado) {
    const ate = somaDiasUteis(dataResultado, diasRec), restante = Math.round((new Date(`${ate}T12:00:00Z`) - new Date(`${hoje}T12:00:00Z`)) / 86400000);
    prazos.push({ tipo: 'Recurso contra o resultado', ate, restante, aberto: restante >= 0, base: `${diasRec} dias úteis do resultado (${lei8666 ? 'Lei 8.666, art. 109' : 'Lei 14.133, art. 165'}); confira no edital` });
    if (restante >= 0) alertas.push({ nivel: 'aviso', texto: `Prazo de recurso ainda aberto até ${ate.split('-').reverse().join('/')} (${restante === 0 ? 'termina hoje' : `${restante} dia(s)`}), se o edital não fixar outro.` });
    const dias = Math.round((new Date(`${hoje}T12:00:00Z`) - new Date(`${dataResultado}T12:00:00Z`)) / 86400000);
    if (!l.contratoAssinado && dias > 30 && !alertas.length) alertas.push({ nivel: 'info', texto: `Resultado há ${dias} dias e o contrato ainda não consta como assinado: vale perguntar ao órgão sobre a convocação.` });
  }
  const palavras = /recurso|impugna|suspens|revog|anul|cancel|contrarraz/i;
  for (const h of historico) if (palavras.test(h.o_que) || palavras.test(h.justificativa)) alertas.push({ nivel: 'perigo', texto: `${h.data.slice(0, 10).split('-').reverse().join('/')}: ${h.acao} · ${h.o_que}${h.justificativa ? ` — ${h.justificativa}` : ''}` });
  const sit = `${compra?.situacaoCompraNome || ''} ${itens.map((x) => x.situacao).join(' ')}`;
  if (/anulad|revogad|suspens|cancelad|fracassad|deserta/i.test(sit)) alertas.unshift({ nivel: 'perigo', texto: `Situação no PNCP: ${(sit.match(/anulad\w*|revogad\w*|suspens\w*|cancelad\w*|fracassad\w*|deserta\w*/i) || [''])[0]}.` });
  return { ok: true, alertas, prazos, meuCnpj: String(l.cnpj || '').replace(/\D/g, ''), itens, totalItens: (itensBrutos || []).length, historico, pncp, numero: compra?.numeroCompra ? `${compra.numeroCompra}/${compra.anoCompra}` : '', modalidade: compra?.modalidadeNome || lic.modalidade || '', situacao: compra?.situacaoCompraNome || '',
    orgao: compra?.orgaoEntidade?.razaoSocial || lic.orgao || '', processo: compra?.processo || '', portal: compra?.linkSistemaOrigem || '', abertura: dia(compra?.dataAberturaProposta), encerramento: dia(compra?.dataEncerramentoProposta),
    valorEstimado: Number(compra?.valorTotalEstimado) || null, valorHomologado: Number(compra?.valorTotalHomologado) || null, objeto: compra?.objetoCompra || lic.objeto || '', documentos };
}

export async function raioxParaReequilibrio(id, controle) {
  const { paraReequilibrio } = await import('./raiox.js');
  return paraReequilibrio(obterLead(id), String(controle || ''));
}

// leads repetidos de antes (CNPJ errado da ata já corrigido, mas a empresa já existia com o CNPJ certo na mesma licitação): junta
try {
  for (const x of db.prepare("SELECT id, cnpj, licitacao_id, contato FROM leads WHERE json_extract(contato, '$.cnpjCorrigido.para') IS NOT NULL").all()) {
    if (cnpjValido(x.cnpj)) continue;
    const para = JSON.parse(x.contato).cnpjCorrigido.para;
    const dup = db.prepare('SELECT id FROM leads WHERE licitacao_id = ? AND cnpj = ?').get(x.licitacao_id, para);
    if (dup) mesclarLeads(x.id, dup.id, JSON.parse(x.contato));
    else db.prepare('UPDATE leads SET cnpj = ? WHERE id = ?').run(para, x.id);
  }
} catch (e) { console.error('[prospeccao] juntar repetidos', e.message); }

/* ---------- O que oferecer: todos os serviços possíveis para uma empresa, com a evidência de cada um ---------- */
const diasEntre = (a, b) => Math.round((Date.parse(`${String(b).slice(0, 10)}T12:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T12:00:00Z`)) / 86400_000);
/** Lista de oportunidades (da mais forte para a mais fraca) a partir do lead e do Raio-X */
export function planoServicos(l, r, hojeIso = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)) {
  const itens = [];
  const add = (o) => itens.push({ prioridade: 5, contratos: [], ...o, servicoNome: SERVICOS[o.servico]?.nome || o.servico });
  const contratos = r?.contratos || [];
  const confiavel = (x) => x.analise && x.analise.confianca?.nivel !== 'baixa';
  const local = (x) => `${titulo(x.orgao)}${x.municipio ? ` (${titulo(x.municipio)}/${x.uf})` : ''}`;
  const resumoCt = (x) => ({ controle: x.controle, numero: x.numero || '', orgao: local(x), objeto: String(x.objeto || '').slice(0, 140), valor: x.valor || 0, fim: x.fim || '', estimativa: x.analise?.total || 0, leadReeq: x.leadReeq || null, link: x.link || '' });
  // 1) reajuste a receber nos contratos dela
  const pend = contratos.filter((x) => confiavel(x) && x.analise.situacao === 'pendente').sort((a, b) => (b.analise.total || 0) - (a.analise.total || 0));
  if (pend.length) {
    const soma = pend.reduce((t, x) => t + (x.analise.total || 0), 0);
    add({ servico: 'reequilibrio', prioridade: 1, titulo: `Reajuste a receber em ${pend.length} contrato(s)`,
      porque: `Pelos dados públicos, ${pend.length === 1 ? 'o contrato abaixo está' : 'os contratos abaixo estão'} há mais de 1 ano sem reajuste registrado no PNCP${soma ? ` — estimativa de ${faixaValor(soma) || fmtR(soma)}, se houver direito` : ''}.`,
      frase: `reajuste que parece não ter sido pedido em ${pend.length === 1 ? `o contrato ${pend[0].numero ? `nº ${pend[0].numero} ` : ''}com ${local(pend[0])}` : `${pend.length} contratos (${pend.slice(0, 2).map(local).join(', ')}${pend.length > 2 ? '…' : ''})`}`,
      contratos: pend.slice(0, 5).map(resumoCt) });
  }
  // 2) reajuste chegando
  const breve = contratos.filter((x) => confiavel(x) && x.analise.situacao === 'em_breve');
  if (breve.length) add({ servico: 'reequilibrio', prioridade: 2, titulo: `Reajuste chegando em ${breve.length} contrato(s)`,
    porque: 'O contrato completa 1 ano em breve: pedindo com antecedência, a empresa não perde nenhum mês de diferença.',
    frase: `o reajuste de ${breve.length === 1 ? `o contrato com ${local(breve[0])}` : `${breve.length} contratos`}, que vence em breve`, contratos: breve.slice(0, 5).map(resumoCt) });
  // 3) contratos terminando: prorrogação / aditivo
  const terminando = contratos.filter((x) => x.ativo && x.fim && diasEntre(hojeIso, x.fim) >= 0 && diasEntre(hojeIso, x.fim) <= 120);
  if (terminando.length) add({ servico: 'contrato', prioridade: 2, titulo: `${terminando.length} contrato(s) terminando em até 4 meses`,
    porque: 'Prorrogação, aditivo de prazo/valor e reajuste antes de renovar precisam ser pedidos antes do fim da vigência.',
    frase: `a prorrogação de ${terminando.length === 1 ? `o contrato com ${local(terminando[0])}, que termina em ${String(terminando[0].fim).split('-').reverse().join('/')}` : `${terminando.length} contratos que terminam nos próximos meses`}`,
    contratos: terminando.slice(0, 5).map(resumoCt) });
  // 4) gestão dos contratos vigentes
  const ativos = contratos.filter((x) => x.ativo);
  if (ativos.length >= 2 && !terminando.length) add({ servico: 'contrato', prioridade: 4, titulo: `Gestão de ${ativos.length} contratos vigentes`,
    porque: `A empresa tem ${ativos.length} contratos públicos em andamento (${fmtR(ativos.reduce((t, x) => t + (x.valor || 0), 0))}): medições, aditivos, reajustes e prazos dão trabalho todo mês.`,
    frase: `o acompanhamento dos ${ativos.length} contratos públicos em andamento (aditivos, reajustes e prazos)` });
  // 5) a licitação que ela perdeu
  if (l.tipo !== 'vencedor' && l.tipo !== 'empresa' && l.tipo !== 'reequilibrio') {
    const dias = l.dataResultado ? diasEntre(l.dataResultado, hojeIso) : null;
    const semMotivo = !l.motivo || /n[aã]o (est[aá] )?escrito|sem motivo/i.test(l.motivo);
    if (dias != null && dias <= 7) add({ servico: 'recurso', prioridade: 1, titulo: 'Recurso da licitação que ela perdeu (prazo curto)',
      porque: `O resultado saiu há ${dias} dia(s). Se ainda estiver no prazo de recurso, dá para contestar a ${semMotivo ? 'desclassificação (o motivo nem está escrito na ata — pedir o parecer ao órgão)' : 'decisão'}.`,
      frase: 'a análise de recurso da licitação em que a empresa ficou de fora, se ainda estiver no prazo' });
    if (l.lancePosicao === 2 || l.ganhandoLance) add({ servico: 'sessoes', prioridade: 2, titulo: 'Ela tinha o melhor (ou 2º) lance',
      porque: 'Se o vencedor for desclassificado ou não assinar, a empresa pode ser convocada: vale acompanhar a sessão e os prazos de perto.',
      frase: 'o acompanhamento da licitação em que vocês ficaram bem colocados (podem ser convocados)' });
    const causa = { documentacao: ['habilitacao', 'documentação'], preco: [SERVICOS[l.servicoSugerido] ? l.servicoSugerido : 'propostas', 'proposta/planilha'], planilha: [SERVICOS[l.servicoSugerido] ? l.servicoSugerido : 'propostas', 'planilha'], tecnico: ['edital', 'parte técnica'], prazo: ['sessoes', 'prazo'] }[l.categoria];
    if (causa) add({ servico: causa[0], prioridade: 3, titulo: `Não perder a próxima por ${causa[1]}`,
      porque: `Ela perdeu por ${causa[1]}. Isso se corrige antes da próxima licitação.`, frase: `a revisão de ${causa[1]} para não perder a próxima` });
    else if (semMotivo) add({ servico: 'geral', prioridade: 3, titulo: 'Descobrir por que ela perdeu',
      porque: 'O motivo não está escrito na ata. Pedir o parecer ao órgão mostra o que corrigir (e se cabe recurso).', frase: 'descobrir o motivo da desclassificação e corrigir para as próximas' });
  }
  // 6) carona na ata que ela ganhou
  if (l.tipo === 'vencedor' && (l.licitacao?.srp || /registro de pre[cç]os/i.test(l.licitacao?.objeto || ''))) add({ servico: 'carona', prioridade: 2, titulo: 'Levar a ata dela para outros órgãos (carona)',
    porque: 'Ela venceu um registro de preços: outros órgãos podem aderir à ata e comprar dela sem nova licitação.', frase: 'oferecer a ata de registro de preços que vocês ganharam para outros órgãos (carona)' });
  // 7) licitações abertas no ramo
  const ab = r?.abertas;
  if (ab?.total) {
    const ex = (ab.exemplos || []).filter((x) => x.valor).sort((a, b) => b.valor - a.valor).slice(0, 3);
    add({ servico: 'propostas', prioridade: 3, titulo: `${ab.total} licitações abertas no ramo dela${ab.uf ? ` em ${ab.uf}` : ''}`,
      porque: ex.length ? `Por exemplo: ${ex.map((x) => `${titulo(x.municipio)}/${x.uf} ${fmtR(x.valor)}`).join('; ')}.` : 'Licitações com propostas abertas agora.',
      frase: `${ab.total} licitações abertas agora no ramo de vocês${ab.uf ? ` em ${ab.uf}` : ''}${ex[0] ? ` (uma delas em ${titulo(ex[0].municipio)}, de ${fmtR(ex[0].valor)})` : ''}`, exemplos: ex });
    add({ servico: 'radar', prioridade: 4, titulo: 'Radar mensal de licitações',
      porque: `Com ${ab.total} licitações abertas no ramo, um aviso semanal das que valem a pena economiza tempo e evita perder prazo.`, frase: 'um radar mensal com as licitações do ramo de vocês, já filtradas' });
  }
  return itens.sort((a, b) => a.prioridade - b.prioridade);
}
/** Mensagem única oferecendo o que apareceu (sem prometer resultado) */
export function mensagemPlano(l, itens, cfg = oferta()) {
  const nome = titulo(l.contato?.fantasia || l.empresa || '');
  const fortes = itens.slice(0, 4);
  return [
    `Olá, equipe da ${nome}!`,
    'Olhando os dados públicos da empresa no Portal Nacional de Contratações (PNCP), vimos algumas oportunidades em que podemos ajudar:',
    fortes.map((x) => `• ${x.frase.charAt(0).toUpperCase()}${x.frase.slice(1)};`).join('\n').replace(/;$/, '.'),
    pend(itens) ? 'Os valores de reajuste são estimativas com os dados publicados: o direito e o valor exato dependem da análise do contrato.' : '',
    `Podemos conversar 10 minutos para eu mostrar o que encontrei? ${ctaEmail(cfg)}`,
    cfg.assinatura || 'Atenciosamente,',
  ].filter(Boolean).join('\n\n');
}
const pend = (itens) => itens.some((x) => x.servico === 'reequilibrio');
/** Alerta de TESTE do radar: o mesmo texto que a empresa receberia (licitações abertas do ramo e estado dela), para você enviar ao WhatsApp que quiser */
export async function radarTeste(id, base = '') {
  const l = obterLead(id), lic = l.licitacao || {};
  let op = oportunidadesDoRamo(lic.cnae, lic.uf), rotulo = op.rotulo, uf = lic.uf || '';
  if (!rotulo) { // lead sem CNAE: usa o ramo que o Raio-X identificou
    const { raiox } = await import('./raiox.js');
    const r = await raiox(l, {}).catch(() => null);
    rotulo = r?.abertas?.rotulo || ''; uf = r?.abertas?.uf || uf;
    if (rotulo && r.abertas) op = { total: r.abertas.total || 0, exemplos: r.abertas.exemplos || [] };
  }
  const exemplos = (op.exemplos || []).slice(0, 5);
  if (!rotulo || !exemplos.length) return { ok: false, motivo: 'Não achei licitações abertas no ramo desta empresa para montar o teste.' };
  const texto = mensagemRadar({ para: l.empresa || '', ramo: rotulo, uf, total: op.total || exemplos.length, itens: exemplos, teste: true });
  return { ok: true, texto, total: op.total || exemplos.length, ramo: rotulo, uf };
}

export async function oQueOferecer(id, { forcar = false } = {}) {
  const l = obterLead(id), cfg = oferta();
  const { raiox } = await import('./raiox.js');
  const r = await raiox(l, { forcar }).catch((e) => ({ erro: e.message, contratos: [], abertas: null }));
  const itens = planoServicos(l, r);
  return { itens, mensagem: itens.length ? mensagemPlano(l, itens, cfg) : '', erroRaiox: r.erro || (r.erroContratos ? 'O PNCP não respondeu a busca de contratos: tente Atualizar.' : ''),
    totais: r.totais || null, empresa: r.empresa || null };
}

// v59: junta cadastros repetidos do mesmo certame e manda reler as atas dos leads sem linha do tempo (uma vez)
try {
  const feito = getConfig('prospeccao_v59');
  if (!feito) {
    juntarDuplicados();
    const chaves = new Set(db.prepare("SELECT licitacao_id FROM leads WHERE tipo <> 'vencedor' AND tipo <> 'empresa' AND tipo <> 'importacao' AND tipo <> 'reequilibrio' AND eventos IS NULL").all().map((r) => chaveCompra(r.licitacao_id)));
    const del = db.prepare('DELETE FROM atas_lidas WHERE licitacao_id = ?');
    for (const r of db.prepare('SELECT licitacao_id FROM atas_lidas').all()) if (chaves.has(chaveCompra(r.licitacao_id))) del.run(r.licitacao_id);
    setConfig('prospeccao_v59', '1');
  }
} catch (e) { console.error('[v59]', e.message); }

// v60: o usuário quer todas as empresas, de todos os setores (antes só o setor marcado era lido das atas)
try {
  if (!getConfig('prospeccao_v60')) {
    const o = JSON.parse(getConfig('prospeccao_oferta') || '{}');
    o.setoresDesclassificados = []; o.desclassificadosEngenharia = false;
    setConfig('prospeccao_oferta', JSON.stringify(o));
    setConfig('prospeccao_v60', '1');
  }
} catch (e) { console.error('[v60]', e.message); }
