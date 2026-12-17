import * as Dialog from '@radix-ui/react-dialog'
import { mediaAt } from '../../lib/media'
import { Check, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { brl } from '../../lib/format'
import type { MenuProduct } from '../types'
import { optionsProblem } from './cart'
import { OptionsPicker, OptionsSummary } from './OptionsPicker'
import { defaultChoices, priceBreakdown } from './options'
import { cn } from './ui/cn'
import { ProductMeta } from './ui/ProductMeta'
import { isVideo, productMedia } from './FeedSlide'

type Props = {
  product: MenuProduct | null
  onClose: () => void
  onConfirm: (product: MenuProduct, choices: string[], note: string) => void
  /** Sem mesa (cardápio aberto fora do QR) não dá para pedir: só mostra o produto. */
  canAdd: boolean
}

/**
 * Produto dentro da LISTA: fotos, descrição, personalização (cartões), resumo ao vivo, observação e
 * "Adicionar à comanda": tudo na mesma folha, sem sair da lista.
 */
export function ListProductSheet({ product, onClose, onConfirm, canAdd }: Props) {
  const [choices, setChoices] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [slide, setSlide] = useState(0)
  const galleryRef = useRef<HTMLDivElement>(null)

  useEffect(() => { setChoices(defaultChoices(product)); setNote(''); setSlide(0) }, [product?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => product?.options ?? [], [product])
  const problem = product ? optionsProblem(product, choices) : null
  const { totalCents } = product ? priceBreakdown(product, choices) : { totalCents: 0 }
  const images = product ? productMedia(product) : []

  return (
    <Dialog.Root open={!!product} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dlg-overlay fixed inset-0 z-[57] bg-black/50 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          className="dlg-sheet fixed z-[58] inset-x-0 bottom-0 mx-auto w-full max-w-[480px] h-[92dvh] flex flex-col rounded-t-[30px] bg-[#F5F1E8] text-[#1f1a14] overflow-hidden outline-none shadow-[0_-20px_60px_-20px_rgba(0,0,0,0.5)]"
        >
          <Dialog.Close asChild>
            <button aria-label="Fechar" className="absolute top-3.5 right-3.5 z-20 w-11 h-11 rounded-full bg-white/92 shadow-[0_6px_18px_-6px_rgba(0,0,0,0.5)] grid place-items-center active:scale-95 transition">
              <X className="w-5 h-5" strokeWidth={1.8} />
            </button>
          </Dialog.Close>

          <div className="flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" style={{ touchAction: 'pan-y' }}>
            {images.length > 0 && (
              <div className="relative bg-[#1f1a14]/8">
                <div
                  ref={galleryRef}
                  onScroll={(e) => { const el = e.currentTarget; setSlide(Math.round(el.scrollLeft / Math.max(1, el.clientWidth))) }}
                  className="flex overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  style={{ touchAction: 'pan-x pan-y' }}
                >
                  {images.map((src, i) => (
                    <div key={src} className="min-w-full snap-center aspect-[16/11] bg-[#1c1c18]">
                      {isVideo(src)
                        ? <video src={src} poster={mediaAt(product?.images[0], 1080)} aria-label={product ? `Vídeo: ${product.name}` : undefined} muted loop playsInline autoPlay={i === slide} preload={i === slide ? 'auto' : 'none'} className="w-full h-full object-cover" />
                        : <img src={mediaAt(src, 1080)} alt={i === 0 && product ? product.name : ''} draggable={false} className="w-full h-full object-cover" />}
                    </div>
                  ))}
                </div>
                {images.length > 1 && (
                  <div className="absolute inset-x-0 bottom-2 flex justify-center gap-1.5 pointer-events-none" aria-hidden>
                    {images.map((_, i) => <span key={i} className={cn('h-1.5 rounded-full transition-all', i === slide ? 'w-5 bg-white' : 'w-1.5 bg-white/60')} />)}
                  </div>
                )}
              </div>
            )}

            <div className={cn('px-5 pb-6', images.length > 0 ? 'pt-5' : 'pt-16')}>
              <Dialog.Title className="text-[24px] leading-[1.1] font-bold tracking-tight break-words">{product?.name}</Dialog.Title>
              {product?.description && <p className="mt-2 text-[14px] leading-relaxed text-[#1f1a14]/65">{product.description}</p>}
              <div className="mt-3 text-[20px] font-bold tabular-nums">{product ? brl(product.priceCents) : ''}</div>
              {product && <ProductMeta product={product} tone="light" className="mt-2" />}

              {product && canAdd && groups.length > 0 && (
                <div className="mt-6 flex flex-col gap-6">
                  <OptionsPicker groups={groups} value={choices} onChange={setChoices} tone="light" />
                  <OptionsSummary product={product} choices={choices} tone="light" />
                </div>
              )}
              {canAdd && (
                <div className="mt-6">
                  <label htmlFor="list-note" className="mb-1.5 block text-[13px] font-medium text-[#1f1a14]/80">Alguma observação? <span className="font-normal text-[#1f1a14]/50">(opcional)</span></label>
                  <textarea
                    id="list-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: sem açúcar" rows={2}
                    className="w-full px-4 py-3 rounded-[18px] border border-[#1f1a14]/15 bg-white text-[14px] outline-none focus:border-[#1f1a14] transition resize-none"
                  />
                </div>
              )}
            </div>
          </div>

          {canAdd && (
            <div className="px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+16px)] bg-white border-t border-[#1f1a14]/8">
              {problem && <p className="mb-2 text-center text-[12.5px] font-medium text-[#a15c00]">{problem}</p>}
              <button
                onClick={() => product && !problem && onConfirm(product, choices, note)}
                disabled={!!problem}
                className="w-full h-14 rounded-full bg-[#1f1a14] text-white text-[14.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed active:scale-[0.98] transition"
              >
                <Check className="w-4 h-4" strokeWidth={2.2} /> Adicionar à comanda · {brl(totalCents)}
              </button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
