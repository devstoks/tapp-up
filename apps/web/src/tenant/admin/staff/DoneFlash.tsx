/**
 * Confirmação visual curta ("Pedido enviado", "Pagamento registrado", "Conta paga"). Aparece no meio da tela, não bloqueia
 * toque nenhum (a equipe segue trabalhando por baixo) e some sozinha. Quem pede menos movimento no aparelho vê o mesmo
 * aviso parado, pelo mesmo tempo.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '../../../panel/ui'

export type FlashInfo = { title: string; sub?: string; /** 'ok' = verde (dinheiro entrou); 'brand' = azul-violeta (ação da casa). */ tone?: 'ok' | 'brand'; /** Mais tempo e um anel que se abre: só para o fechamento da conta. */ big?: boolean }

function DoneFlash({ title, sub, tone = 'brand', big, onEnd }: FlashInfo & { onEnd: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onEnd, big ? 2000 : 1500)
    return () => window.clearTimeout(t)
  }, [big, onEnd])
  const color = tone === 'ok' ? 'var(--color-dot-ok)' : 'var(--color-brand)'
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[70] grid place-items-center p-6" role="status" aria-live="polite">
      <div className={cx('tp-flash flex items-center gap-4 rounded-3xl border border-line bg-card px-6 py-5 shadow-[var(--adm-shadow-lg)]', big && 'tp-flash-big px-8 py-6')}>
        <span className="relative grid size-16 shrink-0 place-items-center">
          {big && <span aria-hidden className="tp-burst absolute inset-0 rounded-full" style={{ background: color, opacity: 0.4 }} />}
          <svg viewBox="0 0 56 56" className="size-16" aria-hidden>
            <circle cx="28" cy="28" r="24" fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" className="tp-draw-ring" transform="rotate(-90 28 28)" />
            <path d="M17 29.5 L25 37.5 L39.5 21" fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" className="tp-draw-check" />
          </svg>
        </span>
        <div className="min-w-0">
          <p className={cx('font-bold leading-tight', big ? 'text-[26px]' : 'text-[21px]')}>{title}</p>
          {sub && <p className="mt-0.5 text-[15px] text-muted">{sub}</p>}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Uso: `const flash = useFlash()`; `flash.show({ title: 'Pedido enviado' })`; e `{flash.element}` em qualquer lugar do desenho. */
export function useFlash(): { show: (f: FlashInfo) => void; element: ReactNode } {
  const [cur, setCur] = useState<(FlashInfo & { id: number }) | null>(null)
  const show = useCallback((f: FlashInfo) => setCur({ ...f, id: Date.now() }), [])
  const end = useCallback(() => setCur(null), [])
  return { show, element: cur ? <DoneFlash key={cur.id} {...cur} onEnd={end} /> : null }
}
