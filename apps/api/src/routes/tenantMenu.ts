/**
 * Admin do restaurante: categorias, produtos e fotos (/api/tenant/admin/...).
 *
 * REGRA DE OURO desta pasta: toda consulta carrega `companyId: req.tenant.id`. O id da empresa vem do ENDEREÇO acessado
 * (tenantMiddleware), nunca do corpo da requisição. Mesmo que alguém descubra o id de um produto de outra empresa,
 * `where: { id, companyId }` não encontra nada → 404. Além disso o banco tem chaves compostas (id, companyId)
 * como segunda barreira (um produto não consegue apontar para categoria de outra empresa nem se o código errar).
 */
import express, { Router } from 'express'
import { z } from 'zod'
import type { Prisma } from '../generated/prisma/client.js'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_PHOTOS_PER_PRODUCT, removeFiles, sniffImage, writeImage } from '../lib/files.js'
import { assertQuota, lockCompany, refreshLocalUsage } from '../lib/storageUsage.js'
import { MAX_VIDEO_BYTES, VIDEO_TYPES, newVideoName, removeVideos, storeVideo, videoProblem, videoUrl } from '../lib/video.js'
import type { Config } from '../env.js'
import type { Ctx } from '../app.js'

const isCode = (err: unknown, code: string) => !!err && typeof err === 'object' && (err as { code?: string }).code === code

export const mediaUrl = (fileName: string) => `/api/tenant/media/${fileName}`

const name = (max: number, label: string) => z.string().trim().min(1, `Informe ${label}.`).max(max, `${label[0]!.toUpperCase()}${label.slice(1)}: no máximo ${max} letras.`)

const productFields = {
  name: name(80, 'o nome do produto'),
  description: z.string().trim().max(500, 'Descrição: no máximo 500 letras.').transform((v) => (v === '' ? null : v)).nullable(),
  categoryId: z.string().uuid('Escolha a categoria.'),
  priceCents: z.number().int('O preço precisa ser em centavos (número inteiro).').min(1, 'O preço precisa ser maior que zero.').max(100_000_000, 'Preço alto demais.'),
  active: z.boolean(),
  prepMinMinutes: z.number().int().min(1, 'Tempo de preparo: mínimo de 1 minuto.').max(480, 'Tempo de preparo: máximo de 480 minutos.'),
  prepMaxMinutes: z.number().int().min(1).max(480, 'Tempo de preparo: máximo de 480 minutos.'),
  servesMin: z.number().int().min(1, 'Serve: mínimo de 1 pessoa.').max(50, 'Serve: máximo de 50 pessoas.'),
  servesMax: z.number().int().min(1).max(50, 'Serve: máximo de 50 pessoas.'),
}

/** Confere as faixas (mínimo ≤ máximo) já com os valores finais (o que veio + o que já existia). */
function checkRanges(p: { prepMinMinutes: number | null; prepMaxMinutes: number | null; servesMin: number | null; servesMax: number | null }) {
  if (p.prepMinMinutes == null || p.prepMaxMinutes == null) throw new HttpError(400, 'Informe o tempo de preparo (mínimo e máximo em minutos).', 'VALIDATION')
  if (p.prepMaxMinutes < p.prepMinMinutes) throw new HttpError(400, 'No tempo de preparo, o máximo não pode ser menor que o mínimo.', 'VALIDATION')
  if (p.servesMin == null || p.servesMax == null) throw new HttpError(400, 'Informe para quantas pessoas o produto serve (mínimo e máximo).', 'VALIDATION')
  if (p.servesMax < p.servesMin) throw new HttpError(400, 'Em "serve", o máximo não pode ser menor que o mínimo.', 'VALIDATION')
}

const createProductSchema = z.object({ ...productFields, description: productFields.description.optional().default(null), active: productFields.active.optional().default(true) })
const patchProductSchema = z.object(productFields).partial()

