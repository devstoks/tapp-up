/**
 * Peças da Visão Geral (Today.tsx). Cada peça só desenha o que o sistema realmente registra:
 * nada de variação "contra o mês passado", nada de compromisso inventado. Onde não há dado, o cartão diz isso com todas as letras.
 */
import { ChevronLeft, ChevronRight, CircleCheck, Package, Star, type LucideIcon } from 'lucide-react'
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { brl } from '../../../lib/format'
import { cx } from '../../../panel/ui'
import { fmtQty } from './stockFormat'
import type { FlowPoint, FlowResponse, LoyaltyCustomerRow, ReviewsData, StockItem } from './types'

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Cartão padrão da Visão Geral: grafite, cantos largos, sem enfeite. */
export function Panel({ title, action, className, children, label }: { title?: ReactNode; action?: ReactNode; className?: string; children: ReactNode; label?: string }) {
  return (
    <section aria-label={label} className={cx('ui-card flex min-w-0 flex-col rounded-[24px] p-5 sm:p-6', className)}>
      {(title || action) && (
        <header className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="text-xl font-bold leading-tight">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

export function SeeAll({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-2 text-sm font-semibold text-muted hover:text-ink">{children}<ChevronRight className="size-4" aria-hidden /></Link>
}

// ───────── Linhas pequenas (sparkline) ─────────
/** Curva suave que NÃO passa dos valores (interpolação monótona): a linha nunca "afunda" abaixo de zero entre dois pontos. */
export function smoothPath(pts: [number, number][]): string {
  const n = pts.length
  if (n === 0) return ''
  if (n === 1) return `M${pts[0]![0]},${pts[0]![1]}`
  const dx: number[] = [], m: number[] = []
  for (let i = 0; i < n - 1; i++) { dx.push(pts[i + 1]![0] - pts[i]![0]); m.push((pts[i + 1]![1] - pts[i]![1]) / (dx[i] || 1)) }
  const t: number[] = [m[0]!]
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1]! * m[i]! <= 0 ? 0 : (m[i - 1]! + m[i]!) / 2)
  t.push(m[n - 2]!)
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue }
    const a = t[i]! / m[i]!, b = t[i + 1]! / m[i]!, h = Math.hypot(a, b)
    if (h > 3) { const k = 3 / h; t[i] = k * a * m[i]!; t[i + 1] = k * b * m[i]! }
  }
  let d = `M${pts[0]![0].toFixed(1)},${pts[0]![1].toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i]!, [x1, y1] = pts[i + 1]!, h = dx[i]! / 3
    d += ` C${(x0 + h).toFixed(1)},${(y0 + t[i]! * h).toFixed(1)} ${(x1 - h).toFixed(1)},${(y1 - t[i + 1]! * h).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`
  }
  return d
}

/** Mini gráfico de uma série (sem eixos): só mostra a forma do dia. Fica escondido do leitor de tela: o número do cartão já diz tudo. */
export function Spark({ values, color }: { values: number[]; color: string }) {
  const gid = useId().replace(/:/g, '')
  const W = 120, H = 44
  const max = Math.max(...values, 0)
  if (values.length < 2 || max <= 0) return <svg viewBox={`0 0 ${W} ${H}`} className="h-11 w-full" aria-hidden><line x1="0" y1={H - 2} x2={W} y2={H - 2} stroke="var(--color-edge)" strokeWidth="1.5" strokeDasharray="3 4" /></svg>
  const pts = values.map((v, i): [number, number] => [(i / (values.length - 1)) * W, H - 3 - (v / max) * (H - 8)])
  const line = smoothPath(pts)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-11 w-full" aria-hidden>
      <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.28" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={`${line} L${W},${H} L0,${H} Z`} fill={`url(#${gid})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Cartão de número da Visão rápida: o número grande, uma linha de apoio e, quando existe dado real, a forma do dia. */
export function QuickStat({ to, icon: Icon, label, value, sub, spark, color, sparkHint }: { to: string; icon: LucideIcon; label: string; value: ReactNode; sub: ReactNode; spark?: number[]; color?: string; sparkHint?: string }) {
  return (
    <Link to={to} className="ui-card group flex min-h-[148px] min-w-0 flex-col rounded-[22px] p-4 transition-shadow hover:shadow-[var(--adm-shadow-lg)] sm:p-5">
      <span className="flex items-center gap-2.5">
        <Icon className="size-5 shrink-0 text-muted" strokeWidth={1.8} aria-hidden />
        <span className="min-w-0 text-sm font-semibold leading-tight sm:text-[15px]">{label}</span>
      </span>
      <span className="mt-3 block text-[22px] font-bold leading-none tabular-nums tracking-tight min-[480px]:text-[26px] sm:text-[30px]">{value}</span>
      <span className="mt-2 block text-sm leading-snug text-muted">{sub}</span>
      <span className="mt-auto block pt-2" title={sparkHint}>{spark && color ? <Spark values={spark} color={color} /> : <span className="block h-11" aria-hidden />}</span>
    </Link>
  )
}

// ───────── Movimento da casa ─────────
type SeriesKey = 'cents' | 'people' | 'occupied'
const SERIES: { key: SeriesKey; name: string; color: string; fmt: (v: number) => string }[] = [
  { key: 'cents', name: 'Vendas', color: 'var(--tp-s1)', fmt: (v) => brl(v) },
  { key: 'people', name: 'Fluxo de clientes', color: 'var(--tp-s2)', fmt: (v) => plural(v, 'pessoa', 'pessoas') },
  { key: 'occupied', name: 'Mesas ocupadas', color: 'var(--tp-s3)', fmt: (v) => plural(v, 'mesa', 'mesas') },
]
export type FlowRange = 'today' | '7d' | '30d'
export const RANGE_LABEL: Record<FlowRange, string> = { today: 'Hoje', '7d': 'Últimos 7 dias', '30d': 'Últimos 30 dias' }

const dayName = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short' })
const dm = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}`
const pointName = (unit: FlowResponse['unit'], p: FlowPoint) => (unit === 'hour' ? `${p.label}` : `${dayName.format(new Date(`${p.key}T12:00:00Z`)).replace('.', '')}, ${dm(p.key)}`)

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setW(el.offsetWidth)
    const ro = new ResizeObserver(() => setW(el.offsetWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

/** Do que já aconteceu: hoje vai da primeira atividade até agora (no mínimo 6 horas); nos outros períodos, todos os dias. */
export function visiblePoints(flow: FlowResponse, nowHour: number): FlowPoint[] {
  if (flow.unit === 'day') return flow.points
  const last = Math.min(23, nowHour)
  const firstActive = flow.points.findIndex((p) => p.cents > 0 || p.people > 0 || p.occupied > 0)
  const first = Math.max(0, Math.min(firstActive < 0 ? last : firstActive, last - 5))
  return flow.points.slice(first, last + 1)
}

/**
 * Três linhas no mesmo quadro. Como reais, dinheiro, pessoas e mesas não cabem na mesma régua, cada linha é desenhada em
 * "% do próprio pico no período" (100% = o melhor momento daquela linha). Os números de verdade aparecem ao passar o mouse,
 * tocar, usar as setas do teclado ou abrir "Ver em tabela".
 */
export function FlowChart({ flow, nowHour, range, onRange, loading, error, onRetry }: {
  flow: FlowResponse | null; nowHour: number; range: FlowRange; onRange: (r: FlowRange) => void; loading: boolean; error: string | null; onRetry: () => void
}) {
  const [wrap, width] = useWidth<HTMLDivElement>()
  const [hidden, setHidden] = useState<Set<SeriesKey>>(new Set())
  const [active, setActive] = useState<number | null>(null)
  const selectId = useId()
  const pts = useMemo(() => (flow ? visiblePoints(flow, nowHour) : []), [flow, nowHour])
  const maxOf = useMemo(() => Object.fromEntries(SERIES.map((s) => [s.key, Math.max(0, ...pts.map((p) => p[s.key]))])) as Record<SeriesKey, number>, [pts])
  const empty = !!flow && SERIES.every((s) => maxOf[s.key] === 0)

  const H = 248, L = 42, R = 14, T = 14, B = 28
  const W = Math.max(width, 280)
  const iw = W - L - R, ih = H - T - B
  const x = (i: number) => L + (pts.length < 2 ? iw / 2 : (i / (pts.length - 1)) * iw)
  const y = (pct: number) => T + ih - pct * ih
  const step = pts.length > 16 ? Math.ceil(pts.length / (W < 480 ? 5 : 8)) : W < 480 ? 2 : 1
  const toggle = (k: SeriesKey) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else if (n.size < SERIES.length - 1) n.add(k); return n })

  const move = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect()
    if (!r.width || pts.length === 0) return
    const frac = (clientX - r.left) / r.width
    setActive(Math.max(0, Math.min(pts.length - 1, Math.round(((frac * W - L) / iw) * (pts.length - 1)))))
  }
  const ap = active !== null ? pts[active] : null
  const tipLeft = active !== null ? Math.min(Math.max(x(active), 100), W - 100) : 0

  return (
    <Panel
      label="Movimento da casa" className="min-h-[360px]"
      title="Movimento da casa"
      action={
        <label htmlFor={selectId} className="relative shrink-0">
          <span className="sr-only">Período do gráfico</span>
          <select id={selectId} value={range} onChange={(e) => { setActive(null); onRange(e.target.value as FlowRange) }} className="min-h-11 cursor-pointer appearance-none rounded-full border border-edge bg-transparent py-2 pl-4 pr-9 text-sm font-semibold text-ink outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
            {(Object.keys(RANGE_LABEL) as FlowRange[]).map((r) => <option key={r} value={r}>{RANGE_LABEL[r]}</option>)}
          </select>
          <ChevronRight className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 rotate-90 text-muted" aria-hidden />
        </label>
      }
    >
      <ul className="mb-2 flex flex-wrap gap-x-2 gap-y-1" aria-label="Linhas do gráfico">
        {SERIES.map((s) => {
          const off = hidden.has(s.key)
          return (
            <li key={s.key}>
              <button type="button" aria-pressed={!off} onClick={() => toggle(s.key)} className={cx('inline-flex min-h-11 items-center gap-2 rounded-full px-2.5 text-sm font-medium transition-opacity hover:bg-soft', off && 'opacity-45')}>
                <span aria-hidden className="h-[3px] w-5 rounded-full" style={{ background: s.color }} />{s.name}
              </button>
            </li>
          )
        })}
      </ul>

      <div ref={wrap} className="relative min-h-[248px] flex-1">
        {error && !flow ? (
          <div className="grid h-[248px] place-items-center text-center"><div><p className="text-[15px] text-muted">{error}</p><button type="button" onClick={onRetry} className="ui-btn ui-btn-secondary mt-3 px-5">Tentar de novo</button></div></div>
        ) : !flow ? (
          <div className="grid h-[248px] place-items-center text-[15px] text-muted" role="status">{loading ? 'Carregando o movimento…' : ''}</div>
        ) : empty ? (
          <div className="grid h-[248px] place-items-center text-center"><p className="max-w-xs text-[15px] text-muted">{range === 'today' ? 'Ainda não houve movimento hoje. Quando a casa começar a trabalhar, as linhas aparecem aqui hora a hora.' : 'Sem movimento no período escolhido.'}</p></div>
        ) : (
          <>
            <svg
              width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block max-w-full touch-pan-y select-none outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink" role="group" tabIndex={0}
              aria-label={`Movimento da casa, ${RANGE_LABEL[range].toLowerCase()}. Use as setas para ver cada ${flow.unit === 'hour' ? 'hora' : 'dia'}.`}
              onPointerMove={(e) => move(e.clientX, e.currentTarget)} onPointerDown={(e) => move(e.clientX, e.currentTarget)} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setActive(null) }}
              onBlur={() => setActive(null)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') { e.preventDefault(); setActive((a) => Math.min(pts.length - 1, (a ?? -1) + 1)) }
                else if (e.key === 'ArrowLeft') { e.preventDefault(); setActive((a) => Math.max(0, (a ?? pts.length) - 1)) }
                else if (e.key === 'Escape') setActive(null)
              }}
            >
              {[0, 0.5, 1].map((g) => (
                <g key={g}>
                  <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="var(--color-line)" strokeWidth="1" strokeDasharray={g === 0 ? undefined : '2 5'} />
                  <text x={L - 8} y={y(g) + 4} textAnchor="end" fontSize="11" fill="var(--color-muted)">{Math.round(g * 100)}%</text>
                </g>
              ))}
              {pts.map((p, i) => (i % step === 0 || i === pts.length - 1) && (pts.length - 1 - i >= step || i === pts.length - 1) ? (
                <text key={p.key} x={x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle'} fontSize="11" fill="var(--color-muted)">{flow.unit === 'hour' ? p.label : dm(p.key)}</text>
              ) : null)}
              {active !== null && <line x1={x(active)} x2={x(active)} y1={T} y2={T + ih} stroke="var(--color-edge)" strokeWidth="1" />}
              {SERIES.filter((s) => !hidden.has(s.key)).map((s) => {
                const mx = maxOf[s.key]
                const d = smoothPath(pts.map((p, i): [number, number] => [x(i), y(mx > 0 ? p[s.key] / mx : 0)]))
                return <path key={s.key} d={d} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={s.key === 'occupied' ? '7 5' : undefined} />
              })}
              {ap && active !== null && SERIES.filter((s) => !hidden.has(s.key)).map((s) => (
                <circle key={s.key} cx={x(active)} cy={y(maxOf[s.key] > 0 ? ap[s.key] / maxOf[s.key] : 0)} r="4.5" fill={s.color} stroke="var(--color-card)" strokeWidth="2" />
              ))}
            </svg>
            {ap && (
              <div className="pointer-events-none absolute top-0 z-10 w-[196px] -translate-x-1/2 rounded-2xl border border-edge bg-card px-3 py-2.5 text-xs shadow-[var(--adm-shadow-lg)]" style={{ left: tipLeft }} role="status">
                <p className="mb-1 font-semibold">{pointName(flow.unit, ap)}</p>
                {SERIES.filter((s) => !hidden.has(s.key)).map((s) => (
                  <p key={s.key} className="flex items-center justify-between gap-2 tabular-nums">
                    <span className="flex min-w-0 items-center gap-1.5 text-muted"><span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: s.color }} /><span>{s.name}</span></span>
                    <b className="shrink-0 font-semibold">{s.key === 'cents' ? brl(ap.cents) : s.key === 'people' ? ap.people : ap.occupied}</b>
                  </p>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {flow && !empty && (
        <>
          <p className="mt-1 text-xs leading-snug text-muted">Cada linha usa a própria escala: 100% é o ponto mais alto dela no período. Passe o mouse ou toque para ver os números de verdade.</p>
          <details className="mt-2 text-sm">
            <summary className="inline-flex min-h-11 cursor-pointer items-center text-muted hover:text-ink">Ver em tabela</summary>
            <p className="mb-2 text-xs text-muted">Vendas = valor dos pedidos feitos (sem cancelados). Fluxo = pessoas das comandas abertas, quando o garçom informou. Mesas = comandas abertas em algum momento.</p>
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-left tabular-nums">
                <thead className="sticky top-0 bg-card text-xs text-muted"><tr><th scope="col" className="py-1.5 pr-3 font-medium">{flow.unit === 'hour' ? 'Hora' : 'Dia'}</th><th scope="col" className="py-1.5 text-right font-medium">Vendas</th><th scope="col" className="py-1.5 text-right font-medium">Pessoas</th><th scope="col" className="py-1.5 text-right font-medium">Mesas</th></tr></thead>
                <tbody>{pts.map((p) => <tr key={p.key} className="border-t border-line"><th scope="row" className="py-1.5 pr-3 font-normal text-muted">{pointName(flow.unit, p)}</th><td className="py-1.5 text-right">{brl(p.cents)}</td><td className="py-1.5 text-right">{p.people}</td><td className="py-1.5 text-right">{p.occupied}</td></tr>)}</tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </Panel>
  )
}

// ───────── Agenda ─────────
const monthFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const longDay = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', day: 'numeric', month: 'long' })
const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

/** Calendário do mês com o dia de hoje (do relógio do restaurante) em destaque. Ainda não há agenda de compromissos no sistema, e o cartão avisa. */
export function AgendaCard({ today }: { today: string }) {
  const [view, setView] = useState(() => ({ y: +today.slice(0, 4), m: +today.slice(5, 7) - 1 }))
  // Sem escolha da pessoa, o dia marcado acompanha o "hoje" (que muda à meia-noite).
  const [picked, setPicked] = useState<string | null>(null)
  const sel = picked ?? today
  const first = new Date(Date.UTC(view.y, view.m, 1))
  const lead = first.getUTCDay()
  const daysIn = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate()
  const rows = Math.ceil((lead + daysIn) / 7)
  const cells = Array.from({ length: rows * 7 }, (_, i) => new Date(Date.UTC(view.y, view.m, 1 - lead + i)))
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  const go = (delta: number) => setView((v) => { const d = new Date(Date.UTC(v.y, v.m + delta, 1)); return { y: d.getUTCFullYear(), m: d.getUTCMonth() } })
  const rawTitle = monthFmt.format(first)
  const title = rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1)
  const selDate = new Date(`${sel}T12:00:00Z`)

  return (
    <Panel
      label="Agenda" title="Agenda" className="h-full"
      action={
        <span className="flex items-center">
          <button type="button" onClick={() => go(-1)} aria-label="Mês anterior" className="grid size-11 place-items-center rounded-full text-muted hover:bg-soft hover:text-ink"><ChevronLeft className="size-5" aria-hidden /></button>
          <button type="button" onClick={() => go(1)} aria-label="Próximo mês" className="grid size-11 place-items-center rounded-full text-muted hover:bg-soft hover:text-ink"><ChevronRight className="size-5" aria-hidden /></button>
        </span>
      }
    >
      <p className="mb-2 text-center text-base font-semibold" aria-live="polite">{title}</p>
      <div className="grid grid-cols-7 text-center text-xs text-muted" aria-hidden>{WEEK.map((w) => <span key={w} className="py-1.5">{w}</span>)}</div>
      <div className="grid grid-cols-7 gap-y-0.5" role="grid" aria-label={title}>
        {cells.map((d) => {
          const key = iso(d)
          const inMonth = d.getUTCMonth() === view.m
          const isToday = key === today
          const isSel = key === sel
          return (
            <button
              key={key} type="button" role="gridcell" aria-selected={isSel} aria-current={isToday ? 'date' : undefined} onClick={() => setPicked(key)}
              aria-label={`${d.getUTCDate()} de ${monthFmt.format(d).split(' de ')[0]}${isToday ? ', hoje' : ''}`}
              className={cx('mx-auto grid size-9 place-items-center rounded-full text-sm tabular-nums transition-colors', !inMonth && 'text-muted/45', inMonth && !isToday && !isSel && 'hover:bg-soft', isToday && 'font-bold', isSel && !isToday && 'ring-2 ring-inset ring-edge')}
              style={isToday ? { color: 'var(--tp-grad-ink)', background: 'var(--tp-grad)' } : undefined}
            >
              {d.getUTCDate()}
            </button>
          )
        })}
      </div>
      <div className="mt-4 border-t border-line pt-3">
        <p className="text-sm font-semibold">{sel === today ? 'Hoje' : 'Dia'}, {longDay.format(selDate)}</p>
        <p className="mt-1 text-sm leading-snug text-muted">Nenhum compromisso aqui. A agenda de reservas e reuniões, ligada ao Google Agenda ou ao Outlook, ainda não existe no Tappup.</p>
      </div>
    </Panel>
  )
}

// ───────── Clube de Fidelidade ─────────
const PASTEL = [['#c9d6f7', '#1d2a5c'], ['#f6d9c6', '#5c2f12'], ['#cdeedd', '#0f4a31'], ['#ecd3f3', '#4a1a5c'], ['#f7e8b8', '#5a4308'], ['#cfe6f3', '#0e3f57']] as const
const hash = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7)
export const initialOf = (name: string) => (name.trim().match(/\p{L}/u)?.[0] ?? '?').toUpperCase()
/** "Lucas Ferreira" → "Lucas F." */
export function shortName(name: string) {
  const [first = '', ...rest] = name.trim().split(/\s+/)
  const last = rest.at(-1)
  return last ? `${first} ${last.charAt(0).toUpperCase()}.` : first
}
export function Avatar({ name, className, style }: { name: string; className?: string; style?: React.CSSProperties }) {
  const [bg, fg] = PASTEL[hash(name) % PASTEL.length]!
  return <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-full font-semibold', className ?? 'size-9 text-sm')} style={{ background: bg, color: fg, ...style }}>{initialOf(name)}</span>
}

/** Cartão claro nos dois temas (como na imagem): números do Clube e quem entrou por último. */
export function ClubCard({ total, newInMonth, recent, ready }: { total: number; newInMonth: number; recent: LoyaltyCustomerRow[]; ready: boolean }) {
  return (
    <section aria-label="Clube de Fidelidade" className="relative flex min-w-0 flex-col overflow-hidden rounded-[24px] p-5 text-[#12131a] shadow-[var(--adm-shadow)] sm:p-6" style={{ background: 'linear-gradient(120deg, #e9eefb 0%, #d3ddf5 48%, #e6ebf9 100%)' }}>
      <svg aria-hidden className="pointer-events-none absolute -bottom-6 right-0 h-3/4 w-3/4 opacity-60" viewBox="0 0 400 200" preserveAspectRatio="none"><path d="M0,140 C70,90 120,170 200,120 S340,60 400,100 L400,200 L0,200 Z" fill="#b8c6ee" opacity=".55" /><path d="M0,170 C90,130 150,190 240,150 S350,110 400,140 L400,200 L0,200 Z" fill="#9fb2e6" opacity=".45" /></svg>
      <div className="relative flex flex-1 flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h2 className="text-xl font-bold">Clube de Fidelidade</h2>
          {ready ? (
            <>
              <p className="mt-3 flex flex-wrap items-center gap-3">
                <span className="text-[44px] font-bold leading-none tabular-nums tracking-tight sm:text-5xl">{total.toLocaleString('pt-BR')}</span>
                {newInMonth > 0 && <span className="rounded-full bg-[#bdeccd] px-3 py-1 text-sm font-bold text-[#0f4a31]">+{newInMonth.toLocaleString('pt-BR')} em 30 dias</span>}
              </p>
              <p className="mt-2 text-base">{total === 1 ? 'pessoa já faz parte' : 'pessoas já fazem parte'}</p>
            </>
          ) : <p className="mt-3 max-w-[16rem] text-base leading-snug">Os cartões de fidelidade aparecem aqui assim que o primeiro cliente criar o dele.</p>}
        </div>
        {recent.length > 0 && (
          <div className="flex -space-x-3 pr-1" aria-hidden>
            {recent.slice(0, 6).map((c) => <Avatar key={c.id} name={c.name} className="size-12 border-[3px] border-[#e4eaf8] text-base sm:size-14" />)}
          </div>
        )}
      </div>
      <div className="relative mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[#12131a]/15 pt-4 text-sm">
        {recent.length > 0 ? (
          <>
            <span className="font-medium">Últimos a entrar:</span>
            <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-2">
              {recent.slice(0, 5).map((c) => <li key={c.id} className="flex items-center gap-1.5"><Avatar name={c.name} className="size-7 text-xs" /><span className="font-medium">{shortName(c.name)}</span></li>)}
            </ul>
          </>
        ) : <span>Ainda ninguém entrou no clube.</span>}
        <Link to="/admin/clientes" className="ml-auto inline-flex min-h-11 items-center gap-1 rounded-full bg-[#12131a] px-4 font-semibold text-white hover:opacity-85">Abrir Clube <ChevronRight className="size-4" aria-hidden /></Link>
      </div>
    </section>
  )
}

// ───────── Produtos mais pedidos (rosca) ─────────
const SLICE_OPACITY = [1, 0.74, 0.54, 0.38, 0.26]
type Prod = { name: string; quantity: number }

export function TopProductsCard({ products }: { products: Prod[] }) {
  const total = products.reduce((s, p) => s + p.quantity, 0)
  const head = products.slice(0, 4)
  const rest = products.slice(4).reduce((s, p) => s + p.quantity, 0)
  const slices = [...head, ...(rest > 0 ? [{ name: 'Outros', quantity: rest }] : [])]
  const R = 46, C = 2 * Math.PI * R
  let acc = 0
  return (
    <Panel label="Produtos mais pedidos hoje" title="Mais pedidos hoje" className="h-full" action={<SeeAll to="/admin/relatorios">Relatórios</SeeAll>}>
      {total === 0 ? (
        <div className="grid flex-1 place-items-center py-8 text-center"><p className="max-w-[16rem] text-[15px] text-muted">Nenhum pedido hoje ainda. Os mais pedidos aparecem aqui.</p></div>
      ) : (
        <div className="flex flex-1 flex-wrap items-center gap-x-6 gap-y-4">
          <svg viewBox="0 0 120 120" className="size-36 shrink-0 -rotate-90 sm:size-40" role="img" aria-label={`Participação dos produtos nos pedidos de hoje: ${slices.map((s) => `${s.name} ${Math.round((s.quantity / total) * 100)}%`).join(', ')}`}>
            {slices.map((s, i) => {
              const len = (s.quantity / total) * C
              const dash = Math.max(0, len - (slices.length > 1 ? 2.5 : 0))
              const el = <circle key={s.name} cx="60" cy="60" r={R} fill="none" stroke="var(--color-accent)" strokeOpacity={SLICE_OPACITY[i]} strokeWidth="18" strokeDasharray={`${dash} ${C - dash}`} strokeDashoffset={-acc} />
              acc += len
              return el
            })}
          </svg>
          <ul className="min-w-[11rem] flex-1 space-y-2.5 text-sm">
            {slices.map((s, i) => (
              <li key={s.name} className="flex items-center gap-2.5">
                <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: 'var(--color-accent)', opacity: SLICE_OPACITY[i] }} />
                <span className="min-w-0 flex-1 truncate">{s.name}</span>
                <span className="shrink-0 tabular-nums text-muted">{s.quantity} · <b className="font-semibold text-ink">{Math.round((s.quantity / total) * 1000) / 10}%</b></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}

// ───────── Avaliações da casa ─────────
export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cx('inline-flex gap-0.5', className)} aria-hidden>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={cx('size-[18px]', value >= n - 0.25 ? 'fill-current text-warn' : value >= n - 0.75 ? 'fill-current text-warn/50' : 'text-edge')} strokeWidth={1.6} />)}
    </span>
  )
}

export function ReviewsCard({ data }: { data: ReviewsData }) {
  const { count, average, distribution } = data.summary
  const max = Math.max(1, ...[1, 2, 3, 4, 5].map((n) => distribution[String(n)] ?? 0))
  return (
    <Panel label="Avaliações da casa" title={<span className="flex items-center gap-2.5"><Star className="size-5 fill-current text-warn" strokeWidth={1.6} aria-hidden />Avaliações da casa</span>} className="h-full" action={<SeeAll to="/admin/avaliacoes">Ver detalhes</SeeAll>}>
      {count === 0 ? (
        <div className="grid flex-1 place-items-center py-6 text-center"><p className="max-w-[18rem] text-[15px] text-muted">Ainda não há avaliações. Elas aparecem aqui quando o cliente avaliar a visita pelo celular.</p></div>
      ) : (
        <div className="flex flex-1 flex-wrap items-center justify-between gap-x-8 gap-y-4">
          <div>
            <p className="flex flex-wrap items-center gap-3"><span className="text-[44px] font-bold leading-none tabular-nums">{average !== null ? average.toFixed(1).replace('.', ',') : '—'}</span>{average !== null && <Stars value={average} />}</p>
            <p className="mt-2 text-sm text-muted">{plural(count, 'avaliação', 'avaliações')}{data.summary.withComment > 0 ? ` · ${plural(data.summary.withComment, 'com comentário', 'com comentário')}` : ''}</p>
          </div>
          <ul className="min-w-[10rem] flex-1 space-y-1.5" aria-label="Quantas avaliações de cada nota">
            {[5, 4, 3, 2, 1].map((n) => {
              const c = distribution[String(n)] ?? 0
              return (
                <li key={n} className="flex items-center gap-2 text-xs tabular-nums text-muted">
                  <span className="w-4 text-right">{n}</span><Star className="size-3 fill-current" aria-hidden />
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-edge" aria-hidden><span className="block h-full rounded-full bg-warn" style={{ width: `${(c / max) * 100}%` }} /></span>
                  <span className="w-8 text-right">{c}</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </Panel>
  )
}

// ───────── Reposição de estoque ─────────
export type RestockRow = { item: StockItem; label: 'Crítico' | 'Baixo' | 'Acaba logo' }
export function restockRows(items: StockItem[]): RestockRow[] {
  const rank = (s: StockItem) => (s.status === 'NEGATIVE' ? 0 : s.status === 'OUT' ? 1 : s.status === 'LOW' ? 2 : 3)
  return items
    .filter((i) => i.active && (i.status !== 'OK' || i.forecast.level === 'NOW'))
    .sort((a, b) => rank(a) - rank(b) || (a.forecast.daysLeft ?? 99) - (b.forecast.daysLeft ?? 99))
    .map((item) => ({ item, label: item.status === 'NEGATIVE' || item.status === 'OUT' ? 'Crítico' : item.status === 'LOW' ? 'Baixo' : 'Acaba logo' }))
}

export function RestockCard({ rows }: { rows: RestockRow[] }) {
  return (
    <Panel
      label="Reposição de estoque" className="h-full"
      title={<span className="flex items-center gap-2.5"><Package className="size-5 text-muted" aria-hidden />Reposição de estoque</span>}
      action={<SeeAll to="/admin/estoque">Ver estoque</SeeAll>}
    >
      {rows.length === 0 ? (
        <div className="grid flex-1 place-items-center py-6 text-center"><div><CircleCheck className="mx-auto size-8 text-dot-ok" strokeWidth={1.8} aria-hidden /><p className="mt-2 text-[15px] font-semibold">Estoque em dia</p><p className="mt-0.5 text-sm text-muted">Nenhum insumo abaixo do mínimo.</p></div></div>
      ) : (
        <>
          <p className="-mt-2 mb-3 text-sm text-muted">Itens que precisam de atenção: {rows.length}</p>
          <ul className="space-y-3">
            {rows.slice(0, 3).map(({ item: i, label }) => {
              const ratio = i.minQty > 0 ? Math.max(0, Math.min(1, i.balance / i.minQty)) : i.balance > 0 ? 1 : 0
              return (
                <li key={i.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto_auto]">
                  <span className="truncate text-sm font-medium">{i.name}</span>
                  <span className="col-span-2 row-start-2 h-2 overflow-hidden rounded-full bg-edge sm:col-span-1 sm:row-start-auto" role="img" aria-label={`Saldo ${fmtQty(Math.max(0, i.balance), i.unit)} de um mínimo de ${fmtQty(i.minQty, i.unit)}`}>
                    <span className={cx('block h-full rounded-full', label === 'Crítico' ? 'bg-bad' : 'bg-warn')} style={{ width: `${Math.max(ratio * 100, ratio > 0 ? 4 : 0)}%` }} />
                  </span>
                  <span className="hidden whitespace-nowrap text-xs tabular-nums text-muted sm:block">{fmtQty(Math.max(0, i.balance), i.unit)} / {fmtQty(i.minQty, i.unit)}</span>
                  <span className={cx('row-start-1 justify-self-end rounded-full px-3 py-1 text-xs font-bold sm:row-start-auto', label === 'Crítico' ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn')}>{label}</span>
                </li>
              )
            })}
          </ul>
          {rows.length > 3 && <p className="mt-3 text-sm text-muted">e mais {plural(rows.length - 3, 'item', 'itens')} na lista do estoque</p>}
        </>
      )}
    </Panel>
  )
}
