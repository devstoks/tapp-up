/** Formatos que a API devolve para as telas da equipe (cozinha, comandas, Salão, ajustes). */
import type { BillMethod, BillScope } from '../../customer/types'

export type OrderStatus = 'RECEIVED' | 'PREPARING' | 'READY' | 'DELIVERED' | 'CANCELED'
export type TabStatus = 'OPEN' | 'BILL_REQUESTED' | 'PAYING' | 'PAID' | 'CANCELED'
export type PaymentMethod = 'CASH' | 'PIX' | 'CARD' | 'MP_POINT' | 'OTHER' | 'REWARD'
export type PaymentStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELED' | 'REFUNDED'

export type StaffChoice = { group: string; name: string; priceDeltaCents: number }
export type StaffItem = { id: string; name: string; quantity: number; unitPriceCents: number; note: string | null; dinerName?: string | null; choices: StaffChoice[] }

export type StaffOrder = {
  id: string; number: number; status: OrderStatus; note: string | null; totalCents: number; createdAt: string
  /** Quando o balcão liberou o pedido para a cozinha. Nulo = ainda está no balcão (só acontece quando a empresa escolhe "passa pelo balcão"). */
  sentToKitchenAt: string | null
  preparingAt: string | null; readyAt: string | null; deliveredAt: string | null; canceledAt: string | null; cancelReason: string | null
  tabId: string; tabStatus: TabStatus; tableNumber: string; deviceLabel: string; items: StaffItem[]
  /** A cozinha já baixou os insumos deste pedido: cancelar precisa dizer se eles voltam ao estoque ou viram perda. */
  stockTaken?: boolean
}

/** Alguém pediu para pagar SÓ a parte dele (a comanda segue aberta para os outros). */
export type IndividualBill = { name: string; method: BillMethod | null; since: string }

export type TabRow = {
  id: string; status: TabStatus; tableNumber: string; partySize: number | null; openedAt: string; billRequestedAt: string | null
  billMethod?: BillMethod | null; billScope?: BillScope | null
  paidAt: string | null; canceledAt: string | null; devices: number; serviceFeeBps: number; orders: number; pendingOrders: number
  subtotalCents: number; serviceFeeCents: number; totalCents: number; paidCents: number; remainingCents: number
  individualBills?: IndividualBill[]
}

export type TabPayment = { id: string; method: PaymentMethod; status: PaymentStatus; amountCents: number; note: string | null; createdAt: string; approvedAt: string | null }
export type TabDetailData = {
  id: string; status: TabStatus; tableNumber: string; partySize: number | null; serviceFeeBps: number; openedAt: string
  billRequestedAt: string | null; billMethod?: BillMethod | null; billScope?: BillScope | null
  paidAt: string | null; canceledAt?: string | null; cancelReason: string | null; openedBy: string | null; stockTakenOrderIds?: string[]
  subtotalCents: number; serviceFeeCents: number; totalCents: number; paidCents: number; remainingCents: number
  orders: { id: string; number: number; status: OrderStatus; totalCents: number; note: string | null; createdAt: string; deviceLabel: string; items: StaffItem[] }[]
  devices: { label: string; createdAt: string }[]
  individualBills?: IndividualBill[]
  payments: TabPayment[]
  /** Fidelidade: vem nulo quando o recurso está desligado ou o dono ainda não criou o programa. */
  loyalty: LoyaltyTabBlock | null
  /** As pessoas da mesa: o que cada uma pediu, a parte dela na conta e o cartão de fidelidade (se tiver). */
  members: TabMember[]
  /** Cartão ligado à comanda que não é de nenhuma pessoa da lista (ligado pelo celular com outro nome). */
  looseCard: MemberCardInfo | null
}

export type MemberItem = {
  id: string; orderId: string; orderNumber: number; orderStatus: OrderStatus
  name: string; quantity: number; unitPriceCents: number; totalCents: number
  choices: StaffChoice[]; note: string | null
}
export type MemberCardInfo = { customerId: string; name: string; phone: string | null; stamps: number; canRedeem: boolean; redeemed: boolean }
export type TabMember = {
  key: string; name: string; items: MemberItem[]; orderCount: number
  subtotalCents: number; feeCents: number; totalCents: number
  card: MemberCardInfo | null
}

export type WaiterCall = { id: string; tableId: string; tableNumber: string; createdAt: string }
export type SalonTable = { id: string; number: string; tab: TabRow | null; call: { id: string; since: string } | null }

