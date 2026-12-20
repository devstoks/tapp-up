/**
 * Abas do dono no Estoque: COMPRAS (o que repor e quanto custa), MARGENS (quanto sobra em cada prato) e RELATÓRIO (perdas e contagem × sistema).
 * Todas leem do servidor; o custo só aparece para insumos que têm preço de embalagem informado.
 */
import { AlertTriangle, ClipboardCheck, Copy, MessageCircle, PackageMinus } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../lib/api'
import { brl, dateOnly, dateTime } from '../../../lib/format'
import { Button, Empty, ErrorBox, Select, Spinner, cx, useToast } from '../../../panel/ui'
import { useLiveLoad } from './live'
import { fmtDelta, fmtQty } from './stockFormat'
import { LOSS_LABEL, type LossType, type Margins, type ShoppingList, type StockReport } from './types'

const isStock = (e: { type: string }) => e.type === 'stock.updated'
const pct = (bps: number) => `${(bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`

// ───────────────────────── Compras ─────────────────────────

const REASON: Record<'OUT' | 'LOW' | 'SOON', { label: string; cls: string }> = {
  OUT: { label: 'Acabou', cls: 'bg-bad-soft text-bad' },
  LOW: { label: 'Baixo', cls: 'bg-warn-soft text-warn' },
  SOON: { label: 'Acaba em breve', cls: 'bg-info-soft text-info' },
}

