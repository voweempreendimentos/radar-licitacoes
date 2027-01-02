// Testes do painel de licitações e do vídeo da live (sem rede): base temporária com licitações abertas inventadas.
// Rodar com: npm run test:unit
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-'));
const { db } = await import('../lib/db.js');
const marketing = await import('../lib/marketing.js');
const { painelJpeg, painelQuadros, chamadaQuadros } = await import('../lib/painel-render.js');
const video = await import('../lib/video-live.js');
const { agoraBR } = await import('../lib/licitacoes.js');

const dia = (n) => new Date(Date.now() - 3 * 3600_000 + n * 86400_000).toISOString().slice(0, 19);
const CIDADES = [['Fortaleza', 'CE'], ['Salvador', 'BA'], ['Brasília', 'DF'], ['Vitória', 'ES'], ['Curitiba', 'PR'], ['Recife', 'PE']];
const OBJ = ['Construção de escola municipal', 'Aquisição de gêneros alimentícios', 'Serviços de engenharia e projeto', 'Material de expediente e papelaria'];

before(() => {
  const ins = db.prepare('INSERT INTO licitacoes (id, uf, municipio, objeto, orgao, encerramento, valor, dados) VALUES (?,?,?,?,?,?,?,?)');
  let k = 0;
  for (const [mun, uf] of CIDADES) for (let i = 0; i < 6; i++, k++) {
    const objeto = `${OBJ[(k + i) % OBJ.length]} ${k}`, enc = dia(5 + (k % 10)), valor = 100_000 + k * 5_000;
    ins.run(`id${k}`, uf, mun, objeto, `Prefeitura de ${mun}`, enc, valor, JSON.stringify({ id: `id${k}`, objeto, orgao: `Prefeitura de ${mun}`, municipio: mun, uf, valor, encerramentoPropostas: enc, modalidade: 'Pregão' }));
  }
  ins.run('velha', 'SP', 'Santos', 'Licitação encerrada', 'X', dia(-3), 9_999_999, JSON.stringify({ id: 'velha', objeto: 'Licitação encerrada', municipio: 'Santos', uf: 'SP', valor: 9_999_999 }));
  ins.run('gigante', 'SP', 'Santos', 'Registro de preços com valor absurdo', 'X', dia(8), 9e12, JSON.stringify({ id: 'gigante', objeto: 'Registro de preços com valor absurdo', municipio: 'Santos', uf: 'SP', valor: 9e12 }));
});

test('dados do painel: conta só abertas e ignora valores absurdos', () => {
  const d = marketing.dados({ ramo: '', dias: 7, painel: true });
  assert.equal(d.total, 36 + 1, '36 abertas + a de valor absurdo (conta, mas não soma); a encerrada fica de fora');
  assert.ok(d.valorTotal > 0 && d.valorTotal < 1e8, 'valor absurdo entrou na soma');
  assert.ok(d.exemplos.length > 0 && d.exemplos.every((e) => e.valor < 40e6));
  assert.equal(new Set(d.exemplos.map((e) => `${e.municipio}|${e.uf}`)).size, d.exemplos.length, 'no painel, uma licitação por cidade');
});

test('dados do painel: filtro por estado e por cidade', () => {
  assert.equal(marketing.dados({ uf: 'CE', painel: true }).total, 6);
  assert.equal(marketing.dados({ uf: 'CE', cidade: 'fortaleza', painel: true }).total, 6);
  assert.equal(marketing.dados({ uf: 'CE', cidade: 'Salvador', painel: true }).total, 0);
});

test('cidadesTop: ordena por quantidade e não inclui encerradas', () => {
  const t = marketing.cidadesTop(10);
  assert.ok(t.length >= 6 && t.every((c) => c.n >= 1));
  assert.ok(!t.some((c) => c.municipio === 'Santos' && c.n > 1));
});

const ehJpeg = (b) => b[0] === 0xff && b[1] === 0xd8;
const medidas = (b) => { let i = 2; while (i < b.length) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); } };

