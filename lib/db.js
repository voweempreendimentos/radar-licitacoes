// Banco de dados SQLite (embutido no Node.js 22+, sem instalar nada)
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DIR = path.resolve(process.env.DATA_DIR || 'data');
export const DATA_DIR = DIR;
fs.mkdirSync(DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DIR, 'radar.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  senha_hash TEXT NOT NULL,
  plano TEXT NOT NULL DEFAULT 'gratis',      -- gratis | pro
  admin INTEGER NOT NULL DEFAULT 0,
  whatsapp TEXT,                             -- ex.: +5511999998888
  callmebot_key TEXT,                        -- chave da API CallMeBot (WhatsApp)
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessoes (
  token TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expira TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS redefinicoes_senha (
  token_hash TEXT PRIMARY KEY,                -- só o hash do token fica salvo
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expira TEXT NOT NULL,
  usado INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS alertas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  q TEXT DEFAULT '', uf TEXT DEFAULT '', modalidade TEXT DEFAULT '',
  valor_min REAL, valor_max REAL,
  por_email INTEGER NOT NULL DEFAULT 1,
  por_whatsapp INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  ultima_verificacao TEXT
);

CREATE TABLE IF NOT EXISTS alertas_vistos (
  alerta_id INTEGER NOT NULL REFERENCES alertas(id) ON DELETE CASCADE,
  licitacao_id TEXT NOT NULL,
  PRIMARY KEY (alerta_id, licitacao_id)
);

CREATE TABLE IF NOT EXISTS favoritos (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  licitacao_id TEXT NOT NULL,
  dados TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (usuario_id, licitacao_id)
);

-- Cópia local das licitações com propostas abertas (sincronizada do PNCP)
CREATE TABLE IF NOT EXISTS licitacoes (
  id TEXT PRIMARY KEY,
  uf TEXT, ibge TEXT, municipio TEXT, modalidade_id TEXT,
  objeto TEXT, orgao TEXT,
  publicacao TEXT, encerramento TEXT, valor REAL,
  dados TEXT NOT NULL,
  sync_id TEXT,
  visto_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_lic_uf ON licitacoes(uf);
CREATE INDEX IF NOT EXISTS idx_lic_ibge ON licitacoes(ibge);
CREATE INDEX IF NOT EXISTS idx_lic_enc ON licitacoes(encerramento);
CREATE INDEX IF NOT EXISTS idx_lic_pub ON licitacoes(publicacao);


-- Pasta de documentos da empresa (arquivos ficam em DATA_DIR/documentos/<usuario>/)
CREATE TABLE IF NOT EXISTS documentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  descricao TEXT DEFAULT '',
  arquivo TEXT NOT NULL,          -- nome interno (aleatório)
  nome_original TEXT NOT NULL,
  mime TEXT NOT NULL,
  tamanho INTEGER NOT NULL,
  emissao TEXT,                   -- AAAA-MM-DD
  validade TEXT,                  -- AAAA-MM-DD (vazio = não vence)
  ultimo_aviso INTEGER,           -- último aviso enviado: 15, 7, 1 ou 0 (vencido) dias
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_doc_usuario ON documentos(usuario_id);

-- Assistente de lances
CREATE TABLE IF NOT EXISTS planilhas_lance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  licitacao_id TEXT,              -- nº de controle PNCP (opcional)
  licitacao TEXT,                 -- dados resumidos da licitação (JSON)
  sessao_em TEXT,                 -- data/hora da sessão pública (horário de Brasília, AAAA-MM-DDTHH:MM)
  lembrete_min INTEGER NOT NULL DEFAULT 60,
  lembrete_enviado INTEGER NOT NULL DEFAULT 0,
  parametros TEXT NOT NULL DEFAULT '{}',  -- impostos, despesas, margens padrão (JSON)
  itens TEXT NOT NULL DEFAULT '[]',       -- itens com custo, quantidade, referência (JSON)
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS lances_registro (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  planilha_id INTEGER NOT NULL REFERENCES planilhas_lance(id) ON DELETE CASCADE,
  item INTEGER NOT NULL,
  valor REAL NOT NULL,
  melhor_concorrente REAL,
  posicao INTEGER,
  observacao TEXT DEFAULT '',
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Itens das licitações abertas (para buscar pelo item, ex.: "cartucho HP 664")
CREATE TABLE IF NOT EXISTS itens (
  licitacao_id TEXT NOT NULL,
  numero INTEGER NOT NULL,
  descricao TEXT,
  quantidade REAL,
  unidade TEXT,
  valor_unitario REAL,
  PRIMARY KEY (licitacao_id, numero)
);
CREATE TABLE IF NOT EXISTS itens_status (
  licitacao_id TEXT PRIMARY KEY,
  quantidade INTEGER NOT NULL,
  buscado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Orçamentos (BDI, preços com BDI, proposta readequada)
CREATE TABLE IF NOT EXISTS orcamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  licitacao TEXT,                 -- resumo da licitação de origem (JSON, opcional)
  bdi TEXT NOT NULL,              -- componentes do BDI em % (JSON)
  bdi_material TEXT NOT NULL,     -- BDI diferenciado para fornecimento de materiais (JSON)
  itens TEXT NOT NULL DEFAULT '[]',
  proposta TEXT,                  -- { valorFinal, metodo } para a proposta readequada
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Aceite dos termos de uso
CREATE TABLE IF NOT EXISTS aceites (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  versao TEXT NOT NULL,
  aceito_em TEXT NOT NULL DEFAULT (datetime('now')),
  ip TEXT,
  PRIMARY KEY (usuario_id, versao)
);

CREATE TABLE IF NOT EXISTS config (chave TEXT PRIMARY KEY, valor TEXT);
`);

/*
 * Busca textual (ignora acentos). O índice guarda só as palavras (sem cópia do texto) e cada
 * linha do índice tem o MESMO rowid da linha da tabela — assim apagar/atualizar é instantâneo.
 * A versão anterior apagava percorrendo o índice inteiro e travava o servidor com muitos itens.
 */
const FTS_VERSAO = '2';
const criarFts = () => db.exec(`
  CREATE VIRTUAL TABLE IF NOT EXISTS licitacoes_fts USING fts5(objeto, orgao, municipio,
    content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2');
  CREATE VIRTUAL TABLE IF NOT EXISTS itens_fts USING fts5(descricao,
    content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2');`);
if (db.prepare("SELECT valor FROM config WHERE chave = 'fts_versao'").get()?.valor !== FTS_VERSAO) {
  const t0 = Date.now();
  db.exec('BEGIN');
  db.exec('DROP TABLE IF EXISTS licitacoes_fts; DROP TABLE IF EXISTS itens_fts;');
  criarFts();
  db.exec(`INSERT INTO licitacoes_fts (rowid, objeto, orgao, municipio)
             SELECT rowid, coalesce(objeto, ''), coalesce(orgao, ''), coalesce(municipio, '') FROM licitacoes;
           DELETE FROM itens; DELETE FROM itens_status;`); // os itens são baixados de novo em segundo plano
  db.prepare("INSERT INTO config (chave, valor) VALUES ('fts_versao', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(FTS_VERSAO);
  db.exec('COMMIT');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  console.log(`[db] Índice de busca reconstruído em ${Date.now() - t0} ms`);
}
criarFts();

export function getConfig(chave) {
  return db.prepare('SELECT valor FROM config WHERE chave = ?').get(chave)?.valor ?? null;
}
export function setConfig(chave, valor) {
  db.prepare('INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor').run(chave, String(valor));
}

export function transacao(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
