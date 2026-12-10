/**
 * Impressão de comanda (bobina térmica de 80 mm ou folha comum).
 *
 * O dono liga em Ajustes ("Imprimir comandas"). Nada aqui fala com a impressora diretamente: montamos uma página pequena
 * dentro de um quadro invisível e pedimos ao NAVEGADOR para imprimir. Assim funciona com qualquer impressora que o
 * computador/tablet já enxerga (USB, rede, Bluetooth), sem instalar nada e sem "procurar impressoras" no sistema.
 *
 * Três papéis:
 *   - Pedido ........ o papel que vai para a cozinha ou o balcão (o que fazer, para qual mesa, observações).
 *   - Comanda da mesa  a conferência da mesa inteira, pessoa por pessoa.
 *   - Comanda da pessoa  só o que uma pessoa pediu e a parte dela.
 *
 * Impressão automática: cada APARELHO escolhe se imprime sozinho os pedidos novos (a impressora da cozinha fica num aparelho só).
 * O navegador mostra a janela "Imprimir" a cada papel, a não ser que ele seja aberto em modo quiosque (explicado em Ajustes).
 */
import { Printer } from 'lucide-react'
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import { api, errMsg } from '../../../lib/api'
import { brl } from '../../../lib/format'
import { useToast } from '../../../panel/ui'
import { useLive } from './live'
import type { MemberItem, StaffOrder, TabDetailData, TabMember } from './types'

// ───────── Preferência deste aparelho ─────────
/** `off` não imprime sozinho · `counter` imprime quando o pedido CHEGA à casa · `kitchen` imprime quando o pedido VAI para a cozinha. */
export type AutoPrintMode = 'off' | 'counter' | 'kitchen'
const AUTO_KEY = 'mc_auto_print'
export const autoPrintMode = (): AutoPrintMode => {
  try {
    const v = localStorage.getItem(AUTO_KEY)
    return v === 'counter' || v === 'kitchen' ? v : 'off'
  } catch { return 'off' }
}
export const rememberAutoPrintMode = (m: AutoPrintMode) => {
  try { localStorage.setItem(AUTO_KEY, m) } catch { /* navegação privada: vale só até recarregar */ }
}

// ───────── Fila de impressão ─────────
let chain: Promise<void> = Promise.resolve()

/** Imprime um por vez: dois pedidos que chegam juntos viram dois papéis, sem um atropelar o outro. */
export function printHtml(html: string): Promise<void> {
  chain = chain.then(() => runPrint(html)).catch(() => {})
  return chain
}

function runPrint(html: string): Promise<void> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
    document.body.appendChild(frame)
    let finished = false
    const done = () => {
      if (finished) return
      finished = true
      window.clearTimeout(fallback)
      window.setTimeout(() => frame.remove(), 500)
      resolve()
    }
    // Alguns aparelhos não avisam quando a impressão termina: depois de 60 s a fila segue de qualquer jeito.
    const fallback = window.setTimeout(done, 60_000)
    const w = frame.contentWindow
    if (!w) return done()
    w.document.open()
    w.document.write(html)
    w.document.close()
    w.addEventListener('afterprint', done)
    window.setTimeout(() => { try { w.focus(); w.print() } catch { done() } }, 150)
  })
}

// ───────── Montagem do papel ─────────
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const pad = (n: string) => (/^\d$/.test(n) ? `0${n}` : n)
const hour = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const stamp = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

const CSS = `
@page { size: 80mm auto; margin: 3mm }
* { box-sizing: border-box }
html, body { margin: 0; padding: 0 }
body { width: 74mm; font: 13px/1.35 Arial, Helvetica, sans-serif; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact }
.co { text-align: center; font-size: 11px; letter-spacing: .04em; text-transform: uppercase }
.title { text-align: center; font-size: 24px; font-weight: 800; line-height: 1.1; margin: 4px 0 }
.sub { text-align: center; font-size: 15px; font-weight: 700 }
.meta { text-align: center; font-size: 11px }
hr { border: 0; border-top: 1px dashed #000; margin: 7px 0 }
.item { display: flex; gap: 6px; margin: 5px 0; align-items: flex-start }
.qty { font-size: 17px; font-weight: 800; min-width: 28px }
.name { font-size: 15px; font-weight: 700; flex: 1 }
.price { white-space: nowrap; font-weight: 700 }
.opt { font-size: 12px; margin-left: 34px }
.who { font-size: 12px; margin-left: 34px; font-style: italic }
.note { border: 1.5px solid #000; padding: 3px 6px; margin: 5px 0; font-weight: 800; font-size: 14px }
.row { display: flex; justify-content: space-between; gap: 8px }
.total { font-size: 17px; font-weight: 800 }
.person { font-size: 15px; font-weight: 800; margin-top: 6px }
.foot { text-align: center; font-size: 10px; margin-top: 8px }
`

