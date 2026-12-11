/**
 * Estoque por ficha técnica (módulo "stock", opcional por empresa).
 *
 * Como funciona (decisões para o dono entender o que está comprando):
 *  - INSUMO é o que a casa compra e gasta (café, leite, copo), sempre em g, ml ou unidade. Quantidades são números inteiros:
 *    1,5 kg é 1500 g. Sem decimais não há erro de arredondamento na soma.
 *  - FICHA TÉCNICA diz quanto de cada insumo UMA unidade do produto gasta (1 cappuccino = 18 g de café + 180 ml de leite).
 *  - BAIXA AUTOMÁTICA: quando a cozinha move o pedido de "Recebido" para "Preparando" (ou além), o estoque baixa pela ficha técnica.
 *    Cancelou ANTES de preparar: nada foi baixado. Cancelou DEPOIS: o gasto fica (a comida já foi feita) e aparece como perda no histórico.
 *    Produto sem ficha técnica não baixa nada. O saldo NUNCA fica negativo (três travas, ver lib/stock.ts): o pedido só entra se couber no estoque livre; a baixa da cozinha leva só o que há (e avisa); e o banco recusa lançamento que negativaria. A cozinha nunca trava.
 *  - O SALDO é a soma do livro de lançamentos (que só recebe lançamentos novos). Não há número "guardado" que possa discordar do histórico.
 *  - QUEM FAZ O QUÊ: dono cadastra insumos, monta fichas técnicas e faz a contagem de inventário. Atendente lança entrada e perda
 *    (perda exige motivo) e vê saldos e histórico; não pode lançar perda maior que o saldo (para corrigir saldo errado, só a contagem do dono).
 *  - Lançamentos e contagem usam `lockCompany`: duas pessoas lançando ao mesmo tempo, ou um lançamento no meio de uma baixa,
 *    nunca fazem o saldo ficar errado.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requireManager } from '../lib/access.js'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { lockCompany } from '../lib/storageUsage.js'
import { requireFeature } from '../lib/tenant.js'
import { todayLocal } from '../lib/reports.js'
import { MAX_MOVEMENT_QTY, MAX_RECIPE_QTY, qtyLabel, stockBalances, stockForecasts, stockStatus, type StockForecast } from '../lib/stock.js'
import type { Ctx } from '../app.js'

const isCode = (err: unknown, code: string) => !!err && typeof err === 'object' && (err as { code?: string }).code === code
const NAME_TAKEN = 'Já existe um insumo com esse nome.'

const nameSchema = z.string().trim().min(1, 'Informe o nome do insumo.').max(60, 'O nome pode ter até 60 caracteres.')
const qtySchema = (what: string) => z.number({ error: `Informe ${what}.` }).int(`${what[0]!.toUpperCase()}${what.slice(1)} precisa ser um número inteiro.`).min(1, `${what[0]!.toUpperCase()}${what.slice(1)} precisa ser maior que zero.`).max(MAX_MOVEMENT_QTY, 'Quantidade grande demais.')
const noteOptional = z.string().trim().max(200, 'A observação pode ter até 200 caracteres.').optional()

const createItemSchema = z.object({
  name: nameSchema,
  unit: z.enum(['G', 'ML', 'UN'], { error: 'Escolha a unidade: g, ml ou unidade.' }),
  minQty: z.number().int().min(0).max(MAX_MOVEMENT_QTY).default(0),
  initialQty: z.number().int().min(1).max(MAX_MOVEMENT_QTY).optional(),
})
const patchItemSchema = z.object({
  name: nameSchema.optional(),
  minQty: z.number().int().min(0).max(MAX_MOVEMENT_QTY).optional(),
  active: z.boolean().optional(),
}).refine((v) => v.name !== undefined || v.minQty !== undefined || v.active !== undefined, { message: 'Nada para alterar.' })
const entrySchema = z.object({ qty: qtySchema('a quantidade'), note: noteOptional })
const lossSchema = z.object({ qty: qtySchema('a quantidade'), note: z.string().trim().min(1, 'Escreva o motivo da perda (vencido, quebrou, queimou…).').max(200, 'O motivo pode ter até 200 caracteres.') })
const countSchema = z.object({
  lines: z.array(z.object({ itemId: z.string().uuid(), counted: z.number({ error: 'Informe a quantidade contada.' }).int('A quantidade contada precisa ser um número inteiro.').min(0, 'A quantidade contada não pode ser negativa.').max(MAX_MOVEMENT_QTY, 'Quantidade grande demais.') })).min(1, 'Informe ao menos um insumo contado.').max(200),
  note: noteOptional,
})
const recipeSchema = z.object({
  lines: z.array(z.object({ itemId: z.string().uuid(), qty: z.number({ error: 'Informe quanto o produto gasta.' }).int('A quantidade precisa ser um número inteiro.').min(1, 'A quantidade precisa ser maior que zero.').max(MAX_RECIPE_QTY, 'Quantidade grande demais para uma unidade do produto.') })).max(30, 'Uma ficha técnica pode ter até 30 insumos.'),
})
const movementsQuery = z.object({
  itemId: z.string().uuid().optional(),
  kind: z.enum(['ENTRY', 'LOSS', 'COUNT', 'CONSUMPTION']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
})

export function tenantStockRoutes({ db, events }: Ctx) {
  const r = Router()
  r.use('/stock', requireFeature('stock'))

  const itemDto = (i: { id: string; name: string; unit: string; minQty: number; active: boolean }, balance: number, usedInRecipes = 0) => ({
    id: i.id, name: i.name, unit: i.unit, minQty: i.minQty, active: i.active, balance, status: stockStatus(balance, i.minQty), usedInRecipes,
  })

  // Lista de insumos com saldo, situação e previsão de reposição (consumo médio das vendas). Staff vê (precisa para lançar entrada); fichas técnicas são do dono.
  r.get('/stock/items', async (req, res) => {
    const companyId = req.tenant!.id
    const [items, balances] = await Promise.all([
      db.stockItem.findMany({ where: { companyId }, orderBy: { name: 'asc' }, include: { _count: { select: { recipeLines: true } } } }),
      stockBalances(db, companyId),
    ])
    const forecasts = await stockForecasts(db, companyId, items.map((i) => ({ id: i.id, balance: balances.get(i.id) ?? 0, minQty: i.minQty })), todayLocal())
    const list = items.map((i) => ({ ...itemDto(i, balances.get(i.id) ?? 0, i._count.recipeLines), forecast: forecasts.get(i.id) as StockForecast }))
    const active = list.filter((i) => i.active)
    const count = (s: string) => active.filter((i) => i.status === s).length
    // "Repor em breve": está em ordem hoje, mas no ritmo das vendas acaba em até 7 dias.
    const soon = active.filter((i) => i.status === 'OK' && (i.forecast.level === 'NOW' || i.forecast.level === 'SOON')).length
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      items: list,
      summary: { total: active.length, low: count('LOW'), out: count('OUT'), negative: count('NEGATIVE'), attention: active.filter((i) => i.status !== 'OK').length, soon },
    })
  })

  r.post('/stock/items', requireManager, async (req, res) => {
    const companyId = req.tenant!.id
    const user = req.companyUser!
    const body = parse(createItemSchema, req.body)
    const dup = await db.stockItem.findFirst({ where: { companyId, name: { equals: body.name, mode: 'insensitive' } }, select: { id: true } })
    if (dup) throw new HttpError(409, NAME_TAKEN, 'CONFLICT')
    try {
      const item = await db.$transaction(async (tx) => {
        await lockCompany(tx, companyId)
        const created = await tx.stockItem.create({ data: { companyId, name: body.name, unit: body.unit, minQty: body.minQty } })
        if (body.initialQty) {
          await tx.stockMovement.create({ data: { companyId, itemId: created.id, kind: 'ENTRY', qty: body.initialQty, note: 'Saldo inicial', createdByUserId: user.id, createdByName: user.name } })
        }
        return created
      })
      events.publish(companyId, { type: 'stock.updated' })
      res.status(201).json({ item: itemDto(item, body.initialQty ?? 0) })
    } catch (err) {
      if (isCode(err, 'P2002')) throw new HttpError(409, NAME_TAKEN, 'CONFLICT')
      throw err
    }
  })

  // A unidade NÃO muda depois de criada: trocar g por ml deixaria o histórico e as fichas técnicas sem sentido.
  r.patch('/stock/items/:id', requireManager, async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const body = parse(patchItemSchema, req.body)
    if (body.name) {
      const dup = await db.stockItem.findFirst({ where: { companyId, id: { not: id }, name: { equals: body.name, mode: 'insensitive' } }, select: { id: true } })
      if (dup) throw new HttpError(409, NAME_TAKEN, 'CONFLICT')
    }
    try {
      const { count } = await db.stockItem.updateMany({ where: { id, companyId }, data: body })
      if (count !== 1) throw new HttpError(404, 'Insumo não encontrado.', 'NOT_FOUND')
    } catch (err) {
      if (isCode(err, 'P2002')) throw new HttpError(409, NAME_TAKEN, 'CONFLICT')
      throw err
    }
    const item = await db.stockItem.findFirstOrThrow({ where: { id, companyId }, include: { _count: { select: { recipeLines: true } } } })
    const bal = await stockBalances(db, companyId, [id])
    events.publish(companyId, { type: 'stock.updated' })
    res.json({ item: itemDto(item, bal.get(id) ?? 0, item._count.recipeLines) })
  })

  // Só apaga o que nunca foi usado (cadastrado por engano). Com histórico ou em ficha técnica, a saída é desativar.
  r.delete('/stock/items/:id', requireManager, async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const item = await tx.stockItem.findFirst({ where: { id, companyId }, select: { id: true } })
      if (!item) throw new HttpError(404, 'Insumo não encontrado.', 'NOT_FOUND')
      const [moves, lines] = await Promise.all([tx.stockMovement.count({ where: { companyId, itemId: id } }), tx.recipeLine.count({ where: { companyId, itemId: id } })])
      if (moves > 0) throw new HttpError(409, 'Este insumo tem histórico e não pode ser apagado. Desative-o para tirá-lo da lista.', 'HAS_HISTORY')
      if (lines > 0) throw new HttpError(409, 'Este insumo está em fichas técnicas. Tire-o das fichas ou desative-o.', 'IN_RECIPES')
      await tx.stockItem.delete({ where: { id_companyId: { id, companyId } } })
    })
    events.publish(companyId, { type: 'stock.updated' })
    res.json({ ok: true })
  })

  /** Entrada e perda compartilham o caminho: segura a empresa, confere o insumo, confere o saldo (perda) e grava no livro. */
  const post = (kind: 'ENTRY' | 'LOSS') => async (req: import('express').Request, res: import('express').Response) => {
    const companyId = req.tenant!.id
    const user = req.companyUser!
    const itemId = uuidParam(req.params.id)
    const body = kind === 'ENTRY' ? parse(entrySchema, req.body) : parse(lossSchema, req.body)
    const note = body.note && body.note.length > 0 ? body.note : null
    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const item = await tx.stockItem.findFirst({ where: { id: itemId, companyId } })
      if (!item) throw new HttpError(404, 'Insumo não encontrado.', 'NOT_FOUND')
      if (!item.active) throw new HttpError(409, 'Este insumo está desativado. Reative-o para lançar.', 'ITEM_INACTIVE')
      const balance = (await stockBalances(tx, companyId, [itemId])).get(itemId) ?? 0
      if (kind === 'LOSS' && body.qty > balance) {
        throw new HttpError(409, `Só há ${qtyLabel(Math.max(balance, 0), item.unit)} em estoque. Para corrigir um saldo errado, peça ao dono uma contagem de inventário.`, 'INSUFFICIENT', { balance })
      }
      const qty = kind === 'ENTRY' ? body.qty : -body.qty
      const movement = await tx.stockMovement.create({ data: { companyId, itemId, kind, qty, note, createdByUserId: user.id, createdByName: user.name } })
      return { item, movement, balance: balance + qty }
    })
    events.publish(companyId, { type: 'stock.updated' })
    res.status(201).json({ item: itemDto(out.item, out.balance), movementId: out.movement.id })
  }
  r.post('/stock/items/:id/entry', post('ENTRY'))
  r.post('/stock/items/:id/loss', post('LOSS'))

  /**
   * Contagem de inventário (só o dono): ele informa quanto CONTOU de cada insumo e o sistema grava a diferença para o saldo ficar igual.
   * A contagem vale para o momento em que é salva. Itens que ele não listou ficam como estão.
   */
  r.post('/stock/count', requireManager, async (req, res) => {
    const companyId = req.tenant!.id
    const user = req.companyUser!
    const body = parse(countSchema, req.body)
    const ids = body.lines.map((l) => l.itemId)
    if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Há insumo repetido na contagem.', 'VALIDATION')
    const note = body.note && body.note.length > 0 ? body.note : null

    const results = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const items = await tx.stockItem.findMany({ where: { companyId, id: { in: ids } } })
      if (items.length !== ids.length) throw new HttpError(404, 'Algum insumo da contagem não foi encontrado.', 'NOT_FOUND')
      if (items.some((i) => !i.active)) throw new HttpError(409, 'Há insumo desativado na contagem. Reative-o ou tire-o da lista.', 'ITEM_INACTIVE')
      const byId = new Map(items.map((i) => [i.id, i]))
      const balances = await stockBalances(tx, companyId, ids)
      const out = body.lines.map((l) => {
        const before = balances.get(l.itemId) ?? 0
        const it = byId.get(l.itemId)!
        return { itemId: l.itemId, name: it.name, unit: it.unit, before, counted: l.counted, delta: l.counted - before }
      })
      // Mesmo quando a diferença é zero, a contagem fica registrada ("conferido em tal dia por fulano").
      await tx.stockMovement.createMany({
        data: out.map((o) => ({ companyId, itemId: o.itemId, kind: 'COUNT' as const, qty: o.delta, note, createdByUserId: user.id, createdByName: user.name })),
      })
      return out
    })
    events.publish(companyId, { type: 'stock.updated' })
    res.status(201).json({ results, changed: results.filter((x) => x.delta !== 0).length })
  })

  // Histórico (livro). Mais recente primeiro. Staff e dono leem.
  r.get('/stock/movements', async (req, res) => {
    const companyId = req.tenant!.id
    const q = parse(movementsQuery, req.query)
    const where = { companyId, ...(q.itemId ? { itemId: q.itemId } : {}), ...(q.kind ? { kind: q.kind } : {}) }
    const [rows, total] = await Promise.all([
      db.stockMovement.findMany({
        where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: q.limit, skip: q.offset,
        include: { item: { select: { name: true, unit: true } }, order: { select: { number: true } } },
      }),
      db.stockMovement.count({ where }),
    ])
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      total,
      movements: rows.map((m) => ({
        id: m.id, itemId: m.itemId, itemName: m.item.name, unit: m.item.unit, kind: m.kind, qty: m.qty, note: m.note,
        orderNumber: m.order?.number ?? null, createdByName: m.createdByName, createdAt: m.createdAt,
      })),
    })
  })

  // ───────────── Ficha técnica (só o dono) ─────────────

  // Todos os produtos com a ficha de cada um e quantos ativos ainda estão sem ficha (esses não baixam estoque).
  r.get('/stock/recipes', requireManager, async (req, res) => {
    const companyId = req.tenant!.id
    const [products, lines] = await Promise.all([
      db.product.findMany({ where: { companyId }, orderBy: [{ category: { name: 'asc' } }, { name: 'asc' }], select: { id: true, name: true, active: true, category: { select: { name: true } } } }),
      db.recipeLine.findMany({ where: { companyId }, include: { item: { select: { name: true, unit: true, active: true } } }, orderBy: [{ item: { name: 'asc' } }, { id: 'asc' }] }), // por nome do insumo: a ordem não muda de uma abertura para outra
    ])
    const byProduct = new Map<string, typeof lines>()
    for (const l of lines) byProduct.set(l.productId, [...(byProduct.get(l.productId) ?? []), l])
    const list = products.map((p) => ({
      id: p.id, name: p.name, active: p.active, categoryName: p.category.name,
      lines: (byProduct.get(p.id) ?? []).map((l) => ({ itemId: l.itemId, itemName: l.item.name, unit: l.item.unit, itemActive: l.item.active, qty: l.qty })),
    }))
    res.setHeader('Cache-Control', 'no-store')
    res.json({ products: list, withoutRecipe: list.filter((p) => p.active && p.lines.length === 0).length })
  })

  // A ficha de UM produto (é o que o cadastro do produto abre; não precisa carregar o cardápio inteiro).
  r.get('/stock/recipes/:productId', requireManager, async (req, res) => {
    const companyId = req.tenant!.id
    const productId = uuidParam(req.params.productId)
    if (!(await db.product.findFirst({ where: { id: productId, companyId }, select: { id: true } }))) throw new HttpError(404, 'Produto não encontrado.', 'NOT_FOUND')
    const lines = await db.recipeLine.findMany({ where: { companyId, productId }, include: { item: { select: { name: true, unit: true, active: true } } }, orderBy: [{ item: { name: 'asc' } }, { id: 'asc' }] })
    res.setHeader('Cache-Control', 'no-store')
    res.json({ lines: lines.map((l) => ({ itemId: l.itemId, itemName: l.item.name, unit: l.item.unit, itemActive: l.item.active, qty: l.qty })) })
  })

  // Troca a ficha inteira do produto (o que não vier na lista sai). Só vale para os pedidos FUTUROS: o que já foi baixado não muda.
  r.put('/stock/recipes/:productId', requireManager, async (req, res) => {
    const companyId = req.tenant!.id
    const productId = uuidParam(req.params.productId)
    const body = parse(recipeSchema, req.body)
    const ids = body.lines.map((l) => l.itemId)
    if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Há insumo repetido na ficha técnica.', 'VALIDATION')

    await db.$transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id: productId, companyId }, select: { id: true } })
      if (!product) throw new HttpError(404, 'Produto não encontrado.', 'NOT_FOUND')
      const items = await tx.stockItem.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true, active: true } })
      if (items.length !== ids.length) throw new HttpError(404, 'Algum insumo da ficha não foi encontrado.', 'NOT_FOUND')
      const current = new Set((await tx.recipeLine.findMany({ where: { companyId, productId }, select: { itemId: true } })).map((l) => l.itemId))
      const inactiveNew = items.find((i) => !i.active && !current.has(i.id))
      if (inactiveNew) throw new HttpError(409, `O insumo "${inactiveNew.name}" está desativado. Reative-o para usar na ficha técnica.`, 'ITEM_INACTIVE')
      await tx.recipeLine.deleteMany({ where: { companyId, productId, itemId: { notIn: ids } } })
      for (const l of body.lines) {
        await tx.recipeLine.upsert({
          where: { productId_itemId: { productId, itemId: l.itemId } },
          create: { companyId, productId, itemId: l.itemId, qty: l.qty },
          update: { qty: l.qty },
        })
      }
    })
    events.publish(companyId, { type: 'stock.updated' })
    res.json({ ok: true })
  })

  return r
}
