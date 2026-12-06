// Raio-X da empresa: para oferecer outro serviço a quem recusou (ou para conhecer melhor o cliente).
// 1) Contratos dela no PNCP (busca pelo CNPJ) e quais têm reajuste a receber (mesma análise do Reequilíbrio);
// 2) Licitações abertas agora no ramo dela (CNAE da Receita ou palavras dos objetos que ela já ganhou).
// Só dados da pessoa jurídica (sem sócios).
import { db } from './db.js';
import * as reeq from './reequilibrio.js';
import { ramoDe } from './cadastro.js';
import { abertasPorTermos } from './licitacoes.js';

const SEARCH = 'https://pncp.gov.br/api/search/';
const PNCP = 'https://pncp.gov.br/api/pncp/v1';
const cache = new Map(); // cnpj → { em, dados }
const UMA_HORA = 3600_000;
const hoje = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const titulo = (s) => String(s || '').toLowerCase().replace(/(^|\s|\/|-)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (w) => w.toLowerCase());
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// palavras que não dizem o ramo
const GENERICAS = new Set(('contratacao contratar empresa empresas especializada especializado servico servicos execucao executar prestacao objetivando objeto visando '
  + 'atender atendimento registro precos preco futura futuras eventual eventuais aquisicao aquisicoes fornecimento municipio municipal municipais prefeitura secretaria '
  + 'estado estadual federal fundo conforme acordo termo referencia edital anexo lote lotes item itens regime empreitada global unitario menor tipo forma '
  + 'diversos diversas outros demais necessidades necessario destinados destinado destinadas atraves local locais sede bairro rua avenida unidade unidades '
  + 'publica publico publicas publicos geral gerais quantidade quantidades valor valores periodo meses mes anual ano contrato contratos parcelada parcelado '
  + 'material materiais insumos equipamento equipamentos produtos produto programa projeto projetos tecnica tecnico tecnicos especificacoes planilhas planilha '
  + 'mediante sob regime incluindo inclusive mais todos todas para pelo pela pelos pelas com sem dos das nos nas uma uns umas').split(' '));

/** Palavras do ramo tiradas dos objetos dos contratos: as 4 mais frequentes, com 5+ letras */
export function palavrasDoRamo(objetos) {
  const conta = new Map();
  for (const o of objetos) {
    const vistas = new Set((semAcento(o).match(/[a-z]{5,}/g) || []).filter((w) => !GENERICAS.has(w)));
    for (const w of vistas) conta.set(w, (conta.get(w) || 0) + 1);
  }
  return [...conta.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => w);
}

async function dadosReceita(cnpj) {
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'RadarLicitacoes/1.0', Accept: 'application/json' } });
    if (!r.ok) return {};
    const d = await r.json();
    return { razao: d.razao_social || '', cnae: String(d.cnae_fiscal || ''), atividade: d.cnae_fiscal_descricao || '', cidade: d.municipio || '', uf: d.uf || '' };
  } catch { return {}; }
}

/** Contratos da empresa no PNCP (a busca pelo CNPJ também acha menções; o detalhe confirma que ela é a fornecedora) */
async function contratosDoCnpj(cnpj) {
  const r = await reeq.getJson(`${SEARCH}?q=${cnpj}&tipos_documento=contrato&ordenacao=-data&pagina=1&tam_pagina=40`, { tentativas: 5, timeout: 30_000 }).catch(() => null);
  if (!r) return null; // PNCP fora do ar
  return (r.items || []).filter((i) => !i.cancelado).map((i) => ({
    url: i.item_url, controle: i.numero_controle_pncp, orgao: i.orgao_nome || '', orgaoCnpj: i.orgao_cnpj, municipio: i.municipio_nome || '', uf: i.uf || '',
    objeto: String(i.description || '').replace(/\s+/g, ' ').trim(), valor: Number(i.valor_global) || 0, assinatura: i.data_assinatura || '', inicio: i.data_inicio_vigencia || '',
    fim: i.data_fim_vigencia || '', ano: i.ano, seq: i.numero_sequencial, numero: i.title || '',
    link: `https://pncp.gov.br/app${i.item_url}`,
  }));
}

