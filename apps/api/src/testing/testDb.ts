/**
 * Cria um banco NOVO e descartável para cada execução de teste, aplicando as migrations de verdade.
 * Assim os testes nunca encostam no banco de desenvolvimento e ainda provam que o SQL das migrations funciona.
 * Precisa de um Postgres acessível e de um usuário que possa criar bancos: TEST_DATABASE_URL (ex.: o do docker-compose.dev).
 */
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const MIGRATIONS = fileURLToPath(new URL('../../prisma/migrations/', import.meta.url))

export async function createTestDatabase(adminUrl: string) {
  const name = `upvo_test_${randomBytes(4).toString('hex')}`
  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  await admin.query(`CREATE DATABASE ${name}`)

  const url = new URL(adminUrl)
  url.pathname = `/${name}`
  const client = new pg.Client({ connectionString: url.toString() })
  await client.connect()
  for (const dir of readdirSync(MIGRATIONS).filter((d) => !d.endsWith('.toml')).sort()) {
    await client.query(readFileSync(`${MIGRATIONS}${dir}/migration.sql`, 'utf8'))
  }
  await client.end()

  return {
    url: url.toString(),
    async drop() {
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      await admin.end()
    },
  }
}
