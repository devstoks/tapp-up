-- Estoque por FICHA TÉCNICA.
--  insumos (stock_items) ........ o que a casa compra e gasta: café, leite, farinha, copo. Cada um tem uma unidade-base (g, ml ou un).
--  ficha técnica (recipe_lines) . quanto de cada insumo UMA unidade de um produto gasta (ex.: 1 cappuccino = 18 g de café + 180 ml de leite).
--  livro (stock_movements) ...... toda entrada, perda, contagem e baixa automática. O SALDO não é guardado: é a soma do livro.
--                                 Assim o saldo nunca "descola" do histórico (não existe número para ficar errado), e cada
--                                 mudança tem data, motivo e quem fez. O livro é somente de inserção (regra D4: nada é apagado).
-- Quantidades são sempre INTEIROS na unidade-base (gramas, mililitros, unidades): sem decimais, sem erro de arredondamento.
CREATE TYPE "StockUnit" AS ENUM ('G', 'ML', 'UN');
CREATE TYPE "StockMovementKind" AS ENUM ('ENTRY', 'LOSS', 'COUNT', 'CONSUMPTION');

CREATE TABLE "stock_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "unit" "StockUnit" NOT NULL,
    "minQty" INTEGER NOT NULL DEFAULT 0, -- abaixo (ou igual) disto o insumo aparece como "baixo"; 0 = sem alerta
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "stock_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_items_name_length" CHECK (char_length("name") BETWEEN 1 AND 60),
    CONSTRAINT "stock_items_min_range" CHECK ("minQty" BETWEEN 0 AND 1000000000)
);
CREATE UNIQUE INDEX "stock_items_id_companyId_key" ON "stock_items"("id", "companyId");
-- Dois "Leite" na mesma casa só confundem a ficha técnica (maiúscula e minúscula contam como o mesmo nome).
CREATE UNIQUE INDEX "stock_items_companyId_name_key" ON "stock_items"("companyId", lower("name"));

CREATE TABLE "recipe_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "qty" INTEGER NOT NULL, -- quanto UMA unidade do produto gasta, na unidade-base do insumo
    CONSTRAINT "recipe_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recipe_lines_qty_range" CHECK ("qty" > 0 AND "qty" <= 100000000),
    -- apagar o produto leva a ficha junto; um insumo que está em ficha não pode ser apagado
    CONSTRAINT "recipe_lines_productId_companyId_fkey" FOREIGN KEY ("productId", "companyId") REFERENCES "products"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recipe_lines_itemId_companyId_fkey" FOREIGN KEY ("itemId", "companyId") REFERENCES "stock_items"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "recipe_lines_productId_itemId_key" ON "recipe_lines"("productId", "itemId");
CREATE INDEX "recipe_lines_itemId_idx" ON "recipe_lines"("itemId");

CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "companyId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "kind" "StockMovementKind" NOT NULL,
    "qty" INTEGER NOT NULL, -- variação COM SINAL: entrada positiva, perda e baixa negativas, contagem pela diferença encontrada
    "orderId" UUID, -- só na baixa automática: de qual pedido saiu
    "note" TEXT,
    "createdByUserId" UUID,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_movements_qty_range" CHECK ("qty" BETWEEN -1000000000 AND 1000000000),
    CONSTRAINT "stock_movements_sign" CHECK (
        ("kind" = 'ENTRY' AND "qty" > 0) OR ("kind" = 'LOSS' AND "qty" < 0) OR ("kind" = 'CONSUMPTION' AND "qty" < 0) OR "kind" = 'COUNT'
    ),
    CONSTRAINT "stock_movements_order_only_for_consumption" CHECK (("kind" = 'CONSUMPTION') = ("orderId" IS NOT NULL)),
    CONSTRAINT "stock_movements_loss_needs_note" CHECK ("kind" <> 'LOSS' OR char_length(btrim(coalesce("note", ''))) > 0),
    CONSTRAINT "stock_movements_note_length" CHECK ("note" IS NULL OR char_length("note") <= 200),
    CONSTRAINT "stock_movements_itemId_companyId_fkey" FOREIGN KEY ("itemId", "companyId") REFERENCES "stock_items"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stock_movements_orderId_companyId_fkey" FOREIGN KEY ("orderId", "companyId") REFERENCES "orders"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "stock_movements_companyId_itemId_createdAt_idx" ON "stock_movements"("companyId", "itemId", "createdAt" DESC);
-- A baixa de um pedido acontece UMA vez por insumo: se o pedido voltar um passo e avançar de novo, ou duas telas tocarem juntas, o banco recusa a segunda.
CREATE UNIQUE INDEX "stock_movements_one_consumption_per_order_item" ON "stock_movements"("orderId", "itemId") WHERE "kind" = 'CONSUMPTION';

CREATE OR REPLACE FUNCTION stock_movements_bloqueia_alteracao() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'stock_movements é somente de inserção (% bloqueado)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER stock_movements_sem_update_delete BEFORE UPDATE OR DELETE ON "stock_movements" FOR EACH ROW EXECUTE FUNCTION stock_movements_bloqueia_alteracao();
CREATE TRIGGER stock_movements_sem_truncate BEFORE TRUNCATE ON "stock_movements" FOR EACH STATEMENT EXECUTE FUNCTION stock_movements_bloqueia_alteracao();

-- Em produção a API usa o papel limitado "upvo_app": só lê e acrescenta ao livro. Sem o papel (desenvolvimento, testes), não faz nada.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'upvo_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "stock_movements" FROM "upvo_app";
  END IF;
END
$$;
