/**
 * Peças da tela de registrar pagamento (e de cobrar na maquininha): feitas para o dedo, no tablet ou na maquininha.
 *
 * - Cada forma de pagamento tem a SUA cor, sempre a mesma: Dinheiro verde, Pix verde-água, Cartão azul, Outro cinza.
 *   A cor ajuda a achar o botão de relance, mas a palavra e o ícone estão sempre ali (ninguém depende só da cor).
 * - O valor é digitado num teclado de números NA TELA (como numa maquininha): o teclado do tablet não sobe e não cobre o botão.
 *   Digitar "3080" mostra R$ 30,80, o jeito que quem trabalha com caixa já conhece. O teclado de verdade também funciona.
 */
import { Banknote, Check, CreditCard, Delete, QrCode, Wallet, type LucideIcon } from 'lucide-react'
import { brl } from '../../../lib/format'
import { cx } from '../../../panel/ui'
import type { PaymentMethod } from './types'

export type ManualMethod = Exclude<PaymentMethod, 'MP_POINT' | 'REWARD'>

export const METHOD_STYLE: Record<ManualMethod, { label: string; hint: string; Icon: LucideIcon; icon: string; on: string }> = {
  CASH: { label: 'Dinheiro', hint: 'Notas e moedas', Icon: Banknote, icon: 'bg-ok-soft text-ok', on: 'border-ok bg-ok-soft/60 ring-2 ring-ok/25' },
  PIX: { label: 'Pix', hint: 'QR Code ou chave', Icon: QrCode, icon: 'bg-[#dcf4f0] text-[#0b6f64]', on: 'border-[#0b6f64] bg-[#e9f8f5] ring-2 ring-[#0b6f64]/25' },
  CARD: { label: 'Cartão', hint: 'Maquininha da casa', Icon: CreditCard, icon: 'bg-info-soft text-info', on: 'border-info bg-info-soft/60 ring-2 ring-info/25' },
  OTHER: { label: 'Outro', hint: 'Vale, voucher, troca', Icon: Wallet, icon: 'bg-soft text-muted', on: 'border-ink bg-soft ring-2 ring-ink/15' },
}

/** Os quatro botões grandes de "como o cliente pagou". */
export function MethodTiles({ value, onChange }: { value: ManualMethod; onChange: (m: ManualMethod) => void }) {
  return (
    <div role="radiogroup" aria-label="Forma de pagamento" className="grid grid-cols-2 gap-2.5">
      {(Object.keys(METHOD_STYLE) as ManualMethod[]).map((m) => {
        const s = METHOD_STYLE[m]
        const on = value === m
        return (
          <button
            key={m} type="button" role="radio" aria-checked={on} onClick={() => onChange(m)}
            className={cx('relative flex min-h-[84px] flex-col items-start justify-center gap-2 rounded-2xl border-2 p-3 text-left transition active:scale-[0.98]', on ? s.on : 'border-line bg-card hover:border-edge')}
          >
            <span className="flex w-full items-center gap-3">
              <span className={cx('grid size-11 shrink-0 place-items-center rounded-xl', s.icon)}><s.Icon className="size-6" aria-hidden /></span>
              <span className="min-w-0">
                <span className="block text-[17px] font-bold leading-tight">{s.label}</span>
                <span className="block text-[12.5px] leading-tight text-muted">{s.hint}</span>
              </span>
            </span>
            {on && <span aria-hidden className="absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-ink text-white ring-2 ring-card"><Check className="size-4" strokeWidth={3} /></span>}
          </button>
        )
      })}
    </div>
  )
}

/** Quanto falta, em letras grandes, com a barra do que já foi pago. */
export function RemainingCard({ totalCents, paidCents, remainingCents, pendingPointCents }: { totalCents: number; paidCents: number; remainingCents: number; pendingPointCents: number }) {
  const pct = totalCents > 0 ? Math.min(100, Math.round((paidCents / totalCents) * 100)) : 0
  return (
    <section aria-label="Quanto falta pagar" className="rounded-3xl bg-soft p-4">
      <p className="text-[14px] font-semibold text-muted">Falta pagar</p>
      <p className="text-[40px] font-bold leading-none tabular-nums" data-testid="remaining">{brl(remainingCents)}</p>
      {paidCents > 0 && (
        <div className="mt-3">
          <div className="h-2.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Quanto da conta já foi pago"><div className="h-full rounded-full bg-ok" style={{ width: `${pct}%` }} /></div>
          <p className="mt-1.5 text-[13.5px] text-muted">Já pago <b className="font-semibold text-ok">{brl(paidCents)}</b> de {brl(totalCents)}</p>
        </div>
      )}
      {pendingPointCents > 0 && <p className="mt-2 rounded-xl bg-warn-soft px-3 py-2 text-[13.5px] font-medium text-warn">{brl(pendingPointCents)} aguardando na maquininha Mercado Pago.</p>}
    </section>
  )
}

