// Processo separado que monta o vídeo da live (iniciado por lib/video-live.js). Roda com prioridade baixa.
import fs from 'node:fs';
import os from 'node:os';
import { montar } from './video-montagem.js';

try { os.setPriority(0, 10); } catch { /* sem permissão: segue com a prioridade normal */ }
const [, , arquivoSlides, tmp, saida] = process.argv;
const enviar = (m) => { if (process.send) process.send(m); };
try {
  const slides = JSON.parse(fs.readFileSync(arquivoSlides, 'utf8'));
  const r = await montar(slides, tmp, saida, (etapa) => enviar({ etapa }));
  enviar({ pronto: r });
  process.exit(0);
} catch (e) { enviar({ erro: e.message }); process.exit(1); }
