// Leitura do edital em PDF: extrai o texto e encontra as informações principais,
// os documentos de habilitação exigidos e, quando houver, as linhas da planilha orçamentária.
// PDFs digitalizados (só imagem) não têm texto: nesse caso o usuário precisa da planilha em Excel.

let pdfjs;
async function carregarPdfjs() {
  pdfjs ??= await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs;
}

const LIMITE_PAGINAS = 400;

/** Texto do PDF reconstruído em linhas (agrupa os trechos pela altura na página) */
export async function extrairLinhas(buffer) {
  const { getDocument } = await carregarPdfjs();
  const doc = await getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const linhas = [];
  const pecas = []; // trechos com posição, para ler tabelas por coluna
  const paginas = Math.min(doc.numPages, LIMITE_PAGINAS);
  for (let n = 1; n <= paginas; n++) {
    const page = await doc.getPage(n);
    const conteudo = await page.getTextContent();
    const porY = new Map();
    for (const it of conteudo.items) {
      if (!it.str?.trim()) continue;
      // largura informada pelo PDF pode incluir o espaço até a próxima coluna: limita pela largura estimada do texto
      const fonte = Math.hypot(it.transform[0], it.transform[1]) || 10;
      const largura = Math.min(it.width || Infinity, it.str.trim().length * fonte * 0.56);
      pecas.push({ pagina: n, x: it.transform[4], x2: it.transform[4] + largura, y: it.transform[5], s: it.str.trim() });
      const y = Math.round(it.transform[5] / 3) * 3; // tolerância de 3 pt
      if (!porY.has(y)) porY.set(y, []);
      porY.get(y).push({ x: it.transform[4], s: it.str });
    }
    [...porY.entries()].sort((a, b) => b[0] - a[0]).forEach(([y, partes]) => {
      linhas.push({ pagina: n, y, texto: partes.sort((a, b) => a.x - b.x).map((p) => p.s.trim()).join(' ').replace(/\s+/g, ' ').trim() });
    });
    page.cleanup();
    if (n % 20 === 0) await new Promise((r) => setImmediate(r)); // não trava o servidor em PDFs grandes
  }
  await doc.destroy();
  return { linhas, pecas, paginas: doc.numPages ?? paginas };
}

const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const numBR = (s) => { const n = Number(String(s).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };

// Documentos de habilitação → tipos da pasta Documentos (lib/documentos.js)
const EXIGENCIAS = [
  ['cnd_federal', /(receita federal|divida ativa da uniao|tributos federais|cnd federal|certidao conjunta)/],
  ['cnd_estadual', /(fazenda estadual|debitos estaduais|regularidade.{0,40}estadual)/],
  ['cnd_municipal', /(fazenda municipal|debitos municipais|regularidade.{0,40}municipal)/],
  ['fgts', /(fgts|crf\b|certificado de regularidade do fgts)/],
  ['cndt', /(debitos trabalhistas|cndt|justica do trabalho)/],
  ['falencia', /(falencia|recuperacao judicial)/],
  ['balanco', /(balanco patrimonial|demonstracoes contabeis)/],
  ['contrato_social', /(contrato social|ato constitutivo|estatuto social)/],
  ['atestado', /(atestado.{0,30}capacidade tecnica|capacidade tecnica.{0,30}atestado)/],
  ['registro_conselho', /(\bcrea\b|\bcau\b|registro.{0,30}conselho)/],
  ['alvara', /(alvara de funcionamento|licenca de funcionamento)/],
  ['sicaf', /\bsicaf\b/],
];

const UNIDADES = 'M2|M²|M3|M³|M|ML|UN|UND|UNID|KG|T|TON|VB|CJ|PC|PÇ|PCT|H|HR|L|KM|MES|MÊS|DIA|SC|GL|JG|PAR|CX|UNIDADE|METRO';
// Linha de planilha: item, (código), (fonte), descrição, unidade, quantidade, preço unitário, (total)
const RE_ITEM = new RegExp(String.raw`^(\d{1,3}(?:\.\d{1,3}){0,4})\s+(?:(\d{3,9}|[A-Z]{2,6}[\- ]?\d{2,6})\s+)?(?:(SINAPI|SICRO\d?|ORSE|SEINFRA|CPOS|SBC|SETOP|EMOP|AGETOP|PR[OÓ]PRIA|COMPOSI[CÇ][AÃ]O|COTA[CÇ][AÃ]O)\s+)?(.+?)\s+(${UNIDADES})\.?\s+([\d.]+(?:,\d{1,4})?)\s+(?:R\$\s*)?([\d.]+,\d{2})(?:\s+(?:R\$\s*)?([\d.]+,\d{2}))?\s*$`, 'i');

/*
 * Planilha pela posição das colunas: o cabeçalho (Item, Código, Descrição, Unid., Quant., Preço…) define onde
 * começa cada coluna; cada trecho vai para a coluna mais próxima e para a linha do número de item mais próximo
 * (assim descrições que quebram em várias linhas dentro da célula ficam juntas).
 */
const COLUNAS = [
  ['item', /^(item|it\.?|n[º°o]\.?)$/], ['codigo', /^(c[oó]d(igo|\.)?|refer[eê]ncia)$/], ['fonte', /^(fonte|banco|base|ref\.?|ref\.? ?fonte)$/],
  ['descricao', /^(descri|discrimina|especifica)/], ['unidade', /^(und\.?|un\.?|unid\.?|unidade)$/], ['quantidade', /^(quant|qtd|qtde)/],
  ['unitario', /(unit|pre[cç]o unit|valor unit|custo unit|p\. ?unit)/], ['total', /^(pre[cç]o total|valor total|total|subtotal)/],
];
// Separa um trecho em palavras, estimando a posição de cada uma pela proporção de caracteres
function palavrasDe(p) {
  const largura = Math.max(p.x2 - p.x, p.s.length * 2);
  const out = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(p.s))) {
    const x = p.x + (largura * m.index) / p.s.length;
    const x2 = p.x + (largura * (m.index + m[0].length)) / p.s.length;
    out.push({ pagina: p.pagina, y: p.y, x, x2, s: m[0] });
  }
  return out;
}

