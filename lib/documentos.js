// Pasta de documentos da empresa: upload, validade e avisos de vencimento
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { PLANOS } from './auth.js';
import { enviarEmail, enviarWhatsApp, emailConfigurado } from './notificar.js';

const PASTA = path.join(DATA_DIR, 'documentos');
export const TAMANHO_MAX = 15 * 1024 * 1024; // 15 MB por arquivo

// Tipos comuns em habilitação, com validade típica em dias (só sugestão)
export const TIPOS = {
  cnd_federal: { nome: 'CND Federal (Receita/PGFN)', dias: 180, grupo: 'Regularidade fiscal' },
  cnd_estadual: { nome: 'CND Estadual', dias: 90, grupo: 'Regularidade fiscal' },
  cnd_municipal: { nome: 'CND Municipal', dias: 90, grupo: 'Regularidade fiscal' },
  fgts: { nome: 'CRF — FGTS', dias: 30, grupo: 'Regularidade fiscal' },
  cndt: { nome: 'CNDT — Débitos Trabalhistas', dias: 180, grupo: 'Regularidade fiscal' },
  falencia: { nome: 'Certidão de Falência e Recuperação', dias: 90, grupo: 'Qualificação econômica' },
  balanco: { nome: 'Balanço Patrimonial', dias: 365, grupo: 'Qualificação econômica' },
  contrato_social: { nome: 'Contrato Social / Estatuto', dias: null, grupo: 'Habilitação jurídica' },
  cnpj: { nome: 'Cartão CNPJ', dias: null, grupo: 'Habilitação jurídica' },
  documentos_socios: { nome: 'Documentos dos sócios', dias: null, grupo: 'Habilitação jurídica' },
  procuracao: { nome: 'Procuração', dias: 365, grupo: 'Habilitação jurídica' },
  atestado: { nome: 'Atestado de Capacidade Técnica', dias: null, grupo: 'Qualificação técnica' },
  alvara: { nome: 'Alvará de Funcionamento', dias: 365, grupo: 'Qualificação técnica' },
  registro_conselho: { nome: 'Registro em Conselho (CREA, CRA…)', dias: 365, grupo: 'Qualificação técnica' },
  sicaf: { nome: 'SICAF', dias: null, grupo: 'Cadastros' },
  outro: { nome: 'Outro', dias: null, grupo: 'Outros' },
};

// Só formatos de documento (nunca HTML/JS, que poderiam rodar no navegador)
const TIPOS_ARQUIVO = {
  'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
  'application/msword': '.doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/zip': '.zip', 'application/x-zip-compressed': '.zip',
};

const dataOk = (d) => !d || /^\d{4}-\d{2}-\d{2}$/.test(d);
const hojeBR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const diasAte = (d) => Math.round((new Date(`${d}T00:00:00Z`) - new Date(`${hojeBR()}T00:00:00Z`)) / 86_400_000);

export function situacao(validade) {
  if (!validade) return { status: 'sem_validade', dias: null };
  const dias = diasAte(validade);
  return { status: dias < 0 ? 'vencido' : dias <= 15 ? 'vencendo' : 'em_dia', dias };
}

const publico = (d) => ({
  id: d.id, tipo: d.tipo, tipoNome: TIPOS[d.tipo]?.nome || d.tipo, grupo: TIPOS[d.tipo]?.grupo || 'Outros',
  descricao: d.descricao, nomeOriginal: d.nome_original, mime: d.mime, tamanho: d.tamanho,
  emissao: d.emissao, validade: d.validade, criadoEm: d.criado_em, ...situacao(d.validade),
});

export function listar(usuarioId) {
  return db.prepare('SELECT * FROM documentos WHERE usuario_id = ? ORDER BY validade IS NULL, validade, id DESC').all(usuarioId).map(publico);
}

function validarMeta({ tipo, descricao = '', emissao = '', validade = '' }) {
  if (!TIPOS[tipo]) throw new Error('Escolha o tipo do documento');
  if (!dataOk(emissao) || !dataOk(validade)) throw new Error('Data inválida');
  return { tipo, descricao: String(descricao).trim().slice(0, 200), emissao: emissao || null, validade: validade || null };
}

