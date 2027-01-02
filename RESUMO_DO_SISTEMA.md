# Radar Licitações — resumo do sistema

Documento para quem vai manter ou evoluir o sistema. Não contém dados de clientes, senhas,
chaves nem informações da empresa: esses ficam só nas variáveis de ambiente do servidor.

**Em uma frase:** site que reúne as licitações públicas do Brasil a partir do PNCP e ajuda empresas
a encontrar oportunidades, receber alertas, analisar preços pagos pelo governo, manter documentos
de habilitação em dia e calcular lances.

---

## 1. Estado atual

| Item | Situação |
|---|---|
| Publicação | No ar no Railway (Docker + volume persistente), deploy automático a cada `git push` na `main` |
| Testes automáticos | `npm test` (157 testes sem rede, ~25 s), `npm run test:telas` (33 telas no navegador, computador e celular), `npm run test:smoke` (ponta a ponta na API; aceita o endereço publicado), `npm run check` (sintaxe) e `npm run test:coverage` (cobertura: ~60% das linhas) |
| Testes de tela | Roteiros com navegador real (Playwright) cobrindo todas as páginas: todos passando, exceto o roteiro de administração, que não foi rodado no servidor por depender da conta de administrador |
| Base de licitações | ~39 mil licitações abertas, atualizadas a cada 3 h |
| Índice de itens | Parado em ~72% por falta de disco (ver Pendências) |
| E-mail (SMTP) | **Não configurado** no servidor — alertas, avisos e "esqueci minha senha" não enviam |

---

## 2. Funcionalidades

- **Painel**: "Seu negócio hoje" (administrador: funil para hoje, quem respondeu, reajustes a receber,
  e-mails do dia, carteira de clientes e mensalidades), próximos 7 dias da agenda e as licitações **dos estados
  escolhidos** (abertas, valor em disputa, vencendo, publicadas, as maiores fechando e as maiores novas, favoritos
  fechando). "Abertas por estado" pode ser recolhido. Valores acima de R$ 150 mi ficam fora das somas/rankings
  (quase sempre erro de digitação no PNCP).
- **Agenda** (calendário do mês e lista): licitações de cada cliente (data das propostas, com a situação:
  acompanhando, preparando, enviada, ganhou, perdeu), prazos dos trabalhos, documentos dos clientes vencendo,
  cobranças das mensalidades e reuniões/próximos passos do funil; filtro por cliente. Licitação entra na agenda
  pelo botão "Pôr na agenda do cliente" nos detalhes ou pela ficha do cliente (aba Licitações → "Agenda").
- **Confiança do reajuste** (alta / média / baixa) em cada contrato do Reequilíbrio, com os motivos: índice lido
  no PDF ou confirmado, data-base conhecida, órgão que publica termos aditivos, anos sem reajuste publicado, risco de
  preclusão (prorrogado sem pedir), vigência acabando, valor fora da realidade, variação pequena. Lista ordenada por
  confiança; painel e Raio-X somam só alta/média.
- **Raio-X da empresa** (Prospecção): contratos da empresa no PNCP (pelo CNPJ), quais têm reajuste a receber
  (botão "Levar para o Reequilíbrio"), licitações abertas no ramo dela (CNAE ou palavras dos contratos) e
  mensagem pronta oferecendo propostas e o pedido de reajuste.
- **Contrato de prestação de serviços** (Word) em cada cartão da Prospecção: contratada = Minha conta → Dados
  da empresa; contratante pela Receita; honorários de êxito; campos que faltam em amarelo.
- **Busca**: palavra-chave (ignora acentos), no objeto **ou nos itens**; filtros por UF, município,
  modalidade, situação, faixa de valor e prazo; ordenação por data, prazo ou valor.
- **Vencendo hoje, por estado, por modalidade, por valor, perto de você** (geolocalização do navegador + raio).
- **Detalhe da licitação**: dados do órgão, prazos, itens com preços de referência e documentos do edital (PNCP).
- **Contas**: cadastro com aceite dos Termos, login, troca de senha, "esqueci minha senha" por link
  de uso único (1 h), exclusão da própria conta.
- **Favoritos** e **alertas** por e-mail/WhatsApp (só licitações novas que batem com os filtros).
- **Documentos da empresa**: upload (PDF, imagem, Office, ZIP — até 15 MB) com validade; painel em dia /
  vencendo / vencido; aviso 15, 7, 1 dia antes e no vencimento.
- **Assistente de lances**: planilha de preço mínimo por item (importa itens da licitação), painel da
  sessão que sugere o próximo lance e avisa "não cubra" abaixo do mínimo, registro dos lances, exportação CSV
  e lembrete antes da sessão. **Não dá lances automaticamente.**
- **Orçamento** (aba própria): importa a planilha orçamentária do edital (Excel/CSV, colunas reconhecidas e
  conferidas pelo usuário) ou os itens do PNCP; BDI pela fórmula do TCU com faixas do Acórdão 2.622/2013 e BDI
  diferenciado para materiais; preço com BDI, alerta de item acima do teto, curva ABC; proposta readequada ao valor
  final (desconto linear ou só sobre o BDI) com ajuste de centavos; exportação Excel e PDF (impressão do navegador).
  **Leitura do edital em PDF** (`lib/edital.js`, pdfjs): objeto, órgão, número, sessão, critério, modo de disputa,
  valor estimado, BDI, garantia, capital mínimo, documentos de habilitação (comparados com a pasta Documentos) e a
  planilha orçamentária — lida pela posição das colunas (descrições em várias linhas, tabelas em várias páginas).
  PDF digitalizado (imagem) não tem texto: não há OCR.
  **Leitura da planilha (melhorias da prévia):** `sanearItens` limpa as linhas antes de escolher a fonte (descarta
  cláusulas e lixo de outras tabelas, detecta quando a coluna "preço" é o custo sem BDI, confere qtd × preço = total
  e escolhe, nas linhas que não batem, a leitura que deixa a soma mais perto do estimado, remove linhas impossíveis
  e cópias repetidas da planilha). Cada bloco de páginas seguidas de um PDF vira uma fonte candidata. Excel e
  tabelas do Word passam por `lib/tabela.js` (todas as abas, cabeçalho por colunas típicas, custo × preço c/ BDI,
  resultado das fórmulas). `.docx`/`.xlsx` sem extensão são reconhecidos pelo conteúdo. Na prévia, o valor
  estimado do PNCP é usado para escolher a fonte; a "capa" do PNCP conta como "só o valor global".
  Bancada com 24 editais reais: de ~3 para 8 prévias boas e 4 perto (até 4%); Araranguá continua exato.
  Testes sem rede: `npm test` (`test/*.test.mjs`); telas no navegador: `npm run test:telas` (precisa do Playwright).
  **Pacote do edital** (`lib/pacote.js`): o usuário solta o PDF ou ZIP inteiro; o sistema escolhe o PDF do edital,
  a planilha orçamentária (custo sem BDI e preço com BDI), e lê os anexos (`lib/anexos.js`): **composição do BDI**
  (inclusive o "BDI adotado", que prevalece sobre a fórmula), **composições de custo unitário** (fonte, código,
  coeficiente, preço) e **cronograma físico-financeiro** (percentuais por mês). Avisa inconsistências do edital
  (total declarado ≠ soma dos itens, BDI adotado ≠ fórmula, etapa sem meses, composição que não fecha).
  Ao informar o desconto ou o valor final, **readequa tudo**: preço = custo readequado × (1 + BDI), centavos
  ajustados para fechar o valor exato, composições com insumos reescalados e cronograma recalculado; avisa se
  ficar abaixo de 75% do orçado (Lei 14.133, art. 59 §4º — presunção de inexequibilidade).
  Gera **PDF completo** (planilha por etapas com subtotais, BDI, composições, cronograma, assinatura) e **Excel**
  com 4 abas (Proposta readequada, BDI, Composições, Cronograma).
  **Base SINAPI** (`lib/sinapi.js`): o administrador envia o .xlsx oficial da Caixa (formato antigo por UF ou o
  nacional de 2025 com abas ISD/ICD/CSD/CCD); o orçamento preenche os custos pelo código, por UF/mês/regime.
- **Orçamento de produtos e materiais** (`lib/precos.js`, aba "Produtos e materiais" em Orçamento; rota `#produtos?id=`):
  calculadora de preço de venda para licitação de fornecimento. Configuração da empresa (vira o padrão dos
  próximos): regime (Simples com alíquota efetiva; Lucro Presumido/Real com PIS, COFINS, IRPJ, CSLL, ICMS, ISS e
  crédito de ICMS), DIFAL, despesas (administrativas, comissão, outras), custo financeiro pelo prazo de pagamento do
  órgão (juros compostos), margem e frete (% do custo ou R$/unid.). Por item: custo do fornecedor, IPI, frete e
  margem próprios, valor de referência. Preço = (custo + frete) ÷ [1 − (impostos + despesas + financeiro + margem)];
  preço mínimo = o mesmo sem a margem; mostra a margem vendendo pelo valor do edital e marca prejuízo. Itens do
  PNCP (botão "Calcular preço (produtos)" na licitação) ou colados do Excel. Saídas: proposta de preços em PDF
  (dados da empresa, valor por extenso, validade, entrega, assinatura), Excel com a formação do preço e envio para
  o Assistente de lances (preço mínimo e alvo iguais aos da calculadora).
- **Análise de mercado** (`lib/mercado.js`), 3 abas:
  - **Preços e concorrência**: para um produto, lê licitações encerradas e mostra preços pagos (mediana, faixa
    típica, média sem extremos, desconto sobre o estimado) por unidade, quem compra, quem vence, por UF, preço por
    mês, situação dos itens (homologado/deserto/fracassado/cancelado), % exclusivo ME/EPP e o **nível de
    concorrência estimado** (baixa/média/alta). O PNCP não publica o número de participantes; a estimativa usa
    desconto mediano, % de itens com menos de 3% de desconto, taxa de desertos/fracassados e concentração dos vencedores.
  - **Mais comprados agora**: ranking dos produtos nas licitações abertas (base local de itens), por UF, ordenado
    por nº de licitações, valor estimado ou nº de órgãos. Agrupa pelas 2 primeiras palavras relevantes (`chaveProduto`).
    Cache de 1 h.
  - **Desertas e fracassadas**: varre as encerradas mais recentes (até 300), lista itens desertos/fracassados e
    verifica se o mesmo órgão já tem licitação aberta com o item ("aberta de novo").
  Uma análise por usuário: iniciar outra cancela a anterior.
  - **Histórico de resultados** (`lib/historico.js`): quando uma licitação sai da base de abertas, entra na fila
    `acompanhar`. A cada 10 min (fora da carga principal) o servidor lê os itens de até 50 licitações da fila e guarda
    itens desertos/fracassados (`desertas`) e preços homologados com o vencedor (`precos`, até 150 consultas de
    resultado por rodada; o PNCP só dá resultado item a item). Volta aos 3, 10 e 30 dias se ainda houver itens em
    andamento. Retenção: preços 24 meses, desertas 12 meses. A coleta de preços pausa com menos de
    `HISTORICO_FOLGA_MB` (padrão 150 MB) livres; a de desertas, com menos de 40 MB. As análises feitas pelos usuários
    também alimentam o histórico.
  - Com pelo menos `MERCADO_MIN_LOCAL` (20) preços na base, a análise por produto responde na hora pela base;
    o botão "Atualizar com o PNCP" força a consulta ao vivo. A aba de desertas também lê a base (últimos 60 dias).
