import { BellRing, Check, Copy, Star, Wifi } from 'lucide-react'
import { useState } from 'react'
import { ApiError, api, errMsg } from '../../lib/api'
import { brl, timeAgo } from '../../lib/format'
import { Badge, Button, Empty, ErrorBox, Modal, Textarea, cx, useToast } from '../../panel/ui'
import type { OrderStatus, TabOrder } from './types'
import type { TableApi } from './useTable'

const STATUS: Record<OrderStatus, { label: string; tone: 'brand' | 'warn' | 'ok' | 'neutral' | 'bad' }> = {
  RECEIVED: { label: 'Recebido', tone: 'brand' },
  PREPARING: { label: 'Preparando', tone: 'warn' },
  READY: { label: 'Pronto', tone: 'ok' },
  DELIVERED: { label: 'Entregue', tone: 'neutral' },
  CANCELED: { label: 'Cancelado', tone: 'bad' },
}

/** Copia para a área de transferência. Em páginas http (sem permissão do navegador) usa o plano B antigo. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true }
  } catch { /* cai no plano B */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

function OrderCard({ o }: { o: TabOrder }) {
  const s = STATUS[o.status]
  const canceled = o.status === 'CANCELED'
  return (
    <li className="rounded-2xl border border-line bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-display text-lg font-semibold">Pedido {o.number}</p>
          <p className="text-xs text-muted">{o.mine ? 'Você' : o.deviceLabel} · {timeAgo(o.createdAt)}</p>
        </div>
        <Badge tone={s.tone}>{s.label}</Badge>
      </div>
      <ul className={cx('mt-3 space-y-2', canceled && 'opacity-60')}>
        {o.items.map((i) => (
          <li key={i.id} className="flex justify-between gap-3 text-[15px]">
            <div className="min-w-0">
              <p className={cx(canceled && 'line-through')}>{i.quantity}× {i.name}</p>
              {i.choices.length > 0 && <p className="text-sm text-muted">{i.choices.map((c) => c.name).join(', ')}</p>}
              {i.note && <p className="text-sm italic text-muted">“{i.note}”</p>}
            </div>
            <span className={cx('shrink-0 tabular-nums', canceled && 'line-through')}>{brl(i.unitPriceCents * i.quantity)}</span>
          </li>
        ))}
      </ul>
    </li>
  )
}

function Stars({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div role="radiogroup" aria-label="Sua nota" className="flex gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} ${n === 1 ? 'estrela' : 'estrelas'}`} onClick={() => onChange(n)} className="grid size-12 place-items-center rounded-xl hover:bg-soft">
          <Star className={cx('size-8 transition', n <= value ? 'fill-[#d9a441] text-[#d9a441]' : 'text-line')} />
        </button>
      ))}
    </div>
  )
}

