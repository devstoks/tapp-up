# Arquitetura

## Visão geral

```
Internet ──► Cloudflare (DNS + HTTPS) ──► VPS
                                          └─ Nginx :80 ──┬─ arquivos do front (React)
                                                         └─ /api ──► API (Node/Express)
                                                                       └─► PostgreSQL (único banco)
```

Um único Nginx recebe **todos** os endereços (`painel.…` e `qualquercoisa.…`). Ele não sabe quem é quem: repassa o endereço original para a API, e a API decide.

## Como a API descobre quem está chamando

`apps/api/src/shared/catalog.ts` → `resolveHost(host)`:

| Endereço | Resultado |
|---|---|
| `painel.seudominio.com.br` | **painel** da UPVO |
| `terrasse.seudominio.com.br` | **empresa** `terrasse` |
| qualquer outro | desconhecido (404) |

Regras importantes:

- A empresa vem **sempre do endereço**, nunca de um dado enviado pelo front. Quem tentar mandar "sou a empresa X" no corpo do pedido é ignorado.
- `/api/platform/*` (as rotas do painel) **só respondem no endereço do painel**. No endereço de uma empresa devolvem 404, como se não existissem.
- Em desenvolvimento, `x-tenant-slug` simula uma empresa; em produção esse cabeçalho é ignorado.
- Nomes reservados não podem virar empresa (`painel`, `api`, `www`, `admin`…).

### Empresa suspensa ou cancelada
A API guarda a empresa em cache por **15 s** para não consultar o banco a cada pedido. Quando você suspende, o cache dessa empresa é descartado na hora; o próximo pedido já recebe `403 TENANT_SUSPENDED`. Se o banco cair por alguns segundos, o cache antigo continua atendendo (as empresas não caem junto).

### Recursos (flags)
`requireFeature('delivery')` na rota do recurso: se a empresa não tem o recurso ligado, responde 404 `FEATURE_OFF`. Ligar/desligar é imediato (mesmo cache de 15 s, invalidado na mudança).
Regra para a próxima etapa: **webhooks de pagamento nunca passam por `requireActiveTenant`**: uma empresa suspensa ainda precisa receber a confirmação de um pagamento que já aconteceu.

## Contas da UPVO e permissões

Contas ficam em `platform_users`. Login com usuário (`@matt`) ou e-mail + senha; a sessão é um cookie `httpOnly`, `SameSite=Lax`, de 8 horas; a cada pedido o usuário é relido do banco, então **desativar uma conta derruba o acesso na hora**.

Permissões (`apps/api/src/shared/catalog.ts`):

| Permissão | Permite |
|---|---|
| `companies.read` / `.write` / `.status` | ver / criar e editar / ativar-suspender-cancelar empresas |
| `features.write` | ligar e desligar recursos |
| `billing.read` / `.write` | ver cobranças / gerar, dar baixa, mexer em preços |
| `audit.read` / `.write` | ver o log / registrar atualizações |
| `team.manage` | criar contas e mexer em acessos |

Os **papéis** (Dono, Gerente, Desenvolvedor, Suporte, Financeiro) são só modelos que preenchem a lista de permissões; o que vale é a lista da conta, que você pode ajustar caixinha por caixinha. O **Dono** sempre tem tudo.

Salvaguardas: ninguém altera o próprio acesso; nunca fica sem pelo menos um Dono ativo; primeiro acesso exige trocar a senha (a temporária aparece uma vez só); login limitado a 5 erros por 15 min por usuário+IP.

## O registro de atividades (auditoria)

