import { Bell, Flame, Info, ShoppingBag, UtensilsCrossed } from 'lucide-react'
import { mediaAt } from '../../lib/media'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { foodIcon, toneStyle } from '../../lib/foodIcons'
import type { Menu, MenuBanner, MenuCategory, MenuLayoutItem, MenuProduct, MenuShowcase } from '../types'
import { BannerCarousel } from './BannerCarousel'
import { BrandMark } from './Home'
import { ProductRow, Shelf } from './Shelf'
import { cn } from './ui/cn'
import { firstName, greeting } from './ui/greeting'
import { NIGHT } from './ui/night'

type Props = {
  company: Menu['company']
  tableNumber: string | null
  customerName: string
  /** As categorias do cardápio (só as que têm produto ativo). */
  categories: MenuCategory[]
  /** Fileiras montadas pelo servidor (mais vendidos, novidades, as da casa). Só chegam as que têm produto. */
  showcases: MenuShowcase[]
  /** Ordem dos blocos que a casa montou na Vitrine. Sem ela: fileiras primeiro, depois categorias. */
  layout?: MenuLayoutItem[]
  /** Banners do topo do cardápio e os que ficam entre os blocos (presos acima de uma categoria ou soltos). */
  topBanners: MenuBanner[]
  midBanners: MenuBanner[]
  /** Só com o QR da mesa dá para pedir. */
  canAdd: boolean
  /** O QR da mesa foi lido (a comanda existe). */
  canComanda: boolean
  /** Por que não dá para pedir agora (sem QR, mesa fechada...). Aparece como um aviso no topo. */
  notice: string | null
  draftCount: number
  /** Notificações ainda não vistas (o número no sino). */
  unread: number
  onOpenNotifications: () => void
  /** A tela está escondida atrás de outra (os banners param de passar). */
  paused?: boolean
  /** Um banner de "categoria" pediu para ir até esta categoria. `n` muda a cada pedido, para repetir o mesmo destino. */
  focus?: { categoryId: string; n: number } | null
  onOpenProduct: (p: MenuProduct) => void
  onAdd: (p: MenuProduct) => void
  onOpenComanda: () => void
  onBannerAction: (b: MenuBanner) => void
}

type Block =
  | { key: string; kind: 'showcase'; title: string; products: MenuProduct[]; ranked: boolean }
  | { key: string; kind: 'category'; title: string; products: MenuProduct[]; cat: MenuCategory }

/** Altura da barra que gruda no topo (cabeçalho curto + nomes das categorias): a rolagem para logo abaixo dela. */
const STICKY = 124

