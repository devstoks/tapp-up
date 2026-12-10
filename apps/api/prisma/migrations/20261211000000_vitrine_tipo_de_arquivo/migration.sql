-- Vitrine (parte 1): novo tipo de arquivo, a imagem do banner promocional.
-- Fica numa migration só dele: o Postgres não deixa usar um valor de enum recém-criado na mesma transação.
ALTER TYPE "StoredFileKind" ADD VALUE IF NOT EXISTS 'PROMO_BANNER';
