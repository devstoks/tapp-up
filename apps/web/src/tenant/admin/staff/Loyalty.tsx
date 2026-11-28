import { Gift, Pencil, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../../lib/api'
import { brl, timeAgo } from '../../../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Input, PageHeader, Spinner } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { useLiveLoad } from './live'
import { CustomerModal, ProgramModal, StampBar, ruleLine, stampWord } from './LoyaltyDialogs'
import type { LoyaltyList } from './types'

const PAGE = 30
const isLoyalty = (e: { type: string }) => e.type.startsWith('loyalty.') || e.type === 'tab.paid'

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    </div>
  )
}

/**
 * Clientes e fidelidade por carimbos. O cliente cria o cartão no celular (nome + WhatsApp + aceite), cada comanda paga vale um
 * carimbo e a equipe troca os carimbos por desconto na própria comanda. O saldo é sempre a SOMA do histórico, nunca um número guardado.
 * Dono: programa, ajustes e apagar dados. Atendente: vê os clientes e libera celular novo.
 */
export default function Loyalty() {
  const { isOwner } = useCompanyAuth()
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [editing, setEditing] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)

  // Espera a pessoa parar de digitar antes de buscar; busca nova volta para a primeira página.
  useEffect(() => {
    const t = window.setTimeout(() => { setSearch(q.trim()); setLimit(PAGE) }, 300)
    return () => window.clearTimeout(t)
  }, [q])

  const list = useLiveLoad(
    () => api<LoyaltyList>(`/tenant/admin/loyalty/customers?limit=${limit}${search ? `&q=${encodeURIComponent(search)}` : ''}`),
    [search, limit], isLoyalty,
  )
  const data = list.data
  const program = data?.program ?? null

  return (
    <>
      <PageHeader
        title="Clientes e fidelidade"
        subtitle="Cada comanda paga vale um carimbo no cartão do cliente. Juntou o bastante, o atendente troca por desconto na própria comanda."
        actions={isOwner && program && <Button onClick={() => setEditing(true)}><Pencil className="size-4" aria-hidden /> Programa</Button>}
      />

      {list.loading && !data ? <Spinner /> : list.error && !data ? <ErrorBox message={list.error} onRetry={() => void list.reload()} /> : data && (
        !program ? (
          <Empty>
            <p className="font-medium text-ink">O programa de carimbos ainda não foi criado.</p>
            <p className="mt-1">{isOwner ? 'Escolha quantos carimbos formam um prêmio e o que o cliente ganha. Leva um minuto.' : 'O dono ainda não criou o programa.'}</p>
            {isOwner && <div className="mt-4"><Button variant="primary" onClick={() => setEditing(true)}><Gift className="size-4" aria-hidden /> Criar o programa</Button></div>}
          </Empty>
        ) : (
          <div className="space-y-5">
            <Card className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-display text-lg font-semibold">{ruleLine(program)}</p>
                <p className="text-sm text-muted">{program.minPurchaseCents > 0 ? `Vale carimbo a partir de ${brl(program.minPurchaseCents)} em consumo.` : 'Toda comanda paga vale carimbo.'} Um carimbo por cliente por dia.</p>
              </div>
              <Badge tone={program.active ? 'ok' : 'warn'}>{program.active ? 'Ligado' : 'Pausado'}</Badge>
            </Card>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label="Clientes com cartão" value={String(data.summary.customers)} />
              <Tile label="Prontos para trocar" value={String(data.summary.readyForReward)} note={data.summary.readyForReward ? 'Avise na próxima visita' : undefined} />
              <Tile label="Carimbos em 30 dias" value={String(data.summary.stampsLast30Days)} />
              <Tile label="Prêmios em 30 dias" value={String(data.summary.rewardsLast30Days)} />
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar por nome ou WhatsApp" aria-label="Procurar cliente" maxLength={40} className="!pl-9" />
            </div>

            {data.customers.length === 0 ? (
              <Empty>
                {search
                  ? <p>Nenhum cliente encontrado para “{search}”.</p>
                  : <><p className="font-medium text-ink">Ainda não há clientes com cartão.</p><p className="mt-1">Depois que o cliente pedir, ele vê “Criar meu cartão” no celular, na própria tela da mesa. A conta paga rende o primeiro carimbo.</p></>}
              </Empty>
            ) : (
              <>
                <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card" aria-label="Clientes">
                  {data.customers.map((c) => {
                    const ready = c.stamps >= program.stampsNeeded
                    return (
                      <li key={c.id}>
                        <button onClick={() => setOpenId(c.id)} className="grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 px-4 py-3 text-left hover:bg-soft/60 focus-visible:bg-soft/60 sm:grid-cols-[1fr_12rem]">
                          <div className="min-w-0">
                            <p className="truncate font-medium">{c.name}</p>
                            <p className="truncate text-xs text-muted">{c.phone ?? 'Sem WhatsApp'}{c.lastStampAt ? ` · último carimbo ${timeAgo(c.lastStampAt)}` : ' · ainda sem carimbo'}</p>
                          </div>
                          <div className="space-y-1">
                            <p className="flex items-center justify-end gap-2 text-sm tabular-nums">
                              {ready && <Badge tone="ok">Pode trocar</Badge>}
                              <span className="font-display text-lg font-semibold">{c.stamps}</span><span className="text-muted">/ {program.stampsNeeded} {stampWord(program.stampsNeeded)}</span>
                            </p>
                            <StampBar stamps={c.stamps} needed={program.stampsNeeded} />
                          </div>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                <div className="flex items-center justify-between gap-3 text-sm text-muted">
                  <span>{data.customers.length} de {data.total} {data.total === 1 ? 'cliente' : 'clientes'}{search ? ' na busca' : ''}</span>
                  {data.customers.length < data.total && limit < 100 && <Button small onClick={() => setLimit((l) => Math.min(100, l + PAGE))}>Ver mais</Button>}
                  {data.customers.length < data.total && limit >= 100 && <span>Refine a busca para achar os demais.</span>}
                </div>
              </>
            )}
          </div>
        )
      )}

      {editing && <ProgramModal program={program} onClose={() => setEditing(false)} onSaved={() => void list.reload()} />}
      {openId && <CustomerModal id={openId} isOwner={isOwner} onClose={() => setOpenId(null)} onChanged={() => void list.reload()} />}
    </>
  )
}
