// Banco de dados SQLite (embutido no Node.js 22+, sem instalar nada)
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DIR = path.resolve(process.env.DATA_DIR || 'data');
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

-- Busca textual (ignora acentos)
CREATE VIRTUAL TABLE IF NOT EXISTS licitacoes_fts USING fts5(
  id UNINDEXED, objeto, orgao, municipio, tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS config (chave TEXT PRIMARY KEY, valor TEXT);
`);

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
