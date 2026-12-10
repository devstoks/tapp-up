import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Banknote, Check, ChevronLeft, CreditCard, HandHelping, QrCode, Receipt, User, Users } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { brl } from '../../lib/format'
import type { BillMethod, BillScope } from './types'
import { cn } from './ui/cn'
import { PAPER } from './ui/paper'

/** Uma linha da comanda que vai ser paga. */
export type PayLine = { key: string; name: string; quantity: number; unitCents: number; options: string[]; who?: string | null }
/** O que está sendo pago: de quem é, as linhas e os totais já com a taxa de serviço. */
export type PayPart = { label: string; items: PayLine[]; subtotalCents: number; serviceFeeCents: number; totalCents: number }

type Props = {
  open: boolean
  tableNumber: string | null
  /** Taxa de serviço desta comanda em pontos-base (1000 = 10%), só para escrever "Taxa de serviço (10%)". */
  serviceFeeBps: number
  /** A mesa tem 2 ou mais pessoas: "só a minha parte" deixa de ser a mesa inteira. */
  canSplit: boolean
  /** A casa deixa escolher "Mesa toda" (ajuste do restaurante). Desligado: só "Minha parte". */
  allowWhole: boolean
  /** A parte deste celular (itens das pessoas dele + a taxa de serviço). */
  mine: PayPart
  /** A comanda da mesa toda, como o atendente a vê. */
  whole: PayPart
  busy: boolean
  error: string | null
  /** `choice` vazio = "decidir com o atendente". */
  onConfirm: (choice: { method?: BillMethod; scope?: BillScope }) => void
  onClose: () => void
}

/**
 * As 4 formas viram 4 quadrados no formato de um trevo: 2 × 2, cada "folha" com o canto de fora bem arredondado
 * (e o de dentro quase reto), então juntas desenham as quatro folhas. O 5º caminho, "decidir com o atendente", fica embaixo.
 */
const METHODS: { id: BillMethod; title: string; icon: ReactNode; leaf: string }[] = [
  { id: 'PIX', title: 'Pix', icon: <QrCode className="w-8 h-8" strokeWidth={1.6} />, leaf: 'rounded-tl-[56px] rounded-tr-[20px] rounded-bl-[20px] rounded-br-[10px]' },
  { id: 'DEBIT', title: 'Débito', icon: <CreditCard className="w-8 h-8" strokeWidth={1.6} />, leaf: 'rounded-tr-[56px] rounded-tl-[20px] rounded-br-[20px] rounded-bl-[10px]' },
  { id: 'CREDIT', title: 'Crédito', icon: <CreditCard className="w-8 h-8" strokeWidth={1.6} />, leaf: 'rounded-bl-[56px] rounded-tl-[20px] rounded-br-[20px] rounded-tr-[10px]' },
  { id: 'CASH', title: 'Dinheiro', icon: <Banknote className="w-8 h-8" strokeWidth={1.6} />, leaf: 'rounded-br-[56px] rounded-tr-[20px] rounded-bl-[20px] rounded-tl-[10px]' },
]

const METHOD_HINT: Record<BillMethod, string> = {
  PIX: 'O atendente mostra o QR code ou a chave.',
  DEBIT: 'O atendente leva a maquininha até a mesa.',
  CREDIT: 'O atendente leva a maquininha até a mesa.',
  CASH: 'O atendente leva a conta e o troco.',
}

/** Uma "folha" do trevo: quadrado grande com ícone e nome; a escolhida fica escura com a marca de seleção. */
function Leaf({ icon, title, leaf, active, onClick }: { icon: ReactNode; title: string; leaf: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button" role="radio" aria-checked={active} onClick={onClick}
      className={cn(
        'relative aspect-square w-full border flex flex-col items-center justify-center gap-2 transition active:scale-[0.97]',
        leaf,
        active ? 'bg-[#1f1a14] text-[#F5F1E8] border-[#1f1a14] shadow-[0_16px_30px_-16px_rgba(31,26,20,0.75)]' : 'bg-white text-[#1f1a14] border-[#1f1a14]/15',
      )}
    >
      {icon}
      <span className="text-[15px] font-semibold leading-none">{title}</span>
      {active && <span aria-hidden className="absolute top-3 right-3 w-5 h-5 rounded-full bg-white text-[#1f1a14] grid place-items-center"><Check className="w-3 h-3" strokeWidth={3} /></span>}
    </button>
  )
}

