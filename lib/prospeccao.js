// Agente de prospecção: encontra licitações de engenharia/obras que acabaram de ter vencedor (com desconto e,
// de preferência, contrato ainda não assinado), identifica a empresa vencedora, busca o contato público dela
// (cadastro do CNPJ na Receita, via BrasilAPI) e prepara a oferta do serviço de planilhas readequadas.
// O envio é sempre aprovado pelo usuário, um a um, com limite diário e link de descadastro.
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { db, getConfig, setConfig } from './db.js';
import { buscar, itens as itensPncp, resultadosItem, arquivos as arquivosPncp } from './pncp.js';
import { enviarEmail, emailConfigurado } from './notificar.js';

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

/** Qualidade da leitura da planilha: soma dos itens (preço de referência × quantidade) contra o valor estimado */
export function qualidadePrevia(itens, valorEstimado) {
  const soma = itens.reduce((s, i) => s + (Number(i.quantidade) || 0) * (Number(i.referencia ?? i.precoUnitario) || 0), 0);
  if (!(valorEstimado > 0) || !soma) return { qualidade: 'revisar', soma, diferenca: null, itens: itens.length };
  const diferenca = ((soma - valorEstimado) / valorEstimado) * 100;
  const qualidade = Math.abs(diferenca) <= 2 ? 'boa' : Math.abs(diferenca) <= 15 ? 'revisar' : 'ruim';
  return { qualidade, soma: Math.round(soma * 100) / 100, diferenca: Math.round(diferenca * 10) / 10, itens: itens.length };
}
export function salvarPrevia(id, info) { db.prepare('UPDATE leads SET orcamento_id = ?, previa = ? WHERE id = ?').run(info.orcamentoId, JSON.stringify(info), Number(id)); }

/* ---------- Configuração da oferta ---------- */
const OFERTA_PADRAO = {
  servico: 'Nós fazemos esse trabalho para a sua empresa: você recebe todos os arquivos prontos para protocolar (PDF assinável e Excel), conferidos item a item com o edital.',
  prazo: 'Entrega em até 24 horas.',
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
};
export function oferta() {
  try { return { ...OFERTA_PADRAO, ...JSON.parse(getConfig('prospeccao_oferta') || '{}') }; } catch { return { ...OFERTA_PADRAO }; }
}
export function salvarOferta(d = {}) {
  const t = (v, n = 1500) => String(v ?? '').trim().slice(0, n);
  const o = {
    servico: t(d.servico) || OFERTA_PADRAO.servico, prazo: t(d.prazo, 300), preco: t(d.preco, 300), assinatura: t(d.assinatura, 500),
    telefone: t(d.telefone, 40), emailResposta: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t(d.emailResposta, 200)) ? t(d.emailResposta, 200) : '',
    valorMinimo: Math.max(0, Number(d.valorMinimo) || 0), descontoMinimo: Math.min(90, Math.max(0, Number(d.descontoMinimo) || 0)),
    ufs: (Array.isArray(d.ufs) ? d.ufs : String(d.ufs || '').split(/[\s,;]+/)).map((u) => String(u).toUpperCase()).filter((u) => /^[A-Z]{2}$/.test(u)).slice(0, 27),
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

export const job = { rodando: false, etapa: '', lidas: 0, candidatas: 0, novos: 0, contatos: 0, erro: null, inicio: null, fim: null };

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

/** Dados públicos do CNPJ (Receita Federal) pela BrasilAPI. Não guarda sócios (dados pessoais). */
export async function contatoCnpj(cnpj) {
  const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'RadarLicitacoes/1.0', Accept: 'application/json' } });
  if (r.status === 404) return { naoEncontrado: true };
  if (!r.ok) throw new Error(`BrasilAPI HTTP ${r.status}`);
  const d = await r.json();
  const tel = (x) => String(x || '').replace(/\D/g, '');
  return {
    razao: d.razao_social || '', fantasia: d.nome_fantasia || '', email: String(d.email || '').toLowerCase(),
    telefones: [tel(d.ddd_telefone_1), tel(d.ddd_telefone_2)].filter((t) => t.length >= 10),
    cidade: d.municipio || '', uf: d.uf || '', atividade: d.cnae_fiscal_descricao || '', situacao: d.descricao_situacao_cadastral || '',
  };
}

async function buscarContatos(limite = 60) {
  const pend = db.prepare('SELECT id, cnpj FROM leads WHERE contato_buscado <= 0 AND contato_buscado > -3 ORDER BY id DESC LIMIT ?').all(limite);
  const salvar = db.prepare('UPDATE leads SET contato = ?, contato_buscado = 1 WHERE id = ?');
  const falhou = db.prepare('UPDATE leads SET contato_buscado = contato_buscado - 1 WHERE id = ?');
  for (const p of pend) {
    try { salvar.run(JSON.stringify(await contatoCnpj(p.cnpj)), p.id); job.contatos++; }
    catch { falhou.run(p.id); } // tenta de novo numa próxima rodada (até ficar muito negativo)
    await new Promise((r) => setTimeout(r, 1200)); // respeita o serviço público (≈1 consulta/s)
  }
  db.prepare('UPDATE leads SET contato_buscado = 1 WHERE contato_buscado <= -3').run();
}

