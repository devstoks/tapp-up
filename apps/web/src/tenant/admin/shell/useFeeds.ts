/**
 * O que o painel direito mostra: Notificações, Registro geral e Funcionários.
 *
 * Tudo vem de rotas que já existem e só do que a pessoa pode ver (cada área tem a sua trava no servidor; aqui só se evita perguntar
 * o que seria negado). Nada é inventado: sem aviso real, a lista fica vazia e diz isso. O que ainda não existe no sistema (ponto dos
 * funcionários, meta de pedidos, pagamento da plataforma, aviso de cliente que voltou) NÃO aparece aqui, para não simular integração.
 * Quem chama este hook é o painel direito: fechado, ele nem existe e nada é buscado. Aberto, só busca de novo quando chega aviso ao vivo do assunto.
 */
import { BellRing, CircleDollarSign, Clock, CreditCard, Heart, PackageMinus, ReceiptText, Star, XCircle, type LucideIcon } from 'lucide-react'
import { api } from '../../../lib/api'
import { brl } from '../../../lib/format'
import { billChoiceLabel, individualBillsLine } from '../../customer/billLabels'
import type { TenantInfo, TeamMember } from '../../types'
import { useCompanyAuth } from '../auth'
import { useLiveLoad } from '../staff/live'
import type { CashCurrent, LoyaltyList, ReviewsData, StockList, TabRow, WaiterCall } from '../staff/types'

export type FeedTone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral'
/** `to`: para onde a linha leva ao tocar (a tela onde se resolve o aviso). */
export type FeedItem = { id: string; icon: LucideIcon; tone: FeedTone; title: string; detail?: string; at: string | null; to?: string }

type HistoryRow = { id: string; status: 'PAID' | 'CANCELED'; tableNumber: string; closedAt: string; totalCents: number }
type HistoryData = { tabs: HistoryRow[] }

const WEEK = 7 * 24 * 3600e3
const month = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
/** Primeiro o que pede ação (vermelho, depois âmbar), depois o resto; dentro de cada grupo, o mais novo em cima. */
const RANK: Record<FeedTone, number> = { bad: 0, warn: 1, info: 2, ok: 3, neutral: 3 }
const byImportance = (a: FeedItem, b: FeedItem) => RANK[a.tone] - RANK[b.tone] || byNewest(a, b)
const ymd = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
const pad = (n: string) => (/^\d$/.test(n) ? `0${n}` : n)
const byNewest = (a: FeedItem, b: FeedItem) => (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0)
const clip = (t: string, n = 70) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)

/**
 * Avisos que pedem a sua atenção agora (Notificações do painel direito e o sino da barra superior). Cada aviso leva à tela onde se resolve.
 * Vermelho = precisa de ação já (acabou o estoque, nota baixa); âmbar = alguém está esperando (conta, garçom, estoque baixo, caixa antigo).
 */
