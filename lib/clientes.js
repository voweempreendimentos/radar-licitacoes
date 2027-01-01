// Área de clientes: empresas que contrataram os seus serviços (assessoria, proposta readequada, habilitação…).
// Ficha com contato, plano/mensalidade, trabalhos (com valor e status), documentos com validade, licitações abertas
// que combinam com o cliente e histórico. Cada usuário vê só os próprios clientes.
import { doCliente, STATUS_LIC } from './agenda.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { TIPOS as TIPOS_DOC, situacao } from './documentos.js';
import { buscarLocal } from './licitacoes.js';
import { UFS as UFS_BR } from './pncp.js';
import { ramoDe } from './cadastro.js';

db.exec(`
CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome TEXT NOT NULL, cnpj TEXT, contato_nome TEXT, telefone TEXT, email TEXT, cidade TEXT, uf TEXT,
  status TEXT NOT NULL DEFAULT 'ativo',        -- ativo | pausado | encerrado
  plano TEXT NOT NULL DEFAULT 'avulso',        -- avulso | mensal
  mensalidade REAL, dia_cobranca INTEGER, inicio TEXT,
  palavras TEXT DEFAULT '', ufs TEXT DEFAULT '', -- o que o cliente vende (para achar licitações para ele)
  notas TEXT DEFAULT '', lead_id INTEGER,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clientes_usuario ON clientes(usuario_id);
CREATE TABLE IF NOT EXISTS cliente_trabalhos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL, descricao TEXT DEFAULT '', valor REAL,
  status TEXT NOT NULL DEFAULT 'orcado',       -- orcado | andamento | entregue | pago | cancelado
  prazo TEXT, entregue_em TEXT, pago_em TEXT, orcamento_id INTEGER, licitacao TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS cliente_documentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL, descricao TEXT DEFAULT '', validade TEXT, arquivo TEXT, nome_original TEXT, mime TEXT, tamanho INTEGER,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS cliente_eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL DEFAULT 'nota', texto TEXT NOT NULL, data TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cli_trab ON cliente_trabalhos(cliente_id);
CREATE INDEX IF NOT EXISTS idx_cli_doc ON cliente_documentos(cliente_id);
CREATE INDEX IF NOT EXISTS idx_cli_ev ON cliente_eventos(cliente_id);
`);

const PASTA = path.join(DATA_DIR, 'clientes');
export const TAMANHO_MAX = 15 * 1024 * 1024;
const TIPOS_ARQUIVO = {
  'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
  'application/msword': '.doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/zip': '.zip', 'application/x-zip-compressed': '.zip',
};
export const TIPOS_TRABALHO = {
  readequada: 'Proposta readequada', habilitacao: 'Assessoria em habilitação', propostas: 'Elaboração de proposta e planilhas',
  edital: 'Análise de edital', sessoes: 'Acompanhamento de sessão', engenharia: 'Planilhas de engenharia',
  reequilibrio: 'Reajuste / reequilíbrio de contrato', contrato: 'Gestão do contrato', recurso: 'Recurso / defesa administrativa',
  radar: 'Radar de licitações (mensal)', iniciar: 'Começar a vender para o governo', assessoria: 'Assessoria mensal', outro: 'Outro',
};
const STATUS = ['ativo', 'pausado', 'encerrado'];
const STATUS_TRAB = ['orcado', 'andamento', 'entregue', 'pago', 'cancelado'];
const hojeBR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const t = (v, n = 300) => String(v ?? '').trim().slice(0, n);
const dataOk = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? d : null);
const num = (v) => { const n = Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null; };

function doUsuario(usuarioId, id) {
  const c = db.prepare('SELECT * FROM clientes WHERE id = ? AND usuario_id = ?').get(Number(id), usuarioId);
  if (!c) throw Object.assign(new Error('Cliente não encontrado'), { status: 404 });
  return c;
}

/** Próxima data de cobrança da mensalidade (dia do mês escolhido) */
function proximaCobranca(dia) {
  if (!dia) return null;
  const h = new Date(`${hojeBR()}T00:00:00Z`);
  const d = Math.min(Number(dia), 28);
  let alvo = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth(), d));
  if (alvo < h) alvo = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth() + 1, d));
  return alvo.toISOString().slice(0, 10);
}

const docPublico = (d) => ({ id: d.id, tipo: d.tipo, tipoNome: TIPOS_DOC[d.tipo]?.nome || d.tipo, descricao: d.descricao, validade: d.validade,
  temArquivo: !!d.arquivo, nomeOriginal: d.nome_original, zip: /zip/.test(d.mime || ''), ...situacao(d.validade) });