/** Procura vencedores recentes de obras e serviços de engenharia e cria os leads */
export async function procurar({ paginas = 3 } = {}) {
  if (job.rodando) return job;
  Object.assign(job, { rodando: true, etapa: 'Procurando licitações de engenharia com resultado…', lidas: 0, candidatas: 0, novos: 0, contatos: 0, erro: null, inicio: new Date().toISOString(), fim: null });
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
    const existe = db.prepare('SELECT 1 FROM leads WHERE licitacao_id = ? LIMIT 1');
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
    job.etapa = 'Buscando o contato público das empresas (CNPJ)…';
    await buscarContatos();
    job.etapa = 'Pronto';
  } catch (e) {
    job.erro = e.message;
  } finally {
    job.rodando = false; job.fim = new Date().toISOString();
  }
  return job;
}

/* ---------- Leads ---------- */
const STATUS = ['novo', 'contatado', 'respondeu', 'cliente', 'descartado'];
const publicoLead = (r) => r && ({
  id: r.id, cnpj: r.cnpj, empresa: r.empresa, licitacao: JSON.parse(r.licitacao), valorEstimado: r.valor_estimado, valorHomologado: r.valor_homologado,
  desconto: r.desconto, dataResultado: r.data_resultado, contratoAssinado: !!r.contrato_assinado, porte: r.porte,
  contato: r.contato ? JSON.parse(r.contato) : null, previa: r.previa ? JSON.parse(r.previa) : null, status: r.status, notas: r.notas, orcamentoId: r.orcamento_id, contatadoEm: r.contatado_em, criadoEm: r.criado_em,
});

export function listar({ status = '', uf = '', q = '' } = {}) {
  const where = [], args = [];
  if (STATUS.includes(status)) { where.push('status = ?'); args.push(status); } else where.push("status <> 'descartado'");
  if (/^[A-Z]{2}$/.test(uf)) { where.push("json_extract(licitacao, '$.uf') = ?"); args.push(uf); }
  const linhas = db.prepare(`SELECT * FROM leads ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY COALESCE(data_resultado, criado_em) DESC, id DESC LIMIT 500`).all(...args).map(publicoLead);
  const nq = normalizar(q);
  const filtrados = nq ? linhas.filter((l) => normalizar(`${l.empresa} ${l.licitacao.objeto} ${l.licitacao.orgao} ${l.licitacao.municipio}`).includes(nq)) : linhas;
  const contagem = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM leads GROUP BY status').all().map((r) => [r.status, r.n]));
  return { leads: filtrados, contagem, enviadosHoje: enviadosHoje(), limiteDia: oferta().limiteDia, emailConfigurado: emailConfigurado(), job };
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
  }
  if (d.telefone !== undefined) {
    const t = String(d.telefone).replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    if (t && t.length < 10) throw new Error('Telefone inválido (use DDD + número)');
    contato.telefones = [t, ...(contato.telefones || []).filter((x) => x !== t)].filter(Boolean).slice(0, 3);
  }
  db.prepare('UPDATE leads SET status = ?, notas = ?, contato = ? WHERE id = ?')
    .run(STATUS.includes(d.status) ? d.status : l.status, d.notas !== undefined ? String(d.notas).slice(0, 2000) : l.notas, JSON.stringify(contato), l.id);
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
  const objetoCurto = objeto.length > 180 ? `${objeto.slice(0, 177)}…` : objeto;
  const numero = String(lic.titulo || '').replace(/^Edital\s*/i, '').split('|')[0].trim();
  const desc = l.desconto != null && l.desconto > 0 ? ` (${fmtP(l.desconto)}% abaixo do orçamento de ${fmtR(l.valorEstimado)})` : '';
  const quando = l.contratoAssinado
    ? 'Para as medições, reajustes e eventuais aditivos, a planilha precisa estar readequada ao valor contratado'
    : 'Antes da assinatura do contrato, o órgão costuma exigir a proposta readequada ao valor vencedor';
  const linkSair = `${baseUrl}/api/descadastrar?t=${encodeURIComponent(tokenDescadastro(l.cnpj))}`;
  const assunto = `Proposta readequada — ${lic.modalidade || 'licitação'}${numero ? ` ${numero}` : ''} · ${titulo(lic.municipio)}/${lic.uf}`;
  const paragrafos = [
    `Olá, equipe da ${nome}!`,
    `Parabéns pelo resultado na ${lic.modalidade || 'licitação'}${numero ? ` ${numero}` : ''} do(a) ${titulo(lic.orgao)} (${titulo(lic.municipio)}/${lic.uf}): ${objetoCurto} — valor vencedor de ${fmtR(l.valorHomologado)}${desc}.`,
    `${quando}: planilha orçamentária, composições de custo unitário, BDI e cronograma físico-financeiro, todos ajustados ao novo valor e fechando exatamente no centavo.`,
    cfg.servico,
    [cfg.prazo, cfg.preco].filter(Boolean).join(' '),
    `Se quiser, já preparamos uma prévia com base no orçamento do edital. É só responder este e-mail${cfg.telefone ? ` ou chamar no WhatsApp ${cfg.telefone}` : ''}.`,
    cfg.assinatura || 'Atenciosamente,',
  ].filter(Boolean);
  const texto = `${paragrafos.join('\n\n')}\n\n—\nVocê recebeu esta mensagem porque a sua empresa venceu uma licitação pública divulgada no PNCP. Para não receber mais: ${linkSair}`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `<div style="font-family:Arial,sans-serif;max-width:640px;line-height:1.5;color:#1f2937">${paragrafos.map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}
    <p style="color:#9ca3af;font-size:12px;border-top:1px solid #eee;padding-top:8px">Você recebeu esta mensagem porque a sua empresa venceu uma licitação pública divulgada no PNCP.
    <a href="${esc(linkSair)}" style="color:#9ca3af">Não quero receber mais</a>.</p></div>`;
  const tel = (l.contato?.telefones || [])[0];
  const textoWhatsApp = [
    `Olá, equipe da ${nome}! Parabéns pelo resultado na ${lic.modalidade || 'licitação'}${numero ? ` ${numero}` : ''} de ${titulo(lic.municipio)}/${lic.uf} (${fmtR(l.valorHomologado)}${l.desconto > 0 ? `, ${fmtP(l.desconto)}% de desconto` : ''}).`,
    `${quando}. ${cfg.servico}`,
    [cfg.prazo, cfg.preco].filter(Boolean).join(' '),
    'Posso te mandar uma prévia já ajustada ao valor vencedor?',
    cfg.assinatura,
    'Se não quiser receber mensagens nossas, é só responder SAIR.',
  ].filter(Boolean).join('\n\n');
  const whatsapp = tel ? `https://wa.me/55${tel}?text=${encodeURIComponent(textoWhatsApp)}` : null;
  return { assunto, texto, html, para: l.contato?.email || '', telefone: tel || '', whatsapp, textoWhatsApp, linkSair };
}

