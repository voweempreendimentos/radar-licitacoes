// Lê tudo o que vier do edital (PDF, ZIP com anexos, planilha Excel/CSV) e monta o orçamento sozinho:
// informações e exigências do edital + itens da melhor fonte (planilha > tabela do PDF).
import JSZip from 'jszip';
import { extrairLinhas, analisar } from './edital.js';
import { lerBdi, lerComposicoes, lerCronograma } from './anexos.js';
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
  let bdi = null, bdiNota = -1, cronograma = null;
  const composicoes = [];
  const totaisDeclarados = new Map(); // origem → "VALOR TOTAL" escrito na planilha
  for (const a of arquivos) {
    try {
      if (a.tipo === 'pdf') {
        const { linhas, pecas, paginas } = await extrairLinhas(a.buf);
        const r = analisar(linhas, pecas);
        r.paginas = paginas;
        if (r.caracteres < 200) r.aviso = 'sem texto';
        // anexos de orçamento: BDI, composições, cronograma
        const nomeArq = a.nome.split('/').pop();
        const b = lerBdi(linhas);
        if (b) { const nota = Object.values(b).filter((v) => v).length + (/bdi/i.test(nomeArq) ? 10 : 0) + (b.adotado ? 5 : 0); if (nota > bdiNota) { bdi = b; bdiNota = nota; } }
        const cs = lerComposicoes(linhas);
        for (const c of cs) if (!composicoes.some((x) => x.codigo === c.codigo && Math.abs(x.total - c.total) < 0.01)) composicoes.push({ ...c, origem: nomeArq });
        const cr = /cronograma/i.test(nomeArq) || !cronograma ? lerCronograma(linhas, pecas) : null;
        if (cr && (!cronograma || /cronograma/i.test(nomeArq))) cronograma = { ...cr, origem: nomeArq };
        // "VALOR TOTAL: R$ x" (o valor pode estar numa linha vizinha, um pouco acima ou abaixo)
        let decl = null;
        linhas.forEach((l) => {
          if (!/valor\s+(?:total|global)(?:\s+geral)?\s*(?:do or[cç]amento|da obra)?\s*:?/i.test(l.texto)) return;
          const proprio = l.texto.match(/R\$\s*([\d.]+,\d{2})/);
          // vizinha: a linha mais próxima que contém SÓ o valor (não uma linha de item da tabela)
          const viz = proprio || linhas.filter((v) => v.pagina === l.pagina && Math.abs(v.y - l.y) <= 10 && /^\s*R\$\s*[\d.]+,\d{2}\s*$/.test(v.texto))
            .sort((x, y) => Math.abs(x.y - l.y) - Math.abs(y.y - l.y)).map((v) => v.texto.match(/([\d.]+,\d{2})/)).find(Boolean);
          if (viz) decl = viz[1];
        });
        if (decl) totaisDeclarados.set(a.nome, Number(decl.replace(/\./g, '').replace(',', '.')));
        const campos = Object.keys(r.info).length;
        // as informações vêm do PDF que mais "parece" o edital (mais campos encontrados; nome com "edital" desempata)
        // prefere o arquivo do edital; estudos, matrizes, memoriais, projetos e ARTs não são o edital
        const nome = a.nome.split('/').pop();
        const nota = campos + (/edital/i.test(nome) ? 4 : 0) - (/estudo|etp|matriz|memorial|projeto|\bart[_ -]|termo de refer|cronograma|or[cç]amento|bdi|composi|cota[cç]/i.test(nome) ? 3 : 0);
        if (nota > melhorInfo.campos) melhorInfo = { info: r.info, campos: nota, arquivo: a.nome, paginas: r.paginas };
        for (const e of r.exigencias) if (!exigencias.has(e.tipo)) exigencias.set(e.tipo, e);
        if (r.itens.length) fontes.push({ origem: a.nome, itens: r.itens.map(({ item, pagina, ...i }) => ({ ...i, numero: item })), peso: 1 });
        const partes = [`${r.paginas} pág.`];
        if (r.itens.length) partes.push(`${r.itens.length} itens`);
        if (cs.length) partes.push(`${cs.length} composições`);
        if (b && b === bdi) partes.push(`BDI ${String(b.adotado ?? '').replace('.', ',')}%`);
        if (cr && cronograma?.origem === nomeArq) partes.push(`cronograma de ${cr.meses} meses`);
        if (campos) partes.push(`${campos} informações do edital`);
        relatorio.push({ arquivo: a.nome, tipo: 'PDF', resultado: r.aviso ? 'sem texto (digitalizado)' : partes.join(' · ') });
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
  // soma pelo total de cada linha da planilha quando existir (o edital pode não arredondar o preço unitário)
  const nota = (f) => {
    let n = f.itens.filter((i) => i.referencia > 0).length * f.peso + f.itens.length * 0.1;
    if (estimado) { const desvio = Math.abs(soma(f) - estimado) / estimado; if (desvio < 0.01) n += 10000; else if (desvio < 0.05) n += 1000; }
    return n;
  };
  for (const f of fontes) f.total = Math.round(soma(f) * 100) / 100;
  const melhor = fontes.sort((a, b) => nota(b) - nota(a))[0] || null;
  // Avisos sobre inconsistências do próprio edital
  const avisos = [];
  if (melhor) {
    const somaLinhas = Math.round(melhor.itens.reduce((t, i) => t + (Number(i.total) || 0), 0) * 100) / 100;
    const declarado = totaisDeclarados.get(melhor.origem) ?? estimado;
    if (!melhorInfo.info.valorEstimado && totaisDeclarados.get(melhor.origem)) melhorInfo.info.valorEstimado = totaisDeclarados.get(melhor.origem);
    if (declarado && somaLinhas && Math.abs(somaLinhas - declarado) > 1) {
      avisos.push(`O orçamento do edital é inconsistente: a soma dos itens (${somaLinhas.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}) é diferente do valor total declarado (${declarado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}), diferença de ${Math.abs(declarado - somaLinhas).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}. Pode haver linhas ocultas na planilha original — vale pedir esclarecimento ao órgão.`);
    }
  }
  if (bdi?.adotado) {
    const p = (k) => (bdi[k] || 0) / 100;
    const formula = (((1 + p('ac') + p('s') + p('g') + p('r')) * (1 + p('df')) * (1 + p('l'))) / (1 - (p('pis') + p('cofins') + p('iss') + p('cprb'))) - 1) * 100;
    if (Math.abs(formula - bdi.adotado) > 0.05) avisos.push(`O BDI adotado pelo edital (${bdi.adotado.toFixed(2).replace('.', ',')}%) não bate com a fórmula do TCU aplicada aos componentes declarados (${formula.toFixed(2).replace('.', ',')}%). Usamos o BDI adotado, que é o dos preços da planilha.`);
  }
  if (cronograma) {
    const semMes = cronograma.etapas.filter((e) => !e.somaPct);
    if (semMes.length) avisos.push(`No cronograma do edital, ${semMes.map((e) => `a etapa ${e.item} (${e.descricao})`).join(' e ')} não tem distribuição mensal. Na proposta ela foi colocada no último mês — confira.`);
  }
  const naoConferem = composicoes.filter((c) => !c.confere);
  if (naoConferem.length) avisos.push(`${naoConferem.length} composição(ões) do edital não fecham com a soma dos insumos: ${naoConferem.map((c) => c.codigo).join(', ')}.`);
  return {
    anexos: { bdi, composicoes, cronograma, avisos },
    arquivos: relatorio,
    edital: { info: melhorInfo.info, exigencias: [...exigencias.values()], arquivo: melhorInfo.arquivo, paginas: melhorInfo.paginas },
    itens: melhor ? melhor.itens.map((i) => ({ ...i, custo: Number(i.custo) > 0 ? i.custo : 0, tipo: 'servico' })) : [],
    origemItens: melhor?.origem || null,
    totalItens: melhor?.total ?? null,
    confereComEstimado: estimado && melhor ? Math.abs(melhor.total - estimado) / estimado < 0.01 : null,
    outrasFontes: fontes.filter((f) => f !== melhor).map((f) => ({ origem: f.origem, itens: f.itens.length, total: f.total })),
  };
}
