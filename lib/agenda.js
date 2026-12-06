// Agenda dos clientes: licitações que cada cliente vai disputar (com a data das propostas), prazos dos trabalhos,
// documentos vencendo, cobranças das mensalidades e reuniões/próximos passos do funil — tudo num calendário.
import { db } from './db.js';
import { portalDe, buscarLink } from './portais.js';

db.exec(`CREATE TABLE IF NOT EXISTS cliente_licitacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  licitacao_id TEXT NOT NULL, dados TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'acompanhando',   -- acompanhando | preparando | enviada | ganhou | perdeu | desistiu
  notas TEXT DEFAULT '', criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (cliente_id, licitacao_id)
)`);

try { db.exec('ALTER TABLE cliente_licitacoes ADD COLUMN link_disputa TEXT'); } catch { /* já existe */ }

export const STATUS_LIC = { acompanhando: 'Acompanhando', preparando: 'Preparando proposta', enviada: 'Proposta enviada', ganhou: 'Ganhou', perdeu: 'Perdeu', desistiu: 'Desistiu' };

const doUsuario = (usuarioId, clienteId) => {
  const c = db.prepare('SELECT * FROM clientes WHERE id = ? AND usuario_id = ?').get(Number(clienteId), usuarioId);
  if (!c) throw Object.assign(new Error('Cliente não encontrado'), { status: 404 });
  return c;
};
const resumo = (d) => ({ id: d.id, objeto: String(d.objeto || '').replace(/\s+/g, ' ').slice(0, 300), orgao: d.orgao || '', municipio: d.municipio || '', uf: d.uf || '',
  valor: d.valor || null, encerramento: d.encerramentoPropostas || d.encerramento || null, abertura: d.aberturaPropostas || null, modalidade: d.modalidade || '', linkPncp: d.linkPncp || '', numero: d.numero || d.titulo || '',
  linkSistemaOrigem: d.linkSistemaOrigem || null, plataforma: d.plataforma || '' });

/** Liga uma licitação a um cliente (guarda uma cópia dos dados: continua na agenda depois que sai da base de abertas) */
export function vincular(usuarioId, clienteId, licitacaoId) {
  const c = doUsuario(usuarioId, clienteId);
  const r = db.prepare('SELECT dados FROM licitacoes WHERE id = ?').get(String(licitacaoId));
  if (!r) throw Object.assign(new Error('Licitação não encontrada na base (pode ter encerrado)'), { status: 404 });
  const d = resumo(JSON.parse(r.dados));
  db.prepare('INSERT OR IGNORE INTO cliente_licitacoes (cliente_id, licitacao_id, dados) VALUES (?, ?, ?)').run(c.id, d.id, JSON.stringify(d));
  db.prepare("INSERT INTO cliente_eventos (cliente_id, tipo, texto) VALUES (?, 'licitacao', ?)").run(c.id, `Licitação adicionada: ${d.objeto.slice(0, 120)} (${d.municipio}/${d.uf}).`);
  return doCliente(usuarioId, c.id);
}
export function atualizar(usuarioId, clienteId, id, { status, notas, linkDisputa } = {}) {
  const c = doUsuario(usuarioId, clienteId);
  const x = db.prepare('SELECT * FROM cliente_licitacoes WHERE id = ? AND cliente_id = ?').get(Number(id), c.id);
  if (!x) throw Object.assign(new Error('Licitação do cliente não encontrada'), { status: 404 });
  const st = STATUS_LIC[status] ? status : x.status;
  db.prepare('UPDATE cliente_licitacoes SET status = ?, notas = ? WHERE id = ?').run(st, notas === undefined ? x.notas : String(notas).slice(0, 1000), x.id);
  if (linkDisputa !== undefined) {
    const l = String(linkDisputa || '').trim().slice(0, 600);
    if (l && !portalDe({ linkDisputa: l })) throw new Error('Link inválido: cole o endereço do portal (https://…)');
    db.prepare('UPDATE cliente_licitacoes SET link_disputa = ? WHERE id = ?').run(l || null, x.id);
  }
  if (st !== x.status) db.prepare("INSERT INTO cliente_eventos (cliente_id, tipo, texto) VALUES (?, 'licitacao', ?)").run(c.id, `${JSON.parse(x.dados).objeto.slice(0, 80)}: ${STATUS_LIC[x.status]} → ${STATUS_LIC[st]}.`);
  return doCliente(usuarioId, c.id);
}
export function remover(usuarioId, clienteId, id) {
  const c = doUsuario(usuarioId, clienteId);
  db.prepare('DELETE FROM cliente_licitacoes WHERE id = ? AND cliente_id = ?').run(Number(id), c.id);
  return doCliente(usuarioId, c.id);
}
const licViva = db.prepare('SELECT dados FROM licitacoes WHERE id = ?');
export function doCliente(usuarioId, clienteId) {
  const c = doUsuario(usuarioId, clienteId);
  return db.prepare('SELECT * FROM cliente_licitacoes WHERE cliente_id = ? ORDER BY json_extract(dados, \'$.encerramento\') IS NULL, json_extract(dados, \'$.encerramento\')').all(c.id)
    .map((x) => {
      const d = JSON.parse(x.dados);
      // a base de abertas pode ter o link do portal mais novo que a cópia guardada
      const vivo = d.linkSistemaOrigem ? null : licViva.get(x.licitacao_id);
      const v = vivo ? JSON.parse(vivo.dados) : {};
      return { ...d, id: x.id, status: x.status, statusNome: STATUS_LIC[x.status], notas: x.notas, licitacaoId: x.licitacao_id, linkDisputa: x.link_disputa || '',
        portal: portalDe({ ...d, linkSistemaOrigem: d.linkSistemaOrigem || v.linkSistemaOrigem, plataforma: d.plataforma || v.plataforma, linkDisputa: x.link_disputa }) };
    });
}
/** Em quais clientes esta licitação já está */
export function clientesDaLicitacao(usuarioId, licitacaoId) {
  return db.prepare('SELECT c.id, c.nome FROM cliente_licitacoes x JOIN clientes c ON c.id = x.cliente_id WHERE c.usuario_id = ? AND x.licitacao_id = ?').all(usuarioId, String(licitacaoId));
}

