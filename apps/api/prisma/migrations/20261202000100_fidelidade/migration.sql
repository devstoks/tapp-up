-- Fidelidade por CARIMBOS (módulo 9 do mapa de engenharia).
--
--  programa (loyalty_programs) ..... uma linha por empresa: quantos carimbos formam um prêmio, qual é o prêmio e de quanto é o desconto.
--  cliente (loyalty_customers) ..... quem entrou no cartão: nome e WhatsApp, com o CONSENTIMENTO registrado (LGPD).
--  livro (loyalty_ledger) .......... todo carimbo, resgate, estorno e ajuste. O SALDO não é guardado: é a soma do livro
--                                    (mesma ideia do estoque e do caixa). O livro é somente de inserção (regra D4: nada é apagado).
--
-- Como o prêmio vira dinheiro: o resgate cria um pagamento do tipo PRÊMIO (REWARD) na comanda, então o total, o "falta pagar"
-- e a regra D3 (comanda paga = pagamentos aprovados cobrem o total) continuam intactos.
CREATE TYPE "LoyaltyKind" AS ENUM ('STAMP', 'REDEEM', 'REVERSAL', 'ADJUST');

CREATE TABLE "loyalty_programs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "stampsNeeded" INTEGER NOT NULL DEFAULT 10,        -- carimbos para ganhar um prêmio
    "rewardLabel" TEXT NOT NULL DEFAULT 'Café grátis', -- o que o cliente ganha (texto que aparece no cartão)
    "rewardCents" INTEGER NOT NULL DEFAULT 1000,       -- desconto aplicado na comanda ao resgatar (centavos)
    "minPurchaseCents" INTEGER NOT NULL DEFAULT 0,     -- consumo mínimo (sem a taxa) para a comanda valer um carimbo; 0 = qualquer valor
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "loyalty_programs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "loyalty_programs_stamps_range" CHECK ("stampsNeeded" BETWEEN 2 AND 50),
    CONSTRAINT "loyalty_programs_label_length" CHECK (char_length(btrim("rewardLabel")) BETWEEN 1 AND 60),
    CONSTRAINT "loyalty_programs_reward_range" CHECK ("rewardCents" BETWEEN 1 AND 1000000),
    CONSTRAINT "loyalty_programs_min_range" CHECK ("minPurchaseCents" BETWEEN 0 AND 1000000)
);
CREATE UNIQUE INDEX "loyalty_programs_companyId_key" ON "loyalty_programs"("companyId");

CREATE TABLE "loyalty_customers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,                      -- só dígitos com DDD (ex.: 21987654321); vira NULL quando o cliente é apagado (anonimizado)
    "tokenHash" TEXT,                  -- hash do "crachá" guardado no celular que criou o cartão (nunca o crachá em si)
    "claimUntil" TIMESTAMP(3),         -- o atendente liberou um aparelho novo até este horário (ver rota /unlock)
    "consentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consentVersion" TEXT NOT NULL,    -- qual texto de consentimento o cliente aceitou
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "anonymizedAt" TIMESTAMP(3),
    CONSTRAINT "loyalty_customers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "loyalty_customers_name_length" CHECK (char_length("name") BETWEEN 1 AND 40),
    CONSTRAINT "loyalty_customers_phone_format" CHECK ("phone" IS NULL OR "phone" ~ '^[0-9]{10,11}$'),
    -- apagado (LGPD) = sem telefone e sem crachá; não apagado = tem telefone
    CONSTRAINT "loyalty_customers_anonymized_consistent" CHECK (
        ("anonymizedAt" IS NULL AND "phone" IS NOT NULL) OR ("anonymizedAt" IS NOT NULL AND "phone" IS NULL AND "tokenHash" IS NULL)
    )
);
CREATE UNIQUE INDEX "loyalty_customers_id_companyId_key" ON "loyalty_customers"("id", "companyId");
-- Um telefone = um cartão por empresa (NULL, dos apagados, não colide).
CREATE UNIQUE INDEX "loyalty_customers_companyId_phone_key" ON "loyalty_customers"("companyId", "phone");
CREATE UNIQUE INDEX "loyalty_customers_companyId_tokenHash_key" ON "loyalty_customers"("companyId", "tokenHash");

-- A comanda pode estar ligada a um cartão (quem pediu o carimbo). Sem cartão = NULL = como sempre foi.
ALTER TABLE "tabs" ADD COLUMN "customerId" UUID;
ALTER TABLE "tabs" ADD CONSTRAINT "tabs_customerId_companyId_fkey" FOREIGN KEY ("customerId", "companyId") REFERENCES "loyalty_customers"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "tabs_customerId_idx" ON "tabs"("customerId");

