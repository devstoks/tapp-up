/**
 * O que a pessoa do caixa precisa ver ao registrar um pagamento, sem sair da tela: o que foi consumido e quanto cada um deve
 * (a divisão), o que já foi pago e de que jeito, e — quando o cliente paga em dinheiro — o troco.
 * Tudo vem da comanda; nada aqui é calculado por regra nova (o troco é só uma conta de ajuda e não é gravado).
 */
import { Check, Coins } from 'lucide-react'
import { brl, dateTime } from '../../../lib/format'
import { Badge, cx } from '../../../panel/ui'
import { METHOD_LABEL, PAYMENT_LABEL, PAYMENT_TONE, choicesLine } from './parts'
import type { TabMember, TabPayment } from './types'

export type PayContext = {
  members: TabMember[]
  payments: TabPayment[]
  subtotalCents: number
  serviceFeeCents: number
  serviceFeeBps: number
}

const H = 'mb-2 text-[15px] font-semibold'

/** Itens consumidos, por pessoa, com o total que cada uma deve (a parte dela na taxa já está dentro). */
export function ConsumedList({ ctx, totalCents }: { ctx: PayContext; totalCents: number }) {
  const people = ctx.members.filter((m) => m.items.length > 0)
  return (
    <section aria-label="Itens consumidos">
      <h3 className={H}>Itens consumidos</h3>
      {people.length === 0 ? <p className="rounded-xl bg-soft px-3 py-4 text-center text-sm text-muted">Nenhum item na comanda.</p> : (
        <ul className="space-y-2.5">
          {people.map((m) => (
            <li key={m.key} className="rounded-2xl bg-soft p-3">
              <div className="flex items-baseline justify-between gap-2">
                <p className="min-w-0 truncate text-[15px] font-semibold">{m.name}</p>
                <p className="shrink-0 text-[15px] font-bold tabular-nums" title="Parte desta pessoa, com a taxa de serviço">{brl(m.totalCents)}</p>
              </div>
              <ul className="mt-1 space-y-0.5">
                {m.items.map((i) => (
                  <li key={i.id} className="flex items-baseline justify-between gap-2 text-[13.5px] text-muted">
                    <span className="min-w-0">{i.quantity}× {i.name}{i.choices.length > 0 && <span className="opacity-80"> ({choicesLine(i.choices)})</span>}</span>
                    <span className="shrink-0 tabular-nums">{brl(i.totalCents)}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <dl className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
        <div className="flex justify-between gap-3"><dt className="text-muted">Itens</dt><dd className="tabular-nums">{brl(ctx.subtotalCents)}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">{ctx.serviceFeeBps === 0 ? 'Taxa de serviço (retirada)' : `Taxa de serviço (${ctx.serviceFeeBps / 100}%)`}</dt><dd className="tabular-nums">{brl(ctx.serviceFeeCents)}</dd></div>
        <div className="flex justify-between gap-3 text-base font-bold"><dt>Total da conta</dt><dd className="tabular-nums">{brl(totalCents)}</dd></div>
      </dl>
    </section>
  )
}

/** O que já entrou (ou está esperando a maquininha), forma por forma. Pagamento desfeito ou recusado fica de fora: não conta. */
export function PaidList({ payments }: { payments: TabPayment[] }) {
  const live = payments.filter((p) => p.status === 'APPROVED' || p.status === 'PENDING')
  if (live.length === 0) return null
  return (
    <section aria-label="Pagamentos já registrados">
      <h3 className={H}>Já registrado</h3>
      <ul className="space-y-1.5">
        {live.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-[14.5px] font-semibold">{METHOD_LABEL[p.method]}{p.note ? <span className="font-normal text-muted"> · {p.note}</span> : ''}</p>
              <p className="text-[12.5px] text-muted">{dateTime(p.approvedAt ?? p.createdAt)}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[15px] font-bold tabular-nums">{brl(p.amountCents)}</p>
              {p.status === 'PENDING' && <Badge tone={PAYMENT_TONE[p.status]}>{PAYMENT_LABEL[p.status]}</Badge>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Notas que fazem sentido oferecer para este valor: as três menores, entre as comuns, que cobrem o que vai ser cobrado. */
const NOTES = [10_00, 20_00, 50_00, 100_00, 200_00]
export const notesFor = (cents: number) => NOTES.filter((n) => n > cents).slice(0, 3)

/** Dinheiro: "o cliente entregou" e o troco. `given` nulo = valor exato. */
export function CashChange({ cents, given, onGiven }: { cents: number; given: number | null; onGiven: (v: number | null) => void }) {
  if (cents < 1) return null
  const options = notesFor(cents)
  const change = given !== null && given > cents ? given - cents : 0
  return (
    <section aria-label="Troco" className="rounded-2xl border border-ok/30 bg-ok-soft/40 p-3">
      <div className="flex items-center justify-between gap-3" aria-live="polite">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Coins className="size-4 text-ok" aria-hidden /> Troco</h3>
        <span className={cx('text-[28px] font-bold leading-none tabular-nums', change > 0 ? 'text-ok' : 'text-muted')} data-testid="change">{brl(change)}</span>
      </div>
      <p className="mb-1.5 mt-2 text-[13px] font-medium text-muted">Cliente entregou</p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Valor entregue pelo cliente">
        {[{ key: 'exact', label: 'Exato', v: null as number | null }, ...options.map((n) => ({ key: String(n), label: brl(n), v: n as number | null }))].map((o) => {
          const on = given === o.v
          return (
            <button key={o.key} type="button" aria-pressed={on} onClick={() => onGiven(o.v)} className={cx('inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[14px] font-semibold transition active:scale-[0.97]', on ? 'border-ink bg-ink text-white' : 'border-edge bg-card text-ink hover:bg-soft')}>
              {on && <Check className="size-4" aria-hidden />}{o.label}
            </button>
          )
        })}
      </div>
      <p className="mt-2 text-[12px] leading-snug text-muted">O sistema registra {brl(cents)}; o troco é só uma conta de ajuda.</p>
    </section>
  )
}
