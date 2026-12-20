import { Check, Minus, Plus, Search, Trash2, UserRound, UsersRound, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api, enviarComRetentativa, envioIncerto, errMsg } from '../../../lib/api'
import { brl } from '../../../lib/format'
import { useLoad } from '../../../lib/hooks'
import { Button, ErrorBox, Field, Input, Modal, ModalClose, Spinner, Textarea, cx, useToast } from '../../../panel/ui'
import { useCart, type CartLine } from '../../customer/cart'
import ProductSheet from '../../customer/ProductSheet'
import type { Menu, MenuProduct } from '../../types'
import { choicesLine } from './parts'

/** "Maria", "maria " e "MÁRIA" são a mesma pessoa (igual ao servidor: lib/memberKeys.ts). */
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * O atendente anota um pedido na comanda (cliente sem celular, ou "mais um café" dito ao garçom).
 * Usa as mesmas peças do celular do cliente (carrinho, escolha de opções): o preço final continua sendo calculado pelo servidor.
 *
 * Tela de lista, pensada para tablet e maquininha: à esquerda os produtos (cada linha com + / − no próprio lugar), à direita
 * "Para quem?" e o pedido montado, agrupado por pessoa. No celular as duas partes ficam uma abaixo da outra.
 * `people` = os nomes das pessoas que já estão na mesa.
 *
 * Os dois "andares" (lista e escolha de opções) são trocados dentro deste componente, nunca empilhados: duas janelas abertas
 * ao mesmo tempo brigam pelo foco e pelo Esc.
 */
