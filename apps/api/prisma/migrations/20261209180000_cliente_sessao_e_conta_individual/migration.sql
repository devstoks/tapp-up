-- Celular que encerrou a visita (fechou o "obrigado" ou leu o QR/NFC de novo): a comanda paga deixa de reaparecer para ele.
ALTER TABLE "tab_devices" ADD COLUMN "leftAt" TIMESTAMP(3);

-- "Pagar só a minha parte": aviso por celular, sem mudar o estado da comanda (os outros continuam pedindo).
ALTER TABLE "tab_devices" ADD COLUMN "billRequestedAt" TIMESTAMP(3);
ALTER TABLE "tab_devices" ADD COLUMN "billMethod" "BillMethod";