- **Alerta de desertas**: opção no alerta ("avisar também itens desertos ou fracassados"), exige palavra-chave;
  enviado por e-mail/WhatsApp logo depois de cada rodada do histórico (colunas `alertas.desertas`, `ultima_deserta`).
- **Prospecção** (`lib/prospeccao.js`, só administrador, menu "Prospecção"): agente que encontra empresas que
  acabaram de vencer obras/serviços de engenharia (concorrência e pregão eletrônico, com resultado, desconto mínimo,
  valor mínimo e, por padrão, contrato ainda não assinado) e prepara a oferta do serviço de proposta readequada.
  Vencedor pelo resultado dos itens no PNCP (só CNPJ; pessoa física é ignorada); contato público pela BrasilAPI
  (telefone em ~90% dos casos; o cadastro público não traz e-mail, que pode ser informado à mão).
  Mensagem pronta para WhatsApp (abre o wa.me para o usuário conferir e enviar) e e-mail (SMTP, limite diário,
  `List-Unsubscribe` e link de descadastro que bloqueia CNPJ e e-mail). **Prévia**: baixa os arquivos do edital no
  PNCP, lê o pacote e cria um orçamento com a proposta readequada no valor vencedor, com selo de qualidade
  (soma dos itens × valor estimado: boa ≤ 2%, revisar ≤ 15%, ruim). Busca automática 1×/dia (`PROSPECCAO_DESLIGADA` desliga).
  Status: novo → contatado → respondeu → cliente / descartado.
  **Contato das empresas** (`montarContato`): SICAF (dados abertos do Compras.gov.br, módulo fornecedor — e-mail e
  telefone; ~90% das empresas que disputam licitação), Receita via BrasilAPI (telefones; e-mail não vem mais) e o
  que a ata trouxer. Telefones normalizados (`normalizarTelefone`): celular antigo de 8 dígitos ganha o 9, fixo é
  separado (sem WhatsApp). E-mail de contabilidade é marcado. O WhatsApp abre no app do computador
  (`whatsapp://`), no WhatsApp Web ou em wa.me (escolha guardada no navegador). Contatos pendentes são atualizados
  de hora em hora; ao abrir a mensagem, um contato antigo é atualizado na hora.
  **Envio automático de e-mail** (`envioAutomatico`, desligado por padrão; liga em "Sua oferta"): de hora em hora,
  em dias úteis das 8h às 18h (Brasília), manda uma fração do limite diário para leads "novos" com e-mail
  (vencedores e/ou desclassificadas), 20–60 s entre e-mails, nunca repete, respeita descadastro e pula e-mail de
  contabilidade (opcional). Precisa de SMTP; sem ele, fica esperando e avisa na tela.
  **WhatsApp em sequência**: botão na Prospecção que percorre os leads "novos" um a um, abre a conversa com a
  mensagem pronta (app do computador/Web/celular), marca como contatado e passa para o próximo; pula sozinho
  quem não tem celular. O envio continua sendo feito pelo usuário (envio automático pelo WhatsApp viola as regras
  do WhatsApp e arrisca o número).
  **Desclassificadas e inabilitadas** (`lib/atas.js`): na mesma busca diária, o agente baixa as atas de sessão que
  as plataformas anexam no PNCP (Portal de Compras Públicas, Digifred, BLL, Licitar Digital e outras — ~6% dos
  pregões/concorrências; o PNCP e a API do Compras.gov.br não publicam desclassificados) e extrai empresa, CNPJ,
  desclassificada/inabilitada e o motivo (seções DESCLASSIFICADOS/INABILITADOS, registros "O fornecedor X foi
  inabilitado… Motivo:", "X desclassificado. Motivo:", pareceres "INABILITADA TECNICAMENTE"). Só entra quem tem CNPJ.
  Mensagem própria (oferta de revisão de documentação e proposta). Volume: até `ATAS_MAX_COMPRAS` (1500) licitações
  por rodada, `ATAS_PAGINAS` (25) páginas da busca por modalidade (pregão e concorrência, eletrônicos e presenciais),
  janela de `ATAS_DIAS` (180) dias; pula Compras.gov.br (nunca anexa a ata) e lê primeiro as plataformas que anexam
  (Portal de Compras Públicas, BLL, Licitar Digital, Digifred…). Além da busca diária, há uma rodada só de atas a
  cada 6 horas (`procurarAtas`). PDFs escaneados (foto) não têm texto e são ignorados (sem OCR).
  **Serviços por tipo de problema** (`SERVICOS`, `classificar`): o motivo da ata é classificado em Documentação,
  Preço/proposta, Técnico, Prazo ou Outros, e cada empresa recebe o serviço que resolve aquilo (assessoria em
  habilitação, elaboração de propostas, análise de edital, acompanhamento de sessões, planilhas de engenharia para
  obras, assessoria geral; vencedores: proposta readequada). Desclassificadas de todas as áreas entram (a opção
  "só obras" continua). Em "Sua oferta" o usuário marca quais serviços oferece e edita texto, prazo e preço de cada
  um; empresas de serviço desmarcado ficam fora do envio automático. A mensagem usa um "gancho" ligado ao motivo
  + o texto do serviço; o serviço pode ser trocado por empresa (coluna `leads.servico`). Lista com filtro por
  serviço e painel de resultados com taxa de resposta por serviço.
  **Setores** (`setorDe`): cada licitação é classificada pelo objeto em Obras e engenharia, Serviços, Saúde,
  Alimentação, Informática, Veículos/combustível, Móveis e equipamentos, Outros materiais ou Outros (compra →
  setor do produto; contratação → obra/serviço do setor). Em "Sua oferta" o usuário marca os setores das
  desclassificadas (`setoresDesclassificados`, vazio = todos): os desmarcados não são buscados nem entram no
  envio automático. A lista tem filtro por setor e cada cartão mostra o setor.
  **Caixa de entrada** (`lib/caixa.js`, IMAP com o mesmo usuário/senha de app do SMTP; Gmail → imap.gmail.com;
  `IMAP_HOST/IMAP_USER/IMAP_PASS` opcionais): a cada 15 min abre o INBOX **somente leitura** e lê as mensagens novas
  (guarda o último UID). Identifica a empresa pelo `In-Reply-To/References` (id de cada envio em
  `leads_envios.msg_id`), pelo endereço ou pelo domínio (exceto provedores públicos). Resposta → status
  "respondeu" e trecho em `leads_respostas`; "SAIR/não tenho interesse" → bloqueio + descartado; e-mail que voltou
  (mailer-daemon) → `contato.emailInvalido` e sai da fila; respostas automáticas são ignoradas.
  **Follow-up** (opcional): um segundo e-mail na mesma conversa (Re:, In-Reply-To) após N dias sem resposta,
  com texto editável ({empresa} {data} {licitacao} {servico} {assinatura} {whatsapp}); entra no mesmo horário e
  limite diário do envio automático, com prioridade sobre os novos.
  **Resumo diário** (`lib/resumo.js`): todo dia, a partir do horário escolhido (padrão 7h, Brasília), um e-mail para o
  administrador (ou o endereço configurado) com as respostas das últimas 24 h (com o trecho), pedidos de sair,
  e-mails que voltaram, empresas novas, envios, a fila e uma lista de problemas (SMTP, envio automático, caixa de
  entrada, busca, disco < 600 MB, licitações sem atualizar há 8 h, falhas de e-mail). Versão curta no WhatsApp se o
  CallMeBot estiver configurado. Prévia em `/api/prospeccao/resumo` e botão "Enviar agora" em Sua oferta.
- **Área de clientes** (`lib/clientes.js`, menu "Clientes", cada usuário vê só os seus): painel (clientes ativos,
  receita mensal recorrente, a receber, cobranças da semana, documentos vencendo) e ficha do cliente com contato
  (WhatsApp/e-mail/ligar), plano avulso ou mensal (mensalidade e dia de cobrança), **trabalhos** (serviço, valor,
  prazo e status orçado → em andamento → entregue → pago; datas de entrega e pagamento registradas), **documentos
  do cliente** com validade e arquivo (sugestão de validade pelo tipo; arquivos em `DATA_DIR/clientes/<id>`),
  **licitações abertas para ele** (palavras e estados da ficha, base local) e **histórico** (anotações, mudanças,
  envios e respostas da prospecção). Na Prospecção, status "Cliente" cria a ficha com o primeiro trabalho. O resumo
  diário lista cobranças (3 dias), prazos de trabalhos (3 dias) e documentos de clientes vencendo (15 dias).
- **Prospecção — lances**: a leitura das atas guarda o lance de cada desclassificada/inabilitada, a posição no item/lote e o
  menor valor dos outros. "Estava ganhando no lance" = 1º na disputa ou mais barata que o valor homologado; vem primeiro na lista
  e tem filtro próprio. Aba padrão da Prospecção: "Perderam".
- **Prospecção — Novos clientes** (`lib/cadastro.js`): empresas que ainda não vendem para o governo. Importa uma vez por mês, de
  madrugada, os dados abertos do CNPJ da Receita (WebDAV público em arquivos.receitafederal.gov.br, ~5 GB lidos em fluxo, sem
  gravar os .zip): matriz ativa, com e-mail (sem e-mail de contador), aberta há mais de 1 ano, nos ramos Construtoras e engenharia,
  Materiais de construção, Serviços em geral e Comércio em geral (pelo CNAE). Amostra de até 6.000 por ramo e estado
  (`CADASTRO_POR_RAMO_UF`, `CADASTRO_AMOSTRA`); empresário individual/MEI (natureza 2135) sai. De hora em hora o sistema mantém
  um estoque de empresas prontas (`estoqueNovos` em Sua oferta): consulta o SICAF de cada uma e só vira oportunidade quem não é
  fornecedor. A mensagem conta as licitações abertas do ramo no estado da empresa (com exemplos) e oferece "Começar a vender para
  o governo". `CADASTRO_DESLIGADO=1` desliga a importação.
- **Funil de vendas (CRM)** (`lib/crm.js`, aba "Funil de vendas" em Clientes, `#funil`, só administrador): toda empresa que
  respondeu (pela caixa de entrada ou marcada à mão) entra sozinha. Etapas: Respondeu → Conversando → Reunião marcada →
  Proposta enviada → Fechou / Perdeu. Cada cartão tem próximo passo com data/hora, reunião (data, local, link para o Google
  Agenda), valor da proposta, motivo da perda, anotações e histórico (envios, respostas, mudanças de etapa). Painel com
  "Para hoje" (reuniões do dia e passos atrasados), valor em negociação e fechados. "Fechou" muda o status para Cliente e
  cria a ficha do cliente. O resumo diário (e-mail e WhatsApp) lista a agenda do funil. Tabelas `crm` e `crm_notas`.
- **Prospecção — "Cliente respondeu?"** (`achar` em `lib/prospeccao.js`, `GET /api/prospeccao/achar?q=`): caixa no topo da
  Prospecção que acha a empresa em todas as abas e status pelo número do WhatsApp (compara os 8 últimos dígitos, então
  aceita +55, DDD e o 9º dígito de qualquer jeito; inclui o número para onde a mensagem foi enviada), e-mail, CNPJ ou nome,
  e traz as outras licitações do mesmo CNPJ. Mostra a licitação, o status e a data da mensagem; "Abrir" filtra a lista só
  nessa empresa (`#prospeccao?tipo=…&lead=id`) e "Marcar que respondeu e abrir" já muda o status.
- **Prospecção — Reequilíbrio** (`lib/reequilibrio.js`, `lib/reequilibrio-doc.js`): contratos já assinados (PNCP) que
  completaram 12 meses da data-base (abertura das propostas / orçamento) sem termo aditivo de reajuste. Varre os contratos
  publicados nos últimos 40 meses aos poucos (`REEQ_DIAS_POR_RODADA`, padrão 8 dias de publicação por rodada, de hora em hora),
  filtra PJ, valor mínimo e estados (Sua oferta), lê os termos aditivos (prorrogações × reajustes concedidos) e, para os maiores,
  a cláusula de reajuste do contrato/edital (índice e regime: reajuste por índice ou repactuação). Índices oficiais com cache
  diário: IPCA, IPCA-E, INPC, IGP-M, IGP-DI, INCC-DI (Banco Central/SGS) e SINAPI por UF (IBGE/SIDRA). Cálculo por ciclo
  anual: retroativo desde o aniversário + estimativa do restante da vigência; alertas de prorrogação sem reajuste (risco de
  preclusão) e de vigência terminando; aviso de reoneração da folha (Lei 14.973/2024) em obras. No cartão dá para trocar o
  índice e a data-base. Botão **"Pedido pronto"** baixa um .zip com requerimento em Word (fatos, direito conforme Lei
  14.133 ou 8.666, cálculo, pedidos; campos em amarelo para completar), memória de cálculo em Excel com fórmulas (índice
  mês a mês e medições editáveis) e roteiro LEIA-ANTES. Mensagem própria para a empresa (só cobra no êxito).
  `REEQUILIBRIO_DESLIGADO=1` desliga a busca.
- **App no celular**: PWA (manifest, service worker, ícones, botão Instalar) e APK Android (TWA em `android/`, download em
  `/app/radar-licitacoes.apk`, `/.well-known/assetlinks.json` liga o app ao site; a chave de assinatura fica fora do Git).
- **Planos** Grátis / Pro (limites em `lib/auth.js`), troca manual pelo administrador.
- **Administração**: usuários, troca de plano, link de redefinição de senha, status da base e do índice.
- **Marketing** (só administrador, menu *Marketing*): criativos prontos para Instagram/WhatsApp com os números reais da base (PNCP). Modelos: *Oportunidades da semana*, *Licitação em destaque*, *Últimos dias*, *Números do setor* e *Reajuste* (chama empresas com contrato público, sem prometer valor). Formatos feed 1080×1350, quadrado 1080×1080 e story 1080×1920; 4 combinações de cores; filtro por ramo ou palavras e por estado; marca, contato e chamada próprios (cada modelo guarda a sua). Gera a imagem PNG ou um **vídeo animado** (~8 s: os elementos entram em sequência e os números contam do zero; gravado no navegador em MP4 — ou WebM onde o navegador não grava MP4; sem música, que se põe no próprio Instagram/WhatsApp) e a legenda com hashtags e a fonte (PNCP). **Campanhas** (aba *Campanhas*): escolhe ramo/estado, início, 1 a 4 semanas e 3/4/5/7 posts por semana; o sistema monta o calendário (dia, horário sugerido, modelo, feed/story, imagem/vídeo) alternando os modelos e escolhendo licitações em destaque que ainda estarão abertas no dia do post, sem repetir. Cada post tem miniatura, baixar imagem/vídeo, copiar legenda, abrir no editor e marcar como publicado; os não publicados aparecem na Agenda. Tabela `mkt_campanhas`. **Publicação automática** (Instagram + Página do Facebook, API oficial da Meta — `lib/meta.js`): com `META_TOKEN` (token da Página, que não expira) e `BASE_URL` (endereço público https) no Railway, cada post ganha *Agendar publicação* (ou *Agendar todos*): o navegador gera a peça com os números calculados para o dia/hora do post (`/api/marketing/dados?em=`), envia (JPEG ou MP4) para `DATA_DIR/midia/` (nome aleatório, servido em `/midia/<arquivo>` para a Meta baixar) e uma tarefa a cada minuto publica na hora: imagem no feed, vídeo no feed como Reels, story (imagem/vídeo) só no Instagram; vídeos esperam o Instagram processar. Erros temporários são repetidos (até 5 vezes); post com mais de 24 h de atraso não sai sozinho. Ao abrir a campanha, peças agendadas para os próximos 2 dias e feitas há mais de 12 h são refeitas com os números atuais. Com ffmpeg no servidor (instalado no Dockerfile; ou `FFMPEG_PATH`), o vídeo é convertido (H.264 30 fps + áudio mudo AAC + faststart); sem ele, vai como veio. Mídias somem do disco 3 dias após publicadas. Anúncios pagos: ainda não (impulsionar pelo próprio Instagram). Código: `lib/marketing.js` e `/api/marketing/*` (incl. `/campanhas`); o desenho e a gravação são feitos no navegador (canvas + MediaRecorder).
- **Página de apresentação**, **Termos de Uso** e **Política de Privacidade (LGPD)**.

---


- **Leitura da cláusula**: primeiro o PDF do contrato; se o órgão não publicou o contrato no PNCP (comum) ou ele não traz o índice, lê a **minuta do contrato / edital / termo de referência** da licitação (até 3 PDFs). Contratos marcados como não lidos na versão antiga são relidos sozinhos. Objeto de obra com "conservação"/"mão de obra" (ex.: conservação rodoviária) não é mais tratado como mão de obra dedicada; obra rodoviária (DNIT/DER) perde 1 ponto de confiança (índices próprios e reajuste nas medições).


- **Contatos dos leads** (fontes, nesta ordem): SICAF, Receita (BrasilAPI → minhareceita.org → cnpj.ws, se uma falhar), cadastro de empresas importado na base, o que veio na ata e, sem celular, o **site da empresa** (domínio do e-mail, exceto gmail/hotmail e escritórios de contabilidade): links de WhatsApp, telefones, e-mails do domínio e Instagram (só endereços públicos; no máximo 20 s). CNPJ com dígito verificador errado (ata) é corrigido por outro lead da mesma raiz e nome ou pelo dígito recalculado conferido na Receita. Cada card tem buscas prontas (Google, Maps, Instagram, LinkedIn).


- **Serviços novos no catálogo**: *Gestão do contrato* (sugerido para quem venceu serviços/fornecimento), *Recurso e defesa administrativa* e *Radar de licitações (mensal)* — escolhíveis em qualquer lead e configuráveis em Sua oferta (preço, prazo, texto). Obra continua com *Proposta readequada*.

## 3. Arquitetura

- **Node.js 22** (usa o SQLite embutido `node:sqlite`), **Express**, **Nodemailer**.
- Frontend sem build: HTML + Bootstrap 5 + JavaScript puro (SPA com rotas por `#hash`).
- **SQLite** em `DATA_DIR` (no Railway: volume montado em `/app/data`), modo WAL.
- Busca textual com **FTS5** sem cópia do texto (`content=''`, `contentless_delete=1`); a linha do
  índice usa o **mesmo rowid** da tabela de origem — isso é essencial para apagar/atualizar rápido
  (a versão anterior travava o servidor).

```
server.js            Rotas da API, agendamentos (carga, índice, avisos), arquivos estáticos
lib/db.js            Esquema do banco e migração do índice de busca
lib/pncp.js          Cliente das APIs do PNCP (busca, itens, resultados, arquivos) com cache e novas tentativas
lib/licitacoes.js    Carga das licitações abertas, busca local, "perto de você", estatísticas
lib/itens.js         Indexação gradual dos itens (busca por item e valor estimado)
lib/mercado.js       Análise de mercado (trabalho assíncrono com acompanhamento de progresso)
lib/auth.js          Contas, sessões, planos, redefinição de senha, limites de tentativas
lib/alertas.js       Alertas por usuário
lib/documentos.js    Documentos da empresa e avisos de vencimento
lib/lances.js        Assistente de lances e lembretes de sessão
lib/notificar.js     Envio de e-mail (SMTP) e WhatsApp (CallMeBot)
lib/orcamento.js     Orçamento: BDI (TCU), preços, teto, curva ABC, proposta readequada, leitura de planilha, Excel
lib/edital.js        Leitura do edital em PDF (texto por posição, tabelas da planilha orçamentária, exigências)
lib/anexos.js        Anexos do edital: BDI, composições de custo unitário, cronograma físico-financeiro
lib/pacote.js        Pacote do edital (PDF/ZIP/planilhas): escolhe as fontes e monta o orçamento
lib/pdfproposta.js   PDF da proposta readequada (planilha, BDI, composições, cronograma)
lib/sinapi.js        Base SINAPI importada pelo administrador
lib/historico.js     Histórico de resultados: fila das encerradas, desertas e preços pagos
lib/prospeccao.js    Agente de prospecção: vencedores de obras, contato do CNPJ, mensagens e prévia
lib/atas.js          Leitor de atas de sessão: empresas desclassificadas/inabilitadas e o motivo
lib/clientes.js      Área de clientes: ficha, trabalhos, documentos, licitações para o cliente, histórico
lib/precos.js        Orçamento de produtos: calculadora de preço com impostos, PDF da proposta, Excel, lances
lib/tabela.js        Leitor de planilha orçamentária em tabela (Excel e Word)
lib/caixa.js         Leitura da caixa de entrada (IMAP, só leitura): respostas, SAIR, e-mails que voltaram
lib/resumo.js        Resumo diário por e-mail/WhatsApp para o administrador
lib/municipios.json  Coordenadas dos 5.571 municípios (kelvins/municipios-brasileiros, licença MIT)
public/              Interface (index.html, app.js, style.css, logo.svg)
test/smoke.mjs       Testes de ponta a ponta da API
Dockerfile, railway.json   Publicação no Railway
```

### Fontes de dados (PNCP)

| Uso | Endpoint | Observação |
|---|---|---|
| Carga das abertas, busca ao vivo, encerradas | `pncp.gov.br/api/search/` | Rápido (~1 s/100). Limite: `pagina × tam_pagina ≤ 10.000` (a carga divide por modalidade se passar) |
| Itens de uma licitação | `/api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{seq}/itens` | `tamanhoPagina=500` |
| Resultado de um item (vencedor, valor homologado) | `.../itens/{n}/resultados` | Usado na análise de mercado |
| Documentos do edital | `.../arquivos` | |
| ~~Consulta de propostas~~ | `/api/consulta/v1/contratacoes/proposta` | **Não usar**: passou a levar ~18 s por página |

O PNCP derruba muitas conexões (até metade em alguns horários). Todo acesso tem novas tentativas com
espera crescente; a carga tolera páginas com falha e repete os estados incompletos em 10 min.

### Tarefas agendadas (em `server.js`)

- **Carga das licitações**: na subida e a cada `SYNC_INTERVAL_MIN` (padrão 180 min). Retoma de onde parou
  após reinício (estados atualizados nas últimas ~3 h são pulados). Ao terminar, verifica os alertas.
- **Índice de itens**: 2 min após subir e a cada 30 min, só quando a carga não está rodando. Também calcula o
  valor estimado (soma dos itens). **Pausa sozinho se o disco tiver menos de `ITENS_FOLGA_MB` (padrão 150 MB).**
- **Lembretes de sessão de lances**: a cada 5 min. **Avisos de documentos**: a cada 6 h.
- **Compactação do WAL do SQLite**: a cada 10 min.

---

## 4. Como rodar

Local (Node 22+):

```bash
npm install
cp .env.example .env   # ajuste o que precisar
npm start              # http://localhost:3000
npm run test:smoke               # testes contra http://localhost:3000
npm run test:smoke -- https://endereco-publicado   # testes contra o servidor publicado
```

- A primeira carga do PNCP leva ~15–30 min (o site funciona durante a carga, consultando o PNCP ao vivo).
- **O primeiro usuário cadastrado vira administrador.** O teste automático se recusa a rodar a parte de contas
  se o sistema ainda não tiver nenhum usuário, para não virar administrador por engano.
- `GET /api/health` mostra quantidade de licitações, última carga, % de itens indexados, tamanho do banco e espaço livre.

Railway: ver o passo a passo no `README.md` (volume em `/app/data` é obrigatório).

### Variáveis de ambiente

| Variável | Para quê |
|---|---|
| `PORT` | Porta (o Railway define sozinho) |
| `DATA_DIR` | Pasta do banco e dos documentos (`/app/data` no Docker) |
| `BASE_URL` | Endereço público, usado nos links de e-mail/WhatsApp |
| `COOKIE_SECURE` | `true` em produção (HTTPS) |
| `SYNC_INTERVAL_MIN` | Intervalo da carga (padrão 180) |
| `ITENS_FOLGA_MB` | Espaço livre mínimo para continuar indexando itens (padrão 150) |
| `BREVO_API_KEY` ou `RESEND_API_KEY`, `EMAIL_FROM` | Envio de e-mails por API HTTPS (prioridade sobre o SMTP). **O Railway bloqueia SMTP nos planos Free/Trial/Hobby**: use a Brevo (grátis até 300/dia, aceita remetente Gmail confirmado em Senders) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Envio por SMTP (só no plano Pro do Railway); usuário/senha também servem para ler a caixa de entrada (IMAP) |
| `CONTATO_EMAIL` | Contato exibido no site e nos Termos |
| `EMPRESA_NOME`, `EMPRESA_CNPJ`, `EMPRESA_CIDADE` | Identificação nos Termos e na Política de Privacidade |
| `REEQ_DIAS_POR_RODADA` | Dias de contratos lidos por rodada do Reequilíbrio (padrão 8) |
| `REEQUILIBRIO_DESLIGADO` | `1` desliga a busca de Reequilíbrio |
| `META_TOKEN` | Token de acesso da Página do Facebook (ligada ao Instagram Profissional) para publicar os posts das campanhas. Nunca no código nem no chat |
| `META_PAGE_ID`, `META_API_VERSION` | Opcionais: qual Página usar (se o token tiver várias) e versão da Graph API (padrão v23.0) |

---

## 5. Regras importantes

- **Datas do PNCP** vêm no horário de Brasília sem fuso. O sistema compara com `agoraBR()` (UTC−3).
  "Abertas" = encerramento ainda não passou.
- **Valor estimado** = valor informado pelo órgão, ou soma de `valorTotal` dos itens não sigilosos.
- **BDI (orçamento)** = `((1+AC+S+R+G) × (1+DF) × (1+L)) ÷ (1 − (PIS+COFINS+ISS+CPRB)) − 1`, arredondado a 2 casas.
  Preço unitário com BDI = custo × (1 + BDI), 2 casas; total do item = preço × quantidade (em centavos inteiros).
- **Proposta readequada**: linear (mesmo % em todos os unitários) ou sobre o BDI (mantém custos). Nunca passa do
  valor final nem do teto de cada item; o ajuste de centavos recalcula o total real e combina ±centavos nos itens de
  menor quantidade. Fecha exato sempre que as quantidades permitem (com quantidades todas "redondas", ex. 100 e 200,
  a menor variação possível é R$ 1,00 e o sistema avisa a sobra). Avisa quando fica abaixo do custo.
- **Preço mínimo (assistente de lances)** = `(custo × (1 + despesas%)) ÷ (1 − impostos% − margem%)`.
  Sugestão de lance = melhor concorrente − redução (% ou R$); se ficar abaixo do mínimo: "não cubra".
- **Análise de mercado**: separa por unidade de medida (com normalização de abreviações), descarta extremos
  pelo intervalo interquartil (1,5 × IQR) na "média sem extremos"; a **mediana** é o número principal.
  Termos com `-palavra` excluem itens. Resultado em cache por 6 h.
- **Alertas** avisam só o que é novo; ao criar, o que já existe é marcado como visto. Na primeira carga de
  um servidor novo nada é enviado (evita e-mails gigantes).

---

## 6. Segurança e privacidade

- **Modo privado (padrão):** com pelo menos um usuário cadastrado, novos cadastros são bloqueados (403) e toda a
  API exige login (401), exceto login, recuperação de senha, `/api/meta`, `/api/health` e descadastro. O administrador
  liga/desliga em Administração (`config.modo_privado`). `CADASTRO_ABERTO=1` força o modo aberto (testes locais).
  Os testes de fumaça detectam o modo privado e só conferem o bloqueio.


- Senhas com `scrypt` + sal; sessão em cookie `HttpOnly`, `SameSite=Lax` (`Secure` com `COOKIE_SECURE=true`).
- Proteção contra CSRF: escritas exigem JSON; o upload de documentos exige o cabeçalho `X-Radar-Upload`.
- Limite de 10 tentativas **erradas** de login/cadastro por IP a cada 15 min; limites separados para
  "esqueci minha senha" e análise de mercado.
- Link de redefinição de senha: só o hash fica no banco, uso único, 1 h, derruba as outras sessões.
  A resposta é a mesma exista ou não o e-mail.
- Documentos: só o dono acessa; tipos permitidos por lista (nunca HTML/JS); download como anexo com
  `nosniff` e CSP restritiva; arquivos apagados ao excluir a conta.
- CPF de fornecedor pessoa física não é exibido nem exportado.
- Aceite dos Termos registrado com data, versão e IP (`VERSAO_TERMOS` em `lib/auth.js`; mudar a data pede novo aceite).
- **Nunca enviar ao repositório**: `.env`, a pasta `data/` (banco e documentos de clientes), chaves e senhas.

---

## 7. Pendências e próximos passos

Configuração (dono do sistema, no Railway):
1. **Aumentar o volume** `/app/data` (hoje ~0,5 GB; recomendado 5 GB). Sem isso a busca por item, o valor
   estimado e a análise de mercado ficam incompletos. Foi disco/índice que derrubou o site uma vez.
2. **Configurar o SMTP** e testar "esqueci minha senha" com e-mail real.
3. Preencher `EMPRESA_*` e `CONTATO_EMAIL`. Ligar **backups** do volume.

Desenvolvimento:
4. **Cobrança automática do plano Pro** (Asaas ou Mercado Pago): webhook de pagamento confirmado → `UPDATE usuarios SET plano='pro'`.
5. **Revisão jurídica** dos Termos de Uso e da Política de Privacidade (os textos atuais são um modelo).
6. **WhatsApp profissional** (Z-API ou API oficial) no lugar do CallMeBot (`lib/notificar.js`, função `enviarWhatsApp`).
7. **Armazenamento externo** dos documentos (ex.: Cloudflare R2/S3) quando houver muitos clientes.
8. Alertas também por busca nos itens (hoje só pelo objeto da licitação).
9. Melhorar o casamento de produtos na análise de mercado (hoje: todas as palavras + exclusões; produtos
   parecidos e unidades diferentes ainda exigem refinamento manual do termo).
10. Testes automatizados de tela no repositório (hoje os roteiros Playwright não estão versionados).

**Primeira tarefa sugerida para o implementador:** confirmar que o volume foi aumentado e acompanhar
`/api/health` até `itens` chegar a 100%; depois rodar `npm run test:smoke -- <endereço publicado>`.

### Leads duplicados e lance por item (v36)
- Quando a ata traz o CNPJ errado e o sistema corrige, o lead errado é **mesclado** no lead certo: fica o melhor lance (menor posição), o status mais avançado, as notas juntas, e envios/respostas/CRM/clientes passam para o lead que fica. Os duplicados antigos são mesclados ao iniciar o servidor.
- O card "perdeu" mostra **"Lance no item X"** (quando a ata diz o item/lote), o **empate** com o 2º colocado e, numa linha separada, o **valor homologado da licitação (todos os itens)**. Os leads antigos têm a ata relida para preencher o item.
- A mensagem do Raio-X lista até 3 contratos com reajuste (número, órgão, cidade/UF), o de maior valor primeiro; só entram os de confiança média ou alta.

### Proposta comercial e balanço da semana (v37)
- Botão **Proposta** no card do lead: PDF com os dados da sua empresa (Minha conta → Dados da empresa), da empresa do lead (Receita), a referência (licitação ou contrato), o serviço, prazo, investimento e condições de "Sua oferta", validade de 15 dias e assinatura. Diz que o serviço é de meio (não promete resultado). No reequilíbrio, a estimativa sai como faixa e marcada como preliminar.
- **Balanço da semana** no resumo diário de segunda-feira (e-mail e WhatsApp): empresas contatadas, respostas, taxa, clientes novos e a tabela por serviço oferecido.
- O lembrete de retorno já existia: Sua oferta → Follow-up (segundo e-mail após N dias).

### Documentos do cliente: leitura automática e declarações (v41)
- Cliente → Documentos → **Subir vários de uma vez**: arquivos, pasta inteira ou ZIP. Cada PDF/Word é lido (lib/leitordocs.js): tipo (CND federal/estadual/municipal, FGTS, CNDT, falência, balanço, contrato social, cartão CNPJ, atestado, alvará, conselho, SICAF, procuração), validade escrita no documento (ou emissão + validade típica, marcada como estimada) e aviso se o CNPJ do documento é de outra empresa. PDF de imagem é classificado pelo nome do arquivo.
- Documento já guardado como ZIP ou "Outro": botão **Ler e organizar** (o ZIP vira um documento por arquivo).
- **Declarações prontas pelo edital** (lib/declaracoes.js): sobe o edital em PDF, o sistema detecta as declarações pedidas (mais as obrigatórias da Lei 14.133) e gera um Word, uma por página, com razão social, CNPJ, endereço (Receita), representante (contato do cliente), órgão, modalidade, número e objeto. CPF e cargo saem em amarelo (não guardamos CPF). ME/EPP entra quando o porte da Receita é ME/EPP.

### Disputa, downloads e correção da agenda do cliente (v43)
- Cliente → Licitações: botão **Disputa · {portal}** (lib/portais.js). Usa o link do sistema de origem do PNCP; sem link, o nome do portal no objeto ("[Portal de Compras Públicas] - …") ou o sistema que publicou, e consulta o PNCP na hora. Botão 🔗 para colar o link (coluna cliente_licitacoes.link_disputa).
- **Edital e anexos**: ZIP com todos os arquivos publicados no PNCP para a licitação (numerados; o que falhar vai num LEIA.txt).
- Documentos → **Baixar todos (ZIP)**: pastas por grupo (Regularidade fiscal, Habilitação jurídica…) + "Lista de documentos.csv" com validade e situação.
- Corrigido: na agenda do cliente o id da linha era sobrescrito pelo id da licitação, e mudar situação/tirar da agenda dava 404.

## radar-v44 — "O que oferecer" (mais serviço para a mesma empresa)
- Botão **O que oferecer** em cada lead (ao lado do Raio-X): cruza os contratos públicos da empresa (PNCP), o resultado da licitação e as licitações abertas no ramo, e lista, do mais forte ao mais fraco:
  reajuste pendente (com "Levar para o Reequilíbrio"), contratos terminando em até 4 meses (prorrogação/aditivo), recurso (resultado de até 7 dias), acompanhamento de sessão (estava em 1º/2º), a causa da perda (documentação, planilha, técnico, prazo), carona em ata, gestão de contratos, licitações abertas no ramo e radar mensal.
- Cada item mostra o porquê e as evidências (contratos com link do PNCP, exemplos de licitações), e tem "Mensagem só deste serviço".
- Mensagem combinada (até 4 oportunidades) para WhatsApp/copiar. Valores de reajuste são estimativas; nada promete resultado.
- Rota: `GET /api/prospeccao/:id/oferecer[?forcar=1]` → `prospeccao.oQueOferecer()`.

## radar-v45 — Importação (assessoria de importação para quem já vende ao governo)
- Menu **Importação** (admin). Encontra empresas que venceram licitações de produtos que dá para trazer da China e calcula quanto deixaram na mesa.
- Fontes: PNCP (itens de licitações encerradas → vencedor, quantidade, preço homologado), Comex Stat/MDIC (US$/kg pago à China por NCM, 12 meses, mês a mês) e PTAX do Banco Central.
- Catálogo em `lib/importacao.js` (`PRODUTOS`): 26 produtos (LED, luminárias, informática, nobreak, câmeras, ar-condicionado, eletroportáteis, ferramentas, EPI, cadeiras, armários de aço, brinquedos, bolas, termômetros…) com termo de busca, regex na descrição (o produto tem que aparecer no começo do texto; serviços ficam fora), NCM e peso típico.
- Preço China (FOB) = US$/kg do NCM × peso típico, ou a **cotação FOB** que o usuário digitar; campo **Fornecedor** livre. **Custo no Brasil = FOB × 2** (regra do usuário). "Na mesa" = (preço vendido − custo) × quantidade, por venda, sem negativos. Produto com custo < 8% do vendido vira "cotar antes" e não entra no total.
- A lista oficial de importadoras por CNPJ deixou de ser pública (MDIC trata como sigilo): esconde nomes com import/export/trading e quem o usuário marcar "já importa".
- Cada empresa: comparativo por produto com exemplos (link PNCP), mensagem pronta (WhatsApp/e-mail via provedor com link de descadastro/copiar), **Estudo de importação** em PDF, buscar contato (Receita), status (novo → cliente).
- Busca: botão "Buscar mais vendas no PNCP" + rodada automática diária (`IMPORTACAO_DESLIGADA` desliga). Tabelas: imp_produtos, imp_ncm, imp_vendas, imp_empresas, imp_lidas.
- Rotas: `/api/importacao/{empresas,catalogo,produtos/:chave,procurar,job,empresas/:cnpj[/contato|/mensagem|/email|/estudo.pdf]}`.

## radar-v46 — Importação: preço médio vendido e margem
- Aba Produtos e fornecedores: colunas **Preço médio vendido (licitações)** (média ponderada por quantidade, 12 meses; caixa/par convertidos para a unidade padrão pelo peso — `vendidoMedio()`) e **Margem importando** (% e R$/un sobre o custo no Brasil = FOB × 2; verde ≥30%, amarelo >0, vermelho negativo).
- Comparativo da empresa ganhou a coluna **Margem**. Pesos ajustados: luva 4,5 g (caixa 0,45 kg), nobreak 6 kg.

## radar-v47 — Importação: preço vendido e margem no cartão da empresa
- Cada empresa da aba Empresas mostra, por produto (até 4): quantidade, preço médio vendido por unidade, custo importado (FOB × 2) e margem (% e R$/un, colorida). O resto fica no Comparativo.

## radar-v48 — Importação: rótulo "No Brasil (FOB × 2)"
- Todos os rótulos de custo viraram **No Brasil (FOB × 2)** (tela, cartão, comparativo, mensagem e PDF), sem explicação de frete/impostos.

## radar-v49 — Importação: ordenar
- Produtos e fornecedores: **Ordenar por** (mais vendidos R$, mais vendas, maior margem %, maior margem R$/un, mais empresas, nome; fica salvo no aparelho) e **Só com margem positiva**. Nome do produto fixo à esquerda ao arrastar a tabela no celular. Margem com valor no Brasil < 8% do vendido ganha "cotar antes" e vai para o fim na ordem por margem.
- Empresas: **Ordenar** (mais dinheiro na mesa, quem mais vendeu, maior margem, mais vendas, venda mais recente; parâmetro `ordem`) e margem média no cartão.

## radar-v50 — Importação: envio automático de e-mail
- Painel **Envio automático de e-mail** na aba Empresas (começa desligado): e-mails por dia, margem mínima %, valor mínimo na mesa. Seg–sex, 8h–18h, a cada hora junto com a prospecção (lote espalhado no dia); botão "Mandar o lote de hoje agora".
- Fila (`filaAuto`): status novo, nunca recebeu (tabela `imp_envios`), margem e na mesa acima do mínimo, ao menos um produto sem "cotar antes". Busca o e-mail na Receita quando falta (até 8 por rodada). E-mail com link de descadastro (bloqueio compartilhado com a prospecção), reply-to de "Sua oferta"; marca Contatado. Para no primeiro erro do provedor (ex.: Brevo 403).
- Mensagem agora oferece o produto: "conseguimos esses mesmos produtos direto da China por um custo menor: podemos fornecer ou cuidar de toda a importação".
- WhatsApp continua manual (automático só com a API oficial).
- Rotas: GET/PUT `/api/importacao/auto`, POST `/api/importacao/auto/agora`.

## radar-v51 — Importação: respostas ligadas sozinhas
- O leitor da caixa de entrada (lib/caixa.js, IMAP somente leitura, a cada 15 min) agora também reconhece respostas aos e-mails da Importação: pelo Message-ID respondido (guardado em `imp_envios.msg_id`), pelo endereço ou pelo domínio (gmail/hotmail só pelo Message-ID).
- Resposta → status **Respondeu** e o trecho aparece no cartão da empresa; pedido de SAIR → bloqueio (vale para a Prospecção) e **Descartado**; e-mail que voltou → `contato.emailInvalido`, o envio automático pula. Tabela `imp_respostas`; `processarMensagem` virou async.
- Painel do envio automático mostra se a leitura da caixa está configurada (IMAP_HOST/IMAP_USER/IMAP_PASS ou SMTP).

## radar-v52 — Backup + Importação no Funil
- **Backup** (lib/backup.js, painel em Administração): cópia automática diária dos SEUS dados em `DATA_DIR/backups/dados-AAAA-MM-DD.db.gz` (guarda 14; roda 10 min após subir e a cada 6 h, uma por dia). Botões **Baixar backup (ZIP)** (dados.db + pastas documentos/ e clientes/ + LEIA-ME com como restaurar), **Fazer cópia agora** e download das cópias guardadas. Ficam de fora as tabelas públicas que o sistema baixa de novo (licitações, itens, Receita, preços, índices, FTS, sessões). Tabela nova entra sozinha. A pasta `data/` não vai para o git.
  Restaurar: com o sistema parado, `sqlite3 radar.db "ATTACH 'dados.db' AS b; INSERT OR REPLACE INTO main.<tabela> SELECT * FROM b.<tabela>;"` e copiar documentos/ e clientes/ para DATA_DIR.
  Rotas: GET `/api/backup`, GET `/api/backup/baixar`, GET `/api/backup/copias/:nome`, POST `/api/backup/agora`.
- **Importação → Funil**: botão **Levar para o Funil** no cartão da empresa; quando a empresa responde o e-mail, ela entra no Funil sozinha. Vira um lead `tipo = 'importacao'` (`licitacao_id = imp:<cnpj>`, valor = quanto vendeu ao governo), com anotação do estudo (na mesa, margem, produtos) e as respostas copiadas. No Funil o serviço aparece como "Assessoria de importação" e o botão leva de volta à Importação; próximo passo/reunião vão para a Agenda como os outros. O cartão da Importação mostra "No Funil: <etapa>". Leads de importação ficam fora das contagens e listas da Prospecção.
- **Lembrete**: quem recebeu o 1º e-mail e não respondeu em N dias (padrão 5; 0 desliga; campo no painel do envio automático) recebe um 2º e-mail curto, uma vez só, na mesma conversa (Re: + In-Reply-To), com link de descadastro. Só com o envio automático ligado; conta no limite do dia. Coluna `imp_envios.lembrete`.
- Correção: POST/PUT sem corpo (ex.: Buscar contato e Mandar o lote agora na Importação) era recusado pelo servidor (415); `api()` agora manda `{}` em JSON.

## radar-v53 — Importação: excluir produtos/empresas e quem já importa
- **Excluir produto** (lixeira na aba Produtos e fornecedores): `imp_produtos.excluido`; sai da busca no PNCP (e da base local) e das contas das empresas. Botão "Excluídos (N)" mostra e restaura.
- **Excluir empresa** (botão no cartão): `imp_empresas.excluida`; some da lista e do envio automático; filtro "Ver excluídas" + Restaurar.
- **Quem já importa** (`sinaisImportacao`): a lista oficial de importadoras por CNPJ não é mais pública (MDIC). Sinais: nome (razão/fantasia) com import/export/trading/comex/internacional/global, ou atividade principal na Receita de importação/exportação/atacado de mercadorias em geral → **provável importadora** (escondida, como "já importa"); margem média < 15% sobre o custo importado → selo **pode importar** (só aviso); atividade "Fabricação de…" → selo **fabricante**. Motivos no tooltip.
- `verificarEmpresas`: consulta a Receita de até 15 empresas por hora (as de mais dinheiro na mesa primeiro), o que também deixa o e-mail pronto para o envio. Botão "Verificar agora" (até 40, em segundo plano). Rota POST `/api/importacao/verificar`; `empresas` aceita `excluidas=1`.
- Correções: `atualizarEmpresa` virou UPSERT (antes o INSERT OR REPLACE apagava `lead_id`); a tela de produtos acumulava cliques a cada salvar (agora `onclick`).

## radar-v54 — Importação: adicionar produtos ao catálogo
- Botão **Adicionar produto** (aba Produtos e fornecedores): nome, palavras que aparecem na descrição do item (vírgula), palavras que excluem, NCM e peso de 1 unidade. Tabela `imp_proprios`; os seus produtos entram antes dos do catálogo base (`montarCatalogo`), com selo "seu" e lápis para editar. Serviço/manutenção/instalação/locação ficam de fora sozinhos.
- **Procurar NCM pelo nome**: Comex Stat `GET /tables/ncm?search=` (público). Ao escolher, `infoNcm` traz a média paga à China (US$/kg) e, quando o NCM é contado em unidades, o peso médio por unidade (kg ÷ quantidade estatística), que preenche o peso sozinho.
- Ao salvar, já roda a busca das vendas desse produto no PNCP em segundo plano. Sem NCM também funciona (usa a sua cotação FOB). Excluir usa a mesma lixeira dos outros.
- Rotas: GET `/api/importacao/ncm?q=`, GET `/api/importacao/ncm/:ncm`, POST `/api/importacao/proprios`.

## radar-v55 — Importação: sugestões de produtos
- Botão **Sugestões** (aba Produtos e fornecedores): agrupa os itens do histórico de preços local (`precos`, 12 meses, com vencedor) pelo nome do produto (`chaveSugestao`: 1ª palavra, ou 2 se a 1ª for genérica — "cadeira giratória", "kit ferramentas", "caixa plástica") e mostra o que o governo mais comprou e ainda não está no catálogo (≥3 vendas, ≥2 empresas; vendas, empresas, total, preço típico, exemplos). Fora: serviços/obras, alimentos, remédios/exames/reagentes, combustível, material de construção básico, livros, unidades de serviço (mês, hora, diária…).
- **Adicionar** abre o formulário já preenchido e procurando o NCM pelo nome; o olho esconde a sugestão (`imp_sug_ignoradas`). Cache de 1 h. Rotas GET `/api/importacao/sugestoes`, POST `/api/importacao/sugestoes/ignorar`.
- Correção no catálogo: filtros pegavam pedaço de palavra ("capa" em "capacidade" descartava notebooks; "uti" em "utilização" descartava ventiladores/aspiradores). Notebook agora só exclui acessório quando ele vem antes do nome ("mochila para notebook", `foraAntes`).

## radar-v56 — Importação: contatos pelas mesmas fontes da Prospecção
- `buscarContato` agora usa `montarContato` da Prospecção (exportado): SICAF (e-mail e telefone mais atualizados), Receita, cadastro local e o site da empresa (WhatsApp, e-mails e Instagram publicados por ela); aproveita o contato de um lead da Prospecção com o mesmo CNPJ. Antes era só a Receita, que muitas vezes não tem nada.
- Empresas já consultadas só pela Receita e sem contato são consultadas de novo pela verificação de hora em hora.
- Cartão: "Buscar contato" fica até achar; sem nenhuma fonte, aparecem **Procurar no Google** e o aviso. **Digitar/Editar contato** (e-mail e WhatsApp/telefone) — `contatoManual`, PUT `/api/importacao/empresas/:cnpj/contato`; fica guardado em `contato.manual` mesmo se buscar de novo. Mostra a fonte do e-mail, site e Instagram.

## radar-v57 — Importação: mensagem e estudo só com produtos que têm margem
- `produtosComMargem(e)`: o que vai para a empresa (mensagem e PDF) só leva produtos com margem estimada ≥ 20% (`MARGEM_MIN_CLIENTE`), sem "cotar antes", do que deixa mais na mesa para o menos (até 5 na mensagem, 12 no PDF). O total "na mesa" é somado só desses.
- Texto para a empresa sem "FOB × 2": "Trazendo da China, chega no Brasil para vocês por cerca de R$ X a unidade". No PDF: colunas Preço vendido, **Chega no Brasil por**, Margem e Diferença (sem coluna FOB China); explicação sem multiplicador. Telas internas continuam com "No Brasil (FOB × 2)".

## radar-v58 — Importação: Raio-X, itens completos, contato só por busca
- **Raio-X** no cartão (`raioxEmpresa`, GET `/api/importacao/empresas/:cnpj/raiox`): o mesmo da Prospecção (contratos no PNCP, vigentes, reajuste provável, licitações abertas no ramo) + **tudo que ela já vendeu em item de licitação** (tabela da Importação + histórico geral de preços, sem repetir o item): total, itens, órgãos, vendas por ano e as maiores vendas.
- **Itens** no cartão (GET `/api/importacao/empresas/:cnpj/itens`): todos os itens vendidos com a descrição completa do edital, quantidade, preço, órgão, data e link PNCP. A descrição guardada passou de 400 para 3000 caracteres (itens já salvos mantêm o corte antigo); Comparativo e Raio-X não cortam mais a descrição. O PDF do estudo lista até 40 itens com a descrição inteira ("Itens vendidos considerados").
- Saiu o botão **Digitar contato**: ficam **Buscar contato**, **Google** (telefone/WhatsApp) e **Instagram** (busca no Google por site:instagram.com). A rota PUT `/contato` e o contato digitado antes continuam no código.

## v59 — Ata de sessão: motivo real, recursos e cadastros repetidos
- A Prospecção agora lê a **linha do tempo** da ata de sessão (desclassificação, recurso manifestado/registrado/julgado, contrarrazão, reclassificação, adjudicação) e guarda por empresa (`leads.eventos`). No cartão aparece "O que aconteceu no certame", aberto quando houve recurso e com "não recorreu" quando não houve.
- Se o cadastro da empresa já existe (mesmo certame com outro formato de id), o sistema **completa o motivo e a linha do tempo** em vez de ignorar. O motivo escrito na ata de sessão vale mais que o lido de outro documento.
- `juntarDuplicados()` junta o mesmo CNPJ no mesmo certame (`chaveCompra`); roda uma vez na subida e depois a cada leitura de atas. Na primeira subida as atas dos leads sem linha do tempo voltam para a fila de leitura.

## v60 — Todas as empresas
- Os setores lidos das atas voltam a ser **todos** (uma vez, na subida): antes só o setor marcado em "Sua oferta" era lido e mostrado.
- Os três avisos laranja (proposta readequada, ganhando no lance, planilha) agora são **exclusivos**: ligar um desliga os outros, para a lista não ficar vazia por filtros somados.

## v61 — Selo "Mensagem enviada em …"
- Os cartões da Prospecção mostram "Mensagem enviada em dd/mm" quando a empresa já foi contatada (WhatsApp ou e-mail); no WhatsApp em sequência a empresa passa para "Contatados" sozinha.

## v62 — Botão "Detalhes" na Análise de mercado
- Cada linha de "Preços pagos" tem **Detalhes**, que abre a licitação completa (itens, documentos, edital, resultado). `/api/licitacao` agora também acha licitações **encerradas**: procura no PNCP e, se não achar, monta com o que a base de preços guardou.

## v63 — WhatsApp Web como padrão
- No computador, "Onde abrir a conversa" vem em **WhatsApp Web** (a escolha antiga foi reiniciada; se trocar, o sistema lembra). No celular continua "Celular / navegador".

## v64 — WhatsApp Web na mesma aba
- `abrirWhats`: no modo WhatsApp Web a conversa abre sempre na aba "radar_whatsapp" (reaproveitada), em vez de uma aba nova por empresa; se o navegador bloquear pop-up, avisa.

## v65 — Nomes das etapas da busca
- A busca da Prospecção mostra "Etapa 1 de 2: obras já vencidas" e "Etapa 2 de 2: atas de sessão de todos os setores", para não parecer que só procura engenharia.

## v66 — Mais filtros na Análise de mercado
- "Preços e concorrência" ganhou **Mais filtros**: cidade, órgão, quem venceu e período (de/até). Com filtros a análise sai na hora, só da base de preços pagos (até 10 anos se pedir datas antigas); sem resultado, avisa qual filtro tirar.

## v67 — Detalhes dos itens (desertos e fracassados)
- Cada item da tabela de desertos/fracassados tem **Detalhes do item**: descrição completa, licitação, modalidade, nº do item, órgão e CNPJ, quantidade, valores estimados, situação, benefício ME/EPP, e botão para abrir a licitação completa.

## v68 — Buscar fornecedores nos itens da licitação
- Em cada item do detalhe da licitação: "Buscar fornecedores" com atalhos (Google fornecedor/atacado, Google Maps perto do órgão, Mercado Livre, Alibaba e "Quem já vendeu isso ao governo" na Análise de mercado), com termo curto tirado da descrição.

## v69 — Abertas / Encerradas / Todas em botões
- Em "Buscar licitações", botões **Abertas | Encerradas | Todas** acima dos filtros (mantêm os outros filtros). O menu de situação continua nos filtros.

## v70 — Vencedores no detalhe da licitação
- `/api/compra/:cnpj/:ano/:seq/resultados`: vencedor, porte e valor de cada item com resultado no PNCP. O detalhe da licitação mostra a coluna **Vencedor**, um quadro "Vencedores" (quem levou quantos itens) e, quando ainda não há resultado, explica que o órgão precisa registrá-lo no PNCP (com a situação dos itens).

## v71 — Cidade selecionável na Análise de mercado
- O filtro "Cidade" virou lista: escolha o estado e as cidades dele aparecem para selecionar.

## v72 — Filtros da Análise de mercado com varredura do PNCP
- Com filtros (cidade, órgão, vencedor, datas), se a base local não tiver preço, o sistema **varre o PNCP já filtrando pela cidade** (código IBGE) e aplica os demais filtros nos resultados; só avisa "não achei" se nem assim houver preço.

## v73 — Marketing: "Todos os ramos" de verdade
- Bug: ramo vazio virava o 1º ramo da lista (`Number('') = 0`), então a peça dizia "arquitetura e engenharia" mesmo com "Todos os ramos". Corrigido em `marketing.dados`.

## v74 — Mais modelos de criativo (Marketing)
- Novos modelos em "Criar peça": **Você sabia?** (número real de licitações abertas), **Como funciona** (3 passos), **Cuidamos de tudo** (lista do serviço) e **Sem risco** (só cobramos se vencer). Cada um tem legenda pronta para o post. As campanhas automáticas continuam com os modelos de antes.

## v75 — Descrição da licitação mais direta (Marketing)
- A descrição nas peças tira as frases-padrão do edital ("O objeto da presente licitação é…", "Pessoas físicas e jurídicas para prestação de…", "Execução eventual de…", "…aos órgãos e entidades…", "conforme edital…") e fica com o que importa (ex.: "Caminhões 6x4 combinados hidrojato e alta pressão"). Corrigido também "para aquisição" que perdia a letra "A".

## v76 — Regime de execução fora da descrição
- A descrição das peças ignora "Pelo tipo empreitada por preço unitário, de…", "sob o regime de empreitada…", "por menor preço" e "especializada em engenharia civil para execução das…"; mantém maiúsculas de siglas/nomes (CEI, PVC, São Vicente) quando o texto original não é todo em caixa alta.

## v77 — "Registro de preços" fora da descrição
- A descrição das peças ignora "Sistema de Registro de Preços – SRP para…", "Ata de registro de preços de…", "SRP –" e "mediante registro de preços para…" (no começo ou no meio do texto).

## v79 — Importação: catálogo por setores
- Catálogo de produtos passou de 26 para ~92, cada um com `setor` (Informática, Eletrodomésticos e climatização, Iluminação e elétrica, Mobiliário, Escritório e papelaria, Saúde e laboratório, Proteção (EPI) e uniformes, Ferramentas e construção, Educação/esporte/lazer, Cozinha e copa, Cama/mesa/banho, Áudio/vídeo/eletrônicos, Segurança, Veículos). Novos entram em `NOVOS` (lib/importacao.js), com NCM conferido no Comex Stat; produtos próprios ficam em "Meus produtos".
- API devolve `setor`; o menu "Todos os produtos" usa `<optgroup>` por setor e a tela Produtos ganhou filtro de setor.

## v80 — Produtos sem NCM
- Entraram seringa, agulha, maca, alicate/chaves, torneira/registro, talheres e esteira (sem NCM: sem preço China automático; use "Sua cotação FOB").

## v81 — Mais produtos no catálogo da Importação
- +30 produtos (informática, elétrica, EPI, ferramentas, saúde, cozinha, mobiliário, educação/esporte). Os sem NCM confiável ficam sem preço China automático (usar a cotação FOB).

## v82 — Botão "Pregão" nos cards
- Card de licitação (Buscar/Favoritos) ganhou o botão **Pregão**: abre a plataforma onde acontece a disputa. Com `linkSistemaOrigem` já conhecido é um link direto; senão chama `GET /api/licitacao/portal?id=` (lib/portais.js: portalDe + buscarLink no PNCP, guarda o resultado na licitação). Sem link exato abre a página inicial do portal e avisa; sem nada, orienta a usar o PNCP.

## v83 — Importação: empresas favoritas
- Botão ⭐ Favorito em cada empresa (coluna `imp_empresas.favorita`): favoritas ficam no topo, nunca somem (mesmo "já importa"/provável importadora) e há o filtro "Só favoritas". API: PUT /api/importacao/empresas/:cnpj {favorita}; GET ...?favoritas=1.

## v84 — Importação: WhatsApp em sequência (semi-automático)
- Botão "WhatsApp em sequência" na Importação: fila das empresas da lista com status "novo" e celular (favoritas primeiro); cada passo mostra celular/modo/mensagem editáveis, abre o WhatsApp (Web na mesma aba) e marca a empresa como "contatado"; pular/descartar/parar. Envio 100% automático exigiria a API oficial da Meta (modelos aprovados, número dedicado) — não implementado; usuário escolheu a fila semi-automática.

## v85 — Atalho "Funil de vendas" no menu lateral (logo abaixo de Prospecção; só admin).

## v86 — Logo GovImport nos criativos
- public/logo-govimport.png desenhada numa placa branca no canto superior direito de todos os criativos (mktDesenhar, MKT_LOGO); caixa "logo GovImport" no formulário liga/desliga (o.logo).

## v87 — Menu: para o admin, "Clientes" sai do menu lateral (a tela Funil de vendas já tem a aba Clientes); os demais usuários continuam com Clientes.

## v88 — Respostas prontas na Prospecção
- Seletor "Resposta pronta" acima do texto do WhatsApp no lead (RESPOSTAS_PRONTAS em public/app.js): Qual o procedimento? / Quanto custa? / Como calcularam? / Vou pensar. Trocam o texto do WhatsApp; não explicam o método de cálculo.

## v89 — Análise para o jurídico (Reequilíbrio)
- Novo Word "Análise para o jurídico" (reequilibrio-doc.js analiseJuridico): partes/contrato, enquadramento (lei, índice, data-base), valor por ciclo, confiança com motivos, prazo e riscos, checklist do que pedir à empresa e encaminhamento. Botão "Análise p/ jurídico" no lead (GET /api/prospeccao/:id/analise) e também como arquivo 0 do "Pedido pronto" (zip).

## v90 — Data-base lida na cláusula
- detectarDataBase (lib/reequilibrio.js): lê "data-base"/"data do orçamento" com data no contrato/edital e a usa no cálculo (baseFonte "data-base lida no contrato"); quando só diz "orçamento estimado" sem data, avisa na confiança. VERSAO_LEITURA=3: contratos já lidos são relidos aos poucos (6 por rodada). A data informada por você na tela continua mandando.

## v91 — Logo GovImport embaixo (canto inferior direito) em vez de em cima; a chamada e a linha da marca encurtam para não encostar nela.

## v92 — Prospecção: botão "Abrir no Gmail"
- No painel Mensagem do lead, ao lado de Enviar e-mail: abre o Gmail com para/assunto/texto prontos e marca a empresa como Contatado. Serve quando o envio automático (Brevo/SMTP) não está funcionando.

## v93 — Validação com contratos reais do PNCP (12 contratos, jun/2025)
- Resultado: PDF do contrato lido em 11/12 (1 sem arquivo publicado); índice na cláusula em 7/12; data-base explícita ("orçamento estimado, em dd/mm/aaaa") em 5/12 e corrigidas 2 falhas (dígitos separados pelo PDF "0 2 /2025"; data depois de "orçamento estimado, em"). Os 3 de cláusula só com critério ("proposta" / "data da pesquisa de preços") continuam usando a abertura/publicação e avisam. VERSAO_LEITURA=4 (relê aos poucos).

## v95 — Menu: "Clientes" voltou ao menu lateral, logo abaixo de "Funil de vendas" (os dois aparecem para o admin; a v87 tinha escondido Clientes).

## v96 — Alerta de cliente
- Em Alertas, campo "Cliente": as licitações do alerta (as abertas agora, até 200, e as novas a cada sincronização) entram sozinhas na lista de licitações do cliente (agenda, aba Licitações da ficha). Coluna alertas.cliente_id; com cliente o aviso por e-mail/WhatsApp passa a ser opcional (alerta "só alimenta o cliente").

## v97 — Roteiro do pedido: o item da data-base muda de texto quando ela foi lida na cláusula (pede para confirmar, em vez de sugerir usar o orçamento estimado, que já era a regra).

## v98 — Marketing: modelo "Painel azul e dourado"
Novo modelo de criativo no estilo "Novas licitações" (fundo azul-marinho com moldura dourada): cabeçalho com a marca, selo "NOVAS LICITAÇÕES", título do ramo, foto (a salva em Marketing) ou ícone, faixa do estado com nº de licitações e valor total (soma das que aparecem), linhas com cidade + objeto + valor de cada uma, caixa de chamada com o contato e a logo GovImport embaixo à direita. Usa as maiores licitações reais do ramo/estado; quantas cabem depende do formato (feed 3, story até 6). Função `mktPainel` em public/app.js.

## v99 — Caronas (REMOVIDO)
O menu "Caronas (atas)", `lib/caronas.js`, as rotas `/api/caronas*` e o serviço "Adesão à ata (carona)" foram retirados do sistema. A tabela `atas_carona` pode continuar existindo em bancos antigos (não é mais usada nem entra no backup).

## v100 — Teste do radar no WhatsApp (Prospecção)
No Raio-X "O que oferecer" de uma empresa, o item "Radar mensal de licitações" ganhou "Testar radar": você digita o WhatsApp que vai receber (o último número fica salvo no navegador) e o sistema monta o aviso real da empresa (até 5 licitações abertas do ramo e estado dela, com valor, prazo e link do PNCP) e abre o WhatsApp com o texto pronto, no mesmo modo do botão Mensagem. Rota `GET /api/prospeccao/:id/radar-teste`; função `radarTeste` em lib/prospeccao.js. O envio continua semi-automático (você toca em enviar).

## v101–v102 — Radar por WhatsApp no cliente e nos alertas
- lib/radarmsg.js: mensagem única do radar (objeto limpo do texto de edital, cidade, valor, prazo e link do PNCP; sem duplicadas). Usada no teste do radar (Prospecção), nos alertas e no cliente.
- Cliente → aba Trabalhos: painel "Radar de licitações para este cliente" (número, "Enviar radar no WhatsApp" e "Copiar mensagem"). Usa as palavras/estados da aba Dados; sem isso, o alerta mais recente dele. Rota `GET /api/clientes/:id/radar`.
- Alertas: cada alerta tem número de WhatsApp (já vem o do cliente, se houver) e botão "Enviar", que monta o aviso com as licitações abertas daquele alerta. Rota `GET /api/alertas/:id/whatsapp`.
- O envio continua semi-automático (abre o WhatsApp com o texto pronto; você toca em enviar).

## v103–v104 — Radar do cliente: revisão, e-mail e envio automático semanal
- Radar mais certeiro: `oportunidades(c, n, { estrito: true })` (lib/clientes.js) exige no objeto as palavras da ficha do cliente e tira locação/aluguel/arrendamento (a menos que ele venda isso). A lista "Licitações abertas para ele" segue com a busca ampla.
- Painel do cliente (abas Trabalhos e Licitações): "Montar mensagem" → texto editável → Enviar no WhatsApp / Enviar por e-mail (servidor; se não sair, abre o Gmail com o texto pronto) / Copiar.
- Envio automático semanal (lib/radar-auto.js): chave por cliente (dia da semana + canal WhatsApp/e-mail/ambos). Roda a cada hora a partir das 8h: manda só licitações NOVAS (tabela radar_enviados). E-mail sai sozinho se o provedor estiver configurado. WhatsApp sai sozinho só com a API oficial da Meta (variáveis WHATSAPP_TOKEN, WHATSAPP_PHONE_ID e, para iniciar conversa, WHATSAPP_TEMPLATE com 3 variáveis: nome, quantidade, link — NÃO testado com a Meta); sem ela, o radar fica na fila "pronto para enviar" (tabela radar_fila), aparece no cliente e em Alertas, e o aviso vai ao seu WhatsApp de avisos (CallMeBot), se configurado. Página pública do cliente em /radar/:token (só licitações abertas, sem login).

## v105 — Categorias do cliente (o que ele vende)
`clientes.palavras` agora aceita até 1000 caracteres e 25 termos. No radar (modo estrito), cada categoria é procurada também pelos nomes que os editais usam (`sinonimos` em lib/clientes.js: ex. "RAIO-X" → raio x, radiológico, radiografia; "EPEIs" → equipamentos de proteção individual; "FORMULAS E DIETAS ENTERAIS" → dieta/fórmula/nutrição enteral). Termos genéricos sozinhos ("equipamentos", "descartáveis", "correlatos", "alimentícios") não são usados: só as variações específicas. Termos curtos (EPI) casam só como palavra inteira.

## v106 em diante — Análise de edital, agentes de IA, marketing em vídeo, saúde e testes
- **Análise de edital** (`lib/analise-edital.js`, botão "Analisar edital" no detalhe da licitação): regras (regex) para critério, modo de disputa, lei, valor, prazos, garantias, ME/EPP, consórcio, visita, amostra, índices ILG/ILC/ISG, patrimônio líquido e documentos; com `ANTHROPIC_API_KEY` ganha parecer e perguntas sobre o edital (cache 30 dias; 30 perguntas/h por usuário).
- **Dispensas e contratação direta** (`#dispensas`): filtro `modalidade=direta` junta dispensa (8) e inexigibilidade (9) do PNCP.
- **Agente de preços (IA)** (`lib/agente-precos.js`, `#agente`) e **Equipe de agentes** (`lib/agentes-equipe.js`, `#equipe`: margem e demanda + marketing + juiz com regras de marca). Sem chave de IA só mostram os números. `claude()` é o cliente genérico da API.
- **Análise de mercado** (`lib/mercado.js`): amostras de até 2.000 licitações (acima de 500 roda em segundo plano), limpeza de registros (`limparRegistros`, `unidadeNorm`, `estatisticas`).
- **Vídeo story da live** (`lib/video-live.js`, `lib/video-montagem.js`, `lib/video-worker.js`): MP4 1080×1920 com Brasil, estados, setores, cidades e slide de chamada; montado em processo separado (prioridade baixa); renovado todo dia; endereço fixo público `/live/abertas.mp4`; botão em Marketing. Quadros: `painelQuadros`/`chamadaQuadros` em `lib/painel-render.js`.
- **Saúde do sistema** (`lib/saude.js`, `#saude`, só admin): semáforo, alertas, tarefas automáticas (`saude.tarefa`) e erros recentes (todo `console.error('[tag] …')` vai para o histórico, guardado no banco). Os alertas extras entram no resumo diário.
- **Backup externo** (`lib/backup-externo.js`): cópia semanal para armazenamento compatível com S3 (variáveis `BACKUP_S3_*`, ver o arquivo), conferida por tamanho, guarda as últimas 8.
- **TikTok**: arquivo de verificação servido em `/midia/` e na raiz; opção na postagem diária.
- **Testes**: `test/criticos.test.mjs` (edital, preços, margem, regras de marca, saúde), `test/painel-video.test.mjs`, `test/agentes.test.mjs`, `test/backup-externo.test.mjs`, `test/telas.test.mjs` (navegador).

## v107 — Oportunidades, menu em grupos e piloto automático de marketing
- **Oportunidades** (`#oportunidades`, `lib/oportunidades.js`, `GET /api/oportunidades`): compras abertas (por padrão dispensa/inexigibilidade) do que a empresa vende, com o que o órgão estima, o que o mercado pagou antes (`mercado.precoPago`: quartil inferior, mediana, vencedores), o preço sugerido e o custo máximo para a margem desejada; o custo real é digitado por item e a tela mostra a margem resultante. Não inventa custo.
- **Menu lateral em grupos recolhíveis** (Encontrar / Analisar e precificar / Vender / Organizar / Conta): o estado fica em `localStorage.menuGrupos` e o grupo da página aberta fica sempre aberto. O Painel começa com "Abertas por estado" fechado.
- **Marketing** agora tem três abas: **Piloto automático** (padrão), **Criar peça** (editor manual; modelo, cor e ajustes avançados recolhidos) e **Campanhas**.
- **Piloto automático** (`lib/piloto.js`, `lib/piloto-conteudo.js`, rotas `/api/marketing/piloto*`): publica sozinho, todos os dias, uma mistura de imagem (feed), story e vídeo curto (Reels) no Instagram/Facebook (TikTok só imagens). Começa **desligado**; o administrador liga na aba. Intensidades: leve (2/dia), normal (4/dia), intenso (6/dia), espalhadas na janela de horário escolhida (o plano de cada dia é determinístico). Tipos: painel geral, por estado, por setor, dica educativa (cartão `cartaoJpeg` em `lib/painel-render.js`, 12 dicas em `piloto-conteudo.js`) e reel (`video-live.gerarReel`: painel + slide de chamada, montado em processo separado, publicado por `marketing.postarVideoAgora`, que espera o Instagram processar). Regras: uma publicação por vez, mínimo de 45 min entre elas, 3 tentativas com 10 min de intervalo, publicação atrasada mais de 3 h é dada como perdida, opção só de segunda a sexta. Toda legenda passa por `verificarTexto` (telefone oficial, sem depoimento, sem promessa, valores com lastro nos dados). Ligar o piloto desliga a postagem diária antiga (`painel-diario`), e vice-versa só com o piloto desligado. Tarefa de 1 min em `server.js` (`[piloto]` nos erros), alerta na tela Saúde.
- **IA**: `erroDaIA` traduz a falha (sem crédito, chave recusada, limite); a tela Saúde mostra documentos em MB corretamente.
- **Testes novos**: `test/oportunidades.test.mjs`, `test/piloto.test.mjs`, cobertura de auth/orçamento/notificar/itens/clientes/documentos/edital.
- **Visual calmo (estilo "limpo")**: o painel ganhou o estilo `limpo` (`mktPainelLimpo` em `public/app.js`, dentro do trecho que o servidor também executa): fundo liso, uma cor de destaque, número grande, duas a quatro licitações em linhas com traço fino e um botão de WhatsApp. Três paletas em `MKT_LIMPO` (claro, azul-marinho, verde-escuro) — sem degradê e sem brilho (há teste que garante). É o padrão do editor e o único que o piloto, a live e os reels usam. O cartão de dica e o slide de chamada seguem a mesma linguagem. Os estilos antigos (cartões, destaque, ranking) continuam disponíveis no editor manual.
- **Oportunidades com cidade**: além do estado, a página ganhou o filtro de **cidade** (lista do estado escolhido, por código IBGE; `GET /api/oportunidades?...&ibge=`, validado como 7 dígitos). Trocar o estado volta a cidade para "Todas"; os filtros ficam salvos no navegador (`opo`).
