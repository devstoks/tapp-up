-- Dia 3: grupos de opções do produto, comanda (tab), pedidos, pagamentos, chamados de garçom, avaliações e ajustes da empresa.
--
-- Mesma regra do Dia 2: NENHUMA tabela aponta para "companies" (no servidor secundário ela existe vazia).
-- O isolamento entre empresas vem das chaves estrangeiras COMPOSTAS (id, companyId): uma comanda só aponta para uma mesa da
-- MESMA empresa, um item só para um pedido da MESMA empresa, e assim por diante.
--
-- REGRA DO GLOSSÁRIO (D4): nada é apagado. Por isso comanda, pedido, pagamento e dispositivo usam ON DELETE RESTRICT.
-- Só as peças que não têm vida própria (os itens de um pedido, as opções de um grupo) caem junto com o "dono" delas.

CREATE TYPE "TabStatus" AS ENUM ('OPEN', 'BILL_REQUESTED', 'PAYING', 'PAID', 'CANCELED');
CREATE TYPE "OrderStatus" AS ENUM ('RECEIVED', 'PREPARING', 'READY', 'DELIVERED', 'CANCELED');
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'PIX', 'CARD', 'MP_POINT', 'OTHER');
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELED');

-- ── Alvos das chaves compostas que ainda não existiam (mesas e contas do restaurante) ──
CREATE UNIQUE INDEX "cafe_tables_id_companyId_key" ON "cafe_tables"("id", "companyId");
CREATE UNIQUE INDEX "company_users_id_companyId_key" ON "company_users"("id", "companyId");

-- ── Ajustes da empresa (uma linha por empresa; se não existir, valem os padrões do código) ──
CREATE TABLE "company_settings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "serviceFeeBps" INTEGER NOT NULL DEFAULT 1000,       -- taxa de serviço em "basis points": 1000 = 10,00%
  "staffOpensTables" BOOLEAN NOT NULL DEFAULT false,   -- true: só o atendente abre a comanda (prova de que o cliente está no local)
  "wifiName" TEXT,
  "wifiPassword" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "company_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "company_settings_fee_range" CHECK ("serviceFeeBps" BETWEEN 0 AND 3000),
  CONSTRAINT "company_settings_wifi_length" CHECK (("wifiName" IS NULL OR char_length("wifiName") BETWEEN 1 AND 32) AND ("wifiPassword" IS NULL OR char_length("wifiPassword") BETWEEN 1 AND 63))
);
CREATE UNIQUE INDEX "company_settings_companyId_key" ON "company_settings"("companyId");

-- ── Grupos de opções do produto (ex.: "Tamanho": escolha 1 · "Adicionais": até 3) e as opções de cada grupo ──
CREATE TABLE "option_groups" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "minSelect" INTEGER NOT NULL DEFAULT 0,  -- 0 = opcional; 1 ou mais = obrigatório
  "maxSelect" INTEGER NOT NULL DEFAULT 1,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "option_groups_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "option_groups_name_length" CHECK (char_length("name") BETWEEN 1 AND 40),
  CONSTRAINT "option_groups_select_range" CHECK ("minSelect" >= 0 AND "maxSelect" >= 1 AND "maxSelect" >= "minSelect" AND "maxSelect" <= 30),
  CONSTRAINT "option_groups_productId_companyId_fkey" FOREIGN KEY ("productId", "companyId") REFERENCES "products"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "option_groups_id_companyId_key" ON "option_groups"("id", "companyId");
CREATE INDEX "option_groups_productId_idx" ON "option_groups"("productId");

CREATE TABLE "option_choices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "groupId" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "priceDeltaCents" INTEGER NOT NULL DEFAULT 0,  -- quanto a opção ACRESCENTA ao preço (nunca negativo)
  "active" BOOLEAN NOT NULL DEFAULT true,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "option_choices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "option_choices_name_length" CHECK (char_length("name") BETWEEN 1 AND 60),
  CONSTRAINT "option_choices_delta_range" CHECK ("priceDeltaCents" BETWEEN 0 AND 10000000),
  CONSTRAINT "option_choices_groupId_companyId_fkey" FOREIGN KEY ("groupId", "companyId") REFERENCES "option_groups"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "option_choices_groupId_idx" ON "option_choices"("groupId");

