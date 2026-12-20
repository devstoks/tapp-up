/**
 * Balcão: a mesa de trabalho de quem está no balcão. Três etapas lado a lado, na ordem em que o pedido anda:
 *   No balcão → o pedido do cliente chegou e espera conferência (só existe quando a casa escolheu "Passa pelo balcão" nos Ajustes).
 *               Aqui se confere, imprime, cancela ou toca em "Enviar para a cozinha".
 *   Em preparo → o que a cozinha já começou a fazer.
 *   Saiu       → o que saiu da cozinha e espera ir para a mesa.
 * O balcão NÃO vê a fila da cozinha: pedido enviado que a cozinha ainda não começou não aparece em coluna nenhuma daqui
 * (só um aviso com a contagem). Quando o pedido vai direto para a cozinha, a coluna "No balcão" some.
 * O cargo Balcão não tem uma tela "Cozinha" separada: é esta aqui.
 */
import { Send, Store } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errMsg } from '../../../lib/api'
import { Button, Empty, ErrorBox, Spinner, cx, useToast } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { SegTabs, StateDot, type UiState } from '../kit'
import { useFlow } from './flow'
import { OrderCard } from './Kitchen'
import { ageOf, barColor, OrderItems, pad, timeOf, useFreshKeys, WaitPill } from './OrderParts'
import { useLiveLoad } from './live'
import { PrintButton, usePrinter } from './print'
import { LivePill, ReasonModal, SoundButton, minutesSince, useServerClock, waitLabel } from './parts'
import type { OrderStatus, StaffOrder } from './types'

type Col = 'WAITING' | 'PREPARING' | 'READY'
const COLS: { key: Col; title: string; short: string; empty: string; dot: UiState; accent: string }[] = [
  { key: 'WAITING', title: 'No balcão', short: 'Balcão', empty: 'Nenhum pedido esperando conferência.', dot: 'bill', accent: 'var(--color-dot-warn)' },
  { key: 'PREPARING', title: 'Em preparo', short: 'Em preparo', empty: 'Nada em preparo agora.', dot: 'paying', accent: 'var(--color-dot-info)' },
  { key: 'READY', title: 'Saiu da cozinha', short: 'Saiu', empty: 'Nada esperando para ir à mesa.', dot: 'open', accent: 'var(--color-dot-ok)' },
]

/** Pedido parado no balcão: confere, imprime, cancela ou envia. */
function WaitingCard({ o, now, busy, disabled, fresh, onSend, onCancel }: { o: StaffOrder; now: number; busy: boolean; disabled: boolean; fresh?: boolean; onSend: () => void; onCancel: () => void }) {
  const printer = usePrinter()
  const min = minutesSince(o.createdAt, now)
  const age = ageOf(min)
  return (
    <article className={cx('ui-card overflow-hidden rounded-[20px] bg-card p-4', fresh && 'tp-card-in')} style={{ borderLeftWidth: 7, borderLeftColor: barColor(age, false) }} aria-label={`Pedido ${o.number}, mesa ${o.tableNumber}`}>
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[30px] font-extrabold leading-none tabular-nums">Mesa {pad(o.tableNumber)}</p>
          <p className="mt-1.5 flex flex-wrap gap-x-2 text-[14px] text-muted"><span className="whitespace-nowrap font-semibold text-ink">chegou {timeOf(o.createdAt)}</span><span className="whitespace-nowrap">Pedido {o.number}</span><span className="whitespace-nowrap">{o.deviceLabel}</span></p>
        </div>
        <WaitPill min={min} age={age} title="Tempo desde que o pedido chegou" />
      </header>
      <OrderItems o={o} />
      <button type="button" className="tp-act tp-act-start mt-4" disabled={busy} onClick={onSend}><Send className="size-5" aria-hidden /> {busy ? 'Enviando…' : 'Enviar para a cozinha'}</button>
      <div className="mt-1.5 flex items-center justify-between">
        <PrintButton label={`Imprimir o pedido ${o.number}`} onClick={() => printer.order(o, 'Balcão')} />
        <button disabled={disabled} onClick={onCancel} aria-label={`Cancelar o pedido ${o.number}`} className="ml-auto min-h-11 rounded-lg px-2 text-sm text-bad hover:bg-bad-soft disabled:opacity-50">Cancelar</button>
      </div>
    </article>
  )
}

