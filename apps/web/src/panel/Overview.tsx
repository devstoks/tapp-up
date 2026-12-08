import { AlertTriangle, ArrowRight, Clock, ImageOff, Receipt, Server as ServerIcon, ServerCrash, ShoppingBag, Store, Table2, Wallet } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { LogoMark, logoSrc, presetOf } from '../lib/brandUi'
import { brl, dateOnly, tenantUrl } from '../lib/format'
import { useLoad } from '../lib/hooks'
import type { CompanyRow, OverviewData } from '../lib/types'
import { useAuth } from './auth'
import { StatusChip } from './badges'
import { Empty, ErrorBox, Spinner, cx } from './ui'

const TZ = 'America/Sao_Paulo'

function greeting(name: string) {
  const h = Number(new Date().toLocaleString('pt-BR', { hour: 'numeric', hour12: false, timeZone: TZ }))
  return `${h < 5 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'}, ${name.split(' ')[0]}`
}
const todayLabel = () => {
  const t = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ })
  return t.charAt(0).toUpperCase() + t.slice(1)
}
function uptimeLabel(sec: number) {
  if (sec < 90) return 'há instantes'
  if (sec < 3600) return `há ${Math.round(sec / 60)} min`
  if (sec < 86400) return `há ${Math.floor(sec / 3600)} h`
  const d = Math.floor(sec / 86400)
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`
}

// ───────────── Números do dia ─────────────
function Kpi({ icon, label, children, caption, tint }: { icon: ReactNode; label: string; children: ReactNode; caption: string; tint: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-3xl border border-white/90 p-4 shadow-[0_12px_30px_rgba(60,50,120,.07)] md:gap-4 md:p-5" style={{ background: tint }}>
      <div className="flex items-center gap-2.5">
        <span className="grid size-[34px] shrink-0 place-items-center rounded-xl bg-white text-brand-dark md:size-[38px]">{icon}</span>
        <span className="min-w-0 text-sm font-semibold leading-tight md:text-[15px]">{label}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="whitespace-nowrap font-semibold leading-none tracking-tight tabular-nums" style={{ fontSize: 'clamp(28px, 2.7vw, 44px)' }}>{children}</span>
        <span className="text-sm leading-tight text-muted">{caption}</span>
      </div>
    </div>
  )
}

// ───────────── Servidor ─────────────
function Meter({ label, value, caption, pct }: { label: string; value: ReactNode; caption?: string; pct: number }) {
  const high = pct >= 85
  return (
    <div className="flex min-w-[140px] flex-1 flex-col gap-2">
      <span className="text-sm text-muted">{label}</span>
      <span className="text-[30px] font-semibold leading-none tracking-tight">{value}{caption && <span className="ml-1.5 text-[15px] font-medium text-muted">{caption}</span>}</span>
      <div className="h-2 overflow-hidden rounded-full bg-[#e6e3f2]" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <div className={cx('h-full rounded-full transition-all', high ? 'bg-bad' : 'bg-brand')} style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
      </div>
    </div>
  )
}

function Row({ label, children, last }: { label: string; children: ReactNode; last?: boolean }) {
  return <div className={cx('flex min-h-11 flex-1 items-center justify-between gap-3', !last && 'border-b border-ink/[.06]')}><span className="text-[15px]">{label}</span><span className="text-right text-sm">{children}</span></div>
}
const Status = ({ ok, children }: { ok: boolean; children: ReactNode }) => (
  <span className={cx('inline-flex items-center gap-2 font-semibold', ok ? 'text-ok' : 'text-bad')}><span aria-hidden className="size-2 rounded-full" style={{ background: ok ? '#34c759' : '#e5484d' }} />{children}</span>
)

function ServerCard({ d }: { d: OverviewData }) {
  const { system: s, servers } = d
  const memPct = s.memory ? (s.memory.usedBytes / s.memory.totalBytes) * 100 : 0
  const diskPct = s.disk ? (s.disk.usedBytes / s.disk.totalBytes) * 100 : 0
  const GB = 1024 ** 3
  const gb = (n: number) => (n / GB).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
  return (
    <section className="glass flex min-w-0 flex-[1.55_1_520px] flex-col gap-5 rounded-3xl p-5 md:p-6" aria-labelledby="srv-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-[14px] bg-brand-soft text-brand-dark"><ServerIcon className="size-[22px]" aria-hidden /></span>
          <div className="leading-tight"><h2 id="srv-title" className="text-xl font-bold">Servidor principal</h2><p className="text-sm text-muted">{servers.primary ?? 'Este servidor'} · {s.cpu.cores} {s.cpu.cores === 1 ? 'processador' : 'processadores'}{s.memory ? `, ${gb(s.memory.totalBytes)} GB de memória` : ''}</p></div>
        </div>
        <span className="inline-flex min-h-8 items-center gap-2 rounded-full bg-ok-soft px-3 text-sm font-semibold text-ok"><span aria-hidden className="size-2 rounded-full bg-[#34c759]" />API no ar {uptimeLabel(s.uptimeSec)}</span>
      </div>

      <div className="flex flex-wrap gap-5">
        {s.cpu.loadPct !== null && <Meter label="Processador" value={`${s.cpu.loadPct}%`} pct={s.cpu.loadPct} />}
        {s.memory && <Meter label="Memória" value={gb(s.memory.usedBytes)} caption={`de ${gb(s.memory.totalBytes)} GB`} pct={memPct} />}
        {s.disk && <Meter label="Disco" value={gb(s.disk.usedBytes)} caption={`de ${gb(s.disk.totalBytes)} GB`} pct={diskPct} />}
      </div>

      <div className="flex flex-1 flex-col border-t border-ink/[.08]">
        <Row label="Painel e API"><Status ok>No ar</Status></Row>
        <Row label="Banco de dados">{s.db.ok ? <Status ok>No ar{s.db.ms !== null && ` · ${s.db.ms} ms`}</Status> : <Status ok={false}>Não respondeu</Status>}</Row>
        <Row label="Versão">{s.version} · Node {s.node.replace(/^v/, '')}</Row>
        {servers.extra.length === 0 ? (
          <Row label="Servidores extras" last><span className="text-muted">Nenhum ainda · as empresas moram todas neste</span></Row>
        ) : (
          servers.extra.map((x, i) => (
            <Row key={x.id} label={`Servidor ${x.name}`} last={i === servers.extra.length - 1}>
              {x.active ? <Status ok={x.online}>{x.online ? 'No ar' : 'Sem sinal'}</Status> : <span className="text-muted">Desativado</span>}
              <span className="ml-2 text-muted">· {x.companies} {x.companies === 1 ? 'empresa' : 'empresas'}</span>
            </Row>
          ))
        )}
      </div>
    </section>
  )
}

// ───────────── Avisos ─────────────
type Item = { id: string; tone: 'warn' | 'info' | 'brand' | 'bad'; title: string; text: string; to: string | null }
const TONE = {
  bad: { bg: 'bg-bad-soft', fg: 'text-bad', Icon: ServerCrash },
  warn: { bg: 'bg-warn-soft', fg: 'text-warn', Icon: AlertTriangle },
  info: { bg: 'bg-info-soft', fg: 'text-info', Icon: Clock },
  brand: { bg: 'bg-brand-soft', fg: 'text-brand-dark', Icon: ImageOff },
} as const
const ORDER = { bad: 0, warn: 1, info: 2, brand: 3 } as const

function Attention({ d }: { d: OverviewData }) {
  const items: Item[] = [
    ...(d.billing?.overdueCompanies ?? []).map((c): Item => ({ id: `due-${c.id}`, tone: 'bad', title: `${c.name} com pagamento em atraso`, text: `${brl(c.cents)} em aberto, vencido desde ${dateOnly(c.oldestDue)}.`, to: `/empresas/${c.id}` })),
    ...d.attention,
  ].sort((a, b) => ORDER[a.tone] - ORDER[b.tone])
  return (
    <section className="glass flex min-w-0 flex-[1_1_320px] flex-col gap-3.5 rounded-3xl p-5 md:p-6" aria-labelledby="att-title">
      <h2 id="att-title" className="text-xl font-bold">Precisa de atenção</h2>
      {items.length === 0 ? <Empty>Tudo em ordem por aqui. Quando algo pedir um olhar, aparece neste lugar.</Empty> : items.slice(0, 4).map((a) => {
        const t = TONE[a.tone]
        const body = (
          <>
            <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl bg-white', t.fg)}>{a.id.startsWith('due-') ? <Wallet className="size-5" aria-hidden /> : <t.Icon className="size-5" aria-hidden />}</span>
            <span className="flex flex-col gap-0.5"><span className="text-[15px] font-semibold">{a.title}</span><span className="text-sm text-ink/75">{a.text}</span></span>
          </>
        )
        return a.to
          ? <Link key={a.id} to={a.to} className={cx('flex gap-3 rounded-[18px] p-3.5 transition hover:brightness-[.98]', t.bg)}>{body}</Link>
          : <div key={a.id} className={cx('flex gap-3 rounded-[18px] p-3.5', t.bg)}>{body}</div>
      })}
      {items.length > 4 && <p className="px-1 text-sm text-muted">e mais {items.length - 4} {items.length - 4 === 1 ? 'aviso' : 'avisos'}: abra a lista de empresas para ver.</p>}
    </section>
  )
}

// ───────────── Pedidos por hora ─────────────
function HourChart({ byHour, total }: { byHour: number[]; total: number }) {
  const [table, setTable] = useState(false)
  const first = byHour.findIndex((n) => n > 0)
  const last = byHour.length - 1 - [...byHour].reverse().findIndex((n) => n > 0)
  const from = Math.min(10, first === -1 ? 10 : first)
  const to = Math.max(22, last < 0 ? 22 : last)
  const hours = Array.from({ length: to - from + 1 }, (_, i) => from + i)
  const max = Math.max(...byHour, 1)
  const peakHour = byHour.indexOf(Math.max(...byHour))
  const peak = total > 0 ? `pico às ${peakHour}h com ${byHour[peakHour]} ${byHour[peakHour] === 1 ? 'pedido' : 'pedidos'}` : 'nenhum pedido ainda'
  return (
    <section className="glass flex min-w-0 flex-[1.55_1_520px] flex-col gap-4 rounded-3xl p-5 md:p-6" aria-labelledby="hour-title">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="leading-tight"><h2 id="hour-title" className="text-xl font-bold">Pedidos por hora</h2><p className="mt-1 text-sm text-muted">Hoje · {peak}</p></div>
        {total > 0 && <button type="button" onClick={() => setTable((v) => !v)} className="min-h-11 rounded-xl px-3 text-sm font-semibold text-brand hover:bg-white/70">{table ? 'Ver gráfico' : 'Ver como tabela'}</button>}
      </div>
      {total === 0 ? <Empty>Os pedidos de hoje aparecem aqui assim que o primeiro chegar.</Empty> : table ? (
        <table className="w-full text-sm">
          <caption className="sr-only">Pedidos de hoje por hora</caption>
          <thead><tr className="text-left text-muted"><th className="py-2 font-medium">Hora</th><th className="py-2 text-right font-medium">Pedidos</th></tr></thead>
          <tbody>{hours.map((h) => <tr key={h} className="border-t border-ink/[.06]"><td className="py-2">{h}h</td><td className="py-2 text-right tabular-nums">{byHour[h]}</td></tr>)}</tbody>
        </table>
      ) : (
        <>
          <div className="relative mt-6 min-h-[168px] flex-1 border-b border-ink/[.14]">
            <span aria-hidden className="absolute -top-5 right-0 text-xs text-muted">{max}</span>
            <span aria-hidden className="absolute inset-x-0 top-0 border-t border-ink/[.06]" />
            <span aria-hidden className="absolute inset-x-0 top-1/2 border-t border-ink/[.06]" />
            <div className="absolute inset-0 flex items-end gap-2">
              {hours.map((h) => {
                const n = byHour[h]!
                const pct = n === 0 ? 0 : Math.max(5, (n / max) * 100)
                return (
                  <div key={h} className="group relative flex h-full min-w-0 flex-1 items-end justify-center">
                    <span role="tooltip" className="pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-[10px] bg-ink px-2.5 py-1.5 text-[13px] font-semibold text-white opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100" style={{ bottom: `calc(${n === 0 ? 0 : pct}% + 8px)` }}>{h}h · {n} {n === 1 ? 'pedido' : 'pedidos'}</span>
                    <button
                      type="button" aria-label={`${h} horas: ${n} ${n === 1 ? 'pedido' : 'pedidos'}`}
                      className={cx('w-full max-w-[30px] rounded-t-[4px] border-0 p-0 outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand', n === 0 ? 'bg-ink/10' : h === peakHour ? 'bg-brand' : 'bg-[#7c5cf0] hover:bg-brand')}
                      style={n === 0 ? { height: 3 } : { height: `${pct}%` }}
                    />
                  </div>
                )
              })}
            </div>
          </div>
          <div className="flex gap-2" aria-hidden>{hours.map((h) => <span key={h} className="min-w-0 flex-1 text-center text-xs text-muted">{h}h</span>)}</div>
        </>
      )}
    </section>
  )
}

// ───────────── Empresas ─────────────
function CompaniesCard({ rows }: { rows: CompanyRow[] }) {
  const { meta } = useAuth()
  const niche = (k: string | null) => meta?.niches.find((n) => n.key === k)?.label
  return (
    <section className="glass flex min-w-0 flex-[1_1_320px] flex-col gap-1.5 rounded-3xl p-5 md:p-6" aria-labelledby="co-title">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 id="co-title" className="text-xl font-bold">Empresas</h2>
        <Link to="/empresas" className="inline-flex min-h-11 items-center gap-1 rounded-xl px-3 text-[15px] font-semibold text-brand hover:bg-white/70">Ver todas <ArrowRight className="size-4" aria-hidden /></Link>
      </div>
      {rows.length === 0 ? <Empty>Nenhuma empresa cadastrada ainda.</Empty> : rows.map((c) => (
        <div key={c.id} className="flex items-center gap-3 border-t border-ink/[.06] py-2">
          <LogoMark name={c.name} preset={presetOf(meta?.brandPresets, c.brandPreset)} src={logoSrc(c)} size={44} />
          <Link to={`/empresas/${c.id}`} className="min-w-0 flex-1 leading-tight hover:text-brand"><span className="block text-[15px] font-semibold">{c.name}</span><span className="text-[13px] text-muted">{niche(c.niche) ?? 'Nicho não definido'}</span></Link>
          <a href={`${tenantUrl(c.slug)}/admin`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center justify-center rounded-[14px] bg-white px-3.5 text-sm font-semibold text-brand shadow-[0_1px_2px_rgba(23,21,31,.08)] hover:bg-[#f7f6fc]">Abrir painel</a>
        </div>
      ))}
    </section>
  )
}

export default function Overview() {
  const { user } = useAuth()
  const { data, error, loading, reload } = useLoad(() => api<OverviewData>('/platform/overview'))
  const companies = useLoad(() => api<{ companies: CompanyRow[] }>('/platform/companies'))
  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox message={error ?? 'Sem dados.'} onRetry={() => void reload()} />
  const registered = Object.entries(data.counts).filter(([k]) => k !== 'CANCELED').reduce((s, [, n]) => s + n, 0)
  const active = data.counts.ACTIVE ?? 0
  const subtitle = `${todayLabel()} · ${active} ${active === 1 ? 'empresa no ar' : 'empresas no ar'}`
  const onlyMain = data.servers.extra.length === 0
  const rows = (companies.data?.companies ?? []).slice(0, 5)
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1.5 pt-1">
        <h1 className="text-[32px] font-bold leading-tight md:text-[38px]">{greeting(user?.name ?? '')}</h1>
        <p className="text-base text-muted">{subtitle}</p>
      </header>

      <section className="grid gap-3 md:gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))' }} aria-label="Números de hoje">
        <Kpi tint="linear-gradient(145deg,#e6e0ff,#f8f5ff)" icon={<Store className="size-5" aria-hidden />} label="Empresas ativas" caption={`de ${registered} cadastradas`}>{active}</Kpi>
        <Kpi tint="linear-gradient(145deg,#d9f3e7,#f3fbf7)" icon={<Receipt className="size-5" aria-hidden />} label="Pedidos hoje" caption={onlyMain ? 'em todas as empresas' : 'no servidor principal'}>{data.today.orders}</Kpi>
        {data.today.salesCents !== null && (
          <Kpi tint="linear-gradient(145deg,#ffe7ce,#fff6ec)" icon={<ShoppingBag className="size-5" aria-hidden />} label="Vendas hoje" caption="em pedidos feitos">
            <span className="mr-1.5 text-[22px] font-semibold text-muted">R$</span>{(data.today.salesCents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </Kpi>
        )}
        <Kpi tint="linear-gradient(145deg,#dcebff,#f2f7ff)" icon={<Table2 className="size-5" aria-hidden />} label="Mesas abertas agora" caption={data.today.openTabs === 1 ? 'comanda aberta' : 'comandas abertas'}>{data.today.openTabs}</Kpi>
      </section>

      <div className="flex flex-wrap items-stretch gap-5">
        <ServerCard d={data} />
        <Attention d={data} />
      </div>

      <div className="flex flex-wrap items-stretch gap-5">
        <HourChart byHour={data.ordersByHour} total={data.today.orders} />
        <CompaniesCard rows={rows} />
      </div>
      {data.recent && data.recent.length > 0 && (
        <p className="px-1 text-sm text-muted">Última atividade: {data.recent[0]!.summary} · <Link to="/atividade" className="font-semibold text-brand hover:underline">ver tudo</Link></p>
      )}
    </div>
  )
}
