import { BellRing, Plus } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../lib/api'
import { brl } from '../../../lib/format'
import { Empty, ErrorBox, PageHeader, Spinner, cx } from '../../../panel/ui'
import Calls from './Calls'
import { useLiveLoad } from './live'
import { LivePill, TAB_LABEL, minutesSince, useServerClock, waitLabel } from './parts'
import { useTabFlow } from './TabFlow'
import type { SalonTable, TabStatus } from './types'

const TONE: Record<TabStatus, string> = {
  OPEN: 'border-line bg-card',
  BILL_REQUESTED: 'border-warn/70 bg-warn-soft',
  PAYING: 'border-brand/60 bg-brand-soft',
  PAID: 'border-ok/50 bg-ok-soft',
  CANCELED: 'border-line bg-card',
}

/**
 * Salão (recurso "staff_panel"): todas as mesas de uma vez e como está cada uma. Mesa livre abre uma comanda; mesa ocupada abre a conta.
 * Quem chamou o garçom (recurso "waiter_bell") sobe para o topo e a mesa pulsa até alguém tocar em "Já atendi".
 */
export default function Salon() {
  const [only, setOnly] = useState<'all' | 'busy' | 'calling'>('all')
  const { data, error, loading, reload } = useLiveLoad(
    () => api<{ tables: SalonTable[]; now: number }>('/tenant/admin/salon'),
    [],
    (e) => e.type.startsWith('tab.') || e.type.startsWith('order.') || e.type.startsWith('payment.') || e.type.startsWith('call.'),
  )
  const flow = useTabFlow(() => void reload())
  const clock = useServerClock(data?.now, 15_000)
  const now = clock()
  const all = data?.tables ?? []
  const calls = all.filter((t) => t.call).map((t) => ({ id: t.call!.id, tableNumber: t.number, since: t.call!.since })).sort((a, b) => a.since.localeCompare(b.since))
  const shown = all.filter((t) => (only === 'busy' ? !!t.tab : only === 'calling' ? !!t.call : true))
  const busyCount = all.filter((t) => t.tab).length

  return (
    <>
      <PageHeader
        title="Salão"
        subtitle={all.length ? `${busyCount} de ${all.length} mesas com comanda aberta.` : 'Todas as mesas da casa, ao vivo.'}
        actions={<LivePill />}
      />
      <Calls calls={calls} serverNow={data?.now} onResolved={() => void reload()} />
      <div className="mb-4 flex gap-2" role="tablist" aria-label="Filtrar mesas">
        {([['all', 'Todas'], ['busy', 'Ocupadas'], ['calling', 'Chamando']] as const).map(([v, l]) => (
          <button key={v} role="tab" aria-selected={only === v} onClick={() => setOnly(v)} className={cx('rounded-full border px-3.5 py-1.5 text-sm font-medium', only === v ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted')}>{l}</button>
        ))}
      </div>
      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : all.length === 0 ? (
        <Empty><p>Ainda não há mesas. Cadastre as mesas em “Mesas”.</p></Empty>
      ) : shown.length === 0 ? <Empty><p>Nenhuma mesa neste filtro.</p></Empty> : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {shown.map((t) => (
            <li key={t.id}>
              <button
                onClick={() => (t.tab ? flow.openTab(t.tab.id) : flow.openNewTab(t.id))}
                className={cx('relative flex min-h-28 w-full flex-col justify-between rounded-2xl border p-3 text-left transition hover:brightness-95', t.tab ? TONE[t.tab.status] : 'border-dashed border-line bg-transparent text-muted')}
                aria-label={t.tab ? `Mesa ${t.number}, ${TAB_LABEL[t.tab.status]}, ${brl(t.tab.totalCents)}${t.call ? ', chamando o garçom' : ''}` : `Mesa ${t.number}, livre. Abrir comanda`}
              >
                <span className="flex items-start justify-between gap-1">
                  <span className="font-display text-xl font-semibold text-ink">{t.number}</span>
                  {t.call && <span className="inline-flex animate-pulse items-center gap-1 rounded-full bg-warn px-2 py-0.5 text-[11px] font-semibold text-white motion-reduce:animate-none"><BellRing className="size-3" aria-hidden /> {waitLabel(minutesSince(t.call.since, now))}</span>}
                </span>
                {t.tab ? (
                  <span>
                    <span className="block text-xs text-muted">{TAB_LABEL[t.tab.status]}{t.tab.pendingOrders > 0 ? ` · ${t.tab.pendingOrders} na cozinha` : ''}</span>
                    <span className="block font-semibold tabular-nums text-ink">{brl(t.tab.totalCents)}</span>
                  </span>
                ) : <span className="flex items-center gap-1 text-sm"><Plus className="size-4" aria-hidden /> Livre</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {flow.element}
    </>
  )
}
