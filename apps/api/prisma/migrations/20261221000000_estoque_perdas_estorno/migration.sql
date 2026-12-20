-- v45: perda com TIPO e cancelamento de pedido que já gastou insumo.
--  lossType ..... por que a perda aconteceu (venceu, quebrou, erro de preparo, pedido cancelado, outro). Só em perdas; perdas antigas ficam sem tipo.
--  reversal ..... a ENTRADA que devolve ao estoque o que um pedido cancelado tinha gasto (estorno). Não é compra: os relatórios de reposição a ignoram.
-- O livro continua somente de inserção: cancelar nunca apaga a baixa original, acrescenta o estorno (e, se o pedido já estava feito, a perda).
CREATE TYPE "StockLossType" AS ENUM ('EXPIRED', 'BROKEN', 'PREP_ERROR', 'CANCELED_ORDER', 'OTHER');

ALTER TABLE "stock_movements" ADD COLUMN "lossType" "StockLossType";
ALTER TABLE "stock_movements" ADD COLUMN "reversal" BOOLEAN NOT NULL DEFAULT false;

-- O pedido só aparece no lançamento da baixa, do estorno e da perda por cancelamento.
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_order_only_for_consumption";
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_order_link" CHECK (
    ("kind" = 'CONSUMPTION' AND "orderId" IS NOT NULL)
 OR ("kind" <> 'CONSUMPTION' AND ("orderId" IS NULL OR "reversal" OR COALESCE("lossType" = 'CANCELED_ORDER', false)))
);
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_loss_type_only_loss" CHECK ("lossType" IS NULL OR "kind" = 'LOSS');
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_reversal_only_entry" CHECK (NOT "reversal" OR ("kind" = 'ENTRY' AND "orderId" IS NOT NULL));
-- Um pedido é estornado uma vez por insumo (e a perda por cancelamento também).
CREATE UNIQUE INDEX "stock_movements_one_reversal_per_order_item" ON "stock_movements"("orderId", "itemId") WHERE "reversal";
CREATE UNIQUE INDEX "stock_movements_one_cancel_loss_per_order_item" ON "stock_movements"("orderId", "itemId") WHERE "lossType" = 'CANCELED_ORDER';
