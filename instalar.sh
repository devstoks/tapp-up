#!/usr/bin/env bash
# Instala a plataforma numa VPS NOVA (Ubuntu/Debian) e, se você passar um pacote, importa as empresas dele.
#
#   ./instalar.sh                         instala e sobe tudo (servidor principal ou secundário, você escolhe)
#   ./instalar.sh migracao-2026....tar.gz instala, sobe e importa as empresas do pacote (gerado por ./infra/migrar.sh exportar)
#
# Rode na raiz do projeto (a pasta que tem o docker-compose.yml), como root ou com sudo. Pode rodar de novo sem medo:
# o .env existente nunca é sobrescrito, e o pacote recusa empresas que já existem.
#
# Não pergunta nada se você já tiver exportado as variáveis: BASE_DOMAIN, NODE_ROLE (main|node), CONTROL_URL, NODE_TOKEN, SECRETS_KEY.
set -euo pipefail
cd "$(dirname "$0")"

PACOTE="${1:-}"
say()  { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
die()  { echo "ERRO: $*" >&2; exit 1; }
rand() { openssl rand -hex "$1"; }
SUDO=""; [ "$(id -u)" = 0 ] || SUDO="sudo"

[ -f docker-compose.yml ] || die "Rode na raiz do projeto (onde está o docker-compose.yml)."
[ -z "$PACOTE" ] || [ -f "$PACOTE" ] || die "Pacote não encontrado: $PACOTE"
command -v openssl >/dev/null || die "Falta o openssl (apt install openssl)."

# ── 1) Docker ─────────────────────────────────────────────────────────────────────────────────
say "Docker"
if ! command -v docker >/dev/null 2>&1; then
  echo "Docker não encontrado: instalando pelo script oficial (get.docker.com)…"
  curl -fsSL https://get.docker.com | $SUDO sh
fi
docker compose version >/dev/null 2>&1 || die "O plugin 'docker compose' não está disponível. Instale o Docker Engine atual (docs.docker.com/engine/install)."
DOCKER="docker"; docker info >/dev/null 2>&1 || DOCKER="$SUDO docker"
COMPOSE="$DOCKER compose"

# ── 2) .env ───────────────────────────────────────────────────────────────────────────────────
say "Configuração (.env)"
if [ -f .env ]; then
  echo ".env já existe: mantido como está."
  # Atualização de uma versão anterior ao PIN da equipe: cria a PIN_PEPPER que faltava (sem mexer no resto).
  if ! grep -qE '^PIN_PEPPER=.{32,}' .env; then
    sed -i '/^PIN_PEPPER=/d' .env
    printf 'PIN_PEPPER=%s\n' "$(rand 32)" >> .env
    echo "PIN_PEPPER criada no .env (protege os PINs da equipe). GUARDE UMA CÓPIA do .env fora desta VPS."
  fi
else
  ROLE="${NODE_ROLE:-}"
  if [ -z "$ROLE" ]; then
    read -r -p "Este servidor é o PRINCIPAL (painel + banco de controle) ou SECUNDÁRIO? [principal/secundario]: " r
    case "$r" in secund*|node|s) ROLE=node ;; *) ROLE=main ;; esac
  fi
  DOM="${BASE_DOMAIN:-}"
  [ -n "$DOM" ] || read -r -p "Domínio das empresas (ex.: meusite.com.br): " DOM
  [ -n "$DOM" ] || die "Informe o domínio."
  CTRL=""; TOK=""
  if [ "$ROLE" = node ]; then
    CTRL="${CONTROL_URL:-}"; TOK="${NODE_TOKEN:-}"
    [ -n "$CTRL" ] || read -r -p "Endereço do painel principal (ex.: https://painel.$DOM): " CTRL
    [ -n "$TOK" ]  || read -r -p "Chave deste servidor (NODE_TOKEN, mostrada na tela Servidores do painel): " TOK
    [ -n "$CTRL" ] && [ -n "$TOK" ] || die "Servidor secundário precisa de CONTROL_URL e NODE_TOKEN."
  fi
  SK="${SECRETS_KEY:-}"
  if [ -z "$SK" ]; then
    if [ -n "$PACOTE" ]; then
      echo "Para o Mercado Pago das empresas do pacote continuar conectado, cole a SECRETS_KEY do servidor de ORIGEM (Enter = gerar uma nova; aí cada restaurante reconecta o Mercado Pago)."
      read -r -p "SECRETS_KEY de origem: " SK
    fi
    [ -n "$SK" ] || SK="$(rand 32)"
  fi
  umask 077
  {
    echo "BASE_DOMAIN=$DOM"
    echo "PANEL_SUBDOMAIN=painel"
    echo "PLATFORM_BRAND=${PLATFORM_BRAND:-UPVO}"
    echo "POSTGRES_USER=upvo"
    echo "POSTGRES_DB=upvo"
    echo "POSTGRES_PASSWORD=$(rand 24)"
    echo "UPVO_APP_PASSWORD=$(rand 24)"
    echo "JWT_SECRET=$(rand 32)"
    echo "SECRETS_KEY=$SK"
    echo "PIN_PEPPER=${PIN_PEPPER:-$(rand 32)}"
    echo "HTTP_PORT=${HTTP_PORT:-80}"
    if [ "$ROLE" = node ]; then echo "NODE_ROLE=node"; echo "CONTROL_URL=$CTRL"; echo "NODE_TOKEN=$TOK"; fi
  } > .env
  chmod 600 .env
  echo ".env criado com senhas aleatórias. GUARDE UMA CÓPIA FORA DESTA VPS (principalmente a SECRETS_KEY e a PIN_PEPPER)."
