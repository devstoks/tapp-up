# Dia 3 — Pedidos, comanda, cozinha, Salão e pagamentos

Este documento explica **o que foi feito e, principalmente, por que foi feito assim**. Onde houve mais de um caminho, os outros estão listados para você poder discordar com conhecimento de causa. As decisões de linguagem do negócio (comanda, sessão, D1–D5) vêm do glossário do projeto (`meetcoffe-v2-glossario.md`).

> **Dois avisos antes de ler o resto**
> 1. **O Mercado Pago foi testado só contra um Mercado Pago de mentira** (`testing/fakeMp.ts`). Não houve credencial de teste nem maquininha. Antes de cobrar cliente de verdade, faça a homologação da seção 12.
> 2. **Docker e Nginx continuam não testados** (ver `04-como-rodar.md`). O Dia 3 acrescentou um bloco do Nginx para o tempo real; ele está escrito, não rodado.

## 0. O que existe agora

| Peça | Onde |
|---|---|
| Celular da mesa: entrar na mesa, pedir, ver a comanda, **encerrar a comanda**, "Quero pedir mais", **Sino do garçom**, **Wi-Fi na tela**, **Avaliação** | `routes/tenantOrders.ts`, `web/src/tenant/PublicMenu.tsx` e `tenant/customer/*` (**as telas foram refeitas no visual da V1 depois deste dia: ver `08-visual-da-v1-no-v2.md`**) |
| **Grupos de opções** do produto (tamanho, adicionais…), editor no cadastro do produto | `routes/tenantOptions.ts`, `tenant/admin/OptionsEditor.tsx` |
| **Cozinha** (quadro Recebido → Preparando → Pronto → Entregue, ao vivo, com som) | `routes/tenantStaff.ts`, `tenant/admin/staff/Kitchen.tsx` |
| **Comandas**: abrir mesa, anotar pedido pelo atendente, cobrar, registrar pagamento, cobrar na maquininha, desfazer, tirar a taxa, cancelar | `routes/tenantStaff.ts`, `routes/tenantPayments.ts`, `staff/Tabs.tsx`, `TabDetail.tsx`, `PayForms.tsx`, `AddOrder.tsx` |
| **Salão** (recurso pago `staff_panel`): todas as mesas de uma vez, com os chamados | `GET /admin/salon`, `staff/Salon.tsx` |
| **Ajustes** (dono): taxa de serviço, "só o atendente abre a mesa", Wi-Fi, **conectar o Mercado Pago** | `routes/tenantSettings.ts`, `staff/Settings.tsx` |
| **Avaliações** (recurso `reviews`, só o dono) | `routes/tenantReviews.ts`, `staff/Reviews.tsx` |
| **Tempo real por SSE** | `lib/events.ts`, `staff/live.tsx`, **`docs/adr/001-tempo-real-sse.md`** |
| **Mercado Pago Point** (conta de cada restaurante), webhook com assinatura, token criptografado | `lib/mercadopago.ts`, `lib/secrets.ts`, `routes/tenantPayments.ts` |
| Exportação da empresa agora inclui pedidos, pagamentos, avaliações e a **conta** de pagamento (só metadados, nunca o token) | `lib/exportPackage.ts` |
| Duas migrations: `20261127000000_pedidos_e_opcoes` (10 tabelas) e `20261128000000_conta_mercadopago` | `apps/api/prisma/migrations` |

Recursos (flags) que ficaram **prontos** no catálogo: `waiter_bell` (Sino), `wifi` (Wi-Fi na tela), `reviews` (Avaliações), `staff_panel` (Salão). Desligue um na página da empresa no painel da UPVO e a rota responde 403 e a tela some, sem deploy.

### Rotas novas (todas em `/api/tenant`, no endereço da empresa)

