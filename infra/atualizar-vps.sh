#!/usr/bin/env bash
# Atualiza a VPS com um pacote .tgz (só o front-end/ API conforme o que mudou), sem você digitar cada comando.
# ONDE RODAR: no terminal do MAC, dentro da pasta onde está o pacote (ex.: /Users/mac/Documents/Trabalho/Freela/MeetCoffe).
# USO:       ./atualizar-vps.sh upvo-v17e.tgz            (só o site)
#            ./atualizar-vps.sh upvo-v17e.tgz api        (site + servidor/API)
# A senha da VPS (ou a chave) será pedida até 2 vezes pelo próprio terminal.
set -euo pipefail
PACOTE="${1:-}"; QUAL="${2:-}"
VPS="root@189.12.110.190"
[ -f "$PACOTE" ] || { echo "Pacote não encontrado: $PACOTE (rode na pasta onde ele está)"; exit 1; }
SERVICOS="web"; [ "$QUAL" = "api" ] && SERVICOS="api web"
# A versão vem do nome do pacote (upvo-v27.tgz → v27): aparece no painel (Servidores, Testes) e no relatório dos testes.
VERSAO="$(basename "$PACOTE" .tgz)"; VERSAO="${VERSAO#upvo-}"
echo "1/2 Enviando $PACOTE para a VPS..."
scp "$PACOTE" "$VPS:/root/$(basename "$PACOTE")"
echo "2/2 Atualizando na VPS (backup, extrair, reconstruir: $SERVICOS)..."
ssh "$VPS" "set -e; cd /opt/upvo && ./infra/backup/backup.sh && tar xzf /root/$(basename "$PACOTE") --strip-components=1 -C /opt/upvo && APP_VERSION=$VERSAO docker compose up -d --build $SERVICOS && docker compose ps"
echo "Pronto. Abra o site e atualize a página."
