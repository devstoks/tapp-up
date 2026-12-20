/**
 * Visão Geral: a primeira tela do DONO (imagem 1 do redesign). Responde, de relance, "como está a casa agora?": quanto entrou, quantas
 * mesas e pessoas há, como o dia se movimentou e o que o Clube e as avaliações dizem. O que pede decisão (conta pedida, estoque, nota baixa,
 * caixa antigo) não fica aqui: vai para as Notificações (painel direito e sino da barra superior), em vermelho ou âmbar.
 *
 * Só aparece dado que o sistema registra. Os números têm as MESMAS definições dos Relatórios (ver lib/reports.ts na API): faturamento =
 * comandas pagas hoje; "vendas" do gráfico = valor dos pedidos feitos naquela hora (mesmo de comandas ainda abertas). O dia é sempre o
 * do restaurante (America/Sao_Paulo), nunca o do aparelho. Atualiza sozinho: os avisos ao vivo (SSE) pedem uma busca nova, e a cada
 * 60 s por garantia (ver `useLiveLoad`).
 *
 * Esta composição segue a imagem 1 e não deve mudar sem pedido do dono do produto (tela "congelada" no redesign).
 */
import { CircleDollarSign, LayoutGrid, ReceiptText, Users } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../lib/api'
import { useLoad } from '../../../lib/hooks'
import { brl } from '../../../lib/format'
import { ErrorBox, Spinner, cx } from '../../../panel/ui'
import type { TenantInfo } from '../../types'
import { useCompanyAuth } from '../auth'
import { useLiveLoad } from './live'
import { useServerClock } from './parts'
import { AgendaCard, ClubCard, FlowChart, QuickStat, ReviewsCard, RestockCard, TopProductsCard, plural, restockRows, visiblePoints, type FlowRange } from './TodayParts'
import type { FlowResponse, LoyaltyList, ReportSummary, ReviewsData, StockList, TabRow } from './types'

const TZ = 'America/Sao_Paulo'
const ymd = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
const dayFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' })
const hhmmFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' })

/** "Segunda, 1 de dezembro · 15:42" e a saudação certa para a hora. */
function clockTexts(ms: number) {
  const day = dayFmt.format(ms).replace('-feira', '')
  const hour = Number(hourFmt.format(ms))
  return {
    line: `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${hhmmFmt.format(ms)}`,
    greeting: hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite',
    hour,
  }
}

