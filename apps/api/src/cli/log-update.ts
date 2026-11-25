/**
 * Registra uma atualização no log (ex.: depois de subir um deploy):
 *   npm run log:update -- --as matt "Corrigi o bug visual na lista de empresas"
 *   npm run log:update -- --as fit --company cafecentral "Liguei o estoque a pedido do cliente"
 */
import 'dotenv/config'
import { createPrisma } from '../db.js'
import { loadConfig } from '../env.js'
import { writeAudit } from '../lib/audit.js'
import { parseArgs } from './args.js'

const { flags, rest } = parseArgs(process.argv.slice(2))
const handle = (flags.as ?? '').toLowerCase().replace(/^@/, '')
const message = rest.join(' ').trim()

if (!handle || message.length < 3) {
  console.error('Uso: npm run log:update -- --as matt [--company slug] "o que foi feito"')
  process.exit(1)
}

const db = createPrisma(loadConfig().databaseUrl)
try {
  const user = await db.platformUser.findUnique({ where: { handle } })
  if (!user || !user.active) throw new Error(`Não existe conta ativa @${handle}.`)
  const company = flags.company ? await db.company.findUnique({ where: { slug: flags.company }, select: { id: true, slug: true } }) : null
  if (flags.company && !company) throw new Error(`Empresa "${flags.company}" não encontrada.`)
  await db.$transaction((tx) =>
    writeAudit(tx, { kind: 'NOTE', action: 'note.update', actor: { id: user.id, handle: user.handle }, company, summary: `@${user.handle}: ${message.slice(0, 300)}` }),
  )
  console.log(`Registrado: @${user.handle}: ${message}`)
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
