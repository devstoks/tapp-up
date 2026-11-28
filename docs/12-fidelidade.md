# Fidelidade por carimbos

Recurso **opcional** (chave `loyalty`, "Clube de fidelidade", R$ 229,90/mês no catálogo): a empresa só enxerga e usa se você ligar no painel da UPVO. Depois de ligar, o **dono** configura o programa em **Clientes → Programa** e o cartão passa a aparecer no celular dos clientes.

| Tela | Quem usa | Endereço |
|---|---|---|
| **Clientes** (programa, números do mês, lista, ficha do cliente) | dono e atendente (configurar o programa, ajustar carimbos e apagar dados são só do dono) | `/admin/clientes` |
| **Fidelidade** dentro da comanda (ligar cartão, aplicar prêmio, desfazer) | dono e atendente | `/admin/comandas` (modal da mesa) |
| **Cartão de carimbos** na tela inicial da mesa, e na tela de "Obrigado" | cliente | página da mesa (QR) |

Banco: migrations `20261202000000_fidelidade_metodo_premio` e `20261202000100_fidelidade`. **Depois de baixar, rode `npm run db:generate` e `npm run db:deploy` na pasta `apps/api` e reinicie a API.** Não precisa de `npm install`.

---

## O modelo que você escolheu

**Carimbos: a cada N comandas pagas, o cliente ganha um prêmio.** Exemplo da demonstração: 3 carimbos = "Café grátis" (R$ 10,00 de desconto). O dono define, em **Clientes → Programa**:

| Campo | Regra |
|---|---|
| Ligado / desligado | desligado, o cartão some do celular do cliente e ninguém ganha carimbo (o que já foi acumulado fica guardado) |
| Carimbos para o prêmio | de 2 a 50 |
| Nome do prêmio | até 60 letras ("Café grátis"); é o texto que aparece no cartão |
| Valor do desconto | em reais; é o abatimento que entra na comanda ao trocar |
| Consumo mínimo | 0 = qualquer comanda vale; senão, o consumo da comanda (**sem** a taxa de serviço) precisa chegar nesse valor |

O prêmio é **um desconto em dinheiro** (não "um produto"). Assim cabe em qualquer cardápio e a conta continua fechando em centavos.

---

## As três peças

1. **Cliente** é quem criou um cartão: nome + WhatsApp, com o **consentimento registrado** (qual texto aceitou e quando).
2. **Livro de lançamentos** (`loyalty_ledger`) guarda tudo que mexeu nos carimbos. **O saldo não é um número guardado: é a soma do livro** (mesma ideia do estoque e do caixa). Por isso o saldo nunca discorda do histórico.
3. **Prêmio = pagamento do tipo `REWARD`** na comanda. O total, o "falta pagar" e a regra D3 (comanda paga = pagamentos aprovados cobrem o total) continuam exatamente como eram.

| Tipo no livro | Sinal | Quando acontece |
|---|---|---|
| `STAMP` carimbo | +1 | a comanda ligada ao cartão ficou **paga** |
| `REDEEM` resgate | −N | o atendente aplicou o prêmio na comanda |
| `REVERSAL` estorno | +N | o atendente desfez o prêmio (antes de a comanda ser paga) |
| `ADJUST` ajuste | ± | correção do dono (**exige motivo**; nunca deixa o saldo negativo) |

O banco recusa `UPDATE`, `DELETE` e `TRUNCATE` no livro (mesmo para um erro nosso) e confere o sinal e as ligações de cada tipo (carimbo sempre ligado a uma comanda; resgate e estorno sempre ligados a um pagamento prêmio; ajuste sempre com motivo).

---

## Como o carimbo entra

1. O cliente, na mesa, cria o cartão (**Criar meu cartão**: nome, WhatsApp com DDD, caixa de consentimento). A **comanda** daquela mesa fica ligada ao cartão.
2. Quando a comanda é **paga**, o carimbo entra sozinho, na mesma transação que fechou a conta.
3. A tela de "Obrigado" mostra o cartão já com o carimbo novo.

Regras (todas testadas):

