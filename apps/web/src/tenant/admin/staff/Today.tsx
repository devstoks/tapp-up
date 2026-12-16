/**
 * Visão do dia: a primeira tela do DONO. Responde, de relance, "como está o dia?": quanto entrou, quantas mesas estão ocupadas,
 * como está a cozinha, a que horas vende mais e o que precisa de uma decisão sua agora.
 *
 * Tudo vem de endpoints que já existiam (relatório de hoje, comandas, mesas, pedidos, estoque, avaliações, caixa). Os números têm as
 * MESMAS definições dos Relatórios (ver lib/reports.ts na API): faturamento = comandas pagas hoje; "vendas por hora" = pedidos feitos
 * naquela hora (mesmo de comandas ainda abertas). O dia é sempre o do restaurante (America/Sao_Paulo), nunca o do aparelho.
 * Atualiza sozinho: os avisos ao vivo (SSE) pedem uma busca nova, e a cada 60 s por garantia (ver `useLiveLoad`).
 */
import { ChartColumn, ChevronRight, CircleCheck, CircleDollarSign, CreditCard, Flame, LayoutGrid, Package, ReceiptText, Star, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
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
import type { CashCurrent, PaymentMethod, ReportSummary, ReviewsData, StaffOrder, StockList, TabRow } from './types'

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

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// ───────── Cartões de número ─────────
const TILE: Record<'accent' | 'info' | 'ok', string> = { accent: 'bg-accent-soft text-accent-ink', info: 'bg-info-soft text-info', ok: 'bg-ok-soft text-ok' }

/** O cartão leva para a tela de onde o número vem. O número grande é o que importa; o resto é apoio. */
function Stat({ to, icon: Icon, tone, label, children, sub }: { to: string; icon: LucideIcon; tone: keyof typeof TILE; label: string; children: ReactNode; sub: ReactNode }) {
  return (
    <Link to={to} className="ui-card group block min-h-[132px] rounded-[20px] bg-card p-5 shadow-[var(--adm-shadow)] transition-shadow hover:shadow-[var(--adm-shadow-lg)]">
      <span className="flex items-center gap-2.5">
        <span aria-hidden className={cx('grid size-9 shrink-0 place-items-center rounded-[10px]', TILE[tone])}><Icon className="size-[18px]" strokeWidth={2} /></span>
        <span className="text-[15px] font-semibold text-muted">{label}</span>
      </span>
      <span className="mt-3 block text-[28px] font-bold leading-none tabular-nums tracking-tight sm:text-[30px]">{children}</span>
      <span className="mt-2.5 block text-sm">{sub}</span>
    </Link>
  )
}

// ───────── Vendas por hora ─────────
// Seguem a cor da loja (variáveis do tema): o pico na cor viva, as demais horas numa versão clara dela.
const PEACH = 'color-mix(in srgb, var(--color-accent) 30%, white)'
const PEAK = 'var(--color-accent)'

type Hour = ReportSummary['byHour'][number]

/**
 * Colunas de HTML puro (uma série, uma cor): o pico é a única coluna forte, as outras ficam apagadas. O valor de cada coluna aparece
 * no canto do cartão (passar o mouse, tocar ou Tab) e quem prefere números abre "Ver em tabela". Só mostra as horas que interessam:
 * da primeira venda até agora (no mínimo seis colunas), em vez das 24 horas com a madrugada vazia.
 */
function HourChart({ byHour, nowHour, footer }: { byHour: Hour[]; nowHour: number; footer?: ReactNode }) {
  const [active, setActive] = useState<number | null>(null)
  const sold = byHour.filter((h) => h.cents > 0)
  const last = Math.min(23, Math.max(nowHour, sold.at(-1)?.hour ?? 0))
  const first = Math.max(0, Math.min(sold[0]?.hour ?? nowHour, nowHour, last - 5))
  const cols = byHour.slice(first, last + 1)
  const max = Math.max(1, ...cols.map((c) => c.cents))
  const peak = sold.reduce<Hour | null>((best, h) => (best && best.cents >= h.cents ? best : h), null)
  const shown = byHour.find((h) => h.hour === active) ?? peak
  const step = cols.length > 14 ? 2 : 1

  return (
    <section className="flex min-h-[340px] min-w-0 flex-col rounded-[24px] bg-card p-5 shadow-[var(--adm-shadow)] sm:p-6" aria-label="Vendas por hora">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-xl font-bold">Vendas por hora</h2>
        <p className="text-sm text-muted tabular-nums" aria-live="polite">
          {!shown ? null : active !== null
            ? <><b className="font-semibold text-ink">{shown.hour}h</b> · {brl(shown.cents)} · {plural(shown.orders, 'pedido', 'pedidos')}</>
            : <>Pico às <b className="font-semibold text-ink">{shown.hour}h</b> · {brl(shown.cents)}</>}
        </p>
      </header>

      {sold.length === 0 ? (
        <div className="grid flex-1 place-items-center py-10 text-center">
          <p className="max-w-xs text-[15px] text-muted">Ainda não houve pedidos hoje. Quando entrarem, as vendas aparecem aqui hora a hora.</p>
        </div>
      ) : (
        <>
          <div className="mt-4 flex min-h-[220px] flex-1 items-end gap-1.5 border-b border-line sm:gap-2" role="group" aria-label="Valor vendido em cada hora de hoje" onMouseLeave={() => setActive(null)}>
            {cols.map((c) => {
              const isPeak = peak?.hour === c.hour
              return (
                <button
                  key={c.hour} type="button" aria-label={`${c.hour}h: ${brl(c.cents)}, ${plural(c.orders, 'pedido', 'pedidos')}${isPeak ? ' (pico do dia)' : ''}`}
                  onMouseEnter={() => setActive(c.hour)} onFocus={() => setActive(c.hour)} onBlur={() => setActive(null)} onClick={() => setActive(c.hour)}
                  className="group flex h-full min-h-[44px] min-w-0 flex-1 items-end justify-center outline-none"
                >
                  <span
                    className="block w-full max-w-10 rounded-t-[10px] transition-[filter] group-hover:brightness-95 group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-ink"
                    style={{ height: c.cents > 0 ? `${Math.max(3, (c.cents / max) * 100)}%` : '2px', background: isPeak ? PEAK : PEACH }}
                  />
                </button>
              )
            })}
          </div>
          <div className="mt-2 flex gap-1.5 text-xs text-muted sm:gap-2" aria-hidden>
            {cols.map((c, i) => <span key={c.hour} className={cx('min-w-0 flex-1 text-center tabular-nums', peak?.hour === c.hour && 'font-bold text-ink')}>{i % step === 0 || peak?.hour === c.hour ? `${c.hour}h` : ''}</span>)}
          </div>
          <details className="mt-3 text-sm">
            <summary className="inline-flex min-h-11 cursor-pointer items-center text-muted hover:text-ink">Ver em tabela</summary>
            <p className="mb-1 text-xs text-muted">Valor dos pedidos feitos em cada hora, sem os cancelados (inclui comandas ainda abertas).</p>
            <table className="w-full text-left">
              <tbody>{cols.map((c) => <tr key={c.hour} className="border-t border-line"><th scope="row" className="py-1.5 pr-3 font-normal text-muted">{c.hour}h</th><td className="py-1.5 text-right tabular-nums">{brl(c.cents)}</td><td className="w-24 py-1.5 text-right tabular-nums text-muted">{plural(c.orders, 'pedido', 'pedidos')}</td></tr>)}</tbody>
            </table>
          </details>
        </>
      )}
      {footer && <div className="mt-4 border-t border-line pt-4 text-[15px] text-muted">{footer}</div>}
    </section>
  )
}

/** "Mais pedido: Café com Leite · 42   Pix 46% · Cartão 31% · Dinheiro 17%". Cartão junta a maquininha da casa e a do Mercado Pago. */
function dayFooter(r: ReportSummary) {
  const top = r.topProducts[0]
  const label = (m: PaymentMethod) => (m === 'PIX' ? 'Pix' : m === 'CASH' ? 'Dinheiro' : m === 'CARD' || m === 'MP_POINT' ? 'Cartão' : 'Outro')
  const byLabel = new Map<string, number>()
  for (const m of r.byMethod) byLabel.set(label(m.method), (byLabel.get(label(m.method)) ?? 0) + m.cents)
  const total = r.receivedCents
  const pays = total > 0 ? [...byLabel.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, cents]) => ({ name, pct: Math.round((cents / total) * 100) })) : []
  return { top, pays }
}

