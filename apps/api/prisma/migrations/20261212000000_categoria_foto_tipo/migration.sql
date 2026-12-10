-- Cardápio novo (parte 1): novo tipo de arquivo, a foto da categoria (atalho com foto no Cardápio do cliente).
-- Fica numa migration só dele: o Postgres não deixa usar um valor de enum recém-criado na mesma transação.
ALTER TYPE "StoredFileKind" ADD VALUE IF NOT EXISTS 'CATEGORY_IMAGE';
