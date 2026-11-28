-- Fidelidade POR PESSOA da mesa: a comanda pode ter vários cartões (um por pessoa), e cada pessoa que tem cartão ganha o próprio carimbo.
--
-- A "pessoa" não vira tabela: ela é calculada dos nomes dos celulares e do "para quem" dos itens (ver lib/members.ts). Aqui só fica o
-- vínculo pessoa → cartão. `tabs.customerId` continua existindo como o PRIMEIRO cartão ligado (o celular do cliente só liga um, como antes).
CREATE TABLE "tab_member_cards" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "tabId" UUID NOT NULL,
    "memberKey" TEXT NOT NULL,        -- nome sem acento e em minúsculas ("maria"), ou "d:<id do celular>" se a pessoa não deu nome
    "memberName" TEXT NOT NULL,       -- como o nome aparece na tela
    "customerId" UUID NOT NULL,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "tab_member_cards_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tab_member_cards_key_length" CHECK (char_length("memberKey") BETWEEN 1 AND 80),
    CONSTRAINT "tab_member_cards_name_length" CHECK (char_length(btrim("memberName")) BETWEEN 1 AND 80),
    CONSTRAINT "tab_member_cards_tabId_companyId_fkey" FOREIGN KEY ("tabId", "companyId") REFERENCES "tabs"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "tab_member_cards_customerId_companyId_fkey" FOREIGN KEY ("customerId", "companyId") REFERENCES "loyalty_customers"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
-- Uma pessoa tem um cartão na comanda, e um cartão não aparece em duas pessoas da mesma comanda.
CREATE UNIQUE INDEX "tab_member_cards_companyId_tabId_memberKey_key" ON "tab_member_cards"("companyId", "tabId", "memberKey");
CREATE UNIQUE INDEX "tab_member_cards_companyId_tabId_customerId_key" ON "tab_member_cards"("companyId", "tabId", "customerId");
CREATE INDEX "tab_member_cards_customerId_idx" ON "tab_member_cards"("customerId");

-- Antes: UM carimbo por comanda. Agora: um carimbo por comanda POR CARTÃO (cada pessoa com cartão ganha o seu).
DROP INDEX "loyalty_ledger_one_stamp_per_tab";
CREATE UNIQUE INDEX "loyalty_ledger_one_stamp_per_tab_and_customer" ON "loyalty_ledger"("tabId", "customerId") WHERE "kind" = 'STAMP';