/** "Minha parte / Mesa toda": dois blocos lado a lado, com o valor à vista. */
function Scope({ icon, title, line, active, onClick }: { icon: ReactNode; title: string; line: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button" role="radio" aria-checked={active} onClick={onClick}
      className={cn(
        'min-h-[84px] px-3.5 py-3 rounded-[20px] flex flex-col items-start justify-between gap-2 border text-left transition active:scale-[0.985]',
        active ? 'bg-[#1f1a14] text-[#F5F1E8] border-[#1f1a14] shadow-[0_14px_30px_-16px_rgba(31,26,20,0.7)]' : 'bg-white text-[#1f1a14] border-[#1f1a14]/15',
      )}
    >
      <span className="flex w-full items-center justify-between">
        {icon}
        <span aria-hidden className={cn('w-5 h-5 rounded-full grid place-items-center border', active ? 'bg-white text-[#1f1a14] border-white' : 'border-[#1f1a14]/25')}>{active && <Check className="w-3 h-3" strokeWidth={3} />}</span>
      </span>
      <span className="block min-w-0 w-full">
        <span className="block text-[14.5px] font-semibold leading-tight">{title}</span>
        <span className={cn('block mt-0.5 text-[12.5px] leading-snug truncate', active ? 'text-white/70' : 'text-[#1f1a14]/55')}>{line}</span>
      </span>
    </button>
  )
}

