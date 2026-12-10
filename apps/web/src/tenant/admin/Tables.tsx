import { Copy, Plus, Power, Printer, RefreshCw, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, errMsg } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Spinner, useToast, CancelButton } from '../../panel/ui'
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
        <div className="flex justify-end gap-2"><CancelButton /><Button type="submit" variant="primary" loading={busy}>Criar</Button></div>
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
  const [off, setOff] = useState<CafeTable | null>(null)
  const [busy, setBusy] = useState(false)

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true)
    try { await fn(); toast(ok); setRotate(null); setDel(null); setOff(null); await reload() } catch (e) { toast(errMsg(e), 'bad') } finally { setBusy(false) }
  }

  const tables = data?.tables ?? []
  const inUse = tables.filter((t) => t.active).length
  return (
    <>
      <PageHeader
        title="Mesas"
        subtitle={`Cada mesa tem o seu QR code e a sua tag NFC. Eles abrem o cardápio de ${tenant.name} já sabendo qual é a mesa.`}
        actions={<>
          {inUse > 0 && <Link to="/admin/mesas/imprimir" className="inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-card px-4 py-2.5 text-sm font-medium hover:bg-soft"><Printer className="size-4" aria-hidden /> Imprimir todos os QR</Link>}
          <Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Adicionar mesas</Button>
        </>}
      />
      {loading && !data ? <Spinner /> : error ? <ErrorBox message={error} onRetry={() => void reload()} /> : tables.length === 0 ? (
        <Empty><p>Nenhuma mesa ainda. Adicione as mesas da casa para gerar os QR codes.</p><div className="mt-4"><Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Adicionar mesas</Button></div></Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tables.map((t) => (
            <li key={t.id}>
              <Card className={`flex gap-4 ${t.active ? '' : 'bg-soft opacity-80'}`}>
                <div className={t.active ? '' : 'grayscale'}><QrImage value={tableUrl(t.qrCode)} size={96} label={`QR code da mesa ${t.number}`} /></div>
                <div className="flex min-w-0 flex-1 flex-col">
                  <p className="font-display text-xl font-semibold">Mesa {t.number}</p>
                  {!t.active && <p className="mt-0.5 w-fit rounded-full bg-line px-2.5 py-0.5 text-xs font-semibold text-muted">Fora de uso</p>}
                  <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
                    {t.active && <Link to={`/admin/mesas/imprimir?mesa=${t.id}`} aria-label={`Imprimir QR da mesa ${t.number}`} className="grid size-9 place-items-center rounded-lg border border-line text-muted hover:bg-soft"><Printer className="size-4" aria-hidden /></Link>}
                    <button onClick={() => void navigator.clipboard.writeText(tableUrl(t.nfcCode)).then(() => toast('Endereço da tag NFC copiado.'))} aria-label={`Copiar o endereço da tag NFC da mesa ${t.number}`} title="Copiar o endereço para gravar na tag NFC" className="grid size-9 place-items-center rounded-lg border border-line text-muted hover:bg-soft"><Copy className="size-4" aria-hidden /></button>
                    <button onClick={() => setRotate(t)} aria-label={`Trocar os códigos da mesa ${t.number}`} className="grid size-9 place-items-center rounded-lg border border-line text-muted hover:bg-soft"><RefreshCw className="size-4" aria-hidden /></button>
                    <button onClick={() => (t.active ? setOff(t) : void run(() => api(`/tenant/admin/tables/${t.id}`, { method: 'PATCH', body: { active: true } }), `Mesa ${t.number} voltou a ser usada.`))} aria-label={t.active ? `Desativar a mesa ${t.number}` : `Reativar a mesa ${t.number}`} title={t.active ? 'Tirar de uso (mantém o histórico)' : 'Voltar a usar esta mesa'} className={`grid size-9 place-items-center rounded-lg border border-line hover:bg-soft ${t.active ? 'text-muted' : 'bg-ok-soft text-ok'}`}><Power className="size-4" aria-hidden /></button>
                    <button onClick={() => setDel(t)} aria-label={`Apagar a mesa ${t.number}`} className="grid size-9 place-items-center rounded-lg border border-line text-muted hover:bg-bad-soft hover:text-bad"><Trash2 className="size-4" aria-hidden /></button>
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {tables.length > 0 && <p className="mt-4 text-xs text-muted">{inUse} em uso{tables.length > inUse ? ` e ${tables.length - inUse} fora de uso` : ''} (limite de {data!.max}). Plaquinha com defeito? Desative a mesa com <Power className="inline size-3" aria-hidden />: o histórico de comandas fica guardado e o QR antigo para de abrir. Se uma plaquinha foi fotografada ou perdida, use <RefreshCw className="inline size-3" aria-hidden /> para trocar os códigos: a plaquinha antiga para de funcionar.</p>}

      {adding && <AddTables onClose={() => setAdding(false)} onDone={() => { setAdding(false); void reload() }} />}
      {rotate && (
        <Modal title={`Trocar os códigos da mesa ${rotate.number}`} onClose={() => setRotate(null)}>
          <p className="text-sm text-muted">O QR code e a tag NFC atuais <b>deixam de funcionar</b>. Será preciso imprimir o QR novo e gravar a tag de novo.</p>
          <div className="mt-4 flex justify-end gap-2"><Button onClick={() => setRotate(null)}>Voltar</Button><Button variant="primary" loading={busy} onClick={() => void run(() => api(`/tenant/admin/tables/${rotate.id}/rotate`, { method: 'POST', body: { which: 'both' } }), 'Códigos trocados.')}>Trocar os códigos</Button></div>
        </Modal>
      )}
      {off && (
        <Modal title={`Desativar a mesa ${off.number}`} onClose={() => setOff(null)}>
          <p className="text-sm text-muted">A mesa sai do Salão e do QR para imprimir, e quem ler a plaquinha vê que ela está fora de uso. <b>As comandas e os pedidos antigos continuam nos relatórios.</b> Você pode reativar quando quiser, com o mesmo QR (ou troque os códigos antes, se for fazer uma plaquinha nova).</p>
          <p className="mt-2 text-sm text-muted">Só dá para desativar uma mesa sem comanda aberta.</p>
          <div className="mt-4 flex justify-end gap-2"><Button onClick={() => setOff(null)}>Voltar</Button><Button variant="primary" loading={busy} onClick={() => void run(() => api(`/tenant/admin/tables/${off.id}`, { method: 'PATCH', body: { active: false } }), `Mesa ${off.number} desativada.`)}>Desativar mesa</Button></div>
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
