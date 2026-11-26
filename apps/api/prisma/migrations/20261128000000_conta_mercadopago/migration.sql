-- Dia 3 (pagamentos): a conta do Mercado Pago DE CADA RESTAURANTE. O dinheiro vai direto para a conta dele; a UPVO nunca encosta.
-- Os segredos ficam CRIPTOGRAFADOS (AES-256-GCM, chave SECRETS_KEY do servidor): quem lesse só o banco (ou um backup) não leria o token.
-- Sem chave estrangeira para "companies", como as demais tabelas de empresa (a empresa mora no cadastro do servidor principal).
CREATE TABLE "payment_accounts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "companyId" UUID NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'MERCADOPAGO',
  "accessTokenEnc" TEXT NOT NULL,                       -- Access Token da aplicação do restaurante (APP_USR-...), criptografado
  "webhookSecretEnc" TEXT NOT NULL,                     -- "assinatura secreta" do webhook, criptografada (confere de quem veio o aviso)
  "terminalId" TEXT,                                    -- maquininha Point em modo PDV (ex.: NEWLAND_N950__N950NCB801293324)
  "tokenHint" TEXT NOT NULL,                            -- últimos 4 caracteres do token, só para o dono reconhecer qual conectou
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payment_accounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_accounts_provider" CHECK ("provider" = 'MERCADOPAGO'),
  CONSTRAINT "payment_accounts_terminal_length" CHECK ("terminalId" IS NULL OR char_length("terminalId") BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX "payment_accounts_companyId_key" ON "payment_accounts"("companyId");