type ProductRow = Prisma.ProductGetPayload<{ include: { files: true; category: { select: { name: true } } } }>
const productDto = (cfg: Config, p: ProductRow) => {
  const video = p.files.find((f) => f.kind === 'PRODUCT_VIDEO')
  return {
    id: p.id, name: p.name, description: p.description, categoryId: p.categoryId, categoryName: p.category.name,
    priceCents: p.priceCents, active: p.active,
    prepMinMinutes: p.prepMinMinutes, prepMaxMinutes: p.prepMaxMinutes, servesMin: p.servesMin, servesMax: p.servesMax,
    images: p.files.filter((f) => f.kind === 'PRODUCT_IMAGE').sort((a, b) => a.position - b.position || a.createdAt.getTime() - b.createdAt.getTime()).map((f) => ({ id: f.id, url: mediaUrl(f.fileName), bytes: f.bytes })),
    video: video ? { id: video.id, url: videoUrl(cfg, p.companyId, video), bytes: video.bytes, durationMs: video.durationMs } : null,
  }
}
// Só a GALERIA do produto (até 3 fotos + 1 vídeo). A foto de cada opção também mora em stored_files, mas aparece nas opções, não aqui.
const productInclude = { files: { where: { kind: { in: ['PRODUCT_IMAGE', 'PRODUCT_VIDEO'] } } }, category: { select: { name: true } } } satisfies Prisma.ProductInclude

/** Ícones prontos de comida (biblioteca Lucide, a mesma do app). A tela só oferece os da lista; aqui basta o formato. */
export const ICON_TONES = ['brand', 'orange', 'pink', 'blue', 'purple'] as const
const iconKey = z.union([z.string().trim().regex(/^[a-z0-9-]{1,40}$/, 'Ícone inválido.'), z.null()])
const iconTone = z.union([z.enum(ICON_TONES, { message: 'Cor do ícone inválida.' }), z.null()])
const categoryBody = z.object({ name: name(40, 'o nome da categoria'), featured: z.boolean().optional(), iconKey: iconKey.optional(), iconTone: iconTone.optional() })
const categoryPatch = categoryBody.partial()

