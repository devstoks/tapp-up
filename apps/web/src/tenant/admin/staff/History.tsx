/**
 * Histórico: as comandas que já FECHARAM (pagas e canceladas), mês a mês. A mesa que ainda está aberta vive no Salão.
 * Reconhece o cliente da fidelidade em cada comanda, filtra, busca e (o dono) baixa a planilha do que está na tela.
 */
import { ChevronLeft, ChevronRight, Download, Gift, History as HistoryIcon, Search, Users } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, downloadFile, errMsg } from '../../../lib/api'
import { brl, dateTime } from '../../../lib/format'
import { Badge, Button, Empty, ErrorBox, PageHeader, Spinner, cx, useToast } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { useLiveLoad } from './live'
import { METHOD_LABEL } from './parts'
import { useTabFlow } from './TabFlow'
import type { PaymentMethod } from './types'

type Row = {
  id: string; status: 'PAID' | 'CANCELED'; tableNumber: string; partySize: number | null
  openedAt: string; closedAt: string; orders: number; subtotalCents: number; serviceFeeCents: number; totalCents: number
  methods: PaymentMethod[]; customers: string[]; cancelReason: string | null; isDemo: boolean
}
type HistoryData = {
  month: string; page: number; pages: number; truncated: boolean
  summary: { tabs: number; paid: number; canceled: number; revenueCents: number; withCustomer: number }
  tabs: Row[]
}

