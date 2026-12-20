/**
 * Peças do cartão de pedido da Cozinha e do Balcão, para os dois lerem do mesmo jeito: de relance, de longe, com a mão ocupada.
 *  - A MESA é o maior texto do cartão; o tempo de espera vem logo ao lado, numa pílula com relógio (a cor sozinha nunca diz o atraso:
 *    a palavra "atrasado" aparece junto).
 *  - Uma barra na lateral muda de cor com a espera (neutra → âmbar a partir de 8 min → vermelha a partir de 15).
 *  - A quantidade vem num quadrado escuro; recado do cliente e observação do item aparecem em destaque, porque é o que erra o prato.
 */
import { Clock, FileText } from 'lucide-react'
import { useRef } from 'react'
import { cx } from '../../../panel/ui'
import { choicesLine, waitLabel } from './parts'
import type { StaffOrder } from './types'

/** Mesa como no Salão: "7" vira "07". */
export const pad = (n: string) => (/^\d$/.test(n) ? `0${n}` : n)

export type Age = 'ok' | 'warn' | 'late'
export const ageOf = (min: number): Age => (min >= 15 ? 'late' : min >= 8 ? 'warn' : 'ok')

/** Cor da barra lateral do cartão. Pedido pronto começa verde (está esperando o garçom); os atrasos valem para todos. */
export const barColor = (age: Age, ready: boolean) => age === 'late' ? 'var(--color-dot-bad)' : age === 'warn' ? 'var(--color-dot-warn)' : ready ? 'var(--color-dot-ok)' : 'var(--color-edge)'

/** Hora do pedido, no fuso de São Paulo (a do tablet pode estar errada). */
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })

const PILL: Record<Age, string> = { ok: 'bg-soft text-ink', warn: 'bg-warn-soft text-warn', late: 'bg-bad-soft text-bad' }

export function WaitPill({ min, age, prefix, title }: { min: number; age: Age; prefix?: string; title: string }) {
  return (
    <span className={cx('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[16px] font-bold tabular-nums', PILL[age])} title={title}>
      <Clock className="size-4" aria-hidden />
      {prefix}{waitLabel(min)}
      {age === 'late' && <span className="text-[12.5px] font-bold uppercase tracking-wide">atrasado</span>}
    </span>
  )
}

export function OrderItems({ o }: { o: StaffOrder }) {
  return (
    <>
      <ul className="mt-3.5 space-y-3">
        {o.items.map((i) => (
          <li key={i.id} className="flex gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-ink text-[20px] font-extrabold leading-none tabular-nums text-white" aria-label={`${i.quantity} unidade${i.quantity > 1 ? 's' : ''}`}>{i.quantity}</span>
            <div className="min-w-0 pt-0.5">
              <p className="text-[18px] font-bold leading-snug">{i.name}</p>
              {i.choices.length > 0 && <p className="text-[16px] font-medium leading-snug">{choicesLine(i.choices)}</p>}
              {i.note && <p className="mt-1 inline-block rounded-lg bg-warn-soft px-2 py-1 text-[15px] font-semibold leading-snug text-warn"><span className="sr-only">Observação: </span>{i.note}</p>}
              {i.dinerName && <p className="text-[14px] text-muted">para {i.dinerName}</p>}
            </div>
          </li>
        ))}
      </ul>
      {o.note && <p className="mt-3.5 flex items-start gap-2 rounded-xl bg-warn-soft px-3 py-2.5 text-[16px] font-semibold text-warn"><FileText className="mt-0.5 size-4 shrink-0" aria-hidden /><span><span className="sr-only">Recado: </span>{o.note}</span></p>}
    </>
  )
}

/**
 * Quais pedidos acabaram de chegar a uma coluna (depois da primeira carga da tela). O cartão deles entra com um movimento curto:
 * é o aviso de que "o pedido andou" sem a pessoa precisar procurar. Só vale na primeira exibição do cartão naquela coluna.
 */
export function useFreshKeys(orders: StaffOrder[] | undefined): ReadonlySet<string> {
  const seen = useRef<Set<string> | null>(null)
  const fresh = useRef<Set<string>>(new Set())
  if (orders) {
    const cur = new Set(orders.map((o) => `${o.id}:${o.status}`))
    if (seen.current) for (const k of cur) if (!seen.current.has(k)) fresh.current.add(k)
    for (const k of fresh.current) if (!cur.has(k)) fresh.current.delete(k)
    seen.current = cur
  }
  return fresh.current
}
