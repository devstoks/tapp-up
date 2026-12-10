import { ArrowLeft, ChevronDown, Info, Search, ShoppingBag, X } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { Menu, MenuBanner, MenuCategory, MenuProduct, MenuShowcase } from '../types'
import { BannerCarousel } from './BannerCarousel'
import { BrandMark } from './Home'
import { ProductCard, Shelf } from './Shelf'
import { cn } from './ui/cn'
import { firstName, greeting } from './ui/greeting'
import { NIGHT } from './ui/night'

type Props = {
  company: Menu['company']
  tableNumber: string | null
  customerName: string
  /** As categorias do cardápio, na ordem (só as que têm produto ativo). */
  categories: MenuCategory[]
  /** Vitrines montadas pelo servidor (mais vendidos, novidades, as da casa). Só chegam as que têm produto. */
  showcases: MenuShowcase[]
  /** Banners do topo do cardápio e os pequenos que ficam entre as seções. */
  topBanners: MenuBanner[]
  midBanners: MenuBanner[]
  /** Só com o QR da mesa dá para pedir. */
  canAdd: boolean
  /** O QR da mesa foi lido (a comanda existe). */
  canComanda: boolean
  /** Por que não dá para pedir agora (sem QR, mesa fechada...). Aparece como um aviso no topo. */
  notice: string | null
  draftCount: number
  /** Com mais de uma pessoa na mesa: para quem os itens entram agora (um toque troca). Sem isso, não aparece. */
  orderingFor?: { name: string; onChange: () => void } | null
  /** A tela está escondida atrás de outra (os banners param de passar). */
  paused?: boolean
  /** Um banner de "categoria" pediu para abrir esta categoria. `n` muda a cada pedido, para repetir o mesmo destino. */
  focus?: { categoryId: string; n: number } | null
  onOpenProduct: (p: MenuProduct) => void
  onAdd: (p: MenuProduct) => void
  onOpenComanda: () => void
  onBannerAction: (b: MenuBanner) => void
}

const plain = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/** 'all' = prateleiras; `c:<id>` = uma categoria; `s:<id>` = uma vitrine ("Ver todos"). */
type View = 'all' | `c:${string}` | `s:${string}`

/**
 * O cardápio: cabeçalho (logo, saudação, mesa, busca e comanda), banners do painel, categorias em chips e as vitrines na horizontal
 * ("Mais vendidos", "Novidades", as da casa e uma por categoria). Toque no produto abre o Feed dele; o "+" adiciona direto.
 */
