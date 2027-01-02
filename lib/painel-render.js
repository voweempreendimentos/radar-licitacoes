// Desenha o painel de licitações (o mesmo criativo do Marketing) no servidor, para publicar sozinho todos os dias.
// Reaproveita o código do navegador (public/app.js): lê o trecho do painel e roda aqui com um canvas de verdade, assim os dois nunca ficam diferentes.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pronto = null;

async function iniciar() {
  const { createCanvas, GlobalFonts, Image } = await import('@napi-rs/canvas');
  const fontes = [['Inter-Medium.otf', 'Inter'], ['Inter-SemiBold.otf', 'Inter'], ['Inter-Bold.otf', 'Inter'], ['Inter-ExtraBold.otf', 'Inter'], ['Inter-ExtraBoldItalic.otf', 'Inter'], ['bootstrap-icons.woff', 'bootstrap-icons']];
  for (const [arq, fam] of fontes) GlobalFonts.registerFromPath(path.join(RAIZ, 'fonts', arq), fam);
  const fonte = fs.readFileSync(path.join(RAIZ, 'public', 'app.js'), 'utf8');
  const a = fonte.indexOf('const MKT_UFS ='), b = fonte.indexOf('/** Toca a animação no canvas');
  if (a < 0 || b < a) throw new Error('Não achei o código do painel em public/app.js');
  const { loadImage } = await import('@napi-rs/canvas');
  const logo = await loadImage(path.join(RAIZ, 'public', 'logo-govimport.png'));
  const trecho = fonte.slice(a, b), marca = "const MKT_LOGO = new Image(); MKT_LOGO.src = 'logo-govimport.png';";
  if (!trecho.includes(marca)) throw new Error('A logo do painel mudou em public/app.js: ajuste lib/painel-render.js');
  const codigo = trecho.replace(marca, 'const MKT_LOGO = __logo;');
  const ctx = vm.createContext({ Image, __logo: logo, localStorage: { getItem: () => null, setItem() {} }, console });
  vm.runInContext(`${codigo}\n;globalThis.__painel = { mktPainel, MKT_FORMATOS };`, ctx, { filename: 'painel-app.js' });
  const { mktPainel, MKT_FORMATOS } = ctx.__painel;
  return { createCanvas, mktPainel, MKT_FORMATOS };
}

/** Devolve um JPEG do painel. `o` é o mesmo objeto que o navegador usa (formato, corPainel, marca, contato, dados…) */
export async function painelJpeg(o) {
  pronto ||= iniciar().catch((e) => { pronto = null; throw e; });
  const { createCanvas, mktPainel, MKT_FORMATOS } = await pronto;
  const [W, H] = MKT_FORMATOS[o.formato] || MKT_FORMATOS.feed;
  const cv = createCanvas(W, H);
  mktPainel(cv, { usarFoto: false, logo: true, ...o, modelo: 'painel' }, null);
  return cv.toBuffer('image/jpeg', 90);
}

/** Quadros do painel animado, para montar vídeo: `quadro(t)` devolve um JPEG do instante t (segundos); `duracao` é o tempo da animação mais a pausa final. */
export async function painelQuadros(o) {
  pronto ||= iniciar().catch((e) => { pronto = null; throw e; });
  const { createCanvas, mktPainel, MKT_FORMATOS } = await pronto;
  const [W, H] = MKT_FORMATOS[o.formato] || MKT_FORMATOS.story;
  const cv = createCanvas(W, H), op = { usarFoto: false, logo: true, ...o, modelo: 'painel' };
  const n = mktPainel(cv, op, 0); // devolve quantos elementos entram
  const duracao = 0.4 + Math.max(0, Number(n) - 1) * 0.5 + 0.6 + 4;
  return { W, H, duracao, quadro: (t) => { mktPainel(cv, op, Math.min(t, duracao)); return cv.toBuffer('image/jpeg', 88); } };
}

