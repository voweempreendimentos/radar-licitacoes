// Histórico de resultados: as licitações que encerram saem da base de abertas e entram numa fila de
// acompanhamento. Um trabalho em segundo plano volta nelas alguns dias depois e guarda:
//   • itens DESERTOS e FRACASSADOS (tabela desertas) — base dos alertas de desertas
//   • preços HOMOLOGADOS com o vencedor (tabela precos) — deixa a análise de mercado instantânea
// O PNCP não tem consulta em lote de resultados (é uma chamada por item), então há um orçamento por rodada.
import crypto from 'node:crypto';
import { db, transacao } from './db.js';
import { itens as itensPncp, resultadosItem } from './pncp.js';
import { discoLivreMB } from './itens.js';

db.exec(`
CREATE TABLE IF NOT EXISTS acompanhar (
  licitacao_id TEXT PRIMARY KEY,
  dados TEXT NOT NULL,            -- resumo compacto da licitação (JSON)
  tentativas INTEGER NOT NULL DEFAULT 0,
  proxima TEXT NOT NULL           -- quando olhar de novo (horário de Brasília, AAAA-MM-DDTHH:MM:SS)
);
CREATE INDEX IF NOT EXISTS idx_acomp_prox ON acompanhar(proxima);

CREATE TABLE IF NOT EXISTS desertas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  licitacao_id TEXT NOT NULL, numero INTEGER NOT NULL,
  descricao TEXT, quantidade REAL, unidade TEXT, valor_unitario REAL, valor_total REAL,
  situacao TEXT, beneficio TEXT, material TEXT,
  orgao TEXT, orgao_cnpj TEXT, uf TEXT, municipio TEXT, modalidade TEXT, titulo TEXT, link TEXT,
  data TEXT, registrado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (licitacao_id, numero)
);
CREATE INDEX IF NOT EXISTS idx_desertas_data ON desertas(data);

CREATE TABLE IF NOT EXISTS precos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  licitacao_id TEXT NOT NULL, numero INTEGER NOT NULL, fornecedor_doc TEXT NOT NULL DEFAULT '',
  descricao TEXT, unidade TEXT, quantidade REAL, valor_estimado REAL, valor_homologado REAL, valor_total REAL,
  fornecedor TEXT, porte TEXT, exclusivo_me INTEGER NOT NULL DEFAULT 0,
  orgao TEXT, orgao_cnpj TEXT, uf TEXT, municipio TEXT, esfera TEXT, modalidade TEXT, link TEXT, data TEXT,
  UNIQUE (licitacao_id, numero, fornecedor_doc)
);
CREATE INDEX IF NOT EXISTS idx_precos_data ON precos(data);

CREATE VIRTUAL TABLE IF NOT EXISTS desertas_fts USING fts5(descricao,
  content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE IF NOT EXISTS precos_fts USING fts5(descricao,
  content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2');
`);

const agoraBR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 19);
const mais = (dias) => new Date(Date.now() - 3 * 3600_000 + dias * 86400_000).toISOString().slice(0, 19);

// Primeira olhada 3 dias após o encerramento; se ainda houver itens em andamento, de novo aos 10 e aos 30 dias
const ESPERA = [7, 20];
const MAX_FILA = Number(process.env.ACOMPANHAR_MAX || 60000);
// abaixo desta folga no disco para de guardar preços; desertas (pequenas) só param abaixo de 40 MB
const FOLGA_PRECOS = Number(process.env.HISTORICO_FOLGA_MB || process.env.ITENS_FOLGA_MB || 150);
const FOLGA_DESERTAS = 40;

export const estado = { rodando: false, rodadas: 0, comprasLidas: 0, resultadosLidos: 0, novasDesertas: 0, novosPrecos: 0, pausadoPrecos: false, pausadoTudo: false, ultima: null };

const compacto = (l) => JSON.stringify({ orgaoCnpj: l.orgaoCnpj, ano: l.ano, sequencial: l.sequencial, orgao: l.orgao, uf: l.uf, municipio: l.municipio,
  esfera: l.esfera, modalidade: l.modalidade, titulo: l.titulo, linkPncp: l.linkPncp, encerramento: l.encerramentoPropostas });

