/**
 * Avaliações dos clientes (recurso "reviews"). Só o DONO lê: é opinião sobre o negócio, não ferramenta de atendimento.
 * O alerta de nota baixa chega pelo tempo real (evento `review.created` com `low: true`); aqui fica a lista e o resumo.
 *
 * Filtros (todos opcionais, combináveis): `rating` 1–5, `comment=1` (só com comentário), `q` (texto no comentário, no nº da mesa ou num
 * item do pedido), `days` (últimos N dias; sem ele = todas) e `page` (10 por página). O resumo e as contagens das abas respeitam
 * só o período e a busca, para os números das abas baterem com a lista de cada uma.
 */
import { Router } from 'express'
import { z } from 'zod'
import { parse } from '../lib/errors.js'
import { requireFeature } from '../lib/tenant.js'
import type { Ctx } from '../app.js'
import type { Prisma } from '../generated/prisma/client.js'

const PAGE_SIZE = 10
const querySchema = z.object({
  rating: z.coerce.number().int().min(1).max(5).optional(),
  comment: z.enum(['1']).optional(),
  q: z.string().trim().max(80).optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
})

export function tenantReviewRoutes({ db }: Ctx) {
  const r = Router()

  r.get('/reviews', requireFeature('reviews'), async (req, res) => {
    const companyId = req.tenant!.id
    const f = parse(querySchema, req.query)
    const since = f.days ? new Date(Date.now() - f.days * 86_400_000) : undefined

    // Base = período + busca. Cada aba soma um filtro em cima dela.
    const q = f.q?.length ? f.q : undefined
    const or: Prisma.ReviewWhereInput[] = []
    if (q) {
      or.push({ comment: { contains: q, mode: 'insensitive' } })
      const tabsHit = await db.tab.findMany({
        where: { companyId, OR: [{ table: { number: { equals: q, mode: 'insensitive' } } }, { orders: { some: { status: { not: 'CANCELED' }, items: { some: { name: { contains: q, mode: 'insensitive' } } } } } }] },
        select: { id: true }, take: 500,
      })
      or.push({ tabId: { in: tabsHit.map((t) => t.id) } })
    }
    const base: Prisma.ReviewWhereInput = { companyId, ...(since ? { createdAt: { gte: since } } : {}), ...(or.length ? { OR: or } : {}) }
    const where: Prisma.ReviewWhereInput = { ...base, ...(f.rating ? { rating: f.rating } : {}), ...(f.comment ? { comment: { not: null }, NOT: { comment: '' } } : {}) }

    const [total, rows, agg, groups, withComment] = await Promise.all([
      db.review.count({ where }),
      db.review.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (f.page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
      db.review.aggregate({ where: base, _avg: { rating: true }, _count: true }),
      db.review.groupBy({ by: ['rating'], where: base, _count: true }),
      db.review.count({ where: { ...base, comment: { not: null }, NOT: { comment: '' } } }),
    ])
    const tabs = await db.tab.findMany({
      where: { companyId, id: { in: rows.map((x) => x.tabId) } },
      select: { id: true, partySize: true, table: { select: { number: true } }, orders: { where: { status: { not: 'CANCELED' } }, select: { items: { select: { name: true } } } } },
    })
    const tabById = new Map(tabs.map((t) => [t.id, t]))
    const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
    for (const g of groups) distribution[g.rating] = g._count
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      summary: { count: agg._count, average: agg._avg.rating === null ? null : Math.round(agg._avg.rating * 10) / 10, distribution, withComment },
      page: { number: f.page, size: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) },
      reviews: rows.map((x) => {
        const t = tabById.get(x.tabId)
        // Itens do pedido daquela comanda (sem repetir nome; até 6): o "produto relacionado" é o que a mesa pediu, não algo que o cliente escolheu.
        const items = [...new Set((t?.orders ?? []).flatMap((o) => o.items.map((i) => i.name)))].slice(0, 6)
        return { id: x.id, rating: x.rating, comment: x.comment, createdAt: x.createdAt, tableNumber: t?.table.number ?? null, partySize: t?.partySize ?? null, items }
      }),
    })
  })

  return r
}
