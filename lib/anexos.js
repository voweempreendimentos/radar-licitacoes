// Leitura dos anexos de orçamento do edital: planilha de BDI, composições de custo unitário e cronograma
// físico-financeiro. Usa as linhas/peças extraídas do PDF por lib/edital.js.

const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const numBR = (s) => { const n = Number(String(s).replace(/[R$\s%]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };

/* ---------------- BDI ---------------- */
export function lerBdi(linhas) {
  const texto = linhas.map((l) => l.texto).join('\n');
  const t = norm(texto);
  if (!/\bbdi\b/.test(t)) return null;
  const pct = (re) => {
    const l = linhas.find((x) => re.test(norm(x.texto)));
    if (!l) return null;
    const m = l.texto.match(/(\d{1,2},\d{1,4})\s*%/);
    return m ? numBR(m[1]) : null;
  };
  const r = {
    ac: pct(/administra[cç][aã]o central|\(ac\)/),
    sg: pct(/seguro.{0,5}garantia|\(s ?\+ ?g\)/),
    s: pct(/^\(?s\)?\s+seguro|\(s\)\s/),
    g: pct(/^\(?g\)?\s+garantia|\(g\)\s/),
    r: pct(/\(r\)|\brisco/),
    df: pct(/despesas? financeiras?|\(df\)/),
    l: pct(/\(l\)|\blucro/),
    pis: pct(/\bpis\b/),
    cofins: pct(/\bcofins\b/),
    iss: pct(/\biss\b/),
    cprb: pct(/\bcprb\b|desonera/),
  };
  // BDI adotado: "BDI ADOTADO 23,41%" (o número pode vir na linha de baixo)
  let adotado = null;
  const i = linhas.findIndex((x) => /bdi\s*(adotado|final|calculado)|taxa de bdi|bdi\s*=\s*\d/.test(norm(x.texto)));
  if (i >= 0) {
    for (const l of linhas.slice(i, i + 3)) { const m = l.texto.match(/(\d{1,2},\d{1,4})\s*%/); if (m) { adotado = numBR(m[1]); break; } }
  }
  const achados = Object.values(r).filter((v) => v != null).length;
  if (achados < 4 && adotado == null) return null;
  return {
    ac: r.ac ?? 0, s: r.sg ?? r.s ?? 0, g: r.sg != null ? 0 : (r.g ?? 0), r: r.r ?? 0, df: r.df ?? 0, l: r.l ?? 0,
    pis: r.pis ?? 0, cofins: r.cofins ?? 0, iss: r.iss ?? 0, cprb: r.cprb ?? 0, adotado,
  };
}

/* ---------------- Composições de custo unitário ---------------- */
// fontes de preço, com sufixo opcional -I (insumo), -C (composição), -M
const FONTES = '(?:(?:SINAPI|SICRO\\d?|ORSE|SEINFRA|SBC|CPOS|EMOP|AGESUL|SETOP|AGETOP|IOPES|CAEMA|SUDECAP|DER|DNIT|SIURB|FDE|COMPOSI[ÇC][AÃ]O|COMP\\.?|COTA[ÇC][AÃ]O|INSUMO|PR[ÓO]PRI[AO])(?:-[ICM])?|[A-Z]{3,8}-[ICM])';
const UNID = '(?:UNI|UNID\\.?|UN|UND|M|M2|M²|M3|M³|ML|KG|G|T|H|HR|L|KM|VB|CJ|PC|PÇ|PCT|M[ÊE]S|DIA|SC|GL|JG|PAR|CX|KIT|CHP|CHI|TXKM|M3XKM)';
// linha de insumo: FONTE CÓDIGO [descrição] UNID COEF R$ PREÇO R$ TOTAL
const RE_INSUMO = new RegExp(`^${FONTES}\\s+(\\S+)\\s+(.*?)\\s*\\b${UNID}\\.?\\s+([\\d.]*\\d(?:,\\d+)?)\\s+(?:R\\$\\s*)?([\\d.]+,\\d{2,4})\\s+(?:R\\$\\s*)?([\\d.]+,\\d{2})\\s*$`, 'i');
const RE_INSUMO_FONTE = new RegExp(`^(${FONTES})\\s`, 'i');
const RE_UN_CAPTURA = new RegExp(`\\b(${UNID})\\.?\\s+[\\d.]*\\d(?:,\\d+)?\\s+(?:R\\$\\s*)?[\\d.]+,\\d{2,4}\\s+(?:R\\$\\s*)?[\\d.]+,\\d{2}\\s*$`, 'i');
// linha de cabeçalho da composição: COMPOSIÇÃO n [descrição] UNID R$ TOTAL (sem coeficiente)
const RE_COMP = new RegExp(`^(?:COMPOSI[ÇC][AÃ]O|COMP\\.?|CPU)\\s+(\\S+)\\s+(.*?)\\s*\\b(${UNID})\\.?\\s+(?:R\\$\\s*)?([\\d.]+,\\d{2})\\s*$`, 'i');

export function lerComposicoes(linhas) {
  const marcadas = linhas.map((l) => {
    const tx = l.texto.trim();
    const c = tx.match(RE_COMP);
    if (c) return { ...l, tipo: 'comp', codigo: c[1], desc: c[2].trim(), unidade: c[3].toUpperCase(), total: numBR(c[4]) };
    const m = tx.match(RE_INSUMO);
    if (m) {
      const fonte = tx.match(RE_INSUMO_FONTE)[1].toUpperCase();
      const un = tx.match(RE_UN_CAPTURA)[1].toUpperCase();
      return { ...l, tipo: 'ins', fonte, codigo: m[1], desc: m[2].trim(), unidade: un, coef: numBR(m[3]), preco: numBR(m[4]), total: numBR(m[5]) };
    }
    if (/^(fonte|c[oó]digo|pre[cç]o|bdi\b|descri)/i.test(tx) || /^(bdi\s+bdi|p[aá]gina|\d+\s*\/\s*\d+)$/i.test(tx)) return { ...l, tipo: 'cab' };
    return { ...l, tipo: 'texto' };
  });
  // linhas de texto soltas (descrição que quebrou) vão para a linha de dados mais próxima na mesma página
  const dados = marcadas.filter((l) => l.tipo === 'comp' || l.tipo === 'ins');
  if (!dados.some((l) => l.tipo === 'comp')) return [];
  for (const l of marcadas.filter((x) => x.tipo === 'texto')) {
    let melhor = null, dist = Infinity;
    for (const d of dados) if (d.pagina === l.pagina) { const dd = Math.abs(d.y - l.y); if (dd < dist) { dist = dd; melhor = d; } }
    if (melhor && dist <= 16) (melhor.extra ??= []).push(l);
  }
  const descricao = (d) => [...(d.extra || []).filter((e) => e.y > d.y), { y: d.y, texto: d.desc }, ...(d.extra || []).filter((e) => e.y <= d.y)]
    .sort((a, b) => b.y - a.y).map((e) => e.texto).join(' ').replace(/\s+/g, ' ').trim();
  const comps = [];
  for (const d of dados) {
    if (d.tipo === 'comp') comps.push({ codigo: d.codigo, descricao: descricao(d), unidade: d.unidade, total: d.total, insumos: [] });
    else if (comps.length) comps[comps.length - 1].insumos.push({ fonte: d.fonte, codigo: d.codigo, descricao: descricao(d), unidade: d.unidade, coef: d.coef, preco: d.preco, total: d.total });
  }
  for (const c of comps) {
    const soma = c.insumos.reduce((s, i) => s + (i.total || 0), 0);
    c.somaInsumos = Math.round(soma * 100) / 100;
    c.confere = Math.abs(soma - c.total) < 0.06;
  }
  return comps.filter((c) => c.insumos.length);
}

/* ---------------- Cronograma físico-financeiro ---------------- */
export function lerCronograma(linhas, pecas) {
  if (!linhas.some((l) => /cronograma/i.test(l.texto))) return null;
  const porPag = new Map();
  for (const p of pecas) { if (!porPag.has(p.pagina)) porPag.set(p.pagina, []); porPag.get(p.pagina).push(p); }
  const etapas = [];
  let nMeses = 0;
  for (const [, ps] of porPag) {
    const pcts = ps.filter((p) => /^\d{1,3}(,\d+)?\s*%$/.test(p.s.trim()));
    if (pcts.length < 3) continue;
    // colunas de mês: agrupa as posições x dos percentuais (a mais à direita, só com 100%, é o total executado)
    const xs = [...new Set(pcts.map((p) => Math.round(p.x / 8) * 8))].sort((a, b) => a - b);
    const grupos = [];
    for (const x of xs) { const g = grupos[grupos.length - 1]; if (g && x - g[g.length - 1] <= 16) g.push(x); else grupos.push([x]); }
    let colunas = grupos.map((g) => g.reduce((s, v) => s + v, 0) / g.length);
    const naColuna = (x) => { let k = 0, d = Infinity; colunas.forEach((c, i) => { const dd = Math.abs(c - x); if (dd < d) { d = dd; k = i; } }); return k; };
    const ultimaSo100 = pcts.filter((p) => naColuna(p.x) === colunas.length - 1).every((p) => numBR(p.s) === 100);
    if (ultimaSo100 && colunas.length > 1) colunas = colunas.slice(0, -1);
    nMeses = Math.max(nMeses, colunas.length);
    // linhas: número da etapa na margem esquerda
    const xMin = Math.min(...ps.filter((p) => /^\d{1,2}$/.test(p.s.trim())).map((p) => p.x));
    const ancoras = ps.filter((p) => /^\d{1,2}$/.test(p.s.trim()) && Math.abs(p.x - xMin) < 12).sort((a, b) => b.y - a.y);
    for (const a of ancoras) {
      const mesmaLinha = ps.filter((p) => Math.abs(p.y - a.y) < 4 && p !== a);
      const nome = mesmaLinha.filter((p) => /[A-Za-zÀ-ú]{3,}/.test(p.s) && !/^r\$$/i.test(p.s.trim())).sort((x, y) => x.x - y.x)[0];
      if (!nome) continue;
      const meses = Array(colunas.length).fill(0);
      for (const p of mesmaLinha.filter((q) => /^\d{1,3}(,\d+)?\s*%$/.test(q.s.trim()))) {
        if (colunas.length && Math.abs(p.x - colunas[naColuna(p.x)]) < 30 && p.x <= colunas[colunas.length - 1] + 30) meses[naColuna(p.x)] = numBR(p.s);
      }
      const valores = mesmaLinha.filter((q) => /^[\d.]+,\d{2}$/.test(q.s.trim())).sort((x, y) => x.x - y.x);
      etapas.push({ item: a.s.trim(), descricao: nome.s.trim(), valor: valores.length ? numBR(valores[0].s) : null, meses });
    }
  }
  if (!etapas.length) return null;
  for (const e of etapas) { const s = e.meses.reduce((t, v) => t + v, 0); e.somaPct = Math.round(s * 100) / 100; }
  return { meses: nMeses, etapas };
}
