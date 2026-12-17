-- Vídeo curto do prato (até 15 s), guardado no Cloudflare R2 quando configurado (ou no disco do servidor).
-- (O novo tipo entra sozinho nesta migração: o Postgres só deixa USAR um valor novo de enum depois que ele foi gravado.)
ALTER TYPE "StoredFileKind" ADD VALUE IF NOT EXISTS 'PRODUCT_VIDEO';
ALTER TABLE "stored_files" ADD COLUMN "location" TEXT NOT NULL DEFAULT 'local';
ALTER TABLE "stored_files" ADD COLUMN "durationMs" INTEGER;
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_location_check" CHECK ("location" IN ('local', 'r2'));
