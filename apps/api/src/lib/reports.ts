/**
 * Relatórios do restaurante: o que o dono olha para saber como o negócio vai.
 *
 * Definições (as mesmas na tela e nos testes; mudar uma definição é decisão, não ajuste):
 *  - FATURAMENTO = comandas PAGAS cujo `paidAt` cai no período. Total da comanda = subtotal dos pedidos não cancelados + taxa de serviço
 *    (a taxa é calculada UMA vez sobre o subtotal, com a mesma função `feeCents` da comanda, para os números baterem com o que o cliente pagou).
 *  - TICKET MÉDIO por comanda = faturamento ÷ comandas pagas. Por PESSOA = faturamento das comandas que informaram "para quantas pessoas" ÷ essas pessoas
 *    (comanda sem esse número fica fora da conta por pessoa, para não distorcer).
 *  - FORMAS DE PAGAMENTO = pagamentos APROVADOS no período (pela data da aprovação).
 *  - MAIS PEDIDOS e HORÁRIOS = pedidos feitos no período, sem os cancelados (mesmo de comandas ainda abertas): mede o que o cliente pede, não o que já foi pago.
 *  - Dias e horas sempre no fuso do restaurante (America/Sao_Paulo; o Brasil não tem horário de verão desde 2019).
 */
import type { Db } from '../db.js'
import { feeCents } from './orders.js'

export const REPORT_TZ = 'America/Sao_Paulo'
export const MAX_REPORT_DAYS = 93
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Dias do período, do primeiro ao último (inclusive), como "AAAA-MM-DD". Só aritmética de calendário: sem fuso, sem horário de verão. */
export function listDays(from: string, to: string): string[] {
  const out: string[] = []
  const end = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10))
  for (let t = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10)); t <= end; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}

/** Data de hoje no fuso do restaurante, "AAAA-MM-DD". */
export const todayLocal = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: REPORT_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

export const isRealDate = (s: string) => DATE_RE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s

type TabRow = { partySize: number | null; bps: number; day: string; subtotal: bigint }
type MethodRow = { method: string; n: number; cents: bigint }
type HourRow = { hour: number; n: number; cents: bigint }
type ProductRow = { productId: string | null; name: string; qty: bigint; cents: bigint }

