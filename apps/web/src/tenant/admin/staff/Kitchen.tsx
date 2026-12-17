import { ChefHat, FileText, Undo2, Utensils } from 'lucide-react'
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
import { LivePill, ReasonModal, SoundButton, StatusBadge, choicesLine, minutesSince, useServerClock, waitLabel } from './parts'
import type { OrderStatus, StaffOrder } from './types'

type Col = 'RECEIVED' | 'PREPARING' | 'READY'
/** As três colunas do quadro: Novos (âmbar), Preparando (azul), Pronto (verde), as mesmas cores dos estados no resto do painel. */
const COLS: { key: Col; title: string; empty: string; dot: UiState; tint: string }[] = [
  { key: 'RECEIVED', title: 'Novos', empty: 'Nenhum pedido novo.', dot: 'bill', tint: 'bg-[#e9e9ee]' },
  { key: 'PREPARING', title: 'Preparando', empty: 'Nada no preparo agora.', dot: 'paying', tint: 'bg-info-soft/70' },
  { key: 'READY', title: 'Pronto', empty: 'Nada esperando entrega.', dot: 'open', tint: 'bg-ok-soft/70' },
]
const NEXT: Record<Col, { to: OrderStatus; label: string; cls: string }> = {
  // Preto para começar, azul para "pronto" (um tom que passa de 4,5:1 com letra branca) e branco com letra verde para entregar.
  RECEIVED: { to: 'PREPARING', label: 'Começar a preparar', cls: '' },
  PREPARING: { to: 'READY', label: 'Pronto para servir', cls: '!bg-[#0a6cff] hover:!bg-[#0058d6]' },
  READY: { to: 'DELIVERED', label: 'Entregue na mesa', cls: '!bg-soft !text-ok hover:!bg-[#e8e8ed]' },
}
const PREV: Partial<Record<OrderStatus, OrderStatus>> = { PREPARING: 'RECEIVED', READY: 'PREPARING', DELIVERED: 'READY' }

/** Cor do tempo de espera: cinza até 7 min, âmbar a partir de 8, vermelho a partir de 15. */
const waitTone = (min: number) => (min >= 15 ? 'bg-bad-soft text-bad' : min >= 8 ? 'bg-warn-soft text-warn' : 'bg-soft text-muted')

/** Mesa como no Salão: "7" vira "07". */
const pad = (n: string) => (/^\d$/.test(n) ? `0${n}` : n)

/** `tag`: texto curto ao lado do número do pedido (ex.: "Preparando · 2º da fila"). `printLabel`: de onde sai o papel (Cozinha ou Balcão). */
type OrderCardProps = { o: StaffOrder; now: number; busy: boolean; onMove: (to: OrderStatus) => void; onCancel?: () => void; tag?: string; printLabel?: string }

/** O que muda o desenho do cartão: estado, horários, itens e o minuto mostrado (o relógio anda a cada 30 s, mas o cartão só redesenha quando o minuto muda). */
const cardKey = (p: OrderCardProps) => {
  const o = p.o
  const min = minutesSince(o.status === 'READY' && o.readyAt ? o.readyAt : o.createdAt, p.now)
  return [o.id, o.status, o.preparingAt, o.readyAt, o.sentToKitchenAt, o.canceledAt, o.tabStatus, o.note, o.items.map((i) => `${i.id}:${i.quantity}`).join(','), min, p.busy, p.tag, p.printLabel, !!p.onCancel].join('|')
}

/**
 * Cartão de pedido da cozinha e do balcão. Com `memo` (v30): quando um pedido muda, só o cartão dele é redesenhado, não a coluna
 * inteira — num tablet simples, com 20 pedidos na tela, isso deixa a lista lisa. As funções (onMove/onCancel) mudam a cada desenho
 * da tela, mas sempre fazem a mesma coisa para o mesmo pedido, então não entram na comparação.
 */
export const OrderCard = memo(OrderCardView, (a, b) => cardKey(a) === cardKey(b))

function OrderCardView({ o, now, busy, onMove, onCancel, tag, printLabel = 'Cozinha' }: OrderCardProps) {
  const waiting = o.status === 'RECEIVED' || o.status === 'PREPARING'
  // Esperando: tempo desde que o pedido chegou. Pronto: tempo desde que ficou pronto (quanto ele já está esperando o garçom).
  const min = minutesSince(o.status === 'READY' && o.readyAt ? o.readyAt : o.createdAt, now)
  const next = o.status in NEXT ? NEXT[o.status as Col] : null
  const back = PREV[o.status]
  const printer = usePrinter()
  return (
    <article className="ui-card rounded-[20px] bg-card p-4" aria-label={`Pedido ${o.number}, mesa ${o.tableNumber}`}>
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xl font-bold leading-tight">Mesa {pad(o.tableNumber)}</p>
          <p className="text-sm text-muted">Pedido {o.number} · {o.deviceLabel}</p>
          {tag && <p className="mt-1 inline-block rounded-full bg-soft px-2.5 py-0.5 text-[13px] font-semibold text-ink">{tag}</p>}
        </div>
        <span className={cx('shrink-0 rounded-full px-3 py-1 text-sm font-bold tabular-nums', waiting ? waitTone(min) : 'bg-soft text-muted')} title={o.status === 'READY' ? 'Tempo desde que ficou pronto' : 'Tempo desde que o pedido chegou'}>
          {waitLabel(min)}
        </span>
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

      {next && (
        <Button variant="primary" className={cx('mt-4 min-h-[54px] w-full text-base font-bold', next.cls)} loading={busy} onClick={() => onMove(next.to)}>{next.label}</Button>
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
                <div className="grid gap-4 md:min-h-[calc(100dvh-15rem)] md:grid-cols-3">
                  {COLS.map((c) => (
                    <section key={c.key} className={cx(mobileCol === c.key ? 'block' : 'hidden', 'md:block md:rounded-[28px] md:p-3', c.tint)} aria-label={c.title}>
                      <h2 className="mb-3 hidden items-center gap-2 px-2 pt-1 text-lg font-bold md:flex"><StateDot state={c.dot} /> {c.title} <span className="ml-auto grid min-w-8 place-items-center rounded-full bg-card px-2 text-sm font-bold leading-8 tabular-nums">{byCol(c.key).length}</span></h2>
                      <div className="space-y-3">
                        {byCol(c.key).length === 0 ? <p className="rounded-2xl border border-dashed border-edge/40 px-3 py-8 text-center text-[15px] text-muted">{c.empty}</p> : byCol(c.key).map((o) => (
                          <OrderCard key={o.id} o={o} now={now} busy={busyId === o.id} onMove={(to) => void move(o, to)} onCancel={canCancel ? () => setCancel(o) : undefined} />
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
