import { motion } from 'framer-motion'
import { ArrowLeft, Check, Coffee, Gift, Smartphone } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { errMsg } from '../../lib/api'
import { brl } from '../../lib/format'
import type { LoyaltyView } from './types'
import { cn } from './ui/cn'
import { useKeyboardViewport } from './ui/useKeyboardViewport'

const carimbos = (n: number) => `${n} ${n === 1 ? 'carimbo' : 'carimbos'}`

/** "21987654321" → "(21) 98765-4321" enquanto digita. Aceita colar com +55. */
export function maskPhone(raw: string): string {
  let d = raw.replace(/\D/g, '')
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2)
  d = d.slice(0, 11)
  if (d.length <= 2) return d
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}
/** Celular brasileiro com DDD (a mesma regra do servidor: 11 dígitos, DDD de 11 a 99, o 3º dígito é 9). */
export const validPhone = (masked: string) => /^[1-9][1-9]9\d{8}$/.test(masked.replace(/\D/g, ''))

// ───────── O cartão ─────────
/** O cartão de carimbos: uma bolinha por carimbo, a última é o prêmio. O saldo vem do servidor (soma do histórico). */
export function StampCard({ loyalty, onUse, onForget, className }: {
  loyalty: LoyaltyView & { card: NonNullable<LoyaltyView['card']> }
  onUse: () => Promise<void>
  onForget: () => Promise<void>
  className?: string
}) {
  const { card, stampsNeeded: needed, rewardLabel } = loyalty
  const ready = card.stamps >= needed
  const filled = ready ? needed : card.stamps
  const spare = ready ? card.stamps - needed : 0
  const cols = needed <= 5 ? needed : needed <= 10 ? 5 : needed <= 12 ? 6 : 10
  const [busy, setBusy] = useState<'use' | 'forget' | null>(null)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(kind: 'use' | 'forget', fn: () => Promise<void>) {
    setBusy(kind)
    setError(null)
    try { await fn() } catch (e) { setError(errMsg(e)); setBusy(null); return }
    setBusy(null)
    setAsking(false)
  }

  return (
    <section aria-label="Cartão de carimbos" className={cn('rounded-[22px] bg-c-card border border-c-line p-[18px] text-c-text', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[color:var(--menu-accent)]">Cartão de carimbos</p>
          <p className="mt-0.5 text-[20px] font-bold leading-tight break-words">{card.name}</p>
        </div>
        <p className="flex-shrink-0 text-right leading-none" aria-label={`${carimbos(card.stamps)} de ${needed}`}>
          <span className="text-[30px] font-bold tabular-nums">{card.stamps}</span><span className="text-[14px] text-c-text/60"> / {needed}</span>
        </p>
      </div>

      <div role="img" aria-label={`${carimbos(filled)} de ${needed}`} className="mt-4 grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {Array.from({ length: needed }, (_, i) => {
          const on = i < filled
          const last = i === needed - 1
          return (
            <motion.span
              key={i}
              initial={false} animate={{ scale: on ? 1 : 0.96 }}
              className={cn('aspect-square rounded-full grid place-items-center border', on ? 'bg-[var(--menu-accent)] text-c-on-accent border-[color:var(--menu-accent)]' : last ? 'border-dashed border-[color:var(--menu-accent)] bg-[var(--menu-accent)]/12 text-[color:var(--menu-accent)]' : 'border-dashed border-[#4A443E] text-c-text/30')}
            >
              {last ? <Gift className="w-[46%] h-[46%]" strokeWidth={1.8} aria-hidden /> : on ? <Coffee className="w-[46%] h-[46%]" strokeWidth={1.8} aria-hidden /> : null}
            </motion.span>
          )
        })}
      </div>

      <p className="mt-4 text-[14px] leading-snug">
        {ready
          ? <><strong className="font-semibold">Você ganhou: {rewardLabel}!</strong> Avise o atendente na hora de pagar.{spare > 0 && <span className="text-c-text/65"> Ainda sobram {carimbos(spare)}.</span>}</>
          : <>Faltam <strong className="font-semibold">{carimbos(needed - card.stamps)}</strong> para <strong className="font-semibold">{rewardLabel}</strong>.</>}
      </p>

      {loyalty.tab?.linked && loyalty.tab.mine && <p className="mt-2 text-[12.5px] leading-snug text-c-text/65">Esta comanda está no seu cartão: o carimbo entra quando a conta for paga{loyalty.minPurchaseCents > 0 ? ` (a partir de ${brl(loyalty.minPurchaseCents)} em consumo)` : ''}. Um carimbo por dia.</p>}
      {loyalty.tab?.linked && !loyalty.tab.mine && <p className="mt-2 text-[12.5px] leading-snug text-c-text/65">Esta comanda já está ligada ao cartão de outra pessoa.</p>}

      {loyalty.canJoin && (
        <button
          type="button" onClick={() => void run('use', onUse)} disabled={busy !== null}
          className="mt-4 w-full h-12 rounded-2xl bg-[var(--menu-accent)] text-c-on-accent text-[14px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition disabled:opacity-60"
        >
          <Check className="w-4 h-4" strokeWidth={2.2} aria-hidden /> {busy === 'use' ? 'Ligando…' : 'Carimbar esta comanda no meu cartão'}
        </button>
      )}
      {error && <p role="alert" className="mt-3 text-[12.5px] text-c-bad">{error}</p>}

      <div className="mt-4 border-t border-c-text/12 pt-3 text-[12px] text-c-text/55">
        {asking ? (
          <div role="alertdialog" aria-label="Apagar meus dados">
            <p className="leading-snug">Apagar o cartão e os dados de {card.name}? Seu nome e WhatsApp saem da casa e os carimbos se perdem para você.</p>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => setAsking(false)} className="h-9 flex-1 rounded-full border border-c-text/30 text-[13px] font-medium text-c-text">Cancelar</button>
              <button type="button" onClick={() => void run('forget', onForget)} disabled={busy !== null} className="h-9 flex-1 rounded-full bg-c-bad text-[13px] font-semibold text-c-bg disabled:opacity-60">{busy === 'forget' ? 'Apagando…' : 'Apagar meus dados'}</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setAsking(true)} className="underline underline-offset-4">Apagar meus dados</button>
        )}
      </div>
    </section>
  )
}