export function ShoppingTab() {
  const toast = useToast()
  const { data, error, loading, reload } = useLiveLoad(() => api<ShoppingList>('/tenant/admin/stock/shopping-list'), [], isStock)
  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorBox message={error} onRetry={() => void reload()} />
  const d = data!

  const text = () => {
    const rows = d.lines.map((l) => `• ${l.name}: ${l.packs != null ? `${l.packs} × ${l.purchaseLabel ?? 'embalagem'} (${fmtQty(l.buyQty, l.unit)})` : fmtQty(l.buyQty, l.unit)}`)
    return [`Lista de compras (${dateOnly(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }))})`, ...rows, d.totalEstimatedCents > 0 ? `Estimativa: ${brl(d.totalEstimatedCents)}` : ''].filter(Boolean).join('\n')
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(text()); toast('Lista copiada.') } catch { toast('Não consegui copiar. Use o botão do WhatsApp.') }
  }

  if (d.lines.length === 0 && d.withoutTarget.length === 0) return <Empty><p>Nada para comprar agora. Quando um insumo ficar baixo ou estiver para acabar, ele aparece aqui.</p></Empty>
  return (
    <div className="space-y-4">
      {d.lines.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            {d.lines.length} {d.lines.length === 1 ? 'insumo' : 'insumos'} para repor.
            {d.totalEstimatedCents > 0 && <> Estimativa: <b className="text-ink tabular-nums">{brl(d.totalEstimatedCents)}</b>{d.linesWithoutCost > 0 && ` (${d.linesWithoutCost} sem preço)`}.</>}
          </p>
          <div className="flex gap-2">
            <Button onClick={() => void copy()}><Copy className="size-4" aria-hidden /> Copiar</Button>
            <a href={`https://wa.me/?text=${encodeURIComponent(text())}`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line px-4 text-sm font-semibold hover:bg-soft">
              <MessageCircle className="size-4" aria-hidden /> WhatsApp
            </a>
          </div>
        </div>
      )}
      {d.lines.length > 0 && (
        <ul className="ui-card divide-y divide-line overflow-hidden rounded-[24px]" aria-label="Lista de compras">
          {d.lines.map((l) => (
            <li key={l.itemId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3.5 sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="font-semibold leading-snug">{l.name} <span className={cx('ml-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold', REASON[l.reason].cls)}>{REASON[l.reason].label}</span></p>
                <p className="text-sm text-muted">Tem {fmtQty(Math.max(l.balance, 0), l.unit)} · repor até {fmtQty(l.targetQty, l.unit)}</p>
              </div>
              <div className="text-right">
                <p className="font-semibold tabular-nums">{l.packs != null ? `${l.packs} × ${l.purchaseLabel ?? 'embalagem'}` : fmtQty(l.buyQty, l.unit)}</p>
                <p className="text-sm text-muted tabular-nums">{l.packs != null && `${fmtQty(l.buyQty, l.unit)} · `}{l.estimatedCostCents != null ? brl(l.estimatedCostCents) : 'sem preço'}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {d.withoutTarget.length > 0 && (
        <div role="note" className="ui-card flex items-start gap-3 rounded-[20px] !border-warn/45 bg-warn-soft/40 p-4">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
          <p className="text-sm leading-relaxed"><b>{d.withoutTarget.map((x) => x.name).join(', ')}</b>: está baixo, mas falta dizer até quanto repor. Abra o insumo e preencha “Avisar quando restar até” ou “Repor até”.</p>
        </div>
      )}
    </div>
  )
}

// ───────────────────────── Margens ─────────────────────────

export function MarginsTab() {
  const { data, error, loading, reload } = useLiveLoad(() => api<Margins>('/tenant/admin/stock/margins'), [], isStock)
  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorBox message={error} onRetry={() => void reload()} />
  const d = data!
  const done = d.products.filter((p) => p.costCents != null).sort((a, b) => (a.marginBps ?? 0) - (b.marginBps ?? 0))
  const partial = d.products.filter((p) => p.hasRecipe && p.costCents == null)
  const none = d.products.filter((p) => !p.hasRecipe)
  if (d.products.length === 0) return <Empty><p>Cadastre produtos e monte as fichas técnicas para ver a margem.</p></Empty>
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">
        {d.summary.complete} {d.summary.complete === 1 ? 'prato com' : 'pratos com'} custo calculado
        {d.summary.lowMargin > 0 && <> · <b className="text-bad">{d.summary.lowMargin} com margem abaixo de {pct(d.lowMarginBps)}</b></>}
        {d.summary.negative > 0 && <> · <b className="text-bad">{d.summary.negative} dando prejuízo</b></>}.
        {' '}O custo vem do preço da embalagem de cada insumo.
      </p>
      {done.length > 0 && (
        <ul className="ui-card divide-y divide-line overflow-hidden rounded-[24px]" aria-label="Margem por prato">
          {done.map((p) => {
            const low = (p.marginBps ?? 0) < d.lowMarginBps
            return (
              <li key={p.id} className="px-4 py-3.5 sm:px-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <p className="min-w-0 font-semibold leading-snug">{p.name} <span className="font-normal text-muted">· {p.categoryName}</span></p>
                  <p className={cx('text-right font-semibold tabular-nums', low ? 'text-bad' : 'text-ok')}>{brl(p.marginCents ?? 0)} <span className="text-sm">({pct(p.marginBps ?? 0)})</span></p>
                </div>
                <p className="text-sm text-muted tabular-nums">Vende por {brl(p.priceCents)} · custa {brl(p.costCents ?? 0)}</p>
                {p.options.length > 0 && (
                  <details className="mt-1.5 text-sm">
                    <summary className="cursor-pointer text-muted hover:text-ink">Adicionais e tamanhos ({p.options.length})</summary>
                    <ul className="mt-1.5 space-y-1">
                      {p.options.map((o) => (
                        <li key={o.choiceId} className="flex flex-wrap justify-between gap-x-3 rounded-lg bg-soft px-3 py-1.5">
                          <span>{o.name}</span>
                          <span className="tabular-nums text-muted">
                            {o.priceDeltaCents > 0 ? `+${brl(o.priceDeltaCents)}` : 'sem acréscimo'} · {o.extraCostCents != null ? <>custa {o.extraCostCents >= 0 ? '+' : '−'}{brl(Math.abs(o.extraCostCents))}{o.marginCents != null && <span className={cx('ml-1 font-medium', o.marginCents < 0 ? 'text-bad' : 'text-ink')}>· sobra {brl(o.marginCents)}</span>}</> : 'custo incompleto'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {partial.length > 0 && (
        <div role="note" className="ui-card rounded-[20px] !border-warn/45 bg-warn-soft/40 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="size-4 text-warn" aria-hidden /> Faltam preços para calcular o custo</p>
          <ul className="mt-2 space-y-1 text-sm">
            {partial.map((p) => <li key={p.id}><b>{p.name}</b> <span className="text-muted">· sem preço: {p.missingCost.join(', ')}</span></li>)}
          </ul>
        </div>
      )}
      {none.length > 0 && <p className="text-sm text-muted">{none.length} {none.length === 1 ? 'produto ainda não tem' : 'produtos ainda não têm'} ficha técnica: {none.slice(0, 6).map((p) => p.name).join(', ')}{none.length > 6 ? '…' : ''}.</p>}
    </div>
  )
}

// ───────────────────────── Relatório ─────────────────────────

const ymd = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const PERIODS = [{ days: 7, label: 'Últimos 7 dias' }, { days: 30, label: 'Últimos 30 dias' }, { days: 90, label: 'Últimos 90 dias' }]

export function ReportTab() {
  const [days, setDays] = useState(30)
  const to = ymd(new Date())
  const from = ymd(new Date(Date.now() - (days - 1) * 86_400_000))
  const { data, error, loading, reload } = useLiveLoad(() => api<StockReport>(`/tenant/admin/stock/report?from=${from}&to=${to}`), [from, to], isStock)
  return (
    <div className="space-y-5">
      <label className="block max-w-xs text-sm"><span className="mb-1 block font-medium">Período</span>
        <Select value={days} onChange={(e) => setDays(Number(e.target.value))}>{PERIODS.map((p) => <option key={p.days} value={p.days}>{p.label}</option>)}</Select>
      </label>
      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : <ReportBody r={data!} />}
    </div>
  )
}

function ReportBody({ r }: { r: StockReport }) {
  const withLoss = r.items.filter((i) => i.lost > 0).sort((a, b) => (b.lostCostCents ?? -1) - (a.lostCostCents ?? -1) || b.lost - a.lost)
  const s = r.summary
  const empty = r.items.length === 0 && r.counts.length === 0
  if (empty) return <Empty><p>Nada registrado entre {dateOnly(r.from)} e {dateOnly(r.to)}.</p></Empty>
  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Insumos com perda" value={String(s.itemsWithLoss)} />
        <Stat label="Valor perdido" value={s.lostCostCents > 0 ? brl(s.lostCostCents) : '—'} hint={s.itemsLossWithoutCost > 0 ? `${s.itemsLossWithoutCost} sem preço` : undefined} bad={s.lostCostCents > 0} />
        <Stat label="Contagens com diferença" value={`${s.countsWithDifference} de ${s.countsDone}`} />
        <Stat label="Faltou na contagem" value={s.missingCostCents > 0 ? brl(s.missingCostCents) : '—'} bad={s.missingCostCents > 0} />
      </dl>

      <section aria-labelledby="rep-loss">
        <h2 id="rep-loss" className="mb-2 flex items-center gap-2 text-lg font-semibold"><PackageMinus className="size-5 text-bad" aria-hidden /> Perdas por insumo</h2>
        {withLoss.length === 0 ? <p className="text-sm text-muted">Nenhuma perda neste período.</p> : (
          <ul className="ui-card divide-y divide-line overflow-hidden rounded-[24px]">
            {withLoss.map((i) => (
              <li key={i.itemId} className="px-4 py-3.5 sm:px-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <p className="font-semibold">{i.name}</p>
                  <p className="font-semibold tabular-nums text-bad">{fmtQty(i.lost, i.unit)}{i.lostCostCents != null && <span className="ml-2 text-sm">{brl(i.lostCostCents)}</span>}</p>
                </div>
                <p className="mt-1 flex flex-wrap gap-1.5">
                  {(Object.entries(i.lostByType) as [LossType, number][]).map(([t, q]) => <span key={t} className="rounded-full bg-soft px-2.5 py-0.5 text-xs">{LOSS_LABEL[t]}: {fmtQty(q, i.unit)}</span>)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="rep-count">
        <h2 id="rep-count" className="mb-1 flex items-center gap-2 text-lg font-semibold"><ClipboardCheck className="size-5 text-info" aria-hidden /> Contagem × sistema</h2>
        <p className="mb-2 text-sm text-muted">O que o sistema achava que tinha e o que foi contado. Falta repetida no mesmo insumo é sinal de desperdício, porção maior que a ficha ou extravio.</p>
        {r.counts.length === 0 ? <p className="text-sm text-muted">Nenhuma contagem neste período. Use “Contar estoque” de vez em quando para conferir.</p> : (
          <ul className="ui-card divide-y divide-line overflow-hidden rounded-[24px]">
            {r.counts.map((c) => (
              <li key={c.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 px-4 py-3.5 sm:px-5">
                <p className="min-w-0 truncate font-semibold">{c.name}</p>
                <p className={cx('text-right font-semibold tabular-nums', c.diff < 0 ? 'text-bad' : c.diff > 0 ? 'text-ok' : 'text-muted')}>{c.diff === 0 ? 'Bateu' : fmtDelta(c.diff, c.unit)}{c.diffCostCents != null && c.diff !== 0 && <span className="ml-2 text-sm">{brl(Math.abs(c.diffCostCents))}</span>}</p>
                <p className="text-sm text-muted tabular-nums">Sistema {fmtQty(c.system, c.unit)} · contado {fmtQty(c.counted, c.unit)}</p>
                <p className="text-right text-xs text-muted">{dateTime(c.at)}{c.by ? ` · ${c.by}` : ''}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function Stat({ label, value, hint, bad }: { label: string; value: string; hint?: string; bad?: boolean }) {
  return (
    <div className="ui-card rounded-[20px] p-4">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className={cx('mt-1 text-2xl font-bold tabular-nums', bad && 'text-bad')}>{value}</dd>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  )
}
