/**
 * Clube (imagem 2 do redesign): o cartão de carimbos dos clientes. O cliente cria o cartão no celular (nome + WhatsApp + aceite), cada
 * comanda paga vale um carimbo e a equipe troca os carimbos por desconto na própria comanda. O saldo é sempre a SOMA do histórico.
 * Dono: programa, ajustes e apagar dados. Atendente: vê os clientes e libera celular novo.
 *
 * A faixa de cima usa a primeira foto do carrossel do Clube (a mesma que o cliente vê no celular). Sem foto, entra um fundo liso.
 * Todo número vem do resumo do servidor; nada é estimado aqui. Esta composição segue a imagem 2 e fica "congelada" no redesign.
 */
import { ChevronDown, Gift, Pencil, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../../lib/api'
import { useLoad } from '../../../lib/hooks'
import { brl, timeAgo } from '../../../lib/format'
import { Button, Empty, ErrorBox, Input, Spinner, cx } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { useLiveLoad } from './live'
import { CustomerModal, ProgramModal, StampBar, ruleLine, stampWord } from './LoyaltyDialogs'
import { Avatar, plural } from './TodayParts'
import type { LoyaltyCustomerRow, LoyaltyFilter, LoyaltyList, LoyaltyProgram, LoyaltySummary } from './types'

const PAGE = 30
const isLoyalty = (e: { type: string }) => e.type.startsWith('loyalty.') || e.type === 'tab.paid'
type Sort = 'name' | 'recent'

const fmtN = (n: number) => n.toLocaleString('pt-BR')
const since = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', month: 'short', year: 'numeric' })

// Posições das bolhas de rostos no cartão grande (percentual do cartão). Quem não couber não aparece: o total está no número.
const BUBBLES = [
  { l: 8, t: 12, s: 56 }, { l: 30, t: 2, s: 44 }, { l: 52, t: 14, s: 72 }, { l: 74, t: 4, s: 48 },
  { l: 18, t: 56, s: 48 }, { l: 40, t: 52, s: 64 }, { l: 66, t: 58, s: 44 },
] as const

function BigCard({ total, ready, recent }: { total: number; ready: number; recent: LoyaltyCustomerRow[] }) {
  return (
    <div className="relative flex min-h-[200px] flex-col justify-end overflow-hidden rounded-[22px] p-5 text-[#2a1a05] sm:min-h-[236px]" style={{ background: 'linear-gradient(150deg, #f6cf86 0%, #eab35c 100%)' }}>
      <p className="absolute left-5 top-4 text-sm font-medium opacity-70">Clientes com cartão</p>
      <div aria-hidden className="absolute inset-x-0 top-12 hidden h-[52%] sm:block">
        {recent.slice(0, BUBBLES.length).map((c, i) => {
          const b = BUBBLES[i]!
          return <span key={c.id} className="absolute" style={{ left: `${b.l}%`, top: `${b.t}%` }}><Avatar name={c.name} className="border-2 border-[#f6dca3] font-bold" style={{ width: b.s, height: b.s, fontSize: b.s * 0.4 }} /></span>
        })}
      </div>
      <p className="relative text-[44px] font-bold leading-none tabular-nums sm:text-5xl">{fmtN(total)}</p>
      <p className="relative mt-1.5 text-xs font-medium opacity-75">{ready > 0 ? `${plural(ready, 'cliente pronto', 'clientes prontos')} para trocar o prêmio` : 'Nenhum cartão completo agora'}</p>
    </div>
  )
}

/** Três bolhas com a área proporcional ao número de clientes em cada situação do cartão. */
function SituationCard({ s }: { s: LoyaltySummary }) {
  const items = [
    { key: 'ready', label: 'Prontos', n: s.readyForReward, bg: '#f2c06a', fg: '#2a1a05' },
    { key: 'progress', label: 'Em andamento', n: s.inProgress, bg: '#e9a3c9', fg: '#3d0d28' },
    { key: 'none', label: 'Sem carimbo', n: s.withoutStamps, bg: '#d9d4dd', fg: '#26222a' },
  ]
  const max = Math.max(1, ...items.map((i) => i.n))
  return (
    <div className="flex min-h-[200px] flex-col rounded-[22px] bg-[#16161d] p-5 text-white sm:min-h-[236px]">
      <p className="text-sm font-medium text-white/65">Cartões por situação</p>
      <div className="flex flex-1 items-end justify-center gap-3 py-3">
        {items.map((i) => {
          const size = Math.round(46 + Math.sqrt(i.n / max) * 58)
          return (
            <div key={i.key} className="grid shrink-0 place-items-center rounded-full text-center leading-none" style={{ width: size, height: size, background: i.bg, color: i.fg }}>
              <span><b className="block text-lg font-bold tabular-nums">{fmtN(i.n)}</b><span className="mt-0.5 block text-[10px] font-medium opacity-80">{i.label}</span></span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function NewCard({ n, recent }: { n: number; recent: LoyaltyCustomerRow[] }) {
  return (
    <div className="flex min-h-[112px] flex-col justify-between rounded-[22px] bg-[#16161d] p-5 text-white">
      <p className="text-sm font-medium text-white/65">Novos em 30 dias</p>
      <div className="flex items-end justify-between gap-3">
        <p className="text-[34px] font-bold leading-none tabular-nums">{fmtN(n)}</p>
        <span className="flex -space-x-2" aria-hidden>{recent.slice(0, 4).map((c) => <Avatar key={c.id} name={c.name} className="size-8 border-2 border-[#16161d] text-xs" />)}</span>
      </div>
    </div>
  )
}

function ReadyCard({ ready, total }: { ready: number; total: number }) {
  return (
    <div className="flex min-h-[112px] flex-col justify-between rounded-[22px] bg-[#ecebe8] p-5 text-[#17161b]">
      <p className="text-sm font-medium opacity-65">Prontos para trocar</p>
      <div>
        <p className="text-[34px] font-bold leading-none tabular-nums">{fmtN(ready)}<span className="ml-1.5 text-sm font-medium opacity-55">de {fmtN(total)}</span></p>
        {ready > 0 && <p className="mt-1.5 text-xs font-semibold text-[#0f4a31]">Avise na próxima visita</p>}
      </div>
    </div>
  )
}

const TABS: { key: LoyaltyFilter | 'all'; label: string }[] = [
  { key: 'all', label: 'Todos' }, { key: 'ready', label: 'Prontos para trocar' }, { key: 'progress', label: 'Em andamento' }, { key: 'none', label: 'Sem carimbo' },
]
const tabCount = (s: LoyaltySummary, k: LoyaltyFilter | 'all') => (k === 'all' ? s.customers : k === 'ready' ? s.readyForReward : k === 'progress' ? s.inProgress : s.withoutStamps)

function Situation({ stamps, needed }: { stamps: number; needed: number }) {
  if (stamps >= needed) return <span className="inline-flex rounded-full bg-ok-soft px-3 py-1 text-xs font-bold text-ok">Pode trocar</span>
  if (stamps > 0) return <span className="inline-flex rounded-full bg-info-soft px-3 py-1 text-xs font-bold text-info">Em andamento</span>
  return <span className="inline-flex rounded-full bg-soft px-3 py-1 text-xs font-bold text-muted">Sem carimbo</span>
}

function Hero({ program, summary, image, isOwner, onEdit, children }: { program: LoyaltyProgram; summary: LoyaltySummary; image: string | null; isOwner: boolean; onEdit: () => void; children: React.ReactNode }) {
  return (
    <section aria-label="Clube de fidelidade" className="relative overflow-hidden rounded-[28px] text-white" style={{ background: image ? '#16161d' : 'linear-gradient(135deg, #1c2352 0%, #3b2a7a 48%, #151833 100%)' }}>
      {image && <img src={image} alt="" className="absolute inset-0 size-full object-cover" loading="lazy" />}
      <div aria-hidden className="absolute inset-0" style={{ background: 'linear-gradient(180deg, rgba(8,8,14,0.35) 0%, rgba(8,8,14,0.55) 38%, rgba(8,8,14,0.9) 100%)' }} />
      <div className="relative flex min-h-[330px] flex-col justify-between gap-6 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[28px] font-bold leading-tight sm:text-4xl">Clientes e Clube</h1>
            <p className="mt-2 max-w-xl text-lg font-semibold leading-snug">{ruleLine(program)}</p>
            <p className="mt-1 max-w-xl text-sm text-white/75">{program.minPurchaseCents > 0 ? `Vale carimbo a partir de ${brl(program.minPurchaseCents)} em consumo.` : 'Toda comanda paga vale carimbo.'} Um carimbo por cliente por dia.</p>
          </div>
          <div className="flex items-center gap-2.5">
            <span className={cx('inline-flex min-h-9 items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-sm font-semibold', program.active ? 'bg-[#bdeccd] text-[#0f4a31]' : 'bg-[#f7e8b8] text-[#5a4308]')}><span aria-hidden className="size-2 rounded-full bg-current" />{program.active ? 'Programa ligado' : 'Programa pausado'}</span>
            {isOwner && <button type="button" onClick={onEdit} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-[#12131a] hover:bg-white/90"><Pencil className="size-4" aria-hidden /> Programa</button>}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[1.5fr_1.1fr_0.9fr]" data-total={summary.customers}>{children}</div>
      </div>
    </section>
  )
}

export default function Loyalty() {
  const { isOwner } = useCompanyAuth()
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [filter, setFilter] = useState<LoyaltyFilter | 'all'>('all')
  const [sort, setSort] = useState<Sort>('name')
  const [editing, setEditing] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)

  // Espera a pessoa parar de digitar antes de buscar; busca nova volta para a primeira página.
  useEffect(() => {
    const t = window.setTimeout(() => { setSearch(q.trim()); setLimit(PAGE) }, 300)
    return () => window.clearTimeout(t)
  }, [q])

  const list = useLiveLoad(
    () => api<LoyaltyList>(`/tenant/admin/loyalty/customers?limit=${limit}&sort=${sort}${filter !== 'all' ? `&filter=${filter}` : ''}${search ? `&q=${encodeURIComponent(search)}` : ''}`),
    [search, limit, filter, sort], isLoyalty,
  )
  // Os mais novos alimentam as bolhas de rostos (uma busca pequena à parte, que não muda com a busca ou o filtro da lista).
  const recent = useLiveLoad(() => api<LoyaltyList>('/tenant/admin/loyalty/customers?sort=recent&limit=8'), [], isLoyalty)
  // Foto da faixa: a primeira do carrossel que o cliente vê. Se não der para ler (ou não houver), a faixa fica lisa.
  const club = useLoad(() => api<{ images: { url: string }[] }>('/tenant/admin/vitrine/club').catch(() => ({ images: [] as { url: string }[] })), [])
  const data = list.data
  const program = data?.program ?? null
  const summary = data?.summary ?? recent.data?.summary ?? null

  return (
    <>
      {list.loading && !data ? <Spinner /> : list.error && !data ? <ErrorBox message={list.error} onRetry={() => void list.reload()} /> : data && summary && (
        !program ? (
          <div className="space-y-4">
            <h1 className="text-[28px] font-bold leading-tight sm:text-4xl">Clientes e Clube</h1>
            <Empty>
              <p className="font-medium text-ink">O programa de carimbos ainda não foi criado.</p>
              <p className="mt-1">{isOwner ? 'Escolha quantos carimbos formam um prêmio e o que o cliente ganha. Leva um minuto.' : 'O dono ainda não criou o programa.'}</p>
              {isOwner && <div className="mt-4"><Button variant="primary" onClick={() => setEditing(true)}><Gift className="size-4" aria-hidden /> Criar o programa</Button></div>}
            </Empty>
          </div>
        ) : (
          <div className="space-y-5">
            <Hero program={program} summary={summary} image={club.data?.images[0]?.url ?? null} isOwner={isOwner} onEdit={() => setEditing(true)}>
              <BigCard total={summary.customers} ready={summary.readyForReward} recent={recent.data?.customers ?? []} />
              <SituationCard s={summary} />
              <div className="grid grid-cols-1 gap-3 sm:col-span-2 sm:grid-cols-2 xl:col-span-1 xl:grid-cols-1">
                <NewCard n={summary.newLast30Days} recent={recent.data?.customers ?? []} />
                <ReadyCard ready={summary.readyForReward} total={summary.customers} />
              </div>
            </Hero>

            <p className="px-1 text-sm text-muted">
              {fmtN(summary.customers)} {summary.customers === 1 ? 'cliente com cartão' : 'clientes com cartão'} · {fmtN(summary.stampsLast30Days)} {summary.stampsLast30Days === 1 ? 'carimbo' : 'carimbos'} e {fmtN(summary.rewardsLast30Days)} {summary.rewardsLast30Days === 1 ? 'prêmio trocado' : 'prêmios trocados'} nos últimos 30 dias
            </p>

            <div className="flex flex-wrap items-center gap-2.5">
              <div role="tablist" aria-label="Situação do cartão" className="flex max-w-full gap-1.5 overflow-x-auto rounded-full bg-soft p-1 [scrollbar-width:none]">
                {TABS.map((t) => {
                  const on = filter === t.key
                  return (
                    <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => { setFilter(t.key); setLimit(PAGE) }} className={cx('min-h-10 shrink-0 whitespace-nowrap rounded-full px-3.5 text-sm font-semibold transition-colors', on ? 'bg-card text-ink shadow-[var(--adm-shadow)]' : 'text-muted hover:text-ink')}>
                      {t.label} <span className="tabular-nums opacity-60">{fmtN(tabCount(summary, t.key))}</span>
                    </button>
                  )
                })}
              </div>
              <div className="relative min-w-[13rem] flex-1 sm:max-w-sm">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar por nome ou WhatsApp" aria-label="Procurar cliente" maxLength={40} className="!rounded-full !pl-10" />
              </div>
              <label className="relative ml-auto shrink-0">
                <span className="sr-only">Ordenar clientes</span>
                <select value={sort} onChange={(e) => { setSort(e.target.value as Sort); setLimit(PAGE) }} className="min-h-11 cursor-pointer appearance-none rounded-full border border-edge bg-transparent py-2 pl-4 pr-9 text-sm font-semibold text-ink outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
                  <option value="name">Por nome</option>
                  <option value="recent">Mais recentes primeiro</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              </label>
            </div>

            {data.customers.length === 0 ? (
              <Empty>
                {search
                  ? <p>Nenhum cliente encontrado para “{search}”.</p>
                  : filter !== 'all'
                    ? <p>Nenhum cliente nesta situação agora.</p>
                    : <><p className="font-medium text-ink">Ainda não há clientes com cartão.</p><p className="mt-1">Depois que o cliente pedir, ele vê “Criar meu cartão” no celular, na própria tela da mesa. A conta paga rende o primeiro carimbo.</p></>}
              </Empty>
            ) : (
              <>
                <div className="ui-card overflow-hidden rounded-[24px]">
                  <div className="hidden grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_minmax(0,0.9fr)] gap-4 border-b border-line px-5 py-3 text-xs font-semibold text-muted xl:grid" aria-hidden>
                    <span>Cliente</span><span>WhatsApp</span><span>Carimbos</span><span>Situação</span><span>Último carimbo</span>
                  </div>
                  <ul className="divide-y divide-line" aria-label="Clientes">
                    {data.customers.map((c) => (
                      <li key={c.id}>
                        <button onClick={() => setOpenId(c.id)} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 text-left hover:bg-soft/60 focus-visible:bg-soft/60 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_minmax(0,0.9fr)] xl:gap-x-4 xl:px-5">
                          <span className="flex min-w-0 items-center gap-3 xl:col-span-1">
                            <Avatar name={c.name} className="size-10 text-base" />
                            <span className="min-w-0">
                              <span className="block truncate font-semibold">{c.name}</span>
                              <span className="block truncate text-xs text-muted">Desde {since.format(new Date(c.createdAt))}</span>
                            </span>
                          </span>
                          <span className="hidden truncate text-sm tabular-nums text-muted xl:block">{c.phone ?? 'Sem WhatsApp'}</span>
                          <span className="col-span-3 col-start-1 row-start-2 space-y-1 xl:col-span-1 xl:col-start-auto xl:row-start-auto">
                            <span className="flex items-baseline gap-1.5 text-sm tabular-nums"><b className="text-base font-semibold">{c.stamps}</b><span className="text-muted">/ {program.stampsNeeded} {stampWord(program.stampsNeeded)}</span></span>
                            <StampBar stamps={c.stamps} needed={program.stampsNeeded} />
                          </span>
                          <span className="col-start-3 row-start-1 justify-self-end xl:col-start-auto xl:row-start-auto xl:justify-self-start"><Situation stamps={c.stamps} needed={program.stampsNeeded} /></span>
                          <span className="hidden truncate text-sm text-muted xl:block">{c.lastStampAt ? timeAgo(c.lastStampAt) : 'Ainda sem carimbo'}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="flex items-center justify-between gap-3 px-1 text-sm text-muted">
                  <span>{data.customers.length} de {data.total} {data.total === 1 ? 'cliente' : 'clientes'}{search ? ' na busca' : ''}</span>
                  {data.customers.length < data.total && limit < 100 && <Button small onClick={() => setLimit((l) => Math.min(100, l + PAGE))}>Ver mais</Button>}
                  {data.customers.length < data.total && limit >= 100 && <span>Refine a busca para achar os demais.</span>}
                </div>
              </>
            )}
          </div>
        )
      )}

      {editing && <ProgramModal program={program} onClose={() => setEditing(false)} onSaved={() => { void list.reload(); void recent.reload() }} />}
      {openId && <CustomerModal id={openId} isOwner={isOwner} onClose={() => setOpenId(null)} onChanged={() => { void list.reload(); void recent.reload() }} />}
    </>
  )
}
