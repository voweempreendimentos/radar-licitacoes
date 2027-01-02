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
  vm.runInContext(`${codigo}\n;globalThis.__painel = { mktPainel, MKT_FORMATOS, MKT_LIMPO };`, ctx, { filename: 'painel-app.js' });
  const { mktPainel, MKT_FORMATOS, MKT_LIMPO } = ctx.__painel;
  return { createCanvas, mktPainel, MKT_FORMATOS, MKT_LIMPO };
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

/** Slide fixo de chamada (para fechar o ciclo do vídeo da live e dos reels): marca, três razões e o WhatsApp. Visual calmo: fundo liso e uma cor de destaque. Sem preço, sem depoimento, sem número de clientes. */
export async function chamadaQuadros({ contato = '(48) 3519-0231', marca = 'GovImport' } = {}) {
  pronto ||= iniciar().catch((e) => { pronto = null; throw e; });
  const { createCanvas, MKT_LIMPO } = await pronto;
  const { loadImage } = await import('@napi-rs/canvas');
  const logo = await loadImage(path.join(RAIZ, 'public', 'logo-govimport.png'));
  const C = MKT_LIMPO.limpoEscuro, W = 1080, H = 1920, duracao = 8, F = 'Inter, system-ui, Arial, sans-serif', cv = createCanvas(W, H), ctx = cv.getContext('2d');
  const quebra = (txt, max) => { const out = []; let l = ''; for (const w of txt.split(' ')) { const t = l ? `${l} ${w}` : w; if (ctx.measureText(t).width > max && l) { out.push(l); l = w; } else l = t; } if (l) out.push(l); return out; };
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  const fase = (t, ini) => { const p = Math.min(1, Math.max(0, (t - ini) / 0.6)); return 1 - (1 - p) ** 3; };
  const razoes = ['Cadastramos a sua empresa nas plataformas de compras', 'Achamos as licitações certas para o seu ramo', 'Montamos e enviamos a proposta e acompanhamos a disputa'];
  const quadro = (t) => {
    ctx.globalAlpha = 1; ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H); ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const mostra = (ini, fn) => { const e = fase(t, ini); ctx.save(); ctx.globalAlpha = e; ctx.translate(0, (1 - e) * 28); fn(); ctx.restore(); };
    mostra(0.2, () => { ctx.fillStyle = C.ink; ctx.font = `800 40px ${F}`; ctx.fillText(marca, 76, 150); const w = ctx.measureText(marca).width; ctx.fillStyle = C.acc; ctx.beginPath(); ctx.arc(76 + w + 18, 141, 7, 0, Math.PI * 2); ctx.fill(); });
    mostra(0.5, () => { ctx.fillStyle = C.ink; ctx.font = `800 112px ${F}`; quebra('Quer vender para o governo?', W - 152).forEach((l, i) => ctx.fillText(l, 76, 420 + i * 124)); });
    mostra(1.0, () => { ctx.fillStyle = C.mut; ctx.font = `500 46px ${F}`; quebra('Nós cuidamos de toda a sua participação em licitações.', W - 152).forEach((l, i) => ctx.fillText(l, 76, 730 + i * 62)); });
    razoes.forEach((tx, i) => mostra(1.6 + i * 0.5, () => {
      const y = 890 + i * 190; ctx.fillStyle = C.linha; ctx.fillRect(76, y, W - 152, 2);
      ctx.fillStyle = C.acc; ctx.font = `800 52px ${F}`; ctx.fillText(`0${i + 1}`, 76, y + 102);
      ctx.fillStyle = C.ink; ctx.font = `600 40px ${F}`; const ls = quebra(tx, W - 152 - 150); const y0 = y + 92 - (ls.length - 1) * 26 + 6; ls.forEach((l, k) => ctx.fillText(l, 76 + 130, y0 + k * 52));
    }));
    mostra(3.4, () => { // botão do WhatsApp (pulsa de leve)
      const pulso = 1 + Math.sin(Math.max(0, t - 4) * 3.2) * 0.01; ctx.save(); ctx.translate(W / 2, 1600); ctx.scale(pulso, pulso); ctx.translate(-W / 2, -1600);
      ctx.fillStyle = C.btn; rr(76, 1510, W - 152, 180, 90); ctx.fill();
      ctx.fillStyle = C.btnTxt; ctx.textAlign = 'center'; ctx.font = `600 36px ${F}`; ctx.fillText('Fale com a gente no WhatsApp', W / 2, 1576); ctx.font = `800 76px ${F}`; ctx.fillText(contato, W / 2, 1656); ctx.textAlign = 'left'; ctx.restore();
    });
    mostra(4.2, () => { const lh = 76, lw = Math.round(lh * logo.width / logo.height), topo = 1920 - 56 - lh - 16; ctx.fillStyle = C.caixa; rr(W - 76 - lw - 16, topo, lw + 16, lh + 16, 16); ctx.fill(); ctx.drawImage(logo, W - 76 - lw - 8, topo + 8, lw, lh);
      ctx.fillStyle = C.mut; ctx.font = `500 26px ${F}`; ctx.fillText('Assessoria em licitações e importação', 76, topo + (lh + 16) / 2 + 9); });
    return cv.toBuffer('image/jpeg', 88);
  };
  return { W, H, duracao, quadro };
}

