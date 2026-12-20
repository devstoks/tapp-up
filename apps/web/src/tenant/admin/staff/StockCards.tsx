import { AlertTriangle, CalendarClock, CheckCircle2, PackageMinus, PackagePlus, PackageX, Pencil, TrendingDown, type LucideIcon } from 'lucide-react'
import { Button, cx } from '../../../panel/ui'
import { fmtQty } from './stockFormat'
import { coverage, groupOf, reorderLine, type StockGroup } from './stockView'
import type { StockItem } from './types'

type Tone = { chip: string; bar: string; edge: string; text: string }
const TONE: Record<'bad' | 'warn' | 'ok' | 'muted', Tone> = {
  bad: { chip: 'bg-bad-soft text-bad', bar: 'bg-bad', edge: 'border-bad/40', text: 'text-bad' },
  warn: { chip: 'bg-warn-soft text-warn', bar: 'bg-warn', edge: 'border-warn/40', text: 'text-warn' },
  ok: { chip: 'bg-ok-soft text-ok', bar: 'bg-ok', edge: 'border-line', text: 'text-ok' },
  muted: { chip: 'bg-soft text-muted', bar: 'bg-edge', edge: 'border-line', text: 'text-muted' },
}

/** Situação em palavras + ícone + cor (a cor nunca fala sozinha). */
function situation(i: StockItem, group: StockGroup) {
  if (i.status === 'NEGATIVE') return { label: 'Negativo', Icon: AlertTriangle, tone: TONE.bad }
  if (i.status === 'OUT') return { label: 'Acabou', Icon: PackageX, tone: TONE.bad }
  if (i.status === 'LOW') return { label: 'Abaixo do mínimo', Icon: TrendingDown, tone: TONE.warn }
  if (group === 'now') return { label: 'Repor agora', Icon: CalendarClock, tone: TONE.warn }
  if (group === 'soon') return { label: 'Repor em breve', Icon: CalendarClock, tone: TONE.warn }
  return { label: 'Em ordem', Icon: CheckCircle2, tone: TONE.ok }
}