const doc = (title: string, body: string) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`

const itemLines = (q: number, name: string, choices: { name: string }[], note: string | null, who?: string | null, priceCents?: number) => `
  <div class="item"><span class="qty">${q}×</span><span class="name">${esc(name)}</span>${priceCents !== undefined ? `<span class="price">${esc(brl(priceCents))}</span>` : ''}</div>
  ${choices.length ? `<div class="opt">${esc(choices.map((c) => c.name).join(', '))}</div>` : ''}
  ${who ? `<div class="who">para ${esc(who)}</div>` : ''}
  ${note ? `<div class="opt"><i>“${esc(note)}”</i></div>` : ''}`

/** O papel de um pedido: grande, com a mesa em destaque e o recado (observação) numa caixa. */
export function orderTicketHtml(o: StaffOrder, company: string, destination?: string): string {
  const body = `
    <div class="co">${esc(company)}${destination ? ` · ${esc(destination)}` : ''}</div>
    <div class="title">MESA ${esc(pad(o.tableNumber))}</div>
    <div class="sub">Pedido ${o.number}</div>
    <div class="meta">${esc(stamp(o.createdAt))} · ${esc(o.deviceLabel)}</div>
    <hr>
    ${o.items.map((i) => itemLines(i.quantity, i.name, i.choices, i.note, i.dinerName)).join('')}
    ${o.note ? `<div class="note">RECADO: ${esc(o.note)}</div>` : ''}
    <hr>
    <div class="foot">${o.items.reduce((n, i) => n + i.quantity, 0)} item(ns)</div>`
  return doc(`Pedido ${o.number}`, body)
}

const memberBlock = (m: TabMember, showTotals = true) => `
  <div class="person">${esc(m.name)}</div>
  ${m.items.map((i: MemberItem) => itemLines(i.quantity, i.name, i.choices, i.note, null, i.totalCents)).join('')}
  ${showTotals ? `<div class="row"><span>Itens</span><b>${esc(brl(m.subtotalCents))}</b></div>
  ${m.feeCents > 0 ? `<div class="row"><span>Serviço</span><b>${esc(brl(m.feeCents))}</b></div>` : ''}
  <div class="row total"><span>Parte de ${esc(m.name)}</span><span>${esc(brl(m.totalCents))}</span></div>` : ''}`

const tabHead = (tab: TabDetailData, company: string, label: string) => `
  <div class="co">${esc(company)}</div>
  <div class="title">MESA ${esc(pad(tab.tableNumber))}</div>
  <div class="sub">${esc(label)}</div>
  <div class="meta">Aberta às ${esc(hour(tab.openedAt))}${tab.partySize ? ` · ${tab.partySize} ${tab.partySize === 1 ? 'pessoa' : 'pessoas'}` : ''}</div>
  <hr>`

const NOT_FISCAL = '<div class="foot">Conferência da mesa. Não é documento fiscal.</div>'

/** A comanda da mesa inteira: cada pessoa com o que pediu e a parte dela, e o total da mesa no fim. */
export function tabTicketHtml(tab: TabDetailData, company: string): string {
  const people = tab.members.filter((m) => m.items.length > 0)
  const lines = people.length > 0
    ? people.map((m) => memberBlock(m, people.length > 1)).join('<hr>')
    : tab.orders.filter((o) => o.status !== 'CANCELED').flatMap((o) => o.items).map((i) => itemLines(i.quantity, i.name, i.choices, i.note, i.dinerName, i.unitPriceCents * i.quantity)).join('')
  const body = `${tabHead(tab, company, 'Comanda da mesa')}
    ${lines}
    <hr>
    <div class="row"><span>Itens</span><b>${esc(brl(tab.subtotalCents))}</b></div>
    ${tab.serviceFeeCents > 0 ? `<div class="row"><span>Serviço (${tab.serviceFeeBps / 100}%)</span><b>${esc(brl(tab.serviceFeeCents))}</b></div>` : ''}
    <div class="row total"><span>Total</span><span>${esc(brl(tab.totalCents))}</span></div>
    ${tab.paidCents > 0 ? `<div class="row"><span>Já pago</span><b>${esc(brl(tab.paidCents))}</b></div><div class="row"><span>Falta pagar</span><b>${esc(brl(tab.remainingCents))}</b></div>` : ''}
    ${NOT_FISCAL}`
  return doc(`Comanda da mesa ${tab.tableNumber}`, body)
}

/** A comanda de UMA pessoa da mesa. */
export function memberTicketHtml(tab: TabDetailData, member: TabMember, company: string): string {
  const body = `${tabHead(tab, company, `Comanda de ${member.name}`)}
    ${memberBlock(member)}
    ${NOT_FISCAL}`
  return doc(`Comanda de ${member.name}`, body)
}

// ───────── Peças de tela ─────────
/** Botão "Imprimir" (com borda, para ser fácil de tocar). Só aparece quando a casa ligou a impressão (`printTickets`). */
export function PrintButton({ label, onClick, className = '' }: { label: string; onClick: () => void; className?: string }) {
  const { settings } = useLive()
  if (!settings?.printTickets) return null
  return (
    <button
      type="button" onClick={onClick} title={label} aria-label={label}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-edge bg-card px-3.5 text-sm font-semibold text-ink transition hover:bg-soft active:scale-[0.98] ${className}`}
    >
      <Printer className="size-[18px]" aria-hidden /> Imprimir
    </button>
  )
}