/** Sino e sacola do cabeçalho, com o número por cima. */
function HeaderButtons({ p }: { p: Props }) {
  return (
    <>
      <button type="button" onClick={p.onOpenNotifications} aria-label={`Notificações${p.unread ? `, ${p.unread} ${p.unread === 1 ? 'nova' : 'novas'}` : ''}`} data-testid="header-bell" className={cn(NIGHT.round, 'relative size-11')}>
        <Bell className="size-5" strokeWidth={1.9} />
        {p.unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-c-bg bg-[#C2410C] px-1 text-[10px] font-extrabold text-white">{p.unread > 9 ? '9+' : p.unread}</span>}
      </button>
      {p.canComanda && (
        <button type="button" onClick={p.onOpenComanda} aria-label={`Abrir a comanda${p.draftCount ? `, ${p.draftCount} no pedido` : ''}`} data-testid="header-comanda" className={cn(NIGHT.round, 'relative size-11')}>
          <ShoppingBag className="size-5" strokeWidth={1.9} />
          {p.draftCount > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-c-bg bg-[var(--menu-accent)] px-1 text-[10px] font-extrabold text-c-on-accent">{p.draftCount}</span>}
        </button>
      )}
    </>
  )
}

/** A figurinha do atalho: foto recortada da categoria, ou o ícone pronto, ou a foto do 1º produto, ou um ícone neutro. */
function CategoryArt({ cat, size }: { cat: MenuCategory; size: number }) {
  const box = { width: size, height: size }
  if (cat.imageUrl) return <img src={mediaAt(cat.imageUrl, 320)} alt="" style={box} className="rounded-[22px] object-cover" />
  const icon = foodIcon(cat.iconKey)
  if (icon) {
    const t = toneStyle(cat.iconTone)
    return <span aria-hidden style={{ ...box, background: t.background, color: t.color }} className="grid place-items-center rounded-[22px]"><icon.Icon style={{ width: size * 0.4, height: size * 0.4 }} strokeWidth={1.8} /></span>
  }
  const first = cat.products.find((x) => x.images[0])?.images[0]
  if (first) return <img src={mediaAt(first, 320)} alt="" style={box} className="rounded-[22px] object-cover" />
  const t = toneStyle('brand')
  return <span aria-hidden style={{ ...box, background: t.background, color: t.color }} className="grid place-items-center rounded-[22px]"><UtensilsCrossed style={{ width: size * 0.4, height: size * 0.4 }} strokeWidth={1.8} /></span>
}

/**
 * O cardápio: cabeçalho (logo, saudação, mesa, sino e sacola), banners do topo, atalhos de categoria com foto, depois os blocos
 * na ordem da Vitrine (fileiras em caixinhas e categorias com os produtos um por linha). Tocar num atalho NÃO abre outra tela:
 * a página rola até o bloco. Passando dos atalhos, uma barra com os nomes gruda no topo e marca onde você está.
 */
export function Cardapio(p: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const tiles = useRef<HTMLElement>(null)
  const chipsRow = useRef<HTMLDivElement>(null)
  const sections = useRef(new Map<string, HTMLElement>())
  const [stuck, setStuck] = useState(false)
  const [current, setCurrent] = useState<string | null>(null)
  const who = firstName(p.customerName)

  const byId = useMemo(() => new Map(p.categories.flatMap((c) => c.products).map((x) => [x.id, x] as const)), [p.categories])

  const blocks = useMemo<Block[]>(() => {
    const layout: MenuLayoutItem[] = p.layout ?? [...p.showcases.map((s) => ({ kind: 'showcase' as const, id: s.id })), ...p.categories.map((c) => ({ kind: 'category' as const, id: c.id }))]
    const shows = new Map(p.showcases.map((s) => [s.id, s] as const))
    const cats = new Map(p.categories.map((c) => [c.id, c] as const))
    const out: Block[] = []
    const seen = new Set<string>()
    const push = (it: MenuLayoutItem) => {
      const key = `${it.kind === 'showcase' ? 's' : 'c'}:${it.id}`
      if (seen.has(key)) return
      if (it.kind === 'showcase') {
        const s = shows.get(it.id)
        const items = s ? s.productIds.map((id) => byId.get(id)).filter((x): x is MenuProduct => !!x) : []
        if (s && items.length) { out.push({ key, kind: 'showcase', title: s.title, products: items, ranked: s.kind === 'BEST_SELLERS' }); seen.add(key) }
      } else {
        const c = cats.get(it.id)
        if (c && c.products.length) { out.push({ key, kind: 'category', title: c.name, products: c.products, cat: c }); seen.add(key) }
      }
    }
    layout.forEach(push)
    // Segurança: o que não veio na ordem (servidor antigo, cache) entra no fim, para nada sumir.
    p.showcases.forEach((s) => push({ kind: 'showcase', id: s.id }))
    p.categories.forEach((c) => push({ kind: 'category', id: c.id }))
    return out
  }, [p.layout, p.showcases, p.categories, byId])

  // Banners presos acima de uma categoria; os soltos ficam antes da primeira categoria.
  const above = useMemo(() => {
    const m = new Map<string, MenuBanner[]>()
    for (const b of p.midBanners) if (b.aboveCategoryId) m.set(b.aboveCategoryId, [...(m.get(b.aboveCategoryId) ?? []), b])
    return m
  }, [p.midBanners])
  const loose = p.midBanners.filter((b) => !b.aboveCategoryId || !blocks.some((x) => x.kind === 'category' && x.cat.id === b.aboveCategoryId))
  const firstCatKey = blocks.find((b) => b.kind === 'category')?.key

  const goTo = useCallback((key: string) => {
    const el = sections.current.get(key)
    const sc = scroller.current
    if (!el || !sc) return
    let reduce = false
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { /* segue */ }
    sc.scrollTo({ top: Math.max(0, el.offsetTop - STICKY + 2), behavior: reduce ? 'auto' : 'smooth' })
  }, [])

  const onScroll = () => {
    const sc = scroller.current
    if (!sc) return
    const t = tiles.current
    setStuck(!!t && sc.scrollTop > t.offsetTop + t.offsetHeight - STICKY)
    let cur: string | null = null
    for (const b of blocks) {
      const el = sections.current.get(b.key)
      if (el && el.offsetTop - STICKY - 12 <= sc.scrollTop) cur = b.key
    }
    setCurrent(cur)
  }

  // O nome da vez fica visível na barra (rola de lado sozinha).
  useEffect(() => {
    const row = chipsRow.current
    if (!row || !current) return
    const chip = row.querySelector<HTMLElement>(`[data-key="${current}"]`)
    if (chip) row.scrollTo({ left: chip.offsetLeft - row.clientWidth / 2 + chip.clientWidth / 2, behavior: 'smooth' })
  }, [current])

  // Banner de categoria: vai até a categoria.
  useEffect(() => {
    if (!p.focus) return
    const id = setTimeout(() => goTo(`c:${p.focus!.categoryId}`), 60)
    return () => clearTimeout(id)
  }, [p.focus, goTo])

  const setRef = (key: string) => (el: HTMLElement | null) => { if (el) sections.current.set(key, el); else sections.current.delete(key) }
  const chip = (b: Block) => (
    <button
      key={b.key} type="button" data-key={b.key} onClick={() => goTo(b.key)} aria-current={current === b.key ? 'true' : undefined} data-testid="chip"
      className={cn('h-[38px] flex-none whitespace-nowrap rounded-full px-4 text-[14px] transition-colors', current === b.key ? 'bg-[var(--menu-accent)] font-bold text-c-on-accent' : 'border border-c-line bg-c-card font-semibold text-c-text2')}
    >{b.title}</button>
  )

  return (
    <div className="absolute inset-0 flex flex-col bg-c-bg text-c-text" data-testid="cardapio">
      {/* Barra que gruda: cabeçalho curto + nomes dos blocos (sem foto), para se orientar rápido. */}
      <div
        aria-hidden={!stuck}
        className={cn('absolute inset-x-0 top-0 z-20 border-b border-c-line bg-c-bg/95 backdrop-blur transition-[transform,opacity] duration-300', stuck ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-full opacity-0')}
        style={{ paddingTop: 'env(safe-area-inset-top)' }} data-testid="sticky-bar"
      >
        <div className="flex items-center gap-2.5 px-5 pb-1.5 pt-2.5">
          <BrandMark company={p.company} size={34} className="rounded-[11px]" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[15px] font-bold">{p.company.name}</p>
            {p.tableNumber && <p className={cn('truncate text-[12.5px]', NIGHT.muted)}>Mesa {p.tableNumber}</p>}
          </div>
          <HeaderButtons p={p} />
        </div>
        <div ref={chipsRow} className={cn('flex gap-2 overflow-x-auto px-5 pb-3 pt-1', NIGHT.noBar)} role="navigation" aria-label="Ir para">
          {blocks.map(chip)}
        </div>
      </div>

      <div ref={scroller} onScroll={onScroll} data-scroller className={cn('relative flex-1 overflow-y-auto overscroll-contain', NIGHT.noBar)} style={{ touchAction: 'pan-y', paddingBottom: 'calc(env(safe-area-inset-bottom) + 92px)' }}>
        <header className="flex items-center gap-2.5 px-5 pt-[calc(env(safe-area-inset-top)+16px)]">
          <BrandMark company={p.company} size={46} className="rounded-[13px]" />
          <div className="min-w-0 flex-1 leading-tight">
            <h1 className="truncate text-[17px] font-bold tracking-tight">{greeting()}{who ? `, ${who}` : ''}</h1>
            <p className={cn('truncate text-[13px]', NIGHT.muted)}>{p.tableNumber ? `Mesa ${p.tableNumber} · ` : ''}{p.company.name}</p>
          </div>
          <HeaderButtons p={p} />
        </header>

        {p.notice && (
          <div role="status" className="mx-5 mt-3.5 flex items-start gap-2.5 rounded-2xl border border-c-line bg-c-card px-3.5 py-3">
            <Info className="mt-px size-[18px] shrink-0 text-c-accent-ink" strokeWidth={2} aria-hidden />
            <span className="text-[13px] leading-snug text-c-text2">{p.notice}</span>
          </div>
        )}

        {p.topBanners.length > 0 && <BannerCarousel className="mt-4" size="hero" banners={p.topBanners} paused={p.paused} onAction={p.onBannerAction} label="Promoções" slot="menu-top" />}

        {blocks.length > 0 && (
          <section ref={tiles} aria-label="Categorias" className="pt-6" data-testid="category-tiles" data-slot="menu-tiles">
            <h2 className="px-5 pb-3 text-[20px] font-bold tracking-tight">Categorias</h2>
            <div className={cn('flex gap-3 overflow-x-auto px-5 pb-1', NIGHT.noBar)}>
              {blocks.map((b) => (
                <button key={b.key} type="button" onClick={() => goTo(b.key)} data-testid="category-tile" className="flex w-[80px] shrink-0 flex-col items-center gap-2 active:scale-95 transition-transform">
                  {b.kind === 'category'
                    ? <CategoryArt cat={b.cat} size={76} />
                    : <span aria-hidden className="grid size-[76px] place-items-center rounded-[22px] bg-[var(--menu-accent)] text-c-on-accent">{b.ranked ? <Flame className="size-[30px]" strokeWidth={1.8} /> : <UtensilsCrossed className="size-[30px]" strokeWidth={1.8} />}</span>}
                  <span className="line-clamp-2 text-center text-[13px] font-semibold leading-tight text-c-text">{b.title}</span>
                </button>
              ))}
              <span aria-hidden className="w-1 shrink-0" />
            </div>
          </section>
        )}

        <div className="flex flex-col gap-8 pt-7" data-testid="blocks">
          {blocks.map((b) => (
            <div key={b.key} ref={setRef(b.key)} data-block={b.key}>
              {b.key === firstCatKey && loose.length > 0 && <BannerCarousel className="mb-7" size="strip" banners={loose} paused={p.paused} onAction={p.onBannerAction} label="Promoções" slot="menu-mid" />}
              {b.kind === 'category' && (above.get(b.cat.id)?.length ?? 0) > 0 && <BannerCarousel className="mb-6" size="strip" banners={above.get(b.cat.id)!} paused={p.paused} onAction={p.onBannerAction} label={`Promoção de ${b.title}`} slot="menu-mid" />}
              {b.kind === 'showcase'
                ? <Shelf id={b.key.slice(2)} title={b.title} products={b.products} ranked={b.ranked} canAdd={p.canAdd} onOpen={p.onOpenProduct} onAdd={p.onAdd} />
                : (
                  <section aria-label={b.title} className="px-5" data-testid="category-section" data-cat={b.cat.id}>
                    <div className="flex items-baseline justify-between pb-3">
                      <h2 className="text-[21px] font-bold tracking-tight">{b.title}</h2>
                      <span className={cn('text-[13px]', NIGHT.muted)}>{b.products.length} {b.products.length === 1 ? 'item' : 'itens'}</span>
                    </div>
                    <div className="flex flex-col gap-2.5">
                      {b.products.map((it) => <ProductRow key={it.id} product={it} canAdd={p.canAdd} onOpen={() => p.onOpenProduct(it)} onAdd={() => p.onAdd(it)} />)}
                    </div>
                  </section>
                )}
            </div>
          ))}
          {blocks.length === 0 && <p className={cn('px-5 py-14 text-center text-[14px]', NIGHT.muted)}>Nenhum produto disponível no momento.</p>}
        </div>
      </div>
    </div>
  )
}
