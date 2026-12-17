# 25 — Miniaturas das fotos (v29)

## O problema
A mesma foto (até 1600 px, ~150–400 KB) servia tanto o quadradinho de 84 px da lista quanto o Stories em tela cheia.
Um cardápio com 40 produtos fazia o celular baixar 6 a 15 MB só para mostrar miniaturas.

## Como ficou
- `GET /api/tenant/media/<foto>.jpg?w=320` devolve a foto com 320 px de largura, em **WebP**.
- Larguras aceitas: **160, 320, 480 e 1080** (`lib/thumbs.ts`). Qualquer outro valor manda a original: ninguém enche o disco
  pedindo mil tamanhos.
- A miniatura é feita **na primeira vez** que alguém pede, gravada em `<pasta da empresa>/.thumbs/` e servida como
  "imutável por 1 ano". A Cloudflare guarda (regra "Fotos do cardápio"), então quase nunca volta à VPS.
- Pedidos iguais ao mesmo tempo geram uma vez só. Foto menor que o tamanho pedido não é aumentada.
- Fotos antigas funcionam sem fazer nada: a miniatura nasce no primeiro acesso.
- Miniatura **não conta** na cota da empresa e **sai junto** quando a foto é apagada.
- O processamento usa `sharp` (libvips) com 1 linha de execução e sem cache de memória, para não disputar a VPS.

## Onde cada tamanho é usado (`apps/web/src/lib/media.ts` → `mediaAt(url, w)`)
| Lugar | Largura |
|---|---|
| Ícones pequenos (logo no Stories, opção na revisão, notificação) | 160 |
| Quadradinho da lista, categoria, logo, miniaturas do painel | 320 |
| Cartões de prateleira, cartões de opção, grade de produtos do painel | 480 |
| Stories (foto em tela cheia), capa do vídeo, banners | 1080 |

Regra prática: largura na tela × 3 (pixels por ponto do celular), arredondando para cima.

## Vídeo
O vídeo só é baixado quando o produto é aberto (Stories). Fora da tela, `preload="none"`: nada é baixado até aparecer;
enquanto isso fica a capa (a primeira foto, em 1080).

## Ganho medido (foto 900 × 1600 JPEG)
| Versão | Tamanho |
|---|---|
| Original | ~152 KB |
| 160 | ~1 KB |
| 320 | ~6 KB |
| 480 | ~12 KB |
| 1080 | ~48 KB |

Na lista: **~25 vezes menos** por foto. No Stories: ~3 vezes menos.

## Se um dia mudar qualidade ou tamanhos
Apague a pasta `.thumbs` da empresa (`clearThumbs`) e mude o endereço (por exemplo, `?w=320&v=2`) para a Cloudflare buscar
de novo. Sem mudar o endereço, a Cloudflare e os celulares continuam com a versão antiga por até 1 ano.
