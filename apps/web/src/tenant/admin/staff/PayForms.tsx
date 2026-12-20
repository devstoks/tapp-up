import { Check, CreditCard } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { api } from '../../../lib/api'
import { brl } from '../../../lib/format'
import { Button, ErrorBox, Input, Modal, ModalClose, cx, useToast } from '../../../panel/ui'
import { uuid } from '../../customer/cart'
import { AfterNote, AmountField, Keypad, MethodTiles, QuickAmounts, RemainingCard, type ManualMethod, type Quick } from './PayParts'
import { CashChange, ConsumedList, PaidList, type PayContext } from './PaySummary'

/**
 * Chave de idempotência atrelada ao QUE está sendo enviado (forma + valor). Repetir o mesmo envio (a internet caiu e a pessoa
 * tocou de novo) reaproveita a chave: o servidor reconhece e NÃO cobra duas vezes. Mudou o valor? Chave nova, senão o servidor
 * recusaria ("esta tentativa já foi usada com outros dados").
 */
function useAttemptKey() {
  const ref = useRef<{ sig: string; key: string } | null>(null)
  return (sig: string) => {
    if (!ref.current || ref.current.sig !== sig) ref.current = { sig, key: uuid() }
    return ref.current.key
  }
}

/** `info` diz o que acabou de ser feito (para a confirmação na tela): quanto e de que forma. */
export type PayDone = { cents: number; method?: ManualMethod }
type Common = { tabId: string; tableNumber: string; totalCents: number; paidCents: number; remainingCents: number; /** O que foi consumido e o que já foi pago: o resumo da tela. */ ctx?: PayContext; onClose: () => void; onDone: (settled: boolean, info: PayDone) => void }
/** Uma pessoa da mesa e quanto ela deve (a parte dela na taxa já está dentro): vira um atalho "Parte da Ana". */
export type PayPerson = { name: string; cents: number }

/** A moldura das duas telas de pagamento: título, mesa, duas colunas no tablet e o botão grande de confirmar embaixo. */
/** `left` e `right` são as duas colunas no tablet; `below` fica embaixo da esquerda no tablet e por último no celular (assim, no celular, o valor vem antes do "quem pagou"). */
function PayShell({ title, tableNumber, onClose, onSubmit, left, right, below, summary, footer }: { title: string; tableNumber: string; onClose: () => void; onSubmit: (e: FormEvent) => void; left: React.ReactNode; right: React.ReactNode; below?: React.ReactNode; /** O resumo da conta: coluna à esquerda no computador, embaixo de tudo no celular. */ summary?: React.ReactNode; footer: React.ReactNode }) {
  return (
    <Modal title={title} onClose={onClose} bare dirty={false}>
      <form onSubmit={onSubmit} className={cx('mx-auto flex max-h-[calc(var(--tp-vh)-1.5rem)] w-full flex-col overflow-hidden rounded-3xl bg-card shadow-2xl', summary ? 'max-w-[1180px]' : 'max-w-[920px]')}>
        <header className="flex items-center gap-3 border-b border-line px-5 py-3.5 md:px-7">
          <h2 className="min-w-0 text-[22px] font-bold leading-tight md:text-[28px]">{title}</h2>
          <span className="shrink-0 whitespace-nowrap rounded-full bg-soft px-3 py-1 text-[14px] font-semibold text-muted">Mesa {tableNumber}</span>
          <ModalClose className="-mr-2 ml-auto" />
        </header>
        <div className={cx('grid min-h-0 flex-1 content-start gap-5 overflow-y-auto p-5 md:grid-cols-2 md:grid-rows-[auto_1fr] md:gap-x-7 md:p-7', !!summary && 'lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1fr)]')}>
          <div className={cx('min-w-0 space-y-4 md:col-start-1 md:row-start-1', !!summary && 'lg:col-start-2')}>{left}</div>
          <div className={cx('min-w-0 space-y-3.5 md:col-start-2 md:row-span-2 md:row-start-1', !!summary && 'lg:col-start-3')}>{right}</div>
          {below && <div className={cx('min-w-0 md:col-start-1 md:row-start-2', !!summary && 'lg:col-start-2')}>{below}</div>}
          {summary && <aside aria-label="Resumo da conta" className="min-w-0 space-y-4 md:col-span-2 md:row-start-3 lg:col-span-1 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:border-r lg:border-line lg:pr-6">{summary}</aside>}
        </div>
        <footer className="border-t border-line bg-card px-5 py-3.5 md:px-7">{footer}</footer>
      </form>
    </Modal>
  )
}