-- ── Comanda (tab): tudo o que foi consumido numa ocupação da mesa. Sessão de mesa e comanda são 1 para 1,
--    então uma tabela só: "sessão encerrada" = comanda PAID ou CANCELED. ──
CREATE TABLE "tabs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "tableId" UUID NOT NULL,
  "status" "TabStatus" NOT NULL DEFAULT 'OPEN',
  "partySize" INTEGER,                                  -- número de pessoas (ticket médio por pessoa)
  "serviceFeeBps" INTEGER NOT NULL,                     -- a taxa fica GRAVADA na comanda: mudar o ajuste da empresa não mexe em conta aberta
  "openedByUserId" UUID,                                -- preenchido quando foi o atendente que abriu
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "billRequestedAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "canceledAt" TIMESTAMP(3),
  "cancelReason" TEXT,
  CONSTRAINT "tabs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tabs_party_range" CHECK ("partySize" IS NULL OR "partySize" BETWEEN 1 AND 50),
  CONSTRAINT "tabs_fee_range" CHECK ("serviceFeeBps" BETWEEN 0 AND 3000),
  CONSTRAINT "tabs_paid_consistent" CHECK (("status" = 'PAID') = ("paidAt" IS NOT NULL)),
  CONSTRAINT "tabs_canceled_consistent" CHECK (("status" = 'CANCELED') = ("canceledAt" IS NOT NULL)),
  CONSTRAINT "tabs_tableId_companyId_fkey" FOREIGN KEY ("tableId", "companyId") REFERENCES "cafe_tables"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "tabs_openedByUserId_companyId_fkey" FOREIGN KEY ("openedByUserId", "companyId") REFERENCES "company_users"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "tabs_id_companyId_key" ON "tabs"("id", "companyId");
CREATE INDEX "tabs_companyId_status_idx" ON "tabs"("companyId", "status");
CREATE INDEX "tabs_companyId_openedAt_idx" ON "tabs"("companyId", "openedAt");
-- INVARIANTE: no máximo UMA comanda ativa por mesa. É o banco que garante (o código só facilita).
CREATE UNIQUE INDEX "tabs_one_active_per_table" ON "tabs"("companyId", "tableId") WHERE "status" IN ('OPEN', 'BILL_REQUESTED', 'PAYING');

-- ── Dispositivo: o aparelho de onde saiu um pedido. Só o HASH do cookie fica guardado. ──
CREATE TABLE "tab_devices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "tabId" UUID NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "label" TEXT NOT NULL,                                -- "Celular 1", "Celular 2"...
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tab_devices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tab_devices_tabId_companyId_fkey" FOREIGN KEY ("tabId", "companyId") REFERENCES "tabs"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "tab_devices_id_companyId_key" ON "tab_devices"("id", "companyId");
CREATE UNIQUE INDEX "tab_devices_companyId_tabId_tokenHash_key" ON "tab_devices"("companyId", "tabId", "tokenHash");

-- ── Pedido: cada envio para a cozinha ──
CREATE TABLE "orders" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "tabId" UUID NOT NULL,
  "deviceId" UUID,
  "number" INTEGER NOT NULL,                            -- número da senha, crescente por empresa ("pedido #42")
  "status" "OrderStatus" NOT NULL DEFAULT 'RECEIVED',
  "note" TEXT,
  "totalCents" INTEGER NOT NULL,                        -- soma dos itens, GRAVADA na hora do pedido (os itens nunca mudam)
  "idempotencyKey" TEXT NOT NULL,                       -- duplo toque ou nova tentativa do celular não cria pedido em dobro
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "preparingAt" TIMESTAMP(3),
  "readyAt" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "canceledAt" TIMESTAMP(3),
  "cancelReason" TEXT,
  CONSTRAINT "orders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "orders_total_range" CHECK ("totalCents" > 0 AND "totalCents" <= 100000000),
  CONSTRAINT "orders_note_length" CHECK ("note" IS NULL OR char_length("note") <= 200),
  CONSTRAINT "orders_canceled_consistent" CHECK (("status" = 'CANCELED') = ("canceledAt" IS NOT NULL)),
  CONSTRAINT "orders_tabId_companyId_fkey" FOREIGN KEY ("tabId", "companyId") REFERENCES "tabs"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "orders_deviceId_companyId_fkey" FOREIGN KEY ("deviceId", "companyId") REFERENCES "tab_devices"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "orders_id_companyId_key" ON "orders"("id", "companyId");
CREATE UNIQUE INDEX "orders_companyId_number_key" ON "orders"("companyId", "number");
CREATE UNIQUE INDEX "orders_companyId_idempotencyKey_key" ON "orders"("companyId", "idempotencyKey");
CREATE INDEX "orders_companyId_status_createdAt_idx" ON "orders"("companyId", "status", "createdAt");
CREATE INDEX "orders_tabId_idx" ON "orders"("tabId");

