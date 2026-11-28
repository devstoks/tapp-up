-- "Para quem é?": quando duas ou mais pessoas pedem pelo mesmo celular, cada item leva o nome de quem vai consumir.
-- A cozinha e o atendente passam a ver o nome, e o ticket médio por pessoa fica certo. Vazio = pedido de quem está no celular.
ALTER TABLE "order_items" ADD COLUMN "dinerName" TEXT;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_diner_name_len" CHECK ("dinerName" IS NULL OR (char_length(btrim("dinerName")) BETWEEN 1 AND 40));
