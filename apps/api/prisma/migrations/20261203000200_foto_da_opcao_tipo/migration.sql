-- Foto de cada opção do produto (ex.: a foto do "Grande"). Este passo só cria o tipo novo: o Postgres não deixa usar um valor de enum
-- na mesma transação em que ele nasce, então o vínculo e a regra de forma ficam na migração seguinte.
ALTER TYPE "StoredFileKind" ADD VALUE 'OPTION_IMAGE';