export default function TabSheet({ table, onClose, onOrderMore }: { table: TableApi; onClose: () => void; onOrderMore: () => void }) {
  const toast = useToast()
  const { state } = table
  const tab = state?.tab ?? null
  const [busy, setBusy] = useState<'bill' | 'reopen' | 'review' | null>(null)
  const [confirmBill, setConfirmBill] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')

  if (!state) return null
  const orders = tab ? [...tab.orders].sort((a, b) => b.number - a.number) : []
  const live = orders.filter((o) => o.status !== 'CANCELED')

  async function run(kind: 'bill' | 'reopen') {
    setBusy(kind)
    setError(null)
    try {
      await table.act(kind === 'bill' ? '/bill' : '/reopen')
      setConfirmBill(false)
      if (kind === 'reopen') onOrderMore()
    } catch (e) {
      if (e instanceof ApiError && e.code && ['TAB_CHANGED', 'PAYING', 'NOT_JOINED'].includes(e.code)) await table.enter()
      setError(errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  async function sendReview() {
    if (!table.base || rating < 1) return
    setBusy('review')
    setError(null)
    try {
      await api(`${table.base}/review`, { method: 'POST', body: { rating, ...(comment.trim() ? { comment: comment.trim() } : {}) } })
      toast('Avaliação enviada. Obrigado!')
      await table.refresh()
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ALREADY_REVIEWED') await table.refresh()
      setError(errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal title={`Mesa ${state.table.number} · comanda`} onClose={onClose}>
      <div className="space-y-5">
        {state.phase === 'PAYING' && (
          <div className="rounded-2xl bg-warn-soft p-4 text-warn" role="status">
            <p className="font-display text-xl font-semibold">Aguardando pagamento</p>
            <p className="mt-1 text-sm">Um atendente está cuidando do pagamento da mesa. Não é preciso fazer nada aqui.</p>
          </div>
        )}
        {state.phase === 'BILL_REQUESTED' && (
          <div className="rounded-2xl bg-brand-soft p-4" role="status">
            <p className="font-display text-xl font-semibold text-brand-dark">Comanda encerrada</p>
            <p className="mt-1 text-sm text-ink/80">Um atendente vai levar a conta até a mesa. Mudou de ideia?</p>
            <Button className="mt-3" loading={busy === 'reopen'} onClick={() => void run('reopen')}>Quero pedir mais</Button>
          </div>
        )}
        {state.phase === 'PAID' && (
          <div className="rounded-2xl bg-ok-soft p-4 text-ok" role="status">
            <p className="font-display text-xl font-semibold">Comanda paga. Obrigado pela visita!</p>
          </div>
        )}
        {state.phase === 'CANCELED' && <ErrorBox message="Esta comanda foi cancelada. Se foi engano, fale com um atendente." />}

        {orders.length === 0 ? (
          <Empty>{state.phase === 'AWAITING_STAFF' ? 'Chame um atendente para abrir a sua mesa.' : 'Nenhum pedido ainda. Escolha algo no cardápio.'}</Empty>
        ) : (
          <ul className="space-y-3">{orders.map((o) => <OrderCard key={o.id} o={o} />)}</ul>
        )}

        {tab && live.length > 0 && (
          <dl className="space-y-1.5 rounded-2xl bg-soft p-4 text-[15px]">
            <div className="flex justify-between"><dt className="text-muted">Itens</dt><dd className="tabular-nums">{brl(tab.subtotalCents)}</dd></div>
            {tab.serviceFeeBps > 0 && <div className="flex justify-between"><dt className="text-muted">Taxa de serviço ({(tab.serviceFeeBps / 100).toLocaleString('pt-BR')}%)</dt><dd className="tabular-nums">{brl(tab.serviceFeeCents)}</dd></div>}
            <div className="flex items-baseline justify-between border-t border-line pt-2"><dt className="font-medium">Total da mesa</dt><dd className="font-display text-2xl font-semibold tabular-nums">{brl(tab.totalCents)}</dd></div>
            {tab.paidCents > 0 && <div className="flex justify-between text-ok"><dt>Já pago</dt><dd className="tabular-nums">− {brl(tab.paidCents)}</dd></div>}
            {tab.paidCents > 0 && state.phase !== 'PAID' && <div className="flex justify-between font-medium"><dt>Falta pagar</dt><dd className="tabular-nums">{brl(tab.remainingCents)}</dd></div>}
          </dl>
        )}

        {state.wifi && state.phase !== 'CANCELED' && (
          <div className="rounded-2xl border border-line p-4">
            <p className="flex items-center gap-2 font-medium"><Wifi className="size-4 text-brand" aria-hidden /> Wi-Fi da casa</p>
            <dl className="mt-2 space-y-2 text-[15px]">
              <div className="flex items-center justify-between gap-3"><dt className="text-muted">Rede</dt><dd className="flex items-center gap-2 font-medium">{state.wifi.name}<CopyBtn text={state.wifi.name} what="Nome da rede" /></dd></div>
              {state.wifi.password && <div className="flex items-center justify-between gap-3"><dt className="text-muted">Senha</dt><dd className="flex items-center gap-2 font-mono font-medium">{state.wifi.password}<CopyBtn text={state.wifi.password} what="Senha" /></dd></div>}
            </dl>
          </div>
        )}

        {state.phase === 'PAID' && state.review && (
          state.review.reviewed ? (
            <p className="flex items-center gap-2 rounded-2xl bg-soft p-4 text-sm text-muted"><Check className="size-4 text-ok" aria-hidden /> Você já avaliou esta visita. Obrigado!</p>
          ) : state.review.canReview ? (
            <div className="space-y-3 rounded-2xl border border-line p-4">
              <p className="font-display text-lg font-semibold">Como foi a sua visita?</p>
              <Stars value={rating} onChange={setRating} />
              <Textarea value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} placeholder="Quer contar mais? (opcional)" className="min-h-20" aria-label="Comentário" />
              <Button variant="primary" className="w-full" disabled={rating < 1} loading={busy === 'review'} onClick={() => void sendReview()}>Enviar avaliação</Button>
            </div>
          ) : null
        )}

        {error && <ErrorBox message={error} />}

        {state.phase === 'OPEN' && live.length > 0 && (
          confirmBill ? (
            <div className="space-y-3 rounded-2xl border border-brand/40 bg-brand-soft p-4">
              <p className="font-medium">Encerrar a comanda?</p>
              <p className="text-sm text-ink/80">Você não poderá fazer novos pedidos, a menos que toque em “Quero pedir mais”. Um atendente vai trazer a conta.</p>
              <div className="flex gap-2">
                <Button variant="primary" className="flex-1" loading={busy === 'bill'} onClick={() => void run('bill')}>Sim, encerrar</Button>
                <Button className="flex-1" onClick={() => setConfirmBill(false)}>Voltar</Button>
              </div>
            </div>
          ) : (
            <Button className="h-12 w-full text-base" onClick={() => setConfirmBill(true)}>Encerrar comanda</Button>
          )
        )}
      </div>
    </Modal>
  )
}

function CopyBtn({ text, what }: { text: string; what: string }) {
  const toast = useToast()
  return (
    <button type="button" aria-label={`Copiar ${what.toLowerCase()}`} onClick={async () => { const ok = await copyText(text); toast(ok ? `${what} copiada.` : 'Não consegui copiar. Segure o texto para copiar.', ok ? 'ok' : 'bad') }} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-soft"><Copy className="size-4" /></button>
  )
}

/** Botão do sino: chama o garçom. Mostra "Garçom chamado" enquanto houver um chamado aberto na mesa. */
export function BellButton({ table }: { table: TableApi }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const bell = table.state?.bell
  if (!bell || !table.base) return null
  const open = bell.open
  return (
    <button
      type="button"
      disabled={busy || open}
      aria-label={open ? 'Garçom chamado' : 'Chamar o garçom'}
      onClick={async () => {
        setBusy(true)
        try {
          await api(`${table.base}/bell`, { method: 'POST' })
          await table.refresh()
          toast('Pronto! O garçom foi avisado.')
        } catch (e) {
          toast(errMsg(e), 'bad')
        } finally {
          setBusy(false)
        }
      }}
      className={cx('inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition', open ? 'bg-ok-soft text-ok' : 'bg-card text-ink ring-1 ring-line hover:bg-soft')}
    >
      {open ? <Check className="size-4" aria-hidden /> : <BellRing className="size-4" aria-hidden />}
      {open ? 'Garçom chamado' : 'Chamar garçom'}
    </button>
  )
}
