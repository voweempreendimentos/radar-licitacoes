// Piloto automático de marketing: plano do dia, regras de marca nos textos, publicação com Meta simulada — sem rede.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-'));
process.env.META_TOKEN = 'token-de-teste';
const { setConfig, getConfig } = await import('../lib/db.js');
const piloto = await import('../lib/piloto.js');
const conteudo = await import('../lib/piloto-conteudo.js');
const painelDiario = await import('../lib/painel-diario.js');
const { verificarTexto } = await import('../lib/agentes-equipe.js');
const { cartaoJpeg } = await import('../lib/painel-render.js');

const SEG = '2027-01-04', SAB = '2027-01-02'; // segunda e sábado
let relogio = `${SEG}T07:00:00`;
const chamadas = [];
const dadosTeste = (total, valorTotal) => ({ rotulo: 'todos os ramos', total, valorTotal, exemplos: [{ municipio: 'ARARANGUA', uf: 'SC', valor: 250000 }, { municipio: 'SAO PAULO', uf: 'SP', valor: 1200000 }] });
const escopos = [
  { nome: 'Brasil', tipo: 'brasil', total: 900, o: { marca: 'GovImport', contato: '554835190231', dados: dadosTeste(900, 55_000_000) } },
  { nome: 'SC', tipo: 'estado', total: 120, o: { marca: 'GovImport', contato: '554835190231', dados: dadosTeste(120, 9_500_000) } },
  { nome: 'Saúde', tipo: 'setor', total: 80, o: { marca: 'GovImport', contato: '554835190231', dados: dadosTeste(80, 7_000_000) } },
  { nome: 'Araranguá/SC', tipo: 'cidade', total: 12, o: { marca: 'GovImport', contato: '554835190231', dados: dadosTeste(12, 800_000) } },
];
Object.assign(piloto._deps, {
  agora: () => relogio,
  escopos: async () => escopos,
  painelJpeg: async (o) => { chamadas.push(['painel', o.formato, o.corPainel]); return Buffer.from('jpg'); },
  cartaoJpeg: async (o) => { chamadas.push(['cartao', o.formato, o.titulo]); return Buffer.from('jpg'); },
  reel: async (s) => { chamadas.push(['reel', s.nome]); return { arquivo: '/tmp/nao-existe.mp4', duracaoS: 20 }; },
  marketing: {
    postarAgora: async (a) => { chamadas.push(['postarAgora', a.formato, a.instagram, a.facebook, a.tiktok]); return { instagram: { id: '1', link: 'https://instagram.com/p/x' } }; },
    postarVideoAgora: async (a) => { chamadas.push(['postarVideo', a.instagram, a.facebook]); return { instagram: { id: '2' } }; },
  },
});
const zerar = () => { chamadas.length = 0; setConfig('mkt_piloto_estado', '{}'); piloto._limparCache(); };
const ligar = (extra = {}) => piloto.salvar({ ativo: true, intensidade: 'normal', inicio: '08:00', fim: '20:00', instagram: true, facebook: true, ...extra }, 'https://radar.exemplo');

test('plano do dia: quantidade por intensidade, horários crescentes dentro da janela e sempre o mesmo para o mesmo dia', () => {
  const c = { ...piloto.config(), inicio: '08:00', fim: '20:00' };
  for (const [k, n] of [['leve', 2], ['normal', 4], ['intenso', 6]]) {
    const p = piloto.planoDoDia(SEG, { ...c, intensidade: k });
    assert.equal(p.length, n);
    assert.equal(p[0].hora, '08:00'); assert.equal(p.at(-1).hora, '20:00');
    assert.deepEqual(p.map((x) => x.hora), [...p.map((x) => x.hora)].sort());
  }
  assert.deepEqual(piloto.planoDoDia(SEG, c), piloto.planoDoDia(SEG, c));
  const tipos = new Set(piloto.planoDoDia(SEG, { ...c, intensidade: 'intenso' }).map((x) => `${x.formato}:${x.tipo}`));
  assert.ok(tipos.size >= 5, 'mistura de formatos e assuntos');
  assert.ok([...tipos].some((t) => t.startsWith('reel')) && [...tipos].some((t) => t.startsWith('story')) && [...tipos].some((t) => t.startsWith('feed')));
});

