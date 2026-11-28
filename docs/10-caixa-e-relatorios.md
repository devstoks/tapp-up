# Caixa e relatórios

Duas telas novas no `/admin` do restaurante, as que fecham o ciclo do dinheiro: **Caixa** (conferir o dinheiro do turno) e **Relatórios** (entender como o negócio vai). Nenhuma delas é recurso pago: fazem parte do pacote base.

| Tela | Quem usa | Endereço | API |
|---|---|---|---|
| **Caixa** | dono e atendente | `/admin/caixa` | `GET /cash/current`, `POST /cash/closings` (os dois), `GET /cash/closings` (só o dono) |
| **Relatórios** | só o dono | `/admin/relatorios` | `GET /reports/summary?from=AAAA-MM-DD&to=AAAA-MM-DD` |

Banco: migration `20261130000000_caixa_fechamentos` (tabela `cash_closings`). **Depois de baixar, rode `npm run db:generate` e `npm run db:deploy` na pasta `apps/api` e reinicie a API.**

---

## Caixa

### Como funciona (e por quê)

- **Turno = tudo que foi pago depois do último fechamento.** Não existe "abrir o caixa": fechar um turno já começa o próximo. É o jeito mais simples de nunca esquecer de abrir nem deixar pagamento de fora.
- **Só pagamento aprovado conta** (regra D3 do glossário). Pagamento pendente na maquininha ou cancelado não entra.
- **Contagem cega.** Quem fecha conta o dinheiro e digita quanto tem em cada forma de pagamento **sem ver o valor esperado**. Isso impede o "ajeitar a conta para bater". O atendente só descobre a diferença depois de confirmar; o dono vê o esperado na tela (ele confere, não precisa ser cego).
- **Fechou, não refaz.** O fechamento é um carimbo (esperado, contado, diferença, quem fechou, quando). O banco recusa `UPDATE`, `DELETE` e `TRUNCATE` nessa tabela, mesmo para um bug nosso.
- **Diferença exige explicação.** Se *qualquer* forma de pagamento tiver diferença (mesmo que o total bata, com sobra num lado e falta no outro), a observação é obrigatória.
- **Pagamento de turno fechado não pode ser desfeito.** Senão o histórico diria "esperado R$ 100" e o sistema outro valor. Erro depois do fechamento se corrige com um novo lançamento e uma observação, não apagando o que já foi conferido. (Estorno que chega do Mercado Pago continua sendo registrado: dinheiro devolvido é fato.)
- **Duas pessoas fechando ao mesmo tempo (ou clique duplo):** a tela manda o `lastClosingId` que viu. Se já houve outro fechamento, a API responde 409 `SHIFT_CHANGED` e a tela se atualiza. Só um fecha.
- **Turno sem pagamentos não fecha** (`NOTHING_TO_CLOSE`): evita histórico poluído.
- **Quem tem esperado precisa ter contagem explícita** (`COUNT_MISSING`): esquecer um campo vazio não vira "faltou tudo" sem querer. Zero precisa ser digitado.
- Comandas ainda abertas aparecem como aviso: o que for pago nelas depois entra no **próximo** turno.

### Regras de números

Dinheiro em centavos inteiros; cada forma de pagamento aceita até R$ 1 milhão (protege a soma e pega dedo errado). Diferença = contado − esperado (negativo = faltou).

### Limitações conhecidas (de propósito)

- Não há **fundo de troco** (valor que já está na gaveta ao abrir). Se a casa usa, o dono conta o dinheiro menos o fundo. Entra depois se o primeiro cliente pedir.
- Não há **sangria/suprimento** (retirada ou entrada de dinheiro fora de venda). Idem.
- Turno e dia são coisas diferentes: o caixa pode fechar 3 vezes no dia (manhã/tarde/noite) ou 1 vez; o relatório é que olha por dia.
- Na primeira vez, o turno vai "desde o primeiro pagamento já registrado". Para zerar uma casa que já testou o sistema, o dono faz um primeiro fechamento (com observação "zerando os testes").

---

## Relatórios

### Definições (as mesmas na tela e nos testes)

| Número | Como é calculado |
|---|---|
| **Faturamento** | comandas **pagas** com `paidAt` no período: subtotal dos pedidos não cancelados + taxa de serviço (a taxa é calculada **uma vez** sobre o subtotal, com a mesma função `feeCents` da comanda, para bater com o que o cliente pagou) |
| **Ticket médio por comanda** | faturamento ÷ comandas pagas |
| **Ticket médio por pessoa** | faturamento das comandas que informaram "para quantas pessoas" ÷ essas pessoas. Comanda sem esse número fica **fora** da conta (a tela avisa quantas), para não distorcer |
| **Formas de pagamento** | pagamentos **aprovados** no período, pela data da aprovação |
| **Mais pedidos** e **Horários de pico** | pedidos **feitos** no período, sem cancelados (mesmo de comandas ainda abertas): mede o que o cliente pede, não o que já foi pago |
| **Dia / hora** | sempre no fuso do restaurante (`America/Sao_Paulo`), nunca no do navegador ou do servidor |