/** "2026-12" do mês de hoje, no horário de Brasília. */
const thisMonth = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
const shiftMonth = (m: string, by: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + by, 1))
  return d.toISOString().slice(0, 7)
}
const monthLabel = (m: string) => {
  const t = new Date(`${m}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return t.charAt(0).toUpperCase() + t.slice(1) // "Dezembro de 2026" (o CSS "capitalize" escreveria "De")
}

export default function History() {
  const toast = useToast()
  const { isOwner } = useCompanyAuth()
  const [month, setMonth] = useState<string>(thisMonth)
  const [status, setStatus] = useState<'all' | 'paid' | 'canceled'>('all')
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [loyalty, setLoyalty] = useState(false)
  const [page, setPage] = useState(1)
  const [exporting, setExporting] = useState(false)

  // Busca com pausa: espera a pessoa parar de digitar para consultar, e volta para a primeira página.
  useEffect(() => {
    const t = window.setTimeout(() => { setQ(text.trim()); setPage(1) }, 300)
    return () => window.clearTimeout(t)
  }, [text])

  const query = `month=${month}&status=${status}&loyalty=${loyalty ? 1 : 0}&q=${encodeURIComponent(q)}`
  const { data, error, loading, reload } = useLiveLoad(
    () => api<HistoryData>(`/tenant/admin/history/tabs?${query}&page=${page}`),
    [query, page],
    (e) => e.type.startsWith('tab.') || e.type.startsWith('payment.'),
  )
  const flow = useTabFlow(() => void reload())
  // Números das abas: vêm da lista "Todas" (com outro filtro ligado, guarda os últimos que viu).
  const counts = useRef<{ key: string; tabs: number; paid: number; canceled: number } | null>(null)
  if (data && status === 'all') counts.current = { key: query, tabs: data.summary.tabs, paid: data.summary.paid, canceled: data.summary.canceled }
  const all = month === 'all'
  const s = data?.summary

  async function exportCsv() {
    setExporting(true)
    try {
      const name = await downloadFile(`/tenant/admin/history/export?${query}`, `historico-comandas_${month}.csv`, 'GET')
      toast(`Planilha ${name} baixada.`)
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setExporting(false)
    }
  }

  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1) }

  return (
    <>
      <PageHeader
        title="Histórico"
        subtitle="As comandas que já fecharam, mês a mês. As mesas abertas ficam no Salão."
        actions={isOwner ? <Button onClick={() => void exportCsv()} loading={exporting} disabled={!s || s.tabs === 0}><Download className="size-4" aria-hidden /> Exportar planilha</Button> : undefined}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="relative block min-w-0 flex-1 basis-64">
          <span className="sr-only">Buscar por mesa ou cliente</span>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            value={text} onChange={(e) => setText(e.target.value)} placeholder="Buscar por mesa ou cliente" maxLength={60} autoComplete="off"
            className="ui-field min-h-11 w-full rounded-xl border border-edge pl-10 pr-4 text-[15px] focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25"
          />
        </label>
        <div className="inline-flex items-center gap-1 rounded-xl border border-edge bg-card p-1">
          <button type="button" aria-label="Mês anterior" disabled={all} onClick={() => reset(setMonth)(shiftMonth(month, -1))} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-soft hover:text-ink disabled:opacity-40"><ChevronLeft className="size-5" aria-hidden /></button>
          <span className="min-w-36 px-1 text-center text-[15px] font-semibold" aria-live="polite">{all ? 'Todos os meses' : monthLabel(month)}</span>
          <button type="button" aria-label="Próximo mês" disabled={all || month >= thisMonth()} onClick={() => reset(setMonth)(shiftMonth(month, 1))} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-soft hover:text-ink disabled:opacity-40"><ChevronRight className="size-5" aria-hidden /></button>
        </div>
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-[14.5px] font-medium text-muted">
          <input type="checkbox" checked={all} onChange={(e) => reset(setMonth)(e.target.checked ? 'all' : thisMonth())} className="size-4 accent-[var(--color-brand)]" />
          Todos os meses
        </label>
        <button
          type="button" aria-pressed={loyalty} onClick={() => reset(setLoyalty)(!loyalty)}
          className={cx('inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 text-[14.5px] font-semibold transition', loyalty ? 'border-ok bg-ok-soft text-ok' : 'border-edge bg-card text-muted hover:text-ink')}
        >
          <Gift className="size-4" aria-hidden /> Só clientes da fidelidade
        </button>
      </div>

      {s && (
        <dl className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Resumo do que está na lista">
          {([
            ['Comandas', String(s.tabs), `${s.paid} ${s.paid === 1 ? 'paga' : 'pagas'} · ${s.canceled} ${s.canceled === 1 ? 'cancelada' : 'canceladas'}`],
            ['Faturamento', brl(s.revenueCents), 'nas comandas pagas'],
            ['Ticket médio', s.paid > 0 ? brl(Math.round(s.revenueCents / s.paid)) : '—', 'por comanda paga'],
            ['Com cliente do Clube', String(s.withCustomer), 'comandas com cartão de fidelidade'],
          ] as const).map(([k, v, sub]) => (
            <div key={k} className="ui-card rounded-2xl px-5 py-4"><dt className="text-[14px] text-muted">{k}</dt><dd className="mt-1 text-[26px] font-semibold leading-tight tabular-nums">{v}</dd><dd className="mt-1 text-[13px] text-muted">{sub}</dd></div>
          ))}
        </dl>
      )}
      <div role="tablist" aria-label="Situação da comanda" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
        {([['all', 'Todas', counts.current?.tabs], ['paid', 'Pagas', counts.current?.paid], ['canceled', 'Canceladas', counts.current?.canceled]] as const).map(([v, l, n]) => (
          <button key={v} role="tab" type="button" aria-selected={status === v} onClick={() => reset(setStatus)(v)}
            className={cx('-mb-px min-h-11 shrink-0 border-b-2 px-4 text-[15px] font-semibold transition', status === v ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink')}>
            {l}{n !== undefined ? <span className="ml-1.5 tabular-nums opacity-80">({n})</span> : null}
          </button>
        ))}
      </div>
      {data?.truncated && <p className="mb-4 rounded-xl bg-warn-soft px-3.5 py-2.5 text-[15px] text-warn">Há comandas demais para mostrar de uma vez. Escolha um mês ou use a busca para ver todas.</p>}

      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : !data || data.tabs.length === 0 ? (
        <Empty>
          <HistoryIcon className="mx-auto mb-2 size-6" aria-hidden />
          <p>{q || loyalty || status !== 'all' ? 'Nenhuma comanda com estes filtros.' : all ? 'Nenhuma comanda fechada ainda.' : `Nenhuma comanda fechada em ${monthLabel(month)}.`}</p>
        </Empty>
      ) : (
        <>
          <ul className="space-y-2">
            {data.tabs.map((t) => {
              const canceled = t.status === 'CANCELED'
              return (
                <li key={t.id}>
                  <button
                    onClick={() => flow.openTab(t.id)}
                    aria-label={`Comanda da mesa ${t.tableNumber}, ${canceled ? 'cancelada' : 'paga'} em ${dateTime(t.closedAt)}, ${brl(t.totalCents)}`}
                    className="group ui-card grid w-full gap-x-4 gap-y-1.5 rounded-2xl px-5 py-4 text-left transition hover:border-edge md:grid-cols-[6rem_minmax(0,1.4fr)_minmax(0,1fr)_11rem] md:items-center"
                  >
                    <span className="flex items-baseline justify-between gap-2 md:block">
                      <span className="block text-[20px] font-semibold leading-tight">Mesa {t.tableNumber}</span>
                      <span className="block text-sm text-muted md:mt-0.5">{t.partySize ? <span className="inline-flex items-center gap-1"><Users className="size-3.5" aria-hidden />{t.partySize}</span> : '—'}</span>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[15px] font-semibold">{dateTime(t.closedAt)}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1.5">
                        {t.customers.length > 0 ? t.customers.map((c) => <span key={c} className="inline-flex items-center gap-1 rounded-full bg-ok-soft px-2.5 py-0.5 text-sm font-semibold text-ok"><Gift className="size-3.5" aria-hidden />{c}</span>) : <span className="text-sm text-muted">Sem cliente da fidelidade</span>}
                        {t.isDemo && <Badge tone="neutral">Demonstração</Badge>}
                      </span>
                    </span>
                    <span className="text-sm text-muted">
                      {canceled ? <>Cancelada{t.cancelReason ? `: ${t.cancelReason}` : ''}</> : <>{t.orders} {t.orders === 1 ? 'pedido' : 'pedidos'}{t.methods.length > 0 && <> · {t.methods.map((m) => METHOD_LABEL[m] ?? m).join(' + ')}</>}</>}
                    </span>
                    <span className="flex items-baseline justify-between gap-2 md:block md:text-right">
                      <span className={cx('block text-[20px] font-semibold tabular-nums', canceled && 'text-muted line-through')}>{brl(t.totalCents)}</span>
                      <span className="mt-1 flex items-center justify-end gap-2"><Badge tone={canceled ? 'bad' : 'ok'}>{canceled ? 'Cancelada' : 'Paga'}</Badge><span className="hidden whitespace-nowrap text-[13px] font-medium text-muted underline-offset-2 group-hover:underline md:inline">Ver detalhes</span></span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {data.pages > 1 && (
            <nav className="mt-5 flex items-center justify-center gap-3" aria-label="Páginas do histórico">
              <Button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="size-4" aria-hidden /> Anteriores</Button>
              <span className="text-sm text-muted tabular-nums">Página {data.page} de {data.pages} · {data.summary.tabs} comandas</span>
              <Button disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>Próximas <ChevronRight className="size-4" aria-hidden /></Button>
            </nav>
          )}
        </>
      )}
      {flow.element}
    </>
  )
}
