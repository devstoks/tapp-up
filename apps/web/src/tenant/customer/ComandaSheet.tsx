import * as Dialog from '@radix-ui/react-dialog'
import { Minus, MessageSquarePlus, Plus, Receipt, Trash2, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { brl } from '../../lib/format'
import { cn } from './ui/cn'
import { Thumb } from './ui/Thumb'
import type { OrderStatus } from './types'

export type ComandaTab = 'novo' | 'mesa'

export type DraftLine = {
  key: string
  name: string
  description: string | null
  unitCents: number // já com os adicionais das opções
  image: string | null
  qty: number
  options: string[] // "Tamanho: Grande"
  note: string
  /** Para quem é (só quando há 2+ pessoas no celular). */
  who?: string | null
  /** Por que este item não pode ser enviado agora (esgotado). Bloqueia o envio até a pessoa remover. */
  unavailable?: string | null
}

export type TableOrderView = {
  id: string
  number: number
  status: OrderStatus
  mine: boolean
  who: string
  items: { key: string; name: string; image: string | null; quantity: number; unitCents: number; options: string[]; note: string | null; who?: string | null }[]
}

/** A parte deste celular na comanda (itens das pessoas dele + a taxa de serviço): é o que cada pessoa vê como "a minha conta". */
export type MinePart = {
  /** De quem é: "Ana" ou "Ana e Bruno". */
  label: string
  items: { key: string; orderNumber: number; name: string; image: string | null; quantity: number; unitCents: number; options: string[]; note: string | null; who?: string | null }[]
  subtotalCents: number
  serviceFeeCents: number
  totalCents: number
  /** Quanto cada pessoa deste celular deve (só com 2 ou mais pessoas nele). */
  persons: { name: string; cents: number }[]
}

export type TabTotals = { subtotalCents: number; serviceFeeBps: number; serviceFeeCents: number; totalCents: number; paidCents: number; remainingCents: number }

const STATUS_LABEL: Record<OrderStatus, string> = {
  RECEIVED: 'Recebido', PREPARING: 'Preparando', READY: 'Pronto', DELIVERED: 'Entregue', CANCELED: 'Cancelado',
}

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  tab: ComandaTab
  onTabChange: (tab: ComandaTab) => void
  backdropImage: string | null
  businessName: string
  tableNumber: string | null
  customerName: string

  // Novos pedidos (ainda não enviados)
  draftLines: DraftLine[]
  draftSubtotalCents: number
  serviceFeeBps: number
  canOrder: boolean
  /** Por que não dá para enviar agora ("Chame um atendente para abrir a mesa"...). */
  blockedNotice: string | null
  submitting: boolean
  onSetQty: (key: string, qty: number) => void
  onRemove: (key: string) => void
  onNote: (key: string, note: string) => void
  /** Nomes das pessoas deste celular (2 ou mais). Com eles, cada item mostra "para Maria" e dá para trocar. */
  dinerNames?: string[]
  onDiner?: (key: string, name: string) => void
  onSend: () => void

  // Comanda da mesa: todos os pedidos da mesa (os deste celular vêm marcados)
  orders: TableOrderView[]
  totals: TabTotals | null
  /** A parte deste celular. null = a mesa só tem este celular (aí "Minha parte" e "Mesa toda" seriam a mesma coisa). */
  mine?: MinePart | null
  /** Quem está pedindo por este celular + atalho para acrescentar outra pessoa. */
  onAddPerson?: () => void
  canClose: boolean
  onCloseTab: () => void
}

const glass = 'bg-c-card border border-c-line'

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex-shrink-0 h-9 px-4 rounded-full border text-[13px] font-medium whitespace-nowrap transition-colors',
        active ? 'bg-[var(--menu-accent)] border-[color:var(--menu-accent)] text-c-on-accent font-bold' : 'bg-c-card2 border-c-line text-c-text2',
      )}
    >{children}</button>
  )
}

function OptionList({ options, className }: { options: string[]; className?: string }) {
  if (options.length === 0) return null
  return (
    <ul className={cn('flex flex-col gap-0.5', className)}>
      {options.map((o) => <li key={o} className="text-[11.5px] leading-snug text-c-text/70 break-words">{o}</li>)}
    </ul>
  )
}

