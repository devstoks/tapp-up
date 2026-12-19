import { AlertTriangle, Banknote, CheckCircle2, CreditCard, HandCoins, QrCode, Smartphone, type LucideIcon } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { ApiError, api, errMsg } from '../../../lib/api'
import { brl, dateTime, parseBrl } from '../../../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Spinner, Textarea, cx, useToast } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { useLiveLoad } from './live'
import { METHOD_LABEL } from './parts'
import type { CashClosing, CashCurrent, CashTotals, PaymentMethod } from './types'

const MAX_CENTS = 100_000_000

/** Situação de uma diferença em palavras (cor nunca sozinha): bateu, faltou ou sobrou. */
function DiffBadge({ cents }: { cents: number }) {
  if (cents === 0) return <Badge tone="ok">Bateu</Badge>
  return <Badge tone={cents < 0 ? 'bad' : 'warn'}>{cents < 0 ? `Faltou ${brl(-cents)}` : `Sobrou ${brl(cents)}`}</Badge>
}

type Result = { message: string; closing: CashClosing }

/** Frase do resultado, com o dinheiro formatado como no resto da tela (R$ 1.733,85). */
function closingMessage(c: CashClosing): string {
  if (Object.values(c.differences).every((v) => v === 0)) return 'Caixa fechado: tudo certo.'
  if (c.differenceCents < 0) return `Caixa fechado. Faltam ${brl(-c.differenceCents)}.`
  if (c.differenceCents > 0) return `Caixa fechado. Sobram ${brl(c.differenceCents)}.`
  return 'Caixa fechado. O total bate, mas há diferença entre formas de pagamento.'
}
const num = (c: number) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const signedNum = (c: number) => `${c > 0 ? '+' : '−'}${num(Math.abs(c))}`
const METHOD_ICON: Record<PaymentMethod, LucideIcon> = { CASH: Banknote, PIX: QrCode, CARD: CreditCard, MP_POINT: Smartphone, OTHER: HandCoins, REWARD: HandCoins }
const SHORT: Record<PaymentMethod, string> = { CASH: 'Dinheiro', PIX: 'Pix', CARD: 'Cartão', MP_POINT: 'Maq. Mercado Pago', OTHER: 'Outro', REWARD: 'Prêmio' }

/**
 * Caixa: confere o dinheiro contado com o que o sistema registrou desde o último fechamento.
 * O atendente conta SEM ver o esperado (contagem cega); o dono vê o esperado e o histórico. Fechou, não há como refazer a contagem.
 */
