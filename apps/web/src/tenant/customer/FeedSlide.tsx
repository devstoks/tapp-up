import { useEffect, useRef } from 'react'
import { mediaAt } from '../../lib/media'
import type { MenuProduct } from '../types'
import { cn } from './ui/cn'

export const isVideo = (src: string | null | undefined) => !!src && /\.mp4(\?|$)/i.test(src)
/** O que passa no Feed de um produto: o vídeo (se tiver) e depois as fotos. */
export const productMedia = (p: Pick<MenuProduct, 'images' | 'video'>): string[] => (p.video ? [p.video, ...p.images] : p.images)

/**
 * Foto do produto na tela cheia do Feed: SEMPRE preenche a tela (cover), sem faixas nem fundo desfocado.
 * Fotos novas já chegam recortadas na vertical (9:16) pelo painel; uma foto antiga fora da vertical é cortada no centro
 * (o dono pode reenquadrar em Cardápio > editar produto).
 * Produto sem foto mostra a inicial do nome sobre um fundo na cor da marca, no lugar de uma imagem qualquer.
 */
export function MediaSlide({ src, name, eager, active = true, poster, onDuration }: {
  src: string | null; name: string; eager: boolean
  /** Só o vídeo da tela atual toca (os outros ficam parados, sem gastar internet). */
  active?: boolean
  /** Foto mostrada enquanto o vídeo carrega. */
  poster?: string | null
  onDuration?: (ms: number) => void
}) {
  if (isVideo(src)) return <VideoSlide src={src!} name={name} active={active} poster={poster ?? null} onDuration={onDuration} />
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
        src={mediaAt(src, 1080)}
        alt={name}
        className={cn('relative w-full h-full object-cover select-none pointer-events-none')}
        loading={eager ? 'eager' : 'lazy'}
        draggable={false}
      />
    </div>
  )
}

/**
 * Vídeo do prato: sem som, em repetição, preenche a tela como a foto. O navegador só deixa tocar sozinho vídeo SEM som e
 * com playsInline (no iPhone, sem isso ele abre em tela cheia). Fora da tela fica parado e só baixa o começo do arquivo.
 */
function VideoSlide({ src, name, active, poster, onDuration }: { src: string; name: string; active: boolean; poster: string | null; onDuration?: (ms: number) => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (active) {
      v.currentTime = 0
      v.play().catch(() => undefined) // modo economia de dados / bateria fraca: fica na primeira imagem, sem erro
    } else v.pause()
  }, [active, src])
  return (
    <div className="relative min-w-full h-full overflow-hidden bg-[#1c1c18]">
      <video
        ref={ref}
        src={src}
        poster={mediaAt(poster, 1080) ?? undefined}
        aria-label={`Vídeo: ${name}`}
        className="relative w-full h-full object-cover select-none pointer-events-none"
        muted loop playsInline autoPlay={active}
        preload={active ? 'auto' : 'none'}
        disablePictureInPicture
        onLoadedMetadata={(e) => onDuration?.(Math.round(e.currentTarget.duration * 1000))}
      />
    </div>
  )
}
