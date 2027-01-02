// Piloto automático de marketing: todo dia publica sozinho uma mistura de imagens (feed), stories e reels no Instagram/Facebook (e TikTok para imagens).
// Tudo sai de dados reais da base (licitações abertas) ou de dicas educativas da casa. Cada texto passa pelas regras da marca antes de ir ao ar.
import fs from 'node:fs';
import { getConfig, setConfig } from './db.js';
import { agoraBR } from './licitacoes.js';
import * as marketing from './marketing.js';
import * as meta from './meta.js';
import * as videoLive from './video-live.js';
import * as painelDiario from './painel-diario.js';
import { painelJpeg, cartaoJpeg, paletasDoCartao } from './painel-render.js';
import { DICAS, legendaDica, FONE, HASHTAGS } from './piloto-conteudo.js';
import { verificarTexto } from './agentes-equipe.js';

const PADRAO = { ativo: false, intensidade: 'normal', inicio: '08:30', fim: '19:30', instagram: true, facebook: true, tiktok: false, diasUteis: false, base: '' };
// formato:tipo de cada publicação do dia (na ordem dos horários)
export const INTENSIDADES = {
  leve: { nome: 'Leve (2 por dia)', slots: ['feed:painel', 'story:estado'] },
  normal: { nome: 'Normal (4 por dia)', slots: ['feed:painel', 'story:setor', 'reel:painel', 'feed:dica'] },
  intenso: { nome: 'Intenso (6 por dia)', slots: ['feed:painel', 'story:estado', 'feed:dica', 'reel:painel', 'story:setor', 'story:dica'] },
};
export const TIPOS = { painel: 'Painel de licitações', estado: 'Licitações do estado', setor: 'Licitações do setor', dica: 'Dica sobre licitações', reel: 'Vídeo (Reels)', destaque: 'Maior oportunidade' };
const CORES = ['ouro', 'onix', 'verde', 'rubi', 'ciano', 'claro', 'laranja', 'turquesa', 'claroRosa', 'vinho', 'lima', 'claroVerde', 'roxo', 'marinhoLaranja', 'claroOuro', 'claroRoxo', 'claroCiano', 'claroLaranja'];
const ESTILOS = ['cartoes', 'destaque', 'ranking'];
const MAX_TENTATIVAS = 3, ESPACO_MIN = 45, ATRASO_MAX_MIN = 180;

export const _deps = { marketing, escopos: null, reel: videoLive.gerarReel, painelJpeg, cartaoJpeg, agora: agoraBR };

export const config = () => ({ ...PADRAO, ...JSON.parse(getConfig('mkt_piloto') || '{}') });
export const estado = () => JSON.parse(getConfig('mkt_piloto_estado') || '{}'); // { dia, ultimoEm, slots: { id: { ok, perdido, em, tentativas, erro, resultado, legenda, titulo } } }
const gravarEstado = (e) => setConfig('mkt_piloto_estado', JSON.stringify(e));
const minutos = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const hhmmDe = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const diaN = (dia) => Math.floor(Date.parse(`${dia}T00:00:00Z`) / 86400_000);

export function salvar(d = {}, base = '') {
  const a = config(), hora = (v, padrao) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)) ? String(v) : padrao);
  const novo = { ...a, ativo: !!d.ativo, intensidade: INTENSIDADES[d.intensidade] ? d.intensidade : a.intensidade, inicio: hora(d.inicio, a.inicio), fim: hora(d.fim, a.fim),
    instagram: d.instagram !== false && d.instagram !== '0', facebook: !!d.facebook, tiktok: !!d.tiktok, diasUteis: !!d.diasUteis,
    base: String(process.env.BASE_URL || process.env.PUBLIC_URL || base || a.base || '').replace(/\/$/, '') };
  if (minutos(novo.fim) < minutos(novo.inicio) + 60) throw Object.assign(new Error('O horário final precisa ser pelo menos 1 hora depois do inicial.'), { status: 400 });
  if (novo.ativo && !novo.instagram && !novo.facebook && !novo.tiktok) throw Object.assign(new Error('Escolha Instagram, Facebook e/ou TikTok.'), { status: 400 });
  if (novo.ativo && !meta.configurado()) throw Object.assign(new Error('A publicação automática ainda não está ligada (falta META_TOKEN no Railway).'), { status: 400 });
  setConfig('mkt_piloto', JSON.stringify(novo));
  if (novo.ativo && painelDiario.config().ativo) { // só um dos dois posta: o piloto já inclui o painel do dia
    setConfig('mkt_painel_diario', JSON.stringify({ ...painelDiario.config(), ativo: false }));
    console.log('[piloto] postagem diária antiga desligada (o piloto automático já faz o painel do dia)');
  }
  if (novo.ativo && !a.ativo) { const e = estado(); if (e.dia === _deps.agora().slice(0, 10)) gravarEstado({ ...e, slots: Object.fromEntries(Object.entries(e.slots || {}).map(([k, v]) => [k, v.ok || v.perdido ? v : { ...v, tentativas: 0 }])) }); } // ligou de novo: libera as tentativas de hoje
  return resumo();
}

