import { ChevronRight } from 'lucide-react'
import { mediaAt } from '../../lib/media'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { MenuBanner } from '../types'
import { cn } from './ui/cn'
import { NIGHT } from './ui/night'

/** Texto que fica sobre a foto: sempre claro, porque o véu escuro embaixo da foto garante o contraste nos dois temas. */
function Slide({ b, size, onAction }: { b: MenuBanner; size: 'hero' | 'strip'; onAction: (b: MenuBanner) => void }) {
  const clickable = b.action !== 'NONE'
  const hero = size === 'hero'
  const body = (
    <>
      {b.imageUrl
        ? <img src={mediaAt(b.imageUrl, 1080)} alt="" loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
        : <span aria-hidden className="absolute inset-0 bg-[var(--menu-accent)]" />}
      {b.imageUrl && <span aria-hidden className="absolute inset-0 bg-[linear-gradient(90deg,rgba(10,9,8,0.72)_0%,rgba(10,9,8,0.38)_58%,rgba(10,9,8,0.08)_100%)]" />}
      <span className={cn('relative flex h-full flex-col justify-center gap-1.5', hero ? 'max-w-[78%] p-5' : 'max-w-[82%] px-4 py-3', b.imageUrl ? 'text-white' : 'text-c-on-accent')}>
        {b.title && <span className={cn('font-bold leading-tight tracking-tight break-words', hero ? 'text-[21px] line-clamp-2' : 'text-[15px] line-clamp-1')}>{b.title}</span>}
        {b.text && <span className={cn('leading-snug break-words', hero ? 'text-[13px] line-clamp-2' : 'text-[12px] line-clamp-1', b.imageUrl ? 'text-white/85' : 'opacity-80')}>{b.text}</span>}
        {clickable && b.ctaLabel && (
          <span className={cn('mt-1 inline-flex w-fit items-center gap-1 rounded-full font-bold', hero ? 'h-8 px-3.5 text-[12.5px]' : 'h-7 px-3 text-[11.5px]', b.imageUrl ? 'bg-[var(--menu-main,var(--menu-accent))] text-[var(--menu-on-main,#1a120c)]' : 'bg-c-on-accent text-[var(--menu-accent)]')}>
            {b.ctaLabel}<ChevronRight aria-hidden className="size-3.5" strokeWidth={2.4} />
          </span>
        )}
      </span>
    </>
  )
  const cls = cn('relative block w-full shrink-0 snap-center overflow-hidden rounded-[22px] text-left', hero ? 'h-[168px]' : 'h-[92px]', clickable && 'active:scale-[0.99] transition-transform')
  return clickable
    ? <button type="button" onClick={() => onAction(b)} className={cls} aria-label={[b.title, b.ctaLabel].filter(Boolean).join(' — ') || 'Promoção'}>{body}</button>
    : <div className={cls}>{body}</div>
}

/**
 * Faixa de banners do painel (Início, topo do Cardápio, entre as seções): rola de lado com encaixe e passa sozinha a cada 5 s
 * (para quando a pessoa encosta, quando a tela está escondida ou quando o celular pede menos movimento).
 * `fallback` aparece quando a casa não cadastrou banner (no Início: a foto da loja), assim a tela nunca fica vazia.
 */
export function BannerCarousel({ banners, size = 'hero', onAction, paused, fallback, className, label = 'Destaques', slot }: {
  banners: MenuBanner[]
  size?: 'hero' | 'strip'
  onAction: (b: MenuBanner) => void
  paused?: boolean
  fallback?: ReactNode
  className?: string
  label?: string
  /** Nome do lugar na tela (home, menu-top, menu-mid): a prévia do painel usa para destacar a região. */
  slot?: string
}) {
  const track = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const touching = useRef(false)
  const count = banners.length

  const go = useCallback((i: number, smooth = true) => {
    const el = track.current
    if (!el) return
    const slide = el.children[i] as HTMLElement | undefined
    if (!slide) return
    el.scrollTo({ left: slide.offsetLeft - el.offsetLeft - (el.clientWidth - slide.clientWidth) / 2, behavior: smooth ? 'smooth' : 'auto' })
  }, [])

  // Qual banner está no centro (para os pontinhos).
  const onScroll = () => {
    const el = track.current
    if (!el || count < 2) return
    const mid = el.scrollLeft + el.clientWidth / 2
    let best = 0, dist = Infinity
    Array.from(el.children).forEach((c, i) => {
      const h = c as HTMLElement
      const d = Math.abs(h.offsetLeft - el.offsetLeft + h.clientWidth / 2 - mid)
      if (d < dist) { dist = d; best = i }
    })
    setIndex(best)
  }

  useEffect(() => {
    if (count < 2 || paused) return
    let reduce = false
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { /* segue */ }
    if (reduce) return
    const id = setInterval(() => { if (!touching.current) go((index + 1) % count) }, 5000)
    return () => clearInterval(id)
  }, [count, paused, index, go])

  if (count === 0) return fallback ? <div className={className} data-slot={slot}>{fallback}</div> : null
  return (
    <section aria-label={label} aria-roledescription="carrossel" className={className} data-testid={`banners-${size}`} data-slot={slot}>
      <div
        ref={track} onScroll={onScroll}
        onTouchStart={() => { touching.current = true }} onTouchEnd={() => { setTimeout(() => { touching.current = false }, 2500) }}
        className={cn('flex gap-3 overflow-x-auto snap-x snap-mandatory px-5 scroll-px-5', NIGHT.noBar)}
      >
        {banners.map((b) => <div key={b.id} className={cn('flex shrink-0 snap-center', count === 1 ? 'w-full' : 'w-[88%]')}><Slide b={b} size={size} onAction={onAction} /></div>)}
      </div>
      {count > 1 && (
        <div className="mt-2.5 flex justify-center gap-1.5" aria-hidden>
          {banners.map((b, i) => <span key={b.id} className={cn('h-1.5 rounded-full transition-all', i === index ? 'w-4 bg-[var(--menu-accent)]' : 'w-1.5 bg-c-line2')} />)}
        </div>
      )}
    </section>
  )
}
