import 'dotenv/config'
import { createApp } from './app.js'
import { createPrisma } from './db.js'
import { loadConfig } from './env.js'
import { startHeartbeat } from './lib/heartbeat.js'
import { allCompaniesUsage, startUsageRefresh } from './lib/storageUsage.js'

const cfg = loadConfig()
const db = createPrisma(cfg.databaseUrl)
const { app, ctx } = createApp(db, cfg)

const server = app.listen(cfg.port, () => {
  ctx.loadTests.target = `http://127.0.0.1:${cfg.port}` // o robô de carga chama a própria API por aqui
  console.log(`[api] ouvindo na porta ${cfg.port} (${cfg.isProd ? 'produção' : 'desenvolvimento'}) · domínio base: ${cfg.baseDomain} · papel: ${cfg.role === 'node' ? `servidor secundário (central: ${cfg.controlUrl})` : 'servidor principal'}`)
})
if (cfg.role === 'node') startHeartbeat(cfg, () => allCompaniesUsage(db))
else startUsageRefresh(db)

async function shutdown(signal: string) {
  console.log(`[api] ${signal}: encerrando com calma...`)
  if (ctx.loadTests.running) ctx.loadTests.stop(ctx.loadTests.running.id, null)
  ctx.events.closeAll() // telas ao vivo (SSE) não terminam sozinhas; sem isto o servidor esperaria até o limite de 10 s
  server.close(async () => {
    await db.$disconnect()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
