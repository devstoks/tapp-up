import { cn } from './cn'

/**
 * O trevo da marca nas telas brancas (pagamento, espera da conta, visita encerrada): quatro folhas em coração e um caule.
 * Desenhado aqui mesmo (SVG de verdade, sem imagem), herda a cor do texto (`currentColor`) e escala com `className`.
 */
export function Clover({ className, title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 100 100" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} className={cn('shrink-0', className)} fill="none">
      {[0, 90, 180, 270].map((deg) => (
        <path
          key={deg}
          transform={`rotate(${deg} 50 50)`}
          d="M50 49 C36 41 29 24 40 15 C46 10 50 15 50 20 C50 15 54 10 60 15 C71 24 64 41 50 49 Z"
          fill="currentColor"
        />
      ))}
      <path d="M50 52 C51 66 58 79 69 90" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
    </svg>
  )
}
