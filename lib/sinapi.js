// Base SINAPI (Caixa): importação do arquivo oficial e consulta de custos por código.
// Aceita o formato antigo (um arquivo por UF, com coluna de preço) e o formato novo
// (abas ISD/ICD/CSD/CCD com uma coluna de preço por UF).
import ExcelJS from 'exceljs';
import { db, transacao } from './db.js';
import { UFS } from './pncp.js';

db.exec(`
CREATE TABLE IF NOT EXISTS sinapi (
  uf TEXT NOT NULL,
  referencia TEXT NOT NULL,      -- AAAA-MM
  regime TEXT NOT NULL,          -- desonerado | nao_desonerado
  tipo TEXT NOT NULL,            -- insumo | composicao
  codigo TEXT NOT NULL,
  descricao TEXT,
  unidade TEXT,
  preco REAL,
  PRIMARY KEY (uf, referencia, regime, tipo, codigo)
);
CREATE INDEX IF NOT EXISTS idx_sinapi_codigo ON sinapi(codigo);
`);

const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export const codigoNorm = (c) => String(c ?? '').trim().replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
const numero = (v) => {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'result' in v) return numero(v.result);
  const s = String(v ?? '').replace(/[R$\s]/g, '');
  if (!s) return null;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? n : null;
};
const texto = (v) => {
  if (v == null) return '';
  if (typeof v === 'object') { if (v.richText) return v.richText.map((r) => r.text).join(''); if ('result' in v) return String(v.result ?? ''); if (v.text) return v.text; }
  return String(v);
};

function regimeDaAba(nome, padrao) {
  const n = norm(nome);
  if (/^(icd|ccd)\b/.test(n) || /com desonera/.test(n)) return 'desonerado';
  if (/^(isd|csd)\b/.test(n) || /sem desonera|nao desonera/.test(n)) return 'nao_desonerado';
  if (/^(ise|cse)\b/.test(n)) return null; // "sem encargos": ignorado
  return padrao;
}
function tipoDaAba(nome, cabecalho) {
  const n = norm(nome);
  if (/^(c[sc]d)\b|composi|analitico|sintetico/.test(n) || cabecalho.some((c) => /composi/.test(norm(c)))) return 'composicao';
  return 'insumo';
}

/**
 * Lê o arquivo SINAPI e grava na base.
 * @param {Buffer} buffer  arquivo .xlsx
 * @param {{uf:string, referencia:string, regime:string}} opcoes  regime vale quando a aba não diz
 */
