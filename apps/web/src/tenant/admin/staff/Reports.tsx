import { Download, FileSpreadsheet } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, downloadFile, errMsg } from '../../../lib/api'
import { useLoad } from '../../../lib/hooks'
import { brl, dateOnly } from '../../../lib/format'
import { Button, Card, Empty, ErrorBox, Field, Input, PageHeader, Spinner, cx, useToast } from '../../../panel/ui'
import { METHOD_LABEL } from './parts'
import type { ReportSummary } from './types'

// ───────── Datas (sempre no dia do restaurante, nunca no do navegador) ─────────
const TZ = 'America/Sao_Paulo'
const todayLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
/** Soma dias a "AAAA-MM-DD" só com calendário (sem fuso). */
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const WEEKDAY = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
const weekday = (ymd: string) => WEEKDAY[new Date(`${ymd}T00:00:00Z`).getUTCDay()]!

type Preset = 'today' | '7d' | '30d' | 'month' | 'custom'
const PRESETS: { id: Preset; label: string }[] = [
  { id: 'today', label: 'Hoje' }, { id: '7d', label: '7 dias' }, { id: '30d', label: '30 dias' }, { id: 'month', label: 'Este mês' }, { id: 'custom', label: 'Escolher datas' },
]
function rangeOf(p: Exclude<Preset, 'custom'>): { from: string; to: string } {
  const t = todayLocal()
  if (p === 'today') return { from: t, to: t }
  if (p === '7d') return { from: addDays(t, -6), to: t }
  if (p === '30d') return { from: addDays(t, -29), to: t }
  return { from: `${t.slice(0, 8)}01`, to: t }
}

// ───────── Gráfico de colunas (uma série, uma cor; o destaque é a única coisa que "grita") ─────────
type Col = { key: string; label: string; value: number; tip: string; axis?: string }
/**
 * Colunas de HTML puro: base reta, topo com 4px de raio, até 24px de largura. `highlight` pinta UMA coluna na cor da marca e
 * deixa as outras num tom apagado (ênfase). O valor da coluna em foco aparece no cartão acima do gráfico (passar o mouse, tocar
 * ou usar o teclado). Quem não enxerga cor ou prefere números abre "Ver em tabela".
 */
function Columns({ cols, highlight, format, height = 150, ariaLabel }: { cols: Col[]; highlight?: string | null; format: (n: number) => string; height?: number; ariaLabel: string }) {
  const [active, setActive] = useState<string | null>(null)
  const max = Math.max(1, ...cols.map((c) => c.value))
  const shown = cols.find((c) => c.key === (active ?? highlight)) ?? null
  const step = cols.length > 16 ? Math.ceil(cols.length / 8) : 1
  return (
    <div>
      <p className="mb-2 min-h-5 text-sm" aria-live="polite">{shown ? <><span className="font-medium">{shown.tip}</span></> : <span className="text-muted">Toque ou passe o mouse numa coluna para ver o valor.</span>}</p>
      <div className="flex items-end gap-[2px] border-b border-line" style={{ height }} role="group" aria-label={ariaLabel} onMouseLeave={() => setActive(null)}>
        {cols.map((c) => {
          const on = c.key === (active ?? highlight)
          return (
            <button
              key={c.key} type="button" onMouseEnter={() => setActive(c.key)} onFocus={() => setActive(c.key)} onBlur={() => setActive(null)} onClick={() => setActive(c.key)}
              aria-label={c.tip}
              className="group flex h-full min-w-0 flex-1 items-end justify-center outline-none"
            >
              <span
                className={cx('block w-full max-w-6 rounded-t-[4px] transition-colors group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-brand', on ? 'bg-brand' : 'bg-brand/35 group-hover:bg-brand/60')}
                style={{ height: c.value > 0 ? `${Math.max(2, (c.value / max) * 100)}%` : 0 }}
              />
            </button>
          )
        })}
      </div>
      <div className="mt-1 flex gap-[2px] text-[11px] text-muted" aria-hidden>
        {cols.map((c, i) => <span key={c.key} className="min-w-0 flex-1 text-center">{i % step === 0 ? (c.axis ?? c.label) : ''}</span>)}
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-muted hover:text-ink">Ver em tabela</summary>
        <table className="mt-2 w-full text-left text-sm">
          <tbody>{cols.map((c) => <tr key={c.key} className="border-t border-line"><th scope="row" className="py-1 pr-3 font-normal text-muted">{c.label}</th><td className="py-1 text-right tabular-nums">{format(c.value)}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  )
}

// ───────── Barras ordenadas (formas de pagamento, mais pedidos) ─────────
function Ranked({ rows, ariaLabel }: { rows: { key: string; name: string; value: number; valueLabel: string; extra?: string }[]; ariaLabel: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <ul className="space-y-3" aria-label={ariaLabel}>
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 truncate">{r.name}</span><span className="shrink-0 tabular-nums font-medium">{r.valueLabel}</span></div>
          <div className="mt-1 h-2 rounded-full bg-soft"><div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} /></div>
          {r.extra && <p className="mt-0.5 text-xs text-muted">{r.extra}</p>}
        </li>
      ))}
    </ul>
  )
}