function lerTabelas(pecas) {
  const itens = [];
  const porPagina = new Map();
  for (const p of pecas) for (const w of palavrasDe(p)) {
    if (/^R\$$/.test(w.s)) continue; // "R$" solto vira coluna falsa
    if (!porPagina.has(p.pagina)) porPagina.set(p.pagina, []); porPagina.get(p.pagina).push(w);
  }
  let modelo = null; // cabeçalho da página anterior (tabelas que continuam na próxima página)
  for (const [pagina, ws] of [...porPagina.entries()].sort((a, b) => a[0] - b[0])) {
    // 1) cabeçalho: palavras na altura de "Descrição" (cabeçalhos podem ter 2 linhas)
    let cab = null, topo = Infinity;
    for (const d of ws.filter((w) => COLUNAS[3][1].test(norm(w.s)))) {
      const linha = ws.filter((w) => Math.abs(w.y - d.y) < 14);
      const nomes = [];
      for (const [k, re] of COLUNAS) {
        const w = linha.find((q) => re.test(norm(q.s).replace(/[():]/g, '').trim()) && !nomes.some((n) => n.w === q));
        if (w) nomes.push({ k, w });
      }
      if (nomes.some((n) => n.k === 'quantidade') && nomes.some((n) => n.k === 'unitario' || n.k === 'total')) {
        cab = nomes; topo = Math.min(...linha.map((w) => w.y)) - 1; break;
      }
    }
    const corpo = ws.filter((w) => w.y < (cab ? topo : Infinity));
    if (!cab && !modelo) continue;
    // 2) âncoras: números de item na margem esquerda da tabela
    const reItem = /^\d{1,3}(\.\d{1,3}){0,4}\.?$/;
    const xItem = cab ? (cab.find((n) => n.k === 'item')?.w.x ?? Math.min(...corpo.map((w) => w.x))) : modelo.xItem;
    const ancoras = corpo.filter((w) => reItem.test(w.s) && Math.abs(w.x - xItem) < 25).sort((a, b) => b.y - a.y);
    if (ancoras.length < 2 && !cab) continue;
    if (!ancoras.length) continue;
    const minY = ancoras[ancoras.length - 1].y - 30, maxY = ancoras[0].y + 30;
    const tabela = corpo.filter((w) => w.y >= minY && w.y <= maxY);
    // 3) colunas: faixas de x ocupadas na MAIORIA das linhas (algumas linhas "grudadas" pelo PDF não apagam a divisão)
    const linhaDe = (w) => { let m = 0, d = Infinity; ancoras.forEach((a, i) => { const dd = Math.abs(a.y - w.y); if (dd < d) { d = dd; m = i; } }); return m; };
    let colunas;
    if (cab) {
      const ocup = new Map(); // x → conjunto de linhas que têm texto ali
      for (const w of tabela) { const li = linhaDe(w); for (let x = Math.floor(w.x); x <= Math.ceil(w.x2); x++) { if (!ocup.has(x)) ocup.set(x, new Set()); ocup.get(x).add(li); } }
      const minimo = Math.max(1, Math.ceil(ancoras.length * 0.5));
      const xs = [...ocup.keys()].filter((x) => ocup.get(x).size >= minimo).sort((a, b) => a - b);
      const blocos = [];
      for (const x of xs) { const u = blocos[blocos.length - 1]; if (u && x <= u[1] + 3) u[1] = x; else blocos.push([x, x]); }
      // nomeia cada bloco pelo título do cabeçalho mais próximo (títulos costumam ficar centralizados na célula)
      // texto completo do cabeçalho em cima de cada bloco (cabeçalhos de 2–3 linhas: "VALOR UNIT. (R$)" / "SEM BDI")
      const yCab = Math.max(...cab.map((n) => n.w.y));
      const zona = ws.filter((w) => w.y > ancoras[0].y + 6 && w.y < yCab + 26);
      // cada palavra do cabeçalho vai para o bloco mais próximo (títulos centralizados são mais largos que os números)
      const doBloco = new Map();
      for (const w of zona) {
        const c = (w.x + w.x2) / 2;
        let melhor = -1, dist = Infinity;
        blocos.forEach(([a, b], i) => { const d = c >= a && c <= b ? 0 : Math.min(Math.abs(c - a), Math.abs(c - b)); if (d < dist) { dist = d; melhor = i; } });
        if (melhor >= 0 && dist < 60) { if (!doBloco.has(melhor)) doBloco.set(melhor, []); doBloco.get(melhor).push(w); }
      }
      const rotuloDe = (a, b) => { const i = blocos.findIndex((x) => x[0] === a && x[1] === b); return norm((doBloco.get(i) || []).sort((p, q) => q.y - p.y || p.x - q.x).map((w) => w.s).join(' ')); };
      const porRotulo = (r) => {
        if (!r) return null;
        // do mais específico para o mais genérico (palavras de títulos vizinhos podem se misturar)
        if (/sem bdi|s\/ ?bdi|custo unit/.test(r)) return 'custo';
        if (/com bdi|c\/ ?bdi/.test(r)) return 'unitario';
        if (/quant|qtd|qtde/.test(r)) return 'quantidade';
        if (/\bunid|\bund\b|^un\.?$/.test(r)) return 'unidade';
        if (/descri|discrimina|especifica/.test(r)) return 'descricao';
        if (/\bbdi\b/.test(r) && !/unit/.test(r)) return 'bdi';
        if (/total/.test(r)) return 'total';
        if (/unit|preco|valor/.test(r)) return 'unitario';
        if (/cod/.test(r)) return 'codigo';
        if (/\bref\b|ref\.|fonte|banco/.test(r)) return 'fonte';
        if (/item/.test(r)) return 'item';
        return null;
      };
      colunas = blocos.map(([a, b]) => {
        const doRotulo = porRotulo(rotuloDe(a, b));
        if (doRotulo) return { a, b, k: doRotulo };
        let melhor = null, dist = Infinity;
        for (const n of cab) {
          const cx = (n.w.x + n.w.x2) / 2;
          const d = cx >= a - 4 && cx <= b + 4 ? 0 : Math.min(Math.abs(cx - a), Math.abs(cx - b));
          if (d < dist) { dist = d; melhor = n; }
        }
        return { a, b, k: melhor?.k || 'descricao' };
      });
      modelo = { colunas, xItem };
    } else colunas = modelo.colunas;
    const TEXTO = new Set(['descricao']);
    const colunaDe = (w) => {
      const c = (w.x + w.x2) / 2;
      const dentro = colunas.find((col) => c >= col.a - 1 && c <= col.b + 1);
      if (dentro) return dentro.k;
      // fora das colunas: palavra de texto que "transbordou" pertence à coluna de texto à esquerda
      if (!/^[\d.,R$%()-]+$/.test(w.s)) {
        const esq = colunas.filter((col) => col.b < c && TEXTO.has(col.k)).sort((a, b) => b.b - a.b)[0];
        if (esq) return esq.k;
      }
      let k = null, dist = Infinity;
      for (const col of colunas) { const d = Math.min(Math.abs(c - col.a), Math.abs(c - col.b)); if (d < dist) { dist = d; k = col.k; } }
      return k;
    };
    // 4) cada palavra vai para a linha (âncora) mais próxima na vertical
    const linhas = ancoras.map((a) => ({ y: a.y, item: a.s, campos: {} }));
    for (const w of tabela) {
      if (ancoras.includes(w)) continue;
      let melhor = null, dist = Infinity;
      for (const l of linhas) { const d = Math.abs(l.y - w.y); if (d < dist) { dist = d; melhor = l; } }
      if (!melhor || dist > 30) continue;
      const k = colunaDe(w);
      (melhor.campos[k] ??= []).push(w);
    }
    for (const l of linhas) {
      const junta = (k) => (l.campos[k] || []).sort((a, b) => b.y - a.y || a.x - b.x).map((w) => w.s).join(' ').trim();
      const num = (k) => { const v = (l.campos[k] || []).map((w) => w.s).find((s) => /\d/.test(s)); return v ? numBR(v.replace(/[^\d.,]/g, '')) : null; };
      const quantidade = num('quantidade');
      // unidade: só palavras que são unidades; o resto (descrição que transbordou) volta para a descrição
      const REUN = /^(m|m2|m²|m3|m³|ml|un|und|unid|uni|unidade|kg|g|t|ton|vb|cj|conj|pc|pç|pct|h|hr|l|km|mes|mês|dia|sc|gl|jg|par|cx|metro|kit|cto|pt|ponto|und|un\/mes|m2xmes|vg|lt|rl|br)$/i;
      const palavrasUn = (l.campos.unidade || []);
      const un = palavrasUn.filter((w) => REUN.test(w.s.replace(/\.$/, '')));
      const sobra = palavrasUn.filter((w) => !un.includes(w));
      if (sobra.length) (l.campos.descricao ??= []).push(...sobra);
      const descricao = junta('descricao');
      if (!descricao || !quantidade) continue; // títulos de etapa (sem quantidade) ficam de fora
      const custo = num('custo'), comBdi = num('unitario');
      itens.push({ item: l.item.replace(/\.$/, ''), codigo: junta('codigo'), fonte: junta('fonte').toUpperCase(), descricao,
        unidade: un.map((w) => w.s.replace(/\.$/, '')).join(' ').toUpperCase(), quantidade,
        referencia: comBdi ?? (custo != null && num('bdi') != null ? Math.round(custo * (1 + num('bdi') / 100) * 100) / 100 : null),
        custo: custo ?? null, bdiItem: num('bdi'), total: num('total'), pagina });
    }
  }
  return itens;
}