// ───────── Criar o cartão ─────────
/**
 * Tela cheia para criar o cartão: nome, WhatsApp e o aceite. O aceite é obrigatório e fica gravado com a data e a versão do texto.
 * Só o WhatsApp identifica o cliente; ele serve para reconhecer o cartão em outro celular (com a liberação de um atendente).
 */
export function JoinSheet({ loyalty, businessName, initialName, onJoin, onClose, mode = 'new' }: {
  loyalty: LoyaltyView
  businessName: string
  initialName: string
  /** 'existing': a pessoa diz que já participa do clube (é o que o Perfil pergunta); 'new': cria o cartão agora. */
  mode?: 'new' | 'existing'
  onJoin: (b: { name: string; phone: string; consent: true }) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState(initialName)
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keyboard = useKeyboardViewport()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!name.trim()) return setError('Como podemos te chamar?')
    if (!validPhone(phone)) return setError('Informe o celular com DDD, por exemplo (21) 98765-4321.')
    if (!consent) return setError('Marque que você concorda para continuar.')
    setBusy(true)
    setError(null)
    try {
      await onJoin({ name: name.trim(), phone: phone.replace(/\D/g, ''), consent: true })
      onClose()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  const field = 'w-full h-14 px-5 rounded-2xl border border-c-line bg-c-card text-c-text text-[16px] outline-none focus:border-[color:var(--menu-accent)] transition'
  return createPortal(
    <div
      data-no-swipe role="dialog" aria-modal="true" aria-label={mode === 'existing' ? 'Entrar no meu cartão de carimbos' : 'Criar meu cartão de carimbos'}
      className={cn('fixed left-0 right-0 z-[130] bg-c-bg text-c-text overflow-y-auto', !keyboard && 'inset-y-0')}
      style={{ touchAction: 'pan-y', ...(keyboard ? { top: keyboard.top, height: keyboard.height } : {}) }}
    >
      <form onSubmit={submit} className={cn('mx-auto max-w-[480px] min-h-full flex flex-col px-5 pt-[calc(env(safe-area-inset-top)+16px)]', keyboard ? 'pb-3' : 'pb-[calc(env(safe-area-inset-bottom)+20px)]')}>
        <div className="flex items-center justify-between h-10">
          <button type="button" onClick={onClose} className="-ml-1 h-10 pl-1 pr-3 rounded-full text-[13.5px] font-medium text-c-muted flex items-center gap-1 active:scale-95 transition"><ArrowLeft className="w-5 h-5" strokeWidth={1.7} /> Voltar</button>
          <span className="text-[15px] font-bold tracking-tight truncate max-w-[55%]">{businessName}</span>
        </div>

        <div className={keyboard ? 'mt-3' : 'mt-8'}>
          <h1 className="text-[26px] leading-[1.1] font-bold tracking-tight">{mode === 'existing' ? 'Entre no seu cartão' : 'Crie seu cartão de carimbos'}</h1>
          <p className="mt-2 text-[14px] leading-snug text-c-muted">A cada comanda paga você ganha um carimbo (no máximo um por dia). Com <strong className="font-semibold text-c-text">{carimbos(loyalty.stampsNeeded)}</strong>, ganha <strong className="font-semibold text-c-text">{loyalty.rewardLabel}</strong>.</p>
        </div>

        <div className="mt-6 space-y-3.5">
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-c-muted">Seu nome</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="given-name" enterKeyHint="next" className={field} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-c-muted">Seu WhatsApp (com DDD)</span>
            <input type="tel" value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} inputMode="numeric" autoComplete="tel-national" placeholder="(21) 98765-4321" enterKeyHint="done" className={field} />
            <span className="mt-1.5 flex items-start gap-1.5 text-[12px] leading-snug text-c-faint"><Smartphone className="mt-px w-3.5 h-3.5 flex-shrink-0" aria-hidden /> O número reconhece o seu cartão se você trocar de celular. Ele não aparece para outras pessoas.</span>
          </label>

          <label className="flex items-start gap-3 rounded-[18px] bg-c-card border border-c-line px-4 py-3.5 text-[13px] leading-snug">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-5 w-5 flex-shrink-0 accent-[var(--menu-accent)]" />
            <span>Concordo que <strong className="font-semibold">{businessName}</strong> guarde meu nome e WhatsApp para registrar meus carimbos e prêmios. Posso apagar meus dados quando quiser, no próprio cartão.</span>
          </label>
        </div>

        <div className="mt-auto sticky bottom-0 -mx-5 px-5 pt-5 pb-1 bg-gradient-to-t from-c-bg via-c-bg to-c-bg/0">
          {error && <p role="alert" className="mb-3 text-[13px] text-c-bad">{error}</p>}
          <button type="submit" disabled={busy} className="w-full h-14 rounded-2xl bg-[var(--menu-accent)] text-c-on-accent text-[14.5px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition disabled:opacity-60">
            <Gift className="w-4 h-4" strokeWidth={2} aria-hidden /> {busy ? (mode === 'existing' ? 'Procurando…' : 'Criando…') : (mode === 'existing' ? 'Ver meu cartão' : 'Criar meu cartão')}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

// ───────── Na tela de "Obrigado" (comanda paga) ─────────
/** Convite (ou resumo) do cartão na tela de agradecimento: é o melhor momento para criar o cartão, porque o carimbo desta visita entra na hora. */
export function ThanksLoyalty({ loyalty, businessName, initialName, onJoin, onUse }: {
  loyalty: LoyaltyView
  businessName: string
  initialName: string
  onJoin: (b: { name: string; phone: string; consent: true }) => Promise<void>
  onUse: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { card, stampsNeeded: needed } = loyalty
  const mine = !!card && !!loyalty.tab?.mine
  if (!card && !loyalty.canJoin) return null
  if (card && !mine && !loyalty.canJoin) return null

  async function use() {
    setBusy(true)
    setError(null)
    try { await onUse() } catch (e) { setError(errMsg(e)) } finally { setBusy(false) }
  }

  const btn = 'w-full h-12 rounded-2xl bg-[var(--menu-accent)] text-c-on-accent text-[14px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition disabled:opacity-60'
  return (
    <section aria-label="Cartão de carimbos" className="mb-4 w-full max-w-[360px] rounded-[28px] bg-c-card border border-c-line p-5 text-left shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)]">
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[2.5px] text-[color:var(--menu-accent)] font-bold"><Gift className="w-3.5 h-3.5" aria-hidden /> Cartão de carimbos</div>
      {mine && card ? (
        <>
          <p className="mt-2 text-[17px] font-bold leading-tight">{card.stamps >= needed ? `${card.name}, você ganhou ${loyalty.rewardLabel}!` : `${card.name}, seu cartão tem ${carimbos(card.stamps)}.`}</p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-c-text/15" role="img" aria-label={`${carimbos(Math.min(card.stamps, needed))} de ${needed}`}><div className="h-full rounded-full bg-[var(--menu-accent)]" style={{ width: `${Math.min(100, Math.round((card.stamps / needed) * 100))}%` }} /></div>
          <p className="mt-2 text-[12.5px] text-c-text/60">{card.stamps >= needed ? 'Avise o atendente na próxima visita, na hora de pagar.' : `Faltam ${carimbos(needed - card.stamps)} para ${loyalty.rewardLabel}.`}</p>
        </>
      ) : card ? (
        <>
          <p className="mt-2 text-[16px] font-bold leading-tight">Quer carimbar esta visita no seu cartão?</p>
          <p className="mt-1 mb-4 text-[12.5px] text-c-text/60">{card.name}, você tem {carimbos(card.stamps)} de {needed}.</p>
          <button type="button" onClick={() => void use()} disabled={busy} className={btn}><Check className="w-4 h-4" strokeWidth={2.2} aria-hidden /> {busy ? 'Carimbando…' : 'Carimbar esta visita'}</button>
        </>
      ) : (
        <>
          <p className="mt-2 text-[16px] font-bold leading-tight">Ganhe {loyalty.rewardLabel}</p>
          <p className="mt-1 mb-4 text-[12.5px] leading-snug text-c-text/60">Crie seu cartão agora e o carimbo desta visita já entra. A cada {carimbos(needed)}, um prêmio.</p>
          <button type="button" onClick={() => setOpen(true)} className={btn}><Gift className="w-4 h-4" strokeWidth={2} aria-hidden /> Criar meu cartão</button>
        </>
      )}
      {error && <p role="alert" className="mt-3 text-[12.5px] text-c-bad">{error}</p>}
      {open && <JoinSheet loyalty={loyalty} businessName={businessName} initialName={initialName} onJoin={onJoin} onClose={() => setOpen(false)} />}
    </section>
  )
}
