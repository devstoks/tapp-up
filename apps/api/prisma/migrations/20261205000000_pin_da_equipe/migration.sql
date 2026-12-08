-- PIN da equipe (tablet do balcão). Migração só de acréscimo: nada existente muda.
-- O PIN nunca é guardado em texto: `pinHash` é bcrypt de HMAC-SHA256(PIN, PIN_PEPPER). O bloqueio por erros fica no banco.
ALTER TABLE "company_users" ADD COLUMN "pinHash" TEXT;
ALTER TABLE "company_users" ADD COLUMN "pinSetAt" TIMESTAMP(3);
ALTER TABLE "company_users" ADD COLUMN "pinFailCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "company_users" ADD COLUMN "pinLockedUntil" TIMESTAMP(3);
ALTER TABLE "company_users" ADD CONSTRAINT "company_users_pin_fail_range" CHECK ("pinFailCount" >= 0 AND "pinFailCount" <= 5);
-- Quem tem PIN precisa ter a data de criação (a sessão por PIN a confere para cair quando o PIN é trocado ou removido).
ALTER TABLE "company_users" ADD CONSTRAINT "company_users_pin_consistent" CHECK (("pinHash" IS NULL) = ("pinSetAt" IS NULL));

CREATE TABLE "company_devices" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "createdByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "company_devices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_devices_name_length" CHECK (char_length("name") >= 1 AND char_length("name") <= 40)
);
CREATE UNIQUE INDEX "company_devices_id_companyId_key" ON "company_devices"("id", "companyId");
CREATE INDEX "company_devices_companyId_revokedAt_idx" ON "company_devices"("companyId", "revokedAt");
