// Leitura de atas de sessão (pregão/concorrência) publicadas no PNCP: encontra as empresas DESCLASSIFICADAS
// ou INABILITADAS, o CNPJ e o motivo. Cada plataforma tem um formato; combinamos várias pistas:
//   1. seções/tabelas "DESCLASSIFICADOS" / "INABILITADOS" (Digifred, BLL e outras) — linhas com CNPJ
//   2. registros da sessão: "O fornecedor X foi inabilitado para o item 0024 pelo pregoeiro." + "Motivo: …" (Portal de Compras Públicas)
//   3. "X desclassificado. Motivo: …" / "X inabilitado. Motivo: …"
//   4. "a empresa X, sob CNPJ n° …, … será desclassificada" / "foi Desclassificado pelo Pregoeiro! Motivo: …"
//   5. pareceres: "Construtora X — CNPJ …" seguido de "INABILITADA TECNICAMENTE. motivo"
// Entrada: linhas de texto na ordem de leitura. Saída: [{ empresa, cnpj, tipo, motivo, itens }]

const RE_CNPJ = /(\d{2})\.?(\d{3})\.?(\d{3})\s*\/\s*(\d{4})\s*-\s*(\d{2})/;
const RE_CNPJ_G = new RegExp(RE_CNPJ.source, 'g');
const RE_TEMPO = /^(\d{2}\/\d{2}\/\d{4})(\s*-)?\s+\d{2}:\d{2}(:\d{2})?/;
const RE_INICIO_REGISTRO = /^(\d{2}\/\d{2}\/\d{4}|Agente de|Pregoeiro|Sistema\b|Página \d|Documento gerado|A autenticidade|Assinado por|Gerado em)/i;

const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
  .replace(/[^A-Z0-9& ]+/g, ' ').replace(/\b(LTDA|ME|EPP|EIRELI|S A|SA|CIA|E CIA|UNIPESSOAL|MEI)\b/g, ' ').replace(/\s+/g, ' ').trim();
