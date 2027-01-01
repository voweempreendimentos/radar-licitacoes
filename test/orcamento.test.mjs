// Orçamento e proposta: BDI (fórmula do TCU), preços em centavos, curva ABC, readequação ao lance vencedor, planilhas, Excel e PDF (sem rede).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-'));
const orc = await import('../lib/orcamento.js');
const { porExtenso } = await import('../lib/pdfproposta.js');
const auth = await import('../lib/auth.js');

const soma = (itens, campo) => Math.round(itens.reduce((t, i) => t + i[campo] * i.quantidade, 0) * 100) / 100;
const BDI = { ac: 4, s: 0.8, r: 1.27, g: 0, df: 1.23, l: 7.4, pis: 0.65, cofins: 3, iss: 3, cprb: 0 };
const base = (extra = {}) => ({ titulo: 'Reforma da escola', bdi: { adotado: 25 }, bdiMaterial: { ativo: false }, itens: [
  { descricao: 'Alvenaria', unidade: 'm2', quantidade: 100, custo: 80, referencia: 110 },
  { descricao: 'Pintura', unidade: 'm2', quantidade: 250, custo: 20, referencia: 30 },
  { descricao: 'Porta de madeira', unidade: 'un', quantidade: 12, custo: 300, referencia: 420, tipo: 'material' },
  { descricao: 'Limpeza final', unidade: 'vb', quantidade: 1, custo: 1500, referencia: 2000 }], ...extra });

test('BDI: fórmula do TCU, valor adotado pelo edital e impostos impossíveis', () => {
  const I = 0.0665, esperado = ((1 + 0.04 + 0.008 + 0.0127 + 0) * 1.0123 * 1.074) / (1 - I) - 1;
  assert.equal(orc.calcularBdi(BDI), Math.round(esperado * 1e4) / 100);
  assert.ok(orc.calcularBdi(BDI) > 20 && orc.calcularBdi(BDI) < 26, 'deveria ficar na faixa de referência do TCU');
  assert.equal(orc.calcularBdi({ adotado: 24.5, ...BDI }), 24.5, 'o BDI do edital prevalece');
  assert.equal(orc.calcularBdi({ iss: 60, cofins: 40 }), null, 'impostos somando 100% ou mais não têm BDI');
  assert.equal(orc.calcularBdi({}), 0);
});

test('preços: custo × (1 + BDI) em centavos, totais, teto e item sem custo usa a referência', () => {
  const c = orc.calcular(base());
  const [alv, pint, porta, limp] = c.itens;
  assert.equal(alv.precoUnit, 100); assert.equal(alv.total, 10000);
  assert.equal(pint.precoUnit, 25); assert.equal(pint.total, 6250);
  assert.equal(c.totais.preco, soma(c.itens, 'precoUnit'));
  assert.equal(c.totais.custo, 80 * 100 + 20 * 250 + 300 * 12 + 1500);
  assert.equal(c.totais.referencia, 110 * 100 + 30 * 250 + 420 * 12 + 2000);
  assert.equal(c.totais.itensAcimaTeto, 0);
  assert.equal(orc.calcular(base({ itens: [{ descricao: 'X', quantidade: 2, custo: 100, referencia: 110 }] })).itens[0].acimaTeto, true, '125 > 110');
  const sem = orc.calcular(base({ itens: [{ descricao: 'Sem custo', quantidade: 3, referencia: 40 }] }));
  assert.equal(sem.itens[0].semCusto, true); assert.equal(sem.itens[0].precoUnit, 40); assert.equal(sem.totais.itensSemCusto, 1);
  const arred = orc.calcular(base({ bdi: { adotado: 22.23 }, itens: [{ descricao: 'Y', quantidade: 3, custo: 10.01 }] }));
  assert.equal(arred.itens[0].precoUnit, 12.24); assert.equal(arred.itens[0].total, 36.72, 'total vem do preço unitário já arredondado');
});

