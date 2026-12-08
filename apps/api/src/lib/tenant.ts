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
import { z } from 'zod'
import type { Db } from '../db.js'
import type { Config } from '../env.js'
import { resolveHost } from '../shared/catalog.js'
import { DEFAULT_PRESET_ID } from '../shared/identity.js'
import { HttpError } from './errors.js'

export type TenantContext = {
  id: string
  slug: string
  name: string
  status: 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED' | 'CANCELED'
  storageQuotaMb: number
  /** Chaves dos recursos ligados. */
  features: string[]
  /** Tipo de negócio (shared/identity.ts); nulo = ainda não definido. */
  niche: string | null
  /** Cor da marca definida pela UPVO (id de preset). A empresa pode escolher outra no painel dela. */
  brandPreset: string
}

declare global {
  namespace Express {
    interface Request {
      tenant?: TenantContext
    }
  }
}

/** Como descobrir os dados de uma empresa pelo slug. Muda conforme o papel do servidor (principal ou secundário). */
export type TenantLoader = (slug: string) => Promise<TenantContext | null>

/**
 * Servidor principal: lê direto do banco. Empresa que mora em OUTRO servidor não é atendida aqui
 * (devolve "não encontrada"), para que um DNS ainda apontando para cá nunca mostre dados desatualizados.
 */
export function localTenantLoader(db: Db): TenantLoader {
  return async (slug) => {
    const c = await db.company.findUnique({
      where: { slug },
      include: { features: { where: { enabled: true }, select: { featureKey: true } }, server: { select: { isPrimary: true } } },
    })
    if (!c || !c.server.isPrimary) return null
    return { id: c.id, slug: c.slug, name: c.name, status: c.status, storageQuotaMb: c.storageQuotaMb, features: c.features.map((f) => f.featureKey), niche: c.niche ?? null, brandPreset: c.brandPreset ?? DEFAULT_PRESET_ID }
  }
}

const remoteSchema = z.object({
  id: z.string(), slug: z.string(), name: z.string(),
  status: z.enum(['ONBOARDING', 'ACTIVE', 'SUSPENDED', 'CANCELED']),
  storageQuotaMb: z.number(), features: z.array(z.string()),
  // Servidor central mais antigo não manda estes dois: valem os padrões (nada quebra durante uma atualização em etapas).
  niche: z.string().nullable().optional().transform((v) => v ?? null),
  brandPreset: z.string().optional().transform((v) => v ?? DEFAULT_PRESET_ID),
})

/**
 * Servidor secundário: pergunta ao painel central (com a chave do servidor). Respostas:
 *  - 200 → dados da empresa; 404 → a empresa não mora neste servidor (ou não existe)
 *  - 401/403 → chave revogada ou errada: o servidor é tratado como desligado (nenhuma empresa é atendida) e isso aparece no log
 *  - qualquer outra falha (rede, central fora do ar) → erro; o cache então segue servindo o último valor conhecido.
 */
export function remoteTenantLoader(cfg: Config, fetchImpl: typeof fetch = fetch): TenantLoader {
  return async (slug) => {
    let res: Awaited<ReturnType<typeof fetch>>
    try {
      res = await fetchImpl(`${cfg.controlUrl}/api/node/tenants/${encodeURIComponent(slug)}`, {
        headers: { authorization: `Bearer ${cfg.nodeToken}` },
        signal: AbortSignal.timeout(4000),
      })
    } catch {
      throw new HttpError(503, 'Serviço temporariamente indisponível. Tente em instantes.', 'CONTROL_UNAVAILABLE')
    }
    if (res.status === 404) return null
    if (res.status === 401 || res.status === 403) {
      console.error('[servidor] o painel central recusou a chave deste servidor (revogada, trocada ou servidor desativado). Nenhuma empresa será atendida até corrigir o NODE_TOKEN.')
      return null
    }
    if (!res.ok) throw new HttpError(503, 'Serviço temporariamente indisponível. Tente em instantes.', 'CONTROL_UNAVAILABLE')
    const parsed = remoteSchema.safeParse(await res.json().catch(() => null))
    if (!parsed.success) throw new HttpError(503, 'Serviço temporariamente indisponível. Tente em instantes.', 'CONTROL_UNAVAILABLE')
    return parsed.data
  }
}

/**
 * Cache curto (15 s): todo acesso de cliente consulta isto. Se a fonte (banco ou painel central) falhar, serve o valor
 * antigo em vez de derrubar o cardápio (regra: quanto mais perto do atendimento, mais tolerante a falhas).
 */
export class TenantCache {
  private map = new Map<string, { at: number; value: TenantContext | null }>()
  constructor(private load: TenantLoader, private ttlMs = 15_000) {}

  invalidate(slug?: string) {
    if (slug) this.map.delete(slug)
    else this.map.clear()
  }

  async get(slug: string, now = Date.now()): Promise<TenantContext | null> {
    const hit = this.map.get(slug)
    if (hit && now - hit.at < this.ttlMs) return hit.value
    try {
      const value = await this.load(slug)
      this.map.set(slug, { at: now, value })
      return value
    } catch (err) {
      if (hit) {
        console.warn('[tenant] fonte indisponível; servindo cache antigo de', slug)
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
