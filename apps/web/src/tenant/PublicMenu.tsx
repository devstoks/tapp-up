import { Clock, Plus, ReceiptText, ShoppingBag, Users } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { brl } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { Button, Empty, ErrorBox, Spinner, ToastProvider, cx, useToast } from '../panel/ui'
import { useCart } from './customer/cart'
import CartSheet from './customer/CartSheet'
import ProductSheet from './customer/ProductSheet'
import TabSheet, { BellButton } from './customer/TabSheet'
import { useTable } from './customer/useTable'
import { rangeLabel, type Menu, type MenuCategory, type MenuProduct, type TenantInfo } from './types'

/**
 * O cardápio como um feed: uma faixa de "stories" com as categorias no topo e, abaixo, cada produto como um post
 * (foto quadrada que desliza de lado, nome, preço, descrição). É a linguagem que o cliente já usa todo dia no celular.
 *
 * Com o código da mesa na página (o que o QR/NFC abre: /m/<código>) o cardápio vira pedido: o cliente escolhe, personaliza, envia, acompanha
 * a comanda e pede a conta. Sem o código (endereço aberto direto) continua sendo só vitrine.
 */

/** Foto quadrada que desliza de lado (várias fotos) e mostra bolinhas de posição. */
function Photos({ product }: { product: MenuProduct }) {
  const ref = useRef<HTMLDivElement>(null)
  const [i, setI] = useState(0)
  if (product.images.length === 0) {
    return (
      <div className="grid aspect-square place-items-center bg-brand-soft" aria-hidden>
        <span className="font-display text-6xl font-semibold text-brand/40">{product.name.slice(0, 1).toUpperCase()}</span>
      </div>
    )
  }
  return (
    <div className="relative">
      <div
        ref={ref}
        className="no-scrollbar flex aspect-square snap-x snap-mandatory overflow-x-auto bg-soft"
        onScroll={(e) => setI(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
      >
        {product.images.map((src, n) => (
          <img key={src} src={src} alt={n === 0 ? product.name : `${product.name}, foto ${n + 1}`} loading={n === 0 ? 'eager' : 'lazy'} decoding="async" className="aspect-square w-full shrink-0 snap-center object-cover" />
        ))}
      </div>
      {product.images.length > 1 && (
        <div className="absolute inset-x-0 bottom-2.5 flex justify-center gap-1.5" aria-hidden>
          {product.images.map((s, n) => <span key={s} className={cx('size-1.5 rounded-full transition', n === i ? 'bg-white' : 'bg-white/50')} />)}
        </div>
      )}
    </div>
  )
}

function Post({ p, onAdd }: { p: MenuProduct; onAdd?: () => void }) {
  return (
    <article className="overflow-hidden bg-card">
      <Photos product={p} />
      <div className="px-4 pb-5 pt-3.5">
        <div className="flex items-baseline justify-between gap-4">
          <h3 className="font-display text-xl font-semibold leading-snug">{p.name}</h3>
          <p className="shrink-0 font-display text-xl font-semibold text-brand-dark">{brl(p.priceCents)}</p>
        </div>
        {p.description && <p className="mt-1 text-[15px] leading-relaxed text-muted">{p.description}</p>}
        {(p.prep || p.serves) && (
          <ul className="mt-3 flex flex-wrap gap-2 text-xs text-muted">
            {p.prep && <li className="inline-flex items-center gap-1.5 rounded-full bg-soft px-2.5 py-1"><Clock className="size-3.5" aria-hidden /> {rangeLabel(p.prep, 'min')}</li>}
            {p.serves && <li className="inline-flex items-center gap-1.5 rounded-full bg-soft px-2.5 py-1"><Users className="size-3.5" aria-hidden /> {p.serves.max === 1 ? 'Serve 1 pessoa' : `Serve ${rangeLabel(p.serves, 'pessoas')}`}</li>}
          </ul>
        )}
        {onAdd && (
          <Button variant="secondary" className="mt-4 h-11 w-full" onClick={onAdd} aria-label={`Adicionar ${p.name} ao pedido`}>
            <Plus className="size-4" aria-hidden /> Adicionar
          </Button>
        )}
      </div>
    </article>
  )
}

/** O "story": um anel com a foto da categoria (ou a inicial). Tocar leva até a seção. */
function Story({ c, active, onPick }: { c: MenuCategory; active: boolean; onPick: () => void }) {
  const cover = c.products.find((p) => p.images[0])?.images[0]
  return (
    <button onClick={onPick} className="flex w-[4.5rem] shrink-0 flex-col items-center gap-1.5" aria-current={active ? 'true' : undefined}>
      <span className={cx('rounded-full p-[2.5px] transition', active ? 'bg-gradient-to-tr from-brand-dark via-brand to-[#d9a441]' : 'bg-line')}>
        <span className="block rounded-full bg-page p-[2.5px]">
          {cover ? (
            <img src={cover} alt="" className="size-14 rounded-full object-cover" />
          ) : (
            <span className="grid size-14 place-items-center rounded-full bg-brand-soft font-display text-xl font-semibold text-brand-dark">{c.name.slice(0, 1).toUpperCase()}</span>
          )}
        </span>
      </span>
      <span className={cx('w-full truncate text-center text-xs', active ? 'font-semibold text-ink' : 'text-muted')}>{c.name}</span>
    </button>
  )
}

/** Faixa de aviso que explica, em uma frase, por que (ou como) dá para pedir agora. */
function PhaseBanner({ table, hasCode, onOpenTab, onReopen, reopening }: { table: ReturnType<typeof useTable>; hasCode: boolean; onOpenTab: () => void; onReopen: () => void; reopening: boolean }) {
  const { state, error } = table
  if (!hasCode) return <p className="bg-soft px-4 py-2.5 text-center text-sm text-muted">Para fazer o pedido, leia o QR code da sua mesa.</p>
  if (error && !state) return <div className="p-4"><ErrorBox message={error.message} onRetry={() => void table.enter()} /></div>
  if (!state) return null
  switch (state.phase) {
    case 'AWAITING_STAFF':
      return <p className="bg-warn-soft px-4 py-2.5 text-center text-sm font-medium text-warn">Chame um atendente para abrir a sua mesa. Enquanto isso, veja o cardápio.</p>
    case 'BILL_REQUESTED':
      return (
        <div className="flex items-center justify-between gap-3 bg-brand-soft px-4 py-2.5 text-sm">
          <span className="font-medium text-brand-dark">Comanda encerrada. Os pedidos estão pausados.</span>
          <Button small variant="primary" loading={reopening} onClick={onReopen}>Quero pedir mais</Button>
        </div>
      )
    case 'PAYING':
      return <p className="bg-warn-soft px-4 py-2.5 text-center text-sm font-medium text-warn" role="status">Aguardando pagamento. Um atendente está com a sua conta.</p>
    case 'PAID':
      return (
        <div className="flex items-center justify-between gap-3 bg-ok-soft px-4 py-2.5 text-sm text-ok">
          <span className="font-medium">Comanda paga. Obrigado pela visita!</span>
          <button onClick={onOpenTab} className="font-medium underline">Ver comanda</button>
        </div>
      )
    case 'CANCELED':
      return <p className="bg-bad-soft px-4 py-2.5 text-center text-sm font-medium text-bad">Esta comanda foi cancelada. Fale com um atendente.</p>
    default:
      return null
  }
}

type Sheet = null | { kind: 'product'; product: MenuProduct } | { kind: 'cart' } | { kind: 'tab' }

function MenuScreen({ tenant }: { tenant: TenantInfo }) {
  const { code } = useParams()
  const toast = useToast()
  const menu = useLoad(() => api<Menu>('/tenant/menu'), [])
  const table = useTable(code)
  const cart = useCart(`mc-cart:${tenant.slug}:${code ?? '-'}`, menu.data)
  const [sheet, setSheet] = useState<Sheet>(null)
  const [reopening, setReopening] = useState(false)
  const [active, setActive] = useState<string | null>(null)
  const sections = useRef(new Map<string, HTMLElement>())
  const state = table.state
  const tab = state?.tab ?? null

  // Qual categoria está na tela agora? Acende o anel certo enquanto a pessoa rola.
  useEffect(() => {
    const cats = menu.data?.categories ?? []
    if (!cats.length) return
    setActive((a) => a ?? cats[0]!.id)
    const io = new IntersectionObserver(
      (entries) => {
        const seen = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (seen) setActive((seen.target as HTMLElement).dataset.cat ?? null)
      },
      { rootMargin: '-120px 0px -65% 0px' },
    )
    sections.current.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [menu.data])

  const go = (id: string) => {
    setActive(id)
    sections.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  /** O cardápio mudou enquanto a pessoa montava o pedido: recarrega e tira do pedido o que não vale mais. */
  async function onMenuChanged() {
    const fresh = await menu.reload()
    if (!fresh) return
    const removed = cart.reconcile(fresh)
    if (removed.length) toast(`Saíram do pedido porque o cardápio mudou: ${[...new Set(removed)].join(', ')}.`, 'bad')
  }

  async function reopen() {
    setReopening(true)
    try {
      await table.act('/reopen')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Não foi possível voltar a pedir.', 'bad')
      await table.refresh()
    } finally {
      setReopening(false)
    }
  }

  const canOrder = !!code && !!state?.canOrder
  const showBar = !!code && !!state && (cart.count > 0 || !!tab)

  return (
    <div className="mx-auto min-h-dvh max-w-[480px] bg-page md:border-x md:border-line">
      <header className="sticky top-0 z-30 border-b border-line bg-page/95 backdrop-blur">
        <div className="flex items-center justify-between gap-3 px-4 pt-3">
          <h1 className="truncate font-display text-2xl font-semibold">{tenant.name}</h1>
          {state?.table && <span className="shrink-0 rounded-full bg-brand px-3 py-1 text-sm font-medium text-white">Mesa {state.table.number}</span>}
        </div>
        {state?.bell && <div className="flex px-4 pt-2"><BellButton table={table} /></div>}
        {menu.data && menu.data.categories.length > 0 && (
          <nav aria-label="Categorias" className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-3 pt-3">
            {menu.data.categories.map((c) => <Story key={c.id} c={c} active={active === c.id} onPick={() => go(c.id)} />)}
          </nav>
        )}
      </header>

      {tenant.status === 'ONBOARDING' && <p className="bg-warn-soft px-4 py-2 text-center text-xs font-medium text-warn">Esta casa está em implantação: o cardápio pode mudar.</p>}
      <PhaseBanner table={table} hasCode={!!code} onOpenTab={() => setSheet({ kind: 'tab' })} onReopen={() => void reopen()} reopening={reopening} />

      <main className={showBar ? 'pb-32' : 'pb-16'}>
        {menu.loading && !menu.data ? <Spinner /> : menu.error ? (
          <div className="p-4"><ErrorBox message={menu.error} onRetry={() => void menu.reload()} /></div>
        ) : menu.data!.categories.length === 0 ? (
          <div className="p-4"><Empty>O cardápio ainda está sendo preparado. Peça ajuda a um atendente.</Empty></div>
        ) : (
          menu.data!.categories.map((c) => (
            <section key={c.id} data-cat={c.id} ref={(el) => { if (el) sections.current.set(c.id, el); else sections.current.delete(c.id) }} className="scroll-mt-32">
              <h2 className="px-4 pb-2 pt-6 font-display text-2xl font-semibold">{c.name}</h2>
              <div className="divide-y divide-line border-y border-line">
                {c.products.map((p) => <Post key={p.id} p={p} onAdd={canOrder ? () => setSheet({ kind: 'product', product: p }) : undefined} />)}
              </div>
            </section>
          ))
        )}
      </main>

      {showBar && (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 mx-auto flex max-w-[480px] gap-2 border-t border-line bg-page/95 px-4 pt-3 pb-3 backdrop-blur">
          {tab && (
            <Button className={cx('h-12', cart.count > 0 && canOrder ? 'px-4' : 'flex-1 text-base')} onClick={() => setSheet({ kind: 'tab' })} aria-label="Abrir a comanda da mesa">
              <ReceiptText className="size-5" aria-hidden />
              {cart.count > 0 && canOrder ? null : <>Minha comanda · {brl(tab.totalCents)}</>}
            </Button>
          )}
          {cart.count > 0 && canOrder && (
            <Button variant="primary" className="h-12 flex-1 text-base" onClick={() => setSheet({ kind: 'cart' })}>
              <ShoppingBag className="size-5" aria-hidden /> Ver pedido ({cart.count}) · {brl(cart.totalCents)}
            </Button>
          )}
        </div>
      )}

      {sheet?.kind === 'product' && <ProductSheet product={sheet.product} onClose={() => setSheet(null)} onAdd={(q, choices, note) => cart.add(sheet.product.id, q, choices, note)} />}
      {sheet?.kind === 'cart' && <CartSheet cart={cart} table={table} onClose={() => setSheet(null)} onMenuChanged={onMenuChanged} onSent={(n) => { setSheet({ kind: 'tab' }); toast(`Pedido ${n} enviado para a cozinha.`) }} />}
      {sheet?.kind === 'tab' && <TabSheet table={table} onClose={() => setSheet(null)} onOrderMore={() => setSheet(null)} />}
    </div>
  )
}

export default function PublicMenu({ tenant }: { tenant: TenantInfo }) {
  return (
    <ToastProvider>
      <MenuScreen tenant={tenant} />
    </ToastProvider>
  )
}