test('BDI diferenciado para material e BDI próprio do item', () => {
  const c = orc.calcular(base({ bdiMaterial: { ativo: true, adotado: 15 }, itens: [
    { descricao: 'Tinta', quantidade: 10, custo: 100, tipo: 'material' }, { descricao: 'Serviço', quantidade: 10, custo: 100 }, { descricao: 'Especial', quantidade: 10, custo: 100, bdiItem: 10 }] }));
  assert.deepEqual(c.itens.map((i) => i.precoUnit), [115, 125, 110]);
});

test('curva ABC: A até 80% do valor, B até 95%, C o resto', () => {
  const c = orc.calcular(base({ bdi: { adotado: 0 }, itens: [
    { descricao: 'grande', quantidade: 1, custo: 800 }, { descricao: 'médio', quantidade: 1, custo: 150 }, { descricao: 'pequeno', quantidade: 1, custo: 50 }] }));
  const abc = Object.fromEntries(c.itens.map((i) => [i.descricao, i.abc]));
  assert.deepEqual(abc, { grande: 'A', 'médio': 'B', pequeno: 'C' });
  assert.equal(Math.round(c.itens.reduce((t, i) => t + i.participacao, 0)), 100);
});

test('readequação linear: o total fecha no centavo no valor final e nenhum item passa do teto', () => {
  const o = base(), valor = 15_337.41, r = orc.readequar(o, valor, 'linear');
  assert.equal(r.total, valor);
  assert.equal(Math.round(r.itens.reduce((t, i) => t + i.precoReadequado * i.quantidade, 0) * 100) / 100, valor, 'a soma dos itens precisa bater com o total');
  assert.ok(r.itens.every((i) => i.precoReadequado <= i.referencia + 1e-9), 'item acima do teto do edital');
  assert.ok(r.itens.every((i) => i.precoReadequado > 0));
  assert.ok(r.descontoGlobal > 0);
});

test('readequação fecha no centavo em vários valores (mesmo com quantidades quebradas)', () => {
  const o = base({ itens: [
    { descricao: 'A', quantidade: 37.5, custo: 13.37, referencia: 20.1 }, { descricao: 'B', quantidade: 3, custo: 99.99, referencia: 140 },
    { descricao: 'C', quantidade: 125, custo: 0.87, referencia: 1.5 }, { descricao: 'D', quantidade: 7, custo: 455.5, referencia: 700 }] });
  const total = orc.calcular(o).totais.referencia;
  for (const pct of [3.3, 7.77, 12.5, 20]) {
    const alvo = Math.round(total * (1 - pct / 100) * 100) / 100, r = orc.readequar(o, alvo, 'linear');
    assert.ok(r.total <= alvo + 1e-9, `passou do valor final (${r.total} > ${alvo})`);
    assert.ok(alvo - r.total < 0.05, `sobrou ${(alvo - r.total).toFixed(2)} sem distribuir em ${pct}%`);
  }
});

test('readequação: quando um único item com quantidade enorme não permite fechar o centavo, a sobra é avisada (nunca passa do valor)', () => {
  const o = base({ itens: [{ descricao: 'A', quantidade: 37.5, custo: 13.37, referencia: 20.1 }, { descricao: 'C', quantidade: 1250, custo: 0.87, referencia: 1.5 }] });
  const alvo = Math.round(orc.calcular(o).totais.referencia * 0.99 * 100) / 100, r = orc.readequar(o, alvo, 'linear');
  assert.ok(r.total <= alvo);
  if (alvo - r.total > 0.005) assert.ok(r.avisos.some((a) => /Sobra de/.test(a)), 'sobra sem aviso');
});

test('readequação só do BDI: mantém os custos e devolve o BDI resultante', () => {
  const o = base(), c = orc.calcular(o), alvo = Math.round(c.totais.custo * 1.18 * 100) / 100;
  const r = orc.readequar(o, alvo, 'bdi');
  assert.equal(r.total, alvo);
  assert.ok(Math.abs(r.bdiResultante - 18) < 0.01, `BDI resultante ${r.bdiResultante}`);
  assert.throws(() => orc.readequar(base({ itens: [{ descricao: 'sem custo', quantidade: 1, referencia: 10 }] }), 5, 'bdi'), /preencha o custo/);
});