// ───────── Precisa de você ─────────
type Need = { key: string; to: string; icon: LucideIcon; tone: 'warn' | 'bad' | 'info'; title: string; sub: string }
const NEED_TILE = { warn: 'bg-warn-soft text-warn', bad: 'bg-bad-soft text-bad', info: 'bg-info-soft text-info' } as const

function NeedsCard({ needs, ready, className }: { needs: Need[]; ready: boolean; className?: string }) {
  return (
    <section className={cx('flex min-h-[340px] min-w-0 flex-col rounded-[24px] bg-card p-5 shadow-[var(--adm-shadow)] sm:p-6', className)} aria-label="Precisa de você">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Precisa de você</h2>
        {needs.length > 0 && <span className="grid min-w-7 place-items-center rounded-full bg-bad px-2 text-sm font-bold leading-7 text-white" aria-label={plural(needs.length, 'item esperando', 'itens esperando')}>{needs.length}</span>}
      </header>
      {needs.length === 0 ? (
        <div className="grid flex-1 place-items-center py-8 text-center">
          <div>
            <CircleCheck className="mx-auto size-9 text-dot-ok" strokeWidth={1.8} aria-hidden />
            <p className="mt-3 text-[17px] font-semibold">{ready ? 'Tudo em ordem' : 'Conferindo…'}</p>
            {ready && <p className="mt-1 text-[15px] text-muted">Nenhuma conta, estoque, avaliação ou caixa esperando por você.</p>}
          </div>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {needs.map((n) => (
            <li key={n.key}>
              <Link to={n.to} className="flex min-h-16 items-center gap-3.5 rounded-2xl bg-soft px-3.5 py-3 transition-colors hover:bg-[#e8e8ed]">
                <span aria-hidden className={cx('grid size-11 shrink-0 place-items-center rounded-xl', NEED_TILE[n.tone])}><n.icon className="size-5" strokeWidth={1.9} /></span>
                <span className="min-w-0 flex-1 leading-snug">
                  <span className="line-clamp-2 block text-base font-semibold">{n.title}</span>
                  <span className="line-clamp-2 block text-sm text-muted">{n.sub}</span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const pad = (n: string) => (/^\d$/.test(n) ? `0${n}` : n)
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

// ───────── A tela ─────────
export default function Today({ tenant }: { tenant: TenantInfo }) {
  const { user } = useCompanyAuth()
  const hasSalon = tenant.features.includes('staff_panel')
  const hasStock = tenant.features.includes('stock')
  const hasReviews = tenant.features.includes('reviews')
  const tabsRoute = hasSalon ? '/admin/salao' : '/admin/comandas'

  const money = (e: { type: string }) => e.type.startsWith('payment.') || e.type.startsWith('tab.') || e.type.startsWith('order.')
  // O resumo do dia (faturamento, ticket médio...) é a conta mais pesada do painel: com a casa cheia, recalcula no máximo a cada 20 s.
  const report = useLiveLoad(() => { const d = ymd(Date.now()); return api<ReportSummary>(`/tenant/admin/reports/summary?from=${d}&to=${d}`) }, [], money, { minGapMs: 20_000 })
  const tabs = useLiveLoad(() => api<{ tabs: TabRow[]; now: number }>('/tenant/admin/tabs'), [], (e) => e.type.startsWith('tab.') || e.type.startsWith('payment.'))
  const tables = useLoad(() => api<{ tables: { id: string }[] }>('/tenant/admin/tables'), [])
  const orders = useLiveLoad(() => api<{ orders: StaffOrder[]; now: number }>('/tenant/admin/orders'), [], (e) => e.type.startsWith('order.') || e.type === 'tab.canceled')
  const stock = useLiveLoad(() => (hasStock ? api<StockList>('/tenant/admin/stock/items') : Promise.resolve(null)), [hasStock], (e) => e.type === 'stock.updated')
  const reviews = useLiveLoad(() => (hasReviews ? api<ReviewsData>('/tenant/admin/reviews') : Promise.resolve(null)), [hasReviews], (e) => e.type === 'review.created')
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

  const { top, pays } = dayFooter(r)
  const person = r.revenue.avgPerPersonCents

  return (
    <div>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-muted tabular-nums">{when.line}</p>
          <h1 className="mt-0.5 text-[28px] font-bold leading-tight sm:text-4xl">{when.greeting}{user ? `, ${user.name.split(' ')[0]}` : ''}</h1>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link to={tabsRoute} className="ui-btn inline-flex min-h-[50px] items-center gap-2 rounded-2xl bg-card px-5 text-base font-semibold shadow-[var(--adm-shadow)] hover:bg-soft"><LayoutGrid className="size-[18px]" aria-hidden /> {hasSalon ? 'Abrir Salão' : 'Ver comandas'}</Link>
          <Link to="/admin/relatorios" className="inline-flex min-h-[50px] items-center gap-2 rounded-2xl bg-ink px-5 text-base font-semibold text-white hover:bg-[#3a3a3c]"><ChartColumn className="size-[18px]" aria-hidden /> Relatórios</Link>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
        <Stat to="/admin/relatorios" icon={CircleDollarSign} tone="accent" label="Faturamento hoje" sub={<span className="text-muted">{r.revenue.paidTabs === 0 ? 'Nenhuma comanda paga ainda' : `${plural(r.revenue.paidTabs, 'comanda paga', 'comandas pagas')}`}</span>}>
          {brl(r.revenue.totalCents)}
        </Stat>
        <Stat to="/admin/relatorios" icon={ReceiptText} tone="info" label="Ticket médio" sub={<span className="text-muted">{person !== null ? `${brl(person)} por pessoa` : r.revenue.paidTabs === 0 ? 'Sem comandas pagas' : 'Sem nº de pessoas'}</span>}>
          {r.revenue.avgPerTabCents !== null ? brl(r.revenue.avgPerTabCents) : '—'}
        </Stat>
        <Stat
          to={tabsRoute} icon={LayoutGrid} tone="ok" label="Mesas ocupadas"
          sub={<span className="block h-2 overflow-hidden rounded-full bg-[#e8e8ed]" role="img" aria-label={`${occupied} de ${totalTables} mesas ocupadas`}><span className="block h-full rounded-full bg-dot-ok transition-[width]" style={{ width: totalTables > 0 ? `${Math.min(100, (occupied / totalTables) * 100)}%` : '0%' }} /></span>}
        >
          {occupied} <span className="text-lg font-semibold text-muted">de {totalTables}</span>
        </Stat>
        <Stat
          to="/admin/cozinha" icon={Flame} tone="accent" label="Na cozinha"
          sub={oldest === null ? <span className="text-muted">Nenhum pedido esperando</span> : <span className={oldestTone}>O mais antigo {oldest < 1 ? 'chegou agora' : `há ${waitLabel(oldest)}`}</span>}
        >
          {inKitchen.length} <span className="text-lg font-semibold text-muted">{inKitchen.length === 1 ? 'pedido' : 'pedidos'}</span>
        </Stat>
      </div>

      <div className="mt-3.5 grid grid-cols-1 gap-3.5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <HourChart
          byHour={r.byHour} nowHour={when.hour}
          footer={(top || pays.length > 0) && (
            <p className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
              {top && <span>Mais pedido: <b className="font-semibold text-ink">{top.name} · {top.quantity}</b></span>}
              {pays.length > 0 && <span>{pays.map((p, i) => <span key={p.name}>{i > 0 && ' · '}{p.name} <b className="font-semibold text-ink">{p.pct}%</b></span>)}</span>}
            </p>
          )}
        />
        <NeedsCard needs={needs} ready={needsReady} className="order-first lg:order-none" />
      </div>
    </div>
  )
}
