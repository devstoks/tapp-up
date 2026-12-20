import { BellRing, ChefHat, Clock, MousePointerClick, Plus, UsersRound } from 'lucide-react'
import { useEffect, useRef, useState, memo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../../../lib/api'
import { brl } from '../../../lib/format'
import { Button, Empty, ErrorBox, Modal, ModalClose, Spinner, cx } from '../../../panel/ui'
import { STATE, SegTabs, StateDot, uiState, type UiState } from '../kit'
import Calls from './Calls'
import { useLiveLoad } from './live'
import { LivePill, minutesSince, useServerClock, waitLabel } from './parts'
import TabDetail from './TabDetail'
import { useTabFlow } from './TabFlow'
import type { SalonTable } from './types'

/** Fundo do cartão da mesa por estado. Livre é tracejado e sem fundo; Aberta é branca; as que esperam alguém ganham um tom do estado. */
const SURFACE: Record<UiState, string> = {
  free: 'border-[1.5px] border-dashed border-dot-free',
  open: 'bg-card shadow-[var(--adm-shadow)]',
  bill: 'bg-warn-soft/60 shadow-[var(--adm-shadow)]',
  paying: 'bg-info-soft/60 shadow-[var(--adm-shadow)]',
  alert: 'bg-bad-soft shadow-[var(--adm-shadow)]',
}

/** "7" → "07": o número fica do mesmo tamanho em todos os cartões. Nomes como "Varanda" ficam como estão. */
const pad = (n: string) => (/^\d$/.test(n) ? `0${n}` : n)

/** Telas largas (tablet deitado, computador) mostram a comanda num painel ao lado; as estreitas abrem a janela da comanda. */
function useWide() {
  const q = '(min-width: 1024px)'
  const [wide, setWide] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

/** Painel de uma mesa sem comanda: explica que ela abre sozinha e deixa abrir à mão. */
function FreePanel({ number, onOpen }: { number: string; onOpen: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-7 text-center">
      <p className="grid size-24 place-items-center rounded-[24px] border-[1.5px] border-dashed border-dot-free text-[40px] font-bold leading-none text-muted">{pad(number)}</p>
      <h2 className="mt-5 text-[22px] font-bold">Mesa {number} está livre</h2>
      <p className="mt-2 text-[15px] leading-relaxed text-muted">Ela abre sozinha quando alguém lê o QR e dá o nome. Se o cliente estiver sem celular, abra a comanda por aqui.</p>
      <Button variant="primary" className="mt-6 min-h-[54px] w-full text-base" onClick={onOpen}><Plus className="size-5" aria-hidden /> Abrir comanda</Button>
    </div>
  )
}

/**
 * Salão (recurso "staff_panel"): todas as mesas de uma vez e como está cada uma, ao vivo.
 * Em tela larga, tocar numa mesa mostra a comanda no painel à direita (sem janela por cima). Quem chamou o garçom
 * (recurso "waiter_bell") sobe para o topo e a mesa pulsa até alguém tocar em "Já atendi".
 */
type TileProps = { t: SalonTable; now: number; wide: boolean; on: boolean; /** A mesa acabou de ganhar um cliente: o cartão pulsa uma vez e ganha o aviso "Chegou". */ arrived: boolean; onTap: (t: SalonTable) => void }

/** O que muda o desenho da mesa (o relógio do chamado conta em minutos; o resto vem da comanda). */
const tileKey = ({ t, now, wide, on, arrived }: TileProps) => JSON.stringify([t.id, t.number, t.tab, t.call?.id, t.call ? minutesSince(t.call.since, now) : null, t.tab ? minutesSince(t.tab.openedAt, now) : null, wide, on, arrived])

/**
 * Uma mesa do Salão. Com `memo` (v30): quando uma mesa muda, só ela é redesenhada, não as outras 30 — o tablet do garçom fica liso
 * mesmo com o salão cheio. `onTap` muda a cada desenho da tela, mas sempre abre a mesma mesa, então não entra na comparação.
 */
const TableTile = memo(function TableTile({ t, now, wide, on, arrived, onTap }: TileProps) {
  const st = uiState(t.tab?.status)
  const open = t.tab ? minutesSince(t.tab.openedAt, now) : 0
  return (
        <li>
          <button
            onClick={() => onTap(t)} aria-pressed={wide ? on : undefined}
            className={cx('relative flex min-h-[168px] w-full flex-col justify-between rounded-[20px] p-3.5 text-left transition hover:brightness-[0.98]', SURFACE[st], on && 'ring-2 ring-ink', arrived && 'tp-arrive')}
            aria-label={t.tab ? `Mesa ${t.number}, ${STATE[st].label}${t.tab.partySize ? `, ${t.tab.partySize} ${t.tab.partySize === 1 ? 'pessoa' : 'pessoas'}` : ''}, ${t.tab.orders === 0 ? 'sem pedidos' : brl(t.tab.totalCents)}${t.tab.pendingOrders > 0 ? `, ${t.tab.pendingOrders} na cozinha` : ''}${t.call ? ', chamando o garçom' : ''}${(t.tab.individualBills?.length ?? 0) > 0 ? ', alguém quer pagar a própria parte' : ''}` : `Mesa ${t.number}, livre${wide ? '' : '. Abrir comanda'}`}
          >
            <span className="flex items-start justify-between gap-1">
              <span className="flex min-w-0 flex-col items-start gap-1.5">
                <span className={cx('text-[30px] font-bold leading-none tabular-nums', t.tab ? 'text-ink' : 'text-muted')}>{pad(t.number)}</span>
                {arrived && <span className="rounded-full bg-ok-soft px-2 py-0.5 text-[11.5px] font-bold text-ok">Chegou agora</span>}
              </span>
              {t.call ? (
                <span className="inline-flex animate-pulse items-center gap-1 rounded-full bg-dot-warn px-2 py-0.5 text-xs font-bold text-ink motion-reduce:animate-none"><BellRing className="size-3.5" aria-hidden /> {waitLabel(minutesSince(t.call.since, now))}</span>
              ) : t.tab ? (
                <span className="flex items-center gap-1.5">
                  {t.tab.pendingOrders > 0 && <span className="inline-flex items-center gap-0.5 text-xs font-bold text-muted" title="Pedidos na cozinha"><ChefHat className="size-3.5" aria-hidden />{t.tab.pendingOrders}</span>}
                  <StateDot state={st} className="size-3" />
                </span>
              ) : null}
            </span>
            <span className="block">
              {t.tab && (
                <span className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px] font-medium text-muted">
                  <span className="inline-flex items-center gap-1"><UsersRound className="size-3.5" aria-hidden />{t.tab.partySize ?? '—'}</span>
                  <span className="inline-flex items-center gap-1" title="Tempo desde que a mesa abriu"><Clock className="size-3.5" aria-hidden />{waitLabel(open)}</span>
                </span>
              )}
              <span className={cx('block text-[13px] font-semibold', STATE[st].ink)}>{STATE[st].label}</span>
              {(t.tab?.individualBills?.length ?? 0) > 0 && <span className="block text-[12px] font-bold text-warn">{t.tab!.individualBills!.length === 1 ? `${t.tab!.individualBills![0]!.name} quer pagar` : `${t.tab!.individualBills!.length} querem pagar a parte`}</span>}
              {t.tab && <span className="block text-[17px] font-bold tabular-nums">{t.tab.orders === 0 ? 'Sem pedidos' : brl(t.tab.totalCents)}</span>}
            </span>
          </button>
        </li>
  )
}, (a, b) => tileKey(a) === tileKey(b))

export default function Salon() {
  const [only, setOnly] = useState<'all' | 'busy' | 'calling'>('all')
  const [sel, setSel] = useState<string | null>(null)
  const wide = useWide()
  const { data, error, loading, reload } = useLiveLoad(
    () => api<{ tables: SalonTable[]; now: number }>('/tenant/admin/salon'),
    [],
    (e) => e.type.startsWith('tab.') || e.type.startsWith('order.') || e.type.startsWith('payment.') || e.type.startsWith('call.') || e.type === 'table.updated',
  )
  // Em tela larga a comanda aparece no painel: depois de "Abrir comanda" só precisa atualizar a lista, a mesa selecionada já passa a mostrá-la.
  const flow = useTabFlow(() => void reload(), { onOpened: wide ? () => {} : undefined })
  const clock = useServerClock(data?.now, 15_000)
  // Chegada à mesa: depois da primeira carga, uma mesa que passa a ter uma comanda nova pulsa por alguns segundos.
  const seen = useRef<Map<string, string | null> | null>(null)
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!data) return
    const prev = seen.current
    seen.current = new Map(data.tables.map((t) => [t.id, t.tab?.id ?? null]))
    if (!prev) return
    const fresh = data.tables.filter((t) => t.tab && prev.has(t.id) && prev.get(t.id) !== t.tab.id).map((t) => t.id)
    if (fresh.length === 0) return
    setArrived((s) => new Set([...s, ...fresh]))
    window.setTimeout(() => setArrived((s) => { const n = new Set(s); fresh.forEach((i) => n.delete(i)); return n }), 4500)
  }, [data])
  const now = clock()
  const all = data?.tables ?? []
  const calls = all.filter((t) => t.call).map((t) => ({ id: t.call!.id, tableNumber: t.number, since: t.call!.since })).sort((a, b) => a.since.localeCompare(b.since))
  const shown = all.filter((t) => (only === 'busy' ? !!t.tab : only === 'calling' ? !!t.call : true))
  const busyCount = all.filter((t) => t.tab).length
  const count = (st: UiState) => all.filter((t) => uiState(t.tab?.status) === st && (st !== 'free' || !t.tab)).length
  const legend: UiState[] = ['free', 'open', 'bill', 'paying']
  const selected = all.find((t) => t.id === sel) ?? null

  // Vindo da "Visão do dia" (?mesa=7): abre a comanda dessa mesa uma vez e limpa o endereço, para um recarregar não reabrir.
  const [params, setParams] = useSearchParams()
  const wanted = params.get('mesa')
  useEffect(() => {
    if (!wanted || !data) return
    const t = data.tables.find((x) => x.number === wanted)
    setParams({}, { replace: true })
    if (!t) return
    if (wide || t.tab) setSel(t.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, data])

  const tap = (t: SalonTable) => {
    if (wide) setSel(sel === t.id ? null : t.id)
    else if (t.tab) setSel(t.id) // celular e tablet em pé: o mesmo resumo do painel, numa janela
    else flow.openNewTab(t.id)
  }

  return (
    <div className={cx(wide && 'grid grid-cols-[minmax(0,1fr)_330px] items-start gap-5')}>
      <div className="min-w-0">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <h1 className="text-3xl font-bold leading-tight md:text-4xl">Salão</h1>
          <div className="flex flex-wrap items-center gap-2">
            <span className="md:hidden"><LivePill /></span>
            {all.length > 0 && (
              <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-3xl bg-card px-5 py-2.5 text-sm font-semibold shadow-[var(--adm-shadow)] md:w-max md:flex-nowrap md:whitespace-nowrap md:rounded-full" aria-label="Legenda das cores">
                {legend.map((k) => (
                  <li key={k} className="inline-flex items-center gap-2"><StateDot state={k} />{STATE[k].label} <b className="tabular-nums">{count(k)}</b></li>
                ))}
              </ul>
            )}
          </div>
        </header>
        <Calls calls={calls} serverNow={data?.now} onResolved={() => void reload()} />
        {all.length > 0 && (
          <SegTabs
            label="Filtrar mesas" className="mb-4" value={only} onChange={setOnly}
            options={[['all', 'Todas'], ['busy', 'Ocupadas', busyCount], ['calling', 'Chamando', calls.length]] as const}
          />
        )}
        {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : all.length === 0 ? (
          <Empty><p>Ainda não há mesas. Cadastre as mesas em “Mesas e QR”.</p></Empty>
        ) : (
          <>
            {shown.length === 0 ? <Empty><p>Nenhuma mesa neste filtro.</p></Empty> : (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {shown.map((t) => <TableTile key={t.id} t={t} now={now} wide={wide} on={wide && sel === t.id} arrived={arrived.has(t.id)} onTap={tap} />)}
              </ul>
            )}
          </>
        )}
        {flow.element}
        {!wide && selected?.tab && (
          <Modal title={`Mesa ${selected.number}`} onClose={() => setSel(null)} bare>
            <section aria-label={`Comanda da mesa ${selected.number}`} className="relative flex h-[min(46rem,calc(var(--tp-vh)-1.5rem))] flex-col overflow-hidden rounded-3xl bg-card shadow-2xl [&>div>header]:pr-14">
              <ModalClose className="absolute right-2 top-2 z-10" />
              <TabDetail key={selected.tab.id} id={selected.tab.id} mode="panel" onClose={() => setSel(null)} onChanged={() => void reload()} />
            </section>
          </Modal>
        )}
      </div>
      {wide && all.length > 0 && (
        <aside aria-label="Comanda da mesa" className="sticky top-24 flex h-[calc(var(--tp-vh)-7rem)] min-h-[28rem] flex-col overflow-hidden rounded-3xl bg-card shadow-[var(--adm-shadow)]">
          {!selected ? (
            <div className="flex flex-1 flex-col items-center justify-center px-8 text-center text-muted">
              <MousePointerClick className="mb-3 size-8" strokeWidth={1.7} aria-hidden />
              <p className="text-[15px]">Toque numa mesa para ver a comanda dela aqui.</p>
            </div>
          ) : selected.tab ? (
            <TabDetail key={selected.tab.id} id={selected.tab.id} mode="panel" onClose={() => setSel(null)} onChanged={() => void reload()} />
          ) : (
            <FreePanel number={selected.number} onOpen={() => flow.openNewTab(selected.id)} />
          )}
        </aside>
      )}
    </div>
  )
}
