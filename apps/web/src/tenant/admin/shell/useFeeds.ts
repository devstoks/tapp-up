/**
 * O que o painel direito mostra: Notificações, Registro geral e Funcionários.
 *
 * Tudo vem de rotas que já existem e só do que a pessoa pode ver (cada área tem a sua trava no servidor; aqui só se evita perguntar
 * o que seria negado). Nada é inventado: sem aviso real, a lista fica vazia e diz isso. O que ainda não existe no sistema (ponto dos
 * funcionários, meta de pedidos, pagamento da plataforma, aviso de cliente que voltou) NÃO aparece aqui, para não simular integração.
 * Quem chama este hook é o painel direito: fechado, ele nem existe e nada é buscado. Aberto, só busca de novo quando chega aviso ao vivo do assunto.
 */
import { BellRing, CircleDollarSign, Clock, Heart, PackageMinus, Star, XCircle, type LucideIcon } from 'lucide-react'
import { api } from '../../../lib/api'
import { brl } from '../../../lib/format'
import type { TenantInfo, TeamMember } from '../../types'
import { useCompanyAuth } from '../auth'
import { useLiveLoad } from '../staff/live'
import type { CashCurrent, LoyaltyList, ReviewsData, StockList, WaiterCall } from '../staff/types'

export type FeedTone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral'
export type FeedItem = { id: string; icon: LucideIcon; tone: FeedTone; title: string; detail?: string; at: string | null }

type HistoryRow = { id: string; status: 'PAID' | 'CANCELED'; tableNumber: string; closedAt: string; totalCents: number }
type HistoryData = { tabs: HistoryRow[] }

const WEEK = 7 * 24 * 3600e3
const month = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
const byNewest = (a: FeedItem, b: FeedItem) => (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0)
const clip = (t: string, n = 70) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)

export function useFeeds(tenant: TenantInfo) {
  const { can, viaPin } = useCompanyAuth()
  const bell = tenant.features.includes('waiter_bell') && (can('salao') || can('balcao'))
  const stock = tenant.features.includes('stock') && can('estoque')
  const reviews = tenant.features.includes('reviews') && can('relatorios')
  const loyalty = tenant.features.includes('loyalty') && (can('relatorios') || can('balcao'))
  const cash = can('balcao')
  const history = can('salao') || can('balcao')
  const team = can('equipe') && !viaPin // com PIN, a lista da equipe pede a senha: não abrimos esse aviso sozinhos

  const calls = useLiveLoad(() => (bell ? api<{ calls: WaiterCall[] }>('/tenant/admin/calls') : Promise.resolve(null)), [bell], (e) => e.type.startsWith('call.'))
  const stockList = useLiveLoad(() => (stock ? api<StockList>('/tenant/admin/stock/items') : Promise.resolve(null)), [stock], (e) => e.type === 'stock.updated')
  const reviewList = useLiveLoad(() => (reviews ? api<ReviewsData>('/tenant/admin/reviews') : Promise.resolve(null)), [reviews], (e) => e.type === 'review.created')
  const loyaltyList = useLiveLoad(() => (loyalty ? api<LoyaltyList>('/tenant/admin/loyalty/customers?limit=8&sort=recent') : Promise.resolve(null)), [loyalty], (e) => e.type.startsWith('loyalty.'))
  const cashNow = useLiveLoad(() => (cash ? api<CashCurrent>('/tenant/admin/cash/current') : Promise.resolve(null)), [cash], (e) => e.type === 'tab.paid' || e.type.startsWith('cash.'))
  const closed = useLiveLoad(() => (history ? api<HistoryData>(`/tenant/admin/history/tabs?month=${month()}&status=all&loyalty=0&q=&page=1`) : Promise.resolve(null)), [history], (e) => e.type.startsWith('tab.') || e.type.startsWith('payment.'))
  const people = useLiveLoad(() => (team ? api<{ users: TeamMember[] }>('/tenant/admin/team') : Promise.resolve(null)), [team], (e) => e.type === 'settings.updated')

  const notifications: FeedItem[] = [
    ...(calls.data?.calls ?? []).map<FeedItem>((c) => ({ id: `call-${c.id}`, icon: BellRing, tone: 'warn', title: `Mesa ${c.tableNumber} chamou o garçom`, at: c.createdAt })),
    ...(stockList.data?.items ?? []).filter((i) => i.active && (i.status === 'OUT' || i.status === 'LOW' || i.status === 'NEGATIVE')).slice(0, 6).map<FeedItem>((i) => ({
      id: `stock-${i.id}`, icon: PackageMinus, tone: i.status === 'LOW' ? 'warn' : 'bad',
      title: i.status === 'LOW' ? `Estoque baixo: ${i.name}` : i.status === 'OUT' ? `Acabou: ${i.name}` : `Saldo negativo: ${i.name}`, detail: 'Veja em Estoque', at: null,
    })),
    ...(reviewList.data?.reviews ?? []).filter((r) => r.rating <= 2 && Date.now() - Date.parse(r.createdAt) < 2 * WEEK).map<FeedItem>((r) => ({
      id: `review-${r.id}`, icon: Star, tone: 'bad', title: `Avaliação com nota ${r.rating}${r.tableNumber ? ` · mesa ${r.tableNumber}` : ''}`, detail: r.comment ? clip(r.comment) : undefined, at: r.createdAt,
    })),
    ...(loyaltyList.data?.customers ?? []).filter((c) => Date.now() - Date.parse(c.createdAt) < WEEK).map<FeedItem>((c) => ({ id: `club-${c.id}`, icon: Heart, tone: 'ok', title: `Novo cliente no clube: ${c.name}`, at: c.createdAt })),
  ].sort(byNewest)

  const shift = cashNow.data?.shift
  const activity: FeedItem[] = [
    ...(shift?.firstPaymentAt ? [{ id: 'shift', icon: Clock, tone: 'info' as const, title: 'Primeiro pagamento do turno', detail: shift.since ? 'Desde o último fechamento do caixa' : undefined, at: shift.firstPaymentAt }] : []),
    ...(closed.data?.tabs ?? []).map<FeedItem>((t) => (t.status === 'PAID'
      ? { id: `tab-${t.id}`, icon: CircleDollarSign, tone: 'ok', title: `Mesa ${t.tableNumber} paga`, detail: brl(t.totalCents), at: t.closedAt }
      : { id: `tab-${t.id}`, icon: XCircle, tone: 'bad', title: `Comanda da mesa ${t.tableNumber} cancelada`, at: t.closedAt })),
  ].sort(byNewest)

  const staff = (people.data?.users ?? []).filter((u) => u.active)
  const loaded = {
    notifications: !(bell || stock || reviews || loyalty) || [calls, stockList, reviewList, loyaltyList].some((l) => l.data !== null),
    activity: !(cash || history) || [cashNow, closed].some((l) => l.data !== null),
  }
  const allowed = { notifications: bell || stock || reviews || loyalty, activity: cash || history, staff: team }
  return { notifications, activity, staff, loaded, allowed }
}
