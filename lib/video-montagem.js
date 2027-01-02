// Montagem do vídeo (desenha os quadros e junta com ffmpeg). Não usa o banco: roda num processo separado (lib/video-worker.js),
// para o desenho dos quadros e o ffmpeg não travarem o site.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { painelQuadros, chamadaQuadros } from './painel-render.js';

const FPS = 30, FADE = 0.7;
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const rodar = (args, entrada) => new Promise((ok, falha) => {
  const p = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] }); let err = '';
  p.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  p.on('error', (e) => falha(new Error(`ffmpeg indisponível: ${e.message}`)));
  p.on('close', (c) => (c === 0 ? ok() : falha(new Error(`ffmpeg falhou: ${err.trim().split('\n').pop()}`))));
  if (entrada) entrada(p.stdin).catch((e) => { p.kill(); falha(e); }); else p.stdin.end();
});

async function clipe(arquivo, slide, { so0 = false } = {}) {
  const q = slide.chamada ? await chamadaQuadros({ contato: '(48) 3519-0231' }) : await painelQuadros(slide.o), total = so0 ? Math.round(FADE * FPS) : Math.ceil(q.duracao * FPS);
  const base0 = so0 ? q.quadro(0) : null;
  await rodar(['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-an', arquivo],
    async (stdin) => {
      for (let i = 0; i < total; i++) {
        const buf = so0 ? base0 : q.quadro(i / FPS);
        if (!stdin.write(buf)) await new Promise((r) => stdin.once('drain', r));
      }
      stdin.end();
    });
  return total / FPS;
}


/** Monta o MP4 final em `saida` a partir dos slides; `aviso(texto)` recebe o andamento. Devolve { duracaoS } */
export async function montar(slides, tmp, saida, aviso = () => {}, { emenda = true } = {}) {
  const arquivos = [], dur = [];
  for (let i = 0; i < slides.length; i++) {
    aviso(`Desenhando ${i + 1} de ${slides.length} (${slides[i].nome})…`);
    const f = path.join(tmp, `s${i}.mp4`); dur.push(await clipe(f, slides[i])); arquivos.push(f);
  }
  if (emenda) { const fim = path.join(tmp, 'fim.mp4'); dur.push(await clipe(fim, slides[0], { so0: true })); arquivos.push(fim); } // emenda no começo (live); reel termina no último slide
  if (arquivos.length < 2) throw new Error('O vídeo precisa de pelo menos dois trechos.');
  aviso('Juntando com transições…');
  const entradas = arquivos.flatMap((f) => ['-i', f]);
  let filtro = '', anterior = '[0:v]', acum = dur[0];
  for (let i = 1; i < arquivos.length; i++) {
    const off = (acum - FADE).toFixed(3), rot = i === arquivos.length - 1 ? '[v]' : `[x${i}]`;
    filtro += `${anterior}[${i}:v]xfade=transition=fade:duration=${FADE}:offset=${off}${rot};`; anterior = rot; acum += dur[i] - FADE;
  }
  await rodar(['-y', '-v', 'error', ...entradas, '-f', 'lavfi', '-t', acum.toFixed(2), '-i', 'anullsrc=r=48000:cl=stereo', '-filter_complex', filtro.replace(/;$/, ''), '-map', '[v]', '-map', `${arquivos.length}:a`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-c:a', 'aac', '-b:a', '96k', '-shortest', '-movflags', '+faststart', saida]);
  return { duracaoS: Math.round(acum) };
}
