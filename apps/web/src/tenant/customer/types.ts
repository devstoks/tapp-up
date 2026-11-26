/** O que a API devolve para o celular do cliente (rotas /tenant/table/:code/...). */
export type Phase = 'FREE' | 'AWAITING_STAFF' | 'JOIN_REQUIRED' | 'OPEN' | 'BILL_REQUESTED' | 'PAYING' | 'PAID' | 'CANCELED'
export type OrderStatus = 'RECEIVED' | 'PREPARING' | 'READY' | 'DELIVERED' | 'CANCELED'

export type TabItem = {
  id: string; name: string; quantity: number; unitPriceCents: number; note: string | null
  choices: { group: string; name: string; priceDeltaCents: number }[]
}
export type TabOrder = {
  id: string; number: number; status: OrderStatus; totalCents: number; note: string | null; createdAt: string
  mine: boolean; deviceLabel: string; items: TabItem[]
}
export type TabView = {
  id: string; status: string; tableNumber: string; partySize: number | null; serviceFeeBps: number
  subtotalCents: number; serviceFeeCents: number; totalCents: number; paidCents: number; remainingCents: number
  orders: TabOrder[]; payments: { id: string; method: string; amountCents: number; approvedAt: string | null }[]
}
export type TableState = {
  table: { number: string }
  phase: Phase
  canOrder: boolean
  askPartySize: boolean
  serviceFeeBps: number
  tab: TabView | null
  wifi: { name: string; password: string | null } | null
  /** null = recurso desligado */
  bell: { open: boolean; since: string | null } | null
  review: { canReview: boolean; reviewed: boolean } | null
}
