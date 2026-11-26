/**
 * Avaliações dos clientes (recurso "reviews"). Só o DONO lê: é opinião sobre o negócio, não ferramenta de atendimento.
 * O alerta de nota baixa chega pelo tempo real (evento `review.created` com `low: true`); aqui fica a lista e o resumo.
 */
import { Router } from 'express'
import { requireOwner } from '../lib/companyAuth.js'
import { requireFeature } from '../lib/tenant.js'
import type { Ctx } from '../app.js'

export function tenantReviewRoutes({ db }: Ctx) {
  const r = Router()

  r.get('/reviews', requireFeature('reviews'), requireOwner, async (req, res) => {
    const companyId = req.tenant!.id
    const [rows, agg, groups] = await Promise.all([
      db.review.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      db.review.aggregate({ where: { companyId }, _avg: { rating: true }, _count: true }),
      db.review.groupBy({ by: ['rating'], where: { companyId }, _count: true }),
    ])
    const tabs = await db.tab.findMany({ where: { companyId, id: { in: rows.map((x) => x.tabId) } }, select: { id: true, partySize: true, table: { select: { number: true } } } })
    const tabById = new Map(tabs.map((t) => [t.id, t]))
    const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
    for (const g of groups) distribution[g.rating] = g._count
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      summary: { count: agg._count, average: agg._avg.rating === null ? null : Math.round(agg._avg.rating * 10) / 10, distribution },
      reviews: rows.map((x) => ({ id: x.id, rating: x.rating, comment: x.comment, createdAt: x.createdAt, tableNumber: tabById.get(x.tabId)?.table.number ?? null, partySize: tabById.get(x.tabId)?.partySize ?? null })),
    })
  })

  return r
}
