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
