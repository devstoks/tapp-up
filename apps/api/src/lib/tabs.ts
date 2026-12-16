/**
 * Comanda (tab): montagem do que o cliente e o atendente enxergam, e as regras de estado.
 * Sessão de mesa e comanda são a MESMA linha na tabela `tabs` (ver glossário): "sessão ativa" = comanda OPEN, BILL_REQUESTED ou PAYING.
 */
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { Db, Tx } from '../db.js'
import { awardStampIfEligible } from './loyalty.js'
import { tabTotals } from './orders.js'

export const ACTIVE_TAB_STATUSES = ['OPEN', 'BILL_REQUESTED', 'PAYING'] as const
export const DEFAULT_FEE_BPS = 1000 // 10%, o costume nos restaurantes; cada empresa muda em Ajustes
export const MAX_DEVICES_PER_TAB = 12
/** Depois de paga, o celular que estava na mesa ainda vê o "obrigado" (e a avaliação) por este tempo. */
export const THANKS_WINDOW_MS = 2 * 3600e3

type Q = Db | Tx

// ───────────── Cookie do aparelho ─────────────
// O cookie guarda um número aleatório (o "token"). No banco fica só o HASH dele: quem lesse o banco não conseguiria se passar por um aparelho.
export const DEVICE_COOKIE = 'mc_dev'
export const newDeviceToken = () => randomBytes(24).toString('base64url')
export const hashDeviceToken = (token: string) => createHash('sha256').update(token).digest('hex')
export const validDeviceToken = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{32}$/.test(v)

// ───────────── Nome do aparelho ─────────────
/** Como o atendente enxerga quem pediu: o nome que o cliente digitou ("Ana") ou, se não digitou, "Celular 2". Sem aparelho = pedido do atendente. */
export const deviceDisplay = (d: { name: string | null; label: string } | null | undefined) => (d ? (d.name ?? d.label) : 'Atendente')

/** Nome que o cliente digita ao sentar. Sem caracteres de controle (quebra de linha, nulo) e de 1 a 40 letras. */
export const customerNameSchema = z
  .string()
  .trim()
  .min(1, 'Informe seu nome.')
  .max(40, 'Nome: no máximo 40 letras.')
  // eslint-disable-next-line no-control-regex
  .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), 'Nome inválido.')

// ───────────── Ajustes da empresa ─────────────
export async function loadSettings(db: Q, companyId: string) {
  const s = await db.companySettings.findUnique({ where: { companyId } })
  return {
    serviceFeeBps: s?.serviceFeeBps ?? DEFAULT_FEE_BPS,
    staffOpensTables: s?.staffOpensTables ?? false,
    ordersViaCounter: s?.ordersViaCounter ?? false,
    printTickets: s?.printTickets ?? false,
    autoPrintOrders: s?.autoPrintOrders ?? false,
    counterGetsAlerts: s?.counterGetsAlerts ?? true,
    payWholeTable: s?.payWholeTable ?? false,
    menuTheme: s?.menuTheme ?? ('DARK' as 'DARK' | 'LIGHT' | 'AUTO'),
    menuLayout: s?.menuLayout ?? ([] as string[]),
    wifiName: s?.wifiName ?? null,
    wifiPassword: s?.wifiPassword ?? null,
    googleReviewUrl: s?.googleReviewUrl ?? null,
    /** Como a casa cobra no cartão (Ajustes → Maquininhas). */
    cardMode: (s?.cardMode ?? 'SEPARATE') as CardMode,
  }
}

export const CARD_MODES = ['SEPARATE', 'ON_TERMINAL', 'FORWARD'] as const
export type CardMode = (typeof CARD_MODES)[number]
/** Recurso (flag da UPVO) que libera cada modo. A maquininha separada é o jeito de hoje: sempre liberada. */
export const CARD_MODE_FEATURE: Record<CardMode, string | null> = { SEPARATE: null, ON_TERMINAL: 'pos_on_terminal', FORWARD: 'pos_forward' }

// ───────────── Visão da comanda ─────────────
/** A comanda inteira como o cliente vê. `viewerDeviceId` marca os pedidos "meus" (do próprio celular). */
export async function loadTabView(db: Q, companyId: string, tabId: string, viewerDeviceId: string | null) {
  const raw = await loadTabViewRaw(db, companyId, tabId)
  return raw ? withViewer(raw, viewerDeviceId) : null
}

/** A comanda vista por um celular: marca os pedidos "meus". Não altera `raw` (que pode estar guardado no cache ao vivo). */
export function withViewer(raw: TabViewRaw, viewerDeviceId: string | null) {
  return { ...raw.view, orders: raw.view.orders.map((o) => ({ ...o, mine: viewerDeviceId != null && raw.owners[o.id] === viewerDeviceId })) }
}

