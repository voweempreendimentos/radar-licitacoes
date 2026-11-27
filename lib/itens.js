// Busca dentro dos itens: baixa aos poucos os itens de cada licitação aberta e indexa a descrição.
// Na primeira vez são ~35 mil licitações (algumas horas, em segundo plano); depois só as novas.
import fs from 'node:fs';
import { db, transacao, DATA_DIR } from './db.js';
import { itens as itensPncp } from './pncp.js';

export const estado = { rodando: false, feitas: 0, falhas: 0, pausadoPorDisco: false };

// Folga mínima no disco: abaixo disso a indexação de itens para (o resto do site continua funcionando)
const FOLGA_MB = Number(process.env.ITENS_FOLGA_MB || 150);
export function discoLivreMB() {
  try { const s = fs.statfsSync(DATA_DIR); return Math.round((s.bavail * s.bsize) / 1048576); } catch { return Infinity; }
}

const pendentes = db.prepare(`SELECT l.id, l.dados FROM licitacoes l
  LEFT JOIN itens_status s ON s.licitacao_id = l.id WHERE s.licitacao_id IS NULL
  ORDER BY l.publicacao DESC LIMIT ?`);
const insItem = db.prepare('INSERT OR IGNORE INTO itens (licitacao_id, numero, descricao, quantidade, unidade, valor_unitario) VALUES (?, ?, ?, ?, ?, ?)');
const insFts = db.prepare('INSERT INTO itens_fts (rowid, descricao) VALUES (?, ?)');
const delFts = db.prepare('DELETE FROM itens_fts WHERE rowid IN (SELECT rowid FROM itens WHERE licitacao_id = ?)');
const delItens = db.prepare('DELETE FROM itens WHERE licitacao_id = ?');
const insStatus = db.prepare('INSERT OR REPLACE INTO itens_status (licitacao_id, quantidade) VALUES (?, ?)');

function guardar(id, lista) {
  transacao(() => {
    delFts.run(id);
    delItens.run(id);
    for (const i of lista.slice(0, 500)) {
      const desc = String(i.descricao || '').slice(0, 400); // descrição curta: economiza disco
      const r = insItem.run(id, i.numeroItem, desc, i.quantidade ?? null, i.unidadeMedida || null, i.orcamentoSigiloso ? null : i.valorUnitarioEstimado ?? null);
      if (r.changes) insFts.run(Number(r.lastInsertRowid), desc);
    }
    insStatus.run(id, lista.length);
    // Valor estimado da licitação = soma dos itens (quando o órgão não informou de outra forma)
    const atual = db.prepare('SELECT valor, dados FROM licitacoes WHERE id = ?').get(id);
    const abertos = lista.filter((i) => !i.orcamentoSigiloso && Number(i.valorTotal) > 0);
    if (atual && atual.valor == null && abertos.length) {
      const valor = Math.round(abertos.reduce((s, i) => s + Number(i.valorTotal), 0) * 100) / 100;
      const d = JSON.parse(atual.dados);
      d.valor = valor;
      db.prepare('UPDATE licitacoes SET valor = ?, dados = ? WHERE id = ?').run(valor, JSON.stringify(d), id);
    }
  });
}

/** Remove itens de licitações que já saíram da base (encerradas) */
export function limpar() {
  transacao(() => {
    db.exec(`DELETE FROM itens_fts WHERE rowid IN (SELECT rowid FROM itens WHERE licitacao_id NOT IN (SELECT id FROM licitacoes));
      DELETE FROM itens WHERE licitacao_id NOT IN (SELECT id FROM licitacoes);
      DELETE FROM itens_status WHERE licitacao_id NOT IN (SELECT id FROM licitacoes);`);
  });
}

/** Baixa itens das licitações que ainda não têm. Roda até acabar a fila (ou `limite`). */
export async function indexar({ concorrencia = 3, limite = Infinity } = {}) {
  if (estado.rodando) return;
  estado.rodando = true;
  let feitasNestaRodada = 0;
  try {
    limpar();
    while (feitasNestaRodada < limite) {
      if (discoLivreMB() < FOLGA_MB) {
        if (!estado.pausadoPorDisco) console.error(`[itens] Indexação pausada: só ${discoLivreMB()} MB livres no disco. Aumente o volume do Railway.`);
        estado.pausadoPorDisco = true;
        break;
      }
      estado.pausadoPorDisco = false;
      const lote = pendentes.all(Math.min(60, limite - feitasNestaRodada));
      if (!lote.length) break;
      let i = 0;
      await Promise.all(Array.from({ length: concorrencia }, async () => {
        while (i < lote.length) {
          const { id, dados } = lote[i++];
          const l = JSON.parse(dados);
          try {
            const lista = await itensPncp(l.orgaoCnpj, l.ano, l.sequencial, { ttlMs: 0, retries: 3 });
            guardar(id, Array.isArray(lista) ? lista : []);
            estado.feitas++;
            await new Promise((r) => setImmediate(r)); // deixa o servidor responder entre uma licitação e outra
          } catch {
            estado.falhas++;
            insStatus.run(id, -1); // marca para não travar a fila; tenta de novo mais tarde
          }
          feitasNestaRodada++;
        }
      }));
    }
    // Falhas ficam marcadas com -1: libera para nova tentativa na próxima rodada
    db.prepare("DELETE FROM itens_status WHERE quantidade = -1 AND buscado_em < datetime('now', '-1 hour')").run();
  } finally {
    estado.rodando = false;
  }
}

export function progresso() {
  const total = db.prepare('SELECT COUNT(*) n FROM licitacoes').get().n;
  const feitas = db.prepare('SELECT COUNT(*) n FROM itens_status s JOIN licitacoes l ON l.id = s.licitacao_id WHERE s.quantidade >= 0').get().n;
  const itens = db.prepare('SELECT COUNT(*) n FROM itens').get().n;
  return { licitacoes: total, comItens: feitas, itens, rodando: estado.rodando, pausadoPorDisco: estado.pausadoPorDisco,
    discoLivreMB: discoLivreMB(), percentual: total ? Math.round((feitas / total) * 100) : 0 };
}

export function itensDe(licitacaoId, numeros) {
  if (!numeros?.length) return [];
  return db.prepare(`SELECT numero, descricao, quantidade, unidade, valor_unitario valorUnitario FROM itens
    WHERE licitacao_id = ? AND numero IN (${numeros.slice(0, 50).map(() => '?').join(',')}) ORDER BY numero`).all(licitacaoId, ...numeros.slice(0, 50));
}
