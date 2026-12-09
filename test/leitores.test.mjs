// Testes dos leitores (sem rede): casos reais encontrados em editais e atas, para nenhuma melhoria futura
// estragar o que já funciona. Rodar com: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'radar-teste-')); // banco vazio só para os testes
const { sanearItens } = await import('../lib/pacote.js');
const { itensDeTabela } = await import('../lib/tabela.js');
const { lerAta } = await import('../lib/atas.js');
const { classificar, setorDe, normalizarTelefone, qualidadePrevia } = await import('../lib/prospeccao.js');
const { calcular, itensDeTexto } = await import('../lib/precos.js');

const soma = (l) => Math.round(l.reduce((t, i) => t + i.quantidade * i.referencia, 0) * 100) / 100;

test('saneamento: coluna "preço" que era o custo sem BDI vira preço com BDI (Santo André/Porto Mauá)', () => {
  const linhas = Array.from({ length: 8 }, (_, k) => ({ numero: `1.${k + 1}`, codigo: String(9000 + k), descricao: `SERVIÇO ${k}`, unidade: 'M2', quantidade: 10 + k, referencia: 100, total: Math.round((10 + k) * 100 * 1.2187 * 100) / 100 }));
  const r = sanearItens(linhas, 0);
  assert.equal(r[0].custo, 100);
  assert.ok(Math.abs(r[0].referencia - 121.87) < 0.01);
});

test('saneamento: linhas sem unidade e sem total (lixo de outra tabela) saem; item SINAPI com unidade não reconhecida fica (Araranguá)', () => {
  const bons = Array.from({ length: 10 }, (_, k) => ({ numero: `2.${k + 1}`, codigo: String(87000 + k), descricao: `ITEM ${k}`, unidade: 'M2', quantidade: 5, referencia: 10, total: 50 }));
  const chp = { numero: '2.20', codigo: '91692', descricao: 'SERRA CIRCULAR DE BANCADA - CHP DIURNO', unidade: '', quantidade: 20, referencia: 48.23, total: 964.6 };
  const lixo = { numero: '2.21', codigo: '87905', descricao: 'CHAPISCO APLICADO', unidade: '', quantidade: 2, referencia: 1, total: null };
  const r = sanearItens([...bons, chp, lixo], 0);
  assert.ok(r.some((i) => i.numero === '2.20'), 'item CHP de verdade foi removido');
  assert.ok(!r.some((i) => i.numero === '2.21'), 'lixo continuou');
});

test('saneamento: cláusulas numeradas do edital não viram item (Vitória)', () => {
  const r = sanearItens([{ numero: '5.3.1', descricao: 'A CONTRATADA prestará garantia', unidade: '', quantidade: 96, referencia: null, total: null }], 0);
  assert.equal(r.length, 0);
});

test('saneamento: linha que já fecha mantém o preço do edital (sem mexer nos centavos)', () => {
  const r = sanearItens(Array.from({ length: 6 }, (_, k) => ({ numero: String(k), codigo: 'X', descricao: `D${k}`, unidade: 'UN', quantidade: 3, referencia: 614.98, total: 1844.94 })), 0);
  assert.equal(r[0].referencia, 614.98);
});

test('saneamento: planilha repetida em outro bloco com outra numeração é removida', () => {
  const base = Array.from({ length: 20 }, (_, k) => ({ codigo: String(k), descricao: `SERVIÇO NÚMERO ${k}`, unidade: 'M', quantidade: 2, referencia: 10 + k, total: 2 * (10 + k) }));
  const r = sanearItens([...base.map((i, k) => ({ ...i, numero: `1.${k}` })), ...base.map((i, k) => ({ ...i, numero: `9.${k}` }))], 0);
  assert.equal(r.length, 20);
});

test('tabela (Excel): acha o cabeçalho mesmo com títulos mesclados e separa custo e preço com BDI (Monte Belo)', () => {
  const linhas = [
    ['PREFEITURA MUNICIPAL DE MONTE BELO/MG', 'PREFEITURA MUNICIPAL DE MONTE BELO/MG', 'PREFEITURA MUNICIPAL DE MONTE BELO/MG'],
    ['PLANILHA ORÇAMENTÁRIA', 'PLANILHA ORÇAMENTÁRIA', 'PLANILHA ORÇAMENTÁRIA'],
    ['Item', 'Código', 'Descriminação do ítem', 'Unid.', 'Quant.', 'Valor Unit.', 'Valor Unit. c/ BDI', 'Valor total c/ BDI'],
    ['1.0 SERVIÇOS PRELIMINARES', '1.0 SERVIÇOS PRELIMINARES', '1.0 SERVIÇOS PRELIMINARES'],
    ['1.1', 'ED-28427', 'FORNECIMENTO E COLOCAÇÃO DE PLACA DE OBRA', 'm²', 6, 400, 499.44, 2996.64],
    ['1.2', '93584', 'EXECUÇÃO DE DEPÓSITO EM CANTEIRO', 'm²', '12,5', '1.000,00', '1.248,60', '15.607,50'],
  ];
  const r = itensDeTabela(linhas);
  assert.equal(r.length, 2);
  assert.equal(r[0].custo, 400);
  assert.equal(r[0].referencia, 499.44);
  assert.equal(r[1].quantidade, 12.5);
  assert.equal(r[1].referencia, 1248.6);
});

test('tabela: aba que não é orçamento (memória de cálculo) não gera itens', () => {
  assert.equal(itensDeTabela([['MEMÓRIA DE CÁLCULO'], ['ITEM:', '1.1'], ['Quantidade', 'Quantidade', 1, 'Unidade']]).length, 0);
});

test('atas: os formatos das plataformas trazem empresa, CNPJ, situação e motivo', () => {
  const portal = lerAta([
    '17/12/2024 - 17:29:08 Sistema O fornecedor KANIA COMERCIO DE PRODUTOS HOSPITALARES LTDA foi inabilitado para o item 0024',
    'pelo pregoeiro.',
    '17/12/2024 - 17:29:08 Sistema Motivo: Não atendeu as exigências do edital, item 8.24.6',
    '17/12/2024 - 17:29:08 KANIA COMERCIO DE 41.836.567/0001-80 Item 0024 - Macarrão',
  ]);
  assert.equal(portal[0].tipo, 'inabilitada');
  assert.match(portal[0].motivo, /exig[eê]ncias do edital/);
  const digifred = lerAta(['DESCLASSIFICADOS', 'Razão Social Num Documento Oferta Inicial Oferta Final Dif.(%) ME',
    'VL - LOJA DE VARIEDADES 155 35.569.716/0001-99 391,00 111,43 Sim', 'INABILITADOS', 'MOVIMENTOS DO LOTE',
    '20/10/2026 07:58:50 DESCLASSIFICAÇÃO DE PARTICIPANTE PREGOEIRO', 'VL - LOJA DE VARIEDADES desclassificado. Motivo: A ficha técnica informa garantia de 3 meses.']);
  assert.equal(digifred[0].cnpj, '35569716000199');
  assert.match(digifred[0].motivo, /garantia/);
  const licitar = lerAta(['Fornecedor JL SOLUCOES EM ARQUITETURA E ENERGIA LTDA, CNPJ 52.555.529/0001-75 teve a proposta',
    'desclassificada, melhor lance: R$ 9.000,0000. Motivo: Considerando o item 1.2 do Edital', '27/11/2026 às 15:47:54 Outra coisa']);
  assert.equal(licitar[0].cnpj, '52555529000175');
  assert.match(licitar[0].motivo, /^Considerando/);
  assert.equal(lerAta(['Propostas cadastradas com valor acima do estimado serão desclassificadas ?']).length, 0);
});

test('motivo → serviço sugerido', () => {
  const c = (m, objeto = 'aquisição de material') => classificar({ tipo: 'desclassificada', motivo: m, objeto }).servico;
  assert.equal(c('Não comprovou acervo profissional nem operacional'), 'habilitacao');
  assert.equal(c('A ficha técnica apresentada informa garantia de 3 meses'), 'edital');
  assert.equal(c('preço manifestamente inexequível'), 'propostas');
  assert.equal(c('proposta superior ao valor estimado', 'obra de reforma da escola'), 'engenharia');
  assert.equal(c('Em razão da Inércia da Licitante'), 'sessoes');
  assert.equal(c(''), 'geral');
  assert.equal(classificar({ tipo: 'vencedor' }).servico, 'readequada');
});

test('setor pelo objeto (compra × contratação)', () => {
  assert.equal(setorDe('Aquisição de veículos para a Secretaria Municipal de Saúde'), 'veiculos');
  assert.equal(setorDe('[LICITANET] - CONTRATAÇÃO DE EMPRESA PARA EXECUÇÃO DE OBRAS E SERVIÇOS COMUNS DE ENGENHARIA, COM FORNECIMENTO DE MATERIAL'), 'obras');
  assert.equal(setorDe('Prestação de serviço de limpeza predial com fornecimento de materiais e equipamentos'), 'servicos');
  assert.equal(setorDe('RP - AQUISIÇÃO DE CORRELATOS (FIOS)'), 'material');
  assert.equal(setorDe('Credenciamento de interessados em fornecer refeições prontas.'), 'alimentacao');
  assert.equal(setorDe('Aquisição de notebooks para as escolas'), 'ti');
});

test('telefone: celular antigo de 8 dígitos ganha o 9; fixo é separado', () => {
  assert.deepEqual(normalizarTelefone('2190219579'), { numero: '21990219579', tipo: 'celular', corrigido: true });
  assert.equal(normalizarTelefone('4834341010').tipo, 'fixo');
  assert.equal(normalizarTelefone('000000000000'), null);
});

test('qualidade da prévia: capa/valor global não conta como planilha', () => {
  assert.equal(qualidadePrevia([{ quantidade: 1, referencia: 100 }], 100).qualidade, 'resumo');
  const itens = Array.from({ length: 10 }, () => ({ quantidade: 1, referencia: 10 }));
  assert.equal(qualidadePrevia(itens, 100).qualidade, 'boa');
  assert.equal(qualidadePrevia(itens, 200).qualidade, 'ruim');
  assert.equal(qualidadePrevia(itens, 100, { resumo: true }).qualidade, 'resumo');
});

test('preço de produtos: markup divisor, preço mínimo e prejuízo na referência', () => {
  const c = calcular({ config: { regime: 'simples', simples: 10, administrativas: 5, prazoDias: 30, taxaMes: 1.5, margem: 15, freteTipo: 'percentual', frete: 3 },
    itens: [{ descricao: 'Papel', quantidade: 100, custo: 20, ipi: 0, frete: null, margem: null, referencia: 31 },
      { descricao: 'Caneta', quantidade: 500, custo: 1, ipi: 0, frete: null, margem: null, referencia: 1.1 }] });
  assert.deepEqual([c.itens[0].preco, c.itens[0].precoMinimo], [30.07, 24.67]); // (20 + 3%) ÷ (1 − 31,5%) e ÷ (1 − 16,5%)
  assert.equal(c.itens[1].situacao, 'prejuizo');
  const lp = calcular({ config: { regime: 'presumido', pis: 0.65, cofins: 3, irpj: 1.2, csll: 1.08, icms: 18, margem: 10, frete: 0 }, itens: [{ descricao: 'X', quantidade: 1, custo: 100, ipi: 10, frete: null, margem: null }] });
  assert.equal(lp.percentuais.impostos, 23.93);
  assert.equal(lp.itens[0].base, 110); // IPI entra no custo
});

