import { PrismaClient, type Prisma } from './generated/prisma/client.js'
import { PrismaPg } from '@prisma/adapter-pg'

export type Db = PrismaClient
/** Dentro de `db.$transaction(async (tx) => ...)`, `tx` é deste tipo. */
export type Tx = Prisma.TransactionClient

/**
 * Quantas conexões a API abre com o banco ao mesmo tempo. O padrão da biblioteca era 10, e nos testes de carga as consultas
 * ficavam na FILA esperando conexão livre (até 1,8 s num "SELECT 1"), com o banco folgado. 25 cabe com folga no limite do
 * Postgres (100). Ajustável por DB_POOL_MAX no .env da API.
 */
export const DB_POOL_MAX = Math.max(2, Math.min(90, Number(process.env.DB_POOL_MAX) || 25))

export function createPrisma(connectionString: string, max = DB_POOL_MAX): Db {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max }) })
}
