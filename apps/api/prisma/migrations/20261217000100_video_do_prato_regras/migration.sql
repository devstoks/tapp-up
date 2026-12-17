-- O vídeo pertence a um produto (como as fotos da galeria). Um vídeo por produto.
ALTER TABLE "stored_files" DROP CONSTRAINT "stored_files_shape_by_kind";
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_shape_by_kind" CHECK (
     ("kind" IN ('PRODUCT_IMAGE', 'PRODUCT_VIDEO') AND "productId" IS NOT NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" = 'OPTION_IMAGE'  AND "productId" IS NOT NULL AND "choiceId" IS NOT NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" IN ('BRAND_LOGO', 'BRAND_BANNER', 'BRAND_FAVICON') AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NULL)
  OR ("kind" = 'PROMO_BANNER' AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NOT NULL AND "categoryId" IS NULL)
  OR ("kind" = 'CATEGORY_IMAGE' AND "productId" IS NULL AND "choiceId" IS NULL AND "bannerId" IS NULL AND "categoryId" IS NOT NULL)
);
CREATE UNIQUE INDEX "stored_files_one_video_per_product" ON "stored_files" ("productId") WHERE "kind" = 'PRODUCT_VIDEO';
