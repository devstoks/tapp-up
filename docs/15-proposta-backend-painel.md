# 15 · Proposta de backend para o painel novo (PIN da equipe, "Pronto", Visão do dia)

> **Status: o PIN da equipe foi APROVADO e IMPLEMENTADO (01/12/2026, com D1 a D4 como recomendado): veja `17-pin-da-equipe.md`.** Esta página fica como o registro do desenho e das decisões.
> Escrito como tutor: cada parte diz o que muda, por quê e quais arquivos mexe.

## 0. Resumo em 4 linhas

| Item | Precisa de API/banco? | O que eu proponho |
|---|---|---|
| Estado **"Pronto"** na Cozinha | **Não.** Já existe (`READY`, `readyAt`, transição, evento `order.*`). | Nada a fazer. A Cozinha nova já usa. A baixa de estoque continua em RECEIVED → PREPARING. |
| **Visão do dia** (home do dono) | **Não para a v1.** Todos os números já saem de rotas que existem. | **Já construída no front** (`/admin/hoje`; ver `16-painel-claro-premium.md`), juntando as rotas atuais (tabela na seção 3). Uma rota agregadora só se ficar lento. |
| **PIN da equipe** ("Quem está usando?") | **Sim**: 1 migração (coluna no usuário + tabela de aparelhos) e ~6 rotas. | Seção 1. É a única parte que realmente pede aprovação. |
| **"Aberto agora"** no menu | Sim, um campo. | **Não fazer agora.** Hoje o menu mostra "Ao vivo" (a conexão da tela). Opções na seção 4. |

---

## 1. PIN da equipe

### 1.1 Como vai funcionar (do ponto de vista de quem usa)

1. **Uma vez por tablet**, o dono entra com e-mail e senha, vai em *Equipe e PINs* e toca **"Usar este aparelho com PIN"**. O tablet recebe um "crachá de aparelho" (cookie) que vale por 90 dias.
2. A partir daí, quando ninguém está logado, esse tablet mostra **"Quem está usando?"**: cartões com as pessoas ativas que têm PIN. Tocou no nome → digita 4 números → entra.
3. No menu, **"Trocar"** sai da sessão e volta para "Quem está usando?" (sem pedir e-mail de novo).
4. Um tablet **sem** o crachá não mostra nenhum nome: só o formulário de e-mail e senha de hoje. Ninguém de fora consegue nem ver quem trabalha na casa.

### 1.2 Decisões que dependem de você

| # | Decisão | Minha recomendação |
|---|---|---|
| D1 | **O Dono pode entrar com PIN?** O PDF mostra "Matheus · Dono" na tela de PIN. | **Sim, mas a sessão por PIN é "de balcão"**: o dono vê tudo que vê hoje, porém ações de alto risco (criar/trocar PIN, Equipe, conectar Mercado Pago, exportar relatórios, trocar senha) pedem **entrar com a senha**. 4 números protegem o balcão, não o dinheiro da casa. *Alternativa mais simples: PIN só para equipe; o dono sempre entra com senha.* |
| D2 | Quantos erros bloqueiam? | **5 erros seguidos** bloqueiam aquela pessoa por **15 min** (o dono libera trocando o PIN). Mais um teto de 20 erros/15 min por aparelho. |
| D3 | Duração da sessão por PIN | **12 h** (um turno) e **bloqueio por inatividade de 15 min** só nas sessões por PIN (a tela volta para "Quem está usando?"; o tablet do balcão não fica aberto no nome de quem saiu). |
| D4 | PIN proibido | Rejeitar `0000`, `1111`... e sequências (`1234`, `4321`). |

### 1.3 Como o PIN é guardado (nunca em texto)