/** Slide fixo de chamada (para fechar o ciclo do vídeo da live): marca, três razões e o WhatsApp. Sem preço, sem depoimento, sem número de clientes. */
export async function chamadaQuadros({ contato = '(48) 3519-0231', marca = 'GovImport' } = {}) {
  pronto ||= iniciar().catch((e) => { pronto = null; throw e; });
  const { createCanvas } = await pronto;
  const { loadImage } = await import('@napi-rs/canvas');
  const logo = await loadImage(path.join(RAIZ, 'public', 'logo-govimport.png'));
  const W = 1080, H = 1920, duracao = 8, F = 'Inter, system-ui, Arial, sans-serif', cv = createCanvas(W, H), ctx = cv.getContext('2d');
  const quebra = (txt, max) => { const out = []; let l = ''; for (const w of txt.split(' ')) { const t = l ? `${l} ${w}` : w; if (ctx.measureText(t).width > max && l) { out.push(l); l = w; } else l = t; } if (l) out.push(l); return out; };
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  const fase = (t, ini) => { const p = Math.min(1, Math.max(0, (t - ini) / 0.6)); return 1 - (1 - p) ** 3; };
  const razoes = ['Cadastramos a sua empresa nas plataformas de compras', 'Achamos as licitações certas para o seu ramo', 'Montamos e enviamos a proposta, e acompanhamos a disputa'];
  const quadro = (t) => {
    const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#0b3b34'); g.addColorStop(0.55, '#0f766e'); g.addColorStop(1, '#0b3b34');
    ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(251,191,36,.10)'; ctx.beginPath(); ctx.arc(W - 120, 260, 420, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.beginPath(); ctx.arc(60, H - 360, 360, 0, Math.PI * 2); ctx.fill();
    const mostra = (ini, fn) => { const e = fase(t, ini); ctx.save(); ctx.globalAlpha = e; ctx.translate(0, (1 - e) * 36); fn(); ctx.restore(); };
    mostra(0.2, () => { ctx.fillStyle = '#fbbf24'; ctx.font = `800 34px ${F}`; const tx = 'FALE COM A GENTE'; const w = ctx.measureText(tx).width + 56; rr(72, 190, w, 70, 35); ctx.fill(); ctx.fillStyle = '#0b3b34'; ctx.textBaseline = 'middle'; ctx.fillText(tx, 100, 226); });
    mostra(0.5, () => { ctx.fillStyle = '#fff'; ctx.textBaseline = 'alphabetic'; ctx.font = `800 104px ${F}`; quebra('Quer vender para o governo?', W - 144).forEach((l, i) => ctx.fillText(l, 72, 420 + i * 118)); });
    mostra(1.0, () => { ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = `500 48px ${F}`; quebra('Nós cuidamos de toda a sua participação em licitações.', W - 144).forEach((l, i) => ctx.fillText(l, 72, 700 + i * 64)); });
    razoes.forEach((tx, i) => mostra(1.6 + i * 0.5, () => {
      const y = 880 + i * 190; ctx.fillStyle = 'rgba(255,255,255,.10)'; rr(72, y, W - 144, 160, 28); ctx.fill();
      ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(150, y + 80, 36, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#0b3b34'; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(133, y + 81); ctx.lineTo(146, y + 94); ctx.lineTo(169, y + 66); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = `600 40px ${F}`; const ls = quebra(tx, W - 144 - 160 - 40); const y0 = y + 80 - (ls.length - 1) * 26 + 14; ls.forEach((l, k) => ctx.fillText(l, 214, y0 + k * 52));
    }));
    mostra(3.4, () => { // botão do WhatsApp (pulsa de leve)
      const pulso = 1 + Math.sin(Math.max(0, t - 4) * 3.2) * 0.012; ctx.save(); ctx.translate(W / 2, 1620); ctx.scale(pulso, pulso); ctx.translate(-W / 2, -1620);
      ctx.fillStyle = '#fbbf24'; rr(72, 1520, W - 144, 200, 100); ctx.fill();
      ctx.fillStyle = '#0b3b34'; ctx.textAlign = 'center'; ctx.font = `600 38px ${F}`; ctx.fillText('Chame no WhatsApp', W / 2, 1590); ctx.font = `800 82px ${F}`; ctx.fillText(contato, W / 2, 1678); ctx.textAlign = 'left'; ctx.restore();
    });
    mostra(4.2, () => { const lw = 150, lh = Math.round(lw * logo.height / logo.width), topo = 1872 - (lh + 28); ctx.fillStyle = '#fff'; rr(W - 72 - lw - 28, topo, lw + 28, lh + 28, 22); ctx.fill(); ctx.drawImage(logo, W - 72 - lw - 14, topo + 14, lw, lh);
      ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.font = `600 32px ${F}`; ctx.fillText(`${marca} · licitações públicas e importação`, 72, 1846 - 0); });
    return cv.toBuffer('image/jpeg', 88);
  };
  return { W, H, duracao, quadro };
}

/** Cartão educativo (dica): selo, título, até 4 pontos numerados e o WhatsApp. Sem preço, sem depoimento, sem número de clientes. Devolve JPEG. */
const PALETAS_CARTAO = { verde: ['#0b3b34', '#0f766e'], azul: ['#0b1f3f', '#1e40af'], vinho: ['#3b0d1e', '#8a2146'], roxo: ['#27104a', '#5b21b6'], grafite: ['#111827', '#374151'] };
export const paletasDoCartao = () => Object.keys(PALETAS_CARTAO);
export async function cartaoJpeg({ formato = 'feed', selo = 'DICA GOVIMPORT', titulo = '', pontos = [], fecho = '', contato = '(48) 3519-0231', marca = 'GovImport', paleta = 'verde' } = {}) {
  pronto ||= iniciar().catch((e) => { pronto = null; throw e; });
  const { createCanvas, MKT_FORMATOS } = await pronto;
  const { loadImage } = await import('@napi-rs/canvas');
  const logo = await loadImage(path.join(RAIZ, 'public', 'logo-govimport.png'));
  const [W, H] = MKT_FORMATOS[formato] || MKT_FORMATOS.feed;
  // medidas por tamanho de tela (story alto, feed 4:5, quadrado)
  const T = H >= 1800 ? { topo: 170, selo: 70, tit: 84, ponto: 38, carta: 156, gap: 24, cta: 190, logo: 130, fecho: 40 }
    : H >= 1300 ? { topo: 84, selo: 62, tit: 62, ponto: 32, carta: 112, gap: 16, cta: 132, logo: 104, fecho: 34 }
      : { topo: 60, selo: 56, tit: 54, ponto: 28, carta: 92, gap: 12, cta: 112, logo: 84, fecho: 30 };
  const F = 'Inter, system-ui, Arial, sans-serif', cv = createCanvas(W, H), ctx = cv.getContext('2d'), [c0, c1] = PALETAS_CARTAO[paleta] || PALETAS_CARTAO.verde, M = 72;
  const quebra = (txt, max) => { const out = []; let l = ''; for (const w of String(txt).split(' ')) { const t = l ? `${l} ${w}` : w; if (ctx.measureText(t).width > max && l) { out.push(l); l = w; } else l = t; } if (l) out.push(l); return out; };
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, c0); g.addColorStop(0.55, c1); g.addColorStop(1, c0);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(251,191,36,.10)'; ctx.beginPath(); ctx.arc(W - 120, H * 0.12, 400, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.beginPath(); ctx.arc(60, H - 340, 330, 0, Math.PI * 2); ctx.fill();
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  // rodapé (logo + marca) e botão do WhatsApp, de baixo para cima
  const lw = T.logo, lh = Math.round((lw * logo.height) / logo.width), rodapeTopo = H - 44 - (lh + 24), ctaTopo = rodapeTopo - 26 - T.cta;
  ctx.fillStyle = '#fff'; rr(W - M - lw - 24, rodapeTopo, lw + 24, lh + 24, 20); ctx.fill(); ctx.drawImage(logo, W - M - lw - 12, rodapeTopo + 12, lw, lh);
  ctx.fillStyle = 'rgba(255,255,255,.82)'; ctx.font = `600 ${T.ponto - 4}px ${F}`; ctx.fillText(`${marca} · licitações e importação`, M, rodapeTopo + (lh + 24) / 2 + 8);
  ctx.fillStyle = '#fbbf24'; rr(M, ctaTopo, W - 2 * M, T.cta, T.cta / 2); ctx.fill();
  ctx.fillStyle = c0; ctx.textAlign = 'center';
  ctx.font = `600 ${T.ponto}px ${F}`; ctx.fillText('Chame no WhatsApp', W / 2, ctaTopo + T.cta * 0.34);
  ctx.font = `800 ${Math.round(T.ponto * 1.95)}px ${F}`; ctx.fillText(contato, W / 2, ctaTopo + T.cta * 0.82); ctx.textAlign = 'left';
  // selo e título
  ctx.font = `800 ${Math.round(T.selo * 0.5)}px ${F}`; const sw = ctx.measureText(selo).width + 56;
  ctx.fillStyle = '#fbbf24'; rr(M, T.topo, sw, T.selo, T.selo / 2); ctx.fill(); ctx.fillStyle = c0; ctx.fillText(selo, M + 28, T.topo + T.selo * 0.68);
  ctx.fillStyle = '#fff'; ctx.font = `800 ${T.tit}px ${F}`;
  const lt = quebra(titulo, W - 2 * M); let y = T.topo + T.selo + 28 + T.tit;
  lt.forEach((l, i) => ctx.fillText(l, M, y + i * T.tit * 1.12)); y += (lt.length - 1) * T.tit * 1.12 + 36;
  // pontos (o que não couber fica de fora, em vez de sobrepor o botão)
  const lf = fecho ? (ctx.font = `500 ${T.fecho}px ${F}`, quebra(fecho, W - 2 * M)) : [], reservaFecho = lf.length ? lf.length * (T.fecho * 1.3) + 12 : 0, limite = ctaTopo - 20 - reservaFecho;
  ctx.font = `600 ${T.ponto}px ${F}`;
  for (const [i, tx] of pontos.slice(0, 4).entries()) {
    ctx.font = `600 ${T.ponto}px ${F}`;
    const ls = quebra(tx, W - 2 * M - 132 - 28), h = Math.max(T.carta, ls.length * T.ponto * 1.3 + 40);
    if (y + h > limite) break;
    ctx.fillStyle = 'rgba(255,255,255,.10)'; rr(M, y, W - 2 * M, h, 24); ctx.fill();
    const r = Math.round(T.ponto * 0.9); ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(M + 16 + r + 6, y + h / 2, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = c0; ctx.font = `800 ${T.ponto}px ${F}`; ctx.textAlign = 'center'; ctx.fillText(String(i + 1), M + 22 + r, y + h / 2 + T.ponto * 0.35); ctx.textAlign = 'left';
    ctx.fillStyle = '#fff'; ctx.font = `600 ${T.ponto}px ${F}`;
    const y0 = y + h / 2 - ((ls.length - 1) * T.ponto * 1.3) / 2 + T.ponto * 0.34; ls.forEach((l, k) => ctx.fillText(l, M + 132, y0 + k * T.ponto * 1.3));
    y += h + T.gap;
  }
  if (lf.length) { ctx.fillStyle = 'rgba(255,255,255,.88)'; ctx.font = `500 ${T.fecho}px ${F}`; lf.forEach((l, k) => ctx.fillText(l, M, y + T.fecho + k * T.fecho * 1.3)); }
  return cv.toBuffer('image/jpeg', 90);
}
