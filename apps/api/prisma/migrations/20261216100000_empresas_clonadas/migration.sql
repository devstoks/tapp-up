-- Empresas geradas/clonadas no painel para testes, e "apagar" empresas (sai do ar e some das listas; nada é removido do banco).
ALTER TABLE "companies" ADD COLUMN "isClone" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "companies" ADD COLUMN "cloneOfId" UUID;
ALTER TABLE "companies" ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "companies" ADD CONSTRAINT "companies_cloneOfId_fkey" FOREIGN KEY ("cloneOfId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "companies_cloneOfId_idx" ON "companies"("cloneOfId");
