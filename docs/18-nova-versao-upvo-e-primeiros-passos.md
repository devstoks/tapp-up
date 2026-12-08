# 18 · Nova versão: painel da UPVO, marca da empresa, primeiros passos e passeio

> **Status: implementado** (v16, dezembro/2026). Escrito como tutor: cada parte diz o que muda, por quê e em quais arquivos.
> O desenho aprovado está no projeto "Ecossistema de Feed Instagram" (`upvo-plataforma-v2-nova-versao-prototipo-design`).

## 1. O que o usuário vê

| Quem | O quê |
|---|---|
| **Você (painel da UPVO)** | Visão geral nova (violeta/vidro), com o estado dos servidores; lista de empresas com o **logo** de cada uma; ao abrir uma empresa, o **tipo de negócio** (nicho) e a **cor da marca** (12 cores) saem da própria ficha dela, e o logo e o banner aparecem no topo. |
| **Dono, no primeiro acesso** | O **assistente de primeiros passos**: Wi-Fi (só se o recurso está ligado), link de avaliação do Google (idem), logo e banner, cor da loja (com um celular de prévia ao lado), equipe, mesas e cardápio de exemplo do nicho. Cada passo pode ser pulado e o que foi feito já fica salvo. |
| **Dono e equipe, uma vez** | O **passeio** "Vamos entender o fluxo de trabalho": um turno inteiro **de mentira** (pedido chegando com som + notificação + número no menu Cozinha → preparar → pronto → a mesa pede a conta → Pix → Caixa → Cardápio → Estoque), explicando o **porquê** de cada aviso. Termina em "Pronto para começar?". Dá para rever em **Ajustes → Rever o passeio**. |
| **Todo o painel da empresa** | A cor escolhida vira o destaque do painel (botões, ícones, números) e o **logo** substitui a xícara no menu lateral e na tela de entrada. Quem ainda não enviou logo vê a inicial do nome na cor da marca. |

## 2. Regras que valem a pena saber

- **Cor efetiva** = a que a empresa escolheu em Ajustes → senão a que a UPVO definiu → senão laranja. Fica em `CompanySettings.brandPreset` (empresa) e `Company.brandPreset` (UPVO).
- **Nicho** (`Company.niche`) só serve para dar **exemplos** (cardápio de exemplo no assistente, itens do passeio). Nada no sistema muda de comportamento por nicho.
- **Quem já existe não vê o assistente nem o passeio.** A migration marca `setupCompletedAt` e `tutorialSeenAt` como "já visto" para tudo que existia; só empresas e pessoas criadas depois passam pelo primeiro acesso guiado.
- **O passeio é só de mentira (front-end).** Nenhuma tela dele fala com a API de pedidos, mesas, caixa ou estoque. O único efeito real é `POST /tenant/admin/tutorial/seen` (para não abrir sozinho de novo), e só na primeira vez. A tela "Apagando os pedidos de teste" existe de propósito: quem nunca usou um sistema assim precisa ouvir que a loja continua do jeito que configurou.
- **O som do passeio é o mesmo som de verdade** (`staff/sound.ts`). Navegadores só tocam áudio depois de um toque na tela; por isso o passeio libera o som dentro do clique de "Eu sou o dono / Começar". Se o aparelho não deixar, o passeio avisa que o aviso na tela aparece do mesmo jeito.
- **Imagens da marca** (`StoredFile` `BRAND_LOGO` / `BRAND_BANNER`) saem do endereço da própria empresa, em `/api/tenant/media/<arquivo>`. O painel da UPVO (outro endereço) também mostra o logo, por isso essa rota responde `Cross-Origin-Resource-Policy: cross-origin`.

## 3. Interface de programação (API)

