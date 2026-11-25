import { AlertTriangle, ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { brl, dateOnly, timeAgo } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { Card, Empty, ErrorBox, PageHeader, Spinner, cx } from './ui'

type Data = {
  counts: Record<string, number>
  billing: { pendingCents: number; overdueCents: number; overdueCompanies: { id: string; name: string; slug: string; cents: number; oldestDue: string }[] } | null
  recent: { id: string; createdAt: string; kind: string; summary: string; actorHandle: string }[] | null
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: 'bad' | 'ok' }) {
  return (
    <Card className="!p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className={cx('mt-1 font-display text-2xl font-semibold md:text-3xl', tone === 'bad' && 'text-bad', tone === 'ok' && 'text-ok')}>{value}</p>
    </Card>
  )
}

export default function Overview() {
  const { data, error, loading, reload } = useLoad(() => api<Data>('/platform/overview'))
  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox message={error ?? 'Sem dados.'} onRetry={() => void reload()} />
  const { counts, billing, recent } = data
  return (
    <>
      <PageHeader title="Visão geral" subtitle="Como estão as empresas e os pagamentos agora." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5 [&>:last-child:nth-child(odd)]:col-span-2 md:[&>:last-child:nth-child(odd)]:col-span-1">
        <Stat label="Empresas ativas" value={counts.ACTIVE ?? 0} tone="ok" />
        <Stat label="Em implantação" value={counts.ONBOARDING ?? 0} />
        <Stat label="Suspensas" value={counts.SUSPENDED ?? 0} />
        {billing && <Stat label="A receber" value={brl(billing.pendingCents)} />}
        {billing && <Stat label="Em atraso" value={brl(billing.overdueCents)} tone={billing.overdueCents > 0 ? 'bad' : undefined} />}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {billing && (
          <Card>
            <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-semibold"><AlertTriangle className="size-5 text-warn" aria-hidden /> Precisam de atenção</h2>
            {billing.overdueCompanies.length === 0 ? (
              <Empty>Nenhuma empresa com pagamento em atraso.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {billing.overdueCompanies.map((c) => (
                  <li key={c.id}>
                    <Link to={`/empresas/${c.id}`} className="flex items-center justify-between gap-3 py-3 hover:text-brand">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{c.name}</p>
                        <p className="text-xs text-muted">vencida desde {dateOnly(c.oldestDue)}</p>
                      </div>
                      <span className="shrink-0 font-semibold text-bad">{brl(c.cents)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        {recent && (
          <Card>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">Últimas atividades</h2>
              <Link to="/atividade" className="flex items-center gap-1 text-sm text-brand hover:underline">Ver tudo <ArrowRight className="size-4" aria-hidden /></Link>
            </div>
            {recent.length === 0 ? <Empty>Nada registrado ainda.</Empty> : (
              <ul className="space-y-3">
                {recent.map((a) => (
                  <li key={a.id} className="text-sm">
                    <p>{a.summary}</p>
                    <p className="text-xs text-muted">{timeAgo(a.createdAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>
    </>
  )
}