/** Põe na fila as licitações que vão sair da base de abertas (chamado antes de apagá-las) */
export function acompanhar(where, args) {
  if (discoLivreMB() < FOLGA_DESERTAS) return 0;
  const linhas = db.prepare(`SELECT id, dados FROM licitacoes WHERE ${where}`).all(...args);
  if (!linhas.length) return 0;
  const ins = db.prepare('INSERT OR IGNORE INTO acompanhar (licitacao_id, dados, proxima) VALUES (?, ?, ?)');
  const proxima = mais(3);
  let n = 0;
  for (const r of linhas) {
    let l; try { l = JSON.parse(r.dados); } catch { continue; }
    if (!l.orgaoCnpj || !l.ano || !l.sequencial || l.cancelado) continue;
    n += Number(ins.run(r.id, compacto(l), proxima).changes);
  }
  // fila com limite: descarta as mais antigas
  const total = db.prepare('SELECT COUNT(*) n FROM acompanhar').get().n;
  if (total > MAX_FILA) db.prepare('DELETE FROM acompanhar WHERE licitacao_id IN (SELECT licitacao_id FROM acompanhar ORDER BY proxima LIMIT ?)').run(total - MAX_FILA);
  return n;
}

const NOME_SIT = { 4: 'Deserto', 5: 'Fracassado' };
const BENEFICIO = { 1: 'Exclusivo ME/EPP', 2: 'Subcontratação ME/EPP', 3: 'Cota reservada ME/EPP' };
const unidade = (u) => String(u || '').trim().slice(0, 40);
export const docFornecedor = (ni) => (String(ni || '').length === 11
  ? `PF-${crypto.createHash('sha256').update(String(ni)).digest('hex').slice(0, 8)}` : String(ni || ''));

const insDeserta = db.prepare(`INSERT OR IGNORE INTO desertas (licitacao_id, numero, descricao, quantidade, unidade, valor_unitario, valor_total,
  situacao, beneficio, material, orgao, orgao_cnpj, uf, municipio, modalidade, titulo, link, data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const insDesertaFts = db.prepare('INSERT INTO desertas_fts (rowid, descricao) VALUES (?, ?)');
const insPreco = db.prepare(`INSERT OR IGNORE INTO precos (licitacao_id, numero, fornecedor_doc, descricao, unidade, quantidade, valor_estimado,
  valor_homologado, valor_total, fornecedor, porte, exclusivo_me, orgao, orgao_cnpj, uf, municipio, esfera, modalidade, link, data)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const insPrecoFts = db.prepare('INSERT INTO precos_fts (rowid, descricao) VALUES (?, ?)');
const temPreco = db.prepare('SELECT 1 FROM precos WHERE licitacao_id = ? AND numero = ? LIMIT 1');

/** Guarda um item deserto/fracassado. l = licitação (formato da busca), it = item do PNCP */
export function guardarDeserta(lid, l, it) {
  const r = insDeserta.run(lid, it.numeroItem, String(it.descricao || '').slice(0, 400), it.quantidade, unidade(it.unidadeMedida),
    it.orcamentoSigiloso ? null : it.valorUnitarioEstimado, it.orcamentoSigiloso ? null : it.valorTotal,
    NOME_SIT[it.situacaoCompraItem] || it.situacaoCompraItemNome, BENEFICIO[it.tipoBeneficio] || null, it.materialOuServico === 'S' ? 'Serviço' : 'Material',
    l.orgao, l.orgaoCnpj, l.uf, l.municipio, l.modalidade, l.titulo, l.linkPncp, String(it.dataAtualizacao || '').slice(0, 10) || agoraBR().slice(0, 10));
  if (r.changes) { insDesertaFts.run(r.lastInsertRowid, String(it.descricao || '')); estado.novasDesertas++; }
  return Number(r.changes);
}

/** Guarda um preço homologado (formato dos registros da análise de mercado) */
export function guardarPreco(p) {
  if (discoLivreMB() < FOLGA_PRECOS) return 0;
  const r = insPreco.run(p.lid, p.numero, p.fornecedorDoc || '', String(p.descricao || '').slice(0, 400), p.unidadeOriginal || p.unidade, p.quantidade,
    p.valorEstimado, p.valorHomologado, p.valorTotal, p.fornecedor, p.porte || '', p.exclusivoMe ? 1 : 0,
    p.orgao, p.orgaoCnpj, p.uf, p.municipio, p.esfera, p.modalidade, p.linkPncp, p.data);
  if (r.changes) { insPrecoFts.run(r.lastInsertRowid, String(p.descricao || '')); estado.novosPrecos++; }
  return Number(r.changes);
}

/** Converte o resultado do PNCP em registro de preço */
export function registroDeResultado(lid, l, it, r) {
  return {
    lid, numero: it.numeroItem, orgao: l.orgao, orgaoCnpj: l.orgaoCnpj, uf: l.uf, municipio: l.municipio, esfera: l.esfera, modalidade: l.modalidade,
    data: r.dataResultado || String(l.publicacao || l.encerramento || '').slice(0, 10), descricao: it.descricao, unidadeOriginal: it.unidadeMedida,
    quantidade: r.quantidadeHomologada ?? it.quantidade, valorEstimado: it.orcamentoSigiloso ? null : it.valorUnitarioEstimado,
    valorHomologado: r.valorUnitarioHomologado, valorTotal: r.valorTotalHomologado, fornecedor: r.nomeRazaoSocialFornecedor,
    fornecedorDoc: docFornecedor(r.niFornecedor), porte: { 1: 'ME', 2: 'EPP', 3: 'Demais' }[r.porteFornecedorId] || '',
    exclusivoMe: [1, 3].includes(it.tipoBeneficio), linkPncp: l.linkPncp,
  };
}

async function pool(lista, limite, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: limite }, async () => { while (i < lista.length) { const k = i++; await fn(lista[k]).catch(() => {}); } }));
}

