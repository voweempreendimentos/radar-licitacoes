// Cópia de segurança dos SEUS dados (clientes, documentos, funil, leads, orçamentos, importação, configurações…).
// Ficam de fora as tabelas públicas que o sistema baixa de novo sozinho (licitações, itens, cadastro da Receita,
// preços, índices e os índices de busca), o que deixa a cópia pequena.
//  - Cópia automática diária em DATA_DIR/backups/dados-AAAA-MM-DD.db.gz (guarda as últimas 14).
//  - "Baixar backup": ZIP com o banco dos seus dados + pastas de documentos (empresa e clientes) + LEIA-ME.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import { db, DATA_DIR } from './db.js';

const PASTA = path.join(DATA_DIR, 'backups');
const MANTER = 14;
// públicas / refeitas pelo sistema / temporárias
const FORA = /^(licitacoes|itens|itens_status|acompanhar|desertas|precos|atas_lidas|cadastro_empresas|cadastro_municipios|indices|sinapi|sessoes|redefinicoes_senha|ia_resumos|imp_ncm|imp_lidas|reeq_vistos|atas_carona)$|_fts($|_)/;

export const estado = { ultima: null, erro: null, rodando: false };

const hojeBR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

/** Tabelas que entram na cópia (tudo que não é público; tabela nova entra sozinha) */
export function tabelasDoBackup() {
  return db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%'").all()
    .filter((t) => !FORA.test(t.name));
}

/** Grava um banco SQLite só com os seus dados (mesma estrutura das tabelas, sem os índices) em `destino` */
export function gerarBanco(destino) {
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.rmSync(destino, { force: true });
  const q = (n) => `"${String(n).replace(/"/g, '""')}"`;
  // a cópia é feita na ordem do banco: sem a checagem de chave estrangeira (volta logo depois; tudo síncrono)
  const fk = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`ATTACH DATABASE '${destino.replace(/'/g, "''")}' AS bk`);
  const contagem = {};
  try {
    for (const t of tabelasDoBackup()) {
      db.exec(String(t.sql).replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?("[^"]+"|\S+)/i, `CREATE TABLE IF NOT EXISTS bk.${q(t.name)}`));
      db.exec(`INSERT INTO bk.${q(t.name)} SELECT * FROM main.${q(t.name)}`);
      contagem[t.name] = db.prepare(`SELECT COUNT(*) n FROM bk.${q(t.name)}`).get().n;
    }
  } finally { db.exec('DETACH DATABASE bk'); if (fk) db.exec('PRAGMA foreign_keys = ON'); }
  return contagem;
}

/** Cópia do dia (se ainda não existir) e limpeza das antigas */
export function copiaDiaria({ forcar = false } = {}) {
  if (estado.rodando) return estado;
  const arquivo = path.join(PASTA, `dados-${hojeBR()}.db.gz`);
  if (!forcar && fs.existsSync(arquivo)) return estado;
  estado.rodando = true;
  const tmp = path.join(PASTA, `.tmp-${process.pid}.db`);
  try {
    const contagem = gerarBanco(tmp);
    fs.writeFileSync(arquivo, zlib.gzipSync(fs.readFileSync(tmp), { level: 9 }));
    estado.ultima = new Date().toISOString(); estado.erro = null; estado.tabelas = Object.keys(contagem).length;
    const antigas = fs.readdirSync(PASTA).filter((f) => /^dados-\d{4}-\d{2}-\d{2}\.db\.gz$/.test(f)).sort().reverse().slice(MANTER);
    for (const f of antigas) fs.rmSync(path.join(PASTA, f), { force: true });
  } catch (e) { estado.erro = e.message; console.error('[backup]', e.message); } finally { fs.rmSync(tmp, { force: true }); estado.rodando = false; }
  return estado;
}

export function listar() {
  fs.mkdirSync(PASTA, { recursive: true });
  const copias = fs.readdirSync(PASTA).filter((f) => /^dados-\d{4}-\d{2}-\d{2}\.db\.gz$/.test(f)).sort().reverse()
    .map((f) => ({ nome: f, data: f.slice(6, 16), tamanho: fs.statSync(path.join(PASTA, f)).size }));
  const pastaMB = (p) => { let t = 0; const andar = (d) => { if (!fs.existsSync(d)) return; for (const x of fs.readdirSync(d, { withFileTypes: true })) { const c = path.join(d, x.name); if (x.isDirectory()) andar(c); else t += fs.statSync(c).size; } }; andar(p); return t; };
  return { copias, estado, documentos: pastaMB(path.join(DATA_DIR, 'documentos')) + pastaMB(path.join(DATA_DIR, 'clientes')), manter: MANTER };
}

/** Caminho de uma cópia (só nomes do padrão, sem sair da pasta) */
export function caminhoCopia(nome) {
  if (!/^dados-\d{4}-\d{2}-\d{2}\.db\.gz$/.test(String(nome))) return null;
  const p = path.join(PASTA, nome);
  return fs.existsSync(p) ? p : null;
}

const LEIA = `BACKUP DO RADAR LICITAÇÕES

dados.db — banco SQLite com os seus dados: usuários, configurações, clientes, documentos (cadastro),
  funil, leads da prospecção, orçamentos, lances, campanhas e importação.
  As tabelas públicas (licitações, itens, cadastro da Receita, preços, índices) não vão no backup:
  o sistema baixa de novo sozinho.
documentos/ — arquivos da pasta de documentos da sua empresa.
clientes/ — arquivos dos documentos dos clientes.

COMO RESTAURAR (com o sistema parado, na pasta de dados do servidor):
  1. Copie as pastas documentos/ e clientes/ para a pasta de dados (DATA_DIR).
  2. Para cada tabela do backup, copie as linhas para o banco do sistema, por exemplo:
       sqlite3 radar.db "ATTACH 'dados.db' AS b; INSERT OR REPLACE INTO main.clientes SELECT * FROM b.clientes;"
     (repita para as tabelas que quiser recuperar).
  Abra dados.db em qualquer programa de SQLite (ex.: DB Browser for SQLite) para consultar.
`;

/** ZIP para baixar: banco dos seus dados (gerado agora) + pastas de documentos */
export async function zipCompleto() {
  const tmp = path.join(PASTA, `.zip-${process.pid}-${Date.now()}.db`);
  try {
    gerarBanco(tmp);
    const zip = new JSZip();
    zip.file('dados.db', fs.readFileSync(tmp));
    zip.file('LEIA-ME.txt', LEIA);
    for (const sub of ['documentos', 'clientes']) {
      const base = path.join(DATA_DIR, sub);
      const andar = (d) => { if (!fs.existsSync(d)) return; for (const x of fs.readdirSync(d, { withFileTypes: true })) { const c = path.join(d, x.name); if (x.isDirectory()) andar(c); else zip.file(path.join(sub, path.relative(base, c)).split(path.sep).join('/'), fs.createReadStream(c)); } };
      andar(base);
    }
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    return { buffer: buf, nome: `backup-radar-${hojeBR()}.zip` };
  } finally { fs.rmSync(tmp, { force: true }); }
}