export function salvar(usuario, meta, nomeOriginal, mime, conteudo) {
  const plano = PLANOS[usuario.plano] || PLANOS.gratis;
  const qtd = db.prepare('SELECT COUNT(*) n FROM documentos WHERE usuario_id = ?').get(usuario.id).n;
  if (qtd >= plano.maxDocumentos) throw new Error(`Seu plano ${plano.nome} permite até ${plano.maxDocumentos} documentos. Faça upgrade para o Pro.`);
  const ext = TIPOS_ARQUIVO[mime];
  if (!ext) throw new Error('Formato não aceito. Envie PDF, imagem, Word, Excel ou ZIP.');
  if (!conteudo?.length) throw new Error('Arquivo vazio');
  if (conteudo.length > TAMANHO_MAX) throw new Error('Arquivo maior que 15 MB');
  const m = validarMeta(meta);

  const pasta = path.join(PASTA, String(usuario.id));
  fs.mkdirSync(pasta, { recursive: true });
  const arquivo = crypto.randomBytes(16).toString('hex') + ext;
  fs.writeFileSync(path.join(pasta, arquivo), conteudo);
  const nome = String(nomeOriginal || `documento${ext}`).replace(/[\\/\r\n"]/g, '_').slice(0, 150);
  const r = db.prepare(`INSERT INTO documentos (usuario_id, tipo, descricao, arquivo, nome_original, mime, tamanho, emissao, validade)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(usuario.id, m.tipo, m.descricao, arquivo, nome, mime, conteudo.length, m.emissao, m.validade);
  return publico(db.prepare('SELECT * FROM documentos WHERE id = ?').get(Number(r.lastInsertRowid)));
}

function doUsuario(usuarioId, id) {
  const d = db.prepare('SELECT * FROM documentos WHERE id = ? AND usuario_id = ?').get(Number(id), usuarioId);
  if (!d) { const e = new Error('Documento não encontrado'); e.status = 404; throw e; }
  return d;
}

export function atualizar(usuarioId, id, meta) {
  doUsuario(usuarioId, id);
  const m = validarMeta(meta);
  db.prepare('UPDATE documentos SET tipo = ?, descricao = ?, emissao = ?, validade = ?, ultimo_aviso = NULL WHERE id = ?')
    .run(m.tipo, m.descricao, m.emissao, m.validade, Number(id));
  return publico(db.prepare('SELECT * FROM documentos WHERE id = ?').get(Number(id)));
}

export function arquivo(usuarioId, id) {
  const d = doUsuario(usuarioId, id);
  return { caminho: path.join(PASTA, String(usuarioId), d.arquivo), nome: d.nome_original, mime: d.mime };
}

export function remover(usuarioId, id) {
  const d = doUsuario(usuarioId, id);
  fs.rmSync(path.join(PASTA, String(usuarioId), d.arquivo), { force: true });
  db.prepare('DELETE FROM documentos WHERE id = ?').run(d.id);
}

/** Apaga a pasta de arquivos de um usuário (ao excluir a conta) */
export function removerPastaUsuario(usuarioId) {
  fs.rmSync(path.join(PASTA, String(usuarioId)), { recursive: true, force: true });
}

/* ---------- Avisos de vencimento (15, 7 e 1 dia antes, e no vencimento) ---------- */
const baseUrl = () => process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`;

export async function avisarVencimentos() {
  const docs = db.prepare(`SELECT d.*, u.email, u.nome, u.whatsapp, u.callmebot_key, u.plano FROM documentos d
    JOIN usuarios u ON u.id = d.usuario_id WHERE d.validade IS NOT NULL`).all();
  const porUsuario = new Map();
  for (const d of docs) {
    const dias = diasAte(d.validade);
    // Marcos de aviso: 15, 7 e 1 dia antes, e no dia/depois do vencimento (0). Cada marco é avisado uma vez.
    const marco = dias <= 0 ? 0 : dias <= 1 ? 1 : dias <= 7 ? 7 : dias <= 15 ? 15 : null;
    if (marco === null) continue;
    if (d.ultimo_aviso !== null && d.ultimo_aviso <= marco) continue;
    if (!porUsuario.has(d.usuario_id)) porUsuario.set(d.usuario_id, { u: d, itens: [] });
    porUsuario.get(d.usuario_id).itens.push({ d, dias, marco });
  }
  for (const { u, itens } of porUsuario.values()) {
    const linhas = itens.map(({ d, dias }) => `${TIPOS[d.tipo]?.nome || d.tipo}${d.descricao ? ` (${d.descricao})` : ''}: ${dias < 0 ? 'VENCIDO' : dias === 0 ? 'vence HOJE' : `vence em ${dias} dia(s)`} — ${d.validade.split('-').reverse().join('/')}`);
    let entregue = false;
    try {
      if (emailConfigurado()) {
        await enviarEmail(u.email, `[Radar Licitações] ${itens.length} documento(s) vencendo`, `<div style="font-family:Arial,sans-serif;max-width:560px">
          <h2 style="color:#0f766e">Documentos da sua empresa</h2><p>Olá, ${String(u.nome).replace(/[<>&]/g, '')}. Renove antes de participar das próximas licitações:</p>
          <ul>${linhas.map((l) => `<li style="margin:6px 0">${l.replace(/[<>&]/g, '')}</li>`).join('')}</ul>
          <p><a href="${baseUrl()}/#documentos" style="background:#0f766e;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">Abrir meus documentos</a></p></div>`);
        entregue = true;
      }
      if (u.whatsapp && u.callmebot_key && PLANOS[u.plano]?.whatsapp) {
        await enviarWhatsApp(u.whatsapp, u.callmebot_key, `*Radar Licitações* — documentos vencendo:\n\n${linhas.map((l) => `• ${l}`).join('\n')}\n\n${baseUrl()}/#documentos`);
        entregue = true;
      }
    } catch (e) {
      console.error(`[documentos] falha ao avisar usuário ${u.usuario_id}: ${e.message}`);
      continue;
    }
    if (!entregue) continue; // sem canal configurado: tenta de novo depois
    const marcar = db.prepare('UPDATE documentos SET ultimo_aviso = ? WHERE id = ?');
    for (const { d, marco } of itens) marcar.run(marco, d.id);
    console.log(`[documentos] usuário ${u.usuario_id}: ${itens.length} aviso(s) de vencimento enviados`);
  }
}