// ───────── A tela ─────────
export default function Today({ tenant }: { tenant: TenantInfo }) {
  const { user } = useCompanyAuth()
  const hasSalon = tenant.features.includes('staff_panel')
  const hasStock = tenant.features.includes('stock')
  const hasReviews = tenant.features.includes('reviews')
  const hasLoyalty = tenant.features.includes('loyalty')
  const tabsRoute = hasSalon ? '/admin/salao' : '/admin/comandas'
  const [range, setRange] = useState<FlowRange>('today')

  const money = (e: { type: string }) => e.type.startsWith('payment.') || e.type.startsWith('tab.') || e.type.startsWith('order.')
  // O resumo do dia (faturamento, ticket médio...) é a conta mais pesada do painel: com a casa cheia, recalcula no máximo a cada 20 s.
  const report = useLiveLoad(() => { const d = ymd(Date.now()); return api<ReportSummary>(`/tenant/admin/reports/summary?from=${d}&to=${d}`) }, [], money, { minGapMs: 20_000 })
  const flowToday = useLiveLoad(() => { const d = ymd(Date.now()); return api<FlowResponse>(`/tenant/admin/reports/flow?from=${d}&to=${d}`) }, [], money, { minGapMs: 20_000 })
  // Só busca os outros períodos quando a pessoa os escolhe (7 ou 30 dias): é a conta mais cara da tela.
  const flowOther = useLiveLoad(
    () => (range === 'today' ? Promise.resolve(null) : api<FlowResponse>(`/tenant/admin/reports/flow?from=${ymd(Date.now() - (range === '7d' ? 6 : 29) * 86_400_000)}&to=${ymd(Date.now())}`)),
    [range], money, { minGapMs: 60_000 },
  )
  const tabs = useLiveLoad(() => api<{ tabs: TabRow[]; now: number }>('/tenant/admin/tabs'), [], (e) => e.type.startsWith('tab.') || e.type.startsWith('payment.'))
  const tables = useLoad(() => api<{ tables: { id: string }[] }>('/tenant/admin/tables'), [])
  const stock = useLiveLoad(() => (hasStock ? api<StockList>('/tenant/admin/stock/items') : Promise.resolve(null)), [hasStock], (e) => e.type === 'stock.updated')
  const reviews = useLiveLoad(() => (hasReviews ? api<ReviewsData>('/tenant/admin/reviews') : Promise.resolve(null)), [hasReviews], (e) => e.type === 'review.created')
  const club = useLiveLoad(() => (hasLoyalty ? api<LoyaltyList>('/tenant/admin/loyalty/customers?sort=recent&limit=6') : Promise.resolve(null)), [hasLoyalty], (e) => e.type.startsWith('loyalty.'))

  const clock = useServerClock(tabs.data?.now, 30_000)
  const now = clock()
  const when = clockTexts(now)
  const today = ymd(now)

  if (report.loading && !report.data) return <Spinner />
  if (!report.data) return <ErrorBox message={report.error ?? 'Não consegui carregar o dia.'} onRetry={() => void report.reload()} />
  const r = report.data

  const activeTabs = tabs.data?.tabs ?? []
  const totalTables = tables.data?.tables.length ?? 0
  const occupied = activeTabs.length
  const withParty = activeTabs.filter((t) => (t.partySize ?? 0) > 0)
  const peopleNow = withParty.reduce((s, t) => s + (t.partySize ?? 0), 0)

  const person = r.revenue.avgPerPersonCents

  // A forma do dia nos cartões vem do mesmo movimento hora a hora do gráfico (só dado real; o valor é o dos pedidos feitos, acumulado).
  const dayPts = flowToday.data ? visiblePoints(flowToday.data, when.hour) : []
  let run = 0
  const salesSpark = dayPts.map((p) => (run += p.cents))
  const flow = range === 'today' ? flowToday.data : flowOther.data
  const flowState = range === 'today' ? flowToday : flowOther

  const restock = stock.data ? restockRows(stock.data.items) : null
  const lowerLeft = !!reviews.data
  const lowerRight = !!restock
  const rowTwo = hasLoyalty && club.data ? 'xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]' : 'xl:grid-cols-1'
  const rowThree = lowerLeft && lowerRight ? 'xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]' : 'xl:grid-cols-1'

  return (
    <div className="space-y-5">
      <header className="min-w-0">
        <h1 className="text-[28px] font-bold leading-tight sm:text-4xl">Visão Geral</h1>
        <p className="mt-1 text-[15px] text-muted tabular-nums">{when.greeting}{user ? `, ${user.name.split(' ')[0]}` : ''} · {when.line}</p>
      </header>

      <section aria-labelledby="vr" className="space-y-3">
        <h2 id="vr" className="text-xl font-bold">Visão rápida</h2>
        <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
          <QuickStat
            to="/admin/relatorios" icon={CircleDollarSign} label="Faturamento de hoje" value={brl(r.revenue.totalCents)} spark={salesSpark} color="var(--tp-s1)" sparkHint="Forma do dia: valor dos pedidos feitos, somado hora a hora"
            sub={r.revenue.paidTabs === 0 ? 'Nenhuma comanda paga ainda' : plural(r.revenue.paidTabs, 'comanda paga', 'comandas pagas')}
          />
          <QuickStat
            to="/admin/relatorios" icon={ReceiptText} label="Ticket médio" value={r.revenue.avgPerTabCents !== null ? brl(r.revenue.avgPerTabCents) : '—'}
            sub={person !== null ? `${brl(person)} por pessoa` : r.revenue.paidTabs === 0 ? 'Sem comandas pagas' : 'Sem nº de pessoas'}
          />
          <QuickStat
            to={tabsRoute} icon={LayoutGrid} label="Mesas ocupadas" spark={dayPts.map((p) => p.occupied)} color="var(--tp-s3)" sparkHint="Forma do dia: mesas ocupadas em cada hora"
            value={<>{occupied} <span className="text-lg font-semibold text-muted">de {totalTables}</span></>}
            sub={totalTables > 0 ? `${Math.max(0, totalTables - occupied)} ${totalTables - occupied === 1 ? 'livre' : 'livres'}` : 'Cadastre as mesas'}
          />
          <QuickStat
            to={tabsRoute} icon={Users} label="Pessoas na casa" spark={dayPts.map((p) => p.people)} color="var(--tp-s2)" sparkHint="Forma do dia: pessoas que chegaram em cada hora (comandas com nº de pessoas)"
            value={peopleNow}
            sub={occupied === 0 ? 'Nenhuma mesa aberta' : withParty.length === occupied ? `em ${plural(occupied, 'mesa', 'mesas')}` : `em ${plural(withParty.length, 'mesa', 'mesas')} · ${plural(occupied - withParty.length, 'sem nº de pessoas', 'sem nº de pessoas')}`}
          />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <FlowChart flow={flow} nowHour={when.hour} range={range} onRange={setRange} loading={flowState.loading} error={flowState.error} onRetry={() => void flowState.reload()} />
        <AgendaCard today={today} />
      </div>

      <div className={cx('grid grid-cols-1 gap-4', rowTwo)}>
        {hasLoyalty && club.data && <ClubCard total={club.data.summary.customers} newInMonth={club.data.summary.newLast30Days} recent={club.data.customers} ready={club.data.program !== null || club.data.summary.customers > 0} />}
        <TopProductsCard products={r.topProducts} />
      </div>

      {(lowerLeft || lowerRight) && (
        <div className={cx('grid grid-cols-1 gap-4', rowThree)}>
          {reviews.data && <ReviewsCard data={reviews.data} />}
          {restock && <RestockCard rows={restock} />}
        </div>
      )}
    </div>
  )
}
