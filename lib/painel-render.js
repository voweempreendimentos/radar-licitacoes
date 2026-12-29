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