test('salvar: valida horários e destinos, exige META_TOKEN e desliga a postagem diária antiga', () => {
  assert.throws(() => ligar({ inicio: '10:00', fim: '10:30' }), /pelo menos 1 hora/);
  assert.throws(() => ligar({ instagram: false, facebook: false, tiktok: false }), /Instagram, Facebook/);
  const token = process.env.META_TOKEN; delete process.env.META_TOKEN;
  assert.throws(() => ligar(), /META_TOKEN/);
  process.env.META_TOKEN = token;
  painelDiario.salvar({ ativo: true, hora: '09:00', instagram: true }, 'https://x');
  assert.equal(painelDiario.config().ativo, true);
  const r = ligar();
  assert.equal(r.config.ativo, true);
  assert.equal(painelDiario.config().ativo, false, 'só um dos dois posta');
  assert.throws(() => painelDiario.salvar({ ativo: true, hora: '09:00', instagram: true }, 'https://x'), /piloto automático já está ligado/);
  assert.equal(r.hoje.length, 4);
  assert.ok(r.amanha.length === 4 && r.intensidades.normal);
});

test('publica uma por vez, só depois do horário, com 45 min de intervalo e sem repetir', async () => {
  zerar(); ligar();
  relogio = `${SEG}T07:30:00`;
  assert.equal((await piloto.conferir()).feito, false, 'antes do primeiro horário');
  relogio = `${SEG}T08:05:00`;
  const a = await piloto.conferir();
  assert.equal(a.feito, true); assert.equal(a.slot.i, 0);
  assert.equal((await piloto.conferir()).feito, false, 'intervalo mínimo entre publicações');
  relogio = `${SEG}T08:10:00`; assert.equal((await piloto.conferir()).feito, false);
  relogio = `${SEG}T12:05:00`; // segundo horário: 12:00 (story do setor)
  const b = await piloto.conferir();
  assert.equal(b.feito, true); assert.equal(b.slot.i, 1); assert.equal(b.slot.formato, 'story');
  const st = piloto.estado();
  assert.equal(Object.values(st.slots).filter((s) => s.ok).length, 2);
  assert.equal(chamadas.filter((c) => c[0] === 'postarAgora').length, 3, 'imagem do feed: Instagram + Facebook; story: só Instagram');
  // story: Instagram apenas (nada de Facebook nem TikTok)
  const story = chamadas.find((c) => c[0] === 'postarAgora' && c[1] === 'story');
  assert.deepEqual(story.slice(2), [true, false, false]);
});

test('reel: gera o vídeo e posta como vídeo (Instagram e Facebook)', async () => {
  zerar(); ligar();
  relogio = `${SEG}T16:05:00`; // terceiro horário: 16:00 (reel)
  // dá como perdidos os dois primeiros (mais de 3 h de atraso) e cai direto no reel
  const r = await piloto.conferir();
  assert.equal(r.feito, true); assert.equal(r.slot.formato, 'reel');
  assert.ok(chamadas.some((c) => c[0] === 'reel'));
  assert.deepEqual(chamadas.filter((c) => c[0] === 'postarVideo').map((c) => c.slice(1)), [[true, false], [false, true]], 'um envio por destino');
  const st = piloto.estado().slots;
  assert.equal(st[`${SEG}-0`].perdido, true); assert.equal(st[`${SEG}-1`].perdido, true);
});

