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

## 5e. Rodada v17: impressão, mesa desativável, avisos, Histórico e modo demonstração

**Impressão da comanda** (Ajustes → *Imprimir comandas*): liga o botão **Imprimir** no pedido (Cozinha e Balcão), na comanda inteira e em **cada pessoa** da mesa. Convive com o tablet da cozinha: a impressão é opcional e por aparelho. *Imprimir cada pedido novo sozinho* tem o modo **neste aparelho**: *Não*, *Balcão* (todo pedido novo) ou *Cozinha* (só o que a cozinha precisa fazer). Para sair sem a janela de impressão, abra o Chrome do aparelho com `--kiosk-printing`. Servidor: `company_settings.printTickets/autoPrintOrders`; `GET /tenant/admin/orders/:id` alimenta a impressão automática.

**Mesa desativável** (Mesas e QR → *Desativar*): a mesa sai do Salão e o QR/NFC dela responde "mesa fora de uso" (410 `TABLE_INACTIVE`), **sem apagar nada** do que já aconteceu. Com comanda aberta, a API recusa (409 `TABLE_BUSY`). Dá para reativar. `PATCH /tenant/admin/tables/:id {active}`; coluna `cafe_tables.deactivatedAt`.

**Avisos e sons** (Ajustes e o sino do topo): o Balcão e o dono recebem também chamados, chegadas, contas e pedidos prontos (*Balcão recebe os avisos do salão*, ligado por padrão, em `counterGetsAlerts`). Cada tipo de som (pedido novo, chamado de garçom, cliente na mesa, pedido de conta, pedido pronto) liga e desliga no sino, por aparelho.

**Salão e Histórico:** no celular, tocar na mesa abre a mesa em uma janela com as pessoas, **Registrar pagamento** e **Ver detalhes**. Com o recurso Salão, *Comandas* vira **Histórico**: comandas fechadas e canceladas, filtro por mês, situação, só clientes da fidelidade e busca, com planilha (só o dono, com senha). Rotas `GET /tenant/admin/history/tabs` e `/history/export`; Cozinha e Garçom não acessam.

**Modo demonstração:** card no painel da UPVO, só para o dono da plataforma. Ver `20-modo-demonstracao.md`.

**Migration:** `20261209120000_mesa_desativavel_impressao_e_demo`. **Testes:** `apps/api/src/v17.test.ts`.

(Esta rodada está descrita em 5f abaixo.)

## 5f. Rodada v17b: o novo começo do app do cliente, conta individual e "mesa encerrada que reinicia"

**O que o cliente vê agora (celular):**

1. **Ler o QR/NFC** abre a mesa. Se já tem gente na comanda, a primeira tela é **"Você é uma destas pessoas da mesa?"** com os nomes que já estão lá (de qualquer celular) e **"Sou uma pessoa nova"**. Chegou numa mesa sem ninguém: a única pergunta é **"Como podemos te chamar?"**. **Não existe mais a pergunta "quantas pessoas estão na mesa?"** (v17c): o app só pergunta quem é você; quem pede por mais gente no mesmo celular usa **"+ Outra pessoa"**.
2. **Entrar na mesa é instantâneo entre os celulares:** cada celular abre uma conexão leve com o servidor (`GET /api/tenant/table/:code/stream`, SSE) e, quando outro celular entra, pede, chama a conta ou o atendente mexe na comanda, a tela se atualiza na hora (sem esperar). Se a conexão cair, a consulta de segurança (a cada 4 s, ou 15 s com a conexão viva) cobre. O aviso não leva dado nenhum, só manda buscar o estado de novo.
3. **De quem é o pedido:** com mais de uma pessoa na mesa (neste celular ou em outros) cada item pergunta "para quem é?": eu, outra pessoa da mesa ou "+ Adicionar outra pessoa" (v17e). **"+ Outra pessoa"** (na sacola) acrescenta alguém depois; o que já estava na sacola passa a ser da primeira pessoa e dá para trocar.
4. **Comanda individual:** com mais gente na mesa a comanda ganha **"Minha parte / Mesa toda"**. "Minha parte" mostra só os itens das pessoas deste celular, a taxa de serviço e o total dele.
5. **Encerrar:** tela branca da V1, "Como você quer pagar?": **4 quadrados dispostos como um trevo** (Pix, débito, crédito, dinheiro; cada "folha" com o canto de fora bem arredondado) e, **abaixo**, a opção **"Decidir com o atendente"**. O trevo NÃO substitui o símbolo da comanda: as telas "Comanda encerrada" e "Aguardando pagamento" voltaram a usar o ícone de comanda (recibo). Com 2+ pessoas, antes disso: **Mesa toda** ou **Só a minha parte**.
6. **Chamar garçom** (Início e barra do cardápio) agora **pergunta antes** ("Chamar o garçom?" → *Agora não* / *Chamar*) e confirma ("Garçom chamado!").
7. **Depois do pagamento:** "Obrigado" + avaliação (como antes) → **Concluir** → tela **"Até a próxima!"** (QR / Aproximar). **Pedir de novo nesta mesa** recomeça sem precisar ler nada.

