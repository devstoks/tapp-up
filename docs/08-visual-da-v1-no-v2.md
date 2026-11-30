# Visual da V1 dentro da V2 — Feed, Lista, comanda e tela inicial

> **Atualização v13 (30/11):** o cliente agora vê o **novo fluxo noturno** (lista com fotos → Feed do produto → escolhas → revisão): veja `14-novo-fluxo-do-cliente.md`. Este documento descreve o visual da V1, que ficou como referência (a escolha "Feed ou Lista" e o tutorial do Feed não existem mais para o cliente).

Este documento explica **o que mudou, por que mudou e onde mexer**. Nasceu de um pedido seu depois de testar o Dia 3: *"não curti esse layout; quero literalmente manter visualmente a versão antiga"*, com uma exceção: **se a casa ligou algum recurso, a primeira tela é uma tela inicial** (banner da loja, botão Cardápio, sino, Wi-Fi...). Ao tocar em **Cardápio**, tudo volta a ser a V1.

> **O que não mudou:** nenhuma regra de negócio. Comanda única por mesa, taxa de serviço calculada uma vez sobre o total, preço conferido pelo servidor, tempo real, pagamento, tudo do Dia 3 continua igual. Trocamos **o que o cliente vê**; por baixo, a API é a mesma (com três acréscimos pequenos, na seção 4).

## 1. O caminho do cliente, tela por tela

```
QR da mesa
   │
   ├─ a casa ligou sino/Wi-Fi/avaliações? ── sim ──► TELA INICIAL (banner, logo, CARDÁPIO, atalhos)
   │                                         │                        │ toque em CARDÁPIO
   │                                         └─ não ─────────────────┐│
   ▼                                                                 ▼▼
ENTRADA (1ª vez nesta visita):  "Como podemos te chamar?" → "Feed ou Lista?"
   ▼
FEED (tela cheia, deslizar)  ◄──── "Ver em lista" / "Feed" ────►  LISTA (seções, foto ao lado)
   │  "+"  → (opções?) → comanda: NOVOS PEDIDOS → Enviar → "Pedido enviado!"
   │  comanda: COMANDA DA MESA (todos os pedidos, taxa, Wi-Fi) → ENCERRAR COMANDA
   ▼
tela branca "Comanda encerrada" (+ "Quero pedir mais")  →  "Aguardando pagamento"  →  "Obrigado!" (+ estrelas, Google)
```

| Tela | Arquivo | Observação |
|---|---|---|
| Tela inicial | `tenant/customer/Home.tsx` | Só existe se a casa tem algum recurso ligado (`company.features` não vazio). O sino e o Wi-Fi só aparecem com o QR da mesa; "Avaliar no Google" aparece com o link cadastrado. |
| Entrada | `EntryFlow.tsx` | (v13b: agora é a tela 1, ver `14-novo-fluxo-do-cliente.md`.) Nome (guardado no aparelho) + Feed ou Lista (vale 12 h por mesa). Sem QR (cardápio aberto direto) não há entrada: é só vitrine. |
| Feed | `FeedView.tsx`, `FeedSlide.tsx` | Gesto vertical troca de produto, horizontal troca de foto, categorias sobre a foto. Foto horizontal ou muito diferente da tela vira "inteira sobre fundo desfocado" (igual à V1). Produto sem foto mostra a inicial sobre fundo café. |
| Lista | `ListMenu.tsx`, `ListProductSheet.tsx` | Experiência própria (não é atalho do Feed). |
| Opções do produto | `OptionsPicker.tsx`, `ProductOptionsSheet.tsx` | Mesma regra de grupos da V2 (mínimo/máximo), em cartões. |
| Comanda | `ComandaSheet.tsx` | Duas abas: **Novos pedidos** (rascunho do celular) e **Comanda da mesa**. |
| Espera / obrigado / cancelada | `PhaseScreens.tsx` | Quem decide qual aparece é a **fase da mesa**, que vem do servidor (consulta a cada 4 s). |
| Orquestrador | `tenant/PublicMenu.tsx` | Liga tudo: dados, estado da mesa, carrinho, modais, avisos. |

Tudo do cliente fica num pedaço separado do site (`lazy` em `TenantApp.tsx`): o painel do restaurante não baixa o Feed, as animações ou o tutorial.

## 2. Decisões e por quê (você pode discordar de qualquer uma)

