// Assistente de lances: planilhas de preço mínimo, registro de lances e lembrete da sessão.
// Não dá lances automaticamente — o usuário dá os lances no portal; aqui ele calcula e registra.
import { db } from './db.js';
import { PLANOS } from './auth.js';
import { enviarEmail, enviarWhatsApp, emailConfigurado } from './notificar.js';

const num = (v, min = 0, max = 1e12) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : 0;
};
const texto = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const agoraBR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 16);

/**
 * Preço de venda pelo método do divisor: (custo + despesas) / (1 − impostos% − margem%).
 * Retorna null se impostos + margem >= 100% (impossível vender).
 */
export function precoVenda(custo, { impostos = 0, despesas = 0 }, margem) {
  const divisor = 1 - (impostos + margem) / 100;
  if (divisor <= 0) return null;
  return (custo * (1 + despesas / 100)) / divisor;
}

function normalizarParametros(p = {}) {
  return {
    impostos: num(p.impostos, 0, 99), despesas: num(p.despesas, 0, 500),
    margemMin: num(p.margemMin, -50, 99), margemAlvo: num(p.margemAlvo, -50, 99),
    decremento: num(p.decremento, 0, 1e9), decrementoTipo: p.decrementoTipo === 'percentual' ? 'percentual' : 'valor',
  };
}
function normalizarItens(itens) {
  if (!Array.isArray(itens)) return [];
  return itens.slice(0, 500).map((i, k) => ({
    numero: texto(i.numero || k + 1, 20), descricao: texto(i.descricao, 500), unidade: texto(i.unidade, 30),
    quantidade: num(i.quantidade, 0, 1e9) || 1, custo: num(i.custo), referencia: i.referencia === '' || i.referencia == null ? null : num(i.referencia),
  }));
}

const publica = (p) => ({
  id: p.id, titulo: p.titulo, licitacaoId: p.licitacao_id, licitacao: p.licitacao ? JSON.parse(p.licitacao) : null,
  sessaoEm: p.sessao_em, lembreteMin: p.lembrete_min, parametros: JSON.parse(p.parametros), itens: JSON.parse(p.itens),
  criadoEm: p.criado_em, atualizadoEm: p.atualizado_em,
});

function daPessoa(usuarioId, id) {
  const p = db.prepare('SELECT * FROM planilhas_lance WHERE id = ? AND usuario_id = ?').get(Number(id), usuarioId);
  if (!p) { const e = new Error('Planilha não encontrada'); e.status = 404; throw e; }
  return p;
}

export function listar(usuarioId) {
  return db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM lances_registro r WHERE r.planilha_id = p.id) lances
    FROM planilhas_lance p WHERE usuario_id = ? ORDER BY sessao_em IS NULL, sessao_em, id DESC`).all(usuarioId)
    .map((p) => ({ ...publica(p), lances: p.lances }));
}

export function obter(usuarioId, id) {
  const p = daPessoa(usuarioId, id);
  const registros = db.prepare('SELECT * FROM lances_registro WHERE planilha_id = ? ORDER BY id DESC').all(p.id);
  return { ...publica(p), registros };
}

export function criar(usuario, dados) {
  const plano = PLANOS[usuario.plano] || PLANOS.gratis;
  const qtd = db.prepare('SELECT COUNT(*) n FROM planilhas_lance WHERE usuario_id = ?').get(usuario.id).n;
  if (qtd >= plano.maxPlanilhas) throw new Error(`Seu plano ${plano.nome} permite até ${plano.maxPlanilhas} planilhas de lance. Faça upgrade para o Pro.`);
  const titulo = texto(dados.titulo, 200);
  if (!titulo) throw new Error('Dê um nome para a planilha');
  const lic = dados.licitacao && typeof dados.licitacao === 'object' ? dados.licitacao : null;
  const resumo = lic ? JSON.stringify({
    id: texto(lic.id, 60), titulo: texto(lic.titulo), orgao: texto(lic.orgao), orgaoCnpj: texto(lic.orgaoCnpj, 14),
    ano: texto(lic.ano, 4), sequencial: texto(lic.sequencial, 10), municipio: texto(lic.municipio), uf: texto(lic.uf, 2),
    modalidade: texto(lic.modalidade), encerramentoPropostas: texto(lic.encerramentoPropostas, 30), linkPncp: texto(lic.linkPncp, 300),
    linkSistemaOrigem: texto(lic.linkSistemaOrigem, 500),
  }) : null;
  const parametros = normalizarParametros({ impostos: 8, despesas: 5, margemMin: 5, margemAlvo: 15, decremento: 0.5, decrementoTipo: 'percentual', ...dados.parametros });
  const r = db.prepare(`INSERT INTO planilhas_lance (usuario_id, titulo, licitacao_id, licitacao, sessao_em, parametros, itens)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(usuario.id, titulo, lic ? texto(lic.id, 60) : null, resumo,
    validarSessao(dados.sessaoEm), JSON.stringify(parametros), JSON.stringify(normalizarItens(dados.itens)));
  return obter(usuario.id, Number(r.lastInsertRowid));
}

function validarSessao(v) {
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) throw new Error('Data/hora da sessão inválida');
  return v;
}

