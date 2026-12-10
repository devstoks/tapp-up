import { Plus } from 'lucide-react'
import { brl } from '../../lib/format'
import type { MenuProduct } from '../types'
import { cn } from './ui/cn'
import { NIGHT } from './ui/night'
import { Thumb } from './ui/Thumb'

/** "+" do produto. Com opções, abre as Escolhas; sem opções, entra direto no pedido. */
function AddButton({ product, onAdd, filled }: { product: MenuProduct; onAdd: () => void; filled?: boolean }) {
  const custom = product.options.length > 0
  return (
    <button
      type="button" onClick={onAdd} data-testid="quick-add"
      aria-label={custom ? `Escolher opções de ${product.name}` : `Adicionar ${product.name} à comanda`}
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-full active:scale-90 transition-transform',
        filled ? 'bg-[var(--menu-accent)] text-c-on-accent' : 'border-[1.5px] border-[color:var(--menu-accent)] bg-c-card text-c-accent-ink',
      )}
    >
      <Plus className="size-[18px]" strokeWidth={2.6} aria-hidden />
    </button>
  )
}

/**
 * Produto em caixinha (fileiras como "Mais vendidos"): foto em cima, nome, preço e o "+".
 * `rank` mostra a posição (1º, 2º...) quando a fileira é a dos mais vendidos.
 */
export function ProductBox({ product, onOpen, onAdd, canAdd, rank }: { product: MenuProduct; onOpen: () => void; onAdd?: () => void; canAdd: boolean; rank?: number }) {
  const label = `${product.name}, ${brl(product.priceCents)}${product.soldOut ? ', esgotado' : ''}`
  return (
    <div className="flex w-[152px] shrink-0 snap-start flex-col gap-2 rounded-[20px] border border-c-line bg-c-card p-2" data-testid="product-card">
      <button type="button" onClick={onOpen} aria-label={label} className="relative block h-[112px] w-full overflow-hidden rounded-[14px] bg-c-card2 active:scale-[0.985] transition-transform">
        {product.images[0]
          ? <img src={product.images[0]} alt="" loading="lazy" draggable={false} className={cn('h-full w-full object-cover', product.soldOut && 'opacity-45 grayscale')} />
          : <Thumb src={null} name={product.name} className={cn('h-full w-full text-[40px]', product.soldOut && 'opacity-50')} />}
        {rank != null && !product.soldOut && <span className="absolute left-2 top-2 rounded-full bg-white/95 px-2 py-0.5 text-[11px] font-bold text-[#1c1f1d]">{rank}º</span>}
        {product.soldOut && <span className="absolute left-2 top-2 rounded-full bg-c-bg/85 px-2 py-0.5 text-[10.5px] font-semibold text-c-bad">Esgotado</span>}
      </button>
      <button type="button" onClick={onOpen} tabIndex={-1} aria-hidden className="block h-9 px-1 text-left">
        <span className="block text-[14px] font-semibold leading-tight line-clamp-2 break-words text-c-text">{product.name}</span>
      </button>
      <div className="flex items-center justify-between gap-2 pl-1">
        <span className={cn('text-[15px] font-bold tabular-nums', product.soldOut ? 'line-through text-c-faint' : 'text-c-text')}>{brl(product.priceCents)}</span>
        {canAdd && onAdd && !product.soldOut && <AddButton product={product} onAdd={onAdd} filled />}
      </div>
    </div>
  )
}

/** Uma fileira de caixinhas na horizontal (Mais vendidos, Novidades, as da casa). Nunca aparece vazia. */
export function Shelf({ title, products, onOpen, onAdd, canAdd, id, ranked }: {
  title: string
  products: MenuProduct[]
  onOpen: (p: MenuProduct) => void
  onAdd: (p: MenuProduct) => void
  canAdd: boolean
  id?: string
  ranked?: boolean
}) {
  if (products.length === 0) return null
  return (
    <section aria-label={title} data-testid="shelf" data-shelf={id}>
      <h2 className="px-5 pb-3 text-[20px] font-bold tracking-tight text-c-text">{title}</h2>
      <div className={cn('flex gap-3 overflow-x-auto px-5 pb-1 snap-x scroll-px-5', NIGHT.noBar)}>
        {products.map((p, i) => <ProductBox key={p.id} product={p} canAdd={canAdd} onOpen={() => onOpen(p)} onAdd={() => onAdd(p)} rank={ranked ? i + 1 : undefined} />)}
        <span aria-hidden className="w-1 shrink-0" />
      </div>
    </section>
  )
}

/** Produto em linha (lista das categorias): foto à esquerda, nome, descrição de até 2 linhas, preço e o "+". Tocar abre o Feed. */
export function ProductRow({ product, onOpen, onAdd, canAdd }: { product: MenuProduct; onOpen: () => void; onAdd?: () => void; canAdd: boolean }) {
  const label = `${product.name}, ${brl(product.priceCents)}${product.soldOut ? ', esgotado' : ''}`
  return (
    <div className="flex gap-3.5 rounded-[20px] border border-c-line bg-c-card p-3" data-testid="product-row">
      <button type="button" onClick={onOpen} aria-label={label} className="relative size-24 shrink-0 overflow-hidden rounded-[15px] bg-c-card2 active:scale-[0.98] transition-transform">
        {product.images[0]
          ? <img src={product.images[0]} alt="" loading="lazy" draggable={false} className={cn('h-full w-full object-cover', product.soldOut && 'opacity-45 grayscale')} />
          : <Thumb src={null} name={product.name} className={cn('h-full w-full text-[34px]', product.soldOut && 'opacity-50')} />}
      </button>
      <div className="flex min-w-0 flex-1 flex-col">
        <button type="button" onClick={onOpen} tabIndex={-1} aria-hidden className="block text-left">
          <span className="block text-[16px] font-semibold leading-tight break-words text-c-text line-clamp-2">{product.name}</span>
          {product.description && <span className={cn('mt-1 block text-[13.5px] leading-snug line-clamp-2', NIGHT.muted)}>{product.description}</span>}
        </button>
        <div className="mt-auto flex items-center justify-between gap-2 pt-2">
          <span className={cn('text-[16px] font-bold tabular-nums', product.soldOut ? 'line-through text-c-faint' : 'text-c-text')}>{brl(product.priceCents)}</span>
          {product.soldOut
            ? <span className="text-[12.5px] font-semibold text-c-bad">Esgotado</span>
            : canAdd && onAdd && <AddButton product={product} onAdd={onAdd} />}
        </div>
      </div>
    </div>
  )
}