/**
 * Uma rodada: lê os itens das licitações cuja hora chegou, guarda desertas e (dentro do orçamento) preços.
 * Devolve quantas desertas novas entraram (para disparar os alertas).
 */
export async function processar({ compras = Number(process.env.HISTORICO_COMPRAS || 50), resultados = Number(process.env.HISTORICO_RESULTADOS || 150) } = {}) {
  if (estado.rodando) return 0;
  const livre = discoLivreMB();
  estado.pausadoTudo = livre < FOLGA_DESERTAS;
  estado.pausadoPrecos = livre < FOLGA_PRECOS;
  if (estado.pausadoTudo) return 0;
  estado.rodando = true;
  const antes = estado.novasDesertas;
  try {
    const fila = db.prepare('SELECT * FROM acompanhar WHERE proxima <= ? ORDER BY proxima LIMIT ?').all(agoraBR(), compras);
    let orcamento = estado.pausadoPrecos ? 0 : resultados;
    const proxima = db.prepare('UPDATE acompanhar SET tentativas = ?, proxima = ? WHERE licitacao_id = ?');
    const remover = db.prepare('DELETE FROM acompanhar WHERE licitacao_id = ?');
    await pool(fila, 3, async (f) => {
      const l = JSON.parse(f.dados);
      const lista = await itensPncp(l.orgaoCnpj, l.ano, l.sequencial, { ttlMs: 0, retries: 2 });
      if (!Array.isArray(lista)) { proxima.run(f.tentativas, mais(0.25), f.licitacao_id); return; } // PNCP falhou: tenta em 6 h
      estado.comprasLidas++;
      transacao(() => { for (const it of lista) if (NOME_SIT[it.situacaoCompraItem]) guardarDeserta(f.licitacao_id, l, it); });
      // preços: itens homologados ainda não guardados, os de maior valor primeiro
      const homologados = lista.filter((it) => it.situacaoCompraItem === 2 && it.temResultado && !temPreco.get(f.licitacao_id, it.numeroItem))
        .sort((a, b) => (b.valorTotal || 0) - (a.valorTotal || 0)).slice(0, 15);
      let faltouOrcamento = false;
      for (const it of homologados) {
        if (orcamento <= 0) { faltouOrcamento = true; break; }
        orcamento--;
        const res = await resultadosItem(l.orgaoCnpj, l.ano, l.sequencial, it.numeroItem, { ttlMs: 0 }).catch(() => null);
        estado.resultadosLidos++;
        for (const r of res || []) if (!r.motivoCancelamento && r.valorUnitarioHomologado) guardarPreco(registroDeResultado(f.licitacao_id, l, it, r));
      }
      const pendentes = lista.some((it) => it.situacaoCompraItem === 1);
      if (faltouOrcamento) proxima.run(f.tentativas, mais(0.5), f.licitacao_id);          // volta logo para terminar os preços
      else if (pendentes && f.tentativas < ESPERA.length) proxima.run(f.tentativas + 1, mais(ESPERA[f.tentativas]), f.licitacao_id);
      else remover.run(f.licitacao_id);
    });
    // retenção: preços por 24 meses, desertas por 12 meses
    if (estado.rodadas % 50 === 0) {
      transacao(() => {
        db.prepare("DELETE FROM precos_fts WHERE rowid IN (SELECT id FROM precos WHERE data < date('now', '-24 months'))").run();
        db.prepare("DELETE FROM precos WHERE data < date('now', '-24 months')").run();
        db.prepare("DELETE FROM desertas_fts WHERE rowid IN (SELECT id FROM desertas WHERE data < date('now', '-12 months'))").run();
        db.prepare("DELETE FROM desertas WHERE data < date('now', '-12 months')").run();
      });
    }
    estado.rodadas++;
    estado.ultima = new Date().toISOString();
  } finally {
    estado.rodando = false;
  }
  return estado.novasDesertas - antes;
}