| Rota | Quem |
|---|---|
| `POST /table/:code/enter`, `GET /table/:code/tab`, `POST /table/:code/orders`, `/bill`, `/reopen` | cliente (sem login; identificado pelo cookie do aparelho) |
| `POST /table/:code/bell` · `POST /table/:code/review` | cliente, só se o recurso está ligado |
| `GET /admin/stream` | equipe (tempo real) |
| `GET /admin/orders?scope=active\|recent`, `POST /admin/orders/:id/status`, `/cancel` | equipe |
| `GET /admin/tabs?scope=active\|closed`, `GET /admin/tabs/:id`, `POST /admin/tabs`, `POST /admin/tabs/:id/orders`, `PATCH /admin/tabs/:id`, `POST /admin/tabs/:id/cancel`, `/reopen` | equipe |
| `POST /admin/tabs/:id/charge`, `/payments`, `/point`, `/payments/:pid/cancel` | equipe |
| `GET /admin/calls`, `POST /admin/calls/:id/resolve` | equipe, recurso `waiter_bell` |
| `GET /admin/salon` | equipe, recurso `staff_panel` |
| `GET/PUT /admin/products/:id/options` | equipe |
| `GET /admin/settings` (equipe) · `PUT /admin/settings` | só o dono muda |
| `GET /admin/reviews` | só o dono, recurso `reviews` |
| `GET/PUT/DELETE /admin/payments/mercadopago`, `POST …/test` | equipe vê se a maquininha está pronta; **só o dono** conecta |
| `POST /webhooks/mercadopago` | o Mercado Pago (fora do bloqueio de empresa suspensa; ver seção 7) |

---

## 1. Como o celular da mesa sabe quem ele é (sem cadastro)

**A pergunta:** o cliente não tem conta. Como o servidor sabe que o segundo pedido veio da *mesma* comanda, e que "Celular 2" é um aparelho diferente do "Celular 1"?

**A resposta:** um cookie `mc_dev` com um número aleatório (o "crachá do aparelho"). No banco fica só o **hash** dele (`tab_devices`), preso a **uma** comanda. Quem lesse o banco não consegue se passar por um aparelho. O cookie **não é login de pessoa**: é só "este celular está nesta comanda".

- Uma comanda aceita até **12 aparelhos** (`MAX_DEVICES_PER_TAB`); acima disso, "peça ajuda a um atendente".
- O QR identifica a **mesa**, não a sessão (glossário). Depois que a comanda é paga, ler o QR de novo abre uma sessão nova.
- Quem **não** estava na comanda e lê o QR enquanto ela está **Em pagamento** não entra (D5).

**Alternativa descartada:** pedir nome/telefone a cada cliente. Mais atrito na mesa para ganhar uma informação que o glossário (D1) já decidiu que não precisamos ("não há atribuição de item por pessoa").

## 2. A comanda e os seus estados

```
                ┌─────── "Encerrar comanda" (cliente) ───────┐
                ▼                                            │
 (mesa livre) ─▶ ABERTA ──────────────▶ CONTA PEDIDA ───▶ EM PAGAMENTO ───▶ PAGA
   1º pedido      ▲  ▲                      │  ▲              │  │
                  │  └──"Quero pedir mais"──┘  │              │  └─ pagamentos aprovados ≥ total (D3)
                  │      (cliente)             │              │
                  └──── atendente anota pedido─┘              └─ "Voltar a aceitar pedidos" (atendente)
                                                                 volta para ABERTA

 CANCELADA: o atendente cancela a comanda (só se não houve pagamento aprovado)
```

As cinco decisões do glossário, e onde moram no código:

| | Regra | Onde |
|---|---|---|
| **D1** | Ticket médio = total ÷ nº de pessoas; sem atribuir item a pessoa | `partySize` na comanda; perguntado **uma vez**, na Entrada (v13c: a comanda já abre aí, quando a pessoa dá o nome; o 1º pedido continua abrindo a comanda se a Entrada não chegou a abri-la) |
| **D2** | Encerrar comanda **bloqueia novos pedidos** | `POST /table/:code/orders` recusa em `BILL_REQUESTED` |
| **D3** | Paga = pagamentos **aprovados** ≥ total | `lib/orders.ts: tabTotals` + `settleIfPaid`. Pendente/recusado/cancelado **não contam** |
| **D4** | Nada é apagado | pedido cancelado fica com motivo; pagamento desfeito vira `CANCELED` (não é apagado); comanda cancelada guarda o motivo |
| **D5** | Em pagamento, o celular só mostra "Aguardando pagamento" | `PayingBanner` na tela do cliente; o botão "Adicionar" some |

