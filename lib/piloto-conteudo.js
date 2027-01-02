// Conteúdo educativo do piloto automático de marketing: dicas curtas sobre licitações.
// Regras da marca: só informação geral e correta; sem preço, sem percentual de êxito, sem depoimento, sem número de clientes e sem prometer resultado.
export const FONE = '(48) 3519-0231';
export const HASHTAGS = '#licitações #licitaçõespúblicas #pregão #vendaraogoverno #govimport';

export const DICAS = [
  { id: 'comecar', titulo: 'Quer vender para o governo? Comece por aqui', pontos: ['Tenha CNPJ ativo e atividade (CNAE) compatível com o que vai vender', 'Cadastre a empresa no SICAF e nos portais de compras', 'Acompanhe as licitações do seu ramo todos os dias', 'Proponha com base em preços que o governo já pagou'], fecho: 'Nós cuidamos dessas etapas para você.' },
  { id: 'documentos', titulo: 'Documentos que quase toda licitação pede', pontos: ['Certidões de regularidade fiscal: federal, estadual e municipal', 'FGTS (CRF) e certidão trabalhista (CNDT)', 'Contrato social e documentos dos sócios', 'Balanço e atestados técnicos, quando o edital exigir'], fecho: 'Certidão vencida pode tirar a empresa da disputa.' },
  { id: 'dispensa', titulo: 'Dispensa de licitação: o que é?', pontos: ['É uma compra direta, sem pregão, prevista em lei', 'Costuma ter prazo curto para enviar a proposta', 'Boa porta de entrada para empresas pequenas', 'Cada caso segue as regras do aviso publicado'], fecho: 'Acompanhe os avisos todos os dias.' },
  { id: 'preco', titulo: 'Antes de propor, pesquise o preço', pontos: ['O PNCP mostra o que o governo já pagou por itens parecidos', 'Compare a mediana e a faixa de preços, não só o menor valor', 'Some frete, impostos e prazo de entrega ao seu custo', 'Proponha um preço que cabe na sua margem'], fecho: 'Preço sem pesquisa vira prejuízo ou proposta perdida.' },
  { id: 'prazo', titulo: 'Não perca o prazo da proposta', pontos: ['Anote data e hora de encerramento de cada licitação', 'Envie proposta e documentos com antecedência', 'Use alertas para saber das novas licitações do seu ramo', 'Releia o edital antes de cada envio'], fecho: 'Quem chega em cima da hora corre mais risco.' },
  { id: 'me-epp', titulo: 'ME e EPP podem ter vantagens', pontos: ['Alguns itens de menor valor são exclusivos para ME e EPP', 'Há critérios de desempate em favor de micro e pequenas empresas', 'Mantenha o enquadramento e as certidões em dia', 'Veja no edital como cada benefício se aplica'], fecho: 'Cada edital traz as suas regras: leia com atenção.' },
  { id: 'erros', titulo: 'Erros que podem desclassificar a proposta', pontos: ['Documento vencido ou faltando', 'Proposta fora do modelo pedido no edital', 'Marca, modelo ou especificação diferente do item', 'Preço final sem considerar todos os custos'], fecho: 'Uma conferência antes de enviar evita dor de cabeça.' },
  { id: 'pregao', titulo: 'Como funciona o pregão eletrônico', pontos: ['O órgão publica o edital com data e hora da sessão', 'Você envia a proposta e os documentos antes da abertura', 'Na disputa, os lances vão baixando os preços', 'Vence a proposta válida que atende ao critério do edital'], fecho: 'Preparar-se antes é metade da disputa.' },
  { id: 'atestado', titulo: 'Atestado de capacidade técnica: para que serve?', pontos: ['Comprova que a empresa já fez um fornecimento parecido', 'Quem emite é o cliente que recebeu o produto ou serviço', 'O edital diz quais informações o atestado precisa ter', 'Guarde os atestados organizados para reaproveitar'], fecho: 'Comece a juntar os seus desde já.' },
  { id: 'readequada', titulo: 'Ganhou a disputa? Falta a proposta readequada', pontos: ['Depois dos lances, o preço final precisa ser ajustado item a item', 'A soma dos itens tem de bater com o valor final', 'Erro de cálculo pode levar à recusa da proposta', 'Nós montamos essa readequação para você'], fecho: 'Prazo curto: não deixe para a última hora.' },
  { id: 'importacao', titulo: 'Produtos importados também vendem ao governo', pontos: ['Importar pode ser alternativa para itens com preço competitivo', 'Frete, impostos e taxas precisam entrar na conta', 'Confira se o edital aceita o produto e pede garantia ou assistência', 'Planeje o prazo de chegada antes de propor'], fecho: 'Somos assessoria em licitações e importação.' },
  { id: 'pos', titulo: 'Depois de vencer: não esqueça do pós-licitação', pontos: ['Guarde a ata e o contrato assinados', 'Cumpra o prazo de entrega combinado', 'Emita a nota fiscal conforme o contrato', 'Fique atento a reajuste e reequilíbrio, quando previstos'], fecho: 'Entregar bem abre portas para as próximas compras.' },
];

const NUMEROS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣'];
/** Legenda da dica (só o texto da própria dica + chamada para o WhatsApp oficial) */
export function legendaDica(d) {
  return `💡 ${d.titulo}\n\n${d.pontos.map((p, i) => `${NUMEROS[i]} ${p}`).join('\n')}\n\n${d.fecho}\n\nPrecisa de ajuda com licitações? Fale com a gente.\n💬 WhatsApp: ${FONE}\n\n${HASHTAGS}`;
}
