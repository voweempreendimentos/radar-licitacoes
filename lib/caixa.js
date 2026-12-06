// Leitura da caixa de entrada (IMAP, SOMENTE LEITURA): encontra respostas das empresas prospectadas,
// e-mails que voltaram (endereço inválido) e pedidos para não receber mais. Não marca como lido, não move e não
// apaga nada. Usa o mesmo usuário e senha de app do SMTP (no Gmail: imap.gmail.com).
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { getConfig, setConfig } from './db.js';
import { leadDaMensagem, registrarResposta, registrarEmailVoltou, oferta } from './prospeccao.js';
import * as importacao from './importacao.js';

export const estado = { rodando: false, ultima: null, erro: null, lidas: 0, respostas: 0, sair: 0, voltaram: 0 };

function configuracao() {
  const smtp = process.env.SMTP_HOST || '';
  const host = process.env.IMAP_HOST || (/gmail|googlemail/i.test(smtp) ? 'imap.gmail.com' : smtp.replace(/^smtp\./i, 'imap.'));
  const user = process.env.IMAP_USER || process.env.SMTP_USER, pass = process.env.IMAP_PASS || process.env.SMTP_PASS;
  return host && user && pass ? { host, port: Number(process.env.IMAP_PORT || 993), secure: true, auth: { user, pass } } : null;
}
export const caixaConfigurada = () => !!configuracao();

const RE_VOLTOU_DE = /mailer-daemon|postmaster|mail delivery/i;
const RE_VOLTOU_ASSUNTO = /delivery status notification|undeliver|returned mail|failure notice|delivery failure|mail delivery failed|n[aã]o (foi poss[ií]vel )?entreg|mensagem n[aã]o entregue|address not found|endere[cç]o n[aã]o encontrado/i;
const RE_AUTO = /resposta autom[aá]tica|automatic reply|auto.?reply|out of office|fora do escrit[oó]rio|ausente|em f[eé]rias|recebemos (a )?sua mensagem/i;

/** Só o texto novo da resposta (sem a mensagem citada) */
export function trechoNovo(texto) {
  const linhas = String(texto || '').replace(/\r/g, '').split('\n');
  const fim = linhas.findIndex((l) => /^(Em .{4,120}(escreveu|wrote):?\s*$|On .{4,120}wrote:?\s*$|-{2,}\s*(Original Message|Mensagem original)|De:\s.+|From:\s.+|_{5,})/i.test(l.trim()) || /^>/.test(l));
  return (fim >= 0 ? linhas.slice(0, fim) : linhas).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1000);
}

/** Classifica e registra uma mensagem já interpretada. Devolve 'resposta' | 'sair' | 'voltou' | null */
export async function processarMensagem({ de, assunto, texto, data, idsRelacionados = [], chave, autoSubmitted = '' }) {
  if (RE_VOLTOU_DE.test(de || '') || RE_VOLTOU_ASSUNTO.test(assunto || '')) {
    const nossos = new Set((String(texto || '').match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []).map((e) => e.toLowerCase()));
    let n = 0;
    for (const e of nossos) n += registrarEmailVoltou(e, { assunto, data, chave }) + importacao.registrarEmailVoltou(e, { assunto, data, chave });
    return n ? 'voltou' : null;
  }
  if (/auto-replied|auto-generated/i.test(autoSubmitted) || RE_AUTO.test(assunto || '')) return null; // resposta automática não conta
  const lead = leadDaMensagem({ de, idsRelacionados });
  if (lead) return registrarResposta(lead, { de, assunto, trecho: trechoNovo(texto), data, chave });
  // não é da Prospecção: pode ser resposta a um e-mail da Importação
  const cnpj = importacao.empresaDaMensagem({ de, idsRelacionados });
  if (cnpj) return importacao.registrarResposta(cnpj, { de, assunto, trecho: trechoNovo(texto), data, chave });
  return null;
}

/** Lê as mensagens novas da caixa de entrada desde a última leitura */
export async function lerCaixa({ diasIniciais = 21 } = {}) {
  const cfg = configuracao();
  if (!cfg || estado.rodando || oferta().lerCaixa === false) return estado;
  estado.rodando = true; estado.erro = null;
  const cliente = new ImapFlow({ ...cfg, logger: false, socketTimeout: 120_000 });
  try {
    await cliente.connect();
    const caixa = await cliente.mailboxOpen('INBOX', { readOnly: true });
    const validade = String(caixa.uidValidity);
    let ultimo = Number(getConfig('caixa_ultimo_uid') || 0);
    if (getConfig('caixa_uidvalidity') !== validade) ultimo = 0; // caixa recriada: recomeça pela data
    const busca = ultimo ? { uid: `${ultimo + 1}:*` } : { since: new Date(Date.now() - diasIniciais * 86400_000) };
    const uids = ((await cliente.search(busca, { uid: true })) || []).filter((u) => u > ultimo).slice(-400);
    let maior = ultimo;
    for (const uid of uids) {
      maior = Math.max(maior, uid);
      const msg = await cliente.fetchOne(String(uid), { uid: true, envelope: true, size: true, source: true }, { uid: true }).catch(() => null);
      if (!msg) continue;
      estado.lidas++;
      try {
        const p = await simpleParser(msg.size > 3e6 ? msg.source.subarray(0, 200_000) : msg.source);
        const de = p.from?.value?.[0]?.address || msg.envelope?.from?.[0]?.address || '';
        const ids = [p.inReplyTo, ...(Array.isArray(p.references) ? p.references : p.references ? [p.references] : [])].filter(Boolean);
        const tipo = await processarMensagem({
          de, assunto: p.subject || '', texto: p.text || '', data: (p.date || msg.envelope?.date || new Date()).toISOString(),
          idsRelacionados: ids, chave: `${validade}:${uid}`, autoSubmitted: String(p.headers.get('auto-submitted') || ''),
        });
        if (tipo === 'resposta') estado.respostas++; else if (tipo === 'sair') estado.sair++; else if (tipo === 'voltou') estado.voltaram++;
      } catch { /* mensagem que não abriu: segue */ }
    }
    setConfig('caixa_uidvalidity', validade);
    setConfig('caixa_ultimo_uid', String(maior));
    estado.ultima = new Date().toISOString();
  } catch (e) {
    estado.erro = /auth|login|credential|AUTHENTICATIONFAILED/i.test(`${e.message} ${e.responseText || ''}`)
      ? 'O Gmail recusou o login na caixa de entrada. Confira a senha de app (a mesma do SMTP) e se o IMAP está ativo no Gmail.'
      : `Não consegui ler a caixa de entrada: ${e.message}`;
  } finally {
    estado.rodando = false;
    await cliente.logout().catch(() => {});
  }
  return estado;
}