### Um desvio que você precisa conhecer (e pode discordar)

O glossário diz que, depois de "Encerrar comanda", **reler o QR** reabre a comanda se a cobrança ainda não foi enviada. **Implementei um botão explícito, "Quero pedir mais"** (`POST /table/:code/reopen`), e reler o QR **não** reabre sozinho.

**Por quê:** reabrir "sem querer" é pior que reabrir "de propósito". Se o cliente encerra, vai ao caixa, e outro membro da mesa relê o QR para ver o cardápio, a comanda reabriria e o garçom, que já ia levar a conta, ficaria com uma conta que mudou sozinha. Com o botão, a intenção é inequívoca.
**Quanto custa mudar:** pouco. É trocar uma chamada em `useTable.ts` (reler o QR passa a chamar `/reopen` quando a fase é `BILL_REQUESTED`). Me diga se prefere o comportamento do glossário.

**Reabertura pelo atendente** (era uma pergunta em aberto no glossário): **implementada como a proposta**. "Voltar a aceitar pedidos" cancela cobranças **ainda não aprovadas**, **pagamentos já aprovados continuam valendo** e o saldo é recalculado. A comanda só volta a ficar "paga" quando tudo estiver coberto de novo. D3 vale sem exceção.

### Acréscimos da comanda em 28/11 (detalhes em `docs/08`)

- **Pedido “para quem”:** `order_items.dinerName` (opcional, 1 a 40 caracteres). Aparece na cozinha, no detalhe da comanda e na exportação.
- **Forma de pagamento pedida:** `Tab.billMethod` (`PIX`, `DEBIT`, `CREDIT`, `CASH`) e `Tab.billScope` (`TABLE`, `INDIVIDUAL`) são preenchidos por `POST /tab/bill` (corpo opcional) e apagados ao reabrir. É só um aviso para o atendente: **nenhum pagamento é criado**.
- **Pedido recusado por falta de estoque:** 409 `OUT_OF_STOCK` (só empresas com Estoque; ver `docs/11`).

## 3. Dinheiro: centavos, taxa e "o preço quem manda é o servidor"

- **Tudo em centavos inteiros** (`priceCents`, `amountCents`…). Nenhum `float` toca em dinheiro: `0,1 + 0,2` em ponto flutuante não dá `0,3`, e na conta de um restaurante isso vira "R$ 0,01 sobrando" em tudo.
- **Taxa de serviço calculada uma vez, sobre o subtotal** (não por pedido), arredondando para o centavo mais próximo: `floor((subtotal × bps + 5000) / 10000)`. Calcular por pedido acumularia erros de arredondamento. `bps` = centésimos de por cento (1000 = 10%).
- **A taxa é gravada na comanda quando ela é aberta** (`tabs.serviceFeeBps`). Mudar a taxa em Ajustes vale para as comandas **novas**; uma conta que já está aberta não muda de valor no meio do jantar. O atendente pode **tirar a taxa de uma comanda** ("o cliente pediu para não pagar"): recusado se o que já foi pago passaria do novo total.
- **O celular nunca decide preço.** Ele manda ids (produto, opções) e quantidades. O servidor busca o preço **atual** no banco, soma as opções, calcula o total e grava o preço no item (assim o histórico não muda se você reajustar o cardápio depois). O celular também manda o total que **ele** mostrou (`expectedTotalCents`); se o servidor calcular outro valor (você mudou um preço enquanto o cliente montava o pedido), responde **409 `PRICE_CHANGED`** com o valor novo e o cliente confere antes de enviar de novo. Cliente nenhum paga um preço que não viu.

## 4. Dois atendentes tocando na mesma coisa

Três mecanismos, cada um para um problema diferente:

