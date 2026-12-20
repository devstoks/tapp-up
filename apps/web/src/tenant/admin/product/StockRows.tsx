import { Plus, Trash2 } from 'lucide-react'
import { Button, Select } from '../../../panel/ui'
import { QtyField } from '../staff/StockParts'
import { fmtQty } from '../staff/stockFormat'
import type { StockItem } from '../staff/types'
import type { DRecipeRow } from './draft'

/**
 * Linhas "insumo + quantidade". Na ficha do produto só somam; nas opções (`signed`) cada linha escolhe se SOMA ao que o produto gasta
 * (bacon extra) ou TIRA dele (sem queijo). A quantidade é sempre positiva na tela; o sinal vai junto ao salvar.
 */
export function RowsEditor({ rows, setRows, items, keepIds, nextKey, signed, addLabel = 'Adicionar insumo' }: {
  rows: DRecipeRow[]
  setRows: (r: DRecipeRow[]) => void
  items: StockItem[]
  /** Insumos desativados que já estavam salvos continuam aparecendo (para não sumir da linha sem aviso). */
  keepIds: Set<string>
  nextKey: () => number
  signed?: boolean
  addLabel?: string
}) {
  const usable = items.filter((i) => i.active || keepIds.has(i.id))
  const byId = new Map(items.map((i) => [i.id, i]))
  const patch = (key: number, p: Partial<DRecipeRow>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...p } : r)))
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {rows.map((r) => {
          const it = byId.get(r.itemId)
          const taken = new Set(rows.filter((x) => x.key !== r.key).map((x) => x.itemId))
          return (
            <li key={r.key} className="grid grid-cols-[1fr_auto] items-start gap-2 rounded-xl border border-line bg-card p-3 sm:grid-cols-[1fr_15rem_auto]">
              <div className="min-w-0 space-y-2">
                <Select aria-label="Insumo" value={r.itemId} onChange={(e) => patch(r.key, { itemId: e.target.value, qty: undefined, initial: undefined })}>
                  <option value="">Escolha o insumo…</option>
                  {usable.filter((i) => !taken.has(i.id)).map((i) => <option key={i.id} value={i.id}>{i.name}{i.active ? '' : ' (desativado)'}</option>)}
                </Select>
                {signed && (
                  <Select aria-label="Soma ou tira" value={r.minus ? 'minus' : 'plus'} onChange={(e) => patch(r.key, { minus: e.target.value === 'minus' })}>
                    <option value="plus">Gasta a mais (soma ao produto)</option>
                    <option value="minus">Deixa de gastar (tira do produto)</option>
                  </Select>
                )}
                {it && <p className="text-sm text-muted">Em estoque: {fmtQty(it.balance, it.unit)}</p>}
              </div>
              <div className="order-3 col-span-2 sm:order-2 sm:col-span-1">
                {it
                  ? <QtyField key={`${r.key}-${r.itemId}`} unit={it.unit} initial={r.initial} label={`quantidade de ${it.name}`} onChange={(n) => patch(r.key, { qty: n })} />
                  : <p className="rounded-xl bg-soft px-3 py-2.5 text-sm text-muted">Escolha o insumo para informar a quantidade.</p>}
              </div>
              <Button type="button" variant="ghost" aria-label={`Remover ${it?.name ?? 'linha'}`} className="order-2 sm:order-3" onClick={() => setRows(rows.filter((x) => x.key !== r.key))}><Trash2 className="size-5" aria-hidden /></Button>
            </li>
          )
        })}
      </ul>
      <Button type="button" small onClick={() => setRows([...rows, { key: nextKey(), itemId: '', qty: undefined }])}><Plus className="size-4" aria-hidden /> {addLabel}</Button>
    </div>
  )
}
