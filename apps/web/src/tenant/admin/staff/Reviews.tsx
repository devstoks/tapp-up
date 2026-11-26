import { Star } from 'lucide-react'
import { api } from '../../../lib/api'
import { timeAgo } from '../../../lib/format'
import { Card, Empty, ErrorBox, PageHeader, Spinner, cx } from '../../../panel/ui'
import { useLiveLoad } from './live'
import type { ReviewsData } from './types'

const Stars = ({ n }: { n: number }) => (
  <span className="inline-flex" role="img" aria-label={`${n} de 5 estrelas`}>
    {[1, 2, 3, 4, 5].map((i) => <Star key={i} className={cx('size-4', i <= n ? 'fill-warn text-warn' : 'text-line')} aria-hidden />)}
  </span>
)

/** Avaliações dos clientes (só o dono vê). Nota baixa também chega como aviso ao vivo, em qualquer tela do painel. */
export default function Reviews() {
  const { data, error, loading, reload } = useLiveLoad(() => api<ReviewsData>('/tenant/admin/reviews'), [], (e) => e.type === 'review.created')
  const sum = data?.summary
  const max = Math.max(1, ...Object.values(sum?.distribution ?? {}))
  return (
    <>
      <PageHeader title="Avaliações" subtitle="O que os clientes acharam, depois de pagar a conta." />
      {loading && !data ? <Spinner /> : error && !data ? <ErrorBox message={error} onRetry={() => void reload()} /> : !data || !sum || sum.count === 0 ? (
        <Empty><p>Ainda não há avaliações. Elas aparecem quando um cliente avalia a visita depois de pagar.</p></Empty>
      ) : (
        <div className="space-y-5">
          <Card className="grid gap-5 sm:grid-cols-[auto_1fr] sm:items-center">
            <div className="text-center sm:pr-6">
              <p className="font-display text-5xl font-semibold tabular-nums">{sum.average?.toLocaleString('pt-BR', { minimumFractionDigits: 1 })}</p>
              <Stars n={Math.round(sum.average ?? 0)} />
              <p className="mt-1 text-xs text-muted">{sum.count} avaliação{sum.count > 1 ? 'ões' : ''}</p>
            </div>
            <ul className="space-y-1.5" aria-label="Quantas avaliações de cada nota">
              {[5, 4, 3, 2, 1].map((n) => (
                <li key={n} className="flex items-center gap-2 text-sm">
                  <span className="w-12 shrink-0 text-muted">{n} estrela{n > 1 ? 's' : ''}</span>
                  <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-soft"><span className="block h-full rounded-full bg-warn" style={{ width: `${((sum.distribution[n] ?? 0) / max) * 100}%` }} /></span>
                  <span className="w-6 text-right tabular-nums text-muted">{sum.distribution[n] ?? 0}</span>
                </li>
              ))}
            </ul>
          </Card>
          <ul className="space-y-3">
            {data.reviews.map((r) => (
              <li key={r.id}><Card className={cx(r.rating <= 2 && 'border-bad/40')}>
                <div className="flex flex-wrap items-center justify-between gap-2"><Stars n={r.rating} /><span className="text-xs text-muted">{r.tableNumber ? `Mesa ${r.tableNumber} · ` : ''}{r.partySize ? `${r.partySize} pessoa${r.partySize > 1 ? 's' : ''} · ` : ''}{timeAgo(r.createdAt)}</span></div>
                {r.comment ? <p className="mt-2 text-sm">{r.comment}</p> : <p className="mt-2 text-sm text-muted">Sem comentário.</p>}
              </Card></li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