export function analisar(linhas, pecas = []) {
  const texto = linhas.map((l) => l.texto).join('\n');
  const t = norm(texto);
  const achar = (re) => { const m = texto.match(re); return m ? m : null; };

  const info = {};
  const mod = achar(/\b(preg[aã]o eletr[oô]nico|preg[aã]o presencial|preg[aã]o|concorr[eê]ncia(?: eletr[oô]nica| presencial)?|tomada de pre[cç]os|dispensa(?: eletr[oô]nica)?|convite|leil[aã]o|credenciamento)\b[^\n]{0,30}?n?[º°o.]?\s*(\d{1,5}\s*\/\s*\d{2,4})/i);
  if (mod) { info.modalidade = mod[1].replace(/\s+/g, ' '); info.numero = mod[2].replace(/\s+/g, ''); }
  const objeto = achar(/\bobjeto\b\s*(?:da licita[cç][aã]o|do presente)?\s*[:\-–]?\s*([\s\S]{20,700}?)(?:\n\s*\n|\n\s*\d+(?:\.\d+)*\s+[A-ZÁÉÍÓÚÇ]|\.\s*\n)/i);
  if (objeto) info.objeto = objeto[1].replace(/\s+/g, ' ').trim().replace(/^\d+(\.\d+)*\.?\s*/, '').replace(/^objeto\s*[:\-–]?\s*/i, '').slice(0, 600);
  const orgao = linhas.slice(0, 60).find((l) => /\b(prefeitura|munic[ií]pio de|secretaria|governo do|c[aâ]mara municipal|tribunal|universidade|instituto|cons[oó]rcio|funda[cç][aã]o|minist[eé]rio|companhia|servi[cç]o aut[oô]nomo)\b/i.test(l.texto));
  if (orgao) info.orgao = orgao.texto.slice(0, 200);
  const sessao = achar(/(sess[aã]o p[uú]blica|abertura das propostas|abertura da sess[aã]o|in[ií]cio da disputa|data da disputa|data de abertura)[^\n]{0,120}?(\d{2}\/\d{2}\/\d{4})(?:[^\d\n]{0,20}(\d{1,2}\s*[h:]\s*\d{2}))?/i);
  if (sessao) info.sessao = `${sessao[2]}${sessao[3] ? ` às ${sessao[3].replace(/\s/g, '').replace('h', ':')}` : ''}`;
  const valor = achar(/valor\s+(?:total\s+|global\s+)?(?:estimado|m[aá]ximo|de refer[eê]ncia|or[cç]ado)[^\n]{0,80}?R\$\s*([\d.]+,\d{2})/i);
  if (valor) info.valorEstimado = numBR(valor[1]);
  if (/maior desconto/.test(t)) info.criterio = 'Maior desconto';
  else if (/menor pre[cç]o global|menor preco global/.test(t)) info.criterio = 'Menor preço global';
  else if (/menor pre[cç]o por (item|lote)|menor preco por (item|lote)/.test(t)) info.criterio = `Menor preço por ${/menor preco por lote/.test(t) ? 'lote' : 'item'}`;
  else if (/menor pre[cç]o|menor preco/.test(t)) info.criterio = 'Menor preço';
  if (/modo de disputa\s*:?\s*aberto e fechado|aberto e fechado/.test(t)) info.modoDisputa = 'Aberto e fechado';
  else if (/modo de disputa\s*:?\s*aberto|modo aberto/.test(t)) info.modoDisputa = 'Aberto';
  else if (/modo de disputa\s*:?\s*fechado/.test(t)) info.modoDisputa = 'Fechado';
  if (/exclusiv[ao]s? (para|a) (me|microempresas?)/.test(t)) info.exclusivoMeEpp = true;
  const garantia = achar(/garantia (?:de proposta|contratual)[^\n]{0,80}?(\d{1,2}(?:,\d+)?)\s*%/i);
  if (garantia) info.garantia = `${garantia[1]}%`;
  const capital = achar(/(capital social|patrim[oô]nio l[ií]quido) m[ií]nimo[^\n]{0,80}?(\d{1,2}(?:,\d+)?)\s*%/i);
  if (capital) info.capitalMinimo = `${capital[2]}% (${capital[1].toLowerCase()})`;
  const bdi = achar(/\bBDI\b[^\n]{0,40}?(\d{1,2},\d{1,2})\s*%/i);
  if (bdi) info.bdiEdital = numBR(bdi[1]);

  // Documentos exigidos (com o trecho onde aparecem)
  const exigencias = [];
  for (const [tipo, re] of EXIGENCIAS) {
    const l = linhas.find((x) => re.test(norm(x.texto)));
    if (l) exigencias.push({ tipo, pagina: l.pagina, trecho: l.texto.slice(0, 220) });
  }

  // Linhas da planilha orçamentária: primeiro pela posição das colunas; se não achar, linha a linha
  const porTabela = pecas.length ? lerTabelas(pecas) : [];
  const itens = [];
  for (const l of linhas) {
    const m = l.texto.match(RE_ITEM);
    if (!m) continue;
    const quantidade = numBR(m[6]);
    const unit = numBR(m[7]);
    if (!quantidade || unit == null) continue;
    itens.push({ item: m[1], codigo: m[2] || '', fonte: (m[3] || '').toUpperCase(), descricao: m[4].trim(), unidade: m[5].toUpperCase(),
      quantidade, referencia: unit, total: m[8] ? numBR(m[8]) : null, pagina: l.pagina });
  }
  return { info, exigencias, itens: porTabela.length >= itens.length ? porTabela : itens, caracteres: texto.length };
}

export async function lerEdital(buffer) {
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('Envie o edital em PDF');
  const { linhas, pecas, paginas } = await extrairLinhas(buffer);
  const r = analisar(linhas, pecas);
  r.paginas = paginas;
  if (r.caracteres < 200) r.aviso = 'Este PDF parece ser digitalizado (imagem) e não tem texto para ler. Use a planilha em Excel/CSV do edital.';
  return r;
}
