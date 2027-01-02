// Teste das telas no navegador de verdade (Playwright): sobe o servidor com um banco temporário, entra como administrador,
// abre cada tela no computador e no celular e falha se houver erro de JavaScript, tela em branco, caixa de erro ou rolagem lateral.
// Precisa do Playwright instalado (se não houver, o teste é pulado). Rodar com: npm run test:telas
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { execSync } from 'node:child_process';

const DIR = mkdtempSync(join(tmpdir(), 'radar-telas-'));
process.env.DATA_DIR = DIR;

function achar() {
  const req = createRequire(import.meta.url);
  for (const tentar of [() => req('playwright'), () => createRequire(`${execSync('npm root -g', { encoding: 'utf8' }).trim()}/`)('playwright')]) { try { return tentar(); } catch { /* tenta o próximo */ } }
  return null;
}
const pw = achar();
const livre = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });

// telas que precisam de um registro específico (licitação, cliente, orçamento…) ou que são só de passagem (login, redefinir senha) ficam de fora
const rotas = [...readFileSync(new URL('../public/app.js', import.meta.url), 'utf8').match(/^const rotas = \{([\s\S]*?)\n\};/m)[1].matchAll(/(\w+):\s*pg\w+/g)].map((m) => m[1]);
const FORA = new Set(['entrar', 'esqueci', 'redefinir', 'licitacao', 'lance', 'cliente', 'orcamento', 'produtos']);
const telas = [...rotas.filter((r) => !FORA.has(r)), 'marketing?aba=peca', 'marketing?aba=campanhas']; // abas do Marketing (a primeira, o piloto automático, é a própria #marketing)

const LARGURA_CELULAR = 390;
let servidor, navegador, base, ctxPc, ctxCel;
const saidaServidor = [];

before(async () => {
  if (!pw) return;
  // banco de teste com um administrador, a base marcada como atualizada (nada de ir ao PNCP) e algumas licitações
  const auth = await import('../lib/auth.js'), { db, setConfig } = await import('../lib/db.js');
  const id = auth.cadastrar({ nome: 'Teste', email: 'tela@teste.com', senha: 'senha12345', aceite: true });
  db.prepare("INSERT INTO sessoes (token, usuario_id, expira) VALUES ('tok-tela', ?, ?)").run(id, new Date(Date.now() + 86400_000).toISOString());
  try { db.prepare("UPDATE usuarios SET termos_aceite = '2099-01-01' WHERE id = ?").run(id); } catch { /* sem a coluna */ }
  setConfig('ultima_sync', new Date().toISOString());
  const ins = db.prepare('INSERT INTO licitacoes (id, uf, municipio, objeto, orgao, encerramento, valor, dados) VALUES (?,?,?,?,?,?,?,?)');
  for (let k = 0; k < 12; k++) {
    const enc = new Date(Date.now() + (5 + k) * 86400_000).toISOString().slice(0, 19), obj = ['Aquisição de material de expediente', 'Construção de escola', 'Serviços de limpeza', 'Gêneros alimentícios'][k % 4] + ` ${k}`;
    ins.run(`t${k}`, ['SC', 'SP', 'BA'][k % 3], ['Araranguá', 'Santos', 'Salvador'][k % 3], obj, `Prefeitura ${k}`, enc, 50_000 + k * 7_000, JSON.stringify({ id: `t${k}`, objeto: obj, orgao: `Prefeitura ${k}`, municipio: ['Araranguá', 'Santos', 'Salvador'][k % 3], uf: ['SC', 'SP', 'BA'][k % 3], valor: 50_000 + k * 7_000, encerramentoPropostas: enc, modalidade: 'Pregão' }));
  }
  const porta = await livre(); base = `http://127.0.0.1:${porta}`;
  servidor = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, PORT: String(porta), DATA_DIR: DIR, SYNC_INTERVAL_MIN: '100000', PROSPECCAO_DESLIGADA: '1', REEQUILIBRIO_DESLIGADO: '1', HISTORICO_DESLIGADO: '1', IMPORTACAO_DESLIGADA: '1', CADASTRO_DESLIGADO: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  servidor.stdout.on('data', (d) => saidaServidor.push(String(d))); servidor.stderr.on('data', (d) => saidaServidor.push(String(d)));
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* ainda subindo */ } await new Promise((r) => setTimeout(r, 250)); }
  navegador = await pw.chromium.launch();
  const novo = (viewport, extra = {}) => navegador.newContext({ viewport, ...extra }).then(async (c) => { await c.addCookies([{ name: 'sid', value: 'tok-tela', url: base }]); return c; });
  ctxPc = await novo({ width: 1280, height: 900 });
  ctxCel = await novo({ width: LARGURA_CELULAR, height: 844 }, { isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
});

after(async () => { await navegador?.close(); servidor?.kill(); setTimeout(() => process.exit(process.exitCode || 0), 300); });

// falhas de rede esperadas (sem internet no teste, serviços externos desligados) não contam como erro da tela
const RUIDO = /Failed to load resource|net::ERR_|favicon|ERR_INTERNET_DISCONNECTED/;

