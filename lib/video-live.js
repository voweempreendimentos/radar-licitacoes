// Vídeo vertical (story 9:16) para live "infinita": todas as licitações abertas hoje (Brasil + estados com mais licitações),
// com animação, transição suave e fechamento que emenda no começo (dá para repetir sem corte). Regerado todos os dias.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DATA_DIR } from './db.js';
import * as marketing from './marketing.js';
import { painelQuadros } from './painel-render.js';
import { agoraBR } from './licitacoes.js';

const PASTA = path.join(DATA_DIR, 'live'), ARQ = path.join(PASTA, 'abertas-story.mp4'), META = path.join(PASTA, 'abertas-story.json');
const FPS = 30, FADE = 0.7, UFS_NO_VIDEO = 5;
const CORES = ['ouro', 'verde', 'ciano', 'roxo', 'laranja', 'vinho', 'turquesa', 'marinhoLaranja', 'rubi', 'lima'];
const ESTILOS = ['destaque', 'cartoes', 'ranking'];
export const estado = { rodando: false, etapa: '', erro: null, inicio: null };
export const caminho = () => (fs.existsSync(ARQ) ? ARQ : null);
export function info() {
  try { return { ...JSON.parse(fs.readFileSync(META, 'utf8')), tamanhoMB: Math.round(fs.statSync(ARQ).size / 1048576 * 10) / 10 }; } catch { return null; }
}

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const rodar = (args, entrada) => new Promise((ok, falha) => {
  const p = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] }); let err = '';
  p.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  p.on('error', (e) => falha(new Error(`ffmpeg indisponível: ${e.message}`)));
  p.on('close', (c) => (c === 0 ? ok() : falha(new Error(`ffmpeg falhou: ${err.trim().split('\n').pop()}`))));
  if (entrada) entrada(p.stdin).catch((e) => { p.kill(); falha(e); }); else p.stdin.end();
});

async function clipe(arquivo, slide, { so0 = false } = {}) {
  const q = await painelQuadros(slide.o), total = so0 ? Math.round(FADE * FPS) : Math.ceil(q.duracao * FPS);
  const base0 = so0 ? q.quadro(0) : null;
  await rodar(['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-an', arquivo],
    async (stdin) => {
      for (let i = 0; i < total; i++) {
        const buf = so0 ? base0 : q.quadro(i / FPS);
        if (!stdin.write(buf)) await new Promise((r) => stdin.once('drain', r));
        if (i % 20 === 0) await new Promise((r) => setImmediate(r)); // deixa o servidor respirar
      }
      stdin.end();
    });
  return total / FPS;
}

/** Monta os slides do dia: Brasil + estados com mais licitações abertas (com valor estimado) */
export function slidesDoDia() {
  const dia = Math.floor(Date.parse(`${agoraBR().slice(0, 10)}T00:00:00Z`) / 86400_000);
  const base = { formato: 'story', marca: 'GovImport', contato: '554835190231' };
  const br = marketing.dados({ ramo: '', dias: 7, painel: true });
  if (!br.total) throw new Error('Nenhuma licitação aberta com valor estimado hoje. Aguarde a base carregar.');
  const porUf = marketing.UFS_LISTA ? marketing.UFS_LISTA : ['SP', 'MG', 'RS', 'PR', 'SC', 'BA', 'RJ', 'GO', 'PE', 'CE', 'PA', 'MT', 'MS', 'ES', 'MA', 'PI', 'RN', 'PB', 'AL', 'SE', 'TO', 'AM', 'RO', 'AC', 'AP', 'RR', 'DF'];
  const ufs = porUf.map((uf) => ({ uf, D: marketing.dados({ ramo: '', uf, dias: 7, painel: true }) })).filter((x) => x.D.total > 0).sort((a, b) => b.D.total - a.D.total).slice(0, UFS_NO_VIDEO);
  const lista = [{ nome: 'Brasil', D: br }, ...ufs.map((x) => ({ nome: x.uf, D: x.D }))];
  return lista.map((s, i) => ({ nome: s.nome, total: s.D.total, o: { ...base, corPainel: CORES[(dia + i) % CORES.length], estilo: ESTILOS[(dia + i) % ESTILOS.length], dados: s.D, setorTitulo: 'Licitações abertas' } }));
}

export async function gerar() {
  if (estado.rodando) return estado;
  Object.assign(estado, { rodando: true, etapa: 'Preparando…', erro: null, inicio: Date.now() });
  const tmp = fs.mkdtempSync(path.join(DATA_DIR, 'live-tmp-'));
  try {
    fs.mkdirSync(PASTA, { recursive: true });
    const slides = slidesDoDia(), arquivos = [], dur = [];
    for (let i = 0; i < slides.length; i++) {
      estado.etapa = `Desenhando ${i + 1} de ${slides.length} (${slides[i].nome})…`;
      const f = path.join(tmp, `s${i}.mp4`); dur.push(await clipe(f, slides[i])); arquivos.push(f);
    }
    const fim = path.join(tmp, 'fim.mp4'); dur.push(await clipe(fim, slides[0], { so0: true })); arquivos.push(fim); // emenda no começo
    estado.etapa = 'Juntando com transições…';
    const entradas = arquivos.flatMap((f) => ['-i', f]);
    let filtro = '', anterior = '[0:v]', acum = dur[0];
    for (let i = 1; i < arquivos.length; i++) {
      const off = (acum - FADE).toFixed(3), rot = i === arquivos.length - 1 ? '[v]' : `[x${i}]`;
      filtro += `${anterior}[${i}:v]xfade=transition=fade:duration=${FADE}:offset=${off}${rot};`; anterior = rot; acum += dur[i] - FADE;
    }
    const saida = path.join(tmp, 'saida.mp4');
    await rodar(['-y', '-v', 'error', ...entradas, '-f', 'lavfi', '-t', acum.toFixed(2), '-i', 'anullsrc=r=48000:cl=stereo', '-filter_complex', filtro.replace(/;$/, ''), '-map', '[v]', '-map', `${arquivos.length}:a`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-c:a', 'aac', '-b:a', '96k', '-shortest', '-movflags', '+faststart', saida]);
    fs.renameSync(saida, ARQ);
    fs.writeFileSync(META, JSON.stringify({ geradoEm: new Date().toISOString(), duracaoS: Math.round(acum), slides: slides.map((s) => ({ nome: s.nome, total: s.total })) }));
    estado.etapa = 'Pronto';
  } catch (e) { estado.erro = e.message; estado.etapa = 'Falhou'; console.error('[video-live]', e.message); }
  finally { estado.rodando = false; fs.rmSync(tmp, { recursive: true, force: true }); }
  return estado;
}

/** Regera sozinho uma vez por dia (depois das 5h) */
export function conferirDiario() {
  if (estado.rodando) return;
  const i = info(), hora = Number(agoraBR().slice(11, 13));
  if (hora < 5 || !i) return; // só mantém atualizado o vídeo que o administrador já pediu pela primeira vez
  if (Date.now() - new Date(i.geradoEm).getTime() > 20 * 3600_000) gerar();
}
