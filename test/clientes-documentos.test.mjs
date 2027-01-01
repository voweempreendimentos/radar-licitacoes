// Clientes (CRM simples), trabalhos, documentos de habilitação, validades e radar de oportunidades — sem rede.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-'));
const auth = await import('../lib/auth.js');
const { db } = await import('../lib/db.js');
const cli = await import('../lib/clientes.js');
const docs = await import('../lib/documentos.js');
await import('../lib/prospeccao.js'); // cria a tabela de leads

const A = auth.cadastrar({ nome: 'Admin', email: 'a@x.com', senha: 'senha12345', aceite: true });
const B = auth.cadastrar({ nome: 'Outro', email: 'b@x.com', senha: 'senha12345', aceite: true });
const dia = (n) => new Date(Date.now() - 3 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const PDF = Buffer.from('%PDF-1.4 teste');

test('validade dos documentos: vencido, vencendo (até 15 dias), em dia e sem validade', () => {
  assert.equal(docs.situacao(dia(-1)).status, 'vencido');
  assert.equal(docs.situacao(dia(0)).status, 'vencendo'); assert.equal(docs.situacao(dia(15)).status, 'vencendo');
  assert.equal(docs.situacao(dia(16)).status, 'em_dia'); assert.equal(docs.situacao(dia(16)).dias, 16);
  assert.deepEqual(docs.situacao(null), { status: 'sem_validade', dias: null });
});

test('documentos da empresa: valida tipo, datas, formato e tamanho; nome do arquivo é limpo; isolamento; limite do plano', () => {
  const pro = { id: A, plano: 'pro' }, gratis = { id: B, plano: 'gratis' };
  assert.throws(() => docs.salvar(pro, { tipo: 'inventado' }, 'a.pdf', 'application/pdf', PDF), /tipo do documento/);
  assert.throws(() => docs.salvar(pro, { tipo: 'fgts', validade: '31/12/2030' }, 'a.pdf', 'application/pdf', PDF), /Data inválida/);
  assert.throws(() => docs.salvar(pro, { tipo: 'fgts' }, 'a.html', 'text/html', Buffer.from('<script>')), /Formato não aceito/);
  assert.throws(() => docs.salvar(pro, { tipo: 'fgts' }, 'a.pdf', 'application/pdf', Buffer.alloc(0)), /vazio/);
  assert.throws(() => docs.salvar(pro, { tipo: 'fgts' }, 'a.pdf', 'application/pdf', Buffer.alloc(docs.TAMANHO_MAX + 1)), /15 MB/);
  const d = docs.salvar(pro, { tipo: 'fgts', descricao: 'CRF', validade: dia(5) }, '../../etc/passwd"\r\n.pdf', 'application/pdf', PDF);
  assert.ok(!/[\\/\r\n"]/.test(d.nomeOriginal), 'nome do arquivo com caracteres perigosos'); assert.equal(d.status, 'vencendo'); assert.equal(d.tipoNome, 'CRF — FGTS');
  const { caminho } = docs.arquivo(A, d.id); assert.ok(existsSync(caminho)); assert.ok(caminho.endsWith('.pdf')); assert.deepEqual(readFileSync(caminho), PDF);
  assert.throws(() => docs.arquivo(B, d.id), /não encontrado/); assert.throws(() => docs.atualizar(B, d.id, { tipo: 'fgts' }), /não encontrado/); assert.throws(() => docs.remover(B, d.id), /não encontrado/);
  assert.equal(docs.atualizar(A, d.id, { tipo: 'fgts', validade: dia(90) }).status, 'em_dia');
  assert.equal(docs.listar(A).length, 1); assert.equal(docs.listar(B).length, 0);
  for (let i = 0; i < 10; i++) docs.salvar(gratis, { tipo: 'outro' }, `d${i}.pdf`, 'application/pdf', PDF);
  assert.throws(() => docs.salvar(gratis, { tipo: 'outro' }, 'x.pdf', 'application/pdf', PDF), /permite até 10 documentos/);
  docs.remover(A, d.id); assert.ok(!existsSync(caminho), 'o arquivo deve sair do disco junto'); assert.equal(docs.listar(A).length, 0);
});

test('clientes: cadastro com normalização, CNPJ repetido, isolamento entre usuários e exclusão', () => {
  assert.throws(() => cli.criar(A, { nome: '  ' }), /Informe o nome/);
  const c = cli.criar(A, { nome: ' Mercado Bom ', cnpj: '12.345.678/0001-95', email: 'CONTATO@Mercado.com', uf: 'sc', ufs: 'sc, rs; xx 99 sc', telefone: '48 99999-0000', plano: 'mensal', mensalidade: '1.500,50', diaCobranca: 40, status: 'estranho' });
  assert.equal(c.nome, 'Mercado Bom'); assert.equal(c.cnpj, '12345678000195'); assert.equal(c.email, 'contato@mercado.com'); assert.equal(c.uf, 'SC');
  assert.equal(c.ufs, 'SC RS', 'estados inexistentes e repetidos saem'); assert.equal(c.mensalidade, 1500.5); assert.equal(c.diaCobranca, null, 'dia de cobrança fora de 1–28 é ignorado'); assert.equal(c.status, 'ativo');
  assert.ok(c.historico.some((h) => /cadastrado/.test(h.texto)));
  assert.throws(() => cli.criar(A, { nome: 'Duplicado', cnpj: '12345678000195' }), /mesmo CNPJ|Já existe um cliente com este CNPJ/);
  assert.equal(cli.criar(B, { nome: 'Outro dono', cnpj: '12345678000195' }).nome, 'Outro dono', 'o mesmo CNPJ pode existir para outro usuário');
  assert.throws(() => cli.obter(B, c.id), /não encontrado/); assert.throws(() => cli.atualizar(B, c.id, { nome: 'x' }), /não encontrado/); assert.throws(() => cli.anotar(B, c.id, 'x'), /não encontrado/);
  const u = cli.atualizar(A, c.id, { status: 'pausado', notas: 'ligar segunda' });
  assert.equal(u.status, 'pausado'); assert.equal(u.nome, 'Mercado Bom', 'atualização parcial mantém os outros campos'); assert.ok(u.historico.some((h) => /ativo → pausado/.test(h.texto)));
  assert.throws(() => cli.anotar(A, c.id, '   '), /Escreva a anotação/);
  assert.ok(cli.anotar(A, c.id, 'Cliente pediu desconto').historico.some((h) => h.tipo === 'nota'));
  cli.remover(A, c.id); assert.throws(() => cli.obter(A, c.id), /não encontrado/);
});

test('trabalhos do cliente: datas de entrega e pagamento, valores a receber e recebido no painel', () => {
  const c = cli.criar(A, { nome: 'Construtora X', plano: 'mensal', mensalidade: 800, diaCobranca: 10 });
  let r = cli.salvarTrabalho(A, c.id, { tipo: 'readequada', descricao: 'Proposta da escola', valor: '2.500,00', prazo: dia(2) });
  const t = r.trabalhos[0]; assert.equal(t.status, 'orcado'); assert.equal(t.valor, 2500);
  r = cli.salvarTrabalho(A, c.id, { ...t, status: 'entregue' }, t.id); assert.equal(r.trabalhos[0].entregueEm, dia(0)); assert.equal(r.aReceber, 2500);
  let painel = cli.listar(A).painel; assert.ok(painel.aReceber >= 2500);
  r = cli.salvarTrabalho(A, c.id, { ...t, status: 'pago' }, t.id); assert.equal(r.trabalhos[0].pagoEm, dia(0)); assert.equal(r.recebido, 2500); assert.equal(r.aReceber, 0);
  assert.ok(r.historico.some((h) => /entregue → pago/.test(h.texto)));
  assert.equal(cli.salvarTrabalho(A, c.id, { tipo: 'inexistente', status: 'qualquer' }).trabalhos[0].tipo, 'outro');
  assert.throws(() => cli.salvarTrabalho(A, c.id, { tipo: 'outro' }, 99999), /Trabalho não encontrado/);
  assert.throws(() => cli.salvarTrabalho(B, c.id, { tipo: 'outro' }), /não encontrado/);
  assert.ok(painel.mensalidades >= 800 && painel.ativos >= 1);
  const lista = cli.listar(A).clientes.find((x) => x.id === c.id); assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(lista.proximaCobranca));
  r = cli.removerTrabalho(A, c.id, r.trabalhos.at(-1).id); assert.equal(r.trabalhos.length, 1);
});

test('documentos do cliente: formato e tamanho validados, vencimentos entram nas pendências e o arquivo sai junto', () => {
  const c = cli.criar(A, { nome: 'Cliente Docs' });
  assert.throws(() => cli.salvarDocumento(A, c.id, { tipo: 'nada' }, 'a.pdf', 'application/pdf', PDF), /Escolha o tipo/);
  assert.throws(() => cli.salvarDocumento(A, c.id, { tipo: 'fgts' }, 'a.exe', 'application/x-msdownload', PDF), /Formato não aceito/);
  let r = cli.salvarDocumento(A, c.id, { tipo: 'fgts', validade: dia(3) }, 'crf.pdf', 'application/pdf', PDF);
  r = cli.salvarDocumento(A, c.id, { tipo: 'cndt', validade: dia(-2), descricao: 'CNDT vencida' }, null, null, null); // só o registro, sem arquivo
  assert.equal(r.documentos.length, 2); assert.equal(r.docsVencidos, 1); assert.equal(r.docsVencendo, 1);
  const comArquivo = r.documentos.find((d) => d.temArquivo), a = cli.arquivoDocumento(A, c.id, comArquivo.id);
  assert.ok(existsSync(a.caminho)); assert.throws(() => cli.arquivoDocumento(B, c.id, comArquivo.id), /não encontrado/);
  assert.throws(() => cli.arquivoDocumento(A, c.id, r.documentos.find((d) => !d.temArquivo).id), /sem arquivo/);
  const p = cli.pendencias(A);
  assert.ok(p.docs.some((d) => d.cliente === 'Cliente Docs' && d.status === 'vencido') && p.docs.some((d) => d.cliente === 'Cliente Docs' && d.status === 'vencendo'));
  assert.equal(cli.atualizarDocumento(A, c.id, comArquivo.id, { validade: dia(200) }).documentos.find((d) => d.id === comArquivo.id).status, 'em_dia');
  assert.throws(() => cli.atualizarDocumento(A, c.id, comArquivo.id, { tipo: 'zzz' }), /Tipo de documento inválido/);
  cli.removerDocumento(A, c.id, comArquivo.id); assert.ok(!existsSync(a.caminho));
  cli.remover(A, c.id);
});

test('pendências: cobrança próxima e trabalho com prazo nos próximos 3 dias', () => {
  const hoje = new Date(Date.now() - 3 * 3600_000).getUTCDate();
  const c = cli.criar(A, { nome: 'Cobrança', plano: 'mensal', mensalidade: 300, diaCobranca: Math.min(28, hoje) });
  cli.salvarTrabalho(A, c.id, { tipo: 'outro', status: 'andamento', prazo: dia(1), descricao: 'Urgente' });
  const p = cli.pendencias(A);
  if (hoje <= 28) assert.ok(p.cobrancas.some((x) => x.nome === 'Cobrança'), 'cobrança do dia deve aparecer'); // depois do dia 28 a cobrança só cai no mês seguinte
  else assert.ok(!p.cobrancas.some((x) => x.nome === 'Cobrança'), 'dia 28 já passou: a próxima é no mês que vem');
  assert.ok(p.prazos.some((x) => x.cliente === 'Cobrança'));
  const fora = cli.criar(A, { nome: 'Cobrança distante', plano: 'mensal', mensalidade: 100, diaCobranca: hoje > 14 ? 5 : 20 });
  assert.ok(!cli.pendencias(A).cobrancas.some((x) => x.nome === 'Cobrança distante'), 'cobrança longe não entra');
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(cli.listar(A).clientes.find((x) => x.id === fora.id).proximaCobranca));
});

test('categorias do cliente: sinônimos usados pelos editais', () => {
  assert.ok(cli.sinonimos('RAIO-X').includes('radiológico'));
  assert.ok(cli.sinonimos('EPEIs').includes('equipamentos de proteção individual') || cli.sinonimos('EPI').includes('equipamentos de proteção individual'));
  assert.ok(cli.sinonimos('material hospitalar').includes('material médico hospitalar'));
  assert.deepEqual(cli.sinonimos('caneta'), ['caneta'], 'sem sinônimo conhecido, usa a própria palavra');
  assert.ok(!cli.sinonimos('equipamentos').includes('equipamentos'), 'palavra genérica demais não é buscada sozinha');
});

test('radar do cliente: só licitações abertas que falam do que ele vende, sem locação (modo estrito)', () => {
  const ins = db.prepare('INSERT INTO licitacoes (id, uf, municipio, objeto, orgao, encerramento, valor, dados) VALUES (?,?,?,?,?,?,?,?)');
  const objs = [['r1', 'SC', 'Aquisição de material odontológico para UBS'], ['r2', 'SC', 'Locação de equipamento odontológico'], ['r3', 'SP', 'Aquisição de material odontológico'], ['r4', 'SC', 'Construção de escola']];
  for (const [id, uf, objeto] of objs) ins.run(id, uf, 'Cidade', objeto, 'Órgão', '2099-01-01T10:00:00', 1000, JSON.stringify({ id, objeto, uf, municipio: 'Cidade', encerramentoPropostas: '2099-01-01T10:00:00' }));
  db.exec("INSERT INTO licitacoes_fts (rowid, objeto, orgao, municipio) SELECT rowid, objeto, orgao, municipio FROM licitacoes WHERE id IN ('r1','r2','r3','r4') AND rowid NOT IN (SELECT rowid FROM licitacoes_fts)");
  const r = cli.oportunidades({ palavras: 'odontológico', ufs: 'SC' }, 10, { estrito: true });
  const ids = r.itens.map((i) => i.id);
  assert.ok(ids.includes('r1')); assert.ok(!ids.includes('r2'), 'locação fica de fora'); assert.ok(!ids.includes('r3'), 'estado fora da ficha'); assert.ok(!ids.includes('r4'));
  assert.deepEqual(cli.oportunidades({ palavras: '' }).itens, []);
  const quer = cli.oportunidades({ palavras: 'locação odontológico', ufs: 'SC' }, 10, { estrito: true }).itens.map((i) => i.id);
  assert.ok(quer.includes('r2'), 'quem vende locação recebe as de locação');
});

test('da Prospecção para cliente: cria uma vez só e já abre o primeiro trabalho', () => {
  const lead = { id: 77, empresa: 'EMPRESA VENCEDORA LTDA', cnpj: '98765432000110', tipo: 'vencedor', servico: 'readequada', contato: { fantasia: 'Vencedora', celulares: ['48999990000'], email: 'v@x.com', cidade: 'Criciúma', uf: 'SC' }, licitacao: { objeto: 'Reforma de ponte', municipio: 'Criciúma', uf: 'SC' } };
  db.prepare("INSERT INTO leads (id, licitacao_id, cnpj, empresa, licitacao, tipo) VALUES (77, 'L-77', '98765432000110', 'X', '{}', 'vencedor')").run();
  const c = cli.deLead(A, lead);
  assert.equal(c.nome, 'Vencedora'); assert.equal(c.telefone, '48999990000'); assert.equal(c.trabalhos.length, 1); assert.equal(c.trabalhos[0].tipo, 'readequada'); assert.match(c.notas, /Venceu: Reforma de ponte/);
  assert.equal(cli.deLead(A, lead).id, c.id, 'não cria duplicado'); assert.equal(cli.deLead(A, { ...lead, id: 78 }).id, c.id, 'mesmo CNPJ reaproveita o cliente');
});
