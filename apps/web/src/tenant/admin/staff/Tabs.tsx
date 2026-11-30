import { Plus, Receipt, Users } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../lib/api'
import { brl, timeAgo } from '../../../lib/format'
import { Badge, Button, Empty, ErrorBox, PageHeader, Spinner, cx } from '../../../panel/ui'
import { billChoiceLabel } from '../../customer/billLabels'
import type { TenantInfo } from '../../types'
import Calls from './Calls'
import { useLiveLoad } from './live'
import { LivePill, TAB_LABEL, TAB_TONE } from './parts'
import { useTabFlow } from './TabFlow'
import type { TabRow, WaiterCall } from './types'

const ORDER: Record<string, number> = { BILL_REQUESTED: 0, PAYING: 1, OPEN: 2 }

export function TabCard({ t, onOpen }: { t: TabRow; onOpen: () => void }) {
  const closed = t.status === 'PAID' || t.status === 'CANCELED'
  return (
    <button onClick={onOpen} className={cx('w-full rounded-2xl border bg-card p-4 text-left transition hover:bg-soft/60', t.status === 'BILL_REQUESTED' ? 'border-warn/60' : t.status === 'OPEN' ? 'border-ok/50' : t.status === 'PAYING' ? 'border-brand/60' : 'border-line')} aria-label={`Comanda da mesa ${t.tableNumber}, ${TAB_LABEL[t.status]}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="font-display text-xl font-semibold leading-tight">Mesa {t.tableNumber}</p>
        <Badge tone={TAB_TONE[t.status]}>{TAB_LABEL[t.status]}</Badge>
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted">
        {t.partySize && <span className="inline-flex items-center gap-1"><Users className="size-3.5" aria-hidden /> {t.partySize}</span>}
        <span>{closed ? timeAgo(t.paidAt ?? t.canceledAt ?? t.openedAt) : `aberta ${timeAgo(t.openedAt)}`}</span>
        {t.pendingOrders > 0 && <span className="font-medium text-warn">{t.pendingOrders} na cozinha</span>}
        {t.status === 'BILL_REQUESTED' && billChoiceLabel(t.billMethod, t.billScope) && <span className="font-medium text-warn">{billChoiceLabel(t.billMethod, t.billScope)}</span>}
      </p>
      <div className="mt-3 flex items-baseline justify-between gap-2">
        <span className="font-display text-2xl font-semibold tabular-nums">{brl(t.totalCents)}</span>
        {!closed && t.paidCents > 0 && <span className="text-sm text-ok">falta {brl(t.remainingCents)}</span>}
      </div>
    </button>
  )
}

export default function Tabs({ tenant }: { tenant: TenantInfo }) {
  const [scope, setScope] = useState<'active' | 'closed'>('active')
  const { data, error, loading, reload } = useLiveLoad(
    () => api<{ tabs: TabRow[]; now: number }>(`/tenant/admin/tabs?scope=${scope === 'closed' ? 'closed' : 'active'}`),
    [scope],
    (e) => e.type.startsWith('tab.') || e.type.startsWith('order.') || e.type.startsWith('payment.'),
  )
  const bell = tenant.features.includes('waiter_bell')
  const calls = useLiveLoad(
    () => (bell ? api<{ calls: WaiterCall[]; now: number }>('/tenant/admin/calls') : Promise.resolve({ calls: [] as WaiterCall[], now: Date.now() })),
    [bell],
    (e) => e.type.startsWith('call.'),
  )
  const flow = useTabFlow(() => void reload())
  const tabs = [...(data?.tabs ?? [])].sort((a, b) => (scope === 'active' ? (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) : 0))

  return (
    <>
      <PageHeader
        title="Comandas"
        subtitle="Cada mesa tem uma comanda. Toque numa para ver os pedidos, anotar mais, cobrar e fechar a conta."
        actions={<><LivePill /><Button variant="primary" onClick={() => flow.openNewTab()}><Plus className="size-4" aria-hidden /> Abrir mesa</Button></>}
      />
      <Calls calls={(calls.data?.calls ?? []).map((c) => ({ id: c.id, tableNumber: c.tableNumber, since: c.createdAt }))} serverNow={calls.data?.now} onResolved={() => void calls.reload()} />
      <div className="mb-4 flex gap-2" role="tablist" aria-label="Quais comandas">
        {([['active', 'Abertas'], ['closed', 'Fechadas (24 h)']] as const).map(([v, l]) => (
          <button key={v} role="tab" aria-selected={scope === v} onClick={() => setScope(v)} className={cx('rounded-full border px-3.5 py-1.5 text-sm font-medium', scope === v ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted')}>{l}</button>
        ))}
      </div>
      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : tabs.length === 0 ? (
        <Empty><Receipt className="mx-auto mb-2 size-6" aria-hidden /><p>{scope === 'active' ? 'Nenhuma mesa com comanda aberta. Quando o cliente ler o QR e pedir, ela aparece aqui.' : 'Nenhuma comanda fechada nas últimas 24 horas.'}</p></Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{tabs.map((t) => <li key={t.id}><TabCard t={t} onOpen={() => flow.openTab(t.id)} /></li>)}</ul>
      )}
      {flow.element}
    </>
  )
}
