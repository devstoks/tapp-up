import { AnimatePresence, motion } from 'framer-motion'
import { CheckCircle2, ExternalLink, Receipt, Send, Star, Users } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useState } from 'react'
import { brl } from '../../lib/format'
import type { TabTotals } from './ComandaSheet'
import { ThanksLoyalty } from './Loyalty'
import type { LoyaltyView } from './types'
import { cn } from './ui/cn'
import { BTN_GHOST, BTN_PRIMARY, Brand, GLASS, IconBadge, Stage } from './ui/Stage'

const fade = { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.32, ease: [0.32, 0.72, 0, 1] as const } }

/**
 * Tela de espera ("Encerrar comanda"): a conta foi pedida ou o atendente está cobrando.
 * Cobre o cardápio inteiro; quem decide quando ela some é a fase da mesa, que vem do servidor.
 */
export function WaitingScreen({ kind, tableNumber, totals, payChoice, onReopen, reopening, error }: {
  kind: 'bill' | 'paying'
  tableNumber: string | null
  totals: TabTotals | null
  /** O que o cliente escolheu em "Como você quer pagar?" (ex.: "Pix · Mesa toda"). */
  payChoice?: string | null
  onReopen: () => void
  reopening: boolean
  error: string | null
}) {
  const bill = kind === 'bill'
  return createPortal(
    <div data-no-swipe role="status" aria-live="polite" className="fixed inset-0 z-[100] bg-[#0F0E0D] text-[#F5F1EC] overflow-y-auto" style={{ touchAction: 'pan-y' }}>
      <div className="mx-auto max-w-[480px] min-h-full flex flex-col px-5 pt-[calc(env(safe-area-inset-top)+14px)] pb-[calc(env(safe-area-inset-bottom)+20px)]">
        <motion.div {...fade} className="flex-1 flex flex-col items-center justify-center text-center">
          <div className="relative w-20 h-20 mb-6">
            <span className="absolute inset-0 rounded-full border-[3px] border-white/10" />
            <span className="absolute inset-0 rounded-full border-[3px] border-transparent border-t-[color:var(--menu-accent)] animate-spin" />
            <span className="absolute inset-0 grid place-items-center text-[color:var(--menu-accent)]">{bill ? <Receipt className="w-7 h-7" strokeWidth={1.5} /> : <Users className="w-7 h-7" strokeWidth={1.5} />}</span>
          </div>
          <h2 className="text-[24px] leading-tight font-bold tracking-tight">{bill ? 'Comanda encerrada' : 'Aguardando pagamento'}</h2>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[#A39C94] max-w-[300px]">
            {bill ? 'Um atendente vai levar a conta até a sua mesa.' : 'Um atendente está cuidando do pagamento da mesa. Não é preciso fazer nada aqui.'}
          </p>

          <div className="mt-7 w-full max-w-[340px] rounded-[26px] bg-[#1A1816] border border-[#2A2724] px-5 py-4 text-left">
            {totals && <div className="flex justify-between text-[13px]"><span className="text-[#A39C94]">Total da mesa</span><strong className="text-[19px] tabular-nums leading-none">{brl(totals.totalCents)}</strong></div>}
            {totals && totals.paidCents > 0 && (
              <>
                <div className="mt-2.5 flex justify-between text-[13px]"><span className="text-[#A39C94]">Já pago</span><span className="font-semibold tabular-nums">{brl(totals.paidCents)}</span></div>
                <div className="mt-2.5 flex justify-between text-[13px]"><span className="text-[#A39C94]">Falta pagar</span><span className="font-semibold tabular-nums">{brl(totals.remainingCents)}</span></div>
              </>
            )}
            <div className="mt-2.5 flex justify-between items-center text-[13px]">
              <span className="text-[#A39C94]">Status</span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--menu-accent)]/15 text-[color:var(--menu-accent)] px-2.5 py-1 text-[12px] font-semibold"><span className="w-1.5 h-1.5 rounded-full bg-[var(--menu-accent)] animate-pulse" />{bill ? 'Aguardando o atendente' : 'Aguardando pagamento'}</span>
            </div>
            {payChoice && <div className="mt-2.5 flex justify-between gap-4 text-[13px]"><span className="text-[#A39C94]">Pagamento</span><span className="font-semibold text-right">{payChoice}</span></div>}
            {tableNumber && <div className="mt-2.5 flex justify-between text-[13px]"><span className="text-[#A39C94]">Mesa</span><span className="font-semibold">{tableNumber}</span></div>}
          </div>
          <p className="mt-4 text-[12px] text-[#8F887F] max-w-[300px]">Os novos pedidos ficam pausados até o pagamento.</p>
        </motion.div>

        {bill && (
          <div className="pt-6">
            {error && <p role="alert" className="mb-3 text-center text-[13px] text-[#ffb4a8]">{error}</p>}
            <button onClick={onReopen} disabled={reopening} className="w-full h-[54px] rounded-2xl border border-[#3A352F] text-[15px] font-semibold flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.98] transition">
              {reopening ? 'Voltando…' : 'Quero pedir mais'}
            </button>
            <p className="mt-3 text-center text-[11.5px] text-[#8F887F]">Mudou de ideia? Volte ao cardápio e peça mais antes de pagar.</p>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

/** Comanda paga: "Obrigado!", avaliação com estrelas (se o recurso estiver ligado) e atalho para avaliar no Google. */
export function ThankYouScreen({ businessName, tableNumber, paidCents, review, googleUrl, onReview, onClose, loyalty, memberName, onLoyaltyJoin, onLoyaltyUse }: {
  businessName: string
  tableNumber: string | null
  paidCents: number
  /** null = o recurso Avaliações está desligado. */
  review: { canReview: boolean; reviewed: boolean } | null
  googleUrl: string | null
  onReview: (rating: number, comment: string) => Promise<void>
  onClose: () => void
  /** Cartão de fidelidade: null = recurso desligado ou programa pausado. */
  loyalty?: LoyaltyView | null
  memberName?: string
  onLoyaltyJoin?: (b: { name: string; phone: string; consent: true }) => Promise<void>
  onLoyaltyUse?: () => Promise<void>
}) {
  const [rating, setRating] = useState(0)
  const [hover, setHover] = useState(0)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const askReview = !!review?.canReview && !sent
  const thanks = sent || !!review?.reviewed || !review

  async function submit() {
    if (rating < 1 || busy) return
    setBusy(true)
    setError(null)
    try {
      await onReview(rating, comment.trim())
      setSent(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível enviar a avaliação.')
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <Stage fixed className="overflow-y-auto justify-start sm:justify-center">
      <div data-no-swipe className="my-auto w-full flex flex-col items-center py-6 pt-[calc(env(safe-area-inset-top)+24px)] pb-[calc(env(safe-area-inset-bottom)+24px)]">
        <Brand name={businessName} className="mb-6" />
        <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 20 }} className="mb-5">
          <IconBadge tone="success"><CheckCircle2 className="w-8 h-8" strokeWidth={1.6} /></IconBadge>
        </motion.div>
        <h1 className="text-[28px] font-bold tracking-tight mb-1.5">Obrigado!</h1>
        <p className="text-[13.5px] text-white/65 mb-6 max-w-xs leading-relaxed">
          {paidCents > 0
            ? <>Pagamento de <strong className="text-white">{brl(paidCents)}</strong>{tableNumber ? ` · Mesa ${tableNumber}` : ''} confirmado.</>
            : <>Comanda encerrada{tableNumber ? ` · Mesa ${tableNumber}` : ''}.</>}
        </p>

        {loyalty && onLoyaltyJoin && onLoyaltyUse && (
          <ThanksLoyalty loyalty={loyalty} businessName={businessName} initialName={memberName ?? ''} onJoin={onLoyaltyJoin} onUse={onLoyaltyUse} />
        )}

        <AnimatePresence mode="wait" initial={false}>
          {askReview ? (
            <motion.div key="rating" {...fade} className={cn(GLASS, 'p-6 w-full max-w-[360px]')}>
              <div className="text-[10px] uppercase tracking-[3px] text-white/45 font-bold mb-1">Avaliação</div>
              <h2 className="text-[19px] font-bold tracking-tight mb-5 leading-tight">Como foi sua experiência?</h2>
              <div role="radiogroup" aria-label="Sua nota" className="flex justify-center gap-1.5 mb-4">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star} type="button" role="radio" aria-checked={rating === star} aria-label={`${star} ${star === 1 ? 'estrela' : 'estrelas'}`}
                    onClick={() => setRating(star)} onMouseEnter={() => setHover(star)} onMouseLeave={() => setHover(0)}
                    className="p-1 transition active:scale-90"
                  >
                    <Star className={cn('w-9 h-9 transition', (hover || rating) >= star ? 'fill-[color:var(--menu-accent)] text-[color:var(--menu-accent)]' : 'text-white/25')} strokeWidth={1.5} />
                  </button>
                ))}
              </div>
              {rating > 0 ? (
                <>
                  <textarea
                    value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} rows={3} aria-label="Comentário" placeholder="Deixe um comentário (opcional)"
                    className="w-full mb-4 px-4 py-3 rounded-[18px] border border-[#3A352F] bg-[#131110] text-[14px] text-white placeholder:text-white/40 outline-none focus:border-[color:var(--menu-accent)] transition resize-none"
                  />
                  {error && <p role="alert" className="mb-3 text-[12.5px] text-[#ffb4a8]">{error}</p>}
                  <button onClick={() => void submit()} disabled={busy} className={BTN_PRIMARY}><Send className="w-4 h-4" />{busy ? 'Enviando…' : 'Enviar avaliação'}</button>
                </>
              ) : (
                <p className="text-[12px] text-white/50 text-center">Toque nas estrelas para avaliar</p>
              )}
              {googleUrl && <p className="mt-4 text-center text-[12px] text-white/50">Prefere o Google? Você pode avaliar lá depois.</p>}
            </motion.div>
          ) : thanks ? (
            <motion.div key="thanks" {...fade} className={cn(GLASS, 'p-6 w-full max-w-[360px]')}>
              <h2 className="text-[20px] font-bold tracking-tight mb-2">{review ? 'Obrigado pelo feedback!' : 'Volte sempre!'}</h2>
              <p className="text-[13px] text-white/65 leading-relaxed mb-5">
                {googleUrl
                  ? (sent && rating > 0 && rating <= 3 ? 'Vamos trabalhar para melhorar! Se quiser, deixe sua opinião no Google também.' : 'Nos ajude compartilhando sua experiência no Google também?')
                  : 'Foi um prazer receber você.'}
              </p>
              <div className="flex flex-col gap-2">
                {googleUrl && (
                  <a href={googleUrl} target="_blank" rel="noopener noreferrer" className={BTN_PRIMARY}><ExternalLink className="w-4 h-4" /> Avaliar no Google</a>
                )}
                <button onClick={onClose} className={BTN_GHOST}>Ver o cardápio</button>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
        {askReview && <button onClick={onClose} className="mt-5 text-[12.5px] text-white/55 underline underline-offset-4">Agora não</button>}
      </div>
    </Stage>,
    document.body,
  )
}

/** Comanda cancelada pela equipe. */
export function CanceledScreen({ businessName, onClose }: { businessName: string; onClose: () => void }) {
  return createPortal(
    <Stage fixed>
      <Brand name={businessName} className="mb-8" />
      <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className={cn(GLASS, 'w-full max-w-[340px] p-6 flex flex-col items-center')}>
        <h2 className="text-[22px] font-bold tracking-tight mb-1.5">Comanda cancelada</h2>
        <p className="text-[13px] text-white/65 mb-5 leading-relaxed">Esta comanda foi cancelada pela equipe. Se foi engano, fale com um atendente.</p>
        <button onClick={onClose} className={BTN_GHOST}>Ver o cardápio</button>
      </motion.div>
    </Stage>,
    document.body,
  )
}