const enviadosHoje = () => db.prepare("SELECT COUNT(*) n FROM leads_envios WHERE canal = 'email' AND enviado_em >= datetime('now', '-1 day')").get().n;

export async function enviar(id, baseUrl, { assunto, texto } = {}) {
  const l = obterLead(id), cfg = oferta();
  if (!emailConfigurado()) throw new Error('Configure o envio de e-mail (SMTP) no Railway para enviar daqui. Enquanto isso, use "Copiar" ou o WhatsApp.');
  const m = mensagem(id, baseUrl);
  if (!m.para) throw new Error('Esta empresa não tem e-mail no cadastro do CNPJ. Use o telefone/WhatsApp.');
  if (db.prepare('SELECT 1 FROM leads_bloqueio WHERE chave IN (?, ?)').get(l.cnpj, m.para)) throw new Error('Esta empresa pediu para não receber mensagens.');
  if (enviadosHoje() >= cfg.limiteDia) throw new Error(`Limite de ${cfg.limiteDia} e-mails por dia atingido (evita que seu e-mail seja marcado como spam).`);
  // o usuário pode ter editado o texto: converte em parágrafos e mantém o rodapé de descadastro
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = texto
    ? `<div style="font-family:Arial,sans-serif;max-width:640px;line-height:1.5;color:#1f2937">${String(texto).split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('')}
      <p style="color:#9ca3af;font-size:12px;border-top:1px solid #eee;padding-top:8px">Você recebeu esta mensagem porque a sua empresa venceu uma licitação pública divulgada no PNCP. <a href="${esc(m.linkSair)}" style="color:#9ca3af">Não quero receber mais</a>.</p></div>`
    : m.html;
  await enviarEmail(m.para, String(assunto || m.assunto).slice(0, 200), html, {
    ...(cfg.emailResposta ? { replyTo: cfg.emailResposta } : {}),
    headers: { 'List-Unsubscribe': `<${m.linkSair}>` },
  });
  db.prepare("INSERT INTO leads_envios (lead_id, canal, para) VALUES (?, 'email', ?)").run(l.id, m.para);
  db.prepare("UPDATE leads SET status = CASE WHEN status = 'novo' THEN 'contatado' ELSE status END, contatado_em = datetime('now') WHERE id = ?").run(l.id);
  return obterLead(id);
}

export function registrarWhatsApp(id) {
  const l = obterLead(id);
  db.prepare("INSERT INTO leads_envios (lead_id, canal, para) VALUES (?, 'whatsapp', ?)").run(l.id, (l.contato?.telefones || [])[0] || '');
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
const EXT_OK = /\.(pdf|zip|xlsx|xls|csv)$/i;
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
        nome += ini.startsWith('%PDF') ? '.pdf' : ini.startsWith('PK') ? '.zip' : '';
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