export type CardMode = 'SEPARATE' | 'ON_TERMINAL' | 'FORWARD'
export type Settings = { serviceFeeBps: number; staffOpensTables: boolean; ordersViaCounter: boolean; printTickets: boolean; autoPrintOrders: boolean; counterGetsAlerts: boolean; payWholeTable?: boolean; wifiName: string | null; wifiPassword: string | null; googleReviewUrl: string | null; cardMode?: CardMode }
/** A cor da empresa: a que vale agora, a que ela escolheu (null = ainda a da UPVO) e a que a UPVO definiu. */
export type Identity = { presetId: string; companyPresetId: string | null; upvoPresetId: string; presets: import('../../../lib/types').BrandPreset[] }
export type BrandImage = { url: string; bytes: number } | null
export type Brand = { logo: BrandImage; banner: BrandImage; favicon?: BrandImage }
export type MpAccount = {
  available: boolean; connected: boolean; pointReady: boolean
  terminalId?: string | null; tokenHint?: string | null; connectedAt?: string | null; webhookUrl?: string
}
export type MpTerminal = { id: string; operatingMode: string | null }

export type ReviewsData = {
  summary: { count: number; average: number | null; distribution: Record<string, number>; withComment: number }
  page: { number: number; size: number; total: number; pages: number }
  reviews: { id: string; rating: number; comment: string | null; createdAt: string; tableNumber: string | null; partySize: number | null; items: string[] }[]
}

/** Indicadores extras dos Relatórios (só o que o sistema registra). `restocks: null` = a casa não tem o recurso de estoque. */
export type ReportExtras = {
  loyalty: { total: number; newInPeriod: number }
  products: { totalUnits: number; distinct: number }
  restocks: { count: number } | null
  reviews: { distribution: Record<string, number>; byDay: { date: string; count: number; average: number | null }[] }
}

export type LiveEvent = { id: number; type: string } & Record<string, unknown>

// ───────── Relatórios e Caixa ─────────
export type ReportSummary = {
  period: { from: string; to: string; days: number; timezone: string }
  revenue: {
    paidTabs: number; subtotalCents: number; serviceFeeCents: number; totalCents: number
    avgPerTabCents: number | null; avgPerPersonCents: number | null
    people: number; tabsWithPartySize: number; tabsWithoutPartySize: number
  }
  canceled: { orders: number; ordersCents: number; tabs: number }
  byMethod: { method: PaymentMethod; payments: number; cents: number }[]
  receivedCents: number
  /** Prêmios da fidelidade dados no período: desconto, não dinheiro recebido. */
  rewards: { count: number; cents: number }
  byDay: { date: string; tabs: number; totalCents: number }[]
  byHour: { hour: number; orders: number; cents: number }[]
  topProducts: { productId: string | null; name: string; quantity: number; cents: number }[]
  reviews: { count: number; average: number | null }
}

/** Movimento da casa (GET /reports/flow): um dia vem hora a hora, vários dias vêm dia a dia (a chave é a data AAAA-MM-DD). */
export type FlowPoint = { key: string; label: string; cents: number; orders: number; people: number; tabsOpened: number; occupied: number }
export type FlowResponse = { period: { from: string; to: string; timezone: string }; unit: 'hour' | 'day'; points: FlowPoint[] }

export type CashTotals = Partial<Record<PaymentMethod, number>>
export type CashCurrent = {
  blind: boolean
  shift: {
    since: string | null; lastClosingId: string | null; firstPaymentAt: string | null; lastPaymentAt: string | null
    payments: number; openTabs: number; expectedTotalCents?: number
    methods: { method: PaymentMethod; label: string; payments: number; expectedCents?: number }[]
  }
}
export type CashClosing = {
  id: string; closedAt: string; periodStart: string | null; closedByName: string
  expected: CashTotals; counted: CashTotals; differences: CashTotals
  expectedTotalCents: number; countedTotalCents: number; differenceCents: number; note: string | null
}

// ───────── Estoque ─────────
export type StockUnit = 'G' | 'ML' | 'UN'
export type StockStatus = 'OK' | 'LOW' | 'OUT' | 'NEGATIVE'
/** Previsão de reposição pelo consumo médio das vendas (calculada no servidor; datas "AAAA-MM-DD", horário de Brasília). */
export type StockForecast = {
  avgDailyUse: number; windowDays: number; daysLeft: number | null; outOn: string | null; reorderOn: string | null
  level: 'NOW' | 'SOON' | 'OK' | 'UNKNOWN'
}
export type StockItem = {
  id: string; name: string; unit: StockUnit; minQty: number; active: boolean; balance: number; status: StockStatus; usedInRecipes: number; forecast: StockForecast
  /** Compra e custo (opcionais): como vem a embalagem, quanto vem nela (unidade-base), quanto custa e até quanto repor. */
  purchaseLabel?: string | null; purchaseQty?: number | null; purchaseCostCents?: number | null; targetQty?: number; unitCostCents?: number | null
}
export type StockSummary = { total: number; low: number; out: number; negative: number; attention: number; soon: number }
export type StockList = { items: StockItem[]; summary: StockSummary }
export type StockMovementKind = 'ENTRY' | 'LOSS' | 'COUNT' | 'CONSUMPTION'
export type StockMovement = {
  id: string; itemId: string; itemName: string; unit: StockUnit; kind: StockMovementKind; qty: number; note: string | null
  orderNumber: number | null; createdByName: string | null; createdAt: string
  lossType?: LossType | null; reversal?: boolean
}
export type LossType = 'EXPIRED' | 'BROKEN' | 'PREP_ERROR' | 'CANCELED_ORDER' | 'OTHER'
export const LOSS_LABEL: Record<LossType, string> = { EXPIRED: 'Vencido', BROKEN: 'Quebra ou estrago', PREP_ERROR: 'Erro de preparo', CANCELED_ORDER: 'Pedido cancelado', OTHER: 'Outro motivo' }

