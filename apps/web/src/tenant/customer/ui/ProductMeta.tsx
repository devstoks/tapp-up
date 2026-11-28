import { Clock, Users } from 'lucide-react'
import { rangeLabel } from '../../types'
import { cn } from './cn'

type Info = { prep: { min: number; max: number } | null; serves: { min: number; max: number } | null }

/**
 * Tempo médio de preparo e para quantas pessoas serve, em duas etiquetas discretas.
 * tone="dark": sobre foto (feed); tone="light": sobre fundo claro (lista e detalhe).
 */
export function ProductMeta({ product, tone = 'light', className }: { product: Info; tone?: 'dark' | 'light'; className?: string }) {
  const prep = product.prep ? rangeLabel(product.prep, 'min') : null
  const serves = product.serves ? (product.serves.max === 1 ? '1 pessoa' : rangeLabel(product.serves, 'pessoas')) : null
  if (!prep && !serves) return null
  const chip = cn(
    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap',
    tone === 'dark' ? 'bg-black/35 text-white/90 backdrop-blur-sm border border-white/15' : 'bg-[#1f1a14]/7 text-[#1f1a14]/70',
  )
  return (
    <span className={cn('flex flex-wrap items-center gap-x-1.5 gap-y-1', className)}>
      {prep && <span className={chip}><Clock className="w-3 h-3" strokeWidth={2.2} aria-hidden /> <span className="sr-only">Preparo: </span>{prep}</span>}
      {serves && <span className={chip}><Users className="w-3 h-3" strokeWidth={2.2} aria-hidden /> <span className="sr-only">Serve: </span>{serves}</span>}
    </span>
  )
}