test('readequação: avisos de prejuízo e de inexequibilidade (75% na engenharia) e recusa de valores inválidos', () => {
  const o = base();
  assert.throws(() => orc.readequar(o, 0), /Informe o valor final/);
  assert.throws(() => orc.readequar(o, -5), /Informe o valor final/);
  const custo = orc.calcular(o).totais.custo;
  const r = orc.readequar(o, custo * 0.7, 'linear');
  assert.ok(r.avisos.some((a) => /abaixo do custo/.test(a)), 'deveria avisar prejuízo');
  assert.ok(r.avisos.some((a) => /75|inexequ/i.test(a)), 'obra abaixo de 75% deveria ter aviso de inexequibilidade');
  const bom = orc.readequar(o, orc.calcular(o).totais.preco * 0.95, 'linear');
  assert.ok(!bom.avisos.some((a) => /abaixo do custo/.test(a)));
  const semRef = base({ itens: [{ descricao: 'Z', quantidade: 1, custo: 100 }] });
  assert.throws(() => orc.readequar(semRef, 99999), /maior que a sua proposta/);
});

test('valor final pelo desconto sobre o valor do edital', () => {
  const o = base(), ref = orc.calcular(o).totais.referencia;
  assert.equal(orc.valorFinalDe(o, { modo: 'desconto', desconto: 10 }), Math.round(ref * 0.9 * 100) / 100);
  assert.equal(orc.valorFinalDe(o, { modo: 'valor', valorFinal: 1234.5 }), 1234.5);
  assert.equal(orc.valorFinalDe(o, null), null);
});

test('planilha do edital: CSV com ; e cabeçalho no meio, .xls antigo recusado, vazio recusado', async () => {
  const csv = 'PREFEITURA X\nPLANILHA ORÇAMENTÁRIA;;;;\nItem;Código;Descrição;Unid;Quant.;Preço Unitário com BDI\n1;123;Alvenaria de vedação;m2;100;110,50\n2;456;Pintura;m2;250;30,00\n';
  const r = await orc.lerPlanilha(Buffer.from(csv), 'orc.csv');
  assert.equal(r.linhas.length, 2);
  assert.deepEqual(Object.keys(r.sugestao).sort(), ['codigo', 'descricao', 'quantidade', 'referencia', 'unidade'].sort());
  assert.equal(r.cabecalho[r.sugestao.descricao], 'Descrição');
  assert.equal(r.cabecalho[r.sugestao.referencia], 'Preço Unitário com BDI');
  await assert.rejects(() => orc.lerPlanilha(Buffer.from('xx'), 'velha.xls'), /\.xls antigo/);
  await assert.rejects(() => orc.lerPlanilha(Buffer.from('\n\n'), 'v.csv'), /Não encontrei linhas/);
});

test('planilha do edital: .xlsx com várias abas usa a mais cheia', async () => {
  const wb = new ExcelJS.Workbook(); wb.addWorksheet('Capa').addRow(['Capa']);
  const ws = wb.addWorksheet('Orçamento'); ws.addRow(['Item', 'Descrição', 'Unid', 'Qtd', 'Preço unitário']);
  for (let i = 1; i <= 5; i++) ws.addRow([i, `Serviço ${i}`, 'un', i * 10, { formula: 'A1*2', result: 12.5 }]);
  const r = await orc.lerPlanilha(Buffer.from(await wb.xlsx.writeBuffer()), 'orc.xlsx');
  assert.equal(r.linhas.length, 5); assert.equal(r.linhas[0][1], 'Serviço 1'); assert.equal(r.linhas[0][4], 12.5, 'fórmula deve vir pelo resultado');
});

