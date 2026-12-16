import { Router } from 'express'
import { can, requirePermission } from '../lib/auth.js'
import { systemStats } from '../lib/systemStats.js'
import { todayInSaoPaulo } from '../shared/catalog.js'
import type { Ctx } from '../app.js'
import { SERVER_ONLINE_WINDOW_MS } from './servers.js'

/** Aviso da Visão geral: o que merece um olhar. `to` é a tela do painel para onde o aviso leva (opcional). */
type Attention = { id: string; tone: 'warn' | 'info' | 'brand' | 'bad'; title: string; text: string; to: string | null }

export function overviewRoutes({ db, cfg }: Ctx) {
  const r = Router()

  r.get('/', requirePermission('companies.read'), async (req, res) => {
    const byStatus = await db.company.groupBy({ by: ['status'], where: { isLoadTest: false, isClone: false, archivedAt: null }, _count: { _all: true } })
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

    // ───── Hoje (fuso de São Paulo, sem horário de verão desde 2019: -03:00 o ano todo) ─────
    // Só conta o que está NESTE banco (empresas do servidor principal): empresas de servidor secundário guardam os pedidos lá.
    const dayStart = new Date(`${todayInSaoPaulo()}T00:00:00-03:00`)
    // Pedidos do robô de carga (cópias de teste) não entram nos números do dia.
    const testIds = (await db.company.findMany({ where: { OR: [{ isLoadTest: true }, { isClone: true }] }, select: { id: true } })).map((c) => c.id)
    const [ordersToday, openTabs, hourly] = await Promise.all([
      db.order.aggregate({ where: { createdAt: { gte: dayStart }, status: { not: 'CANCELED' }, NOT: { companyId: { in: testIds } } }, _count: { _all: true }, _sum: { totalCents: true } }),
      db.tab.count({ where: { status: { in: ['OPEN', 'BILL_REQUESTED', 'PAYING'] }, NOT: { companyId: { in: testIds } } } }),
      db.$queryRaw<{ h: number; n: bigint }[]>`
        SELECT EXTRACT(HOUR FROM ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo'))::int AS h, COUNT(*) AS n
        FROM orders o WHERE "createdAt" >= ${dayStart} AND status <> 'CANCELED'
          AND NOT EXISTS (SELECT 1 FROM companies c WHERE c.id = o."companyId" AND (c."isLoadTest" OR c."isClone")) GROUP BY h`,
    ])
    const ordersByHour = Array.from({ length: 24 }, () => 0)
    for (const row of hourly) if (row.h >= 0 && row.h < 24) ordersByHour[row.h] = Number(row.n)
    const today = {
      orders: ordersToday._count._all,
      // Valor vendido: dado financeiro dos clientes, só para quem também vê cobranças.
      salesCents: can(req, 'billing.read') ? (ordersToday._sum.totalCents ?? 0) : null,
      openTabs,
    }

    // ───── Servidor principal e servidores extras ─────
    const system = await systemStats(db, cfg.uploadDir)
    const servers = await db.server.findMany({ orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], select: { id: true, name: true, isPrimary: true, active: true, lastSeenAt: true, tokenHash: true } })
    const counts2 = await db.company.groupBy({ by: ['serverId'], where: { isLoadTest: false, isClone: false, archivedAt: null }, _count: { _all: true } })
    const now = Date.now()
    const extra = servers.filter((s) => !s.isPrimary).map((s) => ({
      id: s.id, name: s.name, active: s.active,
      online: s.lastSeenAt ? now - s.lastSeenAt.getTime() < SERVER_ONLINE_WINDOW_MS : false,
      companies: counts2.find((c) => c.serverId === s.id)?._count._all ?? 0,
    }))

    // ───── Avisos ─────
    const attention: Attention[] = []
    const GB = 1024 ** 3
    if (system.disk && system.disk.usedBytes / system.disk.totalBytes >= 0.85) {
      attention.push({ id: 'disk', tone: 'bad', title: 'Disco quase cheio', text: `Usando ${Math.round((system.disk.usedBytes / system.disk.totalBytes) * 100)}% de ${(system.disk.totalBytes / GB).toFixed(0)} GB. Fotos e banco precisam de espaço para crescer.`, to: null })
    }
    if (system.memory && system.memory.usedBytes / system.memory.totalBytes >= 0.9) {
      attention.push({ id: 'memory', tone: 'warn', title: 'Memória alta', text: 'O servidor está usando quase toda a memória. Se isso durar, vale olhar o que está consumindo.', to: null })
    }
    if (!system.db.ok) attention.push({ id: 'db', tone: 'bad', title: 'Banco de dados não respondeu', text: 'A consulta de teste ao banco falhou agora há pouco.', to: null })
    for (const s of extra) if (s.active && !s.online) attention.push({ id: `srv-${s.id}`, tone: 'bad', title: `Servidor ${s.name} sem sinal`, text: 'Não manda sinal de vida há mais de 3 minutos. As empresas que moram nele podem estar fora do ar.', to: '/servidores' })
    const [pendingAccess, withLogo] = await Promise.all([
      db.company.findMany({ where: { isLoadTest: false, isClone: false, archivedAt: null, setupCodeHash: { not: null }, setupCodeExpiresAt: { gt: new Date() }, status: { in: ['ONBOARDING', 'ACTIVE'] } }, select: { id: true, name: true }, orderBy: { createdAt: 'desc' }, take: 5 }),
      db.storedFile.findMany({ where: { kind: 'BRAND_LOGO' }, select: { companyId: true } }),
    ])
    for (const c of pendingAccess) attention.push({ id: `acc-${c.id}`, tone: 'info', title: `${c.name} ainda não entrou`, text: 'O link de primeiro acesso foi gerado e ninguém usou ainda. Vale um aviso por WhatsApp.', to: `/empresas/${c.id}` })
    const hasLogo = new Set(withLogo.map((f) => f.companyId))
    const noLogo = await db.company.findMany({ where: { isLoadTest: false, isClone: false, archivedAt: null, status: { in: ['ONBOARDING', 'ACTIVE'] }, server: { isPrimary: true }, id: { notIn: [...hasLogo] } }, select: { id: true, name: true }, orderBy: { createdAt: 'desc' }, take: 5 })
    for (const c of noLogo) attention.push({ id: `logo-${c.id}`, tone: 'brand', title: `${c.name} sem logo`, text: 'Painel e cardápio usam só a inicial do nome. Toque para enviar o logo.', to: `/empresas/${c.id}/identidade` })

    res.json({ counts, billing, recent, today, ordersByHour, system, servers: { primary: servers.find((s) => s.isPrimary)?.name ?? null, extra }, attention })
  })

  return r
}