function resumoCliente(c) {
  const docs = db.prepare('SELECT validade FROM cliente_documentos WHERE cliente_id = ? AND validade IS NOT NULL').all(c.id).map((d) => situacao(d.validade).status);
  const trab = db.prepare("SELECT status, valor FROM cliente_trabalhos WHERE cliente_id = ? AND status <> 'cancelado'").all(c.id);
  return {
    id: c.id, nome: c.nome, cnpj: c.cnpj, contatoNome: c.contato_nome, telefone: c.telefone, email: c.email, cidade: c.cidade, uf: c.uf,
    status: c.status, plano: c.plano, mensalidade: c.mensalidade, diaCobranca: c.dia_cobranca, inicio: c.inicio,
    proximaCobranca: c.plano === 'mensal' && c.status === 'ativo' ? proximaCobranca(c.dia_cobranca) : null,
    palavras: c.palavras || '', ufs: c.ufs || '', notas: c.notas || '', leadId: c.lead_id, criadoEm: c.criado_em,
    docsVencidos: docs.filter((s) => s === 'vencido').length, docsVencendo: docs.filter((s) => s === 'vencendo').length,
    aReceber: trab.filter((x) => x.status === 'entregue').reduce((s, x) => s + (x.valor || 0), 0),
    emAndamento: trab.filter((x) => ['orcado', 'andamento'].includes(x.status)).length,
    recebido: trab.filter((x) => x.status === 'pago').reduce((s, x) => s + (x.valor || 0), 0),
  };
}

