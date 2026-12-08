# Como rodar

## 0. O que foi testado e o que NÃO foi

| Item | Estado |
|---|---|
| API: 309 testes automáticos (incl. banco PostgreSQL real, log imutável, suspensão, permissões, cobrança, exportação, vários servidores, login do restaurante, cardápio, fotos, cota, mesas, **pedidos, opções, cozinha, comandas, pagamentos, segredos do Mercado Pago, recursos extras**) | ✔ passam |
| Build compilado da API (`node dist/server.js`) em modo produção, rodando com o papel limitado do banco | ✔ testado |
| Papel `upvo_app` (não consegue alterar/apagar o log nem mudar a estrutura) | ✔ testado contra PostgreSQL real |
| Painel no navegador, celular e desktop | ✔ conferido com capturas de tela |
| Lado do restaurante (ativar conta, cardápio, upload de foto, mesas, impressão de QR) e página do cliente, num navegador de verdade (Chrome automatizado, ponta a ponta) | ✔ conferido, sem erros no console |
| Painel do restaurante (Cozinha, Comandas, Salão, Ajustes, opções) e cardápio do cliente, ao vivo, celular e desktop, incluindo queda e volta da API e sessão vencida | ✔ conferido no Chrome automatizado, sem erros no console |
| **Mercado Pago real** (Point, webhook, assinatura) | ✘ **não testado** — só contra um Mercado Pago de mentira; roteiro em `07-dia-3-pedidos.md` (seção 12) |
| **Docker (build das imagens e `docker compose up`)** | ✘ **não testado** — o ambiente onde foi escrito não baixa imagens do Docker |
| **Nginx** (`infra/nginx/default.conf`), **incluindo o bloco do tempo real (SSE)** | ✔ testado com um Nginx de verdade, fora do Docker (só o `resolver` do Docker ficou de fora); detalhes em `09-dia-4-subir-na-vps.md` |
| Backup → restauração do banco (mesmos comandos dos scripts), API com o papel `upvo_app`, **migração entre servidores** (`infra/migrar.sh`) | ✔ testado contra PostgreSQL real (`09-dia-4-subir-na-vps.md`) |
| `prisma migrate deploy` | ✘ não testado (migrations foram escritas à mão e aplicadas por SQL nos testes) |
| HTTPS, Cloudflare, backup com cópia externa | ✘ não testado |

**Atualizando para a nova versão (marca da empresa, primeiros passos e passeio — migration `20261208000000`):** na API rode `npm run db:generate` e `npm run db:deploy` e **reinicie a API**; no front rode `npm run build`. Quem já existe não vê o assistente nem o passeio (a migration marca como "já visto"). Veja `18-nova-versao-upvo-e-primeiros-passos.md`.

**Atualizando para o PIN da equipe (migration `20261205000000`):** na API rode `npm run db:generate` e `npm run db:deploy` e reinicie. Em produção defina `PIN_PEPPER` no `.env` (`openssl rand -hex 32`; o `instalar.sh` cria se faltar) e **guarde uma cópia fora do servidor**. Veja `17-pin-da-equipe.md`.

**Atualizando uma instalação que já existe (Dia 3 — pedidos, migrations `20261127000000` e `20261128000000`):** na API rode `npm run db:generate` e `npm run db:deploy` e reinicie; no front rode `npm install`. Gere e defina `SECRETS_KEY` (`openssl rand -hex 32`) no `.env` e **guarde uma cópia fora do servidor**: é a chave que protege o token do Mercado Pago de cada restaurante; sem ela o sistema roda, mas não deixa conectar o Mercado Pago, e se for perdida cada restaurante precisa conectar de novo. Copie o `infra/nginx/default.conf` novo (bloco do tempo real). No painel da UPVO, ligue os recursos extras da empresa (Sino do garçom, Wi-Fi na tela, Avaliações, Painel do funcionário).

**Atualizando uma instalação que já existe (Dia 2 — cardápio, migration `20261126000000`):** na API rode `npm run db:generate` e `npm run db:deploy` e reinicie; no front rode `npm install` (entram `qrcode` e as fontes). Se quiser as fotos em outra pasta, defina `UPLOAD_DIR` no `.env` da API (padrão `./uploads`). Na VPS com Docker, antes do `up`: `mkdir -p data/uploads && chown 1000:1000 data/uploads`.

**Atualizando uma instalação que já existe (migration 4 — servidores):** rode `npm run db:generate` e `npm run db:deploy` e reinicie a API. A migration cria o servidor "principal" e coloca todas as empresas atuais nele.

Na primeira execução no seu computador, rode os passos abaixo; se algo do Docker reclamar, é ajuste pequeno.
Aviso sobre o Prisma: se rodar `prisma migrate dev` no seu computador, ele pode mostrar "drift" por causa das migrations feitas à mão. Para aplicar o que existe, use `prisma migrate deploy` (`npm run db:deploy`).

## 1. Desenvolvimento (no seu computador)

