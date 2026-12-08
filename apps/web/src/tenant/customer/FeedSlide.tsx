import { cn } from './ui/cn'

/**
 * Foto do produto na tela cheia do Feed: SEMPRE preenche a tela (cover), sem faixas nem fundo desfocado.
 * Fotos novas já chegam recortadas na vertical (9:16) pelo painel; uma foto antiga fora da vertical é cortada no centro
 * (o dono pode reenquadrar em Cardápio > editar produto).
 * Produto sem foto mostra a inicial do nome sobre um fundo na cor da marca, no lugar de uma imagem qualquer.
 */
export function MediaSlide({ src, name, eager }: { src: string | null; name: string; eager: boolean }) {
  if (!src) {
    return (
      <div aria-hidden className="relative min-w-full h-full overflow-hidden bg-gradient-to-br from-[color-mix(in_srgb,var(--menu-accent)_28%,#14100C)] via-[color-mix(in_srgb,var(--menu-accent)_13%,#14100C)] to-[#150e08] grid place-items-center">
        <span className="text-[160px] leading-none font-bold text-white/[0.07] select-none">{name.trim().slice(0, 1).toUpperCase()}</span>
      </div>
    )
  }
  return (
    <div className="relative min-w-full h-full overflow-hidden bg-[#1c1c18]">
      <img
        src={src}
        alt={name}
        className={cn('relative w-full h-full object-cover select-none pointer-events-none')}
        loading={eager ? 'eager' : 'lazy'}
        draggable={false}
      />
    </div>
  )
}