const diaMais = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
function proximaCobranca(dia, de) {
  if (!dia) return null;
  const [a, m] = de.split('-').map(Number);
  for (let k = 0; k < 3; k++) {
    const mm = m + k, ano = a + Math.floor((mm - 1) / 12), mes = ((mm - 1) % 12) + 1;
    const ult = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    const d = `${ano}-${String(mes).padStart(2, '0')}-${String(Math.min(dia, ult)).padStart(2, '0')}`;
    if (d >= de) return d;
  }
  return null;
}

/** Eventos entre duas datas (AAAA-MM-DD), de todas as fontes */
export async function eventos(usuarioId, { de, ate, cliente = '' } = {}) {
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  de = /^\d{4}-\d{2}-\d{2}$/.test(de || '') ? de : hoje;
  ate = /^\d{4}-\d{2}-\d{2}$/.test(ate || '') ? ate : diaMais(de, 42);
  const fimAte = `${ate}T23:59:59`;
  const filtroCli = Number(cliente) > 0 ? ' AND c.id = ?' : '';
  const argCli = Number(cliente) > 0 ? [Number(cliente)] : [];
  const out = [];
  // licitações dos clientes (data das propostas)
  for (const x of db.prepare(`SELECT x.*, c.nome cliente, c.id cid FROM cliente_licitacoes x JOIN clientes c ON c.id = x.cliente_id WHERE c.usuario_id = ?${filtroCli}`).all(usuarioId, ...argCli)) {
    const d = JSON.parse(x.dados);
    const data = d.encerramento || d.abertura;
    if (!data || data.slice(0, 10) < de || data > fimAte) continue;
    out.push({ tipo: 'licitacao', data: data.slice(0, 16), clienteId: x.cid, cliente: x.cliente, titulo: d.objeto, detalhe: `${d.orgao} · ${d.municipio}/${d.uf}${d.valor ? ` · R$ ${Number(d.valor).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}` : ''}`,
      status: x.status, statusNome: STATUS_LIC[x.status], licitacaoId: x.licitacao_id, id: x.id });
  }
  // prazos dos trabalhos
  for (const t of db.prepare(`SELECT t.*, c.nome cliente, c.id cid FROM cliente_trabalhos t JOIN clientes c ON c.id = t.cliente_id WHERE c.usuario_id = ? AND t.prazo BETWEEN ? AND ? AND t.status IN ('orcado', 'andamento')${filtroCli}`).all(usuarioId, de, ate, ...argCli)) {
    out.push({ tipo: 'trabalho', data: t.prazo, clienteId: t.cid, cliente: t.cliente, titulo: `Prazo: ${t.descricao || t.tipo}`, detalhe: t.status === 'andamento' ? 'em andamento' : 'orçado' });
  }
  // documentos vencendo
  for (const d of db.prepare(`SELECT d.*, c.nome cliente, c.id cid FROM cliente_documentos d JOIN clientes c ON c.id = d.cliente_id WHERE c.usuario_id = ? AND d.validade BETWEEN ? AND ?${filtroCli}`).all(usuarioId, de, ate, ...argCli)) {
    out.push({ tipo: 'documento', data: d.validade, clienteId: d.cid, cliente: d.cliente, titulo: `Vence: ${d.descricao || d.tipo}`, detalhe: 'renovar antes da próxima licitação' });
  }
  // cobranças das mensalidades
  for (const c of db.prepare(`SELECT c.* , c.id cid FROM clientes c WHERE c.usuario_id = ? AND c.status = 'ativo' AND c.plano = 'mensal' AND c.dia_cobranca > 0${filtroCli}`).all(usuarioId, ...argCli)) {
    for (let d = proximaCobranca(c.dia_cobranca, de); d && d <= ate; d = proximaCobranca(c.dia_cobranca, diaMais(d, 1))) {
      out.push({ tipo: 'cobranca', data: d, clienteId: c.id, cliente: c.nome, titulo: 'Cobrar mensalidade', detalhe: c.mensalidade ? `R$ ${Number(c.mensalidade).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : '' });
    }
  }
  // funil (só administrador tem CRM; sem filtro de cliente)
  if (!argCli.length) {
    try {
      const crm = await import('./crm.js');
      const f = crm.listar({ etapa: 'ativos' });
      for (const x of f.itens || []) {
        if (x.reuniaoEm && x.reuniaoEm.slice(0, 10) >= de && x.reuniaoEm.slice(0, 10) <= ate) out.push({ tipo: 'reuniao', data: x.reuniaoEm.slice(0, 16), leadId: x.leadId, cliente: x.empresa, titulo: `Reunião${x.reuniaoLocal ? ` (${x.reuniaoLocal})` : ''}`, detalhe: 'funil de vendas' });
        if (x.proximoEm && x.proximoEm.slice(0, 10) >= de && x.proximoEm.slice(0, 10) <= ate) out.push({ tipo: 'passo', data: x.proximoEm.slice(0, 16), leadId: x.leadId, cliente: x.empresa, titulo: x.proximoPasso || 'Retornar o contato', detalhe: 'funil de vendas' });
      }
    } catch { /* sem CRM */ }
    // posts das campanhas de marketing ainda não publicados
    try {
      const mk = await import('./marketing.js');
      const NOME = { semana: 'Oportunidades da semana', destaque: 'Licitação em destaque', numeros: 'O governo está comprando', fechando: 'Últimos dias', reajuste: 'Reajuste de contrato' };
      for (const p of mk.postsNoPeriodo(usuarioId, de, ate)) out.push({ tipo: 'post', data: `${p.dia}T${p.hora}`, campanhaId: p.campanhaId, cliente: `Post: ${NOME[p.modelo] || p.modelo}`, titulo: `${p.tipo === 'video' ? 'Vídeo' : 'Imagem'} ${p.formato === 'story' ? 'story' : 'feed'} · ${p.campanha}`, detalhe: 'campanha de marketing' });
    } catch { /* sem marketing */ }
  }
  out.sort((a, b) => a.data.localeCompare(b.data));
  const clientes = db.prepare("SELECT id, nome FROM clientes WHERE usuario_id = ? AND status <> 'encerrado' ORDER BY nome COLLATE NOCASE").all(usuarioId);
  return { de, ate, eventos: out, clientes };
}

/** Portal da disputa de uma licitação do cliente; se o link não é conhecido, pergunta ao PNCP (e guarda) */
export async function portal(usuarioId, clienteId, id) {
  const c = doUsuario(usuarioId, clienteId);
  const x = db.prepare('SELECT * FROM cliente_licitacoes WHERE id = ? AND cliente_id = ?').get(Number(id), c.id);
  if (!x) throw Object.assign(new Error('Licitação do cliente não encontrada'), { status: 404 });
  let item = doCliente(usuarioId, c.id).find((y) => y.id === x.id);
  if (!item.portal?.exato) {
    const d = JSON.parse(x.dados);
    const r = await buscarLink(x.licitacao_id).catch(() => null);
    if (r && (r.linkSistemaOrigem || r.plataforma)) {
      db.prepare('UPDATE cliente_licitacoes SET dados = ? WHERE id = ?').run(JSON.stringify({ ...d, linkSistemaOrigem: r.linkSistemaOrigem || d.linkSistemaOrigem || null, plataforma: r.plataforma || d.plataforma || '' }), x.id);
      item = doCliente(usuarioId, c.id).find((y) => y.id === x.id);
    }
  }
  return item.portal || null;
}

/** Edital e todos os anexos publicados no PNCP para uma licitação do cliente, num ZIP */
export async function arquivosZip(usuarioId, clienteId, id) {
  const c = doUsuario(usuarioId, clienteId);
  const x = db.prepare('SELECT * FROM cliente_licitacoes WHERE id = ? AND cliente_id = ?').get(Number(id), c.id);
  if (!x) throw Object.assign(new Error('Licitação do cliente não encontrada'), { status: 404 });
  const m = String(x.licitacao_id).match(/^(\d{14})-\d+-(\d+)\/(\d{4})$/);
  if (!m) throw new Error('Licitação sem identificação do PNCP');
  const { arquivos } = await import('./pncp.js');
  const lista = await arquivos(m[1], m[3], Number(m[2]));
  if (!lista.length) throw Object.assign(new Error('O órgão não publicou arquivos desta licitação no PNCP. Baixe pelo portal da disputa.'), { status: 404 });
  const JSZip = (await import('jszip')).default;
  const z = new JSZip(), usados = new Set(), falhas = [];
  let total = 0;
  const limpa = (s) => String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
  for (const [i, a] of lista.entries()) {
    try {
      const r = await fetch(a.url, { signal: AbortSignal.timeout(90_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      total += buf.length;
      if (total > 250 * 1024 * 1024) { falhas.push(`${a.titulo}: ficou de fora (passou de 250 MB no total)`); break; }
      const cd = r.headers.get('content-disposition') || '';
      const doHeader = decodeURIComponent((/filename\*=UTF-8''([^;]+)/i.exec(cd) || [])[1] || '') || (/filename="?([^";]+)"?/i.exec(cd) || [])[1] || '';
      let ext = (doHeader.match(/\.[a-z0-9]{2,5}$/i) || [''])[0].toLowerCase();
      if (!ext) ext = buf.subarray(0, 4).toString('latin1') === '%PDF' ? '.pdf' : buf.subarray(0, 2).toString('latin1') === 'PK' ? '.zip' : buf.subarray(0, 4).toString('latin1') === 'Rar!' ? '.rar' : '';
      let nome = `${String(i + 1).padStart(2, '0')} - ${limpa(a.titulo || doHeader || 'arquivo').replace(/\.[a-z0-9]{2,5}$/i, '')}${ext}`;
      while (usados.has(nome)) nome = nome.replace(/(\.[^.]+)?$/, ` (2)$1`);
      usados.add(nome);
      z.file(nome, buf);
    } catch (e) { falhas.push(`${a.titulo}: ${e.message}`); }
  }
  if (falhas.length) z.file('LEIA - arquivos que não baixaram.txt', falhas.join('\r\n'));
  const d = JSON.parse(x.dados);
  const buffer = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 3 } });
  return { buffer, nome: `Edital e anexos - ${limpa(`${d.municipio || ''} ${d.numero || ''}`).replace(/\s+/g, ' ') || 'licitacao'}.zip`, total: lista.length - falhas.length, falhas: falhas.length };
}
