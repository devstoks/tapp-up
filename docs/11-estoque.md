# Estoque por ficha técnica

Recurso **opcional** (chave `stock`): a empresa só enxerga e usa se você ligar no painel. A baixa acontece sozinha quando a cozinha começa a preparar o pedido. O preço do recurso ainda não foi definido (continua `null` no catálogo, só o `ready` virou `true`).

| Tela | Quem usa | Endereço |
|---|---|---|
| **Estoque** (abas Insumos e Histórico) | dono e atendente (os botões de cadastro e contagem são só do dono) | `/admin/estoque` |
| **Ficha técnica do produto** (passo 3, “Insumos e estoque”, ao criar ou editar o produto) | só o dono | `/admin/cardapio` → Novo produto / Editar |

Banco: migration `20261201000000_estoque` (tabelas `stock_items`, `recipe_lines`, `stock_movements`) e `20261203000100_estoque_nunca_negativo` (a regra de que o saldo nunca fica abaixo de zero, ver abaixo). **Depois de baixar, rode `npm run db:generate` e `npm run db:deploy` na pasta `apps/api` e reinicie a API.** Não precisa de `npm install`.

---

## As três peças

1. **Insumo** é o que a casa compra e gasta: café, leite, copo. Cada um tem **uma unidade** (gramas, mililitros ou unidades) que **não muda depois de criado**.
2. **Ficha técnica** diz quanto de cada insumo **uma unidade** de um produto gasta. Exemplo: 1 cappuccino = 18 g de café + 180 ml de leite + 1 copo.
3. **Livro de lançamentos** (`stock_movements`) guarda tudo que mexeu no estoque. **O saldo não é um número guardado: é a soma do livro.** Por isso o saldo nunca discorda do histórico, e cada mudança tem data, motivo e responsável.

| Tipo no livro | Sinal | Quando acontece |
|---|---|---|
| `ENTRY` entrada | + | chegou mercadoria (atendente ou dono) |
| `LOSS` perda | − | venceu, quebrou, queimou (**exige motivo**) |
| `COUNT` contagem | diferença | o dono contou a prateleira e o sistema acertou o saldo |
| `CONSUMPTION` baixa | − | a cozinha começou a preparar um pedido |

O banco recusa `UPDATE`, `DELETE` e `TRUNCATE` no livro (mesmo para um erro nosso) e confere o sinal de cada tipo (entrada não pode ser negativa, perda não pode ser positiva, baixa só existe ligada a um pedido).

### Por que inteiros

Tudo é inteiro na unidade-base: **1,5 kg é 1500 g**. Sem decimais, a soma nunca tem erro de arredondamento. A tela aceita digitar "1,5" e escolher kg (ou L), e mostra no tamanho que cabe melhor ("1,5 kg", "250 g"). Digitar fração da unidade-base ("1,5 g") é recusado.

---

## A baixa automática (o coração do recurso)

- **Quando:** na hora em que o pedido sai de **Recebido** para qualquer outro estado (normalmente **Preparando**; um café simples que pula direto para Entregue também baixa).
- **Quanto:** para cada item do pedido, `quantidade × quanto a ficha gasta`. Dois produtos que usam o mesmo insumo viram **uma** baixa por insumo naquele pedido.
- **Uma vez só por pedido.** Voltar um passo (toque errado) e avançar de novo **não baixa em dobro**. Além da checagem no código, o banco tem um índice único (`pedido + insumo`) que recusa a segunda baixa.
- **Junto com o pedido.** A mudança de estado e a baixa acontecem na **mesma transação** (e segurando a trava da empresa, `lockCompany`): ou mudam as duas coisas ou nenhuma. Teste de propósito: quebrei a baixa por dentro e o pedido **não mudou de estado**.
- **O saldo nunca fica negativo.** São três travas, de fora para dentro (detalhes na seção seguinte): o pedido só entra na fila se couber no estoque livre; a baixa da cozinha nunca passa do saldo; e o banco recusa qualquer lançamento que deixaria o saldo abaixo de zero.
- **Produto sem ficha não baixa nada** (a tela Estoque avisa o dono quantos produtos ativos estão sem ficha, e o passo 3 do produto é onde ela se monta). Item cujo produto foi apagado depois também não baixa.
- **A ficha vale como estava na hora da baixa.** Mudar a ficha depois não reescreve o que já saiu; só vale para os pedidos novos.
- **Opções do produto (tamanho, adicionais) não alteram a baixa** nesta versão. Se "Grande" gasta mais leite, a ficha de hoje não sabe. Entra depois se o primeiro cliente pedir.

### Estoque nunca negativo e “Esgotado” para o cliente

