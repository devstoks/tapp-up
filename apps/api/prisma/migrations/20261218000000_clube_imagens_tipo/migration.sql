-- Novo tipo de arquivo: a imagem enviada para o carrossel do Clube de fidelidade (Vitrine -> Clube).
-- (O valor novo só pode ser usado na migração seguinte: o Postgres não deixa usar na mesma transação em que nasce.)
ALTER TYPE "StoredFileKind" ADD VALUE 'LOYALTY_IMAGE';
