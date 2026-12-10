// Radar por CNPJ: digita o CNPJ, o sistema lê a empresa na Receita (ramo/CNAE e estado) e acha as licitações abertas desse ramo.
// Devolve a mensagem pronta para mandar por WhatsApp (nada é enviado daqui).
import { ramoDe } from './cadastro.js';
import { abertasPorTermos } from './licitacoes.js';
import { mensagemRadar } from './radarmsg.js';

const tit = (s) => String(s || '').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

export const cnpjValido = (c) => {
  const d = String(c || '').replace(/\D/g, '');
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const dv = (n) => { let s = 0, p = n - 7; for (let i = 0; i < n; i++) { s += Number(d[i]) * p--; if (p < 2) p = 9; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
};

async function receita(cnpj) {
  for (const url of [`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, `https://minhareceita.org/${cnpj}`]) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'RadarLicitacoes/1.0', Accept: 'application/json' } });
      if (!r.ok) continue;
      const d = await r.json();
      if (d?.razao_social) return d;
    } catch { /* tenta a próxima fonte */ }
  }
  return null;
}

const soDigitos = (t) => String(t || '').replace(/\D/g, '');
function celular(d) { // prefere celular (DDD + 9 dígitos começando em 9)
  const lista = [d.ddd_telefone_1, d.ddd_telefone_2, d.telefone, d.ddd_fax].map(soDigitos).filter((t) => t.length === 10 || t.length === 11);
  return lista.find((t) => t.length === 11 && t[2] === '9') || lista[0] || '';
}

/** uf: '' = estado da empresa; 'BR' = Brasil todo; ou uma sigla */
export async function radarPorCnpj(cnpjTxt, { uf: ufPedido = '' } = {}) {
  const cnpj = soDigitos(cnpjTxt);
  if (!cnpjValido(cnpj)) return { ok: false, motivo: 'CNPJ inválido: confira os 14 números.' };
  const d = await receita(cnpj);
  if (!d) return { ok: false, motivo: 'Não consegui consultar este CNPJ na Receita agora. Tente de novo em instantes.' };
  const empresa = {
    cnpj, razao: d.razao_social || '', fantasia: d.nome_fantasia || '', cidade: d.municipio || '', uf: d.uf || '',
    atividade: d.cnae_fiscal_descricao || '', situacao: d.descricao_situacao_cadastral || '', telefone: celular(d), email: String(d.email || '').toLowerCase(),
  };
  const cnaes = [String(d.cnae_fiscal || ''), ...(d.cnaes_secundarios || []).map((c) => String(c.codigo || ''))].filter(Boolean);
  const ramos = [];
  for (const c of cnaes) { const r = ramoDe(c); if (r && !ramos.some((x) => x.rotulo === r.rotulo)) ramos.push(r); if (ramos.length >= 3) break; }
  if (!ramos.length) return { ok: false, empresa, motivo: `Não reconheci o ramo desta empresa pelo CNAE (${d.cnae_fiscal || '—'}: ${empresa.atividade || 'sem descrição'}). Crie um alerta com palavra-chave.` };
  const uf = ufPedido === 'BR' ? '' : (ufPedido || empresa.uf || '');
  const vistos = new Set(), itens = [], achados = [];
  let total = 0;
  for (const r of ramos) {
    let a = abertasPorTermos(r.fts, uf, 8);
    if (uf && a.total < 5) a = abertasPorTermos(r.fts, '', 8); // pouca coisa no estado: abre para o Brasil
    if (!a.total) continue;
    achados.push(r.rotulo); total += a.total;
    for (const x of a.exemplos) if (!vistos.has(x.id)) { vistos.add(x.id); itens.push(x); }
  }
  if (!itens.length) return { ok: false, empresa, ramos: ramos.map((r) => r.rotulo), motivo: `Não há licitações abertas agora para ${ramos.map((r) => r.rotulo).join(', ')}${uf ? ` em ${uf}` : ''}.` };
  itens.sort((a, b) => String(a.encerramentoPropostas || a.encerramento || '9').localeCompare(String(b.encerramentoPropostas || b.encerramento || '9')));
  const nome = tit(empresa.fantasia || empresa.razao);
  const ufTxt = uf || (ufPedido === 'BR' ? '' : empresa.uf);
  const texto = mensagemRadar({ para: nome, ramo: achados.join(' / '), uf: ufTxt, total, itens: itens.slice(0, 12), max: 12 });
  return {
    ok: true, empresa, ramos: achados, uf: uf || 'BR', total,
    itens: itens.slice(0, 12).map((x) => ({ id: x.id, objeto: x.objeto, municipio: x.municipio, uf: x.uf, valor: x.valor, encerramento: x.encerramentoPropostas || x.encerramento || '', link: x.linkPncp || '' })),
    texto, telefone: empresa.telefone,
  };
}
