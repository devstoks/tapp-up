import { Clock, Users } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { brl } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { Empty, ErrorBox, Spinner, cx } from '../panel/ui'
import { rangeLabel, type Menu, type MenuCategory, type MenuProduct, type TenantInfo } from './types'

/**
 * O cardápio como um feed: uma faixa de "stories" com as categorias no topo e, abaixo, cada produto como um post
 * (foto quadrada que desliza de lado, nome, preço, descrição). É a linguagem que o cliente já usa todo dia no celular.
 * Hoje é só vitrine; pedido e comanda entram no Dia 3.
 */

/** Foto quadrada que desliza de lado (várias fotos) e mostra bolinhas de posição. */
function Photos({ product }: { product: MenuProduct }) {
  const ref = useRef<HTMLDivElement>(null)
  const [i, setI] = useState(0)
  if (product.images.length === 0) {
    return (
      <div className="grid aspect-square place-items-center bg-brand-soft" aria-hidden>
        <span className="font-display text-6xl font-semibold text-brand/40">{product.name.slice(0, 1).toUpperCase()}</span>
      </div>
    )
  }
  return (
    <div className="relative">
      <div
        ref={ref}
        className="no-scrollbar flex aspect-square snap-x snap-mandatory overflow-x-auto bg-soft"
        onScroll={(e) => setI(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
      >
        {product.images.map((src, n) => (
          <img key={src} src={src} alt={n === 0 ? product.name : `${product.name}, foto ${n + 1}`} loading={n === 0 ? 'eager' : 'lazy'} decoding="async" className="aspect-square w-full shrink-0 snap-center object-cover" />
        ))}
      </div>
      {product.images.length > 1 && (
        <div className="absolute inset-x-0 bottom-2.5 flex justify-center gap-1.5" aria-hidden>
          {product.images.map((s, n) => <span key={s} className={cx('size-1.5 rounded-full transition', n === i ? 'bg-white' : 'bg-white/50')} />)}
        </div>
      )}
    </div>
  )
}

function Post({ p }: { p: MenuProduct }) {
  return (
    <article className="overflow-hidden bg-card">
      <Photos product={p} />
      <div className="px-4 pb-5 pt-3.5">
        <div className="flex items-baseline justify-between gap-4">
          <h3 className="font-display text-xl font-semibold leading-snug">{p.name}</h3>
          <p className="shrink-0 font-display text-xl font-semibold text-brand-dark">{brl(p.priceCents)}</p>
        </div>
        {p.description && <p className="mt-1 text-[15px] leading-relaxed text-muted">{p.description}</p>}
        {(p.prep || p.serves) && (
          <ul className="mt-3 flex flex-wrap gap-2 text-xs text-muted">
            {p.prep && <li className="inline-flex items-center gap-1.5 rounded-full bg-soft px-2.5 py-1"><Clock className="size-3.5" aria-hidden /> {rangeLabel(p.prep, 'min')}</li>}
            {p.serves && <li className="inline-flex items-center gap-1.5 rounded-full bg-soft px-2.5 py-1"><Users className="size-3.5" aria-hidden /> {p.serves.max === 1 ? 'Serve 1 pessoa' : `Serve ${rangeLabel(p.serves, 'pessoas')}`}</li>}
          </ul>
        )}
      </div>
    </article>
  )
}

/** O "story": um anel com a foto da categoria (ou a inicial). Tocar leva até a seção. */
function Story({ c, active, onPick }: { c: MenuCategory; active: boolean; onPick: () => void }) {
  const cover = c.products.find((p) => p.images[0])?.images[0]
  return (
    <button onClick={onPick} className="flex w-[4.5rem] shrink-0 flex-col items-center gap-1.5" aria-current={active ? 'true' : undefined}>
      <span className={cx('rounded-full p-[2.5px] transition', active ? 'bg-gradient-to-tr from-brand-dark via-brand to-[#d9a441]' : 'bg-line')}>
        <span className="block rounded-full bg-page p-[2.5px]">
          {cover ? (
            <img src={cover} alt="" className="size-14 rounded-full object-cover" />
          ) : (
            <span className="grid size-14 place-items-center rounded-full bg-brand-soft font-display text-xl font-semibold text-brand-dark">{c.name.slice(0, 1).toUpperCase()}</span>
          )}
        </span>
      </span>
      <span className={cx('w-full truncate text-center text-xs', active ? 'font-semibold text-ink' : 'text-muted')}>{c.name}</span>
    </button>
  )
}

export default function PublicMenu({ tenant }: { tenant: TenantInfo }) {
  const { code } = useParams()
  const menu = useLoad(() => api<Menu>('/tenant/menu'), [])
  const table = useLoad(() => (code ? api<{ table: { number: string } }>(`/tenant/table/${encodeURIComponent(code)}`).catch(() => null) : Promise.resolve(null)), [code])
  const [active, setActive] = useState<string | null>(null)
  const sections = useRef(new Map<string, HTMLElement>())

  // Qual categoria está na tela agora? Acende o anel certo enquanto a pessoa rola.
  useEffect(() => {
    const cats = menu.data?.categories ?? []
    if (!cats.length) return
    setActive((a) => a ?? cats[0]!.id)
    const io = new IntersectionObserver(
      (entries) => {
        const seen = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (seen) setActive((seen.target as HTMLElement).dataset.cat ?? null)
      },
      { rootMargin: '-120px 0px -65% 0px' },
    )
    sections.current.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [menu.data])

  const go = (id: string) => {
    setActive(id)
    sections.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="mx-auto min-h-dvh max-w-[480px] bg-page md:border-x md:border-line">
      <header className="sticky top-0 z-30 border-b border-line bg-page/95 backdrop-blur">
        <div className="flex items-center justify-between gap-3 px-4 pt-3">
          <h1 className="truncate font-display text-2xl font-semibold">{tenant.name}</h1>
          {table.data?.table && <span className="shrink-0 rounded-full bg-brand px-3 py-1 text-sm font-medium text-white">Mesa {table.data.table.number}</span>}
        </div>
        {menu.data && menu.data.categories.length > 0 && (
          <nav aria-label="Categorias" className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-3 pt-3">
            {menu.data.categories.map((c) => <Story key={c.id} c={c} active={active === c.id} onPick={() => go(c.id)} />)}
          </nav>
        )}
      </header>

      {tenant.status === 'ONBOARDING' && <p className="bg-warn-soft px-4 py-2 text-center text-xs font-medium text-warn">Esta casa está em implantação: o cardápio pode mudar.</p>}

      <main className="pb-16">
        {menu.loading && !menu.data ? <Spinner /> : menu.error ? (
          <div className="p-4"><ErrorBox message={menu.error} onRetry={() => void menu.reload()} /></div>
        ) : menu.data!.categories.length === 0 ? (
          <div className="p-4"><Empty>O cardápio ainda está sendo preparado. Peça ajuda a um atendente.</Empty></div>
        ) : (
          menu.data!.categories.map((c) => (
            <section key={c.id} data-cat={c.id} ref={(el) => { if (el) sections.current.set(c.id, el); else sections.current.delete(c.id) }} className="scroll-mt-32">
              <h2 className="px-4 pb-2 pt-6 font-display text-2xl font-semibold">{c.name}</h2>
              <div className="divide-y divide-line border-y border-line">
                {c.products.map((p) => <Post key={p.id} p={p} />)}
              </div>
            </section>
          ))
        )}
      </main>
    </div>
  )
}