export function useNotifications(tenant: TenantInfo) {
  const { can } = useCompanyAuth()
  const hasSalon = tenant.features.includes('staff_panel')
  const bell = tenant.features.includes('waiter_bell') && (can('salao') || can('balcao'))
  const stock = tenant.features.includes('stock') && can('estoque')
  const reviews = tenant.features.includes('reviews') && can('relatorios')
  const loyalty = tenant.features.includes('loyalty') && (can('relatorios') || can('balcao'))
  const cash = can('balcao')
  const floor = can('salao') || can('balcao')

  const calls = useLiveLoad(() => (bell ? api<{ calls: WaiterCall[] }>('/tenant/admin/calls') : Promise.resolve(null)), [bell], (e) => e.type.startsWith('call.'))
  const stockList = useLiveLoad(() => (stock ? api<StockList>('/tenant/admin/stock/items') : Promise.resolve(null)), [stock], (e) => e.type === 'stock.updated')
  const reviewList = useLiveLoad(() => (reviews ? api<ReviewsData>('/tenant/admin/reviews') : Promise.resolve(null)), [reviews], (e) => e.type === 'review.created')
  const loyaltyList = useLiveLoad(() => (loyalty ? api<LoyaltyList>('/tenant/admin/loyalty/customers?limit=8&sort=recent') : Promise.resolve(null)), [loyalty], (e) => e.type.startsWith('loyalty.'))
  const cashNow = useLiveLoad(() => (cash ? api<CashCurrent>('/tenant/admin/cash/current') : Promise.resolve(null)), [cash], (e) => e.type === 'tab.paid' || e.type.startsWith('cash.'))
  const tabs = useLiveLoad(() => (floor ? api<{ tabs: TabRow[]; now: number }>('/tenant/admin/tabs') : Promise.resolve(null)), [floor], (e) => e.type.startsWith('tab.') || e.type.startsWith('payment.'))

  const now = Date.now()
  const tabTo = (t: TabRow) => (hasSalon ? `/admin/salao?mesa=${encodeURIComponent(t.tableNumber)}` : '/admin/comandas')
  const open = tabs.data?.tabs ?? []
  const items: FeedItem[] = [
    ...open.filter((t) => t.status === 'BILL_REQUESTED').map<FeedItem>((t) => ({
      id: `bill-${t.id}`, icon: ReceiptText, tone: 'warn', title: `Mesa ${pad(t.tableNumber)} pediu a conta`,
      detail: billChoiceLabel(t.billMethod, t.billScope) || undefined, at: t.billRequestedAt, to: tabTo(t),
    })),
    ...open.filter((t) => (t.individualBills?.length ?? 0) > 0 && t.status !== 'BILL_REQUESTED').map<FeedItem>((t) => ({
      id: `ibill-${t.id}`, icon: ReceiptText, tone: 'warn', title: `Mesa ${pad(t.tableNumber)}: pagar só a parte`, detail: individualBillsLine(t.individualBills!), at: null, to: tabTo(t),
    })),
    ...(calls.data?.calls ?? []).map<FeedItem>((c) => ({ id: `call-${c.id}`, icon: BellRing, tone: 'warn', title: `Mesa ${c.tableNumber} chamou o garçom`, at: c.createdAt, to: hasSalon ? '/admin/salao' : '/admin/comandas' })),
    ...(stockList.data?.items ?? []).filter((i) => i.active && (i.status === 'OUT' || i.status === 'LOW' || i.status === 'NEGATIVE')).slice(0, 6).map<FeedItem>((i) => ({
      id: `stock-${i.id}`, icon: PackageMinus, tone: i.status === 'LOW' ? 'warn' : 'bad',
      title: i.status === 'LOW' ? `Estoque baixo: ${i.name}` : i.status === 'OUT' ? `Acabou: ${i.name}` : `Saldo negativo: ${i.name}`, detail: 'Veja em Estoque', at: null, to: '/admin/estoque',
    })),
    ...(reviewList.data?.reviews ?? []).filter((r) => r.rating <= 2 && now - Date.parse(r.createdAt) < 2 * WEEK).map<FeedItem>((r) => ({
      id: `review-${r.id}`, icon: Star, tone: 'bad', title: `Avaliação com nota ${r.rating}${r.tableNumber ? ` · mesa ${r.tableNumber}` : ''}`, detail: r.comment ? clip(r.comment) : undefined, at: r.createdAt, to: '/admin/avaliacoes',
    })),
    ...(() => {
      const sh = cashNow.data?.shift
      if (!sh || sh.payments <= 0 || !sh.firstPaymentAt || ymd(Date.parse(sh.firstPaymentAt)) >= ymd(now)) return []
      const yesterday = ymd(Date.parse(sh.firstPaymentAt)) === ymd(now - 24 * 3600e3)
      return [{ id: 'cash-old', icon: CreditCard, tone: 'warn' as const, title: yesterday ? 'Caixa de ontem não foi fechado' : 'Há um caixa antigo sem fechar', detail: `${sh.payments} ${sh.payments === 1 ? 'pagamento esperando' : 'pagamentos esperando'} contagem`, at: sh.firstPaymentAt, to: '/admin/caixa' }]
    })(),
    ...(loyaltyList.data?.customers ?? []).filter((c) => now - Date.parse(c.createdAt) < WEEK).map<FeedItem>((c) => ({ id: `club-${c.id}`, icon: Heart, tone: 'ok', title: `Novo cliente no clube: ${c.name}`, at: c.createdAt, to: '/admin/clientes' })),
  ].sort(byImportance)

  const allowed = bell || stock || reviews || loyalty || cash || floor
  const loaded = !allowed || [calls, stockList, reviewList, loyaltyList, cashNow, tabs].some((l) => l.data !== null)
  /** O número do sino: o que pede ação (vermelho ou âmbar). Avisos "bons" (cliente novo) não contam. */
  const urgent = items.filter((i) => i.tone === 'bad' || i.tone === 'warn').length
  return { items, urgent, allowed, loaded }
}

/** Registro geral e funcionários (só o painel direito aberto busca isto). */
export function useActivity(tenant: TenantInfo) {
  void tenant
  const { can, viaPin } = useCompanyAuth()
  const cash = can('balcao')
  const history = can('salao') || can('balcao')
  const team = can('equipe') && !viaPin // com PIN, a lista da equipe pede a senha: não abrimos esse aviso sozinhos

  const cashNow = useLiveLoad(() => (cash ? api<CashCurrent>('/tenant/admin/cash/current') : Promise.resolve(null)), [cash], (e) => e.type === 'tab.paid' || e.type.startsWith('cash.'))
  const closed = useLiveLoad(() => (history ? api<HistoryData>(`/tenant/admin/history/tabs?month=${month()}&status=all&loyalty=0&q=&page=1`) : Promise.resolve(null)), [history], (e) => e.type.startsWith('tab.') || e.type.startsWith('payment.'))
  const people = useLiveLoad(() => (team ? api<{ users: TeamMember[] }>('/tenant/admin/team') : Promise.resolve(null)), [team], (e) => e.type === 'settings.updated')

  const shift = cashNow.data?.shift
  const activity: FeedItem[] = [
    ...(shift?.firstPaymentAt ? [{ id: 'shift', icon: Clock, tone: 'info' as const, title: 'Primeiro pagamento do turno', detail: shift.since ? 'Desde o último fechamento do caixa' : undefined, at: shift.firstPaymentAt }] : []),
    ...(closed.data?.tabs ?? []).map<FeedItem>((t) => (t.status === 'PAID'
      ? { id: `tab-${t.id}`, icon: CircleDollarSign, tone: 'ok', title: `Mesa ${t.tableNumber} paga`, detail: brl(t.totalCents), at: t.closedAt }
      : { id: `tab-${t.id}`, icon: XCircle, tone: 'bad', title: `Comanda da mesa ${t.tableNumber} cancelada`, at: t.closedAt })),
  ].sort(byNewest)

  const staff = (people.data?.users ?? []).filter((u) => u.active)
  const loaded = !(cash || history) || [cashNow, closed].some((l) => l.data !== null)
  return { activity, staff, loaded, allowed: { activity: cash || history, staff: team } }
}
