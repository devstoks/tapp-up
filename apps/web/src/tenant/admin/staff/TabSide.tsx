import { Banknote, ChefHat, ChevronRight, Clock, CreditCard, Gift, Plus, Receipt, UserRound, UsersRound } from 'lucide-react'
import { brl } from '../../../lib/format'
import { Button, cx } from '../../../panel/ui'
import { billChoiceLabel, individualBillsLine } from '../../customer/billLabels'
import { StateChip, uiState } from '../kit'
import { stampWord } from './LoyaltyDialogs'
import { BTN_ACTION_NEUTRAL, StatusBadge, TAB_LABEL, waitLabel } from './parts'
import { Avatar } from './TabMembers'
import type { TabDetailData, TabMember } from './types'

/** A linha de fidelidade de cada pessoa: verde quando tem cartão, laranja (com atalho para ligar) quando não tem. */
function LoyaltyLine({ m, tab, busy, onLink }: { m: TabMember; tab: TabDetailData; busy: boolean; onLink: () => void }) {
  const loyalty = tab.loyalty
  if (!loyalty) return null
  if (m.card) {
    return (
      <p className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold text-ok">
        <Gift className="size-4 shrink-0" aria-hidden />
        {m.card.canRedeem ? 'Prêmio disponível' : `${m.card.stamps} de ${loyalty.stampsNeeded} ${stampWord(loyalty.stampsNeeded)}`}
      </p>
    )
  }
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-sm font-semibold text-accent-ink">
      <Gift className="size-4 shrink-0" aria-hidden /> Sem fidelidade
      {loyalty.canLink && <button type="button" disabled={busy} onClick={onLink} className={`${BTN_ACTION_NEUTRAL} ml-1 min-h-11 px-3 text-sm`}>Ligar</button>}
    </p>
  )
}

/**
 * A comanda da mesa tocada, no painel fixo à direita do Salão (sem janela por cima). É um RESUMO: quem pediu o quê, quanto dá
 * e o botão certo para cobrar. O resto (cancelar pedido, prêmio, pagamentos, número de pessoas) está em "Ver detalhes",
 * que abre a janela completa da comanda, a mesma de sempre.
 */
