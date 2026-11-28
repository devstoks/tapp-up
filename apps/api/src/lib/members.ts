/**
 * As PESSOAS da mesa, como o atendente vê: quem pediu o quê, quanto cada um deve e se cada um tem cartão de fidelidade.
 *
 * A pessoa não é uma linha no banco: sai dos nomes dos celulares (`tab_devices.name`) e do "para quem" dos itens (`order_items.dinerName`).
 * Só o cartão de fidelidade é guardado (`tab_member_cards`). Nada aqui mexe em dinheiro: os totais da comanda continuam vindo de `tabTotals`.
 */
import type { Db, Tx } from '../db.js'
import { formatPhone, loadProgram, stampBalances } from './loyalty.js'
import { feeCents } from './orders.js'
import { deviceDisplay } from './tabs.js'
import { STAFF_MEMBER_KEY, STAFF_MEMBER_NAME, deviceMemberKey, nameKey } from './memberKeys.js'

export type MemberItem = {
  id: string; orderId: string; orderNumber: number; orderStatus: string
  name: string; quantity: number; unitPriceCents: number; totalCents: number
  choices: { group: string; name: string; priceDeltaCents: number }[]; note: string | null
}
export type MemberBase = {
  key: string; name: string
  items: MemberItem[]
  orderCount: number
  subtotalCents: number
  /** A parte da taxa de serviço desta pessoa (rateio sem sobra: a soma de todas é exatamente a taxa da comanda). */
  feeCents: number
  totalCents: number
}

/** Rateia `total` entre as partes na proporção de `weights`, sem perder nem criar centavo (maiores restos ficam com o troco). */
export function splitProportional(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0)
  if (total <= 0 || sum <= 0) return weights.map(() => 0)
  const raw = weights.map((w) => (total * w) / sum)
  const base = raw.map(Math.floor)
  let left = total - base.reduce((s, v) => s + v, 0)
  const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac || a.i - b.i)
  for (const { i } of order) { if (left <= 0) break; base[i]! += 1; left -= 1 }
  return base
}

type DeviceRow = { id: string; name: string | null; label: string; createdAt: Date }
type OrderRow = {
  id: string; number: number; status: string; deviceId: string | null
  items: { id: string; name: string; quantity: number; unitPriceCents: number; note: string | null; dinerName: string | null; choices: unknown }[]
}

/** Agrupa os itens (de pedidos não cancelados) por pessoa e rateia a taxa. Função pura: dá para testar sem banco. */
export function groupMembers(devices: DeviceRow[], orders: OrderRow[], serviceFeeCents: number): MemberBase[] {
  const byKey = new Map<string, { key: string; name: string; items: MemberItem[]; orders: Set<string>; device: boolean }>()
  const touch = (key: string, name: string, device = false) => {
    let m = byKey.get(key)
    if (!m) { m = { key, name, items: [], orders: new Set(), device }; byKey.set(key, m) }
    return m
  }
  const ordersByDevice = new Map<string, number>()
  for (const o of orders) if (o.deviceId && o.status !== 'CANCELED') ordersByDevice.set(o.deviceId, (ordersByDevice.get(o.deviceId) ?? 0) + 1)
  const devById = new Map(devices.map((d) => [d.id, d]))
  // Quem sentou à mesa entra primeiro, na ordem em que chegou.
  for (const d of [...devices].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) touch(deviceMemberKey(d), deviceDisplay(d), true)

  for (const o of orders) {
    if (o.status === 'CANCELED') continue
    const dev = o.deviceId ? devById.get(o.deviceId) : undefined
    for (const i of o.items) {
      const dn = i.dinerName?.trim()
      const m = dn && nameKey(dn)
        ? touch(nameKey(dn), dn)
        : dev ? touch(deviceMemberKey(dev), deviceDisplay(dev), true) : touch(STAFF_MEMBER_KEY, STAFF_MEMBER_NAME)
      m.items.push({
        id: i.id, orderId: o.id, orderNumber: o.number, orderStatus: o.status, name: i.name, quantity: i.quantity,
        unitPriceCents: i.unitPriceCents, totalCents: i.unitPriceCents * i.quantity,
        choices: i.choices as MemberItem['choices'], note: i.note,
      })
      m.orders.add(o.id)
    }
  }

  // Celular que só pediu "para" outras pessoas não vira uma pessoa a mais (ela já aparece pelo nome); o que ainda não pediu nada fica.
  const list = [...byKey.values()].filter((m) => !(m.device && m.items.length === 0 && deviceAlreadyOrdered(m.key, devices, ordersByDevice)))
  const subs = list.map((m) => m.items.reduce((s, i) => s + i.totalCents, 0))
  const fees = splitProportional(serviceFeeCents, subs)
  return list.map((m, idx) => ({
    key: m.key, name: m.name, items: m.items, orderCount: m.orders.size,
    subtotalCents: subs[idx]!, feeCents: fees[idx]!, totalCents: subs[idx]! + fees[idx]!,
  }))
}