export async function importar(buffer, nome, { uf, referencia, regime }) {
  if (!UFS.includes(uf)) throw new Error('Escolha a UF');
  if (!/^\d{4}-\d{2}$/.test(referencia)) throw new Error('Informe o mês de referência (AAAA-MM)');
  if (!['desonerado', 'nao_desonerado'].includes(regime)) throw new Error('Escolha o regime (com ou sem desoneração)');
  if (buffer.subarray(0, 2).toString('latin1') !== 'PK') throw new Error('Envie o arquivo .xlsx da SINAPI (se veio em .zip, descompacte antes)');
  const padraoRegime = /nao.?desonerado|sem.?desonera/i.test(nome) ? 'nao_desonerado' : /desonerado/i.test(nome) ? 'desonerado' : regime;

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const registros = [];
  const resumo = [];
  for (const ws of wb.worksheets) {
    const reg = regimeDaAba(ws.name, padraoRegime);
    if (!reg) continue;
    // Cabeçalho: entre as 15 primeiras linhas, a que tem "código" e "descrição"
    let cab = null, linhaCab = 0;
    for (let r = 1; r <= Math.min(15, ws.rowCount) && !cab; r++) {
      const vals = ws.getRow(r).values.slice(1).map(texto);
      if (vals.some((c) => /codigo/.test(norm(c))) && vals.some((c) => /descri/.test(norm(c)))) { cab = vals; linhaCab = r; }
    }
    if (!cab) continue;
    // Procura por ordem de prioridade (ex.: "descrição da composição" antes de "descrição da classe")
    const idx = (...res) => { for (const re of res) { const i = cab.findIndex((c) => re.test(norm(c))); if (i >= 0) return i; } return -1; };
    const iCod = idx(/codigo da composicao|codigo do insumo/, /^codigo$/, /codigo(?!.*classe)/);
    const iDesc = idx(/descricao da composicao|descricao do insumo/, /^descricao$/, /descri(?!.*classe)/);
    const iUn = idx(/^unid|unidade/);
    // Preço: coluna da UF (formato novo) ou coluna de preço/custo (formato antigo), nunca "origem de preço"
    let iPreco = cab.findIndex((c) => String(c).trim().toUpperCase() === uf);
    if (iPreco < 0) iPreco = idx(/preco mediano/, /custo total/, /preco unit|custo unit/, /^(?!.*origem).*(preco|custo|valor)/);
    if (iCod < 0 || iDesc < 0 || iPreco < 0) continue;
    const tipo = tipoDaAba(ws.name, cab);
    let n = 0;
    for (let r = linhaCab + 1; r <= ws.rowCount; r++) {
      const v = ws.getRow(r).values.slice(1);
      const codigo = codigoNorm(texto(v[iCod]));
      const preco = numero(v[iPreco]);
      if (!/^\d{2,9}$/.test(codigo) || preco == null) continue;
      registros.push([uf, referencia, reg, tipo, codigo, texto(v[iDesc]).trim().slice(0, 500), iUn >= 0 ? texto(v[iUn]).trim().slice(0, 20) : '', Math.round(preco * 100) / 100]);
      n++;
    }
    if (n) resumo.push({ aba: ws.name, tipo, regime: reg, itens: n });
  }
  if (!registros.length) throw new Error('Não encontrei códigos e preços SINAPI nesse arquivo. Confira se é o relatório de insumos ou de composições.');
  const ins = db.prepare('INSERT OR REPLACE INTO sinapi (uf, referencia, regime, tipo, codigo, descricao, unidade, preco) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  transacao(() => { for (const r of registros) ins.run(...r); });
  return { importados: registros.length, abas: resumo };
}

export function bases() {
  return db.prepare(`SELECT uf, referencia, regime, SUM(tipo = 'insumo') insumos, SUM(tipo = 'composicao') composicoes
    FROM sinapi GROUP BY uf, referencia, regime ORDER BY referencia DESC, uf, regime`).all();
}

export function removerBase({ uf, referencia, regime }) {
  return db.prepare('DELETE FROM sinapi WHERE uf = ? AND referencia = ? AND regime = ?').run(uf, referencia, regime).changes;
}

/** Custos por código numa base (composição tem prioridade sobre insumo com o mesmo código) */
export function precosPorCodigo(codigos, { uf, referencia, regime }) {
  const lista = [...new Set(codigos.map(codigoNorm).filter((c) => /^\d{2,9}$/.test(c)))];
  if (!lista.length) return new Map();
  const rows = db.prepare(`SELECT codigo, tipo, descricao, unidade, preco FROM sinapi
    WHERE uf = ? AND referencia = ? AND regime = ? AND codigo IN (SELECT value FROM json_each(?))`).all(uf, referencia, regime, JSON.stringify(lista));
  const m = new Map();
  for (const r of rows) if (!m.has(r.codigo) || r.tipo === 'composicao') m.set(r.codigo, r);
  return m;
}

export function pesquisar(q, { uf, referencia, regime }, limite = 30) {
  const termo = String(q || '').trim();
  if (!termo) return [];
  if (/^\d+$/.test(termo)) {
    return db.prepare('SELECT codigo, tipo, descricao, unidade, preco FROM sinapi WHERE uf = ? AND referencia = ? AND regime = ? AND codigo LIKE ? ORDER BY length(codigo) LIMIT ?')
      .all(uf, referencia, regime, `${codigoNorm(termo)}%`, limite);
  }
  const palavras = norm(termo).split(/\s+/).filter(Boolean).slice(0, 6);
  // descrição normalizada em JS (a base tem poucos milhares de linhas por UF/mês)
  const todas = db.prepare('SELECT codigo, tipo, descricao, unidade, preco FROM sinapi WHERE uf = ? AND referencia = ? AND regime = ?').all(uf, referencia, regime);
  return todas.filter((r) => { const d = norm(r.descricao); return palavras.every((w) => d.includes(w)); }).slice(0, limite);
}
