import type { ReactNode } from 'react'
import { Package, Plus, Trash2 } from 'lucide-react'
import { Button, ErrorBox, Select, Spinner } from '../../../panel/ui'
import { QtyField } from '../staff/StockParts'
import { fmtQty } from '../staff/stockFormat'
import type { RecipeLine, StockItem } from '../staff/types'
import type { DRecipeRow } from './draft'

type Props = {
  hasStock: boolean
  isOwner: boolean
  loading: boolean
  error: string | null
  onRetry: () => void
  items: StockItem[]
  /** Insumos que já estavam na ficha salva (um desativado só aparece se já fazia parte dela). */
  saved: RecipeLine[]
  rows: DRecipeRow[]
  setRows: (r: DRecipeRow[]) => void
  nextKey: () => number
  productName: string
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-md rounded-2xl border border-line bg-soft/60 px-5 py-8 text-center">
      <Package className="mx-auto size-8 text-muted" aria-hidden />
      <p className="mt-3 font-display text-lg font-semibold">{title}</p>
      <p className="mt-1 text-sm text-muted">{children}</p>
    </div>
  )
}

/** Passo 3: quanto de cada insumo (do estoque que já existe) uma unidade do produto gasta. É a ficha técnica. */
export default function RecipeStep({ hasStock, isOwner, loading, error, onRetry, items, saved, rows, setRows, nextKey, productName }: Props) {
  if (!hasStock) return <Notice title="O estoque não está ligado">Este recurso não está ativo para a sua casa. Fale com a UPVO para controlar insumos e baixar o estoque a cada pedido.</Notice>
  if (!isOwner) return <Notice title="Só o dono monta a ficha">Peça ao dono para abrir este produto e informar quanto de cada insumo ele gasta. O que já existe continua valendo.</Notice>
  if (loading) return <Spinner label="Carregando o estoque…" />
  if (error) return <ErrorBox message={error} onRetry={onRetry} />

  const inRecipe = new Set(saved.map((l) => l.itemId))
  const usable = items.filter((i) => i.active || inRecipe.has(i.id))
  const byId = new Map(items.map((i) => [i.id, i]))
  const patch = (key: number, p: Partial<DRecipeRow>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...p } : r)))

  return (
    <div className="space-y-4">
      <p className="text-base text-muted">Quanto de cada insumo <strong className="font-medium text-ink">uma unidade</strong> deste produto gasta. A baixa acontece quando a cozinha começa a preparar o pedido.</p>
      {items.filter((i) => i.active).length === 0 ? (
        <Notice title="Cadastre os insumos primeiro">Abra Estoque › Insumos, cadastre o que você usa (café, leite, pão…) e volte aqui para montar a ficha de {productName.trim() || 'este produto'}.</Notice>
      ) : (
        <>
          {rows.length === 0 && <p className="rounded-xl bg-soft px-3 py-3 text-sm text-muted">Sem insumos: este produto não baixa estoque quando é vendido.</p>}
          <ul className="space-y-3">
            {rows.map((r) => {
              const it = byId.get(r.itemId)
              const taken = new Set(rows.filter((x) => x.key !== r.key).map((x) => x.itemId))
              return (
                <li key={r.key} className="grid grid-cols-[1fr_auto] items-start gap-2 rounded-xl border border-line bg-card p-3 sm:grid-cols-[1fr_15rem_auto]">
                  <div className="min-w-0">
                    <Select aria-label="Insumo" value={r.itemId} onChange={(e) => patch(r.key, { itemId: e.target.value, qty: undefined, initial: undefined })}>
                      <option value="">Escolha o insumo…</option>
                      {usable.filter((i) => !taken.has(i.id)).map((i) => <option key={i.id} value={i.id}>{i.name}{i.active ? '' : ' (desativado)'}</option>)}
                    </Select>
                    {it && <p className="mt-1.5 text-sm text-muted">Em estoque: {fmtQty(it.balance, it.unit)}</p>}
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
          <Button type="button" small onClick={() => setRows([...rows, { key: nextKey(), itemId: '', qty: undefined }])}><Plus className="size-4" aria-hidden /> Adicionar insumo</Button>
        </>
      )}
    </div>
  )
}
