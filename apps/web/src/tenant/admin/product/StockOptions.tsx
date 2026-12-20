import { ChevronDown, ListPlus } from 'lucide-react'
import { useState } from 'react'
import { brl } from '../../../lib/format'
import { Input, Select, cx } from '../../../panel/ui'
import type { StockItem } from '../staff/types'
import type { DGroup, DOptStock, StockProduct } from './draft'
import { RowsEditor } from './StockRows'

export const emptyOptStock = (): DOptStock => ({ scalePct: '', usesProductId: '', rows: [] })

/** Já diz alguma coisa de estoque? (nada preenchido = a opção não baixa nada, como sempre foi) */
export const optDefined = (o: DOptStock | undefined): boolean => !!o && (o.rows.length > 0 || !!o.usesProductId || (o.scalePct.trim() !== '' && Number(o.scalePct.replace(',', '.')) !== 100))

/** Frase curta do que a opção faz, para o cartão fechado. */
function summary(o: DOptStock | undefined, items: Map<string, StockItem>, products: Map<string, StockProduct>): string {
  if (!optDefined(o)) return 'Não gasta estoque'
  const parts: string[] = []
  if (o!.scalePct.trim() !== '' && Number(o!.scalePct) !== 100) parts.push(`${o!.scalePct}% da ficha`)
  if (o!.usesProductId) parts.push(`usa a ficha de ${products.get(o!.usesProductId)?.name ?? 'outro produto'}`)
  const rows = o!.rows.filter((r) => r.itemId)
  if (rows.length) parts.push(rows.map((r) => `${r.minus ? '−' : '+'} ${items.get(r.itemId)?.name ?? 'insumo'}`).join(', '))
  return parts.join(' · ')
}

/**
 * "Gasto de cada opção": adicional (bacon extra soma 30 g de bacon), retirada (sem queijo tira o queijo), troca (as duas coisas),
 * tamanho (Grande gasta 150% da ficha) e bebida de combo (usa a ficha de outro produto). Opção sem nada preenchido não baixa estoque.
 */
export function OptionStockSection({ groups, stock, setStock, items, savedIds, products, selfId, nextKey }: {
  groups: DGroup[]
  stock: Record<number, DOptStock>
  setStock: (s: Record<number, DOptStock>) => void
  items: StockItem[]
  savedIds: Set<string>
  products: StockProduct[]
  selfId: string | null
  nextKey: () => number
}) {
  const [open, setOpen] = useState<number | null>(null)
  const itemById = new Map(items.map((i) => [i.id, i]))
  const productById = new Map(products.map((p) => [p.id, p]))
  const all = groups.flatMap((g) => g.choices)
  const set = (k: number, p: Partial<DOptStock>) => setStock({ ...stock, [k]: { ...(stock[k] ?? emptyOptStock()), ...p } })
  const missing = groups.flatMap((g) => g.choices).filter((c) => c.price.trim() !== '' && !optDefined(stock[c.k])).length

  if (all.length === 0) return null
  return (
    <section className="space-y-3 rounded-2xl border border-line bg-soft/30 p-4" aria-labelledby="optstock-title">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand"><ListPlus className="size-5" aria-hidden /></span>
        <div className="min-w-0">
          <h3 id="optstock-title" className="font-display text-lg font-semibold">Gasto de cada opção</h3>
          <p className="text-sm text-muted">Adicionais, trocas e tamanhos também gastam estoque. Diga o que cada opção <strong className="font-medium text-ink">soma ou tira</strong> do que o produto já gasta. Opção sem nada preenchido não baixa estoque.</p>
        </div>
      </div>
      {missing > 0 && <p className="rounded-xl bg-warn-soft px-3 py-2.5 text-sm text-ink" role="status"><strong className="font-semibold">{missing} {missing === 1 ? 'adicional pago ainda não diz' : 'adicionais pagos ainda não dizem'} o que {missing === 1 ? 'gasta' : 'gastam'}.</strong> Um adicional pago quase sempre gasta algo (bacon extra, queijo extra…).</p>}

      {groups.map((g) => (
        <div key={g.k} className="space-y-2">
          <p className="px-1 text-sm font-semibold text-muted">{g.name.trim() || 'Grupo sem nome'}</p>
          <ul className="space-y-2">
            {g.choices.map((c) => {
              const o = stock[c.k]
              const isOpen = open === c.k
              const defined = optDefined(o)
              const warn = !defined && c.price.trim() !== ''
              return (
                <li key={c.k} className="overflow-hidden rounded-xl border border-line bg-card">
                  <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : c.k)} className="flex min-h-14 w-full items-center gap-3 px-3.5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold">{c.name.trim() || 'Opção sem nome'}{c.price.trim() ? <span className="ml-2 text-sm font-medium text-muted">+ {brl(Math.round(Number(c.price.replace(/\./g, '').replace(',', '.')) * 100) || 0)}</span> : null}</span>
                      <span className={cx('block truncate text-sm', defined ? 'text-ok' : warn ? 'text-warn' : 'text-muted')}>{warn ? 'Sem estoque definido' : summary(o, itemById, productById)}</span>
                    </span>
                    <ChevronDown className={cx('size-5 shrink-0 text-muted transition-transform', isOpen && 'rotate-180')} aria-hidden />
                  </button>
                  {isOpen && (
                    <div className="space-y-4 border-t border-line bg-soft/30 px-3.5 py-4">
                      <div>
                        <p className="mb-2 text-sm font-semibold">Insumos que esta opção soma ou tira</p>
                        <RowsEditor rows={o?.rows ?? []} setRows={(rows) => set(c.k, { rows })} items={items} keepIds={savedIds} nextKey={nextKey} signed />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="block">
                          <span className="mb-1.5 block text-sm font-semibold">Tamanho <span className="font-normal text-muted">(% da ficha do produto)</span></span>
                          <Input inputMode="numeric" placeholder="100" value={o?.scalePct ?? ''} aria-label={`Tamanho de ${c.name}`} onChange={(e) => set(c.k, { scalePct: e.target.value.replace(/[^\d]/g, '') })} />
                          <span className="mt-1 block text-xs text-muted">Ex.: Grande = 150. Vazio = 100 (o mesmo do produto).</span>
                        </label>
                        <label className="block">
                          <span className="mb-1.5 block text-sm font-semibold">Usa a ficha de outro produto</span>
                          <Select aria-label={`Produto que ${c.name} usa`} value={o?.usesProductId ?? ''} onChange={(e) => set(c.k, { usesProductId: e.target.value })}>
                            <option value="">Nenhum</option>
                            {products.filter((p) => p.id !== selfId).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.categoryName}</option>)}
                          </Select>
                          <span className="mt-1 block text-xs text-muted">Ex.: a bebida do combo gasta a ficha do suco.</span>
                        </label>
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </section>
  )
}