**O bug "mesa encerrada não reinicia" (corrigido):** o servidor continuava devolvendo a comanda paga para o celular durante 2 horas (para mostrar o "obrigado"), então reler o QR caía de novo no "obrigado". Agora cada aparelho tem `tab_devices.leftAt`: ao **Concluir** (`POST /table/:code/leave`) ou ao **abrir a página do zero** (navegação nova, `enter` com `fresh: true`) o aparelho "sai" da comanda encerrada e o QR começa do início. Recarregar a mesma tela (F5) **não** perde o "obrigado". Os nomes de uma visita antiga não entram sozinhos na comanda de quem sentou depois.

**Conta individual: como funciona de verdade (e o limite):**

- "Só a minha parte" **não trava a mesa**: grava no aparelho `billRequestedAt/billMethod` e avisa o atendente. Os outros celulares continuam pedindo; o celular que pediu mostra "Sua conta foi pedida" com o valor dele.
- No painel: aviso sonoro e mensagem ("Ana quer pagar a parte dela · mesa 3"), faixa na comanda e na janela da mesa, chip **"Ana quer pagar"** no Salão e item em **Hoje**. Cancela sozinho se o cliente "Quero pedir mais" (`/reopen`).
- **Limite honesto:** o servidor só aceita pagamento com a comanda em **"Em pagamento"** (que pausa os pedidos de todos). Então cobrar a parte da Ana ainda exige **"Cobrar a conta"** e **registrar um pagamento por pessoa** (dinheiro, Pix, cartão). Pagamento por pessoa sem pausar a mesa é uma mudança de regra maior (saldo por pessoa e fechamento parcial) e ficou para uma próxima rodada, se você quiser.

**Painel (resumo):** Salão com o chip de conta individual; Hoje com "Mesa NN: pagar só a parte"; comandas e janela da mesa com a faixa "Quer pagar só a parte: Ana (Pix)".

**Migration:** `20261209180000_cliente_sessao_e_conta_individual` (3 colunas novas em `tab_devices`; nada é apagado). **Testes:** `apps/api/src/v17b.test.ts` (19). Validado no navegador com dois celulares simulados (390×844) e no painel (390, 1180, 1440).

**Pesquisa de maquininhas Android (SumUp Smart etc.):** `19-pesquisa-maquininhas-android.md`.

## 5g. Rodada v18: pagar em dois passos, "mesa toda" opcional, Balcão que vê a cozinha e Ajustes que salvam na hora

1. **"Para quem é?" mais limpo:** uma lista de linhas grandes (**Para mim**, uma linha por pessoa da mesa, **+ Adicionar outra pessoa**), cada uma com um toque só e sem texto sobrando.
2. **Pagar em dois passos, com a animação de cortina:** primeiro **"O que pagar?"**, depois **"Forma de pagamento"** (a mesma cortina que o cliente já gostou, agora também entre os dois passos).
   - **Minha parte** (padrão): mostra a *minha* comanda + a taxa de serviço, e segue para a forma de pagamento.
   - **Mesa toda:** só aparece se a casa ligar **Ajustes → "Cliente pode pagar a mesa toda"** (vem **desligado**). Mostra a comanda da mesa inteira + o total com a taxa.
   - Sem mais ninguém na mesa, a pergunta "o que pagar" nem aparece: vai direto para a forma de pagamento.
