import { ConciergeBell, Gift, Link2, Unlink } from 'lucide-react'
import { brl } from '../../../lib/format'
import { Button, cx } from '../../../panel/ui'
import { StampBar, stampWord } from './LoyaltyDialogs'
import { choicesLine } from './parts'
import { PrintButton } from './print'
import type { LoyaltyTabBlock, MemberCardInfo, TabMember } from './types'

const TONES = [
  'bg-brand-soft text-brand-dark',
  'bg-ok-soft text-ok',
  'bg-warn-soft text-warn',
  'bg-soft text-ink',
] as const

/** A mesma pessoa tem sempre a mesma cor (sai do nome), para o atendente achar "o João" de relance. */
const toneOf = (key: string) => TONES[[...key].reduce((s, c) => s + c.charCodeAt(0), 0) % TONES.length]!
const initial = (name: string) => (name.trim().match(/\p{L}/u)?.[0] ?? '?').toUpperCase()

/** Cores cheias (letra branca) do painel lateral do Salão: dão mais contraste que as claras do cartão da comanda. */
const SOLID = ['bg-accent-ink', 'bg-info', 'bg-ok', 'bg-ink'] as const
const solidOf = (key: string) => SOLID[[...key].reduce((s, c) => s + c.charCodeAt(0), 0) % SOLID.length]!

export function Avatar({ name, k, className, solid }: { name: string; k: string; className?: string; solid?: boolean }) {
  return <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-full font-display font-semibold', solid ? `${solidOf(k)} text-white` : toneOf(k), className ?? 'size-11 text-lg')}>{k === 'staff:pedidos' ? <ConciergeBell className="size-5" strokeWidth={2.1} /> : initial(name)}</span>
}

/** A faixa de fidelidade que fica embaixo de cada pessoa: tem cartão ou não, quantos carimbos, e o que dá para fazer. */
export function LoyaltyStrip({ person, loyalty, tabClosed, paying, busy, onLink, onUnlink, onRedeem }: {
  person: { key: string; name: string; card: MemberCardInfo | null }
  loyalty: LoyaltyTabBlock
  tabClosed: boolean
  paying: boolean
  busy: boolean
  onLink: () => void
  onUnlink: () => void
  onRedeem: (card: MemberCardInfo) => void
}) {
  const card = person.card
  const needed = loyalty.stampsNeeded
  if (!card) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-soft/60 px-4 py-3">
        <p className="flex items-center gap-2 text-sm text-muted"><Gift className="size-4 shrink-0" aria-hidden /> <span><b className="font-semibold text-ink">Sem fidelidade</b></span></p>
        {loyalty.canLink && <Button small disabled={busy} onClick={onLink}><Link2 className="size-4" aria-hidden /> Ligar fidelidade</Button>}
      </div>
    )
  }
  const missing = Math.max(0, needed - card.stamps)
  return (
    <div className="space-y-2 border-t border-ok/25 bg-ok-soft/60 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 whitespace-nowrap text-sm"><Gift className="size-4 shrink-0 text-ok" aria-hidden /><b className="font-semibold text-ok">Tem fidelidade</b></p>
        <p className="whitespace-nowrap text-sm tabular-nums"><b className="font-display text-lg">{card.stamps}</b> <span className="text-muted">de {needed} {stampWord(needed)}</span></p>
      </div>
      <p className="text-sm text-muted">{card.name}{card.phone ? ` · ${card.phone}` : ''}</p>
      <StampBar stamps={card.stamps} needed={needed} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {card.redeemed ? (
          <p className="text-sm font-medium text-ok">Prêmio aplicado: {loyalty.rewardLabel}.</p>
        ) : card.canRedeem ? (
          <Button small variant="primary" disabled={busy} onClick={() => onRedeem(card)}><Gift className="size-4" aria-hidden /> Aplicar prêmio · {loyalty.rewardLabel}</Button>
        ) : card.stamps >= needed && loyalty.active && !tabClosed && !loyalty.reward ? (
          <p className="text-sm text-muted">{paying ? 'Já pode trocar o prêmio.' : 'Já pode trocar o prêmio: toque em “Cobrar a conta”.'}</p>
        ) : (
          <p className="text-sm text-muted">{tabClosed ? 'Comanda encerrada.' : loyalty.active ? `Faltam ${missing} ${stampWord(missing)} para ${loyalty.rewardLabel}. O carimbo entra quando a comanda for paga.` : 'Programa pausado: não rende carimbo agora.'}</p>
        )}
        {loyalty.canLink && (
          <span className="flex gap-1">
            <button disabled={busy} onClick={onLink} className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-card hover:text-ink disabled:opacity-50">Trocar cartão</button>
            <button disabled={busy} onClick={onUnlink} className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-bad-soft hover:text-bad disabled:opacity-50"><Unlink className="mr-1 inline size-3.5" aria-hidden />Desligar</button>
          </span>
        )}
      </div>
    </div>
  )
}