/** Observação da linha: um campo de texto sempre à vista (com rótulo), para ficar claro que dá para escrever. Grava ao sair do campo ou no Enter. */
function NoteEditor({ note, onSave }: { note: string; onSave: (n: string) => void }) {
  const [text, setText] = useState(note)
  useEffect(() => setText(note), [note])
  const done = () => { if (text.trim() !== note) onSave(text.trim()) }
  return (
    <label className="mt-2 block">
      <span className="mb-1 block text-[12px] font-semibold text-c-text/70">Observação</span>
      <span className="relative block">
        <MessageSquarePlus aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-c-text/45" strokeWidth={1.8} />
        <input
          value={text} maxLength={200} onChange={(e) => setText(e.target.value)} onBlur={done}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur() } }}
          placeholder="Ex.: sem açúcar" aria-label="Observação do item" enterKeyHint="done"
          className="h-11 w-full rounded-xl border border-c-line2 bg-c-card2 pl-9 pr-3 text-[14px] text-c-text placeholder:text-c-text/45 outline-none transition focus:border-[color:var(--menu-accent)] focus:ring-2 focus:ring-[color:var(--menu-accent)]/25"
        />
      </span>
    </label>
  )
}

export function ComandaSheet(p: Props) {
  // Com mais de um celular na mesa, cada um abre a comanda na própria parte; "Mesa toda" mostra tudo.
  const [view, setView] = useState<'mine' | 'table'>('mine')
  const showMine = !!p.mine && view === 'mine'
  const draftCount = p.draftLines.reduce((n, l) => n + l.qty, 0)
  const hasDraft = p.draftLines.length > 0
  const blocked = p.draftLines.some((l) => !!l.unavailable)
  const liveOrders = p.orders.filter((o) => o.status !== 'CANCELED')
  const orders = [...p.orders].sort((a, b) => b.number - a.number)
  const feeEstimate = Math.round((p.draftSubtotalCents * p.serviceFeeBps) / 10000)

  return (
    <Dialog.Root open={p.open} onOpenChange={p.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Content aria-describedby={undefined} className="dlg-full fixed inset-0 z-50 bg-c-bg outline-none">
          <div className="relative h-full mx-auto max-w-[480px] overflow-hidden flex flex-col">
            <div aria-hidden className="absolute inset-0 bg-c-bg" />

            {/* Cabeçalho */}
            <header className="relative z-10 px-5 pt-[calc(env(safe-area-inset-top)+12px)]">
              <Dialog.Close asChild>
                <button
                  aria-label="Fechar"
                  className="absolute right-4 top-[calc(env(safe-area-inset-top)+10px)] w-10 h-10 rounded-full border border-c-line bg-c-card text-c-text grid place-items-center active:scale-90 transition"
                ><X className="w-[18px] h-[18px]" strokeWidth={1.8} /></button>
              </Dialog.Close>
              <div className="pr-12 text-[20px] leading-none font-medium tracking-tight text-c-text">{p.businessName}</div>
              <Dialog.Title className="mt-4 text-[25px] leading-[1.1] font-bold tracking-tight text-c-text">
                {p.tab === 'novo' ? 'Novos pedidos' : p.mine ? (showMine ? 'Minha comanda' : 'Comanda da mesa') : 'Comanda da mesa'}
              </Dialog.Title>
              <p className="mt-1 text-[13px] text-c-text/70">
                {p.tab === 'novo'
                  ? 'Confira seus itens antes de enviar.'
                  : [p.tableNumber ? `Mesa ${p.tableNumber}` : null, p.customerName || null].filter(Boolean).join(' · ') || 'Tudo que a mesa pediu'}
              </p>
              <nav className="mt-3 flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Seções da sacola">
                <Pill active={p.tab === 'novo'} onClick={() => p.onTabChange('novo')}>
                  Novos pedidos{draftCount > 0 ? ` · ${draftCount}` : ''}
                </Pill>
                <Pill active={p.tab === 'mesa'} onClick={() => p.onTabChange('mesa')}>Comanda da mesa</Pill>
              </nav>
            </header>

            {/* Conteúdo rolável */}
            <div className="relative z-10 flex-1 overflow-y-auto px-4 pt-4 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {p.tab === 'novo' && p.onAddPerson && (
                <div className="mb-3 flex items-center justify-between gap-3 px-1">
                  <p className="min-w-0 truncate text-[12.5px] text-c-text/70">Pedindo como <strong className="font-semibold text-c-text">{p.customerName || 'você'}</strong></p>
                  <button type="button" onClick={p.onAddPerson} className="h-11 flex-shrink-0 rounded-full px-3 text-[12.5px] font-semibold text-[color:var(--menu-accent)] active:scale-95 transition">+ Outra pessoa</button>
                </div>
              )}
              {p.tab === 'novo' && (
                hasDraft ? (
                  <>
                    <ul className="flex flex-col gap-2.5">
                      {p.draftLines.map((l) => (
                        <li key={l.key} className={cn('flex gap-3 p-1.5 rounded-[22px] overflow-hidden', glass)}>
                          <Thumb src={l.image} name={l.name} className="w-[78px] h-[78px] rounded-[17px] flex-shrink-0 text-[26px]" />
                          <div className="flex-1 min-w-0 flex flex-col py-0.5 pr-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="text-[14.5px] leading-tight font-semibold text-c-text break-words">{l.name}</div>
                              <button onClick={() => p.onRemove(l.key)} aria-label={`Remover ${l.name}`} className="flex-shrink-0 -mt-2.5 -mr-2 w-11 h-11 grid place-items-center text-c-text/75 active:scale-90 transition">
                                <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                              </button>
                            </div>
                            {l.options.length > 0
                              ? <OptionList options={l.options} className="mt-0.5" />
                              : l.description && <p className="mt-0.5 text-[11.5px] leading-snug text-c-text/60 line-clamp-1">{l.description}</p>}
                            {l.unavailable && <p role="alert" className="mt-1 text-[12px] leading-snug font-medium text-c-bad">{l.unavailable}</p>}
                            {l.who && (p.dinerNames?.length ?? 0) >= 2 && p.onDiner && (
                              <label className="mt-1 inline-flex w-fit items-center gap-1.5 rounded-full bg-c-text/10 pl-2.5 pr-1 text-[11.5px] text-c-text/80">
                                para
                                <select
                                  value={l.who} aria-label={`Para quem é ${l.name}`}
                                  onChange={(e) => p.onDiner?.(l.key, e.target.value)}
                                  className="h-7 max-w-[9rem] cursor-pointer truncate rounded-full bg-transparent pr-1 text-[12px] font-semibold text-c-text outline-none [&>option]:text-c-on-accent"
                                >
                                  {p.dinerNames!.map((n) => <option key={n} value={n}>{n}</option>)}
                                </select>
                              </label>
                            )}
                            <NoteEditor key={l.key} note={l.note} onSave={(n) => p.onNote(l.key, n)} />
                            <div className="mt-auto pt-1.5 flex items-center justify-between gap-2">
                              <div className="text-[14px] font-semibold text-c-text whitespace-nowrap tabular-nums">{brl(l.unitCents)}</div>
                              <div className="inline-flex items-center rounded-full border border-c-line2 bg-c-card2 h-11">
                                <button onClick={() => p.onSetQty(l.key, l.qty - 1)} aria-label="Diminuir" className="w-11 h-11 grid place-items-center text-c-text active:scale-90"><Minus className="w-3.5 h-3.5" strokeWidth={1.6} /></button>
                                <span className="min-w-4 text-center text-[13px] font-medium text-c-text tabular-nums">{l.qty}</span>
                                <button onClick={() => p.onSetQty(l.key, l.qty + 1)} aria-label="Aumentar" className="w-11 h-11 grid place-items-center text-c-text active:scale-90"><Plus className="w-3.5 h-3.5" strokeWidth={1.6} /></button>
                              </div>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>

                    <div className={cn('mt-3.5 rounded-[22px] px-4 py-3', glass)}>
                      <div className="flex items-baseline justify-between text-c-text">
                        <span className="text-[16px] font-semibold">Itens deste pedido</span>
                        <strong className="text-[23px] leading-none font-bold tracking-tight tabular-nums">{brl(p.draftSubtotalCents)}</strong>
                      </div>
                      {p.serviceFeeBps > 0 && (
                        <p className="mt-2 text-[12px] leading-snug text-c-text/65">
                          A taxa de serviço ({(p.serviceFeeBps / 100).toLocaleString('pt-BR')}%, cerca de {brl(feeEstimate)} neste pedido) é somada só na conta final da comanda.
                        </p>
                      )}
                    </div>
                    {p.blockedNotice && <p role="status" className="mt-3 px-2 text-center text-[12.5px] text-c-warn">{p.blockedNotice}</p>}
                  </>
                ) : (
                  <div className={cn('rounded-[22px] px-5 py-8 text-center', glass)}>
                    <div className="text-[16px] font-semibold text-c-text">Nenhum item novo</div>
                    <p className="mt-1 text-[12.5px] text-c-text/70">Adicione produtos pelo cardápio para montar seu pedido.</p>
                  </div>
                )
              )}

              {p.tab === 'mesa' && p.mine && liveOrders.length > 0 && (
                <div role="tablist" aria-label="Ver comanda" className="mb-3 grid grid-cols-2 gap-1 rounded-full bg-c-card2 border border-c-line p-1">
                  {([['mine', 'Minha parte'], ['table', 'Mesa toda']] as const).map(([id, label]) => (
                    <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} className={cn('h-9 rounded-full text-[13px] transition', view === id ? 'bg-[var(--menu-accent)] text-c-on-accent font-bold' : 'text-c-text2 font-medium')}>{label}</button>
                  ))}
                </div>
              )}

              {p.tab === 'mesa' && showMine && p.mine && liveOrders.length > 0 && (
                <div className="flex flex-col gap-3">
                  {p.mine.items.length === 0 ? (
                    <div className={cn('rounded-[22px] px-5 py-8 text-center text-[13px] text-c-text/70', glass)}>Você ainda não pediu nada. Os pedidos dos outros estão em “Mesa toda”.</div>
                  ) : (
                    <ul className={cn('rounded-[22px] overflow-hidden', glass)}>
                      {p.mine.items.map((c, i) => (
                        <li key={`${c.orderNumber}-${c.key}`} className={cn('flex gap-3 px-3.5 py-2.5', i > 0 && 'border-t border-c-text/[0.06]')}>
                          <Thumb src={c.image} name={c.name} className="w-[46px] h-[46px] rounded-xl flex-shrink-0 text-[18px]" />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <div className="text-[13.5px] leading-tight font-semibold text-c-text break-words">{c.quantity}× {c.name}</div>
                              <div className="text-[13px] font-semibold text-c-text whitespace-nowrap tabular-nums">{brl(c.unitCents * c.quantity)}</div>
                            </div>
                            <p className="mt-0.5 text-[11.5px] text-c-text/60">{c.who ? `para ${c.who} · ` : ''}Pedido {c.orderNumber}</p>
                            <OptionList options={c.options} className="mt-0.5" />
                            {c.note && <p className="mt-0.5 text-[11px] italic text-c-text/55 break-words">obs: {c.note}</p>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <section className={cn('rounded-[22px] px-4 py-3 flex flex-col gap-1.5 text-[13px] text-c-text/80', glass)}>
                    <div className="flex justify-between"><span>{p.mine.label}</span><span className="tabular-nums">{brl(p.mine.subtotalCents)}</span></div>
                    {p.mine.serviceFeeCents > 0 && <div className="flex justify-between"><span>Taxa de serviço</span><span className="tabular-nums">{brl(p.mine.serviceFeeCents)}</span></div>}
                    {p.mine.persons.length >= 2 && p.mine.persons.map((x) => <div key={x.name} className="flex justify-between text-c-text/60"><span>↳ {x.name}</span><span className="tabular-nums">{brl(x.cents)}</span></div>)}
                    <div className="mt-1 pt-2.5 border-t border-c-text/15 flex items-baseline justify-between text-c-text">
                      <span className="text-[16px] font-semibold">Minha parte</span>
                      <strong className="text-[23px] leading-none font-bold tracking-tight tabular-nums">{brl(p.mine.totalCents)}</strong>
                    </div>
                    {p.totals && <p className="mt-1 text-[11.5px] leading-snug text-c-text/55">A mesa toda deve {brl(p.totals.totalCents)}. Você pode pagar só a sua parte ao encerrar.</p>}
                  </section>
                </div>
              )}

              {p.tab === 'mesa' && !(showMine && liveOrders.length > 0) && (
                <div className="flex flex-col gap-3">
                  {orders.length === 0 ? (
                    <div className={cn('rounded-[22px] px-5 py-8 text-center text-[13px] text-c-text/70', glass)}>A mesa ainda não fez nenhum pedido.</div>
                  ) : (
                    <ul className="flex flex-col gap-3">
                      {orders.map((o) => {
                        const canceled = o.status === 'CANCELED'
                        return (
                          <li key={o.id} className={cn('rounded-[22px] overflow-hidden', glass)}>
                            <div className="flex items-center justify-between gap-3 px-3.5 pt-3 pb-2">
                              <div className="min-w-0">
                                <div className="text-[14px] font-semibold text-c-text">Pedido {o.number}</div>
                                <div className="text-[11.5px] text-c-text/60 truncate">{o.mine ? 'Você' : o.who}</div>
                              </div>
                              <span className={cn('flex-shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold', o.status === 'READY' ? 'bg-c-ok/20 text-c-ok' : canceled ? 'bg-c-text/10 text-c-text/55' : 'bg-c-text/15 text-c-text/90')}>{STATUS_LABEL[o.status]}</span>
                            </div>
                            <ul className={cn('border-t border-c-text/10', canceled && 'opacity-55')}>
                              {o.items.map((c, i) => (
                                <li key={c.key} className={cn('flex gap-3 px-3.5 py-2.5', i > 0 && 'border-t border-c-text/[0.06]')}>
                                  <Thumb src={c.image} name={c.name} className="w-[46px] h-[46px] rounded-xl flex-shrink-0 text-[18px]" />
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-start justify-between gap-2">
                                      <div className={cn('text-[13.5px] leading-tight font-semibold text-c-text break-words', canceled && 'line-through')}>{c.quantity}× {c.name}</div>
                                      <div className={cn('text-[13px] font-semibold text-c-text whitespace-nowrap tabular-nums', canceled && 'line-through')}>{brl(c.unitCents * c.quantity)}</div>
                                    </div>
                                    {c.who && <p className="mt-0.5 text-[11.5px] font-semibold text-c-text/80">para {c.who}</p>}
                                    <OptionList options={c.options} className="mt-0.5" />
                                    {c.note && <p className="mt-0.5 text-[11px] italic text-c-text/55 break-words">obs: {c.note}</p>}
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </li>
                        )
                      })}
                    </ul>
                  )}

                  {p.totals && liveOrders.length > 0 && (
                    <section className={cn('rounded-[22px] px-4 py-3 flex flex-col gap-1.5 text-[13px] text-c-text/80', glass)}>
                      <div className="flex justify-between"><span>Itens</span><span className="tabular-nums">{brl(p.totals.subtotalCents)}</span></div>
                      {p.totals.serviceFeeBps > 0 && (
                        <div className="flex justify-between"><span>Taxa de serviço ({(p.totals.serviceFeeBps / 100).toLocaleString('pt-BR')}%)</span><span className="tabular-nums">{brl(p.totals.serviceFeeCents)}</span></div>
                      )}
                      <div className="mt-1 pt-2.5 border-t border-c-text/15 flex items-baseline justify-between text-c-text">
                        <span className="text-[16px] font-semibold">Total da mesa</span>
                        <strong className="text-[23px] leading-none font-bold tracking-tight tabular-nums">{brl(p.totals.totalCents)}</strong>
                      </div>
                      {p.totals.paidCents > 0 && (
                        <>
                          <div className="flex justify-between text-c-ok"><span>Já pago</span><span className="tabular-nums">− {brl(p.totals.paidCents)}</span></div>
                          <div className="flex justify-between font-semibold text-c-text"><span>Falta pagar</span><span className="tabular-nums">{brl(p.totals.remainingCents)}</span></div>
                        </>
                      )}
                    </section>
                  )}
                </div>
              )}
            </div>

            {/* Rodapé: enviar o pedido novo OU encerrar a comanda */}
            <footer className="relative z-10 px-4 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+16px)]">
              {p.tab === 'novo' && hasDraft && (
                <button
                  onClick={p.onSend}
                  disabled={p.submitting || !p.canOrder || blocked}
                  className="w-full h-[54px] rounded-2xl bg-[var(--menu-accent)] text-c-on-accent text-[15px] font-bold flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.98] transition"
                >
                  {p.submitting ? 'Enviando…' : blocked ? 'Remova o item esgotado' : 'Enviar pedido'}
                </button>
              )}
              {p.tab === 'mesa' && p.canClose && (
                <>
                  {hasDraft && <p className="mb-2 text-center text-[12px] text-c-text/65">Envie ou remova os novos pedidos antes de encerrar.</p>}
                  <button
                    onClick={p.onCloseTab}
                    disabled={hasDraft}
                    className="w-full h-[54px] rounded-2xl bg-[var(--menu-accent)] text-c-on-accent text-[13.5px] font-bold tracking-[0.12em] flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed active:scale-[0.98] transition"
                  >
                    <Receipt className="w-4 h-4" strokeWidth={1.8} /> ENCERRAR COMANDA
                  </button>
                </>
              )}
            </footer>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