| Problema | Mecanismo | Como se vê |
|---|---|---|
| Clicar duas vezes (ou a internet cair e a tela repetir) cria **dois** pedidos/pagamentos | **Chave de idempotência**: um UUID gerado na tela por tentativa. O servidor guarda a chave; a mesma chave devolve o **mesmo** registro (`replay: true`), nunca um segundo | Pedido e pagamento levam `idempotencyKey`; mesma chave com **outros dados** → 409 `IDEMPOTENCY_CONFLICT` |
| Duas pessoas registrando "a última parte" do pagamento **ao mesmo tempo** passariam do total | **`lockCompany`**: um *advisory lock* do Postgres por empresa, dentro da transação de qualquer mudança de dinheiro/pedido. Uma espera a outra | Nunca existe "pago a mais" |
| Dois atendentes mudando o **estado** do mesmo pedido | **Compare-and-set**: `UPDATE … WHERE id = … AND status = <o que eu li>`; se mudou no meio, 0 linhas → 409 `CONFLICT` | "Outra pessoa acabou de mudar este pedido. A tela foi atualizada." |

Na tela, a chave de idempotência está **atrelada ao que se envia** (forma + valor): repetir o mesmo envio reaproveita a chave; mudou o valor, a chave muda (senão o servidor recusaria a "tentativa já usada com outros dados").

## 5. Grupos de opções (tamanho, adicionais…)

Exemplo: o Cappuccino tem o grupo **Tamanho** (obrigatório, escolha 1: Pequeno +R$ 0, Grande +R$ 3,00) e **Adicionais** (opcional, até 2: Chantilly +R$ 2,00, Calda +R$ 1,50).

- Cada grupo tem **mínimo** e **máximo**. Mínimo 1 = obrigatório. O texto que o cliente vê ("Obrigatório · escolha 1", "Opcional · até 2") sai desses dois números, e o editor mostra uma prévia dele enquanto você digita.
- **Opções SOMAM ao preço** (`priceDeltaCents ≥ 0`). Não há opção que "substitui" o preço: mais simples de entender e de conferir.
- Opção **desligada** some para o cliente, mas continua cadastrada (acabou o chantilly hoje). Grupo cujas opções estão todas desligadas nem aparece.
- **O editor salva o conjunto inteiro de uma vez** (`PUT`), numa transação. Grupos e opções que já existiam são reconhecidos pelo `id` e **mantêm o mesmo id**: um carrinho aberto num celular continua válido depois de você corrigir um preço. O que sumiu da lista é apagado. Ou salva tudo, ou nada.
- O servidor impede o impossível: máximo menor que o mínimo; "exige 2 escolhas mas só 1 opção está ligada" (ninguém conseguiria pedir o produto); nome repetido; mais de 8 grupos ou 30 opções.
- **Por que não "opção por item da comanda como linha de produto"?** Seria um produto novo por combinação (Cappuccino Grande, Cappuccino Grande com Calda…): explode o cadastro. Opções mantêm **um** produto e N escolhas.

## 6. Tempo real

Decisão e alternativas em **`docs/adr/001-tempo-real-sse.md`**. Resumo: **SSE**, e o aviso é só um sino ("mudou alguma coisa"); a tela busca a lista de novo. Um aviso perdido não faz mal.

No painel, **uma** conexão serve todas as telas (`LiveProvider`). Quem está na Comandas também ouve "pedido novo" (com som, se ligado) e "Mesa 4 chamou o garçom". O número no ícone **Cozinha** e o título da aba (`(2) Café Demo · Painel`) mostram quantos pedidos esperam, para quem deixa o painel numa aba em segundo plano. O tempo "há 8 min" de cada cartão usa o **relógio do servidor** (a API manda `now`): um tablet com a hora errada não faz o cartão mentir.

## 7. Pagamentos

### 7.1 Começar a cobrar

O atendente toca em **Cobrar a conta**: a comanda vai a **Em pagamento**. O celular da mesa passa a mostrar só "Aguardando pagamento" (D5). Para pedir mais depois, "Voltar a aceitar pedidos".

### 7.2 Registrar à mão (dinheiro, Pix, cartão da maquininha da casa, outro)

Vale **na hora** (aprovado). O valor tem que caber no que falta pagar; se passar, 409 `OVERPAY` com a mensagem "O valor passa do que falta pagar (R$ 27,50)". A tela oferece atalhos para **dividir o que falta** (1/2, 1/3, 1/4). "Desfazer" marca como `CANCELED` (D4: o registro continua no histórico), e só enquanto a comanda está em cobrança.

