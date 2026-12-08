import { BellRing, Check, Home as HomeIcon, Info, Search, ShoppingBag, UtensilsCrossed, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { brl } from '../../lib/format'
import { rangeLabel, type MenuCategory, type MenuProduct } from '../types'
import { cn } from './ui/cn'
import { firstName, greeting } from './ui/greeting'
import { NIGHT } from './ui/night'
import { Thumb } from './ui/Thumb'

type Props = {
  tableNumber: string | null
  customerName: string
  /** As categorias do cardápio, na ordem (só as que têm produto ativo). */
  categories: MenuCategory[]
  /** Só com o QR da mesa dá para pedir. */
  canComanda: boolean
  /** Por que não dá para pedir agora (sem QR, mesa fechada...). Aparece como um aviso no topo. */
  notice: string | null
  draftCount: number
  hasHome: boolean
  bell: { available: boolean; open: boolean; busy: boolean }
  onOpenProduct: (p: MenuProduct) => void
  onOpenComanda: () => void
  onHome: () => void
  onBell: () => void
}

const plain = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/** Cartão grande de destaque (a categoria de destaque da casa). */
function FeaturedCard({ product, onOpen }: { product: MenuProduct; onOpen: () => void }) {
  const img = product.images[0]
  return (
    <button
      type="button" onClick={onOpen}
      className="relative flex-none w-[252px] h-[290px] rounded-[26px] overflow-hidden border border-[#221F1C] bg-[color-mix(in_srgb,var(--menu-accent)_12%,#14100C)] text-left snap-start active:scale-[0.985] transition"
    >
      {img
        ? <img src={img} alt="" loading="lazy" draggable={false} className="absolute inset-0 w-full h-full object-cover" />
        : <span aria-hidden className="absolute inset-0 grid place-items-center bg-[radial-gradient(circle_at_50%_40%,color-mix(in_srgb,var(--menu-accent)_30%,#14100C)_0%,color-mix(in_srgb,var(--menu-accent)_8%,#14100C)_75%)] text-[120px] font-bold text-white/10">{product.name.trim().slice(0, 1).toUpperCase()}</span>}
      <span aria-hidden className="absolute inset-0 bg-[linear-gradient(180deg,rgba(11,10,9,0)_30%,rgba(17,15,13,0.85)_62%,#13110F_78%)]" />
      <span className="absolute left-[18px] right-[18px] bottom-[18px] flex flex-col gap-1.5">
        <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--menu-accent)]">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--menu-accent)]" aria-hidden />
          Destaque{product.prep ? ` · ${rangeLabel(product.prep, 'min')}` : ''}
        </span>
        <span className="text-[20px] font-semibold tracking-tight leading-tight line-clamp-2">{product.name}</span>
        {product.description && <span className={cn('text-[13px] leading-snug line-clamp-2', NIGHT.muted)}>{product.description}</span>}
        <span className="mt-0.5 text-[14px] font-bold tabular-nums">{product.soldOut ? 'Esgotado' : brl(product.priceCents)}</span>
      </span>
    </button>
  )
}

/** Uma linha do cardápio: foto pequena, nome, descrição e preço. */
function Row({ product, onOpen }: { product: MenuProduct; onOpen: () => void }) {
  const custom = product.options.length > 0
  return (
    <li>
      <button
        type="button" onClick={onOpen}
        className="w-full flex items-center gap-3.5 rounded-[18px] border border-[#221F1C] bg-gradient-to-r from-[#171513] to-[#110F0E] p-2 text-left active:bg-[#1E1B18] transition-colors"
      >
        <Thumb src={product.images[0]} name={product.name} className={cn('w-16 h-16 rounded-[14px] flex-shrink-0 text-[24px]', product.soldOut && 'opacity-50')} />
        <span className="flex-1 min-w-0 flex flex-col gap-1">
          <span className="text-[14.5px] font-semibold leading-tight line-clamp-2 break-words">{product.name}</span>
          {product.description && <span className={cn('text-[12px] leading-snug line-clamp-1', NIGHT.faint)}>{product.description}</span>}
          {custom && !product.soldOut && <span className="text-[11px] font-semibold text-[color:var(--menu-accent)]">Monte do seu jeito</span>}
        </span>
        <span className="flex flex-col items-end gap-1 pr-2 flex-shrink-0">
          <span className={cn('text-[14px] font-bold tabular-nums whitespace-nowrap', product.soldOut && 'line-through text-[#8F887F]')}>{brl(product.priceCents)}</span>
          {product.soldOut && <span className="rounded-full bg-[#b3261e]/20 px-2 py-0.5 text-[10.5px] font-semibold text-[#ffb4a8]">Esgotado</span>}
        </span>
      </button>
    </li>
  )
}

