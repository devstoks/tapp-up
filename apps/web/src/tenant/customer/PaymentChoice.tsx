import { AnimatePresence, motion } from 'framer-motion'
import { Banknote, Check, ChevronLeft, CreditCard, HandHelping, QrCode, User, Users } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { brl } from '../../lib/format'
import type { BillMethod, BillScope } from './types'
import { cn } from './ui/cn'
import { PAPER } from './ui/paper'

/** A parte deste celular na conta: de quem é (os nomes das pessoas dele) e quanto dá, já com a taxa de serviço. */
export type MyShare = { label: string; cents: number }

type Props = {
  open: boolean
  tableNumber: string | null
  /** Total da comanda já com a taxa de serviço (0 = ainda não sei). */
  totalCents: number
  /** A mesa tem 2 ou mais pessoas: aparece "Mesa toda ou só a minha parte". */
  canSplit: boolean
  /** O que é "a minha parte" (itens das pessoas deste celular + serviço). */
  mine: MyShare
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
  { id: 'PIX', title: 'Pix', icon: <QrCode className="w-8 h-8" strokeWidth={1.6} />, leaf: 'rounded-tl-[64px] rounded-tr-[20px] rounded-bl-[20px] rounded-br-[10px]' },
  { id: 'DEBIT', title: 'Débito', icon: <CreditCard className="w-8 h-8" strokeWidth={1.6} />, leaf: 'rounded-tr-[64px] rounded-tl-[20px] rounded-br-[20px] rounded-bl-[10px]' },
  { id: 'CREDIT', title: 'Crédito', icon: <CreditCard className="w-8 h-8" strokeWidth={1.6} />, leaf: 'rounded-bl-[64px] rounded-tl-[20px] rounded-br-[20px] rounded-tr-[10px]' },
  { id: 'CASH', title: 'Dinheiro', icon: <Banknote className="w-8 h-8" strokeWidth={1.6} />, leaf: 'rounded-br-[64px] rounded-tr-[20px] rounded-bl-[20px] rounded-tl-[10px]' },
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
        'relative aspect-square w-full border flex flex-col items-center justify-center gap-2.5 transition active:scale-[0.97]',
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

/** Linha de escolha (uma só marcada), no jeito da tela "forma de pagamento" da V1: ícone, título, apoio e marca de escolhida. */
function Choice({ icon, title, hint, active, onClick }: { icon: ReactNode; title: string; hint?: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button" role="radio" aria-checked={active} onClick={onClick}
      className={cn(
        'w-full min-h-[72px] px-4 py-3 rounded-[22px] flex items-center gap-3.5 border text-left transition active:scale-[0.985]',
        active ? 'bg-[#1f1a14] text-[#F5F1E8] border-[#1f1a14] shadow-[0_14px_30px_-16px_rgba(31,26,20,0.7)]' : 'bg-white text-[#1f1a14] border-[#1f1a14]/12',
      )}
    >
      <span className={cn('w-12 h-12 rounded-2xl grid place-items-center flex-shrink-0', active ? 'bg-white/12 text-[#F5F1E8]' : 'bg-[#F5F1E8] text-[#1f1a14]')}>{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="block text-[15.5px] font-semibold leading-tight">{title}</span>
        {hint && <span className={cn('block mt-0.5 text-[12.5px] leading-snug break-words', active ? 'text-white/65' : 'text-[#1f1a14]/55')}>{hint}</span>}
      </span>
      <span aria-hidden className={cn('w-6 h-6 rounded-full grid place-items-center flex-shrink-0 border', active ? 'bg-white text-[#1f1a14] border-white' : 'border-[#1f1a14]/25')}>
        {active && <Check className="w-3.5 h-3.5" strokeWidth={2.8} />}
      </span>
    </button>
  )
}

/**
 * "Encerrar a comanda": antes de pedir a conta o cliente diz como prefere pagar (e, com 2+ pessoas, se é a mesa toda ou cada um o seu).
 * É só um aviso: o atendente leva a coisa certa (maquininha, QR do Pix, troco) e registra o pagamento de verdade.
 */
export function PaymentChoice(p: Props) {
  const [method, setMethod] = useState<BillMethod | null>(null)
  const [scope, setScope] = useState<BillScope>('TABLE')
  const split = p.canSplit && p.mine.cents > 0
  const individual = split && scope === 'INDIVIDUAL'

  useEffect(() => { if (p.open) { setMethod(null); setScope('TABLE') } }, [p.open])
  useEffect(() => {
    if (!p.open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !p.busy) p.onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [p.open, p.busy, p.onClose]) // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <AnimatePresence>
      {p.open && (
        <motion.div
          data-no-swipe role="dialog" aria-modal="true" aria-label="Como você quer pagar?"
          initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }} transition={{ duration: 0.3, ease: [0.32, 0.72, 0, 1] }}
          className="fixed inset-0 z-[110] bg-white text-[#1f1a14] overflow-y-auto"
        >
          <div className="mx-auto max-w-[480px] min-h-full flex flex-col px-5 pt-[calc(env(safe-area-inset-top)+16px)] pb-[calc(env(safe-area-inset-bottom)+20px)]">
            <div className="flex items-center justify-between h-10">
              <button onClick={p.onClose} disabled={p.busy} className="-ml-1 h-10 pl-1 pr-3 rounded-full text-[13.5px] font-medium text-[#1f1a14]/70 flex items-center gap-1 active:scale-95 transition disabled:opacity-40">
                <ChevronLeft className="w-5 h-5" strokeWidth={1.7} /> Voltar
              </button>
              {p.tableNumber && <span className={PAPER.chip}>Mesa {p.tableNumber}</span>}
            </div>

            <h1 className="mt-5 text-[28px] leading-[1.1] font-bold tracking-tight">Como você quer pagar?</h1>
            <p className={cn('mt-3 text-[14px] leading-relaxed', PAPER.muted)}>
              {individual ? (
                <>Um atendente vai até você cobrar <strong className="font-semibold text-[#1f1a14]">a sua parte ({brl(p.mine.cents)})</strong>. Quem está na mesa continua pedindo normalmente.</>
              ) : (
                <>Os pedidos da mesa ficam pausados e um atendente leva a conta{p.totalCents > 0 ? <> (<strong className="font-semibold text-[#1f1a14]">{brl(p.totalCents)}</strong>, com a taxa de serviço)</> : ''}. Se mudar de ideia, dá para voltar a pedir antes de pagar.</>
              )}
            </p>

            {split && (
              <section className="mt-6" aria-label="O que pagar">
                <h2 className={cn('mb-2.5 text-[13px] font-semibold', PAPER.faint)}>O que pagar</h2>
                <div role="radiogroup" aria-label="O que pagar" className="flex flex-col gap-2.5">
                  <Choice active={scope === 'TABLE'} onClick={() => setScope('TABLE')} icon={<Users className="w-5 h-5" strokeWidth={1.8} />} title="Mesa toda" hint={`Uma conta só para todo mundo${p.totalCents > 0 ? ` (${brl(p.totalCents)})` : ''}. Os pedidos ficam pausados.`} />
                  <Choice
                    active={scope === 'INDIVIDUAL'} onClick={() => setScope('INDIVIDUAL')} icon={<User className="w-5 h-5" strokeWidth={1.8} />} title="Só a minha parte"
                    hint={`${p.mine.label}: ${brl(p.mine.cents)}. A mesa continua aberta para os outros.`}
                  />
                </div>
              </section>
            )}

            <section className="mt-6" aria-label="Forma de pagamento">
              <h2 className="mb-3 text-[13px] font-semibold text-[#1f1a14]/55">Forma de pagamento</h2>
              <div role="radiogroup" aria-label="Forma de pagamento" className="grid grid-cols-2 gap-2.5">
                {METHODS.map((m) => <Leaf key={m.id} active={method === m.id} onClick={() => setMethod(m.id)} icon={m.icon} title={m.title} leaf={m.leaf} />)}
              </div>
              <p className={cn('mt-2.5 min-h-[1.25rem] text-center text-[12.5px] leading-snug', PAPER.muted)} aria-live="polite">{method ? METHOD_HINT[method] : 'Toque em uma das opções.'}</p>
              <button
                type="button"
                onClick={() => p.onConfirm(split ? { scope } : {})}
                disabled={p.busy}
                className="mt-2 w-full min-h-[64px] px-4 rounded-[22px] border border-dashed border-[#1f1a14]/30 bg-white text-[#1f1a14] flex items-center justify-center gap-3 text-[15px] font-semibold active:scale-[0.985] transition disabled:opacity-40"
              >
                <HandHelping className="w-6 h-6" strokeWidth={1.7} aria-hidden /> Decidir com o atendente
              </button>
            </section>

            {p.error && <p role="alert" className={cn('mt-4', PAPER.error)}>{p.error}</p>}

            <div className="mt-auto pt-8">
              <button
                onClick={() => p.onConfirm({ method: method ?? undefined, ...(split ? { scope } : {}) })}
                disabled={!method || p.busy}
                className="w-full h-14 rounded-full bg-[#1f1a14] text-white text-[14.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed active:scale-[0.98] transition"
              >
                {p.busy ? 'Pedindo a conta…' : method ? (individual ? 'Pedir a minha conta' : 'Pedir a conta') : 'Escolha a forma de pagamento'}
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
