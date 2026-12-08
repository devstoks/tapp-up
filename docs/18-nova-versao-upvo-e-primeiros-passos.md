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

**API** (`apps/api/src`): `shared/identity.ts` (12 cores, 10 nichos, `nichePreview`), `lib/identity.ts` (`publicIdentity`), `routes/tenantOnboarding.ts`, `routes/tenantPublic.ts` (cabeçalho do logo), `routes/companies.ts` e `routes/overview.ts` (painel da UPVO), testes em `primeiros-passos.test.ts`.

**Painel da UPVO** (`apps/web/src/panel`): `Overview.tsx`, `Companies.tsx`, `CompanyDetail.tsx`; peças de marca em `lib/brandUi.tsx` (`LogoMark`, `BannerBlock`, `MenuPreview`, `MiniPreview`).

**Painel da empresa** (`apps/web/src/tenant/admin`):
- `brandTheme.tsx`: `CompanyBrandProvider` troca `--color-accent*` na tag `<html>`; `BrandMark` é o logo/inicial.
- `setup/`: `FirstRun.tsx` (decide o que abrir: assistente > passeio), `SetupWizard.tsx`, `SetupSteps.tsx`.
- `tour/`: `script.ts` (o roteiro: um passo = tela + texto + "por que isso acontece" + som), `Sim.tsx` (as telas de mentira), `Tour.tsx` (a casca: abertura, passos, fim, "apagando"). Para mudar o texto de um passo ou acrescentar um, só `script.ts`.
- `staff/Settings.tsx`: cor da loja, logo e o cartão "Primeiros passos" (refazer configuração, rever o passeio).

## 5. Como atualizar uma instalação que já existe

Na API: `npm run db:generate` e `npm run db:deploy` (migration `20261208000000_marca_nicho_primeiros_passos`, só de acréscimo) e **reinicie a API**. No front: `npm run build` (o passeio é um pedaço separado, carregado só quando alguém o abre).

## 6. O que ficou de fora (de propósito)

- **O cardápio do cliente (visual noturno) não segue a cor da loja.** Ele tem uns 60 usos fixos do laranja em fundo escuro e precisa de uma variação mais clara de cada cor. A prévia do assistente (celular de prévia) é uma aproximação clara do cardápio, não o cardápio real.
- Estado de backup e validade do certificado na visão geral da UPVO (dependem de leitura do servidor).
- Passeios separados por função da equipe (garçom, cozinha, caixa): hoje há um para o dono e um para a equipe.
- No celular o painel da empresa não mostra o logo no topo das telas, só no menu e na entrada.
