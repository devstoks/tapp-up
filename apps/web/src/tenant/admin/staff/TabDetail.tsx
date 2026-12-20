import { Banknote, CreditCard, Gift, Minus, Pencil, Percent, Plus, Receipt, Undo2, UsersRound } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { api, errMsg } from '../../../lib/api'
import { brl, dateTime, timeAgo } from '../../../lib/format'
import { useLoad } from '../../../lib/hooks'
import { Badge, Button, ErrorBox, Modal, ModalClose, Spinner, cx, useToast } from '../../../panel/ui'
import { uuid } from '../../customer/cart'
import AddOrder from './AddOrder'
import { billChoiceLabel, individualBillsLine } from '../../customer/billLabels'
import { useLiveLoad } from './live'
import { LinkCustomerModal, stampWord } from './LoyaltyDialogs'
import { BTN_ACTION_DANGER, BTN_ACTION_NEUTRAL, METHOD_LABEL, PAYMENT_LABEL, PAYMENT_TONE, ReasonModal, StatusBadge, TAB_LABEL, TAB_TONE, choicesLine } from './parts'
import { PayManual, PayPoint } from './PayForms'
import { PrintButton, usePrinter } from './print'
import { useFlash } from './DoneFlash'
import { MemberCard } from './TabMembers'
import TabSide from './TabSide'
import type { MemberCardInfo, MpAccount, TabDetailData, TabPayment } from './types'

type Top =
  | { kind: 'add'; who?: string }
  | { kind: 'pay'; mode: 'manual' | 'point' }
  | { kind: 'cancelOrder'; id: string; number: number; taken: boolean }
  | { kind: 'cancelTab' }
  | { kind: 'cancelPayment'; payment: TabPayment }
  | { kind: 'confirm'; title: string; text: string; label: string; run: () => Promise<void> }
  | { kind: 'party' }
  | { kind: 'linkCustomer'; member?: { key: string; name: string } }

function Row({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: 'ok' | 'warn' }) {
  return <div className={cx('flex items-baseline justify-between gap-3', strong ? 'text-base font-semibold' : 'text-sm', tone === 'ok' && 'text-ok', tone === 'warn' && 'text-warn')}><dt className={strong ? '' : 'text-muted'}>{label}</dt><dd className="tabular-nums">{value}</dd></div>
}

/**
 * A comanda de uma mesa, do ponto de vista do atendente: pedidos, conta, pagamentos e tudo o que dá para fazer com ela.
 * Só UMA janela aparece por vez (a principal ou a da ação em curso). Os dados ficam aqui dentro, por isso voltar da ação
 * mostra a comanda já atualizada, sem piscar.
 */