### 7.3 Maquininha Mercado Pago Point

1. O atendente escolhe o valor e toca **Cobrar na maquininha**. O sistema cria um pagamento **PENDENTE** no banco (dentro de uma transação) e **depois**, fora dela, pede ao Mercado Pago que mostre a cobrança na maquininha. Nunca seguramos uma transação aberta esperando a internet.
2. O pedido ao Mercado Pago usa **o id do nosso pagamento como chave de idempotência**. Se a resposta se perder (rede, erro 5xx), o pagamento fica **PENDENTE**, a tela mostra "Não sei se a cobrança chegou… repetir é seguro" e **tocar de novo não cobra duas vezes**. Se o Mercado Pago **recusa claramente** (erro 4xx), o pagamento vira `REJECTED`.
3. **Só o webhook aprova.** Quando o cliente paga na maquininha, o Mercado Pago avisa `POST /webhooks/mercadopago`. A comanda só fecha depois disso.
4. **Uma cobrança pendente por empresa por vez** (uma maquininha atende uma por vez): outra tentativa recebe `TERMINAL_BUSY`. Se um dia houver mais de uma maquininha por empresa, é aqui que entra o filtro por maquininha.
5. Cobrança pendente na maquininha **reserva** parte do saldo: o atendente não consegue registrar à mão um valor que, somado ao pendente, passe do total.
6. **Estorno de pagamento já aprovado na Point se faz no app do Mercado Pago**, não aqui (`MP_REFUNDS_ELSEWHERE`). Se um estorno acontecer lá, o webhook `refunded` anota na comanda: antes de fechar, o pagamento deixa de contar; depois de fechar, só avisa a equipe (`payment.attention`).

### 7.4 O webhook (a parte mais perigosa do sistema)

Qualquer pessoa na internet pode mandar uma requisição para `/webhooks/mercadopago` dizendo "pagamento aprovado". Por isso:

1. **Confere a assinatura** (HMAC-SHA256 com a "assinatura secreta" que o restaurante cadastrou; comparação em tempo constante). Sem assinatura válida: 401. Quem erra a assinatura muitas vezes do mesmo IP é **barrado** (`FailLimiter`).
2. **Nunca acredita no corpo do aviso.** Usa só o **id** do order e **pergunta ao Mercado Pago**, com o token do restaurante, como está o pedido. Se alguém forjar um aviso com assinatura de outra aplicação, a consulta mostra que não foi pago.
3. **O valor tem que ser exatamente o cobrado.** Divergiu: não aprova, anota "Valor divergente… confira no Mercado Pago" e avisa a equipe.
4. **Dinheiro que entrou nunca é ignorado.** Aprovação que chega depois de a cobrança ter sido cancelada **é registrada** e dispara um alerta (`late_approval`) para alguém conferir.
5. É montado **antes** do filtro "empresa suspensa": pagamento já feito precisa ser registrado mesmo que a empresa tenha sido suspensa um minuto antes. A empresa vem do **endereço** (cada restaurante cadastra o seu: `https://empresa.seudominio/api/tenant/webhooks/mercadopago`).

### 7.5 Segredos: o token do Mercado Pago de cada restaurante

O token dá poder de **cobrar e consultar** na conta do restaurante. Tratamento:

- Criptografado no banco com **AES-256-GCM** (`lib/secrets.ts`), com a chave **`SECRETS_KEY`** que vive **só** no `.env` do servidor. Quem roubar um *dump* do banco **não** lê os tokens.
- **Nunca volta** para a tela: a API só devolve os 4 últimos caracteres (`…0000`) e se há conta conectada. Nem a exportação da empresa leva o token (só metadados).
- Só o **dono** conecta, troca e desconecta. A equipe só vê se a maquininha está pronta.
- **Sem `SECRETS_KEY` o sistema funciona normal**; só não deixa conectar o Mercado Pago (a tela explica). **Guarde uma cópia da chave fora do servidor** (gerenciador de senhas). Se perdê-la, os tokens ficam ilegíveis (a API avisa `MP_SECRET_UNREADABLE`) e cada restaurante conecta de novo. **Não troque a chave** de uma instalação com restaurantes conectados sem antes reconectar todos.

