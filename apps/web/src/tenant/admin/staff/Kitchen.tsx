import { ChefHat, Undo2, Utensils } from 'lucide-react'
import { useState, memo } from 'react'
import { api, errMsg } from '../../../lib/api'
import { brl } from '../../../lib/format'
import { Button, Empty, ErrorBox, Spinner, cx, useToast } from '../../../panel/ui'
import type { TenantInfo } from '../../types'
import { useCompanyAuth } from '../auth'
import { BrandMark } from '../brandTheme'
import { SegTabs, StateDot, type UiState } from '../kit'
import { UserCard } from '../Sidebar'
import { useLiveLoad } from './live'
import { PrintButton, usePrinter } from './print'
import { ageOf, barColor, timeOf, OrderItems, pad, useFreshKeys, WaitPill } from './OrderParts'
import { LivePill, ReasonModal, SoundButton, StatusBadge, minutesSince, useServerClock, waitLabel } from './parts'
import type { OrderStatus, StaffOrder } from './types'

type Col = 'RECEIVED' | 'PREPARING' | 'READY'
/** As três colunas do quadro: Novos (âmbar), Preparando (azul), Pronto (verde), as mesmas cores dos estados no resto do painel. */
const COLS: { key: Col; title: string; empty: string; dot: UiState; accent: string }[] = [
  { key: 'RECEIVED', title: 'Novos', empty: 'Nenhum pedido novo.', dot: 'bill', accent: 'var(--color-dot-warn)' },
  { key: 'PREPARING', title: 'Preparando', empty: 'Nada no preparo agora.', dot: 'paying', accent: 'var(--color-dot-info)' },
  { key: 'READY', title: 'Pronto', empty: 'Nada esperando entrega.', dot: 'open', accent: 'var(--color-dot-ok)' },
]
/** O botão leva a cor da coluna para onde o pedido vai: começar (azul-violeta), pronto (verde), entregue (neutro). */
const NEXT: Record<Col, { to: OrderStatus; label: string; cls: string }> = {
  RECEIVED: { to: 'PREPARING', label: 'Começar a preparar', cls: 'tp-act-start' },
  PREPARING: { to: 'READY', label: 'Pronto para servir', cls: 'tp-act-ready' },
  READY: { to: 'DELIVERED', label: 'Entregue na mesa', cls: 'tp-act-deliver' },
}
const PREV: Partial<Record<OrderStatus, OrderStatus>> = { PREPARING: 'RECEIVED', READY: 'PREPARING', DELIVERED: 'READY' }

/** `tag`: texto curto ao lado do número do pedido (ex.: "Preparando · 2º da fila"). `printLabel`: de onde sai o papel (Cozinha ou Balcão). */
type OrderCardProps = { o: StaffOrder; now: number; busy: boolean; onMove: (to: OrderStatus) => void; onCancel?: () => void; tag?: string; printLabel?: string; /** O pedido acabou de chegar a esta coluna: o cartão entra com um movimento curto. */ fresh?: boolean }

/** O que muda o desenho do cartão: estado, horários, itens e o minuto mostrado (o relógio anda a cada 30 s, mas o cartão só redesenha quando o minuto muda). */
const cardKey = (p: OrderCardProps) => {
  const o = p.o
  const min = minutesSince(o.status === 'READY' && o.readyAt ? o.readyAt : o.createdAt, p.now)
  return [o.id, o.status, o.preparingAt, o.readyAt, o.sentToKitchenAt, o.canceledAt, o.tabStatus, o.note, o.items.map((i) => `${i.id}:${i.quantity}`).join(','), min, p.busy, p.tag, p.printLabel, !!p.onCancel, !!p.fresh].join('|')
}

/**
 * Cartão de pedido da cozinha e do balcão. Com `memo` (v30): quando um pedido muda, só o cartão dele é redesenhado, não a coluna
 * inteira — num tablet simples, com 20 pedidos na tela, isso deixa a lista lisa. As funções (onMove/onCancel) mudam a cada desenho
 * da tela, mas sempre fazem a mesma coisa para o mesmo pedido, então não entram na comparação.
 */
export const OrderCard = memo(OrderCardView, (a, b) => cardKey(a) === cardKey(b))

