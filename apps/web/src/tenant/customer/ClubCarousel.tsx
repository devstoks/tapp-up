import { AnimatePresence, motion } from 'framer-motion'
import { useCallback, useEffect, useRef, useState } from 'react'
import { mediaAt } from '../../lib/media'
import { cn } from './ui/cn'

/**
 * Carrossel de fotos do Clube de fidelidade (topo do bloco do Clube, no Perfil). Formato de "stories":
 * um segmento fino por foto que se enche sozinho, toque na metade direita/esquerda para passar/voltar, segurar pausa.
 * A foto nova entra por cima da antiga com um leve zoom para trás (a antiga só sai depois), então nunca aparece fundo vazio.
 * Com "reduzir movimento" no celular não passa sozinho nem faz zoom: só troca ao toque.
 */
const HOLD_MS = 220

export function ClubCarousel({ images, interval = 4500, className, label = 'Fotos do clube' }: { images: string[]; interval?: number; className?: string; label?: string }) {
  const count = images.length
  const [index, setIndex] = useState(0)
  const [held, setHeld] = useState(false)
  const down = useRef(0)
  const reduce = useRef(false)
  if (typeof window !== 'undefined') {
    try { reduce.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { /* segue */ }
  }
  const auto = count > 1 && !reduce.current

  // lista que mudou (o dono tirou uma foto): volta para uma posição que existe
  useEffect(() => { setIndex((i) => (i >= count ? 0 : i)) }, [count])

  // a próxima foto já fica baixada, para a troca não piscar
  useEffect(() => {
    if (count < 2) return
    const img = new Image()
    img.src = mediaAt(images[(index + 1) % count]!, 1080)
  }, [images, index, count])

  const go = useCallback((to: number) => setIndex(((to % count) + count) % count), [count])

  // aba escondida: não gasta a vez de ninguém
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const on = () => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])

  if (count === 0) return null
  const paused = held || hidden
  return (
    <section
      aria-label={label} aria-roledescription="carrossel" data-testid="club-carousel"
      className={cn('relative aspect-[16/10] w-full select-none overflow-hidden rounded-3xl bg-[var(--menu-accent)] [touch-action:pan-y]', className)}
      onPointerDown={() => { down.current = Date.now(); setHeld(true) }}
      onPointerUp={() => setHeld(false)} onPointerLeave={() => setHeld(false)} onPointerCancel={() => setHeld(false)}
    >
      <AnimatePresence initial={false}>
        <motion.img
          key={index} src={mediaAt(images[index]!, 1080)} alt="" draggable={false}
          className="absolute inset-0 h-full w-full object-cover"
          initial={reduce.current ? false : { opacity: 0, scale: 1.07 }} animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 1, transition: { duration: reduce.current ? 0 : 0.8 } }}
          transition={{ duration: reduce.current ? 0 : 0.8, ease: [0.22, 1, 0.36, 1] }}
        />
      </AnimatePresence>

      {/* véu leve no topo: os segmentos aparecem sobre qualquer foto, clara ou escura */}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/40 to-transparent" />

      {count > 1 && (
        <>
          <div aria-hidden className="absolute inset-x-3 top-3 flex gap-1.5">
            {images.map((_, i) => (
              <span key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/35">
                <span
                  data-testid={i === index ? 'club-seg-active' : undefined}
                  className="block h-full origin-left rounded-full bg-white"
                  style={i < index || (i === index && !auto) ? { transform: 'scaleX(1)' } : i > index ? { transform: 'scaleX(0)' } : { animation: `club-fill ${interval}ms linear forwards`, animationPlayState: paused ? 'paused' : 'running' }}
                  onAnimationEnd={i === index ? () => go(index + 1) : undefined}
                />
              </span>
            ))}
          </div>
          <button type="button" aria-label="Foto anterior" className="absolute inset-y-0 left-0 w-1/2" onClick={() => { if (Date.now() - down.current < HOLD_MS) go(index - 1) }} />
          <button type="button" aria-label="Próxima foto" className="absolute inset-y-0 right-0 w-1/2" onClick={() => { if (Date.now() - down.current < HOLD_MS) go(index + 1) }} />
          <span className="sr-only" aria-live="polite">Foto {index + 1} de {count}</span>
        </>
      )}
    </section>
  )
}
