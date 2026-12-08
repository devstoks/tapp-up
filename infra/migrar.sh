#!/usr/bin/env bash
# Migração de empresas entre servidores (instalações) da plataforma.
#
#   ./infra/migrar.sh exportar                      pergunta: uma empresa, várias ou todas → gera um arquivo só (.tar.gz)
#   ./infra/migrar.sh exportar --empresas cafe,bar  sem perguntas (pelos apelidos/slugs); ou --todas; --saida arquivo.tar.gz
#   ./infra/migrar.sh importar arquivo.tar.gz       coloca as empresas do arquivo NESTE servidor (tudo ou nada)
#
# O que leva: cadastro, recursos, cobranças, log, equipe (com a senha, em hash), cardápio, fotos e marca, mesas, pedidos, comandas,
# pagamentos, avaliações e a conta do Mercado Pago (só se a SECRETS_KEY dos dois servidores for a mesma; senão reconecte em Ajustes).
# A filial vai SEMPRE junto com a empresa dela (hoje a filial é parte da empresa; não há como separar).
# O arquivo tem dados de clientes e senhas em hash: é CONFIDENCIAL. Apague-o depois de importar e não o envie por canais abertos.
#
# Para mover a INSTALAÇÃO INTEIRA (painel + todas as empresas + contas da UPVO) use backup.sh/restore.sh, não este script.
#
# Onde roda: na raiz do projeto, na VPS (usa o container "db" do docker compose). Em servidor SECUNDÁRIO (NODE_ROLE=node)
# só as tabelas de dados do restaurante são tratadas; depois, no painel principal, use "Mover empresa" para apontar a empresa ao servidor novo.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; [ -f .env ] && . ./.env; set +a

# Comando do psql. Em produção é o do container; MIGRAR_PSQL existe para testar fora do Docker ("psql -h localhost -U x -d banco").
PSQL_CMD="${MIGRAR_PSQL:-docker compose exec -T db psql -U ${POSTGRES_USER:-upvo} -d ${POSTGRES_DB:-upvo}}"
UPLOADS="${MIGRAR_UPLOADS:-data/uploads}"
FORMATO="upvo-migracao-v1"

# Ordem segura para as chaves estrangeiras. As do "painel" (controle) só existem no servidor principal.
CONTROLE=(companies company_features charges audit_logs)
TENANT=(company_settings company_users categories cafe_tables products stored_files option_groups option_choices loyalty_programs loyalty_customers tabs tab_devices orders order_items payments waiter_calls reviews payment_accounts cash_closings stock_items recipe_lines stock_movements loyalty_ledger tab_member_cards)

sql()   { $PSQL_CMD -X -q -v ON_ERROR_STOP=1 "$@"; }
sqlv()  { sql -tA -c "$1"; }
die()   { echo "ERRO: $*" >&2; exit 1; }
uuid_ok() { [[ "$1" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]]; }
fingerprint_pin() { [ -n "${PIN_PEPPER:-}" ] && printf '%s' "$PIN_PEPPER" | sha256sum | cut -c1-16 || echo "sem-pimenta"; }
fingerprint() { [ -n "${SECRETS_KEY:-}" ] && printf '%s' "$SECRETS_KEY" | sha256sum | cut -c1-16 || echo "sem-chave"; }
is_node() { [ "${NODE_ROLE:-main}" = "node" ]; }
col_of() { [ "$1" = companies ] && echo '"id"' || echo '"companyId"'; }

