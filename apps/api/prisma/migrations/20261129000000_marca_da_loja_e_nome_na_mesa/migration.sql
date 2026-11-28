-- Visual da V1 no cardápio do cliente: nome do cliente na mesa, logo/banner da loja e link de avaliação no Google.

-- ── Nome do cliente (a V1 pedia "seu nome" antes de abrir o cardápio; o atendente passa a ver "Ana" em vez de "Celular 2") ──
ALTER TABLE "tab_devices" ADD COLUMN "name" TEXT;
ALTER TABLE "tab_devices" ADD CONSTRAINT "tab_devices_name_length" CHECK ("name" IS NULL OR char_length("name") BETWEEN 1 AND 40);

-- ── Link "Avaliar no Google" (opcional; só o dono muda) ──
ALTER TABLE "company_settings" ADD COLUMN "googleReviewUrl" TEXT;
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_google_url_length" CHECK ("googleReviewUrl" IS NULL OR char_length("googleReviewUrl") <= 300);

-- ── Logo e banner da loja: viram arquivos guardados como as fotos de produto (e contam na MESMA cota de 5 GB) ──
ALTER TYPE "StoredFileKind" ADD VALUE 'BRAND_LOGO';
ALTER TYPE "StoredFileKind" ADD VALUE 'BRAND_BANNER';

-- Foto de produto tem produto; logo e banner não têm. (Só o valor antigo aparece aqui: um valor de enum recém-criado não pode ser usado na mesma transação.)
ALTER TABLE "stored_files" ALTER COLUMN "productId" DROP NOT NULL;
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_product_only_for_photos"
  CHECK (("kind" = 'PRODUCT_IMAGE' AND "productId" IS NOT NULL) OR ("kind" <> 'PRODUCT_IMAGE' AND "productId" IS NULL));
-- No máximo UM logo e UM banner por empresa.
CREATE UNIQUE INDEX "stored_files_one_brand_image_key" ON "stored_files"("companyId", "kind") WHERE "kind" <> 'PRODUCT_IMAGE';
