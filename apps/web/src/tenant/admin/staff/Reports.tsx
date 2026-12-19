import { ChevronDown, Download, FileSpreadsheet, Info, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, downloadFile, errMsg } from '../../../lib/api'
import { useResyncLoad } from './live'
import { brl, dateOnly } from '../../../lib/format'
import { Button, Card, Empty, ErrorBox, Field, Input, PageHeader, Spinner, cx, useToast } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { METHOD_LABEL } from './parts'
import type { ReportExtras, ReportSummary } from './types'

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
function Columns({ cols, highlight, format, height = 150, ariaLabel, scaleMax }: { cols: Col[]; highlight?: string | null; format: (n: number) => string; height?: number; ariaLabel: string; scaleMax?: number }) {
  const [active, setActive] = useState<string | null>(null)
  const max = scaleMax ?? Math.max(1, ...cols.map((c) => c.value))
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
      <Button onClick={() => setOpen((o) => !o)} disabled={disabled} aria-expanded={open} aria-haspopup="true"><FileSpreadsheet className="size-4" aria-hidden /> Planilhas detalhadas (CSV) <ChevronDown className="size-4" aria-hidden /></Button>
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

// ───────── Catálogo: seções e indicadores (as chaves são as mesmas da planilha .xlsx na API) ─────────
type ItemKey =
  | 'faturamento' | 'ticketPessoa' | 'cancelados' | 'fatDia' | 'horarios' | 'pagamentos'
  | 'fidelizados' | 'maisPedidos' | 'totalVendido' | 'reposicoes' | 'mesasFechadas' | 'clientesMesa'
  | 'mediaAval' | 'distribuicao' | 'evolucao'
type SectionId = 'financeiro' | 'clientes' | 'produtos' | 'operacao' | 'avaliacoes'
const SECTIONS: { id: SectionId; title: string; short: string; items: { key: ItemKey; label: string }[] }[] = [
  { id: 'financeiro', title: 'Financeiro', short: 'Financeiro', items: [
    { key: 'faturamento', label: 'Faturamento' }, { key: 'ticketPessoa', label: 'Ticket médio por pessoa' }, { key: 'cancelados', label: 'Pedidos cancelados' },
    { key: 'fatDia', label: 'Faturamento por dia' }, { key: 'horarios', label: 'Horários de pico' }, { key: 'pagamentos', label: 'Formas de pagamento' },
  ] },
  { id: 'clientes', title: 'Clientes e experiência digital', short: 'Clientes', items: [{ key: 'fidelizados', label: 'Clientes fidelizados' }] },
  { id: 'produtos', title: 'Produtos e estoque', short: 'Produtos e estoque', items: [
    { key: 'maisPedidos', label: 'Produtos mais pedidos' }, { key: 'totalVendido', label: 'Total de itens pedidos' }, { key: 'reposicoes', label: 'Reposições de estoque' },
  ] },
  { id: 'operacao', title: 'Operação', short: 'Operação', items: [{ key: 'mesasFechadas', label: 'Mesas fechadas' }, { key: 'clientesMesa', label: 'Pessoas por mesa' }] },
  { id: 'avaliacoes', title: 'Avaliações', short: 'Avaliações', items: [{ key: 'mediaAval', label: 'Média das avaliações' }, { key: 'distribuicao', label: 'Distribuição das notas' }, { key: 'evolucao', label: 'Evolução da satisfação' }] },
]
const ALL_KEYS = SECTIONS.flatMap((s) => s.items.map((i) => i.key))

/** O que o sistema ainda não registra: aparece aqui, com o motivo, em vez de um número inventado. */
const MISSING: { title: string; items: { label: string; why: string }[] }[] = [
  { title: 'Clientes e experiência digital', items: [
    { label: 'Total de clientes alcançados', why: 'O sistema não conta visitas ao cardápio.' },
    { label: 'Tempo de tela por pedido', why: 'Ainda não medimos o tempo dentro do aplicativo do cliente.' },
    { label: 'Pedidos por conta própria × com o garçom', why: 'O pedido não guarda quem o fez.' },
    { label: 'Cliques em cada banner', why: 'Ainda não registramos os cliques nos banners.' },
  ] },
  { title: 'Produtos e estoque', items: [
    { label: 'Dias e horários de maior demanda de cada produto', why: 'Ainda não calculado por produto.' },
    { label: 'Devoluções e produtos registrados incorretamente', why: 'O sistema não tem devolução nem marcação de produto errado.' },
  ] },
  { title: 'Operação', items: [{ label: 'Pedidos de delivery, recebidos e cancelados', why: 'A casa ainda não vende por delivery pelo Tappup.' }] },
  { title: 'Equipe', items: [{ label: 'Horas por funcionário, relatório individual e desempenho', why: 'Depende do ponto pela maquininha, que ainda não existe.' }] },
  { title: 'Inteligência artificial', items: [{ label: 'Uso e limite de créditos', why: 'Ainda não há medição de créditos de IA.' }] },
  { title: 'Filiais', items: [{ label: 'Visão geral e comparação entre filiais', why: 'Cada casa é uma empresa separada; ainda não há filiais ligadas.' }] },
]

const SEL_KEY = 'tappup:rel-selecao'
function useSelection(): [Set<ItemKey>, (keys: ItemKey[], on: boolean) => void] {
  const [sel, setSel] = useState<Set<ItemKey>>(() => {
    try {
      const raw = localStorage.getItem(SEL_KEY)
      if (raw) { const arr = (JSON.parse(raw) as string[]).filter((k): k is ItemKey => (ALL_KEYS as string[]).includes(k)); return new Set(arr) }
    } catch { /* sem armazenamento: começa com tudo marcado */ }
    return new Set(ALL_KEYS)
  })
  const set = (keys: ItemKey[], on: boolean) => setSel((prev) => {
    const next = new Set(prev)
    for (const k of keys) { if (on) next.add(k); else next.delete(k) }
    try { localStorage.setItem(SEL_KEY, JSON.stringify([...next])) } catch { /* só não fica lembrado */ }
    return next
  })
  return [sel, set]
}

const Tile = ({ label, value, note, className }: { label: string; value: string; note?: string; className?: string }) => (
  <div className={cx('ui-card rounded-2xl px-5 py-4', className)}>
    <p className="text-sm text-muted">{label}</p>
    <p className="mt-1 text-2xl font-semibold leading-tight tabular-nums">{value}</p>
    {note && <p className="mt-1 text-xs text-muted">{note}</p>}
  </div>
)
const Panel = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <div className="ui-card rounded-2xl p-5">
    <h3 className="font-display text-lg font-semibold">{title}</h3>
    {hint && <p className="mb-3 text-sm text-muted">{hint}</p>}
    {children}
  </div>
)
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`

/** Cartão de uma seção: cabeçalho com a caixa que marca tudo, os indicadores marcados e, abaixo, os que foram desmarcados (para trazer de volta). */
function SectionCard({ sec, sel, setSel, children }: { sec: (typeof SECTIONS)[number]; sel: Set<ItemKey>; setSel: (keys: ItemKey[], on: boolean) => void; children: React.ReactNode }) {
  const keys = sec.items.map((i) => i.key)
  const on = keys.filter((k) => sel.has(k))
  const off = sec.items.filter((i) => !sel.has(i.key))
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = on.length > 0 && on.length < keys.length }, [on.length, keys.length])
  return (
    <section id={`sec-${sec.id}`} aria-labelledby={`h-${sec.id}`} className="ui-card scroll-mt-4 rounded-3xl p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex cursor-pointer items-center gap-3">
          <input ref={ref} type="checkbox" checked={on.length === keys.length} onChange={(e) => setSel(keys, e.target.checked)} className="size-5 accent-[var(--color-brand)]" />
          <h2 id={`h-${sec.id}`} className="font-display text-xl font-semibold">{sec.title}</h2>
        </label>
        <span className="text-sm text-muted">{on.length} de {keys.length} indicadores marcados</span>
      </div>
      {on.length === 0 ? <p className="rounded-xl bg-soft px-4 py-3 text-sm text-muted">Nenhum indicador marcado nesta seção. Ela fica de fora da tela e da planilha.</p> : <div className="space-y-4">{children}</div>}
      {off.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3" role="group" aria-label={`Indicadores desmarcados em ${sec.title}`}>
          <span className="text-sm text-muted">Fora da tela e da planilha:</span>
          {off.map((i) => (
            <button key={i.key} type="button" onClick={() => setSel([i.key], true)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-edge bg-soft px-3 text-sm font-medium text-muted transition hover:text-ink">
              <Plus className="size-3.5" aria-hidden /> {i.label}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

/** Relatórios do dono: escolhe as seções e os indicadores, o período, e baixa em .xlsx só o que está marcado. */
export default function Reports() {
  const toast = useToast()
  const { isOwner } = useCompanyAuth()
  const [preset, setPreset] = useState<Preset>('7d')
  const [custom, setCustom] = useState(() => ({ from: addDays(todayLocal(), -6), to: todayLocal() }))
  const [sel, setSel] = useSelection()
  const [exporting, setExporting] = useState(false)
  const range = preset === 'custom' ? custom : rangeOf(preset)
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(range.from) && /^\d{4}-\d{2}-\d{2}$/.test(range.to) && range.from <= range.to
  const { data, error, loading, reload } = useResyncLoad(
    () => (valid ? api<ReportSummary>(`/tenant/admin/reports/summary?from=${range.from}&to=${range.to}`) : Promise.reject(new Error('Confira as datas: a final não pode ser antes da inicial.'))),
    [range.from, range.to, valid],
  )
  const extras = useResyncLoad(
    () => (valid ? api<ReportExtras>(`/tenant/admin/reports/extras?from=${range.from}&to=${range.to}`) : Promise.reject(new Error('datas'))),
    [range.from, range.to, valid],
  ).data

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

  // Reposições só existem para quem tem o recurso de estoque: sem ele, o indicador não entra na contagem nem na planilha.
  const stockOn = extras ? extras.restocks !== null : true
  const exportKeys = ALL_KEYS.filter((k) => sel.has(k) && (k !== 'reposicoes' || stockOn))

  async function exportXlsx() {
    setExporting(true)
    try {
      const name = await downloadFile(`/tenant/admin/reports/export-xlsx?items=${exportKeys.join(',')}&from=${range.from}&to=${range.to}`, 'relatorio.xlsx', 'GET')
      toast(`Planilha ${name} baixada.`)
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setExporting(false)
    }
  }

  const r = data?.revenue
  const noData = !!data && !!r && r.paidTabs === 0 && data.byHour.every((h) => h.orders === 0)
  const has = (k: ItemKey) => sel.has(k)
  const multiDay = (data?.period.days ?? 0) > 1

  return (
    <>
      <PageHeader
        title="Relatórios"
        subtitle="Escolha o que ver, o período, e baixe em planilha só o que estiver marcado. Os dias seguem o horário de Brasília."
        actions={isOwner ? (
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu from={range.from} to={range.to} disabled={!valid} />
            <Button variant="primary" onClick={() => void exportXlsx()} loading={exporting} disabled={!valid || exportKeys.length === 0}><Download className="size-4" aria-hidden /> Exportar planilha (.xlsx)</Button>
          </div>
        ) : <ExportMenu from={range.from} to={range.to} disabled={!valid} />}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Período">
        {PRESETS.map((p) => (
          <button key={p.id} type="button" onClick={() => setPreset(p.id)} aria-pressed={preset === p.id}
            style={preset === p.id ? { background: 'var(--tp-grad)', color: 'var(--tp-grad-ink)' } : undefined}
            className={cx('rounded-full border px-3.5 py-1.5 text-sm font-medium transition', preset === p.id ? 'border-transparent' : 'border-line bg-card text-muted hover:bg-soft')}>
            {p.label}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <Card className="mb-4 grid max-w-md grid-cols-2 gap-3">
          <Field label="De">{(id) => <Input id={id} type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />}</Field>
          <Field label="Até" hint="No máximo 93 dias.">{(id) => <Input id={id} type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />}</Field>
        </Card>
      )}

      <div className="mb-5 flex flex-wrap items-center gap-2" role="group" aria-label="Seções do relatório">
        <span className="mr-1 text-sm text-muted">Seções:</span>
        {SECTIONS.map((sec) => {
          const keys = sec.items.map((i) => i.key)
          const n = keys.filter((k) => sel.has(k)).length
          return (
            <label key={sec.id} className={cx('inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border px-3.5 text-sm font-medium transition', n > 0 ? 'border-brand/50 bg-brand/10 text-ink' : 'border-edge bg-card text-muted hover:text-ink')}>
              <input type="checkbox" checked={n > 0} onChange={(e) => setSel(keys, e.target.checked)} className="size-4 accent-[var(--color-brand)]" />
              {sec.short}
            </label>
          )
        })}
        <span className="ml-auto text-sm text-muted">{exportKeys.length} {exportKeys.length === 1 ? 'indicador marcado' : 'indicadores marcados'}</span>
      </div>

      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : !data || !r || !view ? null : (
        <div className="space-y-5">
          <p className="text-sm text-muted">{data.period.from === data.period.to ? `Dia ${dateOnly(data.period.from)}` : `De ${dateOnly(data.period.from)} a ${dateOnly(data.period.to)} (${plural(data.period.days, 'dia', 'dias')})`}</p>

          {noData && <Empty><p>Nada neste período. Os números aparecem quando há comandas pagas ou pedidos.</p></Empty>}

          {SECTIONS.map((sec) => (
            <SectionCard key={sec.id} sec={sec} sel={sel} setSel={setSel}>
              {sec.id === 'financeiro' && (
                <>
                  {has('faturamento') && (
                    <div className="rounded-2xl border border-line bg-soft/40 px-5 py-4">
                      <p className="text-sm text-muted">Faturamento</p>
                      <p className="mt-1 text-4xl font-semibold leading-none tracking-tight tabular-nums sm:text-5xl">{brl(r.totalCents)}</p>
                      <p className="mt-3 text-sm text-muted">{plural(r.paidTabs, 'comanda paga', 'comandas pagas')} · {brl(r.subtotalCents)} em consumo + {brl(r.serviceFeeCents)} de taxa de serviço</p>
                    </div>
                  )}
                  {(has('faturamento') || has('ticketPessoa') || has('cancelados')) && (
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                      {has('faturamento') && <Tile label="Ticket médio por comanda" value={r.avgPerTabCents == null ? '—' : brl(r.avgPerTabCents)} />}
                      {has('ticketPessoa') && <Tile label="Ticket médio por pessoa" value={r.avgPerPersonCents == null ? '—' : brl(r.avgPerPersonCents)}
                        note={r.people > 0 ? `${plural(r.people, 'pessoa', 'pessoas')}${r.tabsWithoutPartySize ? ` · ${plural(r.tabsWithoutPartySize, 'comanda sem nº de pessoas ficou', 'comandas sem nº de pessoas ficaram')} de fora` : ''}` : 'Ninguém informou quantas pessoas na mesa'} />}
                      {has('cancelados') && <Tile label="Pedidos cancelados" value={String(data.canceled.orders)} note={data.canceled.orders ? `${brl(data.canceled.ordersCents)} em pedidos${data.canceled.tabs ? ` · ${plural(data.canceled.tabs, 'comanda cancelada', 'comandas canceladas')}` : ''}` : data.canceled.tabs ? plural(data.canceled.tabs, 'comanda cancelada', 'comandas canceladas') : undefined} />}
                    </div>
                  )}
                  {has('fatDia') && multiDay && (
                    <Panel title="Faturamento por dia" hint={view.bestDay && view.bestDay.totalCents > 0 ? `Melhor dia: ${weekday(view.bestDay.date)}, ${dateOnly(view.bestDay.date)}, com ${brl(view.bestDay.totalCents)}.` : 'Sem comandas pagas no período.'}>
                      <Columns
                        ariaLabel="Faturamento por dia" format={brl} highlight={view.bestDay && view.bestDay.totalCents > 0 ? view.bestDay.date : null}
                        cols={data.byDay.map((d) => ({ key: d.date, label: `${weekday(d.date)} ${dateOnly(d.date).slice(0, 5)}`, axis: d.date.slice(8), value: d.totalCents, tip: `${weekday(d.date)}, ${dateOnly(d.date)}: ${brl(d.totalCents)} em ${plural(d.tabs, 'comanda', 'comandas')}` }))}
                      />
                    </Panel>
                  )}
                  {has('fatDia') && !multiDay && <p className="text-sm text-muted">Faturamento por dia aparece quando o período tem mais de um dia.</p>}
                  {has('horarios') && (
                    <Panel title="Horários de pico" hint={view.peak ? `A casa enche às ${view.peak.hour}h: ${plural(view.peak.orders, 'pedido', 'pedidos')} nesse horário no período.` : 'Sem pedidos no período.'}>
                      {view.hours.length > 0 && (
                        <Columns
                          ariaLabel="Pedidos por hora do dia" format={(n) => plural(n, 'pedido', 'pedidos')} highlight={view.peak ? String(view.peak.hour) : null} height={130}
                          cols={view.hours.map((h) => ({ key: String(h.hour), label: `${h.hour}h`, axis: `${h.hour}`, value: h.orders, tip: `${h.hour}h às ${h.hour + 1}h: ${plural(h.orders, 'pedido', 'pedidos')}, ${brl(h.cents)}` }))}
                        />
                      )}
                    </Panel>
                  )}
                  {has('pagamentos') && (
                    <Panel title="Formas de pagamento" hint={`Pagamentos aprovados no período: ${brl(data.receivedCents)}.${data.rewards.count > 0 ? ` Fora disso, ${plural(data.rewards.count, 'prêmio da fidelidade', 'prêmios da fidelidade')} (${brl(data.rewards.cents)} de desconto): não é dinheiro recebido, mas a conta continua no faturamento.` : ''}`}>
                      {data.byMethod.length === 0 ? <p className="text-sm text-muted">Nenhum pagamento no período.</p> : (
                        <Ranked ariaLabel="Valor recebido por forma de pagamento" rows={data.byMethod.map((m) => ({
                          key: m.method, name: METHOD_LABEL[m.method], value: m.cents, valueLabel: brl(m.cents),
                          extra: `${plural(m.payments, 'pagamento', 'pagamentos')} · ${data.receivedCents ? Math.round((m.cents / data.receivedCents) * 100) : 0}% do total`,
                        }))} />
                      )}
                    </Panel>
                  )}
                </>
              )}

              {sec.id === 'clientes' && has('fidelizados') && (
                extras ? (
                  <div className="grid grid-cols-2 gap-3">
                    <Tile label="Clientes fidelizados" value={extras.loyalty.total.toLocaleString('pt-BR')} note="Clientes do cartão de fidelidade" />
                    <Tile label="Novos no período" value={extras.loyalty.newInPeriod.toLocaleString('pt-BR')} />
                  </div>
                ) : <Spinner />
              )}

              {sec.id === 'produtos' && (
                <>
                  {(has('totalVendido') || has('reposicoes')) && (
                    <div className="grid grid-cols-2 gap-3">
                      {has('totalVendido') && <Tile label="Total de itens pedidos" value={extras ? extras.products.totalUnits.toLocaleString('pt-BR') : '…'} note={extras ? `${plural(extras.products.distinct, 'produto diferente', 'produtos diferentes')}, sem cancelados` : undefined} />}
                      {has('reposicoes') && (stockOn
                        ? <Tile label="Reposições de estoque" value={extras?.restocks ? extras.restocks.count.toLocaleString('pt-BR') : '…'} note="Entradas de estoque no período" />
                        : <Tile label="Reposições de estoque" value="—" note="O controle de estoque não está ligado nesta casa." />)}
                    </div>
                  )}
                  {has('maisPedidos') && (
                    <Panel title="Produtos mais pedidos" hint="Por quantidade, sem os pedidos cancelados.">
                      {data.topProducts.length === 0 ? <p className="text-sm text-muted">Nenhum pedido no período.</p> : (
                        <Ranked ariaLabel="Itens mais pedidos" rows={data.topProducts.slice(0, 10).map((p, i) => ({ key: `${p.productId ?? p.name}-${i}`, name: p.name, value: p.quantity, valueLabel: `${p.quantity.toLocaleString('pt-BR')}×`, extra: brl(p.cents) }))} />
                      )}
                    </Panel>
                  )}
                </>
              )}

              {sec.id === 'operacao' && (
                <div className="grid grid-cols-2 gap-3">
                  {has('mesasFechadas') && <Tile label="Mesas fechadas" value={r.paidTabs.toLocaleString('pt-BR')} note="Comandas pagas no período" />}
                  {has('clientesMesa') && <Tile label="Pessoas por mesa" value={r.tabsWithPartySize > 0 ? (r.people / r.tabsWithPartySize).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '—'} note={r.tabsWithPartySize > 0 ? `Média nas ${plural(r.tabsWithPartySize, 'comanda', 'comandas')} que informaram` : 'Ninguém informou quantas pessoas na mesa'} />}
                </div>
              )}

              {sec.id === 'avaliacoes' && (
                <>
                  {has('mediaAval') && <Tile label="Avaliação média" value={data.reviews.average == null ? '—' : data.reviews.average.toLocaleString('pt-BR', { minimumFractionDigits: 1 })} note={data.reviews.count ? plural(data.reviews.count, 'avaliação', 'avaliações') : 'Sem avaliações no período'} className="max-w-xs" />}
                  {has('distribuicao') && (
                    <Panel title="Distribuição das notas">
                      {extras && data.reviews.count > 0 ? (
                        <Ranked ariaLabel="Avaliações por nota" rows={[5, 4, 3, 2, 1].map((n) => ({ key: String(n), name: `${n} ${n === 1 ? 'estrela' : 'estrelas'}`, value: extras.reviews.distribution[String(n)] ?? 0, valueLabel: String(extras.reviews.distribution[String(n)] ?? 0), extra: `${Math.round(((extras.reviews.distribution[String(n)] ?? 0) / data.reviews.count) * 100)}% das avaliações` }))} />
                      ) : <p className="text-sm text-muted">Sem avaliações no período.</p>}
                    </Panel>
                  )}
                  {has('evolucao') && (
                    <Panel title="Evolução da satisfação" hint="Nota média de cada dia, só nos dias com avaliação.">
                      {multiDay && extras && data.reviews.count > 0 ? (
                        <Columns
                          ariaLabel="Nota média por dia" format={(n) => (n ? n.toLocaleString('pt-BR', { minimumFractionDigits: 1 }) : 'sem avaliações')} highlight={null} height={110} scaleMax={5}
                          cols={extras.reviews.byDay.map((d) => ({ key: d.date, label: `${weekday(d.date)} ${dateOnly(d.date).slice(0, 5)}`, axis: d.date.slice(8), value: d.average ?? 0, tip: d.average == null ? `${weekday(d.date)}, ${dateOnly(d.date)}: sem avaliações` : `${weekday(d.date)}, ${dateOnly(d.date)}: nota ${d.average.toLocaleString('pt-BR', { minimumFractionDigits: 1 })} em ${plural(d.count, 'avaliação', 'avaliações')}` }))}
                        />
                      ) : <p className="text-sm text-muted">{data.reviews.count === 0 ? 'Sem avaliações no período.' : 'A evolução aparece quando o período tem mais de um dia.'}</p>}
                    </Panel>
                  )}
                </>
              )}
            </SectionCard>
          ))}

          <details className="ui-card rounded-2xl p-4 sm:p-5">
            <summary className="flex cursor-pointer items-center gap-2 text-[15px] font-semibold"><Info className="size-4 text-muted" aria-hidden /> Ainda sem dados no sistema</summary>
            <p className="mt-2 text-sm text-muted">Estes indicadores existem no plano do Tappup, mas hoje o sistema não registra a informação. Eles não aparecem na tela nem na planilha para não mostrar número inventado.</p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {MISSING.map((g) => (
                <div key={g.title}>
                  <h3 className="text-sm font-semibold">{g.title}</h3>
                  <ul className="mt-1.5 space-y-1.5">{g.items.map((i) => <li key={i.label} className="text-sm"><span>{i.label}</span><span className="block text-xs text-muted">{i.why}</span></li>)}</ul>
                </div>
              ))}
            </div>
          </details>
        </div>
      )}
    </>
  )
}
