import { ChefHat, Clock, Undo2, Utensils } from 'lucide-react'
import { useState } from 'react'
import { api, errMsg } from '../../../lib/api'
import { brl } from '../../../lib/format'
import { Badge, Button, Empty, ErrorBox, PageHeader, Spinner, cx, useToast } from '../../../panel/ui'
import { useLiveLoad } from './live'
import { LivePill, ReasonModal, SoundButton, StatusBadge, choicesLine, minutesSince, useServerClock, waitLabel } from './parts'
import type { OrderStatus, StaffOrder } from './types'

type Col = 'RECEIVED' | 'PREPARING' | 'READY'
const COLS: { key: Col; title: string; empty: string }[] = [
  { key: 'RECEIVED', title: 'Recebido', empty: 'Nenhum pedido novo.' },
  { key: 'PREPARING', title: 'Preparando', empty: 'Nada no preparo agora.' },
  { key: 'READY', title: 'Pronto para levar', empty: 'Nada esperando entrega.' },
]
const NEXT: Record<Col, { to: OrderStatus; label: string }> = {
  RECEIVED: { to: 'PREPARING', label: 'Começar a preparar' },
  PREPARING: { to: 'READY', label: 'Marcar como pronto' },
  READY: { to: 'DELIVERED', label: 'Entregue na mesa' },
}
const PREV: Partial<Record<OrderStatus, OrderStatus>> = { PREPARING: 'RECEIVED', READY: 'PREPARING', DELIVERED: 'READY' }

/** Passou disto, o pedido está demorando: o cartão fica em alerta. */
const LATE_MIN = 10

