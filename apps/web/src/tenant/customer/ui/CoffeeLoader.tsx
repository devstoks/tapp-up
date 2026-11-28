import { cn } from './cn'

type Props = {
  /** Texto embaixo da xícara (sem reticências: os pontinhos animados já vêm junto). */
  label?: string
  /** "light": fundo claro (cardápio do cliente). "dark": fundo escuro (painel e telas de entrada). */
  tone?: 'light' | 'dark'
  /** Ocupa a tela/área toda e centraliza. Sem isso, fica compacto, para dentro de um painel. */
  fill?: boolean
  size?: number
  className?: string
}

/**
 * Carregando: cafezinho girando no meio, café ondulando, e "Carregando" com pontinhos embaixo.
 * Usa só SVG + CSS (ver index.css, bloco "carregando"); com "reduzir movimento" ligado fica parado, só com os pontinhos piscando.
 */
export function CoffeeLoader({ label = 'Carregando', tone = 'light', fill = false, size = 96, className }: Props) {
  const dark = tone === 'dark'
  const uid = dark ? 'cl-d' : 'cl-l'
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex flex-col items-center justify-center gap-4 select-none',
        fill ? 'w-full h-full min-h-[60vh] py-10' : 'py-10',
        dark ? 'text-[#F5F1E8]' : 'text-[#2a1a0e]',
        className,
      )}
    >
      <div className="coffee-spin" style={{ width: size, height: size * 0.92 }}>
        <svg viewBox="0 0 120 110" width="100%" height="100%" aria-hidden="true" overflow="visible">
          <defs>
            <clipPath id={`${uid}-cup`}>
              <path d="M24 30 H96 V58 C96 80 80 94 60 94 C40 94 24 80 24 58 Z" />
            </clipPath>
          </defs>
          {/* vapor */}
          <g className="coffee-steam" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity="0.55">
            <path d="M46 20 C42 14 50 10 46 3" />
            <path d="M62 20 C58 14 66 10 62 3" style={{ animationDelay: '0.5s' }} />
            <path d="M78 20 C74 14 82 10 78 3" style={{ animationDelay: '1s' }} />
          </g>
          {/* café ondulando (dentro da xícara) */}
          <g clipPath={`url(#${uid}-cup)`}>
            <g className="coffee-level">
              <path className="coffee-wave coffee-wave-back" fill="#7a4a24" d="M-60 50 q15 -9 30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 V110 H-60 Z" />
              <path className="coffee-wave coffee-wave-front" fill="#4a2a12" d="M-60 56 q15 -9 30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 V110 H-60 Z" />
            </g>
          </g>
          {/* xícara */}
          <path d="M24 30 H96 V58 C96 80 80 94 60 94 C40 94 24 80 24 58 Z" fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinejoin="round" />
          <path d="M18 30 H102" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
          <path d="M42 100 H78" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity="0.5" />
        </svg>
      </div>
      <div className="flex items-end gap-1.5 text-[14px] font-semibold tracking-wide">
        <span>{label}</span>
        <span className="coffee-dots flex gap-[3px] pb-[5px]" aria-hidden="true">
          <i /><i /><i />
        </span>
      </div>
    </div>
  )
}