/** Plano do dia: quais publicações, em que horário (espalhadas entre o início e o fim) e com que "semente" de variação. Determinístico. */
export function planoDoDia(dia, c = config()) {
  const modelo = (INTENSIDADES[c.intensidade] || INTENSIDADES.normal).slots, n = modelo.length;
  const a = minutos(c.inicio), b = Math.max(a + 60, minutos(c.fim)), passo = n > 1 ? (b - a) / (n - 1) : 0, base = diaN(dia);
  return modelo.map((m, i) => {
    const [formato, tipo] = m.split(':');
    return { id: `${dia}-${i}`, i, formato, tipo, hora: hhmmDe(Math.round((a + passo * i) / 5) * 5), seed: base * 7 + i };
  });
}

/* ---------- Escolha do conteúdo ---------- */
let cacheEscopos = { dia: '', em: 0, lista: [] };
async function escopos() {
  if (_deps.escopos) return _deps.escopos();
  const dia = _deps.agora().slice(0, 10);
  if (cacheEscopos.dia === dia && Date.now() - cacheEscopos.em < 3 * 3600_000 && cacheEscopos.lista.length) return cacheEscopos.lista;
  const lista = (await videoLive.slidesDoDia()).filter((s) => !s.chamada);
  cacheEscopos = { dia, em: Date.now(), lista };
  return lista;
}
export const _limparCache = () => { cacheEscopos = { dia: '', em: 0, lista: [] }; };