- **Um carimbo por comanda e por cliente** (o banco tem índice único; desde a v12 a comanda pode ter vários cartões, um por pessoa da mesa: ver `13-comanda-por-pessoas.md`) e **no máximo um por cliente por dia** (dia no fuso de São Paulo). Abrir três comandas no mesmo dia não rende três carimbos.
- **Quem usou o prêmio não ganha carimbo naquela comanda.** Senão o prêmio se pagaria sozinho. (Com um cartão só, a comanda inteira fica sem carimbo, como sempre foi; com vários cartões, só o cartão que usou o prêmio.)
- **Consumo mínimo:** comanda abaixo do mínimo (sem a taxa) não vale carimbo.
- **Pagou antes de cadastrar?** Se o cliente cria o cartão na tela de "Obrigado" (a comanda já está paga), o carimbo entra na hora.
- **Nunca atrapalha o pagamento.** O carimbo roda dentro de um `SAVEPOINT`: se gravá-lo falhar por qualquer motivo, só o carimbo é desfeito, a comanda **fecha do mesmo jeito**, o erro vai para o log do servidor e o dono corrige com um ajuste.
- **Cancelar** a comanda não gera carimbo (só comanda paga conta).

### Cliente que volta

O celular que criou o cartão guarda um "crachá" aleatório (cookie `mc_cust`; no banco fica **só o hash**). Na próxima visita a Home mostra o cartão e o botão **"Carimbar esta comanda no meu cartão"**: um toque, sem digitar o WhatsApp de novo (rota `/loyalty/use`).

---

## Como o prêmio é trocado

Só o **atendente** troca, e só com a comanda **em cobrança** (assim alguém sempre confere quem está na mesa):

1. Abre a comanda → **Cobrar a conta** → no bloco **Fidelidade**, **Aplicar prêmio** (aparece quando o cliente tem carimbos suficientes).
2. O sistema, **numa transação só**, cria o pagamento `REWARD` e lança o resgate (−N) no livro.
3. O desconto é o valor do programa, **limitado ao que ainda falta pagar**. Se cobre tudo, a comanda fecha na hora.
4. **Um prêmio por comanda** (índice único no banco). Repetir o toque (rede lenta, duas telas) **não** desconta em dobro: a tentativa tem uma chave de idempotência.
5. **Desfazer prêmio** enquanto a comanda ainda não foi paga: cancela o pagamento e devolve os carimbos (estorno +N). Depois de paga, não desfaz.

Na conta, o prêmio aparece como "Prêmio da fidelidade − R$ 10,00". Para desfazer, **não** se usa o cancelar pagamento comum: a API recusa (`USE_LOYALTY_UNDO`) para os carimbos nunca ficarem sem volta.

### O prêmio não é dinheiro que entrou

| Onde | O que acontece |
|---|---|
| **Caixa** (turno, contagem cega) | ignora `REWARD`: desconto não entra na gaveta |
| **Relatórios** | `REWARD` sai de "formas de pagamento" e de "recebido"; aparece à parte como **prêmios (quantidade e valor)** |
| **Faturamento** | não muda: a comanda vale o que valia; o desconto é dado, não recebido |

---

## Privacidade (LGPD) e identidade

**Não verificamos o WhatsApp** (não há envio de código). Por isso o sistema **nunca mostra o saldo a quem apenas digita um número**: o saldo só aparece no aparelho que criou o cartão. Consequências:

- **Digitar o número de outra pessoa não revela nada.** Só liga a comanda ao cartão dela (quem ganha o carimbo é o dono do número) e o celular de quem digitou não vê o cartão.
- **A comanda aceita um cartão só.** Ligada a outro número, responde 409 `ALREADY_LINKED` (checado **antes** de criar qualquer cliente), para ninguém usar a comanda de teste para descobrir quais números têm cartão.
- **Trocou de celular, limpou o navegador?** O atendente confere a pessoa e toca em **Liberar celular novo** na ficha do cliente. Por **30 minutos**, quem refizer o cartão com aquele WhatsApp recebe acesso e o crachá antigo deixa de valer.
- **Consentimento registrado:** data/hora e **versão do texto** aceito (`v1-2026-12`). Mudou o texto na tela? Mude `CONSENT_VERSION` em `lib/loyalty.ts`: cada cliente fica com a versão que aceitou.
- **Apagar meus dados:** o próprio cliente apaga, no cartão (botão **Apagar meus dados**); o dono também, na ficha. Nome vira "Cliente removido", telefone e crachá somem. **Os carimbos continuam no livro**, sem ligação com ninguém identificável (o histórico de caixa não pode ser reescrito).
- **Exportação da empresa** leva programa, clientes e livro, **sem** o hash do crachá nem a janela de liberação, e o cliente apagado sai sem telefone.
- Proteção contra inundação: criar/ligar cartão tem limite de 200 tentativas por IP a cada 10 minutos (o Wi-Fi da casa é um IP só).

---

## Quem faz o quê

