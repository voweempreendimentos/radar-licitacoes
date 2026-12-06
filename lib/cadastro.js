// Novos clientes: empresas que ainda não vendem para o governo, tiradas dos dados abertos do CNPJ (Receita Federal).
// A Receita publica todo mês ~5 GB em arquivos .zip (Estabelecimentos0..9, Empresas0..9). Lemos em fluxo, sem gravar
// o arquivo em disco: cada .zip tem um único .csv (separado por ";", entre aspas, em latin1).
// Ficam só: estabelecimento matriz, ativo, com e-mail, aberto há mais de 1 ano, nos ramos escolhidos (CNAE principal).
// Antes do contato, o SICAF diz se a empresa já é fornecedora do governo (aí ela sai da lista).
import { Readable } from 'node:stream';
import { createInflateRaw } from 'node:zlib';
import { db, getConfig, setConfig } from './db.js';

const WEBDAV = 'https://arquivos.receitafederal.gov.br/public.php/webdav';
const TOKEN = process.env.RECEITA_CNPJ_TOKEN || 'YggdBLfdninEJX9'; // compartilhamento público "Dados abertos CNPJ"
const AUTH = 'Basic ' + Buffer.from(`${TOKEN}:`).toString('base64');

// ramos (pelo começo do CNAE principal)
export const SEGMENTOS = {
  obras: { nome: 'Construtoras e engenharia', cnaes: ['41', '42', '43', '7111', '7112', '7119'], busca: 'obra OR reforma OR construção OR pavimentação' },
  material: { nome: 'Materiais de construção', cnaes: ['4741', '4742', '4743', '4744', '4672', '4673', '4679'], busca: 'material de construção OR material elétrico OR material hidráulico' },
  servicos: { nome: 'Serviços em geral', cnaes: ['8111', '8121', '8122', '8129', '8130', '8011', '8012', '8020', '4924', '4929', '7711', '7719', '7732', '8230', '3311', '3312', '3313', '3314', '9511', '3811', '3812', '3821', '7810', '7820', '7830', '5620'], busca: 'limpeza OR manutenção OR vigilância OR transporte OR locação OR eventos' },
  comercio: { nome: 'Comércio em geral', cnaes: ['4761', '4647', '4751', '4651', '4754', '4637', '4639', '4691', '4644', '4645', '4773', '4649', '4781', '4642', '4731', '4530', '4753', '4789', '4763'], busca: 'aquisição OR material de expediente OR gêneros alimentícios OR medicamentos OR informática' },
};
// ramo da empresa pelo CNAE → palavras para contar as licitações abertas daquele ramo (busca FTS5, sem acento)
const RAMOS = [
  ['4321', 'instalações elétricas', '"eletric"* OR "iluminacao"*'], ['4322', 'instalações hidráulicas e climatização', '"hidraulic"* OR "ar condicionado" OR "climatiza"*'],
  ['7111', 'arquitetura e engenharia', '"projeto"* OR "engenharia"'], ['7112', 'arquitetura e engenharia', '"projeto"* OR "engenharia"'], ['7119', 'arquitetura e engenharia', '"projeto"* OR "engenharia"'],
  ['42', 'obras de infraestrutura', '"paviment"* OR "drenagem" OR "saneamento" OR "obra"* OR "recapeamento"'],
  ['41', 'construção e reformas', '"obra"* OR "reforma"* OR "construcao" OR "ampliacao"'], ['43', 'construção e reformas', '"obra"* OR "reforma"* OR "construcao" OR "ampliacao"'],
  ['4741', 'tintas e materiais de construção', '("material"* OR "materiais") AND ("construcao" OR "pintura" OR "tinta"*)'],
  ['4742', 'material elétrico', '("material"* OR "materiais") AND "eletric"*'], ['4673', 'material elétrico', '("material"* OR "materiais") AND "eletric"*'],
  ['4743', 'vidros', '"vidro"* OR "esquadria"*'],
  ['4744', 'materiais de construção', '("material"* OR "materiais") AND ("construcao" OR "hidraulic"* OR "eletric"*)'], ['4672', 'ferragens e ferramentas', '"ferragen"* OR "ferramenta"*'],
  ['4679', 'materiais de construção', '("material"* OR "materiais") AND ("construcao" OR "hidraulic"*)'],
  ['812', 'limpeza e conservação', '"limpeza" OR "conservacao" OR "higienizacao" OR "dedetiza"*'], ['8111', 'manutenção predial', '"manutencao predial" OR "facilities" OR "limpeza"'],
  ['8130', 'paisagismo e roçada', '"rocada" OR "paisagismo" OR "jardinagem" OR "poda"'],
  ['801', 'vigilância e segurança', '"vigilancia" OR "seguranca patrimonial" OR "monitoramento"'], ['8020', 'vigilância e segurança', '"vigilancia" OR "monitoramento"'],
  ['4924', 'transporte escolar', '"transporte escolar"'], ['4929', 'transporte e fretamento', '"transporte"* OR "fretamento"'],
  ['7711', 'locação de veículos', '"locacao" AND "veiculo"*'], ['7719', 'locação de veículos e máquinas', '"locacao"'], ['7732', 'locação de máquinas', '"locacao" AND ("maquina"* OR "equipamento"*)'],
  ['8230', 'eventos', '"evento"* OR "sonorizacao" OR "palco"*'], ['33', 'manutenção de máquinas e equipamentos', '"manutencao" AND ("equipamento"* OR "maquina"*)'],
  ['9511', 'informática e manutenção de computadores', '"informatica" OR "computador"*'], ['38', 'coleta e destinação de resíduos', '"residuo"* OR "coleta de lixo" OR "aterro"'],
  ['78', 'terceirização de mão de obra', '"mao de obra" OR "terceiriza"* OR "postos de trabalho"'], ['5620', 'refeições e alimentação', '"refeic"* OR "alimentacao" OR "marmitex" OR "lanche"*'],
  ['4761', 'papelaria e material de expediente', '"expediente" OR "papelaria" OR "material escolar"'], ['4647', 'papelaria e material de expediente', '"expediente" OR "papelaria" OR "material escolar"'],
  ['4751', 'informática', '"informatica" OR "computador"* OR "notebook"* OR "toner"*'], ['4651', 'informática', '"informatica" OR "computador"* OR "notebook"* OR "toner"*'],
  ['4754', 'móveis', '"moveis" OR "mobiliario" OR "cadeira"*'], ['4637', 'gêneros alimentícios', '"generos alimenticios" OR "alimenticio"* OR "merenda"'],
  ['4639', 'gêneros alimentícios', '"generos alimenticios" OR "alimenticio"* OR "merenda"'], ['4691', 'gêneros alimentícios e materiais', '"generos alimenticios" OR "alimenticio"* OR "material de consumo"'],
  ['4644', 'medicamentos', '"medicamento"*'], ['4645', 'material médico-hospitalar', '"hospitalar"* OR "material medico" OR "odontolog"*'], ['4773', 'material médico-hospitalar', '"hospitalar"* OR "material medico" OR "ortope"*'],
  ['4649', 'produtos de limpeza, higiene e utilidades', '"limpeza" OR "higiene" OR "copa e cozinha" OR "eletrodomestico"*'], ['4753', 'eletrodomésticos', '"eletrodomestico"* OR "ar condicionado" OR "eletroeletronico"*'],
  ['4781', 'uniformes e vestuário', '"uniforme"* OR "fardamento"* OR "vestuario"'], ['4642', 'uniformes e vestuário', '"uniforme"* OR "fardamento"* OR "vestuario"'],
  ['4731', 'combustíveis', '"combustive"* OR "gasolina" OR "diesel"'], ['4530', 'peças para veículos', '"pecas" AND "veiculo"* OR "pneu"*'],
  ['4763', 'artigos esportivos', '"esportivo"* OR "material esportivo"'], ['4789', 'materiais diversos', '"material de consumo" OR "materiais diversos"'],
];
const RAMOS_ORDEM = [...RAMOS].sort((a, b) => b[0].length - a[0].length);
/** Ramos sem repetição (rótulo → busca), para escolher num menu */
export const RAMOS_LISTA = [...new Map(RAMOS.map(([, rotulo, fts]) => [rotulo, fts])).entries()].map(([rotulo, fts]) => ({ rotulo, fts })).sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
export function ramoDe(cnae) {
  const c = String(cnae || '');
  const r = RAMOS_ORDEM.find(([p]) => c.startsWith(p)); // o prefixo mais longo (mais específico) primeiro
  return r ? { rotulo: r[1], fts: r[2] } : null;
}

