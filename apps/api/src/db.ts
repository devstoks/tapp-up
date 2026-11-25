import { PrismaClient, type Prisma } from './generated/prisma/client.js'
import { PrismaPg } from '@prisma/adapter-pg'

export type Db = PrismaClient
/** Dentro de `db.$transaction(async (tx) => ...)`, `tx` é deste tipo. */
export type Tx = Prisma.TransactionClient

export function createPrisma(connectionString: string): Db {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
}
