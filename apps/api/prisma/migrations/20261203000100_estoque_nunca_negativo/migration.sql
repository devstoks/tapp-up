-- O saldo de um insumo NUNCA fica negativo.
--  1. (aplicação) o pedido só entra na fila se couber no estoque livre; 2. (aplicação) a baixa da cozinha nunca passa do saldo;
--  3. (aqui) o banco recusa qualquer lançamento que deixaria o saldo abaixo de zero, mesmo que um dia alguém esqueça as regras de cima.

-- A baixa "parcial" (faltou estoque depois do pedido entrar na fila) pode ser de zero: o lançamento com qty 0 é a prova de que o pedido já foi baixado.
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_sign";
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_sign" CHECK (
    ("kind" = 'ENTRY' AND "qty" > 0) OR ("kind" = 'LOSS' AND "qty" < 0) OR ("kind" = 'CONSUMPTION' AND "qty" <= 0) OR "kind" = 'COUNT'
);

CREATE OR REPLACE FUNCTION stock_movements_sem_saldo_negativo() RETURNS trigger AS $$
DECLARE
  atual bigint;
BEGIN
  IF NEW."qty" < 0 THEN
    SELECT COALESCE(SUM("qty"), 0) INTO atual FROM "stock_movements" WHERE "companyId" = NEW."companyId" AND "itemId" = NEW."itemId";
    IF atual + NEW."qty" < 0 THEN
      RAISE EXCEPTION 'O saldo do insumo não pode ficar negativo (saldo %, lançamento %).', atual, NEW."qty" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
-- Quem grava no livro segura o lockCompany (um lançamento por vez na empresa), então a soma lida aqui não muda no meio do caminho.
CREATE TRIGGER stock_movements_sem_saldo_negativo BEFORE INSERT ON "stock_movements" FOR EACH ROW EXECUTE FUNCTION stock_movements_sem_saldo_negativo();
