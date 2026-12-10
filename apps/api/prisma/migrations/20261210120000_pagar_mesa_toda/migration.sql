-- Ajuste da casa: permitir que o cliente pague a mesa toda (por padrão só a própria parte)
ALTER TABLE "company_settings" ADD COLUMN "payWholeTable" BOOLEAN NOT NULL DEFAULT false;
