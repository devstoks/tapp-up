#!/usr/bin/env bash
# Atualiza a CÓPIA DO SEU MAC (pasta upvo-plataforma, a do "npm run dev") com um pacote .tgz e prepara o banco local.
# O atualizar-vps.sh só mexe na VPS; sem este, o seu Mac continua rodando o código antigo.
#
# ONDE RODAR: no terminal do MAC, dentro da pasta onde estão o pacote e a pasta upvo-plataforma
#             (ex.: /Users/mac/Documents/Trabalho/Freela/MeetCoffe).
# USO:        bash atualizar-local.sh upvo-v23.tgz
# ANTES:      o Postgres local precisa estar ligado (Docker Desktop aberto; na pasta upvo-plataforma: npm run dev:db).
#
# O que ele faz: guarda um backup da pasta (sem node_modules) → copia o pacote por cima, SEM tocar nos seus .env → instala as
# dependências → aplica as migrations no banco local → gera o Prisma Client. Nada é apagado.
set -euo pipefail
PACOTE="${1:-}"
[ -f "$PACOTE" ] || { echo "Pacote não encontrado: $PACOTE (rode na pasta onde ele está)"; exit 1; }
[ -d upvo-plataforma ] || { echo "Não achei a pasta upvo-plataforma aqui. Rode na pasta MeetCoffe."; exit 1; }
NOME="$(basename "$PACOTE" .tgz)"
TMP="$(mktemp -d)"
echo "1/5 Backup da pasta atual: _backup_local_antes_${NOME}.tgz"
tar -czf "_backup_local_antes_${NOME}.tgz" --exclude='node_modules' --exclude='_backup*' --exclude='_entrega*' upvo-plataforma
echo "2/5 Copiando o pacote (os seus .env ficam como estão)..."
tar -xzf "$PACOTE" -C "$TMP"
rsync -a --exclude='.git' --exclude='node_modules' --include='.env.example' --exclude='.env' --exclude='.env.*' "$TMP/upvo-plataforma/" upvo-plataforma/
rm -rf "$TMP"
echo "3/5 Instalando dependências..."
(cd upvo-plataforma && npm run install:all)
echo "4/5 Aplicando as migrations no banco local..."
(cd upvo-plataforma && npm run db:deploy)
echo "5/5 Gerando o Prisma Client..."
(cd upvo-plataforma && npm run db:generate)
echo "Pronto. Agora: cd upvo-plataforma && npm run dev:api (num terminal) e npm run dev:web (em outro)."
