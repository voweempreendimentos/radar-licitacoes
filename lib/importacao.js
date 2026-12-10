// Importação: encontra empresas que já vendem ao governo produtos que dá para trazer da China e mostra quanto
// elas poderiam ganhar a mais importando. Três fontes públicas:
//  1) PNCP — itens de licitações encerradas: quem venceu, quantidade e preço unitário homologado;
//  2) Comex Stat (MDIC) — quanto o Brasil pagou à China por kg de cada NCM (média dos últimos 12 meses fechados);
//  3) Banco Central — dólar PTAX.
// Preço China (FOB) = US$/kg do NCM × peso típico do produto (ou a sua cotação, se você preencher).
// Custo no Brasil = FOB em reais × 2 (regra do usuário: frete, seguro, impostos e despesas já incluídos).
// "Na mesa" = (preço que a empresa vendeu − custo no Brasil) × quantidade. Tudo é estimativa; a cotação real manda.
import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import { db, getConfig, setConfig } from './db.js';
import { buscar, itens as itensPncp, resultadosItem } from './pncp.js';
import { registroDeResultado } from './historico.js';

db.exec(`
CREATE TABLE IF NOT EXISTS imp_produtos (chave TEXT PRIMARY KEY, fornecedor TEXT DEFAULT '', fob_usd REAL, ativo INTEGER NOT NULL DEFAULT 1, atualizado TEXT);
CREATE TABLE IF NOT EXISTS imp_ncm (ncm TEXT PRIMARY KEY, descricao TEXT, fob REAL, kg REAL, qtd REAL, periodo TEXT, atualizado TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS imp_vendas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, produto TEXT NOT NULL, licitacao_id TEXT NOT NULL, numero INTEGER NOT NULL,
  cnpj TEXT NOT NULL, fornecedor TEXT, porte TEXT, descricao TEXT, unidade TEXT, quantidade REAL, valor_unit REAL, valor_total REAL,
  orgao TEXT, uf TEXT, municipio TEXT, data TEXT, link TEXT, criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (licitacao_id, numero, cnpj));
CREATE INDEX IF NOT EXISTS idx_imp_vendas_cnpj ON imp_vendas(cnpj);
CREATE TABLE IF NOT EXISTS imp_empresas (cnpj TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'novo', ja_importa INTEGER NOT NULL DEFAULT 0,
  notas TEXT DEFAULT '', contato TEXT, contato_buscado INTEGER NOT NULL DEFAULT 0, contatado_em TEXT, atualizado TEXT);
CREATE TABLE IF NOT EXISTS imp_envios (id INTEGER PRIMARY KEY AUTOINCREMENT, cnpj TEXT NOT NULL, para TEXT, automatico INTEGER NOT NULL DEFAULT 0, enviado_em TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS imp_respostas (id INTEGER PRIMARY KEY AUTOINCREMENT, cnpj TEXT NOT NULL, tipo TEXT NOT NULL, de TEXT, assunto TEXT, trecho TEXT, data TEXT, chave TEXT UNIQUE,
  registrado_em TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS imp_lidas (licitacao_id TEXT NOT NULL, produto TEXT NOT NULL, lida_em TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (licitacao_id, produto));
`);