**De quem é a conta do Mercado Pago? De cada restaurante.** Foi a sua decisão neste dia. O dinheiro cai direto na conta dele; a UPVO nunca "segura" dinheiro de cliente (sem risco de intermediação financeira e sem ter que repassar). O custo: cada restaurante precisa criar a aplicação no Mercado Pago e copiar token e assinatura secreta (o passo a passo está em Ajustes e na seção 12).

## 8. Recursos incluídos e o Salão

- **Sino do garçom** (`waiter_bell`): botão "Chamar garçom" no cabeçalho do cardápio do cliente. O chamado aparece **ao vivo** para a equipe (Comandas e Salão), o mais antigo primeiro, com há quanto tempo espera. **"Já atendi"** resolve (e avisa os outros atendentes); dois atendentes tocando juntos não dão erro. Chamar de novo enquanto há um aberto não cria outro.
- **Wi-Fi na tela** (`wifi`): o dono cadastra nome e senha em Ajustes; aparecem na comanda do cliente **depois que ele entrou na mesa** (não numa tela pública), com botão de copiar.
- **Avaliações** (`reviews`): depois de pagar, o cliente vê "Como foi a sua visita?" (1–5 estrelas + comentário opcional, uma vez por aparelho). O dono vê média, distribuição e a lista em **Avaliações**. Nota **1 ou 2** dispara um aviso ao vivo para o dono em qualquer tela do painel. Só o dono lê: é opinião sobre o negócio, não ferramenta de atendimento.
- **Salão** (`staff_panel`): grade com todas as mesas (livre / aberta / pediu a conta / em pagamento), o valor, quantos pedidos estão na cozinha e o sino pulsando em quem chamou. Mesa livre → abre a comanda; ocupada → abre a conta.
- **Só o atendente abre a mesa** (Ajustes): ligado, quem lê o QR numa mesa livre vê "Chame um atendente" e só pede depois que a comanda for aberta. Desligado (padrão), o cliente abre a mesa ao pedir.

## 9. O painel do restaurante (o lado da tela)

Em `apps/web/src/tenant/admin/`:

| Arquivo | O que faz |
|---|---|
| `AdminApp.tsx` | Menu lateral (tablet/PC) e barra de baixo (celular: 4 atalhos + "Mais"); recursos desligados somem do menu e as rotas redirecionam |
| `staff/live.tsx` | `LiveProvider` (uma conexão SSE) e `useLiveLoad` (carrega e recarrega sozinho quando algo muda) |
| `staff/Kitchen.tsx` | Quadro de 3 colunas no tablet; no celular, uma coluna por vez com contador. "Já está pronto" pula etapas (café simples). Cartão fica em alerta após 10 min |
| `staff/Tabs.tsx`, `TabDetail.tsx`, `TabFlow.tsx` | Lista de comandas e a comanda em detalhe. **Só uma janela por vez** (a da ação em curso substitui a principal e a principal volta atualizada): duas janelas empilhadas brigam pelo foco e pelo `Esc` |
| `staff/PayForms.tsx` | Registrar pagamento e cobrar na maquininha (com a chave de idempotência por tentativa) |
| `staff/AddOrder.tsx` | Anotar pedido pelo atendente, reaproveitando carrinho e escolha de opções do celular do cliente |
| `staff/Salon.tsx`, `Calls.tsx`, `Reviews.tsx`, `Settings.tsx` | O que o nome diz |
| `OptionsEditor.tsx` | Editor de grupos de opções dentro do cadastro do produto |
| `staff/sound.ts` | O "ding": gerado no aparelho (Web Audio). Precisa de um toque na tela para ser liberado pelo navegador, por isso o botão **Som** |

**O que o cliente baixa:** o painel (da UPVO e do restaurante) é carregado **sob demanda**. Quem lê o QR no celular baixa só o cardápio (≈ 99 KB comprimidos); o painel do restaurante (≈ 39 KB) só quem abre `/admin`.

## 10. Atualizando uma instalação que já existe