/** Analisa um contrato como no Reequilíbrio: detalhe + termos aditivos + índices */
async function analisarContrato(x, cnpj) {
  const c = await reeq.getJson(`${PNCP}/orgaos/${x.orgaoCnpj}/contratos/${x.ano}/${x.seq}`, { tentativas: 2, timeout: 30_000 }).catch(() => null);
  if (!c) return { confirmado: null };
  if (String(c.niFornecedor || '').replace(/\D/g, '') !== cnpj) return { confirmado: false };
  const dados = await reeq.montarDados(c);
  const lic = reeq.licitacaoDoContrato(c, dados);
  const a = reeq.analisar(dados, lic);
  return { confirmado: true, c, dados, lic, analise: { situacao: a.situacao, confianca: a.confianca, total: a.estimativa?.total || 0, retroativo: a.estimativa?.retroativo || 0, futuro: a.estimativa?.futuro || 0, alertas: a.alertas || [], indice: a.indiceNome || '', fim: a.fim || x.fim } };
}

/** Raio-X completo (fica 1 hora em memória) */
export async function raiox(lead, { forcar = false } = {}) {
  const cnpj = String(lead.cnpj || '').replace(/\D/g, '');
  if (cnpj.length !== 14) throw Object.assign(new Error('Essa empresa não tem CNPJ válido'), { status: 400 });
  const c0 = cache.get(cnpj);
  if (!forcar && c0 && Date.now() - c0.em < UMA_HORA) return marcarLeads(c0.dados, cnpj);
  await reeq.atualizarIndices().catch(() => {});
  const [rf, lista0] = await Promise.all([dadosReceita(cnpj), contratosDoCnpj(cnpj)]);
  const lista = lista0 || [];
  const h = hoje();
  // analisa os contratos ainda vigentes (ou terminados há pouco: podem ter sido prorrogados), os maiores primeiro
  const recentes = lista.filter((x) => !x.fim || x.fim >= reeq.addMeses(h, -6)).sort((a, b) => b.valor - a.valor).slice(0, 6);
  const analises = new Map();
  for (const x of recentes) {
    try { analises.set(x.controle, await analisarContrato(x, cnpj)); } catch { /* segue sem a análise */ }
  }
  const contratos = lista.filter((x) => analises.get(x.controle)?.confirmado !== false).map((x) => {
    const an = analises.get(x.controle);
    return { ...x, ativo: !x.fim || (an?.analise?.fim || x.fim) >= h, fim: an?.analise?.fim || x.fim, analise: an?.analise || null };
  });
  // ramo: CNAE da Receita; se não houver regra para ele, as palavras dos objetos
  const ramo = ramoDe(rf.cnae);
  const objetos = [...contratos.map((x) => x.objeto), lead.licitacao?.objeto || ''].filter(Boolean);
  const palavras = palavrasDoRamo(objetos);
  const fts0 = ramo?.fts || (palavras.length ? palavras.slice(0, 3).map((w) => `"${w}"*`).join(' OR ') : '');
  // "obra" também bate em "mão de obra" (vigilância, limpeza…): tira esses quando o ramo é obra
  const fts = fts0 && /"obra"/.test(fts0) ? `(${fts0}) NOT "mao de obra" NOT "dedicacao exclusiva"` : fts0;
  const ufBase = rf.uf || lead.contato?.uf || lead.licitacao?.uf || '';
  const ufsContratos = [...new Set(contratos.map((x) => x.uf).filter(Boolean))];
  let abertas = { rotulo: ramo?.rotulo || palavras.join(', '), uf: ufBase, total: 0, totalBrasil: null, exemplos: [] };
  if (fts) {
    const noEstado = abertasPorTermos(fts, ufBase, 12);
    const brasil = noEstado.total < 8 ? abertasPorTermos(fts, '', 12) : null;
    const vistos = new Set();
    abertas = { ...abertas, total: noEstado.total, totalBrasil: brasil?.total ?? null,
      exemplos: (noEstado.total >= 3 ? noEstado.exemplos : brasil?.exemplos || noEstado.exemplos)
        .filter((l) => { const k = semAcento(l.objeto).slice(0, 80); if (vistos.has(k)) return false; vistos.add(k); return true; })
        .slice(0, 8).map((l) => ({ id: l.id, objeto: String(l.objeto || '').replace(/^\[[^\]]+\]\s*-\s*/, '').replace(/\s+/g, ' ').slice(0, 220), orgao: l.orgao || '', municipio: l.municipio || '', uf: l.uf || '',
          valor: l.valor || null, encerramento: l.encerramento || null, modalidade: l.modalidade || '' })) };
  }
  // só conta (e só oferece na mensagem) o que tem confiança alta ou média
  const comReajuste = contratos.filter((x) => x.analise && ['pendente', 'em_breve'].includes(x.analise.situacao) && x.analise.confianca?.nivel !== 'baixa');
  const dados = {
    empresa: { razao: rf.razao || lead.empresa, atividade: rf.atividade || lead.contato?.atividade || '', cidade: rf.cidade || lead.contato?.cidade || '', uf: ufBase },
    contratos, ufsContratos,
    totais: { contratos: contratos.length, valor: contratos.reduce((t, x) => t + x.valor, 0), ativos: contratos.filter((x) => x.ativo).length,
      comReajuste: comReajuste.length, valorReajuste: comReajuste.reduce((t, x) => t + (x.analise.total || 0), 0), analisados: analises.size },
    abertas, erroContratos: !lista0, geradoEm: new Date().toISOString(),
  };
  if (lista0) cache.set(cnpj, { em: Date.now(), dados });
  return marcarLeads(dados, cnpj);
}

