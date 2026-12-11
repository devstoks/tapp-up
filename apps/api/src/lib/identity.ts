/** Identidade da empresa vista pelo admin dela: nicho e cor da marca (a que vale, a da UPVO e a que a própria empresa escolheu). */
import type { Db } from '../db.js'
import { BRAND_PRESETS, effectivePresetId, nicheByKey, nichePreview, presetById } from '../shared/identity.js'
import { loadBrand } from './brand.js'
import type { TenantContext } from './tenant.js'

export async function loadIdentity(db: Db, tenant: Pick<TenantContext, 'id' | 'niche' | 'brandPreset'>) {
  const s = await db.companySettings.findUnique({ where: { companyId: tenant.id }, select: { brandPreset: true } })
  const niche = nicheByKey(tenant.niche)
  return {
    niche: niche ? nichePreview(niche) : null,
    /** A cor que vale agora: a da empresa, senão a da UPVO. */
    presetId: effectivePresetId(s?.brandPreset, tenant.brandPreset),
    /** A que a própria empresa escolheu (nulo = ela não escolheu; vale a da UPVO). */
    companyPresetId: s?.brandPreset ?? null,
    upvoPresetId: tenant.brandPreset,
    presets: BRAND_PRESETS,
  }
}

/**
 * O mínimo que o navegador precisa ao abrir o endereço da empresa para já pintar tudo na cor certa (sem piscar a cor errada):
 * a cor que vale e o logo. É público (o cliente da mesa também vê as duas coisas), por isso não leva mais nada.
 */
export async function publicIdentity(db: Db, tenant: Pick<TenantContext, 'id' | 'brandPreset'>) {
  const [s, brand] = await Promise.all([
    db.companySettings.findUnique({ where: { companyId: tenant.id }, select: { brandPreset: true } }),
    loadBrand(db, tenant.id),
  ])
  const p = presetById(effectivePresetId(s?.brandPreset, tenant.brandPreset))
  return { presetId: p.id, main: p.main, deep: p.deep, soft: p.soft, night: p.night, night2: p.night2, logoUrl: brand.logo ? `/api/tenant/media/${brand.logo.fileName}` : null, faviconUrl: brand.favicon ? `/api/tenant/media/${brand.favicon.fileName}` : null }
}