export function Cardapio(p: Props) {
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [view, setView] = useState<View>('all')
  const scroller = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const who = firstName(p.customerName)
  const q = plain(query.trim())

  const byId = useMemo(() => new Map(p.categories.flatMap((c) => c.products).map((x) => [x.id, x] as const)), [p.categories])

  // Uma prateleira por vitrine do painel e uma por categoria (a de destaque da casa primeiro). Nunca vazia.
  const shelves = useMemo(() => {
    const out: { id: string; key: View; title: string; products: MenuProduct[] }[] = []
    for (const s of p.showcases) {
      const items = s.productIds.map((id) => byId.get(id)).filter((x): x is MenuProduct => !!x)
      if (items.length > 0) out.push({ id: s.id, key: `s:${s.id}`, title: s.title, products: items })
    }
    const cats = [...p.categories].sort((a, b) => Number(!!b.featured) - Number(!!a.featured))
    for (const c of cats) if (c.products.length > 0) out.push({ id: c.id, key: `c:${c.id}`, title: c.name, products: c.products })
    return out
  }, [p.showcases, p.categories, byId])

  const results = useMemo(() => (q ? p.categories.flatMap((c) => c.products).filter((x) => plain(`${x.name} ${x.description ?? ''}`).includes(q)) : []), [p.categories, q])

  // Banner de categoria (ou "Ver todos"): abre a categoria e volta ao topo.
  useEffect(() => {
    if (!p.focus) return
    if (p.categories.some((c) => c.id === p.focus!.categoryId)) { setView(`c:${p.focus.categoryId}`); setQuery(''); scroller.current?.scrollTo({ top: 0 }) }
  }, [p.focus]) // eslint-disable-line react-hooks/exhaustive-deps

  const openSearch = () => { setSearchOpen(true); setTimeout(() => searchInput.current?.focus(), 30) }
  const closeSearch = () => { setSearchOpen(false); setQuery('') }
  const go = (v: View) => { setView(v); setQuery(''); scroller.current?.scrollTo({ top: 0 }) }

  const activeCat = view.startsWith('c:') ? p.categories.find((c) => `c:${c.id}` === view) ?? null : null
  const activeShelf = view.startsWith('s:') ? shelves.find((s) => s.key === view) ?? null : null
  // Se a categoria/vitrine que estava aberta sumiu (cardápio mudou), volta para as prateleiras.
  const shown: View = view === 'all' || activeCat || activeShelf ? view : 'all'
  const grid = q ? results : activeCat ? activeCat.products : activeShelf ? activeShelf.products : null
  const gridTitle = q ? 'Resultados' : activeCat?.name ?? activeShelf?.title ?? ''

  // Banners pequenos entre as seções: um depois da 2ª, outro depois da 4ª... o que sobrar vai no fim.
  const midAt = (i: number) => (i % 2 === 1 ? p.midBanners[Math.floor(i / 2)] : undefined)
  const midLeft = p.midBanners.slice(Math.ceil(shelves.length / 2))

  const cards = (items: MenuProduct[]) => (
    <div className="grid grid-cols-2 gap-x-3 gap-y-5 px-5 md:grid-cols-3">
      {items.map((it) => <ProductCard key={it.id} product={it} canAdd={p.canAdd} onOpen={() => p.onOpenProduct(it)} onAdd={() => p.onAdd(it)} />)}
    </div>
  )

  return (
    <div className="absolute inset-0 flex flex-col bg-c-bg text-c-text" data-testid="cardapio">
      <div ref={scroller} className={cn('flex-1 overflow-y-auto overscroll-contain', NIGHT.noBar)} style={{ touchAction: 'pan-y', paddingBottom: 'calc(env(safe-area-inset-bottom) + 92px)' }}>
        <header className="flex items-center gap-3 px-5 pt-[calc(env(safe-area-inset-top)+16px)]">
          <BrandMark company={p.company} size={40} />
          <div className="min-w-0 flex-1 leading-tight">
            <h1 className="text-[16px] font-bold tracking-tight truncate">{greeting()}{who ? `, ${who}` : ''}</h1>
            <p className={cn('text-[12.5px] truncate', NIGHT.muted)}>{p.tableNumber ? `Mesa ${p.tableNumber} · ` : ''}{p.company.name}</p>
          </div>
          <button type="button" onClick={searchOpen ? closeSearch : openSearch} aria-label={searchOpen ? 'Fechar a busca' : 'Buscar no cardápio'} aria-expanded={searchOpen} data-testid="search-toggle" className={NIGHT.round}>
            {searchOpen ? <X className="size-[18px]" strokeWidth={2} /> : <Search className="size-[18px]" strokeWidth={2} />}
          </button>
          {p.canComanda && (
            <button type="button" onClick={p.onOpenComanda} aria-label={`Abrir a comanda${p.draftCount ? `, ${p.draftCount} no pedido` : ''}`} data-testid="header-comanda" className={cn(NIGHT.round, 'relative')}>
              <ShoppingBag className="size-[18px]" strokeWidth={2} />
              {p.draftCount > 0 && <span className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[var(--menu-accent)] px-1 text-[10px] font-extrabold text-c-on-accent">{p.draftCount}</span>}
            </button>
          )}
        </header>

        {searchOpen && (
          <div className="px-5 pt-3.5">
            <label className="flex h-12 items-center gap-2.5 rounded-full border border-c-line bg-c-card px-4 transition-colors focus-within:border-[color:var(--menu-accent)]">
              <Search className="size-[18px] shrink-0 text-c-faint" strokeWidth={2} aria-hidden />
              <input
                ref={searchInput} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar no cardápio" aria-label="Buscar no cardápio"
                enterKeyHint="search" autoComplete="off" onKeyDown={(e) => { if (e.key === 'Escape') closeSearch() }}
                className="min-w-0 flex-1 bg-transparent text-[16px] text-c-text outline-none placeholder:text-c-ph [&::-webkit-search-cancel-button]:hidden"
              />
              {query && <button type="button" onClick={() => setQuery('')} aria-label="Limpar a busca" className="grid size-6 place-items-center rounded-full bg-c-chip"><X className="size-3.5" strokeWidth={2.4} /></button>}
            </label>
          </div>
        )}

        {p.orderingFor && (
          <div className="px-5 pt-3.5">
            <button
              type="button" onClick={p.orderingFor.onChange} aria-label={`Pedindo para ${p.orderingFor.name}. Toque para trocar a pessoa`}
              className="flex max-w-full items-center gap-2 rounded-full border border-c-line bg-c-card py-1 pl-1 pr-3 text-[13px] transition active:scale-[0.97]"
            >
              <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--menu-accent)] text-[12px] font-bold text-c-on-accent">{p.orderingFor.name.trim().charAt(0).toUpperCase()}</span>
              <span className="min-w-0 truncate"><span className={NIGHT.muted}>Pedindo para </span><b className="font-semibold">{p.orderingFor.name}</b></span>
              <ChevronDown aria-hidden className="size-4 shrink-0 text-c-faint" strokeWidth={2} />
            </button>
          </div>
        )}

        {p.notice && (
          <div role="status" className="mx-5 mt-3.5 flex items-start gap-2.5 rounded-2xl border border-c-line bg-c-card px-3.5 py-3">
            <Info className="mt-px size-[18px] shrink-0 text-c-accent-ink" strokeWidth={2} aria-hidden />
            <span className="text-[13px] leading-snug text-c-text2">{p.notice}</span>
          </div>
        )}

        {shown === 'all' && !q && p.topBanners.length > 0 && <BannerCarousel className="mt-4" size="hero" banners={p.topBanners} paused={p.paused} onAction={p.onBannerAction} label="Promoções" slot="menu-top" />}

        {/* Categorias: ficam à vista enquanto a lista rola */}
        <nav aria-label="Categorias" className="sticky top-0 z-10 mt-3 bg-c-bg py-2.5">
          <div className={cn('flex gap-2 overflow-x-auto px-5', NIGHT.noBar)}>
            {[{ id: 'all', name: 'Tudo' }, ...p.categories.map((c) => ({ id: `c:${c.id}`, name: c.name }))].map((c) => {
              const on = !q && (c.id === 'all' ? shown === 'all' || !!activeShelf : shown === c.id)
              return (
                <button
                  key={c.id} type="button" onClick={() => go(c.id as View)} aria-pressed={on} data-testid="chip"
                  className={cn('h-9 flex-none whitespace-nowrap rounded-full px-4 text-[13px] transition-colors', on ? 'bg-[var(--menu-accent)] font-bold text-c-on-accent' : 'border border-c-line bg-c-card font-medium text-c-text2')}
                >{c.name}</button>
              )
            })}
          </div>
        </nav>

        {grid ? (
          <section className="pt-3" aria-label={gridTitle}>
            <div className="flex items-center gap-2 px-5 pb-4">
              {activeShelf && !q && <button type="button" onClick={() => go('all')} aria-label="Voltar" className="-ml-1.5 grid size-8 place-items-center rounded-full text-c-text2 active:scale-90 transition"><ArrowLeft className="size-5" strokeWidth={2} /></button>}
              <h2 className="flex-1 text-[17px] font-bold tracking-tight">{gridTitle}</h2>
              <span className="text-[12px] text-c-faint">{grid.length} {grid.length === 1 ? 'item' : 'itens'}</span>
            </div>
            {grid.length > 0 ? cards(grid) : <p className={cn('px-5 py-14 text-center text-[14px]', NIGHT.muted)}>{q ? `Nada encontrado para “${query.trim()}”.` : 'Nenhum produto disponível no momento.'}</p>}
          </section>
        ) : (
          <div className="flex flex-col gap-7 pt-4" data-testid="shelves">
            {shelves.map((s, i) => {
              const mid = midAt(i)
              return (
                <Fragment key={s.key}>
                  <Shelf id={s.id} title={s.title} products={s.products} canAdd={p.canAdd} onOpen={p.onOpenProduct} onAdd={p.onAdd} onSeeAll={() => go(s.key)} />
                  {mid && <BannerCarousel size="strip" banners={[mid]} paused={p.paused} onAction={p.onBannerAction} label="Promoção" slot="menu-mid" />}
                </Fragment>
              )
            })}
            {midLeft.length > 0 && <BannerCarousel size="strip" banners={midLeft} paused={p.paused} onAction={p.onBannerAction} label="Promoções" slot="menu-mid" />}
            {shelves.length === 0 && <p className={cn('px-5 py-14 text-center text-[14px]', NIGHT.muted)}>Nenhum produto disponível no momento.</p>}
          </div>
        )}
      </div>
    </div>
  )
}
