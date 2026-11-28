# Comanda por pessoas e fidelidade por pessoa (v12)

Este documento explica **o que mudou na janela da comanda do atendente, por quê, e o que ficou de fora de propósito**. A regra de dinheiro da comanda (D3: pagamentos aprovados cobrem o total) **não mudou**: tudo aqui é leitura e organização, mais um cartão de fidelidade por pessoa.

---

## O que o atendente vê agora

A janela da comanda deixou de ser uma coluna estreita e passou a usar a largura da tela (no mesmo estilo da janela de criar produto):

- **Cabeçalho:** número da mesa, estado, quantas pessoas, há quanto tempo está aberta e o botão de fechar. Os avisos (pediu a conta, em cobrança, paga, cancelada) ficam logo abaixo.
- **Membros da mesa (à esquerda):** um cartão por pessoa, com **o que ela pediu**, o **subtotal**, a **parte dela na taxa de serviço** e o **total dela**. Em computador, dois cartões por linha; em tablet e celular, um.
- **Total da mesa (à direita):** itens, taxa, total, prêmio, já pago, aguardando maquininha e **falta pagar**; depois os pagamentos e a lista de pedidos (é nela que se cancela um pedido).
- **Rodapé fixo** com as ações: Anotar pedido, Cobrar a conta, Registrar pagamento, Cobrar na maquininha, Voltar a aceitar pedidos, Cancelar comanda.

### A faixa de fidelidade embaixo de cada pessoa

Toda pessoa mostra, embaixo, **uma de duas coisas** (quando a empresa tem o recurso de fidelidade e já existe um programa):

| Situação | O que aparece |
|---|---|
| Tem cartão | "Tem fidelidade", nome e WhatsApp do cartão, **quantos carimbos de quantos**, barra de progresso, e os botões **Aplicar prêmio** (quando a comanda está em cobrança e há carimbos), **Trocar cartão** e **Desligar** |
| Não tem | "Sem fidelidade" e o botão **Ligar fidelidade** |

**Ligar fidelidade** abre uma janela com dois caminhos:

1. **Cartão que já existe:** procura por nome ou WhatsApp e liga.
2. **Criar cartão agora:** nome (já vem preenchido com o nome da pessoa na mesa), WhatsApp com DDD e a caixa "a pessoa concordou em guardar o nome e o WhatsApp". Sem a caixa marcada não cria. Se o número **já tem cartão**, liga o que existe (não cria um segundo nem muda o nome dele). O consentimento fica registrado como `balcao-<versão do termo>`, para você saber depois que veio do balcão e não do celular da pessoa.

---

## Como a "pessoa" é descoberta (e por que não é uma tabela)

Quem senta na mesa não tem cadastro. A pessoa é **derivada**, a cada leitura, de duas coisas que já existiam:

1. o **nome que cada celular informou** ao entrar na mesa (`tab_devices.name`); e
2. o **"para quem"** de cada item (`order_items.dinerName`).

Os nomes são comparados sem acento, sem maiúscula e sem espaço sobrando: "Maria", "maria " e "MÁRIA" são a mesma pessoa. Celular sem nome vira a própria pessoa ("Celular 2"). Itens que o atendente anotou sem dizer para quem ficam em **"Pedidos do atendente"**. Pedidos cancelados não entram. Um celular que só pediu "para" outras pessoas não vira uma pessoa a mais (ela já aparece pelo nome).

**Por que não guardar a pessoa?** Porque duas verdades diferentes (a tabela de pessoas e os itens) um dia divergem. Derivando, a lista nunca fica velha: cancelou um pedido, a pessoa muda sozinha. Só o **cartão** é guardado (`tab_member_cards`), porque ele é uma escolha do atendente que não existe em lugar nenhum.

### A parte de cada um na taxa

A taxa de serviço da comanda é dividida **na proporção do que cada pessoa pediu**, sem perder nem inventar centavo (o resto vai para quem tem a maior fração). **A soma dos totais das pessoas é sempre igual ao total da comanda** (testado, inclusive com a taxa retirada: aí a parte de todos é zero). Isso é uma **conta de apoio** para a mesa se acertar; o que o caixa registra continua sendo o pagamento da comanda inteira.

---

## Fidelidade por pessoa: as regras

- A comanda pode ter **vários cartões**: o "principal" (`tabs.customerId`, o que o cliente liga pelo celular) e **um por pessoa** (`tab_member_cards`). Um mesmo cartão não fica em duas pessoas da mesma comanda (erro 409 `CARD_ALREADY_ON_TAB`, dizendo com quem está); trocar o cartão de uma pessoa pode.
- Quando a comanda é **paga**, **cada cartão ligado ganha um carimbo**, na mesma transação que fechou a conta. Quem não tem cartão não ganha nada. Cartão apagado (LGPD) não ganha.
- Continuam valendo, **por cartão**: no máximo **um carimbo por cliente por dia** e o consumo mínimo (que é da comanda inteira, sem a taxa). O banco agora garante **um carimbo por comanda e por cliente** (antes era um por comanda).
- **O prêmio é de um cartão só.** O atendente escolhe de quem (botão na faixa da pessoa); a comanda continua aceitando **um prêmio**. Quem usou o prêmio **não ganha carimbo nesta comanda**; os outros cartões da mesa ganham normalmente. Desfazer devolve os carimbos ao cartão certo.
- Com prêmio aplicado, não dá mais para ligar, trocar ou desligar cartão (como antes). Comanda paga ou cancelada também não.
- Um **cartão ligado à comanda que não é de nenhuma pessoa da lista** (ligado pelo celular com outro nome, ou antes desta versão) aparece num aviso acima das pessoas, com o botão de desligar e o de aplicar prêmio.
- Quem tem cartão e **some da lista** (todos os pedidos dela foram cancelados) continua aparecendo, para o atendente saber quem vai ganhar o carimbo.

