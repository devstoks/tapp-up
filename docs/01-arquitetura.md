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

## Vários servidores

Cada empresa tem um **servidor** (`companies.serverId`). Hoje todas moram no principal; no futuro uma empresa pode morar em outra VPS e continuar sendo gerenciada pelo mesmo painel. Detalhes e regras para novos módulos em `05-varios-servidores.md`.

## Contas da UPVO e permissões

Contas ficam em `platform_users`. Login com usuário (`@matt`) ou e-mail + senha; a sessão é um cookie `httpOnly`, `SameSite=Lax`, de 8 horas; a cada pedido o usuário é relido do banco, então **desativar uma conta derruba o acesso na hora**.

Permissões (`apps/api/src/shared/catalog.ts`):

| Permissão | Permite |
|---|---|
| `companies.read` / `.write` / `.status` | ver / criar e editar / ativar-suspender-cancelar empresas |
| `companies.access` | gerar o link de primeiro acesso do dono do restaurante (e de recuperação de senha) |
| `companies.export` | exportar todos os dados de uma empresa (só o Dono tem por padrão) |
| `features.write` | ligar e desligar recursos |
| `servers.manage` | cadastrar servidores (VPS), trocar a chave, desativar e mover empresas entre servidores (`05-varios-servidores.md`) |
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

## Exportar uma empresa

Na página da empresa (aba Resumo) há o botão **Exportar dados**. Ele baixa um arquivo `upvo-<empresa>-AAAAMMDD.json` com tudo que a plataforma guarda dela: cadastro, recursos ligados (e preços combinados), cobranças, o histórico do log e, desde o Dia 2, **equipe do restaurante (sem senhas), categorias, produtos, mesas e a lista das fotos**. Exige a permissão `companies.export`, e cada exportação vira uma frase no log ("@matt exportou os dados da empresa X").

- **Respeita as outras permissões:** as cobranças só entram se quem exporta também tem `billing.read`, e o histórico só se tem `audit.read`. O arquivo avisa o que ficou de fora em `omittedForPermission`.
- **Formato versionado:** `format` e `formatVersion` dizem ao futuro importador como ler o arquivo.
- **`tenantData`:** os dados que moram no servidor da empresa. Se ela vive em um servidor secundário, `tenantData.included` vem `false` (o principal não tem esses dados; o pacote da empresa precisa ser gerado lá, ver `05-varios-servidores.md`).
- **`pendingModules`:** lista os módulos que ainda não existem (pedidos, filiais, vídeos). Quando cada um for criado, ele ganha uma seção no pacote e sai dessa lista.
- **Regra de ouro para o desenvolvimento:** toda tabela nova com `companyId` precisa entrar em `apps/api/src/lib/exportPackage.ts`. Senão a exportação fica incompleta sem avisar.
- **Confidencial:** o arquivo tem contato e cobrança do cliente. Não mande por e-mail ou chat sem cuidado.
- **O que ainda não existe:** o **importador** (ler o arquivo e recriar a empresa em outra instalação) e a cópia dos **arquivos** das fotos (o pacote leva só a lista; a pasta `data/uploads` é copiada pelos scripts do Dia 4 ou pelo backup). Mover a plataforma inteira de VPS continua sendo backup e restauração.

## Lado do restaurante (login, cardápio, fotos)

Contas do restaurante são separadas das do painel (outra tabela, outro cookie `company_token`, JWT com `aud: "company"` e o id da empresa dentro, conferido com o endereço a cada pedido). O primeiro acesso do dono é um **link de uso único** gerado no painel; só o hash do código fica no banco. As fotos ficam em `<UPLOAD_DIR>/<id da empresa>/` no disco do servidor da empresa, com validação pelos primeiros bytes do arquivo, nome aleatório, limite de 3 por produto e **cota de 5 GB aplicada dentro da transação, com bloqueio por empresa**. O servidor principal sabe o espaço das empresas de outros servidores pelo sinal de vida delas. Tudo explicado, com os porquês, em `06-dia-2-cardapio.md`.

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
| `waiter_bell` | Sino do garçom | incluso | pronto |
| `wifi` | Wi-Fi na tela | incluso | pronto |
| `reviews` | Avaliações | incluso | pronto |
| `staff_panel` | Painel do funcionário | incluso | pronto |
| `loyalty` | Clube de fidelidade | R$ 229,90 | pronto (`12-fidelidade.md`) |
| `delivery` | Delivery próprio | R$ 169,90 | em construção |
| `ai` | Pacote IA | R$ 100,00 | em construção |
| `stock` | Estoque | **a definir** | pronto (`11-estoque.md`) |
| `branches` | Filiais | **a definir** | em construção |

"Em construção" = ligar só **registra a contratação** (e o painel pede confirmação). Quando o recurso ficar pronto, troca-se `ready: false` para `true` no catálogo.
Preços de estoque e filiais não foram definidos por você ainda: ficam fora da mensalidade até lá (o estoque já funciona; falta só o preço).

## Banco de dados

PostgreSQL 16, um banco só. Tabelas atuais:

| Tabela | Para quê |
|---|---|
| `platform_users` | contas da UPVO |
| `companies` | empresas (endereço, situação, mesas, contrato, preço base, vencimento, cota de mídia de 5 GB) |
| `company_features` | quais recursos cada empresa tem ligados (+ preço combinado) |
| `charges` | cobranças |
| `audit_logs` | registro de atividades |
| `company_users` | contas do restaurante (dono e equipe), com `companyId` |
| `categories`, `products` | cardápio (preço em centavos, tempo de preparo e porção "de–a") |
| `stored_files` | cada foto: arquivo, bytes e posição (a soma dos bytes é o espaço usado na cota) |
| `cafe_tables` | mesas com códigos aleatórios de QR e NFC |

As tabelas de empresa levam **todas `companyId`**. A regra de ouro: toda consulta de dados de empresa filtra por `companyId` vindo do endereço. Nelas, o `companyId` **não é chave estrangeira** para `companies` (a empresa pode viver em outro servidor), e a integridade entre irmãs é garantida por chaves estrangeiras **compostas** `(id, companyId)`; detalhes e motivo em `06-dia-2-cardapio.md`.

Migrations ficam em `apps/api/prisma/migrations` e foram escritas à mão neste ambiente (veja `04-como-rodar.md`).

## Segurança, em uma lista

CSRF: o `Origin` do navegador precisa bater com o endereço acessado (+ cookie `SameSite=Lax`) · cabeçalhos do Helmet · senhas com bcrypt · segredos só por variável de ambiente · banco sem porta aberta para fora · API como usuário limitado do banco · limite de tentativas de login · nenhuma senha em log.
