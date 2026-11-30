# Novo fluxo do cliente (v13)

Redesenho da jornada de quem lê a plaquinha da mesa. Base: o HTML/PDF "MeetCoffe — Fluxo do cardápio (redesign)" e a imagem de referência (app de receitas escuro, laranja, cartões grandes). Só **front-end** (sem migração, sem dependência nova, API intacta, exceto um cabeçalho de teste em desenvolvimento, ver "Testar no celular").

## O caminho do cliente

1. **Plaquinha (QR/NFC)** — é a peça física impressa; abre `/m/<código>`. Não existe tela para ela no app.
2. **Início** — banner da loja (ou degradê), "Aberto agora", logo, "Boa tarde, Ana", cartão de carimbos (se a casa liga a fidelidade), botão laranja **Ver cardápio**, atalhos **Chamar garçom** e **Wi-Fi** e as linhas de avaliação.
3. **Entrada (uma vez por visita)** — quantas pessoas na mesa e o nome de cada uma (2 a 6) ou só o seu. Serve para o "Para quem é?" e para a conta ficar certa.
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
| `PublicMenu.tsx` | Maestro: liga Início → Entrada → Cardápio → Feed do produto → Escolhas/Revisão → Comanda e as telas de fase |
| `customer/Home.tsx` | Início |
| `customer/EntryFlow.tsx` | Entrada (pessoas e nomes). Não existe mais a escolha "Feed ou Lista" |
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

## Testar no celular

Ver `04-como-rodar.md` → "Testar no celular".
