-- v46: custo e compra dos insumos.
--  purchaseLabel ........ como o insumo é comprado ("pacote 1 kg", "caixa com 12"). Só texto, para a lista de compras.
--  purchaseQty .......... quanto vem em UMA embalagem, na unidade-base (1 kg = 1000 g).
--  purchaseCostCents .... quanto custa UMA embalagem, em centavos. Custo por g/ml/un = custo ÷ quantidade da embalagem.
--  targetQty ............ até quanto repor quando o insumo estiver baixo (nível "cheio"). 0 = usar o dobro do mínimo.
-- Tudo é opcional: quem não informa continua usando o estoque como antes (sem custo, sem margem).
ALTER TABLE "stock_items" ADD COLUMN "purchaseLabel" TEXT;
ALTER TABLE "stock_items" ADD COLUMN "purchaseQty" INTEGER;
ALTER TABLE "stock_items" ADD COLUMN "purchaseCostCents" INTEGER;
ALTER TABLE "stock_items" ADD COLUMN "targetQty" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_purchase_qty_range" CHECK ("purchaseQty" IS NULL OR "purchaseQty" BETWEEN 1 AND 1000000000);
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_purchase_cost_range" CHECK ("purchaseCostCents" IS NULL OR "purchaseCostCents" BETWEEN 0 AND 100000000);
-- custo sem tamanho de embalagem não dá para dividir (e o contrário não tem utilidade)
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_purchase_pair" CHECK (("purchaseQty" IS NULL) = ("purchaseCostCents" IS NULL));
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_purchase_label_length" CHECK ("purchaseLabel" IS NULL OR char_length("purchaseLabel") BETWEEN 1 AND 40);
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_target_range" CHECK ("targetQty" BETWEEN 0 AND 1000000000);