export default function Counter() {
  const toast = useToast()
  const { isOwner } = useCompanyAuth()
  const { viaCounter } = useFlow()
  const [busyId, setBusyId] = useState<string | 'all' | null>(null)
  const [cancel, setCancel] = useState<StaffOrder | null>(null)
  const [mobileCol, setMobileCol] = useState<Col>('WAITING')
  const { data, error, loading, reload } = useLiveLoad(
    () => api<{ orders: StaffOrder[]; now: number }>('/tenant/admin/orders'),
    [],
    (e) => e.type.startsWith('order.') || e.type === 'tab.canceled',
  )
  const clock = useServerClock(data?.now)
  const now = clock()

  const { waiting, preparing, ready, queued } = useMemo(() => {
    const all = data?.orders ?? []
    const at = (o: StaffOrder) => new Date(o.sentToKitchenAt ?? o.createdAt).getTime()
    return {
      waiting: all.filter((o) => o.status === 'RECEIVED' && o.sentToKitchenAt === null),
      // Da cozinha, o balcão só vê o que já está sendo feito (o mais antigo primeiro) e o que já saiu (o mais antigo primeiro: é o que está esperando há mais tempo).
      preparing: all.filter((o) => o.status === 'PREPARING').sort((a, b) => at(a) - at(b)),
      ready: all.filter((o) => o.status === 'READY').sort((a, b) => at(a) - at(b)),
      // Enviados, mas a cozinha ainda não começou: só a contagem, sem cartão.
      queued: all.filter((o) => o.sentToKitchenAt !== null && o.status === 'RECEIVED').length,
    }
  }, [data])

  // Sem "Passa pelo balcão" não há o que conferir: a coluna só aparece enquanto ainda sobra pedido parado (de antes da mudança).
  const showWaiting = viaCounter || waiting.length > 0
  const cols = COLS.filter((c) => c.key !== 'WAITING' || showWaiting)
  const items: Record<Col, StaffOrder[]> = { WAITING: waiting, PREPARING: preparing, READY: ready }
  const activeMobile: Col = cols.some((c) => c.key === mobileCol) ? mobileCol : cols[0]!.key
  const total = waiting.length + preparing.length + ready.length
  const fresh = useFreshKeys(data?.orders)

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

  async function move(o: StaffOrder, to: OrderStatus) {
    setBusyId(o.id)
    try {
      const r = await api<{ stockWarning?: string }>(`/tenant/admin/orders/${o.id}/status`, { method: 'POST', body: { status: to } })
      if (r?.stockWarning) toast(r.stockWarning, 'bad')
      await reload()
    } catch (e) {
      toast(errMsg(e), 'bad')
      await reload() // 409: outra pessoa mexeu primeiro. A tela mostra como está de verdade.
    } finally {
      setBusyId(null)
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
          {queued > 0 && <span className="rounded-full bg-soft px-3.5 py-2 text-[14px] font-semibold text-muted" title="Pedidos que já foram para a cozinha e ainda não começaram a ser feitos">{queued === 1 ? '1 pedido aguarda na cozinha' : `${queued} pedidos aguardam na cozinha`}</span>}
          {waiting.length > 1 && <Button variant="primary" loading={busyId === 'all'} onClick={() => void send(waiting.map((o) => o.id))}><Send className="size-4" aria-hidden /> Enviar todos ({waiting.length})</Button>}
          <SoundButton />
        </div>
      </header>
      <p className="mb-5 max-w-2xl text-[15px] text-muted">
        {viaCounter
          ? 'Os pedidos dos clientes chegam aqui primeiro. Confira e envie: a cozinha só vê o pedido depois que você enviar. Depois você acompanha o que está em preparo e o que já saiu da cozinha.'
          : 'Os pedidos vão direto para a cozinha. Aqui você acompanha o que está em preparo e o que já saiu, pronto para levar à mesa.'}
      </p>

      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : (
        <>
          {error && <div className="mb-3"><ErrorBox message={`${error} (mostrando a última lista que chegou)`} onRetry={() => void reload()} /></div>}
          {/* Celular: uma coluna por vez, com contador. A partir do tablet: lado a lado, na ordem do pedido. */}
          <div className="mb-3 md:hidden">
            <SegTabs label="Etapa" className="w-full [&>button]:flex-1 [&>button]:justify-center" value={activeMobile} onChange={setMobileCol} options={cols.map((c) => [c.key, c.short, items[c.key].length] as const)} />
          </div>
          {total === 0 && (
            <Empty>
              <Store className="mx-auto mb-2 size-6" aria-hidden />
              <p>{viaCounter ? 'Nenhum pedido por aqui. Quando uma mesa pedir, ele aparece no balcão.' : 'Nada em preparo nem pronto agora. Quando a cozinha começar um pedido, ele aparece aqui.'}</p>
              {!viaCounter && isOwner && <p className="mt-1 text-sm">Para os pedidos passarem pelo balcão antes da cozinha, mude em <Link to="/admin/ajustes" className="font-semibold text-accent-ink underline">Ajustes</Link>.</p>}
            </Empty>
          )}
          {total > 0 && (
            <div className={cx('grid gap-4 md:min-h-[calc(var(--tp-vh)-15rem)]', cols.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
              {cols.map((c) => {
                const list = items[c.key]
                const oldest = list[0] ? minutesSince(c.key === 'READY' && list[0].readyAt ? list[0].readyAt : list[0].createdAt, now) : 0
                return (
                  <section key={c.key} className={cx(activeMobile === c.key ? 'block' : 'hidden', 'md:block md:rounded-[24px] md:border-t-4 md:bg-soft/50 md:p-3')} style={{ borderTopColor: c.accent }} aria-label={c.title}>
                    <h2 className="mb-3 hidden items-center gap-2 px-2 pt-1 text-xl font-bold md:flex"><StateDot state={c.dot} /> {c.title}
                      {list.length > 0 && <span className={cx('text-[13px] font-semibold', ageOf(oldest) === 'late' ? 'text-bad' : 'text-muted')} title="O pedido mais antigo desta coluna">mais antigo {waitLabel(oldest)}</span>}
                      <span className="ml-auto grid min-w-9 place-items-center rounded-full bg-card px-2 text-base font-bold leading-9 tabular-nums">{list.length}</span>
                    </h2>
                    <div className="space-y-3">
                      {list.length === 0 ? <p className="rounded-2xl border border-dashed border-edge/40 px-3 py-8 text-center text-[15px] text-muted">{c.empty}</p> : list.map((o, idx) => (
                        c.key === 'WAITING'
                          ? <WaitingCard key={o.id} o={o} now={now} busy={busyId === o.id || busyId === 'all'} disabled={busyId !== null} fresh={fresh.has(`${o.id}:${o.status}`)} onSend={() => void send([o.id])} onCancel={() => setCancel(o)} />
                          : <OrderCard
                              key={o.id}
                              o={o}
                              now={now}
                              busy={busyId === o.id}
                              printLabel="Balcão"
                              tag={c.key === 'PREPARING' ? `Preparando · ${idx + 1}º da fila` : `${idx + 1}º a levar`}
                              fresh={fresh.has(`${o.id}:${o.status}`)}
                              onMove={(to) => void move(o, to)}
                              onCancel={() => setCancel(o)}
                            />
                      ))}
                    </div>
                  </section>
                )
              })}
            </div>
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