3. **Pagar só a minha parte não fecha a comanda para todos.** A comanda segue aberta para quem ficou; **o nome de quem pagou sai da lista de pessoas da mesa** (some em "Para quem é?" e na Entrada). Se a mesa for reaberta, os nomes voltam. O atendente continua cobrando pelo painel ("Cobrar a conta", um pagamento por pessoa), como na v17b.
4. **Balcão passa a ser uma tela só:** três colunas **No balcão → Na cozinha → Pronto**. Quem está no balcão recebe o pedido novo, **envia para a cozinha**, **imprime** e **cancela com motivo**, e também **acompanha a fila da cozinha** (quem está preparando, a ordem, o que já está pronto) e pode avançar o pedido. Para o **cargo Balcão não existe mais o item "Cozinha"** no menu: tudo está em **Balcão**. Sem "Passa pelo balcão" a tela mostra só a cozinha. O dono continua com as duas telas. O passeio do cargo Balcão segue o mesmo menu.
5. **Bug dos Ajustes corrigido:** cada interruptor e opção (Passa pelo balcão, quem abre mesas, avisos, impressão, "mesa toda") agora **salva na hora**. Antes só salvavam ao tocar em "Salvar ajustes", por isso a escolha voltava para "direto para a cozinha" e o botão de imprimir comanda não aparecia. O botão "Salvar ajustes" ficou só para taxa, Wi-Fi e link do Google.

**Migration:** `20261210120000_pagar_mesa_toda` (1 coluna nova em `company_settings`, padrão desligada; nada é apagado). **Testes:** `apps/api/src/v18.test.ts` (6). **Atualizar a VPS:** como há migration e mudança na API, use `bash atualizar-vps.sh upvo-v18.tgz api`.

## 5h. Rodada v19: "Pedindo para", aviso sonoro de pedido pronto, anotar pedido em lista, Balcão enxuto e pagamento novo

1. **Cliente: não pergunta "para quem é?" a cada item.** Com mais de uma pessoa na mesa, o cardápio mostra no topo **"Pedindo para <nome> ▾"** (começa em quem entrou neste celular). Os itens entram para essa pessoa, sem janelinha por item. Para pedir para outra pessoa, toca-se uma vez no seletor, escolhe-se (ou **Outra pessoa**) e segue. A escolha fica no aparelho até a visita recomeçar. Na comanda ainda dá para trocar a pessoa de um item.
2. **Pedido pronto toca no painel com barulho.** Um cartão verde fixo no topo ("Pedido 6 pronto para levar · Mesa 02 · há 4 min", botão **Entregue na mesa**) aparece para o garçom, o dono e o balcão (esse último quando Ajustes → "Balcão recebe os avisos do salão" está ligado) e **toca um sino forte, repetindo a cada 30 s** até alguém entregar. Não aparece na tela "Para levar" (ela já é a lista) nem para a cozinha. O som agora vem **ligado por padrão** (o primeiro toque na tela libera o áudio do navegador); cada aparelho pode silenciar em **sino → "Pedido para levar"**.
3. **Anotar pedido pelo painel virou lista, feita para tablet/maquininha.** À esquerda os produtos (busca + categorias, cada linha com **+ / −** no próprio lugar; produto com opções abre a escolha de opções). À direita **"Para quem é?"** (as pessoas da mesa, **Sem nome**, **Outra pessoa**) e **"Neste pedido"** agrupado por pessoa, com **Trocar pessoa** em cada linha. No celular é uma coluna só, com "Para quem é?" colado no topo. Cada item vai com o nome da pessoa (o servidor já aceitava `dinerName`), então a comanda por pessoa fica certa.
4. **"Ver detalhes" da mesa e a comanda com botões de verdade:** tudo que era texto clicável (pessoas, taxa, cancelar, imprimir, ligar fidelidade, adicionar item) virou botão com área grande; rodapé com **Anotar pedido**, **Registrar pagamento** (verde) / **Cobrar na maquininha** e **Cancelar comanda**.
5. **Balcão não vê a cozinha.** Colunas: **No balcão** (só com "Passa pelo balcão") → **Em preparo** → **Saiu da cozinha**. Pedido enviado que a cozinha ainda não começou **não aparece em coluna** (só um aviso "N pedidos aguardam na cozinha"). O cargo Balcão também deixou de ser chamado (som/aviso/número no menu) pelos pedidos que vão direto para a cozinha; o dono continua sendo. Os botões dos cartões continuam (Pronto, Entregue, Imprimir, Cancelar).
6. **Tela "Registrar pagamento" refeita:** forma de pagamento em **quatro botões com cor própria** (Dinheiro verde, Pix turquesa, Cartão azul, Outro cinza), **valor grande com teclado numérico na tela**, atalhos (**Tudo, ½, ⅓, ¼ e "Parte de <pessoa>"**), "Quem pagou?" e um botão grande **verde "Registrar R$ x"** (azul "Cobrar R$ x" na maquininha). Duas colunas no tablet, uma no celular. A chave de idempotência continua: tocar de novo depois de a internet cair não cobra duas vezes.

