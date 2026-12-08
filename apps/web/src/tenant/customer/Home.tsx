import { AnimatePresence, motion } from 'framer-motion'
import { BellRing, Check, ChevronRight, Coffee, Copy, ExternalLink, Gift, Star, UtensilsCrossed, Wifi, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { Menu } from '../types'
import { copyText } from './clipboard'
import { JoinSheet, StampCard } from './Loyalty'
import type { TableState } from './types'
import { cn } from './ui/cn'
import { firstName, greeting } from './ui/greeting'
import { NIGHT } from './ui/night'

type Company = Menu['company']

/** Atalho quadrado (Chamar garçom, Wi-Fi): ícone âmbar, título e uma linha de apoio. */
function Tile({ icon, title, hint, onClick, disabled, done }: { icon: ReactNode; title: string; hint: string; onClick: () => void; disabled?: boolean; done?: boolean }) {
  return (
    <button
      type="button" onClick={onClick} disabled={disabled}
      className={cn('text-left rounded-[20px] p-4 flex flex-col gap-2.5 min-h-[112px] transition', NIGHT.card, disabled ? 'opacity-80' : 'active:scale-[0.98]')}
    >
      <span className={cn('w-10 h-10 rounded-xl grid place-items-center', done ? 'bg-[#7BC47F]/15 text-[#7BC47F]' : 'bg-[#2A2420] text-[color:var(--menu-accent)]')}>{icon}</span>
      <span className="text-[15px] font-semibold leading-tight">{title}</span>
      <span className={cn('text-[12px] leading-snug', NIGHT.muted)}>{hint}</span>
    </button>
  )
}

/** Linha larga (cartão de carimbos, avaliar...). */
function Line({ icon, title, hint, onClick, href, disabled }: { icon: ReactNode; title: string; hint?: string; onClick?: () => void; href?: string; disabled?: boolean }) {
  const body = (
    <>
      <span className="w-10 h-10 rounded-xl grid place-items-center flex-shrink-0 bg-[#2A2420] text-[color:var(--menu-accent)]">{icon}</span>
      <span className="flex-1 min-w-0 text-left">
        <span className="block text-[15px] font-semibold leading-tight">{title}</span>
        {hint && <span className={cn('block mt-0.5 text-[12.5px] leading-snug break-words', NIGHT.muted)}>{hint}</span>}
      </span>
      {!disabled && <ChevronRight className="w-5 h-5 flex-shrink-0 text-[#6F6860]" strokeWidth={2} aria-hidden />}
    </>
  )
  const cls = cn('w-full rounded-[20px] px-4 py-3.5 flex items-center gap-3.5', NIGHT.card, disabled ? 'opacity-70' : 'active:scale-[0.985] transition')
  if (href) return <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>{body}</a>
  return <button type="button" onClick={onClick} disabled={disabled} className={cls}>{body}</button>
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
      <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-black/60" />
      <motion.div
        role="dialog" aria-modal="true" aria-label="Wi-Fi da casa"
        className={cn('relative w-full max-w-[480px] rounded-t-[30px] px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+22px)] border-t', NIGHT.card, 'text-[#F5F1EC]')}
        initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 30, stiffness: 320 }}
      >
        <div aria-hidden className="mx-auto h-1 w-10 rounded-full bg-white/20" />
        <div className="mt-3 flex items-center justify-between">
          <h2 className="text-[20px] font-bold tracking-tight">Wi-Fi</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className={NIGHT.round}><X className="w-4 h-4" strokeWidth={2} /></button>
        </div>
        {wifi ? (
          <>
            <div className="mt-4 rounded-[22px] p-5 text-white bg-gradient-to-br from-violet-500 via-violet-600 to-indigo-700 shadow-[0_18px_36px_-18px_rgba(109,40,217,0.9)]">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/75"><Wifi className="w-4 h-4" strokeWidth={2} aria-hidden /> Rede</div>
              <p className="mt-1 text-[22px] font-bold leading-tight break-words">{wifi.name}</p>
              {wifi.password ? (
                <>
                  <div className="mt-4 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/75">Senha</div>
                  <p className="mt-1 font-mono text-[22px] font-semibold tracking-wide break-all select-all">{wifi.password}</p>
                </>
              ) : <p className="mt-3 text-[14px] text-white/85">Rede aberta, sem senha.</p>}
            </div>
            <button type="button" onClick={copy} className={cn(NIGHT.cta, 'mt-4 w-full')}>
              {copied ? <Check className="w-[18px] h-[18px]" strokeWidth={2.2} /> : <Copy className="w-[18px] h-[18px]" strokeWidth={1.9} />}
              {copied ? 'Copiado' : wifi.password ? 'Copiar senha' : 'Copiar nome da rede'}
            </button>
            {wifi.password && <p className={cn('mt-3 text-center text-[12.5px]', NIGHT.muted)}>Copie a senha, abra os ajustes de Wi-Fi do celular e escolha a rede acima.</p>}
          </>
        ) : (
          <div className="mt-4 rounded-[22px] p-5 bg-violet-500/15 text-violet-100 text-[14px] leading-snug">O nome e a senha do Wi-Fi aparecem depois do seu primeiro pedido.</div>
        )}
      </motion.div>
    </motion.div>
  )
}

