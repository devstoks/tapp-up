import type { ReactNode } from 'react'
import { Package } from 'lucide-react'
import { ErrorBox, Spinner } from '../../../panel/ui'
import type { RecipeLine, StockItem } from '../staff/types'
import type { DComp, DGroup, DOptStock, DRecipeRow, StockProduct } from './draft'
import { ComboSection } from './StockCombo'
import { OptionStockSection } from './StockOptions'
import { RowsEditor } from './StockRows'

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
  /** Combo e opções (v43/v44). */
  products: StockProduct[]
  selfId: string | null
  comps: DComp[]
  setComps: (c: DComp[]) => void
  groups: DGroup[]
  optStock: Record<number, DOptStock>
  setOptStock: (s: Record<number, DOptStock>) => void
  /** Insumos desativados que já estão em alguma opção salva. */
  optSavedItemIds: Set<string>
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

/** Passo 3: o que o produto gasta do estoque: a ficha técnica, o combo (produtos que vêm junto) e o que cada opção soma ou tira. */
export default function RecipeStep({ hasStock, isOwner, loading, error, onRetry, items, saved, rows, setRows, nextKey, productName, products, selfId, comps, setComps, groups, optStock, setOptStock, optSavedItemIds }: Props) {
  if (!hasStock) return <Notice title="O estoque não está ligado">Este recurso não está ativo para a sua casa. Fale com a UPVO para controlar insumos e baixar o estoque a cada pedido.</Notice>
  if (!isOwner) return <Notice title="Só o dono monta a ficha">Peça ao dono para abrir este produto e informar quanto de cada insumo ele gasta. O que já existe continua valendo.</Notice>
  if (loading) return <Spinner label="Carregando o estoque…" />
  if (error) return <ErrorBox message={error} onRetry={onRetry} />

  const inRecipe = new Set(saved.map((l) => l.itemId))
  const hasItems = items.filter((i) => i.active).length > 0

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <p className="text-base text-muted">Quanto de cada insumo <strong className="font-medium text-ink">uma unidade</strong> deste produto gasta. A baixa acontece quando a cozinha começa a preparar o pedido.</p>
        {!hasItems ? (
          <Notice title="Cadastre os insumos primeiro">Abra Estoque › Insumos, cadastre o que você usa (café, leite, pão…) e volte aqui para montar a ficha de {productName.trim() || 'este produto'}.</Notice>
        ) : (
          <>
            {rows.length === 0 && <p className="rounded-xl bg-soft px-3 py-3 text-sm text-muted">Sem insumos: este produto não baixa estoque quando é vendido.</p>}
            <RowsEditor rows={rows} setRows={setRows} items={items} keepIds={inRecipe} nextKey={nextKey} />
          </>
        )}
      </div>
      <ComboSection comps={comps} setComps={setComps} products={products} selfId={selfId} nextKey={nextKey} productName={productName} />
      {hasItems && <OptionStockSection groups={groups} stock={optStock} setStock={setOptStock} items={items} savedIds={optSavedItemIds} products={products} selfId={selfId} nextKey={nextKey} />}
    </div>
  )
}