export function listar(usuarioId) {
  const clientes = db.prepare('SELECT * FROM clientes WHERE usuario_id = ? ORDER BY status = \'encerrado\', nome COLLATE NOCASE').all(usuarioId).map(resumoCliente);
  const ativos = clientes.filter((c) => c.status === 'ativo');
  const hoje = hojeBR(), em7 = new Date(Date.parse(`${hoje}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
  return {
    clientes,
    painel: {
      ativos: ativos.length,
      mensalidades: Math.round(ativos.filter((c) => c.plano === 'mensal').reduce((s, c) => s + (c.mensalidade || 0), 0) * 100) / 100,
      aReceber: Math.round(clientes.reduce((s, c) => s + c.aReceber, 0) * 100) / 100,
      docsVencendo: clientes.reduce((s, c) => s + c.docsVencendo + c.docsVencidos, 0),
      cobrancasSemana: ativos.filter((c) => c.proximaCobranca && c.proximaCobranca <= em7).length,
    },
    tiposTrabalho: TIPOS_TRABALHO, tiposDocumento: Object.fromEntries(Object.entries(TIPOS_DOC).map(([k, v]) => [k, { nome: v.nome, dias: v.dias }])),
  };
}

function dadosDe(d) {
  const ufs = (Array.isArray(d.ufs) ? d.ufs : String(d.ufs || '').split(/[\s,;]+/)).map((u) => String(u).toUpperCase()).filter((u, i, a) => UFS_BR.includes(u) && a.indexOf(u) === i).slice(0, 27).join(' '); // só estados de verdade, sem repetir
  return {
    nome: t(d.nome, 200), cnpj: String(d.cnpj || '').replace(/\D/g, '').slice(0, 14) || null, contato_nome: t(d.contatoNome, 120),
    telefone: t(d.telefone, 40), email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t(d.email, 200)) ? t(d.email, 200).toLowerCase() : '',
    cidade: t(d.cidade, 100), uf: /^[A-Z]{2}$/.test(String(d.uf || '').toUpperCase()) ? String(d.uf).toUpperCase() : '',
    status: STATUS.includes(d.status) ? d.status : 'ativo', plano: d.plano === 'mensal' ? 'mensal' : 'avulso',
    mensalidade: num(d.mensalidade), dia_cobranca: Number(d.diaCobranca) >= 1 && Number(d.diaCobranca) <= 28 ? Number(d.diaCobranca) : null,
    inicio: dataOk(d.inicio), palavras: t(d.palavras, 1000), ufs, notas: t(d.notas, 4000),
  };
}

// Sudoeste Hospitalar: ficha preenchida de uma vez (categorias que ele vende, atende o Brasil todo = sem filtro de estado). Só preenche se estiver vazia.
try {
  db.prepare(`UPDATE clientes SET palavras = ?, ufs = '' WHERE lower(nome) LIKE '%sudoeste hospitalar%' AND coalesce(palavras, '') = ''`)
    .run('MATERIAL HOSPITALAR, ODONTOLÓGICO, RAIO-X, LABORATORIAL, EQUIPAMENTOS, DESCARTÁVEIS, CORRELATOS, PRODUTOS FISIOTERAPIA, COSMÉTICOS E PERFUMARIA, MATERIAL LIMPEZA, PROD ALIMENTÍCIOS, EPIs, MATERIAL ESPORTIVOS, UTENSÍLIOS, FÓRMULAS E DIETAS ENTERAIS');
} catch {}

export function criar(usuarioId, d) {
  const x = dadosDe(d);
  if (!x.nome) throw new Error('Informe o nome do cliente');
  if (x.cnpj && db.prepare('SELECT 1 FROM clientes WHERE usuario_id = ? AND cnpj = ?').get(usuarioId, x.cnpj)) throw new Error('Já existe um cliente com este CNPJ');
  const r = db.prepare(`INSERT INTO clientes (usuario_id, nome, cnpj, contato_nome, telefone, email, cidade, uf, status, plano, mensalidade, dia_cobranca, inicio, palavras, ufs, notas, lead_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(usuarioId, x.nome, x.cnpj, x.contato_nome, x.telefone, x.email, x.cidade, x.uf,
    x.status, x.plano, x.mensalidade, x.dia_cobranca, x.inicio || hojeBR(), x.palavras, x.ufs, x.notas, Number(d.leadId) || null);
  const id = Number(r.lastInsertRowid);
  evento(id, 'sistema', d.leadId ? 'Cliente criado a partir da Prospecção.' : 'Cliente cadastrado.');
  return obter(usuarioId, id);
}

export function atualizar(usuarioId, id, d) {
  const c = doUsuario(usuarioId, id);
  const x = dadosDe({ ...resumoCliente(c), ...d });
  if (!x.nome) throw new Error('Informe o nome do cliente');
  if (x.status !== c.status) evento(c.id, 'sistema', `Status: ${c.status} → ${x.status}.`);
  db.prepare(`UPDATE clientes SET nome = ?, cnpj = ?, contato_nome = ?, telefone = ?, email = ?, cidade = ?, uf = ?, status = ?, plano = ?, mensalidade = ?,
    dia_cobranca = ?, inicio = ?, palavras = ?, ufs = ?, notas = ? WHERE id = ?`).run(x.nome, x.cnpj, x.contato_nome, x.telefone, x.email, x.cidade, x.uf,
    x.status, x.plano, x.mensalidade, x.dia_cobranca, x.inicio, x.palavras, x.ufs, x.notas, c.id);
  return obter(usuarioId, c.id);
}

export function remover(usuarioId, id) {
  const c = doUsuario(usuarioId, id);
  fs.rmSync(path.join(PASTA, String(c.id)), { recursive: true, force: true });
  db.prepare('DELETE FROM clientes WHERE id = ?').run(c.id);
}

export function evento(clienteId, tipo, texto) {
  db.prepare('INSERT INTO cliente_eventos (cliente_id, tipo, texto) VALUES (?, ?, ?)').run(clienteId, tipo, String(texto).slice(0, 4000));
}
export function anotar(usuarioId, id, texto) {
  const c = doUsuario(usuarioId, id);
  if (!t(texto)) throw new Error('Escreva a anotação');
  evento(c.id, 'nota', t(texto, 4000));
  return obter(usuarioId, c.id);
}

/** Licitações abertas que combinam com o que o cliente vende (palavras e estados da ficha) */
// "o que ele vende" costuma vir como categoria ("raio-x", "EPEIs"): procura também pelos nomes que os editais usam
const SINONIMOS = [
  [/^material hospitalar|^materiais hospitalares/, ['material médico hospitalar', 'material de consumo hospitalar', 'insumos hospitalares']],
  [/odontolog/, ['material odontológico', 'insumos odontológicos']],
  [/^raio/, ['raio x', 'radiológico', 'radiografia', 'filme radiográfico']],
  [/laborator/, ['material laboratorial', 'reagentes', 'insumos laboratoriais']],
  [/^equipamentos?$/, ['equipamentos médico hospitalares', 'equipamentos hospitalares'], true],
  [/descart/, ['material descartável', 'descartáveis hospitalares'], true],
  [/correlat/, ['produtos correlatos', 'correlatos'], true],
  [/fisioterap/, ['material de fisioterapia', 'fisioterapia']],
  [/cosmetic|perfumaria/, ['cosméticos', 'perfumaria', 'higiene pessoal']],
  [/^(material|materiais|produtos?) (de )?limpeza/, ['material de limpeza', 'produtos de limpeza', 'saneantes']],
  [/aliment/, ['gêneros alimentícios', 'produtos alimentícios'], true],
  [/^epe?is?$|prote[cç][aã]o individual/, ['equipamentos de proteção individual', 'epi']],
  [/esport/, ['material esportivo', 'artigos esportivos']],
  [/utensil/, ['utensílios', 'utensílios de cozinha'], true],
  [/enteral|^f[oó]rmulas?|dietas?/, ['dieta enteral', 'fórmula enteral', 'nutrição enteral', 'suplemento nutricional']],
];
/** O objeto cita o termo? Palavras longas: todas (pelo começo da palavra); termos curtos (ex.: EPI): palavra inteira */
const casa = (objeto, q) => {
  const o = semAc(objeto), toks = semAc(q).split(/[\s-]+/).filter(Boolean), longos = toks.filter((t) => t.length >= 4);
  if (!longos.length) return new RegExp(`(^|[^a-z0-9])${toks.join('[\\s-]*')}s?([^a-z0-9]|$)`).test(o);
  return longos.every((t) => o.includes(t.slice(0, 6)));
};
export const sinonimos = (palavra) => { const k = semAc(palavra).trim(); const r = SINONIMOS.find(([re]) => re.test(k)); const ex = r?.[1] || []; return [...new Set([...(r?.[2] ? [] : [palavra]), ...ex])]; }; // r[2]: o termo sozinho é genérico demais (ex.: "equipamentos"), usa só os nomes específicos
const semAc = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function oportunidades(c, limite = 15, { estrito = false } = {}) {
  const palavras = String(c.palavras || '').split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean).slice(0, 25);
  if (!palavras.length) return { palavras: [], itens: [] };
  const ufs = String(c.ufs || '').split(/\s+/).filter(Boolean);
  const vistos = new Set(), itens = [];
  const quer = /loca[cç][aã]o|alug|arrend/i.test(palavras.join(' '));
  const consultas = palavras.flatMap((p) => sinonimos(p).map((q) => ({ q, p })));
  for (const { q, p: rotulo } of consultas) for (const uf of ufs.length ? ufs : ['']) {
    let r; try { r = buscarLocal({ q, uf, emItens: !estrito, ordenacao: 'encerramento', tamPagina: 20 }); } catch { continue; }
    for (const l of r.items) {
      if (vistos.has(l.id)) continue;
      // radar enviado ao cliente: só o que fala do assunto dele — o objeto precisa citar a palavra e não pode ser locação/aluguel (a menos que ele venda isso)
      if (estrito && (!casa(l.objeto, q) || (!quer && /\b(loca[cç][aã]o|alugu[eé]l|aluguel|arrendamento)\b/i.test(String(l.objeto || ''))))) continue;
      vistos.add(l.id); itens.push({ ...l, palavra: rotulo });
    }
  }
  itens.sort((a, b) => String(a.encerramentoPropostas || '9').localeCompare(String(b.encerramentoPropostas || '9')));
  return { palavras, itens: itens.slice(0, limite) };
}

export function obter(usuarioId, id) {
  const c = doUsuario(usuarioId, id);
  const lead = c.lead_id ? db.prepare('SELECT licitacao, tipo, motivo FROM leads WHERE id = ?').get(c.lead_id) : null;
  const historicoLead = c.lead_id ? [
    ...db.prepare("SELECT 'envio' tipo, canal || ' para ' || para texto, enviado_em data FROM leads_envios WHERE lead_id = ?").all(c.lead_id),
    ...db.prepare("SELECT 'resposta' tipo, COALESCE(de, '') || ': ' || COALESCE(trecho, '') texto, registrado_em data FROM leads_respostas WHERE lead_id = ?").all(c.lead_id),
  ] : [];
  return {
    ...resumoCliente(c),
    origem: lead ? { tipo: lead.tipo, motivo: lead.motivo, licitacao: JSON.parse(lead.licitacao || '{}') } : null,
    trabalhos: db.prepare('SELECT * FROM cliente_trabalhos WHERE cliente_id = ? ORDER BY id DESC').all(c.id).map((x) => ({
      id: x.id, tipo: x.tipo, tipoNome: TIPOS_TRABALHO[x.tipo] || x.tipo, descricao: x.descricao, valor: x.valor, status: x.status,
      prazo: x.prazo, entregueEm: x.entregue_em, pagoEm: x.pago_em, orcamentoId: x.orcamento_id, criadoEm: x.criado_em })),
    documentos: db.prepare('SELECT * FROM cliente_documentos WHERE cliente_id = ? ORDER BY validade IS NULL, validade, id DESC').all(c.id).map(docPublico),
    historico: [...db.prepare('SELECT tipo, texto, data FROM cliente_eventos WHERE cliente_id = ?').all(c.id), ...historicoLead]
      .sort((a, b) => String(b.data).localeCompare(String(a.data))).slice(0, 100),
    oportunidades: oportunidades(c),
    licitacoes: doCliente(usuarioId, c.id), statusLicitacao: STATUS_LIC,
  };
}

/* ---------- Trabalhos ---------- */
export function salvarTrabalho(usuarioId, clienteId, d, trabalhoId = null) {
  const c = doUsuario(usuarioId, clienteId);
  const x = { tipo: TIPOS_TRABALHO[d.tipo] ? d.tipo : 'outro', descricao: t(d.descricao, 500), valor: num(d.valor),
    status: STATUS_TRAB.includes(d.status) ? d.status : 'orcado', prazo: dataOk(d.prazo), orcamento_id: Number(d.orcamentoId) || null };
  if (trabalhoId) {
    const ant = db.prepare('SELECT * FROM cliente_trabalhos WHERE id = ? AND cliente_id = ?').get(Number(trabalhoId), c.id);
    if (!ant) throw Object.assign(new Error('Trabalho não encontrado'), { status: 404 });
    const entregue = x.status === 'entregue' && ant.status !== 'entregue' ? hojeBR() : ant.entregue_em;
    const pago = x.status === 'pago' && ant.status !== 'pago' ? hojeBR() : ant.pago_em;
    db.prepare('UPDATE cliente_trabalhos SET tipo = ?, descricao = ?, valor = ?, status = ?, prazo = ?, orcamento_id = ?, entregue_em = ?, pago_em = ? WHERE id = ?')
      .run(x.tipo, x.descricao, x.valor, x.status, x.prazo, x.orcamento_id, entregue, pago, ant.id);
    if (x.status !== ant.status) evento(c.id, 'trabalho', `${TIPOS_TRABALHO[x.tipo]}: ${ant.status} → ${x.status}${x.valor ? ` (R$ ${x.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })})` : ''}.`);
  } else {
    db.prepare('INSERT INTO cliente_trabalhos (cliente_id, tipo, descricao, valor, status, prazo, orcamento_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(c.id, x.tipo, x.descricao, x.valor, x.status, x.prazo, x.orcamento_id);
    evento(c.id, 'trabalho', `Novo trabalho: ${TIPOS_TRABALHO[x.tipo]}${x.valor ? ` — R$ ${x.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''}.`);
  }
  return obter(usuarioId, c.id);
}
export function removerTrabalho(usuarioId, clienteId, trabalhoId) {
  const c = doUsuario(usuarioId, clienteId);
  db.prepare('DELETE FROM cliente_trabalhos WHERE id = ? AND cliente_id = ?').run(Number(trabalhoId), c.id);
  return obter(usuarioId, c.id);
}

/* ---------- Documentos do cliente ---------- */
export function salvarDocumento(usuarioId, clienteId, meta, nomeOriginal, mime, conteudo) {
  const c = doUsuario(usuarioId, clienteId);
  if (!TIPOS_DOC[meta.tipo]) throw new Error('Escolha o tipo do documento');
  let arquivo = null, nome = null, tamanho = null;
  if (conteudo?.length) {
    const ext = TIPOS_ARQUIVO[mime];
    if (!ext) throw new Error('Formato não aceito. Envie PDF, imagem, Word, Excel ou ZIP.');
    if (conteudo.length > TAMANHO_MAX) throw new Error('Arquivo maior que 15 MB');
    const pasta = path.join(PASTA, String(c.id));
    fs.mkdirSync(pasta, { recursive: true });
    arquivo = crypto.randomBytes(16).toString('hex') + ext;
    fs.writeFileSync(path.join(pasta, arquivo), conteudo);
    nome = String(nomeOriginal || `documento${ext}`).replace(/[\\/\r\n"]/g, '_').slice(0, 150);
    tamanho = conteudo.length;
  }
  db.prepare('INSERT INTO cliente_documentos (cliente_id, tipo, descricao, validade, arquivo, nome_original, mime, tamanho) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(c.id, meta.tipo, t(meta.descricao, 200), dataOk(meta.validade), arquivo, nome, arquivo ? mime : null, tamanho);
  return obter(usuarioId, c.id);
}
export function atualizarDocumento(usuarioId, clienteId, docId, meta) {
  const c = doUsuario(usuarioId, clienteId);
  const atual = db.prepare('SELECT * FROM cliente_documentos WHERE id = ? AND cliente_id = ?').get(Number(docId), c.id);
  if (!atual) throw Object.assign(new Error('Documento não encontrado'), { status: 404 });
  if (meta.tipo !== undefined && !TIPOS_DOC[meta.tipo]) throw new Error('Tipo de documento inválido');
  db.prepare('UPDATE cliente_documentos SET validade = ?, descricao = ?, tipo = ? WHERE id = ?')
    .run(meta.validade !== undefined ? dataOk(meta.validade) : atual.validade, meta.descricao !== undefined ? t(meta.descricao, 200) : atual.descricao, meta.tipo ?? atual.tipo, atual.id);
  return obter(usuarioId, c.id);
}
export function arquivoDocumento(usuarioId, clienteId, docId) {
  const c = doUsuario(usuarioId, clienteId);
  const d = db.prepare('SELECT * FROM cliente_documentos WHERE id = ? AND cliente_id = ?').get(Number(docId), c.id);
  if (!d?.arquivo) throw Object.assign(new Error('Documento sem arquivo'), { status: 404 });
  return { caminho: path.join(PASTA, String(c.id), d.arquivo), nome: d.nome_original, mime: d.mime };
}
export function removerDocumento(usuarioId, clienteId, docId) {
  const c = doUsuario(usuarioId, clienteId);
  const d = db.prepare('SELECT * FROM cliente_documentos WHERE id = ? AND cliente_id = ?').get(Number(docId), c.id);
  if (d?.arquivo) fs.rmSync(path.join(PASTA, String(c.id), d.arquivo), { force: true });
  db.prepare('DELETE FROM cliente_documentos WHERE id = ? AND cliente_id = ?').run(Number(docId), c.id);
  return obter(usuarioId, c.id);
}

/* ---------- Da Prospecção para cliente ---------- */
/** Cria (ou devolve) o cliente a partir de uma empresa da Prospecção marcada como "Cliente" */
export function deLead(usuarioId, lead) {
  const existe = db.prepare('SELECT id FROM clientes WHERE usuario_id = ? AND (lead_id = ? OR (cnpj IS NOT NULL AND cnpj = ?))').get(usuarioId, lead.id, lead.cnpj);
  if (existe) return obter(usuarioId, existe.id);
  const c = lead.contato || {};
  const cli = criar(usuarioId, {
    nome: c.fantasia || lead.empresa, cnpj: lead.cnpj, telefone: (c.celulares || c.telefones || [])[0] || '', email: c.email || '',
    cidade: c.cidade || '', uf: c.uf || '', palavras: '', leadId: lead.id,
    notas: lead.tipo === 'vencedor' ? `Venceu: ${lead.licitacao?.objeto || ''}` : `Foi ${lead.tipo} em ${lead.licitacao?.modalidade || 'licitação'} de ${lead.licitacao?.municipio || ''}/${lead.licitacao?.uf || ''}. Motivo: ${lead.motivo || '—'}`,
  });
  // primeiro trabalho, já com o serviço oferecido na prospecção
  const tipo = TIPOS_TRABALHO[lead.servico] ? lead.servico : lead.tipo === 'vencedor' ? 'readequada' : 'assessoria';
  salvarTrabalho(usuarioId, cli.id, { tipo, descricao: String(lead.licitacao?.objeto || '').slice(0, 300), status: 'orcado', orcamentoId: lead.orcamentoId || null });
  return obter(usuarioId, cli.id);
}

/* ---------- Para o resumo diário ---------- */
export function pendencias(usuarioId) {
  const hoje = hojeBR(), em15 = new Date(Date.parse(`${hoje}T00:00:00Z`) + 15 * 86400_000).toISOString().slice(0, 10);
  const em3 = new Date(Date.parse(`${hoje}T00:00:00Z`) + 3 * 86400_000).toISOString().slice(0, 10);
  const docs = db.prepare(`SELECT c.nome cliente, d.tipo, d.validade FROM cliente_documentos d JOIN clientes c ON c.id = d.cliente_id
      WHERE c.usuario_id = ? AND c.status = 'ativo' AND d.validade IS NOT NULL AND d.validade <= ? ORDER BY d.validade`).all(usuarioId, em15)
    .map((d) => ({ ...d, tipoNome: TIPOS_DOC[d.tipo]?.nome || d.tipo, ...situacao(d.validade) }));
  const cobrancas = db.prepare("SELECT nome, mensalidade, dia_cobranca FROM clientes WHERE usuario_id = ? AND status = 'ativo' AND plano = 'mensal' AND dia_cobranca IS NOT NULL").all(usuarioId)
    .map((c) => ({ ...c, data: proximaCobranca(c.dia_cobranca) })).filter((c) => c.data <= em3);
  const prazos = db.prepare(`SELECT c.nome cliente, t.tipo, t.prazo FROM cliente_trabalhos t JOIN clientes c ON c.id = t.cliente_id
      WHERE c.usuario_id = ? AND t.status IN ('orcado', 'andamento') AND t.prazo IS NOT NULL AND t.prazo <= ? ORDER BY t.prazo`).all(usuarioId, em3)
    .map((x) => ({ ...x, tipoNome: TIPOS_TRABALHO[x.tipo] || x.tipo }));
  return { docs, cobrancas, prazos };
}

/* ---------- Subir vários documentos: o sistema lê e organiza ---------- */
const nomeTipo = (k) => TIPOS_DOC[k]?.nome || k;
/** Lê um arquivo (ou cada arquivo de um ZIP), descobre tipo e validade e guarda já organizado */
export async function salvarAuto(usuarioId, clienteId, nomeOriginal, mime, conteudo) {
  const c = doUsuario(usuarioId, clienteId);
  const L = await import('./leitordocs.js');
  if (!conteudo?.length) throw new Error('Arquivo vazio');
  if (conteudo.length > TAMANHO_MAX * 4) throw new Error('Arquivo maior que 60 MB');
  const tipoMime = L.mimeDe(nomeOriginal, mime);
  const arquivos = tipoMime.includes('zip') || conteudo.subarray(0, 2).toString('latin1') === 'PK' && /\.zip$/i.test(nomeOriginal || '')
    ? await L.abrirZip(conteudo, TAMANHO_MAX) : [{ nome: nomeOriginal, mime: tipoMime, buf: conteudo }];
  if (!arquivos.length) throw new Error('Nenhum documento aproveitável dentro do arquivo (PDF, imagem, Word ou Excel).');
  const lidos = [];
  for (const a of arquivos) {
    if (a.buf.length > TAMANHO_MAX) { lidos.push({ nome: a.nome, erro: 'maior que 15 MB' }); continue; }
    try {
      const r = await L.ler(a.nome, a.mime, a.buf, c.cnpj);
      salvarDocumento(usuarioId, c.id, { tipo: r.tipo, descricao: r.descricao, validade: r.validade }, a.nome, a.mime, a.buf);
      lidos.push({ nome: a.nome, tipo: r.tipo, tipoNome: nomeTipo(r.tipo), validade: r.validade, estimada: r.validadeEstimada, outraEmpresa: r.outraEmpresa, semTexto: r.semTexto });
    } catch (e) { lidos.push({ nome: a.nome, erro: e.message }); }
  }
  evento(c.id, 'documentos', `${lidos.filter((x) => !x.erro).length} documento(s) lidos e organizados`);
  return { cliente: obter(usuarioId, c.id), lidos };
}
/** Um documento já guardado (ex.: um ZIP) passa pela leitura; se for ZIP, vira um documento por arquivo */
export async function organizarDocumento(usuarioId, clienteId, docId) {
  const c = doUsuario(usuarioId, clienteId);
  const d = db.prepare('SELECT * FROM cliente_documentos WHERE id = ? AND cliente_id = ?').get(Number(docId), c.id);
  if (!d?.arquivo) throw Object.assign(new Error('Documento sem arquivo'), { status: 404 });
  const buf = fs.readFileSync(path.join(PASTA, String(c.id), d.arquivo));
  if (/zip/.test(d.mime || '')) {
    const r = await salvarAuto(usuarioId, c.id, d.nome_original, d.mime, buf);
    removerDocumento(usuarioId, c.id, d.id);
    return { ...r, cliente: obter(usuarioId, c.id) };
  }
  const L = await import('./leitordocs.js');
  const r = await L.ler(d.nome_original, d.mime, buf, c.cnpj);
  db.prepare('UPDATE cliente_documentos SET tipo = ?, validade = COALESCE(?, validade), descricao = ? WHERE id = ?').run(r.tipo, r.validade, r.descricao, d.id);
  return { cliente: obter(usuarioId, c.id), lidos: [{ nome: d.nome_original, tipo: r.tipo, tipoNome: nomeTipo(r.tipo), validade: r.validade, estimada: r.validadeEstimada, outraEmpresa: r.outraEmpresa, semTexto: r.semTexto }] };
}

/** Declarações prontas (Word) a partir do edital em PDF: lê o que o edital pede e preenche com os dados do cliente */
export async function declaracoes(usuarioId, clienteId, buf) {
  const c = doUsuario(usuarioId, clienteId);
  const { extrairLinhas, analisar } = await import('./edital.js');
  const D = await import('./declaracoes.js');
  let texto = '', info = {};
  if (buf?.length && buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    const { linhas, pecas } = await extrairLinhas(buf);
    texto = linhas.map((l) => l.texto).join('\n');
    info = analisar(linhas, pecas).info || {};
  } else if (buf?.length) throw new Error('Envie o edital em PDF');
  // endereço e porte pela Receita (se der); representante = contato do cliente
  const empresa = { razao: c.nome, cnpj: c.cnpj, cidade: c.cidade, uf: c.uf, representante: c.contato_nome || '' };
  let porte = '';
  const cnpj = String(c.cnpj || '').replace(/\D/g, '');
  if (cnpj.length === 14) {
    try {
      const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
      if (r.ok) {
        const d = await r.json();
        porte = d.porte || d.descricao_porte || '';
        empresa.razao = d.razao_social || empresa.razao;
        empresa.endereco = [[d.descricao_tipo_de_logradouro, d.logradouro].filter(Boolean).join(' '), d.numero, d.complemento, d.bairro, d.municipio && `${d.municipio}/${d.uf}`, d.cep && `CEP ${String(d.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2')}`].filter(Boolean).join(', ');
        empresa.cidade ||= d.municipio; empresa.uf ||= d.uf;
      }
    } catch { /* sem a Receita: endereço fica em amarelo */ }
  }
  const { chaves, lidoDoEdital } = D.exigidas(texto, { porte });
  const buffer = await D.gerar({ chaves, empresa, edital: { orgao: info.orgao, modalidade: info.modalidade, numero: info.numero, objeto: info.objeto } });
  const nomes = D.DECLARACOES.filter(([k]) => chaves.includes(k)).map(([, t]) => t);
  evento(c.id, 'documentos', `Declarações geradas (${nomes.length})${info.numero ? ` para ${info.modalidade || 'licitação'} ${info.numero}` : ''}`);
  const nome = `Declaracoes-${String(empresa.razao || 'cliente').normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}${info.numero ? `-${info.numero.replace(/\W+/g, '-')}` : ''}.docx`;
  return { buffer, nome, nomes, lidoDoEdital, semTexto: buf?.length && texto.length < 200 };
}

/** Todos os documentos do cliente num ZIP, em pastas por grupo (Regularidade fiscal, Habilitação jurídica…) + lista com as validades */
export async function zipDocumentos(usuarioId, clienteId) {
  const c = doUsuario(usuarioId, clienteId);
  const JSZip = (await import('jszip')).default;
  const z = new JSZip(), usados = new Set();
  const docs = db.prepare('SELECT * FROM cliente_documentos WHERE cliente_id = ? ORDER BY tipo, validade').all(c.id);
  const limpa = (s) => String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const linhas = ['Documento;Descrição;Validade;Situação;Arquivo'];
  for (const d of docs) {
    const tipo = TIPOS_DOC[d.tipo] || TIPOS_DOC.outro, st = situacao(d.validade);
    let arq = '';
    if (d.arquivo && fs.existsSync(path.join(PASTA, String(c.id), d.arquivo))) {
      const ext = path.extname(d.arquivo);
      const base = limpa(`${tipo.nome}${d.descricao && !norm(d.descricao).includes(norm(tipo.nome)) ? ` - ${d.descricao}` : ''}${d.validade ? ` - val ${d.validade.split('-').reverse().join('-')}` : ''}`);
      let nome = `${limpa(tipo.grupo)}/${base}${ext}`, k = 2;
      while (usados.has(nome.toLowerCase())) nome = `${limpa(tipo.grupo)}/${base} (${k++})${ext}`;
      usados.add(nome.toLowerCase());
      z.file(nome, fs.readFileSync(path.join(PASTA, String(c.id), d.arquivo)));
      arq = nome;
    }
    linhas.push([tipo.nome, d.descricao || '', d.validade ? d.validade.split('-').reverse().join('/') : '', { vencido: 'VENCIDO', vencendo: 'vencendo', em_dia: 'em dia', sem_validade: '' }[st.status] || '', arq].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';'));
  }
  z.file('Lista de documentos.csv', '﻿' + linhas.join('\r\n'));
  const buffer = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  return { buffer, nome: `Documentos - ${limpa(c.nome) || 'cliente'}.zip`, total: docs.length };
}
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Consulta o CNPJ na Receita (BrasilAPI; se falhar, a base de contatos de reserva) e devolve o que preenche a ficha:
 * razão, e-mail, telefone, cidade/UF, o CNAE principal e os secundários, e uma sugestão de "o que vende" pelos ramos dos CNAEs.
 */
export async function consultarCnpj(cnpjTxt) {
  const cnpj = String(cnpjTxt || '').replace(/\D/g, '');
  if (cnpj.length !== 14) throw Object.assign(new Error('CNPJ precisa ter 14 números'), { status: 400 });
  let d = null;
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { signal: AbortSignal.timeout(20_000), headers: { Accept: 'application/json', 'User-Agent': 'RadarLicitacoes/1.0' } });
    if (r.status === 404) return { naoEncontrado: true, cnpj };
    if (r.status === 400) throw Object.assign(new Error('CNPJ inválido'), { status: 400 });
    if (r.ok) d = await r.json();
  } catch (e) { if (e.status) throw e; }
  const tel = (x) => String(x || '').replace(/\D/g, '');
  let base;
  if (d?.razao_social) {
    base = { razao: d.razao_social, fantasia: d.nome_fantasia || '', email: String(d.email || '').toLowerCase(), telefone: [tel(d.ddd_telefone_1), tel(d.ddd_telefone_2)].find((t) => t.length >= 10) || '',
      cidade: d.municipio || '', uf: d.uf || '', situacao: d.descricao_situacao_cadastral || '' };
  } else {
    const { contatoCnpj } = await import('./prospeccao.js');
    const c = await contatoCnpj(cnpj);
    if (c.naoEncontrado) return { naoEncontrado: true, cnpj };
    base = { razao: c.razao, fantasia: c.fantasia, email: c.email, telefone: c.telefones?.[0] || '', cidade: c.cidade, uf: c.uf, situacao: c.situacao };
    d = { cnae_fiscal: null, cnae_fiscal_descricao: c.atividade };
  }
  const cnaes = [];
  if (d.cnae_fiscal || d.cnae_fiscal_descricao) cnaes.push({ codigo: String(d.cnae_fiscal || ''), descricao: d.cnae_fiscal_descricao || '', principal: true });
  for (const x of d.cnaes_secundarios || []) if (x?.codigo && Number(x.codigo)) cnaes.push({ codigo: String(x.codigo), descricao: x.descricao || '', principal: false });
  const palavras = [...new Set(cnaes.map((x) => ramoDe(x.codigo)?.rotulo).filter(Boolean))];
  return { ok: true, cnpj, ...base, cnaes, palavras };
}
