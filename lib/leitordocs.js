// Lê os documentos que o usuário sobe (um por um, vários ou uma pasta inteira, ou um ZIP) e organiza:
// descobre o tipo (CND federal, FGTS, CNDT, contrato social…) pelo texto do PDF/Word e pelo nome do arquivo,
// acha a validade escrita no documento (ou estima pela data de emissão + validade típica) e confere o CNPJ.
import JSZip from 'jszip';
import { TIPOS } from './documentos.js';

export const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');

// ordem importa: os mais específicos primeiro
const REGRAS = [
  ['cndt', /debitos trabalhistas|justica do trabalho|\bcndt\b/],
  ['fgts', /regularidade do fgts|certificado de regularidade.{0,40}fgts|\bcrf\b|fundo de garantia/],
  ['cnd_federal', /tributos federais|divida ativa da uniao|\bpgfn\b|receita federal do brasil.{0,200}certidao|certidao.{0,200}receita federal|cnd federal|certidao conjunta/],
  ['falencia', /falencia|recuperacao judicial|concordata|distribuidor civel/],
  ['cnd_estadual', /fazenda estadual|secretaria (de estado )?da fazenda|debitos estaduais|tributos estaduais|divida ativa do estado|\bsef\b.{0,40}certidao|cnd estadual/],
  ['cnd_municipal', /fazenda municipal|tributos municipais|debitos municipais|divida ativa do municipio|cnd municipal|certidao.{0,80}(prefeitura|municipio)/],
  ['sicaf', /\bsicaf\b|sistema de cadastramento unificado/],
  ['cnpj', /comprovante de inscricao e de situacao cadastral|cartao cnpj|cartao-cnpj/],
  ['balanco', /balanco patrimonial|demonstracao do resultado|livro diario|demonstracoes contabeis|\bdre\b/],
  ['contrato_social', /contrato social|alteracao contratual|consolidacao contratual|estatuto social|ato constitutivo|requerimento de empresario|condicao de microempreendedor|\bccmei\b/],
  ['procuracao', /procuracao|outorgante|outorgad[oa]/],
  ['atestado', /atestado de capacidade|capacidade tecnica|acervo tecnico|\bcat\b|atestamos/],
  ['registro_conselho', /certidao de registro e quitacao|conselho regional de|\bcrea\b|\bcau\b|\bcra\b|\bcrc\b/],
  ['alvara', /alvara|licenca de funcionamento|licenca sanitaria/],
  ['documentos_socios', /\b(rg|cnh|cpf)\b|carteira de identidade|habilitacao/],
];

const DATA = String.raw`(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})`;
const iso = (d, m, a) => {
  const x = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31 && Number(a) >= 2000 && Number(a) <= 2100 ? x : null;
};
const somaDias = (isoData, dias) => new Date(Date.parse(`${isoData}T12:00:00Z`) + dias * 86400_000).toISOString().slice(0, 10);

/** Validade escrita no documento; se não houver, data de emissão + validade típica do tipo (marcada como estimada) */
export function validadeDe(texto, tipo) {
  const t = String(texto || '');
  // "Validade: 01/12/2026 a 30/12/2026" (FGTS) → a última data
  const faixa = t.match(new RegExp(String.raw`validade[^\d]{0,30}${DATA}\s*(?:a|até|-)\s*${DATA}`, 'i'));
  if (faixa) return { validade: iso(faixa[4], faixa[5], faixa[6]), estimada: false };
  const direta = t.match(new RegExp(String.raw`(?:v[aá]lid[oa]\s+at[eé]|validade(?:\s+at[eé])?|vencimento|v[aá]lida\s+por\s+\d+\s+dias[^\d]{0,40}at[eé]|data de validade)\s*[:\-]?\s*(?:o dia\s+)?${DATA}`, 'i'));
  if (direta) return { validade: iso(direta[1], direta[2], direta[3]), estimada: false };
  const emissao = t.match(new RegExp(String.raw`(?:emitida|emiss[aã]o|expedid[ao]|expedi[cç][aã]o|gerad[ao])(?:\s+(?:em|no dia|às))?[^\d]{0,40}${DATA}`, 'i'));
  const dias = TIPOS[tipo]?.dias;
  if (emissao && dias) { const e = iso(emissao[1], emissao[2], emissao[3]); if (e) return { validade: somaDias(e, dias), estimada: true, emissao: e }; }
  return { validade: null, estimada: false };
}