**Migration:** nenhuma (só telas e avisos; a API não mudou). **Atualizar a VPS:** `bash atualizar-vps.sh upvo-v19.tgz` (sem `api` e sem migration; só recompila o painel). **Arquivos principais:** `staff/AddOrder.tsx`, `staff/DeliveryAlert.tsx`, `staff/sound.ts`, `staff/PayParts.tsx`, `staff/PayForms.tsx`, `staff/Counter.tsx`, `staff/TabDetail.tsx`, `staff/live.tsx`, `customer/Cardapio.tsx`, `tenant/PublicMenu.tsx`, `panel/ui.tsx` (Modal agora é desenhado fora da página, no `body`, para não ficar atrás de painéis fixos).

## 5i. Rodada v20: Vitrine (banners e prateleiras), Início/Cardápio/Perfil redesenhados e tema claro/escuro

1. **Nova tela do painel: "Vitrine"** (menu **Minha casa → Vitrine**). Três blocos:
   - **Banners** em três lugares: **Início**, **Topo do Cardápio** e **Entre as vitrines**. Cada banner tem imagem (reduzida no aparelho, conta no espaço do plano), título, texto, botão opcional, **ação do toque** (nada, abrir o cardápio, abrir um produto, abrir uma categoria ou um link), **datas de início/fim** e liga/desliga. Até **10 por lugar**; dá para reordenar. Banner fora da data não aparece; se o produto/categoria do botão some, o banner continua e o botão sai.
   - **Vitrines do Cardápio** (as fileiras horizontais): **Mais vendidos** e **Novidades** vêm prontas e podem ser **Automáticas** ou **Escolher à mão** (você escolhe os produtos e a ordem, até 20). Dá para criar suas próprias (ex.: "Para o dia a dia", "Combos especiais"; até 8), mudar a ordem das fileiras, ligar/desligar. **Mais vendidos automático** = o que mais saiu nos **últimos 30 dias** (pedido cancelado não conta, só produto ativo, até 8). **Novidades automático** = produtos cadastrados nos **últimos 14 dias** (até 8) e só aparece se a casa tiver também produtos mais antigos. Fileira vazia **nunca aparece** para o cliente (o painel avisa o motivo).
   - **Aparência do cardápio:** **Escuro** (padrão, como sempre foi), **Claro** ou **Automático** (acompanha o celular do cliente). Só o **dono** muda; o **Balcão** edita banners e vitrines; cozinha e garçom não veem a tela.
2. **Cliente: barra de baixo nova** — **Início · Cardápio · Minha Comanda · Perfil**. "Minha Comanda" abre a comanda da mesa (e mostra quantos itens estão no pedido); sem o QR da mesa a barra fica com 3 itens. A visita sempre começa no **Início**.
3. **Início (sem produtos):** logo e saudação ("Boa noite, Matheus"), o **banner de apresentação** (os do painel; sem nenhum, usa a foto da loja ou a cor da casa), o cartão **"Ver cardápio"** e até **três atalhos pequenos**: **Chamar garçom**, **Wi‑Fi** e **Avaliar no Google** (cada um só aparece se a casa liga o recurso).
4. **Cardápio:** cabeçalho com logo, saudação, mesa, **busca** (ícone) e **comanda**; carrossel de banners; **chips de categoria** (o selecionado usa a cor da loja); fileiras horizontais (**Mais vendidos**, **Novidades**, as da casa e **uma por categoria**) com **"Ver todos"**; banners pequenos entre as fileiras. Cada produto é **foto primeiro**: foto, nome, descrição curta, preço e um **"+"** pequeno. O "+" adiciona direto; produto **com opções abre a tela de Escolhas** de sempre. Tocar no cartão abre o Feed do produto como antes. O cardápio fica montado ao trocar de tela (a busca e a rolagem continuam onde estavam).
5. **Perfil (novo):** mostra quem sou na mesa e o **clube de fidelidade**: se este celular já tem o cartão, aparecem os **pontos (carimbos)** e as informações; se não, o app pergunta **"Você já faz parte do clube de fidelidade?"** — **Sim, já participo** (WhatsApp + aceite; se o cartão estiver em outro celular, o atendente precisa liberar, como já era) ou **Ainda não** (cria o cartão). Sem o QR da mesa o Perfil explica que o clube aparece depois de ler o QR. O Perfil também tem a **troca de tema** (Automático/Claro/Escuro, vale só naquele celular) e as informações da mesa. O cartão saiu do Início para ficar no Perfil.
6. **Tema claro e escuro, na cor de cada loja:** todas as telas do cliente passaram a usar variáveis de cor em vez de cores fixas; a **cor principal da empresa** vira o destaque nos dois temas (com texto de contraste calculado), e as telas de **fotos em tela cheia** continuam escuras nos dois. Nada de roxo fixo: o cartão do Wi‑Fi agora usa a cor da casa.