function OrderCardView({ o, now, busy, onMove, onCancel, tag, printLabel = 'Cozinha', fresh }: OrderCardProps) {
  const waiting = o.status === 'RECEIVED' || o.status === 'PREPARING'
  const ready = o.status === 'READY'
  // Esperando: tempo desde que o pedido chegou. Pronto: tempo desde que ficou pronto (quanto ele já está esperando o garçom).
  const min = minutesSince(ready && o.readyAt ? o.readyAt : o.createdAt, now)
  const age = waiting || ready ? ageOf(min) : 'ok'
  const next = o.status in NEXT ? NEXT[o.status as Col] : null
  const back = PREV[o.status]
  const printer = usePrinter()
  return (
    <article className={cx('ui-card overflow-hidden rounded-[20px] bg-card p-4', fresh && 'tp-card-in')} style={{ borderLeftWidth: 7, borderLeftColor: barColor(age, ready) }} aria-label={`Pedido ${o.number}, mesa ${o.tableNumber}`}>
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[30px] font-extrabold leading-none tabular-nums">Mesa {pad(o.tableNumber)}</p>
          <p className="mt-1.5 flex flex-wrap gap-x-2 text-[14px] text-muted"><span className="whitespace-nowrap font-semibold text-ink">chegou {timeOf(o.createdAt)}</span><span className="whitespace-nowrap">Pedido {o.number}</span><span className="whitespace-nowrap">{o.deviceLabel}</span></p>
        </div>
        <WaitPill min={min} age={age} prefix={ready ? 'pronto há ' : undefined} title={ready ? 'Tempo desde que ficou pronto' : 'Tempo desde que o pedido chegou'} />
      </header>
      {(tag || (o.status === 'PREPARING' && o.preparingAt)) && (
        <p className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {tag && <span className="rounded-full bg-soft px-2.5 py-0.5 text-[13px] font-bold text-ink">{tag}</span>}
          {o.status === 'PREPARING' && o.preparingAt && <span className="rounded-full bg-info-soft px-2.5 py-0.5 text-[13px] font-bold text-info" title="Tempo desde que a cozinha começou este pedido">no preparo há {waitLabel(minutesSince(o.preparingAt, now))}</span>}
        </p>
      )}

      <OrderItems o={o} />

      {next && (
        <button type="button" className={cx('tp-act mt-4', next.cls)} disabled={busy} onClick={() => onMove(next.to)}>{busy ? 'Enviando…' : next.label}</button>
      )}
      <div className="mt-1.5 flex items-center justify-between gap-x-1">
        <span className="flex flex-wrap items-center">
          {o.status === 'RECEIVED' && <button disabled={busy} onClick={() => onMove('READY')} title="Café simples: já sai pronto" className="min-h-11 rounded-lg px-1.5 text-sm font-semibold text-muted hover:bg-soft hover:text-ink disabled:opacity-50">Já está pronto</button>}
          {back && <button disabled={busy} onClick={() => onMove(back)} title="Voltar o pedido um passo" aria-label="Voltar o pedido um passo" className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm text-muted hover:bg-soft hover:text-ink disabled:opacity-50"><Undo2 className="size-4" aria-hidden /> Voltar</button>}
          <PrintButton label={`Imprimir o pedido ${o.number}`} onClick={() => printer.order(o, printLabel)} />
        </span>
        {onCancel && o.status !== 'DELIVERED' && o.status !== 'CANCELED' && <button disabled={busy} onClick={onCancel} title="Cancelar este pedido" aria-label={`Cancelar o pedido ${o.number}`} className="min-h-11 rounded-lg px-1.5 text-sm text-bad hover:bg-bad-soft disabled:opacity-50">Cancelar</button>}
      </div>
    </article>
  )
}

function RecentRow({ o, busy, onMove }: { o: StaffOrder; busy: boolean; onMove: (to: OrderStatus) => void }) {
  return (
    <li className="ui-card rounded-2xl bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">Mesa {o.tableNumber} <span className="text-sm font-normal text-muted">· pedido {o.number} · {brl(o.totalCents)}</span></p>
        <StatusBadge status={o.status} />
      </div>
      <p className="mt-1 text-sm text-muted">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</p>
      {o.status === 'CANCELED' && o.cancelReason && <p className="mt-1 text-sm text-bad">Motivo: {o.cancelReason}</p>}
      {o.status === 'DELIVERED' && <div className="mt-2"><Button small disabled={busy} onClick={() => onMove('READY')}><Undo2 className="size-4" aria-hidden /> Voltar para pronto</Button></div>}
    </li>
  )
}

/**
 * `kiosk`: a pessoa tem o cargo Cozinha. Tela cheia, sem menu lateral: logo e nome da casa no alto, quem está usando (com o "Trocar") e só os pedidos.
 * A Cozinha não cancela pedido (isso é do balcão): o botão some e o servidor também recusa.
 */
export default function Kitchen({ kiosk }: { kiosk?: TenantInfo }) {
  const toast = useToast()
  const { position } = useCompanyAuth()
  const canCancel = position !== 'KITCHEN'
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
  // Pedido que ainda espera o envio do balcão não é da cozinha: aparece só em "Balcão".
  const orders = (data?.orders ?? []).filter((o) => o.sentToKitchenAt !== null || o.status === 'CANCELED')
  // O relógio grande usa a hora do servidor (a do tablet pode estar errada), no fuso de São Paulo.
  const hhmm = new Date(now).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })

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
  const fresh = useFreshKeys(data?.orders)
  return (
    <>
      <header className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {kiosk && <BrandMark name={kiosk.name} className="size-11" />}
          <div className="min-w-0">
            {kiosk && <p className="truncate text-sm font-semibold text-muted">{kiosk.name}</p>}
            <h1 className="text-3xl font-bold leading-tight md:text-4xl">Cozinha</h1>
          </div>
          <LivePill />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <SoundButton />
          <p className="text-[32px] font-bold leading-none tabular-nums" aria-label={`Agora são ${hhmm}`}>{hhmm}</p>
          {kiosk && <UserCard className="w-full sm:w-64" />}
        </div>
      </header>
      <SegTabs label="O que mostrar" className="mb-4" value={scope} onChange={setScope} options={[['active', 'Em andamento'], ['recent', 'Últimas 12 horas']] as const} />

      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : (
        <>
          {error && <div className="mb-3"><ErrorBox message={`${error} (mostrando a última lista que chegou)`} onRetry={() => void reload()} /></div>}
          {scope === 'active' ? (
            <>
              {/* Celular: uma coluna por vez, com contador. A partir do tablet: as três lado a lado, como um quadro. */}
              <div className="mb-3 md:hidden">
                <SegTabs label="Etapa" className="w-full [&>button]:flex-1 [&>button]:justify-center" value={mobileCol} onChange={setMobileCol} options={COLS.map((c) => [c.key, c.title, byCol(c.key).length] as const)} />
              </div>
              {orders.length === 0 && <Empty><ChefHat className="mx-auto mb-2 size-6" aria-hidden /><p>Cozinha tranquila. Quando uma mesa pedir, o pedido aparece aqui.</p></Empty>}
              {orders.length > 0 && (
                <div className="grid gap-4 md:min-h-[calc(var(--tp-vh)-15rem)] md:grid-cols-3">
                  {COLS.map((c) => {
                    const list = byCol(c.key)
                    const oldest = list[0] ? minutesSince(c.key === 'READY' && list[0].readyAt ? list[0].readyAt : list[0].createdAt, now) : 0
                    return (
                      <section key={c.key} className={cx(mobileCol === c.key ? 'block' : 'hidden', 'md:block md:rounded-[24px] md:border-t-4 md:bg-soft/50 md:p-3')} style={{ borderTopColor: c.accent }} aria-label={c.title}>
                        <h2 className="mb-3 hidden items-center gap-2 px-2 pt-1 text-xl font-bold md:flex"><StateDot state={c.dot} /> {c.title}
                          {list.length > 0 && <span className={cx('text-[13px] font-semibold', ageOf(oldest) === 'late' ? 'text-bad' : 'text-muted')} title="O pedido mais antigo desta coluna">mais antigo {waitLabel(oldest)}</span>}
                          <span className="ml-auto grid min-w-9 place-items-center rounded-full bg-card px-2 text-base font-bold leading-9 tabular-nums">{list.length}</span>
                        </h2>
                        <div className="space-y-3">
                          {list.length === 0 ? <p className="rounded-2xl border border-dashed border-edge/40 px-3 py-8 text-center text-[15px] text-muted">{c.empty}</p> : list.map((o, idx) => (
                            <OrderCard key={o.id} o={o} now={now} busy={busyId === o.id} tag={`${idx + 1}º ${c.key === 'READY' ? 'a levar' : 'da fila'}`} fresh={fresh.has(`${o.id}:${o.status}`)} onMove={(to) => void move(o, to)} onCancel={canCancel ? () => setCancel(o) : undefined} />
                          ))}
                        </div>
                      </section>
                    )
                  })}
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
          askStock={!!cancel.stockTaken}
          onConfirm={async (reason, stockAction) => {
            await api(`/tenant/admin/orders/${cancel.id}/cancel`, { method: 'POST', body: { reason, ...(stockAction ? { stockAction } : {}) } })
            toast(`Pedido ${cancel.number} cancelado.`)
            setCancel(null)
            await reload()
          }}
        />
      )}
    </>
  )
}