export function atualizar(usuarioId, id, dados) {
  const p = daPessoa(usuarioId, id);
  const sessao = dados.sessaoEm !== undefined ? validarSessao(dados.sessaoEm) : p.sessao_em;
  db.prepare(`UPDATE planilhas_lance SET titulo = ?, sessao_em = ?, lembrete_min = ?, lembrete_enviado = ?,
      parametros = ?, itens = ?, atualizado_em = datetime('now') WHERE id = ?`).run(
    texto(dados.titulo ?? p.titulo, 200) || p.titulo,
    sessao,
    dados.lembreteMin !== undefined ? Math.round(num(dados.lembreteMin, 5, 1440)) : p.lembrete_min,
    sessao !== p.sessao_em || dados.lembreteMin !== undefined ? 0 : p.lembrete_enviado, // mudou o horário: avisa de novo
    dados.parametros ? JSON.stringify(normalizarParametros(dados.parametros)) : p.parametros,
    dados.itens ? JSON.stringify(normalizarItens(dados.itens)) : p.itens,
    p.id);
  return obter(usuarioId, p.id);
}

export function remover(usuarioId, id) {
  db.prepare('DELETE FROM planilhas_lance WHERE id = ?').run(daPessoa(usuarioId, id).id);
}

export function registrarLance(usuarioId, id, dados) {
  const p = daPessoa(usuarioId, id);
  const itens = JSON.parse(p.itens);
  const item = Math.round(num(dados.item, 0, 10000));
  if (!itens[item]) throw new Error('Item inválido');
  const valor = num(dados.valor);
  if (!valor) throw new Error('Informe o valor do lance');
  db.prepare('INSERT INTO lances_registro (planilha_id, item, valor, melhor_concorrente, posicao, observacao) VALUES (?, ?, ?, ?, ?, ?)')
    .run(p.id, item, valor, dados.melhorConcorrente ? num(dados.melhorConcorrente) : null,
      dados.posicao ? Math.round(num(dados.posicao, 1, 1000)) : null, texto(dados.observacao, 300));
  return obter(usuarioId, p.id);
}

export function removerLance(usuarioId, id, registroId) {
  const p = daPessoa(usuarioId, id);
  db.prepare('DELETE FROM lances_registro WHERE id = ? AND planilha_id = ?').run(Number(registroId), p.id);
  return obter(usuarioId, p.id);
}

/* ---------- Lembrete antes da sessão pública ---------- */
const baseUrl = () => process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`;

export async function enviarLembretes() {
  const agora = agoraBR();
  const pendentes = db.prepare(`SELECT p.*, u.email, u.nome, u.whatsapp, u.callmebot_key, u.plano FROM planilhas_lance p
    JOIN usuarios u ON u.id = p.usuario_id WHERE p.sessao_em IS NOT NULL AND p.lembrete_enviado = 0 AND p.sessao_em >= ?`).all(agora);
  for (const p of pendentes) {
    const inicio = new Date(`${p.sessao_em}:00Z`).getTime();
    const minutosFaltando = Math.round((inicio - new Date(`${agora}:00Z`).getTime()) / 60_000);
    if (minutosFaltando > p.lembrete_min) continue;
    const quando = `${p.sessao_em.slice(8, 10)}/${p.sessao_em.slice(5, 7)} às ${p.sessao_em.slice(11, 16)}`;
    const lic = p.licitacao ? JSON.parse(p.licitacao) : null;
    const link = `${baseUrl()}/#lance?id=${p.id}`;
    let entregue = false;
    try {
      if (emailConfigurado()) {
        await enviarEmail(p.email, `[Radar Licitações] Sessão começa em ${minutosFaltando} min: ${p.titulo}`, `<div style="font-family:Arial,sans-serif;max-width:560px">
          <h2 style="color:#0f766e">Sua sessão de lances começa em ${minutosFaltando} minutos</h2>
          <p><b>${p.titulo.replace(/[<>&]/g, '')}</b><br>${quando}${lic ? `<br>${String(lic.orgao).replace(/[<>&]/g, '')}` : ''}</p>
          <p><a href="${link}" style="background:#0f766e;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">Abrir minha planilha de lances</a></p>
          ${lic?.linkSistemaOrigem ? `<p><a href="${lic.linkSistemaOrigem}">Abrir o portal da licitação</a></p>` : ''}</div>`);
        entregue = true;
      }
      if (p.whatsapp && p.callmebot_key && PLANOS[p.plano]?.whatsapp) {
        await enviarWhatsApp(p.whatsapp, p.callmebot_key, `*Radar Licitações* ⏰ Sessão em ${minutosFaltando} min\n${p.titulo}\n${quando}\n\nSua planilha: ${link}`);
        entregue = true;
      }
    } catch (e) {
      console.error(`[lances] falha no lembrete da planilha ${p.id}: ${e.message}`);
      continue;
    }
    if (entregue) {
      db.prepare('UPDATE planilhas_lance SET lembrete_enviado = 1 WHERE id = ?').run(p.id);
      console.log(`[lances] lembrete enviado: planilha ${p.id}`);
    }
  }
}
