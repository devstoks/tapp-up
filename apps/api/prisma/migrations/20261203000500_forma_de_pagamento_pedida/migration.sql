-- "Como você quer pagar?": ao pedir a conta o cliente diz se paga a mesa toda ou cada um o seu, e em que forma (Pix, débito, crédito, dinheiro).
-- É só um aviso para o atendente chegar à mesa com a coisa certa; o pagamento de verdade continua sendo registrado por ele. Some quando a comanda é reaberta.
CREATE TYPE "BillMethod" AS ENUM ('PIX', 'DEBIT', 'CREDIT', 'CASH');
CREATE TYPE "BillScope" AS ENUM ('TABLE', 'INDIVIDUAL');
ALTER TABLE "tabs" ADD COLUMN "billMethod" "BillMethod", ADD COLUMN "billScope" "BillScope";
