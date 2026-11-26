import { CreditCard, Minus, Plus, Receipt, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { api, errMsg } from '../../../lib/api'
import { brl, dateTime, timeAgo } from '../../../lib/format'
import { useLoad } from '../../../lib/hooks'
import { Badge, Button, ErrorBox, Modal, Spinner, cx, useToast } from '../../../panel/ui'
import AddOrder from './AddOrder'
import { useLiveLoad } from './live'
import { METHOD_LABEL, PAYMENT_LABEL, PAYMENT_TONE, ReasonModal, StatusBadge, TAB_LABEL, TAB_TONE, choicesLine } from './parts'
import { PayManual, PayPoint } from './PayForms'
import type { MpAccount, TabDetailData, TabPayment } from './types'

type Top =
  | { kind: 'add' }
  | { kind: 'pay'; mode: 'manual' | 'point' }
  | { kind: 'cancelOrder'; id: string; number: number }
  | { kind: 'cancelTab' }
  | { kind: 'cancelPayment'; payment: TabPayment }
  | { kind: 'confirm'; title: string; text: string; label: string; run: () => Promise<void> }
  | { kind: 'party' }

function Row({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: 'ok' | 'warn' }) {
  return <div className={cx('flex items-baseline justify-between gap-3', strong ? 'text-base font-semibold' : 'text-sm', tone === 'ok' && 'text-ok', tone === 'warn' && 'text-warn')}><dt className={strong ? '' : 'text-muted'}>{label}</dt><dd className="tabular-nums">{value}</dd></div>
}

/**
 * A comanda de uma mesa, do ponto de vista do atendente: pedidos, conta, pagamentos e tudo o que dá para fazer com ela.
 * Só UMA janela aparece por vez (a principal ou a da ação em curso). Os dados ficam aqui dentro, por isso voltar da ação
 * mostra a comanda já atualizada, sem piscar.
 */
export default function TabDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const toast = useToast()
  const [top, setTop] = useState<Top | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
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

  // ───────── Ações em andamento (uma janela de cada vez) ─────────
  if (top?.kind === 'add') return <AddOrder tabId={tab.id} tableNumber={tab.tableNumber} onClose={back} onDone={() => { back(); void refresh() }} />
  if (top?.kind === 'pay' && top.mode === 'manual') return <PayManual tabId={tab.id} remainingCents={tab.remainingCents} pendingPointCents={pendingPoint} onClose={back} onDone={() => { back(); void refresh() }} />
  if (top?.kind === 'pay') return <PayPoint tabId={tab.id} remainingCents={tab.remainingCents} onClose={back} onDone={() => { back(); void refresh() }} />
  if (top?.kind === 'cancelOrder') {
    const t = top
    return (
      <ReasonModal
        title={`Cancelar o pedido ${t.number}`} intro="O pedido sai da conta. Se a cozinha ainda não fez, ela vê que foi cancelado."
        confirm="Cancelar pedido" quick={['Cliente desistiu', 'Acabou o ingrediente', 'Pedido repetido', 'Pedido errado']} onClose={back}
        onConfirm={async (reason) => { await api(`/tenant/admin/orders/${t.id}/cancel`, { method: 'POST', body: { reason } }); toast(`Pedido ${t.number} cancelado.`); back(); await refresh() }}
      />
    )
  }
  if (top?.kind === 'cancelTab') {
    return (
      <ReasonModal
        title={`Cancelar a comanda da mesa ${tab.tableNumber}`} intro="Todos os pedidos da comanda são cancelados e a mesa fica livre. Não dá para cancelar se já houve pagamento aprovado."
        confirm="Cancelar comanda" quick={['Abriu a mesa errada', 'Cliente foi embora sem pedir', 'Mesa duplicada']} onClose={back}
        onConfirm={async (reason) => { await api(`/tenant/admin/tabs/${tab.id}/cancel`, { method: 'POST', body: { reason } }); toast('Comanda cancelada.'); back(); onChanged(); onClose() }}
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
  if (top?.kind === 'party') {
    return <PartyModal current={tab.partySize} onClose={back} onSave={async (n) => { await api(`/tenant/admin/tabs/${tab.id}`, { method: 'PATCH', body: { partySize: n } }); back(); await refresh() }} />
  }

  // ───────── Janela principal ─────────
  const orders = tab.orders
  const live = orders.filter((o) => o.status !== 'CANCELED')
  return (
    <Modal title={`Mesa ${tab.tableNumber}`} onClose={onClose} wide>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TAB_TONE[tab.status]}>{TAB_LABEL[tab.status]}</Badge>
          <button onClick={() => !closed && setTop({ kind: 'party' })} disabled={closed} className="rounded-full bg-soft px-2.5 py-0.5 text-xs font-medium text-muted enabled:hover:bg-line" title="Alterar o número de pessoas">
            {tab.partySize ? `${tab.partySize} pessoa${tab.partySize > 1 ? 's' : ''}` : 'Pessoas: informar'}
          </button>
          <span className="text-xs text-muted">aberta {timeAgo(tab.openedAt)}{tab.openedBy ? ` por ${tab.openedBy}` : ''}</span>
        </div>

        {tab.status === 'BILL_REQUESTED' && tab.billRequestedAt && <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn"><Receipt className="mr-1 inline size-4" aria-hidden /> A mesa pediu a conta {timeAgo(tab.billRequestedAt)}.</p>}
        {tab.status === 'CANCELED' && <p className="rounded-xl bg-bad-soft px-3 py-2 text-sm text-bad">Comanda cancelada{tab.cancelReason ? `: ${tab.cancelReason}` : '.'}</p>}
        {tab.status === 'PAID' && tab.paidAt && <p className="rounded-xl bg-ok-soft px-3 py-2 text-sm text-ok">Comanda paga em {dateTime(tab.paidAt)}.</p>}
        {paying && <p className="rounded-xl bg-brand-soft px-3 py-2 text-sm text-brand-dark">Em cobrança: a mesa vê “Aguardando pagamento” e não pede mais nada. Para pedir mais, use “Voltar a aceitar pedidos”.</p>}

        <section aria-label="Pedidos">
          <h3 className="mb-2 font-display text-lg font-semibold">Pedidos</h3>
          {orders.length === 0 ? <p className="rounded-xl border border-dashed border-line px-3 py-5 text-center text-sm text-muted">Nenhum pedido ainda.</p> : (
            <ul className="space-y-2">
              {orders.map((o) => (
                <li key={o.id} className={cx('rounded-xl border border-line p-3', o.status === 'CANCELED' && 'bg-soft/60 text-muted')}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">Pedido {o.number} <span className="font-normal text-muted">· {o.deviceLabel}</span></p>
                    <StatusBadge status={o.status} />
                  </div>
                  <ul className={cx('mt-1.5 space-y-1 text-sm', o.status === 'CANCELED' && 'line-through')}>
                    {o.items.map((i) => (
                      <li key={i.id} className="flex justify-between gap-3">
                        <span><span className="tabular-nums">{i.quantity}×</span> {i.name}{i.choices.length > 0 && <span className="text-muted"> · {choicesLine(i.choices)}</span>}{i.note && <span className="italic text-muted"> “{i.note}”</span>}</span>
                        <span className="tabular-nums">{brl(i.unitPriceCents * i.quantity)}</span>
                      </li>
                    ))}
                  </ul>
                  {o.note && <p className="mt-1 text-xs text-muted">Recado: {o.note}</p>}
                  {!closed && o.status !== 'CANCELED' && <div className="mt-1 text-right"><button onClick={() => setTop({ kind: 'cancelOrder', id: o.id, number: o.number })} className="rounded-lg px-2 py-1 text-xs text-bad hover:bg-bad-soft">Cancelar pedido</button></div>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-label="Conta" className="rounded-2xl bg-soft p-4">
          <dl className="space-y-1.5">
            <Row label="Itens" value={brl(tab.subtotalCents)} />
            <Row label={feeWaived ? 'Taxa de serviço (retirada)' : `Taxa de serviço (${tab.serviceFeeBps / 100}%)`} value={brl(tab.serviceFeeCents)} />
            <div className="my-2 border-t border-line" />
            <Row label="Total da mesa" value={brl(tab.totalCents)} strong />
            {tab.paidCents > 0 && <Row label="Já pago" value={`− ${brl(tab.paidCents)}`} tone="ok" />}
            {pendingPoint > 0 && <Row label="Aguardando na maquininha" value={brl(pendingPoint)} tone="warn" />}
            {!closed && <Row label="Falta pagar" value={brl(tab.remainingCents)} strong />}
          </dl>
          {!closed && live.length > 0 && (
            <div className="mt-3 text-right">
              {feeWaived
                ? <button disabled={!!busy} onClick={() => void act('fee', async () => { await api(`/tenant/admin/tabs/${tab.id}`, { method: 'PATCH', body: { waiveServiceFee: false } }); toast('Taxa de serviço devolvida à conta.') })} className="text-sm font-medium text-brand hover:underline disabled:opacity-50">Devolver a taxa de serviço</button>
                : tab.serviceFeeBps > 0 && <button disabled={!!busy} onClick={() => setTop({ kind: 'confirm', title: 'Tirar a taxa de serviço', text: `O cliente pediu para não pagar a taxa. A conta cai ${brl(tab.serviceFeeCents)}. Só vale para esta comanda.`, label: 'Tirar a taxa', run: async () => { await api(`/tenant/admin/tabs/${tab.id}`, { method: 'PATCH', body: { waiveServiceFee: true } }); toast('Taxa de serviço retirada desta comanda.') } })} className="text-sm font-medium text-brand hover:underline disabled:opacity-50">Tirar a taxa de serviço</button>}
            </div>
          )}
        </section>

        {tab.payments.length > 0 && (
          <section aria-label="Pagamentos">
            <h3 className="mb-2 font-display text-lg font-semibold">Pagamentos</h3>
            <ul className="space-y-2">
              {tab.payments.map((p) => {
                const undoable = (p.method !== 'MP_POINT' && p.status === 'APPROVED' && paying) || (p.method === 'MP_POINT' && p.status === 'PENDING')
                return (
                  <li key={p.id} className="rounded-xl border border-line p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className={cx('text-sm font-medium', (p.status === 'CANCELED' || p.status === 'REJECTED') && 'text-muted line-through')}>{METHOD_LABEL[p.method]} · {brl(p.amountCents)}</p>
                      <Badge tone={PAYMENT_TONE[p.status]}>{PAYMENT_LABEL[p.status]}</Badge>
                    </div>
                    <p className="text-xs text-muted">{dateTime(p.approvedAt ?? p.createdAt)}{p.note ? ` · ${p.note}` : ''}</p>
                    {p.method === 'MP_POINT' && p.status === 'APPROVED' && <p className="mt-1 text-xs text-muted">Para devolver este dinheiro, faça o estorno no app do Mercado Pago.</p>}
                    {undoable && <div className="mt-1 text-right"><button onClick={() => setTop({ kind: 'cancelPayment', payment: p })} className="rounded-lg px-2 py-1 text-xs text-bad hover:bg-bad-soft">{p.method === 'MP_POINT' ? 'Cancelar cobrança' : 'Desfazer'}</button></div>}
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {!closed && (
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            {!paying && <Button className="min-h-11" onClick={() => setTop({ kind: 'add' })}><Plus className="size-4" aria-hidden /> Anotar pedido</Button>}
            {!paying && <Button variant="primary" className="min-h-11" disabled={tab.totalCents <= 0} loading={busy === 'charge'} onClick={() => void act('charge', async () => { await api(`/tenant/admin/tabs/${tab.id}/charge`, { method: 'POST' }); toast('Cobrança iniciada.') })}><CreditCard className="size-4" aria-hidden /> Cobrar a conta</Button>}
            {paying && <Button variant="primary" className="min-h-11" disabled={tab.remainingCents - pendingPoint <= 0} onClick={() => setTop({ kind: 'pay', mode: 'manual' })}><CreditCard className="size-4" aria-hidden /> Registrar pagamento</Button>}
            {paying && mp.data?.pointReady && <Button className="min-h-11" disabled={pendingPoint > 0 || tab.remainingCents <= 0} onClick={() => setTop({ kind: 'pay', mode: 'point' })} title={pendingPoint > 0 ? 'Já há uma cobrança aguardando na maquininha' : undefined}>Cobrar na maquininha</Button>}
            {paying && <Button className="min-h-11" disabled={pendingPoint > 0} onClick={() => setTop({ kind: 'confirm', title: 'Voltar a aceitar pedidos', text: 'A mesa volta a poder pedir. Pagamentos já aprovados continuam valendo; cobranças ainda não aprovadas são canceladas.', label: 'Reabrir a comanda', run: async () => { await api(`/tenant/admin/tabs/${tab.id}/reopen`, { method: 'POST' }); toast('Comanda reaberta.') } })}><Undo2 className="size-4" aria-hidden /> Voltar a aceitar pedidos</Button>}
            <button onClick={() => setTop({ kind: 'cancelTab' })} className="ml-auto rounded-lg px-3 py-2 text-sm text-bad hover:bg-bad-soft"><Minus className="mr-1 inline size-3.5" aria-hidden />Cancelar comanda</button>
          </div>
        )}
        {paying && mp.data && !mp.data.pointReady && <p className="text-xs text-muted">Quer cobrar pela maquininha Mercado Pago? O dono liga isso em Ajustes.</p>}
      </div>
    </Modal>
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