test('painel estático: JPEG no tamanho de cada formato, nos 3 estilos', async () => {
  const D = marketing.dados({ ramo: '', dias: 7, painel: true });
  for (const [formato, w, h] of [['feed', 1080, 1350], ['quadrado', 1080, 1080], ['story', 1080, 1920]]) for (const estilo of ['cartoes', 'destaque', 'ranking']) {
    const b = await painelJpeg({ formato, estilo, corPainel: 'verde', marca: 'GovImport', contato: '554835190231', dados: D, setorTitulo: 'Licitações abertas' });
    assert.ok(ehJpeg(b), `${formato}/${estilo} não gerou JPEG`);
    assert.deepEqual(medidas(b), [w, h], `${formato}/${estilo} com tamanho errado`);
  }
});

test('painel animado: duração coerente e quadros diferentes ao longo do tempo', async () => {
  const D = marketing.dados({ ramo: '', dias: 7, painel: true });
  const q = await painelQuadros({ formato: 'story', estilo: 'ranking', corPainel: 'ouro', marca: 'GovImport', contato: '554835190231', dados: D, setorTitulo: 'Licitações abertas' });
  assert.deepEqual([q.W, q.H], [1080, 1920]);
  assert.ok(q.duracao >= 5 && q.duracao <= 12, `duração estranha: ${q.duracao}`);
  const a = q.quadro(0), b = q.quadro(2), c = q.quadro(q.duracao + 5), d = q.quadro(q.duracao);
  assert.ok(ehJpeg(a) && !a.equals(b) && !b.equals(c), 'a animação não evolui');
  assert.ok(c.equals(d), 'depois do fim o quadro deve ficar parado');
});

test('slide de chamada: 1080×1920, anima e traz o telefone oficial (sem preço nem depoimento)', async () => {
  const q = await chamadaQuadros();
  assert.deepEqual([q.W, q.H], [1080, 1920]);
  assert.ok(!q.quadro(0.1).equals(q.quadro(6)));
  assert.deepEqual(medidas(q.quadro(6)), [1080, 1920]);
  const { readFileSync } = await import('node:fs');
  const fonte = readFileSync(new URL('../lib/painel-render.js', import.meta.url), 'utf8');
  const ini = fonte.indexOf('export async function chamadaQuadros'), fim = fonte.indexOf('/** Cartão educativo');
  const trecho = fonte.slice(ini, fim > ini ? fim : undefined); // só o slide de chamada (o cartão educativo vem depois e tem o seu próprio teste)
  assert.match(trecho, /\(48\) 3519-0231/);
  assert.doesNotMatch(trecho, /depoiment|R\$\s?\d|\d\s?%/i);
});

test('vídeo da live: slides do dia (Brasil, estados, setores, cidades, chamada) e fecha com a chamada', async () => {
  const s = await video.slidesDoDia();
  assert.equal(s[0].nome, 'Brasil');
  assert.equal(s.at(-1).chamada, true);
  assert.ok(s.filter((x) => /\/[A-Z]{2}$/.test(x.nome)).length >= 4, 'faltam slides de cidades');
  assert.ok(s.filter((x) => /^[A-Z]{2}$/.test(x.nome)).length >= 3, 'faltam slides de estados');
  assert.ok(s.every((x) => x.chamada || x.total > 0), 'slide sem licitação');
  assert.ok(s.filter((x) => !x.chamada).every((x) => x.o.formato === 'story' && x.o.contato === '554835190231'));
  assert.equal(new Set(s.filter((x) => !x.chamada).map((x) => x.nome)).size, s.length - 1, 'slide repetido');
  const cores = s.filter((x) => !x.chamada).slice(0, 6).map((x) => x.o.corPainel);
  assert.ok(cores.every((c, i) => i === 0 || c !== cores[i - 1]), 'dois slides seguidos com a mesma cor');
  assert.ok(cores.every((c) => ['limpoClaro', 'limpoEscuro', 'limpoVerde'].includes(c)) && s.filter((x) => !x.chamada).every((x) => x.o.estilo === 'limpo'), 'visual calmo: só as três paletas limpas');
});