**Migrations (2):** `20261211000000_vitrine_tipo_de_arquivo` (novo tipo de arquivo `PROMO_BANNER`) e `20261211000100_vitrine_banners` (tabelas `banners` e `showcases`, coluna `company_settings.menuTheme`, imagem do banner em `stored_files`). Nada é apagado; o tema começa em **Escuro**. **API:** `GET /menu` agora devolve `theme`, `banners` e `showcases`; novas rotas `/api/tenant/admin/vitrine/...` (banners, imagem, ordem, vitrines). **Testes:** `apps/api/src/v20.test.ts` (19); suíte completa **712 testes, 0 falhas**. **Atualizar a VPS:** como há migration, no **Mac**: `./atualizar-vps.sh upvo-v20.tgz api`. **Arquivos principais:** `apps/api/src/lib/showcases.ts`, `routes/tenantVitrine.ts`, `routes/tenantPublic.ts`, `apps/web/src/tenant/admin/Vitrine.tsx`, `tenant/customer/{BottomNav,BannerCarousel,Shelf,Home,Cardapio,Perfil}.tsx`, `customer/ui/theme.tsx`, `src/index.css` (variáveis `c-*`).

## 5j. Rodada v21: Vitrine em seções coloridas, prévia do celular ao lado e tema que "pega"

1. **Vitrine reorganizada em 5 seções**, cada uma com cor e número próprios: **1 Início** (laranja) · **2 Topo do Cardápio** (azul) · **3 Vitrines de produtos** (verde) · **4 Entre as vitrines** (roxo) · **5 Aparência** (rosa). Os banners deixaram de ser abas: cada lugar é uma seção com o seu botão "Novo banner". No topo, botões numerados levam direto a cada seção.
2. **Prévia do celular ao lado (computador, a partir de ~1180 px)** e botão **"Ver no celular"** (janela) em telas menores. A prévia **não é um desenho**: usa as mesmas telas do app do cliente (Início e Cardápio) montadas com o que está cadastrado: banners **no ar**, vitrines que aparecem, fotos, preços e a **cor da loja**. Mudou algo, ela muda na hora. Tem botões **Início/Cardápio** e **Escuro/Claro**. A foto da loja (Ajustes → Marca) aparece no Início quando não há banner.
3. **Destaque em cor**: cada região que o painel controla ganha o contorno da cor da sua seção (tracejado = existe; sólido com fundo colorido = a que você está mexendo). Passar o mouse numa seção (ou numa vitrine específica) rola a prévia até ela e abre a tela certa. Uma legenda embaixo diz quantos banners estão no ar naquele lugar e, se não há nenhum, oferece **"Criar banner"**.
4. **Bug do tema**: quem já tinha tocado em Claro/Escuro no Perfil ficava preso nessa escolha, e o padrão que a casa mudava no painel **nunca chegava** nesse celular ("as cores não mudam"). Agora, quando a casa **muda o padrão**, a escolha antiga do celular é descartada e vale o da casa (o cliente pode escolher de novo no Perfil, e a escolha dele vale até a próxima mudança da casa). Aparência virou três cartões com mini-desenho de cada tema.
5. **Claro menos "tudo branco"**: o fundo, as faixas e as linhas do tema claro ganharam um toque da cor da loja; os cartões continuam brancos e se destacam.

**Técnico**: `GET /api/tenant/admin/vitrine` agora devolve `storeBannerUrl` (foto da loja). Sem migração. Novos: `admin/VitrinePreview.tsx` (carregado só ao abrir a Vitrine), `admin/vitrineShared.ts`, `customer/ui/ink.ts`; classes CSS `.cust-scope-dark/.cust-scope-light` (tema dentro de um pedaço da página); `data-slot` nos carrosséis de banner. Testes: `apps/api/src/v21.test.ts` (3).

**Atualizar a VPS**: a API mudou (campo novo na Vitrine), então use `api` no `atualizar-vps.sh` (sem migração de banco).