# ───────────────────────────── exportar ─────────────────────────────
exportar() {
  local ids="" slugs="" out="" modo=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --empresas) modo=lista; slugs="$2"; shift 2 ;;
      --todas)    modo=todas; shift ;;
      --saida)    out="$2"; shift 2 ;;
      *) die "Opção desconhecida: $1" ;;
    esac
  done

  local lista; lista="$(sqlv 'SELECT slug||E'"'"'\t'"'"'||name||E'"'"'\t'"'"'||id FROM companies ORDER BY slug')"
  if [ -z "$lista" ]; then
    # Servidor secundário: não há cadastro aqui, só os dados do restaurante. As empresas aparecem pelo id.
    lista="$(sqlv 'SELECT DISTINCT "companyId"::text||E'"'"'\t'"'"'||"companyId"::text||E'"'"'\t'"'"'||"companyId"::text FROM (SELECT "companyId" FROM categories UNION SELECT "companyId" FROM cafe_tables) x ORDER BY 1')"
  fi
  [ -n "$lista" ] || die "Não encontrei nenhuma empresa neste servidor."

  if [ -z "$modo" ]; then
    echo "Empresas neste servidor:"; echo "$lista" | awk -F'\t' '{printf "  %-24s %s\n", $1, $2}'
    echo; echo "O que levar?  1) uma empresa   2) várias   3) todas"
    read -r -p "Escolha [1-3]: " op
    case "$op" in
      1) read -r -p "Apelido (slug) da empresa: " slugs; modo=lista ;;
      2) read -r -p "Apelidos separados por vírgula: " slugs; modo=lista ;;
      3) modo=todas ;;
      *) die "Opção inválida." ;;
    esac
  fi

  if [ "$modo" = todas ]; then
    ids="$(echo "$lista" | awk -F'\t' '{print $3}' | paste -sd, -)"
    slugs="$(echo "$lista" | awk -F'\t' '{print $1}' | paste -sd, -)"
  else
    local s id found=""
    for s in $(echo "$slugs" | tr ',' ' '); do
      id="$(echo "$lista" | awk -F'\t' -v s="$s" '$1==s {print $3}')"
      [ -n "$id" ] || die "Empresa '$s' não existe neste servidor."
      found="${found:+$found,}$id"
    done
    ids="$found"
  fi
  local c; for c in $(echo "$ids" | tr ',' ' '); do uuid_ok "$c" || die "Id inválido: $c"; done
  local arr="ARRAY['$(echo "$ids" | sed "s/,/','/g")']::uuid[]"

  [ -n "$out" ] || out="migracao-$(date +%Y%m%d-%H%M%S).tar.gz"
  WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT; work="$WORK"
  mkdir -p "$work/pacote/dados" "$work/pacote/uploads"
  local n=0 t file

  if ! is_node; then
    for t in "${CONTROLE[@]}"; do
      n=$((n+1)); file="$work/pacote/dados/$(printf '%02d' $n)-$t.csv"
      if [ "$t" = audit_logs ]; then
        # sem o "id": o do servidor novo é gerado de novo (a ordem fica pelo createdAt)
        sql -c "COPY (SELECT \"createdAt\",kind,action,\"actorId\",\"actorHandle\",\"companyId\",\"companySlug\",summary,details,ip FROM audit_logs WHERE \"companyId\" = ANY($arr) ORDER BY id) TO STDOUT WITH (FORMAT csv, HEADER true)" > "$file"
      else
        sql -c "COPY (SELECT * FROM \"$t\" WHERE $(col_of "$t") = ANY($arr)) TO STDOUT WITH (FORMAT csv, HEADER true)" > "$file"
      fi
    done
  fi
  for t in "${TENANT[@]}"; do
    n=$((n+1)); file="$work/pacote/dados/$(printf '%02d' $n)-$t.csv"
    sql -c "COPY (SELECT * FROM \"$t\" WHERE \"companyId\" = ANY($arr)) TO STDOUT WITH (FORMAT csv, HEADER true)" > "$file"
  done

  local c2 copied=0
  for c2 in $(echo "$ids" | tr ',' ' '); do
    if [ -d "$UPLOADS/$c2" ]; then cp -a "$UPLOADS/$c2" "$work/pacote/uploads/$c2"; copied=$((copied+1)); fi
  done

  local ultima; ultima="$(sqlv 'SELECT migration_name FROM _prisma_migrations ORDER BY finished_at DESC NULLS LAST LIMIT 1' 2>/dev/null || true)"
  {
    echo "formato=$FORMATO"
    echo "criado_em=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "origem_papel=${NODE_ROLE:-main}"
    echo "ids=$ids"
    echo "slugs=$slugs"
    echo "chave=$(fingerprint)"
    echo "pimenta=$(fingerprint_pin)"
    echo "ultima_migration=${ultima:-desconhecida}"
  } > "$work/pacote/manifesto.txt"
  (cd "$work/pacote" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)

  tar -C "$work/pacote" -czf "$out" .
  chmod 600 "$out"
  echo "[migrar] pronto: $out ($(du -h "$out" | cut -f1)) — $(echo "$ids" | tr ',' '\n' | wc -l | tr -d ' ') empresa(s), pastas de fotos: $copied."
  echo "[migrar] O arquivo é CONFIDENCIAL (contatos, senhas em hash). Leve-o ao servidor novo e rode:  ./instalar.sh $out"
}

