import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, type useAnimation } from 'framer-motion'
import { ArrowRight, List as ListIcon, Plus, ShoppingBag } from 'lucide-react'
import { brl } from '../../lib/format'
import type { MenuCategory, MenuProduct } from '../types'
import { MediaSlide, productMedia } from './FeedSlide'
import { cn } from './ui/cn'
import { ProductMeta } from './ui/ProductMeta'

type Props = {
  businessName: string
  tableNumber: string | null
  customerName: string
  /** As categorias do cardápio, na ordem (só as que têm produto). */
  categories: MenuCategory[]
  /** Pode adicionar à comanda (QR da mesa lido e a mesa aceitando pedidos). */
  canAdd: boolean
  /** Mostra o botão da sacola/comanda (só com o QR da mesa). */
  canComanda: boolean
  /** Quando não dá para pedir: o motivo, em uma frase (no lugar do botão "Adicionar"). */
  notice: string | null
  draftCount: number
  bagControls: ReturnType<typeof useAnimation>
  /** Quanto subir o bloco de informações para não ficar por baixo dos avisos do rodapé. */
  noticeLift: number
  /** Um modal/tela está na frente: os gestos do Feed ficam parados. */
  locked: boolean
  onAdd: (p: MenuProduct) => void
  onOpenComanda: () => void
  onOpenList: () => void
  /** Produto que está na tela (usado como fundo da comanda). */
  onCurrent: (p: MenuProduct | null) => void
  /** Antes da sacola, no topo: "Chamar o garçom". */
  bell?: ReactNode
  /** Depois da sacola, no canto: o "X" que volta ao início do app. */
  close?: ReactNode
}

const slideVariants = {
  enter: (d: number) => ({ y: d > 0 ? '100%' : '-100%' }),
  center: { y: 0 },
  exit: (d: number) => ({ y: d > 0 ? '-100%' : '100%' }),
}

/**
 * Cardápio em FEED: um produto por vez, em tela cheia. Vertical troca de produto, horizontal troca de foto.
 * Categorias sobre a própria foto; o último botão leva à Lista.
 */
