import { cn } from './cn'

/** Miniatura do produto. Sem foto, vira um quadrado café com a inicial do nome (nunca uma imagem quebrada ou de outro lugar). */
export function Thumb({ src, name, className }: { src: string | null | undefined; name: string; className?: string }) {
  if (src) return <img src={src} alt="" loading="lazy" draggable={false} className={cn('object-cover bg-black/30', className)} />
  return (
    <span aria-hidden className={cn('grid place-items-center bg-gradient-to-br from-[color-mix(in_srgb,var(--menu-accent)_28%,#14100C)] to-[color-mix(in_srgb,var(--menu-accent)_10%,#14100C)] text-[#F5F1E8]/80 font-bold', className)}>
      {name.trim().slice(0, 1).toUpperCase()}
    </span>
  )
}