/**
 * Início (a primeira tela quando a casa liga algum recurso para o cliente): foto da loja, saudação, cartão de carimbos,
 * o botão grande do cardápio e os atalhos (chamar o garçom, Wi-Fi). É o que o QR ou a tag NFC da mesa abre.
 */
export function Home({ company, tableNumber, customerName, state, hasTable, onOpenMenu, onBell, bellBusy, onOpenReview, onLoyaltyJoin, onLoyaltyUse, onLoyaltyForget }: {
  company: Company
  tableNumber: string | null
  /** Nome que este celular já usou (vazio na primeira visita). */
  customerName: string
  state: TableState | null
  hasTable: boolean
  onOpenMenu: () => void
  onBell: () => void
  bellBusy: boolean
  /** Sem uso aqui: o cartão de Wi-Fi copia sozinho e mostra "Copiado" no próprio botão. */
  onCopy?: (text: string, what: string) => void
  onOpenReview: () => void
  onLoyaltyJoin: (b: { name: string; phone: string; consent: true }) => Promise<void>
  onLoyaltyUse: () => Promise<void>
  onLoyaltyForget: () => Promise<void>
}) {
  const [wifiOpen, setWifiOpen] = useState(false)
  const [joinOpen, setJoinOpen] = useState(false)
  const features = company.features
  const bell = hasTable && features.includes('waiter_bell') ? state?.bell ?? null : null
  const wantsWifi = hasTable && features.includes('wifi')
  const google = company.googleReviewUrl
  const canReview = !!state?.review?.canReview
  const loyalty = hasTable ? state?.loyalty ?? null : null
  const card = loyalty?.card ?? null
  const who = firstName(customerName)

  return (
    <div className={cn('h-dvh overflow-y-auto', NIGHT.page, NIGHT.noBar)}>
      <div className="mx-auto max-w-[480px] min-h-full flex flex-col">
        {/* Foto da loja (ou a cor da casa) que se funde com o fundo */}
        <div className="relative h-[230px] flex-shrink-0 overflow-hidden">
          {company.bannerUrl
            ? <img src={company.bannerUrl} alt="" className="absolute inset-0 w-full h-full object-cover" />
            : <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-[color-mix(in_srgb,var(--menu-accent)_50%,#000)] via-[color-mix(in_srgb,var(--menu-accent)_22%,#000)] to-[#1A110B]" />}
          <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-[#0F0E0D]/10 via-[#0F0E0D]/20 to-[#0F0E0D]" />
          <div className="absolute top-[calc(env(safe-area-inset-top)+16px)] left-5 flex items-center gap-1.5 rounded-full bg-[#0F0E0D]/65 backdrop-blur-sm px-3 py-1.5 text-[12px] font-semibold">
            <span className="w-2 h-2 rounded-full bg-[#7BC47F]" aria-hidden /> Aberto agora
          </div>
        </div>

        <div className="relative -mt-[54px] px-5 flex items-end gap-3.5">
          {company.logoUrl
            ? <img src={company.logoUrl} alt={`Logo de ${company.name}`} className="w-[68px] h-[68px] rounded-[22px] object-cover border-[3px] border-[#0F0E0D] bg-[var(--menu-accent)] flex-shrink-0" />
            : <span aria-hidden className="w-[68px] h-[68px] rounded-[22px] grid place-items-center bg-[var(--menu-accent)] text-[#1A120C] border-[3px] border-[#0F0E0D] flex-shrink-0"><Coffee className="w-8 h-8" strokeWidth={1.9} /></span>}
          <div className="min-w-0 pb-1">
            <h1 className="text-[24px] leading-tight font-bold tracking-tight break-words">{company.name}</h1>
            {tableNumber && <span className={cn('text-[13px]', NIGHT.muted)}>Mesa {tableNumber}</span>}
          </div>
        </div>

        <div className="px-5 pt-5 flex flex-col gap-4">
          <div>
            <p className="text-[20px] font-bold tracking-tight">{greeting()}{who ? `, ${who}` : ''}</p>
            <p className={cn('text-[14px]', NIGHT.muted)}>O que vai ser hoje?</p>
          </div>

          {loyalty && card && <StampCard loyalty={{ ...loyalty, card }} onUse={onLoyaltyUse} onForget={onLoyaltyForget} />}

          <button
            type="button" onClick={onOpenMenu}
            className="w-full flex items-center gap-3.5 rounded-[22px] bg-[var(--menu-accent)] text-[#1A120C] p-[18px] text-left active:scale-[0.985] transition cta-nudge"
          >
            <span className="w-[46px] h-[46px] rounded-[14px] bg-[#1A120C]/12 grid place-items-center flex-shrink-0"><UtensilsCrossed className="w-6 h-6" strokeWidth={2} /></span>
            <span className="flex-1 min-w-0">
              <span className="block text-[17px] font-bold">Ver cardápio</span>
              <span className="block text-[13px] opacity-75">{hasTable ? 'Escolha e peça pela comanda da mesa' : 'Veja os produtos da casa'}</span>
            </span>
            <ChevronRight className="w-[22px] h-[22px] flex-shrink-0" strokeWidth={2.2} aria-hidden />
          </button>

          {(bell || wantsWifi) && (
            <div className={cn('grid gap-3', bell && wantsWifi ? 'grid-cols-2' : 'grid-cols-1')}>
              {bell && (
                <Tile
                  icon={bell.open ? <Check className="w-[22px] h-[22px]" strokeWidth={2} /> : <BellRing className="w-[22px] h-[22px]" strokeWidth={1.9} />}
                  title={bell.open ? 'Garçom chamado' : 'Chamar garçom'}
                  hint={bell.open ? 'A equipe já foi avisada' : 'Avisamos a equipe'}
                  done={bell.open} onClick={onBell} disabled={bellBusy || bell.open}
                />
              )}
              {wantsWifi && <Tile icon={<Wifi className="w-[22px] h-[22px]" strokeWidth={1.9} />} title="Wi‑Fi" hint="Rede e senha" onClick={() => setWifiOpen(true)} />}
            </div>
          )}

          {loyalty && !card && loyalty.canJoin && (
            <Line icon={<Gift className="w-5 h-5" strokeWidth={1.8} />} title="Criar meu cartão de carimbos" hint={`A cada ${loyalty.stampsNeeded} comandas pagas: ${loyalty.rewardLabel}.`} onClick={() => setJoinOpen(true)} />
          )}
          {loyalty && !card && !loyalty.canJoin && loyalty.tab?.linked && (
            <Line disabled icon={<Gift className="w-5 h-5" strokeWidth={1.8} />} title="Seu cartão de carimbos" hint="Esta comanda está ligada a um cartão, mas este celular não o mostra. Para ver os carimbos aqui, peça ao atendente para liberar." />
          )}
          {loyalty && !card && !loyalty.canJoin && !loyalty.tab && (
            <Line disabled icon={<Gift className="w-5 h-5" strokeWidth={1.8} />} title="Cartão de carimbos" hint={`Faça seu primeiro pedido para criar o cartão e ganhar ${loyalty.rewardLabel}.`} />
          )}

          {canReview && <Line icon={<Star className="w-5 h-5" strokeWidth={1.8} />} title="Avaliar a visita" hint="Conte como foi a sua experiência." onClick={onOpenReview} />}
          {google && <Line icon={<ExternalLink className="w-5 h-5" strokeWidth={1.8} />} title="Avaliar no Google" hint="Sua opinião ajuda outras pessoas a nos encontrar." href={google} />}
        </div>

        <p className={cn('mt-auto px-5 pt-6 pb-[calc(env(safe-area-inset-bottom)+22px)] text-[12px]', NIGHT.faint)}>
          {hasTable && tableNumber ? `Pedidos vão para a comanda da Mesa ${tableNumber}` : 'Para pedir, leia o QR code da sua mesa.'}
        </p>
      </div>

      <AnimatePresence>
        {wifiOpen && <WifiSheet wifi={state?.wifi ?? null} onClose={() => setWifiOpen(false)} />}
      </AnimatePresence>
      {joinOpen && loyalty && <JoinSheet loyalty={loyalty} businessName={company.name} initialName={state?.me?.name ?? ''} onJoin={onLoyaltyJoin} onClose={() => setJoinOpen(false)} />}
    </div>
  )
}