/** Cada bloco da tela entra em sequência, depois da "cortina": dá a sensação de ter trocado de sessão. */
function Rise({ i, still, className, children }: { i: number; still: boolean; className?: string; children: ReactNode }) {
  return (
    <motion.div
      className={className}
      initial={still ? false : { opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: still ? 0 : 0.78 + i * 0.07, duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  )
}

/** A comanda que vai ser paga, como um recibo: linhas, subtotal, taxa de serviço e total. */
function ReceiptCard({ part, bps, showWho }: { part: PayPart; bps: number; showWho: boolean }) {
  const pct = bps % 100 === 0 ? String(bps / 100) : (bps / 100).toFixed(1).replace('.', ',')
  return (
    <section aria-label="Comanda a pagar" className="rounded-[22px] border border-[#1f1a14]/12 bg-[#FBF9F4] px-4 pt-3.5 pb-3">
      <ul className="divide-y divide-[#1f1a14]/8">
        {part.items.length === 0 && <li className={cn('py-3 text-[14px]', PAPER.muted)}>Nenhum item ainda.</li>}
        {part.items.map((it) => (
          <li key={it.key} className="flex items-start gap-3 py-2.5">
            <span className="mt-px grid size-7 shrink-0 place-items-center rounded-lg bg-[#F5F1E8] text-[13.5px] font-bold tabular-nums">{it.quantity}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold leading-snug">{it.name}</span>
              {it.options.length > 0 && <span className={cn('block text-[12.5px] leading-snug', PAPER.muted)}>{it.options.join(', ')}</span>}
              {showWho && it.who && <span className={cn('block text-[12.5px] leading-snug', PAPER.muted)}>para {it.who}</span>}
            </span>
            <span className="shrink-0 text-[14.5px] font-semibold tabular-nums">{brl(it.unitCents * it.quantity)}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-1 space-y-1 border-t border-dashed border-[#1f1a14]/25 pt-3 text-[14px]">
        <div className="flex justify-between"><dt className={PAPER.muted}>Subtotal</dt><dd className="tabular-nums">{brl(part.subtotalCents)}</dd></div>
        <div className="flex justify-between"><dt className={PAPER.muted}>Taxa de serviço{bps > 0 ? ` (${pct}%)` : ''}</dt><dd className="tabular-nums">{bps > 0 ? brl(part.serviceFeeCents) : 'sem taxa'}</dd></div>
        <div className="flex justify-between pt-1.5 text-[18px] font-bold"><dt>Total</dt><dd className="tabular-nums">{brl(part.totalCents)}</dd></div>
      </dl>
    </section>
  )
}

/**
 * Pagar em dois passos, com uma "cortina" escura entre eles (troca de sessão):
 *   1. "O que pagar": a comanda de quem está pagando (só a minha parte ou, se a casa deixar, a mesa toda), com a taxa de serviço e o total.
 *   2. "Forma de pagamento": Pix, débito, crédito, dinheiro ou "decidir com o atendente".
 * É só um aviso: o atendente leva a coisa certa (maquininha, QR do Pix, troco) e registra o pagamento de verdade.
 * Só a minha parte NÃO fecha a mesa para os outros: eles continuam pedindo, e este nome sai da mesa.
 */
export function PaymentChoice(p: Props) {
  const [step, setStep] = useState<'what' | 'how'>('what')
  const [method, setMethod] = useState<BillMethod | null>(null)
  const [scope, setScope] = useState<BillScope>('INDIVIDUAL')
  // A cortina: 'down' cobre a tela, 'up' some para cima. Na abertura ela espera um instante (mostra o ícone) e sobe.
  const [veil, setVeil] = useState<'down' | 'up'>('up')
  const veilDelay = useRef(0.5)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scroller = useRef<HTMLDivElement | null>(null)
  const still = !!useReducedMotion()

  // Com 2+ pessoas na mesa, "minha parte" é só o que é meu; sozinho, "minha conta" é a comanda inteira.
  const split = p.canSplit && p.mine.totalCents > 0
  const pickScope = split && p.allowWhole
  const whole = split && p.allowWhole && scope === 'TABLE'
  const individual = split && !whole
  const part = split ? (whole ? p.whole : p.mine) : p.whole
  const partName = !split ? 'Sua conta' : whole ? 'Mesa toda' : 'Minha parte'

  useEffect(() => {
    veilDelay.current = 0.5 // na abertura a cortina espera um instante antes de subir
    if (!p.open) return
    setStep('what'); setMethod(null); setScope('INDIVIDUAL'); setVeil('up')
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [p.open])
  useEffect(() => {
    if (!p.open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !p.busy) goBack() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  /** Troca de passo: a cortina desce, o conteúdo muda por baixo dela e ela sobe de novo. */
  function go(to: 'what' | 'how') {
    if (timer.current) clearTimeout(timer.current)
    const swap = () => { setStep(to); scroller.current?.scrollTo({ top: 0 }) }
    if (still) { swap(); return }
    setVeil('down')
    timer.current = setTimeout(() => { veilDelay.current = 0.22; swap(); setVeil('up') }, 420)
  }
  function goBack() {
    if (step === 'how') go('what')
    else p.onClose()
  }

  return createPortal(
    <AnimatePresence>
      {p.open && (
        <motion.div
          ref={scroller}
          data-no-swipe role="dialog" aria-modal="true" aria-label={step === 'what' ? 'O que você vai pagar?' : 'Como você quer pagar?'}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: 24 }} transition={{ duration: 0.2, ease: 'easeOut' }}
          className="fixed inset-0 z-[110] bg-white text-[#1f1a14] overflow-y-auto"
        >
          {/* "cortina" escura com o ícone da comanda: cobre a tela e sobe, como uma troca de sessão */}
          {!still && (
            <motion.div
              aria-hidden
              className="pointer-events-none fixed inset-0 z-10 bg-[#1f1a14] grid place-items-center"
              initial={{ y: '0%' }} animate={{ y: veil === 'down' ? '0%' : '-100%' }}
              transition={veil === 'down' ? { duration: 0.4, ease: [0.76, 0, 0.24, 1] } : { delay: veilDelay.current, duration: 0.5, ease: [0.76, 0, 0.24, 1] }}
            >
              <motion.span
                key={`${step}-${veil}`}
                initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 16, delay: 0.08 }}
                className="w-20 h-20 rounded-full border border-white/20 grid place-items-center text-[#F5F1E8]"
              >
                <Receipt className="w-9 h-9" strokeWidth={1.4} />
              </motion.span>
            </motion.div>
          )}

          <div key={step} className="mx-auto max-w-[480px] min-h-full flex flex-col px-5 pt-[calc(env(safe-area-inset-top)+16px)] pb-[calc(env(safe-area-inset-bottom)+20px)]">
            <div className="flex items-center justify-between h-10">
              <button onClick={goBack} disabled={p.busy} className="-ml-1 h-10 pl-1 pr-3 rounded-full text-[13.5px] font-medium text-[#1f1a14]/70 flex items-center gap-1 active:scale-95 transition disabled:opacity-40">
                <ChevronLeft className="w-5 h-5" strokeWidth={1.7} /> Voltar
              </button>
              <span className="flex items-center gap-2">
                <span className={cn('text-[12px] font-semibold tabular-nums', PAPER.faint)}>{step === 'what' ? '1 de 2' : '2 de 2'}</span>
                {p.tableNumber && <span className={PAPER.chip}>Mesa {p.tableNumber}</span>}
              </span>
            </div>

            {step === 'what' ? (
              <>
                <Rise i={0} still={still} className="mt-4 flex items-center gap-3.5">
                  <motion.span
                    initial={still ? false : { scale: 0.4, rotate: -12, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }}
                    transition={{ delay: still ? 0 : 0.85, type: 'spring', stiffness: 260, damping: 15 }}
                    className="size-12 flex-shrink-0 rounded-2xl bg-[#F5F1E8] grid place-items-center text-[#1f1a14]"
                  >
                    <Receipt className="w-6 h-6" strokeWidth={1.6} aria-hidden />
                  </motion.span>
                  <h1 className="text-[25px] leading-[1.1] font-bold tracking-tight">O que você vai pagar?</h1>
                </Rise>
                <Rise i={1} still={still}><p className={cn('mt-2 text-[14px] leading-snug', PAPER.muted)}>
                  {individual
                    ? 'Só o que é seu entra na conta. Quem continua na mesa segue pedindo normalmente.'
                    : split ? 'A conta da mesa toda numa só. Os pedidos ficam pausados até o atendente cobrar.' : 'Confira a sua comanda antes de escolher a forma de pagamento.'}
                </p></Rise>

                {pickScope && (
                  <Rise i={2} still={still}><section className="mt-5" aria-label="O que pagar">
                    <div role="radiogroup" aria-label="O que pagar" className="grid grid-cols-2 gap-2.5">
                      <Scope active={scope === 'INDIVIDUAL'} onClick={() => setScope('INDIVIDUAL')} icon={<User className="w-5 h-5" strokeWidth={1.8} />} title="Minha parte" line={`${p.mine.label} · ${brl(p.mine.totalCents)}`} />
                      <Scope active={scope === 'TABLE'} onClick={() => setScope('TABLE')} icon={<Users className="w-5 h-5" strokeWidth={1.8} />} title="Mesa toda" line={brl(p.whole.totalCents)} />
                    </div>
                  </section></Rise>
                )}

                <Rise i={3} still={still} className="mt-5">
                  <h2 className={cn('mb-2.5 text-[13px] font-semibold', PAPER.faint)}>{split ? (whole ? 'Comanda da mesa' : `Comanda de ${p.mine.label}`) : 'Sua comanda'}</h2>
                  <ReceiptCard part={part} bps={p.serviceFeeBps} showWho={whole} />
                </Rise>

                <Rise i={4} still={still} className="pt-6">
                  <button
                    onClick={() => go('how')}
                    disabled={part.totalCents <= 0}
                    className="w-full h-14 rounded-full bg-[#1f1a14] text-white text-[14.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed active:scale-[0.98] transition"
                  >
                    Continuar · {brl(part.totalCents)}
                  </button>
                </Rise>
              </>
            ) : (
              <>
                <Rise i={0} still={still} className="mt-4 flex items-center gap-3.5">
                  <motion.span
                    initial={still ? false : { scale: 0.4, rotate: -12, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }}
                    transition={{ delay: still ? 0 : 0.85, type: 'spring', stiffness: 260, damping: 15 }}
                    className="size-12 flex-shrink-0 rounded-2xl bg-[#F5F1E8] grid place-items-center text-[#1f1a14]"
                  >
                    <CreditCard className="w-6 h-6" strokeWidth={1.6} aria-hidden />
                  </motion.span>
                  <h1 className="text-[25px] leading-[1.1] font-bold tracking-tight">Como você quer pagar?</h1>
                </Rise>
                <Rise i={1} still={still}>
                  <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#F5F1E8] px-3.5 py-1.5 text-[13.5px] font-semibold">
                    {whole ? <Users className="w-4 h-4" strokeWidth={1.8} aria-hidden /> : <User className="w-4 h-4" strokeWidth={1.8} aria-hidden />}
                    {partName} · {brl(part.totalCents)}
                  </p>
                  <p className={cn('mt-2 text-[14px] leading-snug', PAPER.muted)}>
                    {individual
                      ? 'Um atendente vai até você cobrar a sua parte. A mesa continua aberta para os outros e o seu nome sai dela.'
                      : 'Os pedidos da mesa ficam pausados e um atendente leva a conta. Se mudar de ideia, dá para voltar a pedir antes de pagar.'}
                  </p>
                </Rise>

                <Rise i={2} still={still}><section className="mt-5" aria-label="Forma de pagamento">
                  <div role="radiogroup" aria-label="Forma de pagamento" className="grid grid-cols-2 gap-2.5 max-w-[300px] mx-auto">
                    {METHODS.map((m) => <Leaf key={m.id} active={method === m.id} onClick={() => setMethod(m.id)} icon={m.icon} title={m.title} leaf={m.leaf} />)}
                  </div>
                  <p className={cn('mt-2.5 min-h-[1.25rem] text-center text-[12.5px] leading-snug', PAPER.muted)} aria-live="polite">{method ? METHOD_HINT[method] : 'Toque em uma das opções.'}</p>
                  <button
                    type="button"
                    onClick={() => p.onConfirm(split ? { scope: whole ? 'TABLE' : 'INDIVIDUAL' } : {})}
                    disabled={p.busy}
                    className="mt-2 w-full min-h-[64px] px-4 rounded-[22px] border border-dashed border-[#1f1a14]/30 bg-white text-[#1f1a14] flex items-center justify-center gap-3 text-[15px] font-semibold active:scale-[0.985] transition disabled:opacity-40"
                  >
                    <HandHelping className="w-6 h-6" strokeWidth={1.7} aria-hidden /> Decidir com o atendente
                  </button>
                </section></Rise>

                {p.error && <p role="alert" className={cn('mt-4', PAPER.error)}>{p.error}</p>}

                <Rise i={3} still={still} className="pt-6">
                  <button
                    onClick={() => p.onConfirm({ method: method ?? undefined, ...(split ? { scope: whole ? 'TABLE' : 'INDIVIDUAL' } : {}) })}
                    disabled={!method || p.busy}
                    className="w-full h-14 rounded-full bg-[#1f1a14] text-white text-[14.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed active:scale-[0.98] transition"
                  >
                    {p.busy ? 'Pedindo a conta…' : method ? (individual ? 'Pedir a minha conta' : 'Pedir a conta') : 'Escolha a forma de pagamento'}
                  </button>
                </Rise>
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
