# Novo fluxo do cliente (v13)

Redesenho da jornada de quem lê a plaquinha da mesa. Base: o HTML/PDF "MeetCoffe — Fluxo do cardápio (redesign)" e a imagem de referência (app de receitas escuro, laranja, cartões grandes). Foi quase só **front-end**; a única mudança de banco é a da "Entrada" (v13b, ver abaixo): a coluna `tab_devices.diners`.

## O caminho do cliente

1. **Plaquinha (QR/NFC)** — é a peça física impressa; abre `/m/<código>`. Não existe tela para ela no app.
2. **Entrada — é a TELA 1** (uma vez por visita, antes de qualquer outra coisa):
   - **Mesa livre** (ninguém abriu a comanda): só o campo **"Como podemos te chamar?"** (a pergunta "quantas pessoas" foi removida na v17c; a comanda abre com 1 pessoa). **Ao concluir, a comanda já é aberta** (v13c): o painel do atendente passa a mostrar a mesa como **Aberta** sem esperar o 1º pedido.
   - **Mesa já aberta e com gente com nome** (quem chega depois, sem nada guardado no celular): **"Você é uma destas pessoas da mesa?"** com um botão por pessoa. Tocou no próprio nome → entra como ela. **"Sou uma pessoa nova"** → campo de nome. Nome novo que já existe na mesa é recusado ("se é você, volte e toque no seu nome; se é outra pessoa, acrescente uma letra").
   - Se a página for reaberta e o celular esqueceu quem era, mas o servidor ainda sabe, a 1ª opção é **"Continuar como Ana"**.
   - **Mesa aberta e ninguém deu nome ainda**: cai direto no campo de nome.
3. **Início** — banner da loja (ou degradê), "Aberto agora", logo, "Boa tarde, Ana", cartão de carimbos (se a casa liga a fidelidade), botão laranja **Ver cardápio**, atalhos **Chamar garçom** e **Wi-Fi** e as linhas de avaliação.
4. **Cardápio em lista** — saudação, busca (ignora acento, procura no nome e na descrição), chips de categoria, **Destaques da casa** (cartões grandes), **Cardápio completo** (linhas com foto pequena, nome, descrição, preço) e barra de baixo **Início · Cardápio · Comanda · Garçom**.
5. **Feed do produto** (toque no produto) — fotos em tela cheia que passam sozinhas (4 s); toque na esquerda/direita volta/avança; segurar pausa; **arrastar para baixo (ou cima) ou X volta à lista**. Mostra categoria, nome, descrição, tempo de preparo e o botão **Adicionar à comanda**.
6. **Escolhas** (só produto com opções) — grupos obrigatórios/opcionais, observação, quantidade e **Revisar escolhas  R$ total**.
7. **Revisão** — o que foi escolhido com os acréscimos, resumo do valor e **Adicionar à comanda**. Produto **sem** opções entra direto, sem passar por Escolhas e Revisão.
8. **Comanda** — "Novos pedidos" (rascunho) → **Enviar pedido** → "Comanda da mesa" (acompanha o andamento) → **Encerrar comanda** → "Como você quer pagar?" → espera → Obrigado (avaliação e cartão de carimbos).

Tudo que já existia continua valendo: "Para quem é?" com 2+ nomes, aviso de item repetido, preço conferido pelo servidor no envio, esgotado ao vivo, sino do garçom, Wi-Fi, fidelidade, fases da mesa (conta pedida, pagando, paga, cancelada).

## Visual ("noturno")

Fundo `#0F0E0D` (lista `#0B0A09`), cartões `#1A1816`, borda `#2A2724`, laranja `#F2A65A` (degradê `#F6B774 → #E08E45`), texto `#F5F1EC`, apoio `#A39C94`/`#8F887F`, ok `#7BC47F`. Cantos 16–26 px. Fonte: DM Sans (a que o projeto já usa; o HTML pedia Inter, não instalamos fonte nova). As constantes ficam em `customer/ui/night.ts` e `customer/ui/styles.ts`.

## Onde está no código (`apps/web/src/tenant/`)

| Arquivo | O que é |
|---|---|
| `PublicMenu.tsx` | Maestro: liga Entrada → Início → Cardápio → Feed do produto → Escolhas/Revisão → Comanda e as telas de fase |
| `customer/Home.tsx` | Início |
| `customer/EntryFlow.tsx` | Entrada, a tela 1 ("você é uma destas pessoas?" e nome). Não existe mais a escolha "Feed ou Lista" |
| `customer/Cardapio.tsx` | Lista, busca, chips, Destaques, barra de baixo |
| `customer/ProductStory.tsx` | Feed do produto |
| `customer/ProductFlow.tsx` | Escolhas → Revisão |
| `customer/OptionsPicker.tsx` | Motor das opções; ganhou o tom `night` (e o modo compacto de até 3 opções sem foto em 3 colunas) |
| `customer/ComandaSheet.tsx`, `PaymentChoice.tsx`, `PhaseScreens.tsx`, `Loyalty.tsx`, `ui/Stage.tsx` | Mesmo conteúdo de antes, só trocados para o visual noturno |
| `customer/ui/greeting.ts` | "Bom dia/Boa tarde/Boa noite" e primeiro nome |