/** Dinheiro, Pix, cartão da maquininha da casa ou outro: vale na hora. */
export function PayManual({ tabId, tableNumber, totalCents, paidCents, remainingCents, pendingPointCents, people, ctx, onClose, onDone }: Common & { pendingPointCents: number; people: PayPerson[] }) {
  const toast = useToast()
  const available = Math.max(0, remainingCents - pendingPointCents)
  const [method, setMethod] = useState<ManualMethod>('CASH')
  const [cents, setCentsRaw] = useState(available)
  const [picked, setPicked] = useState<string | null>('all')
  const setCents = (c: number) => { setCentsRaw(c); setPicked(null) } // mexeu no teclado: nenhum atalho vale mais
  const [note, setNote] = useState('')
  const [given, setGiven] = useState<number | null>(null) // dinheiro: quanto o cliente entregou (só para calcular o troco)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keyFor = useAttemptKey()
  const valid = cents >= 1 && cents <= available

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid || busy) return
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ tabSettled: boolean }>(`/tenant/admin/tabs/${tabId}/payments`, {
        method: 'POST', body: { idempotencyKey: keyFor(`${method}|${cents}`), method, amountCents: cents, note: note.trim() || undefined },
      })
      toast(r.tabSettled ? 'Pagamento registrado. Comanda paga.' : 'Pagamento registrado.')
      onDone(r.tabSettled, { cents, method })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Algo deu errado.')
      setBusy(false)
    }
  }

  // Atalhos: a conta toda, metade, terços e quartos (só os que fazem sentido) e a parte de cada pessoa (com 2 ou mais na mesa).
  const quick: Quick[] = [
    { key: 'all', label: `Tudo · ${brl(available)}`, cents: available },
    ...[2, 3, 4].map((n) => ({ key: `d${n}`, label: `1/${n} · ${brl(Math.ceil(available / n))}`, cents: Math.ceil(available / n) })).filter((s) => s.cents < available && s.cents >= 1),
    ...(people.length >= 2 ? people.filter((p) => p.cents >= 1 && p.cents <= available).map((p) => ({ key: `p:${p.name}`, label: `Parte de ${p.name} · ${brl(p.cents)}`, cents: p.cents, note: p.name })) : []),
  ]

  return (
    <PayShell
      title="Registrar pagamento" tableNumber={tableNumber} onClose={onClose} onSubmit={(e) => void submit(e)}
      summary={ctx && <><ConsumedList ctx={ctx} totalCents={totalCents} /><PaidList payments={ctx.payments} /></>}
      left={<>
        <RemainingCard totalCents={totalCents} paidCents={paidCents} remainingCents={remainingCents} pendingPointCents={pendingPointCents} />
        <AfterNote cents={cents} available={available} remainingCents={remainingCents} />
        <div>
          <h3 className="mb-2 text-[15px] font-semibold">Como o cliente pagou?</h3>
          <MethodTiles value={method} onChange={setMethod} />
        </div>
      </>}
      below={<div className="space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-[15px] font-semibold">Quem pagou? <span className="font-normal text-muted">(opcional)</span></span>
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder="Ex.: Ana" className="!min-h-12" />
        </label>
        {method === 'CASH' && <CashChange cents={valid ? cents : 0} given={given} onGiven={setGiven} />}
      </div>}
      right={<>
        <AmountField cents={cents} onChange={setCents} label="Valor recebido" accent="focus:border-ok focus:ring-4 focus:ring-ok/15" />
        <QuickAmounts items={quick} cents={cents} onPick={(q) => { setCentsRaw(q.cents); setPicked(q.key); if (q.note) setNote(q.note); else if (people.some((p) => p.name === note)) setNote('') }} activeKey={picked} />
        <Keypad cents={cents} onChange={setCents} />
        {error && <ErrorBox message={error} />}
      </>}
      footer={
        <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end">
          <Button type="button" className="min-h-14 px-6 text-[16px]" onClick={onClose}>Voltar</Button>
          <Button type="submit" variant="primary" disabled={!valid} loading={busy} className="min-h-14 px-8 text-[18px] font-bold !bg-ok hover:!bg-ok/90 sm:min-w-[280px]">
            <Check className="size-6" aria-hidden /> Registrar {cents > 0 ? brl(cents) : ''}
          </Button>
        </div>
      }
    />
  )
}

