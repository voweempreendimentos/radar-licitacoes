// Postagem diária automática do painel de licitações (Instagram e/ou Facebook).
// Todo dia, na hora configurada, o servidor desenha o painel com as licitações abertas do momento e publica.
import { getConfig, setConfig } from './db.js';
import { agoraBR } from './licitacoes.js';
import * as marketing from './marketing.js';
import * as meta from './meta.js';
import { painelJpeg } from './painel-render.js';

const PADRAO = { ativo: false, hora: '09:00', formato: 'feed', corPainel: 'ouro', estilo: 'cartoes', rotacionar: true, ramo: '', q: '', uf: '', cidade: '', titulo: '',
  marca: 'GovImport', contato: '554835190231', cab1: '', cab2: '', selo: '', botao: '', rodape: '', instagram: true, facebook: false, tiktok: false, diasUteis: false, base: '' };
const CORES = ['ouro', 'onix', 'verde', 'rubi', 'ciano', 'claro', 'laranja', 'turquesa', 'claroRosa', 'vinho', 'lima', 'claroVerde', 'roxo', 'marinhoLaranja', 'claroOuro', 'claroRoxo', 'claroCiano', 'claroLaranja'];
const ESTILOS = ['cartoes', 'destaque', 'ranking'];
const MAX_TENTATIVAS = 3;

export const config = () => ({ ...PADRAO, ...JSON.parse(getConfig('mkt_painel_diario') || '{}') });
export const estado = () => JSON.parse(getConfig('mkt_painel_diario_estado') || '{}'); // { dia, ok, em, erro, tentativas, resultado, cor, legenda }
const gravarEstado = (e) => setConfig('mkt_painel_diario_estado', JSON.stringify(e));

export function salvar(d = {}, base = '') {
  const a = config(), hora = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(d.hora)) ? d.hora : a.hora;
  const txt = (v, n) => String(v ?? '').trim().slice(0, n);
  const novo = { ...a, ativo: !!d.ativo, hora, formato: ['feed', 'quadrado', 'story', 'tiktok'].includes(d.formato) ? d.formato : a.formato, corPainel: CORES.includes(d.corPainel) ? d.corPainel : a.corPainel, estilo: ESTILOS.includes(d.estilo) ? d.estilo : a.estilo,
    rotacionar: !!d.rotacionar, ramo: d.ramo === '' || d.ramo == null ? '' : String(Number(d.ramo)), q: txt(d.q, 80), uf: txt(d.uf, 2).toUpperCase(), cidade: txt(d.cidade, 60), titulo: txt(d.titulo, 60),
    marca: txt(d.marca, 40) || a.marca, contato: d.contato === undefined ? a.contato : txt(d.contato, 20), cab1: txt(d.cab1, 40), cab2: txt(d.cab2, 40), selo: txt(d.selo, 30), botao: txt(d.botao, 50), rodape: txt(d.rodape, 70),
    instagram: d.instagram !== false && d.instagram !== '0', facebook: !!d.facebook, tiktok: !!d.tiktok, diasUteis: !!d.diasUteis, base: String(process.env.BASE_URL || process.env.PUBLIC_URL || base || a.base || '').replace(/\/$/, '') };
  if (novo.ativo && !novo.instagram && !novo.facebook && !novo.tiktok) throw Object.assign(new Error('Escolha Instagram, Facebook e/ou TikTok.'), { status: 400 });
  if (novo.ativo && !meta.configurado()) throw Object.assign(new Error('A publicação automática ainda não está ligada (falta META_TOKEN no Railway).'), { status: 400 });
  if (novo.ativo && JSON.parse(getConfig('mkt_piloto') || '{}').ativo) throw Object.assign(new Error('O piloto automático já está ligado e já posta o painel do dia. Desligue-o antes de usar a postagem diária.'), { status: 400 });
  setConfig('mkt_painel_diario', JSON.stringify(novo));
  if (novo.ativo && !a.ativo) { const e = estado(); if (e.dia === agoraBR().slice(0, 10) && !e.ok) gravarEstado({}); } // ligou de novo: libera tentar hoje
  return resumo();
}