O período vai de 1 a 93 dias. Presets: Hoje, 7 dias, 30 dias, Este mês, ou datas escolhidas.

### Exportar em planilha (CSV)

O botão **Exportar planilha** (só o dono) baixa o período escolhido em cinco arquivos (`GET /tenant/admin/reports/export?kind=…&from=…&to=…`; `lib/reportsCsv.ts`):

| Arquivo | O que tem |
|---|---|
| `comandas` | uma linha por comanda **paga**: pago em, mesa, pessoas, consumo, taxa, total e **uma coluna por forma de pagamento** (dinheiro, Pix, cartão, maquininha, outro, prêmio) |
| `pagamentos` | cada pagamento **aprovado**; coluna "É dinheiro recebido?" (o prêmio da fidelidade vem como "Não (desconto do prêmio)") |
| `produtos` | todos os itens pedidos (sem cancelados), sem o corte de 15 da tela |
| `dias` | faturamento por dia (um dia por linha) |
| `horarios` | as 24 horas, com pedidos e valor |

Feito para abrir direto no **Excel em português**: separador `;`, vírgula decimal, UTF-8 com BOM (acentos certos), datas `dd/mm/aaaa hh:mm` no horário de Brasília e valores como **número** (sem "R$", para somar). Texto que começa com `=`, `+`, `-` ou `@` ganha um apóstrofo na frente (um nome de produto não vira fórmula). As definições são as mesmas do resto dos relatórios; a soma da coluna Total de `comandas` bate com o faturamento da tela (teste).

### Fuso: por que tanto cuidado

O banco guarda horários em UTC (3 horas à frente de Brasília). Sem conversão, um pedido das 22h do dia 12 apareceria no dia 13, e a "hora de pico" sairia errada. Os testes usam datas **nas bordas** do dia (00:00 e 23:59:59 locais, 23:30 do dia anterior) e **falham se o fuso estiver errado** (verifiquei trocando o fuso por UTC de propósito).

### Gráficos

Uma cor só (a da marca): colunas com base reta e topo arredondado, e **um único destaque** (melhor dia, hora de pico), com o resto apagado. O valor aparece ao passar o mouse, tocar ou usar o teclado, e cada gráfico tem "Ver em tabela" para quem não distingue cores ou prefere números.

---

## Dados e migração

`cash_closings` entra no pacote de exportação (`lib/exportPackage.ts`) e no `infra/migrar.sh` (lista `TENANT`). O teste `infra/test/migracao.sh` confere hoje **17 tabelas idênticas** (10 até o Caixa; 3 a mais com o Estoque; 4 a mais com a Fidelidade e o pagamento prêmio) na ida e volta, incluindo o carimbo com aspas e quebra de linha na observação.

## O que foi testado

- **Exportação CSV (9 testes de API):** só o dono; erros 400 (tipo, datas, período grande); cabeçalho, BOM e nome do arquivo; soma de `comandas` = faturamento; prêmio e pagamento recusado em `pagamentos`; `produtos` sem o corte de 15; `horarios` com 24 linhas; fórmula/aspas/quebra de linha neutralizadas; outra empresa não aparece. No navegador: os cinco downloads, no computador e no celular.

- **API (23 testes novos, 353 no total, todos passam):** números do relatório conferidos à mão; bordas de fuso; só o dono vê relatórios; período inválido/grande demais; fechamento com tudo certo, com falta, com sobra, com troca entre formas; contagem cega (nada de "expected" na resposta do atendente); fechamento duplo e concorrente; turno novo só enxerga pagamentos posteriores; cancelamento travado em turno fechado e liberado em turno aberto; carimbo imutável no banco; isolamento entre empresas.
- **Navegador (Chrome, 390×844 e 1280×900):** dono e atendente; atendente sem Relatórios no menu e redirecionado se abrir o endereço; contagem cega na tela; observação exigida pelo servidor quando há diferença; resultado depois de fechar; histórico do dono; sem estouro de largura no celular.
- **Não testado:** uso real numa operação (as definições de turno e as telas devem ser validadas com o primeiro cliente: pergunte *como ele fecha o caixa hoje*).
