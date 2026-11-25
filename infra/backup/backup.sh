#!/usr/bin/env bash
# Backup do banco (pg_dump formato "custom", comprimido). Rode na raiz do projeto, na VPS:
#   ./infra/backup/backup.sh
# Guarda em ./backups e apaga os mais antigos que BACKUP_KEEP_DAYS (padrão 14).
# Cópia FORA da VPS (obrigatória para valer como backup): defina BACKUP_RCLONE_REMOTE, ex.: "r2:upvo-backups" (precisa do rclone configurado).
# Agende com cron, ex. todo dia às 3h:   0 3 * * *  cd /opt/upvo && ./infra/backup/backup.sh >> backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/../.."
set -a; [ -f .env ] && . ./.env; set +a

KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
mkdir -p backups
FILE="backups/upvo-$(date +%Y%m%d-%H%M%S).dump"

docker compose exec -T db pg_dump -U "${POSTGRES_USER:-upvo}" -d "${POSTGRES_DB:-upvo}" --format=custom --compress=6 > "$FILE.tmp"
mv "$FILE.tmp" "$FILE"
# Confere que o arquivo é legível (um dump quebrado não serve de nada):
docker compose exec -T db pg_restore --list < "$FILE" > /dev/null
echo "[backup] ok: $FILE ($(du -h "$FILE" | cut -f1))"

if [ -n "${BACKUP_RCLONE_REMOTE:-}" ]; then
  rclone copy "$FILE" "$BACKUP_RCLONE_REMOTE" && echo "[backup] copiado para $BACKUP_RCLONE_REMOTE"
else
  echo "[backup] AVISO: BACKUP_RCLONE_REMOTE não definido — o backup está só nesta VPS. Se a VPS for perdida, ele se perde junto."
fi

# Fotos do cardápio (pasta data/uploads). Cada foto tem nome aleatório e nunca é alterada, então basta COPIAR o que ainda não está lá:
# o rclone só envia os arquivos novos. Usamos "copy" (e não "sync") de propósito: uma pasta apagada por engano não apaga a cópia.
# Efeito colateral: foto removida pelo restaurante continua na cópia de segurança. Limpe de vez em quando, se o espaço apertar.
if [ -n "${BACKUP_RCLONE_REMOTE:-}" ] && [ -d data/uploads ]; then
  rclone copy data/uploads "$BACKUP_RCLONE_REMOTE/uploads" && echo "[backup] fotos copiadas para $BACKUP_RCLONE_REMOTE/uploads"
elif [ -d data/uploads ]; then
  echo "[backup] AVISO: as fotos (data/uploads) também só existem nesta VPS."
fi

find backups -name 'upvo-*.dump' -mtime +"$KEEP_DAYS" -delete
