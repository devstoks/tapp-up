import { Plus } from 'lucide-react'
import { brl } from '../../lib/format'
import type { MenuProduct } from '../types'
import { cn } from './ui/cn'
import { NIGHT } from './ui/night'
import { Thumb } from './ui/Thumb'

/**
 * Cartão de produto da vitrine: a foto manda (quadrada), depois nome, uma linha de descrição, preço e o botão "+".
 * Tocar no cartão abre o produto (Feed com as fotos); tocar no "+" adiciona direto — e se o produto tem opções, abre as Escolhas.
 */
export function ProductCard({ product, onOpen, onAdd, canAdd, className }: {
  product: MenuProduct
  onOpen: () => void
  onAdd?: () => void
  canAdd: boolean
  className?: string
}) {
  const custom = product.options.length > 0
  const label = `${product.name}, ${brl(product.priceCents)}${product.soldOut ? ', esgotado' : ''}`
  return (
    <div className={className} data-testid="product-card">
      <div className="relative">
        <button type="button" onClick={onOpen} aria-label={label} className="relative block aspect-square w-full overflow-hidden rounded-[18px] bg-c-card2 active:scale-[0.985] transition-transform">
          {product.images[0]
            ? <img src={product.images[0]} alt="" loading="lazy" draggable={false} className={cn('h-full w-full object-cover', product.soldOut && 'opacity-45 grayscale')} />
            : <Thumb src={null} name={product.name} className={cn('h-full w-full text-[44px]', product.soldOut && 'opacity-50')} />}
          {product.soldOut && <span className="absolute left-2 top-2 rounded-full bg-c-bg/85 px-2 py-0.5 text-[10.5px] font-semibold text-c-bad">Esgotado</span>}
        </button>
        {canAdd && onAdd && !product.soldOut && (
          <button
            type="button" onClick={onAdd} data-testid="quick-add"
            aria-label={custom ? `Escolher opções de ${product.name}` : `Adicionar ${product.name} à comanda`}
            className="absolute bottom-2 right-2 grid size-8 place-items-center rounded-full bg-[var(--menu-accent)] text-c-on-accent shadow-[0_2px_8px_rgba(0,0,0,0.22)] active:scale-90 transition-transform"
          >
            <Plus className="size-[18px]" strokeWidth={2.6} aria-hidden />
          </button>
        )}
      </div>
      <button type="button" onClick={onOpen} tabIndex={-1} aria-hidden className="mt-2 block w-full text-left">
        <span className="block text-[13.5px] font-semibold leading-tight line-clamp-2 break-words text-c-text">{product.name}</span>
        {product.description && <span className={cn('mt-0.5 block text-[11.5px] leading-snug line-clamp-1', NIGHT.faint)}>{product.description}</span>}
        <span className={cn('mt-1 block text-[13.5px] font-bold tabular-nums', product.soldOut ? 'line-through text-c-faint' : 'text-c-text')}>{brl(product.priceCents)}</span>
      </button>
    </div>
  )
}

/**
 * Uma vitrine (prateleira) na horizontal: título, "Ver todos" e os cartões. Nunca aparece vazia.
 */
export function Shelf({ title, products, onOpen, onAdd, canAdd, onSeeAll, id }: {
  title: string
  products: MenuProduct[]
  onOpen: (p: MenuProduct) => void
  onAdd: (p: MenuProduct) => void
  canAdd: boolean
  onSeeAll?: () => void
  id?: string
}) {
  if (products.length === 0) return null
  return (
    <section aria-label={title} data-testid="shelf" data-shelf={id}>
      <div className="flex items-baseline justify-between px-5 pb-3">
        <h2 className="text-[17px] font-bold tracking-tight text-c-text">{title}</h2>
        {onSeeAll && products.length > 2 && <button type="button" onClick={onSeeAll} className="text-[12.5px] font-semibold text-c-accent-ink">Ver todos</button>}
      </div>
      <div className={cn('flex gap-3 overflow-x-auto px-5 pb-1 snap-x scroll-px-5', NIGHT.noBar)}>
        {products.map((p) => <ProductCard key={p.id} product={p} canAdd={canAdd} onOpen={() => onOpen(p)} onAdd={() => onAdd(p)} className="w-[148px] shrink-0 snap-start" />)}
        <span aria-hidden className="w-1 shrink-0" />
      </div>
    </section>
  )
}
