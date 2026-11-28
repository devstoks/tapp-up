import { AnimatePresence, motion } from 'framer-motion'
import { BellRing, Check, ChevronRight, Copy, ExternalLink, Gift, Star, UtensilsCrossed, Wifi, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { Menu } from '../types'
import { copyText } from './clipboard'
import { JoinSheet, StampCard } from './Loyalty'
import type { TableState } from './types'
import { cn } from './ui/cn'

type Company = Menu['company']

/** Linha de escolha, no jeito da tela "forma de pagamento": ícone, título, apoio e seta. */
function Row({ icon, title, hint, onClick, href, disabled, tone = 'default' }: {
  icon: ReactNode; title: string; hint?: string; onClick?: () => void; href?: string; disabled?: boolean
  tone?: 'default' | 'primary' | 'ok' | 'wifi'
}) {
  const primary = tone === 'primary'
  const body = (
    <>
      <span className={cn('w-12 h-12 rounded-2xl grid place-items-center flex-shrink-0',
        primary ? 'bg-white/12 text-[#F5F1E8]' : tone === 'ok' ? 'bg-emerald-100 text-emerald-700' : tone === 'wifi' ? 'bg-violet-100 text-violet-700' : 'bg-[#F5F1E8] text-[#1f1a14]')}>{icon}</span>
      <span className="flex-1 min-w-0 text-left">
        <span className="block text-[15.5px] font-semibold leading-tight">{title}</span>
        {hint && <span className={cn('block mt-0.5 text-[12.5px] leading-snug break-words', primary ? 'text-white/65' : 'text-[#1f1a14]/55')}>{hint}</span>}
      </span>
      <ChevronRight className={cn('w-5 h-5 flex-shrink-0', primary ? 'text-white/70' : 'text-[#1f1a14]/35')} strokeWidth={2} aria-hidden />
    </>
  )
  const cls = cn(
    'w-full min-h-[76px] px-4 py-3 rounded-[22px] flex items-center gap-3.5 border transition',
    primary ? 'bg-[#1f1a14] text-[#F5F1E8] border-[#1f1a14] cta-nudge' : 'bg-white text-[#1f1a14] border-[#1f1a14]/12 shadow-[0_1px_0_rgba(31,26,20,0.04)]',
    disabled ? 'opacity-60' : 'active:scale-[0.985]',
  )
  if (href) return <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>{body}</a>
  return <button type="button" onClick={onClick} disabled={disabled} className={cls}>{body}</button>
}

/** Cartãozinho que sobe de baixo com o nome da rede e a senha, em roxo para chamar atenção. */
function WifiSheet({ wifi, onClose }: {
  wifi: TableState['wifi'] | null
  onClose: () => void
}) {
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
      <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-black/45" />
      <motion.div
        role="dialog" aria-modal="true" aria-label="Wi-Fi da casa"
        className="relative w-full max-w-[480px] bg-white rounded-t-[30px] px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+22px)]"
        initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 30, stiffness: 320 }}
      >
        <div aria-hidden className="mx-auto h-1 w-10 rounded-full bg-[#1f1a14]/15" />
        <div className="mt-3 flex items-center justify-between">
          <h2 className="text-[20px] font-bold tracking-tight text-[#1f1a14]">Wi-Fi</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="w-9 h-9 rounded-full bg-[#F5F1E8] grid place-items-center text-[#1f1a14]"><X className="w-4 h-4" strokeWidth={2} /></button>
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
            <button type="button" onClick={copy} className="mt-4 w-full h-14 rounded-full bg-[#1f1a14] text-[#F5F1E8] text-[15px] font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.985] transition">
              {copied ? <Check className="w-[18px] h-[18px]" strokeWidth={2.2} /> : <Copy className="w-[18px] h-[18px]" strokeWidth={1.9} />}
              {copied ? 'Copiado' : wifi.password ? 'Copiar senha' : 'Copiar nome da rede'}
            </button>
            {wifi.password && <p className="mt-3 text-center text-[12.5px] text-[#1f1a14]/55">Copie a senha, abra os ajustes de Wi-Fi do celular e escolha a rede acima.</p>}
          </>
        ) : (
          <div className="mt-4 rounded-[22px] p-5 bg-violet-50 text-violet-900 text-[14px] leading-snug">O nome e a senha do Wi-Fi aparecem depois do seu primeiro pedido.</div>
        )}
      </motion.div>
    </motion.div>
  )
}

/**
 * A primeira tela quando a casa liga algum recurso para o cliente (sino, Wi-Fi, avaliações):
 * banner e logo da loja, o botão do Cardápio e os atalhos. Tocar em "Cardápio" leva ao Feed/Lista.
 */
