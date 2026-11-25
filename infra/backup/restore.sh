#!/usr/bin/env bash
# Restaura um backup no banco do docker-compose. DESTRUTIVO: substitui o conteúdo atual do banco.
#   ./infra/backup/restore.sh backups/upvo-20261125-030000.dump
# Teste este procedimento de vez em quando num ambiente de teste: backup que nunca foi restaurado é só esperança.
set -euo pipefail
cd "$(dirname "$0")/../.."
set -a; [ -f .env ] && . ./.env; set +a

FILE="${1:?Uso: ./infra/backup/restore.sh <arquivo.dump>}"
[ -f "$FILE" ] || { echo "Arquivo não encontrado: $FILE"; exit 1; }

echo "Isto vai SUBSTITUIR todos os dados do banco '${POSTGRES_DB:-upvo}' pelo conteúdo de $FILE."
read -r -p "Digite 'restaurar' para continuar: " ok
[ "$ok" = "restaurar" ] || { echo "Cancelado."; exit 1; }

docker compose stop api web
docker compose exec -T db pg_restore -U "${POSTGRES_USER:-upvo}" -d "${POSTGRES_DB:-upvo}" --clean --if-exists --no-owner < "$FILE"
docker compose start api web
echo "[restore] concluído."
echo "[restore] As FOTOS não estão no dump. Para recuperá-las: rclone copy \"\$BACKUP_RCLONE_REMOTE/uploads\" data/uploads  e  chown -R 1000:1000 data/uploads"
