import cookieParser from 'cookie-parser'
import express, { Router, type NextFunction, type Request, type Response } from 'express'
import helmet from 'helmet'
import type { Db } from './db.js'
import type { Config } from './env.js'
import { requireUser } from './lib/auth.js'
import { HttpError, errorHandler } from './lib/errors.js'
import { LoginGuard } from './lib/limiter.js'
import { TenantCache, requireActiveTenant, tenantMiddleware } from './lib/tenant.js'
import { auditRoutes } from './routes/audit.js'
import { authRoutes } from './routes/auth.js'
import { chargeRoutes } from './routes/charges.js'
import { companyRoutes } from './routes/companies.js'
import { overviewRoutes } from './routes/overview.js'
import { teamRoutes } from './routes/team.js'
import { FEATURE_CATALOG, PERMISSIONS, ROLE_PRESETS, resolveHost } from './shared/catalog.js'

export type Ctx = { db: Db; cfg: Config; guard: LoginGuard; tenants: TenantCache }

/**
 * Defesa contra CSRF (outro site mandando o navegador do usuário fazer uma ação):
 * se o navegador informa de onde veio (Origin), tem que ser o mesmo endereço que está sendo acessado.
 * Soma-se ao cookie SameSite=Lax. Ferramentas sem navegador (terminal, testes) não enviam Origin e passam.
 */
function sameOriginOnly(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
  const origin = req.get('origin')
  if (origin) {
    let ok = false
    try {
      ok = new URL(origin).host === req.get('host')
    } catch {
      ok = false
    }
    if (!ok) throw new HttpError(403, 'Origem não permitida.', 'BAD_ORIGIN')
  }
  next()
}

export function createApp(db: Db, cfg: Config) {
  const ctx: Ctx = { db, cfg, guard: new LoginGuard(), tenants: new TenantCache(db) }
  const app = express()
  app.set('trust proxy', cfg.trustProxy)
  app.use(helmet())
  app.use(express.json({ limit: '100kb' }))
  app.use(cookieParser())
  app.use(sameOriginOnly)

  // ── Saúde (para o Docker e para o monitoramento externo) ──
  app.get('/api/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`
      res.json({ ok: true })
    } catch {
      res.status(503).json({ ok: false })
    }
  })

  // ── Qual "cara" mostrar: painel da UPVO ou cardápio de uma empresa? (decidido pelo endereço) ──
  app.get('/api/public/surface', async (req, res) => {
    const target = resolveHost(req.get('host'), cfg)
    const brand = cfg.brand
    if (target.kind === 'panel') return res.json({ surface: 'panel', brand })
    if (target.kind === 'tenant') {
      const t = await ctx.tenants.get(target.slug)
      if (!t) return res.json({ surface: 'unknown', brand })
      const live = t.status === 'ACTIVE' || t.status === 'ONBOARDING'
      return res.json({ surface: 'tenant', brand, tenant: { slug: t.slug, name: t.name, status: t.status, features: live ? t.features : [] } })
    }
    res.json({ surface: 'unknown', brand })
  })

  // ── Lado do restaurante (cada rota daqui em diante usa tenantMiddleware) ──
  const tenantApi = Router()
  tenantApi.use(tenantMiddleware(ctx.tenants, cfg), requireActiveTenant)
  tenantApi.get('/info', (req, res) => {
    const t = req.tenant!
    res.json({ slug: t.slug, name: t.name, status: t.status, features: t.features })
  })
  app.use('/api/tenant', tenantApi)

  // ── Painel da UPVO: só responde no endereço do painel (painel.<domínio>) ──
  const platform = Router()
  platform.use((req, _res, next) => {
    if (resolveHost(req.get('host'), cfg).kind !== 'panel') throw new HttpError(404, 'Não encontrado.', 'NOT_FOUND')
    next()
  })
  platform.use('/auth', authRoutes(ctx))
  const secured = Router()
  secured.use(requireUser(db, cfg))
  secured.get('/meta', (_req, res) => {
    res.json({ brand: cfg.brand, permissions: PERMISSIONS, roles: ROLE_PRESETS, features: FEATURE_CATALOG })
  })
  secured.use('/overview', overviewRoutes(ctx))
  secured.use('/companies', companyRoutes(ctx))
  secured.use(chargeRoutes(ctx))
  secured.use('/team', teamRoutes(ctx))
  secured.use('/audit', auditRoutes(ctx))
  platform.use(secured)
  app.use('/api/platform', platform)

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Não encontrado.', 'NOT_FOUND')))
  app.use(errorHandler)
  return { app, ctx }
}