/** A comanda sem dono de tela (`mine` falso) + de qual aparelho é cada pedido (fica só no servidor). */
export async function loadTabViewRaw(db: Q, companyId: string, tabId: string) {
  const viewerDeviceId: string | null = null
  const tab = await db.tab.findFirst({
    where: { id: tabId, companyId },
    include: {
      table: { select: { number: true } },
      orders: { orderBy: { number: 'asc' }, include: { items: { orderBy: { id: 'asc' } }, device: { select: { label: true, name: true } } } },
      payments: { where: { status: 'APPROVED' }, orderBy: { createdAt: 'asc' } },
    },
  })
  if (!tab) return null
  const totals = tabTotals({ orders: tab.orders, payments: tab.payments, serviceFeeBps: tab.serviceFeeBps })
  const view = {
    id: tab.id,
    status: tab.status,
    tableNumber: tab.table.number,
    partySize: tab.partySize,
    serviceFeeBps: tab.serviceFeeBps,
    openedAt: tab.openedAt,
    billRequestedAt: tab.billRequestedAt,
    billMethod: tab.billMethod,
    billScope: tab.billScope,
    paidAt: tab.paidAt,
    ...totals,
    orders: tab.orders.map((o) => ({
      id: o.id, number: o.number, status: o.status, totalCents: o.totalCents, note: o.note, createdAt: o.createdAt,
      mine: viewerDeviceId != null && o.deviceId === viewerDeviceId,
      deviceLabel: deviceDisplay(o.device),
      items: o.items.map((i) => ({ id: i.id, productId: i.productId, name: i.name, quantity: i.quantity, unitPriceCents: i.unitPriceCents, note: i.note, dinerName: i.dinerName, choices: i.choices as { group: string; name: string; priceDeltaCents: number }[] })),
    })),
    payments: tab.payments.map((p) => ({ id: p.id, method: p.method, amountCents: p.amountCents, approvedAt: p.approvedAt })),
  }
  return { view, owners: Object.fromEntries(tab.orders.map((o) => [o.id, o.deviceId])) as Record<string, string | null> }
}
export type TabViewRaw = NonNullable<Awaited<ReturnType<typeof loadTabViewRaw>>>
export type TabView = NonNullable<Awaited<ReturnType<typeof loadTabView>>>

/** Próximo número de pedido da empresa ("senha"). Chamar SEMPRE com `lockCompany` ativo na transação, senão dois pedidos simultâneos pegam o mesmo número. */
export async function nextOrderNumber(tx: Tx, companyId: string): Promise<number> {
  const r = await tx.order.aggregate({ where: { companyId }, _max: { number: true } })
  return (r._max.number ?? 0) + 1
}

/** Totais da comanda como estão AGORA, com a opção de simular uma mudança (ignorar um pedido, trocar a taxa) antes de aplicá-la. */
export async function loadTabTotals(q: Q, companyId: string, tabId: string, what: { ignoreOrderId?: string; serviceFeeBps?: number } = {}) {
  const tab = await q.tab.findFirst({
    where: { id: tabId, companyId },
    include: { orders: { select: { id: true, status: true, totalCents: true } }, payments: { select: { status: true, amountCents: true } } },
  })
  if (!tab) return null
  const orders = tab.orders.filter((o) => o.id !== what.ignoreOrderId)
  return { tab, ...tabTotals({ orders, payments: tab.payments, serviceFeeBps: what.serviceFeeBps ?? tab.serviceFeeBps }) }
}

/**
 * Regra D3: a comanda "Em pagamento" vira PAGA quando os pagamentos aprovados cobrem o total.
 * Chamar depois de qualquer coisa que mude o total ou os pagamentos (aprovar pagamento, cancelar pedido, tirar a taxa).
 * Devolve true se acabou de virar paga. Chamar com `lockCompany` ativo.
 *
 * `features` são os recursos ligados da empresa: quando a comanda fecha e o recurso "loyalty" está ligado, o carimbo da fidelidade
 * entra AQUI, na mesma transação (lib/loyalty.ts). É obrigatório de propósito: assim nenhum caminho que fecha comanda esquece do carimbo.
 */
export async function settleIfPaid(tx: Tx, companyId: string, tabId: string, features: readonly string[]): Promise<boolean> {
  const t = await loadTabTotals(tx, companyId, tabId)
  if (!t || t.tab.status !== 'PAYING') return false
  if (t.totalCents > 0 && t.paidCents >= t.totalCents) {
    await tx.tab.update({ where: { id_companyId: { id: tabId, companyId } }, data: { status: 'PAID', paidAt: new Date() } })
    await awardStampIfEligible(tx, companyId, tabId, features)
    return true
  }
  return false
}
