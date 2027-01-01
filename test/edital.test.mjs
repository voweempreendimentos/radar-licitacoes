// Leitura de edital em PDF: informações principais, documentos exigidos e planilha orçamentária — sem rede.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import { lerEdital, analisar, extrairLinhas } from '../lib/edital.js';

const L = (...textos) => textos.map((texto, k) => ({ pagina: 1, y: 800 - k * 12, texto }));

function pdfCom(linhas) {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const partes = []; doc.on('data', (c) => partes.push(c));
  const fim = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))));
  doc.fontSize(10);
  for (const l of linhas) doc.text(l);
  doc.end();
  return fim;
}

const EDITAL = [
  'PREFEITURA MUNICIPAL DE ARARANGUÁ',
  'PREGÃO ELETRÔNICO Nº 045/2026',
  'OBJETO: Contratação de empresa para reforma da Escola Municipal Padre Alberto, conforme especificações deste edital e anexos.',
  '',
  'Sessão pública: 15/03/2027 às 09h30',
  'Valor total estimado: R$ 1.234.567,89',
  'Critério de julgamento: menor preço global. Modo de disputa: aberto e fechado.',
  'Participação exclusiva para ME e EPP.',
  'Garantia de proposta: 1% do valor estimado. Capital social mínimo de 10% do valor estimado.',
  'BDI de referência: 24,50%.',
  'HABILITAÇÃO: certidão de regularidade do FGTS (CRF), certidão conjunta da Receita Federal e Dívida Ativa da União,',
  'certidão negativa de débitos trabalhistas (CNDT), balanço patrimonial, contrato social, registro no CREA e atestado de capacidade técnica.',
  '1.1 87878 SINAPI Chapisco aplicado em alvenaria M2 120,00 8,50 1.020,00',
  '1.2 Demolição de alvenaria de tijolos M3 15,50 95,30 1.477,15',
];

test('lê o edital: modalidade, órgão, data, valor, critério, disputa, ME/EPP, garantia, capital e BDI', () => {
  const r = analisar(EDITAL.map((texto, k) => ({ pagina: 1, y: 800 - k * 12, texto })));
  assert.match(r.info.modalidade, /preg[aã]o eletr[oô]nico/i); assert.match(r.info.numero, /045\/2026/);
  assert.match(r.info.orgao, /PREFEITURA MUNICIPAL DE ARARANGUÁ/);
  assert.match(r.info.objeto, /reforma da Escola Municipal Padre Alberto/);
  assert.equal(r.info.sessao, '15/03/2027 às 09:30');
  assert.equal(r.info.valorEstimado, 1234567.89);
  assert.equal(r.info.criterio, 'Menor preço global'); assert.equal(r.info.modoDisputa, 'Aberto e fechado');
  assert.equal(r.info.exclusivoMeEpp, true); assert.equal(r.info.garantia, '1%'); assert.match(r.info.capitalMinimo, /^10%/); assert.equal(r.info.bdiEdital, 24.5);
});

test('documentos exigidos viram tipos da pasta Documentos, cada um com a página e o trecho', () => {
  const r = analisar(EDITAL.map((texto, k) => ({ pagina: 1, y: 800 - k * 12, texto })));
  const tipos = r.exigencias.map((e) => e.tipo);
  for (const t of ['fgts', 'cnd_federal', 'cndt', 'balanco', 'contrato_social', 'registro_conselho', 'atestado']) assert.ok(tipos.includes(t), `faltou ${t}`);
  assert.ok(!tipos.includes('sicaf'), 'não inventa exigência que o edital não faz');
  assert.ok(r.exigencias.every((e) => e.pagina === 1 && e.trecho.length > 5));
});

test('planilha orçamentária: lê as linhas com código, fonte, unidade, quantidade e preço', () => {
  const r = analisar(EDITAL.map((texto, k) => ({ pagina: 1, y: 800 - k * 12, texto })));
  assert.equal(r.itens.length, 2);
  assert.deepEqual([r.itens[0].item, r.itens[0].codigo, r.itens[0].fonte, r.itens[0].unidade, r.itens[0].quantidade, r.itens[0].referencia, r.itens[0].total], ['1.1', '87878', 'SINAPI', 'M2', 120, 8.5, 1020]);
  assert.deepEqual([r.itens[1].item, r.itens[1].unidade, r.itens[1].quantidade, r.itens[1].referencia], ['1.2', 'M3', 15.5, 95.3]);
  assert.match(r.itens[1].descricao, /Demolição de alvenaria/);
});

test('outros critérios e modos de disputa; texto sem nada conhecido volta vazio sem quebrar', () => {
  assert.equal(analisar(L('Critério: maior desconto sobre a tabela.')).info.criterio, 'Maior desconto');
  assert.equal(analisar(L('Julgamento pelo menor preço por item.')).info.criterio, 'Menor preço por item');
  assert.equal(analisar(L('Julgamento pelo menor preço por lote.')).info.criterio, 'Menor preço por lote');
  assert.equal(analisar(L('Será o menor preço.')).info.criterio, 'Menor preço');
  assert.equal(analisar(L('Modo de disputa: aberto')).info.modoDisputa, 'Aberto');
  assert.equal(analisar(L('Modo de disputa: fechado')).info.modoDisputa, 'Fechado');
  const vazio = analisar(L('Texto qualquer sem nada de edital.'));
  assert.deepEqual(vazio.info, {}); assert.deepEqual(vazio.exigencias, []); assert.deepEqual(vazio.itens, []);
  assert.deepEqual(analisar([]).itens, []);
});

test('PDF de verdade: extrai o texto e devolve as mesmas informações', async () => {
  const buf = await pdfCom(EDITAL);
  const r = await lerEdital(buf);
  assert.equal(r.paginas, 1); assert.ok(r.caracteres > 300); assert.equal(r.aviso, undefined);
  assert.equal(r.info.valorEstimado, 1234567.89); assert.equal(r.info.criterio, 'Menor preço global');
  assert.ok(r.exigencias.some((e) => e.tipo === 'fgts'));
  assert.equal(r.itens.length, 2, 'as duas linhas da planilha');
  const { linhas } = await extrairLinhas(buf);
  assert.ok(linhas.some((l) => /PREFEITURA MUNICIPAL/.test(l.texto)));
});

test('PDF sem texto (digitalizado) avisa para usar a planilha; arquivo que não é PDF é recusado', async () => {
  const vazio = await pdfCom([]);
  const r = await lerEdital(vazio);
  assert.match(r.aviso, /digitalizado/);
  await assert.rejects(() => lerEdital(Buffer.from('<html>não sou pdf</html>')), /Envie o edital em PDF/);
});
