import { AnimatePresence, motion } from 'framer-motion'
import { BellRing, Check, ChevronRight, Coffee, Copy, Star, UtensilsCrossed, Wifi, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { Menu, MenuBanner } from '../types'
import { BannerCarousel } from './BannerCarousel'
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
    ? <img src={company.logoUrl} alt={`Logo de ${company.name}`} style={style} className={cn('shrink-0 rounded-[14px] object-cover bg-c-card2', className)} />
    : <span aria-hidden style={style} className={cn('grid shrink-0 place-items-center rounded-[14px] bg-[var(--menu-accent)] text-c-on-accent', className)}><Coffee style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={1.9} /></span>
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
      <header className="flex items-center gap-3 px-5 pt-[calc(env(safe-area-inset-top)+20px)]">
        <BrandMark company={company} />
        <div className="min-w-0 flex-1 leading-tight">
          <p className={cn('text-[13px] truncate', NIGHT.muted)}>{greeting()}{who ? `, ${who}` : ''}</p>
          <h1 className="text-[18px] font-bold tracking-tight truncate">{company.name}</h1>
        </div>
        {tableNumber && <span className="shrink-0 rounded-full border border-c-line bg-c-card px-3 py-1.5 text-[12px] font-bold">Mesa {tableNumber}</span>}
      </header>

      <BannerCarousel
        className="mt-5" size="hero" banners={banners} paused={paused} onAction={onBannerAction} label="Novidades da casa" slot="home"
        fallback={
          <div className="px-5">
            <div className="relative h-[168px] overflow-hidden rounded-[22px]">
              {company.bannerUrl
                ? <img src={company.bannerUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
                : <span aria-hidden className="absolute inset-0 bg-[var(--menu-accent)]" />}
              {company.bannerUrl && <span aria-hidden className="absolute inset-0 bg-[linear-gradient(180deg,rgba(10,9,8,0)_35%,rgba(10,9,8,0.7)_100%)]" />}
              <div className={cn('relative flex h-full flex-col justify-end p-5', company.bannerUrl ? 'text-white' : 'text-c-on-accent')}>
                <span className={cn('text-[12.5px]', company.bannerUrl ? 'text-white/80' : 'opacity-75')}>Seja bem-vindo</span>
                <span className="text-[22px] font-bold leading-tight tracking-tight break-words line-clamp-2">{company.name}</span>
              </div>
            </div>
          </div>
        }
      />

      <div className="mt-5 flex flex-col gap-4 px-5">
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