**v21b (correção do tema).** A escolha de Escuro/Claro que o cliente faz no Perfil agora é guardada junto com o padrão da casa daquele momento (`tappup.customer.theme.choice:<slug>` = `{c, b}`). Se o padrão da casa muda no painel, a escolha antiga deixa de valer sozinha (inclusive as guardadas no formato velho). O cardápio aberto também confere o tema de novo ao voltar para a aba e a cada 30 s, sem precisar recarregar.

## 5k. Rodada v22: Início com banner de ponta a ponta, Cardápio novo (categorias com foto ou ícone) e Notificações

Primeira rodada do redesenho combinado no canvas de design (App do cliente). As outras partes do canvas vêm nas próximas rodadas: **v23** Vitrine nova (lista ordenável, editor com Salvar, recorte de imagem, categoria com foto ou ícone, ícone da aba), **v24** Ajustes em seções + senha + Maquininhas + Equipe e acessos, **v25** tutorial guiado por área e cargo, **v26** simulador de venda da UPVO.

1. **Início:** o banner agora ocupa **a largura toda, sem bordas**, no topo. É um **carrossel** (troca a cada 5 s, parado para quem pede menos movimento) com a **foto da loja + os banners do Início** da Vitrine. **Só a foto**: sem título e sem botão; por cima, o **logo e o nome da loja**. A saudação ("Boa noite, Matheus") e o chip da **Mesa** ficam **embaixo** do banner. Não há sino no Início.
2. **Cardápio refeito:**
   - Cabeçalho com logo, saudação, mesa, **sino de notificações** (com número de não lidas) e **sacola** (comanda). A **busca saiu**, e também o seletor **"Pedindo para"** (o app já pergunta para quem é na hora de pedir).
   - **Carrossel de banners** do Topo do Cardápio.
   - **Categorias em quadradinhos**: cada uma mostra a **foto da categoria**, ou um **ícone de comida** (biblioteca Lucide, 32 ícones: café, pizza, hambúrguer, bolo, sorvete…) na cor escolhida, ou, se não tiver nenhum dos dois, a foto do 1º produto. "Mais vendidos" tem o seu quadradinho (chama). **Tocar numa categoria rola a página até ela** (não abre outra tela).
   - **Mais vendidos** em cartões com **posição (1º, 2º, 3º)**.
   - As seções seguem **a ordem da Vitrine** (fileiras e categorias misturadas, como a casa montar). Dentro da categoria, **um produto por linha** (foto, nome, descrição curta, preço e "+").
   - **Banner acima de uma categoria:** um banner "Entre as vitrines" pode ficar **logo acima** de uma categoria escolhida (no painel: Vitrine → Banners entre as vitrines → "Onde aparece no cardápio").
   - Ao rolar, aparece uma **barra fixa** no topo com a loja e as **categorias em texto** (sem ícones); a categoria em que você está fica destacada.
3. **Notificações (novo):** tela cheia pelo sino, com **Tudo / Pedidos / Promoções**, "Novas" e "Mais cedo" e **Marcar como lidas**. Avisos de pedido: **Pedido enviado → A cozinha recebeu → Saiu da cozinha → Entregue** (e cancelado), garçom a caminho/atendido, e **promoções** a partir dos banners com título ("Ver no cardápio"). Fica guardado no próprio celular, por mesa; ao abrir pela 1ª vez, os pedidos que já existiam entram como lidos.

**Migrations (2):** `20261212000000_categoria_foto_tipo` (tipo de arquivo `CATEGORY_IMAGE`) e `20261212000100_cardapio_layout` (categorias com `position`, `iconKey`, `iconTone`; foto da categoria em `stored_files`; `banners.aboveCategoryId`; `company_settings.menuLayout`). Nada é apagado; a ordem das categorias começa pela ordem alfabética de hoje.
**API:** `GET /menu` devolve `layout` (ordem dos blocos), categoria com `imageUrl/iconKey/iconTone` e banner com `aboveCategoryId`. Novas rotas do painel: `PUT /api/tenant/admin/category-order`, `PUT/DELETE /api/tenant/admin/categories/:id/image`, `PUT /api/tenant/admin/vitrine/layout` (as telas do painel que usam isso chegam na v23). **Testes:** `apps/api/src/v22.test.ts` (7); suíte completa **704 testes, 0 falhas**.
**Atualizar a VPS:** tem migration, então no **Mac**: `bash atualizar-vps.sh upvo-v22.tgz api`.
**Arquivos principais:** `apps/web/src/tenant/customer/{Home,Cardapio,Shelf,Notificacoes}.tsx`, `customer/notifications.ts`, `src/lib/foodIcons.tsx`, `tenant/PublicMenu.tsx`, `admin/Vitrine.tsx` (campo "Onde aparece no cardápio"), `admin/VitrinePreview.tsx`; `apps/api/src/routes/{tenantMenu,tenantPublic,tenantVitrine}.ts`, `lib/showcases.ts` (`resolveLayout`).