```bash
# API
cd apps/api
npm run db:generate
npm run db:deploy              # aplica 20261127000000_pedidos_e_opcoes e 20261128000000_conta_mercadopago
# no .env da API (ou da raiz, no Docker): gere e GUARDE uma cópia fora do servidor
#   SECRETS_KEY=$(openssl rand -hex 32)
# reinicie a API

# Front
cd apps/web && npm install     # sem pacote novo, mas confere o lockfile
```

- **Nginx:** copie o `infra/nginx/default.conf` novo (tem o bloco `location = /api/tenant/admin/stream`). Sem ele, o ao vivo atrasa em produção.
- **Ligar os recursos extras** para uma empresa: painel da UPVO → empresa → Recursos → Sino do garçom, Wi-Fi na tela, Avaliações, Painel do funcionário (Salão).
- **Empresas que já existiam** ganham `company_settings` com os padrões (taxa 10%, cliente abre a mesa) na primeira leitura; nada a fazer.

## 11. Roteiro de teste manual (15 minutos)

**Passo 0:** crie a empresa de demonstração (`cd apps/api && npm run seed:demo -- --handle <seu @>`, ver `04-como-rodar.md`); ela já vem com cardápio, opções, 4 mesas e Wi-Fi. Se um link não abrir, veja "Este site não pode ser acessado" no mesmo documento.

Abra duas janelas: o painel do restaurante (`/admin`) numa janela larga, e o cardápio de uma mesa (`/m/<código>`) numa janela estreita ou no celular.

1. **Ajustes:** confira a taxa de 10% e o Wi-Fi. Na demonstração, o **Cappuccino** já tem as opções Tamanho (obrigatório) e Adicionais (até 2); abra o produto em Cardápio para ver o editor.
2. **Celular:** abra o QR da mesa 1. Escolha o Cappuccino; o botão "Adicionar" fica desabilitado até escolher o tamanho. Envie o pedido (informe quantas pessoas).
3. **Painel, Cozinha:** o pedido aparece **sem recarregar**, com o ding se o som estiver ligado. Toque em **Começar a preparar**; o celular mostra "Preparando" em até 4 s.
4. **Celular:** toque em **Chamar garçom**. No painel (Comandas ou Salão) aparece "Chamando o garçom (1)". Toque **Já atendi**.
5. **Painel, Comandas:** abra a mesa 1, **Anotar pedido** (um item com opções) e confira o total (itens + 10%).
6. **Cobrar a conta.** O celular passa para "Aguardando pagamento". **Registrar pagamento** de um valor **maior** que o que falta: deve recusar. Registre metade em dinheiro, **Desfazer**, registre tudo em Pix: "Comanda paga".
7. **Celular:** "Comanda paga" e a avaliação. Dê nota 2: o dono recebe um aviso ao vivo.
8. **Derrubar a API** (`Ctrl+C`) com o painel aberto: aparece "Reconectando…". Suba de novo: volta a "Ao vivo" sozinho.

(Este roteiro foi executado de ponta a ponta num Chrome automatizado, em celular e desktop, sem erro no console.)

## 12. Homologação do Mercado Pago (antes do primeiro cliente de verdade)

O código foi escrito a partir da documentação oficial (conferida em 25/11/2026) e testado contra um Mercado Pago **de mentira**. Itens que **só a API real confirma**; teste cada um com credenciais de **teste** (`TEST-…`) e uma maquininha em **modo PDV**:

| # | O que conferir | Onde olhar se falhar |
|---|---|---|
| 1 | **Listar maquininhas** (Ajustes → Testar e listar): aparece a sua Point? Mostra `operating_mode`? | `MercadoPago.listTerminals` — o formato da resposta (`data.terminals`) foi suposto da documentação |
| 2 | **Criar cobrança** (Comandas → Cobrar na maquininha): aparece na Point o valor certo? | `createPointOrder` — corpo (`type: "point"`, `transactions.payments[0].amount` em **texto** com 2 casas, `config.point.terminal_id`, `expiration_time: "PT10M"`) |
| 3 | **Pagar na Point** (cartão de teste): chega o webhook? A comanda fecha? | `POST /webhooks/mercadopago`; veja `docker compose logs api`. Cadastre a URL do webhook e o evento de pedidos (**Order**) no painel de desenvolvedores do Mercado Pago |
| 4 | **Assinatura do webhook:** com a "assinatura secreta" correta, o aviso é aceito? (se não for, 401 `BAD_SIGNATURE`) | `verifyMpSignature` — o *manifesto* (`id:<data.id>;request-id:<x-request-id>;ts:<ts>;`) foi escrito da documentação |
| 5 | **Cancelar uma cobrança pendente** (Cancelar cobrança): some da Point? A resposta 202 ("pedido à maquininha") e o cancelamento posterior chegam? | `cancelOrder` — inclui o cabeçalho `x-allow-cancelable-status: at_terminal` para cobrança já na maquininha |
| 6 | **Recusar** (cartão de teste que o Mercado Pago recusa): o pagamento vira `REJECTED`? | `interpretOrder` |
| 7 | **Valor errado:** o aviso com valor diferente do cobrado não aprova e gera alerta? (o teste automático cobre; confirme que o campo certo do order tem o valor pago: `total_paid_amount`) | `interpretOrder`, rota do webhook |
| 8 | **Estorno** no app do Mercado Pago depois de pago: a comanda anota e avisa? | webhook `refunded` |
| 9 | **Repetir a chamada** quando a internet cai (desligue o Wi-Fi no meio): "Não sei se a cobrança chegou… repetir é seguro" e, ao repetir, **uma** cobrança na Point | `X-Idempotency-Key` = id do pagamento |

Se algum campo vier diferente do que o código supõe, **a correção é local** (em `lib/mercadopago.ts`; o resto não conhece o formato do Mercado Pago). Atualize o `fakeMp.ts` para o formato real, para o teste automático passar a proteger o que foi descoberto.

## 13. O que foi testado e o que não foi

| Item | Estado |
|---|---|
| API: **309 testes automáticos** (banco PostgreSQL real). Novos no Dia 3: pedidos e cálculo (`pedidos`, `orders`, `pedidos-banco`), opções (`opcoes`), cozinha e comandas (`cozinha`), pagamentos (`pagamentos`, 54), segredos do Mercado Pago (`segredos-mp`), recursos extras (`recursos`), SSE e entrega de eventos | ✔ passam |
| Tela do cliente e painel do restaurante num Chrome automatizado (celular e desktop), pedido chegando ao vivo, cobrança, desfazer, chamado, Salão, Ajustes, editor de opções, avaliação com alerta, **queda e volta da API**, **sessão vencida** | ✔ conferido, sem erros no console |
| `tsc` da API e do front; build do front | ✔ sem erros |
| **Mercado Pago real** (Point, webhook, assinatura, cancelamento) | ✘ **não testado** (só o de mentira). Ver seção 12 |
| **Nginx com SSE**, **Docker**, `prisma migrate deploy` a partir do zero, Cloudflare, HTTPS | ✘ não testado |
| Pagamento online do cliente pelo celular (Pix na própria tela) | **não existe** (fora do escopo; o cliente paga na maquininha/caixa) |

## 14. Limitações conhecidas e perguntas em aberto

1. **Reabrir depois de "Encerrar comanda" é um botão, não reler o QR** (seção 2). Decisão sua.
2. **Uma cobrança pendente na Point por empresa** (seção 7.3). Se a casa tiver duas maquininhas, é preciso escolher a maquininha por cobrança.
3. **Cancelar/estornar pagamento aprovado da Point é no app do Mercado Pago.** Aqui só se anota.
4. **O hub de tempo real vive na memória de um processo** (`docs/adr/001`). Vale para 1 processo da API por servidor.
5. **Dono desligado ou empresa suspensa perdem o ao vivo em até 30 min** (a conexão já aberta só reconfere o login quando é refeita). O acesso às ações (`POST`) é cortado na hora.
6. **Em aberto (negócio):** preço do módulo **Estoque/Filiais**; marca (**TAPP × TOCCA**).
7. **Dia 4 (próximo):** subir na VPS, backup com restauração testada, scripts de migração entre servidores e o importador (agora inclui pedidos, pagamentos e a conta de pagamento).