export function tenantMenuRoutes({ db, cfg }: Ctx) {
  const r = Router()

  // O uso de espaço da UPVO se atualiza a cada mudança de foto (servidor principal). Falha aqui nunca derruba a ação do usuário.
  const syncUsage = async (companyId: string) => {
    if (cfg.role !== 'main') return
    try {
      await refreshLocalUsage(db, companyId)
    } catch (err) {
      console.error('[espaço] não consegui atualizar o uso:', err)
    }
  }

  // ───────────── Categorias ─────────────

  type CatRow = { id: string; name: string; featured: boolean; position: number; iconKey: string | null; iconTone: string | null; files: { fileName: string; bytes: number }[]; _count: { products: number } }
  const catDto = (c: CatRow) => ({
    id: c.id, name: c.name, productCount: c._count.products, featured: c.featured, position: c.position,
    iconKey: c.iconKey, iconTone: c.iconTone, imageUrl: c.files[0] ? mediaUrl(c.files[0].fileName) : null, imageBytes: c.files[0]?.bytes ?? 0,
  })
  const catInclude = { _count: { select: { products: true } }, files: { where: { kind: 'CATEGORY_IMAGE' as const }, select: { fileName: true, bytes: true }, take: 1 } }
  const oneCategory = async (companyId: string, id: string) => {
    const c = await db.category.findFirst({ where: { id, companyId }, include: catInclude })
    if (!c) throw new HttpError(404, 'Categoria não encontrada.', 'NOT_FOUND')
    return catDto(c)
  }

  r.get('/categories', async (req, res) => {
    const rows = await db.category.findMany({ where: { companyId: req.tenant!.id }, orderBy: [{ position: 'asc' }, { name: 'asc' }], include: catInclude })
    res.json({ categories: rows.map(catDto) })
  })

  /** Nova ordem das categorias (a mesma do Cardápio do cliente). Precisa vir a lista COMPLETA: nada some nem sobra. */
  r.put('/category-order', async (req, res) => {
    const companyId = req.tenant!.id
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).max(200) }), req.body)
    await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const have = await tx.category.findMany({ where: { companyId }, select: { id: true } })
      const same = have.length === ids.length && new Set(ids).size === ids.length && have.every((h) => ids.includes(h.id))
      if (!same) throw new HttpError(400, 'A lista de categorias mudou. Recarregue a tela e tente de novo.', 'VALIDATION')
      for (const [i, cid] of ids.entries()) await tx.category.updateMany({ where: { id: cid, companyId }, data: { position: i } })
    })
    res.json({ ok: true })
  })

  /** Foto da categoria (atalho com foto no Cardápio). Corpo = imagem crua, já recortada no quadrado pela tela. Trocar apaga a antiga. */
  r.put('/categories/:id/image', express.raw({ type: IMAGE_TYPES, limit: MAX_IMAGE_BYTES }), async (req, res) => {
    const id = uuidParam(req.params.id)
    const tenant = req.tenant!
    const data = req.body
    if (!Buffer.isBuffer(data) || data.length === 0) throw new HttpError(415, 'Envie a imagem como JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')
    const kind = sniffImage(data)
    if (!kind) throw new HttpError(415, 'Esse arquivo não parece ser uma imagem JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')
    const st = { written: null as string | null, replaced: null as string | null }
    try {
      await db.$transaction(async (tx) => {
        await lockCompany(tx, tenant.id)
        if (!(await tx.category.findFirst({ where: { id, companyId: tenant.id }, select: { id: true } }))) throw new HttpError(404, 'Categoria não encontrada.', 'NOT_FOUND')
        const old = await tx.storedFile.findFirst({ where: { companyId: tenant.id, categoryId: id }, select: { id: true, fileName: true } })
        if (old) await tx.storedFile.delete({ where: { id: old.id } })
        await assertQuota(tx, tenant.id, tenant.storageQuotaMb, data.length)
        st.written = await writeImage(cfg, tenant.id, data, kind.ext)
        await tx.storedFile.create({ data: { companyId: tenant.id, kind: 'CATEGORY_IMAGE', fileName: st.written, mime: kind.mime, bytes: data.length, categoryId: id, productId: null, position: 0 } })
        st.replaced = old?.fileName ?? null
      }, { timeout: 15_000 })
      if (st.replaced) await removeFiles(cfg, tenant.id, [st.replaced])
      await syncUsage(tenant.id)
      res.status(201).json({ category: await oneCategory(tenant.id, id) })
    } catch (err) {
      if (st.written) await removeFiles(cfg, tenant.id, [st.written])
      throw err
    }
  })

  r.delete('/categories/:id/image', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const fileName = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      if (!(await tx.category.findFirst({ where: { id, companyId }, select: { id: true } }))) throw new HttpError(404, 'Categoria não encontrada.', 'NOT_FOUND')
      const f = await tx.storedFile.findFirst({ where: { companyId, categoryId: id }, select: { id: true, fileName: true } })
      if (!f) return null
      await tx.storedFile.delete({ where: { id: f.id } })
      return f.fileName
    })
    if (fileName) {
      await removeFiles(cfg, companyId, [fileName])
      await syncUsage(companyId)
    }
    res.json({ category: await oneCategory(companyId, id) })
  })

  r.post('/categories', async (req, res) => {
    const { name: n, featured, iconKey: ik, iconTone: it } = parse(categoryBody, req.body)
    const companyId = req.tenant!.id
    try {
      const c = await db.$transaction(async (tx) => {
        await lockCompany(tx, companyId) // duas marcações de destaque ao mesmo tempo não se atropelam (índice parcial único)
        if (featured) await tx.category.updateMany({ where: { companyId, featured: true }, data: { featured: false } })
        // Categoria nova entra no fim da lista (a casa arruma a ordem depois).
        const last = await tx.category.aggregate({ where: { companyId }, _max: { position: true } })
        return tx.category.create({ data: { companyId, name: n, featured: featured === true, position: (last._max.position ?? -1) + 1, iconKey: ik ?? null, iconTone: it ?? null } })
      })
      res.status(201).json({ category: await oneCategory(companyId, c.id) })
    } catch (err) {
      if (isCode(err, 'P2002')) throw new HttpError(409, 'Já existe uma categoria com esse nome.', 'CONFLICT')
      throw err
    }
  })

  r.patch('/categories/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    const { name: n, featured, iconKey: ik, iconTone: it } = parse(categoryPatch, req.body)
    const companyId = req.tenant!.id
    try {
      await db.$transaction(async (tx) => {
        await lockCompany(tx, companyId)
        // Marcar como destaque desmarca a anterior; quem não manda `featured` só renomeia.
        if (featured) await tx.category.updateMany({ where: { companyId, featured: true, NOT: { id } }, data: { featured: false } })
        const { count } = await tx.category.updateMany({
          where: { id, companyId },
          data: { ...(n === undefined ? {} : { name: n }), ...(featured === undefined ? {} : { featured }), ...(ik === undefined ? {} : { iconKey: ik }), ...(it === undefined ? {} : { iconTone: it }) },
        })
        if (count !== 1) throw new HttpError(404, 'Categoria não encontrada.', 'NOT_FOUND')
      })
    } catch (err) {
      if (isCode(err, 'P2002')) throw new HttpError(409, 'Já existe uma categoria com esse nome.', 'CONFLICT')
      throw err
    }
    res.json({ ok: true })
  })

  /** Apagar categoria. Se tiver produtos, é preciso dizer para qual categoria eles vão (`reassignTo`): nada some sem querer. */
  r.delete('/categories/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    const companyId = req.tenant!.id
    const { reassignTo } = parse(z.object({ reassignTo: z.string().uuid().optional() }), req.query)
    if (reassignTo === id) throw new HttpError(400, 'Escolha outra categoria para receber os produtos.', 'VALIDATION')
    const gone = await db.$transaction(async (tx) => {
      const cat = await tx.category.findFirst({ where: { id, companyId } })
      if (!cat) throw new HttpError(404, 'Categoria não encontrada.', 'NOT_FOUND')
      const count = await tx.product.count({ where: { categoryId: id, companyId } })
      if (count > 0) {
        if (!reassignTo) throw new HttpError(409, `Esta categoria tem ${count} produto${count > 1 ? 's' : ''}. Escolha outra categoria para recebê-los.`, 'CATEGORY_HAS_PRODUCTS')
        const target = await tx.category.findFirst({ where: { id: reassignTo, companyId } })
        if (!target) throw new HttpError(400, 'A categoria escolhida não foi encontrada.', 'VALIDATION')
        await tx.product.updateMany({ where: { categoryId: id, companyId }, data: { categoryId: reassignTo } })
      }
      const files = await tx.storedFile.findMany({ where: { companyId, categoryId: id }, select: { fileName: true } })
      await tx.category.delete({ where: { id } }) // a foto (stored_files) cai junto, em cascata
      return files.map((f) => f.fileName)
    })
    if (gone.length) {
      await removeFiles(cfg, companyId, gone)
      await syncUsage(companyId)
    }
    res.json({ ok: true })
  })

  // ───────────── Produtos ─────────────

  r.get('/products', async (req, res) => {
    const rows = await db.product.findMany({ where: { companyId: req.tenant!.id }, include: productInclude, orderBy: [{ category: { position: 'asc' } }, { category: { name: 'asc' } }, { name: 'asc' }] })
    res.json({ products: rows.map((p) => productDto(cfg, p)) })
  })

  r.post('/products', async (req, res) => {
    const companyId = req.tenant!.id
    const body = parse(createProductSchema, req.body)
    checkRanges({ prepMinMinutes: body.prepMinMinutes, prepMaxMinutes: body.prepMaxMinutes, servesMin: body.servesMin, servesMax: body.servesMax })
    if (!(await db.category.findFirst({ where: { id: body.categoryId, companyId }, select: { id: true } }))) throw new HttpError(400, 'Categoria não encontrada.', 'VALIDATION')
    const p = await db.product.create({ data: { ...body, companyId }, include: productInclude })
    res.status(201).json({ product: productDto(cfg, p) })
  })

  r.patch('/products/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    const companyId = req.tenant!.id
    const body = parse(patchProductSchema, req.body)
    const before = await db.product.findFirst({ where: { id, companyId } })
    if (!before) throw new HttpError(404, 'Produto não encontrado.', 'NOT_FOUND')
    checkRanges({
      prepMinMinutes: body.prepMinMinutes ?? before.prepMinMinutes, prepMaxMinutes: body.prepMaxMinutes ?? before.prepMaxMinutes,
      servesMin: body.servesMin ?? before.servesMin, servesMax: body.servesMax ?? before.servesMax,
    })
    if (body.categoryId && !(await db.category.findFirst({ where: { id: body.categoryId, companyId }, select: { id: true } }))) throw new HttpError(400, 'Categoria não encontrada.', 'VALIDATION')
    const data = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined))
    const p = await db.product.update({ where: { id, companyId }, data, include: productInclude })
    res.json({ product: productDto(cfg, p) })
  })

  r.delete('/products/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    const companyId = req.tenant!.id
    const names = await db.$transaction(async (tx) => {
      const p = await tx.product.findFirst({ where: { id, companyId }, include: { files: { select: { fileName: true, kind: true, location: true } } } })
      if (!p) throw new HttpError(404, 'Produto não encontrado.', 'NOT_FOUND')
      await tx.optionChoice.updateMany({ where: { companyId, usesProductId: id }, data: { usesProductId: null } }) // opção que usava a ficha deste produto deixa de usar
      await tx.product.delete({ where: { id } }) // as fotos e o vídeo saem do banco junto (ON DELETE CASCADE)
      return p.files
    })
    await removeFiles(cfg, companyId, names.filter((f) => f.kind !== 'PRODUCT_VIDEO').map((f) => f.fileName))
    await removeVideos(cfg, companyId, names.filter((f) => f.kind === 'PRODUCT_VIDEO'))
    await syncUsage(companyId)
    res.json({ ok: true })
  })

  // ───────────── Fotos (até 3 por produto) ─────────────

  /**
   * Upload: o corpo é a IMAGEM CRUA (Content-Type: image/jpeg|png|webp), sem multipart. Menos código, menos superfície.
   * A tela reduz e recomprime a foto antes de enviar (isso também remove a localização GPS que o celular grava na foto).
   */
  r.post('/products/:id/photos', express.raw({ type: IMAGE_TYPES, limit: MAX_IMAGE_BYTES }), async (req, res) => {
    const id = uuidParam(req.params.id)
    const tenant = req.tenant!
    const data = req.body
    if (!Buffer.isBuffer(data) || data.length === 0) throw new HttpError(415, 'Envie a foto como JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')
    const kind = sniffImage(data)
    if (!kind) throw new HttpError(415, 'Esse arquivo não parece ser uma foto JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')

    let written: string | null = null
    try {
      const file = await db.$transaction(async (tx) => {
        await lockCompany(tx, tenant.id) // um upload por vez por empresa: limite de 3 fotos e cota não têm "furo" por corrida
        if (!(await tx.product.findFirst({ where: { id, companyId: tenant.id }, select: { id: true } }))) throw new HttpError(404, 'Produto não encontrado.', 'NOT_FOUND')
        if ((await tx.storedFile.count({ where: { productId: id, companyId: tenant.id, kind: 'PRODUCT_IMAGE' } })) >= MAX_PHOTOS_PER_PRODUCT) {
          throw new HttpError(409, `Cada produto aceita até ${MAX_PHOTOS_PER_PRODUCT} fotos. Apague uma para enviar outra.`, 'PHOTO_LIMIT')
        }
        await assertQuota(tx, tenant.id, tenant.storageQuotaMb, data.length)
        const last = await tx.storedFile.aggregate({ where: { productId: id, companyId: tenant.id, kind: 'PRODUCT_IMAGE' }, _max: { position: true } })
        written = await writeImage(cfg, tenant.id, data, kind.ext)
        return tx.storedFile.create({
          data: { companyId: tenant.id, kind: 'PRODUCT_IMAGE', fileName: written, mime: kind.mime, bytes: data.length, productId: id, position: (last._max.position ?? -1) + 1 },
        })
      }, { timeout: 15_000 })
      await syncUsage(tenant.id)
      res.status(201).json({ image: { id: file.id, url: mediaUrl(file.fileName), bytes: file.bytes } })
    } catch (err) {
      if (written) await removeFiles(cfg, tenant.id, [written]) // a transação desfez o registro: não deixa o arquivo órfão no disco
      throw err
    }
  })

  r.delete('/products/:id/photos/:fileId', async (req, res) => {
    const id = uuidParam(req.params.id)
    const fileId = uuidParam(req.params.fileId)
    const companyId = req.tenant!.id
    const fileName = await db.$transaction(async (tx) => {
      const f = await tx.storedFile.findFirst({ where: { id: fileId, productId: id, companyId, kind: 'PRODUCT_IMAGE' } })
      if (!f) throw new HttpError(404, 'Foto não encontrada.', 'NOT_FOUND')
      await tx.storedFile.delete({ where: { id: f.id } })
      return f.fileName
    })
    await removeFiles(cfg, companyId, [fileName])
    await syncUsage(companyId)
    res.json({ ok: true })
  })

  // ───────────── Vídeo (1 por produto, até 15 s) ─────────────

  /**
   * Upload: o corpo é o VÍDEO CRU (MP4/MOV), sem multipart. O servidor não converte: confere formato (H.264), duração (≤ 15 s)
   * e tamanho (≤ 40 MB) lendo o arquivo (lib/video.ts). Vai para o Cloudflare R2 quando configurado. Conta na cota da empresa.
   */
  r.post('/products/:id/video', express.raw({ type: VIDEO_TYPES, limit: MAX_VIDEO_BYTES + 1024 }), async (req, res) => {
    const id = uuidParam(req.params.id)
    const tenant = req.tenant!
    const data = req.body
    if (!Buffer.isBuffer(data) || data.length === 0) throw new HttpError(415, 'Envie o vídeo como MP4 ou MOV.', 'UNSUPPORTED_MEDIA')
    const check = videoProblem(data)
    if ('problem' in check) throw new HttpError(415, check.problem, 'BAD_VIDEO')
    // ?replace=1: TROCAR o vídeo. O antigo só sai depois que o novo foi aceito e guardado (se o novo falhar, o antigo fica).
    const replace = req.query.replace === '1'
    // Confere antes de enviar (barato): produto existe, ainda não tem vídeo (ou é troca), e cabe na cota. A transação confere de novo.
    const ensure = async (tx: Prisma.TransactionClient) => {
      if (!(await tx.product.findFirst({ where: { id, companyId: tenant.id }, select: { id: true } }))) throw new HttpError(404, 'Produto não encontrado.', 'NOT_FOUND')
      const old = await tx.storedFile.findFirst({ where: { productId: id, companyId: tenant.id, kind: 'PRODUCT_VIDEO' } })
      if (old && !replace) throw new HttpError(409, 'Este produto já tem um vídeo. Apague o atual para enviar outro.', 'VIDEO_LIMIT')
      await assertQuota(tx, tenant.id, tenant.storageQuotaMb, data.length - (old?.bytes ?? 0))
      return old
    }
    await db.$transaction(ensure)
    const fileName = newVideoName()
    const location = await storeVideo(cfg, tenant.id, fileName, data) // fora da transação: enviar 40 MB não pode segurar o banco
    try {
      const { file, old } = await db.$transaction(async (tx) => {
        await lockCompany(tx, tenant.id)
        const old = await ensure(tx)
        if (old) await tx.storedFile.delete({ where: { id: old.id } })
        const file = await tx.storedFile.create({
          data: { companyId: tenant.id, kind: 'PRODUCT_VIDEO', fileName, mime: 'video/mp4', bytes: data.length, productId: id, location, durationMs: check.info.durationMs },
        })
        return { file, old }
      }, { timeout: 15_000 })
      if (old) await removeVideos(cfg, tenant.id, [old])
      await syncUsage(tenant.id)
      res.status(201).json({ video: { id: file.id, url: videoUrl(cfg, tenant.id, file), bytes: file.bytes, durationMs: file.durationMs } })
    } catch (err) {
      await removeVideos(cfg, tenant.id, [{ fileName, location }]) // não deixa arquivo órfão
      throw err
    }
  })

  r.delete('/products/:id/video', async (req, res) => {
    const id = uuidParam(req.params.id)
    const companyId = req.tenant!.id
    const f = await db.$transaction(async (tx) => {
      const f = await tx.storedFile.findFirst({ where: { productId: id, companyId, kind: 'PRODUCT_VIDEO' } })
      if (!f) throw new HttpError(404, 'Este produto não tem vídeo.', 'NOT_FOUND')
      await tx.storedFile.delete({ where: { id: f.id } })
      return f
    })
    await removeVideos(cfg, companyId, [f])
    await syncUsage(companyId)
    res.json({ ok: true })
  })

  /** Reordenar: a lista precisa ter EXATAMENTE as fotos do produto (a primeira é a capa). */
  r.put('/products/:id/photos/order', async (req, res) => {
    const id = uuidParam(req.params.id)
    const companyId = req.tenant!.id
    const { order } = parse(z.object({ order: z.array(z.string().uuid()).min(1).max(MAX_PHOTOS_PER_PRODUCT) }), req.body)
    await db.$transaction(async (tx) => {
      const files = await tx.storedFile.findMany({ where: { productId: id, companyId, kind: 'PRODUCT_IMAGE' }, select: { id: true } })
      const have = new Set(files.map((f) => f.id))
      if (!files.length) throw new HttpError(404, 'Produto não encontrado.', 'NOT_FOUND')
      if (order.length !== have.size || new Set(order).size !== order.length || order.some((x) => !have.has(x))) {
        throw new HttpError(400, 'A lista precisa ter exatamente as fotos do produto.', 'VALIDATION')
      }
      for (const [position, fileId] of order.entries()) await tx.storedFile.updateMany({ where: { id: fileId, companyId, productId: id }, data: { position } })
    })
    res.json({ ok: true })
  })

  return r
}