Precisa de Node 22 e Docker.

```bash
npm run install:all                      # instala api e web
npm run dev:db                           # PostgreSQL em container (localhost:5432)

cd apps/api
cp .env.example .env                     # já vem pronto para o banco do docker-compose.dev.yml
npm run db:generate
npm run db:deploy                        # cria as tabelas
npm run user:create -- --handle matt --name "Matheus" --email mattcb.rj@gmail.com --role OWNER
#   → mostra uma senha temporária UMA vez; no primeiro acesso ele pede para trocar
npm run dev                              # API em :3333

# em outro terminal
cd apps/web && npm run dev               # front em :5173
```

Abra **http://painel.localhost:5173** (o navegador resolve `*.localhost` sozinho). Cadastre uma empresa, por exemplo `terrasse`, e abra **http://terrasse.localhost:5173** para ver o lado dela. Para criar o `fit`: entre como dono → **Equipe → Nova conta**.

**Entrando como restaurante:** na página da empresa (painel) clique em **Gerar link de acesso**, abra o link (`http://terrasse.localhost:5173/admin/ativar#…`) e crie a conta do dono. Depois é só entrar em `http://terrasse.localhost:5173/admin`. O cardápio que o cliente vê está em `http://terrasse.localhost:5173` e, pelo QR de uma mesa, em `/m/<código>`.

### Testar sem digitar nada: empresa de demonstração

Empresa nova nasce **vazia** (sem categorias, produtos nem mesas), então o cardápio dela aparece vazio. Para não montar tudo à mão toda vez, existe um comando que cria uma empresa pronta, com cardápio, opções, mesas e Wi-Fi:

```bash
# 1) o banco e a API precisam estar rodando (terminais separados)
cd apps/api && npm run dev
cd apps/web && npm run dev            # o Vite mostra o endereço (normalmente http://localhost:5173)

# 2) uma vez só, se ainda não tiver conta na UPVO
cd apps/api && npm run user:create -- --handle matt --name "Matheus" --email voce@exemplo.com --role OWNER
#    entre uma vez em http://painel.localhost:5173 e troque a senha temporária

# 3) cria a empresa de demonstração (pede a senha da sua conta da UPVO)
cd apps/api && npm run seed:demo -- --handle matt
```

Ele imprime os endereços e as senhas: painel do dono, painel de um atendente e o link de cada mesa (`/m/<código>`, o que o QR abriria). Para ver a **tela inicial** com banner e logo, envie as duas imagens em `/admin/ajustes` → **Marca da loja** (o seed não envia imagens; sem elas a tela usa o nome da loja). Ele usa as mesmas rotas do painel, então também serve de teste: se algo estiver quebrado, mostra qual passo falhou. Rodar de novo com a mesma empresa avisa que ela já existe; use `--slug cafe-demo2` para criar outra. Só funciona em desenvolvimento (`BASE_DOMAIN=localhost`).

### Testar no celular (mesma Wi-Fi ou túnel)

O celular **não resolve `*.localhost`** (isso só funciona no computador). Para abrir o cardápio nele, o Vite precisa dizer qual empresa é, e o celular abre o **IP do computador**:

1. Suba a API como sempre (`apps/api`: `npm run dev`). **Reinicie a API** se ela já estava rodando (a v13 mudou um detalhe de `/api/public/surface`). A v13b (Entrada como tela 1) **tem migração**: em `apps/api` rode `npm run db:generate` e `npm run db:deploy` antes de reiniciar (ela aplica também a `cartao_por_pessoa` da v12, se ainda estiver pendente). Não precisa de `npm install`.
2. Em `apps/web`, informe a empresa e suba o front:
   ```bash
   DEV_TENANT=cafe-demo npm run dev        # troque cafe-demo pelo código da sua empresa
   ```
   O Vite imprime algo como `Network: http://192.168.0.23:5173/`.
3. No celular, **na mesma rede Wi-Fi do computador**, abra `http://192.168.0.23:5173/m/<código da mesa>` (o código é o do QR da mesa, em Mesas, ou o que o `seed:demo` imprime).
4. Se o celular não abrir: Mac → Ajustes → Rede → Firewall; confira a mesma rede (sem "isolamento de clientes" no roteador).

Com **Tailscale Funnel** ou túnel Cloudflare (endereço `*.ts.net` / `*.trycloudflare.com`, já liberados no Vite): aponte o túnel para `localhost:5173`, deixe `DEV_TENANT` ligado e abra `https://<seu-endereço>/m/<código da mesa>`.

`DEV_TENANT` só vale em desenvolvimento: a API ignora o cabeçalho `x-tenant-slug` em produção, onde a empresa vem sempre do endereço (`empresa.dominio`).

### "Este site não pode ser acessado" (ou "não foi possível conectar")

Confira nesta ordem:

