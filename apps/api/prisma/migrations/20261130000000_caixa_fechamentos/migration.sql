-- Fechamento de caixa por TURNO. Cada fechamento cobre os pagamentos aprovados DEPOIS do fechamento anterior até o instante do fechamento,
-- então cada pagamento pertence a exatamente um fechamento (nada fica de fora, nada conta duas vezes) e vale para almoço/jantar ou um dia só.
-- O registro guarda o "esperado" (o que o sistema calculou), o "contado" (o que o atendente conferiu) e a diferença. É somente de inserção:
-- corrigir um erro é fazer um novo fechamento com observação, nunca editar o antigo (regra D4: nada é apagado).
CREATE TABLE "cash_closings" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "periodStart" TIMESTAMP(3),
    "closedByUserId" UUID,
    "closedByName" TEXT NOT NULL,
    "expected" JSONB NOT NULL,
    "counted" JSONB NOT NULL,
    "differences" JSONB NOT NULL,
    "expectedTotalCents" INTEGER NOT NULL,
    "countedTotalCents" INTEGER NOT NULL,
    "differenceCents" INTEGER NOT NULL,
    "note" TEXT,
    CONSTRAINT "cash_closings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cash_closings_totals_check" CHECK ("expectedTotalCents" >= 0 AND "countedTotalCents" >= 0 AND "differenceCents" = "countedTotalCents" - "expectedTotalCents"),
    CONSTRAINT "cash_closings_note_length" CHECK ("note" IS NULL OR char_length("note") <= 500),
    CONSTRAINT "cash_closings_period_order" CHECK ("periodStart" IS NULL OR "periodStart" <= "closedAt")
);
CREATE INDEX "cash_closings_companyId_closedAt_idx" ON "cash_closings"("companyId", "closedAt" DESC);

CREATE OR REPLACE FUNCTION cash_closings_bloqueia_alteracao() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'cash_closings é somente de inserção (% bloqueado)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER cash_closings_sem_update_delete BEFORE UPDATE OR DELETE ON "cash_closings" FOR EACH ROW EXECUTE FUNCTION cash_closings_bloqueia_alteracao();
CREATE TRIGGER cash_closings_sem_truncate BEFORE TRUNCATE ON "cash_closings" FOR EACH STATEMENT EXECUTE FUNCTION cash_closings_bloqueia_alteracao();

-- Em produção a API usa o papel limitado "upvo_app": só lê e acrescenta (mesma regra do log). Sem o papel (desenvolvimento, testes), não faz nada.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'upvo_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "cash_closings" FROM "upvo_app";
  END IF;
END
$$;
