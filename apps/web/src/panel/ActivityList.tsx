import { Megaphone, ScrollText } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api, errMsg } from '../lib/api'
import { dateTime, timeAgo } from '../lib/format'
import type { AuditItem } from '../lib/types'
import { Button, Empty, ErrorBox, Spinner, cx } from './ui'

type Props = { companyId?: string; kind?: 'ACTION' | 'NOTE' | ''; actor?: string; refreshKey?: number }

/** Lista do log de atividades, mais recentes primeiro, com "carregar mais". */
export default function ActivityList({ companyId, kind, actor, refreshKey }: Props) {
  const [items, setItems] = useState<AuditItem[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [more, setMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchPage = useCallback(
    (before?: string) => {
      const q = new URLSearchParams({ limit: '30' })
      if (companyId) q.set('companyId', companyId)
      if (kind) q.set('kind', kind)
      if (actor) q.set('actor', actor)
      if (before) q.set('before', before)
      return api<{ items: AuditItem[]; nextBefore: string | null }>(`/platform/audit?${q}`)
    },
    [companyId, kind, actor],
  )

  useEffect(() => {
    let alive = true
    setLoading(true)
    fetchPage()
      .then((r) => { if (alive) { setItems(r.items); setNext(r.nextBefore); setError(null) } })
      .catch((e) => alive && setError(errMsg(e)))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [fetchPage, refreshKey])

  async function loadMore() {
    if (!next) return
    setMore(true)
    try {
      const r = await fetchPage(next)
      setItems((l) => [...l, ...r.items])
      setNext(r.nextBefore)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setMore(false)
    }
  }

  if (loading) return <Spinner />
  if (error) return <ErrorBox message={error} />
  if (!items.length) return <Empty>Nada registrado por aqui ainda.</Empty>
  return (
    <>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
        {items.map((a) => (
          <li key={a.id} className="flex gap-3 p-4">
            <span className={cx('mt-0.5 grid size-8 shrink-0 place-items-center rounded-full', a.kind === 'NOTE' ? 'bg-brand-soft text-brand-dark' : 'bg-soft text-muted')}>
              {a.kind === 'NOTE' ? <Megaphone className="size-4" aria-hidden /> : <ScrollText className="size-4" aria-hidden />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm">{a.summary}</p>
              <p className="mt-0.5 text-xs text-muted" title={dateTime(a.createdAt)}>{timeAgo(a.createdAt)} · {dateTime(a.createdAt)}{a.ip ? ` · IP ${a.ip}` : ''}</p>
            </div>
          </li>
        ))}
      </ul>
      {next && <div className="mt-4 text-center"><Button onClick={() => void loadMore()} loading={more}>Carregar mais</Button></div>}
    </>
  )
}
