-- Equipe e acessos: o que cada cargo abre (por empresa) e acessos próprios de uma pessoa.
ALTER TABLE "company_settings" ADD COLUMN "rolePerms" JSONB;
ALTER TABLE "company_users" ADD COLUMN "customPerms" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "company_users" ADD COLUMN "perms" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Maquininhas: como a casa cobra no cartão. Todo mundo continua no jeito de hoje (maquininha separada).
ALTER TABLE "company_settings" ADD COLUMN "cardMode" TEXT NOT NULL DEFAULT 'SEPARATE';
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_cardMode_check" CHECK ("cardMode" IN ('SEPARATE', 'ON_TERMINAL', 'FORWARD'));

-- Ícone da aba da loja: um arquivo da marca, como o logo e a foto da loja.
ALTER TABLE "stored_files" DROP CONSTRAINT "stored_files_shape_by_kind";
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_shape_by_kind" CHECK (
     ("kind" = 'PRODUCT_IMAGE' AND "productId" IS NOT NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" = 'OPTION_IMAGE'  AND "productId" IS NOT NULL AND "choiceId" IS NOT NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" IN ('BRAND_LOGO', 'BRAND_BANNER', 'BRAND_FAVICON') AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" = 'PROMO_BANNER' AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NOT NULL AND "categoryId" IS NULL)
  OR ("kind" = 'CATEGORY_IMAGE' AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NOT NULL)
);