Arquivos que **não são mais usados** pelo cliente e ficaram no disco: `FeedView.tsx`, `ListMenu.tsx`, `ListProductSheet.tsx`, `ProductOptionsSheet.tsx`, `ProductSheet.tsx`, `ui/Tutorial.tsx` (e o que só eles usavam). Podem ser apagados depois de o novo fluxo ser aprovado; a prévia do assistente de produto no painel ainda mostra o visual antigo.

## Decisões e limites (de propósito)

- **"Mais pedidos e eventos"**: o sistema não tem combos, ranking de mais pedidos, eventos nem vídeo. O espaço de destaque usa a **categoria marcada como destaque** (Cardápio → categoria → "Destaque da casa"); sem categoria de destaque, a seção some.
- **Botão de filtro** do desenho não foi feito (a busca e os chips cobrem o uso).
- **Feed sem vídeo**: só fotos. Foto muito diferente da tela (ex.: paisagem) aparece inteira sobre um fundo desfocado da própria foto, em vez de cortada.
- **Tela "Pedido enviado" do desenho** não existe como tela própria: adicionar mostra um aviso "adicionado · Ver comanda"; o envio à cozinha continua no "Enviar pedido" da comanda, que já mostra "Pedido enviado!" com o número.
- A entrada continua perguntando pessoas/nomes (o desenho não tinha essa etapa; ela alimenta ticket médio por pessoa e o "Para quem é?").
- **Pessoas da mesa (v13b)**: a API devolve `people` (um nome por pessoa, sem repetir por acento/maiúscula) e `me.diners` (os nomes que ESTE celular declarou). Os nomes vêm dos celulares (`tab_devices.diners`, ou `name` nos celulares antigos) e do "para quem" dos itens. Só quem já está na comanda recebe a lista; mesa livre e outras mesas não vazam nomes. Migração: `20261204000100_nomes_da_mesa`.
- Quem toca num nome escolhe **uma** pessoa. Um celular não assume duas pessoas que já estão na mesa de uma vez: cada um toca no próprio nome no próprio celular. (Pedir "para outra pessoa" já cadastrada segue possível pelo "Para quem é?" de quem tem 2 ou mais nomes no celular.)
- Quem nunca digitou nome (mesa aberta pelo atendente, celular sem nome) não aparece na lista: não há o que mostrar.

## Testar no celular

Ver `04-como-rodar.md` → "Testar no celular".

## Mesa aberta ao dar o nome + cores do painel (v13c)

- **Quando a mesa vira "Aberta"**: no instante em que a Entrada termina numa mesa livre (só o nome), o app chama `POST /api/tenant/table/:code/enter` com `{ name, diners, partySize }` e o servidor cria a comanda (`OPEN`, com o nº de pessoas) e o celular ("Celular 1" já com o nome). Também publica o evento `tab.opened`: o Salão e as Comandas do atendente atualizam sozinhos.
- **Quando NÃO abre**: entrar só lendo o QR (sem nome/pessoas) continua não criando nada; se a casa usa "só o atendente abre mesas" (`staffOpensTables`), dar o nome não abre; número de pessoas fora de 1 a 50 é recusado (400). Dois celulares dando o nome ao mesmo tempo geram **uma** comanda só.
- **Segundo celular**: não muda o nº de pessoas da comanda; vê "Você é uma destas pessoas da mesa?".
- **Mesa aberta e vazia**: se ninguém pedir, a mesa fica "Aberta · Sem pedidos" até o atendente cancelar a comanda (Comandas → abrir → cancelar). Não há expiração automática (ver limites).
- **Cores no painel do atendente** (`staff/Salon.tsx`, `staff/Tabs.tsx`, `staff/parts.tsx`):

| Estado | Cor | Onde |
|---|---|---|
| Livre | tracejado, sem cor | Salão |
| Aberta | verde (`ok`) | Salão (cartão e legenda) e Comandas (selo e borda) |
| Pediu a conta | âmbar (`warn`) | idem |
| Em pagamento | cor da marca (`brand`) | idem |

  O Salão ganhou uma legenda com a **contagem** de cada estado (ex.: "Livre 0 · Aberta 3 · Pediu a conta 1") e cada cartão mostra o estado com bolinha colorida, o nº de pessoas, "Sem pedidos · há 3 min" (ou "N na cozinha") e o valor.
