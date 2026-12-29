// Cópia semanal do backup para FORA do Railway (armazenamento compatível com S3: Cloudflare R2, Backblaze B2, AWS S3, MinIO…).
// Sem isso, as cópias ficam no mesmo volume do banco: se o volume se perder, perde-se tudo junto.
// Configuração (variáveis no Railway, nunca no código):
//   BACKUP_S3_ENDPOINT  endereço do serviço, ex.: https://<conta>.r2.cloudflarestorage.com
//   BACKUP_S3_BUCKET    nome do bucket (pasta de armazenamento)
//   BACKUP_S3_KEY_ID    chave de acesso      BACKUP_S3_SECRET   segredo da chave
//   BACKUP_S3_REGION    opcional (padrão "auto"; AWS usa algo como us-east-1)
//   BACKUP_S3_PREFIXO   opcional (padrão "radar/")      BACKUP_EXTERNO_DIAS  opcional (padrão 7)      BACKUP_EXTERNO_MANTER  opcional (padrão 8)
import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { getConfig, setConfig } from './db.js';
import * as backup from './backup.js';

const NOME = /^dados-\d{4}-\d{2}-\d{2}\.db\.gz$/;
export const estado = { rodando: false, erro: null };

export function configuracao(env = process.env) {
  const c = { endpoint: String(env.BACKUP_S3_ENDPOINT || '').replace(/\/+$/, ''), bucket: String(env.BACKUP_S3_BUCKET || ''), chave: env.BACKUP_S3_KEY_ID || '', segredo: env.BACKUP_S3_SECRET || '',
    regiao: env.BACKUP_S3_REGION || 'auto', prefixo: String(env.BACKUP_S3_PREFIXO ?? 'radar/').replace(/^\/+/, ''), dias: Math.max(1, Number(env.BACKUP_EXTERNO_DIAS) || 7), manter: Math.max(2, Number(env.BACKUP_EXTERNO_MANTER) || 8) };
  c.ok = Boolean(/^https?:\/\//.test(c.endpoint) && c.bucket && c.chave && c.segredo);
  if (c.prefixo && !c.prefixo.endsWith('/')) c.prefixo += '/';
  return c;
}
export const configurado = () => configuracao().ok;

const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const sha = (d) => crypto.createHash('sha256').update(d).digest('hex');
const codificar = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Assinatura AWS Signature V4 (cabeçalho Authorization). `cabecalhos` já inclui host e x-amz-*; `agora` é uma Date (injetável para teste) */
export function assinar({ metodo, caminho, consulta = '', cabecalhos, hashCorpo, regiao, chave, segredo, agora = new Date(), servico = 's3' }) {
  const amzData = agora.toISOString().replace(/[:-]|\.\d{3}/g, ''), dia = amzData.slice(0, 8);
  const h = Object.fromEntries(Object.entries({ ...cabecalhos, 'x-amz-date': amzData }).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, ' ')]));
  const nomes = Object.keys(h).sort();
  const canonico = [metodo, caminho, consulta, nomes.map((n) => `${n}:${h[n]}\n`).join(''), nomes.join(';'), hashCorpo].join('\n');
  const escopo = `${dia}/${regiao}/${servico}/aws4_request`;
  const aAssinar = ['AWS4-HMAC-SHA256', amzData, escopo, sha(canonico)].join('\n');
  const k = hmac(hmac(hmac(hmac(`AWS4${segredo}`, dia), regiao), servico), 'aws4_request');
  const assinatura = crypto.createHmac('sha256', k).update(aAssinar).digest('hex');
  return { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${chave}/${escopo}, SignedHeaders=${nomes.join(';')}, Signature=${assinatura}` };
}

function pedir(c, metodo, chaveObj, { consulta = '', corpo = null, tamanho = 0, hashCorpo } = {}) {
  const u = new URL(c.endpoint), caminho = `${u.pathname.replace(/\/+$/, '')}/${codificar(c.bucket)}${chaveObj ? `/${chaveObj.split('/').map(codificar).join('/')}` : ''}`;
  const hashes = hashCorpo || sha('');
  const cab = { host: u.host, 'x-amz-content-sha256': hashes, ...(corpo ? { 'content-length': tamanho } : {}) };
  const headers = assinar({ metodo, caminho, consulta, cabecalhos: cab, hashCorpo: hashes, regiao: c.regiao, chave: c.chave, segredo: c.segredo });
  return new Promise((ok, falha) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request({ protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, method: metodo, path: `${caminho}${consulta ? `?${consulta}` : ''}`, headers, timeout: 10 * 60_000 }, (res) => {
      const partes = []; res.on('data', (d) => partes.push(d));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, texto: Buffer.concat(partes).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('O armazenamento externo demorou demais para responder.')));
    req.on('error', (e) => falha(new Error(`Não consegui falar com o armazenamento externo: ${e.message}`)));
    if (corpo) corpo.pipe(req); else req.end();
  });
}
const erroHttp = (r, acao) => new Error(`${acao}: o armazenamento respondeu ${r.status}${/<Message>([^<]+)</.exec(r.texto)?.[1] ? ` (${/<Message>([^<]+)</.exec(r.texto)[1]})` : ''}`);

const hashArquivo = (f) => new Promise((ok, falha) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', falha); });

/** Envia um arquivo e confere (HEAD) se chegou com o mesmo tamanho */
export async function enviarArquivo(c, arquivo, nome) {
  const tamanho = fs.statSync(arquivo).size, hash = await hashArquivo(arquivo), chaveObj = `${c.prefixo}${nome}`;
  const r = await pedir(c, 'PUT', chaveObj, { corpo: fs.createReadStream(arquivo), tamanho, hashCorpo: hash });
  if (r.status < 200 || r.status > 299) throw erroHttp(r, 'Envio do backup');
  const v = await pedir(c, 'HEAD', chaveObj);
  if (v.status !== 200 || Number(v.headers['content-length']) !== tamanho) throw new Error('O backup foi enviado, mas a conferência do tamanho falhou.');
  return { chave: chaveObj, tamanho };
}

export async function listarRemoto(c) {
  const out = []; let token = '';
  for (let i = 0; i < 20; i++) {
    const consulta = `${token ? `continuation-token=${codificar(token)}&` : ''}list-type=2&prefix=${codificar(c.prefixo)}`; // ordem alfabética: exigida na assinatura
    const r = await pedir(c, 'GET', '', { consulta });
    if (r.status !== 200) throw erroHttp(r, 'Lista de backups');
    for (const m of r.texto.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) { const k = /<Key>([^<]+)<\/Key>/.exec(m[1])?.[1], t = Number(/<Size>(\d+)<\/Size>/.exec(m[1])?.[1] || 0); if (k) out.push({ chave: k.replace(/&amp;/g, '&'), tamanho: t }); }
    token = /<IsTruncated>true<\/IsTruncated>/.test(r.texto) ? /<NextContinuationToken>([^<]+)</.exec(r.texto)?.[1] || '' : '';
    if (!token) break;
  }
  return out;
}

/** Guarda só as últimas `manter` cópias com o nome padrão (nunca apaga outro tipo de arquivo) */
export async function limparRemoto(c) {
  const copias = (await listarRemoto(c)).filter((o) => NOME.test(o.chave.slice(c.prefixo.length))).sort((a, b) => b.chave.localeCompare(a.chave));
  const apagar = copias.slice(c.manter); let feitos = 0;
  for (const o of apagar) { const r = await pedir(c, 'DELETE', o.chave); if (r.status === 204 || r.status === 200) feitos++; }
  return { guardadas: copias.length - feitos, apagadas: feitos };
}

export const ultimo = () => { try { return JSON.parse(getConfig('backup_externo') || 'null'); } catch { return null; } };
const diasDesde = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 86400_000 : Infinity);

/** Tarefa periódica: se já passou o intervalo (padrão 7 dias), manda a cópia mais recente para fora; `forcar` ignora o intervalo */
export async function semanal({ forcar = false } = {}) {
  const c = configuracao();
  if (!c.ok) return { configurado: false };
  if (estado.rodando) return { configurado: true, rodando: true };
  if (!forcar && diasDesde(ultimo()?.em) < c.dias - 0.1) return { configurado: true, adiado: true };
  estado.rodando = true;
  try {
    backup.copiaDiaria(); // garante a cópia de hoje
    const mais = backup.listar().copias[0];
    if (!mais) throw new Error('Ainda não existe cópia local para enviar.');
    const arq = backup.caminhoCopia(mais.nome), env = await enviarArquivo(c, arq, mais.nome);
    const limpeza = await limparRemoto(c).catch((e) => ({ erro: e.message }));
    const r = { em: new Date().toISOString(), arquivo: mais.nome, tamanho: env.tamanho, ...limpeza };
    setConfig('backup_externo', JSON.stringify(r)); estado.erro = null;
    return { configurado: true, enviado: r };
  } catch (e) { estado.erro = e.message; console.error('[backup-externo]', e.message); return { configurado: true, erro: e.message }; }
  finally { estado.rodando = false; }
}

export function resumo() {
  const c = configuracao(), u = ultimo();
  return { configurado: c.ok, destino: c.ok ? `${new URL(c.endpoint).host}/${c.bucket}/${c.prefixo}` : null, ultimo: u, erro: estado.erro, rodando: estado.rodando, aCadaDias: c.dias, manter: c.manter };
}
