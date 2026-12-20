-- Estoque das OPÇÕES e dos COMBOS (v43/v44).
--  option_choice_lines ... o que uma opção escolhida soma (+) ou tira (−) do que o produto já gasta (bacon extra +30 g; sem queijo −20 g).
--  option_choices.usesProductId ... a opção gasta a ficha técnica de OUTRO produto (a bebida do combo).
--  option_choices.scaleBps ........ tamanho: gasta uma porcentagem da ficha do produto (10000 = 100%).
--  product_components ... combo fixo: o produto leva N unidades de outro produto (um nível).
-- Tudo é aditivo: opção sem ficha continua não baixando nada, como antes.

ALTER TABLE "option_choices" ADD COLUMN "scaleBps" INTEGER NOT NULL DEFAULT 10000;
ALTER TABLE "option_choices" ADD COLUMN "usesProductId" UUID;
ALTER TABLE "option_choices" ADD CONSTRAINT "option_choices_scale_range" CHECK ("scaleBps" >= 1000 AND "scaleBps" <= 1000000);

CREATE TABLE "option_choice_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "choiceId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "qty" INTEGER NOT NULL, -- com sinal: positivo gasta a mais, negativo deixa de gastar
    CONSTRAINT "option_choice_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "option_choice_lines_qty_range" CHECK ("qty" <> 0 AND "qty" >= -100000000 AND "qty" <= 100000000),
    CONSTRAINT "option_choice_lines_choiceId_companyId_fkey" FOREIGN KEY ("choiceId", "companyId") REFERENCES "option_choices"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "option_choice_lines_itemId_companyId_fkey" FOREIGN KEY ("itemId", "companyId") REFERENCES "stock_items"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "option_choice_lines_choiceId_itemId_key" ON "option_choice_lines"("choiceId", "itemId");
CREATE INDEX "option_choice_lines_itemId_idx" ON "option_choice_lines"("itemId");

CREATE TABLE "product_components" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "componentProductId" UUID NOT NULL,
    "qty" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "product_components_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_components_qty_range" CHECK ("qty" >= 1 AND "qty" <= 99),
    CONSTRAINT "product_components_not_self" CHECK ("productId" <> "componentProductId"),
    CONSTRAINT "product_components_productId_companyId_fkey" FOREIGN KEY ("productId", "companyId") REFERENCES "products"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "product_components_componentProductId_companyId_fkey" FOREIGN KEY ("componentProductId", "companyId") REFERENCES "products"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "product_components_productId_componentProductId_key" ON "product_components"("productId", "componentProductId");
CREATE INDEX "product_components_componentProductId_idx" ON "product_components"("componentProductId");
