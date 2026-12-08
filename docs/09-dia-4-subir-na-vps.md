# Dia 4 — subir na VPS, backup e migração entre servidores

Este documento tem três partes: **(A)** o que foi testado de verdade e o que ainda não, **(B)** o passo a passo para você subir a plataforma numa VPS, **(C)** como mover empresas entre servidores.

## A. O que foi testado e o que não foi

O ambiente onde isto foi escrito **não consegue baixar imagens do Docker** (o Docker Hub é bloqueado), então `docker compose up` **não rodou aqui**. Tudo o que dava para provar sem Docker foi provado, com as mesmas peças que a VPS usa:

| Item | Como foi testado | Estado |
|---|---|---|
| **Nginx** (`infra/nginx/default.conf`) | Nginx 1.24 de verdade, com o arquivo do projeto (só troquei o endereço da API para `127.0.0.1`) | ✔ página e rotas do app, repasse do `Host` original, cache de 1 ano nos arquivos com hash, cabeçalhos de segurança, limite de upload (5,5 MB passa e a API recusa; 7 MB o Nginx corta com 413) |
| **Tempo real (SSE) pelo Nginx** | Painel conectado pelo Nginx, mesa aberta por outra requisição | ✔ o aviso chegou **17 ms** depois do evento (sem ficar preso no buffer) e o "ainda estou aqui" apareceu aos 25 s |
| **Papel limitado `upvo_app`** | Banco criado pelo script real `infra/db/10-papel-da-api.sh`; API e cadastro (seed) rodando com esse papel; fluxo completo no navegador (pedido, sino, encerrar, pagar, avaliar, logo, banner, fotos) | ✔ nenhum "permission denied"; o papel continua sem poder apagar/alterar o log nem criar tabelas |
| **Backup e restauração do banco** | `pg_dump` no formato do `backup.sh` → `pg_restore --clean --if-exists --no-owner` (como o `restore.sh`) num banco novo | ✔ todas as tabelas iguais (empresas, pedidos, itens, pagamentos, avaliações, arquivos, log); o sistema seguiu funcionando em cima do banco restaurado, inclusive pedidos novos |
| **Fotos ausentes após restaurar só o banco** | Pasta de fotos removida | ✔ o cardápio abre normal; só as imagens dão 404 |
| **`migrar.sh` e `instalar.sh`** | Exportar → importar num banco novo, comparando cada tabela (hash do conteúdo); recusas; modo secundário; `instalar.sh` com um `docker` de mentira | ✔ ver a seção C. Teste repetível: `infra/test/migracao.sh` |
| **Build das imagens Docker e `docker compose up`** | — | ✘ **não testado** (dependências e arquivos conferidos por leitura: `package-lock` em dia nos dois projetos) |
| **O `resolver 127.0.0.11` do Nginx** (DNS interno do Docker) | — | ✘ só existe dentro do Docker; é a única linha do `default.conf` que o meu teste não exercitou |
| `rclone` (cópia do backup para fora da VPS) | — | ✘ não testado |
| `prisma migrate deploy` | — | ✘ não testado aqui (as migrations foram aplicadas por SQL, na mesma ordem) |
| HTTPS, Cloudflare, DNS | — | ✘ não testado |
| Mercado Pago real | — | ✘ ver `07-dia-3-pedidos.md`, seção 12 |

Por isso, **o primeiro `docker compose up` pode pedir um ajuste pequeno**. Se algo falhar, cole a mensagem de erro e a correção costuma ser de uma linha.

## B. Subir numa VPS nova (passo a passo)

**O que é só seu:** contratar a VPS e apontar o DNS. O resto é um comando.

1. **VPS:** Ubuntu 24.04, de preferência 4 GB de RAM ou mais (o build do Docker usa memória). Anote o IP.
2. **Projeto na VPS:** copie a pasta do projeto para `/opt/upvo` (`git clone` ou `scp`).
3. **Instalar e subir** (como root ou com `sudo`, dentro de `/opt/upvo`):
   ```bash
   ./instalar.sh
   ```
   Ele instala o Docker se faltar, pergunta se o servidor é **principal** ou **secundário** e o domínio, gera as senhas (`.env` com permissão 600), cria a pasta de fotos com a permissão certa, sobe tudo e espera a API ficar saudável. Pode rodar de novo sem medo: o `.env` nunca é sobrescrito.
4. **Cópia do `.env` fora da VPS.** Principalmente a `SECRETS_KEY` (sem ela, cada restaurante precisa reconectar o Mercado Pago) e a `PIN_PEPPER` (sem ela, os PINs da equipe deixam de valer e o dono define de novo).
5. **DNS (Cloudflare):** registros `painel` e `*` (curinga) apontando para o IP da VPS, com o proxy ligado.
6. **Primeira conta do painel** (só no servidor principal novo; as contas do painel não vão em pacote de migração):
   ```bash
   docker compose exec api node dist/cli/create-user.js --handle matt --name "Matheus" --email voce@exemplo.com --role OWNER
   ```
