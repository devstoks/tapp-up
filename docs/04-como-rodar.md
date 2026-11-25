# Como rodar

## 0. O que foi testado e o que NÃO foi

| Item | Estado |
|---|---|
| API: 83 testes automáticos (incl. banco PostgreSQL real, log imutável, suspensão, permissões, cobrança, exportação, vários servidores, **login do restaurante, cardápio, fotos, cota, mesas**) | ✔ passam |
| Build compilado da API (`node dist/server.js`) em modo produção, rodando com o papel limitado do banco | ✔ testado |
| Papel `upvo_app` (não consegue alterar/apagar o log nem mudar a estrutura) | ✔ testado contra PostgreSQL real |
| Backup/restauração do banco (`pg_dump` / `pg_restore`) | ✔ testado manualmente (os scripts em si dependem do Docker) |
| Painel no navegador, celular e desktop | ✔ conferido com capturas de tela |
| Lado do restaurante (ativar conta, cardápio, upload de foto, mesas, impressão de QR) e página do cliente, num navegador de verdade (Chrome automatizado, ponta a ponta) | ✔ conferido, sem erros no console |
| **Docker (build das imagens e `docker compose up`)** | ✘ **não testado** — não havia Docker no ambiente onde foi escrito |
| **Nginx** (`infra/nginx/default.conf`) | ✘ **não testado** |
| `prisma migrate deploy` | ✘ não testado (migrations foram escritas à mão e aplicadas por SQL nos testes) |
| HTTPS, Cloudflare, backup com cópia externa | ✘ não testado |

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

Testes (precisam de um usuário do banco que possa criar bancos temporários):

```bash
TEST_DATABASE_URL=postgresql://upvo:upvo_dev_senha@localhost:5432/postgres npm test
```

## 2. Produção (VPS com Docker)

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
Nesta versão o Nginx escuta só na porta 80, então na Cloudflare o único modo que funciona é **"Flexible"** (visitante → Cloudflare em HTTPS; Cloudflare → VPS em HTTP, **sem criptografia**). Os modos "Full" e "Full (strict)" dão erro até o HTTPS da origem ser ligado. Para ligar: gere um *Origin Certificate* no painel da Cloudflare, coloque `cert.pem` e `key.pem` em `infra/nginx/certs/`, monte-os no serviço `web` (e publique a porta 443), acrescente em `default.conf` um bloco `server { listen 443 ssl; … }` com os mesmos `location`, e então mude a Cloudflare para "Full (strict)". Não use "Flexible" por muito tempo: o trecho aberto leva logins e senhas.

## 3. Registrar uma atualização no log

Pelo painel: **Atividade → Registrar uma atualização**. Pelo terminal:

```bash
docker compose exec api node dist/cli/log-update.js --as matt "Corrigi o bug visual da lista de empresas"
docker compose exec api node dist/cli/log-update.js --as fit --company terrasse "Liguei o estoque a pedido do cliente"
```