const cnpjDe = (s) => { const m = RE_CNPJ.exec(s); return m ? m.slice(1, 6).join('') : null; };
const limpaNome = (s) => String(s || '')
  .replace(RE_TEMPO, '').replace(/^\s*\d{1,3}\s*[º°ª]\s*(lugar|colocad[oa])?\s*[-–:]?\s*/i, '').replace(/^\s*\d{1,3}\s+(?=[A-ZÀ-Ú])/, '')          // posição no ranking
  .replace(/^\d{2}\.\d{3}\.\d{3}\s+/, '')                                      // raiz de CNPJ no início (MEI)
  .replace(/\s+\d{1,4}\s*$/, '')                                               // número do participante no fim
  .replace(/\s*[—–-]\s*$/, '').replace(/^\d+(\.\d+)*\s+/, '').replace(/\s*,?\s*(sob|inscrita|portadora).*$/i, '')
  .replace(/\s+(desclassificad|inabilitad|foi\b|encontra-se|motivo:|para o item).*$/i, '').replace(/\s*\(?\s*(CNPJ|CPF)[^)]*$/i, '')
  .replace(/\s*(CNPJ|CPF)\s*(n[º°o.]*)?\s*:?\s*$/i, '').replace(/[\s(,;:–—-]+$/, '').replace(/\s+/g, ' ').trim();
const tipoDe = (s) => (/inabilit/i.test(s) ? 'inabilitada' : 'desclassificada');
const nomeValido = (n) => n && n.length >= 4 && /[A-ZÀ-Ú]{3,}/i.test(n) && !/^(raz[aã]o social|fornecedor|participante|empresa|item|lote|data|detalhe|motivo|sistema|que|o|a|os|as|cnpj)\b/i.test(n);

/** junta o motivo: texto depois de "Motivo:" e as linhas seguintes até começar outro registro */
function motivoA(linhas, i, inicio) {
  const partes = [inicio];
  for (let k = i + 1; k < Math.min(linhas.length, i + 8); k++) {
    const t = linhas[k].trim();
    if (!t || RE_INICIO_REGISTRO.test(t) || /^(O fornecedor|O item|Foram|A data|MENSAGEM|DESCLASSIFICA|INABILITA|HABILITA|ADJUDICA|NOTIFICA)/.test(t)) break;
    partes.push(t.replace(/^Contrata[cç][aã]o\s+/, ''));
  }
  return partes.join(' ').replace(/\s+/g, ' ').replace(/^[\s:.-]+/, '').trim().slice(0, 700);
}

export function lerAta(linhasEntrada, { ignorar = [] } = {}) {
  const ignorados = new Set(ignorar.map((c) => String(c).replace(/\D/g, '')));
  const linhas = linhasEntrada.map((l) => String(typeof l === 'string' ? l : l.texto || '').trim());
  const porNome = new Map(); // nome normalizado → registro
  const nomeDoCnpj = new Map();
  const add = ({ empresa, cnpj = null, tipo, motivo = '', item = null, email = '', telefone = '' }) => {
    if (cnpj && ignorados.has(cnpj)) return;
    empresa = limpaNome(empresa);
    if (!nomeValido(empresa) && !cnpj) return;
    let k = norm(empresa);
    if (!k && cnpj) k = `CNPJ${cnpj}`;
    // junta com um registro existente pelo CNPJ ou pelo começo do nome
    let r = (cnpj && [...porNome.values()].find((x) => x.cnpj === cnpj)) || porNome.get(k)
      || [...porNome.values()].find((x) => x.chave && k && (x.chave.startsWith(k) || k.startsWith(x.chave)) && Math.min(x.chave.length, k.length) >= 8);
    if (!r) { r = { empresa, chave: k, cnpj: null, tipo, motivo: '', itens: [], email: '', telefone: '' }; porNome.set(k, r); }
    if (email && !r.email) r.email = email.toLowerCase();
    if (telefone && !r.telefone) r.telefone = telefone;
    if (cnpj && !r.cnpj) r.cnpj = cnpj;
    if (empresa.length > r.empresa.length && nomeValido(empresa)) r.empresa = empresa;
    if (tipo === 'inabilitada') r.tipo = 'inabilitada';
    motivo = String(motivo || '').replace(/^.*?\bMotivo:\s*/i, '').replace(/^[\s):.,;-]+/, '').trim();
    if (motivo && motivo.length > r.motivo.length && !/^(n[aã]o informado|-)$/i.test(motivo)) r.motivo = motivo;
    if (item && !r.itens.includes(item)) r.itens.push(item);
  };

  // mapa CNPJ ↔ nome a partir de qualquer linha com CNPJ (tabelas de propostas, classificação etc.)
  for (let i = 0; i < linhas.length; i++) {
    const t = linhas[i];
    const m = RE_CNPJ.exec(t);
    if (!m) continue;
    const depoisDoPapel = (x) => x.replace(/^.*\b(empresa|licitante|fornecedor|fornecedora|recorrente|recorrida|proponente|arrematante)\s+/i, '');
    let antes = limpaNome(depoisDoPapel(t.slice(0, m.index)));
    if (!nomeValido(antes) && i > 0) {
      const junto = `${linhas[i - 1]} ${t.slice(0, m.index)}`;
      // só aceita a linha de cima se houver um papel ("empresa X", "recorrente X") ou se ela parecer nome de empresa
      antes = /\b(empresa|licitante|fornecedor|recorrente|proponente)\s+/i.test(junto) ? limpaNome(depoisDoPapel(junto))
        : /^[A-ZÀ-Ú0-9&.\- ]{4,80}$/.test(linhas[i - 1]) ? limpaNome(junto) : '';
    }
    // continuação do nome na linha de baixo ("MOVEIS DE ACO LTDA")
    const prox = linhas[i + 1] || '';
    if (/^[A-ZÀ-Ú0-9&.,\- ]{2,40}$/.test(prox) && !RE_CNPJ.test(prox) && !/^(DESCLASSIFICADOS|INABILITADOS|MOVIMENTOS|CLASSIFICA|LOTE|ITEM)/.test(prox) && /\b(LTDA|ME|EPP|EIRELI|S\/?A|INTEGRADAS|SERVICOS|SERVIÇOS|COMERCIO|COMÉRCIO)\b/.test(prox)) antes = `${antes} ${prox}`;
    if (nomeValido(antes)) nomeDoCnpj.set(m.slice(1, 6).join(''), antes);
  }

  let secao = null;
  for (let i = 0; i < linhas.length; i++) {
    const t = linhas[i];
    // 1) seções DESCLASSIFICADOS / INABILITADOS
    if (/^(DESCLASSIFICADOS|INABILITADOS)\b/.test(t) || /^Inabilitados\s*\/\s*Desclassificados$/i.test(t)) { secao = /^INABILIT/i.test(t) ? 'inabilitada' : 'desclassificada'; continue; }
    if (secao && (/^(MOVIMENTOS|CLASSIFICA|PROPOSTAS|LOTE\b|ITEM\b|Item Data|Data\/Hora|Mensagens|Hist[oó]rico)/i.test(t) || (RE_TEMPO.test(t) && !RE_CNPJ.test(t) && !/Sistema|Fornecedor/.test(t)))) secao = null;
    if (secao) {
      const m = RE_CNPJ.exec(t);
      if (m) {
        const c = m.slice(1, 6).join('');
        const detalhe = t.slice(m.index + m[0].length).replace(/^[\s\d.,%]*(Sim|Não|Nao)?\s*/, '').trim();
        // na tabela do Portal de Compras Públicas o "Detalhe" é a descrição do item, não o motivo
        add({ empresa: nomeDoCnpj.get(c) || t.slice(0, m.index), cnpj: c, tipo: secao, motivo: /[a-z]{4}/.test(detalhe) && !/^Item\b/i.test(detalhe) ? detalhe : '' });
      }
      continue;
    }
    // 2) "O fornecedor X foi inabilitado para o item 0024 pelo pregoeiro." / "… foi inabilitado no processo."
    // 6) classificação final (Portal de Compras Públicas): "3º EMPRESA 40.543.463/0001-14 Desclassificado 140.990,00"
    let m = /^(?:\d+º\s+)?(.+?)\s+(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\s+(Desclassific?ado|Inabilitado|Rejeitado)\b/i.exec(t);
    if (m) { add({ empresa: m[1], cnpj: cnpjDe(m[2]), tipo: tipoDe(m[3]) }); continue; }
    // 7) "Fornecedor: EMPRESA - CNPJ/CPF: …" + e-mail/telefone + "Avaliação da proposta: Desclassificado" + (motivo) — Licitar Digital
    m = /^Fornecedor:\s*(.+?)\s*-\s*CNPJ\/CPF:\s*(\S+)/i.exec(t);
    if (m) {
      const bloco = linhas.slice(i + 1, i + 4);
      const av = bloco.findIndex((x) => /Avalia[cç][aã]o da proposta:\s*(Desclassific|Inabilit|Recusad)/i.test(x));
      if (av >= 0) {
        const em = /Email:\s*(\S+@\S+)/i.exec(bloco.join(' ')), tel = /Telefone:\s*([()\d\s-]{8,})/i.exec(bloco.join(' '));
        const partes = [];
        for (let k = i + 2 + av; k < Math.min(linhas.length, i + 16); k++) {
          const x = linhas[k].replace(/Data\/hora de envio \S+ \S+\s*/i, '');
          if (/^(Descri[cç][aã]o|Fornecedor:|Lote \d)/i.test(x)) break;
          partes.push(x); if (/\)\s*$/.test(x)) break;
        }
        add({ empresa: m[1], cnpj: cnpjDe(m[2]), tipo: tipoDe(bloco[av]), motivo: partes.join(' ').replace(/^\(|\)$/g, ''), email: em?.[1] || '', telefone: tel?.[1]?.trim() || '' });
      }
      continue;
    }
    // 8) "Fornecedor X, CNPJ … teve a proposta desclassificada, melhor lance: … Motivo: …"
    m = /Fornecedor (.+?),\s*CNPJ\s*([\d.\/\s-]{14,22})\s*teve a proposta\s*(desclassificad|inabilitad|recusad)?/i.exec(t);
    if (m) {
      const bloco = [t, linhas[i + 1] || ''];
      const st = m[3] || (/(desclassificad|inabilitad|recusad)/i.exec(bloco[1]) || [])[1];
      if (st) {
        const km = bloco.findIndex((x) => /Motivo:/i.test(x));
        add({ empresa: m[1], cnpj: cnpjDe(m[2]), tipo: tipoDe(st), motivo: km >= 0 ? motivoA(linhas, i + km, bloco[km].replace(/^.*?Motivo:\s*/i, '')) : '' });
        const ml = /melhor lance:\s*(R\$\s*[\d.]+,\d{2,4})/i.exec(bloco.join(' '));
        const reg = [...porNome.values()].find((x) => x.cnpj === cnpjDe(m[2]));
        if (ml && reg && !reg.lanceTexto) reg.lanceTexto = valorReais(ml[1]);
        continue;
      }
    }
    m = /O fornecedor (?!que\b)(.+?) foi (inabilitad|desclassificad)\w*(?: para o item (\d+)| no processo| do processo)?/i.exec(t);
    if (m) {
      const prox = linhas[i + 1] || '', prox2 = linhas[i + 2] || '';
      const lm = [prox, prox2].findIndex((x) => /Motivo:/i.test(x));
      const motivo = lm >= 0 ? motivoA(linhas, i + 1 + lm, [prox, prox2][lm].replace(/^.*?Motivo:\s*/i, '')) : '';
      add({ empresa: m[1], tipo: tipoDe(m[2]), motivo, item: m[3] || null });
      continue;
    }
    // 3) "X desclassificado. Motivo: …" / "X inabilitado. Motivo: …"
    m = /^(?:\d{2}\/\d{2}\/\d{4}[^A-Z]*)?([A-ZÀ-Ú0-9][A-ZÀ-Ú0-9&.,'\- ]{3,120}?)\s+(desclassificad|inabilitad)[oa]s?\.\s*Motivo:\s*(.*)$/.exec(t);
    if (m) { add({ empresa: m[1], tipo: tipoDe(m[2]), motivo: motivoA(linhas, i, m[3]) }); continue; }
    // 4) "foi Desclassificado pelo Pregoeiro! Motivo: …" (sem nome) — o nome costuma vir em outra mensagem
    m = /(?:a|à) empresa ([A-ZÀ-Ú0-9][A-Za-zÀ-ú0-9&.,'\- ]{3,100}?)(?:,|\s+sob\b|\s+\(|\s+CNPJ|\s+foi\b|\s+ser[aá]\b|\s+[eé]\s|\s+encontra|\s+n[aã]o\s)/.exec(t);
    if (m && /desclassific|inabilit/i.test(`${t} ${linhas[i + 1] || ''} ${linhas[i + 2] || ''}`)) {
      const bloco = `${t} ${linhas[i + 1] || ''} ${linhas[i + 2] || ''}`;
      const c = cnpjDe(bloco);
      const pm = /(?:\bpor(?! favor)|\bpois|tendo em vista|em raz[aã]o de|considerando)\s+(.{10,300}?)(?:\.\s|$)/i.exec(bloco.replace(/\s+/g, ' '));
      add({ empresa: m[1], cnpj: c, tipo: tipoDe(bloco), motivo: pm ? pm[1] : '' });
      continue;
    }
    // 5) parecer: "INABILITADA TECNICAMENTE. motivo" / "DESCLASSIFICADA. motivo" — empresa = último cabeçalho com CNPJ acima
    m = /^(INABILITADA|DESCLASSIFICADA)\b[^.]*\.\s*(.*)$/i.exec(t);
    if (m) {
      for (let k = i - 1; k >= Math.max(0, i - 80); k--) {
        if (/^CNPJ\s*:/i.test(linhas[k])) continue; // cabeçalho de página com o CNPJ do órgão
        const c = cnpjDe(linhas[k]);
        if (c && ignorados.has(c)) continue;
        if (c) { add({ empresa: nomeDoCnpj.get(c) || linhas[k].slice(0, RE_CNPJ.exec(linhas[k]).index), cnpj: c, tipo: tipoDe(m[1]), motivo: motivoA(linhas, i, m[2]) }); break; }
      }
    }
  }
  // completa o CNPJ pelo nome (mapa construído das tabelas)
  const nomes = [...nomeDoCnpj.entries()].map(([c, n]) => [c, norm(n)]);
  for (const r of porNome.values()) {
    if (r.cnpj) continue;
    const k = r.chave;
    const achado = nomes.find(([, n]) => n && k && (n === k || ((n.startsWith(k) || k.startsWith(n)) && Math.min(n.length, k.length) >= 8)));
    if (achado) r.cnpj = achado[0];
  }
  // lances: em cada item/lote, o valor de cada CNPJ → posição da desclassificada na disputa
  const blocos = lancesPorBloco(linhas, ignorados);
  for (const r of porNome.values()) {
    if (!r.cnpj) continue;
    let melhor = null;
    for (const b of blocos) {
      const v = b.get(r.cnpj);
      if (v == null || b.size < 2) continue;
      const outros = [...b.entries()].filter(([c]) => c !== r.cnpj).map(([, x]) => x);
      const posicao = 1 + outros.filter((x) => x < v - 0.005).length;
      const menorOutro = Math.min(...outros);
      if (!melhor || posicao < melhor.posicao || (posicao === melhor.posicao && v / menorOutro < melhor.lance / melhor.menorOutro)) melhor = { lance: v, posicao, participantes: b.size, menorOutro, item: b.rotulo || '' };
    }
    if (!melhor && r.lanceTexto) melhor = { lance: r.lanceTexto, posicao: null, participantes: null, menorOutro: null };
    if (melhor) Object.assign(r, melhor);
  }
  // registros sem nome útil saem; motivo genérico fica como está
  return [...porNome.values()].filter((r) => nomeValido(r.empresa) || r.cnpj)
    .map(({ chave, lanceTexto, ...r }) => ({ lance: null, posicao: null, participantes: null, menorOutro: null, item: '', ...r, motivo: r.motivo.replace(/\s+/g, ' ').trim() }));
}

// valor em reais com 2 casas ("1.153.359,33", "R$149,79"); percentuais e diferenças com 4 casas ficam de fora
const RE_DINHEIRO = /(?:R\$\s*)?(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d{1,9}),(\d{2,4})(?![\d%])/g;
export const valorReais = (s) => { const m = /^(\d{1,3}(?:\.\d{3})+|\d+),(\d{2,4})$/.exec(String(s).replace(/R\$\s*/, '').trim()); return m ? Number(`${m[1].replace(/\./g, '')}.${m[2]}`) : null; };
// começo de um novo item/lote: tabela de propostas do Portal, "Item: 1", "LOTE 0001 - ITEM 0002", lances enviados…
const RE_BLOCO = /^(Item:\s*\d|LOTE\s+\d+\b|ITEM\s+\d+\s*[-–]|Fornecedor CNPJ\/CPF|Classif\.\s+C[oó]digo|Lances Enviados|Lote\s+\d+\s*$)/i;

/** Em cada bloco (item ou lote), o menor valor que cada CNPJ aparece oferecendo na mesma linha */
function lancesPorBloco(linhas, ignorados) {
  const blocos = [];
  let atual = new Map(), rotulo = '';
  const fechar = () => { if (atual.size) blocos.push(atual); atual = new Map(); };
  let colunas = false; // tabela "Oferta Inicial | Oferta Final | Dif.(%)" (Digifred): o lance é a 2ª coluna
  for (const t of linhas) {
    if (RE_BLOCO.test(t) && !/^LOTE\s+\d+\s*-\s*ITEM/i.test(t) || /^LOTE\s+\d+\s*-\s*ITEM/i.test(t) && atual.size) { fechar(); if (!/Oferta/i.test(t)) colunas = false; }
    if (/Oferta Inicial\s+Oferta Final/i.test(t)) { colunas = true; continue; }
    // qual item/lote está sendo disputado (para mostrar "lance no item 12")
    const ri = /^(?:LOTE\s+(\d+)\s*[-–]\s*)?(ITEM|LOTE)\s*:?\s*(\d+)/i.exec(t);
    if (ri && RE_BLOCO.test(t)) rotulo = `${ri[2].toLowerCase()} ${Number(ri[3])}${ri[1] && ri[2].toUpperCase() === 'ITEM' ? ` do lote ${Number(ri[1])}` : ''}`;
    const m = RE_CNPJ.exec(t);
    if (!m) continue;
    const c = m.slice(1, 6).join('');
    if (ignorados.has(c)) continue;
    const limpar = (x) => x.replace(RE_CNPJ_G, ' ').replace(/\d{2}\/\d{2}\/\d{4}/g, ' ').replace(/\d{2}:\d{2}(:\d{2})?/g, ' ');
    const nums = (x) => [...limpar(x).matchAll(RE_DINHEIRO)].map((y) => Number(`${y[1].replace(/\./g, '')}.${y[2]}`)).filter((v) => v >= 0.01);
    let v;
    if (colunas) { const d = nums(t.slice(m.index + m[0].length)); v = d.length >= 2 ? d[1] : d[0]; }
    else { const d = nums(t); v = d.length ? Math.min(...d) : undefined; } // lance unitário < valor total
    if (!(v > 0)) continue;
    if (!atual.size) atual.rotulo = rotulo;
    if (!atual.has(c) || v < atual.get(c)) atual.set(c, v);
  }
  fechar();
  return blocos;
}

export const temCnpj = (t) => RE_CNPJ_G.test(t);

/* ---------- Linha do tempo da ata de sessão (recursos, reclassificações, adjudicação) ---------- */
const RE_EVENTO = /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}:\d{2}:\d{2}\s+(DESCLASSIFICA[ÇC][ÃA]O DE PARTICIPANTE|INABILITA[ÇC][ÃA]O DE PARTICIPANTE|RECURSO MANIFESTADO|RECURSO REGISTRADO|RECURSO JULGADO|RECLASSIFICA[ÇC][ÃA]O DE PARTICIPANTE|CONTRA-RAZ[ÃA]O REGISTRADA|ADJUDICA[ÇC][ÃA]O|HOMOLOGA[ÇC][ÃA]O)\b\s*(.*)$/i;
const NOME_EVENTO = { DESCLASSIFICACAO: 'desclassificação', INABILITACAO: 'inabilitação', 'RECURSO MANIFESTADO': 'recurso (intenção)', 'RECURSO REGISTRADO': 'recurso', 'RECURSO JULGADO': 'recurso julgado',
  RECLASSIFICACAO: 'reclassificação', 'CONTRA-RAZAO REGISTRADA': 'contrarrazão', ADJUDICACAO: 'adjudicação', HOMOLOGACAO: 'homologação' };
const semAcento = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
/** Eventos da ata de sessão no formato "dd/mm/aaaa hh:mm:ss EVENTO …" (BLL, Lance Eletrônico etc.). Sem repetidos, na ordem da ata. */
export function lerEventos(linhasEntrada) {
  const linhas = linhasEntrada.map((l) => String(typeof l === 'string' ? l : l.texto || '').trim());
  const eventos = [], vistos = new Set();
  for (let i = 0; i < linhas.length; i++) {
    const m = RE_EVENTO.exec(linhas[i]);
    if (!m) continue;
    const corpo = [m[3]];
    for (let j = i + 1; j < linhas.length && !/^\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}/.test(linhas[j]) && corpo.join(' ').length < 900; j++) corpo.push(linhas[j]);
    const chaveTipo = semAcento(m[2]).replace(/ DE PARTICIPANTE$/, '');
    const texto = corpo.join(' ').replace(/\(https?:[^)]*\)/g, '').replace(/\s+/g, ' ').trim();
    const k = `${m[1]}|${chaveTipo}|${texto.slice(0, 120)}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    eventos.push({ data: m[1], evento: NOME_EVENTO[chaveTipo] || chaveTipo.toLowerCase(), texto: texto.slice(0, 600) });
  }
  return eventos;
}
/** Os eventos que falam da empresa (pelo nome); o recurso julgado que cita a empresa também entra */
export function eventosDaEmpresa(eventos, empresa) {
  const nome = semAcento(empresa).replace(/\b(LTDA|EPP|ME|S\/?A|EIRELI|MEI|EM|DE|DA|DO|E)\b/g, ' ').replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((p) => p.length > 2).slice(0, 3).join(' ');
  if (nome.length < 5) return [];
  const limpa = (s) => semAcento(s).replace(/\b(LTDA|EPP|ME|S\/?A|EIRELI|MEI|EM|DE|DA|DO|E)\b/g, ' ').replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ');
  return eventos.filter((e) => limpa(`${e.texto}`).includes(nome));
}
