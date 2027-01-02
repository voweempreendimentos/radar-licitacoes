# Radar Licitações

Sistema de busca e alerta de licitações públicas, usando os **dados abertos do PNCP**
(Portal Nacional de Contratações Públicas — fonte oficial obrigatória pela Lei 14.133/2021).

## Funcionalidades

- **Painel geral**: encerradas, abertas, vencendo hoje, publicadas hoje e contagem por estado
- **Busca avançada**: palavra-chave (ignora acentos), estado, **município**, modalidade, situação,
  **faixa de valor**, **prazo de encerramento** e ordenação (recentes, prazo, maior/menor valor)
- **Vencendo hoje**, **por estado**, **por modalidade** e **por preço**
- **Perto de você**: usa a localização do navegador e mostra licitações nos municípios num raio de 20 a 400 km
- **Detalhes**: órgão, prazos, valor estimado, **itens com preços**, **download do edital** e link para participar
- **Contas de usuário**: cadastro, login, alterar senha (senhas com hash scrypt, sessão em cookie HttpOnly)
- **Favoritos** salvos na conta
- **Alertas por e-mail e WhatsApp** com filtros de palavra-chave, estado, modalidade e valor
- **Planos** Grátis (2 alertas, só e-mail) e Pro (50 alertas + WhatsApp)
- **Documentos da empresa**: certidões e documentos de habilitação com validade, painel do que está em dia/vencendo/vencido
  e aviso por e-mail/WhatsApp 15, 7 e 1 dia antes de vencer
- **Orçamento**: importa a planilha orçamentária do edital (Excel/CSV) ou os itens do PNCP, calcula o BDI pela
  fórmula do TCU (com faixas de referência e BDI diferenciado para materiais), preço com BDI, teto do referencial,
  curva ABC, e gera a proposta readequada ao valor final (desconto linear ou sobre o BDI, com ajuste de centavos),
  em Excel e PDF
- **Assistente de lances**: planilha de preço mínimo (custo + despesas + impostos + margem), itens importados da licitação,
  painel da sessão que sugere o próximo lance e avisa quando não cobrir, registro dos lances e lembrete antes da sessão.
  Não dá lances automaticamente: o usuário dá os lances no portal
- **Recuperação de senha** por link enviado por e-mail (ou gerado pelo administrador)
- **Administração**: lista de usuários, troca de plano, status e atualização manual da base

## Como funciona

A cada 3 horas (configurável) o servidor baixa do PNCP **todas as licitações com propostas abertas**
e guarda numa base local **SQLite** (`data/radar.db`). Por isso as buscas são rápidas e permitem filtros
que o PNCP não oferece (valor, prazo, distância). Depois de cada atualização, os alertas são verificados
e os usuários recebem só as licitações **novas**.

Buscas de licitações **encerradas** são feitas direto no PNCP, em tempo real.

A primeira carga demora alguns minutos (são ~40 mil licitações). Durante ela o sistema já funciona,
consultando o PNCP diretamente.

## Como rodar (Windows, Mac ou Linux)

1. Instale o [Node.js](https://nodejs.org) **versão 22 ou mais nova** (o banco SQLite já vem embutido).
2. Na pasta do projeto:

   ```bash
   npm install
   ```

   ```bash
   npm start
   ```

3. Abra http://localhost:3000 e **crie sua conta: o primeiro usuário cadastrado vira administrador** (plano Pro).

## Configuração (`.env`)

Copie `.env.example` para `.env` e ajuste:

| Variável | Para que serve |
|---|---|
| `SMTP_*` | Envio dos alertas por e-mail. Com Gmail, use uma **senha de app** (Conta Google → Segurança → Verificação em duas etapas → Senhas de app) |
| `BASE_URL` | Endereço público do sistema, usado nos links dos alertas |
| `SYNC_INTERVAL_MIN` | De quanto em quanto tempo atualizar a base (padrão 180 min) |
| `COOKIE_SECURE` | `true` quando publicado com HTTPS |
| `CONTATO_EMAIL` | E-mail que recebe pedidos de upgrade para o Pro |

## Alertas por WhatsApp

Usa o serviço gratuito **CallMeBot**. Cada usuário Pro, em "Minha conta":

1. Salva o número +34 644 51 95 23 nos contatos
2. Envia pelo WhatsApp: `I allow callmebot to send me messages`
3. Recebe uma *apikey* e cola no sistema junto com seu número, depois clica em "Enviar teste"

Para volume maior/uso comercial, troque `enviarWhatsApp` em `lib/notificar.js` por uma API paga
(Z-API, Twilio ou a API oficial do WhatsApp Business).

## Planos e cobrança

Os limites ficam em `lib/auth.js` (`PLANOS`). Hoje o administrador ativa o Pro manualmente na tela
"Administração". Para cobrança automática, integre um gateway (Mercado Pago, Asaas, Stripe) que, ao confirmar
o pagamento, chame a mesma atualização de plano.

## Estrutura

```
server.js            Servidor Express e rotas da API
lib/db.js            Banco SQLite (usuários, sessões, alertas, favoritos, licitações + busca textual)
lib/pncp.js          Cliente das APIs do PNCP (busca, consulta de propostas, itens, arquivos)
lib/licitacoes.js    Sincronização da base local, busca, "perto de você" e estatísticas
lib/auth.js          Cadastro, login, sessões e planos
lib/alertas.js       Alertas por usuário
lib/notificar.js     Envio de e-mail (SMTP) e WhatsApp (CallMeBot)
lib/municipios.json  Coordenadas dos 5.571 municípios (fonte: kelvins/municipios-brasileiros, MIT)
public/              Interface (HTML + Bootstrap + JavaScript)
data/                Banco de dados (criado automaticamente — faça backup!)
```

## Testes

```bash
npm test            # 157 testes sem rede (rápido)
npm run check       # confere a sintaxe de todo o código
npm run test:telas  # abre as telas num navegador (precisa do Playwright)
npm run test:smoke  # ponta a ponta na API (servidor ligado em localhost:3000)
```

O `test:smoke` testa busca, filtros, "perto de você", contas, favoritos, alertas, documentos, assistente de lances e segurança (45 verificações).
Para testar o site publicado, passe o endereço (crie sua conta de administrador no site antes):

```bash
npm run test:smoke -- https://seu-site.up.railway.app
```

## Publicar na internet (Railway)

1. Envie o código para um repositório no GitHub.
2. Em https://railway.com entre com o GitHub → **New Project** → **Deploy from GitHub repo** → escolha o repositório.
   O Railway usa o `Dockerfile` automaticamente.
3. No serviço criado: **Settings → Networking → Generate Domain** (gera o endereço `*.up.railway.app`).
4. **Disco persistente** (obrigatório, senão o banco é apagado a cada atualização):
   clique com o botão direito no serviço → **Attach Volume** → caminho de montagem **`/app/data`**.
5. **Variables**: adicione `BASE_URL` (o endereço gerado), `COOKIE_SECURE=true`, `CONTATO_EMAIL`
   e as variáveis `SMTP_*` do `.env.example`.
6. Abra o endereço e **crie sua conta primeiro** (vira administradora). A primeira carga do PNCP leva alguns minutos.

Cada `git push` no repositório publica a nova versão automaticamente.
Domínio próprio (ex.: radarlicitacoes.com.br): **Settings → Networking → Custom Domain**.