// ───────── Exportar em planilha (CSV) ─────────
const EXPORTS = [
  { kind: 'comandas', title: 'Comandas pagas', desc: 'Uma linha por comanda: mesa, consumo, taxa, total e quanto foi pago em cada forma.' },
  { kind: 'pagamentos', title: 'Pagamentos', desc: 'Cada pagamento aprovado, com o prêmio da fidelidade marcado como desconto.' },
  { kind: 'produtos', title: 'Produtos vendidos', desc: 'Tudo que foi pedido, do que mais ao que menos saiu (sem cancelados).' },
  { kind: 'dias', title: 'Faturamento por dia', desc: 'Um dia por linha, com as comandas pagas e o total.' },
  { kind: 'horarios', title: 'Pedidos por horário', desc: 'As 24 horas do dia, com a quantidade e o valor dos pedidos.' },
] as const

/** Botão "Exportar planilha": abre a lista de arquivos CSV do período escolhido (abrem direto no Excel e no Google Planilhas). */
function ExportMenu({ from, to, disabled }: { from: string; to: string; disabled: boolean }) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  async function run(kind: string, title: string) {
    setBusy(kind)
    try {
      const name = await downloadFile(`/tenant/admin/reports/export?kind=${kind}&from=${from}&to=${to}`, `relatorio-${kind}.csv`, 'GET')
      toast(`${title}: arquivo ${name} baixado.`)
      setOpen(false)
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div ref={box} className="relative">
      <Button onClick={() => setOpen((o) => !o)} disabled={disabled} aria-expanded={open} aria-haspopup="true"><Download className="size-4" aria-hidden /> Exportar planilha</Button>
      {open && (
        <div role="group" aria-label="Planilhas para baixar" className="absolute left-0 z-30 mt-2 w-[min(23rem,calc(100vw-2rem))] sm:left-auto sm:right-0 rounded-2xl border border-line bg-card p-2 shadow-xl">
          <p className="px-3 pb-1 pt-2 text-xs text-muted">Período: {from === to ? dateOnly(from) : `${dateOnly(from)} a ${dateOnly(to)}`}. Abre no Excel e no Google Planilhas.</p>
          <ul>
            {EXPORTS.map((x) => (
              <li key={x.kind}>
                <button
                  type="button" onClick={() => void run(x.kind, x.title)} disabled={busy !== null}
                  className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-soft disabled:cursor-wait disabled:opacity-60"
                >
                  <FileSpreadsheet className={cx('mt-0.5 size-5 shrink-0 text-brand', busy === x.kind && 'animate-pulse')} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{x.title}{busy === x.kind ? ' · gerando…' : ''}</span>
                    <span className="block text-xs text-muted">{x.desc}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
const Tile = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <Card className="!p-4">
    <p className="text-sm text-muted">{label}</p>
    <p className="mt-1 text-2xl font-semibold leading-tight">{value}</p>
    {note && <p className="mt-1 text-xs text-muted">{note}</p>}
  </Card>
)
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`

/** Relatórios do dono: quanto entrou, ticket médio, formas de pagamento, o que mais sai e a que horas a casa enche. */
export default function Reports() {
  const [preset, setPreset] = useState<Preset>('7d')
  const [custom, setCustom] = useState(() => ({ from: addDays(todayLocal(), -6), to: todayLocal() }))
  const range = preset === 'custom' ? custom : rangeOf(preset)
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(range.from) && /^\d{4}-\d{2}-\d{2}$/.test(range.to) && range.from <= range.to
  const { data, error, loading, reload } = useLoad(
    () => (valid ? api<ReportSummary>(`/tenant/admin/reports/summary?from=${range.from}&to=${range.to}`) : Promise.reject(new Error('Confira as datas: a final não pode ser antes da inicial.'))),
    [range.from, range.to, valid],
  )

  const view = useMemo(() => {
    if (!data) return null
    const active = data.byHour.filter((h) => h.orders > 0)
    const first = active[0]?.hour ?? 0
    const last = active[active.length - 1]?.hour ?? 0
    const hours = active.length ? data.byHour.filter((h) => h.hour >= first && h.hour <= last) : []
    const peak = active.reduce<(typeof active)[number] | null>((p, h) => (!p || h.orders > p.orders ? h : p), null)
    const bestDay = data.byDay.reduce<(typeof data.byDay)[number] | null>((p, d) => (d.totalCents > (p?.totalCents ?? 0) ? d : p), null)
    return { hours, peak, bestDay }
  }, [data])

  const r = data?.revenue
  return (
    <>
      <PageHeader title="Relatórios" subtitle="Números das comandas pagas e dos pedidos. Os dias seguem o horário de Brasília." actions={<ExportMenu from={range.from} to={range.to} disabled={!valid} />} />

      <div className="mb-5 flex flex-wrap items-center gap-2" role="group" aria-label="Período">
        {PRESETS.map((p) => (
          <button key={p.id} type="button" onClick={() => setPreset(p.id)} aria-pressed={preset === p.id}
            className={cx('rounded-full border px-3.5 py-1.5 text-sm font-medium transition', preset === p.id ? 'border-brand bg-brand text-white' : 'border-line bg-card text-muted hover:bg-soft')}>
            {p.label}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <Card className="mb-5 grid max-w-md grid-cols-2 gap-3">
          <Field label="De">{(id) => <Input id={id} type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />}</Field>
          <Field label="Até" hint="No máximo 93 dias.">{(id) => <Input id={id} type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />}</Field>
        </Card>
      )}

      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : !data || !r || !view ? null : (
        <div className="space-y-5">
          <p className="text-sm text-muted">{data.period.from === data.period.to ? `Dia ${dateOnly(data.period.from)}` : `De ${dateOnly(data.period.from)} a ${dateOnly(data.period.to)} (${plural(data.period.days, 'dia', 'dias')})`}</p>

          {r.paidTabs === 0 && data.byHour.every((h) => h.orders === 0) ? (
            <Empty><p>Nada neste período. Os números aparecem quando há comandas pagas ou pedidos.</p></Empty>
          ) : (
            <>
              <Card>
                <p className="text-sm text-muted">Faturamento</p>
                <p className="mt-1 text-5xl font-semibold leading-none tracking-tight">{brl(r.totalCents)}</p>
                <p className="mt-3 text-sm text-muted">
                  {plural(r.paidTabs, 'comanda paga', 'comandas pagas')} · {brl(r.subtotalCents)} em consumo + {brl(r.serviceFeeCents)} de taxa de serviço
                </p>
              </Card>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Tile label="Ticket médio por comanda" value={r.avgPerTabCents == null ? '—' : brl(r.avgPerTabCents)} />
                <Tile label="Ticket médio por pessoa" value={r.avgPerPersonCents == null ? '—' : brl(r.avgPerPersonCents)}
                  note={r.people > 0 ? `${plural(r.people, 'pessoa', 'pessoas')}${r.tabsWithoutPartySize ? ` · ${plural(r.tabsWithoutPartySize, 'comanda sem nº de pessoas ficou', 'comandas sem nº de pessoas ficaram')} de fora` : ''}` : 'Ninguém informou quantas pessoas na mesa'} />
                <Tile label="Pedidos cancelados" value={String(data.canceled.orders)} note={data.canceled.orders ? `${brl(data.canceled.ordersCents)} em pedidos${data.canceled.tabs ? ` · ${plural(data.canceled.tabs, 'comanda cancelada', 'comandas canceladas')}` : ''}` : data.canceled.tabs ? plural(data.canceled.tabs, 'comanda cancelada', 'comandas canceladas') : undefined} />
                <Tile label="Avaliação média" value={data.reviews.average == null ? '—' : data.reviews.average.toLocaleString('pt-BR', { minimumFractionDigits: 1 })} note={data.reviews.count ? plural(data.reviews.count, 'avaliação', 'avaliações') : 'Sem avaliações no período'} />
              </div>

              {data.period.days > 1 && (
                <Card>
                  <h2 className="font-display text-lg font-semibold">Faturamento por dia</h2>
                  <p className="mb-3 text-sm text-muted">{view.bestDay && view.bestDay.totalCents > 0 ? `Melhor dia: ${weekday(view.bestDay.date)}, ${dateOnly(view.bestDay.date)}, com ${brl(view.bestDay.totalCents)}.` : 'Sem comandas pagas no período.'}</p>
                  <Columns
                    ariaLabel="Faturamento por dia" format={brl} highlight={view.bestDay && view.bestDay.totalCents > 0 ? view.bestDay.date : null}
                    cols={data.byDay.map((d) => ({ key: d.date, label: `${weekday(d.date)} ${dateOnly(d.date).slice(0, 5)}`, axis: d.date.slice(8), value: d.totalCents, tip: `${weekday(d.date)}, ${dateOnly(d.date)}: ${brl(d.totalCents)} em ${plural(d.tabs, 'comanda', 'comandas')}` }))}
                  />
                </Card>
              )}

              <Card>
                <h2 className="font-display text-lg font-semibold">Horários de pico</h2>
                <p className="mb-3 text-sm text-muted">{view.peak ? `A casa enche às ${view.peak.hour}h: ${plural(view.peak.orders, 'pedido', 'pedidos')} nesse horário no período.` : 'Sem pedidos no período.'}</p>
                {view.hours.length > 0 && (
                  <Columns
                    ariaLabel="Pedidos por hora do dia" format={(n) => plural(n, 'pedido', 'pedidos')} highlight={view.peak ? String(view.peak.hour) : null} height={130}
                    cols={view.hours.map((h) => ({ key: String(h.hour), label: `${h.hour}h`, axis: `${h.hour}`, value: h.orders, tip: `${h.hour}h às ${h.hour + 1}h: ${plural(h.orders, 'pedido', 'pedidos')}, ${brl(h.cents)}` }))}
                  />
                )}
              </Card>

              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <h2 className="font-display text-lg font-semibold">Formas de pagamento</h2>
                  <p className="mb-3 text-sm text-muted">Pagamentos aprovados no período: {brl(data.receivedCents)}.{data.rewards.count > 0 && <> Fora disso, {plural(data.rewards.count, 'prêmio da fidelidade', 'prêmios da fidelidade')} ({brl(data.rewards.cents)} de desconto): não é dinheiro recebido, mas a conta continua no faturamento.</>}</p>
                  {data.byMethod.length === 0 ? <p className="text-sm text-muted">Nenhum pagamento no período.</p> : (
                    <Ranked ariaLabel="Valor recebido por forma de pagamento" rows={data.byMethod.map((m) => ({
                      key: m.method, name: METHOD_LABEL[m.method], value: m.cents, valueLabel: brl(m.cents),
                      extra: `${plural(m.payments, 'pagamento', 'pagamentos')} · ${data.receivedCents ? Math.round((m.cents / data.receivedCents) * 100) : 0}% do total`,
                    }))} />
                  )}
                </Card>
                <Card>
                  <h2 className="font-display text-lg font-semibold">Mais pedidos</h2>
                  <p className="mb-3 text-sm text-muted">Por quantidade, sem os pedidos cancelados.</p>
                  {data.topProducts.length === 0 ? <p className="text-sm text-muted">Nenhum pedido no período.</p> : (
                    <Ranked ariaLabel="Itens mais pedidos" rows={data.topProducts.slice(0, 10).map((p, i) => ({ key: `${p.productId ?? p.name}-${i}`, name: p.name, value: p.quantity, valueLabel: `${p.quantity.toLocaleString('pt-BR')}×`, extra: brl(p.cents) }))} />
                  )}
                </Card>
              </div>
            </>
          )}
        </div>
      )}
    </>
  )
}
