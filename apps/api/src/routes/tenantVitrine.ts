/**
 * Admin do restaurante: VITRINE do app do cliente — os banners (Início e Cardápio) e as fileiras de produtos
 * ("Mais vendidos", "Novidades", personalizadas). Quem pode mexer: dono e balcão (como o cardápio); Cozinha e Garçom não alcançam (lib/position.ts).
 *
 * Os banners usam a MESMA pasta e a MESMA cota de espaço das fotos de produto (stored_files, kind PROMO_BANNER, um arquivo por banner).
 * Apagar o banner leva a imagem junto (chave estrangeira em cascata); o arquivo no disco é removido logo depois da transação.
 */
import express, { Router } from 'express'
import { z } from 'zod'
import type { Tx } from '../db.js'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { IMAGE_TYPES, MAX_IMAGE_BYTES, removeFiles, sniffImage, writeImage } from '../lib/files.js'
import { DATE_RE, isRealDate } from '../lib/reports.js'
import {
  AUTO_LIMIT, BEST_SELLERS_DAYS, MAX_BANNERS_PER_PLACEMENT, MAX_CUSTOM_SHOWCASES, MAX_MANUAL_PRODUCTS, NEWS_DAYS,
  bannerLive, bannerToday, ensureBuiltIns, layoutKey, loadShowcaseRows, resolveLayout, resolveShowcases,
} from '../lib/showcases.js'
import { assertQuota, lockCompany, refreshLocalUsage } from '../lib/storageUsage.js'
import { loadSettings } from '../lib/tabs.js'
import type { Ctx } from '../app.js'
import { loadBrand } from '../lib/brand.js'
import { mediaUrl } from './tenantMenu.js'

const optionalText = (max: number, label: string) =>
  z.union([z.string().trim().max(max, `${label}: no máximo ${max} caracteres.`), z.null()]).transform((v) => (v ? v : null))

const day = z
  .union([z.string().trim().refine((v) => DATE_RE.test(v) && isRealDate(v), 'Data inválida (use o calendário).'), z.null()])
  .transform((v) => v || null)

const url = z
  .union([z.string().trim().max(300, 'Link: no máximo 300 caracteres.'), z.null()])
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https?:\/\/[^\s]+$/i.test(v), 'O link precisa começar com https://')

const placement = z.enum(['HOME', 'MENU', 'MENU_MID'], { message: 'Escolha onde o banner aparece.' })
const action = z.enum(['NONE', 'MENU', 'PRODUCT', 'CATEGORY', 'LINK'], { message: 'Escolha o que o botão faz.' })
const title = z.string().trim().min(1, 'Dê um título para o banner.').max(60, 'Título: no máximo 60 caracteres.')

const createBannerSchema = z.object({
  placement: placement.default('MENU'),
  title,
  text: optionalText(140, 'Texto').optional(),
  ctaLabel: optionalText(24, 'Botão').optional(),
  action: action.default('NONE'),
  productId: z.union([z.string().uuid(), z.null()]).optional(),
  categoryId: z.union([z.string().uuid(), z.null()]).optional(),
  url: url.optional(),
  active: z.boolean().default(true),
  startsOn: day.optional(),
  endsOn: day.optional(),
  /** Só "Entre as vitrines": a categoria logo abaixo do banner. Nulo = entre as fileiras. */
  aboveCategoryId: z.union([z.string().uuid(), z.null()]).optional(),
})
const patchBannerSchema = createBannerSchema.partial().omit({ placement: true })

const idList = (max: number) => z.array(z.string().uuid()).max(max, `No máximo ${max} itens.`)

const showcaseTitle = z.string().trim().min(1, 'Dê um título para a vitrine.').max(40, 'Título: no máximo 40 caracteres.')
const patchShowcaseSchema = z.object({
  title: showcaseTitle.optional(),
  mode: z.enum(['AUTO', 'MANUAL'], { message: 'Escolha automático ou manual.' }).optional(),
  productIds: idList(MAX_MANUAL_PRODUCTS).optional(),
  active: z.boolean().optional(),
})
const createShowcaseSchema = z.object({ title: showcaseTitle, productIds: idList(MAX_MANUAL_PRODUCTS).default([]), active: z.boolean().default(true) })

const toDate = (v: string | null | undefined) => (v ? new Date(`${v}T00:00:00.000Z`) : null)