| Decisão | Por quê | Alternativa |
|---|---|---|
| **"Comanda da mesa"** mostra os pedidos de **todos os celulares**, com os seus marcados como "Você" | Na V2 a comanda é uma só por mesa (era a regra do Dia 3). Na V1 era "Minha comanda". Mostrar só os seus esconderia parte da conta que cobra a mesa | Filtrar só os seus (a taxa de serviço ficaria sem sentido) |
| **Nome na mesa** em vez de "Celular 2" | Você pediu a entrada da V1. O atendente passa a ver "Ana" nos pedidos e na comanda | — |
| **Opções são cartões de texto** (sem foto) | Na V2 uma opção tem nome e preço, não imagem | Acrescentar foto por opção (migration nova) |
| **Observação por item** (na folha do produto e editável na comanda) | É o que a V1 tinha; a V2 já guardava `note` por item | — |
| **Taxa de serviço** só na conta da mesa; o rascunho mostra "itens" + aviso | A regra do Dia 3 calcula a taxa uma vez sobre o total da comanda; mostrar 10% por pedido daria centavos diferentes da conta | — |
| **Wi-Fi só depois do 1º pedido** | É a regra da API desde o Dia 3 (não entregar a senha a quem só passou na frente). Na tela inicial aparece a dica | Liberar assim que entrar (mudança de uma linha na API) |
| **Sem cartão de pontos** | Fidelidade ainda não existe (`ready: false`) | Entra quando o recurso entrar |
| **Sem 3D/AR nem vídeo** | Não existiam na V2; o Feed já aceita vários tipos de mídia, é só ligar quando houver | — |
| **Encerrar comanda = pedir a conta** (`/bill`), com confirmação | É o que a V1 chamava de "Encerrar comanda"; quem fecha de verdade é o atendente | — |
| **Encerrar fica bloqueado com item novo não enviado** | Regra da V1: enviar ou remover antes de encerrar | — |

## 3. Logo, banner e link do Google (Ajustes → Marca da loja)

- **Onde:** `/admin/ajustes`, só o dono. Duas imagens (banner e logo) e um campo "Link para avaliar no Google" (só aparece se a casa tem o recurso Avaliações).
- **Como sobe:** a imagem é reduzida **no aparelho** antes de enviar (banner até 1600 px; logo quadrada 512 px em PNG, para manter transparência). Sobe como imagem crua para `POST /api/tenant/admin/brand/logo|banner`. Cada loja tem **no máximo uma** de cada (índice único no banco); trocar substitui e apaga a anterior do disco.
- **Cota:** logo e banner contam nos **5 GB** da empresa, junto com as fotos dos produtos, e entram na exportação da empresa.
- **Sem imagem:** a tela inicial usa o nome da loja sobre a cor da casa (marrom). Nada quebra.
- **Link do Google:** só `https://` (nada de `javascript:`), até 300 letras; vazio apaga. Sem o recurso Avaliações o link **não chega ao cliente**, mesmo cadastrado.

## 4. O que mudou na API (pouco, e testado)

| Mudança | Onde |
|---|---|
| Migration `20261129000000_marca_da_loja_e_nome_na_mesa`: nome do aparelho na comanda (`tab_devices.name`, 1–40), link do Google (`company_settings.googleReviewUrl`), tipos de arquivo `BRAND_LOGO`/`BRAND_BANNER` (`stored_files.productId` passa a aceitar nulo, com regra que só permite nulo para marca) | `prisma/migrations/` |
| `POST /table/:code/enter` e `/orders` aceitam `name`; novo `POST /table/:code/profile` troca o nome na comanda | `routes/tenantOrders.ts`, `lib/tabs.ts` |
| O estado da mesa traz `me.name` e `googleReviewUrl`; cada item do pedido traz `productId` (para mostrar a foto na comanda) | `lib/tabs.ts` |
| `GET /menu` traz `company { name, logoUrl, bannerUrl, googleReviewUrl, features }` (só os recursos que mudam a tela do cliente) | `routes/tenantPublic.ts` |
| `GET/POST/DELETE /admin/brand/:kind` (dono) e `reviewsAvailable` em `GET /admin/settings` | `routes/tenantSettings.ts` |
| A exportação da empresa inclui a marca e o link do Google | `lib/exportPackage.ts` |

Testes novos: `src/visual-v1.test.ts` (21 casos, Postgres real). Total da API: **330 testes passando**.

## 5. Como conferir você mesmo

```bash
npm run dev:api            # terminal 1
npm run dev:web            # terminal 2
cd apps/api && npm run seed:demo -- --handle SEU_HANDLE   # cria "cafe-demo" com cardápio, mesas, Wi-Fi e link do Google
```

1. Abra `http://cafe-demo.localhost:5173/admin/ajustes` (dono: `dono@cafe-demo.com`) e envie o **banner** e o **logo**.
2. Abra uma mesa pelo link `…/m/<código>` impresso pelo seed, **no celular ou numa janela estreita**: tela inicial → Cardápio → nome → Feed → adicionar → enviar.
3. Em `/admin/cozinha` o pedido chega ao vivo; o atendente vê o nome ("Ana") no lugar de "Celular 1".
4. Peça a conta no celular; cobre pelo painel; o celular mostra "Obrigado!" e as estrelas.
5. Para ver a tela inicial **sem** recursos, desligue sino, Wi-Fi e Avaliações da empresa no painel da UPVO: a 1ª tela passa a ser a entrada direto.

**Conferido no navegador** (Chrome, 390 × 844, com fotos, banner e logo enviados): tela inicial, entrada, tutorial, Feed com gesto vertical e horizontal, opções com mínimo/máximo, aviso de item repetido, comanda, envio com "quantas pessoas", sucesso, comanda da mesa com Wi-Fi, Lista e folha do produto, sino, espera da conta, "Quero pedir mais", pagamento, avaliação, e o painel de Ajustes (upload e remoção). Sem erros no console.

