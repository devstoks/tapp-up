import { motion } from 'framer-motion'
import { Check, ChevronLeft, FileText, Info, Minus, Plus, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { brl } from '../../lib/format'
import type { MenuProduct } from '../types'
import { optionsProblem } from './cart'
import { OptionsPicker } from './OptionsPicker'
import { defaultChoices, priceBreakdown } from './options'
import { cn } from './ui/cn'
import { NIGHT } from './ui/night'
import { Thumb } from './ui/Thumb'
import { useKeyboardViewport } from './ui/useKeyboardViewport'

type Props = {
  product: MenuProduct
  /** "Mesa 03", para a frase "Vai para a comanda da Mesa 03". */
  tableLabel: string | null
  onClose: () => void
  onConfirm: (choices: string[], note: string, qty: number) => void
}

const signed = (cents: number) => (cents === 0 ? 'Sem custo' : `${cents > 0 ? '+ ' : '− '}${brl(Math.abs(cents))}`)

/**
 * Escolhas → Revisão: a personalização do produto em telas cheias.
 *   1. Escolhas: grupos de opções (obrigatórios e opcionais), observação, quantidade e "Revisar escolhas  R$".
 *   2. Revisão: o que foi escolhido, o resumo do valor e "Adicionar à comanda".
 * O preço aqui é só para mostrar; quem manda no preço é o servidor (que confere o total no envio).
 */
export function ProductFlow({ product, tableLabel, onClose, onConfirm }: Props) {
  const [step, setStep] = useState<'choose' | 'review'>('choose')
  const [choices, setChoices] = useState<string[]>(() => defaultChoices(product))
  const [note, setNote] = useState('')
  const [qty, setQty] = useState(1)
  const keyboard = useKeyboardViewport()

  const problem = optionsProblem(product, choices)
  const { baseCents, totalCents: unitCents } = priceBreakdown(product, choices)
  const total = unitCents * qty
  const picked = useMemo(
    () => product.options.flatMap((g) => g.choices.filter((c) => choices.includes(c.id)).map((c) => ({ group: g.name, choice: c }))),
    [product, choices],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') (step === 'review' ? setStep('choose') : onClose()) }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [step, onClose])

  return createPortal(
    <motion.div
      role="dialog" aria-modal="true" aria-label={step === 'choose' ? `Escolhas de ${product.name}` : 'Revise seu pedido'} data-testid="product-flow" data-no-swipe
      className={cn('fixed inset-x-0 z-[57]', NIGHT.page, !keyboard && 'inset-y-0')}
      style={keyboard ? { top: keyboard.top, height: keyboard.height } : undefined}
      initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }} transition={{ duration: 0.25, ease: [0.32, 0.72, 0, 1] }}
    >
      <div className="mx-auto h-full max-w-[480px] flex flex-col">
        {step === 'choose' ? (
          <>
            <header className="flex items-center gap-3.5 px-5 pt-[calc(env(safe-area-inset-top)+20px)] pb-[18px] border-b border-[#221F1C]">
              <Thumb src={product.images[0]} name={product.name} className={cn('w-14 h-14 rounded-2xl flex-shrink-0 text-[22px]', NIGHT.photoBg)} />
              <div className="flex-1 min-w-0">
                <h1 className="text-[18px] font-bold leading-tight break-words">{product.name}</h1>
                <p className={cn('mt-0.5 text-[13px]', NIGHT.muted)}>Monte do seu jeito</p>
              </div>
              <button type="button" onClick={onClose} aria-label="Fechar" className={NIGHT.round}><X className="w-[18px] h-[18px]" strokeWidth={2.2} /></button>
            </header>

            <div className={cn('flex-1 overflow-y-auto overscroll-contain px-5 pt-5 pb-6 flex flex-col gap-6', NIGHT.noBar)} style={{ touchAction: 'pan-y' }}>
              <OptionsPicker groups={product.options} value={choices} onChange={setChoices} tone="night" />
              <div className="flex flex-col gap-2.5">
                <label htmlFor="flow-note" className="text-[16px] font-bold">Observações</label>
                <textarea
                  id="flow-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: sem açúcar, leite sem lactose" rows={3}
                  className="w-full min-h-[84px] rounded-2xl border border-[#2A2724] bg-[#1A1816] p-3.5 text-[16px] leading-snug text-[#F5F1EC] placeholder:text-[#6F6860] outline-none focus:border-[color:var(--menu-accent)] transition resize-none"
                />
              </div>
            </div>

            <footer className="px-4 pt-3.5 pb-[calc(env(safe-area-inset-bottom)+16px)] border-t border-[#221F1C] bg-[#0F0E0D]">
              {problem && <p role="status" className="mb-2.5 text-center text-[12.5px] font-medium text-[#ffd9a0]">{problem}</p>}
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-1 rounded-2xl border border-[#2A2724] bg-[#1A1816] p-1" role="group" aria-label="Quantidade">
                  <button type="button" aria-label="Diminuir quantidade" disabled={qty <= 1} onClick={() => setQty((n) => Math.max(1, n - 1))} className="w-11 h-11 grid place-items-center disabled:opacity-35 active:scale-90 transition"><Minus className="w-5 h-5" strokeWidth={2.4} /></button>
                  <span className="min-w-[22px] text-center text-[16px] font-bold tabular-nums" aria-live="polite">{qty}</span>
                  <button type="button" aria-label="Aumentar quantidade" disabled={qty >= 20} onClick={() => setQty((n) => Math.min(20, n + 1))} className="w-11 h-11 grid place-items-center disabled:opacity-35 active:scale-90 transition"><Plus className="w-5 h-5" strokeWidth={2.4} /></button>
                </div>
                <button type="button" onClick={() => setStep('review')} disabled={!!problem} className={cn(NIGHT.cta, 'flex-1 justify-between px-[18px]')}>
                  <span>Revisar escolhas</span><span className="font-extrabold tabular-nums">{brl(total)}</span>
                </button>
              </div>
            </footer>
          </>
        ) : (
          <>
            <header className="flex items-center gap-3.5 px-5 pt-[calc(env(safe-area-inset-top)+20px)] pb-[18px]">
              <button type="button" onClick={() => setStep('choose')} aria-label="Voltar às escolhas" className={NIGHT.round}><ChevronLeft className="w-[18px] h-[18px]" strokeWidth={2.2} /></button>
              <div>
                <h1 className="text-[18px] font-bold leading-tight">Revise seu pedido</h1>
                <p className={cn('text-[13px]', NIGHT.muted)}>Confira antes de adicionar à comanda</p>
              </div>
            </header>

            <div className={cn('flex-1 overflow-y-auto overscroll-contain px-5 pb-6 flex flex-col gap-3.5', NIGHT.noBar)} style={{ touchAction: 'pan-y' }}>
              <section className={cn('rounded-[22px] p-4 flex flex-col gap-3.5', NIGHT.card)}>
                <div className="flex items-center gap-3.5">
                  <Thumb src={product.images[0]} name={product.name} className={cn('w-[72px] h-[72px] rounded-[18px] flex-shrink-0 text-[26px]', NIGHT.photoBg)} />
                  <div className="flex-1 min-w-0">
                    <p className="text-[16px] font-bold leading-tight break-words">{product.name}</p>
                    <p className={cn('mt-1 text-[13px]', NIGHT.muted)}>{qty} {qty === 1 ? 'unidade' : 'unidades'}</p>
                  </div>
                  <button type="button" onClick={() => setStep('choose')} className="text-[13px] font-semibold text-[color:var(--menu-accent)] px-1 py-2">Editar</button>
                </div>
                {picked.map(({ group, choice }) => (
                  <div key={choice.id} className="flex items-center gap-3 border-t border-dashed border-[#2E2A26] pt-3.5">
                    {choice.imageUrl
                      ? <img src={choice.imageUrl} alt="" className="w-11 h-11 rounded-xl object-cover flex-shrink-0" />
                      : <span aria-hidden className={cn('w-11 h-11 rounded-xl grid place-items-center flex-shrink-0 text-[color:var(--menu-accent)]', 'bg-[#2A2420]')}><Check className="w-[18px] h-[18px]" strokeWidth={2.4} /></span>}
                    <span className="flex-1 min-w-0">
                      <span className="block text-[14px] font-semibold leading-tight break-words">{choice.name}</span>
                      <span className={cn('block text-[11.5px]', NIGHT.faint)}>{group}</span>
                    </span>
                    <span className="text-[14px] text-[#D8D1C9] tabular-nums whitespace-nowrap">{signed(choice.priceDeltaCents)}</span>
                  </div>
                ))}
                {note.trim() && (
                  <div className="flex items-start gap-2.5 rounded-[14px] bg-[#221E1B] p-3">
                    <FileText className="w-[18px] h-[18px] flex-shrink-0 mt-px text-[color:var(--menu-accent)]" strokeWidth={2} aria-hidden />
                    <span className="text-[13px] leading-snug text-[#D8D1C9] break-words min-w-0">{note.trim()}</span>
                  </div>
                )}
              </section>

              <section className={cn('rounded-[22px] p-[18px] flex flex-col gap-2.5', NIGHT.card)} aria-label="Resumo">
                <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-[color:var(--menu-accent)]">Resumo</h2>
                <div className="flex justify-between gap-3 text-[14px] text-[#D8D1C9]"><span>{product.name}</span><span className="tabular-nums whitespace-nowrap">{brl(baseCents)}</span></div>
                {picked.filter((x) => x.choice.priceDeltaCents !== 0).map(({ group, choice }) => (
                  <div key={choice.id} className="flex justify-between gap-3 text-[14px] text-[#D8D1C9]">
                    <span className="min-w-0 break-words">{group}: {choice.name}</span><span className="tabular-nums whitespace-nowrap">{signed(choice.priceDeltaCents)}</span>
                  </div>
                ))}
                {qty > 1 && (
                  <div className="flex justify-between gap-3 text-[14px] text-[#D8D1C9]"><span>{brl(unitCents)} cada × {qty}</span><span /></div>
                )}
                <div className="mt-0.5 pt-3 border-t border-[#2A2724] flex items-baseline justify-between">
                  <span className="text-[15px] font-bold">Total do item</span>
                  <span className="text-[22px] font-extrabold tabular-nums">{brl(total)}</span>
                </div>
              </section>

              <p className={cn('flex items-start gap-2.5 px-1 text-[12px] leading-snug', NIGHT.muted)}>
                <Info className="w-[18px] h-[18px] flex-shrink-0 mt-px" strokeWidth={2} aria-hidden />
                <span>Vai para a lista de novos pedidos{tableLabel ? ` da ${tableLabel}` : ''}. Você envia para a cozinha quando terminar de escolher e paga só no final.</span>
              </p>
            </div>

            <footer className="px-4 pt-3.5 pb-[calc(env(safe-area-inset-bottom)+16px)] border-t border-[#221F1C] bg-[#0F0E0D] flex gap-2.5">
              <button type="button" onClick={() => setStep('choose')} className={cn(NIGHT.ghost, 'px-[18px]')}><ChevronLeft className="w-4 h-4" strokeWidth={2.2} aria-hidden /> Editar</button>
              <button type="button" onClick={() => onConfirm(choices, note.trim(), qty)} className={cn(NIGHT.cta, 'flex-1')}>
                <Check className="w-[18px] h-[18px]" strokeWidth={2.4} aria-hidden /> Adicionar à comanda
              </button>
            </footer>
          </>
        )}
      </div>
    </motion.div>,
    document.body,
  )
}