1. **Na entrada do pedido** (`placeOrder`, com a trava da empresa): o pedido só entra se o que a ficha pede cabe no estoque **livre** = saldo menos o que os pedidos “Recebido” (a fila, que ainda não baixaram) já vão gastar. Dois clientes pedindo o último item ao mesmo tempo: só um passa. Quem não passa recebe **409 `OUT_OF_STOCK`** com a lista do que faltou (`items: [{ productId, name, wanted, left }]`) e uma frase pronta para mostrar.
2. **Na baixa** (`consumeForOrder`): se algo mudou entre o pedido e o preparo (uma perda lançada, uma contagem, a ficha editada), baixa **só o que há** e anota **“Baixa parcial: faltaram 200 ml”** no histórico. O pedido avança do mesmo jeito: a cozinha nunca trava.
3. **No banco**: um gatilho em `stock_movements` recusa qualquer lançamento negativo que deixaria o saldo do insumo abaixo de zero, mesmo que um dia alguém esqueça as regras de cima. O lançamento de baixa pode ser de **zero** (é a prova de que o pedido já foi baixado, por isso o `CHECK` do sinal passou a aceitar `qty <= 0` na baixa).

O cliente enxerga isso assim: o cardápio e o feed marcam o produto como **Esgotado** (`soldOut: true`, calculado só para empresas com o recurso e só para produtos que dependem de insumo); o botão de adicionar some; se o produto já estava na comanda do celular, aparece o aviso para remover antes de enviar (“Remova o item esgotado”). Produto sem ficha nunca fica esgotado.

Saldo negativo que já existia **antes** da regra (de uma versão anterior) continua aparecendo como **Negativo** até uma contagem do dono acertar.

### Cancelamento (decisão sua)

| Quando cancela | O que acontece com o estoque |
|---|---|
| **Antes** de preparar (Recebido) | nada foi baixado, nada a devolver |
| **Depois** de preparar | o gasto **fica** (a comida foi feita) e aparece no histórico como baixa; é a perda real |

### Empresa sem o recurso

Se a chave `stock` está desligada, o pedido segue normalmente, **nada** é gravado no livro e as rotas `/stock/*` respondem 404 `FEATURE_OFF`. Ligar o recurso **não** baixa retroativamente os pedidos que já estavam em andamento.

---

## Quem faz o quê

| Ação | Dono | Atendente |
|---|---|---|
| Ver insumos, saldos e histórico | sim | sim |
| Lançar entrada | sim | sim |
| Lançar perda (com motivo) | sim | sim, **mas não maior que o saldo** |
| Cadastrar, editar, desativar e apagar insumo | sim | não |
| Montar a ficha técnica | sim | não |
| Contagem de inventário | sim | não |

Atendente não pode "perder" mais do que existe: para corrigir um saldo errado, só a contagem do dono. Isso evita que uma perda lançada errada esconda um furo.

### Contagem de inventário

O dono digita o que **contou**; o sistema grava a **diferença** (contado − saldo do sistema) como um lançamento `COUNT` e o saldo passa a ser exatamente o contado. Insumo deixado em branco não muda. Mesmo quando a diferença é zero a contagem fica registrada ("conferido em tal dia por fulano"). **Tudo ou nada:** se um insumo da lista for inválido, nada é gravado. A contagem vale para o momento em que é salva: se uma venda baixar o estoque enquanto o dono conta, a diferença considera o saldo atual.

### Apagar × desativar

Insumo **nunca usado** pode ser apagado (cadastrado por engano). Com histórico ou em ficha técnica, a API recusa e manda **desativar** (`HAS_HISTORY`, `IN_RECIPES`). Desativado some da lista principal, fica numa seção "Desativados", **continua nas fichas que já o usavam** e não recebe novos lançamentos. Apagar um **produto** leva a ficha dele junto (o livro não é tocado).

---

## Situação do insumo (na tela, sempre ícone + palavra, nunca só cor)

| Situação | Quando |
|---|---|
| **Negativo** | só aparece em saldo antigo, de antes da regra (hoje o saldo não passa de zero). Faça uma contagem para acertar |
| **Acabou** | saldo zero |
| **Baixo** | saldo no mínimo definido pelo dono, ou abaixo (só existe se ele definiu um mínimo) |
| **Ok** | o resto |

### Previsão de reposição (pela média das vendas)

Cada cartão diz **quanto o insumo gasta por dia** e **até quando repor**. O servidor calcula (`stockForecast` em `lib/stock.ts`) a partir do livro:

- **Consumo diário** = o que as **vendas** baixaram (só `CONSUMPTION`; entrada, perda e contagem não entram) nos últimos **14 dias** ÷ o número de dias da janela. A janela começa na **primeira baixa do insumo** (no máximo 14 dias atrás): quem começou a vender ontem não tem a média diluída por 13 dias sem venda, o que faria o estoque parecer durar mais do que dura. Quatorze dias porque pega cada dia da semana duas vezes (fim de semana forte e segunda fraca se compensam).
- **Dias que faltam** = saldo ÷ consumo diário. **Acaba em** = hoje + parte inteira dessa conta (arredonda para o lado seguro). **Repor até** = quando o saldo chegar no **mínimo** que o dono definiu; sem mínimo, quando acabar. Nunca uma data no passado ("repor hoje").
- **Níveis:** acaba em até **2 dias** = *agora*; até **7** = *em breve*; mais que isso = tranquilo. **Sem nenhuma baixa nos últimos 14 dias não há previsão**: a tela diz "sem vendas recentes" em vez de chutar uma data.

