/**
 * Copiar uma empresa inteira para uma empresa nova: cardápio (com as escolhas), fotos (logo, capa, ícone, produtos,
 * opções, categorias), banners, vitrines, ordem do cardápio, ajustes, recursos, programa de fidelidade e mesas.
 *
 * Usado em dois lugares:
 *  - a cópia de teste do robô de carga (lib/loadtest/sandbox.ts) — escondida, só existe para o robô;
 *  - "Gerar empresas" / "Clonar" no painel (routes/companies.ts) — empresas de teste que aparecem na lista.
 *
 * Nada da empresa de origem é alterado. Pedidos, comandas, clientes, avaliações, caixa e estoque NÃO vão junto
 * (a cópia começa vazia, como uma casa que acabou de abrir). As fotos não gastam espaço: no disco são o mesmo arquivo
 * com outro nome (link), e nenhuma foto é alterada depois de gravada.
 */
import { randomBytes } from 'node:crypto'
import { copyFile, link, mkdir, unlink } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Db } from '../db.js'
import type { Config } from '../env.js'
import { HttpError } from './errors.js'
import { at, writeAudit, type Actor } from './audit.js'
import { companyDir, FILE_NAME_RE } from './files.js'

/** Recursos que a cópia NÃO herda: o estoque marcaria produtos como esgotados no meio do teste; as maquininhas pedem aparelho de verdade. */
export const SEM_COPIA = new Set(['stock', 'pos_on_terminal', 'pos_forward'])
export const MAX_MESAS = 300
const code = () => randomBytes(9).toString('base64url')

export type CopyOptions = {
  /** sandbox = cópia do robô de carga (escondida); clone = empresa de teste gerada no painel (aparece em Empresas). */
  kind: 'sandbox' | 'clone'
  slug: string
  name: string
  /** Quantas mesas a cópia ganha. Vazio = as mesmas da empresa de origem. */
  mesas?: number
  actor: Actor | null
  ip?: string
}