export async function buildSummary(db: Db, companyId: string, from: string, to: string) {
  const tz = REPORT_TZ
  // Limites do período em UTC "sem fuso" (como o banco guarda): da meia-noite local de `from` até a meia-noite local do dia seguinte a `to`.
  const [tabRows, methodRows, hourRows, productRows, canceledOrders, canceledTabs, reviews] = await Promise.all([
    db.$queryRaw<TabRow[]>`
      SELECT t."partySize" AS "partySize", t."serviceFeeBps" AS bps,
             to_char((t."paidAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}::text, 'YYYY-MM-DD') AS day,
             COALESCE(SUM(o."totalCents") FILTER (WHERE o.status <> 'CANCELED'), 0)::bigint AS subtotal
      FROM tabs t LEFT JOIN orders o ON o."tabId" = t.id AND o."companyId" = t."companyId"
      WHERE t."companyId" = ${companyId}::uuid AND t.status = 'PAID'
        AND t."paidAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND t."paidAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      GROUP BY t.id`,
    db.$queryRaw<MethodRow[]>`
      SELECT method::text AS method, count(*)::int AS n, COALESCE(sum("amountCents"), 0)::bigint AS cents
      FROM payments
      WHERE "companyId" = ${companyId}::uuid AND status = 'APPROVED'
        AND "approvedAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND "approvedAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      GROUP BY method`,
    db.$queryRaw<HourRow[]>`
      SELECT EXTRACT(HOUR FROM (o."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}::text)::int AS hour, count(*)::int AS n, COALESCE(sum(o."totalCents"), 0)::bigint AS cents
      FROM orders o
      WHERE o."companyId" = ${companyId}::uuid AND o.status <> 'CANCELED'
        AND o."createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND o."createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      GROUP BY 1`,
    db.$queryRaw<ProductRow[]>`
      SELECT i."productId"::text AS "productId", i.name AS name, sum(i.quantity)::bigint AS qty, sum(i.quantity::bigint * i."unitPriceCents")::bigint AS cents
      FROM order_items i JOIN orders o ON o.id = i."orderId" AND o."companyId" = i."companyId"
      WHERE i."companyId" = ${companyId}::uuid AND o.status <> 'CANCELED'
        AND o."createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND o."createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      GROUP BY i."productId", i.name
      ORDER BY qty DESC, cents DESC, i.name ASC
      LIMIT 15`,
    db.$queryRaw<{ n: number; cents: bigint }[]>`
      SELECT count(*)::int AS n, COALESCE(sum("totalCents"), 0)::bigint AS cents FROM orders
      WHERE "companyId" = ${companyId}::uuid AND status = 'CANCELED'
        AND "canceledAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND "canceledAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'`,
    db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM tabs
      WHERE "companyId" = ${companyId}::uuid AND status = 'CANCELED'
        AND "canceledAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND "canceledAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'`,
    db.$queryRaw<{ n: number; avg: number | null }[]>`
      SELECT count(*)::int AS n, avg(rating)::float8 AS avg FROM reviews
      WHERE "companyId" = ${companyId}::uuid
        AND "createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND "createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'`,
  ])

  const days = listDays(from, to)
  const byDay = new Map(days.map((d) => [d, { date: d, tabs: 0, totalCents: 0 }]))
  let subtotalCents = 0, serviceFeeCents = 0, partyTabs = 0, partyPeople = 0, partyCents = 0
  for (const t of tabRows) {
    const sub = Number(t.subtotal)
    const fee = feeCents(sub, t.bps)
    subtotalCents += sub; serviceFeeCents += fee
    const slot = byDay.get(t.day)
    if (slot) { slot.tabs += 1; slot.totalCents += sub + fee }
    if (t.partySize && t.partySize > 0) { partyTabs += 1; partyPeople += t.partySize; partyCents += sub + fee }
  }
  const paidTabs = tabRows.length
  const totalCents = subtotalCents + serviceFeeCents

  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, cents: 0 }))
  for (const h of hourRows) { const s = hours[h.hour]; if (s) { s.orders = h.n; s.cents = Number(h.cents) } }

  // Prêmio da fidelidade (REWARD) é desconto dado, não dinheiro recebido: sai de "formas de pagamento" e do "recebido" e aparece à parte.
  const allMethods = methodRows.map((m) => ({ method: m.method, payments: m.n, cents: Number(m.cents) })).sort((a, b) => b.cents - a.cents)
  const methods = allMethods.filter((m) => m.method !== 'REWARD')
  const rewards = allMethods.find((m) => m.method === 'REWARD')

  return {
    period: { from, to, days: days.length, timezone: REPORT_TZ },
    revenue: {
      paidTabs, subtotalCents, serviceFeeCents, totalCents,
      avgPerTabCents: paidTabs > 0 ? Math.round(totalCents / paidTabs) : null,
      avgPerPersonCents: partyPeople > 0 ? Math.round(partyCents / partyPeople) : null,
      people: partyPeople, tabsWithPartySize: partyTabs, tabsWithoutPartySize: paidTabs - partyTabs,
    },
    canceled: { orders: canceledOrders[0]?.n ?? 0, ordersCents: Number(canceledOrders[0]?.cents ?? 0n), tabs: canceledTabs[0]?.n ?? 0 },
    byMethod: methods,
    receivedCents: methods.reduce((s, m) => s + m.cents, 0),
    rewards: { count: rewards?.payments ?? 0, cents: rewards?.cents ?? 0 },
    byDay: [...byDay.values()],
    byHour: hours,
    topProducts: productRows.map((p) => ({ productId: p.productId, name: p.name, quantity: Number(p.qty), cents: Number(p.cents) })),
    reviews: { count: reviews[0]?.n ?? 0, average: reviews[0]?.avg == null ? null : Math.round(reviews[0].avg * 10) / 10 },
  }
}