/** Algum celular desta pessoa já fez pedido (mesmo que para outros)? */
function deviceAlreadyOrdered(key: string, devices: DeviceRow[], ordersByDevice: Map<string, number>): boolean {
  return devices.some((d) => deviceMemberKey(d) === key && (ordersByDevice.get(d.id) ?? 0) > 0)
}

export type MemberCard = {
  customerId: string; name: string; phone: string | null; stamps: number
  /** Dá para trocar o prêmio com este cartão agora (comanda em cobrança, sem prêmio já aplicado, carimbos suficientes). */
  canRedeem: boolean
  /** O prêmio desta comanda foi aplicado com este cartão. */
  redeemed: boolean
}
export type MemberDto = MemberBase & { card: MemberCard | null }

type Q = Db | Tx

/** As pessoas da comanda (sem fidelidade): itens, subtotal e parte da taxa de cada uma. */
export async function loadBaseMembers(q: Q, companyId: string, tabId: string) {
  const tab = await q.tab.findFirst({
    where: { id: tabId, companyId },
    select: {
      status: true, customerId: true, serviceFeeBps: true,
      devices: { select: { id: true, name: true, label: true, createdAt: true } },
      orders: { orderBy: { number: 'asc' }, select: { id: true, number: true, status: true, deviceId: true, totalCents: true, items: { orderBy: { id: 'asc' }, select: { id: true, name: true, quantity: true, unitPriceCents: true, note: true, dinerName: true, choices: true } } } },
      memberCards: { select: { memberKey: true, memberName: true, customerId: true } },
    },
  })
  if (!tab) return null
  const subtotal = tab.orders.filter((o) => o.status !== 'CANCELED').reduce((s, o) => s + o.totalCents, 0)
  const members = groupMembers(tab.devices, tab.orders, feeCents(subtotal, tab.serviceFeeBps))
  // Pessoa que tem cartão mas sumiu da lista (pedidos cancelados): continua aparecendo, para o atendente saber quem vai ganhar o carimbo.
  for (const c of tab.memberCards) {
    if (!members.some((m) => m.key === c.memberKey)) members.push({ key: c.memberKey, name: c.memberName, items: [], orderCount: 0, subtotalCents: 0, feeCents: 0, totalCents: 0 })
  }
  return { tab, members }
}

/**
 * As pessoas da comanda já com o cartão de cada uma. `looseCard` é o cartão ligado à comanda que não é de nenhuma pessoa da lista
 * (ligado pelo celular com outro nome, ou antes de existir "cartão por pessoa").
 * Sem o recurso "loyalty" (ou sem programa), `card` vem sempre vazio.
 */
export async function loadMembers(q: Q, companyId: string, tabId: string, features: readonly string[]): Promise<{ members: MemberDto[]; looseCard: MemberCard | null } | null> {
  const base = await loadBaseMembers(q, companyId, tabId)
  if (!base) return null
  const { tab, members: list } = base
  const program = features.includes('loyalty') ? await loadProgram(q, companyId) : null
  if (!program) return { members: list.map((m) => ({ ...m, card: null })), looseCard: null }

  const ids = [...new Set([...tab.memberCards.map((c) => c.customerId), ...(tab.customerId ? [tab.customerId] : [])])]
  const customers = ids.length ? await q.loyaltyCustomer.findMany({ where: { companyId, id: { in: ids }, anonymizedAt: null }, select: { id: true, name: true, phone: true } }) : []
  const cust = new Map(customers.map((c) => [c.id, c]))
  const stamps = await stampBalances(q, companyId, [...cust.keys()])
  const reward = await q.payment.findFirst({ where: { companyId, tabId, method: 'REWARD', status: 'APPROVED' }, select: { id: true } })
  const redeemedBy = reward ? (await q.loyaltyLedger.findFirst({ where: { companyId, tabId, kind: 'REDEEM', paymentId: reward.id }, select: { customerId: true } }))?.customerId ?? null : null
  const cardOf = (customerId: string): MemberCard | null => {
    const c = cust.get(customerId)
    if (!c) return null
    const n = stamps.get(c.id) ?? 0
    return {
      customerId: c.id, name: c.name, phone: c.phone ? formatPhone(c.phone) : null, stamps: n,
      canRedeem: program.active && !reward && tab.status === 'PAYING' && n >= program.stampsNeeded,
      redeemed: redeemedBy === c.id,
    }
  }

  const keyToCustomer = new Map(tab.memberCards.map((c) => [c.memberKey, c.customerId]))
  // Cartão principal sem dono: se o nome do cartão bate com o de uma pessoa da mesa, é dela; senão fica "solto".
  let loose: string | null = null
  const primary = tab.customerId
  if (primary && ![...keyToCustomer.values()].includes(primary)) {
    const c = cust.get(primary)
    const match = c ? list.find((m) => nameKey(m.name) === nameKey(c.name) && !keyToCustomer.has(m.key)) : undefined
    if (match) keyToCustomer.set(match.key, primary)
    else loose = primary
  }
  const members = list.map((m) => {
    const cid = keyToCustomer.get(m.key)
    return { ...m, card: cid ? cardOf(cid) : null }
  })
  return { members, looseCard: loose ? cardOf(loose) : null }
}