/** Tipo do documento pelo texto (e pelo nome do arquivo, que conta menos) */
export function classificar(nome, texto) {
  const tx = norm(texto).slice(0, 20000), nm = norm(String(nome || '').replace(/[_\-.]+/g, ' '));
  for (const [tipo, re] of REGRAS) if (re.test(tx.slice(0, 3000))) return { tipo, por: 'texto' };
  for (const [tipo, re] of REGRAS) if (re.test(nm)) return { tipo, por: 'nome' };
  for (const [tipo, re] of REGRAS) if (re.test(tx)) return { tipo, por: 'texto' };
  return { tipo: 'outro', por: '' };
}

const cnpjsDo = (texto) => [...new Set((String(texto || '').match(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g) || []).map((c) => c.replace(/\D/g, '')))];

const EXT_MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip' };
export const mimeDe = (nome, mime = '') => (mime && mime !== 'application/octet-stream' ? mime : EXT_MIME[String(nome).split('.').pop().toLowerCase()] || mime);

/** Texto de um PDF ou Word (imagem e Excel ficam só pelo nome) */
export async function textoDe(buf, mime) {
  try {
    if (mime === 'application/pdf' || buf.subarray(0, 5).toString('latin1') === '%PDF-') {
      const { extrairLinhas } = await import('./edital.js');
      const { linhas } = await extrairLinhas(buf);
      return linhas.slice(0, 400).map((l) => l.texto).join('\n');
    }
    if (mime.includes('wordprocessingml')) {
      const z = await JSZip.loadAsync(buf);
      const xml = await z.file('word/document.xml')?.async('string');
      return String(xml || '').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    }
  } catch { /* arquivo protegido ou corrompido: fica pelo nome */ }
  return '';
}

/** Lê um arquivo: tipo, validade, descrição e aviso de CNPJ de outra empresa */
export async function ler(nome, mime, buf, cnpjCliente = '') {
  const texto = await textoDe(buf, mime);
  const c = classificar(nome, texto);
  const v = validadeDe(texto, c.tipo);
  const cnpjs = cnpjsDo(texto), alvo = String(cnpjCliente || '').replace(/\D/g, '');
  const outraEmpresa = alvo.length === 14 && cnpjs.length > 0 && !cnpjs.some((x) => x === alvo || x.slice(0, 8) === alvo.slice(0, 8));
  const base = String(nome || '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').slice(0, 120);
  return { tipo: c.tipo, por: c.por, validade: v.validade, validadeEstimada: v.estimada, descricao: v.estimada ? `${base} (validade estimada pela emissão)` : base,
    semTexto: !texto && /pdf/.test(mime), outraEmpresa };
}

/** Abre um ZIP e devolve os arquivos que dá para guardar (ignora pastas de sistema) */
export async function abrirZip(buf, limite = 15 * 1024 * 1024) {
  const z = await JSZip.loadAsync(buf);
  const saida = [];
  for (const f of Object.values(z.files)) {
    if (f.dir || /(^|\/)(__MACOSX|\.)/.test(f.name)) continue;
    const nome = f.name.split('/').pop(), mime = mimeDe(nome);
    if (!EXT_MIME[nome.split('.').pop().toLowerCase()] || mime === 'application/zip') continue;
    const b = await f.async('nodebuffer');
    if (b.length > limite) continue;
    saida.push({ nome, mime, buf: b, pasta: f.name.split('/').slice(0, -1).join('/') });
    if (saida.length >= 200) break;
  }
  return saida;
}
