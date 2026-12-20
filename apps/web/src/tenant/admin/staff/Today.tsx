/**
 * Visão Geral: a primeira tela do DONO (imagem 1 do redesign). Responde, de relance, "como está a casa agora?": quanto entrou, quantas
 * mesas e pessoas há, como o dia se movimentou, o que o Clube e as avaliações dizem e o que precisa de uma decisão sua.
 *
 * Só aparece dado que o sistema registra. Os números têm as MESMAS definições dos Relatórios (ver lib/reports.ts na API): faturamento =
 * comandas pagas hoje; "vendas" do gráfico = valor dos pedidos feitos naquela hora (mesmo de comandas ainda abertas). O dia é sempre o
 * do restaurante (America/Sao_Paulo), nunca o do aparelho. Atualiza sozinho: os avisos ao vivo (SSE) pedem uma busca nova, e a cada
 * 60 s por garantia (ver `useLiveLoad`).
 *
 * Esta composição segue a imagem 1 e não deve mudar sem pedido do dono do produto (tela "congelada" no redesign).
 */
import { CircleDollarSign, CreditCard, Flame, LayoutGrid, Package, ReceiptText, Star, Users, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../lib/api'
import { useLoad } from '../../../lib/hooks'
import { brl } from '../../../lib/format'
import { ErrorBox, Spinner, cx } from '../../../panel/ui'
import { billChoiceLabel, individualBillsLine } from '../../customer/billLabels'
import type { TenantInfo } from '../../types'
import { useCompanyAuth } from '../auth'
import { useLiveLoad } from './live'
import { minutesSince, useServerClock, waitLabel } from './parts'
import { fmtQty } from './stockFormat'
import { AgendaCard, ClubCard, FlowChart, QuickStat, ReviewsCard, RestockCard, TopProductsCard, plural, restockRows, visiblePoints, type FlowRange } from './TodayParts'
import type { CashCurrent, FlowResponse, LoyaltyList, ReportSummary, ReviewsData, StaffOrder, StockList, TabRow } from './types'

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

const pad = (n: string) => (/^\d$/.test(n) ? `0${n}` : n)
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

// ───────── Faixa "Agora": cozinha e o que precisa de você ─────────
type Need = { key: string; to: string; icon: LucideIcon; tone: 'warn' | 'bad' | 'info'; title: string; sub: string }
const NEED_TONE = { warn: 'bg-warn-soft text-warn', bad: 'bg-bad-soft text-bad', info: 'bg-info-soft text-info' } as const

function NowStrip({ kitchen, needs, ready }: { kitchen: { count: number; oldest: number | null; tone: string }; needs: Need[]; ready: boolean }) {
  const chip = 'inline-flex min-h-11 max-w-full items-center gap-2.5 rounded-full border border-line bg-soft/60 py-1.5 pl-1.5 pr-4 text-sm transition-colors hover:bg-soft'
  return (
    <section aria-label="Agora na casa" className="ui-card flex flex-wrap items-center gap-2.5 rounded-[22px] p-3 sm:p-3.5">
      <Link to="/admin/cozinha" className={chip}>
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-ink"><Flame className="size-4" strokeWidth={2} /></span>
        <span className="min-w-0 leading-tight"><b className="font-semibold">Na cozinha: {kitchen.count}</b> <span className={kitchen.tone}>{kitchen.oldest === null ? 'nenhum pedido esperando' : `o mais antigo ${kitchen.oldest < 1 ? 'chegou agora' : `há ${waitLabel(kitchen.oldest)}`}`}</span></span>
      </Link>
      {needs.length === 0 ? (
        <span className="inline-flex min-h-11 items-center gap-2 px-2 text-sm text-muted" role="status">
          <span aria-hidden className="size-2.5 rounded-full bg-dot-ok" />{ready ? 'Tudo em ordem: nenhuma conta, estoque, avaliação ou caixa esperando por você.' : 'Conferindo o que precisa de você…'}
        </span>
      ) : (
        <>
          <span className="px-1 text-sm font-semibold text-muted">Precisa de você ({needs.length})</span>
          {needs.slice(0, 3).map((n) => (
            <Link key={n.key} to={n.to} className={chip} title={`${n.title} · ${n.sub}`}>
              <span aria-hidden className={cx('grid size-8 shrink-0 place-items-center rounded-full', NEED_TONE[n.tone])}><n.icon className="size-4" strokeWidth={2} /></span>
              <span className="min-w-0 truncate font-semibold leading-tight">{n.title}</span>
            </Link>
          ))}
          {needs.length > 3 && <Link to={needs[3]!.to} className={cx(chip, 'pl-4')} title={needs.slice(3).map((n) => n.title).join(' · ')}><span className="font-semibold">+{needs.length - 3} {needs.length - 3 === 1 ? 'item' : 'itens'}</span></Link>}
        </>
      )}
    </section>
  )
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
  const orders = useLiveLoad(() => api<{ orders: StaffOrder[]; now: number }>('/tenant/admin/orders'), [], (e) => e.type.startsWith('order.') || e.type === 'tab.canceled')
  const stock = useLiveLoad(() => (hasStock ? api<StockList>('/tenant/admin/stock/items') : Promise.resolve(null)), [hasStock], (e) => e.type === 'stock.updated')
  const reviews = useLiveLoad(() => (hasReviews ? api<ReviewsData>('/tenant/admin/reviews') : Promise.resolve(null)), [hasReviews], (e) => e.type === 'review.created')
  const club = useLiveLoad(() => (hasLoyalty ? api<LoyaltyList>('/tenant/admin/loyalty/customers?sort=recent&limit=6') : Promise.resolve(null)), [hasLoyalty], (e) => e.type.startsWith('loyalty.'))
  const cash = useLiveLoad(() => api<CashCurrent>('/tenant/admin/cash/current'), [], (e) => e.type.startsWith('payment.'))

  const clock = useServerClock(orders.data?.now ?? tabs.data?.now, 30_000)
  const now = clock()
  const when = clockTexts(now)
  const today = ymd(now)

  if (report.loading && !report.data) return <Spinner />
  if (!report.data) return <ErrorBox message={report.error ?? 'Não consegui carregar o dia.'} onRetry={() => void report.reload()} />
  const r = report.data

  // Cozinha: o que ainda não saiu (Novos + Preparando). Pedidos Prontos esperam o garçom e não contam como "na cozinha".
  const inKitchen = (orders.data?.orders ?? []).filter((o) => o.status === 'RECEIVED' || o.status === 'PREPARING')
  const oldest = inKitchen.reduce<number | null>((m, o) => { const mins = minutesSince(o.createdAt, now); return m === null || mins > m ? mins : m }, null)
  const oldestTone = oldest === null ? 'text-muted' : oldest >= 15 ? 'font-semibold text-bad' : oldest >= 8 ? 'font-semibold text-warn' : 'text-muted'

  const activeTabs = tabs.data?.tabs ?? []
  const totalTables = tables.data?.tables.length ?? 0
  const occupied = activeTabs.length
  const withParty = activeTabs.filter((t) => (t.partySize ?? 0) > 0)
  const peopleNow = withParty.reduce((s, t) => s + (t.partySize ?? 0), 0)

  // ── Precisa de você: na ordem do desenho (contas, estoque, avaliações, caixa) ──
  const needs: Need[] = []
  const bills = activeTabs.filter((t) => t.status === 'BILL_REQUESTED').sort((a, b) => (a.billRequestedAt ?? '').localeCompare(b.billRequestedAt ?? ''))
  for (const t of bills) {
    const choice = billChoiceLabel(t.billMethod, t.billScope)
    const since = t.billRequestedAt ? `há ${waitLabel(minutesSince(t.billRequestedAt, now))}`.replace('há agora', 'agora') : ''
    needs.push({ key: `bill-${t.id}`, to: hasSalon ? `/admin/salao?mesa=${encodeURIComponent(t.tableNumber)}` : '/admin/comandas', icon: ReceiptText, tone: 'warn', title: `Mesa ${pad(t.tableNumber)} pediu a conta`, sub: [choice, since].filter(Boolean).join(' · ') })
  }
  // Alguém quer pagar só a parte dele (a mesa segue aberta, por isso não aparece como "pediu a conta").
  for (const t of activeTabs.filter((x) => (x.individualBills?.length ?? 0) > 0 && x.status !== 'BILL_REQUESTED')) {
    needs.push({ key: `ibill-${t.id}`, to: hasSalon ? `/admin/salao?mesa=${encodeURIComponent(t.tableNumber)}` : '/admin/comandas', icon: ReceiptText, tone: 'warn', title: `Mesa ${pad(t.tableNumber)}: pagar só a parte`, sub: individualBillsLine(t.individualBills!) })
  }
  if (stock.data) {
    const rank = (s: StockList['items'][number]) => (s.status === 'NEGATIVE' ? 0 : s.status === 'OUT' ? 1 : 2)
    const low = stock.data.items.filter((i) => i.active && (i.status !== 'OK' || i.forecast.level === 'NOW')).sort((a, b) => rank(a) - rank(b) || (a.forecast.daysLeft ?? 99) - (b.forecast.daysLeft ?? 99))
    for (const i of low.slice(0, 3)) {
      const left = i.status === 'OUT' || i.status === 'NEGATIVE' ? 'Acabou' : i.forecast.daysLeft !== null ? `Acaba em ~${i.forecast.daysLeft <= 1 ? '1 dia' : `${Math.round(i.forecast.daysLeft)} dias`}` : 'Está acabando'
      needs.push({ key: `stock-${i.id}`, to: '/admin/estoque', icon: Package, tone: 'bad', title: `${clip(i.name, 28)}: repor agora`, sub: i.status === 'NEGATIVE' ? 'Saldo negativo · confira a contagem' : `${left} · restam ${fmtQty(Math.max(0, i.balance), i.unit)}` })
    }
    if (low.length > 3) needs.push({ key: 'stock-more', to: '/admin/estoque', icon: Package, tone: 'bad', title: `Mais ${plural(low.length - 3, 'insumo', 'insumos')} para repor`, sub: 'Abra o estoque para ver a lista' })
  }
  if (reviews.data) {
    const since = now - 24 * 3600e3
    for (const v of reviews.data.reviews.filter((x) => x.rating <= 2 && new Date(x.createdAt).getTime() >= since)) {
      needs.push({ key: `review-${v.id}`, to: '/admin/avaliacoes', icon: Star, tone: 'bad', title: `Avaliação de ${v.rating} ${v.rating === 1 ? 'estrela' : 'estrelas'}`, sub: [v.tableNumber ? `Mesa ${pad(v.tableNumber)}` : null, v.comment ? `"${clip(v.comment, 44)}"` : 'Sem comentário'].filter(Boolean).join(' · ') })
    }
  }
  const shift = cash.data?.shift
  if (shift && shift.payments > 0 && shift.firstPaymentAt && ymd(new Date(shift.firstPaymentAt).getTime()) < today) {
    const yesterday = ymd(new Date(shift.firstPaymentAt).getTime()) === ymd(now - 24 * 3600e3)
    needs.push({ key: 'cash', to: '/admin/caixa', icon: CreditCard, tone: 'info', title: yesterday ? 'Caixa de ontem não foi fechado' : 'Há um caixa antigo sem fechar', sub: `${plural(shift.payments, 'pagamento esperando', 'pagamentos esperando')} contagem` })
  }
  const needsReady = !!(tabs.data && cash.data && (!hasStock || stock.data) && (!hasReviews || reviews.data))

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

      <NowStrip kitchen={{ count: inKitchen.length, oldest, tone: oldestTone }} needs={needs} ready={needsReady} />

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