export default function TabSide({ tab, pointReady, pendingPoint, busy, onAdd, onCharge, onPayPoint, onPayManual, onDetails, onLink }: {
  tab: TabDetailData
  pointReady: boolean
  /** Dinheiro já pedido à maquininha e ainda sem resposta. */
  pendingPoint: number
  busy: string | null
  /** `who`: a pessoa que já vem marcada em "Para quem é?" (o botão "Pedido" de cada pessoa). */
  onAdd: (who?: string) => void
  onCharge: () => void
  onPayPoint: () => void
  onPayManual: () => void
  onDetails: () => void
  onLink: (member: { key: string; name: string }) => void
}) {
  const state = uiState(tab.status)
  const paying = tab.status === 'PAYING'
  const choice = tab.status === 'BILL_REQUESTED' ? billChoiceLabel(tab.billMethod, tab.billScope) : null
  const owed = tab.remainingCents
  const feeLabel = tab.serviceFeeBps === 0 ? 'sem serviço' : `serviço ${tab.serviceFeeBps / 100}%`
  const canPoint = paying && pointReady && pendingPoint === 0 && owed > 0
  const people = tab.members.filter((m) => m.key !== 'staff:pedidos' && !m.key.startsWith('d:'))
  const liveOrders = tab.orders.filter((o) => o.status !== 'CANCELED')
  // Na cozinha = recebido ou preparando (já pronto espera o garçom, não a cozinha).
  const kitchen = liveOrders.filter((o) => o.status === 'RECEIVED' || o.status === 'PREPARING').length
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(tab.openedAt).getTime()) / 60_000))
  const canOrder = !paying && tab.status !== 'PAID' && tab.status !== 'CANCELED'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 px-5 pb-4 pt-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="shrink-0 whitespace-nowrap text-[30px] font-bold leading-none">Mesa {tab.tableNumber}</h2>
          <StateChip state={state}>{TAB_LABEL[tab.status]}{choice ? ` · ${choice}` : ''}</StateChip>
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          {([
            [UsersRound, 'Pessoas', tab.partySize ? String(tab.partySize) : String(people.length || '—'), 'Pessoas na mesa'],
            [ChefHat, 'Pedidos', String(liveOrders.length), kitchen > 0 ? `${kitchen} na cozinha` : 'Pedidos feitos'],
            [Clock, 'Atendimento', waitLabel(minutes), 'Tempo desde que a mesa abriu'],
          ] as const).map(([Icon, label, value, hint]) => (
            <div key={label} className="rounded-2xl bg-soft px-1.5 py-2.5" title={hint}>
              <dt className="flex items-center justify-center gap-1 text-[11.5px] font-semibold text-muted"><Icon className="size-3.5" aria-hidden />{label}</dt>
              <dd className="mt-0.5 text-[19px] font-bold leading-tight tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
          <span className="inline-flex items-center gap-1"><UserRound className="size-3.5" aria-hidden />{tab.openedBy ? `Aberta por ${tab.openedBy}` : 'Aberta pelo cliente'}</span>
          {kitchen > 0 && <span className="inline-flex items-center gap-1 font-semibold text-ink"><ChefHat className="size-3.5" aria-hidden />{kitchen} {kitchen === 1 ? 'pedido na cozinha' : 'pedidos na cozinha'}</span>}
        </p>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto border-t border-line px-4 py-4">
        {(tab.individualBills?.length ?? 0) > 0 && (
          <p className="mb-3 rounded-2xl bg-warn-soft px-3.5 py-2.5 text-[14px] font-medium leading-snug text-warn">
            <Receipt className="mr-1.5 inline size-4" aria-hidden />Quer pagar só a parte: {individualBillsLine(tab.individualBills!)}.
          </p>
        )}
        {tab.members.length === 0 ? (
          <p className="rounded-2xl bg-soft px-4 py-8 text-center text-[15px] text-muted">Ninguém pediu ainda.{!paying && ' Toque em “Adicionar item” para lançar o primeiro.'}</p>
        ) : (
          <>
          <h3 className="mb-2 px-1 text-[13px] font-semibold text-muted">Comanda de cada pessoa</h3>
          <ul className="space-y-2.5">
            {tab.members.map((m) => {
              const shown = m.items.slice(0, 2).map((i) => `${i.quantity}× ${i.name}`).join(', ')
              const extra = m.items.length - 2
              return (
                <li key={m.key} className="rounded-2xl bg-soft p-3.5">
                  <div className="flex items-center gap-3">
                    <Avatar name={m.name} k={m.key} solid className="size-9 text-base" />
                    <p className="min-w-0 flex-1 truncate text-base font-semibold">{m.name}</p>
                    <p className="text-base font-bold tabular-nums">{brl(m.totalCents)}</p>
                  </div>
                  <p className={cx('mt-1.5 text-sm text-muted', m.items.length === 0 && 'italic')}>{m.items.length === 0 ? 'Ainda não pediu' : <>{shown}{extra > 0 && ` e mais ${extra}`}</>}</p>
                  <LoyaltyLine m={m} tab={tab} busy={!!busy} onLink={() => onLink({ key: m.key, name: m.name })} />
                  {canOrder && people.some((p) => p.key === m.key) && (
                    <button type="button" onClick={() => onAdd(m.name)} aria-label={`Anotar pedido para ${m.name}`} className={`${BTN_ACTION_NEUTRAL} mt-2.5 min-h-11 w-full text-sm`}><Plus className="size-4" aria-hidden /> Anotar pedido para {m.name.split(' ')[0]}</button>
                  )}
                </li>
              )
            })}
          </ul>
          </>
        )}
        {liveOrders.length > 0 && (
          <section aria-label="Pedidos da mesa" className="mt-5">
            <h3 className="mb-2 px-1 text-[13px] font-semibold text-muted">Pedidos da mesa</h3>
            <ul className="space-y-1.5">
              {tab.orders.map((o) => (
                <li key={o.id} className={cx('flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2', o.status === 'CANCELED' && 'opacity-50')}>
                  <p className="min-w-0 text-[14px]"><b className="font-semibold">Pedido {o.number}</b> <span className="text-muted">· {o.items.reduce((n, i) => n + i.quantity, 0)} {o.items.reduce((n, i) => n + i.quantity, 0) === 1 ? 'item' : 'itens'} · {brl(o.totalCents)}</span></p>
                  <StatusBadge status={o.status} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <footer className="shrink-0 border-t border-line px-5 pb-5 pt-4">
        <div className="flex items-baseline justify-between gap-3 whitespace-nowrap text-[13px] text-muted"><span>Subtotal · {feeLabel}</span><span className="tabular-nums">{brl(tab.subtotalCents)}{tab.serviceFeeCents > 0 && ` · ${brl(tab.serviceFeeCents)}`}</span></div>
        <div className="mt-1 flex items-baseline justify-between gap-3"><span className="text-base font-semibold">Total da mesa</span><span className="text-[32px] font-bold leading-none tabular-nums">{brl(tab.totalCents)}</span></div>
        {(tab.paidCents > 0 || pendingPoint > 0) && (
          <p className="mt-1.5 flex items-baseline justify-between gap-3 text-sm font-semibold">
            <span className={pendingPoint > 0 ? 'text-warn' : 'text-ok'}>{pendingPoint > 0 ? 'Aguardando na maquininha' : 'Já pago'}</span>
            <span className="tabular-nums">{pendingPoint > 0 ? brl(pendingPoint) : `− ${brl(tab.paidCents)}`}{pendingPoint === 0 && owed > 0 && ` · falta ${brl(owed)}`}</span>
          </p>
        )}

        <div className="mt-4 space-y-2">
          {!paying && (
            <Button variant="primary" className="min-h-[54px] w-full text-base" disabled={tab.totalCents <= 0} loading={busy === 'charge'} onClick={onCharge}><CreditCard className="size-5" aria-hidden /> Cobrar a conta</Button>
          )}
          {paying && canPoint && <Button variant="primary" className="min-h-[54px] w-full text-base" onClick={onPayPoint}><CreditCard className="size-5" aria-hidden /> Cobrar na maquininha</Button>}
          {paying && !canPoint && <Button variant="primary" className="min-h-[56px] w-full !bg-ok text-[17px] font-bold hover:!bg-ok/90" disabled={owed - pendingPoint <= 0} onClick={onPayManual}><Banknote className="size-6" aria-hidden /> Registrar pagamento</Button>}
          <div className={cx('grid gap-2', paying && !canPoint ? 'grid-cols-1' : 'grid-cols-2')}>
            {!paying && <Button className="min-h-[50px] whitespace-nowrap px-2" onClick={() => onAdd()}><Plus className="size-5" aria-hidden />Adicionar item</Button>}
            {paying && canPoint && <Button className="min-h-[50px] px-2" disabled={owed - pendingPoint <= 0} onClick={onPayManual}>Pagamento manual</Button>}
            <Button className="min-h-[50px] px-2" onClick={onDetails}>Ver detalhes<ChevronRight className="size-5" aria-hidden /></Button>
          </div>
        </div>
      </footer>
    </div>
  )
}
