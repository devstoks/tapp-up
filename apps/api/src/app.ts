import cookieParser from 'cookie-parser'
import express, { Router, type NextFunction, type Request, type Response } from 'express'
import helmet from 'helmet'
import type { Db } from './db.js'
import type { Config } from './env.js'
import { requireUser } from './lib/auth.js'
import { HttpError, errorHandler } from './lib/errors.js'
import { requireCompanyUser } from './lib/companyAuth.js'
import { requireAreaAccess } from './lib/access.js'
import { localControl, remoteControl, type Control } from './lib/control.js'
import { EventHub } from './lib/events.js'
import { LiveCache } from './lib/liveCache.js'
import { publicIdentity } from './lib/identity.js'
import { LoginGuard } from './lib/limiter.js'
import { TenantCache, localTenantLoader, remoteTenantLoader, requireActiveTenant, tenantMiddleware } from './lib/tenant.js'
import { auditRoutes } from './routes/audit.js'
import { loadTestRoutes } from './routes/loadTests.js'
import { loadTestRemoteRoutes } from './routes/loadTestRemote.js'
import { LoadTestRunner } from './lib/loadtest/runner.js'
import { authRoutes } from './routes/auth.js'
import { chargeRoutes } from './routes/charges.js'
import { companyRoutes } from './routes/companies.js'
import { platformDemoRoutes } from './routes/platformDemo.js'
import { nodeRoutes } from './routes/node.js'
import { serverRoutes } from './routes/servers.js'
import { overviewRoutes } from './routes/overview.js'
import { teamRoutes } from './routes/team.js'
import { tenantAdminRoutes } from './routes/tenantAdmin.js'
import { tenantDeviceRoutes } from './routes/tenantDevices.js'
import { tenantAuthRoutes } from './routes/tenantAuth.js'
import { tenantAccessRoutes } from './routes/tenantAccess.js'
import { tenantMenuRoutes } from './routes/tenantMenu.js'
import { tenantOnboardingRoutes } from './routes/tenantOnboarding.js'
import { tenantOrderRoutes } from './routes/tenantOrders.js'
import { tenantOptionsRoutes } from './routes/tenantOptions.js'
import { tenantVitrineRoutes } from './routes/tenantVitrine.js'
import { mercadoPagoWebhookRoutes, tenantPaymentRoutes } from './routes/tenantPayments.js'
import { tenantPublicRoutes } from './routes/tenantPublic.js'
import { tenantReviewRoutes } from './routes/tenantReviews.js'
import { tenantReportRoutes } from './routes/tenantReports.js'
import { tenantCashRoutes } from './routes/tenantCash.js'
import { tenantLoyaltyRoutes } from './routes/tenantLoyalty.js'
import { tenantStockRoutes } from './routes/tenantStock.js'
import { tenantSettingsRoutes } from './routes/tenantSettings.js'
import { tenantStaffRoutes } from './routes/tenantStaff.js'
import { tenantHistoryRoutes } from './routes/tenantHistory.js'
import { FEATURE_CATALOG, PERMISSIONS, ROLE_PRESETS, resolveHost } from './shared/catalog.js'
import { BRAND_PRESETS, NICHES, nichePreview } from './shared/identity.js'

export type Ctx = { db: Db; cfg: Config; guard: LoginGuard; tenants: TenantCache; control: Control; events: EventHub; loadTests: LoadTestRunner; cache: LiveCache }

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

/** Só para testes: troca o jeito de o servidor secundário falar com o central (nos testes não há DNS). */
export type Deps = { controlFetch?: typeof fetch; /** Só para testes: troca a conversa com o Mercado Pago por um Mercado Pago de mentira. */ mpFetch?: typeof fetch }

