// Lê tudo o que vier do edital (PDF, ZIP com anexos, planilha Excel/CSV) e monta o orçamento sozinho:
// informações e exigências do edital + itens da melhor fonte (planilha > tabela do PDF).
import JSZip from 'jszip';
import { lerEdital } from './edital.js';
import { lerPlanilha } from './orcamento.js';

const MAX_ARQUIVOS = 25;
const MAX_TAMANHO = 60 * 1024 * 1024;

const tipoDe = (nome, buf) => {
  const n = nome.toLowerCase();
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-' || n.endsWith('.pdf')) return 'pdf';
  if (n.endsWith('.zip') || (buf.subarray(0, 2).toString('latin1') === 'PK' && !/\.(xlsx|docx|odt|ods)$/.test(n))) return 'zip';
  if (n.endsWith('.xlsx') || n.endsWith('.csv')) return 'planilha';
  if (/\.(rar|7z)$/.test(n)) return 'compactado-nao-suportado';
  if (n.endsWith('.xls')) return 'xls';
  return 'outro';
};

const numBR = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[R$\s]/g, '');
  if (!s) return 0;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? n : 0;
};

/** Itens de uma planilha usando as colunas reconhecidas automaticamente */
function itensDaPlanilha(p) {
  const m = p.sugestao;
  if (m.descricao == null || m.quantidade == null) return [];
  const ler = (l, i) => (i == null ? '' : l[i]);
  return p.linhas.map((l) => ({
    codigo: String(ler(l, m.codigo) ?? '').trim(), fonte: String(ler(l, m.fonte) ?? '').trim(),
    descricao: String(ler(l, m.descricao) ?? '').trim(), unidade: String(ler(l, m.unidade) ?? '').trim(),
    quantidade: numBR(ler(l, m.quantidade)), referencia: m.referencia == null ? null : numBR(ler(l, m.referencia)) || null,
  })).filter((i) => i.descricao && i.quantidade > 0);
}

async function expandir(nome, buf, saida, nivel = 0) {
  const tipo = tipoDe(nome, buf);
  if (tipo !== 'zip') { saida.push({ nome, buf, tipo }); return; }
  if (nivel > 1) return;
  const zip = await JSZip.loadAsync(buf);
  for (const f of Object.values(zip.files)) {
    if (f.dir || /(^|\/)(__MACOSX|\.)/.test(f.name)) continue;
    if (saida.length >= MAX_ARQUIVOS) break;
    const conteudo = await f.async('nodebuffer');
    if (conteudo.length > MAX_TAMANHO) { saida.push({ nome: f.name, tipo: 'grande' }); continue; }
    await expandir(f.name, conteudo, saida, nivel + 1);
  }
}

/**
 * Processa um arquivo enviado (PDF, ZIP, XLSX ou CSV).
 * Devolve: arquivos lidos, informações do edital, exigências e a melhor lista de itens encontrada.
 */
export async function lerPacote(nome, buf) {
  if (buf.length > MAX_TAMANHO) throw new Error('Arquivo maior que 60 MB');
  const arquivos = [];
  await expandir(nome, buf, arquivos);
  const relatorio = [];
  const fontes = []; // { origem, itens, peso }
  let melhorInfo = { info: {}, campos: 0, arquivo: null, paginas: null };
  const exigencias = new Map();
  for (const a of arquivos) {
    try {
      if (a.tipo === 'pdf') {
        const r = await lerEdital(a.buf);
        const campos = Object.keys(r.info).length;
        // as informações vêm do PDF que mais "parece" o edital (mais campos encontrados; nome com "edital" desempata)
        const nota = campos + (/edital/i.test(a.nome) ? 0.5 : 0);
        if (nota > melhorInfo.campos) melhorInfo = { info: r.info, campos: nota, arquivo: a.nome, paginas: r.paginas };
        for (const e of r.exigencias) if (!exigencias.has(e.tipo)) exigencias.set(e.tipo, e);
        if (r.itens.length) fontes.push({ origem: a.nome, itens: r.itens.map(({ item, pagina, total, ...i }) => i), peso: 1 });
        relatorio.push({ arquivo: a.nome, tipo: 'PDF', resultado: r.aviso ? 'sem texto (digitalizado)' : `${r.paginas} pág. · ${r.itens.length} itens · ${campos} informações` });
      } else if (a.tipo === 'planilha') {
        const p = await lerPlanilha(a.buf, a.nome);
        const itens = itensDaPlanilha(p);
        if (itens.length) fontes.push({ origem: a.nome, itens, peso: 1.5 }); // planilha é mais confiável que tabela de PDF
        relatorio.push({ arquivo: a.nome, tipo: 'Planilha', resultado: `${itens.length} itens` });
      } else if (a.tipo === 'xls') relatorio.push({ arquivo: a.nome, tipo: 'Excel antigo', resultado: 'não lido: salve como .xlsx' });
      else if (a.tipo === 'compactado-nao-suportado') relatorio.push({ arquivo: a.nome, tipo: 'Compactado', resultado: 'não lido: envie em .zip' });
      else if (a.tipo === 'grande') relatorio.push({ arquivo: a.nome, tipo: '—', resultado: 'ignorado: maior que 60 MB' });
      else relatorio.push({ arquivo: a.nome, tipo: '—', resultado: 'ignorado' });
    } catch (e) {
      relatorio.push({ arquivo: a.nome, tipo: a.tipo, resultado: `erro: ${e.message}` });
    }
    await new Promise((r) => setImmediate(r));
  }
  // Melhor fonte de itens: a que soma o valor estimado do edital (quando informado); depois, mais itens com preço
  // (planilhas valem mais que tabelas lidas de PDF)
  const estimado = melhorInfo.info.valorEstimado;
  const soma = (f) => f.itens.reduce((t, i) => t + (Number(i.referencia) || 0) * (Number(i.quantidade) || 0), 0);
  const nota = (f) => {
    let n = f.itens.filter((i) => i.referencia > 0).length * f.peso + f.itens.length * 0.1;
    if (estimado) { const desvio = Math.abs(soma(f) - estimado) / estimado; if (desvio < 0.01) n += 10000; else if (desvio < 0.05) n += 1000; }
    return n;
  };
  for (const f of fontes) f.total = Math.round(soma(f) * 100) / 100;
  const melhor = fontes.sort((a, b) => nota(b) - nota(a))[0] || null;
  return {
    arquivos: relatorio,
    edital: { info: melhorInfo.info, exigencias: [...exigencias.values()], arquivo: melhorInfo.arquivo, paginas: melhorInfo.paginas },
    itens: melhor ? melhor.itens.map((i) => ({ ...i, custo: 0, tipo: 'servico' })) : [],
    origemItens: melhor?.origem || null,
    totalItens: melhor?.total ?? null,
    confereComEstimado: estimado && melhor ? Math.abs(melhor.total - estimado) / estimado < 0.01 : null,
    outrasFontes: fontes.filter((f) => f !== melhor).map((f) => ({ origem: f.origem, itens: f.itens.length, total: f.total })),
  };
}