function OrderCard({ o, now, busy, onMove, onCancel }: { o: StaffOrder; now: number; busy: boolean; onMove: (to: OrderStatus) => void; onCancel: () => void }) {
  const waiting = o.status === 'RECEIVED' || o.status === 'PREPARING'
  const min = minutesSince(o.createdAt, now)
  const late = waiting && min >= LATE_MIN
  const next = o.status in NEXT ? NEXT[o.status as Col] : null
  const back = PREV[o.status]
  return (
    <article className={cx('rounded-2xl border bg-card p-4', late ? 'border-warn/60' : 'border-line')} aria-label={`Pedido ${o.number}, mesa ${o.tableNumber}`}>
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-display text-xl font-semibold leading-tight">Mesa {o.tableNumber}</p>
          <p className="text-xs text-muted">Pedido {o.number} · {o.deviceLabel}</p>
        </div>
        <span className={cx('inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium', late ? 'bg-warn-soft text-warn' : 'bg-soft text-muted')} title="Tempo desde que o pedido chegou">
          <Clock className="size-3.5" aria-hidden /> {waitLabel(min)}
        </span>
      </header>

      <ul className="mt-3 space-y-2">
        {o.items.map((i) => (
          <li key={i.id} className="text-sm">
            <p className="font-medium"><span className="tabular-nums">{i.quantity}×</span> {i.name}{i.dinerName && <span className="ml-2 rounded-full bg-brand-soft px-2 py-0.5 align-middle text-xs font-semibold text-brand">para {i.dinerName}</span>}</p>
            {i.choices.length > 0 && <p className="text-muted">{choicesLine(i.choices)}</p>}
            {i.note && <p className="italic text-muted">“{i.note}”</p>}
          </li>
        ))}
      </ul>
      {o.note && <p className="mt-3 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn"><b>Recado:</b> {o.note}</p>}

      {next && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" className="min-h-11 flex-1" loading={busy} onClick={() => onMove(next.to)}>{next.label}</Button>
          {o.status === 'RECEIVED' && <Button className="min-h-11" disabled={busy} onClick={() => onMove('READY')} title="Café simples: já sai pronto">Já está pronto</Button>}
        </div>
      )}
      <div className="mt-2 flex items-center justify-between gap-2">
        {back ? <button disabled={busy} onClick={() => onMove(back)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-muted hover:bg-soft disabled:opacity-50"><Undo2 className="size-3.5" aria-hidden /> Voltar um passo</button> : <span />}
        {o.status !== 'DELIVERED' && o.status !== 'CANCELED' && <button disabled={busy} onClick={onCancel} className="rounded-lg px-2 py-1.5 text-xs text-bad hover:bg-bad-soft disabled:opacity-50">Cancelar pedido</button>}
      </div>
    </article>
  )
}

function RecentRow({ o, busy, onMove }: { o: StaffOrder; busy: boolean; onMove: (to: OrderStatus) => void }) {
  return (
    <li className="rounded-2xl border border-line bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Mesa {o.tableNumber} <span className="text-sm font-normal text-muted">· pedido {o.number} · {brl(o.totalCents)}</span></p>
        <StatusBadge status={o.status} />
      </div>
      <p className="mt-1 text-sm text-muted">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</p>
      {o.status === 'CANCELED' && o.cancelReason && <p className="mt-1 text-sm text-bad">Motivo: {o.cancelReason}</p>}
      {o.status === 'DELIVERED' && <div className="mt-2"><Button small disabled={busy} onClick={() => onMove('READY')}><Undo2 className="size-4" aria-hidden /> Voltar para pronto</Button></div>}
    </li>
  )
}

export default function Kitchen() {
  const toast = useToast()
  const [scope, setScope] = useState<'active' | 'recent'>('active')
  const [mobileCol, setMobileCol] = useState<Col>('RECEIVED')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [cancel, setCancel] = useState<StaffOrder | null>(null)
  const { data, error, loading, reload } = useLiveLoad(
    () => api<{ orders: StaffOrder[]; now: number }>(`/tenant/admin/orders?scope=${scope}`),
    [scope],
    (e) => e.type.startsWith('order.') || e.type === 'tab.canceled',
  )
  const clock = useServerClock(data?.now)
  const now = clock()
  const orders = data?.orders ?? []

  async function move(o: StaffOrder, to: OrderStatus) {
    setBusyId(o.id)
    try {
      const r = await api<{ stockWarning?: string }>(`/tenant/admin/orders/${o.id}/status`, { method: 'POST', body: { status: to } })
      // Faltou insumo: a cozinha não trava, mas a casa precisa saber (o estoque foi a zero).
      if (r?.stockWarning) toast(r.stockWarning, 'bad')
      await reload()
    } catch (e) {
      toast(errMsg(e), 'bad')
      await reload() // 409: outra pessoa mexeu primeiro. A tela mostra como está de verdade.
    } finally {
      setBusyId(null)
    }
  }

  const byCol = (c: Col) => orders.filter((o) => o.status === c)
  return (
    <>
      <PageHeader
        title="Cozinha"
        subtitle="Os pedidos chegam aqui sozinhos. Toque no botão para avisar a mesa e o salão de cada passo."
        actions={<><LivePill /><SoundButton /></>}
      />
      <div className="mb-4 flex gap-2" role="tablist" aria-label="O que mostrar">
        {([['active', 'Em andamento'], ['recent', 'Últimas 12 horas']] as const).map(([v, l]) => (
          <button key={v} role="tab" aria-selected={scope === v} onClick={() => setScope(v)} className={cx('rounded-full border px-3.5 py-1.5 text-sm font-medium', scope === v ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted')}>{l}</button>
        ))}
      </div>

      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : (
        <>
          {error && <div className="mb-3"><ErrorBox message={`${error} (mostrando a última lista que chegou)`} onRetry={() => void reload()} /></div>}
          {scope === 'active' ? (
            <>
              {/* Celular: uma coluna por vez, com contador. A partir do tablet: as três lado a lado, como um quadro. */}
              <div className="mb-3 flex gap-2 md:hidden" role="tablist" aria-label="Etapa">
                {COLS.map((c) => (
                  <button key={c.key} role="tab" aria-selected={mobileCol === c.key} onClick={() => setMobileCol(c.key)} className={cx('flex flex-1 flex-col items-center gap-1 rounded-xl border px-1 py-2 text-sm font-medium', mobileCol === c.key ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted')}>
                    {c.title.split(' ')[0]} <Badge tone={mobileCol === c.key ? 'brand' : 'neutral'}>{byCol(c.key).length}</Badge>
                  </button>
                ))}
              </div>
              {orders.length === 0 && <Empty><ChefHat className="mx-auto mb-2 size-6" aria-hidden /><p>Cozinha tranquila. Quando uma mesa pedir, o pedido aparece aqui.</p></Empty>}
              {orders.length > 0 && (
                <div className="grid gap-4 md:grid-cols-3">
                  {COLS.map((c) => (
                    <section key={c.key} className={cx(mobileCol === c.key ? 'block' : 'hidden', 'md:block')} aria-label={c.title}>
                      <h2 className="mb-2 hidden items-center gap-2 font-display text-lg font-semibold md:flex">{c.title} <Badge tone={c.key === 'RECEIVED' ? 'brand' : 'neutral'}>{byCol(c.key).length}</Badge></h2>
                      <div className="space-y-3">
                        {byCol(c.key).length === 0 ? <p className="rounded-2xl border border-dashed border-line px-3 py-6 text-center text-sm text-muted">{c.empty}</p> : byCol(c.key).map((o) => (
                          <OrderCard key={o.id} o={o} now={now} busy={busyId === o.id} onMove={(to) => void move(o, to)} onCancel={() => setCancel(o)} />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </>
          ) : orders.length === 0 ? <Empty><Utensils className="mx-auto mb-2 size-6" aria-hidden /><p>Nenhum pedido entregue ou cancelado nas últimas 12 horas.</p></Empty> : (
            <ul className="space-y-3">{orders.map((o) => <RecentRow key={o.id} o={o} busy={busyId === o.id} onMove={(to) => void move(o, to)} />)}</ul>
          )}
        </>
      )}

      {cancel && (
        <ReasonModal
          title={`Cancelar o pedido ${cancel.number}`}
          intro={`Mesa ${cancel.tableNumber}. O pedido sai da conta e o cliente vê que foi cancelado.`}
          confirm="Cancelar pedido"
          quick={['Cliente desistiu', 'Acabou o ingrediente', 'Pedido repetido', 'Pedido errado']}
          onClose={() => setCancel(null)}
          onConfirm={async (reason) => {
            await api(`/tenant/admin/orders/${cancel.id}/cancel`, { method: 'POST', body: { reason } })
            toast(`Pedido ${cancel.number} cancelado.`)
            setCancel(null)
            await reload()
          }}
        />
      )}
    </>
  )
}
