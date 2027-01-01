// Confere a sintaxe de todo o código (servidor, lib, navegador e testes) sem rodar nada: `npm run check`
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const raiz = new URL('..', import.meta.url).pathname;
const lista = ['server.js', 'public/app.js', 'public/sw.js', ...['lib', 'test', 'scripts'].flatMap((d) => readdirSync(join(raiz, d)).filter((f) => /\.(m?js)$/.test(f)).map((f) => `${d}/${f}`))];
let falhas = 0;
for (const f of lista) {
  const r = spawnSync(process.execPath, ['--check', join(raiz, f)], { encoding: 'utf8' });
  if (r.status !== 0) { falhas++; console.error(`✗ ${f}\n${r.stderr.trim().split('\n').slice(0, 4).join('\n')}`); }
}
console.log(falhas ? `${falhas} arquivo(s) com erro de sintaxe` : `Sintaxe ok em ${lista.length} arquivos`);
process.exit(falhas ? 1 : 0);
