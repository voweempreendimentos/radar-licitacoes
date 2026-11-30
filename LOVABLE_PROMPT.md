# Radar Licitações — especificação completa para recriar no Lovable

> Como usar: o Lovable trabalha melhor em etapas. Cole primeiro a seção **"Prompt inicial"**, depois mande
> as **Fases 1 a 8**, uma por vez, testando cada uma antes de seguir. As seções de **Regras de negócio**
> e **Integrações** são referência: cole o trecho correspondente junto com a fase que usa.

---

## Prompt inicial (cole primeiro)

Crie o **Radar Licitações**, um SaaS em português do Brasil para empresas que vendem para o governo.
Ele busca licitações abertas no PNCP (Portal Nacional de Contratações Públicas), envia alertas, organiza
documentos da empresa, monta orçamentos de obras com BDI e proposta readequada, e faz análise de mercado
(preços pagos, concorrência, itens desertos).

Stack: React + TypeScript + Tailwind + shadcn/ui, Supabase (Auth, Postgres, Storage, Edge Functions,
pg_cron). Visual limpo e profissional: fundo cinza-claro, cards brancos com borda suave, cor principal
verde-petróleo (#0f766e), fonte Inter, ícones lucide. Layout com barra lateral fixa (desktop) e menu
recolhível (celular). Todos os valores em R$ no formato brasileiro (1.234,56) e datas dd/mm/aaaa.

Menu lateral:
- **Explorar:** Painel, Buscar licitações, Vencendo hoje, Perto de você, Por estado, Por modalidade, Por valor, Análise de mercado
- **Minha área:** Favoritos, Alertas, Documentos, Orçamento, Assistente de lances, Minha conta, Planos, Administração (só admin)
- Rodapé: "Dados públicos do PNCP, atualizados a cada 3 horas" · Sobre · Termos · Privacidade

Páginas públicas: página de apresentação (landing), Termos de Uso, Política de Privacidade (LGPD), login,
cadastro com aceite obrigatório dos Termos, "esqueci minha senha".

---

## Fase 1 — Banco de dados e base de licitações

**Tabelas principais (Supabase/Postgres):**

- `licitacoes` (cópia local das abertas): id (= numeroControlePNCP), uf, ibge, municipio, modalidade_id,
  objeto, orgao, orgao_cnpj, ano, sequencial, publicacao, abertura, encerramento, valor, link_pncp, dados (jsonb), sync_id.
  Índice de texto (tsvector em português, sem acento — use `unaccent`) sobre objeto + orgao + municipio.
- `itens` (itens das licitações abertas): licitacao_id, numero, descricao, quantidade, unidade, valor_unitario.
  Índice de texto na descrição. `itens_status`: licitacao_id, quantidade, buscado_em.
- `config` (chave/valor) para guardar última sincronização etc.

**Sincronização (Edge Function + pg_cron a cada 3 h):**
- API de busca do PNCP (rápida): `GET https://pncp.gov.br/api/search/?q=&tipos_documento=edital&status=recebendo_proposta&ordenacao=-data&uf=SP&pagina=1&tam_pagina=100`
  - Limite: pagina × tam_pagina ≤ 10.000. Se uma UF passar disso, dividir por modalidade (`modalidades=6` etc.).
  - Campos usados: numero_controle_pncp, title, description (objeto), orgao_cnpj, orgao_nome, ano, numero_sequencial,
    uf, municipio_nome, codigo_ibge, modalidade_licitacao_id/nome, data_publicacao_pncp, data_inicio/fim_recebimento_propostas,
    valor_global, esfera_nome, situacao_nome, srp, cancelado, tem_resultado.
  - Link do edital: `https://pncp.gov.br/app/editais/{cnpj}/{ano}/{sequencial}`.
- Sincroniza UF por UF (27), com novas tentativas (o PNCP é instável: 4–6 tentativas com espera crescente, timeout 45 s).
  Guarda progresso para retomar; UF que falhar é refeita em 10 min.
- O que não veio na rodada saiu das abertas; licitações com encerramento já passado (horário de Brasília) são removidas —
  **antes de remover, copie para a fila `acompanhar`** (Fase 7).
- **Indexação de itens** (outra função, quando a sincronização não está rodando): para cada licitação aberta sem itens,
  `GET https://pncp.gov.br/api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{seq}/itens?pagina=1&tamanhoPagina=500`.
  Guardar descrição (até 400 caracteres). Se o valor da licitação vier vazio, preencher com a soma dos itens.
  Pausar se o banco estiver perto do limite de espaço.

**Painel (home logada):** cartões com abertas agora, vencendo hoje, publicadas hoje, encerradas (contagem via API de
busca com status=encerradas) e mapa/lista de contagem por UF.

---

## Fase 2 — Busca, filtros e detalhe

- **Busca:** palavra-chave (ignora acentos e maiúsculas) no objeto **ou nos itens** (checkbox "procurar também nos itens"),
  filtros: UF, município, modalidade, faixa de valor, prazo (encerra até), situação; ordenação por publicação, prazo ou valor.
  Mostrar quais itens bateram com a busca. Se a base local estiver vazia, consultar a API de busca do PNCP direto.
- **Atalhos:** Vencendo hoje; Por estado (grade das 27 UFs com contagem); Por modalidade; Por valor (faixas);
  **Perto de você** (geolocalização do navegador + raio em km, usando coordenadas dos 5.571 municípios por código IBGE —
  base pública kelvins/municipios-brasileiros).
- **Detalhe da licitação:** dados do órgão, prazos, valor, modalidade, botão "Ver no PNCP", lista de itens (com preço de
  referência) e documentos do edital: `GET .../compras/{ano}/{seq}/arquivos` (título, tipo, url, data).
- Botões: favoritar, criar alerta com esses filtros, analisar mercado, montar orçamento, criar planilha de lances.

---

## Fase 3 — Contas, planos, alertas, favoritos

- Supabase Auth (e-mail + senha). Tabela `perfis`: nome, plano ('gratis'|'pro'), is_admin, whatsapp, callmebot_key,
  empresa (jsonb: razao, cnpj, endereco, cidade, telefone, email, representante, banco, validade da proposta).
  O **primeiro usuário cadastrado vira administrador**.
- Aceite dos Termos: tabela `aceites` (usuario, versao, data, ip). Se a versão dos Termos mudar, mostrar aviso
  "Atualizamos nossos Termos — Li e concordo".
- **Planos:**
  | | Grátis | Pro (R$ 49/mês) |
  |---|---|---|
  | Alertas | 2 | 50 |
  | WhatsApp | não | sim |
  | Documentos | 10 | 300 |
  | Planilhas de lance | 3 | 200 |
  | Orçamentos | 3 | 200 |
  Troca de plano manual pelo admin (pagamento automático fica para depois: Asaas ou Mercado Pago).
- **Favoritos:** salva a licitação (cópia dos dados), lista com prazo.
- **Alertas:** filtros (palavra-chave, UF, modalidade, valor mín/máx), canais e-mail e/ou WhatsApp (Pro, via CallMeBot),
  e a opção **"Avisar também itens desertos ou fracassados"** (exige palavra-chave). Ao criar, tudo que já está aberto
  conta como visto — só avisa novidades. Tabela `alertas_vistos` (alerta_id, licitacao_id). Verificar depois de cada
  sincronização. E-mail com lista (título, órgão, cidade/UF, objeto, valor, prazo, link). Envio de e-mail por Resend ou SMTP.
- **Minha conta:** dados, troca de senha, WhatsApp, dados da empresa (usados no PDF da proposta), excluir conta (LGPD).
- **Administração:** lista de usuários, trocar plano, gerar link de redefinição de senha, status da sincronização,
  % de itens indexados, espaço em disco, status do histórico, botão "Atualizar agora".
- Segurança: RLS em todas as tabelas do usuário; limite de tentativas de login (conta só falhas); limite de pedidos
  de recuperação de senha.

---

## Fase 4 — Documentos da empresa

- Upload (PDF, imagem, Office, ZIP — até 15 MB) no Supabase Storage (bucket privado por usuário).
- Tipos pré-definidos: CND Federal, CND Estadual, CND Municipal, CRF-FGTS, CNDT, Certidão de Falência, Balanço,
  Contrato Social, Atestado de Capacidade Técnica, Registro no CREA/CAU, SICAF, Alvará, outros.
- Campo validade; painel "em dia / vencendo (≤15 dias) / vencido"; aviso por e-mail 15, 7 e 1 dia antes e no vencimento
  (função diária).

---

## Fase 5 — Assistente de lances (NÃO dá lances automaticamente)

- Planilha de lance por licitação: importa os itens da licitação; para cada item o usuário informa custo e **preço mínimo**.
- Painel da sessão: para cada item, digitar o melhor lance atual → o sistema sugere o próximo lance (decremento
  configurável em R$ ou %) e mostra **"não cubra"** quando ficaria abaixo do mínimo.
- Registro de lances (histórico), exportação CSV, lembrete por e-mail antes da sessão (função a cada 5 min).

---

## Fase 6 — Orçamento de obras e proposta readequada

Aba própria "Orçamento" com lista de orçamentos e área para **arrastar o edital (PDF ou ZIP)**.
Dentro de um orçamento, abas: **Painel · Edital · Planilha · BDI · Proposta readequada**.

**Leitura automática do pacote do edital** (Edge Function; use pdfjs para extrair texto com posição x/y, jszip, xlsx/exceljs):
- Abre ZIPs (inclusive um nível de ZIP dentro de ZIP), lê PDFs, Excel e CSV.
- Escolhe o PDF do edital pelo nome (contém "edital" +4; "estudo", "etp", "matriz", "memorial", "projeto", "art",
  "orçamento", "bdi", "composi", "cotação" −3).
- Do edital extrai: modalidade e número, objeto, órgão, data da sessão, valor estimado, critério de julgamento,
  modo de disputa, garantia, capital mínimo, BDI do edital e as **exigências de habilitação** (comparadas com a pasta
  Documentos: "está na sua pasta" / "não está").
- **Planilha orçamentária** em PDF: tabela lida pela posição das colunas (cabeçalho pode ter várias linhas; descrições
  quebram em várias linhas; tabela continua em várias páginas). Colunas: item, código, fonte (SINAPI, ORSE, SEINFRA,
  SICRO, CPOS, próprio…), descrição, unidade, quantidade, **custo sem BDI**, BDI, **preço com BDI**, total.
  Prioridade dos rótulos: "sem BDI"→custo; "com BDI"→preço; quant→quantidade; unid→unidade; descri→descrição.
  Valide a unidade (lista de unidades válidas) para não misturar com a descrição.
- Lê também os anexos: **composição do BDI** (AC, S+G, R, DF, L, PIS, COFINS, ISS, CPRB e o "BDI adotado"),
  **composições de custo unitário** (cabeçalho "COMPOSIÇÃO n … UNID total" e linhas de insumo
  "FONTE CÓDIGO descrição UNID coeficiente preço total") e **cronograma físico-financeiro** (percentual por mês por etapa).
- Avisos de inconsistência do edital: total declarado ≠ soma dos itens; BDI adotado ≠ fórmula; etapa do cronograma
  sem meses; composição cuja soma dos insumos não fecha.
- Também aceita importar planilha Excel/CSV (o usuário confere as colunas reconhecidas) e itens do PNCP.
- PDF digitalizado (imagem) não tem texto: avisar que precisa de OCR.

**BDI (fórmula TCU, Acórdão 2.622/2013):**
`BDI = ((1 + AC + S + R + G) × (1 + DF) × (1 + L)) / (1 − I) − 1`, com I = PIS + COFINS + ISS + CPRB.
Se o edital declarar "BDI adotado", ele prevalece. Mostrar faixas de referência (construção de edifícios,
1º quartil / médio / 3º quartil): AC 3,0/4,0/5,5 · S+G 0,8/0,8/1,0 · R 0,97/1,27/1,27 · DF 0,59/1,23/1,39 ·
L 6,16/7,40/8,96 · BDI total 20,34/22,12/25,00. BDI diferenciado para fornecimento de materiais (opcional).

**Planilha:** preço com BDI = custo × (1 + BDI), 2 casas; alerta de item acima do teto (preço de referência do edital);
curva ABC; botão "Custos pela SINAPI" (preenche custos pelo código a partir da base SINAPI importada pelo admin —
arquivo .xlsx da Caixa por UF/mês/regime desonerado ou não).

**Proposta readequada** — o usuário só informa o **desconto (%)** ou o **valor final (R$)** que ganhou:
- Modo "via custo": aplica o fator ao custo de cada item; preço = arredondar2(custo × (1 + BDI)); nenhum item pode
  passar do teto.
- **Ajuste de centavos** para fechar exatamente o valor final: distribuição gulosa + busca de ±30 centavos nos 3 itens
  de menor quantidade (resolve quantidades fracionadas).
- Composições readequadas: insumos reescalados para fechar o novo custo do item (diferença de centavos no maior insumo,
  preço com 4 casas). Cronograma readequado: valor da etapa = soma dos itens cujo número começa com o da etapa; meses
  pelos percentuais; arredondamento no último mês.
- Avisos: **proposta abaixo de 75% do valor orçado → presunção de inexequibilidade (Lei 14.133, art. 59, §4º)**;
  preço abaixo do custo direto do edital.
- **PDF completo** (pdf-lib ou pdfkit): cabeçalho com dados da empresa; (1) planilha readequada por etapas com subtotais
  e valor por extenso em português; (2) composição do BDI; (3) composições de custo unitário readequadas;
  (4) cronograma físico-financeiro (valores, %, total e acumulado); assinatura do representante; páginas numeradas.
- **Excel** com 4 abas: Proposta readequada, BDI, Composições, Cronograma.
- Atalho na aba Edital: "Ganhou? Informe o desconto ou o valor final → Gerar proposta em PDF".

---

## Fase 7 — Análise de mercado (3 abas)

**Aba 1 — Preços e concorrência** (por produto, ex.: "papel A4"; aceita exclusões: `papel A4 -verge`):
- Busca licitações **encerradas** na API de busca (status=encerradas, q=produto), lê os itens de cada uma, filtra os que
  contêm todas as palavras, e para os homologados busca o resultado:
  `GET .../compras/{ano}/{seq}/itens/{numeroItem}/resultados` (valorUnitarioHomologado, quantidadeHomologada,
  valorTotalHomologado, nomeRazaoSocialFornecedor, niFornecedor, porteFornecedorId 1=ME 2=EPP 3=Demais, dataResultado).
  **Nunca mostrar CPF de pessoa física** (substituir por identificador anônimo — LGPD).
- Mostra: preço pago por unidade (unidades separadas e normalizadas: un/und/unid→unidade, cx→caixa, pct→pacote, rs→resma…)
  com mediana, faixa entre 1º e 3º quartil, média sem extremos (descarta fora de 1,5×IQR), mínimo/máximo, desconto
  médio sobre o estimado; quem compra (órgãos); quem vende (vencedores); por UF; preço pago por mês (mediana);
  tabela dos preços pagos; exportar CSV; comparação com o preço de referência das licitações abertas.
- **Situação dos itens** (campo situacaoCompraItem: 1 em andamento, 2 homologado, 3 cancelado, 4 deserto,
  5 fracassado) e % exclusivo ME/EPP (tipoBeneficio 1 ou 3).
- **Nível de concorrência estimado** (o PNCP não publica nº de participantes) — soma de pontos:
  - desconto mediano < 5% → +2; < 12% → +1; ≥ 25% → −2; entre 12% e 25% → −1
  - ≥ 30% dos itens com desconto < 3% (com ≥ 8 itens) → +1 ("em muitas compras houve um só interessado")
  - desertos+fracassados ≥ 15% → +2; ≥ 5% → +1; senão 0
  - com ≥ 8 preços: ≤ 3 vencedores distintos → +1; maior vencedor ≥ 40% → +1; senão −1 ("mercado pulverizado")
  - total ≥ 3 → **Baixa**; ≥ 0 → **Média**; < 0 → **Alta**. Mostrar a lista de motivos e o aviso de que é estimativa.
- Lista dos itens desertos/fracassados do produto.
- Se a base histórica (abaixo) tiver ≥ 20 preços do produto, responder na hora pela base, com botão "Atualizar com o PNCP".
- A análise roda em segundo plano com barra de progresso (leva 20 s a 2 min ao vivo). Nova análise cancela a anterior.

**Aba 2 — Mais comprados agora:** ranking dos produtos nas licitações **abertas** (tabela `itens`), por UF, ordenável por
nº de licitações, valor estimado (quantidade × preço de referência) ou nº de órgãos. Agrupa pela "chave do produto" =
2 primeiras palavras relevantes da descrição, ignorando acentos, números e palavras como de/da/para/com/tipo/marca/
aquisição/fornecimento/contratação/empresa/especializada. Mostrar exemplo de descrição, preço de referência mediano
e unidade, próximo prazo, botões "Analisar preços" e "Ver licitações". Cache de 1 h.

**Aba 3 — Desertas e fracassadas:** itens que ficaram sem vencedor (produto opcional, UF). Mostra cartões (desertos,
fracassados, "já abertas de novo"), produtos que mais ficam sem vencedor, tabela com órgão, item, quantidade, valor
estimado, situação, benefício ME/EPP e coluna **"Repetição"**: se o mesmo órgão (CNPJ) tem licitação aberta com item
de mesmas palavras → "Aberta de novo" com link. Lê da base (últimos 60 dias) ou "Varrer o PNCP agora". Botão
"Me avise das próximas" → cria alerta com a opção de desertas.

**Histórico de resultados (função a cada 10 min + tabelas):**
- `acompanhar` (licitacao_id, dados resumidos, tentativas, proxima): licitações que saíram das abertas.
  Primeira leitura 3 dias após encerrar; se ainda houver itens em andamento, de novo aos 10 e aos 30 dias. Máx. 60 mil na fila.
- Por rodada: até 50 licitações e 150 consultas de resultado (o PNCP só dá resultado item a item; priorize itens de maior valor).
- `desertas` (item deserto/fracassado com órgão, UF, valor, benefício, link, data) — retenção 12 meses.
- `precos` (preço homologado + vencedor) — retenção 24 meses, único por (licitação, item, fornecedor).
- Depois de cada rodada, disparar os alertas de desertas (guardar em cada alerta o último id de deserta já avisado).

---

## Fase 8 — Landing, Termos e Privacidade

- Landing: título "Todas as licitações do Brasil em um só lugar", busca rápida, números ao vivo (abertas agora,
  vencendo hoje), seções de recursos (busca, alertas, análise de mercado, orçamento e proposta, documentos,
  assistente de lances), "como funciona" em 3 passos, planos, perguntas frequentes, botão "Comece grátis, sem cartão".
- Termos de Uso e Política de Privacidade (LGPD): dados públicos do PNCP; o sistema não dá lances automáticos;
  cálculos de orçamento devem ser conferidos pelo usuário; exclusão de conta a qualquer momento; contato do encarregado.

---

## Observações importantes para o Lovable

- O PNCP é **instável**: toda chamada precisa de timeout, várias tentativas e mensagens amigáveis
  ("O PNCP não respondeu agora. Tente de novo em alguns minutos.").
- Não usar a API de consulta antiga do PNCP (`/api/consulta/...`) para listar abertas — leva ~18 s por página;
  use a API de busca (`/api/search/`).
- Horários do PNCP são de Brasília (UTC−3), sem fuso no texto.
- Trabalhos longos (sincronização, indexação de itens, histórico, leitura de PDF grande) devem rodar em Edge Functions
  agendadas com pg_cron, em lotes, nunca no navegador.
- Espaço: itens e histórico crescem rápido (centenas de MB). Planeje o plano do Supabase e as retenções.
- Segredos (chave do e-mail, CallMeBot) só em variáveis de ambiente do Supabase, nunca no código.
