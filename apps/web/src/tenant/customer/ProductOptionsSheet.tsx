import * as Dialog from '@radix-ui/react-dialog'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronLeft, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { brl } from '../../lib/format'
import type { MenuProduct } from '../types'
import { optionsProblem } from './cart'
import { OptionsPicker, OptionsSummary } from './OptionsPicker'
import { defaultChoices, priceBreakdown } from './options'
import { cn } from './ui/cn'
import { Thumb } from './ui/Thumb'

type Props = {
  product: MenuProduct | null
  onClose: () => void
  onConfirm: (product: MenuProduct, choices: string[], note: string) => void
}

/**
 * Personalização no Feed: escolha das opções → resumo (com observação) → adicionar. Estilo escuro, como o Feed.
 * Mesmo motor de regras da Lista (OptionsPicker).
 */
export function ProductOptionsSheet({ product, onClose, onConfirm }: Props) {
  const [choices, setChoices] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [step, setStep] = useState<'choose' | 'review'>('choose')

  useEffect(() => { setChoices(defaultChoices(product)); setNote(''); setStep('choose') }, [product?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => product?.options ?? [], [product])
  const problem = product ? optionsProblem(product, choices) : null
  const { totalCents } = product ? priceBreakdown(product, choices) : { totalCents: 0 }

  return (
    <Dialog.Root open={!!product} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dlg-overlay fixed inset-0 z-[57] bg-black/60 backdrop-blur-md" />
        <Dialog.Content
          aria-describedby={undefined}
          className="dlg-sheet fixed z-[58] inset-x-0 bottom-0 mx-auto w-full max-w-[480px] h-[92dvh] flex flex-col rounded-t-[30px] bg-[#1c120a]/96 backdrop-blur-xl border border-white/15 text-white outline-none"
        >
          <div className="flex items-center gap-3 px-5 pt-5 pb-3">
            {product?.images[0] && <Thumb src={product.images[0]} name={product.name} className="w-14 h-14 rounded-2xl flex-shrink-0" />}
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-[20px] leading-tight font-bold tracking-tight break-words">{product?.name}</Dialog.Title>
              <p className="mt-0.5 text-[12.5px] text-white/60">{step === 'choose' ? 'Monte do seu jeito.' : 'Confira antes de adicionar.'}</p>
            </div>
            <Dialog.Close asChild>
              <button aria-label="Fechar" className="flex-shrink-0 w-11 h-11 rounded-full border border-white/25 grid place-items-center text-white/85 active:scale-95 transition"><X className="w-[18px] h-[18px]" strokeWidth={1.8} /></button>
            </Dialog.Close>
          </div>

          <div className="flex-1 overflow-y-auto px-5 pt-2 pb-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {step === 'choose' ? (
              <OptionsPicker groups={groups} value={choices} onChange={setChoices} tone="dark" />
            ) : product && (
              <div className="flex flex-col gap-4">
                <OptionsSummary product={product} choices={choices} tone="dark" />
                <div>
                  <label htmlFor="opt-note" className="mb-1.5 block text-[13px] font-medium text-white/80">Alguma observação? <span className="font-normal text-white/50">(opcional)</span></label>
                  <textarea
                    id="opt-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: sem açúcar" rows={2}
                    className="w-full px-4 py-3 rounded-[18px] border border-white/20 bg-white/[0.06] text-[14px] text-white placeholder:text-white/40 outline-none focus:border-white/50 transition resize-none"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+16px)] border-t border-white/10 bg-black/20">
            <AnimatePresence>
              {step === 'choose' && problem && (
                <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mb-2 text-center text-[12.5px] text-[#ffd9a0]">
                  {problem}
                </motion.p>
              )}
            </AnimatePresence>
            <div className="flex items-center gap-3">
              {step === 'review' && (
                <button onClick={() => setStep('choose')} aria-label="Voltar e editar as escolhas" className="flex-shrink-0 h-12 px-4 rounded-full border border-white/35 text-[13.5px] font-medium flex items-center gap-1 active:scale-95 transition">
                  <ChevronLeft className="w-4 h-4" strokeWidth={1.8} /> Editar
                </button>
              )}
              {step === 'choose' && (
                <div className="flex-shrink-0 leading-tight">
                  <div className="text-[10.5px] uppercase tracking-wider text-white/50">Total</div>
                  <div className="text-[19px] font-bold tabular-nums">{brl(totalCents)}</div>
                </div>
              )}
              {step === 'choose' ? (
                <button
                  onClick={() => setStep('review')}
                  disabled={!!problem}
                  className={cn('flex-1 h-12 rounded-full text-[14.5px] font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition', problem ? 'bg-white/20 text-white/55 cursor-not-allowed' : 'bg-[#F5F1E8] text-[#1f1a14]')}
                >
                  Revisar escolhas
                </button>
              ) : (
                <button onClick={() => product && !problem && onConfirm(product, choices, note)} className="flex-1 h-12 rounded-full bg-[#F5F1E8] text-[#1f1a14] text-[14.5px] font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition">
                  <Check className="w-4 h-4" strokeWidth={2.2} /> Adicionar à comanda
                </button>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
