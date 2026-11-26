import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { ApiError, api, errMsg } from '../../lib/api'
import { brl } from '../../lib/format'
import { Button, ErrorBox, Modal, Empty } from '../../panel/ui'
import type { Cart } from './cart'
import { Stepper } from './ProductSheet'
import type { TableApi } from './useTable'

const choiceNames = (p: NonNullable<Cart['priced'][number]['product']>, ids: string[]) =>
  p.options.flatMap((g) => g.choices.filter((c) => ids.includes(c.id)).map((c) => c.name))

/** Códigos de erro em que o que o celular achava estava desatualizado: atualizamos o estado e pedimos para conferir de novo. */
const STALE = new Set(['TAB_CHANGED', 'TAB_EXISTS', 'NOT_JOINED', 'BILL_REQUESTED', 'PAYING', 'STAFF_ONLY', 'JOIN_REQUIRED'])
const MENU_STALE = new Set(['PRICE_CHANGED', 'MENU_CHANGED'])

export default function CartSheet({ cart, table, onClose, onSent, onMenuChanged }: {
  cart: Cart; table: TableApi; onClose: () => void; onSent: (orderNumber: number) => void; onMenuChanged: () => Promise<void>
}) {
  const { state } = table
  const [partySize, setPartySize] = useState(2)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const askParty = !!state?.askPartySize
  const canSend = !!state?.canOrder && cart.priced.length > 0 && cart.priced.every((x) => x.product)

  async function send() {
    if (!table.base || !state || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ order: { number: number } }>(`${table.base}/orders`, {
        method: 'POST',
        body: {
          idempotencyKey: cart.attemptKey(),
          tabId: state.tab?.id ?? null,
          ...(askParty ? { partySize } : {}),
          expectedTotalCents: cart.totalCents,
          items: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, choices: l.choices, ...(l.note ? { note: l.note } : {}) })),
        },
      })
      cart.clear()
      cart.resetAttempt()
      await table.refresh()
      onSent(res.order.number)
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined
      if (code && MENU_STALE.has(code)) { cart.resetAttempt(); await onMenuChanged() }
      else if (code && STALE.has(code)) { cart.resetAttempt(); await table.enter() }
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Seu pedido" onClose={onClose}>
      {cart.priced.length === 0 ? (
        <Empty>Seu pedido está vazio. Toque em “Adicionar” nos itens do cardápio.</Empty>
      ) : (
        <div className="space-y-5">
          <ul className="divide-y divide-line">
            {cart.priced.map(({ line, product, unitCents }) => (
              <li key={line.key} className="flex gap-3 py-3.5 first:pt-0">
                <div className="min-w-0 flex-1">
                  <p className="font-medium leading-snug">{product?.name ?? 'Item que saiu do cardápio'}</p>
                  {product && choiceNames(product, line.choices).length > 0 && <p className="mt-0.5 text-sm text-muted">{choiceNames(product, line.choices).join(', ')}</p>}
                  {line.note && <p className="mt-0.5 text-sm italic text-muted">“{line.note}”</p>}
                  <p className="mt-1 text-sm text-muted">{brl(unitCents)} cada</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <p className="font-semibold tabular-nums">{brl(unitCents * line.quantity)}</p>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => cart.setQty(line.key, 0)} aria-label={`Remover ${product?.name ?? 'item'}`} className="grid size-11 place-items-center rounded-xl text-muted hover:bg-soft hover:text-bad"><Trash2 className="size-4" /></button>
                    <Stepper value={line.quantity} onChange={(n) => cart.setQty(line.key, n)} label={`Quantidade de ${product?.name ?? 'item'}`} />
                  </div>
                </div>
              </li>
            ))}
          </ul>

          {askParty && (
            <div className="rounded-2xl bg-soft p-4">
              <p className="font-medium">Quantas pessoas estão na mesa?</p>
              <p className="mb-3 text-sm text-muted">Ajuda a cozinha a organizar o preparo. Todos os celulares da mesa vão pedir na mesma comanda.</p>
              <Stepper value={partySize} onChange={setPartySize} min={1} max={50} label="Pessoas na mesa" />
            </div>
          )}

          <div className="space-y-1 border-t border-line pt-4">
            <div className="flex items-baseline justify-between"><span className="text-muted">Itens deste pedido</span><span className="font-display text-2xl font-semibold tabular-nums">{brl(cart.totalCents)}</span></div>
            {!!state?.serviceFeeBps && <p className="text-xs text-muted">A taxa de serviço ({(state.serviceFeeBps / 100).toLocaleString('pt-BR')}%) é somada só na conta final da comanda.</p>}
          </div>

          {error && <ErrorBox message={error} />}
          <Button variant="primary" className="h-12 w-full text-base" loading={busy} disabled={!canSend} onClick={() => void send()}>
            Enviar pedido · {brl(cart.totalCents)}
          </Button>
          {!state?.canOrder && <p className="text-center text-sm text-muted">Não dá para enviar pedidos agora. Veja o aviso no topo da tela.</p>}
        </div>
      )}
    </Modal>
  )
}