- Coluna nova `company_users.pinHash` (nula = sem PIN).
- **Hash com bcrypt** (o mesmo que já protege as senhas, `lib/passwords.ts`) sobre `HMAC-SHA256(PIN, segredo do servidor)`. O segredo (`PIN_PEPPER`, variável de ambiente, fora do banco) existe porque 4 dígitos são só 10 mil combinações: sem ele, quem vazasse o banco quebraria todos os PINs em segundos. **Com** ele, o banco sozinho não basta.
- Colunas de controle: `pinFailCount`, `pinLockedUntil`, `pinSetAt`. O bloqueio fica **no banco** (não em memória como o limitador de senha de hoje): reiniciar a API não zera, e o tablet é um aparelho físico fácil de tentar de novo.
- O PIN não é único entre pessoas (primeiro se escolhe o nome, depois o PIN), então dois atendentes podem ter o mesmo e nada vaza por "esse PIN já existe".

### 1.4 Banco (1 migração, aditiva: não apaga nem muda nada existente)

```
company_users      + pinHash text null, pinSetAt timestamptz null,
                     pinFailCount int default 0, pinLockedUntil timestamptz null
company_devices    (nova) id uuid, companyId, name, createdByUserId,
                     createdAt, lastUsedAt, revokedAt null
```

### 1.5 Rotas novas

| Rota | Quem | O que faz |
|---|---|---|
| `POST /tenant/admin/devices` `{name}` | dono, **por senha** | Pareia este tablet: grava o aparelho e responde com o cookie `company_device` (httpOnly, 90 dias, assinado, só vale nesta empresa). |
| `GET /tenant/admin/devices` · `DELETE /…/:id` | dono | Lista e **revoga** aparelhos (um tablet perdido deixa de funcionar na hora). |
| `PUT /tenant/admin/team/:id/pin` `{pin}` · `DELETE …/pin` | dono, **por senha** | Cria/troca/remove o PIN de uma pessoa (também limpa o bloqueio). Opção "Gerar" mostra o PIN uma única vez. |
| `GET /tenant/auth/pin/people` | só com `company_device` | `[{id, name, role}]` das pessoas ativas com PIN. Nada sensível. |
| `POST /tenant/auth/pin/login` `{userId, pin}` | só com `company_device` | Confere o PIN (hash + bloqueio) e emite o `company_token` normal. |
| `POST /tenant/auth/logout` | já existe | "Trocar" usa esta mesma rota; o crachá do aparelho continua. |

### 1.6 Como convive com o que já existe

- **`company_token` não muda.** O login por PIN só *emite o mesmo cookie* (com uma marca extra `amr: 'pin'` dentro do token). `requireCompanyUser`, OWNER/STAFF, SSE, tudo continua igual. O usuário é relido do banco a cada requisição: **desativou a pessoa ou revogou o aparelho, cortou na hora**.
- **Registro de "quem fez".** As ações do restaurante já guardam o id de quem fez (`openedByUserId` ao abrir mesa, quem fechou o caixa etc.). Com PIN, esse id é o da **pessoa que digitou o PIN**, então "Mesa aberta por Ana" fica certo mesmo com um tablet só para todos: é um ganho, não um risco.
- **Log com `@usuario`** (`AuditLog`, `at(actor)`) é o da UP-VO no painel da plataforma e **não muda**. Eventos de segurança do PIN (aparelho pareado/revogado, PIN bloqueado, PIN trocado) entram nele com `companyId`, para você ver tentativas estranhas numa casa. *(Se com "@usuario" você quis dizer outro registro, me diga.)*
- Login por e-mail e senha, "Esqueci a senha" (novo link), ativação do dono: **intactos**.

### 1.7 Arquivos que seriam mexidos

API: `prisma/schema.prisma` + 1 migração; `lib/companyAuth.ts` (ler o crachá e a marca `amr`, exigir senha nas ações de alto risco); `lib/passwords.ts` (hash do PIN com pepper); `routes/tenantAuth.ts` (as 2 rotas `/pin/*`); `routes/tenantAdmin.ts` + novo `routes/tenantDevices.ts`; `env.ts` (`PIN_PEPPER`, obrigatório em produção); testes em `src/*.test.ts`.
Front: tela "Quem está usando?" (a do PDF), `Team.tsx` → "Equipe e PINs", rodapé do menu (já tem o botão "Trocar"), bloqueio por inatividade.

### 1.8 Testes que eu escreveria junto

