// Vídeo vertical (story 9:16) para live "infinita": todas as licitações abertas hoje (Brasil + estados, setores e cidades com mais licitações),
// com animação, transição suave e fechamento que emenda no começo (dá para repetir sem corte). Regerado todos os dias.
import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA_DIR } from './db.js';
import * as marketing from './marketing.js';
import { agoraBR } from './licitacoes.js';

const PASTA = path.join(DATA_DIR, 'live'), ARQ = path.join(PASTA, 'abertas-story.mp4'), META = path.join(PASTA, 'abertas-story.json');
const UFS_NO_VIDEO = 3, SETORES_NO_VIDEO = 4, CIDADES_NO_VIDEO = 4;
const CORES = ['ouro', 'verde', 'ciano', 'roxo', 'laranja', 'vinho', 'turquesa', 'marinhoLaranja', 'rubi', 'lima'];
const ESTILOS = ['destaque', 'cartoes', 'ranking'];
export const estado = { rodando: false, etapa: '', erro: null, inicio: null };
export const caminho = () => (fs.existsSync(ARQ) ? ARQ : null);
export function info() {
  try { return { ...JSON.parse(fs.readFileSync(META, 'utf8')), tamanhoMB: Math.round(fs.statSync(ARQ).size / 1048576 * 10) / 10 }; } catch { return null; }
}

/** Monta os slides do dia: Brasil + estados, setores e cidades com mais licitações abertas (com valor estimado) */
export async function slidesDoDia() {
  const respira = () => new Promise((r) => setImmediate(r)); // cada consulta ao banco é síncrona: dá a vez ao site entre uma e outra
  const dia = Math.floor(Date.parse(`${agoraBR().slice(0, 10)}T00:00:00Z`) / 86400_000);
  const base = { formato: 'story', marca: 'GovImport', contato: '554835190231' };
  const br = marketing.dados({ ramo: '', dias: 7, painel: true });
  if (!br.total) throw new Error('Nenhuma licitação aberta com valor estimado hoje. Aguarde a base carregar.');
  const porUf = ['SP', 'MG', 'RS', 'PR', 'SC', 'BA', 'RJ', 'GO', 'PE', 'CE', 'PA', 'MT', 'MS', 'ES', 'MA', 'PI', 'RN', 'PB', 'AL', 'SE', 'TO', 'AM', 'RO', 'AC', 'AP', 'RR', 'DF'];
  const colher = async (itens, fn) => { const r = []; for (const x of itens) { await respira(); r.push(fn(x)); } return r; };
  const ufs = (await colher(porUf, (uf) => ({ nome: uf, D: marketing.dados({ ramo: '', uf, dias: 7, painel: true }), titulo: 'Licitações abertas' }))).filter((x) => x.D.total > 0).sort((a, b) => b.D.total - a.D.total).slice(0, UFS_NO_VIDEO);
  const setores = (await colher(marketing.ramos(), (r) => ({ nome: r.rotulo, D: marketing.dados({ ramo: r.id, dias: 7, painel: true }), titulo: '' }))).filter((x) => x.D.total >= 3).sort((a, b) => b.D.total - a.D.total).slice(0, SETORES_NO_VIDEO);
  const cidades = (await colher(marketing.cidadesTop(CIDADES_NO_VIDEO + 4), (c) => ({ nome: `${c.municipio}/${c.uf}`, D: marketing.dados({ ramo: '', uf: c.uf, cidade: c.municipio, dias: 7, painel: true }), titulo: 'Licitações abertas' }))).filter((x) => x.D.total > 0).slice(0, CIDADES_NO_VIDEO);
  const lista = [{ nome: 'Brasil', D: br, titulo: 'Licitações abertas' }, ...ufs, ...setores, ...cidades];
  const slides = lista.map((s, i) => ({ nome: s.nome, total: s.D.total, o: { ...base, corPainel: CORES[(dia + i) % CORES.length], estilo: ESTILOS[(dia + i) % ESTILOS.length], dados: s.D, setorTitulo: s.titulo } }));
  slides.push({ nome: 'Chamada', total: 0, chamada: true });
  return slides;
}

export async function gerar() {
  if (estado.rodando) return estado;
  Object.assign(estado, { rodando: true, etapa: 'Preparando…', erro: null, inicio: Date.now() });
  let tmp = null;
  try {
    fs.mkdirSync(PASTA, { recursive: true });
    const slides = await slidesDoDia(); // consulta o banco aqui (rápido); o trabalho pesado vai para outro processo
    tmp = fs.mkdtempSync(path.join(DATA_DIR, 'live-tmp-'));
    const lista = path.join(tmp, 'slides.json'), saida = path.join(tmp, 'saida.mp4');
    fs.writeFileSync(lista, JSON.stringify(slides));
    const r = await new Promise((ok, falha) => {
      const w = fork(fileURLToPath(new URL('./video-worker.js', import.meta.url)), [lista, tmp, saida], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], execArgv: ['--disable-warning=ExperimentalWarning'] });
      let res = null, erro = null;
      const limite = setTimeout(() => { erro = 'A geração demorou demais e foi cancelada.'; w.kill('SIGKILL'); }, 60 * 60_000);
      w.on('message', (m) => { if (m.etapa) estado.etapa = m.etapa; if (m.pronto) res = m.pronto; if (m.erro) erro = m.erro; });
      w.on('error', (e) => { clearTimeout(limite); falha(e); });
      w.on('exit', (codigo, sinal) => { clearTimeout(limite); if (res && codigo === 0) ok(res); else falha(new Error(erro || `O processo do vídeo terminou sem concluir (${sinal || `código ${codigo}`}).`)); });
    });
    fs.renameSync(saida, ARQ);
    fs.writeFileSync(META, JSON.stringify({ geradoEm: new Date().toISOString(), duracaoS: r.duracaoS, slides: slides.filter((x) => !x.chamada).map((x) => ({ nome: x.nome, total: x.total })) }));
    estado.etapa = 'Pronto';
  } catch (e) { estado.erro = e.message; estado.etapa = 'Falhou'; console.error('[video-live]', e.message); }
  finally { estado.rodando = false; if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
  return estado;
}

/** Regera sozinho uma vez por dia (depois das 5h) */
export function conferirDiario() {
  if (estado.rodando) return;
  const i = info(), hora = Number(agoraBR().slice(11, 13));
  if (hora < 5 || !i) return; // só mantém atualizado o vídeo que o administrador já pediu pela primeira vez
  if (Date.now() - new Date(i.geradoEm).getTime() > 20 * 3600_000) gerar();
}
