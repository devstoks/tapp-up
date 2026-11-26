import { Minus, Plus } from 'lucide-react'
import { useState } from 'react'
import { brl } from '../../lib/format'
import { Button, Modal, Textarea, cx } from '../../panel/ui'
import type { MenuProduct, OptionGroup } from '../types'
import { optionsProblem, unitPrice } from './cart'

/** Quantidade com − e +. Os botões têm 44 px: dedo no celular, não ponteiro de mouse. */
export function Stepper({ value, onChange, min = 1, max = 99, label }: { value: number; onChange: (n: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="inline-flex items-center rounded-xl border border-line bg-card" role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label="Diminuir" className="grid size-11 place-items-center rounded-l-xl text-ink hover:bg-soft disabled:text-muted/40"><Minus className="size-4" /></button>
      <span className="w-10 text-center font-semibold tabular-nums" aria-live="polite">{value}</span>
      <button type="button" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label="Aumentar" className="grid size-11 place-items-center rounded-r-xl text-ink hover:bg-soft disabled:text-muted/40"><Plus className="size-4" /></button>
    </div>
  )
}

function groupHint(g: OptionGroup): string {
  if (g.minSelect >= 1) return g.maxSelect === 1 ? 'Obrigatório · escolha 1' : `Obrigatório · escolha de ${g.minSelect} a ${g.maxSelect}`
  return g.maxSelect === 1 ? 'Opcional · escolha 1' : `Opcional · até ${g.maxSelect}`
}

export default function ProductSheet({ product, onClose, onAdd }: { product: MenuProduct; onClose: () => void; onAdd: (quantity: number, choices: string[], note: string) => void }) {
  const [choices, setChoices] = useState<string[]>([])
  const [qty, setQty] = useState(1)
  const [note, setNote] = useState('')
  const problem = optionsProblem(product, choices)

  const toggle = (g: OptionGroup, id: string) => setChoices((cur) => {
    const has = cur.includes(id)
    const others = cur.filter((c) => !g.choices.some((x) => x.id === c))
    const mine = cur.filter((c) => g.choices.some((x) => x.id === c))
    if (g.maxSelect === 1) return has ? (g.minSelect === 0 ? others : cur) : [...others, id] // escolha única: trocar uma pela outra
    if (has) return cur.filter((c) => c !== id)
    return mine.length >= g.maxSelect ? cur : [...cur, id]
  })

  const unit = unitPrice(product, choices)
  return (
    <Modal title={product.name} onClose={onClose}>
      <div className="space-y-5">
        {product.images[0] && <img src={product.images[0]} alt="" className="aspect-[16/9] w-full rounded-2xl object-cover" />}
        {product.description && <p className="text-[15px] leading-relaxed text-muted">{product.description}</p>}

        {product.options.map((g) => {
          const picked = g.choices.filter((c) => choices.includes(c.id)).length
          const single = g.maxSelect === 1
          return (
            <fieldset key={g.id} className="space-y-2">
              <legend className="flex w-full items-baseline justify-between gap-3">
                <span className="font-display text-lg font-semibold">{g.name}</span>
                <span className={cx('text-xs', g.minSelect >= 1 && picked < g.minSelect ? 'font-medium text-bad' : 'text-muted')}>{groupHint(g)}</span>
              </legend>
              <div className="space-y-2">
                {g.choices.map((c) => {
                  const on = choices.includes(c.id)
                  const blocked = !single && !on && picked >= g.maxSelect
                  return (
                    <label key={c.id} className={cx('flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 transition', on ? 'border-brand bg-brand-soft' : 'border-line bg-card', blocked && 'cursor-not-allowed opacity-50')}>
                      <input type={single ? 'radio' : 'checkbox'} name={g.id} checked={on} disabled={blocked} onChange={() => toggle(g, c.id)} className="size-5 accent-[var(--color-brand)]" />
                      <span className="flex-1">{c.name}</span>
                      {c.priceDeltaCents !== 0 && <span className="text-sm text-muted">{c.priceDeltaCents > 0 ? '+ ' : '− '}{brl(Math.abs(c.priceDeltaCents))}</span>}
                    </label>
                  )
                })}
              </div>
            </fieldset>
          )
        })}

        <div>
          <label htmlFor="item-note" className="mb-1.5 block text-sm font-medium">Alguma observação? <span className="font-normal text-muted">(opcional)</span></label>
          <Textarea id="item-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: sem açúcar" className="min-h-20" />
        </div>

        <div className="sticky bottom-0 -mx-5 -mb-5 space-y-2 border-t border-line bg-card px-5 pb-5 pt-3">
          {problem && <p className="text-sm font-medium text-bad" role="status">{problem}</p>}
          <div className="flex items-center gap-3">
            <Stepper value={qty} onChange={setQty} label={`Quantidade de ${product.name}`} />
            <Button variant="primary" className="h-11 flex-1 text-base" disabled={!!problem} onClick={() => { onAdd(qty, choices, note); onClose() }}>
              Adicionar · {brl(unit * qty)}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
