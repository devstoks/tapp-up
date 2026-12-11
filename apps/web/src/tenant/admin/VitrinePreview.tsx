/**
 * Prévia do celular na Vitrine: NÃO é um desenho. É a tela real do cliente (Início e Cardápio, as mesmas peças do app) montada com o que
 * está cadastrado aqui ao lado: banners no ar, vitrines que aparecem, fotos, preços e a cor da loja. Mexeu num banner, ligou uma vitrine,
 * trocou o tema: a prévia muda na hora.
 *
 * Destaque em cor: cada região que o painel controla ganha o contorno da cor da sua seção (tracejado = existe; sólido + fundo colorido =
 * é a que você está mexendo agora). Passar o mouse numa seção da esquerda rola a prévia até a região dela.
 */
import { Moon, Sun, UtensilsCrossed, Home as HomeIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react'
import { cx } from '../../panel/ui'
import type { Menu, MenuBanner, MenuCategory, MenuLayoutItem, MenuProduct, TenantInfo } from '../types'
import { BottomNav } from '../customer/BottomNav'
import { Cardapio } from '../customer/Cardapio'
import { Home } from '../customer/Home'
import { inkOn } from '../customer/ui/ink'
import { useCompanyBrand } from './brandTheme'
import { TONES, toneOf, type FocusKey, type Placement, type VitrineData } from './vitrineShared'

const W = 390
const H = 800
const S = 0.78

export type PreviewScreen = 'home' | 'menu'
export type PreviewMode = 'dark' | 'light'

const noop = () => {}

function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: readonly { id: T; label: string; icon: ReactNode }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex gap-0.5 rounded-full bg-[#e8e8ed] p-0.5">
      {options.map((o) => (
        <button
          key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className={cx('inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-semibold transition', value === o.id ? 'bg-card text-ink shadow-[0_1px_3px_rgba(0,0,0,0.14)]' : 'text-muted hover:text-ink')}
        >{o.icon}{o.label}</button>
      ))}
    </div>
  )
}

const FOCUS_LABEL: Record<string, { n: number; name: string; screen: PreviewScreen | null }> = {
  home: { n: 1, name: 'Banner do Início', screen: 'home' },
  top: { n: 2, name: 'Banner do topo do Cardápio', screen: 'menu' },
  tiles: { n: 3, name: 'Categorias com foto', screen: 'menu' },
  shelves: { n: 4, name: 'Fileira de produtos', screen: 'menu' },
  cats: { n: 4, name: 'Categoria', screen: 'menu' },
  mid: { n: 4, name: 'Banner no meio do Cardápio', screen: 'menu' },
  theme: { n: 5, name: 'Aparência', screen: null },
}

