-- Cargos da equipe (Cozinha / Balcão / Garçom) e fluxo "pedido passa pelo balcão". Migração só de acréscimo: nada existente muda de comportamento.
CREATE TYPE "StaffPosition" AS ENUM ('KITCHEN', 'COUNTER', 'WAITER');

ALTER TABLE "company_users" ADD COLUMN "position" "StaffPosition";
-- Quem já era funcionário continua com exatamente o que tinha: o cargo Balcão é o funcionário de antes.
UPDATE "company_users" SET "position" = 'COUNTER' WHERE "role" = 'STAFF';
-- Só funcionário tem cargo; dono não (ele vê tudo).
ALTER TABLE "company_users" ADD CONSTRAINT "company_users_position_only_staff" CHECK ("position" IS NULL OR "role" = 'STAFF');

ALTER TABLE "company_settings" ADD COLUMN "ordersViaCounter" BOOLEAN NOT NULL DEFAULT false;

-- Pedidos já existentes foram direto para a cozinha: marcam o envio no momento em que chegaram.
ALTER TABLE "orders" ADD COLUMN "sentToKitchenAt" TIMESTAMP(3);
UPDATE "orders" SET "sentToKitchenAt" = "createdAt";