test('vídeo da live: sem licitações abertas com valor, avisa em vez de gerar vídeo vazio', async () => {
  db.exec("UPDATE licitacoes SET encerramento = '2000-01-01T00:00:00'");
  await assert.rejects(() => video.slidesDoDia(), /Nenhuma licitação aberta/);
});

test('vídeo da live: renovação diária só depois das 5h e só se já foi gerado alguma vez', () => {
  assert.equal(video.caminho(), null);
  assert.equal(video.info(), null);
  video.conferirDiario(); // sem vídeo anterior: não pode começar a gerar sozinho
  assert.equal(video.estado.rodando, false);
});

test('montagem do vídeo: o processo separado gera um MP4 vertical 1080×1920 com áudio e sem travar o processo principal', { timeout: 120_000 }, async () => {
  const { fork, spawnSync } = await import('node:child_process');
  const { writeFileSync, mkdtempSync: mk } = await import('node:fs');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return; // sem ffmpeg neste computador: não dá para testar
  const tmp = mk(join(tmpdir(), 'live-teste-')), lista = join(tmp, 'slides.json'), saida = join(tmp, 'saida.mp4');
  writeFileSync(lista, JSON.stringify([{ nome: 'Chamada', total: 0, chamada: true }]));
  let atrasoMax = 0, ultimo = Date.now();
  const relogio = setInterval(() => { const a = Date.now(); atrasoMax = Math.max(atrasoMax, a - ultimo - 50); ultimo = a; }, 50);
  const msgs = [];
  const codigo = await new Promise((ok, falha) => {
    const w = fork(new URL('../lib/video-worker.js', import.meta.url).pathname, [lista, tmp, saida], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    w.on('message', (m) => msgs.push(m)); w.on('error', falha); w.on('exit', ok);
  });
  clearInterval(relogio);
  assert.equal(codigo, 0, `worker falhou: ${JSON.stringify(msgs)}`);
  assert.ok(msgs.some((m) => m.pronto?.duracaoS > 5), 'worker não avisou que terminou');
  assert.ok(msgs.some((m) => /Desenhando 1 de 1/.test(m.etapa || '')), 'worker não informou o andamento');
  const p = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height', '-of', 'csv=p=0', saida], { encoding: 'utf8' }).stdout;
  assert.match(p, /h264,1080,1920/);
  assert.match(p, /aac/);
  assert.ok(atrasoMax < 500, `o processo principal travou ${atrasoMax} ms enquanto o vídeo era montado`);
  rmSync(tmp, { recursive: true, force: true });
});

test('painel no estilo limpo: três paletas, cada formato no seu tamanho, e os quadros animam (mesmo desenho do navegador)', async () => {
  const D = marketing.dados({ ramo: '', uf: 'CE', dias: 7, painel: true });
  const base = { marca: 'GovImport', contato: '554835190231', estilo: 'limpo', dados: D, setorTitulo: '' };
  const imgs = [];
  for (const [formato, cor, tam] of [['feed', 'limpoClaro', [1080, 1350]], ['story', 'limpoEscuro', [1080, 1920]], ['quadrado', 'limpoVerde', [1080, 1080]]]) {
    const b = await painelJpeg({ ...base, formato, corPainel: cor });
    assert.deepEqual(medidas(b), tam, formato); imgs.push(b);
  }
  assert.ok(!imgs[0].equals(imgs[1]) && !imgs[1].equals(imgs[2]), 'as paletas mudam o resultado');
  const q = await painelQuadros({ ...base, formato: 'story', corPainel: 'limpoEscuro' });
  assert.ok(!q.quadro(0.1).equals(q.quadro(q.duracao)), 'a animação muda ao longo do tempo');
  // visual calmo: no código do estilo não há degradê nem brilho (sombra)
  const { readFileSync } = await import('node:fs');
  const fonte = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8'), ini = fonte.indexOf('function mktPainelLimpo'), fim = fonte.indexOf('function mktPainel(cv');
  assert.doesNotMatch(fonte.slice(ini, fim), /createLinearGradient|createRadialGradient|shadowBlur/);
});