### O celular do cliente (não mudou, de propósito)

Pelo celular, a comanda continua aceitando **um cartão** ("criar meu cartão" / "carimbar no meu cartão"). Se o atendente já ligou o cartão de outra pessoa, o celular de um terceiro recebe `ALREADY_LINKED`, como antes: é a proteção para ninguém usar a comanda para testar números. O dono do cartão ligado pelo atendente **pode** ligar o próprio celular a ele. O cartão que o celular liga agora também vira "o cartão da pessoa dona do celular" na lista, mesmo que o nome no cartão seja diferente do nome na mesa.

---

## O que mudou no banco e na API

| Peça | O que é |
|---|---|
| Migração `20261204000000_cartao_por_pessoa` | cria `tab_member_cards` (chave estrangeira composta com `tabs` e `loyalty_customers`, então um cartão de **outra empresa** não entra nem por fora da API); troca o índice do carimbo de `(tabId)` para `(tabId, customerId)` |
| `GET /tenant/admin/tabs/:id` | ganhou `members` (pessoas, itens, subtotal, taxa, total, `card`) e `looseCard`; `loyalty.reward` ganhou `customerId` |
| `POST /tenant/admin/tabs/:id/loyalty/link` | aceita `memberKey` + (`customerId` **ou** `newCustomer {name, phone, consent:true}`); sem `memberKey` faz o jeito antigo (cartão principal) |
| `DELETE /tenant/admin/tabs/:id/loyalty/link?memberKey=` | desliga o cartão daquela pessoa; sem `memberKey`, o principal |
| `POST /tenant/admin/tabs/:id/loyalty/redeem` | aceita `customerId` (de qual cartão é o prêmio); sem ele, vale o principal |
| Exportação e `infra/migrar.sh` | `tab_member_cards` entra no pacote (`tabMemberCards`) e na migração (por último na lista) |

**Para o servidor que já está rodando:** `npm run db:generate` e `npm run db:deploy` em `apps/api` (aplica a migração nova) e reiniciar API e front.

---

## Barra lateral e leitura das páginas

- **Ícones maiores, em quadradinhos coloridos por grupo**: *No dia a dia* (Cozinha, Comandas, Salão, Caixa), *Minha casa* (Cardápio, Mesas, Estoque, Clientes) e *Gestão* (Relatórios, Avaliações, Ajustes, Equipe, só para o dono). O item aberto fica com o quadradinho cheio. Ícones novos: Comandas (recibo), Caixa (cédula), Estoque (caixas), Clientes (mãos e coração), Relatórios (colunas), Equipe (pessoas), Conta (perfil). O número de pedidos novos ficou vermelho e maior.
- **Celular:** a barra de baixo ganhou o mesmo quadradinho (em pílula) e letras de 12 px; a página "Mais" usa os mesmos ícones.
- **Letras do painel um degrau maiores** (`text-xs` 14 px, `text-sm` 16 px, só dentro do painel; o cardápio do cliente não mudou), títulos de página maiores e a área útil das páginas um pouco mais larga.

---

## Limitações conhecidas (de propósito)

- **A pessoa vem do nome digitado.** Duas pessoas com o mesmo nome viram uma; uma pessoa que digitou o nome de dois jeitos diferentes ("Zé" e "José") vira duas. O atendente enxerga isso na lista e resolve na prática (o item pode ser anotado "para" o nome certo). Não há botão de juntar/separar pessoas.
- **O celular liga um cartão por comanda**, não um por pessoa. Vários cartões na mesma comanda só pelo atendente.
- **A parte de cada um na taxa é proporcional ao que pediu**; não existe "dividir igualmente" nem pagar a parte de cada um separadamente (isso seria um módulo de **divisão de conta**, com pagamento por pessoa, que não foi pedido).
- **O consumo mínimo do programa é da comanda inteira**, não da pessoa: numa mesa que passou do mínimo, quem só tomou água e tem cartão também ganha o carimbo.
- Cartão criado no balcão **não tem crachá** de celular: a pessoa não vê o saldo no celular até criar/recuperar o cartão pelo WhatsApp dela (ou o atendente usar "Liberar celular novo" na ficha do cliente).

---

## Como foi testado

- **Testes de API (`src/comanda-membros.test.ts`) com Postgres de verdade:** rateio da taxa (soma exata, zero, restos), nomes sem acento/maiúscula, agrupamento (por "para quem", por celular, pedido do atendente, cancelados), a soma das pessoas igual à comanda (inclusive com a taxa retirada), ligar cartão existente, **criar no balcão** (validação de nome, WhatsApp e consentimento; número já existente reaproveita), o mesmo cartão em duas pessoas (409), trocar e desligar, **todos os cartões ganham carimbo ao pagar**, limite de um por dia **por cartão**, prêmio de **um cartão** (o outro continua ganhando; quem usou não), desfazer devolve ao cartão certo, regra antiga do cartão principal, celular do cliente, **isolamento entre empresas** (404 nas rotas e chave estrangeira composta no banco), cliente apagado (LGPD) e exportação.
- **Navegador de verdade** (computador 1440×900, tablet 1024×768 e celular 390×844): comanda com 4 pessoas; ligar fidelidade criando o cartão no balcão (erro por falta de consentimento, depois sucesso); cobrar; aplicar prêmio no cartão da pessoa certa; barra lateral e várias páginas, sem rolagem horizontal e **zero erro de console**.
- **Migração entre servidores:** `infra/test/migracao.sh` confere **18 tabelas idênticas** (inclui `tab_member_cards`).
