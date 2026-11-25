-- Dia 2: o lado do restaurante (contas da empresa, categorias, produtos, fotos com cota, mesas).
--
-- REGRA DO MULTI-SERVIDOR: nenhuma tabela nova aponta para "companies" com chave estrangeira. No servidor secundário
-- a tabela "companies" existe mas está vazia (quem manda é o painel principal); uma FK impediria de gravar.
-- O isolamento entre empresas vem de outro lugar: chaves estrangeiras COMPOSTAS (id, companyId) entre as próprias tabelas
-- do restaurante. Ex.: um produto só pode apontar para uma categoria da MESMA empresa; o banco recusa o resto.

CREATE TYPE "CompanyRole" AS ENUM ('OWNER', 'STAFF');
CREATE TYPE "StoredFileKind" AS ENUM ('PRODUCT_IMAGE');

-- ── Controle (só no servidor principal usa): acesso do dono e uso de espaço reportado pelos servidores ──
ALTER TABLE "companies"
  ADD COLUMN "storageUsedBytes" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "storageFiles" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "storageReportedAt" TIMESTAMP(3),
  ADD COLUMN "setupCodeHash" TEXT,
  ADD COLUMN "setupCodeExpiresAt" TIMESTAMP(3);

-- ── Contas do restaurante ──
CREATE TABLE "company_users" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "role" "CompanyRole" NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
  "lastLoginAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "company_users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "company_users_companyId_email_key" ON "company_users"("companyId", "email");

-- ── Categorias ──
CREATE TABLE "categories" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "categories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "categories_name_length" CHECK (char_length("name") BETWEEN 1 AND 40)
);
-- alvo da chave estrangeira composta dos produtos
CREATE UNIQUE INDEX "categories_id_companyId_key" ON "categories"("id", "companyId");
CREATE INDEX "categories_companyId_idx" ON "categories"("companyId");
-- "Doces" e "doces" são a mesma categoria dentro da mesma empresa
CREATE UNIQUE INDEX "categories_companyId_lower_name_key" ON "categories"("companyId", lower("name"));

-- ── Produtos (dinheiro em centavos inteiros) ──
CREATE TABLE "products" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "categoryId" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "priceCents" INTEGER NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "prepMinMinutes" INTEGER,
  "prepMaxMinutes" INTEGER,
  "servesMin" INTEGER,
  "servesMax" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "products_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "products_price_positive" CHECK ("priceCents" > 0 AND "priceCents" <= 100000000),
  CONSTRAINT "products_prep_range" CHECK (("prepMinMinutes" IS NULL AND "prepMaxMinutes" IS NULL) OR ("prepMinMinutes" >= 1 AND "prepMaxMinutes" >= "prepMinMinutes" AND "prepMaxMinutes" <= 480)),
  CONSTRAINT "products_serves_range" CHECK (("servesMin" IS NULL AND "servesMax" IS NULL) OR ("servesMin" >= 1 AND "servesMax" >= "servesMin" AND "servesMax" <= 50)),
  -- a categoria TEM que ser da mesma empresa do produto (isolamento garantido pelo próprio banco)
  CONSTRAINT "products_categoryId_companyId_fkey" FOREIGN KEY ("categoryId", "companyId") REFERENCES "categories"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "products_id_companyId_key" ON "products"("id", "companyId");
CREATE INDEX "products_companyId_active_idx" ON "products"("companyId", "active");

-- ── Arquivos guardados no disco do servidor da empresa (hoje: fotos). A SOMA de "bytes" é o espaço usado (cota) ──
CREATE TABLE "stored_files" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "kind" "StoredFileKind" NOT NULL,
  "fileName" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "bytes" INTEGER NOT NULL,
  "productId" UUID NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stored_files_bytes_positive" CHECK ("bytes" > 0),
  CONSTRAINT "stored_files_productId_companyId_fkey" FOREIGN KEY ("productId", "companyId") REFERENCES "products"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "stored_files_fileName_key" ON "stored_files"("fileName");
CREATE INDEX "stored_files_companyId_idx" ON "stored_files"("companyId");
CREATE INDEX "stored_files_productId_idx" ON "stored_files"("productId");

-- ── Mesas. Os códigos do QR e da tag NFC são ALEATÓRIOS (não "M01"): ninguém adivinha o endereço de outra mesa ──
CREATE TABLE "cafe_tables" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "number" TEXT NOT NULL,
  "qrCode" TEXT NOT NULL,
  "nfcCode" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cafe_tables_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "cafe_tables_number_length" CHECK (char_length("number") BETWEEN 1 AND 12)
);
CREATE UNIQUE INDEX "cafe_tables_companyId_number_key" ON "cafe_tables"("companyId", "number");
CREATE UNIQUE INDEX "cafe_tables_companyId_qrCode_key" ON "cafe_tables"("companyId", "qrCode");
CREATE UNIQUE INDEX "cafe_tables_companyId_nfcCode_key" ON "cafe_tables"("companyId", "nfcCode");
