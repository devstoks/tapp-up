# 17 · PIN da equipe ("Quem está usando?")

> **Status: implementado** (aprovado em 01/12/2026, com as recomendações D1 a D4 da proposta em `15-proposta-backend-painel.md`).
> Escrito como tutor: cada parte diz o que muda, por quê e em quais arquivos.

## 1. Como usar (o dia a dia)

1. **Uma vez por tablet** (o dono, no próprio tablet): entra com e-mail e senha → **Equipe e PINs** → **"Usar este aparelho com PIN"** → dá um nome ("Balcão", "Cozinha") → *Parear este aparelho*. O tablet ganha um "crachá" (cookie `company_device`, vale 90 dias).
2. **Para cada pessoa:** em *Equipe e PINs*, **Definir PIN** (4 números que o dono escolhe) ou **Gerar um PIN para mim** (aparece **uma vez**, grande, para anotar). A pessoa precisa ter entrado antes com a senha dela (quem ainda está com a senha temporária não aparece no tablet).
3. **No tablet:** quando ninguém está logado, aparece **Quem está usando?** → toque no nome → teclado numérico grande → entra. O botão **Trocar** (rodapé do menu) volta para essa tela, sem pedir e-mail.
4. **Perdeu o tablet?** *Equipe e PINs → Aparelhos com PIN → Revogar*: o tablet para de aceitar PIN e **quem estava logado por ele sai na hora**.
5. **Esqueceu o PIN / ficou bloqueado?** O dono toca em **Trocar PIN** (isso também libera o bloqueio). A pessoa sempre pode entrar com e-mail e senha em qualquer aparelho.

## 2. Regras (as decisões aprovadas)

| | Regra |
|---|---|
| **D1 · Dono com PIN** | Pode. A sessão por PIN é **"de balcão"**: vê e faz tudo do dia a dia, mas **equipe/PINs/aparelhos, Mercado Pago (salvar, remover, testar), exportar relatórios e trocar a senha pedem e-mail e senha** (`403 PASSWORD_LOGIN_REQUIRED`). Na tela aparece o aviso **"Isso pede a senha"** com o atalho "Entrar com e-mail e senha". |
| **D2 · Erros** | **5 erros seguidos** bloqueiam aquela pessoa por **15 min** (o bloqueio mora **no banco**: reiniciar a API não libera; o PIN certo **não** destrava durante o bloqueio). Teto extra de **20 erros em 15 min por aparelho**. |
| **D3 · Duração** | Sessão por PIN: **12 h**. E **15 min sem tocar na tela** (clique, toque, tecla, rolagem) volta para "Quem está usando?" com o aviso *"O tablet foi bloqueado por falta de uso"*. É só no front: o tablet consulta o servidor a cada minuto, então "inatividade" medida no servidor não funcionaria. |
| **D4 · PIN fraco** | Recusa `0000`/`1111`… e sequências (`1234`, `4321`, `6789`…). O "Gerar" nunca sorteia um desses. |

## 3. Segurança (o que protege o quê)

- **PIN nunca em texto.** O banco guarda `bcrypt(custo 12)` de `HMAC-SHA256(PIN, PIN_PEPPER)`. 4 números são só 10 mil combinações; sem a pimenta (`PIN_PEPPER`, fora do banco) quem vazasse o banco quebraria todos em segundos; com ela, o banco sozinho não basta. `pinHash` nunca sai em resposta nenhuma.
- **Sem crachá, nenhum nome vaza.** `GET /tenant/auth/pin/people` devolve `{ paired:false, people:[] }` sem crachá válido; `POST /pin/login` responde `403 DEVICE_NOT_PAIRED`. O crachá é um JWT assinado, ligado à empresa, e conferido contra a tabela `company_devices` (não revogado).
- **Tentativas contadas ANTES de conferir** (um `UPDATE … RETURNING` atômico): com várias tentativas ao mesmo tempo, só 5 chegam a ser conferidas por rodada.
- **Corta na hora.** A sessão por PIN é o mesmo `company_token`, com marcas `amr:'pin'`, `did` (aparelho) e `ps` (data do PIN). A cada requisição o usuário é relido: **trocar/remover o PIN, revogar o aparelho ou desativar a pessoa** derruba as sessões abertas.
- **Quem fez, fica registrado.** As ações guardam o id de quem digitou o PIN ("Mesa aberta por Ana" fica certo mesmo com um tablet só). Eventos de segurança vão para o log (`company.device_paired`, `company.device_revoked`, `company.pin_set`, `company.pin_removed`, `company.pin_locked`), nunca com o PIN.
- **Mensagens de erro iguais** para "pessoa não existe" e "PIN errado" (não dá para descobrir quem existe).

## 4. O que mudou (arquivos)

