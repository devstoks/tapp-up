/**
 * Resolução da empresa (tenant) pelo endereço.
 *
 *   cafecentral.tapp.com.br  →  Host = "cafecentral.tapp.com.br"  →  slug "cafecentral"  →  linha em `companies`
 *
 * O nginx repassa o Host original, então a API sempre sabe qual empresa está sendo acessada.
 * O slug NUNCA vem do corpo da requisição nem de parâmetro do navegador: só do Host (e, em desenvolvimento,
 * do cabeçalho x-tenant-slug para testar sem DNS).
 */
import type { NextFunction, Request, Response } from 'express'
import type { Db } from '../db.js'
import type { Config } from '../env.js'
import { resolveHost } from '../shared/catalog.js'
import { HttpError } from './errors.js'

export type TenantContext = {
  id: string
  slug: string
  name: string
  status: 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED' | 'CANCELED'
  storageQuotaMb: number
  /** Chaves dos recursos ligados. */
  features: string[]
}

declare global {
  namespace Express {
    interface Request {
      tenant?: TenantContext
    }
  }
}

/**
 * Cache curto (15 s): todo acesso de cliente consulta isto. Se o banco falhar, serve o valor antigo em vez de
 * derrubar o cardápio (regra: quanto mais perto do atendimento, mais tolerante a falhas).
 */
export class TenantCache {
  private map = new Map<string, { at: number; value: TenantContext | null }>()
  constructor(private db: Db, private ttlMs = 15_000) {}

  invalidate(slug?: string) {
    if (slug) this.map.delete(slug)
    else this.map.clear()
  }

  async get(slug: string, now = Date.now()): Promise<TenantContext | null> {
    const hit = this.map.get(slug)
    if (hit && now - hit.at < this.ttlMs) return hit.value
    try {
      const c = await this.db.company.findUnique({
        where: { slug },
        include: { features: { where: { enabled: true }, select: { featureKey: true } } },
      })
      const value: TenantContext | null = c
        ? { id: c.id, slug: c.slug, name: c.name, status: c.status, storageQuotaMb: c.storageQuotaMb, features: c.features.map((f) => f.featureKey) }
        : null
      this.map.set(slug, { at: now, value })
      return value
    } catch (err) {
      if (hit) {
        console.warn('[tenant] banco indisponível; servindo cache antigo de', slug)
        return hit.value
      }
      throw err
    }
  }
}

/** Qual empresa está sendo acessada? (Host em produção; cabeçalho de teste só fora de produção.) */
export function tenantSlugFromRequest(req: Request, cfg: Config): string | null {
  if (!cfg.isProd) {
    const dev = req.get('x-tenant-slug')
    if (dev) return dev.toLowerCase()
  }
  const t = resolveHost(req.get('host'), cfg)
  return t.kind === 'tenant' ? t.slug : null
}

export function tenantMiddleware(cache: TenantCache, cfg: Config) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const slug = tenantSlugFromRequest(req, cfg)
    if (!slug) throw new HttpError(404, 'Endereço não reconhecido.', 'TENANT_NOT_FOUND')
    const tenant = await cache.get(slug)
    if (!tenant) throw new HttpError(404, 'Estabelecimento não encontrado.', 'TENANT_NOT_FOUND')
    req.tenant = tenant
    next()
  }
}

/**
 * Barra empresa suspensa ou cancelada. A mensagem não revela o motivo (cobrança) a quem só está lendo o cardápio.
 * ATENÇÃO para quem for portar a V1: webhooks de pagamento NÃO devem usar este filtro. Um pagamento já feito
 * precisa ser registrado mesmo que a empresa tenha sido suspensa um minuto antes.
 */
export function requireActiveTenant(req: Request, _res: Response, next: NextFunction) {
  const t = req.tenant
  if (!t) throw new HttpError(404, 'Estabelecimento não encontrado.', 'TENANT_NOT_FOUND')
  if (t.status === 'SUSPENDED' || t.status === 'CANCELED') {
    throw new HttpError(403, 'Este estabelecimento está temporariamente indisponível.', 'TENANT_SUSPENDED')
  }
  next()
}

/** Barra a rota quando o recurso (flag) está desligado para a empresa. */
export function requireFeature(key: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.tenant?.features.includes(key)) throw new HttpError(404, 'Recurso não disponível para esta empresa.', 'FEATURE_OFF')
    next()
  }
}
