import { Minus, PackageOpen, Plus, Trash2 } from 'lucide-react'
import { Button, Select } from '../../../panel/ui'
import type { DComp, StockProduct } from './draft'

/** Combo fixo: os produtos que vêm juntos. Cada um baixa a própria ficha técnica (× quantidade). Um nível só: combo dentro de combo não vale. */
export function ComboSection({ comps, setComps, products, selfId, nextKey, productName }: {
  comps: DComp[]
  setComps: (c: DComp[]) => void
  products: StockProduct[]
  selfId: string | null
  nextKey: () => number
  productName: string
}) {
  const choices = products.filter((p) => p.id !== selfId && p.components === 0)
  const patch = (key: number, p: Partial<DComp>) => setComps(comps.map((c) => (c.key === key ? { ...c, ...p } : c)))
  return (
    <section className="space-y-3 rounded-2xl border border-line bg-soft/30 p-4" aria-labelledby="combo-title">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand"><PackageOpen className="size-5" aria-hidden /></span>
        <div className="min-w-0">
          <h3 id="combo-title" className="font-display text-lg font-semibold">Combo: o que vem junto</h3>
          <p className="text-sm text-muted">Se {productName.trim() ? <strong className="font-medium text-ink">{productName.trim()}</strong> : 'este produto'} é um combo, escolha os produtos que fazem parte (ex.: Lanche + Batata). Cada um baixa o estoque da própria ficha técnica, além da ficha deste produto.</p>
        </div>
      </div>
      {comps.length === 0 && <p className="rounded-xl bg-soft px-3 py-3 text-sm text-muted">Não é um combo: nada além da ficha acima é baixado.</p>}
      <ul className="space-y-2.5">
        {comps.map((c) => {
          const taken = new Set(comps.filter((x) => x.key !== c.key).map((x) => x.productId))
          const n = Math.max(1, Math.min(99, parseInt(c.qty, 10) || 1))
          return (
            <li key={c.key} className="grid grid-cols-[1fr_auto] items-center gap-2 rounded-xl border border-line bg-card p-3 sm:grid-cols-[1fr_auto_auto]">
              <Select aria-label="Produto do combo" value={c.productId} onChange={(e) => patch(c.key, { productId: e.target.value })}>
                <option value="">Escolha o produto…</option>
                {choices.filter((p) => !taken.has(p.id) || p.id === c.productId).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.categoryName}{p.active ? '' : ' (fora do cardápio)'}</option>)}
              </Select>
              <div className="order-3 col-span-2 flex items-center justify-center gap-1 sm:order-2 sm:col-span-1" role="group" aria-label="Quantidade no combo">
                <Button type="button" variant="ghost" aria-label="Menos um" disabled={n <= 1} onClick={() => patch(c.key, { qty: String(n - 1) })}><Minus className="size-4" aria-hidden /></Button>
                <span className="min-w-8 text-center text-[17px] font-semibold tabular-nums" aria-live="polite">{n}</span>
                <Button type="button" variant="ghost" aria-label="Mais um" disabled={n >= 99} onClick={() => patch(c.key, { qty: String(n + 1) })}><Plus className="size-4" aria-hidden /></Button>
              </div>
              <Button type="button" variant="ghost" aria-label="Remover do combo" className="order-2 sm:order-3" onClick={() => setComps(comps.filter((x) => x.key !== c.key))}><Trash2 className="size-5" aria-hidden /></Button>
            </li>
          )
        })}
      </ul>
      <Button type="button" small onClick={() => setComps([...comps, { key: nextKey(), productId: '', qty: '1' }])}><Plus className="size-4" aria-hidden /> Adicionar produto ao combo</Button>
    </section>
  )
}
