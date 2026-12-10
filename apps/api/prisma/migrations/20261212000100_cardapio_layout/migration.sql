-- Cardápio novo (parte 2): ordem e imagem das categorias, banner acima de uma categoria e a ordem dos blocos do Cardápio.

-- Categoria: ordem própria (antes era só pelo nome), ícone pronto e cor de fundo do ícone.
ALTER TABLE "categories" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "categories" ADD COLUMN "iconKey" TEXT;
ALTER TABLE "categories" ADD COLUMN "iconTone" TEXT;
-- Quem já tem categorias continua vendo a mesma ordem de antes (alfabética).
UPDATE "categories" c SET "position" = s.rn
FROM (SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "companyId" ORDER BY "name", "createdAt") - 1)::int AS rn FROM "categories") s
WHERE c."id" = s."id";
CREATE INDEX "categories_companyId_position_idx" ON "categories"("companyId", "position");

-- A foto da categoria (uma por categoria); cai junto se a categoria for apagada.
ALTER TABLE "stored_files" ADD COLUMN "categoryId" UUID;
CREATE UNIQUE INDEX "stored_files_categoryId_key" ON "stored_files"("categoryId");
CREATE UNIQUE INDEX "stored_files_categoryId_companyId_key" ON "stored_files"("categoryId", "companyId");
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_categoryId_companyId_fkey"
  FOREIGN KEY ("categoryId", "companyId") REFERENCES "categories"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "stored_files" DROP CONSTRAINT "stored_files_shape_by_kind";
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_shape_by_kind" CHECK (
     ("kind" = 'PRODUCT_IMAGE' AND "productId" IS NOT NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" = 'OPTION_IMAGE'  AND "productId" IS NOT NULL AND "choiceId" IS NOT NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" IN ('BRAND_LOGO', 'BRAND_BANNER') AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" = 'PROMO_BANNER' AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NOT NULL AND "categoryId" IS NULL)
  OR ("kind" = 'CATEGORY_IMAGE' AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NOT NULL)
);

-- Banner "Entre as vitrines" que fica logo acima de uma categoria. Nulo = entre as fileiras, como antes.
-- Apagou a categoria: o banner volta a ficar entre as fileiras (não some).
ALTER TABLE "banners" ADD COLUMN "aboveCategoryId" UUID;
ALTER TABLE "banners" ADD CONSTRAINT "banners_aboveCategoryId_fkey"
  FOREIGN KEY ("aboveCategoryId") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Ordem dos blocos do Cardápio do cliente: "s:<id da fileira>" e "c:<id da categoria>". Vazio = fileiras primeiro, depois as categorias.
ALTER TABLE "company_settings" ADD COLUMN "menuLayout" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