export function FeedView(p: Props) {
  // Uma fila só com todos os produtos, na ordem das categorias. A categoria destacada diz de onde a fila começa; no fim, volta ao início.
  const flat = useMemo(() => p.categories.flatMap((c) => c.products.map((product) => ({ product, catId: c.id }))), [p.categories])
  const [idx, setIdx] = useState(() => {
    const start = p.categories.find((c) => c.featured) ?? p.categories[0]
    return Math.max(0, flat.findIndex((x) => x.catId === start?.id))
  })
  const [media, setMedia] = useState(0)
  const [direction, setDirection] = useState<1 | -1>(1)
  const touchStart = useRef({ x: 0, y: 0 })
  const wheelLock = useRef(false)
  const gestureIgnored = useRef(false)
  const navRef = useRef<HTMLElement>(null)

  const current = flat[idx] ?? flat[0]
  const product = current?.product
  const activeCat = current?.catId ?? ''
  const photos: (string | null)[] = product ? (productMedia(product).length > 0 ? productMedia(product) : [null]) : []

  // O cardápio pode ser recarregado por baixo (produto saiu, categoria mudou): continua no mesmo produto, ou no lugar válido mais próximo.
  const shownId = useRef(product?.id)
  shownId.current = product?.id
  useEffect(() => {
    const i = flat.findIndex((x) => x.product.id === shownId.current)
    setIdx((v) => (i >= 0 ? i : Math.min(v, Math.max(0, flat.length - 1))))
  }, [flat])

  useEffect(() => { setMedia(0) }, [product?.id])
  useEffect(() => { p.onCurrent(product ?? null) }, [product]) // eslint-disable-line react-hooks/exhaustive-deps

  // A categoria acompanha o produto da tela: o chip ativo vem para o centro da faixa.
  useEffect(() => {
    const nav = navRef.current
    const chip = nav?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!nav || !chip) return
    nav.scrollTo({ left: chip.offsetLeft - (nav.clientWidth - chip.offsetWidth) / 2, behavior: 'smooth' })
  }, [activeCat])

  /** Toque numa categoria: vai ao primeiro produto dela. */
  function pick(catId: string) {
    const i = flat.findIndex((x) => x.catId === catId)
    if (i < 0 || i === idx) return
    setDirection(i > idx ? 1 : -1)
    setIdx(i)
  }
  // Infinito: depois do último vem o primeiro, e antes do primeiro vem o último.
  const next = () => { if (flat.length > 1) { setDirection(1); setIdx((idx + 1) % flat.length) } }
  const prev = () => { if (flat.length > 1) { setDirection(-1); setIdx((idx - 1 + flat.length) % flat.length) } }
  /** Seta lateral: avança e volta à primeira ao passar da última. */
  const nextPhotoLoop = () => { if (photos.length > 1) setMedia((media + 1) % photos.length) }
  /** Gesto horizontal: só troca a foto do produto atual, sem dar a volta. */
  const swipePhoto = (step: 1 | -1) => { const n = media + step; if (n >= 0 && n < photos.length) setMedia(n) }

  function onTouchStart(e: React.TouchEvent) {
    gestureIgnored.current = p.locked || !e.currentTarget.contains(e.target as Node) || !!(e.target as HTMLElement).closest('[data-no-swipe]')
    const t = e.touches[0]
    if (t) touchStart.current = { x: t.clientX, y: t.clientY }
  }
  function onTouchEnd(e: React.TouchEvent) {
    if (gestureIgnored.current) return
    const t = e.changedTouches[0]
    if (!t) return
    const dx = t.clientX - touchStart.current.x
    const dy = t.clientY - touchStart.current.y
    if (Math.abs(dx) < 40 && Math.abs(dy) < 40) return
    if (Math.abs(dy) > Math.abs(dx)) {
      if (dy < -60) next(); else if (dy > 60) prev()
    } else if (Math.abs(dx) > 50) {
      swipePhoto(dx < 0 ? 1 : -1)
    }
  }
  function onWheel(e: React.WheelEvent) {
    if (p.locked || wheelLock.current || !e.currentTarget.contains(e.target as Node)) return
    if ((e.target as HTMLElement).closest('[data-no-swipe]') || Math.abs(e.deltaY) < 15) return
    wheelLock.current = true
    if (e.deltaY > 0) next(); else prev()
    setTimeout(() => { wheelLock.current = false }, 450)
  }

  return (
    <div
      className="absolute inset-0 bg-black"
      style={{ touchAction: 'none' }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onWheel={onWheel}
    >
      {/* CABEÇALHO: nome + categorias sobre a própria fotografia */}
      <header className="absolute inset-x-0 top-0 z-30 pointer-events-none pt-[calc(env(safe-area-inset-top)+12px)] pb-8 bg-gradient-to-b from-black/35 via-black/12 to-transparent">
        <div className="px-5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[19px] leading-none font-medium tracking-tight text-white drop-shadow-sm truncate">{p.businessName}</div>
            {(p.tableNumber || p.customerName) && (
              <div className="mt-1 text-[10.5px] tracking-wide text-white/65 truncate">
                {p.tableNumber ? `Mesa ${p.tableNumber}` : ''}{p.tableNumber && p.customerName ? ' · ' : ''}{p.customerName}
              </div>
            )}
          </div>
          <div data-no-swipe className="pointer-events-auto flex items-center gap-2 flex-shrink-0 -mt-1.5">
            {p.bell}
            {p.canComanda && (
              <motion.button
                animate={p.bagControls}
                onClick={p.onOpenComanda}
                aria-label={p.draftCount > 0 ? `Abrir comanda (${p.draftCount} itens)` : 'Abrir comanda'}
                className="relative flex-shrink-0 w-10 h-10 rounded-full bg-[#E8A317] border border-[#f6c453] text-[#2a1a0e] grid place-items-center shadow-[0_6px_18px_-6px_rgba(232,163,23,0.8)] active:scale-95 transition"
              >
                {p.draftCount > 0 && <span aria-hidden="true" className="cart-ring pointer-events-none absolute inset-0 rounded-full bg-[#E8A317]" />}
                <ShoppingBag className={cn('relative w-[18px] h-[18px]', p.draftCount > 0 && 'cart-wiggle')} strokeWidth={1.9} />
                {p.draftCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[19px] h-[19px] px-1 rounded-full bg-[#1f1a14] border border-white/80 text-white text-[10px] font-bold grid place-items-center">{p.draftCount}</span>
                )}
              </motion.button>
            )}
            {p.close}
          </div>
        </div>
        <nav ref={navRef} data-no-swipe className="pointer-events-auto mt-3 px-4 flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Categorias">
          {p.categories.map((c) => (
            <button
              key={c.id}
              onClick={() => pick(c.id)}
              aria-pressed={activeCat === c.id}
              className={cn(
                'flex-shrink-0 h-10 px-4 rounded-full border text-[13px] font-medium whitespace-nowrap transition-colors backdrop-blur-[2px]',
                activeCat === c.id ? 'bg-[#F5F1E8] border-[#F5F1E8] text-[#1f1a14]' : 'bg-black/10 border-white/35 text-white hover:bg-white/10',
              )}
            >{c.name}</button>
          ))}
          {/* Sempre o último: leva para o cardápio em lista */}
          <span aria-hidden className="flex-shrink-0 w-px h-6 bg-white/30 self-center mx-0.5" />
          <button
            type="button"
            onClick={p.onOpenList}
            className="flex-shrink-0 h-10 pl-3.5 pr-4 rounded-full border border-white/60 bg-white/15 text-white text-[13px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 backdrop-blur-[2px] hover:bg-white/25 active:scale-[0.97] transition"
          >
            <ListIcon className="w-4 h-4" strokeWidth={2.2} aria-hidden /> Ver em lista
          </button>
        </nav>
      </header>

      {/* FEED: um produto por vez, tela cheia */}
      <main className="absolute inset-0">
        {!product ? (
          <div className="absolute inset-0 grid place-items-center px-8 text-center text-sm text-white/70">Nenhum produto disponível no momento.</div>
        ) : (
          <AnimatePresence initial={false} custom={direction}>
            <motion.article
              key={product.id}
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.45, ease: [0.32, 0.72, 0, 1] }}
              className="absolute inset-0 overflow-hidden"
            >
              {/* Mídia: preenche a tela inteira, sem moldura */}
              <div className="absolute inset-0 overflow-hidden bg-[#1c1c18]">
                <div className="flex h-full transition-transform duration-[450ms] ease-[cubic-bezier(0.2,0.75,0.25,1)]" style={{ transform: `translateX(-${media * 100}%)` }}>
                  {photos.map((src, i) => <MediaSlide key={`${product.id}-${i}`} src={src} name={product.name} eager={i === 0} active={i === media} poster={product.images[0]} />)}
                </div>
              </div>

              {/* Gradiente inferior para legibilidade */}
              <div className="absolute inset-x-0 bottom-0 h-[46%] bg-gradient-to-t from-black/65 via-black/25 to-transparent pointer-events-none" />

              {/* Seta circular: próxima foto deste produto */}
              {photos.length > 1 && (
                <button
                  onClick={nextPhotoLoop}
                  aria-label="Próxima foto"
                  className="absolute right-2 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white grid place-items-center active:scale-95 transition"
                >
                  <ArrowRight className="w-4 h-4" strokeWidth={1.8} />
                </button>
              )}

              {/* Informações + ações */}
              <motion.div animate={{ y: -p.noticeLift }} transition={{ type: 'spring', stiffness: 320, damping: 32 }} className="absolute inset-x-0 bottom-0 z-20 px-5 pb-[calc(env(safe-area-inset-bottom)+48px)] pointer-events-none">
                <h1 className="text-[25px] leading-[1.1] font-bold tracking-tight text-white drop-shadow-sm break-words">{product.name}</h1>
                {product.description && <p className="mt-1.5 text-[13px] leading-snug text-white/80 max-w-[85%] line-clamp-2">{product.description}</p>}
                <div className="mt-2.5 text-[21px] leading-none font-bold tracking-tight text-white">{brl(product.priceCents)}</div>
                <ProductMeta product={product} tone="dark" className="mt-2" />

                <div className="mt-3.5 flex items-center gap-2.5 pointer-events-auto">
                  {p.canAdd && product.soldOut ? (
                    <p role="status" className="flex-1 h-11 rounded-full border border-white/25 bg-black/35 backdrop-blur-md text-white/80 text-[13.5px] font-medium flex items-center justify-center">Esgotado no momento</p>
                  ) : p.canAdd ? (
                    <button
                      onClick={() => p.onAdd(product)}
                      className="flex-1 h-11 rounded-full border border-white/50 bg-white/10 backdrop-blur-md text-white text-[13.5px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition"
                    >
                      <span className="w-5 h-5 rounded-full bg-white text-[#1f1a14] grid place-items-center"><Plus className="w-3.5 h-3.5" strokeWidth={2.6} /></span>
                      {product.options.length > 0 ? 'Personalizar e adicionar' : 'Adicionar à comanda'}
                    </button>
                  ) : p.notice ? (
                    <p role="status" className="flex-1 min-h-11 px-4 py-2 rounded-[22px] border border-white/25 bg-black/30 backdrop-blur-md text-white/85 text-[12.5px] leading-snug flex items-center">{p.notice}</p>
                  ) : <span className="flex-1" />}
                </div>
              </motion.div>

              {/* Paginação das fotos */}
              {photos.length > 1 && (
                <div className="absolute inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+6px)] z-20 flex justify-center items-center pointer-events-none" role="tablist" aria-label="Fotos do produto">
                  {photos.map((_, i) => (
                    <button
                      key={i}
                      onClick={() => setMedia(i)}
                      role="tab"
                      aria-selected={i === media}
                      aria-label={`Foto ${i + 1} de ${photos.length}`}
                      className="pointer-events-auto px-2.5 py-4"
                    >
                      <span className={cn('block h-1.5 rounded-full transition-all duration-300', i === media ? 'w-6 bg-white' : 'w-1.5 bg-white/45')} />
                    </button>
                  ))}
                </div>
              )}
            </motion.article>
          </AnimatePresence>
        )}
      </main>
    </div>
  )
}