async function abrir(ctx, rota) {
  const p = await ctx.newPage(), problemas = [];
  p.on('pageerror', (e) => problemas.push(`erro de JavaScript: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !RUIDO.test(m.text())) problemas.push(`console.error: ${m.text().slice(0, 200)}`); });
  await p.goto(`${base}/#${rota}`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => { const v = document.querySelector('#view, main, .content') || document.body; return v.innerText.trim().length > 40 && !document.querySelector('.spinner-border:not(.spinner-border-sm)'); }, null, { timeout: 15000 }).catch(() => problemas.push('a tela não terminou de carregar em 15 s'));
  await p.waitForTimeout(500);
  return { p, problemas };
}

for (const rota of telas) {
  for (const [nome, pegar] of [['computador', () => ctxPc], ['celular', () => ctxCel]]) {
    test(`tela #${rota} (${nome})`, { skip: pw ? false : 'Playwright não instalado', timeout: 45_000 }, async () => {
      const { p, problemas } = await abrir(pegar(), rota);
      try {
        const info = await p.evaluate(() => ({ texto: document.body.innerText.trim().length, erros: [...document.querySelectorAll('.alert-danger')].map((e) => e.innerText.trim().slice(0, 160)),
          largura: document.documentElement.scrollWidth, quebrado: [...document.querySelectorAll('img')].filter((i) => i.complete && i.naturalWidth === 0 && i.src && !i.src.startsWith('data:')).map((i) => i.src) }));
        assert.ok(info.texto > 40, 'tela em branco');
        for (const e of info.erros) problemas.push(`caixa de erro na tela: ${e}`);
        if (info.quebrado.length) problemas.push(`imagem quebrada: ${info.quebrado.slice(0, 2).join(', ')}`);
        if (nome === 'celular' && info.largura > LARGURA_CELULAR + 2) problemas.push(`rolagem lateral no celular (conteúdo com ${info.largura}px numa tela de ${LARGURA_CELULAR}px)`); // no emulador a janela "cresce" com o conteúdo: por isso compara com a largura fixa
        assert.deepEqual(problemas, [], `#${rota} (${nome}):\n - ${problemas.join('\n - ')}`);
      } finally { await p.close(); }
    });
  }
}

test('menu em grupos: abre e fecha, lembra a escolha e mostra aberto o grupo da página atual', { skip: pw ? false : 'Playwright não instalado', timeout: 45_000 }, async () => {
  const { p, problemas } = await abrir(ctxPc, 'mercado');
  try {
    const aberto = (g) => p.evaluate((n) => document.querySelector(`#menu .menu-grupo[data-grupo="${n}"]`).getAttribute('aria-expanded') === 'true' && !document.querySelector(`#menu .menu-itens[data-grupo="${n}"]`).classList.contains('fechado'), g);
    assert.equal(await aberto('analisar'), true, 'a página Análise de mercado fica dentro do grupo aberto');
    await p.click('#menu .menu-grupo[data-grupo="analisar"]'); assert.equal(await aberto('analisar'), false, 'fecha ao clicar');
    await p.click('#menu .menu-grupo[data-grupo="organizar"]'); assert.equal(await aberto('organizar'), true, 'abre ao clicar');
    await p.reload(); await p.waitForTimeout(600);
    assert.equal(await aberto('organizar'), true, 'lembra o grupo que o usuário abriu');
    assert.deepEqual(problemas, []);
  } finally { await p.close(); }
});

test('Oportunidades: escolher o estado libera a cidade; trocar de estado zera a cidade', { skip: pw ? false : 'Playwright não instalado', timeout: 45_000 }, async () => {
  const { p, problemas } = await abrir(ctxPc, 'oportunidades');
  const cidade = () => p.evaluate(() => { const s = document.querySelector('#fOpo select[name="ibge"]'); return { desligado: s.disabled, n: s.options.length, valor: s.value }; });
  const cidadesCarregadas = () => p.waitForFunction(() => document.querySelector('#fOpo select[name="ibge"]').options.length > 50, null, { timeout: 10000 });
  try {
    await p.evaluate(() => localStorage.removeItem('opo')); await p.reload(); await p.waitForTimeout(800);
    assert.equal((await cidade()).desligado, true, 'sem estado, a cidade fica desligada');
    await p.selectOption('#fOpo select[name="uf"]', 'SC'); await cidadesCarregadas();
    assert.equal((await cidade()).desligado, false, 'com o estado escolhido, a cidade é liberada');
    const ibge = await p.evaluate(() => [...document.querySelector('#fOpo select[name="ibge"]').options].find((o) => o.textContent === 'Araranguá')?.value);
    assert.equal(ibge, '4201406', 'lista as cidades do estado com o código do IBGE');
    await p.selectOption('#fOpo select[name="ibge"]', ibge); await p.waitForTimeout(600);
    assert.equal((await cidade()).valor, ibge);
    await p.selectOption('#fOpo select[name="uf"]', 'SP'); await cidadesCarregadas();
    assert.equal((await cidade()).valor, '', 'trocar de estado volta para “Todas as cidades”');
    await p.selectOption('#fOpo select[name="uf"]', ''); await p.waitForTimeout(400);
    assert.equal((await cidade()).desligado, true, 'voltando para “Brasil todo”, a cidade desliga');
    assert.deepEqual(problemas, []);
  } finally { await p.evaluate(() => localStorage.removeItem('opo')).catch(() => {}); await p.close(); }
});

test('o servidor não registrou erro de programação durante as telas', { skip: pw ? false : 'Playwright não instalado' }, () => {
  const ruim = saidaServidor.join('').split('\n').filter((l) => /TypeError|ReferenceError|SyntaxError|SqliteError|unhandled|não tratad/i.test(l));
  assert.deepEqual(ruim, [], `o servidor registrou:\n${ruim.slice(0, 5).join('\n')}`);
});