export function segmentoDe(cnae) {
  const c = String(cnae || '');
  for (const [k, s] of Object.entries(SEGMENTOS)) if (s.cnaes.some((p) => c.startsWith(p))) return k;
  return null;
}

db.exec(`CREATE TABLE IF NOT EXISTS cadastro_empresas (
  cnpj TEXT PRIMARY KEY, basico TEXT NOT NULL, razao TEXT, fantasia TEXT, segmento TEXT NOT NULL, cnae TEXT,
  uf TEXT, municipio TEXT, email TEXT, telefone TEXT, telefone2 TEXT, porte TEXT, natureza TEXT, capital REAL, abertura TEXT,
  sicaf INTEGER,          -- NULL = não consultado; 1 = já é fornecedor do governo; 0 = não está no SICAF
  sicaf_em TEXT, lead_id INTEGER, importado_em TEXT NOT NULL DEFAULT (datetime('now')))`);
db.exec('CREATE INDEX IF NOT EXISTS idx_cad_basico ON cadastro_empresas(basico)');
db.exec('CREATE INDEX IF NOT EXISTS idx_cad_seg ON cadastro_empresas(segmento, uf)');
db.exec('CREATE INDEX IF NOT EXISTS idx_cad_fila ON cadastro_empresas(lead_id, sicaf)');
db.exec('CREATE TABLE IF NOT EXISTS cadastro_municipios (codigo TEXT PRIMARY KEY, nome TEXT)');

