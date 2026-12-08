-- v16: identidade da empresa (nicho + cor da marca), configuração inicial e tutorial. Migração só de acréscimo: nada existente muda de significado.
--
-- companies.niche        : tipo de negócio (chave do catálogo em shared/identity.ts). Nulo = ainda não definido.
-- companies.brandPreset  : cor da marca definida pela UPVO (id de preset). Padrão: laranja.
-- company_settings.brandPreset      : cor escolhida pela PRÓPRIA empresa no painel dela. Nulo = vale a da UPVO.
-- company_settings.setupCompletedAt : quando o dono terminou (ou pulou) a configuração inicial. Nulo = o assistente ainda aparece.
-- company_users.tutorialSeenAt      : quando a pessoa viu o tutorial. Nulo = o tutorial abre no primeiro acesso.
ALTER TABLE "companies" ADD COLUMN "niche" TEXT;
ALTER TABLE "companies" ADD COLUMN "brandPreset" TEXT NOT NULL DEFAULT 'laranja';
ALTER TABLE "companies" ADD CONSTRAINT "companies_niche_length" CHECK ("niche" IS NULL OR char_length("niche") BETWEEN 1 AND 40);
ALTER TABLE "companies" ADD CONSTRAINT "companies_brand_preset_length" CHECK (char_length("brandPreset") BETWEEN 1 AND 40);

ALTER TABLE "company_settings" ADD COLUMN "brandPreset" TEXT;
ALTER TABLE "company_settings" ADD COLUMN "setupCompletedAt" TIMESTAMP(3);
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_brand_preset_length" CHECK ("brandPreset" IS NULL OR char_length("brandPreset") BETWEEN 1 AND 40);

ALTER TABLE "company_users" ADD COLUMN "tutorialSeenAt" TIMESTAMP(3);

-- Quem já existe NÃO deve ver o assistente nem o tutorial de repente no meio do expediente: marca como "já visto".
-- Só empresas e pessoas criadas daqui para frente passam pelo primeiro acesso guiado.
UPDATE "company_settings" SET "setupCompletedAt" = CURRENT_TIMESTAMP WHERE "setupCompletedAt" IS NULL;
INSERT INTO "company_settings" ("companyId", "setupCompletedAt", "updatedAt")
  SELECT c."id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM "companies" c
  WHERE NOT EXISTS (SELECT 1 FROM "company_settings" s WHERE s."companyId" = c."id");
UPDATE "company_users" SET "tutorialSeenAt" = CURRENT_TIMESTAMP WHERE "tutorialSeenAt" IS NULL;
