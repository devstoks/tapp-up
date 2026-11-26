import { useRef, useState, type FormEvent } from 'react'
import { api } from '../../../lib/api'
import { brl, parseBrl } from '../../../lib/format'
import { Button, ErrorBox, Field, Input, Modal, cx, useToast } from '../../../panel/ui'
import { uuid } from '../../customer/cart'
import { METHOD_LABEL } from './parts'
import type { PaymentMethod } from './types'

const centsToInput = (c: number) => (c / 100).toFixed(2).replace('.', ',')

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

type Common = { tabId: string; remainingCents: number; onClose: () => void; onDone: (settled: boolean) => void }

/** Dinheiro, Pix, cartão da maquininha da casa ou outro: vale na hora. */
export function PayManual({ tabId, remainingCents, pendingPointCents, onClose, onDone }: Common & { pendingPointCents: number }) {
  const toast = useToast()
  const available = Math.max(0, remainingCents - pendingPointCents)
  const [method, setMethod] = useState<Exclude<PaymentMethod, 'MP_POINT'>>('CASH')
  const [amount, setAmount] = useState(centsToInput(available))
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keyFor = useAttemptKey()
  const cents = parseBrl(amount)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (cents == null || cents < 1) return setError('Informe o valor (ex.: 25,00).')
    if (cents > available) return setError(`O valor passa do que falta registrar (${brl(available)}).`)
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ tabSettled: boolean }>(`/tenant/admin/tabs/${tabId}/payments`, {
        method: 'POST', body: { idempotencyKey: keyFor(`${method}|${cents}`), method, amountCents: cents, note: note.trim() || undefined },
      })
      toast(r.tabSettled ? 'Pagamento registrado. Comanda paga.' : 'Pagamento registrado.')
      onDone(r.tabSettled)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Algo deu errado.')
      setBusy(false)
    }
  }
  const split = [2, 3, 4].map((n) => ({ n, cents: Math.ceil(available / n) })).filter((s) => s.cents < available && s.cents >= 1)

  return (
    <Modal title="Registrar pagamento" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted">Falta pagar <b className="text-ink">{brl(remainingCents)}</b>.{pendingPointCents > 0 && <> {brl(pendingPointCents)} estão aguardando na maquininha, então dá para registrar até {brl(available)} agora.</>}</p>
        <div role="radiogroup" aria-label="Forma de pagamento" className="grid grid-cols-2 gap-2">
          {(['CASH', 'PIX', 'CARD', 'OTHER'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)} className={cx('min-h-11 rounded-xl border px-3 py-2 text-sm font-medium', method === m ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted hover:bg-soft')}>{METHOD_LABEL[m]}</button>
          ))}
        </div>
        <Field label="Valor recebido (R$)">{(id) => <Input id={id} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" required />}</Field>
        {split.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Dividir o que falta:</span>
            <button type="button" onClick={() => setAmount(centsToInput(available))} className="rounded-full border border-line px-3 py-1 hover:bg-soft">tudo</button>
            {split.map((s) => <button key={s.n} type="button" onClick={() => setAmount(centsToInput(s.cents))} className="rounded-full border border-line px-3 py-1 hover:bg-soft">1/{s.n} · {brl(s.cents)}</button>)}
          </div>
        )}
        <Field label="Observação (opcional)" hint="Ex.: nome de quem pagou.">{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} />}</Field>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Voltar</Button><Button type="submit" variant="primary" loading={busy}>Registrar {cents != null && cents > 0 ? brl(cents) : ''}</Button></div>
      </form>
    </Modal>
  )
}

/** Cobra na maquininha Mercado Pago Point. Fica "Aguardando" até o cliente pagar; o aviso do Mercado Pago confirma sozinho. */
export function PayPoint({ tabId, remainingCents, onClose, onDone }: Common) {
  const toast = useToast()
  const [amount, setAmount] = useState(centsToInput(remainingCents))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; retrySafe: boolean } | null>(null)
  const keyFor = useAttemptKey()
  const cents = parseBrl(amount)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (cents == null || cents < 1) return setError({ message: 'Informe o valor (ex.: 25,00).', retrySafe: false })
    if (cents > remainingCents) return setError({ message: `O valor passa do que falta pagar (${brl(remainingCents)}).`, retrySafe: false })
    setBusy(true)
    setError(null)
    try {
      await api(`/tenant/admin/tabs/${tabId}/point`, { method: 'POST', body: { idempotencyKey: keyFor(`POINT|${cents}`), amountCents: cents } })
      toast('Cobrança enviada para a maquininha. Peça ao cliente para pagar nela.')
      onDone(false)
    } catch (err) {
      const code = (err as { code?: string }).code
      setError({ message: err instanceof Error ? err.message : 'Algo deu errado.', retrySafe: code === 'MP_UNKNOWN' })
      setBusy(false)
    }
  }

  return (
    <Modal title="Cobrar na maquininha" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted">Falta pagar <b className="text-ink">{brl(remainingCents)}</b>. A cobrança aparece na maquininha Mercado Pago da casa e o cliente paga nela (cartão ou Pix).</p>
        <Field label="Valor a cobrar (R$)">{(id) => <Input id={id} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" required />}</Field>
        {error && <ErrorBox message={error.message} />}
        {error?.retrySafe && <p className="text-xs text-muted">Pode tocar em “Tentar de novo” sem medo: o sistema usa a mesma chave e nunca cobra duas vezes.</p>}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Voltar</Button><Button type="submit" variant="primary" loading={busy}>{error?.retrySafe ? 'Tentar de novo' : `Cobrar ${cents != null && cents > 0 ? brl(cents) : ''}`}</Button></div>
      </form>
    </Modal>
  )
}
