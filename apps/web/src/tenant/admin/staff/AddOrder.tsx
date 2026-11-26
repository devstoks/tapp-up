import { Minus, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api, errMsg } from '../../../lib/api'
import { brl } from '../../../lib/format'
import { useLoad } from '../../../lib/hooks'
import { Button, ErrorBox, Field, Modal, Spinner, Textarea, cx, useToast } from '../../../panel/ui'
import { useCart } from '../../customer/cart'
import ProductSheet from '../../customer/ProductSheet'
import type { Menu, MenuProduct } from '../../types'
import { choicesLine } from './parts'

/**
 * O atendente anota um pedido na comanda (cliente sem celular, ou "mais um café" dito ao garçom).
 * Usa as mesmas peças do celular do cliente (carrinho, escolha de opções): o preço final continua sendo calculado pelo servidor.
 *
 * Os dois "andares" (lista e escolha de opções) são trocados dentro deste componente, nunca empilhados: duas janelas abertas
 * ao mesmo tempo brigam pelo foco e pelo Esc.
 */
export default function AddOrder({ tabId, tableNumber, onClose, onDone }: { tabId: string; tableNumber: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const menu = useLoad(() => api<Menu>('/tenant/menu'), [])
  const cart = useCart(`mc_staff_draft_${tabId}`, menu.data)
  const [cat, setCat] = useState<string | null>(null)
  const [picking, setPicking] = useState<MenuProduct | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const categories = menu.data?.categories ?? []
  const active = categories.find((c) => c.id === cat) ?? categories[0]
  const inCart = (productId: string) => cart.lines.filter((l) => l.productId === productId).reduce((s, l) => s + l.quantity, 0)

  function tap(p: MenuProduct) {
    if (p.options.length > 0) setPicking(p)
    else cart.add(p.id, 1, [], '')
  }

  async function send() {
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ order: { number: number } }>(`/tenant/admin/tabs/${tabId}/orders`, {
        method: 'POST',
        body: {
          idempotencyKey: cart.attemptKey(), note: note.trim() || undefined, expectedTotalCents: cart.totalCents,
          items: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, note: l.note || undefined, choices: l.choices })),
        },
      })
      cart.clear()
      cart.resetAttempt()
      toast(`Pedido ${r.order.number} enviado para a cozinha.`)
      onDone()
    } catch (e) {
      setError(errMsg(e))
      if ((e as { code?: string }).code === 'PRICE_CHANGED') { const fresh = await menu.reload(); if (fresh) cart.reconcile(fresh) }
      setBusy(false)
    }
  }

  if (picking) {
    return <ProductSheet product={picking} onClose={() => setPicking(null)} onAdd={(q, choices, n) => { cart.add(picking.id, q, choices, n); setPicking(null) }} />
  }

  return (
    <Modal title={`Anotar pedido · mesa ${tableNumber}`} onClose={onClose} wide>
      {menu.loading && !menu.data ? <Spinner /> : menu.error && !menu.data ? <ErrorBox message={menu.error} onRetry={() => void menu.reload()} /> : categories.length === 0 ? <p className="text-sm text-muted">O cardápio ainda não tem produtos ativos.</p> : (
        <div className="space-y-4">
          <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="tablist" aria-label="Categorias">
            {categories.map((c) => (
              <button key={c.id} role="tab" aria-selected={active?.id === c.id} onClick={() => setCat(c.id)} className={cx('shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium', active?.id === c.id ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted')}>{c.name}</button>
            ))}
          </div>
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {active?.products.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{p.name}</p>
                  <p className="text-sm text-muted">{brl(p.priceCents)}{p.options.length > 0 && ' · com opções'}</p>
                </div>
                {inCart(p.id) > 0 && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand-dark tabular-nums">{inCart(p.id)}</span>}
                <button onClick={() => tap(p)} aria-label={`Adicionar ${p.name}`} className="grid size-11 shrink-0 place-items-center rounded-xl border border-line text-ink hover:bg-soft"><Plus className="size-5" aria-hidden /></button>
              </li>
            ))}
          </ul>

          <section aria-label="Itens do pedido" className="rounded-2xl bg-soft p-3">
            <h3 className="mb-2 font-display text-lg font-semibold">Neste pedido</h3>
            {cart.priced.length === 0 ? <p className="text-sm text-muted">Toque em + para adicionar produtos.</p> : (
              <ul className="space-y-3">
                {cart.priced.map(({ line, product, unitCents }) => (
                  <li key={line.key} className="flex items-start gap-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{product?.name ?? 'Item'}</p>
                      {product && line.choices.length > 0 && <p className="text-muted">{choicesLine(product.options.flatMap((g) => g.choices.filter((c) => line.choices.includes(c.id)).map((c) => ({ group: g.name, name: c.name, priceDeltaCents: c.priceDeltaCents }))))}</p>}
                      {line.note && <p className="italic text-muted">“{line.note}”</p>}
                      <p className="text-muted">{brl(unitCents)} cada</p>
                    </div>
                    <div className="inline-flex items-center rounded-xl border border-line bg-card">
                      <button onClick={() => cart.setQty(line.key, line.quantity - 1)} aria-label="Diminuir" className="grid size-10 place-items-center">{line.quantity === 1 ? <Trash2 className="size-4 text-bad" aria-hidden /> : <Minus className="size-4" aria-hidden />}</button>
                      <span className="w-7 text-center font-semibold tabular-nums">{line.quantity}</span>
                      <button onClick={() => cart.setQty(line.key, line.quantity + 1)} aria-label="Aumentar" className="grid size-10 place-items-center"><Plus className="size-4" aria-hidden /></button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <Field label="Recado para a cozinha (opcional)">{(id) => <Textarea id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className="!min-h-16" />}</Field>
          {error && <ErrorBox message={error} />}
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>Voltar</Button>
            <Button variant="primary" loading={busy} disabled={cart.lines.length === 0} onClick={() => void send()}>Enviar para a cozinha · {brl(cart.totalCents)}</Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