for (const c of ['msg_id TEXT', 'assunto TEXT']) { try { db.exec(`ALTER TABLE imp_envios ADD COLUMN ${c}`); } catch { /* já existe */ } }
try { db.exec('ALTER TABLE imp_envios ADD COLUMN lembrete INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }
try { db.exec('ALTER TABLE imp_empresas ADD COLUMN lead_id INTEGER'); } catch { /* já existe */ }
try { db.exec('ALTER TABLE imp_empresas ADD COLUMN favorita INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }
try { db.exec('ALTER TABLE imp_empresas ADD COLUMN excluida INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }
try { db.exec('ALTER TABLE imp_produtos ADD COLUMN excluido INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }

export const MULTIPLICADOR = 2; // custo no Brasil = FOB × 2

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');

/**
 * Catálogo de produtos que costumam valer a pena importar e que o governo compra muito.
 * termo = busca no PNCP; re/fora = filtro na descrição do item; ncm = código para o preço no Comex Stat;
 * peso = kg típico de UMA unidade vendida; porUnidade = peso quando o item vem em caixa, par, pacote…
 */
const BASE = [
  { chave: 'lampada_led', nome: 'Lâmpada LED', termo: 'lampada led', re: /lampada.{0,40}led|led.{0,25}lampada|lampada (de )?led|lampada tubular/, fora: /luminaria|refletor|poste/, ncm: '85395200', peso: 0.07 },
  { chave: 'luminaria_publica', nome: 'Luminária LED pública', termo: 'luminaria led publica', re: /luminaria.{0,60}(publica|viaria|poste|braco)|iluminacao publica.{0,40}luminaria|luminaria.{0,30}\d{2,3} ?w/, fora: /servico|manutencao|instalacao|mao de obra|emergencia/, ncm: '94054200', peso: 6 },
  { chave: 'refletor_led', nome: 'Refletor LED', termo: 'refletor led', re: /refletor/, fora: /servico|manutencao|instalacao|mao de obra/, ncm: '94054200', peso: 1.6 },
  { chave: 'luminaria', nome: 'Luminária LED (interna)', termo: 'luminaria led', re: /luminaria|painel (de )?led|plafon/, fora: /servico|manutencao|instalacao|mao de obra|publica|viaria|poste|emergencia/, ncm: '94054200', peso: 2 },
  { chave: 'notebook', nome: 'Notebook', termo: 'notebook', re: /notebook|computador portatil|laptop/, fora: /locacao/, foraAntes: /mochila|maleta|bolsa|suporte|carregador|fonte|bateria|\bcapa\b|cooler|base/, ncm: '84713012', peso: 1.8 },
  { chave: 'monitor', nome: 'Monitor de computador', termo: 'monitor', re: /monitor.{0,40}(led|lcd|polegada|computador|"|tela)/, fora: /cardiac|multiparam|sinais vitais|fetal|pressao|glicose|apneia|desfibril|suporte/, ncm: '85285200', peso: 4 },
  { chave: 'mouse_teclado', nome: 'Mouse e teclado', termo: 'mouse teclado', re: /\bmouse\b|teclado/, fora: /musical|piano|mouse ?pad|tapete|suporte/, ncm: '84716052', peso: 0.4 },
  { chave: 'toner', nome: 'Toner e cartucho', termo: 'toner', re: /toner|cartucho/, fora: /recarga|remanufatur|servico|caneta|\bgas\b|^\W*(lote[^-]{0,20}-\s*)?(impressora|multifuncional)/, ncm: '84439933', peso: 0.9 },
  { chave: 'nobreak', nome: 'Nobreak', termo: 'nobreak', re: /no.?break/, ncm: '85044040', peso: 6 },
  { chave: 'camera', nome: 'Câmera de segurança', termo: 'camera seguranca', re: /camera.{0,50}(seguranca|ip|cftv|vigilancia|monitoramento|bullet|dome)|\bcftv\b/, fora: /servico|instalacao|locacao|fotografica/, ncm: '85258929', peso: 0.5 },
  { chave: 'fone', nome: 'Fone de ouvido / headset', termo: 'headset', re: /fone de ouvido|headset|head set/, ncm: '85183000', peso: 0.2 },
  { chave: 'caixa_som', nome: 'Caixa de som', termo: 'caixa de som', re: /caixa (de som|acustica|amplificada)/, fora: /servico|locacao/, ncm: '85182200', peso: 5 },
  { chave: 'ar_condicionado', nome: 'Ar-condicionado split', termo: 'ar condicionado split', re: /ar.condicionado|condicionador de ar|\bsplit\b/, fora: /servico|manutencao|instalacao|limpeza|higieniz|mao de obra|locacao|controle remoto|suporte|compressor|capacitor|placa|peca|gas refrigerante|central de ar|tubulacao|dreno/, ncm: '84151011', peso: 36 },
  { chave: 'ventilador', nome: 'Ventilador', termo: 'ventilador', re: /ventilador/, fora: /pulmonar|mecanico|respirat|servico|\buti\b|neonatal/, ncm: '84145190', peso: 4.5 },
  { chave: 'bebedouro', nome: 'Bebedouro / purificador', termo: 'bebedouro', re: /bebedouro|purificador de agua/, fora: /servico|manutencao|refil|filtro|galao/, ncm: '84186931', peso: 9 },
  { chave: 'microondas', nome: 'Micro-ondas', termo: 'micro-ondas', re: /micro.?ondas/, ncm: '85165000', peso: 15 },
  { chave: 'eletroportateis', nome: 'Liquidificador, cafeteira e similares', termo: 'liquidificador', re: /liquidificador|cafeteira|batedeira|sanduicheira|chaleira eletrica|fritadeira|air ?fryer|panela eletrica/, fora: /industrial/, ncm: '85167100', peso: 2.5 },
  { chave: 'aspirador', nome: 'Aspirador de pó', termo: 'aspirador de po', re: /aspirador/, fora: /secrec|cirurg|cirurgico|\buti\b|succao/, ncm: '85081100', peso: 4 },
  { chave: 'ferramenta_eletrica', nome: 'Ferramenta elétrica', termo: 'furadeira', re: /furadeira|parafusadeira|esmerilhadeira|lixadeira|martelete|rompedor|serra (circular|tico|marmore|marmore|eletrica)|soprador termico|politriz/, fora: /broca|disco|lixa|servico/, ncm: '84672999', peso: 3 },
  { chave: 'capacete', nome: 'Capacete de segurança', termo: 'capacete seguranca', re: /capacete/, fora: /moto|motociclista|ciclis|bicicleta/, ncm: '65061000', peso: 0.4 },
  { chave: 'luva', nome: 'Luva (nitrílica, látex, procedimento)', termo: 'luva nitrilica', re: /luva.{0,60}(nitril|latex|procedimento|vinil|descartav)/, fora: /cirurgica esteril/, ncm: '40151900', peso: 0.0045, porUnidade: { caixa: 0.45, pacote: 0.45, par: 0.009 } },
  { chave: 'cadeira_escritorio', nome: 'Cadeira de escritório (giratória)', termo: 'cadeira giratoria', re: /cadeira.{0,60}(giratoria|escritorio|presidente|diretor|secretaria|gamer|ergonomica)/, fora: /rodas para|cadeira de rodas|banho|odontolog|servico|reforma|conserto/, ncm: '94013900', peso: 13 },
  { chave: 'armario_aco', nome: 'Armário / estante de aço', termo: 'armario de aco', re: /(armario|arquivo|estante|roupeiro|gaveteiro).{0,30}(aco|metal)/, fora: /servico|montagem/, ncm: '94032090', peso: 30 },
  { chave: 'brinquedo', nome: 'Brinquedo pedagógico', termo: 'brinquedo pedagogico', re: /brinquedo|jogo pedagogico|blocos? de montar|quebra.cabeca|kit pedagogico/, fora: /parque|playground|servico/, ncm: '95030099', peso: 0.4 },
  { chave: 'bola', nome: 'Bola esportiva', termo: 'bola futebol', re: /bola.{0,20}(futebol|futsal|volei|basquete|handebol|society)/, ncm: '95066200', peso: 0.45 },
  { chave: 'termometro', nome: 'Termômetro / oxímetro / medidor de pressão', termo: 'termometro digital', re: /termometro|oximetro|esfigmomanometro|aparelho de pressao|medidor de pressao/, fora: /servico|calibracao|geladeira|ambiente/, ncm: '90189069', peso: 0.25 },
];

/* Setores do catálogo (o menu e a tela de produtos agrupam por eles) */
const SETOR_DE = {
  lampada_led: 'Iluminação e elétrica', luminaria_publica: 'Iluminação e elétrica', refletor_led: 'Iluminação e elétrica', luminaria: 'Iluminação e elétrica',
  notebook: 'Informática', monitor: 'Informática', mouse_teclado: 'Informática', toner: 'Informática', nobreak: 'Informática',
  camera: 'Segurança e vigilância', fone: 'Áudio, vídeo e eletrônicos', caixa_som: 'Áudio, vídeo e eletrônicos',
  ar_condicionado: 'Eletrodomésticos e climatização', ventilador: 'Eletrodomésticos e climatização', bebedouro: 'Eletrodomésticos e climatização', microondas: 'Eletrodomésticos e climatização',
  eletroportateis: 'Eletrodomésticos e climatização', aspirador: 'Eletrodomésticos e climatização', ferramenta_eletrica: 'Ferramentas e construção',
  capacete: 'Proteção (EPI) e uniformes', luva: 'Proteção (EPI) e uniformes', cadeira_escritorio: 'Mobiliário', armario_aco: 'Mobiliário',
  brinquedo: 'Educação, esporte e lazer', bola: 'Educação, esporte e lazer', termometro: 'Saúde e laboratório',
};
for (const p of BASE) p.setor = SETOR_DE[p.chave] || 'Outros';
const FORA_SERV = 'servico|manutencao|instalacao|locacao|mao de obra|conserto|reparo';
/** [setor, chave, nome, termo de busca, palavras do item (regex), excluir (regex), NCM, peso de uma unidade em kg] — NCMs conferidos no Comex Stat */
const NOVOS = [
  ['Informática', 'impressora', 'Impressora / multifuncional', 'impressora multifuncional', 'impressora|multifuncional', `${FORA_SERV}|toner|cartucho|tinta|fita|cabeca de impress|etiqueta`, '84433119', 8],
  ['Informática', 'tablet', 'Tablet', 'tablet', '\\btablet\\b', `${FORA_SERV}|capa|pelicula|suporte|caneta`, '84713019', 0.5],
  ['Informática', 'desktop', 'Computador desktop', 'computador desktop', 'computador (desktop|completo|de mesa)|microcomputador|desktop|estacao de trabalho', `${FORA_SERV}|notebook|portatil|gabinete|fonte`, '84715010', 6],
  ['Informática', 'roteador', 'Roteador / switch / access point', 'roteador wifi', 'roteador|switch|access point|ponto de acesso', `${FORA_SERV}|cabo|rack|patch`, '85176249', 0.5],
  ['Informática', 'hd_ssd', 'HD / SSD', 'ssd', '\\bssd\\b|\\bhd (externo|interno|sata)|disco rigido|disco solido', `${FORA_SERV}|gaveta|case|caddy`, '84717012', 0.1],
  ['Informática', 'leitor_codigo', 'Leitor de código de barras', 'leitor codigo de barras', 'leitor.{0,20}(codigo|barras)', FORA_SERV, '84719012', 0.4],
  ['Informática', 'calculadora', 'Calculadora', 'calculadora', 'calculadora', `${FORA_SERV}|cientifica fx`, '84701000', 0.2],
  ['Informática', 'estabilizador', 'Estabilizador de tensão', 'estabilizador de tensao', 'estabilizador', FORA_SERV, '85043199', 2.5],
  ['Informática', 'projetor', 'Projetor multimídia', 'projetor multimidia', 'projetor', `${FORA_SERV}|tela|suporte|lampada|slide`, '85286200', 3],
  ['Áudio, vídeo e eletrônicos', 'tv', 'Televisor', 'televisor smart tv', 'televisor|televisao|smart ?tv|\\btv\\b', `${FORA_SERV}|suporte|antena|controle|conversor`, '85287200', 8],
  ['Áudio, vídeo e eletrônicos', 'smartphone', 'Celular / smartphone', 'smartphone', 'smartphone|telefone celular|aparelho celular|\\bcelular\\b', `${FORA_SERV}|capa|pelicula|carregador|suporte|plano|chip|linha`, '85171231', 0.25],
  ['Áudio, vídeo e eletrônicos', 'microfone', 'Microfone', 'microfone', 'microfone', `${FORA_SERV}|suporte|pedestal|cabo`, '85181000', 0.3],
  ['Áudio, vídeo e eletrônicos', 'drone', 'Drone', 'drone', '\\bdrone\\b|aeronave remotamente|veiculo aereo nao tripulado', FORA_SERV, '88062200', 1.5],
  ['Áudio, vídeo e eletrônicos', 'pilha', 'Pilha / bateria alcalina', 'pilha alcalina', '\\bpilhas?\\b|bateria (alcalina|aa|aaa|9v)', `${FORA_SERV}|recarregavel|automotiv|nobreak|estacionaria`, '85061019', 0.02],
  ['Áudio, vídeo e eletrônicos', 'relogio_ponto', 'Relógio de ponto', 'relogio de ponto', 'relogio.{0,10}ponto|ponto eletronico|registrador de ponto', FORA_SERV, '91061000', 1.5],
  ['Eletrodomésticos e climatização', 'geladeira', 'Geladeira / refrigerador', 'geladeira', 'geladeira|refrigerador|frigobar', `${FORA_SERV}|vacina|laboratorio|hospitalar|medicamento|industrial|expositor|camara fria`, '84182100', 45],
  ['Eletrodomésticos e climatização', 'freezer', 'Freezer', 'freezer', 'freezer|congelador', `${FORA_SERV}|vacina|laboratorio|ultra|expositor`, '84183000', 40],
  ['Eletrodomésticos e climatização', 'fogao', 'Fogão', 'fogao', '\\bfogao\\b|\\bfogoes\\b', `${FORA_SERV}|industrial|campanha|lenha|botijao|queimador`, '73211100', 25],
  ['Eletrodomésticos e climatização', 'lavadora', 'Máquina de lavar roupa', 'maquina de lavar roupa', 'maquina de lavar|lavadora de roupa|lava e seca|tanquinho', `${FORA_SERV}|industrial|alta pressao|lava.?jato|louca`, '84501100', 35],
  ['Eletrodomésticos e climatização', 'ferro', 'Ferro de passar', 'ferro de passar', 'ferro (eletrico|de passar|a vapor)', FORA_SERV, '85164000', 1.2],
  ['Eletrodomésticos e climatização', 'maq_costura', 'Máquina de costura', 'maquina de costura', 'maquina de costura', `${FORA_SERV}|agulha|industrial`, '84521000', 10],
  ['Eletrodomésticos e climatização', 'balanca', 'Balança digital', 'balanca digital', 'balanca (digital|antropometrica|de bancada|eletronica|hospitalar)', FORA_SERV, '84231000', 5],
  ['Iluminação e elétrica', 'disjuntor', 'Disjuntor', 'disjuntor', 'disjuntor', FORA_SERV, '85362000', 0.15],
  ['Iluminação e elétrica', 'tomada', 'Tomada / interruptor', 'tomada interruptor', 'tomada|interruptor|espelho 4x2', `${FORA_SERV}|extensao|filtro de linha|regua|adaptador`, '85366990', 0.05],
  ['Iluminação e elétrica', 'lampada_vapor', 'Lâmpada de vapor metálico / sódio', 'lampada vapor metalico', 'lampada.{0,30}(vapor|sodio|metalica|multivapor)', FORA_SERV, '85393200', 0.4],
  ['Iluminação e elétrica', 'painel_solar', 'Painel solar fotovoltaico', 'painel solar fotovoltaico', 'painel (solar|fotovoltaico)|modulo fotovoltaico|placa solar', `${FORA_SERV}|usina|sistema|kit|estrutura|aquecimento|inversor|projeto`, '85414300', 20],
  ['Iluminação e elétrica', 'bateria_auto', 'Bateria automotiva', 'bateria automotiva', 'bateria.{0,20}(automotiva|veicular|12 ?v|moura|heliar)|bateria de (carro|caminhao|onibus)', `${FORA_SERV}|nobreak|estacionaria`, '85071000', 15],
  ['Mobiliário', 'mesa', 'Mesa de escritório / reunião', 'mesa de escritorio', 'mesa.{0,40}(escritorio|reuniao|trabalho|computador|diretor|secretaria|professor)', `${FORA_SERV}|cirurgica|exame|ginecolog|odontolog|som|mixagem|bilhar|operatoria`, '94033000', 30],
  ['Mobiliário', 'longarina', 'Longarina / cadeira fixa', 'longarina', 'longarina|cadeira (fixa|de aproximacao|interlocutor|auditorio|universitaria|empilhavel)', FORA_SERV, '94017900', 12],
  ['Mobiliário', 'sofa', 'Sofá / poltrona', 'sofa', '\\bsofa\\b|poltrona', `${FORA_SERV}|cirurgic|medic|coleta|doador`, '94016100', 35],
  ['Mobiliário', 'cama', 'Cama / beliche', 'beliche', 'beliche|\\bcama\\b.{0,20}(solteiro|madeira|casal|infantil)', `${FORA_SERV}|hospitalar|clinica|fowler`, '94035000', 30],
  ['Mobiliário', 'carteira_escolar', 'Carteira / conjunto escolar', 'carteira escolar', 'carteira (escolar|universitaria)|conjunto (escolar|aluno)|mesa escolar|mesa infantil', FORA_SERV, '94036000', 12],
  ['Mobiliário', 'quadro_branco', 'Quadro branco / lousa', 'quadro branco', 'quadro (branco|escolar|magnetico|de vidro)|lousa', `${FORA_SERV}|marcador|apagador|pincel`, '96100000', 5],
  ['Mobiliário', 'colchao', 'Colchão / colchonete', 'colchao', 'colchao|colchonete', `${FORA_SERV}|hospitalar|pneumatico|anti ?escara`, '94042100', 8],
  ['Escritório e papelaria', 'papel_a4', 'Papel A4 (resma)', 'papel a4', 'papel.{0,30}(a4|sulfite|offset)|resma', `${FORA_SERV}|fotografico|toalha|higienico|crepom|carbono|termico`, '48025610', 2.4],
  ['Escritório e papelaria', 'caneta', 'Caneta esferográfica', 'caneta esferografica', 'caneta (esferografica|bic|azul|preta)|esferografica', `${FORA_SERV}|marca texto|hidrografica|gel|permanente`, '96081000', 0.01],
  ['Escritório e papelaria', 'lapis', 'Lápis', 'lapis', '\\blapis\\b', `${FORA_SERV}|de cor|colorido|cera|olho|labios|sobrancelha`, '96091000', 0.006],
  ['Escritório e papelaria', 'envelope', 'Envelope', 'envelope', 'envelope', `${FORA_SERV}|plastico|bolha|seguranca`, '48171000', 0.005],
  ['Escritório e papelaria', 'fita_adesiva', 'Fita adesiva', 'fita adesiva', 'fita (adesiva|crepe|gomada|dupla face)|durex', FORA_SERV, '39191010', 0.1],
  ['Escritório e papelaria', 'cola', 'Cola / adesivo', 'cola branca', '\\bcola\\b.{0,20}(branca|bastao|escolar|instantanea|quente|silicone)|cola em bastao', FORA_SERV, '35061090', 0.1],
  ['Saúde e laboratório', 'cadeira_rodas', 'Cadeira de rodas', 'cadeira de rodas', 'cadeira de rodas', `${FORA_SERV}|banho|motorizada|eletrica|peca|pneu|roda`, '87131000', 15],
  ['Saúde e laboratório', 'gaze', 'Gaze / compressa', 'gaze', '\\bgaze\\b|compressa de gaze|compressa.{0,20}(esteril|algodao)', `${FORA_SERV}|cirurgic|laparo`, '30059090', 0.01],
  ['Proteção (EPI) e uniformes', 'bota_seg', 'Bota / botina de segurança', 'botina de seguranca', 'botina|bota (de )?(seguranca|couro|pvc|borracha)|calcado de seguranca', FORA_SERV, '64034000', 1],
  ['Proteção (EPI) e uniformes', 'oculos_epi', 'Óculos de proteção', 'oculos de protecao', 'oculos (de )?(protecao|seguranca)', FORA_SERV, '90049090', 0.05],
  ['Proteção (EPI) e uniformes', 'extintor', 'Extintor de incêndio', 'extintor', 'extintor', `${FORA_SERV}|recarga|suporte|placa|sinalizacao|teste`, '84241000', 6],
  ['Proteção (EPI) e uniformes', 'camiseta', 'Camiseta / uniforme de malha', 'camiseta', 'camiseta|camisa (polo|de malha|malha|manga)|uniforme (escolar )?de malha', FORA_SERV, '61091000', 0.2],
  ['Ferramentas e construção', 'jogo_ferramentas', 'Jogo / maleta de ferramentas', 'jogo de ferramentas', 'jogo de ferramentas|maleta de ferramentas|kit de ferramentas|conjunto de ferramentas', `${FORA_SERV}|eletrica|medica|odontolog|cirurg`, '82060000', 4],
  ['Ferramentas e construção', 'martelo', 'Martelo / marreta', 'martelo', 'martelo|marreta', `${FORA_SERV}|reflexo|borracha para|rompedor|demolidor|pneumatico`, '82052000', 0.6],
  ['Ferramentas e construção', 'trena', 'Trena', 'trena', '\\btrena\\b', `${FORA_SERV}|laser|digital a laser`, '90178010', 0.2],
  ['Ferramentas e construção', 'cadeado', 'Cadeado', 'cadeado', 'cadeado', FORA_SERV, '83011000', 0.2],
  ['Ferramentas e construção', 'caixa_dagua', 'Caixa d\'água / reservatório', 'caixa d agua', 'caixa d.?agua|reservatorio.{0,20}(polietileno|fibra|agua)|cisterna', `${FORA_SERV}|limpeza|lavagem|tampa|boia`, '39251000', 8],
  ['Ferramentas e construção', 'carrinho_mao', 'Carrinho de mão', 'carrinho de mao', 'carrinho de mao', FORA_SERV, '87168000', 12],
  ['Ferramentas e construção', 'bomba_agua', 'Bomba d\'água / eletrobomba', 'bomba d agua', '(eletro)?bomba.{0,25}(agua|submersa|submersivel|periferica|centrifuga)', `${FORA_SERV}|hospitalar|infusao|vacuo|combustivel|dosadora`, '84137010', 6],
  ['Ferramentas e construção', 'cortador_grama', 'Cortador de grama', 'cortador de grama', 'cortador de grama|aparador de grama|\\bgramado.{0,10}cortador', `${FORA_SERV}|lamina|fio|peca`, '84331100', 25],
  ['Ferramentas e construção', 'escada', 'Escada de alumínio', 'escada aluminio', 'escada.{0,25}(aluminio|multifuncional|extensiva|articulada)', FORA_SERV, '76169900', 6],
  ['Educação, esporte e lazer', 'jogo_tabuleiro', 'Jogos de tabuleiro / pedagógicos', 'jogo de tabuleiro', 'jogo (de )?(tabuleiro|dama|xadrez|domino|memoria|trilha)|xadrez', FORA_SERV, '95049090', 0.5],
  ['Educação, esporte e lazer', 'violao', 'Violão / instrumento de cordas', 'violao', 'violao|guitarra|cavaquinho|ukulele|viola caipira', `${FORA_SERV}|corda|palheta|capa|afinador`, '92029000', 1.5],
  ['Educação, esporte e lazer', 'tenda', 'Tenda / gazebo', 'tenda gazebo', 'tenda|gazebo|barraca', `${FORA_SERV}|oxigenio|campanha militar|hospital`, '63062200', 12],
  ['Cozinha e copa', 'panela', 'Panela / utensílio de inox', 'panela inox', 'panela|cacarola|caldeirao|frigideira|assadeira', `${FORA_SERV}|pressao industrial|eletrica`, '73239300', 1.2],
  ['Cozinha e copa', 'garrafa_termica', 'Garrafa térmica', 'garrafa termica', 'garrafa termica|garrafa isotermica|caixa termica|jarra termica', FORA_SERV, '96170010', 0.6],
  ['Veículos e peças', 'pneu', 'Pneu', 'pneu', '\\bpneu|pneumatic', `${FORA_SERV}|bicicleta|recapagem|remold|camara de ar|calibrador|balanceamento|alinhamento`, '40111000', 9],
  ['Cama, mesa e banho', 'cobertor', 'Cobertor / manta', 'cobertor', 'cobertor|manta de (fibra|microfibra)', `${FORA_SERV}|termica|eletric|hospitalar`, '63014000', 0.8],
  ['Cama, mesa e banho', 'toalha', 'Toalha de banho / rosto', 'toalha de banho', 'toalha (de )?(banho|rosto|felpuda)', `${FORA_SERV}|papel|descartavel|mesa`, '63026000', 0.3],
  ['Cama, mesa e banho', 'lencol', 'Lençol / jogo de cama', 'lencol', 'lencol|jogo de cama|fronha', `${FORA_SERV}|descartavel|hospitalar`, '63023100', 0.4],
  // sem NCM confiável no Comex Stat: entram só para achar quem vende; o preço China vem da sua cotação
  ['Saúde e laboratório', 'seringa', 'Seringa descartável', 'seringa descartavel', 'seringa', `${FORA_SERV}|insulina com|bomba|infusao`, '', 0.01],
  ['Saúde e laboratório', 'agulha', 'Agulha descartável', 'agulha descartavel', 'agulha', `${FORA_SERV}|costura|croche|tricô|trico|bordado`, '', 0.002],
  ['Saúde e laboratório', 'maca', 'Maca / cama de exame', 'maca', '\\bmaca\\b|\\bmacas\\b|cama de exame|divan', `${FORA_SERV}|ambulancia|resgate com`, '', 25],
  ['Ferramentas e construção', 'alicate', 'Alicate / chave / tesoura', 'alicate', 'alicate|chave de fenda|chave philips|chave inglesa|chave de boca|chave allen', `${FORA_SERV}|eletrica|cirurg|medic|odontolog`, '', 0.4],
  ['Ferramentas e construção', 'torneira', 'Torneira / registro', 'torneira', 'torneira|registro (de )?(gaveta|esfera|pressao)|valvula de (descarga|retencao)', `${FORA_SERV}|hospitalar`, '', 0.5],
  ['Cozinha e copa', 'talheres', 'Talheres / utensílios de mesa', 'talheres', 'talher|garfo|colher|faca de (mesa|cozinha)|jogo de facas|prato (de )?(vidro|porcelana|inox)', `${FORA_SERV}|descartavel|cirurg|pedreiro`, '', 0.1],
  ['Educação, esporte e lazer', 'esteira', 'Esteira / bicicleta ergométrica', 'esteira ergometrica', 'esteira (ergometrica|eletrica|de corrida)|bicicleta ergometrica|elíptico|eliptico', FORA_SERV, '', 60],
  // v81: mais produtos licitados
  ['Informática', 'pendrive', 'Pen drive / cartão de memória', 'pen drive', 'pen ?drive|cartao de memoria|memoria flash|micro ?sd', `${FORA_SERV}`, '85234920', 0.02],
  ['Informática', 'cabo_rede', 'Cabo de rede / patch cord', 'cabo de rede', 'cabo (de )?(rede|utp|ethernet)|patch cord|cabo cat ?[56]', `${FORA_SERV}|instalacao|passagem`, '85444200', 0.1],
  ['Informática', 'carregador', 'Carregador / fonte', 'carregador', 'carregador|fonte de alimentacao', `${FORA_SERV}|bateria de|veicular pesado`, '85044010', 0.3],
  ['Informática', 'scanner', 'Scanner', 'scanner', '\\bscanner\\b|digitalizador', `${FORA_SERV}`, '', 4],
  ['Informática', 'headset', 'Headset', 'headset', 'headset', `${FORA_SERV}`, '', 0.2],
  ['Informática', 'impressora_termica', 'Impressora térmica / de etiquetas', 'impressora termica', 'impressora (termica|de etiquetas|de cracha)', `${FORA_SERV}|ribbon|etiqueta para`, '84433299', 3],
  ['Eletrodomésticos e climatização', 'ventilador_teto', 'Ventilador de teto / parede', 'ventilador de teto', 'ventilador (de )?(teto|parede|coluna)|circulador de ar|exaustor', `${FORA_SERV}|industrial`, '84145110', 6],
  ['Eletrodomésticos e climatização', 'umidificador', 'Umidificador / purificador de ar', 'umidificador de ar', 'umidificador|purificador de ar|desumidificador', `${FORA_SERV}|hospitalar`, '85098090', 1.5],
  ['Eletrodomésticos e climatização', 'bebedouro_ind', 'Bebedouro industrial / purificador', 'bebedouro industrial', 'bebedouro (industrial|coluna|de pressao)|purificador de agua', `${FORA_SERV}|refil|filtro para`, '84186999', 18],
  ['Iluminação e elétrica', 'fio_cabo', 'Fio / cabo elétrico', 'cabo eletrico flexivel', '(fio|cabo) (eletrico|flexivel|de cobre|pp|paralelo)|cabo (1|2|4|6|10)(,\\d)? ?mm', `${FORA_SERV}|rede|utp|hdmi|usb|instalacao`, '85444900', 1],
  ['Iluminação e elétrica', 'fita_led', 'Fita LED / spot / plafon', 'fita led', 'fita led|plafon|painel (de )?led|spot (de )?led', `${FORA_SERV}`, '94054200', 0.5],
  ['Proteção (EPI) e uniformes', 'colete', 'Colete refletivo / de segurança', 'colete refletivo', 'colete (refletivo|de seguranca|alta visibilidade)', `${FORA_SERV}|balistico`, '62101000', 0.2],
  ['Proteção (EPI) e uniformes', 'mascara', 'Máscara / respirador', 'mascara descartavel', 'mascara|respirador|\\bpff2\\b|\\bn95\\b', `${FORA_SERV}|oxigenio|anestesia|solda`, '', 0.01],
  ['Proteção (EPI) e uniformes', 'cone', 'Cone / sinalização viária', 'cone de sinalizacao', 'cone (de )?(sinalizacao|transito|PVC)|fita zebrada|barreira plastica', `${FORA_SERV}`, '39269090', 1.5],
  ['Ferramentas e construção', 'mangueira', 'Mangueira', 'mangueira', 'mangueira', `${FORA_SERV}|incendio|hospitalar|oxigenio|hidraulica industrial`, '39173100', 1],
  ['Ferramentas e construção', 'rocadeira', 'Roçadeira / motosserra', 'rocadeira', 'rocadeira|motosserra|aparador de cerca viva|soprador', `${FORA_SERV}|lamina|fio de nylon|corrente`, '84678100', 8],
  ['Ferramentas e construção', 'furadeira', 'Furadeira / parafusadeira / esmerilhadeira', 'furadeira', 'furadeira|parafusadeira|esmerilhadeira|serra circular|serra marmore|lixadeira', `${FORA_SERV}|broca|disco|lamina`, '84672100', 2],
  ['Ferramentas e construção', 'lixeira', 'Lixeira / balde / contêiner', 'lixeira', 'lixeira|container de lixo|conteiner|balde|bombona', `${FORA_SERV}|hospitalar|infectante`, '39249000', 2],
  ['Ferramentas e construção', 'vassoura', 'Vassoura / rodo / mop', 'vassoura', 'vassoura|rodo|\\bmop\\b|pa de lixo|esfregao', `${FORA_SERV}`, '', 0.4],
  ['Cozinha e copa', 'copo_desc', 'Copo / prato descartável', 'copo descartavel', 'copo descartavel|prato descartavel|talher descartavel|saco de lixo', `${FORA_SERV}`, '', 0.002],
  ['Cozinha e copa', 'cafeteira', 'Cafeteira / liquidificador / batedeira', 'cafeteira', 'cafeteira|liquidificador|batedeira|sanduicheira|fritadeira|forno eletrico|chaleira|panela eletrica', `${FORA_SERV}|industrial`, '', 2],
  ['Mobiliário', 'armario_madeira', 'Armário / estante / arquivo', 'armario madeira', 'armario|estante|arquivo (de )?(aco|madeira)|gaveteiro|balcao|guarda.?roupa|roupeiro', `${FORA_SERV}|cozinha planejado|embutido|medico|hospitalar|aco inox`, '', 40],
  ['Mobiliário', 'mesa_dobravel', 'Mesa / cadeira dobrável', 'mesa dobravel', 'mesa dobravel|cadeira dobravel|banco (de )?(madeira|plastico)|cadeira plastica', `${FORA_SERV}`, '94032000', 7],
  ['Saúde e laboratório', 'estetoscopio', 'Estetoscópio / otoscópio', 'estetoscopio', 'estetoscopio|otoscopio|oftalmoscopio|martelo de reflexo', `${FORA_SERV}`, '', 0.2],
  ['Saúde e laboratório', 'glicosimetro', 'Glicosímetro / tiras', 'glicosimetro', 'glicosimetro|medidor de glicose', `${FORA_SERV}`, '90278099', 0.1],
  ['Saúde e laboratório', 'nebulizador', 'Nebulizador / inalador', 'nebulizador', 'nebulizador|inalador|aspirador cirurgico|aspirador de secrecao', `${FORA_SERV}`, '90189099', 1.5],
  ['Saúde e laboratório', 'muleta', 'Muleta / andador / bengala', 'muleta', 'muleta|andador|bengala|cadeira de banho', `${FORA_SERV}`, '', 3],
  ['Saúde e laboratório', 'atadura', 'Atadura / esparadrapo / curativo', 'atadura', 'atadura|esparadrapo|curativo|micropore|bandagem|luva cirurgica', `${FORA_SERV}`, '', 0.05],
  ['Educação, esporte e lazer', 'mochila', 'Mochila / bolsa escolar', 'mochila escolar', 'mochila|bolsa escolar|estojo', `${FORA_SERV}|notebook|termica|medica`, '42021210', 0.5],
  ['Educação, esporte e lazer', 'flauta', 'Instrumentos musicais (flauta, bateria…)', 'flauta doce', 'flauta|teclado musical|pandeiro|tambor|triangulo|xilofone|bateria musical|instrumento musical', `${FORA_SERV}`, '', 0.5],
  ['Educação, esporte e lazer', 'material_esportivo', 'Material esportivo (rede, colchonete, corda…)', 'material esportivo', 'rede de (volei|futebol|futsal)|corda de pular|colchonete|bambole|cone de treino|raquete|bomba de ar|apito|cronometro', `${FORA_SERV}`, '', 0.5],
  ['Cama, mesa e banho', 'travesseiro', 'Travesseiro / almofada', 'travesseiro', 'travesseiro|almofada', `${FORA_SERV}|assento|anatomic|hospitalar|posicion`, '94049000', 0.5],
];
for (const [setor, chave, nome, termo, re, fora, ncm, peso] of NOVOS) BASE.push({ chave, nome, setor, termo, re: new RegExp(re), fora: new RegExp(fora), ncm, peso });

/* ---------- Produtos que você cadastra (entram antes dos do catálogo base) ---------- */
db.exec('CREATE TABLE IF NOT EXISTS imp_proprios (chave TEXT PRIMARY KEY, nome TEXT NOT NULL, palavras TEXT NOT NULL, fora TEXT DEFAULT \'\', ncm TEXT DEFAULT \'\', peso REAL NOT NULL DEFAULT 1, criado TEXT NOT NULL DEFAULT (datetime(\'now\')))');
const FORA_PADRAO = 'servico|manutencao|instalacao|locacao|mao de obra|conserto|reparo';
const termos = (t) => [...new Set(String(t || '').split(/[,;\n]+/).map((x) => norm(x).trim()).filter((x) => x.length >= 3))];
const reDe = (lista) => new RegExp(lista.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|'));
function produtoProprio(r) {
  const palavras = termos(r.palavras), fora = termos(r.fora);
  return { chave: r.chave, nome: r.nome, termo: palavras[0] || norm(r.nome), re: reDe(palavras.length ? palavras : [norm(r.nome)]),
    fora: new RegExp([...fora.map((x) => reDe([x]).source), FORA_PADRAO].join('|')), ncm: r.ncm || '', peso: r.peso > 0 ? r.peso : 1, proprio: true, palavras: r.palavras, foraTexto: r.fora || '' };
}
export const PRODUTOS = [];
const PROD = {};
function montarCatalogo() {
  PRODUTOS.length = 0;
  PRODUTOS.push(...db.prepare('SELECT * FROM imp_proprios ORDER BY criado').all().map(produtoProprio), ...BASE);
  for (const k of Object.keys(PROD)) delete PROD[k];
  for (const p of PRODUTOS) PROD[p.chave] = p;
}
montarCatalogo();

const lista = (t) => [...new Set(String(t || '').split(/[,;\n]+/).map((x) => x.trim().replace(/\s+/g, ' ')).filter((x) => x.length >= 3))].join(', ').slice(0, 500); // como você escreveu
const slug = (t) => norm(t).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
/** Cria ou altera um produto seu: nome, palavras que aparecem na descrição do item da licitação, palavras que excluem, NCM e peso */
export function salvarProprio(d = {}) {
  const nome = String(d.nome || '').trim().slice(0, 80);
  if (nome.length < 3) throw new Error('Dê um nome ao produto.');
  const palavras = termos(d.palavras || nome);
  if (!palavras.length) throw new Error('Coloque pelo menos uma palavra (3 letras ou mais) que aparece na descrição do item.');
  const ncm = String(d.ncm || '').replace(/\D/g, '');
  if (ncm && ncm.length !== 8) throw new Error('O NCM tem 8 números (ex.: 8712.00.10).');
  const peso = Number(String(d.peso ?? '').replace(',', '.'));
  if (ncm && !(peso > 0)) throw new Error('Informe o peso típico de uma unidade (kg) para calcular o preço pela média do NCM.');
  let chave = d.chave && db.prepare('SELECT 1 FROM imp_proprios WHERE chave = ?').get(d.chave) ? d.chave : null;
  if (!chave) { const base = `p_${slug(nome)}`; chave = base; for (let i = 2; PROD[chave]; i++) chave = `${base}_${i}`; }
  db.prepare(`INSERT INTO imp_proprios (chave, nome, palavras, fora, ncm, peso) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(chave) DO UPDATE SET nome = excluded.nome, palavras = excluded.palavras, fora = excluded.fora, ncm = excluded.ncm, peso = excluded.peso`)
    .run(chave, nome, lista(d.palavras || nome), lista(d.fora), ncm, peso > 0 ? peso : 1);
  montarCatalogo(); cacheSug = null;
  return { ok: true, chave };
}

/* ---------- Sugestões: o que o governo mais compra (histórico de preços local) e ainda não está no catálogo ---------- */
const STOP = new Set('de da do das dos para com sem tipo em e a o as os p c ou por no na nos nas ao tamanho cor marca modelo uso aplicacao caracteristicas adicionais referencia ref minimo maximo aprox medindo medida medidas novo nova primeira linha qualidade similar equivalente cada contendo unidade unid und'.split(' '));
const GENERICOS = new Set('kit conjunto jogo aparelho material equipamento maquina sistema placa cabo peca pecas modulo suporte bomba cadeira mesa armario carrinho painel sensor fita filtro bateria tinta papel saco oleo tubo lampada cartucho caneta pasta capa refil disco chave fonte carregador adaptador bolsa mochila escova caixa kit quadro'.split(' '));
const NAO_PRODUTO = /^(contratacao|prestacao|execucao|servico|manutencao|locacao|aluguel|fornecimento de (refeic|alimenta|lanche|marmit)|aquisicao de (genero|refeic)|obra|reforma|construcao|pesquisa|exame|dosagem|consulta|transporte|frete|curso|treinamento|assinatura|licenca|seguro|publicacao|impressao|confeccao|coleta|limpeza|vigilancia|dedetiza|registro|elaboracao|realizacao|organizacao|instalacao|recarga|reparo|conserto|taxa|tarifa|diaria|hospedagem|passagem|bonus|lavacao|lavagem|cessao|solucao|credito|vale |cartao|direito|software|programa|plano|link|internet|telefonia|acesso|livro|revista|jornal|apostila|assessoria|consultoria|projeto|laudo|analise|ensaio|certificado|inscricao|mensalidade)/;
const NAO_IMPORTA = /\b\d+ ?(mg|mcg|ui)\b|comprimido|capsula|ampola|injetavel|xarope|pomada|vacina|\bsoro\b|reagente|anticorpo|^(arroz|feijao|carne|frango|leite|acucar|cafe|oleo de soja|farinha|macarrao|biscoito|bolacha|morango|banana|maca|laranja|tomate|batata|cebola|alho|ovos?|queijo|presunto|pao|suco|refrigerante|agua mineral|iogurte|manteiga|margarina|sal|tempero|fruta|verdura|legume|peixe|polpa|hortifruti|alface|cenoura|abobora|mamao|melancia|uva|limao|repolho|couve|achocolatado|chocolate|bebida|mel|fuba|aveia|milho|ervilha|sardinha|salsicha|linguica|mortadela|cha |gelatina|doce|bolo|salgado|lanche|refeicao|marmitex|cesta basica)|gasolina|diesel|etanol|combustivel|\bglp\b|botijao|^(cimento|areia|brita|pedra|tijolo|bloco de concreto|concreto|asfalto|cal |argamassa|terra|aterro|madeira|telha|piso|revestimento|massa corrida)/;
const UNID_SERVICO = /^(sv|serv|servico|mes|meses|hora|horas|h|diaria|diarias|km|r|vb|verba|global|gl|m2|m3|ano|anual|mensal|evento|sessao)$/;

/** Nome do produto pelo começo da descrição: 1ª palavra (ou 2, se a 1ª for genérica: "cadeira giratória", "kit ferramentas") */
export function chaveSugestao(descricao) {
  const orig = String(descricao || '').replace(/^\W*(lote|item)\s*[\w.]*\s*[-:–]?\s*/i, '').split(/[:;,(–\-\/]| - /)[0];
  const ws = (orig.match(/\p{L}+/gu) || []).map((w) => ({ o: w, n: norm(w) })).filter((w) => w.n.length >= 3 && !STOP.has(w.n));
  if (!ws.length || (ws[0].n.length < 4 && !GENERICOS.has(ws[0].n))) return null;
  const pega = GENERICOS.has(ws[0].n) && ws[1] ? ws.slice(0, 2) : ws.slice(0, 1);
  return { chave: pega.map((w) => w.n).join(' '), nome: pega.map((w) => w.o.toLowerCase()).join(' ').replace(/^\p{L}/u, (c) => c.toUpperCase()) };
}

let cacheSug = null;
export function sugestoes({ forcar = false } = {}) {
  if (!forcar && cacheSug && Date.now() - cacheSug.em < 3600_000) return filtrarIgnoradas(cacheSug);
  const g = new Map(); let itens = 0, desde = null;
  for (const r of db.prepare("SELECT descricao, unidade, quantidade, valor_homologado, valor_total, fornecedor_doc, data FROM precos WHERE valor_homologado > 0 AND fornecedor_doc <> '' AND data >= date('now', '-12 months')").iterate()) {
    itens++; if (!desde || r.data < desde) desde = r.data;
    const d = norm(r.descricao), u = norm(String(r.unidade || '').split(/\s/)[0]).replace(/[^a-z0-9]/g, '');
    if (NAO_PRODUTO.test(d) || NAO_IMPORTA.test(d) || UNID_SERVICO.test(u) || produtoDe(r.descricao)) continue;
    const k = chaveSugestao(r.descricao); if (!k || PRODUTOS.some((p) => p.re.test(k.chave))) continue; // já está no catálogo
    const x = g.get(k.chave) || { chave: k.chave, nomes: new Map(), vendas: 0, empresas: new Set(), faturamento: 0, precos: [], unidades: new Map(), exemplos: [] };
    x.nomes.set(k.nome, (x.nomes.get(k.nome) || 0) + 1);
    x.vendas++; x.empresas.add(r.fornecedor_doc); x.faturamento += r.valor_total || r.valor_homologado * (r.quantidade || 1);
    x.precos.push(r.valor_homologado); const un = String(r.unidade || '').trim().toUpperCase().slice(0, 20); x.unidades.set(un, (x.unidades.get(un) || 0) + 1);
    if (x.exemplos.length < 3) x.exemplos.push(String(r.descricao).slice(0, 140));
    g.set(k.chave, x);
  }
  const lista = [...g.values()].filter((x) => x.vendas >= 3 && x.empresas.size >= 2).map((x) => {
    const pr = x.precos.sort((a, b) => a - b);
    return { chave: x.chave, nome: [...x.nomes].sort((a, b) => b[1] - a[1])[0][0], vendas: x.vendas, empresas: x.empresas.size, faturamento: arred(x.faturamento),
      precoMediano: arred(pr[Math.floor(pr.length / 2)]), unidade: [...x.unidades].sort((a, b) => b[1] - a[1])[0][0], exemplos: x.exemplos };
  }).sort((a, b) => b.faturamento - a.faturamento).slice(0, 80);
  cacheSug = { sugestoes: lista, itens, desde, em: Date.now() };
  return filtrarIgnoradas(cacheSug);
}
const ignoradas = () => new Set(JSON.parse(getConfig('imp_sug_ignoradas') || '[]'));
function filtrarIgnoradas(c) { const ig = ignoradas(); return { ...c, sugestoes: c.sugestoes.filter((x) => !ig.has(x.chave)).slice(0, 50), ignoradas: ig.size }; }
export function ignorarSugestao(chave, ignorar = true) {
  const ig = ignoradas(); if (ignorar) ig.add(String(chave).slice(0, 60)); else ig.delete(chave);
  setConfig('imp_sug_ignoradas', JSON.stringify([...ig].slice(-1000)));
  return { ok: true };
}

/** Procura NCM pelo nome no Comex Stat (tabela pública) */
export async function buscarNcm(q) {
  q = String(q || '').trim(); if (q.length < 3) return [];
  const r = await fetch(`https://api-comexstat.mdic.gov.br/tables/ncm?${new URLSearchParams({ language: 'pt', search: q, perPage: '20' })}`, { signal: AbortSignal.timeout(30_000), headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Comex Stat respondeu HTTP ${r.status}`);
  return ((await r.json())?.data?.list || []).slice(0, 20).map((x) => ({ ncm: String(x.coNcm), descricao: x.noNCM, unidade: x.unit || '' }));
}

/** Preço médio pago à China nesse NCM e, quando ele é contado em unidades, o peso médio de uma unidade */
export async function infoNcm(ncm) {
  ncm = String(ncm || '').replace(/\D/g, '');
  if (ncm.length !== 8) throw new Error('NCM inválido');
  await atualizarNcm([ncm]);
  const n = db.prepare('SELECT * FROM imp_ncm WHERE ncm = ?').get(ncm);
  if (!n || !(n.kg > 0)) return { ncm, semDados: true };
  const cambio = (await dolar()).valor;
  const unidades = n.qtd > 0 && Math.abs(n.qtd - n.kg) / n.kg > 0.01; // quantidade estatística em unidades (não em kg)
  const peso = unidades ? n.kg / n.qtd : null;
  return { ncm, descricao: n.descricao, usdKg: arred(n.fob / n.kg), pesoSugerido: peso ? Math.round(peso * 1000) / 1000 : null,
    fobUnidade: peso ? arred(n.fob / n.qtd) : null, custoBrasil: peso ? arred((n.fob / n.qtd) * cambio * MULTIPLICADOR) : null, periodo: n.periodo };
}

/**
 * Comparador automático: para QUALQUER produto digitado, acha o que o governo pagou (histórico local de preços homologados),
 * procura sozinho os NCMs prováveis no Comex Stat e calcula o custo importando (FOB × 2) e a margem de cada um.
 * `fob` (US$ por unidade, ex.: cotação do Alibaba) e `peso` (kg) sobrescrevem a média do NCM.
 */
export async function comparar({ q = '', fob = null, peso = null } = {}) {
  q = String(q || '').trim().slice(0, 80);
  const termosQ = norm(q).split(/\s+/).filter((t) => t.length >= 2);
  if (!termosQ.length) throw new Error('Digite o produto (ex.: cadeira de escritório).');
  const linhas = [];
  for (const r of db.prepare("SELECT descricao, unidade, quantidade, valor_homologado, valor_total, fornecedor_doc, orgao, uf, data, link FROM precos WHERE valor_homologado > 0 AND fornecedor_doc <> '' AND data >= date('now', '-12 months')").iterate()) {
    const d = norm(r.descricao);
    if (!termosQ.every((t) => d.includes(t))) continue;
    const u = norm(String(r.unidade || '').split(/\s/)[0]).replace(/[^a-z0-9]/g, '');
    if (UNID_SERVICO.test(u) || NAO_PRODUTO.test(d)) continue;
    linhas.push({ ...r, un: String(r.unidade || '').trim().toUpperCase().slice(0, 20) });
  }
  let gov = null;
  if (linhas.length) {
    const cont = new Map(); for (const l of linhas) cont.set(l.un, (cont.get(l.un) || 0) + 1);
    const un = [...cont].sort((a, b) => b[1] - a[1])[0][0];
    const L = linhas.filter((l) => l.un === un).sort((a, b) => a.valor_homologado - b.valor_homologado);
    const aparado = L.length >= 10 ? L.slice(Math.floor(L.length * 0.1), Math.ceil(L.length * 0.9)) : L; // tira os extremos (erros de digitação, kits)
    const med = (a) => a[Math.floor(a.length / 2)].valor_homologado;
    const q_ = aparado.reduce((t, l) => t + (l.quantidade || 1), 0) || 1;
    gov = { unidade: un, vendas: L.length, empresas: new Set(L.map((l) => l.fornecedor_doc)).size,
      faturamento: arred(L.reduce((t, l) => t + (l.valor_total || l.valor_homologado * (l.quantidade || 1)), 0)),
      mediano: arred(med(aparado)), medio: arred(aparado.reduce((t, l) => t + l.valor_homologado * (l.quantidade || 1), 0) / q_),
      minimo: arred(aparado[0].valor_homologado), maximo: arred(aparado[aparado.length - 1].valor_homologado),
      recentes: [...L].sort((a, b) => String(b.data).localeCompare(String(a.data))).slice(0, 6).map((l) => ({ descricao: String(l.descricao).slice(0, 110), preco: arred(l.valor_homologado), orgao: l.orgao, uf: l.uf, data: l.data, link: l.link })) };
  }
  const cambio = (await dolar()).valor;
  const base = gov ? gov.mediano : null;
  const conta = (custo) => (custo && base ? { custoBrasil: arred(custo), margemUnit: arred(base - custo), margemPct: Math.round((1 - custo / base) * 100) } : { custoBrasil: custo ? arred(custo) : null, margemUnit: null, margemPct: null });
  const fobN = Number(String(fob ?? '').replace(',', '.')) > 0 ? Number(String(fob).replace(',', '.')) : null;
  const pesoN = Number(String(peso ?? '').replace(',', '.')) > 0 ? Number(String(peso).replace(',', '.')) : null;
  let ncms = [], aviso = '';
  try {
    const nq = norm(q), cur = PRODUTOS.filter((p) => p.ncm && p.re.test(nq)).slice(0, 2).map((p) => ({ ncm: p.ncm, descricao: `${p.nome} (do seu catálogo)`, peso: p.peso, cat: true }));
    const cands = [...cur, ...(await buscarNcm(q)).filter((c) => !cur.some((x) => x.ncm === c.ncm))].slice(0, 6);
    if (cands.length) await atualizarNcm(cands.map((c) => c.ncm));
    ncms = cands.map((c) => {
      const n = db.prepare('SELECT * FROM imp_ncm WHERE ncm = ?').get(c.ncm);
      if (!n || !(n.kg > 0)) return { ncm: c.ncm, descricao: c.descricao, semDados: true };
      const usdKg = n.fob / n.kg, porUn = n.qtd > 0 && Math.abs(n.qtd - n.kg) / n.kg > 0.01;
      const pesoUn = pesoN || c.peso || (porUn ? n.kg / n.qtd : null); // peso do catálogo vale mais que a média do NCM
      const fobUn = fobN || (pesoUn ? usdKg * pesoUn : null);
      return { ncm: c.ncm, descricao: c.descricao, usdKg: arred(usdKg), pesoUnidade: pesoUn && Math.round(pesoUn * 1000) / 1000, fobUnidade: fobUn && arred(fobUn), fonte: fobN ? 'cotacao' : 'comex',
        ...conta(fobUn ? fobUn * cambio * MULTIPLICADOR : null) };
    });
  } catch (e) { aviso = `Não consegui consultar o Comex Stat agora (${e.message}).`; }
  // melhor palpite: primeiro NCM com custo plausível (entre 8% e 100% do preço do governo)
  const plaus = (x) => x.custoBrasil && (!base || (x.custoBrasil >= base * 0.08 && x.custoBrasil <= base * 1.5));
  const melhor = ncms.find(plaus) || null;
  if (!ncms.length && !aviso) aviso = 'Não achei NCM com esse nome. Tente o nome mais simples (ex.: cadeira, notebook) ou informe a sua cotação FOB.';
  return { q, cambio, multiplicador: MULTIPLICADOR, gov, ncms, melhor: melhor?.ncm || null, aviso, alibaba: `https://www.alibaba.com/trade/search?SearchText=${encodeURIComponent(q)}`, fobInformado: fobN };
}

const SERVICO = /^(servico|manutencao|remanejamento|instalacao|locacao|aluguel|conserto|reparo|substituicao|mao de obra|recarga|montagem|retirada|contratacao)/;
/** Qual produto do catálogo é este item (pela descrição)? */
export function produtoDe(descricao) {
  const d = norm(descricao);
  const inicio = d.replace(/^\W*(lote|item)\s*[\w.]*\s*[-:–]?\s*/, '').slice(0, 90); // o produto vem no começo; "compatível com notebook" no fim não conta
  if (SERVICO.test(inicio) || /manutencao (preventiva|corretiva)|prestacao de servico/.test(d)) return null; // serviço, não produto
  for (const p of PRODUTOS) {
    const m = inicio.match(p.re); // o nome do produto vem logo no começo
    if (m && m.index <= 30 && !(p.fora && p.fora.test(d)) && !(p.foraAntes && p.foraAntes.test(inicio.slice(0, m.index)))) return p.chave;
  }
  return null;
}

/** Peso de uma unidade vendida (caixa de luvas pesa diferente de uma luva) */
export function pesoDe(p, unidade = '') {
  const u = norm(unidade).replace(/[^a-z]/g, '');
  const tipo = /^(cx|caixa|caixas)/.test(u) ? 'caixa' : /^(pct|pc?te|pacote|pac)$/.test(u) ? 'pacote' : /^(par|pares|pr)$/.test(u) ? 'par' : '';
  return (tipo && p.porUnidade?.[tipo]) || p.peso;
}

/* ---------- Câmbio (PTAX) ---------- */
export async function dolar() {
  const c = JSON.parse(getConfig('imp_dolar') || 'null');
  if (c && Date.now() - c.em < 12 * 3600_000) return c;
  try {
    const r = await fetch('https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados/ultimos/1?formato=json', { signal: AbortSignal.timeout(20_000) });
    const [x] = await r.json();
    const v = Number(String(x.valor).replace(',', '.'));
    if (v > 1) { const n = { valor: v, data: x.data, em: Date.now() }; setConfig('imp_dolar', JSON.stringify(n)); return n; }
  } catch { /* usa o último */ }
  return c || { valor: 5.5, data: '', em: 0, padrao: true };
}

/* ---------- Comex Stat: US$/kg pago à China por NCM ---------- */
function periodo12() {
  // últimos 12 meses até o mês passado (o Comex Stat publica o mês anterior no começo do mês)
  const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1);
  const ate = d.toISOString().slice(0, 7); d.setUTCMonth(d.getUTCMonth() - 11);
  return { de: d.toISOString().slice(0, 7), ate };
}

async function comex(ncms, ano) {
  const r = await fetch('https://api-comexstat.mdic.gov.br/general', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, signal: AbortSignal.timeout(90_000),
    body: JSON.stringify({ flow: 'import', monthDetail: true, period: { from: `${ano}-01`, to: `${ano}-12` }, filters: [{ filter: 'country', values: [160] }, { filter: 'ncm', values: ncms }],
      details: ['ncm'], metrics: ['metricFOB', 'metricStatistic', 'metricKG'] }),
  });
  if (!r.ok) throw new Error(`Comex Stat respondeu HTTP ${r.status}`);
  return (await r.json())?.data?.list || [];
}

/** Busca no Comex Stat (mês a mês, somando os últimos 12 meses com dados) o que o Brasil pagou à China por NCM */
export async function atualizarNcm(ncms, { forcar = false } = {}) {
  const per = periodo12(), chave = `${per.de}/${per.ate}`;
  const faltam = [...new Set(ncms)].filter((n) => forcar || db.prepare('SELECT periodo FROM imp_ncm WHERE ncm = ?').get(n)?.periodo !== chave);
  if (!faltam.length) return 0;
  const anos = [...new Set([per.de.slice(0, 4), per.ate.slice(0, 4)])];
  const linhas = (await Promise.all(anos.map((a) => comex(faltam, a)))).flat();
  // até 13 meses voltando do último mês publicado: 12 meses de dados
  const soma = new Map();
  for (const x of linhas) {
    const mes = `${x.year}-${String(x.monthNumber).padStart(2, '0')}`;
    if (mes < per.de || mes > per.ate) continue;
    const a = soma.get(String(x.coNcm)) || { d: x.ncm || '', f: 0, k: 0, q: 0 };
    a.f += Number(x.metricFOB) || 0; a.k += Number(x.metricKG) || 0; a.q += Number(x.metricStatistic) || 0;
    soma.set(String(x.coNcm), a);
  }
  const up = db.prepare('INSERT OR REPLACE INTO imp_ncm (ncm, descricao, fob, kg, qtd, periodo, atualizado) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const [n, a] of soma) up.run(n, a.d, a.f, a.k, a.q, chave, new Date().toISOString());
  return soma.size;
}

const cfgProduto = (k) => db.prepare('SELECT * FROM imp_produtos WHERE chave = ?').get(k) || {};

/** Preço China (FOB, US$ e R$) e custo no Brasil (×2) de UMA unidade do produto */
export function precoChina(chave, unidade, cambio) {
  const p = PROD[chave]; if (!p) return null;
  const c = cfgProduto(chave), n = db.prepare('SELECT * FROM imp_ncm WHERE ncm = ?').get(p.ncm);
  const peso = pesoDe(p, unidade);
  const usdKg = n && n.kg > 0 ? n.fob / n.kg : null;
  const fobUsd = c.fob_usd > 0 && !p.porUnidade ? c.fob_usd : c.fob_usd > 0 ? c.fob_usd * (peso / p.peso) : usdKg ? usdKg * peso : null;
  if (!fobUsd) return { fonte: 'sem', fornecedor: c.fornecedor || '' };
  const fobBrl = fobUsd * cambio;
  return { fonte: c.fob_usd > 0 ? 'cotacao' : 'comex', fobUsd: arred(fobUsd), fobBrl: arred(fobBrl), custoBrasil: arred(fobBrl * MULTIPLICADOR), usdKg: usdKg && arred(usdKg), peso, fornecedor: c.fornecedor || '', periodo: n?.periodo || '' };
}
const arred = (v) => Math.round(v * 100) / 100;

/* ---------- Catálogo (tela "Produtos e fornecedores") ---------- */
export async function catalogo() {
  try { await atualizarNcm(PRODUTOS.map((p) => p.ncm).filter(Boolean)); } catch (e) { console.error('[importacao] comex:', e.message); }
  const cambio = await dolar();
  const vendas = Object.fromEntries(db.prepare("SELECT produto, COUNT(*) n, COUNT(DISTINCT cnpj) e, SUM(valor_total) t FROM imp_vendas WHERE data >= date('now', '-12 months') GROUP BY produto").all().map((r) => [r.produto, r]));
  return { cambio, multiplicador: MULTIPLICADOR, produtos: PRODUTOS.map((p) => {
    const c = cfgProduto(p.chave), n = db.prepare('SELECT descricao, periodo FROM imp_ncm WHERE ncm = ?').get(p.ncm) || {};
    return { chave: p.chave, nome: p.nome, setor: p.setor || (p.proprio ? 'Meus produtos' : 'Outros'), ncm: p.ncm, ncmDescricao: n.descricao || '', peso: p.peso, proprio: !!p.proprio, palavras: p.palavras || '', foraTexto: p.foraTexto || '', ativo: c.ativo !== 0, excluido: !!c.excluido, fornecedor: c.fornecedor || '', fobCotado: c.fob_usd || null,
      preco: precoChina(p.chave, '', cambio.valor), vendas: vendas[p.chave]?.n || 0, empresas: vendas[p.chave]?.e || 0, faturamento: vendas[p.chave]?.t || 0, ...vendidoMedio(p, precoChina(p.chave, '', cambio.valor)) };
  }) };
}

/**
 * Preço médio que o governo pagou por UMA unidade do produto (média ponderada pela quantidade; caixa/par são
 * convertidos para a unidade padrão pelo peso) e a margem que sobraria importando (custo = FOB × 2).
 */
export function vendidoMedio(p, pc) {
  let soma = 0, qtd = 0;
  for (const v of db.prepare("SELECT unidade, quantidade, valor_unit FROM imp_vendas WHERE produto = ? AND data >= date('now', '-12 months')").all(p.chave)) {
    const fator = p.peso / pesoDe(p, v.unidade); // ex.: caixa com 100 luvas → preço de 1 luva
    soma += v.valor_unit * v.quantidade; qtd += v.quantidade / fator;
  }
  if (!qtd) return { vendidoMedio: null, margemUnit: null, margemPct: null, conferir: false };
  const medio = arred(soma / qtd), custo = pc?.custoBrasil;
  return { vendidoMedio: medio, margemUnit: custo ? arred(medio - custo) : null, margemPct: custo ? Math.round((1 - custo / medio) * 100) : null,
    conferir: !!(custo && pc.fonte === 'comex' && custo < medio * 0.08) }; // diferença grande demais: kit/modelo diferente da média do NCM
}

export function salvarProduto(chave, d = {}) {
  if (!PROD[chave]) throw Object.assign(new Error('Produto desconhecido'), { status: 404 });
  const atual = cfgProduto(chave);
  const fob = d.fobCotado === undefined ? atual.fob_usd ?? null : (Number(String(d.fobCotado ?? '').replace(',', '.')) > 0 ? Number(String(d.fobCotado).replace(',', '.')) : null);
  db.prepare('INSERT OR REPLACE INTO imp_produtos (chave, fornecedor, fob_usd, ativo, excluido, atualizado) VALUES (?, ?, ?, ?, ?, ?)')
    .run(chave, d.fornecedor === undefined ? atual.fornecedor || '' : String(d.fornecedor || '').trim().slice(0, 300), fob, d.ativo === undefined ? (atual.ativo ?? 1) : (d.ativo ? 1 : 0),
      d.excluido === undefined ? (atual.excluido || 0) : (d.excluido ? 1 : 0), new Date().toISOString());
  return { ok: true };
}

/* ---------- Busca das vendas no PNCP ---------- */
export const job = { rodando: false, etapa: '', produto: '', licitacoes: 0, itens: 0, vendas: 0, erro: null, inicio: null, fim: null };

const insVenda = db.prepare(`INSERT OR IGNORE INTO imp_vendas (produto, licitacao_id, numero, cnpj, fornecedor, porte, descricao, unidade, quantidade, valor_unit, valor_total, orgao, uf, municipio, data, link)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

function guardar(chave, reg) {
  const cnpj = String(reg.fornecedorDoc || '').replace(/\D/g, '');
  if (cnpj.length !== 14 || !(reg.valorHomologado > 0) || !(reg.quantidade > 0)) return 0;
  return Number(insVenda.run(chave, reg.lid, reg.numero, cnpj, reg.fornecedor || '', reg.porte || '', String(reg.descricao || '').slice(0, 3000), reg.unidadeOriginal || '',
    reg.quantidade, reg.valorHomologado, reg.valorTotal || reg.valorHomologado * reg.quantidade, reg.orgao || '', reg.uf || '', reg.municipio || '', reg.data || '', reg.linkPncp || '').changes);
}

/** Aproveita o histórico local de preços (já baixado pelo sistema) — não gasta chamada ao PNCP */
export function daBaseLocal() {
  let n = 0;
  for (const r of db.prepare("SELECT * FROM precos WHERE fornecedor_doc <> '' AND valor_homologado > 0").iterate()) {
    const k = produtoDe(r.descricao); if (!k || cfgProduto(k).excluido) continue;
    n += guardar(k, { lid: r.licitacao_id, numero: r.numero, fornecedorDoc: r.fornecedor_doc, fornecedor: r.fornecedor, porte: r.porte, descricao: r.descricao, unidadeOriginal: r.unidade,
      quantidade: r.quantidade, valorHomologado: r.valor_homologado, valorTotal: r.valor_total, orgao: r.orgao, uf: r.uf, municipio: r.municipio, data: r.data, linkPncp: r.link });
  }
  return n;
}

async function pool(lista, limite, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: limite }, async () => { while (i < lista.length) { const k = i++; await fn(lista[k]).catch(() => {}); } }));
}

/** Para cada produto ativo: licitações encerradas no PNCP → itens do produto → vencedor e preço */
export async function procurar({ produtos = null, porProduto = 40, uf = '' } = {}) {
  if (job.rodando) return job;
  Object.assign(job, { rodando: true, etapa: 'Começando…', licitacoes: 0, itens: 0, vendas: 0, erro: null, inicio: new Date().toISOString(), fim: null });
  try {
    job.vendas += daBaseLocal();
    const ativos = PRODUTOS.filter((p) => (!produtos || produtos.includes(p.chave)) && cfgProduto(p.chave).ativo !== 0 && !cfgProduto(p.chave).excluido);
    const lida = db.prepare('SELECT 1 FROM imp_lidas WHERE licitacao_id = ? AND produto = ?');
    const marcar = db.prepare('INSERT OR IGNORE INTO imp_lidas (licitacao_id, produto) VALUES (?, ?)');
    for (const p of ativos) {
      job.produto = p.nome; job.etapa = `Procurando vendas de ${p.nome}…`;
      const cand = [];
      for (let pagina = 1; cand.length < porProduto && pagina <= 4; pagina++) {
        const r = await buscar({ q: p.termo, uf, status: 'encerradas', ordenacao: '-data', pagina, tamPagina: 50 }, { ttlMs: 6 * 3600_000 }).catch(() => null);
        if (!r) break;
        for (const l of r.items) if (l.temResultado !== false && !lida.get(l.id, p.chave) && cand.length < porProduto) cand.push(l);
        if (r.items.length < 50) break;
      }
      await pool(cand, 4, async (l) => {
        const lista = await itensPncp(l.orgaoCnpj, l.ano, l.sequencial, { ttlMs: 6 * 3600_000, retries: 2 });
        const alvos = (lista || []).filter((it) => it.temResultado && produtoDe(it.descricao) === p.chave).slice(0, 15);
        for (const it of alvos) {
          job.itens++;
          const res = await resultadosItem(l.orgaoCnpj, l.ano, l.sequencial, it.numeroItem, { ttlMs: 24 * 3600_000 }).catch(() => null);
          for (const r of res || []) if (!r.motivoCancelamento && r.valorUnitarioHomologado) job.vendas += guardar(p.chave, registroDeResultado(l.id, l, it, r));
        }
        marcar.run(l.id, p.chave); job.licitacoes++;
      });
    }
    job.etapa = 'Pronto';
  } catch (e) { job.erro = e.message; job.etapa = 'Erro'; } finally { job.rodando = false; job.fim = new Date().toISOString(); }
  return job;
}

/* ---------- Empresas: quanto deixam na mesa ---------- */
const PARECE_IMPORTADORA = /import|export|trading|comex|internacional|international|global/i;
const ATIVIDADE_IMPORTADORA = /importa|exporta|com[ée]rcio atacadista de mercadorias em geral|com[ée]rcio exterior|trading/i;
/**
 * A lista oficial de importadoras por CNPJ não é mais pública (o MDIC tirou do ar). Sinais que temos:
 *  - nome (razão social / fantasia) com import, export, trading, comex…            → provável
 *  - atividade principal na Receita de importação/exportação ou atacado geral       → provável
 *  - vende perto do custo importado (margem média < 15%): já importa ou compra de quem importa → possível
 *  - atividade "Fabricação de…": fabrica no Brasil (informação, não esconde)
 */
export function sinaisImportacao(nome, contato, prods = []) {
  const motivos = []; let nivel = null;
  const nomes = [nome, contato?.razao, contato?.fantasia].filter(Boolean).join(' ');
  if (PARECE_IMPORTADORA.test(nomes)) { motivos.push('o nome indica importação/comércio exterior'); nivel = 'provavel'; }
  if (contato?.atividade && ATIVIDADE_IMPORTADORA.test(contato.atividade)) { motivos.push(`atividade na Receita: ${contato.atividade}`); nivel = 'provavel'; }
  const ok = prods.filter((p) => p.custoMedio && !p.conferir && p.china?.fonte === 'comex');
  const fat = ok.reduce((t, p) => t + p.faturamento, 0), custo = ok.reduce((t, p) => t + p.custoMedio * p.quantidade, 0);
  if (fat && (1 - custo / fat) < 0.15) { motivos.push('vende quase pelo custo de importar (margem < 15%): provavelmente já importa ou compra de importador'); nivel ||= 'possivel'; }
  const fabricante = /^fabrica[çc][ãa]o/i.test(contato?.atividade || '');
  return { nivel, motivos, fabricante, verificado: !!contato?.atividade };
}

/** Linhas de produto de uma empresa (agrupa as vendas por produto) */
function produtosDaEmpresa(vendas, cambio) {
  const g = new Map();
  for (const v of vendas) {
    const x = g.get(v.produto) || { chave: v.produto, nome: PROD[v.produto]?.nome || v.produto, itens: 0, quantidade: 0, faturamento: 0, orgaos: new Set(), unidade: v.unidade, exemplos: [], naMesa: 0, custoTotal: 0 };
    const pc = precoChina(v.produto, v.unidade, cambio);
    x.itens++; x.quantidade += v.quantidade; x.faturamento += v.valor_total; x.orgaos.add(v.orgao);
    if (pc?.custoBrasil) { x.custoTotal += pc.custoBrasil * v.quantidade; x.naMesa += Math.max(0, (v.valor_unit - pc.custoBrasil) * v.quantidade); }
    if (x.exemplos.length < 4) x.exemplos.push({ descricao: v.descricao, quantidade: v.quantidade, unidade: v.unidade, valorUnit: v.valor_unit, orgao: v.orgao, uf: v.uf, municipio: v.municipio, data: v.data, link: v.link, custoBrasil: pc?.custoBrasil || null });
    g.set(v.produto, x);
  }
  return [...g.values()].map((x) => {
    const pc = precoChina(x.chave, x.unidade, cambio);
    const precoMedio = x.faturamento / x.quantidade;
    // custo importado muito abaixo do preço vendido (menos de 8%) costuma ser produto de qualidade/tamanho diferente da média do NCM
    const conferir = pc?.fonte === 'comex' && pc.custoBrasil < precoMedio * 0.08;
    return { ...x, orgaos: x.orgaos.size, precoMedio: arred(precoMedio), china: pc, custoMedio: x.custoTotal ? arred(x.custoTotal / x.quantidade) : null, naMesa: arred(x.naMesa), conferir,
      margemPct: x.custoTotal ? Math.round((1 - x.custoTotal / x.faturamento) * 100) : null };
  }).sort((a, b) => b.naMesa - a.naMesa);
}

const estadoEmpresa = (cnpj) => db.prepare('SELECT * FROM imp_empresas WHERE cnpj = ?').get(cnpj) || { status: 'novo', ja_importa: 0, notas: '', contato: null };

export async function empresas({ uf = '', produto = '', status = '', q = '', ocultarImportadoras = true, meses = 12, ordem = 'mesa', excluidas = false, favoritas = false } = {}) {
  const cambio = (await dolar()).valor;
  const desde = new Date(Date.now() - Number(meses || 12) * 30.4 * 86400_000).toISOString().slice(0, 10);
  const fora = new Set(db.prepare('SELECT chave FROM imp_produtos WHERE excluido = 1').all().map((r) => r.chave)); // produtos excluídos do catálogo
  const vendas = db.prepare('SELECT * FROM imp_vendas WHERE data >= ? ORDER BY data DESC').all(desde).filter((v) => !fora.has(v.produto));
  const porCnpj = new Map();
  for (const v of vendas) (porCnpj.get(v.cnpj) || porCnpj.set(v.cnpj, []).get(v.cnpj)).push(v);
  const bloqueados = new Set(db.prepare('SELECT chave FROM leads_bloqueio').all().map((r) => r.chave));
  const ultimaResposta = new Map(db.prepare('SELECT cnpj, tipo, de, assunto, trecho, data FROM imp_respostas WHERE id IN (SELECT MAX(id) FROM imp_respostas GROUP BY cnpj)').all().map((r) => [r.cnpj, r]));
  const funil = noFunil();
  const lista = [];
  for (const [cnpj, vs] of porCnpj) {
    if (bloqueados.has(cnpj)) continue;
    const e = estadoEmpresa(cnpj), nome = vs[0].fornecedor || '';
    if (!!e.excluida !== !!excluidas) continue; // excluídas só aparecem no filtro "Excluídas"
    const contato = e.contato ? JSON.parse(e.contato) : null;
    const prods0 = produtosDaEmpresa(vs, cambio);
    const importa = sinaisImportacao(nome, contato, prods0);
    const pareceImportadora = importa.nivel === 'provavel';
    if (favoritas && !e.favorita) continue;
    if (ocultarImportadoras && !excluidas && !e.favorita && (e.ja_importa || pareceImportadora)) continue; // favorita sempre aparece
    if (uf && !vs.some((v) => v.uf === uf)) continue;
    if (produto && !vs.some((v) => v.produto === produto)) continue;
    if (status && e.status !== status) continue;
    if (q && !norm(`${nome} ${cnpj}`).includes(norm(q))) continue;
    const prods = prods0;
    const naMesa = prods.reduce((s, p) => s + (p.conferir ? 0 : p.naMesa), 0);
    const resp = ultimaResposta.get(cnpj);
    lista.push({ cnpj, empresa: nome, resposta: resp || null, funil: funil.get(cnpj) || null, importa, excluida: !!e.excluida, favorita: !!e.favorita, porte: vs.find((v) => v.porte)?.porte || '', status: e.status, jaImporta: !!e.ja_importa, pareceImportadora, notas: e.notas || '',
      contato, faturamento: arred(vs.reduce((s, v) => s + v.valor_total, 0)), vendas: vs.length,
      orgaos: new Set(vs.map((v) => v.orgao)).size, ufs: [...new Set(vs.map((v) => v.uf))].join(', '), ultima: vs[0].data,
      naMesa: arred(naMesa), produtos: prods, margemPct: (() => { const ok = prods.filter((p) => p.custoMedio && !p.conferir); const fat = ok.reduce((t, p) => t + p.faturamento, 0), custo = ok.reduce((t, p) => t + p.custoMedio * p.quantidade, 0); return fat ? Math.round((1 - custo / fat) * 100) : null; })() });
  }
  const ORDENS = { mesa: (a, b) => b.naMesa - a.naMesa || b.faturamento - a.faturamento, vendeu: (a, b) => b.faturamento - a.faturamento,
    margem: (a, b) => (b.margemPct ?? -1e9) - (a.margemPct ?? -1e9) || b.naMesa - a.naMesa, vendas: (a, b) => b.vendas - a.vendas || b.faturamento - a.faturamento, recente: (a, b) => String(b.ultima).localeCompare(String(a.ultima)) };
  const base = ORDENS[ordem] || ORDENS.mesa;
  lista.sort((a, b) => Number(b.favorita) - Number(a.favorita) || base(a, b)); // favoritas primeiro
  const totais = { empresas: lista.length, naMesa: arred(lista.reduce((s, x) => s + x.naMesa, 0)), faturamento: arred(lista.reduce((s, x) => s + x.faturamento, 0)), vendas: vendas.length };
  return { empresas: lista.slice(0, 150), totais, cambio, multiplicador: MULTIPLICADOR, job, produtos: PRODUTOS.map((p) => ({ chave: p.chave, nome: p.nome, setor: p.setor || (p.proprio ? 'Meus produtos' : 'Outros') })) };
}

export async function empresa(cnpj) {
  cnpj = String(cnpj).replace(/\D/g, '');
  const r = await empresas({ ocultarImportadoras: false, meses: 24, q: cnpj });
  const e = r.empresas.find((x) => x.cnpj === cnpj);
  if (!e) throw Object.assign(new Error('Empresa não encontrada nas vendas de produtos importáveis'), { status: 404 });
  return { ...e, cambio: r.cambio };
}

export function atualizarEmpresa(cnpj, d = {}) {
  cnpj = String(cnpj).replace(/\D/g, '');
  const e = estadoEmpresa(cnpj);
  const status = ['novo', 'contatado', 'respondeu', 'cliente', 'descartado'].includes(d.status) ? d.status : e.status;
  db.prepare(`INSERT INTO imp_empresas (cnpj, status, ja_importa, notas, contato, contato_buscado, contatado_em, atualizado, excluida, favorita) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cnpj) DO UPDATE SET status = excluded.status, ja_importa = excluded.ja_importa, notas = excluded.notas, contato = excluded.contato,
      contato_buscado = excluded.contato_buscado, contatado_em = excluded.contatado_em, atualizado = excluded.atualizado, excluida = excluded.excluida, favorita = excluded.favorita`)
    .run(cnpj, status, d.jaImporta === undefined ? e.ja_importa || 0 : (d.jaImporta ? 1 : 0), d.notas === undefined ? e.notas || '' : String(d.notas).slice(0, 2000),
      d.contato !== undefined ? JSON.stringify(d.contato) : e.contato || null, d.contato !== undefined ? 1 : e.contato_buscado || 0,
      status === 'contatado' && e.status !== 'contatado' ? new Date().toISOString() : e.contatado_em || null, new Date().toISOString(),
      d.excluida === undefined ? e.excluida || 0 : (d.excluida ? 1 : 0), d.favorita === undefined ? e.favorita || 0 : (d.favorita ? 1 : 0));
  return { ok: true };
}

/** Em segundo plano: consulta a Receita das empresas da lista que ainda não têm cadastro (nome, atividade, e-mail),
 * começando por quem deixa mais na mesa. Serve para reconhecer quem já importa e já deixa o e-mail pronto. */
export const verificacao = { rodando: false, feitas: 0, ultima: null };
export async function verificarEmpresas(limite = 15) {
  if (verificacao.rodando) return verificacao;
  verificacao.rodando = true;
  try {
    const r = await empresas({ ocultarImportadoras: false, ordem: 'mesa' });
    const pend = r.empresas.filter((e) => { const x = db.prepare('SELECT contato_buscado FROM imp_empresas WHERE cnpj = ?').get(e.cnpj); return !x?.contato_buscado || (!e.contato?.fontes && !e.contato?.email && !e.contato?.telefones?.length); }).slice(0, limite);
    for (const e of pend) { await buscarContato(e.cnpj).catch(() => { if (!e.contato) atualizarEmpresa(e.cnpj, { contato: { telefones: [], celulares: [], fixos: [], email: '', fontes: 1, erro: true } }); }); verificacao.feitas++; }
  } finally { verificacao.rodando = false; verificacao.ultima = new Date().toISOString(); }
  return verificacao;
}

/** Contato pelas mesmas fontes da Prospecção: SICAF (mais atualizado), Receita, cadastro local e o site da empresa
 * (WhatsApp/e-mail publicados por ela). Aproveita o que já houver num lead da Prospecção e o que você digitou à mão. */
export async function buscarContato(cnpj) {
  cnpj = String(cnpj).replace(/\D/g, '');
  const { montarContato, organizarContato } = await import('./prospeccao.js');
  const atual = JSON.parse(estadoEmpresa(cnpj).contato || 'null');
  let c = organizarContato(await montarContato(cnpj, null));
  const lead = db.prepare("SELECT contato FROM leads WHERE cnpj = ? AND contato IS NOT NULL AND tipo <> 'importacao' ORDER BY id DESC LIMIT 1").get(cnpj);
  const doLead = lead ? JSON.parse(lead.contato) : null;
  if (doLead) { if (!c.email && doLead.email) { c.email = doLead.email; c.emailFonte = 'prospecção'; } c.telefones = [...c.telefones, ...(doLead.telefones || [])]; }
  if (atual?.manual) { if (atual.manual.email) c.email = atual.email; c.telefones = [...(atual.manual.telefones || []), ...c.telefones]; c.manual = atual.manual; }
  if (atual?.emailInvalido) c.emailInvalido = atual.emailInvalido;
  c = organizarContato({ ...c, telefones: [...new Set(c.telefones)] });
  atualizarEmpresa(cnpj, { contato: c });
  return c;
}

/** Todos os itens que a empresa vendeu (nos produtos do catálogo), com a descrição completa do edital */
export function itensDaEmpresa(cnpj) {
  cnpj = String(cnpj).replace(/\D/g, '');
  const fora = new Set(db.prepare('SELECT chave FROM imp_produtos WHERE excluido = 1').all().map((r) => r.chave));
  const itens = db.prepare('SELECT * FROM imp_vendas WHERE cnpj = ? ORDER BY data DESC, valor_total DESC').all(cnpj).filter((v) => !fora.has(v.produto))
    .map((v) => ({ ...v, produtoNome: PROD[v.produto]?.nome || v.produto }));
  return { itens, total: arred(itens.reduce((t, v) => t + (v.valor_total || 0), 0)) };
}

/** Raio-X da empresa (o mesmo da Prospecção): contratos no PNCP, vigentes, reajuste e licitações abertas no ramo,
 * mais tudo o que ela vendeu em itens de licitação (histórico de preços local, todos os produtos) */
export async function raioxEmpresa(cnpj, { forcar = false } = {}) {
  cnpj = String(cnpj).replace(/\D/g, '');
  const { raiox } = await import('./raiox.js');
  const e = estadoEmpresa(cnpj), contato = JSON.parse(e.contato || 'null') || {};
  const nome = db.prepare('SELECT fornecedor FROM imp_vendas WHERE cnpj = ? LIMIT 1').get(cnpj)?.fornecedor || contato.razao || '';
  const r = await raiox({ cnpj, empresa: nome, contato, licitacao: {} }, { forcar });
  // tudo que ela vendeu em item de licitação: tabela da Importação + histórico geral de preços (sem repetir o mesmo item)
  const mapa = new Map();
  try {
    for (const x of db.prepare('SELECT licitacao_id, numero, descricao, unidade, quantidade, valor_homologado, COALESCE(valor_total, valor_homologado * quantidade) total, orgao, uf, data, link FROM precos WHERE fornecedor_doc = ? AND valor_homologado > 0').all(cnpj)) mapa.set(`${x.licitacao_id}|${x.numero}`, x);
  } catch { /* sem histórico local */ }
  for (const x of db.prepare('SELECT licitacao_id, numero, descricao, unidade, quantidade, valor_unit valor_homologado, valor_total total, orgao, uf, data, link FROM imp_vendas WHERE cnpj = ?').all(cnpj)) mapa.set(`${x.licitacao_id}|${x.numero}`, x);
  const todos = [...mapa.values()];
  const porAno = new Map();
  for (const x of todos) { const a = String(x.data || '').slice(0, 4) || '—'; const o = porAno.get(a) || { ano: a, itens: 0, total: 0 }; o.itens++; o.total += x.total || 0; porAno.set(a, o); }
  const datas = todos.map((x) => x.data).filter(Boolean).sort();
  const vendas = { itens: todos.length, total: arred(todos.reduce((t, x) => t + (x.total || 0), 0)), orgaos: new Set(todos.map((x) => x.orgao)).size, ultima: datas.at(-1) || null,
    porAno: [...porAno.values()].sort((a, b) => b.ano.localeCompare(a.ano)).map((x) => ({ ...x, total: arred(x.total) })),
    principais: todos.sort((a, b) => (b.total || 0) - (a.total || 0)).slice(0, 12).map((x) => ({ ...x, descricao: String(x.descricao || ''), total: arred(x.total || 0) })) };
  return { ...r, vendas };
}

/** Contato que você achou (Google, site, ligação): e-mail e WhatsApp/telefone; fica guardado mesmo se buscar de novo */
export async function contatoManual(cnpj, { email = '', telefone = '' } = {}) {
  cnpj = String(cnpj).replace(/\D/g, '');
  const { organizarContato } = await import('./prospeccao.js');
  const em = String(email).trim().toLowerCase();
  if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw new Error('E-mail inválido.');
  const tel = String(telefone).replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (telefone && !(tel.length >= 10 && tel.length <= 11)) throw new Error('Telefone com DDD, ex.: (48) 99999-9999.');
  if (!em && !tel) throw new Error('Informe o e-mail ou o telefone.');
  const atual = JSON.parse(estadoEmpresa(cnpj).contato || '{}');
  const manual = { ...(atual.manual || {}), ...(em ? { email: em } : {}), ...(tel ? { telefones: [...new Set([tel, ...(atual.manual?.telefones || [])])] } : {}) };
  const c = organizarContato({ ...atual, email: em || atual.email || '', emailFonte: em ? 'você' : atual.emailFonte, telefones: [...new Set([...(tel ? [tel] : []), ...(atual.telefones || [])])], manual });
  if (em && c.emailInvalido === em) delete c.emailInvalido;
  atualizarEmpresa(cnpj, { contato: c });
  return c;
}

/* ---------- Mensagem e estudo ---------- */
const fmtR = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtN = (n) => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
const titulo = (s) => String(s || '').toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (w) => w.toLowerCase()).replace(/\b(Ltda|Me|Epp|Eireli)\b/g, (w) => w.toUpperCase());

/** O que vai para a empresa (mensagem e PDF): só produtos com margem de verdade (≥ 20%), do que deixa mais na mesa para o menos */
export const MARGEM_MIN_CLIENTE = 20;
export function produtosComMargem(e, limite = 5) {
  return e.produtos.filter((p) => p.custoMedio && !p.conferir && p.naMesa > 0 && (p.margemPct ?? 0) >= MARGEM_MIN_CLIENTE).sort((a, b) => b.naMesa - a.naMesa).slice(0, limite);
}

export function textoMensagem(e, { assinatura = '', telefone = '' } = {}) {
  const nome = titulo(e.contato?.fantasia || e.empresa);
  const prods = produtosComMargem(e, 5);
  const naMesa = prods.reduce((t, p) => t + p.naMesa, 0);
  const linhas = prods.map((p) => `• ${p.nome}: vocês venderam ${fmtN(p.quantidade)} ${p.quantidade === 1 ? 'unidade' : 'unidades'} a ${fmtR(p.precoMedio)} em média. Trazendo da China, chega no Brasil para vocês por cerca de ${fmtR(p.custoMedio)} a unidade.`);
  const corpo = [
    `Olá, equipe da ${nome}!`,
    `Vi nos dados públicos do Portal Nacional de Contratações (PNCP) que vocês venderam ${fmtR(e.faturamento)} ao governo em produtos que dá para importar direto da China${e.orgaos > 1 ? `, para ${e.orgaos} órgãos` : ''}.`,
    linhas.length ? `Fiz uma conta rápida:\n${linhas.join('\n')}` : '',
    naMesa > 0 ? `Somando, a diferença estimada nessas vendas foi de cerca de ${fmtR(naMesa)} — margem que pode ficar com vocês (ou virar preço mais competitivo para ganhar mais licitações).` : '',
    'Nós conseguimos esses mesmos produtos direto da China por um custo menor: podemos fornecer para vocês ou cuidar de toda a importação (fornecedor, amostras, logística e desembaraço), com o custo final fechado antes da compra.',
    'Os valores são estimativas feitas com preços médios oficiais de importação (Comex Stat/MDIC); a conta exata sai com a cotação do seu produto.',
    `Posso te mostrar o estudo completo em 10 minutos?${telefone ? ` Meu WhatsApp: ${telefone}.` : ''}`,
    assinatura,
  ].filter(Boolean);
  return corpo.join('\n\n');
}

export async function mensagem(cnpj) {
  const e = await empresa(cnpj);
  const { oferta } = await import('./prospeccao.js');
  const cfg = oferta();
  const texto = textoMensagem(e, { assinatura: cfg.assinatura || '', telefone: cfg.telefone || '' });
  const tel = (e.contato?.celulares || [])[0] || '';
  return { texto, assunto: `${titulo(e.contato?.fantasia || e.empresa)}: quanto dá para ganhar importando da China`, email: e.contato?.email || '', whatsapp: tel ? `https://wa.me/55${tel}?text=${encodeURIComponent(texto)}` : '', telefones: e.contato?.telefones || [] };
}

export async function enviarEmailEmpresa(cnpj, baseUrl, { assunto, texto, automatico = false } = {}) {
  const e = await empresa(cnpj);
  const para = e.contato?.email;
  if (!para) throw new Error('Esta empresa não tem e-mail no cadastro. Busque o contato ou use o WhatsApp.');
  if (e.contato?.emailInvalido && e.contato.emailInvalido === String(para).toLowerCase()) throw new Error(`O e-mail ${para} voltou da outra vez (endereço inválido). Busque outro contato.`);
  if (db.prepare('SELECT 1 FROM leads_bloqueio WHERE chave IN (?, ?)').get(e.cnpj, para)) throw new Error('Esta empresa pediu para não receber mensagens.');
  const { enviarEmail } = await import('./notificar.js');
  const { tokenDescadastro } = await import('./prospeccao.js');
  const m = await mensagem(cnpj);
  const corpo = String(texto || m.texto);
  const sair = `${baseUrl}/api/descadastrar?t=${encodeURIComponent(tokenDescadastro(e.cnpj))}`;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">${corpo.split(/\n\n+/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}<p style="font-size:12px;color:#6b7280">Não quer receber mais mensagens? <a href="${sair}">Clique aqui</a>.</p></div>`;
  const { oferta } = await import('./prospeccao.js');
  const cfg = oferta();
  const assuntoFinal = String(assunto || m.assunto).slice(0, 200);
  const info = await enviarEmail(para, assuntoFinal, html, cfg.emailResposta ? { replyTo: cfg.emailResposta } : {});
  db.prepare('INSERT INTO imp_envios (cnpj, para, automatico, msg_id, assunto) VALUES (?, ?, ?, ?, ?)').run(e.cnpj, para, automatico ? 1 : 0, info?.messageId || null, assuntoFinal);
  atualizarEmpresa(e.cnpj, { status: e.status === 'novo' ? 'contatado' : e.status });
  return { ok: true, para };
}

/* ---------- Respostas (lidas da caixa de entrada pelo mesmo leitor da Prospecção) ---------- */
const PROVEDORES_EMAIL = /^(gmail|googlemail|hotmail|outlook|live|yahoo|uol|bol|terra|ig|icloud|me|msn|globo|zipmail|r7|protonmail)\./i;

/** De qual empresa da Importação é esta mensagem? (pelo Message-ID respondido, pelo endereço ou pelo domínio) */
export function empresaDaMensagem({ de, idsRelacionados = [] }) {
  for (const id of idsRelacionados) { const r = db.prepare('SELECT cnpj FROM imp_envios WHERE msg_id = ? LIMIT 1').get(id); if (r) return r.cnpj; }
  const email = String(de || '').toLowerCase(); if (!email) return null;
  const r = db.prepare('SELECT cnpj FROM imp_envios WHERE lower(para) = ? ORDER BY id DESC LIMIT 1').get(email); if (r) return r.cnpj;
  const dom = email.split('@')[1] || '';
  if (!dom || PROVEDORES_EMAIL.test(dom)) return null; // gmail/hotmail não identificam a empresa
  return db.prepare('SELECT cnpj FROM imp_envios WHERE lower(para) LIKE ? ORDER BY id DESC LIMIT 1').get(`%@${dom}`)?.cnpj ?? null;
}

/** Resposta → status "Respondeu"; pedido de SAIR → bloqueio (vale para a Prospecção também) e "Descartado" */
export async function registrarResposta(cnpj, { de, assunto, trecho, data, chave }) {
  const { RE_SAIR } = await import('./prospeccao.js');
  const sair = RE_SAIR.test(String(trecho || '')) || RE_SAIR.test(String(assunto || '').replace(/^(re|res|enc|fw|fwd):\s*/i, ''));
  const r = db.prepare('INSERT OR IGNORE INTO imp_respostas (cnpj, tipo, de, assunto, trecho, data, chave) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(cnpj, sair ? 'sair' : 'resposta', de || '', String(assunto || '').slice(0, 300), String(trecho || '').slice(0, 1000), data || new Date().toISOString(), chave || null);
  if (!r.changes) return null;
  const e = estadoEmpresa(cnpj);
  if (sair) {
    const ins = db.prepare('INSERT OR IGNORE INTO leads_bloqueio (chave) VALUES (?)');
    ins.run(cnpj); if (de) ins.run(String(de).toLowerCase());
    atualizarEmpresa(cnpj, { status: 'descartado', notas: `${e.notas || ''} [pediu para não receber mensagens]`.trim() });
  } else {
    if (['novo', 'contatado'].includes(e.status)) atualizarEmpresa(cnpj, { status: 'respondeu' });
    await levarParaFunil(cnpj).catch((x) => console.error('[importacao] funil', x.message)); // respondeu → entra no Funil sozinha
  }
  return sair ? 'sair' : 'resposta';
}

/* ---------- Funil (CRM): a empresa vira um cartão do Funil, com Agenda e próximos passos ---------- */
const ETAPA_NOME = { respondeu: 'Respondeu', conversando: 'Conversando', reuniao: 'Reunião marcada', proposta: 'Proposta enviada', fechado: 'Fechou', perdido: 'Perdeu' };
function noFunil() {
  const m = new Map();
  try {
    for (const r of db.prepare("SELECT l.cnpj, l.id, c.etapa FROM leads l LEFT JOIN crm c ON c.lead_id = l.id WHERE l.tipo = 'importacao'").all())
      m.set(r.cnpj, { leadId: r.id, etapa: r.etapa || '', etapaNome: ETAPA_NOME[r.etapa] || '' });
  } catch { /* funil ainda não criado */ }
  return m;
}

/** Cria (ou atualiza) o cartão da empresa no Funil: resumo do estudo como anotação e as respostas recebidas */
export async function levarParaFunil(cnpj) {
  cnpj = String(cnpj).replace(/\D/g, '');
  await import('./crm.js'); // garante as tabelas do funil
  const e = await empresa(cnpj);
  const c = e.contato || {};
  const prods = e.produtos.filter((p) => !p.conferir).slice(0, 4).map((p) => p.nome);
  const nomes = (prods.length ? prods : e.produtos.slice(0, 4).map((p) => p.nome)).join(', ');
  const lic = { modalidade: 'Importação da China', titulo: '', objeto: `Importação da China: ${nomes}`, orgao: `Vende para ${e.orgaos} ${e.orgaos === 1 ? 'órgão' : 'órgãos'}`, municipio: c.cidade || '', uf: c.uf || String(e.ufs || '').split(',')[0].trim() };
  const chave = `imp:${cnpj}`;
  let lead = db.prepare('SELECT id, status FROM leads WHERE licitacao_id = ? AND cnpj = ?').get(chave, cnpj);
  const novo = !lead;
  if (novo) {
    const r = db.prepare(`INSERT INTO leads (licitacao_id, cnpj, empresa, licitacao, valor_homologado, data_resultado, porte, contato, contato_buscado, status, tipo, contatado_em)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'respondeu', 'importacao', ?)`)
      .run(chave, cnpj, e.empresa, JSON.stringify(lic), e.faturamento, e.ultima || null, e.porte || null, JSON.stringify(c), db.prepare('SELECT contatado_em FROM imp_empresas WHERE cnpj = ?').get(cnpj)?.contatado_em || null);
    lead = { id: Number(r.lastInsertRowid), status: 'respondeu' };
  } else {
    db.prepare('UPDATE leads SET empresa = ?, licitacao = ?, valor_homologado = ?, contato = ? WHERE id = ?').run(e.empresa, JSON.stringify(lic), e.faturamento, JSON.stringify(c), lead.id);
    if (['novo', 'contatado'].includes(lead.status)) db.prepare("UPDATE leads SET status = 'respondeu' WHERE id = ?").run(lead.id);
  }
  db.prepare("INSERT OR IGNORE INTO crm (lead_id, etapa) VALUES (?, 'respondeu')").run(lead.id);
  if (novo) {
    const linhas = e.produtos.filter((p) => !p.conferir && p.custoMedio).slice(0, 4)
      .map((p) => `• ${p.nome}: vendeu ${fmtN(p.quantidade)} a ${fmtR(p.precoMedio)} em média; no Brasil (FOB × 2) ≈ ${fmtR(p.custoMedio)}`);
    const texto = [`Importação — vendeu ${fmtR(e.faturamento)} ao governo em ${e.vendas} ${e.vendas === 1 ? 'item' : 'itens'} (${e.orgaos} ${e.orgaos === 1 ? 'órgão' : 'órgãos'}).`,
      e.naMesa > 0 ? `Na mesa (estimado): ${fmtR(e.naMesa)}${e.margemPct != null ? ` · margem média ${e.margemPct}%` : ''}.` : '', ...linhas].filter(Boolean).join('\n');
    db.prepare("INSERT INTO crm_notas (lead_id, tipo, texto) VALUES (?, 'nota', ?)").run(lead.id, texto);
  }
  const ins = db.prepare('INSERT OR IGNORE INTO leads_respostas (lead_id, tipo, de, assunto, trecho, data, chave) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const r of db.prepare("SELECT id, tipo, de, assunto, trecho, data, chave FROM imp_respostas WHERE cnpj = ? AND tipo = 'resposta' ORDER BY id").all(cnpj))
    ins.run(lead.id, r.tipo, r.de, r.assunto, r.trecho, r.data, `imp:${r.chave || r.id}`);
  db.prepare('INSERT OR IGNORE INTO imp_empresas (cnpj) VALUES (?)').run(cnpj);
  db.prepare('UPDATE imp_empresas SET lead_id = ? WHERE cnpj = ?').run(lead.id, cnpj);
  if (['novo', 'contatado'].includes(estadoEmpresa(cnpj).status)) atualizarEmpresa(cnpj, { status: 'respondeu' });
  return { ok: true, leadId: lead.id, novo };
}

/** E-mail que voltou: marca o endereço como inválido (o envio automático pula) */
export function registrarEmailVoltou(email, { assunto, data, chave }) {
  const em = String(email || '').toLowerCase(); let n = 0;
  for (const { cnpj } of db.prepare('SELECT DISTINCT cnpj FROM imp_envios WHERE lower(para) = ?').all(em)) {
    const r = db.prepare('INSERT OR IGNORE INTO imp_respostas (cnpj, tipo, de, assunto, trecho, data, chave) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(cnpj, 'voltou', em, String(assunto || '').slice(0, 300), `O e-mail para ${em} voltou: endereço inválido ou caixa cheia.`, data || new Date().toISOString(), `${chave}:imp:${cnpj}`);
    if (!r.changes) continue;
    const c = JSON.parse(estadoEmpresa(cnpj).contato || '{}'); c.emailInvalido = em;
    atualizarEmpresa(cnpj, { contato: c }); n++;
  }
  return n;
}

export const respostasDe = (cnpj) => db.prepare('SELECT tipo, de, assunto, trecho, data FROM imp_respostas WHERE cnpj = ? ORDER BY id DESC').all(String(cnpj).replace(/\D/g, ''));

/* ---------- Envio automático (só e-mail, com limite por dia e link de descadastro) ---------- */
// WhatsApp automático não: só com a API oficial; aqui o WhatsApp continua um clique por empresa.
const AUTO_PADRAO = { ativo: false, limiteDia: 15, margemMin: 25, naMesaMin: 2000, lembreteDias: 5 }; // lembreteDias 0 = sem lembrete
export const autoEstado = { ultimaRodada: null, enviados: 0, contatosBuscados: 0, erro: null, rodando: false, ultimos: [] };
export function configAuto() { return { ...AUTO_PADRAO, ...JSON.parse(getConfig('imp_auto') || '{}') }; }
export function salvarAuto(d = {}) {
  const n = (v, min, max, pad) => { const x = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? Math.min(Math.max(x, min), max) : pad; };
  const a = configAuto(), tem = (k) => d[k] !== undefined && String(d[k]).trim() !== ''; // campo não enviado mantém o valor atual
  const c = { ativo: d.ativo === undefined ? a.ativo : !!d.ativo, limiteDia: tem('limiteDia') ? Math.round(n(d.limiteDia, 1, 100, a.limiteDia)) : a.limiteDia,
    margemMin: tem('margemMin') ? n(d.margemMin, 0, 95, a.margemMin) : a.margemMin, naMesaMin: tem('naMesaMin') ? n(d.naMesaMin, 0, 1e9, a.naMesaMin) : a.naMesaMin,
    lembreteDias: tem('lembreteDias') ? Math.round(n(d.lembreteDias, 0, 30, a.lembreteDias)) : a.lembreteDias };
  setConfig('imp_auto', JSON.stringify(c));
  return estadoAuto();
}
const enviadosHojeImp = () => db.prepare("SELECT COUNT(*) n FROM imp_envios WHERE date(enviado_em, '-3 hours') = date('now', '-3 hours')").get().n;
export function estadoAuto() {
  const cfg = configAuto();
  return { config: cfg, ...autoEstado, enviadosHoje: enviadosHojeImp(), totalAutomaticos: db.prepare('SELECT COUNT(*) n FROM imp_envios WHERE automatico = 1').get().n,
    lembretesNaFila: filaLembrete(cfg).length, lembretesEnviados: db.prepare('SELECT COUNT(*) n FROM imp_envios WHERE lembrete = 1').get().n };
}

/** Quem recebe: status "novo", nunca recebeu, margem e valor na mesa acima do mínimo, produto sem "cotar antes" */
export async function filaAuto(cfg = configAuto()) {
  const r = await empresas({ ordem: 'mesa' });
  const ja = new Set(db.prepare('SELECT DISTINCT cnpj FROM imp_envios').all().map((x) => x.cnpj));
  return r.empresas.filter((e) => e.status === 'novo' && !ja.has(e.cnpj) && e.naMesa >= cfg.naMesaMin && (e.margemPct ?? 0) >= cfg.margemMin
    && e.produtos.some((p) => !p.conferir && p.naMesa > 0));
}

/** Lembrete: 1º e-mail há N dias, ainda "Contatado", sem resposta, sem lembrete, fora do Funil, sem bloqueio e e-mail válido */
export function filaLembrete(cfg = configAuto()) {
  if (!cfg.lembreteDias) return [];
  return db.prepare(`SELECT v.id, v.cnpj, v.para, v.msg_id, v.assunto FROM imp_envios v JOIN imp_empresas e ON e.cnpj = v.cnpj
    WHERE v.lembrete = 0 AND v.enviado_em <= datetime('now', ?) AND e.status = 'contatado' AND e.lead_id IS NULL
      AND v.id = (SELECT MIN(x.id) FROM imp_envios x WHERE x.cnpj = v.cnpj AND x.lembrete = 0)
      AND NOT EXISTS (SELECT 1 FROM imp_envios w WHERE w.cnpj = v.cnpj AND w.lembrete = 1)
      AND NOT EXISTS (SELECT 1 FROM imp_respostas r WHERE r.cnpj = v.cnpj)
      AND NOT EXISTS (SELECT 1 FROM leads_bloqueio b WHERE b.chave = v.cnpj OR b.chave = lower(v.para))
      AND COALESCE(json_extract(e.contato, '$.emailInvalido'), '') <> lower(v.para)
    ORDER BY v.id LIMIT 300`).all(`-${cfg.lembreteDias} days`);
}

export function textoLembrete({ assinatura = '', telefone = '' } = {}) {
  return ['Olá! Passando só para saber se vocês viram a minha mensagem abaixo, sobre trazer direto da China os produtos que vocês vendem ao governo.',
    `Se fizer sentido, eu mando o estudo completo e uma cotação real do seu produto, sem compromisso.${telefone ? ` Meu WhatsApp: ${telefone}.` : ''} Se não for o momento, é só me dizer.`,
    assinatura].filter(Boolean).join('\n\n');
}

/** 2º e-mail curto, na mesma conversa do primeiro (Re: assunto) */
export async function enviarLembrete(v, baseUrl) {
  const { enviarEmail } = await import('./notificar.js');
  const { tokenDescadastro, oferta } = await import('./prospeccao.js');
  const cfg = oferta();
  const sair = `${baseUrl}/api/descadastrar?t=${encodeURIComponent(tokenDescadastro(v.cnpj))}`;
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">${textoLembrete({ assinatura: cfg.assinatura || '', telefone: cfg.telefone || '' }).split(/\n\n+/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}<p style="font-size:12px;color:#6b7280">Não quer receber mais mensagens? <a href="${sair}">Clique aqui</a>.</p></div>`;
  const assunto = `Re: ${String(v.assunto || 'Importação da China').replace(/^re:\s*/i, '')}`.slice(0, 200);
  const info = await enviarEmail(v.para, assunto, html, { ...(cfg.emailResposta ? { replyTo: cfg.emailResposta } : {}), ...(v.msg_id ? { inReplyTo: v.msg_id, references: [v.msg_id] } : {}) });
  db.prepare('INSERT INTO imp_envios (cnpj, para, automatico, msg_id, assunto, lembrete) VALUES (?, ?, 1, ?, ?, 1)').run(v.cnpj, v.para, info?.messageId || null, assunto);
  return { ok: true, para: v.para };
}

export async function envioAutomatico(baseUrl, { ignorarHorario = false } = {}) {
  const cfg = configAuto();
  if (!cfg.ativo || autoEstado.rodando) return estadoAuto();
  const { emailConfigurado } = await import('./notificar.js');
  autoEstado.ultimaRodada = new Date().toISOString();
  if (!emailConfigurado()) { autoEstado.erro = 'Envio de e-mail não configurado no Railway: o envio automático está esperando.'; return estadoAuto(); }
  const agora = new Date(Date.now() - 3 * 3600_000), hora = agora.getUTCHours(), dia = agora.getUTCDay();
  if (!ignorarHorario && (dia === 0 || dia === 6 || hora < 8 || hora >= 18)) { autoEstado.erro = null; return estadoAuto(); }
  const restante = cfg.limiteDia - enviadosHojeImp();
  if (restante <= 0) return estadoAuto();
  const lote = Math.min(restante, ignorarHorario ? restante : Math.ceil(restante / Math.max(1, 18 - Math.min(Math.max(hora, 8), 17))));
  autoEstado.rodando = true; autoEstado.erro = null;
  try {
    let enviados = 0, buscas = 0;
    for (const v of filaLembrete(cfg)) { // lembretes primeiro (quem já recebeu o 1º e-mail)
      if (enviados >= lote) break;
      try {
        await enviarLembrete(v, baseUrl);
        enviados++; autoEstado.enviados++;
        autoEstado.ultimos = [{ cnpj: v.cnpj, empresa: db.prepare('SELECT fornecedor FROM imp_vendas WHERE cnpj = ? LIMIT 1').get(v.cnpj)?.fornecedor || v.cnpj, para: v.para, em: new Date().toISOString(), lembrete: true }, ...autoEstado.ultimos].slice(0, 10);
      } catch (x) { autoEstado.erro = `Lembrete para ${v.para}: ${x.message}`; if (/HTTP 4\d\d|não configurado|unauthorized|forbidden/i.test(x.message)) return estadoAuto(); }
    }
    for (const e of await filaAuto(cfg)) {
      if (enviados >= lote) break;
      let email = e.contato?.email;
      const buscado = db.prepare('SELECT contato_buscado FROM imp_empresas WHERE cnpj = ?').get(e.cnpj)?.contato_buscado;
      if (!email && !buscado) { if (buscas >= 8) continue; buscas++; autoEstado.contatosBuscados++; email = (await buscarContato(e.cnpj).catch(() => null))?.email; }
      if (!email || e.contato?.emailInvalido === String(email).toLowerCase()) continue;
      try {
        await enviarEmailEmpresa(e.cnpj, baseUrl, { automatico: true });
        enviados++; autoEstado.enviados++;
        autoEstado.ultimos = [{ cnpj: e.cnpj, empresa: e.empresa, para: email, em: new Date().toISOString() }, ...autoEstado.ultimos].slice(0, 10);
      } catch (x) { autoEstado.erro = `${e.empresa}: ${x.message}`; if (/HTTP 4\d\d|não configurado|unauthorized|forbidden/i.test(x.message)) break; }
    }
  } finally { autoEstado.rodando = false; }
  return estadoAuto();
}

/** PDF "Estudo de importação" para mostrar à empresa */
export async function estudo(cnpj, contratada = {}) {
  const e = await empresa(cnpj);
  const doc = new PDFDocument({ size: 'A4', margins: { top: 48, bottom: 48, left: 48, right: 48 }, info: { Title: `Estudo de importação - ${e.empresa}`, Creator: 'Radar Licitações' } });
  const partes = []; doc.on('data', (c) => partes.push(c));
  const fim = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))));
  const larg = doc.page.width - 96, x0 = 48, verde = '#0f766e';
  if (contratada.razao) doc.font('Helvetica-Bold').fontSize(11).fillColor('#111').text(String(contratada.razao).toUpperCase()).font('Helvetica').fontSize(8.5).fillColor('#555').text([contratada.telefone, contratada.email].filter(Boolean).join(' · '));
  doc.moveDown(0.8).font('Helvetica-Bold').fontSize(16).fillColor('#111').text('ESTUDO DE IMPORTAÇÃO', { align: 'center' });
  doc.font('Helvetica').fontSize(10).fillColor('#555').text(`${titulo(e.empresa)} · CNPJ ${e.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')}`, { align: 'center' });
  doc.moveDown(1);
  const caixa = (rot, val, x, w, cor) => { const y = doc.y; doc.roundedRect(x, y, w, 46, 6).fillColor('#f1f5f9').fill(); doc.fillColor('#555').font('Helvetica').fontSize(8.5).text(rot, x + 8, y + 7, { width: w - 16 }); doc.fillColor(cor).font('Helvetica-Bold').fontSize(14).text(val, x + 8, y + 21, { width: w - 16 }); doc.y = y; };
  const w3 = (larg - 16) / 3, yb = doc.y;
  const sel = produtosComMargem(e, 12), lista = sel.length ? sel : e.produtos.filter((p) => !p.conferir).slice(0, 12);
  caixa('Vendido ao governo', fmtR(lista.reduce((t, p) => t + p.faturamento, 0)), x0, w3, '#111');
  caixa('Chegando no Brasil para vocês por', fmtR(lista.reduce((t, p) => t + (p.custoMedio * p.quantidade || 0), 0)), x0 + w3 + 8, w3, '#111');
  caixa('Diferença estimada ("na mesa")', fmtR(lista.reduce((t, p) => t + p.naMesa, 0)), x0 + 2 * (w3 + 8), w3, verde);
  doc.y = yb + 60;
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(verde).text('PRODUTO A PRODUTO', x0); doc.moveDown(0.3);
  const cols = [['Produto', 165], ['Qtd.', 50], ['Preço vendido', 72], ['Chega no Brasil por', 80], ['Margem', 50], ['Diferença', 82]];
  const linha = (vals, negrito = false) => { if (doc.y > doc.page.height - 90) doc.addPage(); const y = doc.y; let x = x0; doc.font(negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor('#111');
    let h = 12; vals.forEach((v, i) => { h = Math.max(h, doc.heightOfString(String(v), { width: cols[i][1] - 4 })); });
    vals.forEach((v, i) => { doc.text(String(v), x + 2, y, { width: cols[i][1] - 4, align: i ? 'right' : 'left' }); x += cols[i][1]; }); doc.y = y + h + 5; doc.moveTo(x0, doc.y - 2).lineTo(x0 + larg, doc.y - 2).lineWidth(0.4).strokeColor('#ddd').stroke(); };
  linha(cols.map((c) => c[0]), true);
  for (const p of lista) linha([p.nome, fmtN(p.quantidade), fmtR(p.precoMedio), p.custoMedio ? fmtR(p.custoMedio) : '—', p.margemPct != null ? `${p.margemPct}%` : '—', fmtR(p.naMesa)]);
  doc.moveDown(0.8).font('Helvetica-Bold').fontSize(10.5).fillColor(verde).text('ITENS VENDIDOS CONSIDERADOS', x0); doc.moveDown(0.3);
  const chaves = new Set(lista.map((p) => p.chave));
  const todos = itensDaEmpresa(e.cnpj).itens.filter((v) => chaves.has(v.produto));
  for (const x of todos.slice(0, 40)) { if (doc.y > doc.page.height - 90) doc.addPage(); doc.font('Helvetica-Bold').fontSize(8).fillColor('#111').text(`${titulo(x.orgao)} (${x.municipio}/${x.uf}) · ${String(x.data).split('-').reverse().join('/')} · ${fmtN(x.quantidade)} ${x.unidade || 'un'} × ${fmtR(x.valor_unit)}`, x0, doc.y, { width: larg }); doc.font('Helvetica').fontSize(8).fillColor('#333').text(String(x.descricao), x0, doc.y, { width: larg }); doc.moveDown(0.4); }
  if (todos.length > 40) doc.font('Helvetica-Oblique').fontSize(8).fillColor('#555').text(`… e mais ${todos.length - 40} itens.`, x0, doc.y, { width: larg });
  doc.moveDown(0.8).font('Helvetica-Bold').fontSize(10.5).fillColor(verde).text('COMO FOI CALCULADO', x0); doc.moveDown(0.3);
  doc.font('Helvetica').fontSize(8.5).fillColor('#333').text([
    'Vendas: itens de licitações com resultado publicado no Portal Nacional de Contratações Públicas (PNCP), últimos 24 meses.',
    `Chega no Brasil por: valor estimado do produto trazido da China e entregue no Brasil para vocês, a partir do preço médio pago à China nas importações brasileiras do mesmo NCM (Comex Stat/MDIC, últimos 12 meses fechados)${e.produtos.some((p) => p.china?.fonte === 'cotacao') ? ' ou de cotação de fornecedor' : ''}. Dólar PTAX de R$ ${e.cambio.toFixed(2).replace('.', ',')}.`,
    `Entram neste estudo os produtos em que a margem estimada passa de ${MARGEM_MIN_CLIENTE}%.`,
    'São estimativas para orientar a decisão. O valor exato sai com a cotação do produto específico.',
  ].join('\n\n'), x0, doc.y, { width: larg, align: 'justify' });
  doc.end();
  return { buffer: await fim, nome: `Estudo_importacao_${e.empresa.replace(/[^\p{L}\d]+/gu, '_').slice(0, 40)}.pdf` };
}

export const _teste = { periodo12, produtosDaEmpresa, guardar, crypto };

/** Números públicos do mercado (para o site da GovImport): só totais do que o governo comprou nos últimos 12 meses, sem nomes de empresas */
let mercadoCache = { em: 0, v: null };
export async function mercadoPublico() {
  if (mercadoCache.v && Date.now() - mercadoCache.em < 3_600_000) return mercadoCache.v;
  const t = db.prepare("SELECT COUNT(DISTINCT licitacao_id) licitacoes, COUNT(DISTINCT cnpj) empresas, COUNT(DISTINCT orgao) orgaos, COUNT(DISTINCT uf) ufs, COUNT(*) itens, COALESCE(SUM(valor_total), 0) valor FROM imp_vendas WHERE data >= date('now', '-12 months')").get();
  let cambio = 5; try { cambio = (await dolar()).valor || 5; } catch { /* sem cotação: usa valor padrão só para a margem */ }
  const top = db.prepare("SELECT produto, SUM(valor_total) valor, COUNT(DISTINCT licitacao_id) licitacoes, COUNT(DISTINCT cnpj) empresas FROM imp_vendas WHERE data >= date('now', '-12 months') GROUP BY produto ORDER BY valor DESC LIMIT 8").all();
  const produtos = top.map((r) => {
    const p = PROD[r.produto]; if (!p) return null;
    let margemPct = null; try { const vm = vendidoMedio(p, precoChina(p.chave, '', cambio)); if (!vm.conferir && vm.margemPct > 0 && vm.margemPct < 95) margemPct = vm.margemPct; } catch { /* sem preço de referência */ }
    return { nome: p.nome, valor: Math.round(r.valor), licitacoes: r.licitacoes, empresas: r.empresas, margemPct };
  }).filter(Boolean).slice(0, 6);
  // licitações abertas agora (todos os tipos): propostas ainda não encerradas; valores acima de R$ 1 bi por licitação ficam fora da soma (costumam ser erro de digitação ou registro de preços gigante)
  const ab = db.prepare("SELECT COUNT(*) n, COUNT(DISTINCT ibge) municipios, COUNT(DISTINCT uf) ufs, COALESCE(SUM(CASE WHEN valor > 0 AND valor < 1e9 THEN valor END), 0) valor FROM licitacoes WHERE substr(encerramento, 1, 10) >= date('now')").get();
  const v = { periodo: '12 meses', abertas: { licitacoes: ab.n, municipios: ab.municipios, ufs: ab.ufs, valor: Math.round(ab.valor) }, ...t, valor: Math.round(t.valor), produtos, atualizado: new Date().toISOString() };
  mercadoCache = { em: Date.now(), v };
  return v;
}