test('falha: tenta de novo (10 min depois) e desiste após 3 tentativas, sem travar as próximas', async () => {
  zerar(); ligar();
  const original = piloto._deps.marketing.postarAgora;
  piloto._deps.marketing.postarAgora = async () => { throw new Error('Meta fora do ar'); };
  try {
    relogio = `${SEG}T08:05:00`;
    const a = await piloto.conferir(); assert.equal(a.feito, false); assert.match(a.erro, /Meta fora do ar/);
    relogio = `${SEG}T08:08:00`; assert.equal((await piloto.conferir()).erro, undefined, 'espera 10 min para tentar de novo');
    relogio = `${SEG}T08:20:00`; assert.match((await piloto.conferir()).erro, /Meta/);
    relogio = `${SEG}T08:40:00`; assert.match((await piloto.conferir()).erro, /Meta/);
    assert.equal(piloto.estado().slots[`${SEG}-0`].tentativas, 3);
    relogio = `${SEG}T08:55:00`;
    const depois = await piloto.conferir(); // a primeira esgotou as 3 tentativas: nada acontece até o próximo horário
    assert.equal(depois.feito, false); assert.equal(depois.slot, undefined);
  } finally { piloto._deps.marketing.postarAgora = original; }
  relogio = `${SEG}T12:10:00`; // o segundo horário funciona normalmente
  const ok = await piloto.conferir(); assert.equal(ok.feito, true); assert.equal(ok.slot.i, 1);
});

test('falha no Facebook depois do Instagram: a nova tentativa só repete o Facebook (sem post duplicado)', async () => {
  zerar(); ligar();
  const original = piloto._deps.marketing.postarAgora; let falhou = false;
  piloto._deps.marketing.postarAgora = async (a) => { chamadas.push(['postarAgora', a.formato, a.instagram, a.facebook, a.tiktok]); if (a.facebook && !falhou) { falhou = true; throw new Error('Facebook recusou'); } return a.instagram ? { instagram: { id: 'ig1', link: 'https://instagram.com/p/a' } } : { facebook: { id: 'fb1', link: 'https://facebook.com/fb1' } }; };
  try {
    relogio = `${SEG}T08:05:00`;
    const a = await piloto.conferir(); assert.equal(a.feito, false); assert.match(a.erro, /Facebook recusou/);
    assert.deepEqual(piloto.estado().slots[`${SEG}-0`].feitos, { instagram: { id: 'ig1', link: 'https://instagram.com/p/a' } });
    relogio = `${SEG}T08:20:00`;
    const b = await piloto.conferir(); assert.equal(b.feito, true);
    assert.deepEqual(chamadas.filter((c) => c[0] === 'postarAgora').map((c) => c.slice(2, 4)), [[true, false], [false, true], [false, true]], 'Instagram uma vez só; Facebook duas');
    assert.ok(b.resultado.instagram.id === 'ig1' && b.resultado.facebook.id === 'fb1');
  } finally { piloto._deps.marketing.postarAgora = original; }
});

test('reel enquanto o vídeo da live está sendo gerado: espera sem gastar tentativa', async () => {
  zerar(); ligar();
  const videoLive = await import('../lib/video-live.js');
  relogio = `${SEG}T16:05:00`;
  videoLive.estado.rodando = true;
  try {
    const a = await piloto.conferir(); assert.equal(a.feito, false); assert.match(a.erro, /live está sendo gerado/);
    assert.equal(piloto.estado().slots[`${SEG}-2`].tentativas || 0, 0);
  } finally { videoLive.estado.rodando = false; }
  relogio = `${SEG}T16:20:00`;
  assert.equal((await piloto.conferir()).feito, true);
});

test('dias úteis: no sábado não publica; desligado não publica; forçar publica a próxima pendente', async () => {
  zerar(); ligar({ diasUteis: true });
  relogio = `${SAB}T10:00:00`; assert.equal((await piloto.conferir()).feito, false);
  relogio = `${SEG}T07:00:00`;
  assert.equal((await piloto.conferir({ forcar: true })).feito, true, 'forçar ignora o horário');
  piloto.salvar({ ativo: false, intensidade: 'normal', inicio: '08:00', fim: '20:00', instagram: true }, 'https://x');
  zerar(); relogio = `${SEG}T10:00:00`;
  assert.equal((await piloto.conferir()).feito, false, 'desligado');
});