- Tabela `audit_logs`. Cada mudança grava uma **frase em português** com `@usuario` e o contexto ("@fit ligou o recurso Estoque na empresa Terrasse Café").
- A frase é gravada **na mesma transação** da mudança: ou grava as duas coisas, ou nenhuma.
- Duas espécies: `ACTION` (o sistema registrou sozinho) e `NOTE` (uma pessoa registrou, ex.: "subi um update corrigindo bug visual"). Notas pelo painel (aba Atividade) ou pelo terminal: `npm run log:update -- --as matt "texto"`.
- **Somente inserção:** gatilhos do PostgreSQL bloqueiam `UPDATE`, `DELETE` e `TRUNCATE`. Há um limite honesto: quem é **dono** da tabela consegue remover o gatilho. Por isso, em produção a API conecta com o papel limitado **`upvo_app`** (criado por `infra/db/10-papel-da-api.sh`), que não é dono, só lê e acrescenta no log, e não altera estrutura. Só as migrations (usuário dono) têm esse poder. Esse mecanismo foi testado aqui contra um PostgreSQL real.
- A tabela não tem chave estrangeira de propósito: apagar uma empresa no futuro não apaga o histórico dela.

## Cobrança

- Mensalidade = **pacote base** (padrão R$ 79,90, ajustável por empresa) + recursos ligados (preço combinado com a empresa, se houver; senão o de tabela). Recurso sem preço definido fica **fora do total e aparece marcado** "sem preço", para não cobrar errado em silêncio.
- Cada cobrança guarda as linhas e o valor **no momento em que foi gerada**: mudar recursos depois não altera cobranças já geradas.
- Única por (empresa, tipo, mês): gerar a mesma mensalidade duas vezes dá erro.
- Vencimento limitado ao dia 28 (evita meses curtos). "Em atraso" é calculado pelo calendário de São Paulo.
- Implantação sugerida pela tabela: 0–20 mesas R$ 690 · 21–50 R$ 990 · 51+ R$ 1.390; contrato de 12 meses = metade.
- Hoje a baixa é manual (você marca como paga). Cobrança automática (Pix/cartão) é etapa futura e deve usar webhook.

## Catálogo de recursos (flags)

| Chave | Nome | Preço/mês | Estado |
|---|---|---|---|
| `waiter_bell` | Sino do garçom | incluso | em construção |
| `wifi` | Wi-Fi na tela | incluso | em construção |
| `reviews` | Avaliações | incluso | em construção |
| `staff_panel` | Painel do funcionário | incluso | em construção |
| `loyalty` | Clube de fidelidade | R$ 229,90 | em construção |
| `delivery` | Delivery próprio | R$ 169,90 | em construção |
| `ai` | Pacote IA | R$ 100,00 | em construção |
| `stock` | Estoque | **a definir** | em construção |
| `branches` | Filiais | **a definir** | em construção |

"Em construção" = ligar só **registra a contratação** (e o painel pede confirmação). Quando o recurso ficar pronto, troca-se `ready: false` para `true` no catálogo.
Preços de estoque e filiais não foram definidos por você ainda: ficam fora da mensalidade até lá.

## Banco de dados

PostgreSQL 16, um banco só. Tabelas atuais:

| Tabela | Para quê |
|---|---|
| `platform_users` | contas da UPVO |
| `companies` | empresas (endereço, situação, mesas, contrato, preço base, vencimento, cota de mídia de 5 GB) |
| `company_features` | quais recursos cada empresa tem ligados (+ preço combinado) |
| `charges` | cobranças |
| `audit_logs` | registro de atividades |

Quando o cardápio da V1 entrar, as tabelas dele entram neste mesmo banco **todas com `companyId`**. A regra de ouro: toda consulta de dados de empresa filtra por `companyId` vindo do endereço.

Migrations ficam em `apps/api/prisma/migrations` e foram escritas à mão neste ambiente (veja `04-como-rodar.md`).

## Segurança, em uma lista

CSRF: o `Origin` do navegador precisa bater com o endereço acessado (+ cookie `SameSite=Lax`) · cabeçalhos do Helmet · senhas com bcrypt · segredos só por variável de ambiente · banco sem porta aberta para fora · API como usuário limitado do banco · limite de tentativas de login · nenhuma senha em log.
