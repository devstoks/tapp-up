import { AnimatePresence, motion, type PanInfo } from 'framer-motion'
import { mediaAt } from '../../lib/media'
import { Coffee, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { brl } from '../../lib/format'
import type { MenuProduct } from '../types'
import { MediaSlide, isVideo, productMedia } from './FeedSlide'
import { cn } from './ui/cn'
import { NIGHT } from './ui/night'
import { ProductMeta } from './ui/ProductMeta'

/** Quanto cada foto fica na tela antes de passar sozinha (como nos Stories). */
const SLIDE_MS = 4000

type Props = {
  product: MenuProduct
  businessName: string
  logoUrl: string | null
  /** Nome da categoria, para a etiqueta. */
  categoryName: string | null
  /** Se o cliente já pode pedir (QR da mesa lido e comanda liberada). */
  canAdd: boolean
  /** Por que ainda não dá para pedir (aparece no lugar do botão). */
  notice: string | null
  onAdd: () => void
  onClose: () => void
}

/**
 * O Feed do produto: fotos em tela cheia que passam sozinhas (toque na esquerda/direita para voltar/avançar),
 * nome, descrição, tempo de preparo e o botão "Adicionar à comanda". Arrastar para baixo (ou para cima) ou tocar no X volta à lista.
 */
export function ProductStory({ product, businessName, logoUrl, categoryName, canAdd, notice, onAdd, onClose }: Props) {
  const images = productMedia(product)
  const count = Math.max(1, images.length)
  const [i, setI] = useState(0)
  const [t, setT] = useState(0) // 0..1: quanto da foto atual já passou
  const [hold, setHold] = useState(false)
  const [videoMs, setVideoMs] = useState<number | null>(null) // o vídeo passa inteiro antes de ir para a foto
  const slideMs = isVideo(images[i]) && videoMs ? Math.max(SLIDE_MS, videoMs) : SLIDE_MS
  const down = useRef<{ x: number; y: number; at: number } | null>(null)

  const go = useCallback((to: number) => { setI(((to % count) + count) % count); setT(0) }, [count])

  // Passa sozinho (só com mais de uma foto) e para enquanto o dedo está segurando a tela.
  useEffect(() => {
    if (count < 2 || hold) return
    const id = setInterval(() => {
      setT((v) => {
        const n = v + 100 / slideMs
        if (n < 1) return n
        setI((k) => (k + 1) % count)
        return 0
      })
    }, 100)
    return () => clearInterval(id)
  }, [count, hold, slideMs])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') go(i + 1)
      else if (e.key === 'ArrowLeft') go(i - 1)
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose, go, i])

  // Toque curto = trocar de foto; segurar = pausar; arrastar = é o gesto de sair (não troca foto).
  const press = (e: React.PointerEvent) => { down.current = { x: e.clientX, y: e.clientY, at: Date.now() }; setHold(true) }
  const release = (dir: -1 | 1) => (e: React.PointerEvent) => {
    const d = down.current
    down.current = null
    setHold(false)
    if (!d || count < 2) return
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 10 && Date.now() - d.at < 450) go(i + dir)
  }
  const cancel = () => { down.current = null; setHold(false) }

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (Math.abs(info.offset.y) > 110 || Math.abs(info.velocity.y) > 700) onClose()
  }

  const needsChoices = product.options.length > 0
  const label = count > 1 ? `${isVideo(images[i]) ? 'Vídeo' : 'Foto'} ${i + 1} de ${count}` : images.length === 1 ? (isVideo(images[0]) ? 'Vídeo' : 'Foto') : 'Sem foto'

  return createPortal(
    <motion.div
      role="dialog" aria-modal="true" aria-label={product.name} data-testid="product-story" data-no-swipe
      className="cust-force-dark fixed inset-0 z-[57] bg-black"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
    >
      <motion.div
        className="relative mx-auto h-full max-w-[480px] overflow-hidden bg-black text-white select-none"
        drag="y" dragElastic={0.5} dragConstraints={{ top: 0, bottom: 0 }} dragSnapToOrigin onDragEnd={onDragEnd}
        style={{ touchAction: 'none' }}
      >
        <AnimatePresence initial={false}>
          <motion.div key={i} className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>
            <MediaSlide src={images[i] ?? null} name={product.name} eager poster={mediaAt(product.images[0], 1080)} onDuration={setVideoMs} />
          </motion.div>
        </AnimatePresence>
        <div aria-hidden className="absolute inset-0 pointer-events-none bg-[linear-gradient(180deg,rgba(0,0,0,0.55)_0%,rgba(0,0,0,0)_22%,rgba(0,0,0,0)_40%,rgba(10,8,7,0.92)_76%,#0A0807_100%)]" />

        {/* Zonas de toque: esquerda volta, direita avança */}
        {count > 1 && (
          <>
            <div aria-hidden className="absolute left-0 top-[110px] w-[35%] h-[34%]" onPointerDown={press} onPointerUp={release(-1)} onPointerCancel={cancel} />
            <div aria-hidden className="absolute right-0 top-[110px] w-[35%] h-[34%]" onPointerDown={press} onPointerUp={release(1)} onPointerCancel={cancel} />
          </>
        )}

        {count > 1 && (
          <div className="absolute left-3 right-3 top-[calc(env(safe-area-inset-top)+14px)] flex gap-[5px]" aria-hidden>
            {Array.from({ length: count }, (_, k) => (
              <div key={k} className="flex-1 h-[3px] rounded-full bg-white/30 overflow-hidden">
                <div className="h-full bg-white" style={{ width: `${k < i ? 100 : k === i ? Math.round(t * 100) : 0}%`, transition: k === i ? 'width 100ms linear' : 'none' }} />
              </div>
            ))}
          </div>
        )}

        <div className="absolute left-3.5 right-3.5 top-[calc(env(safe-area-inset-top)+30px)] flex items-center gap-2.5">
          {logoUrl
            ? <img src={mediaAt(logoUrl, 160)} alt="" className="w-9 h-9 rounded-full object-cover bg-[var(--menu-accent)] flex-shrink-0" />
            : <span aria-hidden className="w-9 h-9 rounded-full grid place-items-center bg-[var(--menu-accent)] text-[#1A120C] flex-shrink-0"><Coffee className="w-[18px] h-[18px]" strokeWidth={2} /></span>}
          <span className="flex-1 min-w-0 flex flex-col leading-tight">
            <span className="text-[14px] font-bold truncate">{businessName}</span>
            <span className="text-[12px] text-white/75">{label}</span>
          </span>
          <button type="button" onClick={onClose} aria-label="Fechar e voltar para a lista" autoFocus className="w-[38px] h-[38px] rounded-full bg-black/40 grid place-items-center active:scale-90 transition">
            <X className="w-5 h-5" strokeWidth={2.2} />
          </button>
        </div>

        <div className="absolute inset-x-0 bottom-0 px-5 pb-[calc(env(safe-area-inset-bottom)+16px)] flex flex-col gap-3 pointer-events-none">
          <div className="flex flex-wrap gap-2">
            {categoryName && <span className="self-start rounded-full bg-[var(--menu-accent)]/20 text-[color:var(--menu-accent)] text-[12px] font-bold px-3 py-1.5">{categoryName}</span>}
            {needsChoices && !product.soldOut && <span className="self-start rounded-full bg-white/10 text-white/90 text-[12px] font-semibold px-3 py-1.5">Monte do seu jeito</span>}
          </div>
          <h1 className="text-[34px] leading-[1.05] font-extrabold tracking-tight break-words">{product.name}</h1>
          {product.description && <p className="text-[14px] leading-relaxed text-white/80 line-clamp-4">{product.description}</p>}
          <ProductMeta product={product} tone="dark" className="[&>span]:py-1.5 [&>span]:px-3 [&>span]:text-[12px]" />

          <div className="mt-1 flex items-center gap-3 pointer-events-auto">
            <span className="flex flex-col leading-tight flex-shrink-0">
              <span className="text-[11px] font-semibold text-white/60">{needsChoices ? 'a partir de' : 'preço'}</span>
              <span className={cn('text-[22px] font-extrabold tabular-nums', product.soldOut && 'line-through text-white/50')}>{brl(product.priceCents)}</span>
            </span>
            {canAdd && !product.soldOut ? (
              <button type="button" onClick={onAdd} className={cn(NIGHT.cta, 'flex-1 rounded-2xl h-[54px]')}>
                <Plus className="w-[18px] h-[18px]" strokeWidth={2.6} aria-hidden /> Adicionar à comanda
              </button>
            ) : (
              <p className="flex-1 rounded-2xl bg-white/10 px-4 py-3 text-center text-[13px] leading-snug text-white/85">
                {product.soldOut ? 'Esgotado no momento.' : notice ?? 'Não dá para pedir agora.'}
              </p>
            )}
          </div>

          <div aria-hidden className="mt-1 flex flex-col items-center gap-1.5 text-[11px] font-semibold text-white/55">
            <span className="w-10 h-1 rounded-full bg-white/45" />
            Arraste para baixo para voltar à lista
          </div>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  )
}
