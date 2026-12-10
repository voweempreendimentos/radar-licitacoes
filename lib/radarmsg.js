// Mensagem do "radar": aviso curto, organizado, para mandar por WhatsApp (descrição limpa, valor, prazo e link do PNCP)
const dia = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const tit = (m) => String(m || '').toLowerCase().replace(/(^|\s)(\p{L})/gu, (x, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos)\b/g, (w) => w.toLowerCase());
const reais = (v) => { const n = Number(v); if (!(n > 0)) return ''; if (n >= 1e6) return `R$ ${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`; if (n >= 1e4) return `R$ ${Math.round(n / 1e3)} mil`; return `R$ ${Math.round(n).toLocaleString('pt-BR')}`; };
const diaCurto = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? `${m[3]}/${m[2]}${m[1] === String(new Date().getFullYear()) ? '' : `/${m[1].slice(2)}`}` : ''; };
const curto = (t, n = 75) => (t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '').replace(/[,;:\s]+$/, '')}…` : t);

/** Objeto da licitação sem o texto-padrão do edital ("Registro de preços para aquisição de…"), em frase normal e curto */
export function limpaObjeto(t) {
  let o = String(t || '').replace(/\s+/g, ' ').trim().replace(/^\[[^\]]+\]\s*-\s*/, '');
  o = o.replace(/^(a\s+)?presente\s+(licita[cç][aã]o|contrata[cç][aã]o|dispensa|concorr[eê]ncia|preg[aã]o)\s+(tem|possui)\s+(por\s+)?objeto\s*[:,]?\s*(a\s+|o\s+)?/i, '').replace(/^(o\s+)?objeto\s+(da\s+presente\s+\S+\s+)?([eé]|consiste\s+(em|na|no))\s*[:,]?\s*(a\s+|o\s+)?/i, '');
  for (let i = 0; i < 4; i++) o = o.replace(/^(solicita[cç][aã]o de (preg[aã]o|licita[cç][aã]o)\s*(para|de)?|registro de pre[cç]os?|sistema de registro de pre[cç]os?|rp)\s*[-:,]?\s*/i, '')
    .replace(/^(para|visando|objetivando)\s+(a\s+|o\s+)?/i, '').replace(/^(?:(?:futuras?|eventuais?|eventual|parcelad[ao]s?)(?:\s*,\s*|\s+e\s+|\s+))+/iu, '').replace(/^(futura e eventual|futuras? e eventuais?|eventual|futura)\s+/i, '')
    .replace(/^(contrata[cç][aã]o|aquisi[cç][aã]o|fornecimento|presta[cç][aã]o|execu[cç][aã]o)\s+(de\s+|da\s+|do\s+)?(empresa|pessoa jur[ií]dica)?\s*(especializada)?\s*(em|para|de|na|no)?\s*(a\s+|o\s+)?/i, '')
    .replace(/^(de|da|do|das|dos|para)\s+/i, '').replace(/^[-–:,.\s]+/, '');
  o = o.replace(/\s*[,;(]\s*(conforme|de acordo com|visando|para atender|sob (o )?regime|por (menor|maior)).*$/i, '').trim();
  if (!o) o = String(t || '').trim();
  o = o === o.toUpperCase() ? o.toLowerCase() : o; o = o.charAt(0).toUpperCase() + o.slice(1);
  if (o.length > 110) { let c = o.slice(0, 109).replace(/\s+\S*$/, ''); if ((c.match(/\(/g) || []).length > (c.match(/\)/g) || []).length) c = c.replace(/\s*\([^)]*$/, ''); o = `${c.replace(/[,;:\s]+$/, '')}…`; }
  return o;
}

/** itens: licitações (objeto, municipio, uf, valor, encerramentoPropostas|encerramento, linkPncp). */
export function mensagemRadar({ para = '', ramo = '', uf = '', total = 0, itens = [], teste = false, rodape = true, max = 10 }) {
  const vistos = new Set();
  const unicos = itens.filter((x) => { const k = `${limpaObjeto(x.objeto).toLowerCase().slice(0, 50)}|${x.municipio}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
  const lista = unicos.slice(0, max).map((x, i) => {
    const fim = diaCurto(x.encerramentoPropostas || x.encerramento);
    const meta = [`📍${tit(x.municipio)}/${x.uf}`, reais(x.valor) && `💰${reais(x.valor)}`, fim && `⏰${fim}`].filter(Boolean).join(' ');
    return `*${i + 1}. ${curto(limpaObjeto(x.objeto))}*\n${meta}${x.linkPncp ? `\n${x.linkPncp}` : ''}`;
  });
  const n = total || itens.length;
  return `${teste ? `🔔 *TESTE DO RADAR*\nAssim ${para ? `a ${para}` : 'a empresa'} recebe o aviso das licitações do ramo.\n\n` : `🔔 *Radar de licitações*${para ? ` — ${para}` : ''}\n\n`}*${n} licitaç${n === 1 ? 'ão aberta' : 'ões abertas'} agora*${ramo ? ` para ${ramo}` : ''}${uf ? ` em ${uf}` : ''}. ${lista.length < n ? 'Algumas' : 'Estas'}:\n\n${lista.join('\n')}${rodape ? '\n\nQuer que montemos a proposta de alguma? É só responder.' : ''}`;
}