**Banco:** `prisma/schema.prisma` + migração **`20261205000000_pin_da_equipe`** (colunas `pinHash`, `pinSetAt`, `pinFailCount`, `pinLockedUntil` em `company_users`; tabela `company_devices`).
**API:** `lib/pin.ts` (novo: hash, regras do PIN, crachá), `lib/companyAuth.ts` (sessão por PIN, `requirePasswordLogin`), `routes/tenantAuth.ts` (`GET /pin/people`, `POST /pin/login`), `routes/tenantAdmin.ts` (`PUT/DELETE /team/:id/pin`, DTO com `hasPin`/`pinLocked`), `routes/tenantDevices.ts` (novo: `GET/POST/DELETE /devices`), `routes/tenantPayments.ts` e `routes/tenantReports.ts` (pedem senha), `env.ts` (`PIN_PEPPER`), `app.ts`.
**Front (`apps/web/src`):** `tenant/admin/PinLogin.tsx` (novo: Quem está usando? + teclado), `Access.tsx` (o cartão "Entrar com PIN da equipe" deixou de ser "Em breve"), `Devices.tsx` (novo), `Team.tsx` (agora **Equipe e PINs**), `auth.tsx` (sessão de balcão, trava por inatividade, aviso "pede a senha"), `Account.tsx`, `AdminApp.tsx`, `lib/api.ts`, `tenant/types.ts`.
**Infra:** `.env.example`, `apps/api/.env.example`, `docker-compose.yml`, `instalar.sh` (gera a `PIN_PEPPER`; em instalação antiga cria a que faltava), `infra/migrar.sh` (+ `infra/test/migracao.sh`).

## 5. Rodar e atualizar

Na API: `npm run db:generate` e `npm run db:deploy` (aplica `20261205000000_pin_da_equipe`) e reinicie. **Produção exige `PIN_PEPPER`** no `.env` (gere com `openssl rand -hex 32`; o `instalar.sh` já faz). Em desenvolvimento pode ficar em branco (usa um derivado do `JWT_SECRET`).

> **Guarde uma cópia da `PIN_PEPPER` fora da VPS**, junto com a `SECRETS_KEY`. Se for perdida, os PINs deixam de valer (o dono define de novo; ninguém perde dado).

**Mudança de servidor (`infra/migrar.sh`):** os PINs só atravessam se a `PIN_PEPPER` dos dois servidores for a **mesma** (o pacote leva a "impressão" da pimenta). Com outra, o importador avisa e **zera os PINs** da empresa importada (as pessoas ficam; o dono define de novo). Os **aparelhos pareados não migram**: cada tablet é pareado de novo no servidor novo.

## 6. Testes

- **API:** `src/pin.test.ts`, **21 testes** (HTTP real + Postgres real): PIN certo/errado; 5º erro bloqueia e o PIN certo não destrava; bloqueio expira pelo relógio do banco; tentativas em paralelo capadas em 5; teto por aparelho (429); sem crachá/crachá de outra empresa; revogar derruba sessão aberta; desativar/trocar/remover PIN derruba sessão; PIN fraco; "Gerar" devolve o PIN uma vez; PIN nunca em texto no banco (e o hash depende da pimenta); ações de alto risco por PIN → 403 (equipe, aparelhos, Mercado Pago, exportação, troca de senha); pareamento/limite de 20; log de auditoria sem PIN. Suíte inteira: **586 testes, 0 falhas** (eram 565).
- **Migração:** `infra/test/migracao.sh` confere que o hash do PIN atravessa com a mesma pimenta e é zerado com outra.
- **Navegador** (1180×820, 1440×900, 390×844; sem rolagem horizontal, sem erro no console, teclas e cartões ≥ 44 px): parear tablet; definir/gerar/recusar PIN; Quem está usando? (só quem tem PIN); PIN errado; entrar; sessão de balcão (Equipe e PINs/Conta/exportar pedem a senha, atalho direto para e-mail e senha); bloqueio por 5 erros (volta para a lista, pessoa marcada, continua bloqueada após recarregar); 15 min de inatividade; aparelho revogado derruba a sessão aberta.

## 7. O que ficou de fora (de propósito)

- **Tablet de cozinha sem toque por 15 min** volta para "Quem está usando?" (1 toque + PIN). É a regra aprovada (D3); se atrapalhar a cozinha (que olha mais do que toca), dá para criar um tempo maior por aparelho depois.
- **Dono sem opção de "só PIN"**: o dono sempre pode entrar com a senha; PIN é um atalho do balcão, não substitui a senha.
- **Trocar o próprio PIN** (a própria pessoa) não existe: só o dono define/troca (evita PIN fraco combinado entre colegas e simplifica a recuperação).
- **"Aberto agora"** no menu e **geolocalização** continuam não feitos.