fi

# ── 3) Pasta das fotos ────────────────────────────────────────────────────────────────────────
say "Pasta de fotos"
mkdir -p data/uploads backups
$SUDO chown -R 1000:1000 data/uploads   # 1000 = usuário "node" do container da API

# ── 3b) Certificado HTTPS de origem ───────────────────────────────────────────────────────────
# O Nginx escuta na 443 e precisa de certs/origin.pem + certs/origin.key. Se ainda não houver, cria um provisório (autoassinado)
# só para ele subir. Troque pelo "Certificado de Origem" da Cloudflare (docs/09, passo "HTTPS até a VPS"); nunca apagamos o seu.
say "Certificado HTTPS"
mkdir -p certs
if [ ! -s certs/origin.pem ] || [ ! -s certs/origin.key ]; then
  command -v openssl >/dev/null 2>&1 || { $SUDO apt-get -qq install -y openssl >/dev/null; }
  openssl req -x509 -nodes -newkey rsa:2048 -days 3650 -subj "/CN=provisorio" -keyout certs/origin.key -out certs/origin.pem 2>/dev/null
  echo "Certificado PROVISÓRIO criado em certs/ (só para o Nginx subir). Troque pelo da Cloudflare."
else
  echo "Certificado já existe em certs/ (mantido)."
fi
chmod 600 certs/origin.key

# ── 4) Subir ──────────────────────────────────────────────────────────────────────────────────
say "Subindo (a primeira vez demora: constrói as imagens)"
$COMPOSE up -d --build
echo "Esperando a API ficar saudável…"
ok=0
for _ in $(seq 1 60); do
  st="$($COMPOSE ps --format '{{.Service}} {{.Health}}' 2>/dev/null | awk '$1=="api"{print $2}')"
  [ "$st" = "healthy" ] && { ok=1; break; }
  sleep 3
done
[ "$ok" = 1 ] || { $COMPOSE logs --tail=40 api migrate || true; die "A API não ficou saudável em 3 minutos. Veja os logs acima."; }
PORTA="$(grep -E '^HTTP_PORT=' .env | cut -d= -f2)"; PORTA="${PORTA:-80}"
curl -fsS "http://127.0.0.1:${PORTA}/healthz" >/dev/null && echo "Nginx respondendo." || echo "AVISO: o Nginx não respondeu em 127.0.0.1:${PORTA}/healthz."

# ── 5) Pacote de migração ─────────────────────────────────────────────────────────────────────
if [ -n "$PACOTE" ]; then
  say "Importando o pacote"
  ./infra/migrar.sh importar "$PACOTE"
  # por garantia: reinicia a API para ela enxergar as empresas recém-importadas
  $COMPOSE restart api >/dev/null
fi

# ── 6) Próximos passos ────────────────────────────────────────────────────────────────────────
DOM="$(grep -E '^BASE_DOMAIN=' .env | cut -d= -f2)"
say "Pronto. Falta, por sua conta:"
cat <<EOF
  1. DNS (Cloudflare): um registro "*.${DOM}" e o "painel.${DOM}" apontando para o IP desta VPS (proxy ligado, SSL "Full (strict)" + Certificado de Origem em certs/: veja docs/09).
  2. Servidor PRINCIPAL novo: crie a primeira conta do painel (as contas do painel não vão no pacote):
       $COMPOSE exec api node dist/cli/create-user.js --handle SEUAPELIDO --name "Seu Nome" --email voce@exemplo.com --role OWNER
  3. Backup diário com cópia fora da VPS (docs/04-como-rodar.md): agende ./infra/backup/backup.sh no cron e defina BACKUP_RCLONE_REMOTE no .env.
  4. Se importou empresas num servidor SECUNDÁRIO: no painel principal, tela Empresas → "Mover empresa" para este servidor.
  5. Apague o arquivo do pacote: ele tem dados de clientes e senhas em hash.
EOF