/** Uma pessoa da mesa: o que ela pediu, o que deve (com a parte dela na taxa) e a fidelidade dela. */
export function MemberCard({ m, loyalty, tabClosed, paying, busy, onLink, onUnlink, onRedeem, onPrint }: {
  m: TabMember
  loyalty: LoyaltyTabBlock | null
  tabClosed: boolean
  paying: boolean
  busy: boolean
  onLink: () => void
  onUnlink: () => void
  onRedeem: (card: MemberCardInfo) => void
  /** Imprime a comanda só desta pessoa. O botão só aparece quando a casa ligou a impressão (Ajustes). */
  onPrint?: () => void
}) {
  const qty = m.items.reduce((s, i) => s + i.quantity, 0)
  return (
    <article aria-label={m.name} className="flex flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-sm">
      <header className="flex items-center gap-3 px-4 py-3.5">
        <Avatar name={m.name} k={m.key} />
        <div className="min-w-0 flex-1">
          <h4 className="truncate font-display text-lg font-semibold leading-tight">{m.name}</h4>
          <p className="text-sm text-muted">{m.items.length === 0 ? 'Ainda não pediu' : `${qty} ${qty === 1 ? 'item' : 'itens'} · ${m.orderCount} ${m.orderCount === 1 ? 'pedido' : 'pedidos'}`}</p>
        </div>
        <p className="shrink-0 text-right"><span className="block font-display text-xl font-semibold tabular-nums leading-tight">{brl(m.totalCents)}</span><span className="text-xs text-muted">a pagar</span></p>
      </header>

      {m.items.length > 0 && (
        <ul className="divide-y divide-line border-t border-line px-4 text-[15px]">
          {m.items.map((i) => (
            <li key={i.id} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <p><span className="tabular-nums font-semibold">{i.quantity}×</span> {i.name}</p>
                {(i.choices.length > 0 || i.note) && <p className="text-sm text-muted">{i.choices.length > 0 && choicesLine(i.choices)}{i.note && <span className="italic">{i.choices.length > 0 ? ' · ' : ''}“{i.note}”</span>}</p>}
                <p className="text-xs text-muted">Pedido {i.orderNumber}</p>
              </div>
              <span className="shrink-0 tabular-nums">{brl(i.totalCents)}</span>
            </li>
          ))}
        </ul>
      )}

      <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-line bg-soft/50 px-4 py-2.5 text-center">
        <div><dt className="text-xs text-muted">Itens</dt><dd className="text-sm font-medium tabular-nums">{brl(m.subtotalCents)}</dd></div>
        <div><dt className="text-xs text-muted">Taxa dele</dt><dd className="text-sm font-medium tabular-nums">{brl(m.feeCents)}</dd></div>
        <div><dt className="text-xs text-muted">Total</dt><dd className="text-sm font-semibold tabular-nums">{brl(m.totalCents)}</dd></div>
      </dl>

      {onPrint && m.items.length > 0 && <div className="flex justify-end border-t border-line px-2"><PrintButton label={`Imprimir a comanda de ${m.name}`} onClick={onPrint} /></div>}

      {loyalty && <LoyaltyStrip person={m} loyalty={loyalty} tabClosed={tabClosed} paying={paying} busy={busy} onLink={onLink} onUnlink={onUnlink} onRedeem={onRedeem} />}
    </article>
  )
}