| Rota | Quem | O que faz |
|---|---|---|
| `GET /tenant/admin/onboarding` | dono e equipe | o que falta fazer (assistente pendente? passeio visto?), recursos ligados, contagens e os nichos com itens de exemplo |
| `POST /tenant/admin/onboarding/complete` | dono | marca o assistente como terminado/pulado |
| `POST /tenant/admin/onboarding/sample-menu` | dono | cria o cardápio de exemplo do nicho (`409` se o cardápio já tem itens) |
| `POST /tenant/admin/tutorial/seen` | quem estiver logado | marca o passeio como visto para essa pessoa |
| `GET /api/public/surface` | público | agora devolve `identity` (cor + logo) para a página já nascer na cor certa |
| `GET /companies` (UPVO) | UPVO | cada empresa traz `logoPath` |

## 4. Onde mexer (arquivos)

**API** (`apps/api/src`): `shared/identity.ts` (24 cores, 10 nichos, `nichePreview`), `lib/identity.ts` (`publicIdentity`), `routes/tenantOnboarding.ts`, `routes/tenantPublic.ts` (cabeçalho do logo), `routes/companies.ts` e `routes/overview.ts` (painel da UPVO), testes em `primeiros-passos.test.ts`.

**Painel da UPVO** (`apps/web/src/panel`): `Overview.tsx`, `Companies.tsx`, `CompanyDetail.tsx`; peças de marca em `lib/brandUi.tsx` (`LogoMark`, `BannerBlock`, `MenuPreview`, `MiniPreview`).

**Painel da empresa** (`apps/web/src/tenant/admin`):
- `brandTheme.tsx`: `CompanyBrandProvider` troca `--color-accent*` na tag `<html>`; `BrandMark` é o logo/inicial.
- `setup/`: `FirstRun.tsx` (decide o que abrir: assistente > passeio), `SetupWizard.tsx`, `SetupSteps.tsx`.
- `tour/`: `script.ts` (o roteiro: um passo = tela + texto + "por que isso acontece" + som), `Sim.tsx` (as telas de mentira), `Tour.tsx` (a casca: abertura, passos, fim, "apagando"). Para mudar o texto de um passo ou acrescentar um, só `script.ts`.
- `staff/Settings.tsx`: cor da loja, logo e o cartão "Primeiros passos" (refazer configuração, rever o passeio).

## 5. Como atualizar uma instalação que já existe

Na API: `npm run db:generate` e `npm run db:deploy` (migration `20261208000000_marca_nicho_primeiros_passos`, só de acréscimo) e **reinicie a API**. No front: `npm run build` (o passeio é um pedaço separado, carregado só quando alguém o abre).

## 5b. Cores: 24 opções e o cardápio da mesa na cor da empresa

- **24 cores** em `shared/identity.ts` (as 12 de antes + Terracota, Cobre, Champanhe, Esmeralda, Pinho, Marinho, Índigo, Ameixa, Rosé, Lavanda, Salmão, Ardósia). Cada uma tem 5 tons: `main`, `deep`, `soft` (painel, fundo claro) e `night`, `night2` (cardápio do cliente, fundo escuro).
- `night` é a cor da marca **clareada** só o suficiente para ter contraste ≥ 7:1 com o fundo escuro do cardápio e com o texto escuro dos botões; `night2` é um tom mais claro para o fim dos degradês. O teste da API confere isso para todas as cores (uma cor nova que não passar quebra o teste).
- O cardápio da mesa lê duas variáveis de CSS, `--menu-accent` e `--menu-accent-2` (padrão laranja em `index.css`). `TenantApp` troca as duas pelas cores da empresa (vêm em `/api/public/surface`, sem piscar). Para pintar algo do cardápio na cor da marca, use `bg-[var(--menu-accent)]` / `text-[color:var(--menu-accent)]`; nunca um hex fixo.
- Ficam fixos de propósito: neutros (cinzas e off-white), verde de "aberto/pago", vermelho de erro, amarelo de estrela de avaliação e o âmbar dos avisos.
- A prévia do assistente e da identidade agora é um celular **escuro**, igual ao cardápio de verdade.
- **Cor da UPVO x cor da empresa:** a cor escolhida na UPVO (Identidade) é só a sugestão inicial. Se a empresa escolheu a própria em Ajustes, a dela vale (painel e cardápio) e a página de Identidade da UPVO mostra um aviso com o botão "Usar a cor da UPVO na empresa", que apaga a escolha da empresa (`PATCH /platform/companies/:id` com `clearCompanyBrandPreset: true`). Se o cardápio não muda quando você troca a cor na UPVO, é quase sempre isso.
- Para criar uma cor nova: acrescente uma linha em `BRAND_PRESETS` com os 5 tons e rode o teste (`primeiros-passos.test.ts`) — ele diz qual contraste falhou.

