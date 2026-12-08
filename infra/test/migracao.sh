#!/usr/bin/env bash
# Teste do migrar.sh fora do Docker, contra um PostgreSQL local (precisa de um usuário que crie bancos).
#   PGHOST=localhost PGUSER=upvo PGPASSWORD=senha ./infra/test/migracao.sh
# Cria os bancos de teste upvo_mig_a (origem), upvo_mig_b (destino principal) e upvo_mig_n (destino secundário) e os apaga no fim.
# Confere: exportar → importar idêntico (tabela a tabela), recusa de duplicata, recusa de pacote adulterado, modo secundário e senha preservada.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${PGHOST:?Defina PGHOST}"; : "${PGUSER:?Defina PGUSER}"; : "${PGPASSWORD:?Defina PGPASSWORD}"
export PGHOST PGUSER PGPASSWORD
P="psql -v ON_ERROR_STOP=1 -q -X"
W="$(mktemp -d)"; trap 'for d in a b n; do $P -d postgres -c "DROP DATABASE IF EXISTS upvo_mig_$d WITH (FORCE)" >/dev/null 2>&1 || true; done; rm -rf "$W"' EXIT
fail() { echo "FALHOU: $*"; exit 1; }
ok()   { echo "  ok  $*"; }

mk() { $P -d postgres -c "DROP DATABASE IF EXISTS upvo_mig_$1 WITH (FORCE)" -c "CREATE DATABASE upvo_mig_$1"
       for m in $(ls apps/api/prisma/migrations | grep -v toml | sort); do $P -d "upvo_mig_$1" -f "apps/api/prisma/migrations/$m/migration.sql" >/dev/null; done; }
mk a; mk b; mk n

CID=11111111-1111-4111-8111-111111111111
$P -d upvo_mig_a <<SQL
INSERT INTO companies (id,slug,name,"serverId","updatedAt") SELECT '$CID','demo','Demo',id,now() FROM servers WHERE "isPrimary";
INSERT INTO company_features ("companyId","featureKey",enabled,"updatedAt") VALUES ('$CID','wifi',true,now());
INSERT INTO company_settings (id,"companyId","updatedAt") VALUES (gen_random_uuid(),'$CID',now());
INSERT INTO company_users (id,"companyId",email,name,"passwordHash",role,"updatedAt","pinHash","pinSetAt","pinFailCount") VALUES (gen_random_uuid(),'$CID','dono@demo.com','Dono','hash-de-teste-123','OWNER',now(),'hash-de-pin-de-teste',now(),3);
INSERT INTO categories (id,"companyId",name) VALUES ('22222222-2222-4222-8222-222222222222','$CID','Cafés');
INSERT INTO products (id,"companyId","categoryId",name,"priceCents","updatedAt") VALUES ('33333333-3333-4333-8333-333333333333','$CID','22222222-2222-4222-8222-222222222222','Espresso, "duplo"',900,now());
INSERT INTO cafe_tables (id,"companyId",number,"qrCode","nfcCode") VALUES ('44444444-4444-4444-8444-444444444444','$CID','1','qr-1','nfc-1');
INSERT INTO tabs (id,"companyId","tableId","serviceFeeBps") VALUES ('55555555-5555-4555-8555-555555555555','$CID','44444444-4444-4444-8444-444444444444',1000);
INSERT INTO orders (id,"companyId","tabId",number,"totalCents","idempotencyKey") VALUES ('66666666-6666-4666-8666-666666666666','$CID','55555555-5555-4555-8555-555555555555',1,1800,'k1');
INSERT INTO order_items (id,"companyId","orderId",name,"unitPriceCents",quantity,note) VALUES (gen_random_uuid(),'$CID','66666666-6666-4666-8666-666666666666','Espresso',900,2,E'sem açúcar\nlinha 2');
INSERT INTO cash_closings (id,"companyId","closedByName",expected,counted,differences,"expectedTotalCents","countedTotalCents","differenceCents",note) VALUES (gen_random_uuid(),'$CID','Ana, "caixa"','{"CASH":1800}','{"CASH":1750}','{"CASH":-50}',1800,1750,-50,E'faltou troco\nconferir');
INSERT INTO stock_items (id,"companyId",name,unit,"minQty","updatedAt") VALUES ('77777777-7777-4777-8777-777777777777','$CID','Café, "grãos"','G',1000,now());
INSERT INTO recipe_lines (id,"companyId","productId","itemId",qty) VALUES (gen_random_uuid(),'$CID','33333333-3333-4333-8333-333333333333','77777777-7777-4777-8777-777777777777',18);
INSERT INTO stock_movements (id,"companyId","itemId",kind,qty,note,"createdByName") VALUES (gen_random_uuid(),'$CID','77777777-7777-4777-8777-777777777777','ENTRY',5000,E'Compra "mercado"\nnota 12','Ana, dona');
INSERT INTO stock_movements (id,"companyId","itemId",kind,qty,"orderId") VALUES (gen_random_uuid(),'$CID','77777777-7777-4777-8777-777777777777','CONSUMPTION',-36,'66666666-6666-4666-8666-666666666666');
INSERT INTO loyalty_programs (id,"companyId",active,"stampsNeeded","rewardLabel","rewardCents","minPurchaseCents","updatedAt") VALUES (gen_random_uuid(),'$CID',true,3,'Café "grátis", sim',1000,500,now());
INSERT INTO loyalty_customers (id,"companyId",name,phone,"tokenHash","consentVersion") VALUES ('88888888-8888-4888-8888-888888888888','$CID','Ana, "Paula"','21987654321','hash-do-cracha','v1-2026-12');
UPDATE tabs SET "customerId"='88888888-8888-4888-8888-888888888888' WHERE id='55555555-5555-4555-8555-555555555555';
INSERT INTO payments (id,"companyId","tabId",method,status,"amountCents","idempotencyKey",note,"approvedAt") VALUES ('99999999-9999-4999-8999-999999999999','$CID','55555555-5555-4555-8555-555555555555','REWARD','APPROVED',1000,'reward-1',E'Prêmio: Café "grátis"\nlinha 2',now());
INSERT INTO loyalty_ledger (id,"companyId","customerId",kind,qty,"tabId","createdByName") VALUES (gen_random_uuid(),'$CID','88888888-8888-4888-8888-888888888888','STAMP',1,'55555555-5555-4555-8555-555555555555','Sistema');
INSERT INTO loyalty_ledger (id,"companyId","customerId",kind,qty,note,"createdByName") VALUES (gen_random_uuid(),'$CID','88888888-8888-4888-8888-888888888888','ADJUST',3,E'Presente "da casa"\nconferido','Ana, dona');
INSERT INTO loyalty_ledger (id,"companyId","customerId",kind,qty,"tabId","paymentId",note,"createdByName") VALUES (gen_random_uuid(),'$CID','88888888-8888-4888-8888-888888888888','REDEEM',-3,'55555555-5555-4555-8555-555555555555','99999999-9999-4999-8999-999999999999','Café grátis','Ana, dona');
INSERT INTO tab_member_cards (id,"companyId","tabId","memberKey","memberName","customerId","createdByName") VALUES (gen_random_uuid(),'$CID','55555555-5555-4555-8555-555555555555','ana, "paula"','Ana, "Paula"','88888888-8888-4888-8888-888888888888','Ana, caixa');
INSERT INTO audit_logs (action,"actorHandle","companyId","companySlug",summary) VALUES ('company.created','sistema','$CID','demo','@sistema criou a empresa Demo');
SQL

