import { AnimatePresence, motion } from 'framer-motion'
import { mediaAt } from '../../lib/media'
import { BellRing, Check, ChevronRight, Coffee, Copy, Star, UtensilsCrossed, Wifi, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Menu, MenuBanner } from '../types'
import { copyText } from './clipboard'
import type { TableState } from './types'
import { cn } from './ui/cn'
import { firstName, greeting } from './ui/greeting'
import { NIGHT } from './ui/night'

type Company = Menu['company']

/** Atalho compacto (Chamar garçom, Wi‑Fi, Avaliar no Google): ícone na cor da casa e um rótulo curto. */
function Shortcut({ icon, label, onClick, href, disabled, done, testId }: { icon: ReactNode; label: string; onClick?: () => void; href?: string; disabled?: boolean; done?: boolean; testId: string }) {
  const cls = cn(
    'flex min-h-[86px] flex-col items-center justify-center gap-2 rounded-[18px] border border-c-line bg-c-card px-2 py-3 text-center transition',
    disabled ? 'opacity-80' : 'active:scale-[0.97]',
  )
  const body = (
    <>
      <span className={cn('grid size-10 place-items-center rounded-full', done ? 'bg-c-ok/15 text-c-ok' : 'bg-[var(--menu-accent)]/14 text-c-accent-ink')}>{icon}</span>
      <span className="text-[12.5px] font-semibold leading-tight text-c-text">{label}</span>
    </>
  )
  if (href) return <a href={href} target="_blank" rel="noopener noreferrer" data-testid={testId} className={cls}>{body}</a>
  return <button type="button" onClick={onClick} disabled={disabled} data-testid={testId} className={cls}>{body}</button>
}

/** Cartãozinho que sobe de baixo com o nome da rede e a senha. */
function WifiSheet({ wifi, onClose }: { wifi: TableState['wifi'] | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const copy = () => {
    if (!wifi) return
    void copyText(wifi.password ?? wifi.name).then((ok) => {
      if (!ok) return
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    })
  }
  return (
    <motion.div className="fixed inset-0 z-50 flex items-end justify-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-black/55" />
      <motion.div
        role="dialog" aria-modal="true" aria-label="Wi-Fi da casa"
        className={cn('relative w-full max-w-[480px] rounded-t-[30px] px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+22px)] border-t', NIGHT.card, 'text-c-text')}
        initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 30, stiffness: 320 }}
      >
        <div aria-hidden className="mx-auto h-1 w-10 rounded-full bg-c-line2" />
        <div className="mt-3 flex items-center justify-between">
          <h2 className="text-[20px] font-bold tracking-tight">Wi-Fi</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className={NIGHT.round}><X className="w-4 h-4" strokeWidth={2} /></button>
        </div>
        {wifi ? (
          <>
            <div className="mt-4 rounded-[22px] bg-[var(--menu-accent)] p-5 text-c-on-accent">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] opacity-75"><Wifi className="w-4 h-4" strokeWidth={2} aria-hidden /> Rede</div>
              <p className="mt-1 text-[22px] font-bold leading-tight break-words">{wifi.name}</p>
              {wifi.password ? (
                <>
                  <div className="mt-4 text-[11px] font-semibold uppercase tracking-[0.16em] opacity-75">Senha</div>
                  <p className="mt-1 font-mono text-[22px] font-semibold tracking-wide break-all select-all">{wifi.password}</p>
                </>
              ) : <p className="mt-3 text-[14px] opacity-85">Rede aberta, sem senha.</p>}
            </div>
            <button type="button" onClick={copy} className={cn(NIGHT.cta, 'mt-4 w-full')}>
              {copied ? <Check className="w-[18px] h-[18px]" strokeWidth={2.2} /> : <Copy className="w-[18px] h-[18px]" strokeWidth={1.9} />}
              {copied ? 'Copiado' : wifi.password ? 'Copiar senha' : 'Copiar nome da rede'}
            </button>
            {wifi.password && <p className={cn('mt-3 text-center text-[12.5px]', NIGHT.muted)}>Copie a senha, abra os ajustes de Wi-Fi do celular e escolha a rede acima.</p>}
          </>
        ) : (
          <div className="mt-4 rounded-[22px] bg-c-chip p-5 text-c-text2 text-[14px] leading-snug">O nome e a senha do Wi-Fi aparecem depois do seu primeiro pedido.</div>
        )}
      </motion.div>
    </motion.div>
  )
}

