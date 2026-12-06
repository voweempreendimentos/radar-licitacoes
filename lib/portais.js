// Onde é a disputa: o portal (sistema de origem) de cada licitação. O PNCP informa o link em parte das compras
// (linkSistemaOrigem); quando não informa, o nome do portal costuma vir no começo do objeto ("[Portal de Compras Públicas] - …")
// ou no sistema que publicou. Sem nada disso, o usuário cola o link uma vez e fica salvo.
const PORTAIS = [
  [/portal ?de ?compras ?p[uú]blicas|portaldecompraspublicas/i, 'Portal de Compras Públicas', 'https://www.portaldecompraspublicas.com.br'],
  [/comprasnet|compras\.gov|estaleiro\.serpro|comprasgovernamentais|cnetmobile/i, 'Compras.gov.br', 'https://www.gov.br/compras/pt-br'],
  [/licitar ?digital/i, 'Licitar Digital', 'https://licitardigital.com.br'],
  [/\bbll\b|bllcompras|bolsa de licita/i, 'BLL Compras', 'https://bllcompras.com'],
  [/\bbnc\b|bnccompras|bolsa nacional de compras/i, 'BNC Compras', 'https://bnccompras.com'],
  [/ammlicita|amm licita/i, 'AMM Licita', 'https://ammlicita.org.br'],
  [/licitacoes-e|licita[cç][oõ]es-e|bb\.com\.br|banco do brasil/i, 'Licitações-e (Banco do Brasil)', 'https://www.licitacoes-e.com.br'],
  [/licita ?(\+|mais) ?brasil|licitamaisbrasil/i, 'Licita Mais Brasil', 'https://licitamaisbrasil.com.br'],
  [/comprasbr|compras ?br\b/i, 'ComprasBR', 'https://comprasbr.com.br'],
  [/compras\.mg\.gov|portal de compras mg/i, 'Portal de Compras MG', 'https://www.compras.mg.gov.br'],
  [/licitanet/i, 'Licitanet', 'https://portal.licitanet.com.br'],
  [/banrisul/i, 'Pregão Banrisul', 'https://pregaobanrisul.com.br'],
  [/compras ?p[uú]blicas ?(sc|santa catarina)|e-?lic|sclic/i, 'e-LIC (SC)', 'https://e-lic.sc.gov.br'],
  [/celic|compras\.rs\.gov/i, 'Compras RS', 'https://www.compras.rs.gov.br'],
  [/bec\.sp|bolsa eletr[oô]nica de compras/i, 'BEC/SP', 'https://www.bec.sp.gov.br'],
  [/licitacon|tce\.rs/i, 'LicitaCon (TCE-RS)', 'https://portal.tce.rs.gov.br'],
  [/siades/i, 'SIADES (ES)', 'https://siades.es.gov.br'],
  [/peintegrado/i, 'PE Integrado', 'https://www.peintegrado.pe.gov.br'],
  [/m2a ?tecnologia|m2atecnologia/i, 'M2A Tecnologia', ''],
  [/compraspe|compras ?pe\b/i, 'Compras PE', ''],
];
const nomeDoHost = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const urlOk = (s) => { const t = String(s || '').trim(); if (!t || t.length < 8 || /\s/.test(t)) return ''; const u = /^https?:\/\//i.test(t) ? t : `https://${t}`; try { const x = new URL(u); return /\./.test(x.hostname) ? x.href : ''; } catch { return ''; } };

/** { nome, url, exato } — exato = link direto da licitação; senão, página inicial do portal (ou null) */
export function portalDe(d = {}) {
  const manual = urlOk(d.linkDisputa);
  const link = manual || urlOk(d.linkSistemaOrigem);
  if (link) { const p = PORTAIS.find(([re]) => re.test(link)); return { nome: p ? p[1] : nomeDoHost(link), url: link, exato: true, manual: !!manual }; }
  const prefixo = (String(d.objeto || '').match(/^\s*\[([^\]]{3,60})\]/) || [])[1] || '';
  for (const pista of [prefixo, d.plataforma]) {
    const p = pista && PORTAIS.find(([re]) => re.test(pista));
    if (p) return { nome: p[1], url: p[2], exato: false };
  }
  return prefixo ? { nome: prefixo, url: '', exato: false } : null;
}

/** Busca no PNCP o link do sistema de origem de uma compra (id "CNPJ-1-SEQ/ANO") */
export async function buscarLink(id) {
  const m = String(id || '').match(/^(\d{14})-\d+-(\d+)\/(\d{4})$/);
  if (!m) return null;
  const r = await fetch(`https://pncp.gov.br/api/consulta/v1/orgaos/${m[1]}/compras/${m[3]}/${Number(m[2])}`, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
  if (!r.ok) return null;
  const j = await r.json();
  return { linkSistemaOrigem: urlOk(j.linkSistemaOrigem) || urlOk(j.linkProcessoEletronico) || null, plataforma: j.usuarioNome || '' };
}