## 5c. Fotos do produto sempre na vertical

- Foto nova: o editor de produto já recorta em 9:16 (720×1280) antes de enviar; o dono arrasta e dá zoom para escolher o que fica.
- Foto antiga fora da vertical: ao abrir o produto, a legenda do celular avisa "Fora da vertical · arraste e use o zoom"; ao **salvar**, a foto é recortada de novo do jeito que está na prévia (sem contar como alteração feita pelo dono).
- No cardápio do cliente a foto **sempre preenche a tela** (sem faixas pretas nem fundo desfocado). Foto antiga que ainda não foi reenquadrada é cortada no centro.

## 5d. Cargos da equipe, fluxo do balcão e passeio que só mostra o que a casa tem

**Cargos (quem não é dono escolhe um):**

| Cargo | O que vê | O que recebe |
|---|---|---|
| **Cozinha** | só a tela da cozinha, em tela cheia, **sem barra lateral** | pedidos chegando; marca preparo e pronto (não cancela) |
| **Balcão** (é o funcionário de antes) | Balcão (se a casa passa pelo balcão), Cozinha, Comandas, Caixa, Cardápio, Mesas, Estoque (se ligado) | pedido novo do cliente; envia para a cozinha |
| **Garçom** | Salão (ou Comandas, sem o recurso Salão), Comandas, Para levar | mesa ocupada, mesa chamando, conta pedida, pedido pronto para levar |

- O dono escolhe o cargo ao criar a conta (Equipe e PINs → Nova conta, e no assistente da primeira vez) e muda depois em **Mudar cargo**. Vale na hora no servidor; a tela da pessoa acompanha no próximo carregamento.
- Servidor: `company_users.position` (`KITCHEN`/`COUNTER`/`WAITER`, só para quem não é dono; vazio = Balcão). Cada cargo tem uma lista do que pode chamar (`lib/position.ts`); fora dela a API responde 403 `FORBIDDEN_POSITION`. O aviso ao vivo também é filtrado por cargo.
- **Para onde vai o pedido do cliente** (Ajustes): *Direto para a cozinha* (padrão) ou *Passa pelo balcão*. Com o balcão ligado, o pedido do cliente nasce "esperando o balcão" (`orders.sentToKitchenAt` vazio) e só aparece na cozinha depois de **Enviar para a cozinha**. Pedido que a equipe lança vai direto. Desligar o ajuste libera tudo que estava parado.
- **Tutorial só mostra o que existe:** Estoque só se o recurso `stock` está ligado; Salão só com `staff_panel` (sem ele, as mesas ficam em Comandas); avisos de chamado só com `waiter_bell`; passo do Balcão só se a casa passa pelo balcão. O dono vê o passeio dele e pode treinar Balcão, Garçom e Cozinha; a equipe vê direto o passeio do próprio cargo (o da Cozinha não tem menu).
- Migration: `20261208120000_cargos_e_fluxo_do_balcao` (quem já era funcionário vira Balcão; pedidos antigos contam como já enviados).

## 6. O que ficou de fora (de propósito)



- Estado de backup e validade do certificado na visão geral da UPVO (dependem de leitura do servidor).
- Passeios separados por função da equipe (garçom, cozinha, caixa): hoje há um para o dono e um para a equipe.
- No celular o painel da empresa não mostra o logo no topo das telas, só no menu e na entrada.
