// Leitor de planilha orçamentária em tabela (Excel .xlsx e tabelas do Word .docx).
// Cada aba/tabela é avaliada: acha a linha de cabeçalho pelas colunas típicas de orçamento de obra
// (item, código, descrição, unidade, quantidade, custo sem BDI, preço com BDI, total), lê os itens e devolve
// uma lista por aba — quem escolhe a melhor é o pacote (pela soma × valor estimado).
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  let s = String(v ?? '').replace(/[R$\s%]/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // 1.234.567 sem centavos
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

/** Classifica o texto de um cabeçalho de coluna */
function campoDe(rotulo) {
  const t = norm(rotulo);
  if (!t || t.length > 60) return null;
  const bdi = /(c\/|com|c\.) ?bdi|bdi incl|incluso bdi/.test(t), semBdi = /(s\/|sem|s\.) ?bdi/.test(t);
  if (/total/.test(t) && !/sub ?total/.test(t)) return bdi || !semBdi ? 'total' : 'totalSemBdi';
  if (/quant|qtd|qde|quantidade/.test(t)) return 'quantidade';
  if (/^unid|^und|^un\.?$|^u\.?$|unidade/.test(t)) return 'unidade';
  if (/descri|discrimina|especifica|servi[cç]os?$|^objeto/.test(t)) return 'descricao';
  if (/unit|pre[cç]o|valor|custo/.test(t)) {
    if (bdi) return 'referencia';
    if (semBdi || /custo/.test(t)) return 'custo';
    return 'unitario'; // sem indicação: decide-se depois (se houver coluna c/ BDI, este é o custo)
  }
  if (/^bdi/.test(t)) return 'bdi';
  if (/c[oó]d/.test(t)) return 'codigo';
  if (/fonte|banco|base|refer[eê]ncia|^ref\.?$|tabela/.test(t)) return 'fonte';
  if (/^item$|^it\.?$|^n[º°o]\.?$|^ord|^seq/.test(t)) return 'item';
  return null;
}

/** Itens de uma tabela (linhas de células). Devolve [] se não parecer planilha orçamentária. */
export function itensDeTabela(linhas) {
  // cabeçalho: entre as 40 primeiras linhas, a que tem mais campos DIFERENTES reconhecidos (células mescladas repetem texto)
  let idx = -1, mapa = null, melhor = 0;
  linhas.slice(0, 40).forEach((l, i) => {
    const m = {};
    l.forEach((c, k) => { const campo = campoDe(c); if (campo && m[campo] == null) m[campo] = k; });
    const distintos = Object.keys(m).length;
    const essenciais = ['descricao', 'quantidade'].every((c) => m[c] != null) && (m.referencia != null || m.unitario != null || m.custo != null || m.total != null);
    if (essenciais && distintos > melhor) { melhor = distintos; idx = i; mapa = m; }
  });
  if (!mapa) return [];
  // cabeçalho em duas linhas ("Valor unitário" em cima, "s/ BDI | c/ BDI" embaixo)
  const sub = linhas[idx + 1] || [];
  sub.forEach((c, k) => { const campo = campoDe(c); if (campo && mapa[campo] == null && !Object.values(mapa).includes(k)) mapa[campo] = k; });
  if (mapa.unitario != null) {
    if (mapa.referencia == null) mapa.referencia = mapa.unitario; else if (mapa.custo == null) mapa.custo = mapa.unitario;
  }
  const v = (l, c) => (mapa[c] == null ? '' : l[mapa[c]]);
  const itens = [];
  for (const l of linhas.slice(idx + 1)) {
    const descricao = String(v(l, 'descricao') ?? '').replace(/\s+/g, ' ').trim();
    const quantidade = num(v(l, 'quantidade'));
    if (!descricao || !(quantidade > 0) || descricao.length < 3) continue;
    const item = String(v(l, 'item') ?? '').trim();
    const total = num(v(l, 'total')) || null;
    let referencia = num(v(l, 'referencia')) || null;
    const custo = num(v(l, 'custo')) || null;
    if (!referencia && total) referencia = Math.round((total / quantidade) * 100) / 100;
    if (!referencia && !custo) continue; // linha de título de etapa ou de texto
    itens.push({
      numero: item || undefined, codigo: String(v(l, 'codigo') ?? '').trim(), fonte: String(v(l, 'fonte') ?? '').trim(),
      descricao, unidade: String(v(l, 'unidade') ?? '').trim().slice(0, 12), quantidade, referencia, custo, total,
    });
  }
  return itens;
}

const valorCelula = (val) => {
  if (val == null) return '';
  if (typeof val === 'object') {
    if (val instanceof Date) return '';
    if (val.richText) return val.richText.map((r) => r.text).join('');
    if ('result' in val) return val.result ?? '';
    if (val.text) return val.text;
    if (val.error) return '';
  }
  return val;
};

/** Todas as abas de um .xlsx como tabelas */
export async function tabelasXlsx(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return wb.worksheets.map((ws) => {
    const linhas = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = [];
      row.eachCell({ includeEmpty: true }, (c, col) => { vals[col - 1] = valorCelula(c.value); });
      linhas.push(Array.from(vals, (x) => (x == null ? '' : x)));
    });
    return { nome: ws.name, linhas: linhas.slice(0, 6000) };
  });
}

/** Tabelas de um .docx (Word): todas juntas, na ordem do documento */
export async function tabelasDocx(buf) {
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) return [];
  const texto = (s) => s.replace(/<w:tab\/>/g, ' ').replace(/<w:br\/>/g, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim();
  const linhas = [];
  for (const tr of xml.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []) {
    linhas.push((tr.match(/<w:tc>[\s\S]*?<\/w:tc>|<w:tc [\s\S]*?<\/w:tc>/g) || []).map((tc) => texto((tc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map(texto).join(' '))));
  }
  return linhas.length ? [{ nome: 'tabelas', linhas }] : [];
}

/** Tipo real de um arquivo compactado no formato Office (vem sem extensão do PNCP às vezes) */
export async function tipoOffice(buf) {
  try {
    const zip = await JSZip.loadAsync(buf);
    if (zip.file('word/document.xml')) return 'docx';
    if (zip.file('xl/workbook.xml')) return 'xlsx';
  } catch { /* não é zip válido */ }
  return null;
}