A tela agrupa os insumos em quatro blocos, do mais urgente ao mais tranquilo (os quatro números do topo também filtram a lista):

| Bloco | Quando |
|---|---|
| **Acabou** | saldo zero (ou negativo antigo) |
| **Repor agora** | abaixo ou no mínimo, ou acaba em até 2 dias |
| **Repor em breve** | em ordem hoje, mas acaba em até 7 dias |
| **Em ordem** | estoque para mais de uma semana, ou sem venda recente para estimar |

Dentro de cada bloco, quem acaba antes vem primeiro. A **barra** de cada cartão mostra o saldo frente ao que seria "cheio" (o maior entre o saldo, o dobro do mínimo e 14 dias de vendas), com um risquinho no mínimo. Com menos de 7 dias de venda o cartão avisa que a média ainda é pouco confiável. Acima de 12 insumos aparece uma busca.

O menu lateral e a aba "Insumos" mostram quantos insumos ativos pedem reposição (Negativo + Acabou + Baixo + os que acabam em até 7 dias: `summary.attention + summary.soon`). As telas se atualizam sozinhas (evento ao vivo `stock.updated`).

---

## Limitações conhecidas (de propósito)

- **Sem custo e sem margem.** O estoque não sabe quanto o insumo custa; o CMV (custo da mercadoria vendida) entra depois, quando houver preço de compra.
- **Sem fornecedor, pedido de compra ou lote/validade.** O "Baixo" e a data de reposição são só o aviso para comprar: a previsão **não sabe o prazo de entrega** do fornecedor (se ele demora 3 dias, compre 3 dias antes da data).
- **A previsão é uma média simples**, não sabe de feriado, promoção, dia da semana nem sazonalidade; e só enxerga insumos que estão em fichas técnicas (produto sem ficha não baixa estoque, então não entra na conta).
- **Sem conversão entre unidades** (ex.: "1 caixa = 12 un"). Cada insumo tem uma unidade.
- **Sem desperdício por tipo** além do motivo escrito na perda.
- **Opções do produto** não mudam a ficha (ver acima).
- **Sem estoque por filial.** Entra junto com o módulo Filiais.
- O histórico pagina de 30 em 30 (até 200 de uma vez); relatórios de consumo por período não existem ainda.

---

## Como foi testado

- **11 testes da previsão** (`src/estoque.test.ts`, bloco "previsão de reposição"): a conta pura (média, dias, dia de acabar e de repor, já abaixo do mínimo, saldo zero ou negativo antigo, limites dos níveis 2 e 7 dias, janela de 1 a 14 dias, virada de mês/ano e bissexto) e pela API com vendas datadas no passado (média desde a primeira venda, insumo novo sem média diluída, entrada/perda não contam, venda de mais de 14 dias não entra, resumo `soon` sem duplicar os que já estão baixos, isolamento entre empresas). Conferi: trocando a janela por 14 dias fixos, três testes ficam vermelhos.
- **48 testes de API** (`src/estoque.test.ts`), com Postgres de verdade: saldo = soma do livro (conferido em SQL), baixa única, pedido que pula estados, voltar e avançar, cancelar antes e depois, pedido recusado quando não cabe no estoque (`OUT_OF_STOCK`), **dois clientes pelo último item**, baixa parcial sem travar a cozinha, o banco recusando saldo negativo, **atomicidade** (baixa quebrada desfaz a mudança do pedido), **corrida** (oito pedidos ao mesmo tempo, mesmo pedido em três telas, várias perdas juntas), contagem tudo-ou-nada, permissões dono × atendente, isolamento entre empresas, chaves compostas, regras e imutabilidade do livro no banco, recurso desligado (404 e nenhuma baixa) e exportação (o saldo se refaz somando o livro exportado).
- **Teste de trava (`lockCompany`) determinístico:** o teste segura a trava da empresa, dispara a rota e confirma que ela **espera**; solta e confirma que termina. Disputar duas requisições "na sorte" quase nunca perde o timing; este teste sim acusa uma rota que esqueceu de pedir a trava. (Conferi: tirando a trava de propósito, o teste fica vermelho.)
- **Navegador de verdade** (computador 1280×900, celular 390×844, e conta de atendente): cadastro com kg e vírgula, recusa de fração, ficha técnica, baixa aparecendo **sozinha** na tela quando o pedido vai para Preparando, entrada, perda com motivo, perda maior que o saldo, contagem, histórico com filtro, desativar/reativar/apagar, sem rolagem horizontal no celular. O teste achou um defeito real (seletor kg/g vazando do modal no celular) e foi corrigido.
- **Migração entre servidores:** `infra/test/migracao.sh` agora confere **13 tabelas idênticas** na ida e volta (inclui insumo com aspas e vírgula, observação com quebra de linha e baixa ligada a pedido). O livro é importado normalmente: o bloqueio é só de alteração e exclusão.

Exportação: `stockItems`, `recipeLines` e `stockMovements` entram no pacote (`lib/exportPackage.ts`) e no `infra/migrar.sh` (lista `TENANT`, nessa ordem por causa das chaves estrangeiras). **O saldo não é exportado** porque não existe guardado: reconstrói-se somando o livro.