// contratos que já estão na aba Reequilíbrio
function marcarLeads(dados, cnpj) {
  const q = db.prepare("SELECT id FROM leads WHERE tipo = 'reequilibrio' AND licitacao_id = ? AND cnpj = ?");
  return { ...dados, contratos: dados.contratos.map((x) => ({ ...x, leadReeq: q.get(x.controle, cnpj)?.id || null })) };
}

/** Põe um contrato do Raio-X na aba Reequilíbrio (para gerar o pedido e o contrato de serviço) */
export async function paraReequilibrio(lead, controle) {
  const cnpj = String(lead.cnpj || '').replace(/\D/g, '');
  const ja = db.prepare("SELECT id FROM leads WHERE tipo = 'reequilibrio' AND licitacao_id = ? AND cnpj = ?").get(controle, cnpj);
  if (ja) return { id: ja.id, jaExistia: true };
  const m = /^(\d{14})-2-(\d+)\/(\d{4})$/.exec(String(controle || ''));
  if (!m) throw Object.assign(new Error('Contrato inválido'), { status: 400 });
  const c = await reeq.getJson(`${PNCP}/orgaos/${m[1]}/contratos/${m[3]}/${Number(m[2])}`, { tentativas: 2, timeout: 30_000 });
  if (!c || String(c.niFornecedor || '').replace(/\D/g, '') !== cnpj) throw Object.assign(new Error('Esse contrato não é desta empresa'), { status: 400 });
  const dados = await reeq.montarDados(c);
  await reeq.completarCompra(dados).catch(() => {});
  const lic = reeq.licitacaoDoContrato(c, dados);
  const r = db.prepare(`INSERT INTO leads (licitacao_id, cnpj, empresa, licitacao, valor_estimado, valor_homologado, data_resultado, tipo, reeq, servico, contato)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'reequilibrio', ?, 'reequilibrio', ?)`).run(controle, cnpj, c.nomeRazaoSocialFornecedor || lead.empresa, JSON.stringify(lic),
    dados.contrato.valorGlobal, dados.contrato.valorGlobal, dados.contrato.assinatura, JSON.stringify(dados), lead.contato ? JSON.stringify(lead.contato) : null);
  return { id: Number(r.lastInsertRowid), jaExistia: false };
}

export const _titulo = titulo;