test('todos os textos passam pelas regras da marca: telefone oficial, sem depoimento, sem preço/percentual, valores com lastro', () => {
  for (const d of conteudo.DICAS) {
    assert.ok(d.pontos.length >= 3 && d.pontos.length <= 4, d.id);
    const leg = conteudo.legendaDica(d);
    assert.deepEqual(verificarTexto('dica', leg, {}), [], d.id);
    assert.ok(leg.includes('(48) 3519-0231'));
    assert.doesNotMatch(leg, /depoiment|resultado garantido|garantimos|\d\s?%|R\$/i, d.id);
  }
  assert.equal(new Set(conteudo.DICAS.map((d) => d.id)).size, conteudo.DICAS.length);
  for (const s of escopos) {
    const leg = piloto.legendaPainel(s);
    assert.deepEqual(verificarTexto('legenda', leg, s.o.dados), [], s.nome);
    assert.ok(leg.includes('(48) 3519-0231') && !leg.includes('554835190231'));
  }
  assert.match(piloto.legendaPainel(escopos[1]), /em SC/); assert.match(piloto.legendaPainel(escopos[2]), /setor Saúde/);
});

test('cartão de dica: imagem JPEG no tamanho do feed e do story, sem quebrar com texto longo', async () => {
  const medidas = (b) => { let i = 2; while (i < b.length) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); } return null; };
  const d = conteudo.DICAS[1];
  const feed = await cartaoJpeg({ formato: 'feed', titulo: d.titulo, pontos: d.pontos, fecho: d.fecho });
  const story = await cartaoJpeg({ formato: 'story', titulo: d.titulo, pontos: d.pontos, fecho: d.fecho, paleta: 'vinho' });
  assert.deepEqual(medidas(feed), [1080, 1350]); assert.deepEqual(medidas(story), [1080, 1920]);
  assert.notDeepEqual(feed, story);
  const longo = await cartaoJpeg({ formato: 'quadrado', titulo: 'Um título bem comprido para testar a quebra de linha do cartão educativo do piloto automático', pontos: Array(6).fill('Um ponto bem longo que ocupa várias linhas para forçar o cartão a deixar de fora o que não cabe sem sobrepor o botão'), fecho: d.fecho });
  assert.deepEqual(medidas(longo), [1080, 1080]);
});

test('conteúdo dos slots: dica, painel e reel escolhem o que devem e rotacionam entre os dias', async () => {
  zerar();
  const c = { ...piloto.config(), intensidade: 'intenso', inicio: '08:00', fim: '20:00' };
  const plano = piloto.planoDoDia(SEG, c);
  const dica = plano.find((s) => s.tipo === 'dica' && s.formato === 'feed');
  const a = await piloto.gerarConteudo(dica);
  assert.equal(a.tipo, 'imagem'); assert.ok(conteudo.DICAS.some((d) => d.titulo === a.titulo));
  const reel = await piloto.gerarConteudo(plano.find((s) => s.formato === 'reel'));
  assert.equal(reel.tipo, 'video'); assert.equal(reel.duracaoS, 20);
  const titulos = new Set();
  for (let d = 0; d < 6; d++) {
    const dia = new Date(Date.parse(`${SEG}T12:00:00Z`) + d * 86400_000).toISOString().slice(0, 10);
    for (const s of piloto.planoDoDia(dia, c)) if (s.tipo === 'dica') titulos.add((await piloto.gerarConteudo(s)).titulo);
  }
  assert.ok(titulos.size >= 5, `dicas variam entre os dias (${titulos.size})`);
  assert.equal(getConfig('mkt_piloto') !== undefined, true);
});