export default function Cash() {
  const { isOwner } = useCompanyAuth()
  const toast = useToast()
  const live = (e: { type: string }) => e.type.startsWith('payment.') || e.type.startsWith('tab.')
  const cur = useLiveLoad(() => api<CashCurrent>('/tenant/admin/cash/current'), [], live)
  const hist = useLiveLoad(() => (isOwner ? api<{ closings: CashClosing[] }>('/tenant/admin/cash/closings') : Promise.resolve({ closings: [] as CashClosing[] })), [isOwner], live)

  const [values, setValues] = useState<Partial<Record<PaymentMethod, string>>>({})
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [noteMissing, setNoteMissing] = useState(false)
  const [result, setResult] = useState<Result | null>(null)

  const shift = cur.data?.shift
  const blind = cur.data?.blind ?? true

  // Valores digitados → centavos. Vazio = não informado (só vale para forma sem pagamentos).
  const parsed: CashTotals = {}
  const invalid: PaymentMethod[] = []
  for (const m of shift?.methods ?? []) {
    const raw = values[m.method]
    if (raw === undefined || raw.trim() === '') continue
    const c = parseBrl(raw)
    if (c === null || c > MAX_CENTS) invalid.push(m.method)
    else parsed[m.method] = c
  }
  const missing = (shift?.methods ?? []).filter((m) => m.payments > 0 && parsed[m.method] === undefined && !invalid.includes(m.method))
  // O dono vê o esperado, então a diferença é conhecida antes de confirmar. O atendente só descobre depois (contagem cega).
  const ownerDiffs = !blind ? (shift?.methods ?? []).filter((m) => (parsed[m.method] ?? 0) !== (m.expectedCents ?? 0) && (m.payments > 0 || parsed[m.method] !== undefined)) : []
  const ready0 = !!shift && shift.payments > 0 && invalid.length === 0 && missing.length === 0
  const noteNeeded = ready0 && ownerDiffs.length > 0
  const ready = !!shift && shift.payments > 0 && invalid.length === 0 && missing.length === 0

  function review(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (invalid.length) return setError(`Valor inválido em ${invalid.map((m) => METHOD_LABEL[m]).join(', ')}. Use o formato 25,00.`)
    if (missing.length) return setError(`Informe quanto foi contado em ${missing.map((m) => METHOD_LABEL[m.method]).join(', ')} (pode ser 0,00).`)
    if (noteNeeded && !note.trim()) { setNoteMissing(true); return setError('Há diferença na contagem. Escreva uma observação explicando o que aconteceu.') }
    setConfirming(true)
  }

  async function close() {
    if (!shift) return
    setBusy(true); setError(null)
    try {
      const res = await api<Result>('/tenant/admin/cash/closings', { method: 'POST', body: { lastClosingId: shift.lastClosingId, counted: parsed, note: note.trim() || undefined } })
      setResult(res); setValues({}); setNote(''); setNoteMissing(false); setConfirming(false)
      void cur.reload(); void hist.reload()
    } catch (e) {
      setConfirming(false)
      if (e instanceof ApiError && e.code === 'SHIFT_CHANGED') { toast(e.message, 'bad'); void cur.reload(); void hist.reload(); setValues({}) }
      else if (e instanceof ApiError && e.code === 'NOTE_REQUIRED') { setNoteMissing(true); setError(e.message) }
      else setError(errMsg(e))
    } finally { setBusy(false) }
  }

  return (
    <>
      <PageHeader title="Caixa" subtitle="Conte o dinheiro e confira com o que o sistema registrou desde o último fechamento." />

      {result && <ResultCard result={result} blind={blind} onDismiss={() => setResult(null)} />}

      {cur.loading && !cur.data ? <Spinner /> : cur.error && !cur.data ? <ErrorBox message={cur.error} onRetry={() => void cur.reload()} /> : !shift ? null : (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[18px] font-semibold">Turno em andamento</h2>
                <p className="mt-1.5 text-[15px] text-muted">{shift.since ? `Desde o último fechamento, ${dateTime(shift.since)}` : shift.firstPaymentAt ? `Desde o primeiro pagamento, ${dateTime(shift.firstPaymentAt)}` : 'Ainda sem pagamentos'}</p>
                <p className="mt-0.5 text-[14px] text-muted">{shift.payments === 1 ? '1 pagamento' : `${shift.payments} pagamentos`}{shift.lastPaymentAt ? ` · o último às ${dateTime(shift.lastPaymentAt).slice(-5)}` : ''}</p>
              </div>
              {!blind && shift.expectedTotalCents !== undefined && (
                <div className="text-right"><p className="text-[14px] text-muted">Esperado no turno</p><p className="text-[32px] font-semibold leading-tight tabular-nums">{brl(shift.expectedTotalCents)}</p></div>
              )}
            </div>
            {shift.openTabs > 0 && (
              <p className="mt-4 flex items-start gap-2 rounded-xl border border-warn/40 bg-warn-soft px-3.5 py-2.5 text-[14.5px] text-warn"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{shift.openTabs === 1 ? 'Há 1 comanda ainda aberta.' : `Há ${shift.openTabs} comandas ainda abertas.`} O que for pago nelas depois de fechar entra no próximo turno.</span></p>
            )}
          </Card>

          {shift.payments === 0 ? (
            <Empty><p>Nenhum pagamento desde o último fechamento. Quando houver, aparece aqui para você contar e fechar.</p></Empty>
          ) : (
            <form onSubmit={review} noValidate>
              <Card className="space-y-4">
                <div>
                  <h2 className="text-[18px] font-semibold">Quanto foi contado</h2>
                  <p className="text-sm text-muted">{blind ? 'Conte o que tem em mãos e informe por forma de pagamento. O valor esperado aparece só depois de fechar.' : 'Informe o que foi contado em cada forma de pagamento. Com o esperado na tela, a diferença aparece na hora.'}</p>
                </div>
                <ul className="space-y-2.5">
                  {shift.methods.map((m) => {
                    const need = m.payments > 0
                    const bad = invalid.includes(m.method)
                    const typed = parsed[m.method]
                    const diff = !blind && typed !== undefined ? typed - (m.expectedCents ?? 0) : null
                    return (
                      <li key={m.method} className={cx('grid gap-3 rounded-2xl border border-line bg-soft/60 px-4 py-3 sm:grid-cols-[1fr_12rem] sm:items-center', !need && 'opacity-80')}>
                        <div className="flex min-w-0 items-center gap-3">
                          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-card text-muted">{(() => { const Ic = METHOD_ICON[m.method]; return <Ic className="size-5" strokeWidth={1.75} /> })()}</span>
                          <div className="min-w-0">
                          <label htmlFor={`cash-${m.method}`} className="text-[16px] font-medium">{METHOD_LABEL[m.method]}</label>
                          <p className="text-[13px] text-muted">
                            {need ? (m.payments === 1 ? '1 pagamento' : `${m.payments} pagamentos`) : 'Sem pagamentos neste turno (opcional)'}
                            {!blind && need && m.expectedCents !== undefined ? ` · esperado ${brl(m.expectedCents)}` : ''}
                          </p>
                          </div>
                        </div>
                        <div>
                          <div className="relative">
                            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted" aria-hidden>R$</span>
                            <Input id={`cash-${m.method}`} inputMode="decimal" autoComplete="off" placeholder="0,00" value={values[m.method] ?? ''} aria-invalid={bad || undefined}
                              onChange={(e) => setValues((v) => ({ ...v, [m.method]: e.target.value }))} className={cx('pl-9 text-right tabular-nums', bad && 'border-bad')} />
                          </div>
                          {diff !== null && (diff === 0 ? <p className="mt-1 text-right text-xs text-ok">Bateu</p> : <p className={cx('mt-1 text-right text-xs', diff < 0 ? 'text-bad' : 'text-warn')}>{diff < 0 ? `Faltam ${brl(-diff)}` : `Sobram ${brl(diff)}`}</p>)}
                        </div>
                      </li>
                    )
                  })}
                </ul>
                <Field label={noteNeeded || noteMissing ? 'Observação (obrigatória: há diferença)' : 'Observação (opcional se bater)'} hint="Obrigatória se houver qualquer diferença em alguma forma de pagamento. Ex.: troco dado a mais na mesa 3.">
                  {(id) => <Textarea id={id} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={noteMissing || undefined} className={cx('min-h-16', noteMissing && !note.trim() && 'border-bad')} />}
                </Field>
                {error && <ErrorBox message={error} />}
                <div className="flex justify-end"><Button type="submit" variant="primary" disabled={!ready}>Revisar e fechar o caixa</Button></div>
              </Card>
            </form>
          )}
        </div>
      )}

      {isOwner && (
        <section className="mt-8" aria-labelledby="hist-title">
          <h2 id="hist-title" className="mb-3 text-[20px] font-semibold">Fechamentos anteriores</h2>
          {hist.loading && !hist.data ? <Spinner /> : hist.error && !hist.data ? <ErrorBox message={hist.error} onRetry={() => void hist.reload()} /> : !hist.data?.closings.length ? (
            <Empty><p>Nenhum fechamento ainda. O primeiro aparece aqui depois que alguém fechar o caixa.</p></Empty>
          ) : (
            <ul className="space-y-3">
              {hist.data.closings.map((c) => (
                <li key={c.id}>
                  <Card className={cx(c.differenceCents !== 0 && 'border-warn/40')}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium">{dateTime(c.closedAt)} <span className="font-normal text-muted">· {c.closedByName}</span></p>
                      <DiffBadge cents={c.differenceCents} />
                    </div>
                    <p className="mt-1 text-sm text-muted">{c.periodStart ? `Turno de ${dateTime(c.periodStart)} até o fechamento` : 'Primeiro turno (desde o primeiro pagamento)'}</p>
                    <Breakdown closing={c} />
                    {c.note && <p className="mt-3 rounded-xl bg-soft px-3 py-2 text-sm">{c.note}</p>}
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {confirming && (
        <Modal title="Fechar o caixa?" onClose={() => !busy && setConfirming(false)}>
          <p className="text-sm text-muted">Depois de confirmar, a contagem fica registrada e não dá para refazer. Os pagamentos deste turno também não poderão mais ser desfeitos.</p>
          <ul className="my-4 divide-y divide-line rounded-xl border border-line text-sm">
            {(shift?.methods ?? []).filter((m) => parsed[m.method] !== undefined).map((m) => (
              <li key={m.method} className="flex items-center justify-between px-3 py-2"><span>{METHOD_LABEL[m.method]}</span><span className="tabular-nums font-medium">{brl(parsed[m.method]!)}</span></li>
            ))}
            <li className="flex items-center justify-between bg-soft px-3 py-2 font-medium"><span>Total contado</span><span className="tabular-nums">{brl(Object.values(parsed).reduce((s, v) => s + (v ?? 0), 0))}</span></li>
          </ul>
          {note.trim() && <p className="mb-4 rounded-xl bg-soft px-3 py-2 text-sm">{note.trim()}</p>}
          <div className="flex justify-end gap-2">
            <Button onClick={() => setConfirming(false)} disabled={busy}>Voltar</Button>
            <Button variant="primary" onClick={() => void close()} loading={busy}>Confirmar fechamento</Button>
          </div>
        </Modal>
      )}
    </>
  )
}

/** Esperado × contado × diferença por forma de pagamento (valores em reais, sem o "R$" em cada célula para caber no celular). */
function Breakdown({ closing: c }: { closing: CashClosing }) {
  const methods = (Object.keys(SHORT) as PaymentMethod[]).filter((m) => m in c.expected || m in c.counted)
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-[13px] sm:text-sm">
        <caption className="sr-only">Esperado, contado e diferença por forma de pagamento, em reais</caption>
        <thead><tr className="text-left text-xs text-muted"><th className="pb-1 font-normal">Em R$</th><th className="pb-1 text-right font-normal">Esperado</th><th className="pb-1 text-right font-normal">Contado</th><th className="pb-1 text-right font-normal">Diferença</th></tr></thead>
        <tbody>
          {methods.map((m) => {
            const d = c.differences[m] ?? 0
            return (
              <tr key={m} className="border-t border-line">
                <th scope="row" className="py-1.5 pr-2 text-left font-normal">{SHORT[m]}</th>
                <td className="py-1.5 pl-1 text-right tabular-nums">{num(c.expected[m] ?? 0)}</td>
                <td className="py-1.5 pl-1 text-right tabular-nums">{num(c.counted[m] ?? 0)}</td>
                <td className={cx('py-1.5 pl-1 text-right tabular-nums', d < 0 && 'text-bad', d > 0 && 'text-warn')}>{d === 0 ? '—' : signedNum(d)}</td>
              </tr>
            )
          })}
          <tr className="border-t border-line font-medium">
            <th scope="row" className="py-1.5 text-left">Total</th>
            <td className="py-1.5 pl-1 text-right tabular-nums">{num(c.expectedTotalCents)}</td>
            <td className="py-1.5 pl-1 text-right tabular-nums">{num(c.countedTotalCents)}</td>
            <td className="py-1.5 pl-1 text-right tabular-nums">{c.differenceCents === 0 ? '—' : signedNum(c.differenceCents)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

/** Resultado logo depois de fechar: o atendente descobre aqui se bateu (e só aqui: a contagem já está carimbada). */
function ResultCard({ result, blind, onDismiss }: { result: Result; blind: boolean; onDismiss: () => void }) {
  const ok = Object.values(result.closing.differences).every((v) => v === 0)
  return (
    <Card className={cx('mb-5', ok ? 'border-ok/40 bg-ok-soft/40' : 'border-warn/50 bg-warn-soft/40')}>
      <div className="flex items-start gap-3">
        {ok ? <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-ok" aria-hidden /> : <AlertTriangle className="mt-0.5 size-6 shrink-0 text-warn" aria-hidden />}
        <div className="min-w-0">
          <p className="text-[18px] font-semibold leading-snug" role="status">{closingMessage(result.closing)}</p>
          <p className="text-sm text-muted">{blind ? 'A contagem ficou registrada e o dono já pode conferir.' : 'A contagem ficou registrada.'}</p>
        </div>
      </div>
      <Breakdown closing={result.closing} />
      <div className="mt-3"><Button small onClick={onDismiss}>Entendi</Button></div>
    </Card>
  )
}
