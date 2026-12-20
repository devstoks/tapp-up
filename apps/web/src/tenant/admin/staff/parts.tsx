import { Bell, BellOff, SlidersHorizontal, Wifi, WifiOff } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Badge, Button, ErrorBox, Field, Modal, Switch, Textarea } from '../../../panel/ui'
import { useLive } from './live'
import { SOUND_KINDS } from './sound'
import type { OrderStatus, PaymentMethod, PaymentStatus, StaffChoice, TabStatus } from './types'

export const ORDER_LABEL: Record<OrderStatus, string> = { RECEIVED: 'Recebido', PREPARING: 'Preparando', READY: 'Pronto', DELIVERED: 'Entregue', CANCELED: 'Cancelado' }
/** Mesmas cores do quadro da Cozinha: Novos (âmbar), Preparando (azul), Pronto (verde). */
export const ORDER_TONE: Record<OrderStatus, 'info' | 'warn' | 'ok' | 'neutral' | 'bad'> = { RECEIVED: 'warn', PREPARING: 'info', READY: 'ok', DELIVERED: 'neutral', CANCELED: 'bad' }

export const TAB_LABEL: Record<TabStatus, string> = { OPEN: 'Aberta', BILL_REQUESTED: 'Pediu a conta', PAYING: 'Em pagamento', PAID: 'Paga', CANCELED: 'Cancelada' }
export const TAB_TONE: Record<TabStatus, 'info' | 'warn' | 'ok' | 'neutral' | 'bad'> = { OPEN: 'ok', BILL_REQUESTED: 'warn', PAYING: 'info', PAID: 'ok', CANCELED: 'bad' }

export const METHOD_LABEL: Record<PaymentMethod, string> = { CASH: 'Dinheiro', PIX: 'Pix', CARD: 'Cartão (maquininha da casa)', MP_POINT: 'Maquininha Mercado Pago', OTHER: 'Outro', REWARD: 'Prêmio da fidelidade' }
export const PAYMENT_LABEL: Record<PaymentStatus, string> = { PENDING: 'Aguardando', APPROVED: 'Aprovado', REJECTED: 'Recusado', CANCELED: 'Cancelado', REFUNDED: 'Estornado' }
export const PAYMENT_TONE: Record<PaymentStatus, 'brand' | 'warn' | 'ok' | 'neutral' | 'bad'> = { PENDING: 'warn', APPROVED: 'ok', REJECTED: 'bad', CANCELED: 'neutral', REFUNDED: 'bad' }

export const StatusBadge = ({ status }: { status: OrderStatus }) => <Badge tone={ORDER_TONE[status]}>{ORDER_LABEL[status]}</Badge>

/** "Grande, Chantilly" — as escolhas de um item numa linha só. */
export const choicesLine = (c: StaffChoice[]) => c.map((x) => x.name).join(', ')

/**
 * Relógio do SERVIDOR. A API devolve `now`; usar a hora do tablet faria "há 3 min" mentir se o relógio dele estiver errado
 * (cozinha com tablet velho, fuso trocado...). Guardamos só a diferença e ela vale até a próxima resposta.
 */
export function useServerClock(serverNow: number | undefined, everyMs = 30_000) {
  const offset = useRef(0)
  const [, tick] = useState(0)
  if (serverNow !== undefined) offset.current = serverNow - Date.now()
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), everyMs)
    return () => window.clearInterval(t)
  }, [everyMs])
  return () => Date.now() + offset.current
}