/** Copia uma empresa inteira (cardápio, fotos, vitrine, ajustes, mesas) para uma empresa nova. */
export async function copyCompany(db: Db, cfg: Config, sourceId: string, o: CopyOptions) {
  const source = await db.company.findUnique({ where: { id: sourceId }, include: { features: true } })
  if (!source) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
  const actor = o.actor, ip = o.ip
  const [settings, categories, tables, program, files, banners, showcases] = await Promise.all([
    db.companySettings.findUnique({ where: { companyId: source.id } }),
    db.category.findMany({
      where: { companyId: source.id }, orderBy: { position: 'asc' },
      include: { products: { where: { active: true }, include: { optionGroups: { include: { choices: { where: { active: true } } } } } } },
    }),
    db.cafeTable.count({ where: { companyId: source.id, deactivatedAt: null } }),
    db.loyaltyProgram.findUnique({ where: { companyId: source.id } }),
    db.storedFile.findMany({ where: { companyId: source.id, kind: { not: 'LOYALTY_IMAGE' } } }), // as imagens do carrossel do Clube não vão para a cópia (a linha que as usa não é copiada)
    db.banner.findMany({ where: { companyId: source.id } }),
    db.showcase.findMany({ where: { companyId: source.id } }),
  ])
  if (!categories.some((c) => c.products.length)) throw new HttpError(409, 'Esta empresa ainda não tem produtos no cardápio: o robô não teria o que pedir.', 'CONFLICT')

  // id da empresa real → id da cópia (para as fotos, banners, vitrines e a ordem do cardápio apontarem para as coisas certas)
  const cat = new Map<string, string>(), prod = new Map<string, string>(), choice = new Map<string, string>(), ban = new Map<string, string>(), vit = new Map<string, string>()
  const novoId = (m: Map<string, string>, id: string) => { const n = crypto.randomUUID(); m.set(id, n); return n }
  for (const c of categories) {
    novoId(cat, c.id)
    for (const p of c.products) { novoId(prod, p.id); for (const g of p.optionGroups) for (const ch of g.choices) novoId(choice, ch.id) }
  }
  for (const b of banners) novoId(ban, b.id)
  for (const v of showcases) novoId(vit, v.id)

  const id = crypto.randomUUID()
  // Fotos: só as que continuam valendo na cópia (produto ativo, opção ativa...).
  // Vídeos ficam de fora: a cópia é para teste e não precisa duplicar vídeo no R2 (o cardápio mostra as fotos).
  const fotos = files.filter((f) =>
    f.kind !== 'PRODUCT_VIDEO' && FILE_NAME_RE.test(f.fileName)
    && (!f.productId || prod.has(f.productId)) && (!f.choiceId || choice.has(f.choiceId))
    && (!f.bannerId || ban.has(f.bannerId)) && (!f.categoryId || cat.has(f.categoryId)))
  const copiadas = await copiarFotos(cfg, source.id, id, fotos.map((f) => f.fileName))

  try {
    return await db.$transaction(async (tx) => {
      const c = await tx.company.create({
        data: {
          id, serverId: source.serverId, slug: o.slug, name: o.name.slice(0, 80),
          status: 'ACTIVE', basePriceCents: 0, niche: source.niche, brandPreset: source.brandPreset,
          tablesCount: o.mesas ?? source.tablesCount, storageQuotaMb: source.storageQuotaMb,
          ...(o.kind === 'sandbox'
            ? { isLoadTest: true, loadTestOfId: source.id, notes: `Cópia de teste de ${source.name} (${source.slug}) para o robô de carga.` }
            : { isClone: true, cloneOfId: source.id, notes: `Empresa de teste gerada a partir de ${source.name} (${source.slug}).` }),
        },
      })
      const feats = source.features.filter((f) => f.enabled && !SEM_COPIA.has(f.featureKey))
      if (feats.length) await tx.companyFeature.createMany({ data: feats.map((f) => ({ companyId: c.id, featureKey: f.featureKey, enabled: true, priceCents: 0 })) })
      for (const k of categories) {
        await tx.category.create({ data: { id: cat.get(k.id)!, companyId: c.id, name: k.name, featured: k.featured, position: k.position, iconKey: k.iconKey, iconTone: k.iconTone } })
        for (const p of k.products) {
          await tx.product.create({
            data: { id: prod.get(p.id)!, companyId: c.id, categoryId: cat.get(k.id)!, name: p.name, description: p.description, priceCents: p.priceCents, prepMinMinutes: p.prepMinMinutes, prepMaxMinutes: p.prepMaxMinutes, servesMin: p.servesMin, servesMax: p.servesMax },
          })
          for (const g of p.optionGroups) {
            const ng = await tx.optionGroup.create({ data: { companyId: c.id, productId: prod.get(p.id)!, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, position: g.position } })
            if (g.choices.length) await tx.optionChoice.createMany({ data: g.choices.map((ch) => ({ id: choice.get(ch.id)!, companyId: c.id, groupId: ng.id, name: ch.name, priceDeltaCents: ch.priceDeltaCents, position: ch.position })) })
          }
        }
      }
      // A ordem do Cardápio ("s:<vitrine>" / "c:<categoria>") passa a apontar para as vitrines e categorias da cópia.
      const layout = (settings?.menuLayout ?? []).map((k) => {
        const [t, ref] = [k.slice(0, 2), k.slice(2)]
        const n = t === 's:' ? vit.get(ref) : t === 'c:' ? cat.get(ref) : undefined
        return n ? t + n : null
      }).filter((k): k is string => !!k)
      if (settings) {
        const { id: _id, companyId: _c, updatedAt: _u, rolePerms, menuLayout: _m, ...rest } = settings
        // Sem impressora na cópia. Na do robô a mesa sempre abre sozinha (ele faz o papel do cliente); o resto é igual à casa.
        await tx.companySettings.create({
          data: { ...rest, menuLayout: layout, rolePerms: rolePerms ?? undefined, companyId: c.id, autoPrintOrders: false, printTickets: false, setupCompletedAt: new Date(), ...(o.kind === 'sandbox' ? { staffOpensTables: false } : {}) },
        })
      } else {
        await tx.companySettings.create({ data: { companyId: c.id, setupCompletedAt: new Date() } })
      }
      if (banners.length) {
        await tx.banner.createMany({
          data: banners.map((b) => ({
            id: ban.get(b.id)!, companyId: c.id, placement: b.placement, title: b.title, text: b.text, ctaLabel: b.ctaLabel, action: b.action,
            // um banner que leva a um produto/categoria que não veio (inativo) vira banner sem ação
            productId: b.productId ? prod.get(b.productId) ?? null : null, categoryId: b.categoryId ? cat.get(b.categoryId) ?? null : null,
            url: b.url, active: b.active, position: b.position, startsOn: b.startsOn, endsOn: b.endsOn,
            aboveCategoryId: b.aboveCategoryId ? cat.get(b.aboveCategoryId) ?? null : null,
          })).map((b) => ((b.action === 'PRODUCT' && !b.productId) || (b.action === 'CATEGORY' && !b.categoryId) ? { ...b, action: 'NONE' as const } : b)),
        })
      }
      if (showcases.length) {
        await tx.showcase.createMany({
          data: showcases.map((v) => ({ id: vit.get(v.id)!, companyId: c.id, kind: v.kind, title: v.title, mode: v.mode, productIds: v.productIds.map((p) => prod.get(p)).filter((p): p is string => !!p), active: v.active, position: v.position })),
        })
      }
      const fotosOk = fotos.filter((f) => copiadas.has(f.fileName))
      if (fotosOk.length) {
        await tx.storedFile.createMany({
          data: fotosOk.map((f) => ({
            companyId: c.id, kind: f.kind, fileName: copiadas.get(f.fileName)!, mime: f.mime, bytes: f.bytes, position: f.position,
            productId: f.productId ? prod.get(f.productId)! : null, choiceId: f.choiceId ? choice.get(f.choiceId)! : null,
            bannerId: f.bannerId ? ban.get(f.bannerId)! : null, categoryId: f.categoryId ? cat.get(f.categoryId)! : null,
          })),
        })
      }
      const nMesas = Math.min(MAX_MESAS, Math.max(1, o.mesas ?? (tables || source.tablesCount || 10)))
      await tx.cafeTable.createMany({ data: Array.from({ length: nMesas }, (_, i) => ({ companyId: c.id, number: String(i + 1), qrCode: code(), nfcCode: code() })) })
      const hasLoyalty = feats.some((f) => f.featureKey === 'loyalty')
      if (program || hasLoyalty) {
        await tx.loyaltyProgram.create({
          data: { companyId: c.id, active: hasLoyalty, stampsNeeded: program?.stampsNeeded ?? 10, rewardLabel: program?.rewardLabel ?? 'Prêmio', rewardCents: program?.rewardCents ?? 1000, minPurchaseCents: program?.minPurchaseCents ?? 0 },
        })
      }
      await writeAudit(tx, {
        action: o.kind === 'sandbox' ? 'loadtest.sandbox_created' : 'company.cloned', actor, company: c, ip,
        summary: o.kind === 'sandbox'
          ? `${at(actor)} criou a cópia de teste ${c.slug} de ${source.name} para o robô de carga`
          : `${at(actor)} gerou a empresa de teste ${c.name} (${c.slug}) a partir de ${source.name}, com ${nMesas} mesas`,
        details: { sourceId: source.id, mesas: nMesas, fotos: fotosOk.length, banners: banners.length, vitrines: showcases.length },
      })
      return c
    }, { timeout: 60_000 })
  } catch (e) {
    // Não deu para criar a cópia: as fotos que já tinham sido ligadas saem do disco.
    await Promise.all([...copiadas.values()].map((n) => unlink(join(companyDir(cfg, id), n)).catch(() => {})))
    throw e
  }
}

/**
 * Leva as fotos para a pasta da cópia com nomes novos. Usa link (o mesmo arquivo no disco, sem gastar espaço); se o
 * disco não deixar, copia. Foto que sumiu do disco é pulada. Devolve nome antigo → nome novo.
 */
async function copiarFotos(cfg: Config, fromId: string, toId: string, names: string[]) {
  const out = new Map<string, string>()
  if (!names.length) return out
  const dest = companyDir(cfg, toId)
  await mkdir(dest, { recursive: true })
  for (const n of names) {
    const novo = `${randomBytes(16).toString('hex')}${extname(n)}`
    const de = join(companyDir(cfg, fromId), n), para = join(dest, novo)
    try {
      await link(de, para)
    } catch {
      try { await copyFile(de, para) } catch { continue }
    }
    out.set(n, novo)
  }
  return out
}

