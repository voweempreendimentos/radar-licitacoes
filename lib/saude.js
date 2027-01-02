// Saúde do sistema: o que rodou, o que falhou e o que precisa de atenção. Tudo que o servidor registra com console.error('[tarefa] …')
// entra num histórico (guardado no banco, sobrevive a reinício) e as tarefas periódicas mostram a última execução.
import fs from 'node:fs';
import { db, DATA_DIR, getConfig, setConfig } from './db.js';

const MAX_ERROS = 80;
let erros = []; try { erros = JSON.parse(getConfig('saude_erros') || '[]'); } catch { erros = []; }
const tarefas = new Map(); // nome → { ultimaExecucao, duracaoMs, ok, erro, execucoes, falhas, rodando }
let gravarEm = 0, instalado = false;

const texto = (a) => a.map((x) => (x instanceof Error ? x.message : typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })())).join(' ').replace(/\s+/g, ' ').trim().slice(0, 300);
function guardar() {
  if (Date.now() - gravarEm < 20_000) return;
  gravarEm = Date.now();
  try { setConfig('saude_erros', JSON.stringify(erros)); } catch { /* banco ocupado: tenta no próximo erro */ }
}
/** Registra um erro (chamado pelo console.error e direto por quem quiser) */
export function registrarErro(origem, mensagem) {
  const ultimo = erros[0];
  if (ultimo && ultimo.origem === origem && ultimo.mensagem === mensagem && Date.now() - Date.parse(ultimo.em) < 600_000) { ultimo.vezes = (ultimo.vezes || 1) + 1; ultimo.ultima = new Date().toISOString(); }
  else erros.unshift({ em: new Date().toISOString(), origem, mensagem, vezes: 1 });
  if (erros.length > MAX_ERROS) erros.length = MAX_ERROS;
  guardar();
}

/** Envolve uma tarefa periódica: anota quando rodou, quanto levou e se falhou (funciona com função comum ou assíncrona) */
export function tarefa(nome, fn) {
  const t = tarefas.get(nome) || { execucoes: 0, falhas: 0 }; tarefas.set(nome, t);
  return (...args) => {
    const ini = Date.now(); Object.assign(t, { ultimaExecucao: new Date(ini).toISOString(), rodando: true }); t.execucoes++;
    const fim = (e) => { t.rodando = false; t.duracaoMs = Date.now() - ini; t.ok = !e; t.erro = e ? (e.message || String(e)).slice(0, 200) : null; if (e) { t.falhas++; registrarErro(nome, t.erro); } };
    try {
      const r = fn(...args);
      if (r && typeof r.then === 'function') return r.then((v) => { fim(); return v; }, (e) => { fim(e); throw e; });
      fim(); return r;
    } catch (e) { fim(e); throw e; }
  };
}

// atraso do servidor: o quanto o processo ficou "preso" sem atender (janela de 5 min)
const atrasos = []; // { em, ms }
function medirAtraso() {
  let ultimo = Date.now();
  setInterval(() => { const agora = Date.now(), ms = agora - ultimo - 1000; ultimo = agora; if (ms > 100) { atrasos.push({ em: agora, ms }); } while (atrasos.length && atrasos[0].em < agora - 300_000) atrasos.shift(); }, 1000).unref();
}

export function instalar() {
  if (instalado) return; instalado = true;
  const original = console.error.bind(console);
  console.error = (...a) => {
    original(...a);
    try { const t = texto(a); if (/^\(node:\d+\)|ExperimentalWarning/.test(t)) return; const m = /^\[([^\]]{1,40})\]\s*(.*)$/.exec(t); registrarErro(m ? m[1] : 'servidor', m ? m[2] : t); } catch { /* o registro nunca pode atrapalhar */ }
  };
  medirAtraso();
}

const idade = (iso) => (iso ? Date.now() - Date.parse(iso) : Infinity);