export function Home({ company, tableNumber, state, hasTable, onOpenMenu, onBell, bellBusy, onOpenReview, onLoyaltyJoin, onLoyaltyUse, onLoyaltyForget }: {
  company: Company
  tableNumber: string | null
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

  return (
    <div className="h-dvh overflow-y-auto bg-white text-[#1f1a14]">
      <div className="mx-auto max-w-[480px] min-h-full flex flex-col px-5 pt-[calc(env(safe-area-inset-top)+16px)] pb-[calc(env(safe-area-inset-bottom)+28px)]">
        {/* Banner: a foto da loja, ou o nome sobre a cor da casa */}
        <div className="relative h-[150px] flex-shrink-0 overflow-hidden rounded-[26px]">
          {company.bannerUrl
            ? <img src={company.bannerUrl} alt="" className="absolute inset-0 w-full h-full object-cover" />
            : <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-[#7b6a46] via-[#3b2616] to-[#1c120a]" />}
          {!company.bannerUrl && (
            <div className="absolute inset-0 grid place-items-center px-8 text-center">
              <span className="text-[26px] leading-[1.05] font-bold tracking-tight text-[#F5F1E8] break-words">{company.name}</span>
            </div>
          )}
        </div>

        <div className="mt-4 flex items-center gap-3.5">
          {company.logoUrl
            ? <img src={company.logoUrl} alt={`Logo de ${company.name}`} className="w-14 h-14 rounded-full object-cover border border-[#1f1a14]/10 bg-[#F5F1E8] flex-shrink-0" />
            : <span aria-hidden className="w-14 h-14 rounded-full grid place-items-center bg-[#2a1a0e] text-[22px] font-bold text-[#F5F1E8] flex-shrink-0">{company.name.trim().slice(0, 1).toUpperCase()}</span>}
          <div className="min-w-0">
            <h1 className="text-[21px] leading-tight font-bold tracking-tight break-words">{company.name}</h1>
            {tableNumber && <span className="mt-1 inline-block rounded-full bg-[#F5F1E8] px-2.5 py-0.5 text-[12px] font-semibold">Mesa {tableNumber}</span>}
          </div>
        </div>

        {loyalty && card && <StampCard className="mt-5" loyalty={{ ...loyalty, card }} onUse={onLoyaltyUse} onForget={onLoyaltyForget} />}

        <p className="mt-6 mb-3 text-[13px] font-medium text-[#1f1a14]/55">Como podemos ajudar?</p>
        <div className="flex flex-col gap-3">
          <Row tone="primary" onClick={onOpenMenu} icon={<UtensilsCrossed className="w-5 h-5" strokeWidth={1.9} />} title="Cardápio" hint="Veja os produtos e faça seu pedido." />

          {bell && (
            <Row
              tone={bell.open ? 'ok' : 'default'}
              icon={bell.open ? <Check className="w-5 h-5" strokeWidth={2} /> : <BellRing className="w-5 h-5" strokeWidth={1.8} />}
              title={bell.open ? 'Garçom chamado' : 'Chamar garçom'}
              hint={bell.open ? 'A equipe já foi avisada. Em instantes alguém chega à sua mesa.' : 'Precisa de ajuda? Avisamos a equipe.'}
              onClick={onBell}
              disabled={bellBusy || bell.open}
            />
          )}

          {wantsWifi && <Row tone="wifi" icon={<Wifi className="w-5 h-5" strokeWidth={1.9} />} title="Wi-Fi" hint="Nome da rede e senha." onClick={() => setWifiOpen(true)} />}

          {loyalty && !card && loyalty.canJoin && (
            <Row icon={<Gift className="w-5 h-5" strokeWidth={1.8} />} title="Criar meu cartão de carimbos" hint={`A cada ${loyalty.stampsNeeded} comandas pagas: ${loyalty.rewardLabel}.`} onClick={() => setJoinOpen(true)} />
          )}
          {loyalty && !card && !loyalty.canJoin && loyalty.tab?.linked && (
            <Row disabled icon={<Gift className="w-5 h-5" strokeWidth={1.8} />} title="Seu cartão de carimbos" hint="Esta comanda está ligada a um cartão, mas este celular não o mostra. Para ver os carimbos aqui, peça ao atendente para liberar." />
          )}
          {loyalty && !card && !loyalty.canJoin && !loyalty.tab && (
            <Row disabled icon={<Gift className="w-5 h-5" strokeWidth={1.8} />} title="Cartão de carimbos" hint={`Faça seu primeiro pedido para criar o cartão e ganhar ${loyalty.rewardLabel}.`} />
          )}

          {canReview && <Row icon={<Star className="w-5 h-5" strokeWidth={1.8} />} title="Avaliar a visita" hint="Conte como foi a sua experiência." onClick={onOpenReview} />}

          {google && <Row icon={<ExternalLink className="w-5 h-5" strokeWidth={1.8} />} title="Avaliar no Google" hint="Sua opinião ajuda outras pessoas a nos encontrar." href={google} />}
        </div>
      </div>

      <AnimatePresence>
        {wifiOpen && <WifiSheet wifi={state?.wifi ?? null} onClose={() => setWifiOpen(false)} />}
      </AnimatePresence>
      {joinOpen && loyalty && <JoinSheet loyalty={loyalty} businessName={company.name} initialName={state?.me?.name ?? ''} onJoin={onLoyaltyJoin} onClose={() => setJoinOpen(false)} />}
    </div>
  )
}
