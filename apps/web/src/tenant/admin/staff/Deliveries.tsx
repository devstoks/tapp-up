/**
 * Para levar (garçom): os pedidos que a cozinha deixou PRONTOS e esperam alguém levar à mesa. O garçom leva e toca em "Entregue na mesa".
 * Chega aviso (som + mensagem) quando um pedido fica pronto; esta tela é a lista do que ainda está esperando.
 */
import { ConciergeBell } from 'lucide-react'
import { useState } from 'react'
import { api, errMsg } from '../../../lib/api'
import { Button, Empty, ErrorBox, Spinner, useToast } from '../../../panel/ui'
import { useLiveLoad } from './live'
import { LivePill, choicesLine, minutesSince, useServerClock, waitLabel } from './parts'
import type { StaffOrder } from './types'

const pad = (n: string) => (/^\d$/.test(n) ? `0${n}` : n)
/** Cor do tempo parado esperando o garçom: cinza até 3 min, âmbar a partir de 4, vermelho a partir de 8 (comida esfriando). */
const waitTone = (min: number) => (min >= 8 ? 'bg-bad-soft text-bad' : min >= 4 ? 'bg-warn-soft text-warn' : 'bg-soft text-muted')

export default function Deliveries() {
  const toast = useToast()
  const [busyId, setBusyId] = useState<string | null>(null)
  const { data, error, loading, reload } = useLiveLoad(
    () => api<{ orders: StaffOrder[]; now: number }>('/tenant/admin/orders'),
    [],
    (e) => e.type.startsWith('order.') || e.type === 'tab.canceled',
  )
  const clock = useServerClock(data?.now)
  const now = clock()
  // Mais antigo primeiro: quem está esperando há mais tempo é quem o garçom leva antes.
  const ready = (data?.orders ?? []).filter((o) => o.status === 'READY').sort((a, b) => new Date(a.readyAt ?? a.createdAt).getTime() - new Date(b.readyAt ?? b.createdAt).getTime())

  async function deliver(o: StaffOrder) {
    setBusyId(o.id)
    try {
      await api(`/tenant/admin/orders/${o.id}/status`, { method: 'POST', body: { status: 'DELIVERED' } })
      toast(`Pedido ${o.number} entregue na mesa ${o.tableNumber}.`)
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusyId(null)
      await reload()
    }
  }

  return (
    <>
      <header className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-3xl font-bold leading-tight md:text-4xl">Para levar</h1>
        <LivePill />
      </header>
      <p className="mb-5 max-w-2xl text-[15px] text-muted">Pedidos prontos esperando na cozinha. Leve à mesa e toque em “Entregue na mesa”.</p>
      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : ready.length === 0 ? (
        <Empty><ConciergeBell className="mx-auto mb-2 size-6" aria-hidden /><p>Nada pronto para levar agora. Quando a cozinha terminar um pedido, você é avisado.</p></Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {ready.map((o) => {
            const min = minutesSince(o.readyAt ?? o.createdAt, now)
            return (
              <li key={o.id}>
                <article className="ui-card rounded-[20px] bg-card p-4" aria-label={`Pedido ${o.number}, mesa ${o.tableNumber}`}>
                  <header className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xl font-bold leading-tight">Mesa {pad(o.tableNumber)}</p>
                      <p className="text-sm text-muted">Pedido {o.number} · {o.deviceLabel}</p>
                    </div>
                    <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold tabular-nums ${waitTone(min)}`} title="Tempo desde que ficou pronto">{waitLabel(min)}</span>
                  </header>
                  <ul className="mt-3.5 space-y-2">
                    {o.items.map((i) => (
                      <li key={i.id} className="flex gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-soft text-base font-bold tabular-nums" aria-label={`${i.quantity} unidade${i.quantity > 1 ? 's' : ''}`}>{i.quantity}</span>
                        <p className="min-w-0 self-center text-[16px] font-semibold leading-snug">{i.name}{i.choices.length > 0 && <span className="font-normal text-muted"> · {choicesLine(i.choices)}</span>}</p>
                      </li>
                    ))}
                  </ul>
                  <Button variant="primary" className="mt-4 min-h-[54px] w-full !bg-ok text-base font-bold hover:!bg-ok/90" loading={busyId === o.id} onClick={() => void deliver(o)}>Entregue na mesa</Button>
                </article>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