/** Minutos desde `iso`, a partir do relógio do servidor. */
export const minutesSince = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000))
export const waitLabel = (min: number) => (min < 1 ? 'agora' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`)

/** Mostra se a tela está recebendo ao vivo. Se cair, avisa: a equipe precisa saber que a tela pode estar atrasada. */
export function LivePill() {
  const { connected } = useLive()
  return connected ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-ok-soft px-2.5 py-1 text-xs font-medium text-ok" role="status"><Wifi className="size-3.5" aria-hidden /> Ao vivo</span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-2.5 py-1 text-xs font-medium text-warn" role="status"><WifiOff className="size-3.5" aria-hidden /> Reconectando… atualizando a cada 15 s</span>
  )
}

/**
 * Som deste aparelho: o sino liga/desliga tudo; ao lado, um botão abre a lista de avisos para escolher quais tocam (pedido novo,
 * chamado de garçom, cliente na mesa, pedido de conta, pedido pronto). A escolha vale só para ESTE aparelho.
 * Só ícones (44 px+), mas com nome para leitor de tela e dica ao passar o dedo/mouse.
 */
export function SoundButton() {
  const { soundOn, toggleSound, kindsOff, toggleKind } = useLive()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const label = soundOn ? 'Som dos avisos ligado. Tocar para desligar' : 'Som dos avisos desligado. Tocar para ligar'

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  return (
    <div ref={box} className="relative flex items-center gap-2">
      <button
        type="button" onClick={() => void toggleSound()} aria-pressed={soundOn} aria-label={label} title={label}
        className={`grid size-12 place-items-center rounded-2xl bg-card shadow-[var(--adm-shadow)] transition hover:bg-soft ${soundOn ? 'text-ink' : 'text-muted'}`}
      >
        {soundOn ? <Bell className="size-5" aria-hidden /> : <BellOff className="size-5" aria-hidden />}
      </button>
      <button
        type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="dialog" aria-label="Escolher quais avisos tocam neste aparelho" title="Escolher quais avisos tocam neste aparelho"
        className="grid size-12 place-items-center rounded-2xl bg-card text-muted shadow-[var(--adm-shadow)] transition hover:bg-soft hover:text-ink"
      >
        <SlidersHorizontal className="size-5" aria-hidden />
      </button>
      {open && (
        <div role="dialog" aria-label="Avisos com som" className="absolute right-0 top-14 z-30 w-[min(20rem,calc(100vw-2rem))] rounded-2xl border border-edge bg-card p-4 shadow-[var(--adm-shadow)]">
          <p className="font-semibold">Avisos com som</p>
          <p className="mt-0.5 text-sm text-muted">Vale só para este aparelho. {soundOn ? '' : 'O sino está desligado: ligue-o para ouvir.'}</p>
          <ul className="mt-3 space-y-1">
            {SOUND_KINDS.map((k) => {
              const on = !kindsOff.includes(k.kind)
              return (
                <li key={k.kind} className="flex items-center justify-between gap-3 rounded-xl px-1 py-2">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold leading-tight">{k.label}</p>
                    <p className="text-sm text-muted">{k.hint}</p>
                  </div>
                  <Switch checked={on} onChange={() => toggleKind(k.kind)} label={`${k.label}: ${on ? 'toca' : 'silenciado'}`} />
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

/** Pede um motivo (cancelar pedido, comanda, pagamento). Os atalhos poupam digitar no celular com a mão ocupada. */
export type CancelStock = 'RETURN' | 'LOSS'

export function ReasonModal({ title, intro, confirm, quick, danger = true, askStock, onClose, onConfirm }: {
  title: string; intro?: string; confirm: string; quick?: string[]; danger?: boolean
  /** Cancelamento de pedido que a cozinha já começou: pergunta o que fazer com os insumos (voltam ao estoque ou viram perda). */
  askStock?: boolean
  onClose: () => void; onConfirm: (reason: string, stockAction?: CancelStock) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [stock, setStock] = useState<CancelStock | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!reason.trim()) return setError('Escreva o motivo (ou toque num dos atalhos).')
    if (askStock && !stock) return setError('Escolha o que fazer com os ingredientes: voltar ao estoque ou lançar como perda.')
    setBusy(true)
    setError(null)
    try { await onConfirm(reason.trim(), askStock ? stock ?? undefined : undefined) } catch (err) { setError(err instanceof Error ? err.message : 'Algo deu errado.'); setBusy(false) }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {intro && <p className="text-sm text-muted">{intro}</p>}
        {quick && (
          <div className="flex flex-wrap gap-2">
            {quick.map((q) => <button key={q} type="button" onClick={() => setReason(q)} className={`rounded-full border px-3 py-1.5 text-sm ${reason === q ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted hover:bg-soft'}`}>{q}</button>)}
          </div>
        )}
        <Field label="Motivo">{(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} className="!min-h-20" />}</Field>
        {askStock && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-ink">A cozinha já gastou ingredientes. O que fazer com eles?</legend>
            {([
              ['RETURN', 'Voltar para o estoque', 'O pedido não chegou a ser feito. Os ingredientes voltam ao saldo.'],
              ['LOSS', 'Foi perdido', 'O pedido já estava feito (ou em preparo). O saldo não volta e o gasto vira perda "pedido cancelado".'],
            ] as const).map(([v, label, hint]) => (
              <label key={v} className={`flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 ${stock === v ? 'border-brand bg-brand-soft' : 'border-line hover:bg-soft'}`}>
                <input type="radio" name="stock-action" value={v} checked={stock === v} onChange={() => { setStock(v); setError(null) }} className="mt-1 size-4 accent-[var(--tp-brand,currentColor)]" />
                <span><span className="block text-[15px] font-semibold text-ink">{label}</span><span className="block text-sm text-muted">{hint}</span></span>
              </label>
            ))}
          </fieldset>
        )}
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Voltar</Button><Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy}>{confirm}</Button></div>
      </form>
    </Modal>
  )
}

/**
 * Botões de AÇÃO de verdade (borda e fundo visíveis, 48px de altura) para o painel no tablet e na maquininha.
 * Antes várias ações eram só texto sublinhado, difícil de acertar com o dedo e de reconhecer como botão.
 */
export const BTN_ACTION = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border px-4 text-[15px] font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50'
export const BTN_ACTION_NEUTRAL = `${BTN_ACTION} border-edge bg-card text-ink hover:bg-soft`
export const BTN_ACTION_DANGER = `${BTN_ACTION} border-bad/40 bg-bad-soft/60 text-bad hover:bg-bad-soft`
