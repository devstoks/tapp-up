-- Os nomes, um a um, das pessoas que cada celular disse representar ("Ana", "Bruno"). `tab_devices.name` continua guardando os mesmos nomes juntos
-- ("Ana e Bruno") para o atendente; a lista serve para a tela de entrada perguntar a quem chega depois: "você é uma destas pessoas da mesa, ou é uma nova?".
-- Celulares que já existiam ficam com a lista vazia (a tela então usa o `name`, como antes).
ALTER TABLE "tab_devices" ADD COLUMN "diners" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "tab_devices" ADD CONSTRAINT "tab_devices_diners_max" CHECK (cardinality("diners") <= 6);