/** Um insumo: quanto tem, a barra do nível, quando repor (pela média das vendas) e as ações. */
export function StockCard({ item: i, today, isOwner, onMove, onEdit }: {
  item: StockItem; today: string; isOwner: boolean; onMove: (i: StockItem, k: 'entry' | 'loss') => void; onEdit: (i: StockItem) => void
}) {
  const group = groupOf(i)
  const sit = situation(i, group)
  const { fill, minAt } = coverage(i)
  const line = reorderLine(i, today)
  const f = i.forecast
  const barTone = i.balance <= 0 ? TONE.bad : f.level === 'UNKNOWN' && i.status === 'OK' ? TONE.muted : sit.tone
  const pct = Math.round(fill * 100)

  return (
    <li className={cx('ui-card flex flex-col rounded-[22px] p-5', group !== 'ok' && `!${sit.tone.edge}`)}>
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-words text-base font-semibold leading-snug">{i.name}</p>
        <span className={cx('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold', sit.tone.chip)}>
          <sit.Icon className="size-3.5" aria-hidden />{sit.label}
        </span>
      </div>

      <p className={cx('mt-2 text-[32px] font-bold leading-none tabular-nums tracking-tight', i.balance < 0 ? 'text-bad' : i.balance === 0 && 'text-bad')}>{fmtQty(i.balance, i.unit)}</p>

      <div
        role="meter" aria-label={`Nível de ${i.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${fmtQty(i.balance, i.unit)} em estoque`}
        className="relative mt-4 h-2.5 overflow-hidden rounded-full bg-edge/60"
      >
        <div className={cx('h-full rounded-full', barTone.bar)} style={{ width: `${pct}%` }} />
        {minAt !== null && <span className="absolute inset-y-0 w-0.5 bg-ink/70" style={{ left: `${Math.min(99, Math.round(minAt * 100))}%` }} aria-hidden />}
      </div>
      <p className="mt-1.5 text-xs text-muted">
        {i.minQty > 0 ? `Mínimo ${fmtQty(i.minQty, i.unit)}` : 'Sem mínimo definido'}{i.usedInRecipes > 0 ? ` · em ${i.usedInRecipes} ${i.usedInRecipes === 1 ? 'ficha' : 'fichas'}` : ''}
      </p>

      <div className="mt-3 flex-1 border-t border-line pt-3 text-sm">
        {line ? (
          <>
            <p className={cx('font-medium', line.urgent ? sit.tone.text : 'text-ink')}>{line.text}</p>
            <p className="mt-0.5 text-xs text-muted">{line.sub}</p>
            {f.windowDays < 7 && <p className="mt-0.5 text-xs text-muted">Média de só {f.windowDays} {f.windowDays === 1 ? 'dia' : 'dias'} de vendas: ainda pouco para confiar.</p>}
          </>
        ) : (
          <p className="text-muted">Sem vendas recentes para estimar quando acaba.</p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button small onClick={() => onMove(i, 'entry')}><PackagePlus className="size-4" aria-hidden /> Entrada</Button>
        <Button small onClick={() => onMove(i, 'loss')} disabled={i.balance <= 0}><PackageMinus className="size-4" aria-hidden /> Perda</Button>
        {isOwner && <Button small variant="ghost" className="ml-auto" aria-label={`Editar ${i.name}`} onClick={() => onEdit(i)}><Pencil className="size-4" aria-hidden /></Button>}
      </div>
    </li>
  )
}

const GROUP_TILE: Record<StockGroup, { title: string; hint: string; tone: Tone; active: string }> = {
  out: { title: 'Acabou', hint: 'sem estoque agora', tone: TONE.bad, active: 'border-bad bg-bad-soft' },
  now: { title: 'Repor agora', hint: 'abaixo do mínimo ou acaba em até 2 dias', tone: TONE.warn, active: 'border-warn bg-warn-soft' },
  soon: { title: 'Repor em breve', hint: 'acaba em até 7 dias', tone: TONE.warn, active: 'border-warn bg-warn-soft' },
  ok: { title: 'Em ordem', hint: 'estoque para mais de uma semana', tone: TONE.ok, active: 'border-ok bg-ok-soft' },
}
export const GROUP_TITLE = (g: StockGroup) => GROUP_TILE[g].title
export const GROUP_HINT = (g: StockGroup) => GROUP_TILE[g].hint

const GROUP_ICON: Record<StockGroup, LucideIcon> = { out: PackageX, now: AlertTriangle, soon: CalendarClock, ok: CheckCircle2 }
const GROUP_TILE_BG: Record<StockGroup, string> = { out: 'bg-bad-soft text-bad', now: 'bg-warn-soft text-warn', soon: 'bg-warn-soft text-warn', ok: 'bg-ok-soft text-ok' }
/** A bolinha de cada grupo (a mesma cor do número e do ícone). */
export const GROUP_DOT: Record<StockGroup, string> = { out: 'bg-dot-bad', now: 'bg-dot-warn', soon: 'bg-dot-warn', ok: 'bg-dot-ok' }

/** Os quatro números do topo; cada um também filtra a lista (clicar de novo mostra tudo). */
export function GroupTiles({ counts, selected, onSelect }: { counts: Record<StockGroup, number>; selected: StockGroup | null; onSelect: (g: StockGroup | null) => void }) {
  return (
    <ul className="grid grid-cols-2 gap-3.5 xl:grid-cols-4" aria-label="Resumo do estoque">
      {(Object.keys(GROUP_TILE) as StockGroup[]).map((g) => {
        const t = GROUP_TILE[g]
        const n = counts[g]
        const on = selected === g
        const Icon = GROUP_ICON[g]
        return (
          <li key={g}>
            <button
              type="button" aria-pressed={on} disabled={n === 0 && !on} onClick={() => onSelect(on ? null : g)}
              className={cx(
                'ui-card flex h-full min-h-[116px] w-full flex-col rounded-[22px] p-4 text-left transition disabled:cursor-default sm:p-5',
                on ? `!${t.active.split(' ')[0]} ${t.active.split(' ')[1]}` : 'enabled:hover:bg-soft/60', n === 0 && !on && 'opacity-60',
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className={cx('text-[32px] font-bold leading-none tabular-nums', n > 0 ? t.tone.text : 'text-muted')}>{n}</span>
                <span aria-hidden className={cx('grid size-10 place-items-center rounded-xl', n > 0 ? GROUP_TILE_BG[g] : 'bg-soft text-muted')}><Icon className="size-5" strokeWidth={1.9} /></span>
              </span>
              <span className="mt-3 text-[15px] font-semibold">{t.title}</span>
              <span className="text-xs leading-snug text-muted">{t.hint}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
