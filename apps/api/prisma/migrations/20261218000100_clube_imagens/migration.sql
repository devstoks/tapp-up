-- A imagem do Clube não pertence a produto, opção, banner nem categoria (como a marca da loja).
ALTER TABLE "stored_files" DROP CONSTRAINT "stored_files_shape_by_kind";
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_shape_by_kind" CHECK (
     ("kind" IN ('PRODUCT_IMAGE', 'PRODUCT_VIDEO') AND "productId" IS NOT NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" = 'OPTION_IMAGE'  AND "productId" IS NOT NULL AND "choiceId" IS NOT NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" IN ('BRAND_LOGO', 'BRAND_BANNER', 'BRAND_FAVICON', 'LOYALTY_IMAGE') AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" = 'PROMO_BANNER' AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NOT NULL AND "categoryId" IS NULL)
  OR ("kind" = 'CATEGORY_IMAGE' AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NOT NULL)
);

CREATE TABLE "loyalty_club_images" (
  "id" UUID NOT NULL,
  "companyId" UUID NOT NULL,
  "fileId" UUID NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "loyalty_club_images_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "loyalty_club_images_companyId_fileId_key" ON "loyalty_club_images"("companyId", "fileId");
CREATE INDEX "loyalty_club_images_companyId_position_idx" ON "loyalty_club_images"("companyId", "position");
ALTER TABLE "loyalty_club_images" ADD CONSTRAINT "loyalty_club_images_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "stored_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;