test('orçamentos salvos: criar, listar, atualizar com proposta, isolamento entre usuários e limite do plano grátis', async () => {
  const admin = auth.cadastrar({ nome: 'Admin', email: 'a@x.com', senha: 'senha12345', aceite: true });
  const outro = auth.cadastrar({ nome: 'Outro', email: 'o@x.com', senha: 'senha12345', aceite: true });
  const u = (id, plano) => ({ id, plano });
  assert.throws(() => orc.criar(u(outro, 'gratis'), { titulo: '  ' }), /Dê um nome/);
  const a = orc.criar(u(admin, 'pro'), base());
  assert.equal(a.itens.length, 4); assert.ok(a.calculo.totais.preco > 0);
  const lista = orc.listar(admin); assert.equal(lista.length, 1); assert.equal(lista[0].titulo, 'Reforma da escola'); assert.equal(lista[0].temProposta, false);
  const b = orc.atualizar(admin, a.id, { proposta: { modo: 'desconto', desconto: 8 } });
  assert.ok(b.readequada && Math.abs(b.readequada.total - orc.valorFinalDe(b, b.proposta)) < 0.05);
  assert.equal(orc.atualizar(admin, a.id, { proposta: { modo: 'desconto', desconto: 100 } }).proposta, null, 'desconto de 100% é recusado');
  assert.throws(() => orc.obter(outro, a.id), /não encontrado/, 'um usuário não pode ver o orçamento do outro');
  assert.throws(() => orc.atualizar(outro, a.id, { titulo: 'invadido' }), /não encontrado/);
  assert.throws(() => orc.remover(outro, a.id), /não encontrado/);
  for (let i = 0; i < 3; i++) orc.criar(u(outro, 'gratis'), base({ titulo: `Orç ${i}` }));
  assert.throws(() => orc.criar(u(outro, 'gratis'), base()), /permite até 3 orçamentos/);
  orc.remover(admin, a.id); assert.equal(orc.listar(admin).length, 0);
});

test('Excel e PDF: arquivos válidos com o conteúdo do orçamento e da proposta', async () => {
  const admin = auth.autenticar({ email: 'a@x.com', senha: 'senha12345' });
  const o = orc.criar({ id: admin, plano: 'pro' }, base({ titulo: 'Escola / Reforma: "teste"' }));
  const x = await orc.excelDe(admin, o.id, 'orcamento');
  assert.match(x.nome, /^Escola _ Reforma_ _teste_\.xlsx$/, 'nome do arquivo sem caracteres proibidos');
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.buf);
  const texto = []; wb.eachSheet((ws) => ws.eachRow((r) => r.eachCell((c) => texto.push(String(c.value?.result ?? c.value ?? '')))));
  assert.ok(texto.some((t) => /Alvenaria/.test(t)) && texto.some((t) => /Pintura/.test(t)));
  assert.throws(() => orc.excelDe(admin, o.id, 'proposta'), /Informe o desconto/);
  await assert.rejects(() => orc.pdfDe(admin, o.id, 'proposta', {}), /Informe o desconto/);
  orc.atualizar(admin, o.id, { proposta: { modo: 'desconto', desconto: 5 } });
  const p = await orc.pdfDe(admin, o.id, 'proposta', { razao: 'VOWE TECH SOLUCOES LTDA - ME', cnpj: '00.000.000/0001-00' });
  assert.equal(p.buf.subarray(0, 5).toString(), '%PDF-'); assert.ok(p.buf.length > 3000); assert.match(p.nome, /proposta readequada\.pdf$/);
  const pl = await orc.pdfDe(admin, o.id, 'orcamento', {}); assert.equal(pl.buf.subarray(0, 5).toString(), '%PDF-'); assert.match(pl.nome, /planilha\.pdf$/);
  const px = await orc.excelDe(admin, o.id, 'proposta'); assert.equal(px.buf.subarray(0, 2).toString(), 'PK'); assert.match(px.nome, /proposta readequada\.xlsx$/);
});

test('valor por extenso (usado na proposta)', () => {
  assert.equal(porExtenso(0), 'zero reais');
  assert.equal(porExtenso(1), 'um real');
  assert.equal(porExtenso(1.01), 'um real e um centavo');
  assert.equal(porExtenso(2.5), 'dois reais e cinquenta centavos');
  assert.equal(porExtenso(1000), 'mil reais');
  assert.equal(porExtenso(1200), 'mil e duzentos reais');
  assert.equal(porExtenso(2050), 'dois mil e cinquenta reais');
  assert.equal(porExtenso(101_500), 'cento e um mil e quinhentos reais');
  assert.equal(porExtenso(1_000_000), 'um milhão de reais');
  assert.equal(porExtenso(15_337.41), 'quinze mil trezentos e trinta e sete reais e quarenta e um centavos');
});
