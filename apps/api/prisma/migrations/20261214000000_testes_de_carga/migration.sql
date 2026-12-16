-- Testes de carga (painel da UPVO → Testes).
-- O robô nunca mexe na empresa real: ele roda numa CÓPIA DE TESTE dela (mesmo cardápio, mesas e ajustes),
-- marcada aqui. Cópias de teste não aparecem na lista de empresas, na visão geral nem nas cobranças.
ALTER TABLE "companies" ADD COLUMN "isLoadTest" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "companies" ADD COLUMN "loadTestOfId" UUID;
ALTER TABLE "companies" ADD CONSTRAINT "companies_loadTestOfId_fkey" FOREIGN KEY ("loadTestOfId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "companies_loadTestOfId_idx" ON "companies"("loadTestOfId");

-- Cada execução do robô: como foi configurada, o que aconteceu a cada 5 s, as falhas e o resultado.
CREATE TABLE "load_test_runs" (
  "id" UUID NOT NULL,
  "sourceCompanyId" UUID,
  "sandboxCompanyId" UUID,
  "createdById" UUID,
  "status" TEXT NOT NULL DEFAULT 'RUNNING',
  "config" JSONB NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endedAt" TIMESTAMP(3),
  "endReason" TEXT,
  "summary" JSONB,
  "series" JSONB NOT NULL DEFAULT '[]',
  "actions" JSONB NOT NULL DEFAULT '[]',
  "failures" JSONB NOT NULL DEFAULT '[]',
  "timeline" JSONB NOT NULL DEFAULT '[]',
  CONSTRAINT "load_test_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "load_test_runs_status_check" CHECK ("status" IN ('RUNNING', 'DONE', 'STOPPED', 'ABORTED', 'FAILED'))
);
CREATE INDEX "load_test_runs_startedAt_idx" ON "load_test_runs"("startedAt");
ALTER TABLE "load_test_runs" ADD CONSTRAINT "load_test_runs_sourceCompanyId_fkey" FOREIGN KEY ("sourceCompanyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "load_test_runs" ADD CONSTRAINT "load_test_runs_sandboxCompanyId_fkey" FOREIGN KEY ("sandboxCompanyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "load_test_runs" ADD CONSTRAINT "load_test_runs_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "platform_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