-- Para o livro apontar para o pagamento PRÊMIO com a mesma regra de isolamento entre empresas das outras tabelas.
CREATE UNIQUE INDEX "payments_id_companyId_key" ON "payments"("id", "companyId");
-- No máximo UM prêmio aprovado por comanda (desfazer cancela o pagamento e libera de novo).
CREATE UNIQUE INDEX "payments_one_reward_per_tab" ON "payments"("tabId") WHERE "method" = 'REWARD' AND "status" = 'APPROVED';

CREATE TABLE "loyalty_ledger" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "kind" "LoyaltyKind" NOT NULL,
    "qty" INTEGER NOT NULL,            -- variação COM SINAL: carimbo +1, resgate −N, estorno do resgate +N, ajuste do dono ±
    "tabId" UUID,
    "paymentId" UUID,                  -- no resgate e no estorno: qual pagamento PRÊMIO
    "note" TEXT,
    "createdByUserId" UUID,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "loyalty_ledger_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "loyalty_ledger_qty_range" CHECK ("qty" BETWEEN -100000 AND 100000),
    CONSTRAINT "loyalty_ledger_sign" CHECK (
        ("kind" = 'STAMP' AND "qty" = 1) OR ("kind" = 'REDEEM' AND "qty" < 0) OR ("kind" = 'REVERSAL' AND "qty" > 0) OR ("kind" = 'ADJUST' AND "qty" <> 0)
    ),
    CONSTRAINT "loyalty_ledger_links" CHECK (
        ("kind" = 'STAMP' AND "tabId" IS NOT NULL AND "paymentId" IS NULL)
        OR ("kind" IN ('REDEEM', 'REVERSAL') AND "tabId" IS NOT NULL AND "paymentId" IS NOT NULL)
        OR ("kind" = 'ADJUST' AND "tabId" IS NULL AND "paymentId" IS NULL)
    ),
    CONSTRAINT "loyalty_ledger_adjust_needs_note" CHECK ("kind" <> 'ADJUST' OR char_length(btrim(coalesce("note", ''))) > 0),
    CONSTRAINT "loyalty_ledger_note_length" CHECK ("note" IS NULL OR char_length("note") <= 200),
    CONSTRAINT "loyalty_ledger_customerId_companyId_fkey" FOREIGN KEY ("customerId", "companyId") REFERENCES "loyalty_customers"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "loyalty_ledger_tabId_companyId_fkey" FOREIGN KEY ("tabId", "companyId") REFERENCES "tabs"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "loyalty_ledger_paymentId_companyId_fkey" FOREIGN KEY ("paymentId", "companyId") REFERENCES "payments"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "loyalty_ledger_companyId_customerId_createdAt_idx" ON "loyalty_ledger"("companyId", "customerId", "createdAt" DESC);
CREATE INDEX "loyalty_ledger_companyId_createdAt_idx" ON "loyalty_ledger"("companyId", "createdAt" DESC);
-- Cada comanda dá no máximo UM carimbo; cada prêmio é resgatado UMA vez e estornado no máximo UMA vez. O banco garante, mesmo se duas telas tocarem juntas.
CREATE UNIQUE INDEX "loyalty_ledger_one_stamp_per_tab" ON "loyalty_ledger"("tabId") WHERE "kind" = 'STAMP';
CREATE UNIQUE INDEX "loyalty_ledger_one_redeem_per_payment" ON "loyalty_ledger"("paymentId") WHERE "kind" = 'REDEEM';
CREATE UNIQUE INDEX "loyalty_ledger_one_reversal_per_payment" ON "loyalty_ledger"("paymentId") WHERE "kind" = 'REVERSAL';

CREATE OR REPLACE FUNCTION loyalty_ledger_bloqueia_alteracao() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'loyalty_ledger é somente de inserção (% bloqueado)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER loyalty_ledger_sem_update_delete BEFORE UPDATE OR DELETE ON "loyalty_ledger" FOR EACH ROW EXECUTE FUNCTION loyalty_ledger_bloqueia_alteracao();
CREATE TRIGGER loyalty_ledger_sem_truncate BEFORE TRUNCATE ON "loyalty_ledger" FOR EACH STATEMENT EXECUTE FUNCTION loyalty_ledger_bloqueia_alteracao();

-- Em produção a API usa o papel limitado "upvo_app": só lê e acrescenta ao livro. Sem o papel (desenvolvimento, testes), não faz nada.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'upvo_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "loyalty_ledger" FROM "upvo_app";
  END IF;
END
$$;
