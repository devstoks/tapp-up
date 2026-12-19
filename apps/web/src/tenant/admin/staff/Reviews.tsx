import { ChevronLeft, ChevronRight, MessageSquareText, Search, Star, UsersRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../../lib/api'
import { timeAgo } from '../../../lib/format'
import { Button, Empty, ErrorBox, PageHeader, Spinner, cx } from '../../../panel/ui'
import { useLiveLoad } from './live'
import type { ReviewsData } from './types'

const Stars = ({ n, size = 'size-4' }: { n: number; size?: string }) => (
  <span className="inline-flex" role="img" aria-label={`${n} de 5 estrelas`}>
    {[1, 2, 3, 4, 5].map((i) => <Star key={i} className={cx(size, i <= n ? 'fill-warn text-warn' : 'text-edge')} aria-hidden />)}
  </span>
)

const PERIODS = [
  { id: 'all', label: 'Todo o período', days: undefined },
  { id: '7', label: 'Últimos 7 dias', days: 7 },
  { id: '30', label: 'Últimos 30 dias', days: 30 },
  { id: '90', label: 'Últimos 90 dias', days: 90 },
] as const
type Tab = 'all' | '5' | '4' | '3' | '2' | '1' | 'comment'

/**
 * Avaliações dos clientes (só o dono vê): nota geral, distribuição e a lista, com filtro por nota, só com comentário, busca e período.
 * O sistema guarda só nota, comentário, mesa e a comanda: não há nome, foto nem resposta do cliente, então a lista mostra a mesa e o que ela pediu.
 * Nota baixa também chega como aviso ao vivo, em qualquer tela do painel.
 */
export default function Reviews() {
  const [tab, setTab] = useState<Tab>('all')
  const [period, setPeriod] = useState<(typeof PERIODS)[number]['id']>('all')
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)

  // Busca com pausa: espera a pessoa parar de digitar e volta para a primeira página.
  useEffect(() => {
    const t = window.setTimeout(() => { setQ(text.trim()); setPage(1) }, 300)
    return () => window.clearTimeout(t)
  }, [text])

  const days = PERIODS.find((p) => p.id === period)?.days
  const params = new URLSearchParams({ page: String(page) })
  if (tab === 'comment') params.set('comment', '1')
  else if (tab !== 'all') params.set('rating', tab)
  if (q) params.set('q', q)
  if (days) params.set('days', String(days))
  const key = params.toString()
  const { data, error, loading, reload } = useLiveLoad(() => api<ReviewsData>(`/tenant/admin/reviews?${key}`), [key], (e) => e.type === 'review.created')

  const sum = data?.summary
  const dist = sum?.distribution ?? {}
  const max = Math.max(1, ...Object.values(dist))
  const low = (dist['1'] ?? 0) + (dist['2'] ?? 0)
  const pick = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1) }
  const tabs: { id: Tab; label: string; n: number | undefined }[] = [
    { id: 'all', label: 'Todas', n: sum?.count },
    ...([5, 4, 3, 2, 1] as const).map((n) => ({ id: String(n) as Tab, label: `${n} ${n === 1 ? 'estrela' : 'estrelas'}`, n: sum ? (dist[String(n)] ?? 0) : undefined })),
    { id: 'comment', label: 'Com comentário', n: sum?.withComment },
  ]
  const filtered = tab !== 'all' || q !== '' || days !== undefined
  const first = data && data.page.total > 0 ? (data.page.number - 1) * data.page.size + 1 : 0
  const last = data ? Math.min(data.page.total, data.page.number * data.page.size) : 0

  return (
    <>
      <PageHeader title="Avaliações" subtitle="O que os clientes acharam, depois de pagar a conta." />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <label className="relative block min-w-0 flex-1 basis-64">
          <span className="sr-only">Buscar por comentário, mesa ou item do pedido</span>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            value={text} onChange={(e) => setText(e.target.value)} placeholder="Buscar por comentário, mesa ou item" maxLength={80} autoComplete="off"
            className="ui-field min-h-11 w-full rounded-xl border border-edge pl-10 pr-4 text-[15px] focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25"
          />
        </label>
        <label className="block">
          <span className="sr-only">Período</span>
          <select value={period} onChange={(e) => pick(setPeriod)(e.target.value as typeof period)} className="ui-field min-h-11 rounded-xl border border-edge px-3.5 text-[15px] font-medium focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25">
            {PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
      </div>

      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : !data || !sum ? null : sum.count === 0 && !filtered ? (
        <Empty><p>Ainda não há avaliações. Elas aparecem quando um cliente avalia a visita depois de pagar.</p></Empty>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1fr)]">
            <section className="ui-card rounded-2xl p-5" aria-label="Nota geral">
              <h2 className="text-[15px] font-semibold">Nota geral</h2>
              <p className="mt-2 font-display text-5xl font-semibold tabular-nums">{sum.average == null ? '—' : sum.average.toLocaleString('pt-BR', { minimumFractionDigits: 1 })}</p>
              <div className="mt-2"><Stars n={Math.round(sum.average ?? 0)} size="size-5" /></div>
              <p className="mt-2 text-sm text-muted">{sum.count.toLocaleString('pt-BR')} {sum.count === 1 ? 'avaliação' : 'avaliações'}{days ? ` nos últimos ${days} dias` : ' no total'}</p>
            </section>
            <section className="ui-card rounded-2xl p-5" aria-label="Distribuição das notas">
              <h2 className="text-[15px] font-semibold">Distribuição das notas</h2>
              <ul className="mt-3 space-y-2" aria-label="Quantas avaliações de cada nota">
                {[5, 4, 3, 2, 1].map((n) => {
                  const c = dist[String(n)] ?? 0
                  return (
                    <li key={n} className="flex items-center gap-3 text-sm">
                      <span className="flex w-24 shrink-0 items-center gap-1 whitespace-nowrap text-muted"><Star className="size-3.5 fill-warn text-warn" aria-hidden />{n} {n === 1 ? 'estrela' : 'estrelas'}</span>
                      <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-soft"><span className="block h-full rounded-full bg-warn" style={{ width: `${(c / max) * 100}%` }} /></span>
                      <span className="w-24 shrink-0 whitespace-nowrap text-right tabular-nums text-muted">{c} · {sum.count ? Math.round((c / sum.count) * 100) : 0}%</span>
                    </li>
                  )
                })}
              </ul>
            </section>
            <section className="ui-card rounded-2xl p-5" aria-label="Resumo dos comentários">
              <h2 className="text-[15px] font-semibold">Em resumo</h2>
              <dl className="mt-3 space-y-3 text-sm">
                <div className="flex items-center gap-3"><MessageSquareText className="size-5 shrink-0 text-brand" aria-hidden /><div><dt className="text-muted">Com comentário</dt><dd className="text-lg font-semibold tabular-nums">{sum.withComment} <span className="text-sm font-normal text-muted">de {sum.count}</span></dd></div></div>
                <div className="flex items-center gap-3"><UsersRound className="size-5 shrink-0 text-bad" aria-hidden /><div><dt className="text-muted">Notas 1 e 2</dt><dd className="text-lg font-semibold tabular-nums">{low}</dd></div></div>
              </dl>
            </section>
          </div>

          <div role="tablist" aria-label="Filtrar avaliações" className="flex gap-1 overflow-x-auto border-b border-line">
            {tabs.map((t) => (
              <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => pick(setTab)(t.id)}
                className={cx('-mb-px min-h-11 shrink-0 border-b-2 px-4 text-[15px] font-semibold transition', tab === t.id ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink')}>
                {t.label}{t.n !== undefined ? <span className="ml-1.5 tabular-nums opacity-80">({t.n})</span> : null}
              </button>
            ))}
          </div>

          {data.reviews.length === 0 ? (
            <Empty><p>Nenhuma avaliação com estes filtros.</p></Empty>
          ) : (
            <ul className="space-y-3">
              {data.reviews.map((r) => (
                <li key={r.id} className={cx('ui-card rounded-2xl p-4 sm:p-5', r.rating <= 2 && '!border-bad/40')}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-soft text-[15px] font-semibold" aria-hidden>{r.tableNumber ?? '—'}</span>
                      <div className="min-w-0">
                        <p className="text-[15px] font-semibold">{r.tableNumber ? `Mesa ${r.tableNumber}` : 'Avaliação'}{r.partySize ? <span className="font-normal text-muted"> · {r.partySize} {r.partySize === 1 ? 'pessoa' : 'pessoas'}</span> : null}</p>
                        <p className="text-sm text-muted">{timeAgo(r.createdAt)}</p>
                      </div>
                    </div>
                    <Stars n={r.rating} size="size-5" />
                  </div>
                  {r.comment ? <p className="mt-3 text-[15px]">{r.comment}</p> : <p className="mt-3 text-sm text-muted">Sem comentário.</p>}
                  {r.items.length > 0 && (
                    <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="O que a mesa pediu">
                      {r.items.map((it) => <li key={it} className="rounded-full border border-edge bg-soft px-3 py-1 text-[13px] text-muted">{it}</li>)}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}

          {data.page.total > 0 && (
            <nav className="flex flex-wrap items-center justify-between gap-3" aria-label="Páginas das avaliações">
              <p className="text-sm text-muted tabular-nums">Exibindo {first}–{last} de {data.page.total} {data.page.total === 1 ? 'avaliação' : 'avaliações'}</p>
              {data.page.pages > 1 && (
                <div className="flex items-center gap-3">
                  <Button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="size-4" aria-hidden /> Anteriores</Button>
                  <span className="text-sm text-muted tabular-nums">Página {data.page.number} de {data.page.pages}</span>
                  <Button disabled={page >= data.page.pages} onClick={() => setPage((p) => p + 1)}>Próximas <ChevronRight className="size-4" aria-hidden /></Button>
                </div>
              )}
            </nav>
          )}
        </div>
      )}
    </>
  )
}
