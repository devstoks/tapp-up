import { ClipboardCheck, Plus, Search } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, errMsg } from '../../../lib/api'
import { dateTime } from '../../../lib/format'
import { Button, Card, Empty, ErrorBox, Input, PageHeader, Select, Spinner, cx } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { useLive, useLiveLoad } from './live'
import { CountModal, ItemModal, MoveModal } from './StockDialogs'
import { GROUP_HINT, GROUP_TITLE, GroupTiles, StockCard } from './StockCards'
import { fmtDelta, fmtQty } from './stockFormat'
import { GROUPS, byUrgency, groupOf, todayYmd, type StockGroup } from './stockView'
import type { RecipeProduct, StockItem, StockList, StockMovement, StockMovementKind } from './types'

type Tab = 'items' | 'history'
const isStock = (e: { type: string }) => e.type === 'stock.updated'

/**
 * Estoque por ficha técnica. O saldo de cada insumo é a SOMA do histórico (nada de número guardado que possa discordar dele).
 * Dono: cadastra insumos, monta fichas e conta o estoque. Atendente: vê os saldos e lança entradas e perdas.
 * A baixa por venda acontece sozinha, no servidor, quando a cozinha começa a preparar o pedido.
 */
export default function Stock() {
  const { isOwner } = useCompanyAuth()
  const [tab, setTab] = useState<Tab>('items')
  const list = useLiveLoad(() => api<StockList>('/tenant/admin/stock/items'), [], isStock)
  const recipes = useLiveLoad(() => (isOwner ? api<{ products: RecipeProduct[]; withoutRecipe: number }>('/tenant/admin/stock/recipes') : Promise.resolve({ products: [] as RecipeProduct[], withoutRecipe: 0 })), [isOwner], isStock)

  const [editing, setEditing] = useState<StockItem | 'new' | null>(null)
  const [move, setMove] = useState<{ item: StockItem; kind: 'entry' | 'loss' } | null>(null)
  const [counting, setCounting] = useState(false)
  const refresh = () => { void list.reload(); void recipes.reload() }

  const items = list.data?.items ?? []
  const active = items.filter((i) => i.active)
  const withoutRecipe = recipes.data?.withoutRecipe ?? 0
  const tabs: { key: Tab; label: string; note?: number }[] = [
    { key: 'items', label: 'Insumos', note: list.data ? list.data.summary.attention + list.data.summary.soon : undefined },
    { key: 'history', label: 'Histórico' },
  ]

  return (
    <>
      <PageHeader
        title="Estoque"
        subtitle="Quanto você tem de cada insumo e quando vai precisar repor, pela média das vendas. A baixa acontece sozinha quando a cozinha começa a preparar um pedido."
        actions={isOwner && (
          <>
            <Button onClick={() => setCounting(true)} disabled={active.length === 0}><ClipboardCheck className="size-4" aria-hidden /> Contar estoque</Button>
            <Button variant="primary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> Novo insumo</Button>
          </>
        )}
      />

      <div role="tablist" aria-label="Seções do estoque" className="mb-5 inline-flex max-w-full overflow-x-auto rounded-xl bg-soft p-1">
        {tabs.map((t) => (
          <button
            key={t.key} role="tab" id={`tab-${t.key}`} aria-selected={tab === t.key} aria-controls="stock-panel" onClick={() => setTab(t.key)}
            className={cx('flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition', tab === t.key ? 'bg-card text-ink shadow-sm' : 'text-muted hover:text-ink')}
          >
            {t.label}
            {t.note ? <span className="grid min-w-5 place-items-center rounded-full bg-warn-soft px-1.5 text-[11px] font-semibold leading-5 text-warn" aria-label={`${t.note} para repor`}>{t.note}</span> : null}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="stock-panel" aria-labelledby={`tab-${tab}`}>
        {tab === 'items' && (list.loading && !list.data ? <Spinner /> : list.error && !list.data ? <ErrorBox message={list.error} onRetry={() => void list.reload()} /> : (
          <ItemsTab data={list.data!} isOwner={isOwner} withoutRecipe={withoutRecipe} onNew={() => setEditing('new')} onEdit={setEditing} onMove={(item, kind) => setMove({ item, kind })} />
        ))}
        {tab === 'history' && <HistoryTab items={items} />}
      </div>

      {editing && <ItemModal item={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={refresh} />}
      {move && <MoveModal item={move.item} kind={move.kind} onClose={() => setMove(null)} onSaved={refresh} />}
      {counting && <CountModal items={active} onClose={() => setCounting(false)} onSaved={refresh} />}
    </>
  )
}

/** Acima disto aparece a busca (com poucos insumos ela só atrapalharia). */
const SEARCH_FROM = 12
const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

function ItemsTab({ data, isOwner, withoutRecipe, onNew, onEdit, onMove }: { data: StockList; isOwner: boolean; withoutRecipe: number; onNew: () => void; onEdit: (i: StockItem) => void; onMove: (i: StockItem, k: 'entry' | 'loss') => void }) {
  const [only, setOnly] = useState<StockGroup | null>(null)
  const [q, setQ] = useState('')
  const active = useMemo(() => data.items.filter((i) => i.active), [data.items])
  const inactive = data.items.filter((i) => !i.active)
  const today = todayYmd()

  const groups = useMemo(() => {
    const by: Record<StockGroup, StockItem[]> = { out: [], now: [], soon: [], ok: [] }
    for (const i of active) by[groupOf(i)].push(i)
    for (const g of GROUPS) by[g].sort(byUrgency)
    return by
  }, [active])
  const counts = { out: groups.out.length, now: groups.now.length, soon: groups.soon.length, ok: groups.ok.length }
  const term = plain(q.trim())
  const shown = (g: StockGroup) => (only && only !== g ? [] : groups[g]).filter((i) => !term || plain(i.name).includes(term))
  const anyShown = GROUPS.some((g) => shown(g).length > 0)
  // se o filtro escolhido esvaziou (ex.: repôs o último), volta a mostrar tudo
  const onlyCount = only ? counts[only] : 1
  useEffect(() => { if (only && onlyCount === 0) setOnly(null) }, [only, onlyCount])

  if (data.items.length === 0) {
    return (
      <Empty>
        <p className="font-medium text-ink">Nenhum insumo cadastrado ainda.</p>
        <p className="mt-1">{isOwner ? 'Cadastre o que a casa compra e gasta (café, leite, copo…). Depois, ao cadastrar ou editar um produto (Cardápio), o passo “Controle de estoque” diz quanto ele usa.' : 'O dono ainda não cadastrou os insumos.'}</p>
        {isOwner && <div className="mt-4"><Button variant="primary" onClick={onNew}><Plus className="size-4" aria-hidden /> Cadastrar o primeiro insumo</Button></div>}
      </Empty>
    )
  }

  return (
    <div className="space-y-5">
      {active.length > 0 && <GroupTiles counts={counts} selected={only} onSelect={setOnly} />}
      {data.summary.negative > 0 && (
        <Card className="border-bad/40 bg-bad-soft/40">
          <p className="text-sm"><strong className="font-medium">{data.summary.negative} {data.summary.negative === 1 ? 'insumo está negativo' : 'insumos estão negativos'}.</strong> Saldo negativo é de antes da regra atual (o estoque nunca mais fica abaixo de zero). Faça uma contagem para acertar.</p>
        </Card>
      )}
      {isOwner && withoutRecipe > 0 && (
        <Card className="border-warn/40 bg-warn-soft/40">
          <p className="text-sm"><strong className="font-medium">{withoutRecipe} {withoutRecipe === 1 ? 'produto ativo ainda está' : 'produtos ativos ainda estão'} sem ficha técnica.</strong> Eles não baixam estoque quando vendidos (e por isso não entram na previsão). Abra o produto em Cardápio e use o passo “Controle de estoque”.</p>
        </Card>
      )}

      {active.length > SEARCH_FROM && (
        <label className="relative block max-w-sm">
          <span className="sr-only">Buscar insumo</span>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar insumo" className="pl-10" />
        </label>
      )}

      {active.length === 0 ? <Empty><p>Todos os insumos estão desativados.</p></Empty> : !anyShown ? (
        <Empty><p>Nenhum insumo encontrado{term ? ` para “${q.trim()}”` : ''}.</p></Empty>
      ) : (
        <div className="space-y-7">
          {GROUPS.map((g) => {
            const list = shown(g)
            if (list.length === 0) return null
            return (
              <section key={g} aria-labelledby={`grp-${g}`}>
                <h2 id={`grp-${g}`} className="mb-2.5 flex flex-wrap items-baseline gap-x-2 font-display text-lg font-semibold">
                  {GROUP_TITLE(g)} <span className="font-sans text-sm font-normal text-muted">{list.length} · {GROUP_HINT(g)}</span>
                </h2>
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] gap-3" aria-label={GROUP_TITLE(g)}>
                  {list.map((i) => <StockCard key={i.id} item={i} today={today} isOwner={isOwner} onMove={onMove} onEdit={onEdit} />)}
                </ul>
              </section>
            )
          })}
        </div>
      )}

      {active.length > 0 && (
        <p className="text-xs text-muted">
          A barra mostra quanto você tem frente a 14 dias de vendas (ou o dobro do mínimo); o risquinho é o mínimo. A previsão usa a média diária das vendas dos últimos 14 dias (ou desde a primeira venda do insumo): não considera feriado, promoção nem o prazo de entrega do fornecedor.
        </p>
      )}

      {inactive.length > 0 && (
        <details className="rounded-2xl border border-line bg-card">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Desativados ({inactive.length})</summary>
          <ul className="divide-y divide-line border-t border-line">
            {inactive.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 truncate text-muted">{i.name} · {fmtQty(i.balance, i.unit)}</span>
                {isOwner && <Button small onClick={() => onEdit(i)}>Reativar</Button>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

const KIND_LABEL: Record<StockMovementKind, string> = { ENTRY: 'Entrada', LOSS: 'Perda', COUNT: 'Contagem', CONSUMPTION: 'Baixa do pedido' }
const PAGE = 30

function HistoryTab({ items }: { items: StockItem[] }) {
  const [itemId, setItemId] = useState('')
  const [kind, setKind] = useState('')
  const [rows, setRows] = useState<StockMovement[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)
  const rowsRef = useRef(rows)
  useEffect(() => { rowsRef.current = rows })
  const { subscribe } = useLive()

  const query = useCallback((offset: number, limit: number) => {
    const q = new URLSearchParams({ limit: String(limit), offset: String(offset) })
    if (itemId) q.set('itemId', itemId)
    if (kind) q.set('kind', kind)
    return api<{ movements: StockMovement[]; total: number }>(`/tenant/admin/stock/movements?${q}`)
  }, [itemId, kind])

  /** Recarrega do começo, mantendo quantas linhas a pessoa já tinha aberto (até 200). */
  const reload = useCallback(async (keep = false) => {
    const mine = ++seq.current
    setLoading(true)
    try {
      const r = await query(0, keep ? Math.min(200, Math.max(PAGE, rowsRef.current.length)) : PAGE)
      if (mine !== seq.current) return
      setRows(r.movements); setTotal(r.total); setError(null)
    } catch (e) { if (mine === seq.current) setError(errMsg(e)) } finally { if (mine === seq.current) setLoading(false) }
  }, [query])

  useEffect(() => { void reload() }, [reload])
  useEffect(() => subscribe((e) => { if (e.type === 'resync' || isStock(e)) void reload(true) }), [subscribe, reload])

  async function more() {
    const mine = ++seq.current
    setLoading(true)
    try {
      const r = await query(rows.length, PAGE)
      if (mine !== seq.current) return
      setRows((x) => [...x, ...r.movements]); setTotal(r.total)
    } catch (e) { setError(errMsg(e)) } finally { if (mine === seq.current) setLoading(false) }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm"><span className="mb-1 block font-medium">Insumo</span>
          <Select value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="">Todos</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}{i.active ? '' : ' (desativado)'}</option>)}
          </Select>
        </label>
        <label className="block text-sm"><span className="mb-1 block font-medium">Tipo</span>
          <Select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Todos</option>
            {(Object.keys(KIND_LABEL) as StockMovementKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </Select>
        </label>
      </div>

      {error && rows.length === 0 ? <ErrorBox message={error} onRetry={() => void reload()} /> : loading && rows.length === 0 ? <Spinner /> : rows.length === 0 ? (
        <Empty><p>Nada registrado ainda{itemId || kind ? ' com esses filtros' : ''}. Entradas, perdas, contagens e baixas das vendas aparecem aqui.</p></Empty>
      ) : (
        <>
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card" aria-label="Histórico do estoque">
            {rows.map((m) => (
              <li key={m.id} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 px-4 py-3">
                <p className="min-w-0 font-medium"><span className="truncate">{m.kind === 'CONSUMPTION' ? `Baixa do pedido ${m.orderNumber ?? ''}`.trim() : KIND_LABEL[m.kind]}</span> <span className="font-normal text-muted">· {m.itemName}</span></p>
                <p className={cx('text-right font-semibold tabular-nums', m.kind === 'ENTRY' && 'text-ok', m.kind === 'LOSS' && 'text-bad')}>{m.kind === 'COUNT' && m.qty === 0 ? 'Bateu' : fmtDelta(m.qty, m.unit)}</p>
                <p className="col-span-2 text-xs text-muted">{dateTime(m.createdAt)}{m.createdByName ? ` · ${m.createdByName}` : ''}</p>
                {m.note && <p className="col-span-2 mt-1 rounded-lg bg-soft px-2.5 py-1.5 text-sm">{m.note}</p>}
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-3 text-sm text-muted">
            <span>Mostrando {rows.length} de {total}</span>
            {rows.length < total && <Button small onClick={() => void more()} loading={loading}>Mostrar mais</Button>}
          </div>
        </>
      )}
    </div>
  )
}
