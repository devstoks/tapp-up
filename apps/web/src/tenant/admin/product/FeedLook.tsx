import { Clock, List, ShoppingBag, Users, Plus } from 'lucide-react'
import { cx } from '../../../panel/ui'
import { rangeLabel } from '../../types'

export type FeedInfo = {
  businessName: string
  categories: { id: string; name: string }[]
  activeId: string
  name: string
  description: string
  priceCents: number
  prep: { min: number; max: number } | null
  serves: { min: number; max: number } | null
  hasOptions: boolean
}

const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/**
 * O visual do Feed do cliente (cabeçalho com as categorias, nome, descrição, preço, tempo e botão), por cima da foto.
 * Mesmos tamanhos do cardápio real, medidos em `cqw` (a tela do celular tem 390 px de referência), então escala junto com o celular.
 * Quando um campo ainda está vazio, aparece um texto apagado dizendo onde ele vai aparecer.
 */
export function FeedLook({ info, dim = false }: { info: FeedInfo; dim?: boolean }) {
  const { name, description, priceCents, prep, serves } = info
  const chip = 'inline-flex items-center gap-[1.1cqw] rounded-full border border-white/15 bg-black/35 px-[2.3cqw] py-[0.6cqw] text-[2.9cqw] font-semibold whitespace-nowrap text-white/90 backdrop-blur-sm'
  return (
    <div aria-hidden className={cx('pointer-events-none absolute inset-0 z-10', dim && 'bg-black/55 backdrop-blur-[2px]')}>
      <header className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/45 via-black/15 to-transparent pb-[7cqw] pt-[12.5cqw]">
        <div className="flex items-start justify-between gap-[3cqw] px-[5cqw]">
          <div className="min-w-0 truncate text-[4.9cqw] font-medium leading-none tracking-tight text-white">{info.businessName || 'Seu cardápio'}</div>
          <span className="-mt-[1.2cqw] grid size-[10.3cqw] shrink-0 place-items-center rounded-full border border-[#f6c453] bg-[#E8A317] text-[#2a1a0e]"><ShoppingBag className="size-[4.6cqw]" strokeWidth={1.9} /></span>
        </div>
        <div className="mt-[3cqw] flex gap-[2cqw] overflow-hidden px-[4cqw]">
          {info.categories.map((c) => (
            <span key={c.id} className={cx('flex h-[10.3cqw] shrink-0 items-center rounded-full border px-[4.1cqw] text-[3.3cqw] font-medium whitespace-nowrap', c.id === info.activeId ? 'border-[#F5F1E8] bg-[#F5F1E8] text-[#1f1a14]' : 'border-white/35 bg-black/10 text-white')}>{c.name}</span>
          ))}
          <span className="inline-flex h-[10.3cqw] shrink-0 items-center gap-[1.3cqw] rounded-full border border-white/60 bg-white/15 pl-[3.5cqw] pr-[4.1cqw] text-[3.3cqw] font-semibold whitespace-nowrap text-white"><List className="size-[4.1cqw]" strokeWidth={2.2} /> Ver em lista</span>
        </div>
      </header>

      <div className="absolute inset-x-0 bottom-0 h-[46%] bg-gradient-to-t from-black/70 via-black/30 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 px-[5.1cqw] pb-[12.3cqw]">
        <h1 className={cx('break-words text-[6.4cqw] font-bold leading-[1.1] tracking-tight drop-shadow-sm', name.trim() ? 'text-white' : 'text-white/50')}>{name.trim() || 'Nome do produto'}</h1>
        <p className={cx('mt-[1.5cqw] line-clamp-2 max-w-[85%] text-[3.3cqw] leading-snug', description.trim() ? 'text-white/80' : 'text-white/45')}>{description.trim() || 'A descrição aparece aqui.'}</p>
        <div className={cx('mt-[2.6cqw] text-[5.4cqw] font-bold leading-none tracking-tight', priceCents > 0 ? 'text-white' : 'text-white/50')}>{brl(priceCents)}</div>
        {(prep || serves) && (
          <span className="mt-[2cqw] flex flex-wrap items-center gap-x-[1.5cqw] gap-y-[1cqw]">
            {prep && <span className={chip}><Clock className="size-[3cqw]" strokeWidth={2.2} /> {rangeLabel(prep, 'min')}</span>}
            {serves && <span className={chip}><Users className="size-[3cqw]" strokeWidth={2.2} /> {serves.max === 1 ? '1 pessoa' : rangeLabel(serves, 'pessoas')}</span>}
          </span>
        )}
        <div className="mt-[3.5cqw] flex h-[11.3cqw] items-center justify-center gap-[2cqw] rounded-full border border-white/50 bg-white/10 text-[3.5cqw] font-medium text-white backdrop-blur-md">
          <span className="grid size-[5.1cqw] place-items-center rounded-full bg-white text-[#1f1a14]"><Plus className="size-[3.5cqw]" strokeWidth={2.6} /></span>
          {info.hasOptions ? 'Personalizar e adicionar' : 'Adicionar à comanda'}
        </div>
      </div>
    </div>
  )
}