| Ação | Dono | Atendente | Cliente |
|---|---|---|---|
| Criar/ligar o cartão pelo celular | | | sim |
| Ver programa, clientes, fichas | sim | sim | só o próprio cartão |
| Ligar/desligar cartão numa comanda ou numa pessoa da mesa (inclusive criar o cartão no balcão) | sim | sim | só ligar (e só em comanda sem cartão) |
| Aplicar e desfazer prêmio | sim | sim | não |
| Liberar celular novo | sim | sim | não |
| Configurar o programa | sim | não | não |
| Ajustar carimbos (com motivo) | sim | não | não |
| Apagar dados de um cliente | sim | não | só os próprios |

---

## Empresa sem o recurso, ou programa desligado

- Chave `loyalty` desligada: o pedido e o pagamento seguem normalmente, **nada** é gravado no livro e as rotas `/loyalty/*` respondem 404 `FEATURE_OFF`. Ligar **não** carimba comandas que já estavam em andamento sem cartão.
- Chave ligada mas programa desligado (ou ainda não criado): o cartão não aparece para o cliente e não entram carimbos. Os saldos e o histórico continuam na ficha.

---

## Limitações conhecidas (de propósito)

- **Sem verificação do WhatsApp.** Um estranho pode ligar a própria comanda ao número de outra pessoa (quem ganha o carimbo é o dono do número, então não há ganho nem vazamento de saldo). Dá para **inferir se um número tem cartão** na casa (resposta 201 de cartão novo × 200 de cartão existente), ao custo de **um pedido real por tentativa**. Se isso incomodar um cliente grande, o próximo passo é o código por WhatsApp.
- **O cartão só aparece no aparelho que o criou** (ou depois de "Liberar celular novo").
- **Um carimbo por dia** por cliente, e **quem usou o prêmio não carimba naquela comanda.**
- **Sem níveis, indicação, carteira digital, aniversário nem mensagens de WhatsApp.**
- **Não é por filial** (entra junto com o módulo Filiais).
- O prêmio é sempre **desconto em reais**, não um produto específico.
- A lista de clientes mostra de 50 em 50 (até 100); acima disso, a busca por nome ou WhatsApp.

---

## Como foi testado

- **64 testes de API** (`src/fidelidade.test.ts`; a suíte inteira da API está em **467**, todos passando), com Postgres de verdade: telefone (formatos aceitos e recusados), programa, cadastro e consentimento, regras do carimbo (um por comanda, um por dia com **virada de meia-noite em São Paulo**, mínimo, comanda do prêmio, cancelada, sem cartão), resgate e desfazer, **corrida** (resgates simultâneos, desfazer repetido, carimbo duplicado), Caixa e Relatórios ignorando `REWARD`, funcionário × dono, **isolamento entre empresas**, regras do banco (sinais, ligações, imutabilidade do livro), recurso desligado, exportação e invariante final (saldo = soma do livro).
- **Teste de trava (`lockCompany`) determinístico** para cada rota que cria cartão, liga comanda ou muda saldo (inclusive "usar meu cartão" e "apagar meus dados" pelo celular): o teste segura a trava, dispara a rota e confirma que ela **espera**.
- **Teste de mutação:** quebrei o código de **12 formas** (tirando regras de dentro das funções e a trava de uma rota) e **os testes acusaram as 12**. Um teste que nunca fica vermelho não prova nada.
- **Falha de carimbo não derruba o pagamento:** um `CHECK … NOT VALID` sabotado fez o carimbo falhar e a comanda fechou do mesmo jeito.
- **Navegador de verdade** (computador 1280×900 e celular 390×844): dono cria o programa; cliente cria o cartão (máscara do telefone, validação, consentimento); a comanda mostra a Fidelidade; paga → carimbo → cartão na tela de "Obrigado"; segunda visita com cartão reconhecido, "carimbar" com um toque, prêmio aplicado, desfeito e aplicado de novo; comanda do prêmio não ganha carimbo; ficha com histórico, ajuste recusado, liberar celular; linha de prêmios no relatório; cliente se apaga. **Zero erro de console.**
- **Migração entre servidores:** `infra/test/migracao.sh` agora confere **18 tabelas idênticas** na ida e volta (inclui o cartão por pessoa, programa, cliente com aspas e vírgula no nome, livro com observação de duas linhas e o pagamento prêmio ligado à comanda).

Exportação: `loyaltyProgram`, `loyaltyCustomers`, `loyaltyLedger` e `tabMemberCards` entram no pacote (`lib/exportPackage.ts`) e no `infra/migrar.sh` (lista `TENANT`; `loyalty_programs` e `loyalty_customers` antes de `tabs`, e `loyalty_ledger` e `tab_member_cards` por último, por causa das chaves estrangeiras). **O saldo não é exportado** porque não existe guardado: reconstrói-se somando o livro.
