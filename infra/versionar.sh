#!/usr/bin/env bash
# Salva uma versão no Git e envia para o GitHub.
# Onde rodar: no terminal do MAC, dentro da pasta do projeto (a que tem a pasta "apps").
# Uso:  ./infra/versionar.sh v17d "o que mudou nesta versão"
set -euo pipefail
cd "$(dirname "$0")/.."
VERSAO="${1:-}"; MSG="${2:-}"
if [ -z "$VERSAO" ] || [ -z "$MSG" ]; then
  echo "Uso: ./infra/versionar.sh v17d \"o que mudou nesta versão\""; exit 1
fi
[ -d .git ] || { echo "Esta pasta ainda não é um repositório Git (veja o passo a passo do GitHub)."; exit 1; }
# nunca sobe senhas: .env fica de fora (está no .gitignore)
if git ls-files --error-unmatch .env >/dev/null 2>&1; then echo "ERRO: .env está no Git. Rode: git rm --cached .env"; exit 1; fi
git add -A
if git diff --cached --quiet; then echo "Nada novo para salvar."; exit 0; fi
git commit -m "$VERSAO: $MSG"
git tag -f "$VERSAO"
git push origin main
git push origin "$VERSAO" --force
echo "Pronto: $VERSAO enviada para o GitHub."