export PIN_PEPPER="pimenta-de-teste-do-servidor-a-0123456789abcdef"
M() { MIGRAR_UPLOADS="$W/up_$1" MIGRAR_PSQL="psql -X -d upvo_mig_$1" ./infra/migrar.sh "${@:2}"; }
mkdir -p "$W/up_a/$CID" && echo foto > "$W/up_a/$CID/f.jpg"

M a exportar --todas --saida "$W/p.tar.gz" >/dev/null || fail "exportar"
M b importar "$W/p.tar.gz" >/dev/null || fail "importar"
[ -f "$W/up_b/$CID/f.jpg" ] || fail "foto não copiada"; ok "foto copiada"

for t in company_features company_settings company_users categories products cafe_tables tabs orders order_items cash_closings stock_items recipe_lines stock_movements payments loyalty_programs loyalty_customers loyalty_ledger tab_member_cards; do
  q="select count(*)||md5(coalesce(string_agg(x::text,'|' order by x::text),'')) from $t x"
  [ "$($P -d upvo_mig_a -tAc "$q")" = "$($P -d upvo_mig_b -tAc "$q")" ] || fail "tabela $t difere"
done; ok "18 tabelas idênticas (inclusive aspas, vírgula e quebra de linha no texto, cliente da fidelidade, cartão por pessoa e pagamento prêmio)"
[ "$($P -d upvo_mig_b -tAc "select count(*) from audit_logs where \"companyId\"='$CID'")" = 1 ] || fail "log não veio"; ok "log da empresa veio"
[ "$($P -d upvo_mig_b -tAc "select \"passwordHash\" from company_users")" = "hash-de-teste-123" ] || fail "senha (hash) não preservada"; ok "senha em hash preservada"

M b importar "$W/p.tar.gz" >/dev/null 2>&1 && fail "importou duplicado" || ok "recusa empresa que já existe"
mkdir "$W/t" && tar -C "$W/t" -xzf "$W/p.tar.gz" && sed -i 's/Demo/Hack/' "$W"/t/dados/*-companies.csv && tar -C "$W/t" -czf "$W/adulterado.tar.gz" .
M n importar "$W/adulterado.tar.gz" >/dev/null 2>&1 && fail "aceitou pacote adulterado" || ok "recusa pacote adulterado"
[ "$($P -d upvo_mig_n -tAc 'select count(*) from orders')" = 0 ] || fail "adulterado deixou sujeira"

ok "PIN (hash) atravessa quando a PIN_PEPPER é a mesma (a tabela company_users saiu idêntica, com as colunas do PIN)"
NODE_ROLE=node PIN_PEPPER="outra-pimenta-de-teste-do-servidor-n-0123456789ab" M n importar "$W/p.tar.gz" >/dev/null || fail "importar no secundário"
[ "$($P -d upvo_mig_n -tAc 'select count(*) from companies')" = 0 ] && [ "$($P -d upvo_mig_n -tAc 'select count(*) from orders')" = 1 ] || fail "secundário deve ter só dados do restaurante"
ok "secundário recebe só os dados do restaurante"
[ "$($P -d upvo_mig_n -tAc "select count(*) from company_users where \"pinHash\" is not null or \"pinSetAt\" is not null or \"pinFailCount\" <> 0")" = 0 ] || fail "PIN atravessou com pimenta diferente"
[ "$($P -d upvo_mig_n -tAc "select count(*) from company_users")" = 1 ] || fail "equipe não veio no secundário"
ok "pimenta diferente: PINs não atravessam (a pessoa continua na equipe e o dono define de novo)"
echo "TUDO OK"