const reais = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`;
const bonito = (t) => String(t || '').toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos)\b/g, (w) => w.toLowerCase());
export function legendaPainel(s) {
  const D = s.o.dados, onde = { brasil: ' no Brasil', estado: ` em ${s.nome}`, cidade: ` em ${s.nome}`, setor: ` do setor ${s.nome}` }[s.tipo] || '';
  const topo = (D.exemplos || []).filter((x) => x.valor > 0).slice(0, 3).map((x) => `📍 ${bonito(x.municipio)}/${x.uf} — ${reais(x.valor)}`).join('\n');
  return `📢 ${Number(D.total).toLocaleString('pt-BR')} licitações abertas${onde} agora${D.valorTotal ? `, somando ${reais(D.valorTotal)}` : ''}.\n\n${topo ? `${topo}\n\n` : ''}Quer vender para o governo? Nós encontramos as licitações certas e cuidamos da proposta.\n💬 WhatsApp: ${FONE}\n\n${HASHTAGS}`;
}

const escolher = (lista, n) => (lista.length ? lista[((n % lista.length) + lista.length) % lista.length] : null);

/** Gera a mídia de uma publicação (imagem JPEG ou vídeo MP4) e a legenda. Não publica. */
export async function gerarConteudo(slot) {
  const lista = await escopos(), n = slot.seed;
  const porTipo = (t) => lista.filter((s) => s.tipo === t);
  const reel = slot.formato === 'reel', formato = slot.formato === 'story' ? 'story' : 'feed';
  if (slot.tipo === 'dica') {
    const dia = Math.floor(n / 7), d = escolher(DICAS, dia * 5 + slot.i * 7), paleta = escolher(paletasDoCartao(), dia + slot.i); // passos 5 e 7 são primos com 12: as dicas giram e não repetem no mesmo dia
    const legenda = legendaDica(d), problemas = verificarTexto('dica', legenda, {});
    if (problemas.length) throw new Error(`Texto reprovado pelas regras da marca: ${problemas.join('; ')}`);
    const buffer = await _deps.cartaoJpeg({ formato, titulo: d.titulo, pontos: d.pontos, fecho: d.fecho, paleta });
    return { tipo: 'imagem', buffer, legenda, titulo: d.titulo };
  }
  const s = slot.tipo === 'estado' ? (escolher(porTipo('estado'), n) || escolher(lista, n))
    : slot.tipo === 'setor' ? (escolher(porTipo('setor'), n) || escolher(lista, n))
      : reel ? (escolher([...porTipo('estado'), ...porTipo('setor'), ...porTipo('cidade')], n) || escolher(lista, n))
        : escolher(lista, n);
  if (!s || !s.o?.dados?.total) throw new Error('Nenhuma licitação aberta com valor estimado agora: aguarde a base carregar.');
  const cor = CORES[Math.abs(n * 5 + slot.i) % CORES.length], estilo = slot.tipo === 'destaque' ? 'destaque' : ESTILOS[Math.abs(n) % ESTILOS.length];
  const o = { ...s.o, formato: reel ? 'story' : formato, corPainel: cor, estilo };
  const legenda = legendaPainel(s), problemas = verificarTexto('legenda', legenda, s.o.dados);
  if (problemas.length) throw new Error(`Texto reprovado pelas regras da marca: ${problemas.join('; ')}`);
  if (reel) {
    const r = await _deps.reel({ ...s, o });
    return { tipo: 'video', arquivo: r.arquivo, duracaoS: r.duracaoS, legenda, titulo: `Vídeo: ${s.nome}` };
  }
  return { tipo: 'imagem', buffer: await _deps.painelJpeg(o), legenda, titulo: s.nome };
}

/** Imagem de prévia de uma publicação do plano de hoje (para o reel, mostra o painel dele em imagem) */
export async function previa(indice, dia = _deps.agora().slice(0, 10)) {
  const slot = planoDoDia(dia)[Number(indice)];
  if (!slot) throw Object.assign(new Error('Publicação não encontrada'), { status: 404 });
  const r = await gerarConteudo(slot.formato === 'reel' ? { ...slot, formato: 'story' } : slot);
  return { buffer: r.buffer, legenda: r.legenda, slot };
}

/* ---------- Publicação ---------- */
/** Publica destino por destino e guarda o que já saiu: se o Facebook falhar depois do Instagram, a nova tentativa só repete o Facebook (nada de post duplicado). */
async function publicar(slot, midia, c, base, feitos = {}) {
  const story = slot.formato === 'story', video = midia.tipo === 'video', resultado = { ...feitos };
  try {
    const destinos = [c.instagram && 'instagram', c.facebook && !story && 'facebook', c.tiktok && !story && !video && 'tiktok'].filter(Boolean);
    if (!destinos.length) throw new Error(story ? 'Story só vai para o Instagram: ligue o Instagram ou use outro tipo de publicação.' : 'Escolha Instagram ou Facebook para os vídeos.');
    for (const d of destinos) {
      if (resultado[d]) continue;
      const alvo = { instagram: d === 'instagram', facebook: d === 'facebook', tiktok: d === 'tiktok' };
      const r = video ? await _deps.marketing.postarVideoAgora({ arquivo: midia.arquivo, base, legenda: midia.legenda, ...alvo })
        : await _deps.marketing.postarAgora({ buffer: midia.buffer, base, legenda: midia.legenda, formato: story ? 'story' : 'feed', ...alvo });
      resultado[d] = r?.[d] || r;
    }
    return resultado;
  } catch (e) { e.parcial = resultado; throw e; } finally { if (video) fs.rmSync(midia.arquivo, { force: true }); }
}

let rodando = false;
/**
 * Tarefa de 1 em 1 minuto: publica a próxima do plano de hoje cujo horário já passou (uma por vez, com pelo menos 45 min entre elas).
 * Uma publicação que passou mais de 3 h do horário é dada como perdida (evita rajada de posts atrasados). `forcar`: publica já a próxima pendente.
 */
export async function conferir({ forcar = false, base = '' } = {}) {
  const c = config();
  if (rodando || (!forcar && !c.ativo) || !meta.configurado()) return { feito: false };
  const agora = _deps.agora(), dia = agora.slice(0, 10), agoraMin = minutos(agora.slice(11, 16));
  if (!forcar && c.diasUteis && [0, 6].includes(new Date(`${dia}T12:00:00Z`).getUTCDay())) return { feito: false };
  let e = estado(); if (e.dia !== dia) e = { dia, ultimoEm: e.dia ? e.ultimoEm : null, slots: {} };
  const plano = planoDoDia(dia, c);
  for (const s of plano) { const st = e.slots[s.id] || {}; if (!st.ok && !st.perdido && !forcar && agoraMin - minutos(s.hora) > ATRASO_MAX_MIN) e.slots[s.id] = { ...st, perdido: true, erro: st.erro || 'Passou do horário sem sair (servidor fora do ar ou ligado tarde).' }; }
  const livre = !e.ultimoEm || forcar || Date.parse(`${agora}Z`) - Date.parse(`${e.ultimoEm}Z`) >= ESPACO_MIN * 60_000;
  const proximo = livre && plano.find((s) => {
    const st = e.slots[s.id] || {};
    if (st.ok || st.perdido || (st.tentativas || 0) >= MAX_TENTATIVAS) return false;
    if (!forcar && minutos(s.hora) > agoraMin) return false;
    if (st.em && Date.parse(`${agora}Z`) - Date.parse(`${st.em}Z`) < 10 * 60_000) return false;
    return true;
  });
  if (!proximo) { gravarEstado(e); return { feito: false }; }
  rodando = true;
  const tentativas = ((e.slots[proximo.id] || {}).tentativas || 0) + 1;
  try {
    if (proximo.formato === 'reel' && videoLive.estado.rodando) throw Object.assign(new Error('O vídeo da live está sendo gerado agora; o reel sai assim que terminar.'), { adiar: true });
    const midia = await gerarConteudo(proximo);
    const resultado = await publicar(proximo, midia, c, c.base || base, (e.slots[proximo.id] || {}).feitos);
    e.slots[proximo.id] = { ok: true, em: _deps.agora(), tentativas, resultado, legenda: midia.legenda, titulo: midia.titulo };
    e.ultimoEm = _deps.agora();
    console.log('[piloto] publicado', proximo.formato, proximo.tipo, JSON.stringify(resultado));
    return { feito: true, slot: proximo, resultado, titulo: midia.titulo };
  } catch (err) {
    const antes = e.slots[proximo.id] || {};
    e.slots[proximo.id] = { ...antes, ok: false, em: _deps.agora(), tentativas: err.adiar ? antes.tentativas || 0 : tentativas, erro: err.message, ...(err.parcial && Object.keys(err.parcial).length ? { feitos: err.parcial } : {}) }; // "adiar" não gasta tentativa
    if (!err.adiar) console.error('[piloto]', proximo.formato, proximo.tipo, err.message);
    return { feito: false, erro: err.message, slot: proximo };
  } finally { gravarEstado(e); rodando = false; }
}

export function resumo() {
  const c = config(), dia = _deps.agora().slice(0, 10), e = estado(), doDia = e.dia === dia ? e.slots : {};
  const hoje = planoDoDia(dia, c).map((s) => ({ ...s, rotulo: TIPOS[s.tipo], ...(doDia[s.id] || {}) }));
  const amanha = planoDoDia(new Date(Date.parse(`${dia}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10), c).map((s) => ({ hora: s.hora, formato: s.formato, tipo: s.tipo, rotulo: TIPOS[s.tipo] }));
  return { config: c, metaOk: meta.configurado(), intensidades: Object.fromEntries(Object.entries(INTENSIDADES).map(([k, v]) => [k, v.nome])), hoje, amanha, rodando };
}
