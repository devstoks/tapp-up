import { AlertTriangle, ArrowDownToLine, ClipboardCheck, ClipboardList, PackageMinus, Plus, RotateCcw, Search, ShoppingCart, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, errMsg } from '../../../lib/api'
import { dateTime } from '../../../lib/format'
import { Button, Empty, ErrorBox, Input, Select, Spinner, cx } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { useLive, useLiveLoad } from './live'
import { CountModal, ItemModal, MoveModal } from './StockDialogs'
import { MarginsTab, ReportTab, ShoppingTab } from './StockMore'
import { GROUP_DOT, GROUP_HINT, GROUP_TITLE, GroupTiles, StockCard } from './StockCards'
import { fmtDelta, fmtQty } from './stockFormat'
import { GROUPS, byUrgency, groupOf, todayYmd, type StockGroup } from './stockView'
import { LOSS_LABEL, type RecipeProduct, type StockItem, type StockList, type StockMovement, type StockMovementKind } from './types'

type Tab = 'items' | 'history' | 'shopping' | 'margins' | 'report'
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
  const recipes = useLiveLoad(() => (isOwner ? api<{ products: RecipeProduct[]; withoutRecipe: number; optionsWithoutStock?: number }>('/tenant/admin/stock/recipes') : Promise.resolve({ products: [] as RecipeProduct[], withoutRecipe: 0, optionsWithoutStock: 0 })), [isOwner], isStock)

  const [editing, setEditing] = useState<StockItem | 'new' | null>(null)
  const [move, setMove] = useState<{ item: StockItem; kind: 'entry' | 'loss' } | null>(null)
  const [counting, setCounting] = useState(false)
  const refresh = () => { void list.reload(); void recipes.reload() }

  const items = list.data?.items ?? []
  const active = items.filter((i) => i.active)
  const withoutRecipe = recipes.data?.withoutRecipe ?? 0
  const optionsWithoutStock = recipes.data?.optionsWithoutStock ?? 0
  const tabs: { key: Tab; label: string; note?: number }[] = [
    { key: 'items', label: 'Insumos', note: list.data ? list.data.summary.attention + list.data.summary.soon : undefined },
    { key: 'history', label: 'Histórico' },
    ...(isOwner ? [{ key: 'shopping' as const, label: 'Compras' }, { key: 'margins' as const, label: 'Margens' }, { key: 'report' as const, label: 'Relatório' }] : []),
  ]

  return (
    <>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <h1 className="text-[28px] font-bold leading-tight sm:text-4xl">Estoque</h1>
          <p className="mt-1.5 text-[15px] leading-snug text-muted">Quanto você tem de cada insumo e quando vai precisar repor, pela média das vendas. A baixa acontece sozinha quando a cozinha começa a preparar um pedido.</p>
        </div>
        {isOwner && (
          <div className="flex flex-wrap gap-2.5">
            <Button onClick={() => setCounting(true)} disabled={active.length === 0}><ClipboardCheck className="size-4" aria-hidden /> Contar estoque</Button>
            <Button variant="primary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> Novo insumo</Button>
          </div>
        )}
      </header>

      <div role="tablist" aria-label="Seções do estoque" className="mb-5 inline-flex max-w-full gap-1.5 overflow-x-auto rounded-full bg-soft p-1 [scrollbar-width:none]">
        {tabs.map((t) => (
          <button
            key={t.key} role="tab" id={`tab-${t.key}`} aria-selected={tab === t.key} aria-controls="stock-panel" onClick={() => setTab(t.key)}
            className={cx('flex min-h-10 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-semibold transition', tab === t.key ? 'bg-card text-ink shadow-[var(--adm-shadow)]' : 'text-muted hover:text-ink')}
          >
            {t.label}
            {t.note ? <span className="grid min-w-5 place-items-center rounded-full bg-warn-soft px-1.5 text-[11px] font-semibold leading-5 text-warn" aria-label={`${t.note} para repor`}>{t.note}</span> : null}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="stock-panel" aria-labelledby={`tab-${tab}`}>
        {tab === 'items' && (list.loading && !list.data ? <Spinner /> : list.error && !list.data ? <ErrorBox message={list.error} onRetry={() => void list.reload()} /> : (
          <ItemsTab data={list.data!} isOwner={isOwner} withoutRecipe={withoutRecipe} optionsWithoutStock={optionsWithoutStock} onNew={() => setEditing('new')} onEdit={setEditing} onMove={(item, kind) => setMove({ item, kind })} />
        ))}
        {tab === 'history' && <HistoryTab items={items} />}
        {isOwner && tab === 'shopping' && <ShoppingTab />}
        {isOwner && tab === 'margins' && <MarginsTab />}
        {isOwner && tab === 'report' && <ReportTab />}
      </div>

      {editing && <ItemModal item={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={refresh} />}
      {move && <MoveModal item={move.item} kind={move.kind} onClose={() => setMove(null)} onSaved={refresh} />}
      {counting && <CountModal items={active} onClose={() => setCounting(false)} onSaved={refresh} />}
    </>
  )
}

/** Aviso de página: ícone na cor do assunto, texto ao lado. Vermelho = erro de dado; âmbar = falta fazer algo. */
function Notice({ tone, icon: Icon, children }: { tone: 'bad' | 'warn'; icon: LucideIcon; children: React.ReactNode }) {
  return (
    <div role="note" className={cx('ui-card flex items-start gap-3.5 rounded-[20px] p-4', tone === 'bad' ? '!border-bad/45 bg-bad-soft/40' : '!border-warn/45 bg-warn-soft/40')}>
      <span aria-hidden className={cx('grid size-10 shrink-0 place-items-center rounded-xl', tone === 'bad' ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn')}><Icon className="size-5" strokeWidth={1.9} /></span>
      <p className="min-w-0 pt-0.5 text-sm leading-relaxed">{children}</p>
    </div>
  )
}

/** Acima disto aparece a busca (com poucos insumos ela só atrapalharia). */
const SEARCH_FROM = 12
const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

function ItemsTab({ data, isOwner, withoutRecipe, optionsWithoutStock, onNew, onEdit, onMove }: { data: StockList; isOwner: boolean; withoutRecipe: number; optionsWithoutStock: number; onNew: () => void; onEdit: (i: StockItem) => void; onMove: (i: StockItem, k: 'entry' | 'loss') => void }) {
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
        <Notice tone="bad" icon={AlertTriangle}>
          <strong className="font-semibold">{data.summary.negative} {data.summary.negative === 1 ? 'insumo está negativo' : 'insumos estão negativos'}.</strong> Saldo negativo é de antes da regra atual (o estoque nunca mais fica abaixo de zero). Faça uma contagem para acertar.
        </Notice>
      )}
      {isOwner && withoutRecipe > 0 && (
        <Notice tone="warn" icon={ClipboardList}>
          <strong className="font-semibold">{withoutRecipe} {withoutRecipe === 1 ? 'produto ativo ainda está' : 'produtos ativos ainda estão'} sem ficha técnica.</strong> Eles não baixam estoque quando vendidos (e por isso não entram na previsão). Abra o produto em Cardápio e use o passo “Controle de estoque”.
        </Notice>
      )}

      {isOwner && optionsWithoutStock > 0 && (
        <Notice tone="warn" icon={ClipboardList}>
          <strong className="font-semibold">{optionsWithoutStock} {optionsWithoutStock === 1 ? 'adicional pago ainda não diz' : 'adicionais pagos ainda não dizem'} o que {optionsWithoutStock === 1 ? 'gasta' : 'gastam'} do estoque.</strong> Bacon extra, queijo extra e troca de ingrediente só baixam estoque quando a opção tem o gasto definido. Abra o produto em Cardápio e use “Gasto de cada opção”, no passo “Controle de estoque”.
        </Notice>
      )}

      {active.length > SEARCH_FROM && (
        <label className="relative block max-w-sm">
          <span className="sr-only">Buscar insumo</span>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar insumo" className="!rounded-full !pl-10" />
        </label>
      )}

      {active.length === 0 ? <Empty><p>Todos os insumos estão desativados.</p></Empty> : !anyShown ? (
        <Empty><p>Nenhum insumo encontrado{term ? ` para “${q.trim()}”` : ''}.</p></Empty>
      ) : (
        <div className="space-y-8">
          {GROUPS.map((g) => {
            const list = shown(g)
            if (list.length === 0) return null
            return (
              <section key={g} aria-labelledby={`grp-${g}`}>
                <h2 id={`grp-${g}`} className="mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xl font-bold">
                  <span aria-hidden className={cx('size-2.5 rounded-full', GROUP_DOT[g])} />{GROUP_TITLE(g)} <span className="text-sm font-normal text-muted">{list.length} · {GROUP_HINT(g)}</span>
                </h2>
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-3.5" aria-label={GROUP_TITLE(g)}>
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
        <details className="ui-card rounded-[20px]">
          <summary className="flex min-h-12 cursor-pointer items-center px-5 text-sm font-semibold">Desativados ({inactive.length})</summary>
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
const KIND_STYLE: Record<StockMovementKind, { Icon: LucideIcon; tile: string }> = {
  ENTRY: { Icon: ArrowDownToLine, tile: 'bg-ok-soft text-ok' },
  LOSS: { Icon: PackageMinus, tile: 'bg-bad-soft text-bad' },
  COUNT: { Icon: ClipboardCheck, tile: 'bg-info-soft text-info' },
  CONSUMPTION: { Icon: ShoppingCart, tile: 'bg-soft text-muted' },
}
const REVERSAL_STYLE = { Icon: RotateCcw, tile: 'bg-ok-soft text-ok' }
const movementTitle = (m: StockMovement) =>
  m.reversal ? `Estorno do pedido ${m.orderNumber ?? ''}`.trim()
  : m.kind === 'CONSUMPTION' ? `Baixa do pedido ${m.orderNumber ?? ''}`.trim()
  : m.kind === 'LOSS' && m.lossType && m.lossType !== 'OTHER' ? `Perda · ${LOSS_LABEL[m.lossType]}`
  : KIND_LABEL[m.kind]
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
          <ul className="ui-card divide-y divide-line overflow-hidden rounded-[24px]" aria-label="Histórico do estoque">
            {rows.map((m) => {
              const K = m.reversal ? REVERSAL_STYLE : KIND_STYLE[m.kind]
              return (
                <li key={m.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 px-4 py-3.5 sm:px-5">
                  <span aria-hidden className={cx('grid size-10 place-items-center rounded-xl', K.tile)}><K.Icon className="size-[19px]" strokeWidth={1.9} /></span>
                  <p className="min-w-0 leading-snug"><span className="block truncate font-semibold">{movementTitle(m)} <span className="font-normal text-muted">· {m.itemName}</span></span><span className="block text-xs text-muted">{dateTime(m.createdAt)}{m.createdByName ? ` · ${m.createdByName}` : ''}</span></p>
                  <p className={cx('text-right text-base font-semibold tabular-nums', m.kind === 'ENTRY' && 'text-ok', m.kind === 'LOSS' && 'text-bad')}>{m.kind === 'COUNT' && m.qty === 0 ? 'Bateu' : fmtDelta(m.qty, m.unit)}</p>
                  {m.note && <p className="col-start-2 col-end-4 mt-0.5 rounded-lg bg-soft px-3 py-1.5 text-sm">{m.note}</p>}
                </li>
              )
            })}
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