const CompanyCtx = createContext('')

/** Dá a todas as telas o nome da casa (vai no alto do papel) e monta a impressão automática de pedidos. Uma vez só, no painel. */
export function PrintProvider({ company, children }: { company: string; children: ReactNode }) {
  return <CompanyCtx.Provider value={company}><AutoPrinter company={company} />{children}</CompanyCtx.Provider>
}

/** O que as telas usam para imprimir: `enabled` diz se a casa ligou a impressão; as funções montam o papel certo e mandam para a fila. */
export function usePrinter() {
  const toast = useToast()
  const { settings } = useLive()
  const company = useContext(CompanyCtx)
  const go = (html: string) => { void printHtml(html).catch((e) => toast(errMsg(e), 'bad')) }
  return {
    enabled: !!settings?.printTickets,
    order: (o: StaffOrder, destination?: string) => go(orderTicketHtml(o, company, destination)),
    tab: (t: TabDetailData) => go(tabTicketHtml(t, company)),
    member: (t: TabDetailData, m: TabMember) => go(memberTicketHtml(t, m, company)),
  }
}

/** Imprime sozinho os pedidos que chegam, neste aparelho, quando a casa ligou e a pessoa escolheu em Ajustes. Não desenha nada. */
function AutoPrinter({ company }: { company: string }) {
  const { subscribe, settings } = useLive()
  const toast = useToast()
  const settingsRef = useRef(settings)
  const done = useRef(new Set<string>())
  useEffect(() => { settingsRef.current = settings })

  useEffect(() => subscribe((e) => {
    if (e.type !== 'order.created' && e.type !== 'order.sent') return
    const s = settingsRef.current
    if (!s?.printTickets || !s.autoPrintOrders) return
    const mode = autoPrintMode()
    if (mode === 'off') return
    const created = e.type === 'order.created'
    // "Quando chega": todo pedido novo. "Quando vai para a cozinha": o pedido que já nasce na cozinha, mais o que o balcão envia.
    const hit = mode === 'counter' ? created : (created && e.viaCounter !== true) || e.type === 'order.sent'
    const id = typeof e.orderId === 'string' ? e.orderId : null
    if (!hit || !id) return
    const key = `${mode}:${id}`
    if (done.current.has(key)) return
    done.current.add(key)
    api<{ order: StaffOrder }>(`/tenant/admin/orders/${id}`)
      .then((r) => printHtml(orderTicketHtml(r.order, company, mode === 'kitchen' ? 'Cozinha' : 'Balcão')))
      .catch((err) => { done.current.delete(key); toast(`Não consegui imprimir o pedido ${String(e.number ?? '')}: ${errMsg(err)}`, 'bad') })
  }), [subscribe, company, toast])

  return null
}