- **Limites**: quem volta ao celular depois de a conta ser paga (com os nomes ainda guardados por até 12 h) não passa pela Entrada de novo; a mesa abre no 1º pedido, como antes. Mesas abertas e esquecidas dependem do atendente cancelar.

---

**Atualização (v17b):** o começo do app foi refeito (quem é a pessoa na mesa, comanda por pessoa, conta individual, pagamento V1 com 4 quadrados em forma de trevo, voltar à tela de ler QR depois de encerrar). Detalhes em `18-nova-versao-upvo-e-primeiros-passos.md`, seção 5f.

**Atualização (v17c):** removida a pergunta "Quantas pessoas…"; se já há alguém na mesa pergunta "você é uma destas pessoas?" ou adiciona uma nova, senão só o nome. Pagamento: 4 quadrados em trevo + "Decidir com o atendente" abaixo; o ícone de comanda voltou nas telas de espera/encerrada.

**Atualização (v17d):** "Sou uma pessoa nova" fica logo depois dos nomes que já estão na mesa (na mesma lista, não mais lá embaixo). Tela de pagamento compacta: "Mesa toda / Só a minha parte" lado a lado com o valor, trevo menor e o botão de confirmar logo abaixo das opções, para caber sem rolar. Regra de design: o próximo passo fica sempre perto do que a pessoa acabou de ver.

**Atualização (v17e):** **"Para quem é?"** agora aparece sempre que há **mais de uma pessoa na mesa** (neste celular ou em outros), a cada item: **"Para mim, Matheus"**, **"Para <outra pessoa da mesa>"** e **"+ Adicionar outra pessoa"** (nome novo; passa a pedir por este celular). Item feito "para o Beto" (que está em outro celular) **não entra na "minha parte"** da conta individual. Pagamento: ícone de comanda no topo, com animação de troca de sessão (cortina escura com o ícone sobe e os blocos entram em sequência; respeita "reduzir movimento"). Pacotes novos podem ser instalados com `infra/atualizar-vps.sh` (roda no Mac).

**Atualização (v18):** pagamento em **dois passos** com a mesma cortina: **"O que pagar?"** (minha parte, com minha comanda + taxa; ou mesa toda, só se a casa ligar a opção em Ajustes, com a comanda de todos + total com taxa) e depois **"Forma de pagamento"**. **Pagar só a minha parte não encerra a comanda para os outros** e o nome de quem pagou sai da mesa. "Para quem é?" ficou uma lista simples de linhas grandes. Detalhes em `18-nova-versao-upvo-e-primeiros-passos.md`, seção 5g.

**Atualização (v19):** o "Para quem é?" **não pergunta mais a cada item**. Com mais de uma pessoa na mesa o cardápio mostra **"Pedindo para <nome> ▾"** no topo; os itens entram para essa pessoa e, para mudar, toca-se uma vez no seletor ("Pedindo para quem?", com **Outra pessoa**). Detalhes em `18-nova-versao-upvo-e-primeiros-passos.md`, seção 5h.

**Atualização (v20):** o app do cliente foi redesenhado: barra de baixo **Início · Cardápio · Minha Comanda · Perfil**; o **Início** só apresenta a casa (banner do painel, "Ver cardápio" e atalhos de garçom, Wi‑Fi e Google); o **Cardápio** ganhou banners, chips de categoria e **fileiras horizontais** (Mais vendidos, Novidades, as da casa e uma por categoria) com cartões de foto e o botão **"+"**; o **Perfil** pergunta **"Você já faz parte do clube de fidelidade?"**, mostra os pontos e troca o tema. Há **tema claro e escuro** (padrão da loja no painel, o cliente troca no Perfil). Detalhes e regras em `docs/18` §5i.

**Atualização (v21):** a escolha de **tema** do cliente (Perfil) vale só até a casa mudar o padrão no painel; depois disso o padrão novo vale para todos. O tema claro ganhou um toque da cor da loja. A Vitrine do painel ganhou uma prévia do celular com estas mesmas telas. Detalhes em `docs/18` §5j.

**Atualização (v22):** o **Início** tem banner de ponta a ponta (foto da loja + banners do Início, sem texto) com a saudação e a mesa embaixo. O **Cardápio** perdeu a busca e o "Pedindo para", ganhou **sino de notificações**, categorias em quadradinhos (foto ou ícone) que **rolam até a seção**, Mais vendidos numerado, um produto por linha e barra fixa de categorias ao rolar. Detalhes em `docs/18` §5k.

**Atualização (v23):** a categoria pode ter **foto recortada ou ícone pronto** (com cor), e a aba do navegador mostra o **ícone da loja** (ou o logo). A ordem dos blocos do Cardápio é a que a casa arrasta na Vitrine. Detalhes em `docs/18` §5l.