export default function AddOrder({ tabId, tableNumber, people, initialWho, onClose, onDone }: { tabId: string; tableNumber: string; people: string[]; /** Quem já vem marcado em "Para quem é?" (o botão "Pedido" da pessoa, no painel da mesa). */ initialWho?: string; onClose: () => void; onDone: (info: { number: number; items: number }) => void }) {
  const toast = useToast()
  const menu = useLoad(() => api<Menu>('/tenant/menu'), [])
  const cart = useCart(`mc_staff_draft_${tabId}`, menu.data)
  const [cat, setCat] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [picking, setPicking] = useState<MenuProduct | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Para quem os próximos itens entram ('' = sem nome). Começa na primeira pessoa da mesa.
  const [who, setWho] = useState<string>(initialWho && people.includes(initialWho) ? initialWho : people[0] ?? '')
  const [extra, setExtra] = useState<string[]>([])
  const [newName, setNewName] = useState<string | null>(null) // null = campo fechado
  const [moving, setMoving] = useState<string | null>(null) // linha cuja pessoa está sendo trocada

  const names = useMemo(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const n of [...people, ...extra, ...cart.lines.map((l) => l.dinerName ?? ''), who]) {
      const k = norm(n)
      if (k && !seen.has(k)) { seen.add(k); out.push(n.trim()) }
    }
    return out
  }, [people, extra, cart.lines, who])
  const same = (a: string, b: string) => norm(a) === norm(b)
  const nameOf = (n: string) => (n ? n : 'Sem nome')

  const categories = menu.data?.categories ?? []
  const active = categories.find((c) => c.id === cat) ?? categories[0]
  const q = norm(search)
  const shown = q
    ? categories.flatMap((c) => c.products.filter((p) => norm(p.name).includes(q)).map((p) => ({ p, cat: c.name })))
    : (active?.products ?? []).map((p) => ({ p, cat: '' }))

  /** Quanto de um produto (sem opções) já está no pedido PARA A PESSOA ESCOLHIDA. */
  const lineFor = (p: MenuProduct) => cart.lines.find((l) => l.productId === p.id && l.choices.length === 0 && !l.note && same(l.dinerName ?? '', who))
  const totalOf = (p: MenuProduct) => cart.lines.filter((l) => l.productId === p.id).reduce((s, l) => s + l.quantity, 0)

  function addPerson() {
    const n = (newName ?? '').trim().slice(0, 40)
    if (!n) { setNewName(null); return }
    const known = names.find((x) => same(x, n))
    if (!known) setExtra((e) => [...e, n])
    setWho(known ?? n)
    setNewName(null)
  }

  async function send() {
    setBusy(true)
    setError(null)
    try {
      // Mesma chave em todas as tentativas: se a resposta se perdeu mas o pedido chegou, o servidor devolve o que já existe (não duplica).
      const idempotencyKey = cart.attemptKey()
      const r = await enviarComRetentativa(() => api<{ order: { number: number } }>(`/tenant/admin/tabs/${tabId}/orders`, {
        method: 'POST',
        body: {
          idempotencyKey, note: note.trim() || undefined, expectedTotalCents: cart.totalCents,
          items: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, note: l.note || undefined, choices: l.choices, dinerName: l.dinerName || undefined })),
        },
      }))
      const items = cart.lines.reduce((s, l) => s + l.quantity, 0)
      cart.clear()
      cart.resetAttempt()
      toast(`Pedido ${r.order.number} enviado para a cozinha.`)
      onDone({ number: r.order.number, items })
    } catch (e) {
      // Sem saber se chegou: o carrinho fica como está, com a mesma chave; tocar em Enviar de novo não duplica.
      setError(envioIncerto(e)
        ? 'A internet falhou no meio do envio e o pedido pode ter chegado. Confira na comanda antes de mudar alguma coisa. Tocar em Enviar de novo não duplica o pedido.'
        : errMsg(e))
      if ((e as { code?: string }).code === 'PRICE_CHANGED') { const fresh = await menu.reload(); if (fresh) cart.reconcile(fresh) }
      setBusy(false)
    }
  }

  if (picking) {
    return <ProductSheet product={picking} onClose={() => setPicking(null)} onAdd={(qty, choices, n) => { cart.add(picking.id, qty, choices, n, who); setPicking(null) }} />
  }

  // Pedido montado, por pessoa (na ordem em que as pessoas aparecem nos botões; "sem nome" por último).
  const groups = [...names, ''].map((n) => ({ name: n, rows: cart.priced.filter((x) => same(x.line.dinerName ?? '', n)) })).filter((g) => g.rows.length > 0)
  const showHeads = groups.length > 1 || (groups[0]?.name ?? '') !== ''

  const chip = (on: boolean) => cx('inline-flex min-h-12 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border-2 px-4 text-[16px] font-semibold transition active:scale-[0.97]', on ? 'border-ink bg-ink text-white' : 'border-edge bg-card text-ink hover:bg-soft')

  const whoPicker = (
    <section aria-label="Para quem é" className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="whitespace-nowrap text-[18px] font-bold">Para quem é?</h3>
        <p className="hidden truncate text-[13.5px] text-muted md:block">Os próximos itens entram para <b className="text-ink">{nameOf(who)}</b></p>
      </div>
      <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
        {names.map((n) => (
          <button key={n} type="button" onClick={() => setWho(n)} aria-pressed={same(n, who)} className={chip(same(n, who))}>
            {same(n, who) ? <Check className="size-4" aria-hidden /> : <UserRound className="size-4 opacity-60" aria-hidden />}
            <span className="max-w-[10rem] truncate">{n}</span>
          </button>
        ))}
        <button type="button" onClick={() => setWho('')} aria-pressed={who === ''} className={chip(who === '')}>
          {who === '' ? <Check className="size-4" aria-hidden /> : <UsersRound className="size-4 opacity-60" aria-hidden />}Sem nome
        </button>
        {newName === null && (
          <button type="button" onClick={() => setNewName('')} className="inline-flex min-h-12 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 border-dashed border-edge px-4 text-[16px] font-semibold text-muted transition hover:bg-soft hover:text-ink">
            <Plus className="size-4" aria-hidden />Outra pessoa
          </button>
        )}
      </div>
      {newName !== null && (
        <form onSubmit={(e) => { e.preventDefault(); addPerson() }} className="flex gap-2">
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={40} placeholder="Nome da pessoa" aria-label="Nome da pessoa" autoFocus style={{ minHeight: 48 }} />
          <Button type="submit" variant="dark" className="min-h-12 shrink-0 px-5" disabled={!newName.trim()}>Usar</Button>
          <Button type="button" variant="ghost" className="min-h-12 shrink-0" onClick={() => setNewName(null)} aria-label="Cancelar">Cancelar</Button>
        </form>
      )}
    </section>
  )

  const list = (
    <section aria-label="Produtos" className="min-w-0">
      <div className="-mx-1 space-y-3 bg-card px-1 pb-3 md:sticky md:top-0 md:z-[5]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar produto" aria-label="Buscar produto" style={{ minHeight: 48, paddingLeft: 44, paddingRight: 44 }} />
          {search && <button type="button" onClick={() => setSearch('')} aria-label="Limpar busca" className="absolute right-1.5 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-lg text-muted hover:bg-soft"><X className="size-5" aria-hidden /></button>}
        </div>
        {!q && (
          <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="tablist" aria-label="Categorias">
            {categories.map((c) => {
              const on = active?.id === c.id
              return <button key={c.id} type="button" role="tab" aria-selected={on} onClick={() => setCat(c.id)} className={cx('min-h-11 shrink-0 rounded-full border-2 px-4 text-[15px] font-semibold transition', on ? 'border-ink bg-ink text-white' : 'border-line bg-card text-ink hover:border-edge')}>{c.name}</button>
            })}
          </div>
        )}
      </div>
      {shown.length === 0 ? <p className="rounded-2xl bg-soft p-4 text-[15px] text-muted">{q ? 'Nenhum produto com esse nome.' : 'Esta categoria não tem produtos ativos.'}</p> : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line">
          {shown.map(({ p, cat: catName }) => {
            const line = p.options.length === 0 ? lineFor(p) : undefined
            const total = totalOf(p)
            return (
              <li key={p.id} className={cx('flex min-h-[72px] items-center gap-3 px-4 py-2.5', total > 0 && 'bg-soft/60')}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[17px] font-semibold leading-snug">{p.name}</p>
                  <p className="truncate text-[14px] text-muted">
                    {brl(p.priceCents)}{p.options.length > 0 && ' · tem opções'}{catName && ` · ${catName}`}{p.soldOut && ' · acabou'}{total > 0 && !line && p.options.length === 0 && ` · ${total} no pedido`}
                  </p>
                </div>
                {p.options.length > 0 && total > 0 && <span className="grid h-7 min-w-7 place-items-center rounded-full bg-ink px-2 text-[13px] font-bold tabular-nums text-white" aria-label={`${total} no pedido`}>{total}</span>}
                {line ? (
                  <div className="inline-flex shrink-0 items-center rounded-xl border-2 border-ink bg-card" role="group" aria-label={`Quantidade de ${p.name}`}>
                    <button type="button" onClick={() => cart.setQty(line.key, line.quantity - 1)} aria-label={`Tirar ${p.name}`} className="grid size-12 place-items-center rounded-l-[10px] active:bg-soft">{line.quantity === 1 ? <Trash2 className="size-5 text-bad" aria-hidden /> : <Minus className="size-5" aria-hidden />}</button>
                    <span className="w-9 text-center text-[18px] font-bold tabular-nums" aria-live="polite">{line.quantity}</span>
                    <button type="button" onClick={() => cart.add(p.id, 1, [], '', who)} aria-label={`Mais um ${p.name}`} className="grid size-12 place-items-center rounded-r-[10px] active:bg-soft"><Plus className="size-5" aria-hidden /></button>
                  </div>
                ) : (
                  <button type="button" disabled={p.soldOut} onClick={() => (p.options.length > 0 ? setPicking(p) : cart.add(p.id, 1, [], '', who))} aria-label={`Adicionar ${p.name}`} className="grid size-12 shrink-0 place-items-center rounded-xl border-2 border-edge bg-card text-ink transition hover:border-ink active:scale-95 active:bg-soft disabled:opacity-40"><Plus className="size-6" aria-hidden /></button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )

  const lineRow = ({ line, product, unitCents }: { line: CartLine; product: MenuProduct | null; unitCents: number }) => (
    <li key={line.key} className="space-y-2">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold leading-snug">{product?.name ?? 'Item'}</p>
          {product && line.choices.length > 0 && <p className="text-[13.5px] text-muted">{choicesLine(product.options.flatMap((g) => g.choices.filter((c) => line.choices.includes(c.id)).map((c) => ({ group: g.name, name: c.name, priceDeltaCents: c.priceDeltaCents }))))}</p>}
          {line.note && <p className="text-[13.5px] italic text-muted">“{line.note}”</p>}
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[14px] text-muted">
            <span className="tabular-nums">{brl(unitCents * line.quantity)}</span>
            <button type="button" onClick={() => setMoving(moving === line.key ? null : line.key)} aria-expanded={moving === line.key} className="inline-flex min-h-8 items-center gap-1 rounded-lg px-1.5 font-semibold text-info hover:bg-info-soft">
              <UserRound className="size-3.5" aria-hidden />Trocar pessoa
            </button>
          </p>
        </div>
        <div className="inline-flex shrink-0 items-center rounded-xl border border-edge bg-card">
          <button type="button" onClick={() => cart.setQty(line.key, line.quantity - 1)} aria-label={line.quantity === 1 ? 'Tirar do pedido' : 'Diminuir'} className="grid size-11 place-items-center rounded-l-xl active:bg-soft">{line.quantity === 1 ? <Trash2 className="size-4 text-bad" aria-hidden /> : <Minus className="size-4" aria-hidden />}</button>
          <span className="w-8 text-center text-[16px] font-bold tabular-nums">{line.quantity}</span>
          <button type="button" onClick={() => cart.setQty(line.key, line.quantity + 1)} aria-label="Aumentar" className="grid size-11 place-items-center rounded-r-xl active:bg-soft"><Plus className="size-4" aria-hidden /></button>
        </div>
      </div>
      {moving === line.key && (
        <div className="flex flex-wrap gap-1.5 rounded-xl bg-soft p-2" role="group" aria-label="Passar este item para">
          {[...names, ''].map((n) => (
            <button key={n || '_'} type="button" onClick={() => { cart.setDiner(line.key, n); setMoving(null) }} aria-pressed={same(n, line.dinerName ?? '')} className={cx('inline-flex min-h-10 items-center rounded-full border-2 px-3.5 text-[14.5px] font-semibold', same(n, line.dinerName ?? '') ? 'border-ink bg-ink text-white' : 'border-edge bg-card text-ink hover:bg-soft')}>{nameOf(n)}</button>
          ))}
        </div>
      )}
    </li>
  )

  const order = (
    <section aria-label="Itens do pedido" className="space-y-3">
      <h3 className="text-[18px] font-bold">Neste pedido</h3>
      {cart.priced.length === 0 ? (
        <p className="rounded-2xl bg-soft p-4 text-[15px] text-muted">Toque no <b className="text-ink">+</b> de um produto para adicionar. Ele entra para <b className="text-ink">{nameOf(who)}</b>.</p>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <div key={g.name || '_'} className="rounded-2xl border border-line p-3">
              {showHeads && (
                <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-line pb-2">
                  <p className="flex items-center gap-1.5 text-[15px] font-bold"><UserRound className="size-4 text-muted" aria-hidden />{nameOf(g.name)}</p>
                  <p className="text-[14px] font-semibold tabular-nums text-muted">{brl(g.rows.reduce((s, x) => s + x.unitCents * x.line.quantity, 0))}</p>
                </div>
              )}
              <ul className="space-y-3.5">{g.rows.map(lineRow)}</ul>
            </div>
          ))}
        </div>
      )}
      <Field label="Recado para a cozinha (opcional)">{(id) => <Textarea id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className="!min-h-16" />}</Field>
    </section>
  )

  return (
    <Modal title={`Anotar pedido · mesa ${tableNumber}`} onClose={onClose} bare dirty={false}>
      <div className="mx-auto flex max-h-[calc(var(--tp-vh)-1.5rem)] w-full max-w-[1080px] flex-col overflow-hidden rounded-3xl bg-card shadow-2xl md:h-[min(820px,calc(var(--tp-vh)-1.5rem))]">
        <header className="flex items-center gap-3 border-b border-line px-5 py-3.5 md:px-7">
          <h2 className="min-w-0 text-[22px] font-bold leading-tight md:text-[28px]">Anotar pedido</h2>
          <span className="shrink-0 whitespace-nowrap rounded-full bg-soft px-3 py-1 text-[14px] font-semibold text-muted">Mesa {tableNumber}</span>
          <ModalClose className="-mr-2 ml-auto" />
        </header>

        {menu.loading && !menu.data ? <div className="p-8"><Spinner /></div> : menu.error && !menu.data ? <div className="p-6"><ErrorBox message={menu.error} onRetry={() => void menu.reload()} /></div> : categories.length === 0 ? <p className="p-6 text-[15px] text-muted">O cardápio ainda não tem produtos ativos.</p> : (
          <>
            <div className="grid min-h-0 flex-1 content-start grid-cols-[minmax(0,1fr)] gap-5 overflow-y-auto p-5 md:grid-cols-[minmax(0,1fr)_380px] md:grid-rows-[auto_minmax(0,1fr)] md:gap-x-7 md:gap-y-5 md:overflow-hidden md:p-7">
              {/* celular: "para quem" fica colado no topo enquanto se rola a lista, para o atendente sempre ver para quem está anotando */}
              <div className="sticky top-0 z-10 -mx-5 -mt-5 border-b border-line bg-card px-5 pb-3 pt-3 md:static md:z-auto md:col-start-2 md:row-start-1 md:mx-0 md:mt-0 md:border-0 md:p-0">{whoPicker}</div>
              <div className="min-w-0 md:col-start-1 md:row-span-2 md:row-start-1 md:min-h-0 md:overflow-y-auto md:pr-1">{list}</div>
              <div className="min-w-0 md:col-start-2 md:row-start-2 md:min-h-0 md:overflow-y-auto md:pr-1">{order}</div>
            </div>
            {error && <div className="border-t border-line px-5 py-2 md:px-7"><ErrorBox message={error} /></div>}
            <footer className="flex items-center gap-3 border-t border-line bg-card px-5 py-3.5 md:px-7">
              <div className="min-w-0">
                <p className="text-[13.5px] text-muted">{cart.count === 0 ? 'Nada no pedido' : cart.count === 1 ? '1 item' : `${cart.count} itens`}</p>
                <p className="text-[22px] font-bold leading-tight tabular-nums">{brl(cart.totalCents)}</p>
              </div>
              <Button variant="primary" className="ml-auto min-h-14 px-6 text-[17px] font-bold md:px-9" loading={busy} disabled={cart.lines.length === 0} onClick={() => void send()}><span className="md:hidden">Enviar pedido</span><span className="hidden md:inline">Enviar para a cozinha</span></Button>
            </footer>
          </>
        )}
      </div>
    </Modal>
  )
}