# ───────────────────────────── importar ─────────────────────────────
importar() {
  local pkg="${1:?Uso: ./infra/migrar.sh importar arquivo.tar.gz}"
  [ -f "$pkg" ] || die "Arquivo não encontrado: $pkg"
  WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT; work="$WORK"
  tar -C "$work" -xzf "$pkg" || die "Não consegui abrir o arquivo (corrompido?)."
  [ -f "$work/manifesto.txt" ] || die "Arquivo sem manifesto: não é um pacote de migração."
  ( cd "$work" && sha256sum -c SHA256SUMS --quiet ) || die "O conteúdo não confere com as somas de verificação (arquivo alterado ou corrompido). Nada foi importado."
  local formato ids slugs chave
  formato="$(sed -n 's/^formato=//p' "$work/manifesto.txt")"; [ "$formato" = "$FORMATO" ] || die "Formato desconhecido: $formato"
  ids="$(sed -n 's/^ids=//p' "$work/manifesto.txt")"; slugs="$(sed -n 's/^slugs=//p' "$work/manifesto.txt")"; chave="$(sed -n 's/^chave=//p' "$work/manifesto.txt")"; pimenta="$(sed -n 's/^pimenta=//p' "$work/manifesto.txt")"
  local c; for c in $(echo "$ids" | tr ',' ' '); do uuid_ok "$c" || die "Id inválido no pacote: $c"; done
  local arr="ARRAY['$(echo "$ids" | sed "s/,/','/g")']::uuid[]"

  # Quando o pacote traz o cadastro (veio de um servidor principal) e este servidor é um principal, a empresa NÃO pode existir aqui.
  # Pacote vindo de um secundário não traz cadastro: leva só os dados do restaurante, e a empresa já deve existir no painel principal.
  local t dup tem_cadastro=0 aplica_controle=0
  ls "$work"/dados/*-companies.csv >/dev/null 2>&1 && tem_cadastro=1
  if [ "$tem_cadastro" = 1 ] && ! is_node; then aplica_controle=1; fi
  if [ "$aplica_controle" = 1 ]; then
    dup="$(sqlv "SELECT count(*) FROM companies WHERE id = ANY($arr)")"
    [ "$dup" = 0 ] || die "Alguma dessas empresas já existe neste servidor (cadastro). Nada foi importado."
    if [ -n "$slugs" ]; then
      local s; for s in $(echo "$slugs" | tr ',' ' '); do
        [[ "$s" =~ ^[a-z0-9-]+$ ]] || die "Apelido inválido no pacote: $s"
        [ "$(sqlv "SELECT count(*) FROM companies WHERE slug='$s'")" = 0 ] || die "Já existe uma empresa com o apelido '$s' neste servidor. Nada foi importado."
      done
    fi
  elif [ "$tem_cadastro" = 0 ] && ! is_node; then
    [ "$(sqlv "SELECT count(*) FROM companies WHERE id = ANY($arr)")" = "$(echo "$ids" | tr ',' '\n' | wc -l | tr -d ' ')" ] \
      || die "Este pacote veio de um servidor secundário (sem cadastro). Cadastre/mantenha a empresa no painel principal antes de importar os dados dela aqui."
  fi
  for t in "${TENANT[@]}"; do
    [ "$(sqlv "SELECT count(*) FROM \"$t\" WHERE \"companyId\" = ANY($arr)")" = 0 ] || die "Já há dados dessas empresas na tabela $t. Nada foi importado."
  done

  local com_pagamento=1
  if [ "$chave" != "$(fingerprint)" ]; then
    com_pagamento=0
    echo "[migrar] AVISO: a SECRETS_KEY deste servidor é diferente da de origem. A conta do Mercado Pago NÃO será importada (o token não abriria): reconecte em Ajustes."
  fi

  # PINs da equipe: a impressão do PIN depende da PIN_PEPPER. Com outra pimenta o PIN antigo não abriria mais, então não importa PIN nenhum.
  local com_pin=1
  if [ "$pimenta" != "$(fingerprint_pin)" ]; then
    com_pin=0
    echo "[migrar] AVISO: a PIN_PEPPER deste servidor é diferente da de origem (ou o pacote é antigo). Os PINs da equipe NÃO serão importados: o dono define de novo em Equipe e PINs. Os aparelhos do balcão também precisam ser pareados de novo."
  fi

  # Tudo numa transação só: ou entra tudo, ou nada.
  local stream="$work/import.sql"
  {
    local f name
    for f in "$work"/dados/*.csv; do
      name="$(basename "$f" .csv)"; name="${name#*-}"
      [ "$name" = payment_accounts ] && [ "$com_pagamento" = 0 ] && continue
      case "$name" in companies|company_features|charges|audit_logs) [ "$aplica_controle" = 1 ] || continue ;; esac
      if [ "$name" = companies ]; then
        echo 'CREATE TEMP TABLE _imp_companies (LIKE companies INCLUDING DEFAULTS) ON COMMIT DROP;'
        echo "COPY _imp_companies FROM STDIN WITH (FORMAT csv, HEADER MATCH);"
        cat "$f"; echo '\.'
        # A empresa entra apontando para o servidor PRINCIPAL desta instalação; para mandá-la a um secundário use "Mover empresa" no painel.
        echo 'UPDATE _imp_companies SET "serverId" = (SELECT id FROM servers WHERE "isPrimary" LIMIT 1);'
        echo 'INSERT INTO companies SELECT * FROM _imp_companies;'
      elif [ "$name" = audit_logs ]; then
        echo 'COPY audit_logs ("createdAt",kind,action,"actorId","actorHandle","companyId","companySlug",summary,details,ip) FROM STDIN WITH (FORMAT csv, HEADER MATCH);'
        cat "$f"; echo '\.'
      else
        echo "COPY \"$name\" FROM STDIN WITH (FORMAT csv, HEADER MATCH);"
        cat "$f"; echo '\.'
      fi
    done
    [ "$com_pin" = 1 ] || echo "UPDATE company_users SET \"pinHash\" = NULL, \"pinSetAt\" = NULL, \"pinFailCount\" = 0, \"pinLockedUntil\" = NULL WHERE \"companyId\" = ANY($arr);"
  } > "$stream"
  sql --single-transaction -f - < "$stream" || die "A importação falhou e foi desfeita (nada entrou). Veja a mensagem acima."

  if [ -d "$work/uploads" ] && [ -n "$(ls -A "$work/uploads" 2>/dev/null)" ]; then
    mkdir -p "$UPLOADS"; cp -a "$work/uploads/." "$UPLOADS/"
    # 1000 = usuário "node" do container da API
    [ "$(id -u)" = 0 ] && chown -R 1000:1000 "$UPLOADS" || true
  fi

  echo "[migrar] importado: $(echo "$ids" | tr ',' '\n' | wc -l | tr -d ' ') empresa(s)."
  is_node && echo "[migrar] Servidor secundário: agora, no PAINEL PRINCIPAL, use 'Mover empresa' para apontar a empresa a este servidor e aponte o DNS dela para cá." \
          || echo "[migrar] As empresas entraram apontadas para o servidor principal desta instalação. Aponte o DNS e confira o cardápio."
}

case "${1:-}" in
  exportar) shift; exportar "$@" ;;
  importar) shift; importar "$@" ;;
  *) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
