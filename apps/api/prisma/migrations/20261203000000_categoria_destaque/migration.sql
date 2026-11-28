-- Categoria de destaque: o Feed do cliente começa por ela (sem ela, começa pela primeira categoria).
ALTER TABLE "categories" ADD COLUMN "featured" BOOLEAN NOT NULL DEFAULT false;
-- No máximo UMA por empresa. Quem marca outra desmarca a anterior na mesma transação (ver tenantMenu.ts); o índice é a garantia final.
CREATE UNIQUE INDEX "categories_one_featured_per_company" ON "categories"("companyId") WHERE "featured";