/** Logo da casa (ou a inicial dela, na cor da marca, quando não há logo). */
export function BrandMark({ company, size = 44, className }: { company: Company; size?: number; className?: string }) {
  const style = { width: size, height: size }
  return company.logoUrl
    ? <img src={mediaAt(company.logoUrl, 320)} alt={`Logo de ${company.name}`} style={style} className={cn('shrink-0 rounded-[14px] object-cover bg-c-card2', className)} />
    : <span aria-hidden style={style} className={cn('grid shrink-0 place-items-center rounded-[14px] bg-[var(--menu-accent)] text-c-on-accent', className)}><Coffee style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={1.9} /></span>
}

/**
 * Banner do Início, de ponta a ponta e sem borda. A foto da loja (Ajustes → Marca) é sempre a primeira; os banners do Início
 * da Vitrine entram depois e viram um carrossel que passa sozinho a cada 5 s. Só foto: sem título e sem botão.
 * Por cima, fixos, o logo e o nome da casa. Tocar num banner que tem destino (produto, categoria…) leva até ele.
 */
function HomeHero({ company, banners, paused, onBannerAction }: { company: Company; banners: MenuBanner[]; paused?: boolean; onBannerAction: (b: MenuBanner) => void }) {
  const slides: { key: string; url: string | null; banner: MenuBanner | null }[] = [
    { key: 'loja', url: company.bannerUrl, banner: null },
    ...banners.filter((b) => b.imageUrl).map((b) => ({ key: b.id, url: b.imageUrl, banner: b })),
  ]
  const [index, setIndex] = useState(0)
  const track = useRef<HTMLDivElement>(null)
  const touching = useRef(false)
  const count = slides.length
  const go = useCallback((i: number) => {
    const el = track.current
    if (!el) return
    el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' })
  }, [])
  useEffect(() => {
    if (count < 2 || paused) return
    let reduce = false
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { /* segue */ }
    if (reduce) return
    const id = setInterval(() => { if (!touching.current) go((index + 1) % count) }, 5000)
    return () => clearInterval(id)
  }, [count, paused, index, go])
  const onScroll = () => {
    const el = track.current
    if (!el || !el.clientWidth) return
    setIndex(Math.round(el.scrollLeft / el.clientWidth))
  }
  return (
    <section aria-label={`Banner de ${company.name}`} aria-roledescription={count > 1 ? 'carrossel' : undefined} data-slot="home" data-testid="home-hero" className="relative aspect-[3/2] max-h-[340px] w-full overflow-hidden bg-c-card2">
      <div
        ref={track} onScroll={onScroll}
        onTouchStart={() => { touching.current = true }} onTouchEnd={() => { setTimeout(() => { touching.current = false }, 2500) }}
        className={cn('flex h-full w-full snap-x snap-mandatory overflow-x-auto', NIGHT.noBar)}
      >
        {slides.map((sl) => {
          const img = sl.url
            ? <img src={mediaAt(sl.url, 1080)} alt="" draggable={false} className="h-full w-full object-cover" />
            : <span aria-hidden className="block h-full w-full bg-[var(--menu-accent)]" />
          const clickable = !!sl.banner && sl.banner.action !== 'NONE'
          return clickable
            ? <button key={sl.key} type="button" onClick={() => onBannerAction(sl.banner!)} aria-label={sl.banner!.title || 'Abrir'} className="h-full w-full shrink-0 snap-center">{img}</button>
            : <div key={sl.key} className="h-full w-full shrink-0 snap-center">{img}</div>
        })}
      </div>
      <span aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,0)_40%,rgba(0,0,0,0.72)_100%)]" />
      <div className="pointer-events-none absolute inset-x-5 bottom-4 flex items-end justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <BrandMark company={company} size={64} className="rounded-[18px] border-2 border-white/90" />
          <span className="min-w-0 line-clamp-2 text-[22px] font-bold leading-tight tracking-tight text-white">{company.name}</span>
        </div>
        {count > 1 && (
          <div className="flex shrink-0 gap-1.5 pb-2" aria-label={`Foto ${index + 1} de ${count}`}>
            {slides.map((sl, i) => <span key={sl.key} className={cn('h-1.5 rounded-full transition-all', i === index ? 'w-[18px] bg-white' : 'w-1.5 bg-white/50')} />)}
          </div>
        )}
      </div>
    </section>
  )
}

/**
 * Início: só apresentação, sem produtos. Logo e saudação, o banner da casa (configurável no painel), o cartão "Ver cardápio"
 * e três atalhos (garçom, Wi‑Fi, Google). Os atalhos só aparecem quando existem para esta casa/mesa.
 */