-- ── Item do pedido: FOTOGRAFIA do que foi pedido (nome, preço e opções escolhidas no momento).
--    "productId" não tem chave estrangeira de propósito: apagar o produto do cardápio não pode mexer no histórico. ──
CREATE TABLE "order_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "orderId" UUID NOT NULL,
  "productId" UUID,
  "name" TEXT NOT NULL,
  "unitPriceCents" INTEGER NOT NULL,                    -- preço do produto + opções, por unidade
  "quantity" INTEGER NOT NULL,
  "note" TEXT,
  "choices" JSONB NOT NULL DEFAULT '[]',                -- [{ "group": "Tamanho", "name": "Grande", "priceDeltaCents": 300 }]
  CONSTRAINT "order_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "order_items_quantity_range" CHECK ("quantity" BETWEEN 1 AND 99),
  CONSTRAINT "order_items_price_positive" CHECK ("unitPriceCents" > 0 AND "unitPriceCents" <= 100000000),
  CONSTRAINT "order_items_note_length" CHECK ("note" IS NULL OR char_length("note") <= 140),
  CONSTRAINT "order_items_orderId_companyId_fkey" FOREIGN KEY ("orderId", "companyId") REFERENCES "orders"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "order_items_orderId_idx" ON "order_items"("orderId");
CREATE INDEX "order_items_companyId_productId_idx" ON "order_items"("companyId", "productId");

-- ── Pagamento (dinheiro sempre em centavos inteiros) ──
CREATE TABLE "payments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "tabId" UUID NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  "amountCents" INTEGER NOT NULL,
  "externalId" TEXT,                                    -- id no provedor (Mercado Pago), quando houver
  "idempotencyKey" TEXT NOT NULL,                       -- a mesma operação enviada duas vezes vira UM pagamento
  "note" TEXT,
  "createdByUserId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approvedAt" TIMESTAMP(3),
  CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payments_amount_range" CHECK ("amountCents" > 0 AND "amountCents" <= 100000000),
  CONSTRAINT "payments_note_length" CHECK ("note" IS NULL OR char_length("note") <= 200),
  CONSTRAINT "payments_approved_consistent" CHECK (("status" = 'APPROVED') = ("approvedAt" IS NOT NULL)),
  CONSTRAINT "payments_tabId_companyId_fkey" FOREIGN KEY ("tabId", "companyId") REFERENCES "tabs"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payments_createdByUserId_companyId_fkey" FOREIGN KEY ("createdByUserId", "companyId") REFERENCES "company_users"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "payments_companyId_idempotencyKey_key" ON "payments"("companyId", "idempotencyKey");
-- o mesmo pagamento do provedor (ex.: avisado duas vezes pelo webhook) só pode existir UMA vez
CREATE UNIQUE INDEX "payments_companyId_method_externalId_key" ON "payments"("companyId", "method", "externalId") WHERE "externalId" IS NOT NULL;
CREATE INDEX "payments_tabId_idx" ON "payments"("tabId");

-- ── Chamado do garçom (recurso "waiter_bell") ──
CREATE TABLE "waiter_calls" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "tableId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "resolvedByUserId" UUID,
  CONSTRAINT "waiter_calls_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "waiter_calls_tableId_companyId_fkey" FOREIGN KEY ("tableId", "companyId") REFERENCES "cafe_tables"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "waiter_calls_resolvedByUserId_companyId_fkey" FOREIGN KEY ("resolvedByUserId", "companyId") REFERENCES "company_users"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
-- apertar o sino dez vezes não gera dez chamados: no máximo um aberto por mesa
CREATE UNIQUE INDEX "waiter_calls_one_open_per_table" ON "waiter_calls"("companyId", "tableId") WHERE "resolvedAt" IS NULL;
CREATE INDEX "waiter_calls_companyId_createdAt_idx" ON "waiter_calls"("companyId", "createdAt");

-- ── Avaliação (recurso "reviews"): uma por comanda ──
CREATE TABLE "reviews" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "tabId" UUID NOT NULL,
  "rating" INTEGER NOT NULL,
  "comment" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "reviews_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "reviews_rating_range" CHECK ("rating" BETWEEN 1 AND 5),
  CONSTRAINT "reviews_comment_length" CHECK ("comment" IS NULL OR char_length("comment") <= 500),
  CONSTRAINT "reviews_tabId_companyId_fkey" FOREIGN KEY ("tabId", "companyId") REFERENCES "tabs"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "reviews_companyId_tabId_key" ON "reviews"("companyId", "tabId");
CREATE INDEX "reviews_companyId_createdAt_idx" ON "reviews"("companyId", "createdAt");
