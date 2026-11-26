/** Formatos que a API devolve para as telas da equipe (cozinha, comandas, Salão, ajustes). */
export type OrderStatus = 'RECEIVED' | 'PREPARING' | 'READY' | 'DELIVERED' | 'CANCELED'
export type TabStatus = 'OPEN' | 'BILL_REQUESTED' | 'PAYING' | 'PAID' | 'CANCELED'
export type PaymentMethod = 'CASH' | 'PIX' | 'CARD' | 'MP_POINT' | 'OTHER'
export type PaymentStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELED' | 'REFUNDED'

export type StaffChoice = { group: string; name: string; priceDeltaCents: number }
export type StaffItem = { id: string; name: string; quantity: number; unitPriceCents: number; note: string | null; choices: StaffChoice[] }

export type StaffOrder = {
  id: string; number: number; status: OrderStatus; note: string | null; totalCents: number; createdAt: string
  preparingAt: string | null; readyAt: string | null; deliveredAt: string | null; canceledAt: string | null; cancelReason: string | null
  tabId: string; tabStatus: TabStatus; tableNumber: string; deviceLabel: string; items: StaffItem[]
}

export type TabRow = {
  id: string; status: TabStatus; tableNumber: string; partySize: number | null; openedAt: string; billRequestedAt: string | null
  paidAt: string | null; canceledAt: string | null; devices: number; serviceFeeBps: number; orders: number; pendingOrders: number
  subtotalCents: number; serviceFeeCents: number; totalCents: number; paidCents: number; remainingCents: number
}

export type TabPayment = { id: string; method: PaymentMethod; status: PaymentStatus; amountCents: number; note: string | null; createdAt: string; approvedAt: string | null }
export type TabDetailData = {
  id: string; status: TabStatus; tableNumber: string; partySize: number | null; serviceFeeBps: number; openedAt: string
  billRequestedAt: string | null; paidAt: string | null; canceledAt?: string | null; cancelReason: string | null; openedBy: string | null
  subtotalCents: number; serviceFeeCents: number; totalCents: number; paidCents: number; remainingCents: number
  orders: { id: string; number: number; status: OrderStatus; totalCents: number; note: string | null; createdAt: string; deviceLabel: string; items: StaffItem[] }[]
  devices: { label: string; createdAt: string }[]
  payments: TabPayment[]
}

export type WaiterCall = { id: string; tableId: string; tableNumber: string; createdAt: string }
export type SalonTable = { id: string; number: string; tab: TabRow | null; call: { id: string; since: string } | null }

export type Settings = { serviceFeeBps: number; staffOpensTables: boolean; wifiName: string | null; wifiPassword: string | null }
export type MpAccount = {
  available: boolean; connected: boolean; pointReady: boolean
  terminalId?: string | null; tokenHint?: string | null; connectedAt?: string | null; webhookUrl?: string
}
export type MpTerminal = { id: string; operatingMode: string | null }

export type ReviewsData = {
  summary: { count: number; average: number | null; distribution: Record<string, number> }
  reviews: { id: string; rating: number; comment: string | null; createdAt: string; tableNumber: string | null; partySize: number | null }[]
}

export type LiveEvent = { id: number; type: string } & Record<string, unknown>
