-- A opção passa a ter chave composta (id, companyId), como o resto do banco, para o arquivo não apontar para opção de outra empresa.
ALTER TABLE "option_choices" ADD CONSTRAINT "option_choices_id_companyId_key" UNIQUE ("id", "companyId");

-- Uma foto por opção. Se a opção (ou o grupo, ou o produto) for apagada, a linha do arquivo cai junto; o arquivo no disco a API remove.
ALTER TABLE "stored_files" ADD COLUMN "choiceId" UUID;
CREATE UNIQUE INDEX "stored_files_choiceId_key" ON "stored_files"("choiceId");
CREATE UNIQUE INDEX "stored_files_choiceId_companyId_key" ON "stored_files"("choiceId", "companyId");
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_choiceId_companyId_fkey"
  FOREIGN KEY ("choiceId", "companyId") REFERENCES "option_choices"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Forma de cada tipo de arquivo (substitui a regra antiga, que só conhecia foto de produto x logo/banner):
--   foto de produto: tem produto, não tem opção · foto de opção: tem produto E opção · logo e banner: não têm nenhum dos dois.
ALTER TABLE "stored_files" DROP CONSTRAINT "stored_files_product_only_for_photos";
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_shape_by_kind" CHECK (
     ("kind" = 'PRODUCT_IMAGE' AND "productId" IS NOT NULL AND "choiceId" IS NULL)
  OR ("kind" = 'OPTION_IMAGE'  AND "productId" IS NOT NULL AND "choiceId" IS NOT NULL)
  OR ("kind" IN ('BRAND_LOGO', 'BRAND_BANNER') AND "productId" IS NULL AND "choiceId" IS NULL)
);

-- "No máximo UM logo e UM banner por empresa" valia para tudo que não fosse foto de produto: agora só para a marca.
DROP INDEX "stored_files_one_brand_image_key";
CREATE UNIQUE INDEX "stored_files_one_brand_image_key" ON "stored_files"("companyId", "kind") WHERE "kind" IN ('BRAND_LOGO', 'BRAND_BANNER');