/** Instante UTC (ms) da meia-noite LOCAL do dia "AAAA-MM-DD" no fuso do restaurante. */
function localMidnightMs(day: string): number {
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: REPORT_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const guess = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10))
  const p = Object.fromEntries(fmt.formatToParts(guess).map((x) => [x.type, Number(x.value)])) as Record<string, number>
  // O que o relógio local marcava no palpite, lido como se fosse UTC, menos o palpite = deslocamento do fuso.
  const localAsUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!)
  return guess - (localAsUtc - guess)
}

export type FlowPoint = { key: string; label: string; cents: number; orders: number; people: number; tabsOpened: number; occupied: number }

/**
 * Movimento da casa: três séries no mesmo eixo de tempo.
 *  - VENDAS = valor dos pedidos feitos no balde (mesma definição de "horários" do resumo: sem cancelados, mesmo de comandas abertas).
 *  - FLUXO DE CLIENTES = soma do "para quantas pessoas" das comandas ABERTAS naquele balde (comanda sem esse número não entra).
 *  - MESAS OCUPADAS = comandas que estiveram abertas em algum momento do balde (aberta = do `openedAt` até pagar ou cancelar).
 * Um dia só (from = to) vem hora a hora (24 pontos); mais de um dia vem dia a dia. Baldes que ainda não chegaram ficam zerados.
 */
export async function buildFlow(db: Db, companyId: string, from: string, to: string, now = new Date()) {
  const days = listDays(from, to)
  const hourly = days.length === 1
  const start = localMidnightMs(from)
  const end = start + days.length * 86_400_000 // o Brasil não tem horário de verão: todo dia local tem 24 h
  const [tabs, orders] = await Promise.all([
    db.tab.findMany({
      where: { companyId, openedAt: { lt: new Date(end) }, OR: [{ paidAt: { gt: new Date(start) } }, { canceledAt: { gt: new Date(start) } }, { AND: [{ paidAt: null }, { canceledAt: null }] }] },
      select: { openedAt: true, paidAt: true, canceledAt: true, partySize: true },
    }),
    db.order.findMany({ where: { companyId, status: { not: 'CANCELED' }, createdAt: { gte: new Date(start), lt: new Date(end) } }, select: { createdAt: true, totalCents: true } }),
  ])
  const step = hourly ? 3_600_000 : 86_400_000
  const size = hourly ? 24 : days.length
  const points: FlowPoint[] = Array.from({ length: size }, (_, i) => ({
    key: hourly ? String(i) : days[i]!, label: hourly ? `${i}h` : days[i]!, cents: 0, orders: 0, people: 0, tabsOpened: 0, occupied: 0,
  }))
  const slot = (ms: number) => Math.floor((ms - start) / step)
  for (const o of orders) { const p = points[slot(o.createdAt.getTime())]; if (p) { p.cents += o.totalCents; p.orders += 1 } }
  for (const t of tabs) {
    const opened = t.openedAt.getTime()
    const closed = (t.paidAt ?? t.canceledAt)?.getTime() ?? Number.POSITIVE_INFINITY
    const first = Math.max(0, slot(opened))
    const p = points[slot(opened)]
    if (p) { p.tabsOpened += 1; if (t.partySize && t.partySize > 0) p.people += t.partySize }
    for (let i = first; i < size; i++) {
      const bStart = start + i * step
      if (bStart >= closed || bStart > now.getTime()) break
      const b = points[i]; if (b) b.occupied += 1
    }
  }
  return { period: { from, to, timezone: REPORT_TZ }, unit: hourly ? ('hour' as const) : ('day' as const), points }
}