export default function VitrinePreview({ data, tenant, focus, screen, setScreen, mode, setMode, onCreate }: {
  data: VitrineData
  tenant: TenantInfo
  focus: FocusKey | null
  screen: PreviewScreen
  setScreen: (s: PreviewScreen) => void
  mode: PreviewMode
  setMode: (m: PreviewMode) => void
  /** O botão "Criar banner" da legenda (quando a região da prévia está vazia). */
  onCreate: (place: Placement) => void
}) {
  const { colors, logoUrl } = useCompanyBrand()
  const rootRef = useRef<HTMLDivElement>(null)

  // ── Os mesmos dados que o app do cliente recebe (/menu), montados a partir do que o painel já tem ──
  const live = useMemo(() => data.banners.filter((b) => b.live), [data.banners])
  const toMenu = (b: (typeof live)[number]): MenuBanner => ({
    id: b.id, placement: b.placement, title: b.title, text: b.text, ctaLabel: b.action === 'NONE' ? null : b.ctaLabel, imageUrl: b.imageUrl,
    action: b.action, productId: b.productId, categoryId: b.categoryId, url: b.url, aboveCategoryId: b.aboveCategoryId ?? null,
  })
  const homeBanners = useMemo(() => live.filter((b) => b.placement === 'HOME').map(toMenu), [live])
  const topBanners = useMemo(() => live.filter((b) => b.placement === 'MENU').map(toMenu), [live])
  const midBanners = useMemo(() => live.filter((b) => b.placement === 'MENU_MID').map(toMenu), [live])

  const categories = useMemo<MenuCategory[]>(() => {
    const mk = (p: VitrineData['products'][number]): MenuProduct => ({ id: p.id, name: p.name, description: null, priceCents: p.priceCents, prep: null, serves: null, images: p.imageUrl ? [p.imageUrl] : [], options: [] })
    return data.categories
      .map((c) => ({ id: c.id, name: c.name, imageUrl: c.imageUrl ?? null, iconKey: c.iconKey ?? null, iconTone: c.iconTone ?? null, products: data.products.filter((p) => p.active && p.categoryId === c.id).map(mk) }))
      .filter((c) => c.products.length > 0)
  }, [data.categories, data.products])

  const showcases = useMemo(
    () => [...data.showcases].sort((a, b) => a.position - b.position).filter((s) => s.active && s.preview.length > 0).map((s) => ({ id: s.id, kind: s.kind, title: s.title, productIds: s.preview.map((p) => p.id) })),
    [data.showcases],
  )

  const layout = useMemo<MenuLayoutItem[] | undefined>(() => data.layout?.map((k) => ({ kind: k.startsWith('s:') ? 'showcase' as const : 'category' as const, id: k.slice(2) })), [data.layout])

  const company: Menu['company'] = useMemo(() => ({ name: tenant.name, logoUrl, bannerUrl: data.storeBannerUrl, googleReviewUrl: null, features: [] }), [tenant.name, logoUrl, data.storeBannerUrl])

  // ── A cor da loja, nas duas versões (a do tema escuro é a mais clara da cor) ──
  const main = colors?.main ?? tenant.identity?.main ?? '#f08a24'
  const sameBrand = !colors || colors.presetId === tenant.identity?.presetId
  const night = (sameBrand && tenant.identity?.night) || `color-mix(in srgb, ${main} 68%, white)`
  const night2 = (sameBrand && tenant.identity?.night2) || `color-mix(in srgb, ${main} 52%, white)`
  const brandVars = {
    '--menu-main': main, '--menu-deep': colors?.deep ?? tenant.identity?.deep ?? '#b05409', '--menu-soft': colors?.soft ?? tenant.identity?.soft ?? '#fdebd6',
    '--menu-on-main': inkOn(main), '--menu-accent-dark': night, '--menu-accent-dark-2': night2,
  } as CSSProperties

  // ── Contornos coloridos nas regiões que o painel controla ──
  const showcaseIds = useMemo(() => data.showcases.map((s) => s.id), [data.showcases])
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const touched: HTMLElement[] = []
    const mark = (el: HTMLElement, key: 'home' | 'top' | 'shelves' | 'mid' | 'cats', strong: boolean) => {
      const c = TONES[key].main
      el.style.outline = strong ? `3px solid ${c}` : `2px dashed ${c}b3`
      el.style.outlineOffset = '-4px'
      el.style.borderRadius = '22px'
      el.style.backgroundColor = strong ? `${c}2e` : `${c}12`
      touched.push(el)
    }
    if (screen === 'home') {
      root.querySelectorAll<HTMLElement>('[data-slot=home]').forEach((el) => mark(el, 'home', focus === 'home'))
    } else {
      root.querySelectorAll<HTMLElement>('[data-slot=menu-top]').forEach((el) => mark(el, 'top', focus === 'top'))
      root.querySelectorAll<HTMLElement>('[data-slot=menu-mid]').forEach((el) => mark(el, 'mid', focus === 'mid'))
      root.querySelectorAll<HTMLElement>('[data-shelf]').forEach((el) => {
        const id = el.dataset.shelf ?? ''
        if (showcaseIds.includes(id)) mark(el, 'shelves', focus === 'shelves' || focus === `shelf:${id}`)
      })
      root.querySelectorAll<HTMLElement>('[data-slot=menu-tiles]').forEach((el) => mark(el, 'cats', focus === 'tiles'))
      if (focus?.startsWith('cat:')) root.querySelectorAll<HTMLElement>(`[data-cat="${focus.slice(4)}"]`).forEach((el) => mark(el, 'cats', true))
    }
    return () => { for (const el of touched) { el.style.outline = ''; el.style.outlineOffset = ''; el.style.borderRadius = ''; el.style.backgroundColor = '' } }
  })

  // Rola a prévia até a região que está em foco (só dentro do celular: a página do painel não se mexe).
  useEffect(() => {
    const root = rootRef.current
    if (!root || !focus || focus === 'theme') return
    const first = showcases[0]?.id
    const sel = focus === 'home' ? '[data-slot=home]' : focus === 'top' ? '[data-slot=menu-top]' : focus === 'mid' ? '[data-slot=menu-mid]' : focus === 'tiles' ? '[data-slot=menu-tiles]'
      : focus.startsWith('cat:') ? `[data-cat="${focus.slice(4)}"]`
      : focus === 'shelves' ? (first ? `[data-shelf="${first}"]` : '[data-shelf]') : `[data-shelf="${focus.slice(6)}"]`
    const el = root.querySelector<HTMLElement>(sel)
    const sc = el?.closest<HTMLElement>('[data-testid=home], [data-scroller]')
    if (!el || !sc) return
    const top = (el.getBoundingClientRect().top - sc.getBoundingClientRect().top) / S + sc.scrollTop
    sc.scrollTo({ top: Math.max(0, top - 96), behavior: 'smooth' })
  }, [focus, screen]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Legenda: o que está em foco e o que tem nele ──
  const key = focus && focus !== 'theme' ? (focus.startsWith('shelf:') ? 'shelves' : focus.startsWith('cat:') ? 'cats' : focus) : focus
  const info = key ? FOCUS_LABEL[key] : null
  const tone = focus ? toneOf(focus) : null
  const place: Placement | null = focus === 'home' ? 'HOME' : focus === 'top' ? 'MENU' : focus === 'mid' ? 'MENU_MID' : null
  const count = place ? live.filter((b) => b.placement === place).length : null
  const clock = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

  return (
    <div className="mx-auto w-full max-w-[360px]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Seg<PreviewScreen> label="Tela do celular" value={screen} onChange={setScreen} options={[{ id: 'home', label: 'Início', icon: <HomeIcon className="size-3.5" aria-hidden /> }, { id: 'menu', label: 'Cardápio', icon: <UtensilsCrossed className="size-3.5" aria-hidden /> }]} />
        <Seg<PreviewMode> label="Tema da prévia" value={mode} onChange={setMode} options={[{ id: 'dark', label: 'Escuro', icon: <Moon className="size-3.5" aria-hidden /> }, { id: 'light', label: 'Claro', icon: <Sun className="size-3.5" aria-hidden /> }]} />
      </div>

      <div
        className={cx('mx-auto rounded-[2.4rem] bg-[#15130f] p-2 shadow-[0_18px_40px_rgba(30,20,10,0.28)] transition-shadow', focus === 'theme' && 'ring-4')}
        style={{ width: W * S + 16, ...(focus === 'theme' ? ({ '--tw-ring-color': TONES.theme.main } as CSSProperties) : null) }}
        data-testid="vitrine-phone"
      >
        <div className="relative overflow-hidden rounded-[1.9rem] [clip-path:inset(0_round_1.9rem)]" style={{ width: W * S, height: H * S }}>
          <div ref={rootRef} data-testid="vitrine-preview" className={cx(mode === 'light' ? 'cust-scope-light' : 'cust-scope-dark', 'relative origin-top-left font-sans')} style={{ width: W, height: H, transform: `scale(${S})`, ...brandVars }}>
            <div className="flex h-[30px] items-center justify-between px-7 pt-1 text-[12px] font-semibold" aria-hidden>
              <span>{clock}</span>
              <span className="absolute left-1/2 top-[7px] h-[18px] w-[84px] -translate-x-1/2 rounded-full bg-black" />
              <span className="tracking-widest opacity-80">••• ▮</span>
            </div>
            <div className="absolute inset-x-0 bottom-0 top-[30px]">
              {screen === 'home' ? (
                <Home
                  company={company} tableNumber="4" customerName="Ana" state={null} hasTable banners={homeBanners} paused
                  onBannerAction={noop} onOpenMenu={() => setScreen('menu')} onBell={noop} bellBusy={false} onOpenReview={noop}
                />
              ) : (
                <Cardapio
                  company={company} tableNumber="4" customerName="Ana" categories={categories} showcases={showcases}
                  topBanners={topBanners} midBanners={midBanners} layout={layout} canAdd canComanda notice={null} draftCount={0} paused unread={0} onOpenNotifications={noop}
                  onOpenProduct={noop} onAdd={noop} onOpenComanda={noop} onBannerAction={noop}
                />
              )}
              <BottomNav screen={screen} onGo={(s) => { if (s === 'home' || s === 'menu') setScreen(s) }} canComanda draftCount={0} onOpenComanda={noop} />
            </div>
          </div>
        </div>
      </div>

      <div className="mt-3 min-h-[76px] rounded-2xl border-2 px-3.5 py-2.5 text-sm" style={tone ? { borderColor: `${tone.main}66`, background: tone.soft } : { borderColor: 'var(--color-line)' }} aria-live="polite">
        {!info || !tone ? (
          <p className="text-muted">Passe o mouse em uma seção ao lado: a prévia rola até ela e pinta o lugar onde ela aparece.</p>
        ) : focus === 'theme' ? (
          <p><b style={{ color: tone.ink }}>{info.n} · {info.name}</b><br /><span className="text-muted">Alterne Escuro/Claro acima para ver os dois. A escolha da casa é a marcada em “Aparência”.</span></p>
        ) : (
          <>
            <p className="flex items-center gap-2 font-semibold" style={{ color: tone.ink }}>
              <span className="grid size-6 place-items-center rounded-lg text-[13px] font-bold text-white" style={{ background: tone.main }}>{info.n}</span>{info.name}
            </p>
            {place && count === 0 ? (
              <p className="mt-1 text-muted">
                Nenhum banner no ar aqui.{' '}
                {place === 'HOME' ? 'O Início mostra a foto da loja.' : 'Este espaço não aparece para o cliente.'}{' '}
                <button type="button" onClick={() => onCreate(place)} className="font-semibold underline" style={{ color: tone.ink }}>Criar banner</button>
              </p>
            ) : place ? (
              <p className="mt-1 text-muted">{count} {count === 1 ? 'banner no ar' : 'banners no ar'} neste lugar. Só os que estão no ar aparecem para o cliente.</p>
            ) : (
              <p className="mt-1 text-muted">{showcases.length === 0 ? 'Nenhuma vitrine aparece para o cliente agora.' : `${showcases.length} ${showcases.length === 1 ? 'vitrine aparece' : 'vitrines aparecem'} para o cliente, uma abaixo da outra.`}</p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
