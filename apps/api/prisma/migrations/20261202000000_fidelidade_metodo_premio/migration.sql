-- Fidelidade, parte 1: uma nova forma de "pagamento" chamada PRÊMIO (REWARD).
-- Quando o cliente troca os carimbos por um desconto, o desconto entra na comanda como um pagamento do tipo PRÊMIO:
-- assim o cálculo do total e do "quanto falta pagar" continua exatamente o mesmo, e o relatório mostra quanto foi dado de desconto.
--
-- Fica sozinha neste arquivo de propósito: o Postgres não deixa usar um valor de enum na mesma transação em que ele foi criado.
-- A migração seguinte (20261202000100_fidelidade) já usa o valor.
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'REWARD';