## 5l. Rodada v23 (update grande): Vitrine nova, recorte de imagem, Equipe e acessos, Ajustes em seções, Maquininhas e tutorial guiado

Aplica de uma vez o resto do que foi desenhado no canvas (menos o painel da UPVO, que fica para depois).

1. **Vitrine nova.** Uma lista na mesma ordem do app, cada tipo com a sua cor: **Início** (laranja), **banner** (azul), **fileira de produtos** (verde), **categoria** (roxo), **aparência** (rosa). O Cardápio aparece "de cima para baixo": banner do topo → categorias com foto → fileiras e categorias, na ordem que você **arrastar pela alça** (ou setas do teclado). Mudou a ordem? Aparece a barra amarela "Você mudou a ordem… Desfazer / Salvar ordem" (grava em `PUT /vitrine/layout`). Os banners do meio aparecem **logo acima da categoria** deles, com o botão "+ Banner acima" em cada categoria. Clicar num bloco abre o **editor de lado** (gaveta) com **Salvar** e a etiqueta "Não salvo"; fechar com mudança pergunta **"Sair sem salvar?"** (Salvar e sair · Sair sem salvar · Continuar editando). O celular de prévia fica parado ao lado enquanto a lista rola e marca o bloco em que o mouse está. O banner do Início é **só foto** (sem texto nem botão).
2. **Recorte em todas as imagens.** Depois de escolher a foto, abre o recorte: arrastar para posicionar, **Aproximar**, **Girar**, **Trocar foto** e "Como fica no app". Vale para banners (Início 1500 × 1000, topo 1600 × 900, meio 1600 × 500), logo (512 × 512, redondo), foto da loja, **ícone da aba**, foto da categoria, foto da opção do produto e a primeira configuração. As fotos de produto já tinham recorte.
3. **Categoria com foto ou ícone.** No Cardápio (e na Vitrine → Categorias com foto): **Foto do aparelho** (recortada no quadrado) ou **Ícone pronto** (biblioteca Lucide, 32 ícones de comida, busca em português) com a cor do fundo. Prévia do quadradinho e de como fica a barra fixa ao rolar.
4. **Ícone da aba da loja (favicon).** Ajustes → Marca da loja → "Ícone da aba". Sem ícone, a aba usa o logo da loja.
5. **Ajustes em seções coloridas**, com o índice fixo ao lado: 1 Atendimento e pedidos · 2 Conta e pagamento · 3 Impressão · 4 Para o cliente · 5 Marca da loja · 6 Primeiros passos. As chaves salvam na hora; os campos de texto têm a barra "Falta salvar" da própria seção.
6. **Maquininhas (tela própria)**, com o menu lateral de sempre: como a casa cobra (**Maquininha separada** = o de hoje; **Na própria maquininha** e **Mandar para outra maquininha** = "Em breve · Liberado pela UPVO"), maquininhas da casa (Mercado Pago Point), adicionar maquininha (Stone, PagBank, Cielo… em breve) e para onde vai a cobrança (PC/tablet do balcão e maquininha do garçom). Os dois modos novos só ficam escolhíveis quando a UPVO liga os recursos `pos_on_terminal` / `pos_forward` para a loja (o servidor recusa sem eles).
7. **Equipe e acessos.** Cargos **Dono, Gerente, Balcão, Cozinha e Garçom**. Uma **tabela** mostra o que cada cargo abre (11 áreas: Salão e mesas, Anotar pedido, Cozinha, Balcão e caixa, Receber pagamento, Cardápio, Vitrine, Estoque, Relatórios e clientes, Equipe e acessos, Ajustes); o dono liga e desliga e salva. Cada pessoa pode ter **acessos próprios** ("Igual ao cargo" desligado). **Gerente só o dono dá**; o Gerente só mexe em "Equipe e acessos" se o dono liberar, e mesmo assim não mexe no dono nem em outro gerente. O menu de cada pessoa muda na hora quando o dono salva.
   - **A trava é no servidor**: cada rota do painel pertence a uma área (`apps/api/src/lib/access.ts`); sem a área, 403. Rota fora da lista é só do dono.
   - **Padrão de cada cargo = o comportamento de antes** (para nenhuma casa perder nada ao atualizar): Balcão continua com cardápio, vitrine e entradas de estoque; Garçom com salão, anotar pedido e receber; Cozinha só a cozinha. Criar insumo, receitas, mudar o programa de fidelidade e ajustar pontos continuam sendo de dono ou gerente.