/** Retrato do sistema para a tela (precisa dos módulos já carregados: eles vêm por parâmetro para não criar ciclo de importação) */
export function relatorio({ lic, itens, backup, backupExterno, video, painelDiario, piloto, integracoes = {} }) {
  const tam = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
  const base = `${DATA_DIR}/radar.db`; let disco = {};
  try { const sf = fs.statfsSync(DATA_DIR); disco = { bancoMB: Math.round((tam(base) + tam(`${base}-wal`)) / 1048576), livreMB: Math.round((sf.bavail * sf.bsize) / 1048576) }; } catch { /* sem dados de disco */ }
  const mem = process.memoryUsage(), cop = backup.listar(), ult = lic.ultimaSync(), prog = itens.progresso();
  const intervaloH = Number(process.env.SYNC_INTERVAL_MIN || 180) / 60;
  const erros24 = erros.filter((e) => idade(e.ultima || e.em) < 86_400_000), pico = atrasos.reduce((m, x) => Math.max(m, x.ms), 0);
  const pd = painelDiario.estado();
  const alertas = []; // { nivel: 'vermelho'|'amarelo', texto }
  if (disco.livreMB != null) { if (disco.livreMB < 500) alertas.push({ nivel: 'vermelho', jaNoResumo: true, texto: `Pouco espaço em disco: ${disco.livreMB} MB livres. Aumente o volume no Railway.` }); else if (disco.livreMB < 1500) alertas.push({ nivel: 'amarelo', texto: `Espaço em disco ficando curto: ${disco.livreMB} MB livres.` }); }
  if (!ult || idade(ult) > intervaloH * 3 * 3600_000) alertas.push({ nivel: 'vermelho', jaNoResumo: true, texto: ult ? `As licitações não são atualizadas desde ${new Date(ult).toLocaleString('pt-BR')} (o normal é a cada ${Math.round(intervaloH * 10) / 10} h).` : 'As licitações ainda não foram carregadas (nenhuma atualização concluída).' });
  else if (idade(ult) > intervaloH * 1.5 * 3600_000 && !lic.sync.rodando) alertas.push({ nivel: 'amarelo', texto: 'A atualização das licitações está atrasada.' });
  if (cop.estado?.erro) alertas.push({ nivel: 'vermelho', texto: `Backup falhou: ${cop.estado.erro}` });
  else if (!cop.copias.length) alertas.push({ nivel: 'amarelo', texto: 'Ainda não existe nenhuma cópia de segurança do banco.' });
  else if (idade(`${cop.copias[0].data}T12:00:00Z`) > 48 * 3600_000) alertas.push({ nivel: 'amarelo', texto: `A última cópia de segurança é de ${cop.copias[0].data}.` });
  const ext = backupExterno?.resumo();
  if (ext) {
    if (!ext.configurado) alertas.push({ nivel: 'amarelo', texto: 'As cópias de segurança ficam só no Railway. Configure o backup externo (Administração) para não perder tudo se o volume se perder.' });
    else if (ext.erro) alertas.push({ nivel: 'amarelo', texto: `Backup externo falhou: ${ext.erro}` });
    else if (idade(ext.ultimo?.em) > (ext.aCadaDias + 3) * 86_400_000) alertas.push({ nivel: 'amarelo', texto: ext.ultimo ? `O último backup externo foi em ${new Date(ext.ultimo.em).toLocaleDateString('pt-BR')} (o normal é a cada ${ext.aCadaDias} dias).` : 'O backup externo está configurado, mas ainda não enviou nenhuma cópia.' });
  }
  if (pico > 2000) alertas.push({ nivel: 'amarelo', texto: `O servidor ficou parado até ${(pico / 1000).toFixed(1)} s nos últimos 5 minutos (o site pode ter ficado lento).` });
  if (erros24.length >= 20) alertas.push({ nivel: 'vermelho', texto: `${erros24.length} erros nas últimas 24 h. Veja a lista abaixo.` }); else if (erros24.length) alertas.push({ nivel: 'amarelo', texto: `${erros24.length} erro(s) nas últimas 24 h.` });
  for (const [nome, t] of tarefas) if (t.ok === false && idade(t.ultimaExecucao) < 86_400_000) alertas.push({ nivel: 'amarelo', texto: `A última execução de "${nome}" falhou: ${t.erro}` });
  if (pd.erro && pd.dia === new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)) alertas.push({ nivel: 'amarelo', texto: `Postagem diária de hoje: ${pd.erro}` });
  if (piloto) {
    const pr = piloto.resumo(), hoje = pr.hoje || [], falhas = hoje.filter((x) => x.erro && !x.ok && !x.perdido && (x.tentativas || 0) >= 3);
    if (pr.config.ativo && !pr.metaOk) alertas.push({ nivel: 'amarelo', texto: 'O piloto automático está ligado, mas falta o META_TOKEN no Railway.' });
    else if (falhas.length) alertas.push({ nivel: 'amarelo', texto: `Piloto automático: ${falhas.length} publicação(ões) de hoje falharam (${falhas[0].erro}).` });
  }
  if (video.estado.erro) alertas.push({ nivel: 'amarelo', texto: `Vídeo da live: ${video.estado.erro}` });
  const geral = alertas.some((a) => a.nivel === 'vermelho') ? 'vermelho' : alertas.length ? 'amarelo' : 'verde';
  return {
    geral, alertas, agora: new Date().toISOString(),
    servidor: { noAr: Math.round(process.uptime()), memoriaMB: Math.round(mem.rss / 1048576), picoAtrasoMs: pico, node: process.version },
    dados: { ...disco, licitacoes: prog.licitacoes, abertas: lic.totalAbertas(), ultimaSync: ult, sincronizando: lic.sync.rodando, errosSync: (lic.sync.erros || []).length, itensIndexados: prog.percentual, itensRodando: prog.rodando, pausadoPorDisco: prog.pausadoPorDisco },
    backup: { externo: ext || null, ultima: cop.copias[0]?.data || null, copias: cop.copias.length, erro: cop.estado?.erro || null, documentosMB: Math.round((cop.documentos || 0) / 1048576) },
    video: { rodando: video.estado.rodando, etapa: video.estado.etapa, erro: video.estado.erro, geradoEm: video.info()?.geradoEm || null },
    integracoes,
    tarefas: [...tarefas].map(([nome, t]) => ({ nome, ...t })).sort((a, b) => String(b.ultimaExecucao || '').localeCompare(String(a.ultimaExecucao || ''))),
    erros: erros.slice(0, 40),
  };
}

/** Resumo curto dos problemas, para o e-mail diário do administrador */
export const problemasResumo = (rel) => rel.alertas.filter((a) => !a.jaNoResumo).map((a) => a.texto);
export const limparErros = () => { erros = []; setConfig('saude_erros', '[]'); };