7. **HTTPS até a VPS.** O Nginx já escuta na 443 com o certificado de `certs/` (o instalador cria um provisório). Gere o **Certificado de Origem** na Cloudflare, coloque em `certs/origin.pem` e `certs/origin.key`, reinicie o `web` e use o modo **Full (strict)**. Passo a passo em `04-como-rodar.md` → "HTTPS até a VPS". Sem HTTPS o login não funciona: o cookie de sessão é `Secure`.
8. **Backup:** agende `./infra/backup/backup.sh` no cron e defina `BACKUP_RCLONE_REMOTE` no `.env` (cópia **fora** da VPS; sem isso, se a VPS for perdida o backup vai junto). **Faça uma restauração de teste** num servidor de teste antes de confiar.
9. **Conferência final** (5 minutos): entre no painel; crie uma empresa de teste; gere o link do dono; no `/admin` da empresa suba uma foto e crie uma mesa; abra `/m/<código>` num celular; faça um pedido e veja ele chegar **ao vivo** na Cozinha (se o aviso só chegar depois de segundos, o SSE está sendo segurado por algum proxy no caminho: me avise).

## C. Mover empresas entre servidores

Duas ferramentas, para dois casos:

| Quero… | Use |
|---|---|
| Mover **a instalação inteira** (painel, contas da UPVO, todas as empresas) | `backup.sh` no antigo → `restore.sh` no novo + `rclone copy` das fotos |
| Mover **uma, algumas ou todas as empresas** (por exemplo, para um servidor secundário) | `migrar.sh` + `instalar.sh` |

### Exportar (no servidor de origem, na raiz do projeto)
```bash
./infra/migrar.sh exportar
```
Pergunta: **1) uma empresa, 2) várias, 3) todas**, e gera **um arquivo só** (`migracao-AAAAMMDD-HHMMSS.tar.gz`). Sem perguntas: `--empresas cafe,bar` ou `--todas`, e `--saida arquivo.tar.gz`.

Vai no arquivo: cadastro, recursos, cobranças, log, equipe **com a senha (em hash)**, cardápio, fotos e marca, mesas, comandas, pedidos, pagamentos, avaliações, fechamentos de caixa, estoque (insumos, fichas técnicas e o livro de lançamentos) e a conta do Mercado Pago (**só se a `SECRETS_KEY` dos dois servidores for a mesma**; senão o importador avisa e o restaurante reconecta em Ajustes). Os **PINs da equipe** também só atravessam com a **mesma `PIN_PEPPER`** (senão o importador zera os PINs e o dono define de novo); os **aparelhos pareados não migram** (cada tablet é pareado de novo). **A filial vai sempre junto com a empresa** (hoje a filial é parte da empresa).

O arquivo é **confidencial** (contatos e senhas em hash): não envie por canal aberto e apague depois.

### Importar (no servidor de destino)
Servidor novo: `./instalar.sh migracao-....tar.gz` (instala, sobe e importa). Servidor que já existe: `./infra/migrar.sh importar migracao-....tar.gz`.

O que o importador garante:
- **Tudo ou nada:** é uma transação só; se qualquer coisa falhar, nada entra.
- **Confere o arquivo** (somas de verificação) antes de tocar no banco: arquivo corrompido ou alterado é recusado.
- **Recusa empresa que já existe** (mesmo id, mesmo apelido ou qualquer dado dela) em vez de misturar.
- Copia a pasta de fotos de cada empresa.

### Para um servidor secundário
No secundário (`NODE_ROLE=node`) só entram os **dados do restaurante** (o cadastro mora no principal). Depois de importar: no painel principal, **Empresas → "Mover empresa"** para o servidor novo, e aponte o DNS da empresa para o IP dele. Quando o pacote vem de um secundário (sem cadastro), o destino **principal** só o aceita se a empresa já estiver cadastrada no painel.

### Limites conhecidos
- Pedidos em andamento no momento da exportação: pare o atendimento da empresa (ou escolha um horário morto) antes de exportar; o pacote é uma foto do banco naquele instante.
- Depois de importar num servidor principal a empresa aponta para o servidor **principal** daquela instalação; para mandá-la a um secundário use "Mover empresa".
- O `migrar.sh` precisa rodar como um usuário que consiga usar o `docker compose` (root ou no grupo `docker`).
- "Destacar uma filial como empresa nova" continua sendo uma operação futura, separada.