export type StockReport = {
  from: string; to: string
  items: { itemId: string; name: string; unit: StockUnit; bought: number; sold: number; lost: number; lostByType: Partial<Record<LossType, number>>; countDiff: number; counts: number; lostCostCents: number | null; countDiffCostCents: number | null }[]
  counts: { id: string; at: string; by: string | null; itemId: string; name: string; unit: StockUnit; system: number; counted: number; diff: number; diffCostCents: number | null; note: string | null }[]
  summary: { itemsWithLoss: number; countsDone: number; countsWithDifference: number; countsMissing: number; lostCostCents: number; missingCostCents: number; itemsLossWithoutCost: number }
}
export type MarginOption = { choiceId: string; name: string; priceDeltaCents: number; extraCostCents: number | null; marginCents: number | null }
export type MarginProduct = { id: string; name: string; categoryName: string; priceCents: number; hasRecipe: boolean; costCents: number | null; marginCents: number | null; marginBps: number | null; missingCost: string[]; options: MarginOption[] }
export type Margins = { products: MarginProduct[]; lowMarginBps: number; summary: { complete: number; incomplete: number; withoutRecipe: number; lowMargin: number; negative: number; itemsWithoutCost: number } }
export type ShoppingLine = { itemId: string; name: string; unit: StockUnit; balance: number; status: string; targetQty: number; needQty: number; purchaseLabel: string | null; packs: number | null; buyQty: number; estimatedCostCents: number | null; reason: 'OUT' | 'LOW' | 'SOON' }
export type ShoppingList = { lines: ShoppingLine[]; withoutTarget: { itemId: string; name: string; unit: StockUnit; balance: number; status: string }[]; totalEstimatedCents: number; linesWithoutCost: number }
export type RecipeLine = { itemId: string; itemName: string; unit: StockUnit; itemActive: boolean; qty: number }
export type RecipeProduct = { id: string; name: string; active: boolean; categoryName: string; lines: RecipeLine[]; components?: number; optionsWithoutStock?: number }
export type CountResult = { itemId: string; name: string; unit: StockUnit; before: number; counted: number; delta: number }

// ───────── Fidelidade (carimbos) ─────────
export type LoyaltyProgram = { active: boolean; stampsNeeded: number; rewardLabel: string; rewardCents: number; minPurchaseCents: number }
export type LoyaltyCustomerRow = { id: string; name: string; phone: string | null; createdAt: string; stamps: number; lastStampAt: string | null }
export type LoyaltySummary = {
  customers: number; stampsLast30Days: number; rewardsLast30Days: number; readyForReward: number
  /** Com 1 carimbo ou mais, ainda sem completar o cartão. */
  inProgress: number; withoutStamps: number; newLast30Days: number
}
export type LoyaltyFilter = 'ready' | 'progress' | 'none'
export type LoyaltyList = { customers: LoyaltyCustomerRow[]; total: number; summary: LoyaltySummary; program: LoyaltyProgram | null }
export type LoyaltyLedgerKind = 'STAMP' | 'REDEEM' | 'REVERSAL' | 'ADJUST'
export type LoyaltyLedgerRow = { id: string; kind: LoyaltyLedgerKind; qty: number; note: string | null; by: string | null; createdAt: string; tableNumber: string | null }
export type LoyaltyCustomerDetail = {
  customer: { id: string; name: string; phone: string | null; createdAt: string; consentAt: string; consentVersion: string; stamps: number; hasDevice: boolean; claimOpenUntil: string | null }
  ledger: LoyaltyLedgerRow[]
  program: LoyaltyProgram | null
}
/** O que a comanda mostra para a equipe: quem é o cliente ligado, o saldo e se dá para aplicar o prêmio agora. */
export type LoyaltyTabBlock = {
  active: boolean; stampsNeeded: number; rewardLabel: string; rewardCents: number
  customer: { id: string; name: string; phone: string | null; stamps: number } | null
  reward: { amountCents: number; customerId: string | null } | null
  canRedeem: boolean; canLink: boolean
}
