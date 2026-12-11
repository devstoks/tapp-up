-- Cargo Gerente e o arquivo do ícone da aba (valores novos de enum ficam numa migração própria: só podem ser usados depois do COMMIT).
ALTER TYPE "StaffPosition" ADD VALUE IF NOT EXISTS 'MANAGER';
ALTER TYPE "StoredFileKind" ADD VALUE IF NOT EXISTS 'BRAND_FAVICON';
