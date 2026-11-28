import { useRef, useState } from 'react'
import { cn } from './ui/cn'

/**
 * Enquadramento adaptativo (igual ao da V1): se a proporção da foto é parecida com a da tela, preenche (cover) com corte mínimo;
 * se for muito diferente, mostra o produto INTEIRO (contain) sobre um fundo desfocado da própria foto.
 * Produto sem foto mostra a inicial do nome sobre um fundo café, no lugar de uma imagem qualquer.
 */
export function MediaSlide({ src, name, eager }: { src: string | null; name: string; eager: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState<'cover' | 'contain'>('contain')

  function decide(w: number, h: number) {
    const box = boxRef.current
    if (!box || !w || !h || !box.clientWidth || !box.clientHeight) return
    const diff = Math.abs(Math.log(w / h / (box.clientWidth / box.clientHeight)))
    setFit(diff < 0.22 ? 'cover' : 'contain') // ~±25% de diferença de proporção
  }

  if (!src) {
    return (
      <div aria-hidden className="relative min-w-full h-full overflow-hidden bg-gradient-to-br from-[#4a2a12] via-[#2a1a0e] to-[#150e08] grid place-items-center">
        <span className="text-[160px] leading-none font-bold text-white/[0.07] select-none">{name.trim().slice(0, 1).toUpperCase()}</span>
      </div>
    )
  }
  return (
    <div ref={boxRef} className="relative min-w-full h-full overflow-hidden bg-[#1c1c18]">
      {fit === 'contain' && (
        <img src={src} alt="" aria-hidden className="absolute inset-0 w-full h-full object-cover scale-125 blur-2xl opacity-60 pointer-events-none select-none" draggable={false} />
      )}
      <img
        src={src}
        alt={name}
        onLoad={(e) => decide(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
        className={cn('relative w-full h-full select-none pointer-events-none', fit === 'cover' ? 'object-cover' : 'object-contain')}
        loading={eager ? 'eager' : 'lazy'}
        draggable={false}
      />
    </div>
  )
}
