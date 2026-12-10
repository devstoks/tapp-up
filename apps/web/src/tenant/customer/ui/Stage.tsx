import type { ReactNode } from 'react'
import { cn } from './cn'

/** Visual compartilhado das telas do cliente (avaliação, agradecimento, comanda cancelada):
 *  fundo noturno com um brilho laranja e cartões escuros, no mesmo padrão do cardápio. */
export const STAGE_BG =
  'bg-c-bg bg-[radial-gradient(900px_480px_at_85%_-10%,color-mix(in_srgb,var(--menu-accent)_16%,transparent),transparent_60%),radial-gradient(800px_460px_at_-10%_105%,color-mix(in_srgb,var(--menu-accent)_7%,transparent),transparent_60%)]'

export const GLASS = 'rounded-[28px] bg-c-card border border-c-line text-c-text shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)]'
export const BTN_PRIMARY = 'w-full h-[54px] rounded-2xl bg-[var(--menu-accent)] text-c-on-accent text-[15px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition disabled:opacity-60 disabled:cursor-not-allowed'
export const BTN_GHOST = 'w-full h-12 rounded-2xl border border-c-line2 text-c-text text-[14px] font-semibold flex items-center justify-center gap-2 hover:bg-c-text/5 active:scale-[0.98] transition disabled:opacity-60'

export function Brand({ name, className }: { name: string; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center gap-3', className)}>
      <div className="text-[22px] font-bold tracking-tight text-c-text">{name}</div>
      <div className="h-px w-10 bg-[var(--menu-accent)]/60" />
    </div>
  )
}

export function Stage({ children, fixed = false, className }: { children: ReactNode; fixed?: boolean; className?: string }) {
  return (
    <div
      className={cn(
        STAGE_BG,
        'text-c-text flex flex-col items-center justify-center p-6 text-center',
        fixed ? 'fixed inset-0 z-[100]' : 'min-h-screen h-full w-full',
        className
      )}
    >
      {children}
    </div>
  )
}

export function IconBadge({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'success' }) {
  return (
    <div
      className={cn(
        'w-16 h-16 rounded-full grid place-items-center border',
        tone === 'success' ? 'bg-[var(--menu-accent)]/15 border-[color:var(--menu-accent)]/30 text-[color:var(--menu-accent)]' : 'bg-c-text/10 border-c-text/15 text-c-text'
      )}
    >
      {children}
    </div>
  )
}
