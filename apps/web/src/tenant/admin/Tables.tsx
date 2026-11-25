import { Copy, Plus, Printer, RefreshCw, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, errMsg } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Spinner, useToast } from '../../panel/ui'
import type { CafeTable, TenantInfo } from '../types'
import QrImage from './QrImage'

export const tableUrl = (code: string) => `${window.location.origin}/m/${code}`

function AddTables({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [mode, setMode] = useState<'range' | 'one'>('range')
  const [from, setFrom] = useState('1')
  const [to, setTo] = useState('10')
  const [one, setOne] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const body = mode === 'range' ? { from: Number(from), to: Number(to) } : { number: one }
      const r = await api<{ created: number; skipped: number }>('/tenant/admin/tables', { method: 'POST', body })
      toast(r.skipped ? `${r.created} mesa(s) criada(s). ${r.skipped} já existia(m).` : `${r.created} mesa(s) criada(s).`)
      onDone()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Modal title="Adicionar mesas" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex gap-2" role="tablist">
          {([['range', 'Várias de uma vez'], ['one', 'Uma só']] as const).map(([v, l]) => (
            <button key={v} type="button" role="tab" aria-selected={mode === v} onClick={() => setMode(v)} className={`rounded-full border px-3.5 py-1.5 text-sm font-medium ${mode === v ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted'}`}>{l}</button>
          ))}
        </div>
        {mode === 'range' ? (
          <div className="flex items-end gap-3">
            <Field label="Da mesa">{(id) => <Input id={id} value={from} onChange={(e) => setFrom(e.target.value)} inputMode="numeric" required />}</Field>
            <Field label="Até a mesa">{(id) => <Input id={id} value={to} onChange={(e) => setTo(e.target.value)} inputMode="numeric" required />}</Field>
          </div>
        ) : (
          <Field label="Número ou nome da mesa" hint='Ex.: 12 ou "Varanda 1" (até 12 caracteres).'>{(id) => <Input id={id} value={one} onChange={(e) => setOne(e.target.value)} maxLength={12} required autoFocus />}</Field>
        )}
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" loading={busy}>Criar</Button></div>
      </form>
    </Modal>
  )
}

export default function Tables({ tenant }: { tenant: TenantInfo }) {
  const toast = useToast()
  const { data, error, loading, reload } = useLoad(() => api<{ tables: CafeTable[]; max: number }>('/tenant/admin/tables'), [])
  const [adding, setAdding] = useState(false)
  const [rotate, setRotate] = useState<CafeTable | null>(null)
  const [del, setDel] = useState<CafeTable | null>(null)
  const [busy, setBusy] = useState(false)

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true)
    try { await fn(); toast(ok); setRotate(null); setDel(null); await reload() } catch (e) { toast(errMsg(e), 'bad') } finally { setBusy(false) }
  }

  const tables = data?.tables ?? []
  return (
    <>
      <PageHeader
        title="Mesas"
        subtitle={`Cada mesa tem o seu QR code e a sua tag NFC. Eles abrem o cardápio de ${tenant.name} já sabendo qual é a mesa.`}
        actions={<>
          {tables.length > 0 && <Link to="/admin/mesas/imprimir" className="inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-card px-4 py-2.5 text-sm font-medium hover:bg-soft"><Printer className="size-4" aria-hidden /> Imprimir todos os QR</Link>}
          <Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Adicionar mesas</Button>
        </>}
      />
      {loading && !data ? <Spinner /> : error ? <ErrorBox message={error} onRetry={() => void reload()} /> : tables.length === 0 ? (
        <Empty><p>Nenhuma mesa ainda. Adicione as mesas da casa para gerar os QR codes.</p><div className="mt-4"><Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Adicionar mesas</Button></div></Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tables.map((t) => (
            <li key={t.id}>
              <Card className="flex gap-4">
                <QrImage value={tableUrl(t.qrCode)} size={96} label={`QR code da mesa ${t.number}`} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <p className="font-display text-xl font-semibold">Mesa {t.number}</p>
                  <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
                    <Link to={`/admin/mesas/imprimir?mesa=${t.id}`} aria-label={`Imprimir QR da mesa ${t.number}`} className="grid size-9 place-items-center rounded-lg border border-line text-muted hover:bg-soft"><Printer className="size-4" aria-hidden /></Link>
                    <button onClick={() => void navigator.clipboard.writeText(tableUrl(t.nfcCode)).then(() => toast('Endereço da tag NFC copiado.'))} aria-label={`Copiar o endereço da tag NFC da mesa ${t.number}`} title="Copiar o endereço para gravar na tag NFC" className="grid size-9 place-items-center rounded-lg border border-line text-muted hover:bg-soft"><Copy className="size-4" aria-hidden /></button>
                    <button onClick={() => setRotate(t)} aria-label={`Trocar os códigos da mesa ${t.number}`} className="grid size-9 place-items-center rounded-lg border border-line text-muted hover:bg-soft"><RefreshCw className="size-4" aria-hidden /></button>
                    <button onClick={() => setDel(t)} aria-label={`Apagar a mesa ${t.number}`} className="grid size-9 place-items-center rounded-lg border border-line text-muted hover:bg-bad-soft hover:text-bad"><Trash2 className="size-4" aria-hidden /></button>
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {tables.length > 0 && <p className="mt-4 text-xs text-muted">{tables.length} de {data!.max} mesas. Se uma plaquinha foi fotografada ou perdida, use <RefreshCw className="inline size-3" aria-hidden /> para trocar os códigos: a plaquinha antiga para de funcionar.</p>}

      {adding && <AddTables onClose={() => setAdding(false)} onDone={() => { setAdding(false); void reload() }} />}
      {rotate && (
        <Modal title={`Trocar os códigos da mesa ${rotate.number}`} onClose={() => setRotate(null)}>
          <p className="text-sm text-muted">O QR code e a tag NFC atuais <b>deixam de funcionar</b>. Será preciso imprimir o QR novo e gravar a tag de novo.</p>
          <div className="mt-4 flex justify-end gap-2"><Button onClick={() => setRotate(null)}>Voltar</Button><Button variant="primary" loading={busy} onClick={() => void run(() => api(`/tenant/admin/tables/${rotate.id}/rotate`, { method: 'POST', body: { which: 'both' } }), 'Códigos trocados.')}>Trocar os códigos</Button></div>
        </Modal>
      )}
      {del && (
        <Modal title={`Apagar a mesa ${del.number}`} onClose={() => setDel(null)}>
          <p className="text-sm text-muted">A mesa e o QR dela serão apagados. Os clientes que ler a plaquinha antiga verão que a mesa não existe.</p>
          <div className="mt-4 flex justify-end gap-2"><Button onClick={() => setDel(null)}>Voltar</Button><Button variant="danger" loading={busy} onClick={() => void run(() => api(`/tenant/admin/tables/${del.id}`, { method: 'DELETE' }), 'Mesa apagada.')}>Apagar mesa</Button></div>
        </Modal>
      )}
    </>
  )
}