export function resumo() {
  const n = (t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  return { acompanhando: n('acompanhar'), precos: n('precos'), desertas: n('desertas'),
    pausadoPrecos: estado.pausadoPrecos, pausadoTudo: estado.pausadoTudo, ultima: estado.ultima, rodando: estado.rodando };
}

/* ---------- Consultas para a análise de mercado ---------- */
const ftsDe = (palavras) => palavras.slice(0, 8).map((w) => `"${w.replace(/"/g, '')}"*`).join(' AND ');

/** Preços da base local que contêm as palavras (filtro fino de exclusões fica com quem chama) */
export function precosLocais(palavras, { uf = '', meses = 18, limite = 5000 } = {}) {
  if (!palavras.length) return [];
  return db.prepare(`SELECT p.* FROM (SELECT rowid FROM precos_fts WHERE precos_fts MATCH ? LIMIT 20000) f JOIN precos p ON p.id = f.rowid
      WHERE p.data >= date('now', ?) ${uf ? 'AND p.uf = ?' : ''} ORDER BY p.data DESC LIMIT ?`)
    .all(...[ftsDe(palavras), `-${meses} months`, uf, limite].filter((x) => x !== ''));
}

export function desertasLocais(palavras, { uf = '', dias = 90, limite = 2000, aPartirDe = 0 } = {}) {
  const where = ['d.id > ?'], args = [aPartirDe];
  if (dias) { where.push("d.data >= date('now', ?)"); args.push(`-${dias} days`); }
  if (uf) { where.push('d.uf = ?'); args.push(uf); }
  const base = palavras.length ? `(SELECT rowid FROM desertas_fts WHERE desertas_fts MATCH ? LIMIT 20000) f JOIN desertas d ON d.id = f.rowid` : 'desertas d';
  return db.prepare(`SELECT d.* FROM ${base} WHERE ${where.join(' AND ')} ORDER BY d.id DESC LIMIT ?`)
    .all(...(palavras.length ? [ftsDe(palavras)] : []), ...args, limite);
}

export const ultimaDeserta = () => db.prepare('SELECT COALESCE(MAX(id), 0) m FROM desertas').get().m;
