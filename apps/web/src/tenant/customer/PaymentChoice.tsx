import { AnimatePresence, motion } from 'framer-motion'
import { Banknote, Check, ChevronLeft, CreditCard, QrCode, User, Users } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { brl } from '../../lib/format'
import type { BillMethod, BillScope } from './types'
import { cn } from './ui/cn'

/** Quanto cada pessoa deve (itens com o nome dela + a taxa de serviço). Só aparece quando há nomes. */
export type PersonShare = { name: string; cents: number }

type Props = {
  open: boolean
  tableNumber: string | null
  /** Total da comanda já com a taxa de serviço (0 = ainda não sei). */
  totalCents: number
  /** Valor por pessoa, quando o celular tem 2 ou mais pessoas com nome. Com isso aparece "Mesa toda ou individual". */
  shares: PersonShare[]
  busy: boolean
  error: string | null
  /** `choice` vazio = "decidir com o atendente". */
  onConfirm: (choice: { method?: BillMethod; scope?: BillScope }) => void
  onClose: () => void
}

const METHODS: { id: BillMethod; title: string; hint: string; icon: ReactNode }[] = [
  { id: 'PIX', title: 'Pix', hint: 'O atendente mostra o QR code ou a chave.', icon: <QrCode className="w-5 h-5" strokeWidth={1.8} /> },
  { id: 'DEBIT', title: 'Cartão de débito', hint: 'O atendente leva a maquininha até a mesa.', icon: <CreditCard className="w-5 h-5" strokeWidth={1.8} /> },
  { id: 'CREDIT', title: 'Cartão de crédito', hint: 'O atendente leva a maquininha até a mesa.', icon: <CreditCard className="w-5 h-5" strokeWidth={1.8} /> },
  { id: 'CASH', title: 'Dinheiro', hint: 'O atendente leva a conta e o troco.', icon: <Banknote className="w-5 h-5" strokeWidth={1.8} /> },
]

/** Linha de escolha (uma só marcada), no jeito da tela "forma de pagamento" da V1: ícone, título, apoio e marca de escolhida. */
function Choice({ icon, title, hint, active, onClick }: { icon: ReactNode; title: string; hint?: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button" role="radio" aria-checked={active} onClick={onClick}
      className={cn(
        'w-full min-h-[72px] px-4 py-3 rounded-[22px] flex items-center gap-3.5 border text-left transition active:scale-[0.985]',
        active ? 'bg-[#2A1E12] text-[#F5F1EC] border-[color:var(--menu-accent)]' : 'bg-[#1A1816] text-[#F5F1EC] border-[#2A2724]',
      )}
    >
      <span className={cn('w-12 h-12 rounded-2xl grid place-items-center flex-shrink-0', active ? 'bg-[var(--menu-accent)]/15 text-[color:var(--menu-accent)]' : 'bg-[#262320] text-[#D8D1C9]')}>{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="block text-[15.5px] font-semibold leading-tight">{title}</span>
        {hint && <span className={cn('block mt-0.5 text-[12.5px] leading-snug break-words', 'text-[#A39C94]')}>{hint}</span>}
      </span>
      <span aria-hidden className={cn('w-6 h-6 rounded-full grid place-items-center flex-shrink-0 border', active ? 'bg-[var(--menu-accent)] text-[#1A120C] border-[color:var(--menu-accent)]' : 'border-[#4A443D]')}>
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
  const split = p.shares.length >= 2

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
          className="fixed inset-0 z-[110] bg-[#0F0E0D] text-[#F5F1EC] overflow-y-auto"
        >
          <div className="mx-auto max-w-[480px] min-h-full flex flex-col px-5 pt-[calc(env(safe-area-inset-top)+16px)] pb-[calc(env(safe-area-inset-bottom)+20px)]">
            <div className="flex items-center justify-between h-10">
              <button onClick={p.onClose} disabled={p.busy} className="-ml-1 h-10 pl-1 pr-3 rounded-full text-[13.5px] font-medium text-[#A39C94] flex items-center gap-1 active:scale-95 transition disabled:opacity-40">
                <ChevronLeft className="w-5 h-5" strokeWidth={1.7} /> Voltar
              </button>
              {p.tableNumber && <span className="rounded-full bg-[#1A1816] border border-[#2A2724] px-3 py-1.5 text-[12px] font-semibold">Mesa {p.tableNumber}</span>}
            </div>

            <div className="mt-6">
              <h1 className="text-[28px] leading-[1.1] font-bold tracking-tight">Como você quer pagar?</h1>
              <p className="mt-2 text-[14px] leading-relaxed text-[#A39C94]">
                Os pedidos da mesa ficam pausados e um atendente leva a conta{p.totalCents > 0 ? <> (<strong className="font-semibold text-[#F5F1EC]">{brl(p.totalCents)}</strong>, com a taxa de serviço)</> : ''}. Se mudar de ideia, dá para voltar a pedir antes de pagar.
              </p>
            </div>

            {split && (
              <section className="mt-6" aria-label="Quem paga">
                <h2 className="mb-2.5 text-[13px] font-semibold text-[#8F887F]">Quem paga</h2>
                <div role="radiogroup" aria-label="Quem paga" className="flex flex-col gap-2.5">
                  <Choice active={scope === 'TABLE'} onClick={() => setScope('TABLE')} icon={<Users className="w-5 h-5" strokeWidth={1.8} />} title="Mesa toda" hint="Uma conta só para todo mundo." />
                  <Choice
                    active={scope === 'INDIVIDUAL'} onClick={() => setScope('INDIVIDUAL')} icon={<User className="w-5 h-5" strokeWidth={1.8} />} title="Individual"
                    hint={`Cada um paga o seu: ${p.shares.map((s) => `${s.name} ${brl(s.cents)}`).join(' · ')}.`}
                  />
                </div>
              </section>
            )}

            <section className="mt-6" aria-label="Forma de pagamento">
              <h2 className="mb-2.5 text-[13px] font-semibold text-[#8F887F]">Forma de pagamento</h2>
              <div role="radiogroup" aria-label="Forma de pagamento" className="flex flex-col gap-2.5">
                {METHODS.map((m) => <Choice key={m.id} active={method === m.id} onClick={() => setMethod(m.id)} icon={m.icon} title={m.title} hint={m.hint} />)}
              </div>
            </section>

            {p.error && <p role="alert" className="mt-4 rounded-[14px] bg-[#b3261e]/20 border border-[#ff8a80]/40 px-3 py-2 text-[13px] leading-snug text-[#ffb4a8]">{p.error}</p>}

            <div className="mt-auto pt-8">
              <button
                onClick={() => p.onConfirm({ method: method ?? undefined, ...(split ? { scope } : {}) })}
                disabled={!method || p.busy}
                className="w-full h-[54px] rounded-2xl bg-[var(--menu-accent)] text-[#1A120C] text-[15px] font-bold flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed active:scale-[0.98] transition"
              >
                {p.busy ? 'Pedindo a conta…' : method ? 'Pedir a conta' : 'Escolha a forma de pagamento'}
              </button>
              <button onClick={() => p.onConfirm(split ? { scope } : {})} disabled={p.busy} className="mt-2 w-full h-12 rounded-2xl text-[13.5px] font-medium text-[#A39C94] active:scale-[0.98] transition disabled:opacity-40">
                Decidir com o atendente
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
