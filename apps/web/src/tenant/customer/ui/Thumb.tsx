import { cn } from './cn'
import { mediaAt } from '../../../lib/media'

/** Miniatura do produto. Sem foto, vira um quadrado café com a inicial do nome (nunca uma imagem quebrada ou de outro lugar). */
export function Thumb({ src, name, className }: { src: string | null | undefined; name: string; className?: string }) {
  if (src) return <img src={mediaAt(src, 320)} alt="" loading="lazy" draggable={false} className={cn('object-cover bg-c-chip', className)} />
  return (
    <span aria-hidden className={cn('grid place-items-center bg-gradient-to-br from-[color-mix(in_srgb,var(--menu-accent)_28%,var(--c-card2))] to-[color-mix(in_srgb,var(--menu-accent)_10%,var(--c-card2))] text-c-text/70 font-bold', className)}>
      {name.trim().slice(0, 1).toUpperCase()}
    </span>
  )
}
