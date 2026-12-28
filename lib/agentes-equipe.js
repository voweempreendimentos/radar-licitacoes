// Equipe de agentes: (1) preços pesquisa o que o governo pagou, (2) margem e demanda calcula e avalia, (3) marketing cria a campanha,
// (4) juiz confere tudo contra os dados e as regras da marca, decide se cada agente trabalhou certo e manda refazer o que falhou.
import crypto from 'node:crypto';
import { buscarPrecos, claude, iaConfigurada } from './agente-precos.js';

const FONE_OFICIAL = '3519-0231';
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const reais = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const texto = (j) => (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();

/* ---------- cálculo determinístico: margem e demanda (não depende da IA) ---------- */
export function calcularMargemDemanda(d, custo = null) {
  const u = d.precosPorUnidade?.[0] || null;
  const meses = (d.evolucaoMensal || []).filter((m) => m && (m.compras || m.n || m.itens));
  const out = { unidade: u?.unidade || null, amostraPrecos: u?.compras || 0, demanda: {
    comprasNaAmostra: u?.compras || 0, quantidadeTotal: u?.quantidadeTotal || null,
    valorTotalEstimado: u?.quantidadeTotal && u?.mediana ? r2(u.quantidadeTotal * u.mediana) : null,
    compradoresDistintos: d.principaisCompradores?.length || 0, vencedoresDistintos: d.principaisVencedores?.length || 0,
    abertasAgora: d.abertasAgora?.total ?? null, concorrencia: d.concorrencia?.nivel || null, itensDesertosOuFracassados: d.desertas || 0 } };
  if (u?.mediana) {
    const q1 = u.q1, med = u.mediana;
    out.faixaDePreco = { agressivo: r2(q1), competitivo: r2((q1 + med) / 2), mediana: r2(med), maximoUsual: r2(u.maximo), descontoMedioSobreEstimado: u.descontoMedioSobreEstimado };
    if (custo > 0) {
      const m = (p) => ({ preco: r2(p), margemUnitaria: r2(p - custo), margemPct: r2(((p - custo) / p) * 100), markupPct: r2(((p - custo) / custo) * 100) });
      out.margem = { custoInformado: r2(custo), noAgressivo: m(q1), noCompetitivo: m((q1 + med) / 2), naMediana: m(med),
        precoMinimoParaLucrar: r2(custo), viavel: (q1 + med) / 2 > custo * 1.1 ? 'sim' : (med > custo ? 'apertada' : 'não') };
      if (u.quantidadeTotal) out.margem.lucroPotencialNaAmostra = r2(u.quantidadeTotal * (((q1 + med) / 2) - custo));
    }
  }
  return out;
}

/* ---------- verificações determinísticas que o juiz recebe como evidência ---------- */
const PROIBIDO = [
  [/depoiment|cliente[s]? (nos )?(disse|aprovou|recomend)|\bcase de sucesso\b/i, 'cita depoimento ou cliente real (não há depoimentos autorizados)'],
  [/garantimos|garantia de (vit[óo]ria|ganhar|resultado)|100 ?% de (sucesso|aprova)/i, 'promete resultado garantido'],
  [/(%|por cento)[^.\n]{0,30}(de )?(êxito|exito|sucesso|comiss[ãa]o)|(êxito|exito|comiss[ãa]o)[^.\n]{0,30}\d+ ?%/i, 'informa percentual de cobrança/êxito (modelo de cobrança ainda não decidido)'],
];
export function verificarTexto(nome, t, dados) {
  const problemas = [];
  for (const [re, msg] of PROIBIDO) if (re.test(t)) problemas.push(`${nome}: ${msg}`);
  for (const m of t.matchAll(/\(?\d{2}\)?[ .-]?9?\d{4}[ .-]?\d{4}/g)) if (!m[0].replace(/\D/g, '').endsWith(FONE_OFICIAL.replace(/\D/g, ''))) problemas.push(`${nome}: telefone diferente do oficial (48) 3519-0231 → ${m[0]}`);
  // valores em R$ citados que não existem nos dados (nem nos cálculos)
  const base = JSON.stringify(dados);
  const nums = new Set([...base.matchAll(/-?\d+(?:\.\d+)?/g)].map((x) => Number(x[0])).filter((n) => n > 0));
  const semLastro = [];
  for (const m of t.matchAll(/R\$\s?([\d.]+(?:,\d{1,2})?)/g)) {
    const v = Number(m[1].replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(v) || v === 0) continue;
    if (![...nums].some((n) => Math.abs(n - v) <= Math.max(0.02, n * 0.03))) semLastro.push(m[0]);
  }
  if (semLastro.length) problemas.push(`${nome}: valores em R$ sem correspondência nos dados (podem ser contas derivadas ou invenção): ${[...new Set(semLastro)].slice(0, 8).join(', ')}`);
  return problemas;
}

/* ---------- agentes ---------- */
const REGRAS_MARCA = `Regras da marca GovImport (assessoria em licitações e importação, empresa VOWE TECH SOLUÇÕES LTDA - ME):
- Contato único: (48) 3519-0231 (WhatsApp também). Nunca use outro telefone.
- Não invente depoimentos, clientes, casos ou números de clientes atendidos.
- Não informe preço, porcentagem ou modelo de cobrança do serviço (ainda não decidido). Pode dizer "fale com a gente" ou "cobramos pelo resultado" só se for sem números.
- Não prometa vitória nem resultado garantido. Use só dados reais fornecidos (preços pagos, volumes, prazos); cite a fonte e o tamanho da amostra.
- Português do Brasil, linguagem simples, sem exagero.`;

async function agenteMargemDemanda(pedido, dados, calc, feedback = '') {
  const j = await claude({ maxTokens: 2500, sistema: `Você é o especialista em margem e demanda da GovImport. Avalia se vale a pena vender um produto/serviço ao governo, usando SOMENTE os dados fornecidos (preços pagos em licitações, concorrência, volume, cálculos prontos). Não refaça contas já entregues: use "calculos". Se a margem não puder ser calculada (sem custo informado), diga que falta o custo e mostre a faixa de preço e o custo máximo para ter 20%, 30% e 40% de margem (custo = preço × (1 − margem)).
Responda em português com estas seções (use "##" e listas "-"): ## Veredito (Vale a pena / Com cautela / Evitar, em 1 frase), ## Demanda (quanto e quem compra, sazonalidade se houver, licitações abertas agora), ## Preço e margem (faixas, qual preço disputar e por quê), ## Concorrência (quem ganha, desconto médio, risco), ## Riscos e limites dos dados (amostra, unidades misturadas, valores atípicos), ## Próximo passo (1 a 3 ações). Seja honesto com amostra pequena.`,
    mensagens: [{ role: 'user', content: `Pedido: ${pedido}\n\n<dados>${JSON.stringify(dados).slice(0, 45000)}</dados>\n<calculos>${JSON.stringify(calc)}</calculos>${feedback ? `\n\nCORREÇÕES EXIGIDAS PELO JUIZ (aplique todas):\n${feedback}` : ''}` }] });
  return texto(j);
}

async function agenteMarketing(pedido, dados, calc, relatorioMD, feedback = '') {
  const j = await claude({ maxTokens: 3500, sistema: `Você é o especialista em marketing da GovImport. Cria a campanha para atrair empresas que querem vender ao governo o produto/serviço pedido, a partir dos dados reais e da análise de margem e demanda (use os pontos fortes reais, nunca invente).
${REGRAS_MARCA}
Entregue em português, com "##" e listas: ## Público-alvo e dor, ## Promessa e ângulo (1 frase + por que funciona, ligado aos dados), ## 3 posts para Instagram/Facebook (cada um com: gancho, texto da legenda de até 400 caracteres, ideia visual, chamada para ação com o WhatsApp (48) 3519-0231), ## Roteiro de vídeo curto de 30s (TikTok/Reels, cena a cena), ## Mensagem de WhatsApp para prospecção (curta), ## Hashtags e melhor horário, ## O que NÃO dizer. Todo número usado precisa estar nos dados ou no relatório.`,
    mensagens: [{ role: 'user', content: `Pedido: ${pedido}\n\n<dados>${JSON.stringify({ termo: dados.termo, uf: dados.uf, fonte: dados.fonte, amostra: dados.amostra, precosPorUnidade: dados.precosPorUnidade, concorrencia: dados.concorrencia, principaisCompradores: dados.principaisCompradores?.slice(0, 5), abertasAgora: dados.abertasAgora?.total })}</dados>\n<calculos>${JSON.stringify(calc)}</calculos>\n<relatorio_margem_demanda>\n${relatorioMD}\n</relatorio_margem_demanda>${feedback ? `\n\nCORREÇÕES EXIGIDAS PELO JUIZ (aplique todas):\n${feedback}` : ''}` }] });
  return texto(j);
}

const CRITERIOS = ['fidelidade aos dados', 'cálculo e lógica de margem/demanda', 'aderência às regras da marca', 'utilidade e clareza', 'honestidade sobre limites'];
async function juiz(pedido, dados, calc, relMD, relMkt, checagens) {
  const j = await claude({ maxTokens: 2500, sistema: `Você é o JUIZ da equipe de agentes da GovImport. Avalia, com rigor e de forma independente, o trabalho do agente de MARGEM E DEMANDA e do agente de MARKETING, comparando-os com os dados e os cálculos reais e com as regras da marca. Você decide se cada agente trabalhou certo.
${REGRAS_MARCA}
Procure: números ou fatos que não estão nos dados; conclusões que os dados não sustentam; contas erradas; contradição entre os agentes; violação das regras; amostra pequena tratada como certeza; promessas exageradas. As "checagens automáticas" são evidências (valores sem lastro podem ser contas derivadas legítimas: confira antes de condenar).
Responda SOMENTE com JSON válido, sem texto fora dele, neste formato:
{"agentes":{"margem_demanda":{"aprovado":true|false,"nota":0-10,"resumo":"..."},"marketing":{"aprovado":true|false,"nota":0-10,"resumo":"..."}},
"criterios":[{"nome":"${CRITERIOS.join('"},{"nome":"')}","nota":0-10,"comentario":"..."}],
"problemas":[{"agente":"margem_demanda"|"marketing","gravidade":"alta"|"media"|"baixa","descricao":"...","correcao":"instrução objetiva do que mudar"}],
"veredito":"APROVADO"|"APROVADO COM RESSALVAS"|"REPROVADO","decisao":"2 a 3 frases: o que a empresa pode usar agora e o que precisa conferir antes"}
Regra: aprovado=false se houver qualquer problema de gravidade alta do agente. Seja específico e curto.`,
    mensagens: [{ role: 'user', content: `Pedido: ${pedido}\n\n<dados>${JSON.stringify(dados).slice(0, 30000)}</dados>\n<calculos>${JSON.stringify(calc)}</calculos>\n<agente_margem_demanda>\n${relMD}\n</agente_margem_demanda>\n<agente_marketing>\n${relMkt}\n</agente_marketing>\n<checagens_automaticas>\n${checagens.join('\n') || 'nenhum problema encontrado'}\n</checagens_automaticas>` }] });
  const t = texto(j), m = /\{[\s\S]*\}/.exec(t);
  try { return JSON.parse(m ? m[0] : t); } catch { return { veredito: 'REPROVADO', decisao: 'O juiz não devolveu uma avaliação legível. Rode de novo.', problemas: [], agentes: {}, criterios: [] }; }
}

/* ---------- orquestração em segundo plano ---------- */
const jobs = new Map();
export const consultar = (usuarioId, id) => {
  const j = jobs.get(id);
  if (!j || j.usuarioId !== usuarioId) throw Object.assign(new Error('Pesquisa não encontrada (pode ter expirado).'), { status: 404 });
  return { id: j.id, status: j.status, etapa: j.etapa, erro: j.erro, resultado: j.resultado };
};

export function iniciar(usuarioId, { pedido, uf = '', custo = null }) {
  pedido = String(pedido || '').trim().slice(0, 300);
  if (pedido.length < 3) throw Object.assign(new Error('Diga o produto ou serviço.'), { status: 400 });
  custo = Number(String(custo ?? '').replace(',', '.')) || null;
  for (const [k, j] of jobs) if (Date.now() - j.criado > 3 * 3600_000) jobs.delete(k);
  for (const j of jobs.values()) if (j.usuarioId === usuarioId && j.status === 'rodando') throw Object.assign(new Error('Você já tem uma pesquisa da equipe em andamento. Espere terminar.'), { status: 429 });
  const job = { id: crypto.randomBytes(8).toString('hex'), usuarioId, status: 'rodando', etapa: 'Agente de preços: pesquisando o que o governo pagou…', criado: Date.now() };
  jobs.set(job.id, job);
  executar(job, { pedido, uf: String(uf || '').toUpperCase().slice(0, 2), custo }).then((resultado) => Object.assign(job, { status: 'pronto', resultado, etapa: 'Concluído' }))
    .catch((e) => Object.assign(job, { status: 'erro', erro: e.message || 'Falha na equipe de agentes.' }));
  return { id: job.id, status: job.status, etapa: job.etapa };
}

async function executar(job, { pedido, uf, custo }) {
  const separar = (await import('./agente-precos.js')).separarEstado(pedido);
  const termo = separar.termo || pedido, ufUsada = uf || separar.uf;
  const dados = await buscarPrecos(job.usuarioId, { termo, uf: ufUsada, licitacoes: 80 });
  const calc = calcularMargemDemanda(dados, custo);
  if (!iaConfigurada()) return { semIA: true, dados, calculos: calc };
  job.etapa = 'Agente de margem e demanda: avaliando…';
  let relMD = await agenteMargemDemanda(pedido, dados, calc);
  job.etapa = 'Agente de marketing: criando a campanha…';
  let relMkt = await agenteMarketing(pedido, dados, calc, relMD);
  const verificar = () => [...verificarTexto('Margem e demanda', relMD, { dados, calc }), ...verificarTexto('Marketing', relMkt, { dados, calc, relMD })];
  job.etapa = 'Juiz: conferindo o trabalho dos agentes…';
  let parecer = await juiz(pedido, dados, calc, relMD, relMkt, verificar());
  const historico = [{ rodada: 1, veredito: parecer.veredito, problemas: (parecer.problemas || []).length }];
  // uma rodada de correção: o agente reprovado refaz com as instruções do juiz
  const reprovados = ['margem_demanda', 'marketing'].filter((a) => parecer.agentes?.[a]?.aprovado === false);
  if (parecer.veredito === 'REPROVADO' && !reprovados.length) reprovados.push('margem_demanda', 'marketing');
  if (reprovados.length) {
    const fb = (a) => (parecer.problemas || []).filter((p) => p.agente === a).map((p) => `- ${p.descricao} → ${p.correcao}`).join('\n') || '- Revise com mais rigor contra os dados.';
    if (reprovados.includes('margem_demanda')) { job.etapa = 'Margem e demanda refazendo com as correções do juiz…'; relMD = await agenteMargemDemanda(pedido, dados, calc, fb('margem_demanda')); }
    if (reprovados.includes('marketing') || reprovados.includes('margem_demanda')) { job.etapa = 'Marketing refazendo com as correções do juiz…'; relMkt = await agenteMarketing(pedido, dados, calc, relMD, fb('marketing')); }
    job.etapa = 'Juiz: reavaliando…';
    const antes = parecer;
    parecer = await juiz(pedido, dados, calc, relMD, relMkt, verificar());
    historico.push({ rodada: 2, veredito: parecer.veredito, problemas: (parecer.problemas || []).length, corrigidos: reprovados });
    parecer.problemasRodada1 = antes.problemas || [];
  }
  return { dados: { termo: dados.termo, uf: dados.uf, fonte: dados.fonte, amostra: dados.amostra, precosPorUnidade: dados.precosPorUnidade, registros: (dados.registros || []).slice(0, 8) },
    calculos: calc, margemDemanda: relMD, marketing: relMkt, juiz: parecer, checagensAutomaticas: verificar(), historico };
}
