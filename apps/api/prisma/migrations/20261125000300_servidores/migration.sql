-- Vários servidores (VPS) gerenciados por UM painel. Cada empresa mora em exatamente um servidor.
-- O servidor "principal" (onde roda o painel) é criado aqui; todas as empresas existentes ficam nele.

-- CreateTable
CREATE TABLE "servers" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "publicHost" TEXT,
    "tokenHash" TEXT,
    "tokenCreatedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "lastSeenVersion" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "servers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "servers_slug_key" ON "servers"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "servers_tokenHash_key" ON "servers"("tokenHash");

-- Só pode existir UM servidor principal (índice parcial: o Prisma não consegue descrever isto no schema).
CREATE UNIQUE INDEX "servers_one_primary" ON "servers" ((true)) WHERE "isPrimary";

-- O servidor principal já nasce cadastrado (sem chave: ele não consulta a si mesmo por HTTP).
INSERT INTO "servers" ("id", "slug", "name", "isPrimary", "updatedAt")
VALUES (gen_random_uuid(), 'principal', 'Servidor principal', true, CURRENT_TIMESTAMP);

-- Cada empresa aponta para o servidor onde mora. As que já existem ficam no principal.
ALTER TABLE "companies" ADD COLUMN "serverId" UUID;
UPDATE "companies" SET "serverId" = (SELECT "id" FROM "servers" WHERE "isPrimary");
ALTER TABLE "companies" ALTER COLUMN "serverId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "companies_serverId_idx" ON "companies"("serverId");

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "servers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