8. **Senha dos Ajustes.** Ajustes e Equipe pedem o **PIN** de quem tem acesso toda vez (ou a senha de quem está usando, se não tem PIN). Fecha sozinho depois de 5 minutos parado. 5 erros bloqueiam o PIN por 15 minutos, como na entrada.
9. **Tutorial guiado.** Um capítulo curto (3 passos) por área; cada pessoa vê os capítulos das áreas que abre (Balcão começa pelo Balcão, Cozinha pela Cozinha). A tela escurece e só o lugar do passo fica aceso; passos **"Faça você"** só seguem quando a pessoa toca no lugar aceso. Dados de exemplo, nada vai para clientes. Ganhou uma área nova? Aparece "Você ganhou acesso a … Quer ver como funciona?". Em Ajustes → Primeiros passos dá para rever um capítulo só.

**Migrations (2):** `20261213000000_acessos_tipos` (cargo `MANAGER`, arquivo `BRAND_FAVICON`) e `20261213000100_acessos_maquininhas_icone` (`company_settings.rolePerms`, `company_settings.cardMode`, `company_users.customPerms/perms`, ícone da aba em `stored_files`). Nada é apagado; todo mundo começa no padrão.
**API nova:** `GET /api/tenant/admin/access`, `PUT /api/tenant/admin/access/roles`, `GET /api/tenant/admin/access/unlockers`, `POST /api/tenant/admin/access/unlock`; `PATCH /team/:id` aceita `customPerms`/`perms`; `/auth/me` devolve `areas`; `PUT /settings` aceita `cardMode`; `/brand/favicon`. **Testes:** `apps/api/src/v23.test.ts` (9); suíte completa **731 testes, 0 falhas**.
**Atualizar:** tem migration → VPS com `api`. No Mac, para rodar local, use o novo `atualizar-local.sh` (copia o pacote para a pasta `upvo-plataforma`, instala e aplica as migrations no banco local).
**Ficou para depois:** painel da UPVO (simulador de proposta, apresentação, tabela de preços e ícone da aba da UPVO) — o código está guardado e volta numa próxima rodada.

**v23b (ajuste do app do cliente):** com 2 ou mais pessoas na mesa, **cada item pergunta "Para quem é?" num modal** antes de entrar no pedido (a última pessoa escolhida vem marcada; "Outra pessoa" cadastra na hora; "Cancelar" não adiciona). O seletor pequeno na lista de novos pedidos continua só para corrigir depois. O botão **"+" dos produtos saiu** do Cardápio: toca no produto para abrir e adicionar. Só o site muda (sem migration).

**v23c:** na lista de novos pedidos, a **observação de cada item é um campo de texto sempre à vista** (rótulo "Observação", exemplo "Ex.: sem açúcar"), no lugar do link pequeno. Grava ao sair do campo ou no Enter. Só o site muda.

**v23d (avisos no celular):** novidade de pedido ou do garçom com o app aberto **desce um aviso no topo da tela** (some em 6 s, tocar abre as Notificações, arrastar para cima fecha); o sino continua guardando tudo. Com o celular bloqueado ou em outro app/aba, sai o **aviso do sistema do celular** — para isso a pessoa toca em "Ativar" no cartão "Avisar no celular" (tela de Notificações) e o navegador pede a permissão. Usa um service worker mínimo (`apps/web/public/sw.js`, sem cache). Limites: precisa de HTTPS; no iPhone só funciona com o cardápio adicionado à Tela de Início; com o navegador totalmente fechado não chega (isso pede Web Push com servidor, numa próxima rodada). Promoções ficam só no sino. Só o site muda.

## 6. O que ficou de fora (de propósito)



- Estado de backup e validade do certificado na visão geral da UPVO (dependem de leitura do servidor).
- Passeios separados por função da equipe (garçom, cozinha, caixa): hoje há um para o dono e um para a equipe.
- No celular o painel da empresa não mostra o logo no topo das telas, só no menu e na entrada.