## 6. Limites conhecidos

- **Gestos testados por toque simulado** (Chrome com eventos de toque), não em um iPhone/Android de verdade. O mais provável de precisar de ajuste fino no aparelho: o gesto vertical do Feed dentro do Safari (barra de endereço recolhendo).
- **O botão "Cardápio" da tela inicial pulsa de tempos em tempos** (efeito da V1). Ferramentas de teste automático que exigem "elemento parado" precisam clicar com `force`.
- **O tutorial aparece uma vez por aparelho** (`localStorage`); em aba anônima aparece sempre.
- **Dia 4 (VPS, Docker/Nginx de verdade, backup, migração, importador) continua à frente** e deslocou-se por causa deste trabalho.


## Atualização (27/11): tela inicial em lista, fundo branco

A tela inicial deixou de ser escura. Agora tem fundo branco e lembra a tela de "forma de pagamento": banner menor, logo + nome + mesa e uma **lista de linhas** (ícone, título, apoio, seta): Cardápio (linha escura de destaque), Chamar garçom, **Wi-Fi**, Avaliar a visita e Avaliar no Google. Só aparecem as que a casa ligou.

- **Wi-Fi** é um botão só. Ao tocar, sobe de baixo um cartãozinho com a **rede e a senha em roxo** (cor de destaque) e o botão "Copiar senha" (vira "Copiado"). Antes do primeiro pedido o cartão avisa que os dados aparecem depois dele.
- Tudo depois do Cardápio (Feed, Lista, comanda, telas de espera) continua no visual escuro da V1.
- Arquivo: `apps/web/src/tenant/customer/Home.tsx`.

## Atualização (28/11): entrada, “para quem?”, forma de pagamento e Feed sem fim

**1. Quem escaneia sempre cai na tela inicial.** QR ou NFC da mesa abre a **tela inicial** (sino e Wi-Fi sem restrição). A pergunta de pessoas só vem **depois de tocar em Cardápio**.

**2. Entrada em 2 ou 3 perguntas** (`EntryFlow.tsx`):
- **Quantas pessoas?** Se a comanda ainda não existe, é o **total da mesa** e vira o “nº de pessoas” da comanda (alimenta o ticket médio por pessoa). Se outro celular (ou o atendente) já abriu a mesa, a pergunta é “quantas pessoas pedem **por este celular**”.
- **Nome(s).** Com 1 pessoa, só o nome dela. Com **2 a 6**, o celular pergunta o nome de cada uma. Acima de 6, pede-se um nome só: cada pessoa pede pelo próprio celular (`MAX_NAMED = 6`).
- **Feed ou Lista.**
- O nome fica guardado no aparelho. A resposta vale por visita; se a mesa liberar e abrir de novo, a entrada pergunta outra vez (`stale`).

**3. “Para quem é?”** Com 2+ nomes no celular, ao tocar em adicionar o app pergunta **para quem é** o item; na comanda há um seletor para trocar. O nome vai junto do item (`order_items.dinerName`, 1 a 40 caracteres, opcional), **aparece como “para Maria” na cozinha e no detalhe da comanda** e entra no pacote de exportação. A comanda continua **uma só por mesa**: o total e a taxa não mudam.

**4. “Como você quer pagar?”** (volta da V1). **Encerrar comanda** abre a tela de forma de pagamento: **Pix, Cartão de débito, Cartão de crédito ou Dinheiro** e, com 2+ pessoas, **Mesa toda** ou **Individual** (mostra quanto cada nome **deste celular** deve: os itens dele mais a taxa de serviço). Só então a conta é pedida.
- É um **aviso para o garçom**, não um pagamento: o pagamento de verdade continua sendo registrado pelo atendente (`Tab.billMethod`, `Tab.billScope`, migration `20261203000500_forma_de_pagamento_pedida`).
- O atendente vê a escolha na lista de comandas e no banner “A mesa pediu a conta… Quer pagar: **Pix · Individual**”. A tela de espera do cliente mostra uma linha “Pagamento”.
- **Reabrir a comanda apaga a escolha**; pedir de novo com outra escolha atualiza e **avisa o atendente só se mudou**.

**5. Barra do topo.** O sino vira **“Chamar o garçom”** (com o sino); o **X** substitui a casinha e **volta à tela inicial do app**; a sacola fica entre os dois.

**6. Feed.** Rolagem **infinita e em volta** (depois do último produto vem o primeiro), **sem o botão “Todos”**, começando pela categoria de destaque (ou a primeira). O degradê sobre a foto ficou mais suave.

**7. Esgotado.** Com o módulo Estoque ligado, produto sem estoque aparece como **Esgotado** e não dá para pedir (ver `docs/11-estoque.md`).

Migrations: `20261203000400_pedido_para_quem` e `20261203000500_forma_de_pagamento_pedida`.