test('itens colados do Excel (com cabeçalho e números brasileiros)', () => {
  const r = itensDeTexto('Descrição\tUnidade\tQuantidade\tCusto\tReferência\nPapel A4\tresma\t1.200\t21,50\tR$ 32,00');
  assert.deepEqual([r[0].descricao, r[0].quantidade, r[0].custo, r[0].referencia], ['Papel A4', 1200, 21.5, 32]);
});

test('atas: lance e posição da desclassificada na disputa (Digifred com coluna Dif.% e Portal de Compras)', () => {
  const digifred = lerAta(['LOTE 1 - ADJUDICADO', 'Item: 1 Unidade: UNIDADE Marca: Obra', 'CLASSIFICAÇÃO', 'Razão Social Num Documento Oferta Inicial Oferta Final Dif.(%) ME',
    '1 MOISES S DA SILVA FILHO 012 34.182.464/0001-88 1.153.359,33 1.153.359,33 Sim', 'DESCLASSIFICADOS', 'Razão Social Num Documento Oferta Inicial Oferta Final Dif.(%) ME',
    'INABILITADOS', 'Razão Social Num Documento Oferta Inicial Oferta Final Dif.(%) ME',
    'D&N ENGENHARIA LTDA 852 15.151.287/0001-28 742.020,14 742.020,14 Não',
    'LIDER CONSERVACAO E SERVICOS 711 47.684.608/0001-46 950.000,00 950.000,00 28,03 Sim', 'MOVIMENTOS DO LOTE']);
  const dn = digifred.find((e) => e.cnpj === '15151287000128');
  assert.deepEqual([dn.lance, dn.posicao, dn.participantes, dn.menorOutro], [742020.14, 1, 3, 950000]);
  assert.equal(dn.item, 'item 1'); // qual item foi disputado
  assert.equal(digifred.find((e) => e.cnpj === '47684608000146').lance, 950000); // 28,03 é a diferença em %, não o lance
  const licitar = lerAta(['Fornecedor JL SOLUCOES LTDA, CNPJ 52.555.529/0001-75 teve a proposta', 'desclassificada, melhor lance: R$ 9.000,0000. Motivo: Considerando o item 1.2']);
  assert.equal(licitar[0].lance, 9000);
});

test('cadastro da Receita: só matriz ativa, com e-mail, aberta há mais de 1 ano, no ramo certo', async () => {
  const { filtrarEstabelecimento, segmentoDe, ramoDe } = await import('../lib/cadastro.js');
  const linha = (o = {}) => { const f = Array(30).fill(''); Object.assign(f, { 0: '12345678', 1: '0001', 2: '90', 3: '1', 4: 'CONSTRUTORA X', 5: '02', 10: '20150301', 11: '4120400', 19: 'PA', 20: '0427', 21: '91', 22: '988887777', 27: 'obras@construtorax.com.br' }, o); return f; };
  const r = filtrarEstabelecimento(linha(), '20251205');
  assert.deepEqual([r.cnpj, r.segmento, r.uf, r.telefone, r.email], ['12345678000190', 'obras', 'PA', '91988887777', 'obras@construtorax.com.br']);
  assert.equal(filtrarEstabelecimento(linha({ 3: '2' }), '20251205'), null, 'filial');
  assert.equal(filtrarEstabelecimento(linha({ 5: '08' }), '20251205'), null, 'baixada');
  assert.equal(filtrarEstabelecimento(linha({ 27: '' }), '20251205'), null, 'sem e-mail');
  assert.equal(filtrarEstabelecimento(linha({ 27: 'fiscal@contabilidadeabc.com.br' }), '20251205'), null, 'e-mail do contador');
  assert.equal(filtrarEstabelecimento(linha({ 10: '20260601' }), '20251205'), null, 'aberta há menos de 1 ano');
  assert.equal(filtrarEstabelecimento(linha({ 11: '9602501' }), '20251205'), null, 'cabeleireiro não é ramo escolhido');
  assert.equal(segmentoDe('4744001'), 'material');
  assert.equal(segmentoDe('8121400'), 'servicos');
  assert.equal(segmentoDe('4761003'), 'comercio');
  assert.equal(ramoDe('4321500').rotulo, 'instalações elétricas');
  assert.equal(ramoDe('4120400').rotulo, 'construção e reformas');
});

test('vencedor: proposta readequada já publicada no PNCP depois do resultado (ou contrato)', async () => {
  const { propostaPublicada } = await import('../lib/prospeccao.js');
  const t = (titulo, data = '2026-12-01', tipo = 'Outros Documentos') => [{ titulo, data, tipo, url: 'u' }];
  for (const x of ['Cronograma_da_proposta_vencedora', 'Detalhamento_do_BDI_da_proposta_vencedora', 'PARECER_TCNICO_DA_PROPOSTA_AJUSTADA', 'Planilha readequada.pdf', '3_contrato_n_12__sao_jose.pdf'])
    assert.equal(propostaPublicada(t(x), '2026-11-20').enviada, true, x);
  for (const x of ['TR_TERMO_REFERENCIA_ajustado', 'propostas_(orcamento_e_preco)', 'Proposta', 'Minuta do contrato', 'contrato social da empresa'])
    assert.equal(propostaPublicada(t(x), '2026-11-20').enviada, false, x);
  assert.equal(propostaPublicada(t('Planilha readequada.pdf', '2026-10-01'), '2026-11-20').enviada, false, 'publicada antes do resultado');
});

test('perdeu por não enviar a planilha / proposta ajustada (e não por preço ou documento)', async () => {
  const { semPlanilha, classificar } = await import('../lib/prospeccao.js');
  for (const m of ['Desclassificada por não enviar a proposta readequada no prazo estabelecido.', 'A empresa não apresentou a planilha de composição de custos dentro do prazo.',
    'Deixou de anexar a proposta ajustada ao valor do lance.', 'Proposta ajustada não foi enviada no prazo concedido pelo pregoeiro.', 'Inércia da licitante em encaminhar a proposta final.',
    'Não enviou a proposta no prazo estabelecido após convocação no sistema.', 'Recusada: não anexou o cronograma físico-financeiro.'])
    assert.equal(semPlanilha(m), true, m);
  for (const m of ['Preço acima do valor estimado.', 'Planilha com valores unitários superiores ao orçamento.', 'Não enviou os documentos de habilitação no prazo.',
    'Proposta inexequível conforme planilha apresentada.', 'Não enviou a proposta técnica.', 'Erro na composição do BDI apresentado.'])
    assert.equal(semPlanilha(m), false, m);
  assert.deepEqual(classificar({ tipo: 'desclassificada', motivo: 'Não apresentou a planilha readequada', objeto: 'Reforma da escola' }), { categoria: 'planilha', servico: 'engenharia' });
  assert.deepEqual(classificar({ tipo: 'inabilitada', motivo: 'Não enviou a proposta ajustada', objeto: 'Aquisição de material de limpeza' }), { categoria: 'planilha', servico: 'propostas' });
});

test('reequilíbrio: cláusula de reajuste no contrato (ignora o índice da correção por atraso)', async () => {
  const { detectarClausula } = await import('../lib/reequilibrio.js');
  const obra = detectarClausula('CLÁUSULA OITAVA – DO REAJUSTE. 8.1 Os preços serão reajustados após 12 meses da data do orçamento estimado, pela variação do Índice Nacional de Custo da Construção – INCC, da FGV. 8.2 Em caso de atraso no pagamento, aplica-se correção monetária pelo IPCA.');
  assert.equal(obra.indice, 'INCC-DI');
  assert.equal(obra.regime, 'reajuste');
  const atraso = detectarClausula('9.11 Nenhum pagamento será efetuado enquanto pendente de liquidação, sem que isso gere direito de reajustamento de preços. 9.17 A correção monetária será calculada com a utilização do índice IPCA do IBGE.');
  assert.equal(atraso.indice, null, 'IPCA da correção monetária não é o índice do reajuste');
  const repac = detectarClausula('CLÁUSULA DÉCIMA QUINTA – DA REPACTUAÇÃO. Os custos de mão de obra serão repactuados conforme a convenção coletiva de trabalho. Os custos decorrentes do mercado serão reajustados pela variação do índice de reajustamento IPCA.');
  assert.equal(repac.indice, 'IPCA');
  assert.equal(repac.regime, 'misto');
});

test('reequilíbrio: tipo de contrato e índice padrão', async () => {
  const { perfil } = await import('../lib/reequilibrio.js');
  assert.equal(perfil({ categoria: 'Compras', objeto: 'Aquisição de material de limpeza e higiene' }).maoDeObra, false);
  assert.equal(perfil({ categoria: 'Serviços', objeto: 'Prestação de serviços contínuos de limpeza e conservação com dedicação exclusiva de mão de obra' }).regimePadrao, 'repactuacao');
  assert.equal(perfil({ categoria: 'Serviços de Engenharia', objeto: 'Suporte logístico contratado para as aeronaves' }).obra, false);
  assert.equal(perfil({ categoria: 'Obras', objeto: 'Ampliação da escola' }).indicePadrao, 'INCC-DI');
  assert.equal(perfil({ categoria: 'Serviços', objeto: 'Locação de software de gestão' }).indicePadrao, 'IPCA');
});

test('reequilíbrio: ciclos de 12 meses, reajuste já concedido, prazo e valor estimado', async () => {
  const { db } = await import('../lib/db.js');
  const R = await import('../lib/reequilibrio.js');
  const ins = db.prepare('INSERT OR REPLACE INTO indices (serie, mes, valor) VALUES (?, ?, ?)');
  for (let m = 0; m < 48; m++) { const d = new Date(Date.UTC(2023, m, 1)); ins.run('IPCA', d.toISOString().slice(0, 7), 0.5); }
  assert.ok(Math.abs(R.fator('IPCA', '2024-03', '2025-03').fator - 1.005 ** 12) < 1e-9);
  const dados = { contrato: { assinatura: '2024-04-10', inicio: '2024-04-15', fimOriginal: '2025-04-15', valorInicial: 1_200_000, categoria: 'Serviços', objeto: 'Manutenção de sistemas' },
    compra: { abertura: '2024-03-20' }, termos: [{ data: '2025-04-01', vigencia: true, reajuste: false, fim: '2026-04-15' }] };
  const a = R.analisar(dados, { uf: 'SC' }, '2025-10-20');
  assert.equal(a.situacao, 'pendente');
  assert.equal(a.ciclos.length, 1);
  assert.equal(a.ciclos[0].aniversario, '2025-03-20');
  assert.ok(Math.abs(a.percentual - (1.005 ** 12 - 1)) < 1e-9);
  // R$ 100 mil por mês × ~7 meses desde o aniversário × 6,17%
  assert.ok(a.estimativa.retroativo > 38_000 && a.estimativa.retroativo < 46_000, String(a.estimativa.retroativo));
  assert.ok(a.alertas.some((x) => /prorrogado/.test(x)), 'prorrogado depois do aniversário sem reajuste');
  // com termo de reajuste publicado, o ciclo conta como concedido
  const b = R.analisar({ ...dados, termos: [...dados.termos, { data: '2025-05-02', reajuste: true }] }, { uf: 'SC' }, '2025-10-20');
  assert.equal(b.situacao, 'em_dia');
  assert.equal(b.estimativa.total, 0);
  // data-base corrigida pelo usuário
  const c = R.analisar({ ...dados, baseEscolhida: '2024-01-01' }, { uf: 'SC' }, '2025-10-20');
  assert.equal(c.ciclos[0].aniversario, '2025-01-01');
});