export function tenantVitrineRoutes({ db, cfg }: Ctx) {
  const r = Router()
  const syncUsage = async (companyId: string) => {
    if (cfg.role !== 'main') return
    try {
      await refreshLocalUsage(db, companyId)
    } catch (err) {
      console.error('[espaço] não consegui atualizar o uso:', err)
    }
  }

  /** Confere que produto/categoria escolhidos são desta empresa (o banner aponta para eles). */
  const checkTargets = async (companyId: string, b: { action: string; productId: string | null; categoryId: string | null; url: string | null }) => {
    if (b.action === 'PRODUCT') {
      if (!b.productId) throw new HttpError(400, 'Escolha o produto que o botão abre.', 'VALIDATION')
      if (!(await db.product.findFirst({ where: { id: b.productId, companyId }, select: { id: true } }))) throw new HttpError(400, 'Esse produto não existe.', 'VALIDATION')
    }
    if (b.action === 'CATEGORY') {
      if (!b.categoryId) throw new HttpError(400, 'Escolha a categoria que o botão abre.', 'VALIDATION')
      if (!(await db.category.findFirst({ where: { id: b.categoryId, companyId }, select: { id: true } }))) throw new HttpError(400, 'Essa categoria não existe.', 'VALIDATION')
    }
    if (b.action === 'LINK' && !b.url) throw new HttpError(400, 'Informe o link que o botão abre.', 'VALIDATION')
  }
  const checkAbove = async (companyId: string, catId: string | null) => {
    if (catId && !(await db.category.findFirst({ where: { id: catId, companyId }, select: { id: true } }))) throw new HttpError(400, 'Essa categoria não existe.', 'VALIDATION')
  }
  const checkDates = (startsOn: string | null, endsOn: string | null) => {
    if (startsOn && endsOn && endsOn < startsOn) throw new HttpError(400, 'A data final não pode ser antes da data inicial.', 'VALIDATION')
  }
  /** Só os campos que combinam com a ação ficam gravados (trocou para "Abrir o cardápio": o produto escolhido antes sai). */
  const targetFields = (a: string, p: string | null, c: string | null, u: string | null) => ({
    productId: a === 'PRODUCT' ? p : null,
    categoryId: a === 'CATEGORY' ? c : null,
    url: a === 'LINK' ? u : null,
  })

  type BannerRow = Awaited<ReturnType<typeof loadBanners>>[number]
  const loadBanners = (companyId: string) =>
    db.banner.findMany({ where: { companyId }, orderBy: [{ placement: 'asc' }, { position: 'asc' }, { createdAt: 'asc' }], include: { files: { where: { kind: 'PROMO_BANNER' }, select: { fileName: true, bytes: true }, take: 1 } } })
  const bannerDto = (b: BannerRow, today: string) => ({
    id: b.id, placement: b.placement, title: b.title, text: b.text, ctaLabel: b.ctaLabel, action: b.action,
    productId: b.productId, categoryId: b.categoryId, url: b.url, active: b.active, position: b.position, aboveCategoryId: b.aboveCategoryId,
    startsOn: b.startsOn ? b.startsOn.toISOString().slice(0, 10) : null, endsOn: b.endsOn ? b.endsOn.toISOString().slice(0, 10) : null,
    imageUrl: b.files[0] ? mediaUrl(b.files[0].fileName) : null, imageBytes: b.files[0]?.bytes ?? 0,
    live: bannerLive(b, today),
  })
  const oneBanner = async (companyId: string, id: string) => {
    const b = await db.banner.findFirst({ where: { id, companyId }, include: { files: { where: { kind: 'PROMO_BANNER' }, select: { fileName: true, bytes: true }, take: 1 } } })
    if (!b) throw new HttpError(404, 'Banner não encontrado.', 'NOT_FOUND')
    return bannerDto(b, bannerToday())
  }

  // ───────────── A tela inteira de uma vez ─────────────
  r.get('/vitrine', async (req, res) => {
    const companyId = req.tenant!.id
    await ensureBuiltIns(db, companyId)
    const [settings, banners, rows, products, categories, brand] = await Promise.all([
      loadSettings(db, companyId),
      loadBanners(companyId),
      loadShowcaseRows(db, companyId),
      db.product.findMany({
        where: { companyId }, orderBy: { name: 'asc' },
        select: { id: true, name: true, categoryId: true, priceCents: true, active: true, createdAt: true, files: { where: { kind: 'PRODUCT_IMAGE' }, orderBy: { position: 'asc' }, take: 1, select: { fileName: true } } },
      }),
      db.category.findMany({
        where: { companyId }, orderBy: [{ position: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, position: true, iconKey: true, iconTone: true, files: { where: { kind: 'CATEGORY_IMAGE' }, select: { fileName: true }, take: 1 }, _count: { select: { products: { where: { active: true } } } } },
      }),
      loadBrand(db, companyId),
    ])
    const info = new Map(products.map((p) => [p.id, p]))
    const resolved = await resolveShowcases(db, companyId, rows, products.filter((p) => p.active).map((p) => ({ id: p.id, createdAt: p.createdAt })))
    const today = bannerToday()
    res.json({
      theme: settings.menuTheme,
      // Foto da loja (Ajustes → Marca): é o que o Início mostra quando não há banner. A prévia do painel usa para ficar igual ao celular.
      storeBannerUrl: brand.banner ? mediaUrl(brand.banner.fileName) : null,
      rules: { bestSellersDays: BEST_SELLERS_DAYS, newsDays: NEWS_DAYS, autoLimit: AUTO_LIMIT, maxManualProducts: MAX_MANUAL_PRODUCTS, maxCustom: MAX_CUSTOM_SHOWCASES, maxBannersPerPlacement: MAX_BANNERS_PER_PLACEMENT },
      banners: banners.map((b) => bannerDto(b, today)),
      showcases: resolved.map(({ row, productIds, sales }) => ({
        id: row.id, kind: row.kind, title: row.title, mode: row.mode, active: row.active, position: row.position,
        productIds: row.productIds,
        // O que o cliente vê agora nesta fileira (já na ordem). Vazio = a fileira não aparece.
        preview: productIds.map((id) => ({ id, name: info.get(id)!.name, imageUrl: info.get(id)!.files[0] ? mediaUrl(info.get(id)!.files[0]!.fileName) : null, sold: sales.get(id) ?? null })),
      })),
      products: products.map((p) => ({ id: p.id, name: p.name, categoryId: p.categoryId, priceCents: p.priceCents, active: p.active, imageUrl: p.files[0] ? mediaUrl(p.files[0].fileName) : null })),
      categories: categories.map((c) => ({ id: c.id, name: c.name, position: c.position, iconKey: c.iconKey, iconTone: c.iconTone, imageUrl: c.files[0] ? mediaUrl(c.files[0].fileName) : null, activeProducts: c._count.products })),
      // A ordem dos blocos do Cardápio (fileiras e categorias), já com o que existe hoje.
      layout: resolveLayout(settings.menuLayout, resolved.map((x) => x.row.id), categories.map((c) => c.id)).map(layoutKey),
    })
  })

  // ───────────── Banners ─────────────
  r.post('/vitrine/banners', async (req, res) => {
    const companyId = req.tenant!.id
    const b = parse(createBannerSchema, req.body)
    const target = { action: b.action, productId: b.productId ?? null, categoryId: b.categoryId ?? null, url: b.url ?? null }
    await checkTargets(companyId, target)
    checkDates(b.startsOn ?? null, b.endsOn ?? null)
    const above = b.placement === 'MENU_MID' ? (b.aboveCategoryId ?? null) : null
    await checkAbove(companyId, above)
    const created = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const count = await tx.banner.count({ where: { companyId, placement: b.placement } })
      if (count >= MAX_BANNERS_PER_PLACEMENT) throw new HttpError(400, `Cada lugar aceita até ${MAX_BANNERS_PER_PLACEMENT} banners. Apague um para criar outro.`, 'LIMIT')
      const last = await tx.banner.aggregate({ where: { companyId, placement: b.placement }, _max: { position: true } })
      return tx.banner.create({
        data: {
          companyId, placement: b.placement, title: b.title, text: b.text ?? null, ctaLabel: b.ctaLabel ?? null, action: b.action, active: b.active,
          ...targetFields(b.action, target.productId, target.categoryId, target.url),
          startsOn: toDate(b.startsOn), endsOn: toDate(b.endsOn), position: (last._max.position ?? -1) + 1, aboveCategoryId: above,
        },
      })
    })
    res.status(201).json({ banner: await oneBanner(companyId, created.id) })
  })

  r.patch('/vitrine/banners/:id', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const b = parse(patchBannerSchema, req.body)
    const cur = await db.banner.findFirst({ where: { id, companyId } })
    if (!cur) throw new HttpError(404, 'Banner não encontrado.', 'NOT_FOUND')
    const next = {
      action: b.action ?? cur.action,
      productId: b.productId !== undefined ? b.productId : cur.productId,
      categoryId: b.categoryId !== undefined ? b.categoryId : cur.categoryId,
      url: b.url !== undefined ? b.url : cur.url,
    }
    await checkTargets(companyId, next)
    const startsOn = b.startsOn !== undefined ? b.startsOn : cur.startsOn?.toISOString().slice(0, 10) ?? null
    const endsOn = b.endsOn !== undefined ? b.endsOn : cur.endsOn?.toISOString().slice(0, 10) ?? null
    checkDates(startsOn, endsOn)
    if (b.aboveCategoryId !== undefined && cur.placement === 'MENU_MID') await checkAbove(companyId, b.aboveCategoryId)
    await db.banner.updateMany({
      where: { id, companyId },
      data: {
        ...(b.title !== undefined ? { title: b.title } : {}),
        ...(b.text !== undefined ? { text: b.text } : {}),
        ...(b.ctaLabel !== undefined ? { ctaLabel: b.ctaLabel } : {}),
        ...(b.active !== undefined ? { active: b.active } : {}),
        action: next.action, ...targetFields(next.action, next.productId, next.categoryId, next.url),
        startsOn: toDate(startsOn), endsOn: toDate(endsOn),
        ...(b.aboveCategoryId !== undefined && cur.placement === 'MENU_MID' ? { aboveCategoryId: b.aboveCategoryId } : {}),
      },
    })
    res.json({ banner: await oneBanner(companyId, id) })
  })

  r.delete('/vitrine/banners/:id', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const names = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const b = await tx.banner.findFirst({ where: { id, companyId }, select: { id: true } })
      if (!b) throw new HttpError(404, 'Banner não encontrado.', 'NOT_FOUND')
      const files = await tx.storedFile.findMany({ where: { companyId, bannerId: id }, select: { fileName: true } })
      await tx.banner.delete({ where: { id } }) // a imagem (stored_files) cai junto, em cascata
      return files.map((f) => f.fileName)
    })
    if (names.length) {
      await removeFiles(cfg, companyId, names)
      await syncUsage(companyId)
    }
    res.json({ ok: true })
  })

  /** Reordena os banners de um lugar: precisa vir a lista COMPLETA daquele lugar (nada some nem sobra). */
  r.put('/vitrine/banner-order', async (req, res) => {
    const companyId = req.tenant!.id
    const body = parse(z.object({ placement, ids: idList(MAX_BANNERS_PER_PLACEMENT) }), req.body)
    await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const have = await tx.banner.findMany({ where: { companyId, placement: body.placement }, select: { id: true } })
      const same = have.length === body.ids.length && new Set(body.ids).size === body.ids.length && have.every((h) => body.ids.includes(h.id))
      if (!same) throw new HttpError(400, 'A lista de banners mudou. Recarregue a tela e tente de novo.', 'VALIDATION')
      for (const [i, bid] of body.ids.entries()) await tx.banner.updateMany({ where: { id: bid, companyId }, data: { position: i } })
    })
    res.json({ ok: true })
  })

  /** Imagem do banner. O corpo é a imagem crua (a tela reduz e recomprime antes). Trocar apaga a antiga. */
  r.put('/vitrine/banners/:id/image', express.raw({ type: IMAGE_TYPES, limit: MAX_IMAGE_BYTES }), async (req, res) => {
    const id = uuidParam(req.params.id)
    const tenant = req.tenant!
    const data = req.body
    if (!Buffer.isBuffer(data) || data.length === 0) throw new HttpError(415, 'Envie a imagem como JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')
    const kind = sniffImage(data)
    if (!kind) throw new HttpError(415, 'Esse arquivo não parece ser uma imagem JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')
    const st = { written: null as string | null, replaced: null as string | null }
    try {
      await db.$transaction(async (tx: Tx) => {
        await lockCompany(tx, tenant.id)
        if (!(await tx.banner.findFirst({ where: { id, companyId: tenant.id }, select: { id: true } }))) throw new HttpError(404, 'Banner não encontrado.', 'NOT_FOUND')
        const old = await tx.storedFile.findFirst({ where: { companyId: tenant.id, bannerId: id }, select: { id: true, fileName: true } })
        if (old) await tx.storedFile.delete({ where: { id: old.id } }) // a cota é conferida SEM a imagem antiga
        await assertQuota(tx, tenant.id, tenant.storageQuotaMb, data.length)
        st.written = await writeImage(cfg, tenant.id, data, kind.ext)
        await tx.storedFile.create({ data: { companyId: tenant.id, kind: 'PROMO_BANNER', fileName: st.written, mime: kind.mime, bytes: data.length, bannerId: id, productId: null, position: 0 } })
        st.replaced = old?.fileName ?? null
      }, { timeout: 15_000 })
      if (st.replaced) await removeFiles(cfg, tenant.id, [st.replaced])
      await syncUsage(tenant.id)
      res.status(201).json({ banner: await oneBanner(tenant.id, id) })
    } catch (err) {
      if (st.written) await removeFiles(cfg, tenant.id, [st.written]) // a transação desfez o registro: não deixa o arquivo órfão no disco
      throw err
    }
  })

  r.delete('/vitrine/banners/:id/image', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const name = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      if (!(await tx.banner.findFirst({ where: { id, companyId }, select: { id: true } }))) throw new HttpError(404, 'Banner não encontrado.', 'NOT_FOUND')
      const f = await tx.storedFile.findFirst({ where: { companyId, bannerId: id }, select: { id: true, fileName: true } })
      if (!f) return null
      await tx.storedFile.delete({ where: { id: f.id } })
      return f.fileName
    })
    if (name) {
      await removeFiles(cfg, companyId, [name])
      await syncUsage(companyId)
    }
    res.json({ banner: await oneBanner(companyId, id) })
  })

  /**
   * Ordem dos blocos do Cardápio do cliente: fileiras ("s:<id>") e categorias ("c:<id>") misturadas.
   * Precisa vir a lista COMPLETA (nada some nem sobra). A ordem das categorias também vira a ordem delas no painel.
   */
  r.put('/vitrine/layout', async (req, res) => {
    const companyId = req.tenant!.id
    const { layout } = parse(z.object({ layout: z.array(z.string().regex(/^[sc]:[0-9a-f-]{36}$/i, 'Bloco inválido.')).max(300) }), req.body)
    await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const [shows, cats] = await Promise.all([
        tx.showcase.findMany({ where: { companyId }, select: { id: true } }),
        tx.category.findMany({ where: { companyId }, select: { id: true } }),
      ])
      const want = new Set([...shows.map((x) => `s:${x.id}`), ...cats.map((x) => `c:${x.id}`)])
      const same = layout.length === want.size && new Set(layout).size === layout.length && layout.every((k) => want.has(k.toLowerCase()))
      if (!same) throw new HttpError(400, 'O cardápio mudou enquanto você arrumava. Recarregue a tela e tente de novo.', 'VALIDATION')
      const keys = layout.map((k) => k.toLowerCase())
      await tx.companySettings.upsert({ where: { companyId }, create: { companyId, menuLayout: keys }, update: { menuLayout: keys } })
      let i = 0
      for (const k of keys) if (k.startsWith('c:')) await tx.category.updateMany({ where: { id: k.slice(2), companyId }, data: { position: i++ } })
      // Fileiras seguem a mesma ordem relativa (o painel antigo e a prévia usam `position`).
      let j = 0
      for (const k of keys) if (k.startsWith('s:')) await tx.showcase.updateMany({ where: { id: k.slice(2), companyId }, data: { position: j++ } })
    })
    res.json({ ok: true })
  })

  // ───────────── Fileiras de produtos ─────────────
  const checkProducts = async (companyId: string, ids: string[]) => {
    if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Tem produto repetido na lista.', 'VALIDATION')
    if (ids.length === 0) return
    const found = await db.product.count({ where: { companyId, id: { in: ids } } })
    if (found !== ids.length) throw new HttpError(400, 'Algum produto da lista não existe mais. Recarregue a tela.', 'VALIDATION')
  }
  const oneShowcase = async (companyId: string, id: string) => {
    const full = await fullShowcases(companyId)
    const s = full.find((x) => x.id === id)
    if (!s) throw new HttpError(404, 'Vitrine não encontrada.', 'NOT_FOUND')
    return s
  }
  const fullShowcases = async (companyId: string) => {
    const [rows, products] = await Promise.all([
      loadShowcaseRows(db, companyId),
      db.product.findMany({ where: { companyId }, select: { id: true, name: true, active: true, createdAt: true, files: { where: { kind: 'PRODUCT_IMAGE' }, orderBy: { position: 'asc' }, take: 1, select: { fileName: true } } } }),
    ])
    const info = new Map(products.map((p) => [p.id, p]))
    const resolved = await resolveShowcases(db, companyId, rows, products.filter((p) => p.active).map((p) => ({ id: p.id, createdAt: p.createdAt })))
    return resolved.map(({ row, productIds, sales }) => ({
      id: row.id, kind: row.kind, title: row.title, mode: row.mode, active: row.active, position: row.position, productIds: row.productIds,
      preview: productIds.map((id) => ({ id, name: info.get(id)!.name, imageUrl: info.get(id)!.files[0] ? mediaUrl(info.get(id)!.files[0]!.fileName) : null, sold: sales.get(id) ?? null })),
    }))
  }

  r.post('/vitrine/showcases', async (req, res) => {
    const companyId = req.tenant!.id
    const b = parse(createShowcaseSchema, req.body)
    await checkProducts(companyId, b.productIds)
    await ensureBuiltIns(db, companyId)
    const created = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const count = await tx.showcase.count({ where: { companyId, kind: 'CUSTOM' } })
      if (count >= MAX_CUSTOM_SHOWCASES) throw new HttpError(400, `Você pode ter até ${MAX_CUSTOM_SHOWCASES} vitrines próprias. Apague uma para criar outra.`, 'LIMIT')
      const last = await tx.showcase.aggregate({ where: { companyId }, _max: { position: true } })
      return tx.showcase.create({ data: { companyId, kind: 'CUSTOM', title: b.title, mode: 'MANUAL', productIds: b.productIds, active: b.active, position: (last._max.position ?? -1) + 1 } })
    })
    res.status(201).json({ showcase: await oneShowcase(companyId, created.id) })
  })

  r.patch('/vitrine/showcases/:id', async (req, res) => {
    const companyId = req.tenant!.id
    const raw = String(req.params.id)
    const b = parse(patchShowcaseSchema, req.body)
    // Linha de fábrica que ainda não foi gravada ("builtin-NEWS"): grava agora e segue.
    const builtin = /^builtin-(BEST_SELLERS|NEWS)$/.exec(raw)
    if (builtin) await ensureBuiltIns(db, companyId)
    const cur = builtin
      ? await db.showcase.findFirst({ where: { companyId, kind: builtin[1] as 'BEST_SELLERS' | 'NEWS' } })
      : await db.showcase.findFirst({ where: { id: uuidParam(raw), companyId } })
    if (!cur) throw new HttpError(404, 'Vitrine não encontrada.', 'NOT_FOUND')
    if (cur.kind === 'CUSTOM' && b.mode === 'AUTO') throw new HttpError(400, 'Vitrine própria é sempre escolhida por você (manual).', 'VALIDATION')
    if (b.productIds) await checkProducts(companyId, b.productIds)
    await db.showcase.updateMany({
      where: { id: cur.id, companyId },
      data: { ...(b.title !== undefined ? { title: b.title } : {}), ...(b.mode !== undefined ? { mode: b.mode } : {}), ...(b.productIds !== undefined ? { productIds: b.productIds } : {}), ...(b.active !== undefined ? { active: b.active } : {}) },
    })
    res.json({ showcase: await oneShowcase(companyId, cur.id) })
  })

  r.delete('/vitrine/showcases/:id', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const cur = await db.showcase.findFirst({ where: { id, companyId } })
    if (!cur) throw new HttpError(404, 'Vitrine não encontrada.', 'NOT_FOUND')
    if (cur.kind !== 'CUSTOM') throw new HttpError(400, 'Mais vendidos e Novidades são fixas. Para tirar do cardápio, desligue a vitrine.', 'VALIDATION')
    await db.showcase.deleteMany({ where: { id, companyId } })
    res.json({ ok: true })
  })

  /** Ordem das fileiras no Cardápio: a lista COMPLETA, na ordem nova. */
  r.put('/vitrine/showcase-order', async (req, res) => {
    const companyId = req.tenant!.id
    const body = parse(z.object({ ids: idList(MAX_CUSTOM_SHOWCASES + 2) }), req.body)
    await ensureBuiltIns(db, companyId)
    await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const have = await tx.showcase.findMany({ where: { companyId }, select: { id: true } })
      const same = have.length === body.ids.length && new Set(body.ids).size === body.ids.length && have.every((h) => body.ids.includes(h.id))
      if (!same) throw new HttpError(400, 'A lista de vitrines mudou. Recarregue a tela e tente de novo.', 'VALIDATION')
      for (const [i, sid] of body.ids.entries()) await tx.showcase.updateMany({ where: { id: sid, companyId }, data: { position: i } })
    })
    res.json({ ok: true })
  })

  return r
}
