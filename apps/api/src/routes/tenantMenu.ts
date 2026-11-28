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
const productDto = (p: ProductRow) => ({
  id: p.id, name: p.name, description: p.description, categoryId: p.categoryId, categoryName: p.category.name,
  priceCents: p.priceCents, active: p.active,
  prepMinMinutes: p.prepMinMinutes, prepMaxMinutes: p.prepMaxMinutes, servesMin: p.servesMin, servesMax: p.servesMax,
  images: [...p.files].sort((a, b) => a.position - b.position || a.createdAt.getTime() - b.createdAt.getTime()).map((f) => ({ id: f.id, url: mediaUrl(f.fileName), bytes: f.bytes })),
})
// Só a GALERIA do produto (até 3). A foto de cada opção também mora em stored_files, mas aparece nas opções, não aqui.
const productInclude = { files: { where: { kind: 'PRODUCT_IMAGE' as const } }, category: { select: { name: true } } } as const

const categoryBody = z.object({ name: name(40, 'o nome da categoria'), featured: z.boolean().optional() })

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

  r.get('/categories', async (req, res) => {
    const rows = await db.category.findMany({ where: { companyId: req.tenant!.id }, orderBy: { name: 'asc' }, include: { _count: { select: { products: true } } } })
    res.json({ categories: rows.map((c) => ({ id: c.id, name: c.name, productCount: c._count.products, featured: c.featured })) })
  })

  r.post('/categories', async (req, res) => {
    const { name: n, featured } = parse(categoryBody, req.body)
    const companyId = req.tenant!.id
    try {
      const c = await db.$transaction(async (tx) => {
        await lockCompany(tx, companyId) // duas marcações de destaque ao mesmo tempo não se atropelam (índice parcial único)
        if (featured) await tx.category.updateMany({ where: { companyId, featured: true }, data: { featured: false } })
        return tx.category.create({ data: { companyId, name: n, featured: featured === true } })
      })
      res.status(201).json({ category: { id: c.id, name: c.name, productCount: 0, featured: c.featured } })
    } catch (err) {
      if (isCode(err, 'P2002')) throw new HttpError(409, 'Já existe uma categoria com esse nome.', 'CONFLICT')
      throw err
    }
  })

  r.patch('/categories/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    const { name: n, featured } = parse(categoryBody, req.body)
    const companyId = req.tenant!.id
    try {
      await db.$transaction(async (tx) => {
        await lockCompany(tx, companyId)
        // Marcar como destaque desmarca a anterior; quem não manda `featured` só renomeia.
        if (featured) await tx.category.updateMany({ where: { companyId, featured: true, NOT: { id } }, data: { featured: false } })
        const { count } = await tx.category.updateMany({ where: { id, companyId }, data: { name: n, ...(featured === undefined ? {} : { featured }) } })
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
    await db.$transaction(async (tx) => {
      const cat = await tx.category.findFirst({ where: { id, companyId } })
      if (!cat) throw new HttpError(404, 'Categoria não encontrada.', 'NOT_FOUND')
      const count = await tx.product.count({ where: { categoryId: id, companyId } })
      if (count > 0) {
        if (!reassignTo) throw new HttpError(409, `Esta categoria tem ${count} produto${count > 1 ? 's' : ''}. Escolha outra categoria para recebê-los.`, 'CATEGORY_HAS_PRODUCTS')
        const target = await tx.category.findFirst({ where: { id: reassignTo, companyId } })
        if (!target) throw new HttpError(400, 'A categoria escolhida não foi encontrada.', 'VALIDATION')
        await tx.product.updateMany({ where: { categoryId: id, companyId }, data: { categoryId: reassignTo } })
      }
      await tx.category.delete({ where: { id } })
    })
    res.json({ ok: true })
  })

  // ───────────── Produtos ─────────────

  r.get('/products', async (req, res) => {
    const rows = await db.product.findMany({ where: { companyId: req.tenant!.id }, include: productInclude, orderBy: [{ category: { name: 'asc' } }, { name: 'asc' }] })
    res.json({ products: rows.map(productDto) })
  })

  r.post('/products', async (req, res) => {
    const companyId = req.tenant!.id
    const body = parse(createProductSchema, req.body)
    checkRanges({ prepMinMinutes: body.prepMinMinutes, prepMaxMinutes: body.prepMaxMinutes, servesMin: body.servesMin, servesMax: body.servesMax })
    if (!(await db.category.findFirst({ where: { id: body.categoryId, companyId }, select: { id: true } }))) throw new HttpError(400, 'Categoria não encontrada.', 'VALIDATION')
    const p = await db.product.create({ data: { ...body, companyId }, include: productInclude })
    res.status(201).json({ product: productDto(p) })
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
    res.json({ product: productDto(p) })
  })

  r.delete('/products/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    const companyId = req.tenant!.id
    const names = await db.$transaction(async (tx) => {
      const p = await tx.product.findFirst({ where: { id, companyId }, include: { files: { select: { fileName: true } } } })
      if (!p) throw new HttpError(404, 'Produto não encontrado.', 'NOT_FOUND')
      await tx.product.delete({ where: { id } }) // as fotos saem do banco junto (ON DELETE CASCADE)
      return p.files.map((f) => f.fileName)
    })
    await removeFiles(cfg, companyId, names)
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