test('reequilíbrio: a mensagem para a empresa não entrega índice, percentual, lei nem datas', async () => {
  const { db } = await import('../lib/db.js');
  const P = await import('../lib/prospeccao.js');
  const dados = { contrato: { numero: '12/2025', assinatura: '2025-01-10', inicio: '2025-01-15', fimOriginal: '2027-01-15', valorInicial: 9_000_000, categoria: 'Serviços', objeto: 'Transporte escolar' },
    compra: { abertura: '2024-12-04' }, termos: [] };
  const lic = { orgao: 'MUNICIPIO DE TESTE', municipio: 'TESTE', uf: 'PR', objeto: 'Transporte escolar' };
  const r = db.prepare("INSERT INTO leads (licitacao_id, cnpj, empresa, licitacao, tipo, servico, reeq) VALUES ('teste-msg-reeq', '11222333000181', 'EMPRESA TESTE LTDA', ?, 'reequilibrio', 'reequilibrio', ?)").run(JSON.stringify(lic), JSON.stringify(dados));
  const m = P.mensagem(Number(r.lastInsertRowid), 'http://localhost');
  for (const t of [m.assunto, m.texto, m.textoWhatsApp]) {
    assert.doesNotMatch(t, /IPCA|INPC|IGP|INCC|SINAPI|%|Lei \d|art\.|\d{2}\/\d{2}\/\d{4}/, t);
  }
  assert.match(m.texto, /reajuste/);
  assert.match(m.texto, /mais de R\$ \d/);
});

test('reequilíbrio: o requerimento sai com os fundamentos e o cálculo', async () => {
  const R = await import('../lib/reequilibrio.js');
  const { requerimento } = await import('../lib/reequilibrio-doc.js');
  const JSZip = (await import('jszip')).default;
  const dados = { contrato: { numero: '12/2024', assinatura: '2024-04-10', inicio: '2024-04-15', fimOriginal: '2026-04-15', valorInicial: 1_200_000, categoria: 'Serviços', objeto: 'Manutenção de sistemas.' },
    compra: { abertura: '2024-03-20' }, termos: [], lei: '14133' };
  const lic = { orgao: 'MUNICIPIO DE TESTE', municipio: 'TESTE', uf: 'SC', objeto: 'Manutenção de sistemas' };
  const a = R.analisar(dados, lic, '2025-10-20');
  const buf = await requerimento({ lead: { cnpj: '11222333000181', empresa: 'EMPRESA TESTE LTDA', licitacao: lic, reeq: dados }, a, empresa: {} });
  const xml = await (await JSZip.loadAsync(buf)).file('word/document.xml').async('string');
  const txt = xml.replace(/<[^>]+>/g, '');
  for (const t of ['requerer o REAJUSTE', 'art. 25, § 7º', 'art. 136, I', 'Manutenção de sistemas, conforme', 'R = V × (I − I₀) / I₀', '[endereço completo]', '[NOME DO REPRESENTANTE LEGAL]']) assert.ok(txt.includes(t), t);
});

test('contrato de prestação de serviços: partes, êxito e campos amarelos', async () => {
  const { contrato, percentualHonorarios } = await import('../lib/contrato.js');
  assert.equal(percentualHonorarios('', { preco: '15% do valor concedido' }), 15);
  assert.equal(percentualHonorarios('25', {}), 25);
  assert.equal(percentualHonorarios('', {}), null);
  const lead = { tipo: 'reequilibrio', cnpj: '11222333000181', empresa: 'EMPRESA X LTDA', licitacao: { orgao: 'MUNICIPIO Y', municipio: 'Y', uf: 'PR' }, reeq: { contrato: { numero: '1/2025' } } };
  const r = await contrato({ lead, contratante: { razao: 'EMPRESA X LTDA' }, contratada: { razao: 'Minha LTDA', cnpj: '12345678000199', endereco: 'Rua A', cidade: 'Curitiba', representante: 'Fulano', banco: 'PIX' }, honorarios: '20' });
  assert.ok(r.buffer.length > 3000);
  assert.deepEqual(r.faltando, []);
  const vazio = await contrato({ lead, contratada: {} });
  assert.ok(vazio.faltando.includes('razão social') && vazio.faltando.includes('percentual'));
});

test('raio-x: palavras do ramo ignoram termos genéricos', async () => {
  const { palavrasDoRamo } = await import('../lib/raiox.js');
  const p = palavrasDoRamo(['Contratação de empresa para pavimentação asfáltica', 'Execução de pavimentação e drenagem', 'Serviços de drenagem pluvial']);
  assert.deepEqual(p.slice(0, 2).sort(), ['drenagem', 'pavimentacao']);
  assert.ok(!p.includes('contratacao') && !p.includes('empresa'));
});

