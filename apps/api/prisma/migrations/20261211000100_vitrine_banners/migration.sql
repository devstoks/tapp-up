-- Vitrine (parte 2): banners do app do cliente, fileiras de produtos (Mais vendidos, Novidades, personalizadas) e aparência do cardápio.

CREATE TYPE "MenuTheme" AS ENUM ('DARK', 'LIGHT', 'AUTO');
CREATE TYPE "BannerPlacement" AS ENUM ('HOME', 'MENU', 'MENU_MID');
CREATE TYPE "BannerAction" AS ENUM ('NONE', 'MENU', 'PRODUCT', 'CATEGORY', 'LINK');
CREATE TYPE "ShowcaseKind" AS ENUM ('BEST_SELLERS', 'NEWS', 'CUSTOM');
CREATE TYPE "ShowcaseMode" AS ENUM ('AUTO', 'MANUAL');

-- Aparência do cardápio do cliente (padrão: escuro, como já era)
ALTER TABLE "company_settings" ADD COLUMN "menuTheme" "MenuTheme" NOT NULL DEFAULT 'DARK';

CREATE TABLE "banners" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "placement" "BannerPlacement" NOT NULL DEFAULT 'MENU',
  "title" TEXT NOT NULL,
  "text" TEXT,
  "ctaLabel" TEXT,
  "action" "BannerAction" NOT NULL DEFAULT 'NONE',
  "productId" UUID,
  "categoryId" UUID,
  "url" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "position" INTEGER NOT NULL DEFAULT 0,
  "startsOn" DATE,
  "endsOn" DATE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "banners_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "banners_dates_order" CHECK ("startsOn" IS NULL OR "endsOn" IS NULL OR "endsOn" >= "startsOn")
);
CREATE UNIQUE INDEX "banners_id_companyId_key" ON "banners"("id", "companyId");
CREATE INDEX "banners_companyId_placement_position_idx" ON "banners"("companyId", "placement", "position");

CREATE TABLE "showcases" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "kind" "ShowcaseKind" NOT NULL,
  "title" TEXT NOT NULL,
  "mode" "ShowcaseMode" NOT NULL DEFAULT 'AUTO',
  "productIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "active" BOOLEAN NOT NULL DEFAULT true,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "showcases_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "showcases_id_companyId_key" ON "showcases"("id", "companyId");
CREATE INDEX "showcases_companyId_position_idx" ON "showcases"("companyId", "position");
-- Mais vendidos e Novidades: no máximo uma de cada por empresa (personalizadas podem ser várias)
CREATE UNIQUE INDEX "showcases_one_builtin_key" ON "showcases"("companyId", "kind") WHERE "kind" IN ('BEST_SELLERS', 'NEWS');

-- A imagem do banner (uma por banner); cai junto se o banner for apagado
ALTER TABLE "stored_files" ADD COLUMN "bannerId" UUID;
CREATE UNIQUE INDEX "stored_files_bannerId_key" ON "stored_files"("bannerId");
CREATE UNIQUE INDEX "stored_files_bannerId_companyId_key" ON "stored_files"("bannerId", "companyId");
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_bannerId_companyId_fkey"
  FOREIGN KEY ("bannerId", "companyId") REFERENCES "banners"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Forma de cada tipo de arquivo, agora com o banner promocional (tem bannerId e nenhum dos outros vínculos)
ALTER TABLE "stored_files" DROP CONSTRAINT "stored_files_shape_by_kind";
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_shape_by_kind" CHECK (
     ("kind" = 'PRODUCT_IMAGE' AND "productId" IS NOT NULL AND "choiceId" IS NULL AND "bannerId" IS NULL)
  OR ("kind" = 'OPTION_IMAGE'  AND "productId" IS NOT NULL AND "choiceId" IS NOT NULL AND "bannerId" IS NULL)
  OR ("kind" IN ('BRAND_LOGO', 'BRAND_BANNER') AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NULL)
  OR ("kind" = 'PROMO_BANNER' AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NOT NULL)
);
