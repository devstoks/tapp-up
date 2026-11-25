import { Router } from 'express'
import { can, requirePermission } from '../lib/auth.js'
import { todayInSaoPaulo } from '../shared/catalog.js'
import type { Ctx } from '../app.js'

export function overviewRoutes({ db }: Ctx) {
  const r = Router()

  r.get('/', requirePermission('companies.read'), async (req, res) => {
    const byStatus = await db.company.groupBy({ by: ['status'], _count: { _all: true } })
    const counts = { ONBOARDING: 0, ACTIVE: 0, SUSPENDED: 0, CANCELED: 0 } as Record<string, number>
    for (const g of byStatus) counts[g.status] = g._count._all

    let billing = null
    if (can(req, 'billing.read')) {
      const pending = await db.charge.findMany({ where: { status: 'PENDING' }, include: { company: { select: { id: true, name: true, slug: true } } } })
      const today = todayInSaoPaulo()
      let pendingCents = 0
      let overdueCents = 0
      const overdue = new Map<string, { id: string; name: string; slug: string; cents: number; oldestDue: string }>()
      for (const c of pending) {
        const due = c.dueDate.toISOString().slice(0, 10)
        pendingCents += c.amountCents
        if (due < today) {
          overdueCents += c.amountCents
          const cur = overdue.get(c.companyId) ?? { ...c.company, cents: 0, oldestDue: due }
          cur.cents += c.amountCents
          if (due < cur.oldestDue) cur.oldestDue = due
          overdue.set(c.companyId, cur)
        }
      }
      billing = { pendingCents, overdueCents, overdueCompanies: [...overdue.values()].sort((a, b) => a.oldestDue.localeCompare(b.oldestDue)).slice(0, 8) }
    }

    const recent = can(req, 'audit.read')
      ? (await db.auditLog.findMany({ orderBy: { id: 'desc' }, take: 8 })).map((a) => ({ id: a.id.toString(), createdAt: a.createdAt, kind: a.kind, summary: a.summary, actorHandle: a.actorHandle }))
      : null

    res.json({ counts, billing, recent })
  })

  return r
}