const reais = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`;
function legenda(c, D) {
  const onde = D.cidade ? `${D.cidade}${D.cidadeUf ? `/${D.cidadeUf}` : ''}` : D.uf ? D.uf : 'todo o Brasil';
  const topo = (D.exemplos || []).filter((x) => x.valor > 0).slice(0, 3).map((x) => `📍 ${String(x.municipio || '').toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos)\b/g, (w) => w.toLowerCase())}/${x.uf} — ${reais(x.valor)}`).join('\n');
  const fone = String(c.contato || '').replace(/\D/g, '');
  return `📢 ${Number(D.total).toLocaleString('pt-BR')} licitações abertas${onde === 'todo o Brasil' ? '' : ` em ${onde}`} agora${D.valorTotal ? `, somando ${reais(D.valorTotal)}` : ''}.\n\n${topo ? `${topo}\n\n` : ''}Quer vender para o governo? Nós encontramos as licitações certas e cuidamos da proposta.${fone ? `\n💬 WhatsApp: ${fone.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3')}` : ''}\n\n#licitações #licitaçõespúblicas #pregão #vendaraogoverno #govimport`;
}

/** Desenha e publica o painel de hoje. `simular`: só desenha (devolve a imagem), sem publicar. */
export async function executar({ simular = false, base = '' } = {}) {
  const c = config(), dia = agoraBR().slice(0, 10);
  const D = marketing.dados({ ramo: c.ramo, q: c.q, uf: c.uf, cidade: c.cidade, dias: 7, painel: true });
  if (!D.total) throw new Error('Nenhuma licitação aberta com esses filtros hoje.');
  const cor = c.rotacionar ? CORES[Math.floor(Date.parse(`${dia}T00:00:00Z`) / 86400_000) % CORES.length] : c.corPainel;
  const diaN = Math.floor(Date.parse(`${dia}T00:00:00Z`) / 86400_000), estilo = c.rotacionar ? ESTILOS[(diaN + Math.floor(diaN / CORES.length)) % ESTILOS.length] : (c.estilo || 'cartoes');
  const o = { formato: c.formato, corPainel: cor, estilo, marca: c.marca, contato: c.contato, dados: D, setorTitulo: c.titulo || (c.q || c.ramo !== '' ? '' : 'Licitações abertas'),
    ...(c.cab1 ? { cab1: c.cab1 } : {}), ...(c.cab2 ? { cab2: c.cab2 } : {}), ...(c.selo ? { selo: c.selo } : {}), ...(c.botao ? { botao: c.botao } : {}), ...(c.rodape ? { rodape: c.rodape } : {}) };
  const buffer = await painelJpeg(o), texto = legenda(c, D);
  if (simular) return { buffer, legenda: texto, cor };
  const r = await marketing.postarAgora({ buffer, base: c.base || base, legenda: texto, formato: c.formato === 'story' || c.formato === 'tiktok' ? 'story' : 'feed', instagram: c.instagram, facebook: c.facebook, tiktok: !!c.tiktok });
  return { resultado: r, legenda: texto, cor };
}

let rodando = false;
/** Tarefa de 1 em 1 minuto: se já passou da hora e hoje ainda não saiu, publica (até 3 tentativas, 10 min entre elas) */
export async function conferir({ forcar = false, base = '' } = {}) {
  const c = config();
  if (rodando || (!forcar && !c.ativo) || !meta.configurado()) return { feito: false };
  const agora = agoraBR(), dia = agora.slice(0, 10), hhmm = agora.slice(11, 16), e = estado();
  if (!forcar) {
    if (hhmm < c.hora) return { feito: false };
    if (c.diasUteis && [0, 6].includes(new Date(`${dia}T12:00:00Z`).getUTCDay())) return { feito: false };
    if (e.dia === dia && (e.ok || (e.tentativas || 0) >= MAX_TENTATIVAS)) return { feito: false };
    if (e.dia === dia && e.em && Date.parse(`${agora}Z`) - Date.parse(`${e.em}Z`) < 10 * 60_000) return { feito: false };
  }
  rodando = true;
  const tentativas = e.dia === dia ? (e.tentativas || 0) + 1 : 1;
  try {
    const r = await executar({ base });
    gravarEstado({ dia, ok: true, em: agoraBR(), tentativas, resultado: r.resultado, cor: r.cor, legenda: r.legenda });
    console.log('[painel-diario] publicado', JSON.stringify(r.resultado));
    return { feito: true, ...r };
  } catch (err) {
    gravarEstado({ dia, ok: false, em: agoraBR(), tentativas, erro: err.message });
    console.error('[painel-diario]', err.message);
    return { feito: false, erro: err.message };
  } finally { rodando = false; }
}

export const resumo = () => ({ config: config(), estado: estado(), metaOk: meta.configurado(), cores: CORES });
