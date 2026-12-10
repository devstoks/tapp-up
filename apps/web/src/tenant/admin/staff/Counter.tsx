/**
 * Balcão: a caixa de entrada dos pedidos do cliente quando a casa escolheu "Passa pelo balcão" (Ajustes).
 * O pedido chega parado aqui; quem está no balcão confere e toca em "Enviar para a cozinha". Só então a cozinha o vê.
 * Se a casa mandar o pedido direto para a cozinha, esta tela fica vazia de propósito e explica isso.
 */
import { FileText, Send, Store } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errMsg } from '../../../lib/api'
import { Button, Empty, ErrorBox, Spinner, useToast } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { useFlow } from './flow'
import { useLiveLoad } from './live'
import { PrintButton, usePrinter } from './print'
import { LivePill, ReasonModal, SoundButton, choicesLine, minutesSince, useServerClock, waitLabel } from './parts'
import type { StaffOrder } from './types'

const pad = (n: string) => (/^\d$/.test(n) ? `0${n}` : n)

export default function Counter() {
  const toast = useToast()
  const { isOwner } = useCompanyAuth()
  const { viaCounter } = useFlow()
  const printer = usePrinter()
  const [busyId, setBusyId] = useState<string | 'all' | null>(null)
  const [cancel, setCancel] = useState<StaffOrder | null>(null)
  const { data, error, loading, reload } = useLiveLoad(
    () => api<{ orders: StaffOrder[]; now: number }>('/tenant/admin/orders'),
    [],
    (e) => e.type.startsWith('order.') || e.type === 'tab.canceled',
  )
  const clock = useServerClock(data?.now)
  const now = clock()
  const waiting = (data?.orders ?? []).filter((o) => o.status === 'RECEIVED' && o.sentToKitchenAt === null)
  const inKitchen = (data?.orders ?? []).filter((o) => o.sentToKitchenAt !== null && (o.status === 'RECEIVED' || o.status === 'PREPARING')).length

  async function send(ids: string[]) {
    setBusyId(ids.length === 1 ? ids[0]! : 'all')
    try {
      for (const id of ids) await api(`/tenant/admin/orders/${id}/send-to-kitchen`, { method: 'POST' })
      toast(ids.length === 1 ? 'Enviado para a cozinha.' : `${ids.length} pedidos enviados para a cozinha.`)
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusyId(null)
      await reload()
    }
  }

  return (
    <>
      <header className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="text-3xl font-bold leading-tight md:text-4xl">Balcão</h1>
          <LivePill />
        </div>
        <div className="flex items-center gap-3">
          {waiting.length > 1 && <Button variant="primary" loading={busyId === 'all'} onClick={() => void send(waiting.map((o) => o.id))}><Send className="size-4" aria-hidden /> Enviar todos ({waiting.length})</Button>}
          <SoundButton />
        </div>
      </header>
      <p className="mb-5 max-w-2xl text-[15px] text-muted">
        Os pedidos dos clientes chegam aqui primeiro. Confira e envie: a cozinha só vê o pedido depois que você enviar.
        {inKitchen > 0 && <> Agora há <b className="text-ink">{inKitchen}</b> {inKitchen === 1 ? 'pedido' : 'pedidos'} na cozinha.</>}
      </p>

      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : waiting.length === 0 ? (
        <Empty>
          <Store className="mx-auto mb-2 size-6" aria-hidden />
          <p>{viaCounter ? 'Nenhum pedido esperando. Quando uma mesa pedir, ele aparece aqui.' : 'Hoje os pedidos vão direto para a cozinha, então não há nada para enviar.'}</p>
          {!viaCounter && isOwner && <p className="mt-1 text-sm">Para passar pelo balcão, mude em <Link to="/admin/ajustes" className="font-semibold text-accent-ink underline">Ajustes</Link>.</p>}
        </Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {waiting.map((o) => {
            const min = minutesSince(o.createdAt, now)
            return (
              <li key={o.id}>
                <article className="ui-card rounded-[20px] bg-card p-4" aria-label={`Pedido ${o.number}, mesa ${o.tableNumber}`}>
                  <header className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xl font-bold leading-tight">Mesa {pad(o.tableNumber)}</p>
                      <p className="text-sm text-muted">Pedido {o.number} · {o.deviceLabel}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-soft px-3 py-1 text-sm font-bold tabular-nums text-muted" title="Tempo desde que o pedido chegou">{waitLabel(min)}</span>
                  </header>
                  <ul className="mt-3.5 space-y-3">
                    {o.items.map((i) => (
                      <li key={i.id} className="flex gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-soft text-base font-bold tabular-nums" aria-label={`${i.quantity} unidade${i.quantity > 1 ? 's' : ''}`}>{i.quantity}</span>
                        <div className="min-w-0">
                          <p className="text-[16px] font-semibold leading-snug">{i.name}</p>
                          {i.choices.length > 0 && <p className="text-[15px] text-muted">{choicesLine(i.choices)}</p>}
                          {i.dinerName && <p className="text-[15px] text-muted">para {i.dinerName}</p>}
                          {i.note && <p className="text-[15px] italic text-muted">“{i.note}”</p>}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {o.note && <p className="mt-3.5 flex items-start gap-2 rounded-xl bg-warn-soft px-3 py-2.5 text-[15px] font-semibold text-warn"><FileText className="mt-0.5 size-4 shrink-0" aria-hidden /><span><span className="sr-only">Recado: </span>{o.note}</span></p>}
                  <Button variant="primary" className="mt-4 min-h-[54px] w-full text-base font-bold" loading={busyId === o.id} onClick={() => void send([o.id])}><Send className="size-5" aria-hidden /> Enviar para a cozinha</Button>
                  <div className="mt-1.5 flex items-center justify-between"><PrintButton label={`Imprimir o pedido ${o.number}`} onClick={() => printer.order(o, 'Balcão')} /><button disabled={busyId !== null} onClick={() => setCancel(o)} aria-label={`Cancelar o pedido ${o.number}`} className="ml-auto min-h-11 rounded-lg px-2 text-sm text-bad hover:bg-bad-soft disabled:opacity-50">Cancelar</button></div>
                </article>
              </li>
            )
          })}
        </ul>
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
