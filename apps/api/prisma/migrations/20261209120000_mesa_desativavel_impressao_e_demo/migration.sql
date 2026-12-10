-- Mesa que sai de uso sem apagar o histórico
ALTER TABLE "cafe_tables" ADD COLUMN "deactivatedAt" TIMESTAMP(3);

-- Ajustes: impressão de comanda e avisos do salão para o balcão
ALTER TABLE "company_settings" ADD COLUMN "printTickets" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "company_settings" ADD COLUMN "autoPrintOrders" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "company_settings" ADD COLUMN "counterGetsAlerts" BOOLEAN NOT NULL DEFAULT true;

-- Modo demonstração (só existe dado com isDemo = true quando a UPVO liga o recurso demo_data)
ALTER TABLE "tabs" ADD COLUMN "isDemo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "loyalty_customers" ADD COLUMN "isDemo" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "tabs_companyId_isDemo_idx" ON "tabs"("companyId", "isDemo");
