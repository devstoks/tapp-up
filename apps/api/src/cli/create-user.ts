/**
 * Cria uma conta da UPVO pelo terminal (necessário para a PRIMEIRA conta, antes de existir alguém para logar).
 *   npm run user:create -- --handle matt --name "Matheus" --email matt@upvo.com.br --role OWNER
 * Mostra uma senha temporária UMA vez. No primeiro acesso a pessoa é obrigada a trocá-la.
 */
import 'dotenv/config'
import { createPrisma } from '../db.js'
import { loadConfig } from '../env.js'
import { writeAudit } from '../lib/audit.js'
import { generatePassword, hashPassword } from '../lib/passwords.js'
import { ROLES, ROLE_PRESETS, type Role } from '../shared/catalog.js'
import { parseArgs } from './args.js'

const { flags } = parseArgs(process.argv.slice(2))
const handle = (flags.handle ?? '').toLowerCase().replace(/^@/, '')
const role = (flags.role ?? 'OWNER').toUpperCase() as Role

if (!/^[a-z][a-z0-9_]{1,19}$/.test(handle) || !flags.name || !flags.email || !ROLES.includes(role)) {
  console.error('Uso: npm run user:create -- --handle matt --name "Matheus" --email voce@exemplo.com --role OWNER')
  console.error(`Papéis: ${ROLES.join(', ')}`)
  process.exit(1)
}

const cfg = loadConfig()
const db = createPrisma(cfg.databaseUrl)
const temporaryPassword = generatePassword()

try {
  const passwordHash = await hashPassword(temporaryPassword)
  const user = await db.$transaction(async (tx) => {
    const u = await tx.platformUser.create({
      data: { handle, name: flags.name!, email: flags.email!.toLowerCase(), role, permissions: ROLE_PRESETS[role].permissions, passwordHash },
    })
    await writeAudit(tx, { action: 'team.user_created', actor: null, summary: `Conta @${u.handle} (${ROLE_PRESETS[role].label}) criada pelo terminal`, details: { role } })
    return u
  })
  console.log(`\nConta criada: @${user.handle} (${ROLE_PRESETS[role].label})`)
  console.log(`Senha temporária (aparece só agora, troque no primeiro acesso): ${temporaryPassword}\n`)
} catch (e) {
  console.error('Não consegui criar a conta:', e instanceof Error ? e.message : e)
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