export default function TabDetail({ id, onClose, onChanged, mode = 'modal' }: { id: string; onClose: () => void; onChanged: () => void; /** 'modal': a janela completa. 'panel': o resumo no painel do Salão; "Ver detalhes" abre a janela completa por cima. */ mode?: 'modal' | 'panel' }) {
  const toast = useToast()
  const printer = usePrinter()
  const [top, setTop] = useState<Top | null>(null)
  const [full, setFull] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const flash = useFlash()
  const { data, error, loading, reload } = useLiveLoad(() => api<{ tab: TabDetailData }>(`/tenant/admin/tabs/${id}`), [id], (e) => e.tabId === id)
  const tab = data?.tab
  // Só a equipe precisa saber se a maquininha está pronta, e só quando a conta está em cobrança.
  const mp = useLoad(() => (tab?.status === 'PAYING' ? api<MpAccount>('/tenant/admin/payments/mercadopago') : Promise.resolve(null)), [tab?.status === 'PAYING'])

  const refresh = async () => { await reload(); onChanged() }
  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key)
    try { await fn(); await refresh() } catch (e) { toast(errMsg(e), 'bad'); await refresh() } finally { setBusy(null) }
  }
  const back = () => setTop(null)

  if (!tab && mode === 'panel') return <div className="grid flex-1 place-items-center">{loading ? <Spinner /> : <ErrorBox message={error ?? 'Comanda não encontrada.'} onRetry={() => void reload()} />}</div>
  if (!tab) {
    return (
      <Modal title="Comanda" onClose={onClose} wide>
        {loading ? <Spinner /> : <ErrorBox message={error ?? 'Comanda não encontrada.'} onRetry={() => void reload()} />}
      </Modal>
    )
  }

  const closed = tab.status === 'PAID' || tab.status === 'CANCELED'
  const paying = tab.status === 'PAYING'
  const pendingPoint = tab.payments.filter((p) => p.method === 'MP_POINT' && p.status === 'PENDING').reduce((s, p) => s + p.amountCents, 0)
  const feeWaived = tab.serviceFeeBps === 0
  const loyalty = tab.loyalty
  const rewardPaid = loyalty?.reward?.amountCents ?? 0

  // ───────── Ações em andamento (uma janela de cada vez) ─────────
  const subModal = ((): ReactNode => {
  if (top?.kind === 'add') return <AddOrder tabId={tab.id} tableNumber={tab.tableNumber} people={tab.members.filter((m) => m.key !== 'staff:pedidos' && !m.key.startsWith('d:')).map((m) => m.name)} initialWho={top.who} onClose={back} onDone={(i) => { back(); flash.show({ title: `Pedido ${i.number} enviado`, sub: `Mesa ${tab.tableNumber} · ${i.items} ${i.items === 1 ? 'item' : 'itens'} para a cozinha` }); void refresh() }} />
  if (top?.kind === 'pay' && top.mode === 'manual') return <PayManual tabId={tab.id} tableNumber={tab.tableNumber} totalCents={tab.totalCents} paidCents={tab.paidCents} remainingCents={tab.remainingCents} pendingPointCents={pendingPoint} people={tab.members.map((m) => ({ name: m.name, cents: m.totalCents }))} ctx={{ members: tab.members, payments: tab.payments, subtotalCents: tab.subtotalCents, serviceFeeCents: tab.serviceFeeCents, serviceFeeBps: tab.serviceFeeBps }} onClose={back} onDone={(settled, info) => { back(); flash.show(settled ? { title: 'Conta paga', sub: `Mesa ${tab.tableNumber} liberada · ${brl(tab.totalCents)}`, tone: 'ok', big: true } : { title: 'Pagamento registrado', sub: `${brl(info.cents)}${info.method ? ` · ${METHOD_LABEL[info.method]}` : ''} · falta ${brl(Math.max(0, tab.remainingCents - info.cents))}`, tone: 'ok' }); void refresh() }} />
  if (top?.kind === 'pay') return <PayPoint tabId={tab.id} tableNumber={tab.tableNumber} totalCents={tab.totalCents} paidCents={tab.paidCents} remainingCents={tab.remainingCents} ctx={{ members: tab.members, payments: tab.payments, subtotalCents: tab.subtotalCents, serviceFeeCents: tab.serviceFeeCents, serviceFeeBps: tab.serviceFeeBps }} onClose={back} onDone={(_s, info) => { back(); flash.show({ title: 'Cobrança enviada', sub: `${brl(info.cents)} na maquininha · peça ao cliente para pagar`, tone: 'brand' }); void refresh() }} />
  if (top?.kind === 'cancelOrder') {
    const t = top
    return (
      <ReasonModal
        title={`Cancelar o pedido ${t.number}`} intro="O pedido sai da conta. Se a cozinha ainda não fez, ela vê que foi cancelado."
        confirm="Cancelar pedido" quick={['Cliente desistiu', 'Acabou o ingrediente', 'Pedido repetido', 'Pedido errado']} onClose={back} askStock={t.taken}
        onConfirm={async (reason, stockAction) => { await api(`/tenant/admin/orders/${t.id}/cancel`, { method: 'POST', body: { reason, ...(stockAction ? { stockAction } : {}) } }); toast(`Pedido ${t.number} cancelado.`); back(); await refresh() }}
      />
    )
  }
  if (top?.kind === 'cancelTab') {
    return (
      <ReasonModal
        title={`Cancelar a comanda da mesa ${tab.tableNumber}`} intro="Todos os pedidos da comanda são cancelados e a mesa fica livre. Não dá para cancelar se já houve pagamento aprovado."
        confirm="Cancelar comanda" quick={['Abriu a mesa errada', 'Cliente foi embora sem pedir', 'Mesa duplicada']} onClose={back}
        askStock={(tab.stockTakenOrderIds ?? []).length > 0}
        onConfirm={async (reason, stockAction) => { await api(`/tenant/admin/tabs/${tab.id}/cancel`, { method: 'POST', body: { reason, ...(stockAction ? { stockAction } : {}) } }); toast('Comanda cancelada.'); back(); onChanged(); onClose() }}
      />
    )
  }
  if (top?.kind === 'cancelPayment') {
    const p = top.payment
    const point = p.method === 'MP_POINT'
    return (
      <ReasonModal
        title={point ? 'Cancelar a cobrança na maquininha' : 'Desfazer o pagamento'}
        intro={point ? 'Pedimos o cancelamento ao Mercado Pago. Se o cliente já pagou, o dinheiro entra mesmo assim e avisamos aqui.' : `O pagamento de ${brl(p.amountCents)} (${METHOD_LABEL[p.method]}) deixa de contar. O registro continua no histórico.`}
        confirm={point ? 'Cancelar cobrança' : 'Desfazer pagamento'} quick={['Valor errado', 'Forma de pagamento errada', 'Cliente desistiu', 'Registrado por engano']} onClose={back}
        onConfirm={async (reason) => {
          const r = await api<{ pendingCancel?: boolean }>(`/tenant/admin/tabs/${tab.id}/payments/${p.id}/cancel`, { method: 'POST', body: { reason } })
          toast(r.pendingCancel ? 'Cancelamento pedido à maquininha. Aguardando a confirmação dela.' : point ? 'Cobrança cancelada.' : 'Pagamento desfeito.')
          back(); await refresh()
        }}
      />
    )
  }
  if (top?.kind === 'confirm') {
    const t = top
    return (
      <Modal title={t.title} onClose={back}>
        <p className="text-sm text-muted">{t.text}</p>
        <div className="mt-4 flex justify-end gap-2"><Button onClick={back}>Voltar</Button><Button variant="primary" loading={busy === 'confirm'} onClick={() => void act('confirm', async () => { await t.run(); back() })}>{t.label}</Button></div>
      </Modal>
    )
  }
  if (top?.kind === 'linkCustomer') return <LinkCustomerModal tabId={tab.id} member={top.member} onClose={back} onLinked={() => { back(); void refresh() }} />
  if (top?.kind === 'party') {
    return <PartyModal current={tab.partySize} onClose={back} onSave={async (n) => { await api(`/tenant/admin/tabs/${tab.id}`, { method: 'PATCH', body: { partySize: n } }); back(); await refresh() }} />
  }
  return null
  })()

  // ───────── Fidelidade ─────────
  // A chave nasce quando a janela de confirmação abre: tocar de novo (a internet caiu) repete a MESMA tentativa e o servidor não cobra os carimbos duas vezes.
  const askRedeem = (card: MemberCardInfo) => {
    if (!loyalty) return
    const key = uuid()
    setTop({
      kind: 'confirm', title: 'Aplicar o prêmio', label: 'Aplicar prêmio',
      text: `Troca ${loyalty.stampsNeeded} ${stampWord(loyalty.stampsNeeded)} de ${card.name} por “${loyalty.rewardLabel}”: a conta cai ${brl(Math.min(loyalty.rewardCents, tab.remainingCents))}${loyalty.rewardCents > tab.remainingCents ? ' (o que falta pagar)' : ''}. Os carimbos saem agora. ${card.name} não ganha carimbo novo nesta comanda; os outros cartões da mesa ganham normalmente.`,
      run: async () => {
        const r = await api<{ tabSettled: boolean }>(`/tenant/admin/tabs/${tab.id}/loyalty/redeem`, { method: 'POST', body: { idempotencyKey: key, customerId: card.customerId } })
        toast(r.tabSettled ? 'Prêmio aplicado. Comanda paga.' : 'Prêmio aplicado.')
      },
    })
  }
  const rewardOwner = [...tab.members.map((m) => m.card), tab.looseCard].find((c) => c && c.customerId === loyalty?.reward?.customerId)?.name
  const askUndoReward = () => setTop({
    kind: 'confirm', title: 'Desfazer o prêmio', label: 'Desfazer prêmio',
    text: `O desconto de ${brl(rewardPaid)} sai da conta e os ${loyalty?.stampsNeeded ?? ''} ${stampWord(loyalty?.stampsNeeded ?? 2)} voltam para ${rewardOwner ?? 'o cliente'}.`,
    run: async () => { await api(`/tenant/admin/tabs/${tab.id}/loyalty/undo`, { method: 'POST', body: {} }); toast('Prêmio desfeito. Os carimbos voltaram.') },
  })
  const unlinkCard = (memberKey: string | null) => void act('unlink', async () => {
    await api(`/tenant/admin/tabs/${tab.id}/loyalty/link${memberKey ? `?memberKey=${encodeURIComponent(memberKey)}` : ''}`, { method: 'DELETE' })
    toast('Cartão desligado.')
  })

  // ───────── Janela principal ─────────
  const orders = tab.orders
  const live = orders.filter((o) => o.status !== 'CANCELED')
  const members = tab.members
  const rewardNote = tab.paidCents - rewardPaid
  const closeMain = mode === 'modal' ? onClose : () => setFull(false)
  const mainModal = (
    <Modal title={`Mesa ${tab.tableNumber}`} onClose={closeMain} bare>
      <section className="@container flex max-h-[calc(var(--tp-vh)-1.5rem)] flex-col overflow-hidden rounded-3xl bg-card shadow-2xl">
        <header className="border-b border-line px-5 pb-3.5 pt-4 md:px-7 md:pt-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2 className="font-display text-2xl font-semibold md:text-3xl">Mesa {tab.tableNumber}</h2>
              <Badge tone={TAB_TONE[tab.status]}>{TAB_LABEL[tab.status]}</Badge>
              <button onClick={() => !closed && setTop({ kind: 'party' })} disabled={closed} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-edge bg-card px-3.5 text-[15px] font-semibold enabled:hover:bg-soft disabled:border-line disabled:text-muted" title="Alterar o número de pessoas">
                <UsersRound className="size-[18px]" aria-hidden />{tab.partySize ? `${tab.partySize} pessoa${tab.partySize > 1 ? 's' : ''}` : 'Pessoas: informar'}{!closed && <Pencil className="size-3.5 text-muted" aria-hidden />}
              </button>
              <span className="text-sm text-muted">aberta {timeAgo(tab.openedAt)}{tab.openedBy ? ` por ${tab.openedBy}` : ''}</span>
            </div>
            <ModalClose className="-mr-2 -mt-1" />
          </div>
          {tab.status === 'BILL_REQUESTED' && tab.billRequestedAt && <p className="mt-3 rounded-xl bg-warn-soft px-3.5 py-2.5 text-[15px] text-warn"><Receipt className="mr-1 inline size-4" aria-hidden /> A mesa pediu a conta {timeAgo(tab.billRequestedAt)}.{billChoiceLabel(tab.billMethod, tab.billScope) && <> Quer pagar: <strong>{billChoiceLabel(tab.billMethod, tab.billScope)}</strong>.</>}</p>}
          {(tab.individualBills?.length ?? 0) > 0 && <p className="mt-3 rounded-xl bg-warn-soft px-3.5 py-2.5 text-[15px] text-warn"><Receipt className="mr-1 inline size-4" aria-hidden /> Quer pagar só a parte: <strong>{individualBillsLine(tab.individualBills!)}</strong>. A mesa segue aberta; ao cobrar, registre um pagamento para cada pessoa.</p>}
          {tab.status === 'CANCELED' && <p className="mt-3 rounded-xl bg-bad-soft px-3.5 py-2.5 text-[15px] text-bad">Comanda cancelada{tab.cancelReason ? `: ${tab.cancelReason}` : '.'}</p>}
          {tab.status === 'PAID' && tab.paidAt && <p className="mt-3 rounded-xl bg-ok-soft px-3.5 py-2.5 text-[15px] text-ok">Comanda paga em {dateTime(tab.paidAt)}.</p>}
          {paying && <p className="mt-3 rounded-xl bg-brand-soft px-3.5 py-2.5 text-[15px] text-brand-dark">Em cobrança: a mesa vê “Aguardando pagamento” e não pede mais nada. Para pedir mais, use “Voltar a aceitar pedidos”.</p>}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="grid gap-6 p-5 md:p-7 lg:grid-cols-[minmax(0,1fr)_23rem]">
            {/* ───── Membros da mesa ───── */}
            <section aria-label="Membros da mesa" className="@container min-w-0">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h3 className="font-display text-xl font-semibold">Membros da mesa{members.length > 0 && <span className="ml-2 text-base font-normal text-muted">{members.length}</span>}</h3>
                  <p className="text-sm text-muted">Quem pediu o quê e quanto cada um deve. A taxa de serviço é dividida na proporção do que cada um pediu.</p>
                </div>
                {members.length > 0 && <PrintButton label={`Imprimir a comanda da mesa ${tab.tableNumber}`} onClick={() => printer.tab(tab)} className="bg-soft" />}
              </div>

              {tab.looseCard && loyalty && (
                <div className="mb-4 rounded-2xl border border-ok/30 bg-ok-soft/50 p-4">
                  <p className="text-sm"><b className="font-semibold text-ok">Cartão ligado à comanda:</b> {tab.looseCard.name}{tab.looseCard.phone ? ` · ${tab.looseCard.phone}` : ''} · <span className="tabular-nums">{tab.looseCard.stamps} de {loyalty.stampsNeeded} {stampWord(loyalty.stampsNeeded)}</span></p>
                  <p className="mt-0.5 text-sm text-muted">Não é de nenhuma pessoa da lista abaixo. Ele ganha o carimbo quando a comanda for paga.</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {tab.looseCard.redeemed ? <span className="text-sm font-medium text-ok">Prêmio aplicado: {loyalty.rewardLabel}.</span> : tab.looseCard.canRedeem && <Button small variant="primary" disabled={!!busy} onClick={() => askRedeem(tab.looseCard!)}><Gift className="size-4" aria-hidden /> Aplicar prêmio · {loyalty.rewardLabel}</Button>}
                    {loyalty.canLink && <button disabled={!!busy} onClick={() => unlinkCard(null)} className={`${BTN_ACTION_DANGER} min-h-11 text-sm`}>Desligar da comanda</button>}
                  </div>
                </div>
              )}

              {members.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-edge px-4 py-10 text-center text-[15px] text-muted">Ninguém pediu ainda.{!closed && !paying && ' Toque em “Anotar pedido” para lançar o primeiro.'}</p>
              ) : (
                <div className="grid gap-4 @min-[44rem]:grid-cols-2">
                  {members.map((m) => (
                    <MemberCard
                      key={m.key} m={m} loyalty={loyalty} tabClosed={closed} paying={paying} busy={!!busy}
                      onLink={() => setTop({ kind: 'linkCustomer', member: { key: m.key, name: m.name } })}
                      onUnlink={() => unlinkCard(m.key)}
                      onRedeem={askRedeem}
                      onPrint={() => printer.member(tab, m)}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* ───── Conta, pagamentos e pedidos ───── */}
            <aside className="min-w-0 space-y-5 lg:sticky lg:top-0 lg:self-start">
              <section aria-label="Total da mesa" className="rounded-2xl bg-soft p-5">
                <h3 className="mb-3 font-display text-lg font-semibold">Total da mesa</h3>
                <dl className="space-y-2">
                  <Row label="Itens" value={brl(tab.subtotalCents)} />
                  <Row label={feeWaived ? 'Taxa de serviço (retirada)' : `Taxa de serviço (${tab.serviceFeeBps / 100}%)`} value={brl(tab.serviceFeeCents)} />
                  <div className="my-2 border-t border-edge/40" />
                  <div className="flex items-baseline justify-between gap-3"><dt className="text-base font-semibold">Total</dt><dd className="font-display text-3xl font-semibold tabular-nums">{brl(tab.totalCents)}</dd></div>
                  {rewardPaid > 0 && <Row label="Prêmio da fidelidade" value={`− ${brl(rewardPaid)}`} tone="ok" />}
                  {rewardNote > 0 && <Row label="Já pago" value={`− ${brl(rewardNote)}`} tone="ok" />}
                  {pendingPoint > 0 && <Row label="Aguardando na maquininha" value={brl(pendingPoint)} tone="warn" />}
                  {!closed && <div className="flex items-baseline justify-between gap-3 rounded-xl bg-card px-3 py-2.5"><dt className="text-base font-semibold">Falta pagar</dt><dd className="font-display text-2xl font-semibold tabular-nums text-brand-dark">{brl(tab.remainingCents)}</dd></div>}
                </dl>
                {!closed && live.length > 0 && (
                  <div className="mt-3">
                    {feeWaived
                      ? <button disabled={!!busy} onClick={() => void act('fee', async () => { await api(`/tenant/admin/tabs/${tab.id}`, { method: 'PATCH', body: { waiveServiceFee: false } }); toast('Taxa de serviço devolvida à conta.') })} className={`${BTN_ACTION_NEUTRAL} w-full`}><Undo2 className="size-4" aria-hidden />Devolver a taxa de serviço</button>
                      : tab.serviceFeeBps > 0 && <button disabled={!!busy} onClick={() => setTop({ kind: 'confirm', title: 'Tirar a taxa de serviço', text: `O cliente pediu para não pagar a taxa. A conta cai ${brl(tab.serviceFeeCents)}. Só vale para esta comanda.`, label: 'Tirar a taxa', run: async () => { await api(`/tenant/admin/tabs/${tab.id}`, { method: 'PATCH', body: { waiveServiceFee: true } }); toast('Taxa de serviço retirada desta comanda.') } })} className={`${BTN_ACTION_NEUTRAL} w-full`}><Percent className="size-4" aria-hidden />Tirar a taxa de serviço</button>}
                  </div>
                )}
              </section>

              {tab.payments.length > 0 && (
                <section aria-label="Pagamentos">
                  <h3 className="mb-2 font-display text-lg font-semibold">Pagamentos</h3>
                  <ul className="space-y-2">
                    {tab.payments.map((p) => {
                      const undoable = (p.method !== 'MP_POINT' && p.method !== 'REWARD' && p.status === 'APPROVED' && paying) || (p.method === 'MP_POINT' && p.status === 'PENDING')
                      return (
                        <li key={p.id} className="rounded-xl border border-line p-3">
                          <div className="flex items-center justify-between gap-2">
                            <p className={cx('text-[15px] font-medium', (p.status === 'CANCELED' || p.status === 'REJECTED') && 'text-muted line-through')}>{METHOD_LABEL[p.method]} · {brl(p.amountCents)}</p>
                            <Badge tone={PAYMENT_TONE[p.status]}>{PAYMENT_LABEL[p.status]}</Badge>
                          </div>
                          <p className="text-sm text-muted">{dateTime(p.approvedAt ?? p.createdAt)}{p.note ? ` · ${p.note}` : ''}</p>
                          {p.method === 'MP_POINT' && p.status === 'APPROVED' && <p className="mt-1 text-sm text-muted">Para devolver este dinheiro, faça o estorno no app do Mercado Pago.</p>}
                          {p.method === 'REWARD' && p.status === 'APPROVED' && paying && <div className="mt-1 text-right"><button onClick={() => askUndoReward()} className={`${BTN_ACTION_DANGER} min-h-11`}>Desfazer prêmio</button></div>}
                          {undoable && <div className="mt-1 text-right"><button onClick={() => setTop({ kind: 'cancelPayment', payment: p })} className={`${BTN_ACTION_DANGER} min-h-11`}>{p.method === 'MP_POINT' ? 'Cancelar cobrança' : 'Desfazer'}</button></div>}
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )}

              <section aria-label="Pedidos">
                <h3 className="mb-2 font-display text-lg font-semibold">Pedidos{orders.length > 0 && <span className="ml-2 text-base font-normal text-muted">{orders.length}</span>}</h3>
                {orders.length === 0 ? <p className="rounded-xl border border-dashed border-edge px-3 py-5 text-center text-[15px] text-muted">Nenhum pedido ainda.</p> : (
                  <ul className="space-y-2">
                    {orders.map((o) => (
                      <li key={o.id} className={cx('rounded-xl border border-line p-3', o.status === 'CANCELED' && 'bg-soft/60 text-muted')}>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[15px] font-medium">Pedido {o.number} <span className="font-normal text-muted">· {o.deviceLabel}</span></p>
                          <StatusBadge status={o.status} />
                        </div>
                        <p className={cx('mt-1 text-sm text-muted', o.status === 'CANCELED' && 'line-through')}>{o.items.map((i) => `${i.quantity}× ${i.name}${i.dinerName ? ` (${i.dinerName})` : ''}`).join(', ')}</p>
                        {o.note && <p className="mt-1 text-sm text-muted">Recado: {o.note}</p>}
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <span className="text-[15px] font-medium tabular-nums">{brl(o.totalCents)}</span>
                          {!closed && o.status !== 'CANCELED' && <button onClick={() => setTop({ kind: 'cancelOrder', id: o.id, number: o.number, taken: (tab.stockTakenOrderIds ?? []).includes(o.id) })} className={`${BTN_ACTION_DANGER} min-h-11`}>Cancelar pedido</button>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </aside>
          </div>
        </div>

        {!closed && (
          <footer className="border-t border-line bg-card px-5 py-3.5 md:px-7">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              {!paying && <Button className="min-h-14 flex-1 text-[17px] font-bold sm:flex-none sm:px-6" onClick={() => setTop({ kind: 'add' })}><Plus className="size-5" aria-hidden /> Anotar pedido</Button>}
              {!paying && <Button variant="primary" className="min-h-14 flex-1 text-[17px] font-bold sm:flex-none sm:px-6" disabled={tab.totalCents <= 0} loading={busy === 'charge'} onClick={() => void act('charge', async () => { await api(`/tenant/admin/tabs/${tab.id}/charge`, { method: 'POST' }); toast('Cobrança iniciada.') })}><CreditCard className="size-5" aria-hidden /> Cobrar a conta</Button>}
              {paying && <Button variant="primary" className="min-h-14 flex-1 !bg-ok text-[17px] font-bold hover:!bg-ok/90 sm:flex-none sm:px-6" disabled={tab.remainingCents - pendingPoint <= 0} onClick={() => setTop({ kind: 'pay', mode: 'manual' })}><Banknote className="size-6" aria-hidden /> Registrar pagamento</Button>}
              {paying && mp.data?.pointReady && <Button className="min-h-14 flex-1 !border-info/40 !bg-info-soft text-[17px] font-bold !text-info hover:!bg-info-soft/70 sm:flex-none sm:px-6" disabled={pendingPoint > 0 || tab.remainingCents <= 0} onClick={() => setTop({ kind: 'pay', mode: 'point' })} title={pendingPoint > 0 ? 'Já há uma cobrança aguardando na maquininha' : undefined}><CreditCard className="size-5" aria-hidden />Cobrar na maquininha</Button>}
              {paying && <Button className="min-h-14 flex-1 text-[16px] sm:flex-none sm:px-5" disabled={pendingPoint > 0} onClick={() => setTop({ kind: 'confirm', title: 'Voltar a aceitar pedidos', text: 'A mesa volta a poder pedir. Pagamentos já aprovados continuam valendo; cobranças ainda não aprovadas são canceladas.', label: 'Reabrir a comanda', run: async () => { await api(`/tenant/admin/tabs/${tab.id}/reopen`, { method: 'POST' }); toast('Comanda reaberta.') } })}><Undo2 className="size-5" aria-hidden /> Voltar a aceitar pedidos</Button>}
              <button onClick={() => setTop({ kind: 'cancelTab' })} className={`${BTN_ACTION_DANGER} min-h-14 w-full sm:ml-auto sm:w-auto sm:px-5`}><Minus className="size-5" aria-hidden />Cancelar comanda</button>
            </div>
            {paying && mp.data && !mp.data.pointReady && <p className="mt-2 text-sm text-muted">Quer cobrar pela maquininha Mercado Pago? O dono liga isso em Ajustes.</p>}
          </footer>
        )}
      </section>
    </Modal>
  )

  // Janela completa: a de sempre. No Salão em tela larga ela só abre quando a pessoa toca em "Ver detalhes".
  if (mode === 'modal') return <>{subModal ?? mainModal}{flash.element}</>
  return (
    <>
      <TabSide
        tab={tab} pointReady={!!mp.data?.pointReady} pendingPoint={pendingPoint} busy={busy}
        onAdd={(who) => setTop({ kind: 'add', who })}
        onCharge={() => void act('charge', async () => { await api(`/tenant/admin/tabs/${tab.id}/charge`, { method: 'POST' }); toast('Cobrança iniciada.') })}
        onPayPoint={() => setTop({ kind: 'pay', mode: 'point' })}
        onPayManual={() => setTop({ kind: 'pay', mode: 'manual' })}
        onDetails={() => setFull(true)}
        onLink={(member) => setTop({ kind: 'linkCustomer', member })}
      />
      {subModal ?? (full ? mainModal : null)}
      {flash.element}
    </>
  )
}

function PartyModal({ current, onClose, onSave }: { current: number | null; onClose: () => void; onSave: (n: number) => Promise<void> }) {
  const [n, setN] = useState(current ?? 2)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Modal title="Quantas pessoas na mesa?" onClose={onClose}>
      <div className="flex items-center justify-center gap-4 py-2">
        <Button aria-label="Menos uma pessoa" onClick={() => setN((v) => Math.max(1, v - 1))}><Minus className="size-4" aria-hidden /></Button>
        <span className="w-12 text-center font-display text-3xl font-semibold tabular-nums" aria-live="polite">{n}</span>
        <Button aria-label="Mais uma pessoa" onClick={() => setN((v) => Math.min(50, v + 1))}><Plus className="size-4" aria-hidden /></Button>
      </div>
      {error && <ErrorBox message={error} />}
      <div className="mt-4 flex justify-end gap-2"><Button onClick={onClose}>Voltar</Button><Button variant="primary" loading={busy} onClick={() => { setBusy(true); onSave(n).catch((e) => { setError(errMsg(e)); setBusy(false) }) }}>Salvar</Button></div>
    </Modal>
  )
}
