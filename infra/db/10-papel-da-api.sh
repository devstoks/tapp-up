#!/bin/sh
# Roda UMA vez, quando o banco é criado pela primeira vez (pasta /docker-entrypoint-initdb.d da imagem do Postgres).
# Cria o papel "upvo_app", usado pela API. Ele lê e escreve nas tabelas, mas não é dono delas, não altera a estrutura
# e (depois da migration "auditoria_privilegios_do_app") não consegue apagar nem alterar o registro de auditoria.
# As migrations rodam com o usuário dono (POSTGRES_USER), por isso os privilégios padrão abaixo valem para as tabelas futuras.
set -e
: "${UPVO_APP_PASSWORD:?Defina UPVO_APP_PASSWORD no .env}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$UPVO_APP_PASSWORD" -v dbname="$POSTGRES_DB" -v owner="$POSTGRES_USER" <<'SQL'
CREATE ROLE upvo_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
GRANT CONNECT ON DATABASE :"dbname" TO upvo_app;
GRANT USAGE ON SCHEMA public TO upvo_app;
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO upvo_app;
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO upvo_app;
SQL