export function createApp(db: Db, cfg: Config, deps: Deps = {}) {
  const loader = cfg.role === 'node' ? remoteTenantLoader(cfg, deps.controlFetch) : localTenantLoader(db)
  const control = cfg.role === 'node' ? remoteControl(cfg, deps.controlFetch) : localControl(db)
  const tenants = new TenantCache(loader)
  const events = new EventHub()
  const ctx: Ctx = { db, cfg, guard: new LoginGuard(), tenants, control, events, loadTests: new LoadTestRunner(db, cfg, events, tenants), cache: new LiveCache(events) }
  const app = express()
  app.set('trust proxy', cfg.trustProxy)
  app.use(helmet())
  // Robô de carga no computador de alguém: rotas próprias (lotes maiores que 100 kb), só no principal e no endereço do painel.
  if (cfg.role === 'main') {
    app.use('/api/loadtest-remote', (req, _res, next) => {
      if (resolveHost(req.get('host'), cfg).kind !== 'panel') throw new HttpError(404, 'Não encontrado.', 'NOT_FOUND')
      next()
    }, loadTestRemoteRoutes(ctx))
  }
  app.use(express.json({ limit: '100kb' }))
  // Chamada de um robô no computador (com a chave do teste que está rodando, numa cópia de teste daquele teste): vale o
  // endereço de internet simulado do "celular", senão os limites por endereço (login, entrar na mesa) achariam que é uma pessoa só.
  // Em qualquer outro caso o cabeçalho é ignorado: ninguém consegue trocar o próprio endereço numa empresa de verdade.
  app.use((req, _res, next) => {
    const k = req.get('x-loadtest-key')
    if (k) {
      const ip = req.get('x-loadtest-ip')
      if (ip && /^[0-9a-f.:]{3,45}$/i.test(ip) && ctx.loadTests.remoteIpOk(req.get('host'), k)) Object.defineProperty(req, 'ip', { value: ip, configurable: true, enumerable: true })
    }
    next()
  })
  app.use(cookieParser())
  // O Postgres não aceita o caractere nulo (\u0000) em texto: sem esta barreira, qualquer campo livre (observação, nome, comentário...)
  // com esse caractere virava erro 500 e entrava no log. Aqui vira 400 com mensagem clara, para TODAS as rotas de uma vez.
  app.use((req, _res, next) => {
    if (req.body && typeof req.body === 'object' && JSON.stringify(req.body).includes('\\u0000')) {
      throw new HttpError(400, 'O texto enviado tem um caractere inválido. Apague e digite de novo.', 'VALIDATION')
    }
    next()
  })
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
    // Só em desenvolvimento: o cabeçalho x-tenant-slug (o Vite o coloca com DEV_TENANT) escolhe a empresa quando o celular abre o IP do computador, que não tem subdomínio.
    const devSlug = cfg.isProd ? null : req.get('x-tenant-slug')?.trim().toLowerCase() || null
    const target = devSlug ? ({ kind: 'tenant', slug: devSlug } as const) : resolveHost(req.get('host'), cfg)
    const brand = cfg.brand
    // Servidor secundário não tem painel: o painel só existe no principal.
    if (target.kind === 'panel') return res.json({ surface: cfg.role === 'main' ? 'panel' : 'unknown', brand })
    if (target.kind === 'tenant') {
      const t = await ctx.tenants.get(target.slug)
      if (!t) return res.json({ surface: 'unknown', brand })
      const live = t.status === 'ACTIVE' || t.status === 'ONBOARDING'
      const identity = live ? await publicIdentity(db, t) : null
      return res.json({ surface: 'tenant', brand, tenant: { slug: t.slug, name: t.name, status: t.status, features: live ? t.features : [], identity } })
    }
    res.json({ surface: 'unknown', brand })
  })

  // ── Lado do restaurante (cada rota daqui em diante usa tenantMiddleware) ──
  const tenantApi = Router()
  tenantApi.use(tenantMiddleware(ctx.tenants, cfg))
  // Aviso de pagamento do Mercado Pago: ANTES do filtro de empresa suspensa (pagamento já feito precisa ser registrado sempre).
  tenantApi.use('/webhooks', mercadoPagoWebhookRoutes(ctx, deps))
  tenantApi.use(requireActiveTenant)
  tenantApi.get('/info', (req, res) => {
    const t = req.tenant!
    res.json({ slug: t.slug, name: t.name, status: t.status, features: t.features })
  })
  // Público (sem login): cardápio, mesa e fotos.
  tenantApi.use(tenantPublicRoutes(ctx))
  // Pedidos do cliente na mesa (entrar, pedir, ver a comanda, pedir a conta): sem login, identificado pelo cookie do aparelho.
  tenantApi.use(tenantOrderRoutes(ctx))
  // Entrar / ativar o acesso do dono.
  tenantApi.use('/auth', tenantAuthRoutes(ctx))
  // Admin do restaurante: precisa de login da EMPRESA (cookie próprio, preso à empresa do endereço).
  const admin = Router()
  admin.use(requireCompanyUser(db, cfg))
  // Equipe e acessos: cada rota pertence a uma área; quem não tem a área leva 403. Ver lib/access.ts.
  admin.use(requireAreaAccess(db))
  // Cache ao vivo (lib/liveCache.ts): alteração no painel da casa (cardápio, mesas, ajustes, vitrine, estoque...) vence tudo o
  // que está guardado da empresa ao terminar. O movimento do dia (pedidos, comandas, chamados) publica avisos certeiros da
  // mesa/comanda e não precisa disso (senão cada "pronto" da cozinha venceria a comanda de todas as mesas).
  admin.use((req, res, next) => {
    if (req.method !== 'GET' && !/^\/(orders|tabs|calls)(\/|$)/.test(req.path)) { const id = req.tenant!.id; res.once('finish', () => ctx.cache.onEvent(id, { type: 'admin.write' })) }
    next()
  })
  admin.use(tenantAccessRoutes(ctx))
  admin.use(tenantMenuRoutes(ctx))
  admin.use(tenantOptionsRoutes(ctx))
  admin.use(tenantVitrineRoutes(ctx))
  admin.use(tenantSettingsRoutes(ctx))
  admin.use(tenantStaffRoutes(ctx))
  admin.use(tenantHistoryRoutes(ctx))
  admin.use(tenantReviewRoutes(ctx))
  admin.use(tenantReportRoutes(ctx))
  admin.use(tenantCashRoutes(ctx))
  admin.use(tenantStockRoutes(ctx))
  admin.use(tenantLoyaltyRoutes(ctx))
  admin.use(tenantPaymentRoutes(ctx, deps))
  admin.use(tenantAdminRoutes(ctx))
  admin.use(tenantOnboardingRoutes(ctx))
  admin.use(tenantDeviceRoutes(ctx))
  tenantApi.use('/admin', admin)
  app.use('/api/tenant', tenantApi)

  // ── Painel da UPVO e consultas dos servidores secundários: só no servidor principal, só no endereço do painel ──
  if (cfg.role === 'main') {
    const onlyPanelHost = (req: Request, _res: Response, next: NextFunction) => {
      if (resolveHost(req.get('host'), cfg).kind !== 'panel') throw new HttpError(404, 'Não encontrado.', 'NOT_FOUND')
      next()
    }

    const platform = Router()
    platform.use(onlyPanelHost)
    platform.use('/auth', authRoutes(ctx))
    const secured = Router()
    secured.use(requireUser(db, cfg))
    // Mudança feita no painel da UPVO (logo, recursos, situação, empresas): o cache ao vivo das empresas vence inteiro (é raro).
    secured.use((req, res, next) => { if (req.method !== 'GET') res.once('finish', () => ctx.cache.bumpAll()); next() })
    secured.get('/meta', (_req, res) => {
      res.json({ brand: cfg.brand, permissions: PERMISSIONS, roles: ROLE_PRESETS, features: FEATURE_CATALOG, niches: NICHES.map(nichePreview), brandPresets: BRAND_PRESETS })
    })
    secured.use('/overview', overviewRoutes(ctx))
    secured.use('/companies', companyRoutes(ctx))
    secured.use('/companies', platformDemoRoutes(ctx)) // modo demonstração (remover: docs/20-modo-demonstracao.md)
    secured.use('/servers', serverRoutes(ctx))
    secured.use(chargeRoutes(ctx))
    secured.use('/team', teamRoutes(ctx))
    secured.use('/audit', auditRoutes(ctx))
    secured.use('/load-tests', loadTestRoutes(ctx)) // robô de carga (painel → Testes)
    platform.use(secured)
    app.use('/api/platform', platform)

    app.use('/api/node', onlyPanelHost, nodeRoutes(ctx))
  }

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Não encontrado.', 'NOT_FOUND')))
  app.use(errorHandler)
  return { app, ctx }
}