PIN certo/errado; 5º erro bloqueia 15 min e o PIN certo **não** destrava durante o bloqueio; sem crachá não lista ninguém; crachá de outra empresa é recusado; revogar aparelho derruba o PIN na hora; desativar pessoa derruba a sessão; PIN nunca aparece em resposta nem no banco em texto; sessão por PIN não passa nas ações de alto risco; staff não cria PIN.

### 1.9 Ordem e tamanho

(1) migração + rotas + testes → (2) tela "Quem está usando?" → (3) "Equipe e PINs" → (4) cartão "Entrar com PIN da equipe" deixa de ser "Em breve". Cada passo com a suíte inteira passando e entrega separada.

---

## 2. "Pronto" na Cozinha

Já existe: `OrderStatus` tem `READY`, o pedido guarda `readyAt`, a rota `POST /tenant/admin/orders/:id/status` aceita RECEIVED → PREPARING → READY → DELIVERED (e voltar um passo), e os eventos `order.*` já chegam ao vivo. A baixa de estoque continua acontecendo **só** em RECEIVED → PREPARING, como pedido. **Nenhuma mudança.**

## 3. Visão do dia só com o que já existe

Só o dono vê (as rotas de relatório já são `requireOwner`). Fuso de São Paulo; atualiza ao vivo pelo mesmo SSE (`order.*`, `tab.*`, `payment.*`, `call.*`, `stock.updated`).

| O que aparece | De onde vem (rota atual) |
|---|---|
| Faturamento hoje · "N comandas pagas" | `GET /tenant/admin/reports/summary` (hoje→hoje): `revenue.totalCents`, `paidTabs` |
| Ticket médio · "por pessoa" | mesma resposta: `avgPerTabCents`, `avgPerPersonCents` |
| Mesas ocupadas "5 de 16" | `GET /tenant/admin/salon` |
| Na cozinha · "o mais antigo há X min" | `GET /tenant/admin/orders` (RECEIVED + PREPARING, mais antigo) |
| Vendas por hora · pico | mesma resposta do relatório: `byHour` |
| Mais pedido · % por forma de pagamento | `topProducts[0]` · `byMethod` |
| **Precisa de você**: mesa pediu a conta / chamou | `/salon` (BILL_REQUESTED, `call`) → leva ao Salão naquela mesa |
| **Precisa de você**: insumo a repor | `GET /tenant/admin/stock/items` (`summary.attention`, `soon`) → Estoque |
| **Precisa de você**: avaliação de 1–2 estrelas | `GET /tenant/admin/reviews` (últimas 24 h, nota ≤ 2) → Avaliações |
| **Precisa de você**: caixa sem fechar | `GET /tenant/admin/cash/current` (pagamentos desde o último fechamento) → Caixa |

São ~6 chamadas na abertura e uma recarga leve por evento. **Rota agregadora** `GET /tenant/admin/today` (uma chamada só) fica como otimização **futura**, só se medirmos lentidão; não a proponho agora.

## 4. "Aberto agora"

O sistema não sabe o horário da casa. Hoje o menu mostra **"Ao vivo"** (se a tela está recebendo em tempo real), que é verdade sempre. Para mostrar "Aberto agora" de verdade há duas saídas, **nenhuma recomendada agora**:
- um **interruptor "Casa aberta"** do dono (1 campo em ajustes + 1 evento ao vivo); simples, mas alguém precisa lembrar de ligar/desligar;
- **horário por dia da semana** (mais campos e tela de ajustes); melhor, porém maior.

## 5. O que fica como está

Login por e-mail/senha, ativação por link, permissões OWNER/STAFF, `company_token`, SSE, comanda por pessoas, pagamentos, estoque, caixa e fidelidade. O cardápio do cliente (v13 noturno) não é tocado por nada aqui.

## 6. Como aprovar

**Aprovado** (D1–D4 como recomendado) e implementado: o cartão "Entrar com PIN da equipe" já funciona em tablet pareado. Detalhes, arquivos e testes em `17-pin-da-equipe.md`.