/** Item da barra de baixo (Início, Cardápio, Comanda, Garçom). */
function NavItem({ label, icon, active, badge, onClick, disabled }: { label: string; icon: React.ReactNode; active?: boolean; badge?: number; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button" onClick={onClick} disabled={disabled} aria-current={active ? 'page' : undefined}
      className={cn('relative flex flex-col items-center gap-1 py-1 text-[11px]', active ? 'font-bold text-[color:var(--menu-accent)]' : 'font-medium text-[#8F887F]', disabled && 'opacity-80')}
    >
      {icon}
      {label}
      {!!badge && <span className="absolute -top-0.5 left-1/2 ml-2 min-w-4 h-4 px-1 rounded-full bg-[var(--menu-accent)] text-[#1A120C] text-[10px] font-extrabold grid place-items-center">{badge}</span>}
    </button>
  )
}

/**
 * O cardápio (a lista do redesign): saudação, busca, categorias, os destaques da casa e o cardápio completo.
 * Tocar num produto abre o Feed dele (fotos em tela cheia). A barra de baixo leva ao Início, à comanda e ao garçom.
 */
export function Cardapio(p: Props) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<string>('all')
  const who = firstName(p.customerName)
  const q = plain(query.trim())

  const featured = useMemo(() => {
    const cat = p.categories.find((c) => c.featured)
    return cat ? [...cat.products].sort((a, b) => Number(!!b.images[0]) - Number(!!a.images[0])).slice(0, 8) : []
  }, [p.categories])

  const sections = useMemo(() => {
    const base = active === 'all' ? p.categories : p.categories.filter((c) => c.id === active)
    if (!q) return base.map((c) => ({ id: c.id, name: c.name, items: c.products }))
    const hits = base.flatMap((c) => c.products).filter((x) => plain(`${x.name} ${x.description ?? ''}`).includes(q))
    return hits.length ? [{ id: 'busca', name: 'Resultados', items: hits }] : []
  }, [p.categories, active, q])

  const total = sections.reduce((n, s) => n + s.items.length, 0)
  const showFeatured = featured.length > 0 && active === 'all' && !q
  const navCount = 1 + (p.hasHome ? 1 : 0) + (p.canComanda ? 1 : 0) + (p.bell.available ? 1 : 0)

  return (
    <div className={cn('absolute inset-0 flex flex-col bg-[#0B0A09] text-[#F5F1EC]')} data-testid="cardapio">
      <div className={cn('flex-1 overflow-y-auto overscroll-contain', NIGHT.noBar)} style={{ touchAction: 'pan-y', paddingBottom: 'calc(env(safe-area-inset-bottom) + 108px)' }}>
        <div className="pt-[calc(env(safe-area-inset-top)+28px)] px-5 flex items-center gap-3.5">
          <div className="flex-1 min-w-0">
            <h1 className="text-[24px] leading-tight font-bold tracking-tight truncate">{greeting()}{who ? `, ${who}` : ''}</h1>
            <p className={cn('mt-1 text-[14px]', NIGHT.muted)}>O que vai pedir hoje?</p>
          </div>
          {p.tableNumber && (
            <button
              type="button" onClick={p.hasHome ? p.onHome : undefined} aria-label={`Mesa ${p.tableNumber}${p.hasHome ? ', voltar ao início' : ''}`}
              className="flex-shrink-0 flex items-center gap-2 rounded-full bg-[#171513] border border-[#262320] pl-1.5 pr-3 py-1.5 active:scale-95 transition"
            >
              <span className="w-[34px] h-[34px] rounded-full grid place-items-center bg-gradient-to-br from-[var(--menu-accent-2)] to-[color-mix(in_srgb,var(--menu-accent)_80%,#000)] text-[#1A120C]"><UtensilsCrossed className="w-[17px] h-[17px]" strokeWidth={2} /></span>
              <span className="text-[12px] font-bold">Mesa {p.tableNumber}</span>
            </button>
          )}
        </div>

        {/* Busca e categorias ficam à vista enquanto a lista rola */}
        <div className="sticky top-0 z-10 mt-5 pb-3 pt-1 bg-[#0B0A09]/95 backdrop-blur-md">
          <div className="px-5">
            <label className="flex items-center gap-2.5 h-12 rounded-full border border-[#262320] bg-[#171513] px-4 focus-within:border-[color:var(--menu-accent)]/60 transition-colors">
              <Search className="w-[18px] h-[18px] flex-shrink-0 text-[#8F887F]" strokeWidth={2} aria-hidden />
              <input
                type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar cafés, salgados, doces…" aria-label="Buscar no cardápio"
                enterKeyHint="search" autoComplete="off"
                className="flex-1 min-w-0 bg-transparent outline-none text-[16px] text-[#F5F1EC] placeholder:text-[#6F6860] [&::-webkit-search-cancel-button]:hidden"
              />
              {query && <button type="button" onClick={() => setQuery('')} aria-label="Limpar a busca" className="w-6 h-6 rounded-full bg-white/10 grid place-items-center"><X className="w-3.5 h-3.5" strokeWidth={2.4} /></button>}
            </label>
          </div>
          <nav aria-label="Categorias" className={cn('mt-3.5 px-5 flex gap-2 overflow-x-auto', NIGHT.noBar)}>
            {[{ id: 'all', name: 'Tudo' }, ...p.categories.map((c) => ({ id: c.id, name: c.name }))].map((c) => (
              <button
                key={c.id} type="button" onClick={() => setActive(c.id)} aria-pressed={active === c.id}
                className={cn(
                  'flex-none h-10 px-[18px] rounded-full text-[13px] whitespace-nowrap transition-colors',
                  active === c.id ? 'bg-gradient-to-br from-[var(--menu-accent-2)] to-[color-mix(in_srgb,var(--menu-accent)_84%,#000)] text-[#1A120C] font-bold' : 'bg-[#171513] border border-[#262320] text-[#D8D1C9] font-medium',
                )}
              >{c.name}</button>
            ))}
          </nav>
        </div>

        {p.notice && (
          <div role="status" className="mx-5 mt-1 flex items-start gap-2.5 rounded-2xl border border-[#2A2724] bg-[#1A1816] px-3.5 py-3">
            <Info className="w-[18px] h-[18px] flex-shrink-0 mt-px text-[color:var(--menu-accent)]" strokeWidth={2} aria-hidden />
            <span className={cn('text-[13px] leading-snug', 'text-[#D8D1C9]')}>{p.notice}</span>
          </div>
        )}

        {showFeatured && (
          <section aria-label="Destaques" className="pt-6">
            <h2 className="px-5 pb-3.5 text-[18px] font-semibold">Destaques da casa</h2>
            <div className={cn('flex gap-3.5 overflow-x-auto px-5 snap-x snap-mandatory scroll-px-5', NIGHT.noBar)}>
              {featured.map((f) => <FeaturedCard key={f.id} product={f} onOpen={() => p.onOpenProduct(f)} />)}
              <span aria-hidden className="flex-none w-1" />
            </div>
          </section>
        )}

        <section className="px-5 pt-7">
          <div className="flex items-baseline justify-between pb-3.5">
            <h2 className="text-[18px] font-semibold">{q ? 'Resultados' : active === 'all' ? 'Cardápio completo' : p.categories.find((c) => c.id === active)?.name}</h2>
            <span className="text-[12px] text-[#8F887F]">{total} {total === 1 ? 'item' : 'itens'}</span>
          </div>
          {sections.map((s) => (
            <div key={s.id} className="mb-6">
              {active === 'all' && !q && <h3 className="pb-2.5 text-[12px] font-bold uppercase tracking-[0.14em] text-[#8F887F]">{s.name}</h3>}
              <ul className="flex flex-col gap-2.5">
                {s.items.map((it) => <Row key={it.id} product={it} onOpen={() => p.onOpenProduct(it)} />)}
              </ul>
            </div>
          ))}
          {total === 0 && <p className={cn('py-14 text-center text-[14px]', NIGHT.muted)}>{q ? `Nada encontrado para “${query.trim()}”.` : 'Nenhum produto disponível no momento.'}</p>}
        </section>
      </div>

      <nav aria-label="Navegação" className="absolute inset-x-0 bottom-0 px-[18px] pt-7 pb-[calc(env(safe-area-inset-bottom)+18px)] bg-gradient-to-b from-[#0B0A09]/0 to-[#0B0A09] pointer-events-none">
        <div className="pointer-events-auto rounded-3xl border border-[#262320] bg-[#151311]/95 backdrop-blur-md px-1.5 py-2.5 grid" style={{ gridTemplateColumns: `repeat(${navCount}, minmax(0, 1fr))` }}>
          {p.hasHome && <NavItem label="Início" icon={<HomeIcon className="w-[22px] h-[22px]" strokeWidth={1.8} />} onClick={p.onHome} />}
          <NavItem label="Cardápio" active icon={<UtensilsCrossed className="w-[22px] h-[22px]" strokeWidth={1.8} />} />
          {p.canComanda && <NavItem label="Comanda" badge={p.draftCount} icon={<ShoppingBag className="w-[22px] h-[22px]" strokeWidth={1.8} />} onClick={p.onOpenComanda} />}
          {p.bell.available && (
            <NavItem
              label={p.bell.open ? 'Chamado' : 'Garçom'} onClick={p.onBell} disabled={p.bell.busy || p.bell.open}
              icon={p.bell.open ? <Check className="w-[22px] h-[22px] text-[#7BC47F]" strokeWidth={2} /> : <BellRing className="w-[22px] h-[22px]" strokeWidth={1.8} />}
            />
          )}
        </div>
      </nav>
    </div>
  )
}