1. **O front está rodando?** Em `apps/web`, `npm run dev` precisa estar ativo. Se a porta 5173 estiver ocupada, o Vite sobe em **outra** (5174…) e o link com `:5173` não abre. Use a porta que ele mostrar e rode o seed com `--web-port 5174`.
2. **A API está rodando?** Em `apps/api`, `npm run dev` (porta 3333). Sem ela a página abre, mas mostra erro ao carregar dados.
3. **O endereço tem o subdomínio certo?** O cardápio é `http://<slug>.localhost:5173`, o painel da UPVO é `http://painel.localhost:5173` e uma mesa é `/m/<código>`. Para abrir só `localhost:5173` não há empresa.
4. **O navegador resolve `*.localhost`?** Chrome e Firefox resolvem sozinhos. O Safari pode não resolver; use Chrome/Firefox, ou acrescente esta linha ao `/etc/hosts` (`sudo nano /etc/hosts`): `127.0.0.1 painel.localhost cafe-demo.localhost`.
5. **A empresa existe e está ativa?** Aparece em `http://painel.localhost:5173`. Empresa **suspensa** tira o cardápio do ar de propósito.

Testes (precisam de um usuário do banco que possa criar bancos temporários):

```bash
TEST_DATABASE_URL=postgresql://upvo:upvo_dev_senha@localhost:5432/postgres npm test
```

## 2. Produção (VPS com Docker)

**Atalho:** `./instalar.sh` faz os passos 1 a 3 sozinho (instala o Docker, gera o `.env` com senhas aleatórias, cria a pasta de fotos e sobe tudo). O passo a passo completo está em `09-dia-4-subir-na-vps.md`. Os passos abaixo são o jeito manual.

1. Contrate a VPS (Ubuntu 24.04), instale Docker e Docker Compose, copie este projeto para `/opt/upvo`.
2. `cp .env.example .env` e preencha com valores gerados (`openssl rand -hex 32` para cada segredo). **Use só letras e números nas senhas do banco.** Crie a pasta das fotos: `mkdir -p data/uploads && chown 1000:1000 data/uploads` (o container roda como usuário 1000; sem isso o upload de fotos falha com "permissão negada").
3. `docker compose up -d --build` — sobe o banco, aplica as migrations, sobe a API e o Nginx.
4. Crie a primeira conta (mostra a senha temporária uma vez só):
   `docker compose exec api node dist/cli/create-user.js --handle matt --name "Matheus" --email voce@exemplo.com --role OWNER`
5. DNS (Cloudflare): `painel` e `*` apontando para o IP da VPS, proxy ligado. Teste `https://painel.seudominio.com.br`.
6. Agende o backup (`crontab -e`): `0 3 * * * cd /opt/upvo && ./infra/backup/backup.sh >> backups/backup.log 2>&1` e configure `BACKUP_RCLONE_REMOTE` (cópia fora da VPS). O script copia o banco **e a pasta de fotos** (`data/uploads`). **Faça uma restauração de teste** antes de confiar (o `restore.sh` restaura o banco; as fotos voltam com `rclone copy`, comando que ele imprime ao terminar).
7. Para atualizar: `git pull && docker compose up -d --build` (as migrations rodam sozinhas antes da API).

**Importante:** a senha `UPVO_APP_PASSWORD` é usada **só na primeira vez que o banco é criado** (o script `infra/db/10-papel-da-api.sh` roda uma única vez). Para mudar depois, troque no PostgreSQL com `ALTER ROLE upvo_app PASSWORD '...'` e no `.env`.

### HTTPS até a VPS (dia 4)
O Nginx escuta na **80** (entrada interna e checagem de saúde) e na **443** (HTTPS), com a parte comum em `infra/nginx/upvo-app.inc`. A 443 usa `certs/origin.pem` e `certs/origin.key` (pasta `certs/` ao lado do `docker-compose.yml`, montada só para leitura). O `instalar.sh` cria um certificado **provisório** se a pasta estiver vazia, só para o Nginx subir; ele nunca apaga o seu.
Para ligar de verdade: na Cloudflare, **SSL/TLS → Origin Server → Create Certificate** (RSA, hostnames `up-vo.com` e `*.up-vo.com`, 15 anos); cole o certificado em `certs/origin.pem` e a chave privada em `certs/origin.key`; `docker compose restart web`; e mude **SSL/TLS → Overview** para **Full (strict)**. Em **Edge Certificates**, ligue **Always Use HTTPS**. A chave privada fica só na VPS (e numa cópia sua): a Cloudflare não a mostra de novo. Nunca use "Flexible": o trecho aberto leva logins e senhas, e o cookie de sessão só é aceito em HTTPS.

## 3. Registrar uma atualização no log

Pelo painel: **Atividade → Registrar uma atualização**. Pelo terminal:

```bash
docker compose exec api node dist/cli/log-update.js --as matt "Corrigi o bug visual da lista de empresas"
docker compose exec api node dist/cli/log-update.js --as fit --company terrasse "Liguei o estoque a pedido do cliente"
```