export function Home({ company, tableNumber, customerName, state, hasTable, banners, paused, onBannerAction, onOpenMenu, onBell, bellBusy, onOpenReview }: {
  company: Company
  tableNumber: string | null
  /** Nome que este celular já usou (vazio na primeira visita). */
  customerName: string
  state: TableState | null
  hasTable: boolean
  banners: MenuBanner[]
  paused?: boolean
  onBannerAction: (b: MenuBanner) => void
  onOpenMenu: () => void
  onBell: () => void
  bellBusy: boolean
  onOpenReview: () => void
}) {
  const [wifiOpen, setWifiOpen] = useState(false)
  const features = company.features
  const bell = hasTable && features.includes('waiter_bell') ? state?.bell ?? null : null
  const wantsWifi = hasTable && features.includes('wifi')
  const google = company.googleReviewUrl
  const canReview = !!state?.review?.canReview
  const who = firstName(customerName)
  const shortcuts = (bell ? 1 : 0) + (wantsWifi ? 1 : 0) + (google ? 1 : 0)

  return (
    <div className={cn('absolute inset-0 overflow-y-auto overscroll-contain bg-c-bg text-c-text', NIGHT.noBar)} data-testid="home" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 88px)' }}>
      <HomeHero company={company} banners={banners} paused={paused} onBannerAction={onBannerAction} />

      <header className="flex items-center justify-between gap-3 px-5 pt-5">
        <h1 className="min-w-0 truncate text-[21px] font-bold tracking-tight">{greeting()}{who ? `, ${who}` : ''}</h1>
        {tableNumber && <span className="shrink-0 rounded-full border border-c-line bg-c-card px-3.5 py-2 text-[13.5px] font-semibold">Mesa {tableNumber}</span>}
      </header>

      <div className="mt-4 flex flex-col gap-4 px-5">
        <button
          type="button" onClick={onOpenMenu} data-testid="home-open-menu"
          className="flex w-full items-center gap-3.5 rounded-[20px] bg-[var(--menu-accent)] p-4 text-left text-c-on-accent active:scale-[0.985] transition-transform"
        >
          <span className="grid size-[46px] shrink-0 place-items-center rounded-[14px] bg-c-on-accent/12"><UtensilsCrossed className="size-6" strokeWidth={2} aria-hidden /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[17px] font-bold">Ver cardápio</span>
            <span className="block text-[13px] opacity-80">{hasTable ? 'Escolha e peça pela comanda da mesa' : 'Veja os produtos da casa'}</span>
          </span>
          <ChevronRight className="size-[22px] shrink-0" strokeWidth={2.2} aria-hidden />
        </button>

        {shortcuts > 0 && (
          <div className={cn('grid gap-3', shortcuts === 1 ? 'grid-cols-1' : shortcuts === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
            {bell && (
              <Shortcut
                testId="shortcut-bell" done={bell.open} onClick={onBell} disabled={bellBusy || bell.open}
                icon={bell.open ? <Check className="size-5" strokeWidth={2} aria-hidden /> : <BellRing className="size-5" strokeWidth={1.9} aria-hidden />}
                label={bell.open ? 'Garçom chamado' : 'Chamar garçom'}
              />
            )}
            {wantsWifi && <Shortcut testId="shortcut-wifi" icon={<Wifi className="size-5" strokeWidth={1.9} aria-hidden />} label="Wi‑Fi" onClick={() => setWifiOpen(true)} />}
            {google && <Shortcut testId="shortcut-google" icon={<Star className="size-5" strokeWidth={1.9} aria-hidden />} label="Avaliar no Google" href={google} />}
          </div>
        )}

        {canReview && (
          <button type="button" onClick={onOpenReview} className="flex w-full items-center gap-3 rounded-[18px] border border-c-line bg-c-card px-4 py-3.5 text-left active:scale-[0.985] transition-transform">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--menu-accent)]/14 text-c-accent-ink"><Star className="size-5" strokeWidth={1.8} aria-hidden /></span>
            <span className="min-w-0 flex-1"><span className="block text-[14.5px] font-semibold leading-tight">Avaliar a visita</span><span className={cn('block text-[12.5px]', NIGHT.muted)}>Conte como foi a sua experiência.</span></span>
            <ChevronRight className="size-5 shrink-0 text-c-ph" strokeWidth={2} aria-hidden />
          </button>
        )}
      </div>

      <p className={cn('px-5 pt-7 text-[12px]', NIGHT.faint)}>
        {hasTable && tableNumber ? `Pedidos vão para a comanda da Mesa ${tableNumber}` : 'Para pedir, leia o QR code da sua mesa.'}
      </p>

      <AnimatePresence>
        {wifiOpen && <WifiSheet wifi={state?.wifi ?? null} onClose={() => setWifiOpen(false)} />}
      </AnimatePresence>
    </div>
  )
}
