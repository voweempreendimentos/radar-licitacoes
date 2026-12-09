// Alertas por usuário: verificados após cada sincronização, enviados por e-mail e/ou WhatsApp
import { db, transacao } from './db.js';
import { MODALIDADES } from './pncp.js';
import { PLANOS } from './auth.js';
import { idsQueBatem, totalAbertas } from './licitacoes.js';
import { enviarEmail, enviarWhatsApp, htmlAlerta, textoWhatsApp, htmlDesertas, textoWhatsAppDesertas, emailConfigurado } from './notificar.js';
import { desertasLocais, ultimaDeserta } from './historico.js';
import { vincular } from './agenda.js';
import { mensagemRadar } from './radarmsg.js';
import { oportunidades } from './clientes.js';

// Alerta de desertas: avisa também itens desertos/fracassados que batem com as palavras do alerta
try { db.exec('ALTER TABLE alertas ADD COLUMN desertas INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }
try { db.exec('ALTER TABLE alertas ADD COLUMN ultima_deserta INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }
// Alerta de cliente: toda licitação que bater entra sozinha na lista de licitações desse cliente (agenda)
try { db.exec('ALTER TABLE alertas ADD COLUMN cliente_id INTEGER'); } catch { /* já existe */ }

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
  return db.prepare('SELECT a.*, c.nome AS cliente_nome, c.telefone AS cliente_telefone FROM alertas a LEFT JOIN clientes c ON c.id = a.cliente_id WHERE a.usuario_id = ? ORDER BY a.id DESC').all(usuarioId)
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
    cliente_id: Number(dados.clienteId) > 0 ? Number(dados.clienteId) : null,
  };
  if (a.cliente_id && !db.prepare('SELECT 1 FROM clientes WHERE id = ? AND usuario_id = ?').get(a.cliente_id, usuario.id)) throw new Error('Cliente não encontrado');
  if (!a.q && !a.uf && !a.modalidade && !a.valor_min && !a.valor_max) throw new Error('Informe ao menos um filtro (palavra-chave, estado, modalidade ou valor)');
  if (a.por_whatsapp && !plano.whatsapp) throw new Error('Aviso por WhatsApp está disponível no plano Pro');
  if (a.por_whatsapp && !(usuario.whatsapp && usuario.callmebot_key)) throw new Error('Configure seu WhatsApp em "Minha conta" antes');
  if (!a.por_email && !a.por_whatsapp && !a.cliente_id) throw new Error('Escolha e-mail, WhatsApp e/ou um cliente');
  if (a.desertas && !a.q) throw new Error('Para avisar itens desertos, informe a palavra-chave do produto');

  return transacao(() => {
    const r = db.prepare(`INSERT INTO alertas (usuario_id, q, uf, modalidade, valor_min, valor_max, por_email, por_whatsapp, desertas, ultima_deserta, cliente_id, ultima_verificacao)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`)
      .run(usuario.id, a.q, a.uf, a.modalidade, a.valor_min, a.valor_max, a.por_email, a.por_whatsapp, a.desertas, ultimaDeserta(), a.cliente_id);
    const id = Number(r.lastInsertRowid);
    // O que já está aberto hoje conta como "visto": o alerta avisa só das novidades
    const atuais = idsQueBatem(filtrosDe(a));
    const ins = db.prepare('INSERT OR IGNORE INTO alertas_vistos (alerta_id, licitacao_id) VALUES (?, ?)');
    for (const r2 of atuais) ins.run(id, r2.id);
    // alerta de cliente: o que já está aberto também entra na lista dele (até 200)
    let nocliente = 0;
    if (a.cliente_id) for (const r2 of atuais.slice(0, 200)) { try { vincular(usuario.id, a.cliente_id, r2.id); nocliente++; } catch { /* já estava ou saiu da base */ } }
    return { id, abertasAgora: atuais.length, descricao: descrever(a), nocliente };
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
    if (a.cliente_id) for (const n of novos) { try { vincular(a.usuario_id, a.cliente_id, n.id); } catch (e) { console.error(`[alertas] #${a.id}: não pôde colocar no cliente — ${e.message}`); } }
    if (!a.por_email && !a.por_whatsapp) { transacao(() => { for (const n of novos) marcar.run(a.id, n.id); }); continue; } // só alimenta o cliente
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

const dadosDe = (r) => { try { return JSON.parse(r.dados); } catch { return null; } };

/** Mensagem de WhatsApp com as licitações abertas que este alerta encontra agora (para encaminhar ao cliente) */
export function mensagemWhatsApp(usuarioId, id) {
  const a = db.prepare('SELECT a.*, c.nome AS cliente_nome, c.telefone AS cliente_telefone FROM alertas a LEFT JOIN clientes c ON c.id = a.cliente_id WHERE a.id = ? AND a.usuario_id = ?').get(Number(id), usuarioId);
  if (!a) throw Object.assign(new Error('Alerta não encontrado'), { status: 404 });
  const agora = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 19);
  const todos = idsQueBatem(filtrosDe(a), 400).map(dadosDe).filter(Boolean);
  const abertas = todos.filter((x) => !x.encerramentoPropostas || x.encerramentoPropostas >= agora)
    .sort((x, y) => String(x.encerramentoPropostas || '9').localeCompare(String(y.encerramentoPropostas || '9')));
  if (!abertas.length) return { ok: false, motivo: 'Este alerta não encontra nenhuma licitação aberta agora.' };
  return { ok: true, total: abertas.length, telefone: a.cliente_telefone || '', cliente: a.cliente_nome || '',
    texto: mensagemRadar({ para: a.cliente_nome || '', ramo: [a.q, a.uf].filter(Boolean).join(' · ') || descrever(a), itens: abertas, total: abertas.length }) };
}

/** Radar de um cliente: licitações abertas do que ele vende (ficha); sem ficha, as do alerta mais recente dele */
export function radarDoCliente(usuarioId, clienteId) {
  const c = db.prepare('SELECT * FROM clientes WHERE id = ? AND usuario_id = ?').get(Number(clienteId), usuarioId);
  if (!c) throw Object.assign(new Error('Cliente não encontrado'), { status: 404 });
  const op = oportunidades(c, 40, { estrito: true });
  if (op.itens.length) return { ok: true, total: op.itens.length, telefone: c.telefone || '', cliente: c.nome, texto: mensagemRadar({ para: c.nome, ramo: op.palavras.slice(0, 3).join(', '), uf: String(c.ufs || '').trim().split(/\s+/).filter(Boolean).join('/'), itens: op.itens, total: op.itens.length }) };
  const al = db.prepare('SELECT id FROM alertas WHERE cliente_id = ? AND usuario_id = ? ORDER BY id DESC LIMIT 1').get(c.id, usuarioId);
  if (al) { const r = mensagemWhatsApp(usuarioId, al.id); if (r.ok) return r; }
  return { ok: false, motivo: op.palavras.length ? 'Não há licitações abertas com as palavras da ficha deste cliente.' : 'Preencha em "Dados" o que o cliente vende (palavras) ou crie um alerta para ele em Alertas, para eu montar o radar.' };
}
