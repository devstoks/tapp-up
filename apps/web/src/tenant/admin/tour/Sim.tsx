/**
 * As telas "de mentira" do passeio. Parecem o painel de verdade (mesmas cores, mesmos estados, mesmas palavras), mas só leem a
 * foto (`Snap`) do passo atual: nenhuma delas fala com a API. O que for tocado e não for o alvo do passo só faz o aviso "neste passo...".
 */
import { Banknote, Boxes, ChefHat, ConciergeBell, History, LayoutDashboard, LayoutGrid, ReceiptText, Send, Store, UtensilsCrossed, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { brl } from '../../../lib/format'
import { cx } from '../../../panel/ui'
import { IconSquare, StateChip, type IconTone, type UiState } from '../kit'
import type { Flags, Page, Sample, Snap, Target } from './script'

export const PAGES: Record<Page, { label: string; icon: LucideIcon; tone: IconTone }> = {
  hoje: { label: 'Visão do dia', icon: LayoutDashboard, tone: 'day' },
  salao: { label: 'Salão', icon: LayoutGrid, tone: 'day' },
  comandas: { label: 'Comandas', icon: ReceiptText, tone: 'day' },
  cozinha: { label: 'Cozinha', icon: ChefHat, tone: 'day' },
  balcao: { label: 'Balcão', icon: Store, tone: 'day' },
  levar: { label: 'Para levar', icon: ConciergeBell, tone: 'day' },
  caixa: { label: 'Caixa', icon: Banknote, tone: 'day' },
  cardapio: { label: 'Cardápio', icon: UtensilsCrossed, tone: 'house' },
  estoque: { label: 'Estoque', icon: Boxes, tone: 'house' },
}

/** O item do menu como o painel mostra: com o Salão ligado, "Comandas" vira o Histórico das contas fechadas. */
export const pageInfo = (p: Page, f: Flags): { label: string; icon: LucideIcon; tone: IconTone } => (p === 'comandas' && f.salon ? { label: 'Histórico', icon: History, tone: 'day' } : PAGES[p])

type Act = { target: Target | null; hit: (t: Target) => void; nudge: () => void }
type P = { s: Sample; snap: Snap; act: Act; flags: Flags }

/** Reais inteiros ("R$ 1.240"): nos quadrinhos do topo os centavos só atrapalham. */
const reais = (cents: number) => `R$ ${Math.round(cents / 100).toLocaleString('pt-BR')}`
const hl = (act: Act, t: Target) => (act.target === t ? 'tour-hl' : '')
const card = 'rounded-3xl bg-card p-4 shadow-[var(--adm-shadow)] sm:p-5'
const h3 = 'text-[28px] font-bold leading-tight tracking-tight md:text-[34px]'

const Head = ({ title, sub }: { title: string; sub: string }) => (
  <header className="mb-4">
    <h3 className={h3}>{title}</h3>
    <p className="mt-1 text-[15px] text-muted">{sub}</p>
  </header>
)

// ───────── Mesas ─────────
const BASE: { n: number; st: UiState; cents: number }[] = [
  { n: 1, st: 'free', cents: 0 }, { n: 2, st: 'open', cents: 6400 }, { n: 3, st: 'free', cents: 0 }, { n: 4, st: 'open', cents: 3800 }, { n: 5, st: 'open', cents: 0 },
  { n: 6, st: 'free', cents: 0 }, { n: 7, st: 'open', cents: 8950 }, { n: 8, st: 'free', cents: 0 }, { n: 9, st: 'open', cents: 2100 }, { n: 10, st: 'free', cents: 0 },
]
function tables(s: Sample, snap: Snap) {
  return BASE.map((m) => {
    if (m.n !== 5) return m
    if (snap.m5free) return { ...m, st: 'free' as UiState, cents: 0 }
    if (snap.bill === 'pago') return { ...m, st: 'free' as UiState, cents: 0 }
    if (snap.bill === 'pediu') return { ...m, st: 'bill' as UiState, cents: s.totalCents }
    return snap.order === 'none' ? m : { ...m, cents: s.totalCents }
  })
}
const busy = (s: Sample, snap: Snap) => tables(s, snap).filter((m) => m.st !== 'free').length

/** Quantos pedidos a cozinha tem agora: a Mesa 7 já estava em preparo; a Mesa 5 entra conforme o passo. */
const kitchen = (snap: Snap) => ({ novos: snap.order === 'novo' ? 1 : 0, preparo: 1 + (snap.order === 'preparo' ? 1 : 0), pronto: snap.order === 'pronto' ? 1 : 0 })

// ───────── Hoje ─────────
function Tile({ label, value, sub, tint }: { label: string; value: string; sub: string; tint: string }) {
  return (
    <div className={cx('rounded-3xl p-4 shadow-[var(--adm-shadow)] sm:p-5', tint)}>
      <p className="text-[14px] font-semibold text-muted">{label}</p>
      <p className="mt-1 text-[clamp(22px,3.2cqw,32px)] font-bold leading-tight tracking-tight">{value}</p>
      <p className="mt-0.5 text-[13px] text-muted">{sub}</p>
    </div>
  )
}
export function Hoje({ s, snap, flags }: P) {
  const paid = snap.bill === 'pago'
  const sales = 124000 + (paid ? s.totalCents : 0)
  const orders = 26 + (paid ? 1 : 0)
  const k = kitchen(snap)
  return (
    <>
      <Head title="Hoje" sub="Sábado, resumo do momento" />
      <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
        <Tile label="Vendas hoje" value={reais(sales)} sub={`${orders} pedidos`} tint="bg-accent-soft" />
        <Tile label="Ticket médio" value={reais(Math.round(sales / orders))} sub="por pedido" tint="bg-ok-soft" />
        <Tile label="Mesas ocupadas" value={`${busy(s, snap)} de 10`} sub="agora" tint="bg-info-soft" />
        <Tile label="Na cozinha" value={String(k.novos + k.preparo)} sub="o mais antigo há 6 min" tint="bg-warn-soft" />
      </div>
      <div className="mt-4 grid gap-4 @2xl:grid-cols-2">
        <section className={card} aria-labelledby="sim-need">
          <h4 id="sim-need" className="text-lg font-bold">Precisa de você</h4>
          {flags.stock ? (
            <ul className="mt-3">
              <li className="flex items-center gap-3 rounded-2xl bg-warn-soft px-3 py-3">
                <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-dot-warn" />
                <span className="min-w-0 flex-1 text-[15px] font-semibold text-warn">O insumo principal está abaixo do mínimo</span>
                <span className="shrink-0 text-sm text-muted">Estoque</span>
              </li>
            </ul>
          ) : <p className="mt-3 rounded-2xl bg-ok-soft px-3 py-3 text-[15px] font-semibold text-ok">Nada precisando de você agora.</p>}
        </section>
        <section className={card} aria-labelledby="sim-top">
          <h4 id="sim-top" className="text-lg font-bold">Mais pedidos hoje</h4>
          <ul className="mt-2 divide-y divide-line">
            {[[s.a.name, 18], [s.b.name, 11]].map(([name, qty]) => (
              <li key={name} className="flex items-center justify-between gap-3 py-3 text-[15px]"><span className="min-w-0 truncate font-semibold">{name}</span><span className="font-bold">{qty}</span></li>
            ))}
          </ul>
        </section>
      </div>
    </>
  )
}

// ───────── Comanda da Mesa 5 (a mesma no Salão e em Comandas) ─────────
function Mesa5Panel({ s, act }: { s: Sample; act: Act }) {
  return (
    <section className={cx(card, 'mb-4')} aria-label="Comanda da Mesa 5">
      <div className="flex flex-wrap items-center gap-2"><h4 className="text-xl font-bold">Mesa 5</h4><StateChip state="bill" /></div>
      <ul className="mt-3 divide-y divide-line text-[15px]">
        <li className="flex justify-between gap-3 py-2.5"><span>2 × {s.a.name}</span><span className="font-semibold">{brl(s.a.priceCents * 2)}</span></li>
        <li className="flex justify-between gap-3 py-2.5"><span>1 × {s.b.name}</span><span className="font-semibold">{brl(s.b.priceCents)}</span></li>
      </ul>
      <p className="flex justify-between border-t border-line pt-3 text-lg font-bold"><span>Total</span><span>{s.total}</span></p>
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <button type="button" onClick={() => act.hit('receber')} className={cx('min-h-12 rounded-2xl bg-ink px-4 text-[15px] font-bold text-white', hl(act, 'receber'))}>Receber no Pix</button>
        <button type="button" onClick={act.nudge} className="min-h-12 rounded-2xl bg-soft px-4 text-[15px] font-semibold">Cartão na maquininha</button>
        <button type="button" onClick={act.nudge} className="min-h-12 rounded-2xl bg-soft px-4 text-[15px] font-semibold">Dinheiro</button>
      </div>
    </section>
  )
}
const PaidNote = ({ s }: { s: Sample }) => <p role="status" className="mb-4 rounded-2xl bg-ok-soft px-4 py-3 text-[15px] font-semibold text-ok">Pagamento recebido: Mesa 5, {s.total} no Pix. A mesa voltou a Livre.</p>
/** O aviso de "Mesa 5 chamou o garçom", com o botão "Já atendi" (só com o recurso Chamar o garçom). */
function CallBanner({ act }: { act: Act }) {
  return (
    <section className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl bg-bad-soft px-4 py-3" aria-label="Chamados">
      <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-dot-bad" />
      <span className="min-w-0 flex-1 text-[15px] font-semibold text-bad">Mesa 5 chamou o garçom</span>
      <button type="button" onClick={() => act.hit('atendi')} className={cx('min-h-11 rounded-xl bg-ink px-4 text-[15px] font-bold text-white', hl(act, 'atendi'))}>Já atendi</button>
    </section>
  )
}

// ───────── Salão ─────────
export function Salao({ s, snap, act, flags }: P) {
  const list = tables(s, snap)
  const paid = snap.bill === 'pago'
  return (
    <>
      <Head title="Salão" sub={`${busy(s, snap)} de 10 mesas ocupadas.`} />
      {paid && !snap.panel && <PaidNote s={s} />}
      {flags.bell && snap.call && <CallBanner act={act} />}
      {snap.panel && <Mesa5Panel s={s} act={act} />}
      <ul className="grid grid-cols-2 gap-3 @xl:grid-cols-3 @2xl:grid-cols-4 @4xl:grid-cols-5" aria-label="Mesas">
        {list.map((m) => {
          const free = m.st === 'free'
          const label = `Mesa ${m.n}`
          const calling = m.n === 5 && snap.call
          const isTarget = m.n === 5 && act.target === 'mesa5'
          return (
            <li key={m.n}>
              <button
                type="button"
                onClick={() => (m.n === 5 ? act.hit('mesa5') : act.nudge())}
                aria-label={`${label}, ${calling ? 'Chamando o garçom' : m.st === 'free' ? 'Livre' : m.st === 'open' ? 'Aberta' : 'Pediu a conta'}${m.cents ? `, ${brl(m.cents)}` : ''}`}
                className={cx(
                  'flex min-h-[116px] w-full flex-col items-start gap-2 rounded-3xl p-3.5 text-left',
                  calling ? 'border-2 border-dot-bad bg-card shadow-[var(--adm-shadow)]' : free ? 'border-2 border-dashed border-dot-free bg-card/60' : m.st === 'bill' ? 'border-2 border-dot-warn bg-card shadow-[var(--adm-shadow)]' : 'border-2 border-transparent bg-card shadow-[var(--adm-shadow)]',
                  isTarget && 'tour-hl',
                )}
              >
                <span className="text-lg font-bold">{label}</span>
                <StateChip state={calling ? 'alert' : m.st} className="!text-[13px]">{calling ? 'Chamando' : undefined}</StateChip>
                <span className="text-[15px] font-semibold">{m.cents ? brl(m.cents) : ' '}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

// ───────── Comandas (a lista de contas abertas; é o lugar das mesas quando a empresa não tem o Salão) ─────────
export function Comandas({ s, snap, act, flags }: P) {
  const rows = tables(s, snap).filter((m) => m.st !== 'free')
  const paid = snap.bill === 'pago'
  return (
    <>
      <Head title="Comandas" sub={`${rows.length} ${rows.length === 1 ? 'conta aberta' : 'contas abertas'}.`} />
      {paid && !snap.panel && <PaidNote s={s} />}
      {flags.bell && snap.call && <CallBanner act={act} />}
      {snap.panel && <Mesa5Panel s={s} act={act} />}
      {rows.length === 0 ? <p className="rounded-2xl border border-dashed border-edge/40 px-3 py-8 text-center text-[15px] text-muted">Nenhuma comanda aberta.</p> : (
        <ul className="space-y-2.5" aria-label="Comandas abertas">
          {rows.map((m) => {
            const isTarget = m.n === 5 && act.target === 'mesa5'
            return (
              <li key={m.n}>
                <button type="button" onClick={() => (m.n === 5 ? act.hit('mesa5') : act.nudge())} className={cx('flex w-full flex-wrap items-center gap-3 rounded-2xl bg-card p-3.5 text-left shadow-[var(--adm-shadow)] border-2 border-transparent', isTarget && 'tour-hl')}>
                  <span className="min-w-0 flex-1 basis-32 text-lg font-bold">Mesa {m.n}</span>
                  <StateChip state={m.n === 5 && snap.call ? 'alert' : m.st} className="!text-[13px]">{m.n === 5 && snap.call ? 'Chamando' : undefined}</StateChip>
                  <span className="w-24 text-right text-[15px] font-semibold">{m.cents ? brl(m.cents) : ' '}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

// ───────── Balcão ─────────
// Como a tela de verdade: "No balcão" (só com "Passa pelo balcão"), "Em preparo" e "Saiu da cozinha". A fila de pedidos novos da cozinha NÃO aparece aqui.
export function Balcao({ s, snap, act, flags }: P) {
  const o = snap.order
  const mine = s.order.replace(' e ', ', ')
  const queued = o === 'novo' ? 1 : 0
  return (
    <>
      <Head title="Balcão" sub={flags.viaCounter ? 'Confira e envie para a cozinha. Depois acompanhe o que está em preparo e o que já saiu.' : 'Acompanhe o que está em preparo e o que já saiu, pronto para levar à mesa.'} />
      {queued > 0 && <p className="mb-3 inline-block rounded-full bg-soft px-3.5 py-2 text-[14px] font-semibold text-muted">1 pedido aguarda na cozinha</p>}
      <div className={cx('grid gap-3', flags.viaCounter ? '@2xl:grid-cols-3' : '@2xl:grid-cols-2')}>
        {flags.viaCounter && (
          <Column title="No balcão" count={o === 'balcao' ? 1 : 0} empty="Nenhum pedido esperando. Quando uma mesa pedir, ele aparece aqui.">
            {o === 'balcao' && <Ticket mark hot title="Mesa 5" age="agora" text={mine} note="Obs.: tudo junto, por favor" primary hlc={hl(act, 'send')} label="Enviar para a cozinha" action={() => act.hit('send')} />}
          </Column>
        )}
        <Column title="Em preparo" count={kitchen(snap).preparo} empty="Nada em preparo agora.">
          {o === 'preparo' && <Ticket mark hot title="Mesa 5" age="há 4 min" text={mine} note="Obs.: tudo junto, por favor" />}
          <Ticket title="Mesa 7" age="há 6 min" text={`2 × ${s.b.name}`} label="Marcar como pronto" action={act.nudge} />
        </Column>
        <Column title="Saiu da cozinha" count={o === 'pronto' ? 1 : 0} empty="O que sair da cozinha para a mesa fica aqui.">
          {o === 'pronto' && <Ticket mark hot title="Mesa 5" age="há 3 min" text={mine} note="Pode levar à mesa" />}
        </Column>
      </div>
    </>
  )
}

// ───────── Para levar (garçom) ─────────
export function Levar({ s, snap, act }: P) {
  const ready = snap.order === 'pronto'
  return (
    <>
      <Head title="Para levar" sub="Pedidos prontos esperando na cozinha." />
      {ready ? (
        <ul className="grid gap-3 @2xl:grid-cols-2">
          <Ticket mark hot title="Mesa 5" age="pronto há 1 min" text={s.order.replace(' e ', ', ')} primary hlc={hl(act, 'deliver')} label="Entregue na mesa" action={() => act.hit('deliver')} />
        </ul>
      ) : <p className="rounded-2xl border border-dashed border-edge/40 px-3 py-8 text-center text-[15px] text-muted">Nada pronto para levar agora. Quando a cozinha terminar um pedido, você é avisado.</p>}
    </>
  )
}

// ───────── Cozinha ─────────
function Ticket({ title, age, text, note, hot, action, label, primary, mark, hlc, icon }: { title: string; age: string; text: string; note?: string; hot?: boolean; action?: () => void; label?: string; primary?: boolean; mark?: boolean; hlc?: string; icon?: ReactNode }) {
  return (
    <li className={cx('flex flex-col gap-2 rounded-2xl bg-card p-3.5 shadow-[var(--adm-shadow)] border-2', hot ? 'border-accent-ink' : 'border-transparent')} {...(mark ? { 'data-tour-new': '' } : {})}>
      <div className="flex items-baseline justify-between gap-2"><span className="text-lg font-bold">{title}</span><span className="text-[13px] text-muted">{age}</span></div>
      <p className="text-[15px] leading-snug">{text}</p>
      {note && <p className="text-[14px] font-semibold text-warn">{note}</p>}
      {label && action && <button type="button" onClick={action} className={cx('mt-1 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-3 text-[15px]', primary ? 'bg-ink font-bold text-white' : 'bg-soft font-semibold', hlc)}>{icon}{label}</button>}
    </li>
  )
}
function Column({ title, count, empty, children }: { title: string; count: number; empty: string; children?: ReactNode }) {
  return (
    <section className="rounded-3xl bg-soft p-3" aria-label={title}>
      <h4 className="mb-2 flex items-center gap-2 px-1 text-[15px] font-bold">{title} <span className="grid min-w-6 place-items-center rounded-full bg-card px-1.5 text-[13px] leading-6">{count}</span></h4>
      {count ? <ul className="space-y-2.5">{children}</ul> : <p className="px-1 py-4 text-[14px] leading-snug text-muted">{empty}</p>}
    </section>
  )
}
export function Cozinha({ s, snap, act, as = 'Cozinha', sub = 'Os pedidos andam da esquerda para a direita.' }: P & { as?: string; sub?: string }) {
  const o = snap.order
  const mine = `${s.order.replace(' e ', ', ')}`
  return (
    <>
      <Head title={as} sub={sub} />
      <div className="grid gap-3 @2xl:grid-cols-3">
        <Column title="Novos" count={o === 'novo' ? 1 : 0} empty="Nenhum pedido novo. Quando um cliente pedir, ele aparece aqui.">
          {o === 'novo' && <Ticket mark hot title="Mesa 5" age="agora" text={mine} note="Obs.: tudo junto, por favor" primary hlc={hl(act, 'start')} label="Começar a preparar" action={() => act.hit('start')} />}
        </Column>
        <Column title="Preparando" count={kitchen(snap).preparo} empty="Nada em preparo agora.">
          {o === 'preparo' && <Ticket mark hot title="Mesa 5" age="há 4 min" text={mine} note="Obs.: tudo junto, por favor" primary hlc={hl(act, 'ready')} label="Marcar como pronto" action={() => act.hit('ready')} />}
          <Ticket title="Mesa 7" age="há 6 min" text={`2 × ${s.b.name}`} label="Marcar como pronto" action={act.nudge} />
        </Column>
        <Column title="Pronto" count={o === 'pronto' ? 1 : 0} empty="O que estiver pronto para levar à mesa fica aqui.">
          {o === 'pronto' && <Ticket mark hot title="Mesa 5" age="há 3 min" text={mine} note="Pode levar à mesa" />}
        </Column>
      </div>
    </>
  )
}

// ───────── Caixa ─────────
export function Caixa({ s, snap, act }: P) {
  const paid = snap.bill === 'pago'
  const pix = 42800 + (paid ? s.totalCents : 0)
  const rows: [string, number][] = [['Pix', pix], ['Cartão', 61200], ['Dinheiro', 20000]]
  return (
    <>
      <Head title="Caixa" sub="Caixa aberto desde as 10h02." />
      <section className={card} aria-label="Entradas do dia">
        <ul className="divide-y divide-line">
          {rows.map(([name, cents]) => <li key={name} className="flex items-center justify-between gap-3 py-3.5 text-[17px]"><span className="font-semibold">{name}</span><span className="font-bold">{brl(cents)}</span></li>)}
        </ul>
        <p className="flex items-center justify-between border-t border-line pt-4 text-xl font-bold"><span>Total do dia</span><span>{brl(rows.reduce((n, r) => n + r[1], 0))}</span></p>
        <button type="button" onClick={act.nudge} className="mt-4 min-h-12 w-full rounded-2xl bg-ink px-4 text-[15px] font-bold text-white sm:w-auto">Fechar caixa</button>
      </section>
    </>
  )
}

// ───────── Cardápio ─────────
function Switch({ on, label, onClick, className }: { on: boolean; label: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onClick} className={cx('grid h-11 w-[68px] shrink-0 place-items-center rounded-full', className)}>
      <span aria-hidden className={cx('relative block h-9 w-[60px] rounded-full transition-colors', on ? 'bg-house' : 'bg-edge')}>
        <span className={cx('absolute top-1 size-7 rounded-full bg-white shadow transition-all', on ? 'left-[28px]' : 'left-1')} />
      </span>
    </button>
  )
}
export function Cardapio({ s, snap, act }: P) {
  const rows = [{ item: s.a, on: true, target: false }, { item: s.b, on: !snap.paused, target: true }]
  return (
    <>
      <Head title="Cardápio" sub="O que está ligado aparece para o cliente." />
      <section className={card} aria-label="Itens do cardápio">
        <ul className="divide-y divide-line">
          {rows.map(({ item, on, target }) => (
            <li key={item.name} className="flex items-center gap-2 py-3 sm:gap-3 sm:py-3.5">
              <div className="min-w-0 flex-1 leading-tight"><p className="truncate text-[17px] font-semibold">{item.name}</p><p className="text-[14px] text-muted">{brl(item.priceCents)}</p></div>
              <StateChip state={on ? 'open' : 'alert'}>{on ? 'Disponível' : 'Acabou'}</StateChip>
              <Switch on={on} label={`${item.name}: ${on ? 'ligado' : 'desligado'}`} onClick={() => (target ? act.hit('switch') : act.nudge())} className={target ? hl(act, 'switch') : ''} />
            </li>
          ))}
        </ul>
        <p className="border-t border-line pt-3 text-[14px] text-muted">Aqui entram todos os itens do seu cardápio. Estes são só de exemplo.</p>
      </section>
    </>
  )
}

// ───────── Estoque ─────────
const STOCK = [
  { name: 'Insumo principal', qty: '9 un · mínimo 40 un', pct: 22, low: true },
  { name: 'Embalagens', qty: '120 un · mínimo 50 un', pct: 80, low: false },
  { name: 'Acompanhamentos', qty: '35 un · mínimo 20 un', pct: 70, low: false },
  { name: 'Descartáveis', qty: '300 un · mínimo 100 un', pct: 90, low: false },
]
export function Estoque({ act }: P) {
  return (
    <>
      <Head title="Estoque" sub="Cada pedido preparado baixa os insumos sozinho." />
      <section className={card} aria-label="Insumos">
        <ul>
          {STOCK.map((r) => (
            <li key={r.name} className="border-b border-line last:border-0">
              <button
                type="button"
                onClick={() => (r.low ? act.hit('insumo') : act.nudge())}
                className={cx('flex w-full flex-wrap items-center gap-3 rounded-2xl px-3 py-3 text-left', r.low && act.target === 'insumo' && 'tour-hl bg-warn-soft')}
              >
                <span className="block min-w-0 flex-1 basis-44 leading-tight"><span className="block text-[17px] font-semibold">{r.name}</span><span className="block text-[14px] text-muted">{r.qty}</span></span>
                <span className="block h-2 flex-1 basis-28 overflow-hidden rounded-full bg-line" aria-hidden><span className={cx('block h-full rounded-full', r.low ? 'bg-bad' : 'bg-house')} style={{ width: `${r.pct}%` }} /></span>
                <StateChip state={r.low ? 'alert' : 'open'}>{r.low ? 'Repor' : 'Em dia'}</StateChip>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

export const SCREEN: Record<Page, (p: P) => ReactNode> = {
  hoje: (p) => <Hoje {...p} />, salao: (p) => <Salao {...p} />, comandas: (p) => <Comandas {...p} />, cozinha: (p) => <Cozinha {...p} />,
  balcao: (p) => <Balcao {...p} />, levar: (p) => <Levar {...p} />,
  caixa: (p) => <Caixa {...p} />, cardapio: (p) => <Cardapio {...p} />, estoque: (p) => <Estoque {...p} />,
}