export const importacao = { rodando: false, etapa: '', arquivo: '', linhas: 0, guardadas: 0, erro: null, inicio: null, fim: null };

/** Lista os arquivos do mês mais recente publicado pela Receita */
async function mesMaisRecente() {
  const r = await fetch(`${WEBDAV}/`, { method: 'PROPFIND', headers: { Authorization: AUTH, Depth: '1' }, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`Receita respondeu ${r.status}`);
  const meses = [...(await r.text()).matchAll(/\/public\.php\/webdav\/(\d{4}-\d{2})\//g)].map((m) => m[1]).sort();
  if (!meses.length) throw new Error('Nenhum mês publicado pela Receita');
  return meses.at(-1);
}

/** Abre um .zip da Receita em fluxo e entrega as linhas do CSV (latin1 → texto) */
export async function* linhasDoZip(url) {
  const r = await fetch(url, { headers: { Authorization: AUTH } });
  if (!r.ok || !r.body) throw new Error(`Download falhou (${r.status}): ${url.split('/').pop()}`);
  const fonte = Readable.fromWeb(r.body);
  // cabeçalho local do zip: 30 bytes + nome + extra; depois vem o conteúdo comprimido (deflate)
  let buf = Buffer.alloc(0);
  const it = fonte[Symbol.asyncIterator]();
  while (buf.length < 30) { const { value, done } = await it.next(); if (done) throw new Error('zip vazio'); buf = Buffer.concat([buf, value]); }
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error('não é um zip');
  const metodo = buf.readUInt16LE(8), nomeLen = buf.readUInt16LE(26), extraLen = buf.readUInt16LE(28);
  while (buf.length < 30 + nomeLen + extraLen) { const { value, done } = await it.next(); if (done) throw new Error('zip cortado'); buf = Buffer.concat([buf, value]); }
  if (metodo !== 8) throw new Error(`compressão ${metodo} não suportada`);
  const inflate = createInflateRaw();
  const resto = buf.subarray(30 + nomeLen + extraLen);
  (async () => {
    try {
      if (resto.length && !inflate.write(resto)) await new Promise((ok) => inflate.once('drain', ok));
      for (;;) {
        const { value, done } = await it.next();
        if (done || inflate.destroyed) break;
        if (!inflate.write(value)) await new Promise((ok) => inflate.once('drain', ok));
      }
      inflate.end();
    } catch (e) { inflate.destroy(e); }
  })();
  const dec = new TextDecoder('latin1');
  let sobra = '';
  try {
    for await (const pedaco of inflate) {
      const texto = sobra + dec.decode(pedaco, { stream: true });
      const partes = texto.split('\n');
      sobra = partes.pop();
      for (const l of partes) yield l;
    }
  } catch (e) {
    // o deflate termina antes do "data descriptor"/diretório central do zip: o erro depois do fim é esperado
    if (!/unexpected end|invalid|incorrect/i.test(e.message)) throw e;
  } finally { fonte.destroy(); }
  if (sobra.trim()) yield sobra;
}
const campos = (l) => l.replace(/\r$/, '').replace(/^"|"$/g, '').split('";"');

const umAnoAtras = () => new Date(Date.now() - 365 * 86400_000).toISOString().slice(0, 10).replace(/-/g, '');
const tel = (ddd, n) => { const d = String(ddd || '').replace(/\D/g, ''), t = String(n || '').replace(/\D/g, ''); return d && t.length >= 8 ? d.slice(-2) + t : ''; };
const emailOk = (e) => /^[^\s@;,]+@[^\s@;,]+\.[a-z]{2,}$/i.test(e) && !/(@(gmail|hotmail)\.com\.br$|contabil|contador|escritorio|assessoria)/i.test(e);

/** Filtra uma linha de Estabelecimentos; devolve o registro ou null */
export function filtrarEstabelecimento(f, limiteAbertura = umAnoAtras()) {
  // layout: 0 básico, 1 ordem, 2 dv, 3 matriz(1)/filial(2), 4 fantasia, 5 situação (02 = ativa), 10 início atividade,
  // 11 CNAE principal, 19 UF, 20 município (código), 21-22 DDD/tel 1, 23-24 DDD/tel 2, 27 e-mail
  if (f.length < 28 || f[3] !== '1' || f[5] !== '02') return null;
  const segmento = segmentoDe(f[11]);
  if (!segmento || !(f[10] && f[10] <= limiteAbertura)) return null;
  const email = String(f[27] || '').trim().toLowerCase();
  if (!emailOk(email)) return null;
  return { cnpj: f[0] + f[1] + f[2], basico: f[0], fantasia: f[4].trim(), segmento, cnae: f[11], uf: f[19], municipio: f[20], email,
    telefone: tel(f[21], f[22]), telefone2: tel(f[23], f[24]), abertura: f[10] };
}

/** Importação completa (Estabelecimentos → Empresas → Municípios). Leva de 30 a 90 minutos; roda uma vez por mês. */
export async function importar({ arquivos = null } = {}) {
  if (importacao.rodando) return importacao;
  Object.assign(importacao, { rodando: true, etapa: 'Procurando o mês mais recente…', arquivo: '', linhas: 0, guardadas: 0, erro: null, inicio: new Date().toISOString(), fim: null });
  try {
    const mes = await mesMaisRecente();
    const base = `${WEBDAV}/${mes}`;
    const lista = arquivos ?? Array.from({ length: 10 }, (_, i) => i);
    // 1) estabelecimentos
    const ins = db.prepare(`INSERT INTO cadastro_empresas (cnpj, basico, fantasia, segmento, cnae, uf, municipio, email, telefone, telefone2, abertura)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(cnpj) DO UPDATE SET fantasia = excluded.fantasia, segmento = excluded.segmento, cnae = excluded.cnae,
      uf = excluded.uf, municipio = excluded.municipio, email = excluded.email, telefone = excluded.telefone, telefone2 = excluded.telefone2, importado_em = datetime('now')`);
    const lim = umAnoAtras();
    // amostra: até CAP empresas por ramo e estado, sorteadas ao longo de todos os arquivos (renovada todo mês).
    // As que já viraram oportunidade ou já foram consultadas no SICAF ficam; as outras saem para dar lugar ao sorteio novo.
    const CAP = Number(process.env.CADASTRO_POR_RAMO_UF || 6000), PROB = Number(process.env.CADASTRO_AMOSTRA || 0.25);
    if (!arquivos) db.prepare('DELETE FROM cadastro_empresas WHERE lead_id IS NULL AND sicaf IS NULL').run();
    const contagem = new Map(db.prepare('SELECT segmento || uf k, COUNT(*) n FROM cadastro_empresas GROUP BY k').all().map((r) => [r.k, r.n]));
    for (const n of lista) {
      importacao.etapa = 'Lendo estabelecimentos'; importacao.arquivo = `Estabelecimentos${n}.zip`;
      let lote = [];
      const gravar = () => { db.exec('BEGIN'); try { for (const r of lote) ins.run(r.cnpj, r.basico, r.fantasia, r.segmento, r.cnae, r.uf, r.municipio, r.email, r.telefone, r.telefone2, r.abertura); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } lote = []; };
      for await (const l of linhasDoZip(`${base}/Estabelecimentos${n}.zip`)) {
        importacao.linhas++;
        const r = filtrarEstabelecimento(campos(l), lim);
        if (!r || Math.random() > PROB) continue;
        const k = r.segmento + r.uf, q = contagem.get(k) || 0;
        if (q >= CAP) continue;
        contagem.set(k, q + 1);
        lote.push(r); importacao.guardadas++; if (lote.length >= 5000) gravar();
      }
      if (lote.length) gravar();
    }
    // 2) empresas: razão social, natureza jurídica, porte, capital — só para os básicos guardados
    const temBasico = db.prepare('SELECT 1 FROM cadastro_empresas WHERE basico = ? LIMIT 1');
    const upd = db.prepare('UPDATE cadastro_empresas SET razao = ?, natureza = ?, capital = ?, porte = ? WHERE basico = ?');
    for (const n of lista) {
      importacao.etapa = 'Lendo razão social e porte'; importacao.arquivo = `Empresas${n}.zip`;
      db.exec('BEGIN');
      let k = 0;
      try {
        for await (const l of linhasDoZip(`${base}/Empresas${n}.zip`)) {
          const f = campos(l); // 0 básico, 1 razão social, 2 natureza, 3 qualificação, 4 capital, 5 porte (01 não informado, 03 ME, 05 EPP)
          if (!temBasico.get(f[0])) continue;
          upd.run(f[1].trim(), f[2], Number(String(f[4] || '0').replace(',', '.')) || 0, { '01': '', '03': 'ME', '05': 'EPP' }[f[5]] ?? 'Demais', f[0]);
          if (++k % 20000 === 0) { db.exec('COMMIT'); db.exec('BEGIN'); }
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    // empresário individual / MEI (natureza 2135) não tem estrutura para licitar com frequência: sai
    db.prepare("DELETE FROM cadastro_empresas WHERE natureza = '2135' AND lead_id IS NULL").run();
    // 3) nomes dos municípios
    importacao.etapa = 'Lendo municípios'; importacao.arquivo = 'Municipios.zip';
    const insM = db.prepare('INSERT OR REPLACE INTO cadastro_municipios (codigo, nome) VALUES (?, ?)');
    for await (const l of linhasDoZip(`${base}/Municipios.zip`)) { const f = campos(l); if (f[0]) insM.run(f[0], f[1]); }
    setConfig('cadastro_mes', mes);
    setConfig('cadastro_importado', String(Date.now()));
    importacao.etapa = 'Pronto';
  } catch (e) { importacao.erro = e.message; console.error('[cadastro]', e.message); }
  finally { importacao.rodando = false; importacao.fim = new Date().toISOString(); }
  return importacao;
}

export const precisaImportar = () => Date.now() - Number(getConfig('cadastro_importado') || 0) > 30 * 86400_000;