test('painel e agenda: estados válidos e cobrança mensal no calendário', async () => {
  const { ufsValidas } = await import('../lib/painel.js');
  assert.deepEqual(ufsValidas('sc, rs;XX PR sc'), ['SC', 'RS', 'PR']);
  const { db } = await import('../lib/db.js');
  await import('../lib/auth.js'); await import('../lib/clientes.js');
  const ag = await import('../lib/agenda.js');
  const uid = Number(db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('t', ?, 'x')").run(`agenda${Date.now()}@teste.local`).lastInsertRowid);
  const cid = Number(db.prepare("INSERT INTO clientes (usuario_id, nome, plano, mensalidade, dia_cobranca, status) VALUES (?, 'teste-agenda', 'mensal', 500, 31, 'ativo')").run(uid).lastInsertRowid);
  try {
    const r = await ag.eventos(uid, { de: '2027-02-01', ate: '2027-03-31', cliente: cid });
    assert.deepEqual(r.eventos.filter((e) => e.tipo === 'cobranca').map((e) => e.data), ['2027-02-28', '2027-03-31']);
  } finally { db.prepare('DELETE FROM clientes WHERE id = ?').run(cid); db.prepare('DELETE FROM usuarios WHERE id = ?').run(uid); }
});

test('reequilíbrio: nota de confiança sobe com cláusula lida e cai com risco de preclusão e valor absurdo', async () => {
  const { confianca } = await import('../lib/reequilibrio.js');
  const a = { situacao: 'pendente', indice: 'IPCA', alertas: [], diasParaFim: 300, mensal: 100000, percentual: 0.05, pendentes: 1 };
  const base = { contrato: { valorInicial: 1.2e6 }, compra: { abertura: '2024-01-10' }, termos: [{ vigencia: true }], checadoEm: '2026-12-01' };
  assert.equal(confianca({ ...base, clausula: { indice: 'IPCA' } }, a).nivel, 'alta');
  assert.equal(confianca({ ...base }, a).nivel, 'media');
  assert.equal(confianca({ ...base }, { ...a, alertas: ['Já foi prorrogado depois do aniversário sem reajuste: peça antes'] }).nivel, 'baixa');
  assert.equal(confianca({ ...base, contrato: { valorInicial: 900e6 }, clausula: { indice: 'IPCA' } }, a).nivel, 'media');
  assert.equal(confianca(base, { ...a, situacao: 'em_dia' }).nivel, 'baixa');
});

test('marketing: números do criativo saem da base, sem repetir a mesma licitação na lista', async () => {
  const mk = await import('../lib/marketing.js');
  const d = mk.dados({ q: 'reforma', dias: 7 });
  assert.ok(typeof d.total === 'number' && d.total >= 0);
  assert.equal(d.rotulo, 'reforma');
  const chaves = d.fechando.map((x) => `${x.objeto.toLowerCase().slice(0, 60)}|${x.municipio}`);
  assert.equal(new Set(chaves).size, chaves.length);
  assert.ok(d.exemplos.every((x) => x.valor === null || x.valor < 150e6));
  assert.ok(mk.ramos().length > 5);
});

test('marketing: campanha monta os dias certos e só destaca licitação aberta no dia do post', async () => {
  const mk = await import('../lib/marketing.js');
  const uid = 999999;
  const c = mk.criarCampanha(uid, { q: 'reforma', semanas: 2, porSemana: 3, inicio: '2026-12-07', video: false });
  try {
    assert.ok(c.posts.length >= 1 && c.posts.length <= 6);
    assert.ok(c.posts.every((p) => [1, 3, 5].includes(new Date(`${p.dia}T12:00:00Z`).getUTCDay())));
    assert.ok(c.posts.every((p) => p.tipo === 'imagem'));
    const ids = c.posts.filter((p) => p.licId).map((p) => p.licId);
    assert.equal(new Set(ids).size, ids.length);
    for (const p of c.posts.filter((x) => x.licId)) assert.ok(mk.licitacao(p.licId).encerramento >= p.dia);
    assert.equal(mk.marcarPost(uid, c.id, 0, true).publicados, 1);
    assert.equal(mk.postsNoPeriodo(uid, '2026-01-01', '2027-12-31').length, c.posts.length - 1);
    assert.throws(() => mk.obterCampanha(uid + 1, c.id));
  } finally { mk.excluirCampanha(uid, c.id); }
});

test('marketing: publicação automática agenda, espera o vídeo processar e publica (Meta simulada)', async () => {
  const http = await import('node:http');
  const chamadas = []; let videoPronto = false;
  const srv = http.createServer((req, res) => {
    let corpo = ''; req.on('data', (d) => { corpo += d; }); req.on('end', () => {
      const u = new URL(req.url, 'http://x'), p = u.pathname.replace(/^\/v[\d.]+\//, ''), params = Object.fromEntries(new URLSearchParams(corpo || u.search));
      chamadas.push([req.method, p, params]);
      const json = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
      if (p === 'me') return json({ id: 'PG1', name: 'Pagina Teste' });
      if (p === 'PG1') return json({ id: 'PG1', name: 'Pagina Teste', instagram_business_account: { id: 'IG1', username: 'teste' } });
      if (p === 'IG1/media') return json({ id: params.media_type === 'STORIES' ? 'CV' : 'CI' });
      if (p === 'CV') { const st = videoPronto ? 'FINISHED' : 'IN_PROGRESS'; videoPronto = true; return json({ status_code: st }); }
      if (p === 'IG1/media_publish') return json({ id: `M-${params.creation_id}` });
      if (p.startsWith('M-')) return json({ permalink: `https://instagram.com/p/${p}` });
      if (p === 'PG1/photos') return json({ id: 'F1', post_id: 'PG1_F1' });
      res.statusCode = 404; json({ error: { message: 'nao', code: 100 } });
    });
  });
  await new Promise((ok) => srv.listen(0, ok));
  process.env.META_GRAPH_URL = `http://127.0.0.1:${srv.address().port}`; process.env.META_TOKEN = 'tk-teste';
  const mk = await import('../lib/marketing.js'); const meta = await import('../lib/meta.js'); meta._limparCache();
  const { db } = await import('../lib/db.js');
  const uid = 999998;
  const c = mk.criarCampanha(uid, { q: 'reforma', semanas: 1, porSemana: 7 });
  try {
    // dois posts "para agora": imagem no feed (Instagram + Facebook) e vídeo no story
    const agora = new Date(Date.now() - 3 * 3600_000 - 60_000).toISOString();
    const posts = JSON.parse(db.prepare('SELECT posts FROM mkt_campanhas WHERE id = ?').get(c.id).posts).slice(0, 2);
    Object.assign(posts[0], { dia: agora.slice(0, 10), hora: agora.slice(11, 16), formato: 'feed', tipo: 'imagem' });
    Object.assign(posts[1], { dia: agora.slice(0, 10), hora: agora.slice(11, 16), formato: 'story', tipo: 'video' });
    db.prepare('UPDATE mkt_campanhas SET posts = ? WHERE id = ?').run(JSON.stringify(posts), c.id);
    assert.throws(() => mk.agendarPost(uid, c.id, 0, { agendado: true }), /Gere a peça/);
    await mk.guardarMidia(uid, c.id, 0, { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), tipoConteudo: 'image/jpeg', base: 'https://exemplo.test' });
    await mk.guardarMidia(uid, c.id, 1, { buffer: Buffer.from('falso-mp4'), tipoConteudo: 'video/mp4', base: 'https://exemplo.test' });
    mk.agendarPost(uid, c.id, 0, { agendado: true, legenda: 'oi', instagram: true, facebook: true });
    const r1 = mk.agendarPost(uid, c.id, 1, { agendado: true, legenda: 'oi', instagram: true, facebook: true });
    assert.equal(r1.posts[1].destinos.facebook, false); // story não vai para a Página
    await mk.publicarAgendados();
    let x = mk.obterCampanha(uid, c.id).posts;
    assert.equal(x[0].situacao, 'publicado'); assert.equal(x[0].igLink, 'https://instagram.com/p/M-CI'); assert.equal(x[0].fbId, 'PG1_F1');
    assert.equal(x[1].situacao, 'processando'); assert.equal(x[1].publicado, false);
    await mk.publicarAgendados();
    x = mk.obterCampanha(uid, c.id).posts;
    assert.equal(x[1].situacao, 'publicado'); assert.equal(x[1].igId, 'M-CV');
    const criar = chamadas.filter(([m, p]) => m === 'POST' && p === 'IG1/media');
    assert.match(criar[0][2].image_url, /^https:\/\/exemplo\.test\/midia\/[a-f0-9]{32}\.jpg$/);
    assert.equal(criar[1][2].media_type, 'STORIES');
    assert.equal(criar.length, 2); // o vídeo não é recriado enquanto processa
    assert.ok(mk.caminhoMidia(x[0].midia.arquivo)); assert.equal(mk.caminhoMidia('../radar.db'), null);
  } finally { mk.excluirCampanha(uid, c.id); delete process.env.META_TOKEN; delete process.env.META_GRAPH_URL; srv.close(); }
});

test('reequilíbrio: sem o contrato no PNCP, lê a cláusula de reajuste na minuta do edital', async () => {
  const r = await import('../lib/reequilibrio.js');
  // PDF mínimo com texto (para o leitor de PDF de verdade)
  const pdfCom = (texto) => {
    const linhas = texto.match(/.{1,90}(\s|$)/g).map((l, i) => `BT /F1 10 Tf 40 ${780 - i * 14} Td (${l.trim()}) Tj ET`).join('\n');
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${linhas.length} >>\nstream\n${linhas}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
    let out = '%PDF-1.4\n'; const pos = [];
    objs.forEach((o, i) => { pos.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const x = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
    return Buffer.from(out, 'latin1');
  };
  const minuta = pdfCom('CLAUSULA DECIMA - DO REAJUSTE. Os precos contratados serao reajustados apos o interregno de um ano contado da data do orcamento estimado, mediante a aplicacao do indice INCC-DI da Fundacao Getulio Vargas, ou outro que venha a substitui-lo. '.repeat(3));
  const fetchOriginal = globalThis.fetch;
  const vistos = [];
  globalThis.fetch = async (url) => {
    const u = String(url); vistos.push(u);
    const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/contratos/2025/7/arquivos')) return json([]);
    if (u.includes('/compras/2025/3/arquivos')) return json([{ titulo: 'Aviso', tipoDocumentoNome: 'Aviso de Contratação Direta', url: 'https://x/aviso.pdf' }, { titulo: 'Minuta do Contrato', tipoDocumentoNome: 'Minuta do Contrato', url: 'https://x/minuta.pdf' }]);
    if (u === 'https://x/minuta.pdf') return new Response(minuta, { status: 200 });
    return new Response('', { status: 404 });
  };
  try {
    const cl = await r.lerClausula({ contrato: { orgaoCnpj: '00000000000191', ano: 2025, seq: 7 }, compra: { cnpj: '00000000000191', ano: 2025, seq: 3 } });
    assert.equal(cl.indice, 'INCC-DI'); assert.equal(cl.fonte, 'edital'); assert.equal(cl.documento, 'Minuta do Contrato'); assert.equal(cl.v, r.VERSAO_LEITURA);
    assert.ok(!vistos.includes('https://x/aviso.pdf')); // aviso não é minuta/edital
  } finally { globalThis.fetch = fetchOriginal; }
  // obra rodoviária não vira "mão de obra dedicada"
  assert.equal(r.perfil({ objeto: 'EXECUÇÃO DOS SERVIÇOS DE CONSERVAÇÃO RODOVIÁRIA NA BR-101/SC' }).regimePadrao, 'reajuste');
  assert.equal(r.perfil({ objeto: 'Serviços de limpeza com dedicação exclusiva de mão de obra' }).regimePadrao, 'repactuacao');
});

test('prospecção: CNPJ com dígito errado é detectado e o nome sai sem a posição', async () => {
  const p = await import('../lib/prospeccao.js');
  assert.equal(p.cnpjValido('42040380000103'), false);
  assert.equal(p.cnpjValido('42040380000138'), true);
  assert.equal(p.dvCnpj('420403800001'), '38');
  assert.equal(p.cnpjValido('11111111111111'), false);
  const { lerAta } = await import('../lib/atas.js');
  const r = lerAta(['DESCLASSIFICADAS', '6º BIMEX RS COMERCIO DE MEDICAMENTOS LTDA CNPJ 42.040.380/0001-38 desclassificada por não enviar a planilha']);
  if (r.length) assert.ok(!/^6/.test(r[0].empresa), r[0].empresa);
});

test('prospecção: contato pelo site da empresa (WhatsApp, e-mail, Instagram) e domínio só de empresa', async () => {
  const p = await import('../lib/prospeccao.js');
  assert.equal(p.dominioEmpresa('fulano@gmail.com'), null);
  assert.equal(p.dominioEmpresa('fiscal@contabilidadexyz.com.br'), null);
  assert.equal(p.dominioEmpresa('vendas@construtoraabc.com.br'), 'construtoraabc.com.br');
  const x = p.extrairContatosHtml(`<a href="https://api.whatsapp.com/send?phone=5548999887766&amp;text=Oi">WhatsApp</a>
    <a href="tel:(48) 3333-2222">ligue</a> licitacao@construtoraabc.com.br logo@2x.png pessoa@gmail.com
    <a href="https://instagram.com/p/abc">post</a> <a href="https://www.instagram.com/construtora.abc/">siga</a>`, 'construtoraabc.com.br');
  assert.deepEqual(x.whatsapp, ['5548999887766']);
  assert.deepEqual(x.telefones, ['4833332222']);
  assert.deepEqual(x.emails, ['licitacao@construtoraabc.com.br']);
  assert.equal(x.instagram, 'https://instagram.com/construtora.abc');
  assert.deepEqual(p.organizarContato({ telefones: x.whatsapp }).celulares, ['48999887766']);
});

test('prospecção: site em endereço interno não é lido (proteção do servidor)', async () => {
  const p = await import('../lib/prospeccao.js');
  assert.equal(await p.contatoDoSite('localhost'), null);
});

test('prospecção: se a BrasilAPI falhar, usa outra base aberta da Receita', async () => {
  const p = await import('../lib/prospeccao.js');
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('brasilapi')) return new Response('erro', { status: 503 });
    if (u.includes('minhareceita')) return new Response('erro', { status: 502 });
    if (u.includes('cnpj.ws')) return new Response(JSON.stringify({ razao_social: 'EMPRESA TESTE LTDA', estabelecimento: { email: 'X@EMPRESA.COM.BR', ddd1: '48', telefone1: '99887766', cidade: { nome: 'Araranguá' }, estado: { sigla: 'SC' } } }), { status: 200 });
    return new Response('', { status: 404 });
  };
  try {
    const c = await p.contatoCnpj('42040380000138');
    assert.equal(c.razao, 'EMPRESA TESTE LTDA'); assert.equal(c.email, 'x@empresa.com.br'); assert.deepEqual(c.telefones, ['4899887766']); assert.equal(c.uf, 'SC');
  } finally { globalThis.fetch = original; }
});

test('prospecção: serviço sugerido para quem venceu depende do objeto', async () => {
  const p = await import('../lib/prospeccao.js');
  assert.equal(p.classificar({ tipo: 'vencedor', objeto: 'Pavimentação asfáltica de vias urbanas' }).servico, 'readequada');
  assert.equal(p.classificar({ tipo: 'vencedor', objeto: 'Registro de preços para aquisição de medicamentos' }).servico, 'carona');
  assert.equal(p.classificar({ tipo: 'vencedor', objeto: 'Serviços de manutenção de ar condicionado' }).servico, 'contrato');
  for (const k of ['contrato', 'carona', 'recurso', 'radar']) assert.ok(p.SERVICOS[k].gancho && p.SERVICOS[k].texto);
});

test('prospecção: mensagem de reajuste diz o contrato, o órgão e a cidade', async () => {
  const p = await import('../lib/prospeccao.js');
  const { db } = await import('../lib/db.js');
  const reeqDados = { contrato: { numero: '045/2024', valorInicial: 1.2e6, inicio: '2024-03-01', fimOriginal: '2027-03-01', assinatura: '2024-03-01', categoria: 'Serviços', objeto: 'Manutenção de ar condicionado' }, compra: { abertura: '2024-01-10' }, termos: [] };
  const lic = { objeto: 'Manutenção de ar condicionado dos prédios', orgao: 'MUNICIPIO DE CRICIUMA', municipio: 'CRICIUMA', uf: 'SC' };
  const id = Number(db.prepare("INSERT INTO leads (licitacao_id, cnpj, empresa, licitacao, tipo, reeq, contato) VALUES (?, '42040380000138', 'EMPRESA TESTE LTDA', ?, 'reequilibrio', ?, ?)")
    .run(`teste-${Date.now()}`, JSON.stringify(lic), JSON.stringify(reeqDados), JSON.stringify({ email: 'x@teste.com', telefones: [], fontes: 3 })).lastInsertRowid);
  try {
    const m = p.mensagem(id, 'http://x');
    assert.match(m.texto, /045\/2024/); assert.match(m.texto, /Criciuma/i); assert.match(m.texto, /\/SC/); assert.match(m.assunto, /Criciuma/i);
  } finally { db.prepare('DELETE FROM leads WHERE id = ?').run(id); }
});

test('prospecção: empresa repetida na mesma licitação (CNPJ errado da ata) vira um lead só, sem perder histórico', async () => {
  const p = await import('../lib/prospeccao.js');
  const { db } = await import('../lib/db.js');
  const lic = `teste-merge-${Date.now()}`;
  const ins = db.prepare("INSERT INTO leads (licitacao_id, cnpj, empresa, licitacao, tipo, motivo, lance, lance_posicao, lance_participantes, lance_item, status) VALUES (?, ?, 'BIMEX RS COMERCIO DE MEDICAMENTOS LTDA', '{}', ?, ?, ?, ?, ?, ?, ?)");
  const errado = Number(ins.run(lic, '42040380000103', 'desclassificada', 'A empresa não enviou a planilha de formação de preços no prazo da diligência', 20, 1, 5, 'item 12', 'contatado').lastInsertRowid);
  const certo = Number(ins.run(lic, '42040380000138', 'inabilitada', 'Certidão vencida', 0.35, 10, 33, 'item 3', 'novo').lastInsertRowid);
  db.prepare("INSERT INTO leads_envios (lead_id, canal, para) VALUES (?, 'email', 'x@teste.com')").run(errado);
  try {
    assert.equal(p.mesclarLeads(errado, certo, { email: 'jslicitacao37@gmail.com', telefones: ['5197426003'], fontes: 3 }), certo);
    assert.equal(db.prepare('SELECT 1 FROM leads WHERE id = ?').get(errado), undefined);
    const k = db.prepare('SELECT * FROM leads WHERE id = ?').get(certo);
    assert.equal(k.lance, 20); assert.equal(k.lance_posicao, 1); assert.equal(k.lance_item, 'item 12'); // o melhor lance fica
    assert.equal(k.tipo, 'desclassificada'); assert.match(k.motivo, /planilha/);
    assert.equal(k.status, 'contatado'); // o status mais avançado
    assert.equal(JSON.parse(k.contato).email, 'jslicitacao37@gmail.com');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM leads_envios WHERE lead_id = ?').get(certo).n, 1); // histórico veio junto
  } finally { db.prepare('DELETE FROM leads_envios WHERE lead_id IN (?, ?)').run(errado, certo); db.prepare('DELETE FROM leads WHERE licitacao_id = ?').run(lic); }
});

test('raio-x: a mensagem diz quais contratos têm reajuste (número, órgão, cidade)', async () => {
  const p = await import('../lib/prospeccao.js');
  const ct = (numero, orgao, municipio, total, situacao = 'pendente') => ({ numero, orgao, municipio, uf: 'SC', objeto: 'Manutenção predial preventiva e corretiva', analise: { situacao, total, confianca: { nivel: 'media' } } });
  const r = { empresa: {}, abertas: { total: 0, totalBrasil: 0, exemplos: [] }, totais: { comReajuste: 2, valorReajuste: 900000 },
    contratos: [ct('12/2024', 'MUNICIPIO DE TUBARAO', 'TUBARAO', 300000), ct('045/2023', 'MUNICIPIO DE CRICIUMA', 'CRICIUMA', 600000), { ...ct('9/2025', 'X', 'Y', 999999), analise: { situacao: 'pendente', total: 999999, confianca: { nivel: 'baixa' } } }] };
  const txt = p.mensagemRaiox({ empresa: 'EMPRESA TESTE LTDA', contato: {} }, r, { assinatura: '' });
  assert.match(txt, /Contrato 045\/2023 com Municipio De Criciuma \(Criciuma\/SC\)/i);
  assert.match(txt, /Contrato 12\/2024 com Municipio De Tubarao/i);
  assert.ok(txt.indexOf('045/2023') < txt.indexOf('12/2024')); // o maior primeiro
  assert.doesNotMatch(txt, /9\/2025/); // confiança baixa não entra
});

test('proposta comercial em PDF: dados das duas empresas, serviço, preço e sem prometer resultado', async () => {
  const { gerar, referencia } = await import('../lib/propostaservico.js');
  const { extrairLinhas } = await import('../lib/edital.js');
  const lead = { id: 7, tipo: 'vencedor', empresa: 'CONSTRUTORA TESTE LTDA', cnpj: '11222333000181', valorHomologado: 1234567.8,
    licitacao: { modalidade: 'Concorrência', numero: '12/2026', orgao: 'MUNICIPIO DE TUBARAO', municipio: 'TUBARAO', uf: 'SC', objeto: 'Reforma da escola municipal' } };
  assert.deepEqual(referencia(lead)[0], ['Licitação', 'Concorrência nº 12/2026 do(a) Municipio de Tubarao (Tubarao/SC)']);
  const buf = await gerar({ lead, contratante: { razao: 'CONSTRUTORA TESTE LTDA', cidade: 'TUBARAO', uf: 'SC' }, contratada: { razao: 'Minha Empresa Ltda', cnpj: '62205267000172', cidade: 'Araranguá/SC' },
    servico: { nome: 'Proposta readequada', texto: 'Fazemos a readequada.', prazo: 'Entrega em 24 horas.', preco: 'R$ 1.500,00.' }, cfg: { telefone: '(48) 99999-0000' }, condicoes: 'Só paga no êxito.' });
  assert.equal(buf.subarray(0, 5).toString('latin1'), '%PDF-');
  const txt = (await extrairLinhas(buf)).linhas?.map((l) => l.texto || l).join('\n') ?? JSON.stringify(await extrairLinhas(buf));
  for (const t of ['PROPOSTA COMERCIAL', 'Construtora Teste LTDA', '11.222.333/0001-81', 'R$ 1.500,00', 'Entrega em 24 horas', 'Só paga no êxito', 'não podemos garantir', '(48) 99999-0000', '62.205.267/0001-72']) assert.ok(txt.includes(t), `faltou: ${t}`);
});

test('resumo semanal: balanço dos 7 dias sem quebrar com banco vazio', async () => {
  const { semana } = await import('../lib/resumo.js');
  const s = semana();
  assert.equal(s.empresasContatadas, 0);
  assert.equal(s.taxa, null);
  assert.ok(Array.isArray(s.porServico));
});

const pdfTexto = async (linhas) => { const PDFDocument = (await import('pdfkit')).default; const d = new PDFDocument(); const p = []; d.on('data', (c) => p.push(c)); const fim = new Promise((r) => d.on('end', () => r(Buffer.concat(p)))); for (const l of linhas) d.text(l); d.end(); return fim; };

test('leitor de documentos: tipo, validade e CNPJ de cada certidão (inclusive dentro de ZIP)', async () => {
  const L = await import('../lib/leitordocs.js');
  const JSZip = (await import('jszip')).default;
  const cnd = await pdfTexto(['MINISTÉRIO DA FAZENDA', 'CERTIDÃO NEGATIVA DE DÉBITOS RELATIVOS AOS TRIBUTOS FEDERAIS E À DÍVIDA ATIVA DA UNIÃO', 'Nome: EMPRESA TESTE LTDA', 'CNPJ: 11.222.333/0001-81', 'Emitida às 10:00 do dia 01/12/2026.', 'Válida até 30/05/2027.']);
  const fgts = await pdfTexto(['Certificado de Regularidade do FGTS - CRF', 'Inscrição: 11.222.333/0001-81', 'Validade: 01/12/2026 a 30/12/2026']);
  const cndt = await pdfTexto(['CERTIDÃO NEGATIVA DE DÉBITOS TRABALHISTAS', 'CNPJ: 99.888.777/0001-66', 'Expedição: 01/12/2026']);
  let r = await L.ler('doc1.pdf', 'application/pdf', cnd, '11222333000181');
  assert.equal(r.tipo, 'cnd_federal'); assert.equal(r.validade, '2027-05-30'); assert.equal(r.outraEmpresa, false);
  r = await L.ler('x.pdf', 'application/pdf', fgts, '11222333000181');
  assert.equal(r.tipo, 'fgts'); assert.equal(r.validade, '2026-12-30');
  r = await L.ler('y.pdf', 'application/pdf', cndt, '11222333000181');
  assert.equal(r.tipo, 'cndt'); assert.equal(r.validade, '2027-05-30'); assert.equal(r.validadeEstimada, true); assert.equal(r.outraEmpresa, true);
  assert.equal(L.classificar('Contrato Social consolidado.pdf', '').tipo, 'contrato_social');
  const z = new JSZip(); z.file('Docs/cnd.pdf', cnd); z.file('Docs/fgts.pdf', fgts); z.file('__MACOSX/._cnd.pdf', 'x'); z.file('Docs/leia.txt', 'x');
  const arqs = await L.abrirZip(await z.generateAsync({ type: 'nodebuffer' }));
  assert.deepEqual(arqs.map((a) => a.nome).sort(), ['cnd.pdf', 'fgts.pdf']);
});

test('declarações: lê o que o edital pede e gera o Word com os dados do cliente', async () => {
  const D = await import('../lib/declaracoes.js');
  const txt = 'O licitante deverá apresentar declaração de que tem pleno conhecimento das condições locais, podendo realizar vistoria. Cumprimento da cota de aprendizes. '.repeat(30);
  const { chaves, lidoDoEdital } = D.exigidas(txt, { porte: 'MICRO EMPRESA' });
  assert.ok(lidoDoEdital);
  for (const k of ['habilitacao', 'menor', 'reserva', 'custos', 'vistoria', 'aprendiz', 'me_epp']) assert.ok(chaves.includes(k), k);
  assert.ok(!chaves.includes('tecnico'));
  const buf = await D.gerar({ chaves, empresa: { razao: 'CLIMA FACIL LTDA', cnpj: '11222333000181', cidade: 'Araranguá', uf: 'SC', representante: 'Fulano' }, edital: { orgao: 'Prefeitura de Tubarão', modalidade: 'Pregão Eletrônico', numero: '12/2026' } });
  const JSZip = (await import('jszip')).default;
  const xml = await (await JSZip.loadAsync(buf)).file('word/document.xml').async('string');
  const texto = xml.replace(/<[^>]+>/g, '');
  for (const t of ['CLIMA FACIL LTDA', '11.222.333/0001-81', 'Prefeitura de Tubarão', 'Pregão Eletrônico nº 12/2026', 'NÃO EMPREGO DE MENOR', 'CONDIÇÕES LOCAIS', '[CPF]']) assert.ok(texto.includes(t), t);
});

test('portal da disputa: link do PNCP, nome no objeto, sistema que publicou ou link colado', async () => {
  const { portalDe } = await import('../lib/portais.js');
  assert.deepEqual(portalDe({ linkSistemaOrigem: 'https://www.portaldecompraspublicas.com.br/processos/SC/x-528263' }), { nome: 'Portal de Compras Públicas', url: 'https://www.portaldecompraspublicas.com.br/processos/SC/x-528263', exato: true, manual: false });
  assert.equal(portalDe({ linkSistemaOrigem: 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/x' }).nome, 'Compras.gov.br');
  assert.deepEqual(portalDe({ objeto: '[LICITANET] - Registro de preços' }), { nome: 'Licitanet', url: 'https://portal.licitanet.com.br', exato: false });
  assert.equal(portalDe({ objeto: 'Aquisição', plataforma: 'Licita + Brasil' }).nome, 'Licita Mais Brasil');
  assert.equal(portalDe({ objeto: 'Aquisição', linkSistemaOrigem: ' ' }), null);
  assert.equal(portalDe({ linkSistemaOrigem: ' ', linkDisputa: 'bllcompras.com/Process/1' }).nome, 'BLL Compras');
});

test('o que oferecer: junta reajuste, prorrogação, recurso e licitações do ramo, do mais forte ao mais fraco', async () => {
  const p = await import('../lib/prospeccao.js');
  const ct = (o) => ({ controle: o.c, numero: o.n || '', orgao: 'MUNICIPIO DE TUBARAO', municipio: 'TUBARAO', uf: 'SC', objeto: 'Manutenção elétrica', valor: 500000, ativo: true, fim: o.fim || '2027-12-31', link: 'x', analise: o.a || null });
  const r = { contratos: [
    ct({ c: 'a', n: '12/2024', a: { situacao: 'pendente', total: 80000, confianca: { nivel: 'media' } } }),
    ct({ c: 'b', a: { situacao: 'pendente', total: 999999, confianca: { nivel: 'baixa' } } }),
    ct({ c: 'c', fim: '2027-01-20' }),
  ], abertas: { total: 42, uf: 'RS', exemplos: [{ id: '1', objeto: 'Iluminação', municipio: 'SALTO DO JACUI', uf: 'RS', valor: 160000 }] } };
  const lead = { tipo: 'desclassificada', empresa: 'SOLANO PAIM LTDA', motivo: '', dataResultado: '2026-12-02', lancePosicao: 2, categoria: 'sem', contato: {} };
  const itens = p.planoServicos(lead, r, '2026-12-06');
  const servs = itens.map((x) => x.servico);
  assert.equal(itens[0].prioridade, 1);
  assert.ok(servs.includes('reequilibrio') && servs.includes('recurso') && servs.includes('contrato') && servs.includes('sessoes') && servs.includes('propostas') && servs.includes('radar'));
  const re = itens.find((x) => x.servico === 'reequilibrio');
  assert.deepEqual(re.contratos.map((x) => x.controle), ['a']); // confiança baixa fica de fora
  const msg = p.mensagemPlano(lead, itens, { assinatura: 'Gabriel' });
  assert.match(msg, /Olá, equipe da Solano Paim LTDA/i);
  assert.match(msg, /estimativas/);
  assert.doesNotMatch(msg, /garant/i);
});

test('importação: reconhece produto pelo começo da descrição, ignora serviço e calcula o que fica na mesa (FOB × 2)', async () => {
  const imp = await import('../lib/importacao.js');
  const { db } = await import('../lib/db.js');
  assert.equal(imp.produtoDe('LUMINÁRIA DE LED 150W PARA ILUMINAÇÃO PÚBLICA, IP66'), 'luminaria_publica');
  assert.equal(imp.produtoDe('Cadeira giratória tipo presidente com braços'), 'cadeira_escritorio');
  assert.equal(imp.produtoDe('CÂMERA WEBCAM FULL HD compatível com notebook'), null); // notebook só no fim não conta
  assert.equal(imp.produtoDe('Manutenção preventiva de nobreak 3 kVA'), null);
  assert.equal(imp.produtoDe('Cartucho de toner compatível Brother TN-2370'), 'toner');
  assert.equal(imp.produtoDe('Geladeira frost free 300 litros 110V'), 'geladeira');
  assert.equal(imp.produtoDe('Papel sulfite A4 branco 75g, caixa com 10 resmas'), 'papel_a4');
  assert.equal(imp.produtoDe('Pneu 295/80 R22.5 para caminhão'), 'pneu');
  assert.equal(imp.produtoDe('Manutenção de geladeira'), null);
  assert.ok(imp.PRODUTOS.length >= 80 && imp.PRODUTOS.filter((x) => !x.proprio).every((x) => x.setor));
  const luva = imp.PRODUTOS.find((p) => p.chave === 'luva');
  assert.equal(imp.pesoDe(luva, 'CX'), 0.45); assert.equal(imp.pesoDe(luva, 'UN'), 0.0045);
  // NCM de teste: US$ 2/kg
  db.prepare("INSERT OR REPLACE INTO imp_ncm (ncm, descricao, fob, kg, qtd, periodo, atualizado) VALUES ('94013900', 't', 2000, 1000, 100, 'x', 'x')").run();
  db.prepare("DELETE FROM imp_produtos WHERE chave = 'cadeira_escritorio'").run();
  const pc = imp.precoChina('cadeira_escritorio', 'UN', 5);
  assert.equal(pc.fobUsd, 26); assert.equal(pc.custoBrasil, 260); assert.equal(pc.fonte, 'comex'); // 13 kg × 2 × 5 × 2
  imp.salvarProduto('cadeira_escritorio', { fobCotado: '30', fornecedor: 'Fornecedor X' });
  const pc2 = imp.precoChina('cadeira_escritorio', 'UN', 5);
  assert.equal(pc2.fonte, 'cotacao'); assert.equal(pc2.custoBrasil, 300); assert.equal(pc2.fornecedor, 'Fornecedor X');
  imp.salvarProduto('cadeira_escritorio', { fobCotado: '', fornecedor: '' });
  const vendas = [{ produto: 'cadeira_escritorio', unidade: 'UN', quantidade: 10, valor_unit: 900, valor_total: 9000, orgao: 'A', descricao: 'Cadeira', uf: 'SC', municipio: 'X', data: '2026-11-01', link: '' },
    { produto: 'cadeira_escritorio', unidade: 'UN', quantidade: 5, valor_unit: 200, valor_total: 1000, orgao: 'B', descricao: 'Cadeira', uf: 'SC', municipio: 'Y', data: '2026-10-01', link: '' }];
  const [p] = imp._teste.produtosDaEmpresa(vendas, 5);
  assert.equal(p.naMesa, (900 - 260) * 10); // a venda abaixo do custo não conta como negativo
  assert.equal(p.quantidade, 15); assert.equal(p.orgaos, 2);
  const txt = imp.textoMensagem({ empresa: 'EMPRESA TESTE LTDA', faturamento: 10000, orgaos: 2, naMesa: p.naMesa, produtos: [p], contato: {} }, { assinatura: 'Gabriel' });
  assert.match(txt, /Empresa Teste LTDA/); assert.match(txt, /estimativas/); assert.doesNotMatch(txt, /garant/i);
  db.prepare("DELETE FROM imp_ncm WHERE periodo = 'x'").run();
});

test('importação: preço médio vendido por unidade (caixa vira unidade pelo peso) e margem', async () => {
  const imp = await import('../lib/importacao.js');
  const { db } = await import('../lib/db.js');
  const ins = db.prepare("INSERT INTO imp_vendas (produto, licitacao_id, numero, cnpj, unidade, quantidade, valor_unit, valor_total, data) VALUES ('luva', ?, 1, '11111111000191', ?, ?, ?, ?, date('now'))");
  ins.run('TESTE-A', 'CX', 10, 30, 300); // 10 caixas de 100 luvas a R$ 30 → R$ 0,30 a luva
  ins.run('TESTE-B', 'UN', 1000, 0.3, 300);
  const luva = imp.PRODUTOS.find((p) => p.chave === 'luva');
  const r = imp.vendidoMedio(luva, { custoBrasil: 0.12 });
  assert.equal(r.vendidoMedio, 0.3); assert.equal(r.margemPct, 60); assert.equal(r.margemUnit, 0.18);
  db.prepare("DELETE FROM imp_vendas WHERE licitacao_id LIKE 'TESTE-%'").run();
});

test('importação: envio automático começa desligado e limita os números da configuração', async () => {
  const imp = await import('../lib/importacao.js');
  const { getConfig, setConfig } = await import('../lib/db.js');
  const antes = getConfig('imp_auto');
  setConfig('imp_auto', '{}');
  assert.equal(imp.configAuto().ativo, false);
  const c = imp.salvarAuto({ ativo: true, limiteDia: 999, margemMin: '-5', naMesaMin: 'abc' }).config;
  assert.deepEqual(c, { ativo: true, limiteDia: 100, margemMin: 0, naMesaMin: 2000, lembreteDias: 5 });
  setConfig('imp_auto', antes || '{}');
});

test('importação: desligar o envio automático mantém os outros números', async () => {
  const imp = await import('../lib/importacao.js');
  const { getConfig, setConfig } = await import('../lib/db.js');
  const antes = getConfig('imp_auto');
  setConfig('imp_auto', JSON.stringify({ ativo: true, limiteDia: 30, margemMin: 40, naMesaMin: 5000 }));
  assert.deepEqual(imp.salvarAuto({ ativo: false }).config, { ativo: false, limiteDia: 30, margemMin: 40, naMesaMin: 5000, lembreteDias: 5 });
  setConfig('imp_auto', antes || '{}');
});

test('importação: resposta da empresa liga sozinha (Respondeu), SAIR bloqueia e e-mail que voltou é marcado', async () => {
  const imp = await import('../lib/importacao.js');
  const caixa = await import('../lib/caixa.js');
  const { db } = await import('../lib/db.js');
  const A = '99888777000101', B = '99888777000282', C = '99888777000363';
  for (const [c, para, id] of [[A, 'compras@empresa-a.com.br', '<msg-a@teste>'], [B, 'joao@gmail.com', '<msg-b@teste>'], [C, 'vendas@empresa-c.com.br', '<msg-c@teste>']]) {
    imp.atualizarEmpresa(c, { status: 'contatado', contato: { email: para } });
    db.prepare('INSERT INTO imp_envios (cnpj, para, msg_id, assunto) VALUES (?, ?, ?, ?)').run(c, para, id, 'Teste');
  }
  // responde de outro endereço do mesmo domínio: liga pelo domínio
  assert.equal(await caixa.processarMensagem({ de: 'diretor@empresa-a.com.br', assunto: 'Re: Teste', texto: 'Tenho interesse, me liga.\n\nEm seg, 1 de dez, Radar escreveu:\n> texto', data: '2026-12-07T12:00:00Z', chave: 'imp-t1' }), 'resposta');
  assert.equal(db.prepare('SELECT status FROM imp_empresas WHERE cnpj = ?').get(A).status, 'respondeu');
  assert.equal(imp.respostasDe(A)[0].trecho, 'Tenho interesse, me liga.');
  // gmail: só pelo Message-ID respondido
  assert.equal(await caixa.processarMensagem({ de: 'outra@gmail.com', assunto: 'Re: Teste', texto: 'sair', idsRelacionados: ['<msg-b@teste>'], data: '2026-12-07T12:00:00Z', chave: 'imp-t2' }), 'sair');
  assert.equal(db.prepare('SELECT status FROM imp_empresas WHERE cnpj = ?').get(B).status, 'descartado');
  assert.ok(db.prepare('SELECT 1 FROM leads_bloqueio WHERE chave = ?').get(B));
  // a mesma mensagem lida de novo não duplica
  assert.equal(await caixa.processarMensagem({ de: 'diretor@empresa-a.com.br', assunto: 'Re: Teste', texto: 'Tenho interesse', data: '2026-12-07T12:00:00Z', chave: 'imp-t1' }), null);
  // e-mail que voltou
  assert.equal(await caixa.processarMensagem({ de: 'MAILER-DAEMON@x.com', assunto: 'Delivery Status Notification (Failure)', texto: 'vendas@empresa-c.com.br address not found', data: '2026-12-07T12:00:00Z', chave: 'imp-t3' }), 'voltou');
  assert.equal(JSON.parse(db.prepare('SELECT contato FROM imp_empresas WHERE cnpj = ?').get(C).contato).emailInvalido, 'vendas@empresa-c.com.br');
  for (const c of [A, B, C]) { for (const t of ['imp_empresas', 'imp_envios', 'imp_respostas']) db.prepare(`DELETE FROM ${t} WHERE cnpj = ?`).run(c); db.prepare('DELETE FROM leads_bloqueio WHERE chave = ?').run(c); }
  db.prepare("DELETE FROM leads_bloqueio WHERE chave = 'outra@gmail.com'").run();
});

test('backup: leva os seus dados (leads, config) e deixa de fora as tabelas públicas', async () => {
  const { db } = await import('../lib/db.js');
  const backup = await import('../lib/backup.js');
  const { DatabaseSync } = await import('node:sqlite');
  const nomes = backup.tabelasDoBackup().map((t) => t.name);
  for (const t of ['usuarios', 'config', 'leads', 'crm']) assert.ok(nomes.includes(t), t);
  for (const t of ['licitacoes', 'itens', 'precos', 'sessoes', 'imp_ncm']) assert.ok(!nomes.includes(t), t);
  assert.ok(!nomes.some((n) => /_fts/.test(n)));
  db.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('teste_backup', 'ok')").run();
  const destino = join(process.env.DATA_DIR, 'bk-teste.db');
  backup.gerarBanco(destino);
  const b = new DatabaseSync(destino);
  assert.equal(b.prepare("SELECT valor FROM config WHERE chave = 'teste_backup'").get().valor, 'ok');
  assert.equal(b.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'licitacoes'").get().n, 0);
  b.close();
  db.prepare("DELETE FROM config WHERE chave = 'teste_backup'").run();
  assert.equal(backup.caminhoCopia('../radar.db'), null);
  const z = await backup.zipCompleto();
  assert.ok(z.buffer.length > 100 && /^backup-radar-\d{4}-\d{2}-\d{2}\.zip$/.test(z.nome));
});

test('importação → funil: resposta leva a empresa ao Funil sozinha; lembrete só para quem não respondeu', async () => {
  const imp = await import('../lib/importacao.js');
  const crm = await import('../lib/crm.js');
  const { db, setConfig } = await import('../lib/db.js');
  setConfig('imp_dolar', JSON.stringify({ valor: 5, data: 'x', em: Date.now() }));
  const A = '22222222000191', B = '33333333000191';
  const ins = db.prepare("INSERT INTO imp_vendas (produto, licitacao_id, numero, cnpj, fornecedor, unidade, quantidade, valor_unit, valor_total, orgao, uf, data) VALUES ('cadeira_escritorio', ?, 1, ?, ?, 'UN', 10, 900, 9000, 'Prefeitura X', 'SC', date('now'))");
  ins.run('TESTE-F1', A, 'MOVEIS ALFA LTDA'); ins.run('TESTE-F2', B, 'MOVEIS BETA LTDA');
  for (const [c, em] of [[A, 'contato@alfa.com.br'], [B, 'contato@beta.com.br']]) {
    imp.atualizarEmpresa(c, { contato: { email: em, cidade: 'Araranguá', uf: 'SC' } });
    db.prepare("INSERT INTO imp_envios (cnpj, para, msg_id, assunto, enviado_em) VALUES (?, ?, ?, 'Assunto teste', datetime('now', '-6 days'))").run(c, em, `<m-${c}@x>`);
    imp.atualizarEmpresa(c, { status: 'contatado' });
  }
  setConfig('imp_auto', JSON.stringify({ lembreteDias: 5 }));
  assert.deepEqual(imp.filaLembrete().map((x) => x.cnpj).sort(), [A, B]);
  assert.equal(imp.filaLembrete({ lembreteDias: 0 }).length, 0);
  assert.equal(imp.filaLembrete({ lembreteDias: 10 }).length, 0); // ainda não deu o prazo
  assert.equal(await imp.registrarResposta(A, { de: 'contato@alfa.com.br', assunto: 'Re: Assunto teste', trecho: 'Tenho interesse, me liga', chave: 'teste-funil-1' }), 'resposta');
  const lead = db.prepare("SELECT * FROM leads WHERE licitacao_id = ? AND tipo = 'importacao'").get(`imp:${A}`);
  assert.ok(lead); assert.equal(lead.status, 'respondeu');
  const card = crm.listar().itens.find((x) => x.leadId === lead.id);
  assert.equal(card.tipo, 'importacao'); assert.equal(card.servico, 'Assessoria de importação');
  assert.match(card.ultimaResposta.trecho, /interesse/); assert.match(card.ultimaNota.texto, /Importação/);
  assert.deepEqual(imp.filaLembrete().map((x) => x.cnpj), [B]); // quem respondeu não recebe lembrete
  assert.equal((await imp.levarParaFunil(A)).novo, false); // de novo: não duplica
  assert.equal(db.prepare('SELECT COUNT(*) n FROM crm_notas WHERE lead_id = ?').get(lead.id).n, 1);
  const lista = await imp.empresas({ q: A });
  assert.equal(lista.empresas[0].funil.leadId, lead.id);
  assert.match(imp.textoLembrete({ assinatura: 'Gabriel' }), /China/);
  for (const t of ['crm', 'crm_notas', 'leads_respostas']) db.prepare(`DELETE FROM ${t} WHERE lead_id = ?`).run(lead.id);
  db.prepare('DELETE FROM leads WHERE id = ?').run(lead.id);
  for (const c of [A, B]) for (const t of ['imp_empresas', 'imp_envios', 'imp_respostas']) db.prepare(`DELETE FROM ${t} WHERE cnpj = ?`).run(c);
  db.prepare("DELETE FROM imp_vendas WHERE licitacao_id LIKE 'TESTE-%'").run();
  db.prepare("DELETE FROM config WHERE chave IN ('imp_auto', 'imp_dolar')").run();
});

test('importação: sinais de quem já importa, excluir produto e empresa', async () => {
  const imp = await import('../lib/importacao.js');
  const { db, setConfig } = await import('../lib/db.js');
  assert.equal(imp.sinaisImportacao('ABC COMERCIO LTDA', { razao: 'ABC IMPORTADORA LTDA' }).nivel, 'provavel');
  assert.equal(imp.sinaisImportacao('XYZ LTDA', { atividade: 'Comércio atacadista de mercadorias em geral, sem predominância de alimentos' }).nivel, 'provavel');
  assert.equal(imp.sinaisImportacao('XYZ LTDA', { atividade: 'Fabricação de móveis com predominância de madeira' }).fabricante, true);
  const barato = [{ custoMedio: 95, quantidade: 10, faturamento: 1000, conferir: false, china: { fonte: 'comex' } }];
  assert.equal(imp.sinaisImportacao('XYZ LTDA', null, barato).nivel, 'possivel');
  assert.equal(imp.sinaisImportacao('XYZ LTDA', null, [{ ...barato[0], custoMedio: 40 }]).nivel, null);

  setConfig('imp_dolar', JSON.stringify({ valor: 5, data: 'x', em: Date.now() }));
  const A = '55555555000191';
  db.prepare("INSERT INTO imp_vendas (produto, licitacao_id, numero, cnpj, fornecedor, unidade, quantidade, valor_unit, valor_total, orgao, uf, data) VALUES ('cadeira_escritorio', 'TESTE-X1', 1, ?, 'MOVEIS GAMA LTDA', 'UN', 10, 900, 9000, 'P', 'SC', date('now'))").run(A);
  imp.atualizarEmpresa(A, { status: 'contatado' });
  db.prepare('UPDATE imp_empresas SET lead_id = 77 WHERE cnpj = ?').run(A);
  imp.atualizarEmpresa(A, { notas: 'x' }); // não pode apagar o vínculo com o Funil
  assert.equal(db.prepare('SELECT lead_id FROM imp_empresas WHERE cnpj = ?').get(A).lead_id, 77);
  assert.equal((await imp.empresas({ q: A })).empresas.length, 1);
  imp.atualizarEmpresa(A, { excluida: true });
  assert.equal((await imp.empresas({ q: A })).empresas.length, 0);
  assert.equal((await imp.empresas({ q: A, excluidas: true })).empresas.length, 1);
  imp.atualizarEmpresa(A, { excluida: false });
  imp.salvarProduto('cadeira_escritorio', { excluido: true });
  assert.equal((await imp.empresas({ q: A })).empresas.length, 0); // produto excluído sai das contas
  assert.equal((await imp.catalogo()).produtos.find((p) => p.chave === 'cadeira_escritorio').excluido, true);
  imp.salvarProduto('cadeira_escritorio', { excluido: false });
  assert.equal((await imp.empresas({ q: A })).empresas.length, 1);
  db.prepare("DELETE FROM imp_produtos WHERE chave = 'cadeira_escritorio'").run();
  db.prepare('DELETE FROM imp_empresas WHERE cnpj = ?').run(A);
  db.prepare("DELETE FROM imp_vendas WHERE licitacao_id LIKE 'TESTE-%'").run();
  db.prepare("DELETE FROM config WHERE chave = 'imp_dolar'").run();
});

test('importação: produto que você adiciona entra no catálogo e é reconhecido nas licitações', async () => {
  const imp = await import('../lib/importacao.js');
  const { db } = await import('../lib/db.js');
  assert.throws(() => imp.salvarProprio({ nome: 'X' }), /nome/);
  assert.throws(() => imp.salvarProprio({ nome: 'Bicicleta', ncm: '123' }), /8 números/);
  const { chave } = imp.salvarProprio({ nome: 'Bicicleta', palavras: 'bicicleta, bike aro 29', fora: 'pneu, peça', ncm: '8712.00.10', peso: '14' });
  assert.equal(chave, 'p_bicicleta');
  assert.equal(imp.produtoDe('BICICLETA ARO 26 ADULTO 21 MARCHAS'), chave);
  assert.equal(imp.produtoDe('Bike   aro 29 alumínio'), chave);
  assert.equal(imp.produtoDe('PNEU PARA BICICLETA ARO 26'), null);
  assert.equal(imp.produtoDe('Manutenção de bicicleta'), null);
  assert.equal(imp.produtoDe('NOTEBOOK 15 POLEGADAS'), 'notebook'); // os do catálogo base continuam
  assert.equal(imp.salvarProprio({ chave, nome: 'Bicicleta adulto', palavras: 'bicicleta', ncm: '87120010', peso: 15 }).chave, chave); // editar mantém a chave
  assert.equal(imp.PRODUTOS.find((p) => p.chave === chave).peso, 15);
  db.prepare('DELETE FROM imp_proprios WHERE chave = ?').run(chave);
});

test('importação: sugestões de produtos pelo nome e filtros do catálogo sem pegar pedaço de palavra', async () => {
  const imp = await import('../lib/importacao.js');
  assert.deepEqual(imp.chaveSugestao('LOTE 2 - CADEIRA GIRATÓRIA PRESIDENTE'), { chave: 'cadeira giratoria', nome: 'Cadeira giratória' });
  assert.equal(imp.chaveSugestao('Kit Ferramentas com 129 peças').chave, 'kit ferramentas');
  assert.equal(imp.chaveSugestao('Microfone tipo: de mesa').chave, 'microfone');
  // "capa" não pode pegar "capacidade", nem "uti" pegar "utilização"
  assert.equal(imp.produtoDe('Notebook tela: superior a 14, memória ram: 8 GB, capacidade 256 GB, bateria 4 células'), 'notebook');
  assert.equal(imp.produtoDe('Mochila para notebook 15 polegadas'), null);
  assert.equal(imp.produtoDe('Ventilador de coluna 40 cm para utilização em salas'), 'ventilador');
  assert.equal(imp.produtoDe('Ventilador pulmonar UTI adulto'), null);
  const r = imp.sugestoes({ forcar: true });
  assert.ok(Array.isArray(r.sugestoes));
});

test('importação: contato digitado à mão (e-mail e WhatsApp) fica guardado', async () => {
  const imp = await import('../lib/importacao.js');
  const { db } = await import('../lib/db.js');
  const A = '66666666000191';
  await assert.rejects(imp.contatoManual(A, { email: 'xx' }), /inválido/);
  await assert.rejects(imp.contatoManual(A, { telefone: '123' }), /DDD/);
  const c = await imp.contatoManual(A, { email: 'Compras@Empresa.com.br', telefone: '+55 (48) 99988-7766' });
  assert.equal(c.email, 'compras@empresa.com.br'); assert.deepEqual(c.celulares, ['48999887766']);
  assert.equal(c.manual.email, 'compras@empresa.com.br');
  db.prepare('DELETE FROM imp_empresas WHERE cnpj = ?').run(A);
});

test('importação: mensagem só com produtos que têm margem e sem "FOB × 2"', async () => {
  const imp = await import('../lib/importacao.js');
  const p = (nome, preco, custo, q) => ({ nome, quantidade: q, precoMedio: preco, custoMedio: custo, faturamento: preco * q, naMesa: (preco - custo) * q, margemPct: Math.round((1 - custo / preco) * 100), conferir: false, china: { custoBrasil: custo } });
  const e = { empresa: 'MELUZ MATERIAIS ELETRICOS LTDA', faturamento: 50000, orgaos: 3, naMesa: 99999, contato: {},
    produtos: [p('Refletor LED', 79.64, 77.87, 300), p('Luminária LED (interna)', 155.83, 97.33, 45), p('Lâmpada LED', 12, 4, 1000)] };
  const txt = imp.textoMensagem(e, {});
  assert.doesNotMatch(txt, /Refletor/); // 2% de margem: fica fora
  assert.match(txt, /Luminária LED \(interna\).*chega no Brasil para vocês por cerca de R\$\s?97,33 a unidade/);
  assert.match(txt, /Lâmpada LED/);
  assert.doesNotMatch(txt, /FOB/);
  assert.match(txt, /cerca de R\$\s?10\.632,50/); // soma só do que entrou: 2.632,50 + 8.000
});

test('importação: itens da empresa com descrição completa', async () => {
  const imp = await import('../lib/importacao.js');
  const { db } = await import('../lib/db.js');
  const longa = 'NOTEBOOK '.concat('descrição longa do edital, '.repeat(30));
  db.prepare("INSERT INTO imp_vendas (produto, licitacao_id, numero, cnpj, fornecedor, descricao, unidade, quantidade, valor_unit, valor_total, orgao, uf, data) VALUES ('notebook', 'TESTE-I1', 1, '77777777000191', 'X LTDA', ?, 'UN', 2, 5000, 10000, 'Prefeitura', 'SC', date('now'))").run(longa);
  const r = imp.itensDaEmpresa('77.777.777/0001-91');
  assert.equal(r.itens.length, 1); assert.equal(r.itens[0].descricao, longa); assert.equal(r.itens[0].produtoNome, 'Notebook'); assert.equal(r.total, 10000);
  db.prepare("DELETE FROM imp_vendas WHERE licitacao_id LIKE 'TESTE-%'").run();
});

test('ata de sessão: linha do tempo com recurso, reclassificação e quem não recorreu; ids da mesma compra juntam', async () => {
  const { lerEventos, eventosDaEmpresa } = await import('../lib/atas.js');
  const { chaveCompra, juntarDuplicados } = await import('../lib/prospeccao.js');
  const { db } = await import('../lib/db.js');
  const t = `15/07/2026 10:18:43 DESCLASSIFICAÇÃO DE PARTICIPANTE AGENTE DE CONTRATAÇÃO
ENERBRAS INSTALAÇÕES ELÉTRICAS LTDA desclassificado. Motivo: inexequível, art. 59, §4º.
15/07/2026 10:19:02 DESCLASSIFICAÇÃO DE PARTICIPANTE AGENTE DE CONTRATAÇÃO
LAYOUT REFORMAS LTDA desclassificado. Motivo: inexequível.
30/07/2026 14:28:13 RECURSO MANIFESTADO LAYOUT REFORMAS LTDA
Apontamentos em peça recursal.
17/08/2026 08:11:00 RECURSO JULGADO AGENTE DE CONTRATAÇÃO
Recursos de Layout Reformas Ltda PROCEDENTES.
17/08/2026 08:11:30 RECURSO JULGADO AGENTE DE CONTRATAÇÃO
Recursos de Layout Reformas Ltda PROCEDENTES.
17/08/2026 08:12:00 RECLASSIFICAÇÃO DE PARTICIPANTE AGENTE DE CONTRATAÇÃO
LAYOUT REFORMAS LTDA reclassificado.`.split('\n');
  const ev = lerEventos(t);
  assert.equal(ev.length, 5); // o recurso julgado repetido entra uma vez só
  assert.deepEqual(eventosDaEmpresa(ev, 'ENERBRAS INSTALAÇÕES ELÉTRICAS LTDA').map((e) => e.evento), ['desclassificação']);
  assert.deepEqual(eventosDaEmpresa(ev, 'LAYOUT REFORMAS LTDA').map((e) => e.evento), ['desclassificação', 'recurso (intenção)', 'recurso julgado', 'reclassificação']);
  assert.equal(chaveCompra('89658025000190-1-000074/2026'), chaveCompra('89658025000190-2026-74'));
  const ins = db.prepare("INSERT INTO leads (licitacao_id, cnpj, empresa, licitacao, tipo, motivo) VALUES (?, '13885262000122', 'ENERBRAS', '{}', 'desclassificada', ?)");
  ins.run('89658025000190-2026-74', 'Proposta reajustada não apresentou a planilha');
  ins.run('89658025000190-1-000074/2026', '');
  assert.equal(juntarDuplicados(), 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM leads WHERE cnpj = '13885262000122'").get().n, 1);
  db.prepare("DELETE FROM leads WHERE cnpj = '13885262000122'").run();
});

test('reequilíbrio: análise para o jurídico sai em Word e o pacote do pedido a inclui', async () => {
  const reeq = await import('../lib/reequilibrio.js');
  const doc = await import('../lib/reequilibrio-doc.js');
  const d = { contrato: { numero: '50', assinatura: '2023-03-10', inicio: '2023-03-10', fimOriginal: '2026-03-10', valorInicial: 3600000, valorGlobal: 3600000, categoria: 'Obra', objeto: 'Obra de construção de escola' },
    compra: { abertura: '2023-01-20', amparo: { nome: 'Lei 14.133' }, modalidade: 'Concorrência', numero: '3/2022' }, termos: [] };
  const lead = { id: 1, empresa: 'EMPRESA TESTE', cnpj: '12345678000190', licitacao: { orgao: 'Município X', municipio: 'X', uf: 'SC' }, reeq: d, contato: {} };
  const a = reeq.analisar(d, lead.licitacao, '2025-12-08');
  const buf = await doc.analiseJuridico({ lead, a, empresa: { razao: 'EMPRESA TESTE' } });
  assert.equal(Buffer.from(buf).subarray(0, 2).toString(), 'PK');
  const JSZip = (await import('jszip')).default;
  const z = await JSZip.loadAsync((await doc.pacote({ lead, a, empresa: {} })).buffer);
  assert.ok(Object.keys(z.files).some((f) => f.startsWith('0-Analise-para-o-juridico')));
});

test('reequilíbrio: lê a data-base na cláusula e usa no cálculo', async () => {
  const reeq = await import('../lib/reequilibrio.js');
  assert.equal(reeq.detectarDataBase('DO REAJUSTE. Os preços serão reajustados após 12 meses, com data-base em 15/03/2023, pelo INCC-DI.').base, '2023-03-15');
  assert.equal(reeq.detectarDataBase('O reajuste será anual, a partir da data do orçamento estimado, pelo IPCA.').baseTipo, 'orcamento');
  assert.equal(reeq.detectarDataBase('Reajuste anual, data-base: maio de 2022, INPC').base, '2022-05-01');
  assert.equal(reeq.detectarDataBase('Prazo de entrega de 30 dias'), null);
  const d = { contrato: { numero: '1', assinatura: '2023-06-10', inicio: '2023-06-10', fimOriginal: '2026-06-10', valorInicial: 1200000, valorGlobal: 1200000, categoria: 'Obra', objeto: 'Obra' },
    compra: { abertura: '2023-04-20', amparo: { nome: 'Lei 14.133' } }, termos: [], clausula: { indice: 'INCC-DI', fonte: 'contrato', base: '2023-03-15', v: 3 } };
  const a = reeq.analisar(d, { uf: 'SC' }, '2025-12-08');
  assert.equal(a.base, '2023-03-15');
  assert.match(a.baseFonte, /lida no contrato/);
});

test('reequilíbrio: data-base em cláusulas reais de contratos do PNCP', async () => {
  const { detectarDataBase } = await import('../lib/reequilibrio.js');
  const b = (t) => detectarDataBase(t)?.base;
  assert.equal(b('fixos e irreajustáveis no prazo de um ano contado da data do orçamento estimado, datado em 04/04/2025. 8.1.1.'), '2025-04-04');
  assert.equal(b('IPCA observado o interregno mínimo de 12 meses, contados do orçamento estimado, em 14/03/2025, conforme disposto nos arts.'), '2025-03-14');
  assert.equal(b('contado da data do orçamento estimado, em 0 2 /2025 . 7.2. Após o interregno de um ano'), '2025-02-01'); // PDF com dígitos separados
  assert.equal(b('contado da data do orçamento estimado, em fevereiro/2025 7.2. Após o interregno'), '2025-02-01');
  assert.equal(detectarDataBase('reajustado a partir da apresentação da proposta no procedimento de contratação').baseTipo, 'proposta');
  assert.equal(detectarDataBase('contado da data do orçamento estimado, ou seja, a data da pesquisa constante no Mapa Comparativo de Preços').base, null);
});

test('alerta de cliente: as licitações que batem entram na lista do cliente, sem exigir e-mail', async () => {
  const { db } = await import('../lib/db.js');
  const al = await import('../lib/alertas.js');
  const ag = await import('../lib/agenda.js');
  const u = db.prepare("INSERT INTO usuarios (email, nome, senha_hash, plano) VALUES ('alerta-cliente@teste.local', 'T', 'x', 'pro')").run();
  const uid = Number(u.lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clientes (usuario_id, nome, status) VALUES (?, 'CLIENTE X', 'ativo')").run(uid).lastInsertRowid);
  const dados = { id: 'T-1', objeto: 'Aquisição de widget exclusivo para teste', orgao: 'Órgão', municipio: 'Cidade', uf: 'SC', modalidade: 'Pregão', valor: 1000 };
  db.prepare('INSERT INTO licitacoes (id, uf, ibge, municipio, modalidade_id, objeto, orgao, publicacao, encerramento, valor, dados, sync_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('T-1', 'SC', '1', 'Cidade', '8', dados.objeto, 'Órgão', '2026-12-01', '2027-12-01', 1000, JSON.stringify(dados), 'x');
  try {
    const r = al.criar({ id: uid, plano: 'pro' }, { uf: 'SC', modalidade: '8', valorMin: 999, valorMax: 1001, porEmail: false, clienteId: c });
    assert.equal(r.nocliente, 1);
    assert.equal(ag.doCliente(uid, c).length, 1);
    assert.throws(() => al.criar({ id: uid, plano: 'pro' }, { uf: 'SC', valorMin: 999, valorMax: 1001, porEmail: false }), /Escolha/);
  } finally {
    db.prepare('DELETE FROM licitacoes WHERE id = ?').run('T-1'); db.prepare('DELETE FROM usuarios WHERE id = ?').run(uid);
  }
});

test('carona: confere vigência, esfera e limites de 50% / dobro', async () => {
  const { conferir } = await import('../lib/caronas.js');
  const em = (d) => new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10);
  const ata = { vig_ini: em(-200), vig_fim: em(100), esfera: 'M' };
  const c = conferir(ata, [{ n: 1, descricao: 'Pneu', unidade: 'Unidade', quantidade: 101, unitario: 10 }]);
  assert.equal(c.cor, 'verde');
  assert.equal(c.limites[0].maxPorOrgao, 50);
  assert.equal(c.limites[0].maxTotalAdesoes, 202);
  assert.equal(conferir({ ...ata, vig_fim: em(10) }).cor, 'vermelho');
  assert.equal(conferir({ ...ata, vig_fim: em(40) }).cor, 'amarelo');
  assert.equal(conferir(ata, [], { esferaAderente: 'F' }).impede, true, 'órgão federal não adere a ata municipal');
  assert.equal(conferir({ ...ata, esfera: 'F' }, [], { esferaAderente: 'F' }).impede, false);
});