const MAX_CENTS = 99_999_999

/** O valor, em letras grandes. É um campo de verdade (o teclado do computador funciona) mas sem teclado do tablet: `inputMode="none"`. */
export function AmountField({ cents, onChange, label, accent }: { cents: number; onChange: (c: number) => void; label: string; accent: string }) {
  return (
    <div>
      <label htmlFor="pay-amount" className="mb-1.5 block text-[15px] font-semibold">{label}</label>
      <input
        id="pay-amount" data-autofocus inputMode="none" autoComplete="off" value={brl(cents)} readOnly
        aria-describedby="pay-amount-hint" style={{ fontSize: 46, outline: 'none' }} // inline: o CSS global de campos (16px) vence as classes do Tailwind
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Tab' || e.key === 'Enter' || e.key === 'Escape') return
          e.preventDefault()
          if (/^\d$/.test(e.key)) onChange(Math.min(MAX_CENTS, cents * 10 + Number(e.key)))
          else if (e.key === 'Backspace') onChange(Math.floor(cents / 10))
          else if (e.key === 'Delete') onChange(0)
        }}
        className={cx('w-full rounded-2xl border-2 border-edge bg-card px-4 py-3 text-center font-bold leading-tight tabular-nums caret-transparent outline-none transition', accent)}
      />
      <p id="pay-amount-hint" className="sr-only">Digite o valor pelos números da tela ou do teclado.</p>
    </div>
  )
}

/** Atalhos de valor: tudo, metade, partes e a parte de cada pessoa. O último tocado fica escuro, enquanto o valor não for mudado no teclado. */
export type Quick = { key: string; label: string; cents: number; note?: string }
export function QuickAmounts({ items, cents, activeKey, onPick }: { items: Quick[]; cents: number; /** Qual atalho foi tocado por último (dois atalhos podem ter o mesmo valor; só o tocado fica escuro). */ activeKey: string | null; onPick: (q: Quick) => void }) {
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Atalhos de valor">
      {items.map((q) => {
        const on = activeKey === q.key && q.cents === cents
        return (
          <button
            key={q.key} type="button" onClick={() => onPick(q)} aria-pressed={on}
            className={cx('min-h-11 rounded-full border px-4 text-[14.5px] font-semibold transition active:scale-[0.97]', on ? 'border-ink bg-ink text-white' : 'border-edge bg-card text-ink hover:bg-soft')}
          >{q.label}</button>
        )
      })}
    </div>
  )
}

/** Teclado de números: 3 colunas, teclas grandes. "Limpar" zera; a seta apaga o último número. */
export function Keypad({ cents, onChange }: { cents: number; onChange: (c: number) => void }) {
  const key = 'min-h-[56px] rounded-2xl bg-soft text-[24px] font-semibold tabular-nums transition active:scale-[0.96] active:bg-line'
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Teclado de números">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} type="button" className={key} onClick={() => onChange(Math.min(MAX_CENTS, cents * 10 + Number(d)))}>{d}</button>)}
      <button type="button" className={cx(key, 'text-[15px] font-bold text-bad')} onClick={() => onChange(0)}>Limpar</button>
      <button type="button" className={key} onClick={() => onChange(Math.min(MAX_CENTS, cents * 10))}>0</button>
      <button type="button" aria-label="Apagar o último número" className={cx(key, 'grid place-items-center')} onClick={() => onChange(Math.floor(cents / 10))}><Delete className="size-6" aria-hidden /></button>
    </div>
  )
}

/** O que vai acontecer com este valor: passa do que falta (vermelho), fecha a conta (verde) ou deixa um resto (neutro). */
export function AfterNote({ cents, available, remainingCents }: { cents: number; available: number; remainingCents: number }) {
  if (cents < 1) return <p className="rounded-xl bg-soft px-3.5 py-2.5 text-[14.5px] text-muted">Digite o valor que o cliente pagou.</p>
  if (cents > available) return <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-[14.5px] font-semibold text-bad">Passa do que falta registrar ({brl(available)}).</p>
  const rest = remainingCents - cents
  return rest <= 0
    ? <p className="flex items-center gap-2 rounded-xl bg-ok-soft px-3.5 py-2.5 text-[14.5px] font-semibold text-ok"><Check className="size-5 shrink-0" aria-hidden /> Com este valor a conta fica paga e a mesa é liberada.</p>
    : <p className="rounded-xl bg-soft px-3.5 py-2.5 text-[14.5px]">Depois deste pagamento ainda falta <b className="font-semibold tabular-nums">{brl(rest)}</b>.</p>
}
