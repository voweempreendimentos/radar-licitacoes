// Alertas por usuário: verificados após cada sincronização, enviados por e-mail e/ou WhatsApp
import { db, transacao } from './db.js';
import { MODALIDADES } from './pncp.js';
import { PLANOS } from './auth.js';
import { idsQueBatem, totalAbertas } from './licitacoes.js';
import { enviarEmail, enviarWhatsApp, htmlAlerta, textoWhatsApp, htmlDesertas, textoWhatsAppDesertas, emailConfigurado } from './notificar.js';
import { desertasLocais, ultimaDeserta } from './historico.js';

// Alerta de desertas: avisa também itens desertos/fracassados que batem com as palavras do alerta
try { db.exec('ALTER TABLE alertas ADD COLUMN desertas INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }
try { db.exec('ALTER TABLE alertas ADD COLUMN ultima_deserta INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }

const baseUrl = () => process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`;

const filtrosDe = (a) => ({ q: a.q, uf: a.uf, modalidade: a.modalidade, valorMin: a.valor_min, valorMax: a.valor_max });

export function descrever(a) {
  const fmt = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  return [
    a.q && `"${a.q}"`, a.uf || 'todo o Brasil', a.modalidade && MODALIDADES[a.modalidade],
    a.valor_min && `a partir de ${fmt(a.valor_min)}`, a.valor_max && `até ${fmt(a.valor_max)}`,
  ].filter(Boolean).join(' · ');
}

export function listar(usuarioId) {
  return db.prepare('SELECT * FROM alertas WHERE usuario_id = ? ORDER BY id DESC').all(usuarioId)
    .map((a) => ({ ...a, descricao: descrever(a) }));
}

export function criar(usuario, dados) {
  const plano = PLANOS[usuario.plano] || PLANOS.gratis;
  const qtd = db.prepare('SELECT COUNT(*) n FROM alertas WHERE usuario_id = ?').get(usuario.id).n;
  if (qtd >= plano.maxAlertas) throw new Error(`Seu plano ${plano.nome} permite até ${plano.maxAlertas} alertas. Faça upgrade para o Pro.`);

  const a = {
    q: String(dados.q || '').trim().slice(0, 200),
    uf: /^[A-Z]{2}$/.test(dados.uf || '') ? dados.uf : '',
    modalidade: MODALIDADES[dados.modalidade] ? String(dados.modalidade) : '',
    valor_min: Number(dados.valorMin) > 0 ? Number(dados.valorMin) : null,
    valor_max: Number(dados.valorMax) > 0 ? Number(dados.valorMax) : null,
    por_email: dados.porEmail === false ? 0 : 1,
    por_whatsapp: dados.porWhatsapp ? 1 : 0,
    desertas: dados.desertas ? 1 : 0,
  };
  if (!a.q && !a.uf && !a.modalidade && !a.valor_min && !a.valor_max) throw new Error('Informe ao menos um filtro (palavra-chave, estado, modalidade ou valor)');
  if (a.por_whatsapp && !plano.whatsapp) throw new Error('Aviso por WhatsApp está disponível no plano Pro');
  if (a.por_whatsapp && !(usuario.whatsapp && usuario.callmebot_key)) throw new Error('Configure seu WhatsApp em "Minha conta" antes');
  if (!a.por_email && !a.por_whatsapp) throw new Error('Escolha e-mail e/ou WhatsApp');
  if (a.desertas && !a.q) throw new Error('Para avisar itens desertos, informe a palavra-chave do produto');

  return transacao(() => {
    const r = db.prepare(`INSERT INTO alertas (usuario_id, q, uf, modalidade, valor_min, valor_max, por_email, por_whatsapp, desertas, ultima_deserta, ultima_verificacao)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
      .run(usuario.id, a.q, a.uf, a.modalidade, a.valor_min, a.valor_max, a.por_email, a.por_whatsapp, a.desertas, ultimaDeserta());
    const id = Number(r.lastInsertRowid);
    // O que já está aberto hoje conta como "visto": o alerta avisa só das novidades
    const atuais = idsQueBatem(filtrosDe(a));
    const ins = db.prepare('INSERT OR IGNORE INTO alertas_vistos (alerta_id, licitacao_id) VALUES (?, ?)');
    for (const r2 of atuais) ins.run(id, r2.id);
    return { id, abertasAgora: atuais.length, descricao: descrever(a) };
  });
}

export function remover(usuarioId, id) {
  db.prepare('DELETE FROM alertas WHERE id = ? AND usuario_id = ?').run(id, usuarioId);
}

/** primeira = true: só registra o que já existe (não envia), para não mandar milhares de uma vez */
export async function verificarTodos({ primeira = false } = {}) {
  if (totalAbertas() === 0) return;
  const alertas = db.prepare(`SELECT a.*, u.email, u.whatsapp, u.callmebot_key, u.plano
    FROM alertas a JOIN usuarios u ON u.id = a.usuario_id`).all();
  const visto = db.prepare('SELECT 1 FROM alertas_vistos WHERE alerta_id = ? AND licitacao_id = ?');
  const marcar = db.prepare('INSERT OR IGNORE INTO alertas_vistos (alerta_id, licitacao_id) VALUES (?, ?)');

  for (const a of alertas) {
    const novos = idsQueBatem(filtrosDe(a)).filter((r) => !visto.get(a.id, r.id)).map((r) => JSON.parse(r.dados));
    db.prepare("UPDATE alertas SET ultima_verificacao = datetime('now') WHERE id = ?").run(a.id);
    if (!novos.length) continue;
    if (primeira) { transacao(() => { for (const n of novos) marcar.run(a.id, n.id); }); continue; }
    const desc = descrever(a);
    let entregue = false;
    try {
      if (a.por_email && emailConfigurado()) {
        await enviarEmail(a.email, `[Radar Licitações] ${novos.length} nova(s) licitação(ões): ${desc}`, htmlAlerta(desc, novos, baseUrl()));
        entregue = true;
      }
      if (a.por_whatsapp && a.whatsapp && a.callmebot_key && PLANOS[a.plano]?.whatsapp) {
        await enviarWhatsApp(a.whatsapp, a.callmebot_key, textoWhatsApp(desc, novos, baseUrl()));
        entregue = true;
      }
      console.log(`[alertas] #${a.id}: ${novos.length} novas ${entregue ? 'enviadas' : '(nenhum canal configurado — não enviado)'}`);
    } catch (e) {
      console.error(`[alertas] #${a.id}: falha ao enviar — ${e.message}`);
      continue; // tenta novamente na próxima rodada
    }
    transacao(() => { for (const n of novos) marcar.run(a.id, n.id); });
  }
  // Limpa registros de licitações que já saíram da base
  db.prepare('DELETE FROM alertas_vistos WHERE licitacao_id NOT IN (SELECT id FROM licitacoes)').run();
}

/* ---------- Alerta de itens desertos/fracassados ---------- */
const normalizar = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const palavrasDe = (q) => String(q || '').split(/\s+/).filter((w) => w && !w.startsWith('-')).flatMap((w) => normalizar(w).match(/[a-z0-9]+/g) || []).filter((w) => w.length > 1);
const excluidasDe = (q) => String(q || '').split(/\s+/).filter((w) => w.startsWith('-')).flatMap((w) => normalizar(w.slice(1)).match(/[a-z0-9]+/g) || []);

/** Chamado depois que o histórico registra desertas novas */
export async function verificarDesertas() {
  const alertas = db.prepare(`SELECT a.*, u.email, u.whatsapp, u.callmebot_key, u.plano FROM alertas a JOIN usuarios u ON u.id = a.usuario_id
    WHERE a.desertas = 1`).all();
  if (!alertas.length) return;
  const topo = ultimaDeserta();
  const avancar = db.prepare('UPDATE alertas SET ultima_deserta = ? WHERE id = ?');
  for (const a of alertas) {
    if (a.ultima_deserta >= topo) continue;
    const exigir = palavrasDe(a.q), excluir = excluidasDe(a.q);
    const novas = desertasLocais(exigir, { uf: a.uf, dias: 0, aPartirDe: a.ultima_deserta, limite: 500 })
      .filter((d) => { const t = normalizar(d.descricao); return exigir.every((w) => t.includes(w)) && !excluir.some((w) => t.includes(w)); })
      .filter((d) => (!a.valor_min || (d.valor_total ?? 0) >= a.valor_min) && (!a.valor_max || (d.valor_total ?? Infinity) <= a.valor_max));
    if (!novas.length) { avancar.run(topo, a.id); continue; }
    const desc = descrever(a);
    try {
      if (a.por_email && emailConfigurado()) await enviarEmail(a.email, `[Radar Licitações] ${novas.length} item(ns) deserto(s) ou fracassado(s): ${desc}`, htmlDesertas(desc, novas, baseUrl()));
      if (a.por_whatsapp && a.whatsapp && a.callmebot_key && PLANOS[a.plano]?.whatsapp) await enviarWhatsApp(a.whatsapp, a.callmebot_key, textoWhatsAppDesertas(desc, novas, baseUrl()));
      console.log(`[alertas] #${a.id}: ${novas.length} deserta(s) avisada(s)`);
      avancar.run(topo, a.id);
    } catch (e) {
      console.error(`[alertas] #${a.id}: falha ao avisar desertas — ${e.message}`); // tenta de novo na próxima rodada
    }
  }
}
