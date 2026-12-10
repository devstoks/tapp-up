/**
 * Histórico de comandas (tela "Histórico", antes "Comandas"): o que JÁ FECHOU, mês a mês, com o cliente de fidelidade reconhecido
 * em cada mesa. A operação do dia (comandas abertas) mora no Salão; aqui é para consultar, filtrar e baixar a planilha.
 *
 * Regras:
 *  - só comandas FECHADAS (paga ou cancelada). O mês de uma comanda é o mês em que ela fechou (paidAt / canceledAt), no horário de Brasília;
 *  - o total de cada comanda é o de sempre (`tabTotals`), o mesmo da tela de comanda e dos relatórios;
 *  - "Cliente" = quem tem cartão de fidelidade ligado à comanda (o cartão da mesa e o de cada pessoa).
 */
import type { Db } from '../db.js'
import { tabTotals } from './orders.js'
import { METHOD_LABEL, localDateTime, moneyCell, csv } from './reportsCsv.js'
import { todayLocal } from './reports.js'

export const HISTORY_MAX = 5000
export const HISTORY_PAGE = 50
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export type HistoryFilter = { month: string | 'all'; status: 'all' | 'paid' | 'canceled'; q: string; loyalty: boolean; /** Só as comandas do modo demonstração (usado pelo painel da UPVO). */ onlyDemo?: boolean }

/** "2026-12" → [01/12 00:00, 01/01 00:00) em Brasília (UTC-3 fixo: o Brasil não tem horário de verão desde 2019). */
export function monthRange(month: string): { gte: Date; lt: Date } {
  const y = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  return { gte: new Date(`${month}-01T00:00:00-03:00`), lt: new Date(`${next}-01T00:00:00-03:00`) }
}
export const currentMonth = () => todayLocal().slice(0, 7)

export type HistoryRow = {
  id: string; status: 'PAID' | 'CANCELED'; tableNumber: string; partySize: number | null
  openedAt: Date; closedAt: Date; orders: number; subtotalCents: number; serviceFeeCents: number; totalCents: number
  methods: string[]; customers: string[]; cancelReason: string | null; isDemo: boolean
}

export async function loadHistory(db: Db, companyId: string, f: HistoryFilter) {
  const range = f.month === 'all' ? undefined : monthRange(f.month)
  const paid = { status: 'PAID' as const, ...(range ? { paidAt: range } : { paidAt: { not: null } }) }
  const canceled = { status: 'CANCELED' as const, ...(range ? { canceledAt: range } : { canceledAt: { not: null } }) }
  const closed = f.status === 'paid' ? paid : f.status === 'canceled' ? canceled : { OR: [paid, canceled] }

  const and: object[] = [closed]
  if (f.onlyDemo) and.push({ isDemo: true })
  if (f.loyalty) and.push({ OR: [{ customerId: { not: null } }, { memberCards: { some: {} } }] })
  const q = f.q.trim()
  if (q) {
    const has = { contains: q, mode: 'insensitive' as const }
    and.push({
      OR: [
        { table: { number: has } },
        { customer: { name: has } },
        { memberCards: { some: { OR: [{ memberName: has }, { customer: { name: has } }] } } },
        { orders: { some: { items: { some: { dinerName: has } } } } },
      ],
    })
  }

  const rows = await db.tab.findMany({
    where: { companyId, AND: and },
    orderBy: [{ paidAt: { sort: 'desc', nulls: 'last' } }, { canceledAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
    take: HISTORY_MAX + 1,
    select: {
      id: true, status: true, partySize: true, serviceFeeBps: true, openedAt: true, paidAt: true, canceledAt: true, cancelReason: true, isDemo: true,
      table: { select: { number: true } },
      customer: { select: { name: true } },
      memberCards: { select: { memberName: true, customer: { select: { name: true } } } },
      orders: { select: { status: true, totalCents: true } },
      payments: { select: { status: true, amountCents: true, method: true } },
    },
  })
  const truncated = rows.length > HISTORY_MAX
  const list: HistoryRow[] = rows.slice(0, HISTORY_MAX).map((t) => {
    const totals = tabTotals({ orders: t.orders, payments: t.payments, serviceFeeBps: t.serviceFeeBps })
    const customers = [...new Set([t.customer?.name, ...t.memberCards.map((c) => c.customer.name)].filter((n): n is string => !!n))]
    const methods = [...new Set(t.payments.filter((p) => p.status === 'APPROVED').map((p) => p.method as string))]
    return {
      id: t.id, status: t.status as 'PAID' | 'CANCELED', tableNumber: t.table.number, partySize: t.partySize, openedAt: t.openedAt,
      closedAt: (t.status === 'PAID' ? t.paidAt : t.canceledAt) ?? t.openedAt,
      orders: t.orders.filter((o) => o.status !== 'CANCELED').length,
      subtotalCents: totals.subtotalCents, serviceFeeCents: totals.serviceFeeCents, totalCents: totals.totalCents,
      methods, customers, cancelReason: t.cancelReason, isDemo: t.isDemo,
    }
  })
  // Mais recente primeiro, paga e cancelada misturadas pela hora em que fecharam (o banco põe cancelada, sem paidAt, em bloco).
  list.sort((a, b) => b.closedAt.getTime() - a.closedAt.getTime() || (a.id < b.id ? -1 : 1))
  const paidRows = list.filter((r) => r.status === 'PAID')
  const summary = {
    tabs: list.length, paid: paidRows.length, canceled: list.length - paidRows.length,
    revenueCents: paidRows.reduce((s, r) => s + r.totalCents, 0),
    withCustomer: list.filter((r) => r.customers.length > 0).length,
  }
  return { rows: list, summary, truncated }
}

export function historyCsv(rows: HistoryRow[]): string {
  return csv(
    ['Fechada em', 'Aberta em', 'Situação', 'Mesa', 'Pessoas', 'Cliente (fidelidade)', 'Pedidos', 'Consumo (R$)', 'Taxa de serviço (R$)', 'Total (R$)', 'Pago com', 'Motivo do cancelamento'],
    rows.map((r) => [
      localDateTime(r.closedAt), localDateTime(r.openedAt), r.status === 'PAID' ? 'Paga' : 'Cancelada', r.tableNumber, r.partySize,
      r.customers.join(' / ') || null, r.orders, moneyCell(r.subtotalCents), moneyCell(r.serviceFeeCents), moneyCell(r.totalCents),
      r.methods.map((m) => METHOD_LABEL[m] ?? m).join(' + ') || null, r.cancelReason,
    ]),
  )
}