/** Cartão educativo (dica): marca, título, até 4 pontos numerados e o WhatsApp. Mesmo visual calmo do painel. Sem preço, sem depoimento, sem número de clientes. Devolve JPEG. */
const APELIDO_PALETA = { claro: 'limpoClaro', escuro: 'limpoEscuro', verde: 'limpoVerde' };
export const paletasDoCartao = () => Object.keys(APELIDO_PALETA);
export async function cartaoJpeg({ formato = 'feed', selo = 'DICA', titulo = '', pontos = [], fecho = '', contato = '(48) 3519-0231', marca = 'GovImport', paleta = 'claro' } = {}) {
  pronto ||= iniciar().catch((e) => { pronto = null; throw e; });
  const { createCanvas, MKT_FORMATOS, MKT_LIMPO } = await pronto;
  const { loadImage } = await import('@napi-rs/canvas');
  const logo = await loadImage(path.join(RAIZ, 'public', 'logo-govimport.png'));
  const [W, H] = MKT_FORMATOS[formato] || MKT_FORMATOS.feed, C = MKT_LIMPO[APELIDO_PALETA[paleta] || 'limpoClaro'], M = 76;
  const T = H >= 1800 ? { topo: 120, tit: 92, ponto: 40, gap: 0, cta: 150, logo: 76 } : H >= 1300 ? { topo: 84, tit: 68, ponto: 34, gap: 0, cta: 128, logo: 76 } : { topo: 70, tit: 58, ponto: 30, gap: 0, cta: 112, logo: 70 };
  const F = 'Inter, system-ui, Arial, sans-serif', cv = createCanvas(W, H), ctx = cv.getContext('2d');
  const quebra = (txt, max) => { const out = []; let l = ''; for (const w of String(txt).split(' ')) { const t = l ? `${l} ${w}` : w; if (ctx.measureText(t).width > max && l) { out.push(l); l = w; } else l = t; } if (l) out.push(l); return out; };
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H); ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  // rodapé e botão, de baixo para cima
  const lh = T.logo, lw = Math.round(lh * logo.width / logo.height), yRod = H - 56 - lh - 16, yCta = yRod - 30 - T.cta;
  ctx.fillStyle = C.caixa; rr(W - M - lw - 16, yRod, lw + 16, lh + 16, 16); ctx.fill(); ctx.drawImage(logo, W - M - lw - 8, yRod + 8, lw, lh);
  ctx.fillStyle = C.mut; ctx.font = `500 ${T.ponto - 6}px ${F}`; ctx.fillText('Assessoria em licitações e importação', M, yRod + (lh + 16) / 2 + 9);
  ctx.fillStyle = C.btn; rr(M, yCta, W - 2 * M, T.cta, T.cta / 2); ctx.fill();
  ctx.fillStyle = C.btnTxt; ctx.textAlign = 'center'; ctx.font = `600 ${T.ponto - 2}px ${F}`; ctx.fillText('Fale com a gente no WhatsApp', W / 2, yCta + T.cta * 0.34);
  ctx.font = `800 ${Math.round(T.ponto * 1.6)}px ${F}`; ctx.fillText(contato, W / 2, yCta + T.cta * 0.82); ctx.textAlign = 'left';
  // marca e rótulo
  ctx.fillStyle = C.ink; ctx.font = `800 40px ${F}`; ctx.fillText(marca, M, T.topo); const wm = ctx.measureText(marca).width;
  ctx.fillStyle = C.acc; ctx.beginPath(); ctx.arc(M + wm + 18, T.topo - 9, 7, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = C.mut; ctx.font = `600 26px ${F}`; ctx.textAlign = 'right'; ctx.fillText(String(selo).toUpperCase(), W - M, T.topo - 4); ctx.textAlign = 'left';
  // título
  ctx.font = `800 ${T.tit}px ${F}`; const lt = quebra(titulo, W - 2 * M); let y = T.topo + 70 + T.tit;
  ctx.fillStyle = C.ink; lt.forEach((l, i) => ctx.fillText(l, M, y + i * T.tit * 1.12)); y += (lt.length - 1) * T.tit * 1.12 + 44;
  // pontos: número em destaque, texto ao lado, traço fino entre eles (o que não couber fica de fora)
  ctx.font = `500 ${T.ponto - 4}px ${F}`; const lf = fecho ? quebra(fecho, W - 2 * M) : [], reserva = lf.length ? lf.length * (T.ponto - 4) * 1.35 + 24 : 0, limite = yCta - 28 - reserva;
  for (const [i, tx] of pontos.slice(0, 4).entries()) {
    ctx.font = `600 ${T.ponto}px ${F}`; const ls = quebra(tx, W - 2 * M - 110), h = Math.max(T.ponto * 1.3 * 2 + 40, ls.length * T.ponto * 1.3 + 44);
    if (y + h > limite) break;
    ctx.fillStyle = C.linha; ctx.fillRect(M, y, W - 2 * M, 2);
    ctx.fillStyle = C.acc; ctx.font = `800 ${T.ponto + 14}px ${F}`; ctx.fillText(String(i + 1), M, y + h / 2 + (T.ponto + 14) * 0.35);
    ctx.fillStyle = C.ink; ctx.font = `600 ${T.ponto}px ${F}`; const y0 = y + h / 2 - ((ls.length - 1) * T.ponto * 1.3) / 2 + T.ponto * 0.34; ls.forEach((l, k) => ctx.fillText(l, M + 80, y0 + k * T.ponto * 1.3));
    y += h;
  }
  if (lf.length) { ctx.fillStyle = C.linha; ctx.fillRect(M, y, W - 2 * M, 2); ctx.fillStyle = C.mut; ctx.font = `500 ${T.ponto - 4}px ${F}`; lf.forEach((l, k) => ctx.fillText(l, M, y + 16 + (T.ponto - 4) + k * (T.ponto - 4) * 1.35)); }
  return cv.toBuffer('image/jpeg', 90);
}
