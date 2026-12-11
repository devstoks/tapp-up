/**
 * Logo e banner da loja (a tela inicial do cliente: "banner + botão do Cardápio").
 *
 * São arquivos como as fotos de produto: mesma pasta da empresa, mesma checagem de tipo pelos primeiros bytes, e entram na
 * MESMA cota de 5 GB (a soma de stored_files.bytes). A diferença: não pertencem a um produto, e a empresa tem no máximo UM de cada.
 * Enviar outro substitui o anterior (o arquivo velho sai do disco depois que o novo foi gravado no banco).
 */
import type { Config } from '../env.js'
import type { Db, Tx } from '../db.js'
import { HttpError } from './errors.js'
import { removeFiles, sniffImage, writeImage } from './files.js'
import { assertQuota, lockCompany } from './storageUsage.js'

/** Logo, foto da loja e ícone da aba do navegador (favicon; sem ele, a aba usa o logo). */
export const BRAND_KINDS = { logo: 'BRAND_LOGO', banner: 'BRAND_BANNER', favicon: 'BRAND_FAVICON' } as const
export type BrandKind = keyof typeof BRAND_KINDS
export const isBrandKind = (v: unknown): v is BrandKind => v === 'logo' || v === 'banner' || v === 'favicon'

/** Os arquivos da marca (ou null onde ainda não há). */
export async function loadBrand(q: Db | Tx, companyId: string) {
  const rows = await q.storedFile.findMany({ where: { companyId, kind: { in: ['BRAND_LOGO', 'BRAND_BANNER', 'BRAND_FAVICON'] } }, select: { kind: true, fileName: true, bytes: true } })
  const pick = (k: 'BRAND_LOGO' | 'BRAND_BANNER' | 'BRAND_FAVICON') => rows.find((r) => r.kind === k) ?? null
  return { logo: pick('BRAND_LOGO'), banner: pick('BRAND_BANNER'), favicon: pick('BRAND_FAVICON') }
}

/** Grava (ou troca) o logo/banner. Devolve o nome do arquivo novo e o do antigo (para o chamador apagar do disco, se houve). */
export async function saveBrandImage(db: Db, cfg: Config, tenant: { id: string; storageQuotaMb: number }, kind: BrandKind, data: Buffer) {
  const sniffed = sniffImage(data)
  if (!sniffed) throw new HttpError(415, 'Esse arquivo não parece ser uma imagem JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')
  let written: string | null = null
  try {
    return await db.$transaction(async (tx) => {
      await lockCompany(tx, tenant.id)
      const old = await tx.storedFile.findFirst({ where: { companyId: tenant.id, kind: BRAND_KINDS[kind] }, select: { id: true, fileName: true } })
      if (old) await tx.storedFile.delete({ where: { id: old.id } }) // a cota é conferida SEM o arquivo antigo: trocar não pode estourar por causa dele
      await assertQuota(tx, tenant.id, tenant.storageQuotaMb, data.length)
      written = await writeImage(cfg, tenant.id, data, sniffed.ext)
      const file = await tx.storedFile.create({ data: { companyId: tenant.id, kind: BRAND_KINDS[kind], fileName: written, mime: sniffed.mime, bytes: data.length, productId: null, position: 0 } })
      return { file, replaced: old?.fileName ?? null }
    }, { timeout: 15_000 })
  } catch (err) {
    if (written) await removeFiles(cfg, tenant.id, [written]) // a transação desfez o registro: não deixa o arquivo órfão no disco
    throw err
  }
}

/** Remove o logo/banner. Devolve o nome do arquivo apagado (ou null se não havia). */
export async function deleteBrandImage(db: Db, tenantId: string, kind: BrandKind): Promise<string | null> {
  return db.$transaction(async (tx) => {
    await lockCompany(tx, tenantId)
    const old = await tx.storedFile.findFirst({ where: { companyId: tenantId, kind: BRAND_KINDS[kind] }, select: { id: true, fileName: true } })
    if (!old) return null
    await tx.storedFile.delete({ where: { id: old.id } })
    return old.fileName
  })
}