/** Cobra na maquininha Mercado Pago Point. Fica "Aguardando" até o cliente pagar; o aviso do Mercado Pago confirma sozinho. */
export function PayPoint({ tabId, tableNumber, totalCents, paidCents, remainingCents, ctx, onClose, onDone }: Common) {
  const toast = useToast()
  const [cents, setCentsRaw] = useState(remainingCents)
  const [picked, setPicked] = useState<string | null>('all')
  const setCents = (c: number) => { setCentsRaw(c); setPicked(null) }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; retrySafe: boolean } | null>(null)
  const keyFor = useAttemptKey()
  const valid = cents >= 1 && cents <= remainingCents

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid || busy) return
    setBusy(true)
    setError(null)
    try {
      await api(`/tenant/admin/tabs/${tabId}/point`, { method: 'POST', body: { idempotencyKey: keyFor(`POINT|${cents}`), amountCents: cents } })
      toast('Cobrança enviada para a maquininha. Peça ao cliente para pagar nela.')
      onDone(false, { cents })
    } catch (err) {
      const code = (err as { code?: string }).code
      setError({ message: err instanceof Error ? err.message : 'Algo deu errado.', retrySafe: code === 'MP_UNKNOWN' })
      setBusy(false)
    }
  }
  const quick: Quick[] = [
    { key: 'all', label: `Tudo · ${brl(remainingCents)}`, cents: remainingCents },
    ...[2, 3, 4].map((n) => ({ key: `d${n}`, label: `1/${n} · ${brl(Math.ceil(remainingCents / n))}`, cents: Math.ceil(remainingCents / n) })).filter((s) => s.cents < remainingCents && s.cents >= 1),
  ]

  return (
    <PayShell
      title="Cobrar na maquininha" tableNumber={tableNumber} onClose={onClose} onSubmit={(e) => void submit(e)}
      summary={ctx && <><ConsumedList ctx={ctx} totalCents={totalCents} /><PaidList payments={ctx.payments} /></>}
      left={<>
        <RemainingCard totalCents={totalCents} paidCents={paidCents} remainingCents={remainingCents} pendingPointCents={0} />
        <AfterNote cents={cents} available={remainingCents} remainingCents={remainingCents} />
        <div className="flex items-start gap-3 rounded-2xl border border-info/25 bg-info-soft/60 p-3.5">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-info text-white"><CreditCard className="size-6" aria-hidden /></span>
          <p className="text-[14.5px] leading-snug">A cobrança aparece na <b className="font-semibold">maquininha Mercado Pago</b> da casa e o cliente paga nela, no cartão ou no Pix. A tela confirma sozinha quando ele pagar.</p>
        </div>
      </>}
      right={<>
        <AmountField cents={cents} onChange={setCents} label="Valor a cobrar" accent="focus:border-info focus:ring-4 focus:ring-info/15" />
        <QuickAmounts items={quick} cents={cents} activeKey={picked} onPick={(q) => { setCentsRaw(q.cents); setPicked(q.key) }} />
        <Keypad cents={cents} onChange={setCents} />
        {error && <ErrorBox message={error.message} />}
        {error?.retrySafe && <p className="text-[13px] text-muted">Pode tocar em “Tentar de novo” sem medo: o sistema usa a mesma chave e nunca cobra duas vezes.</p>}
      </>}
      footer={
        <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end">
          <Button type="button" className="min-h-14 px-6 text-[16px]" onClick={onClose}>Voltar</Button>
          <Button type="submit" disabled={!valid} loading={busy} className={cx('min-h-14 px-8 text-[18px] font-bold !bg-info !text-white hover:!bg-info/90 sm:min-w-[280px]')}>
            {error?.retrySafe ? 'Tentar de novo' : `Cobrar ${cents > 0 ? brl(cents) : ''}`}
          </Button>
        </div>
      }
    />
  )
}
