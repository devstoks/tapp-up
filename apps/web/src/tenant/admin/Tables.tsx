import { ArrowLeft, Copy, Download, LayoutGrid, Link2, Plus, Power, Printer, QrCode, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, errMsg } from '../../lib/api'
import { useResyncLoad } from './staff/live'
import { Button, Empty, ErrorBox, Field, Input, Modal, PageHeader, Spinner, cx, useToast, CancelButton } from '../../panel/ui'
import type { CafeTable, TenantInfo } from '../types'
import QrImage, { qrPng } from './QrImage'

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


/** Quais mesas vão para a impressão: nenhuma marcada = o botão fica desligado; o que está marcado é exatamente o que sai. */
const printUrl = (ids: string[]) => `/admin/mesas/imprimir?ids=${ids.join(',')}`

function StatusPill({ active }: { active: boolean }) {
  return active
    ? <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-ok-soft px-2.5 py-0.5 text-[12.5px] font-semibold text-ok"><span className="size-1.5 rounded-full bg-dot-ok" aria-hidden />Ativa</span>
    : <span className="inline-flex w-fit items-center rounded-full bg-soft px-2.5 py-0.5 text-[12.5px] font-semibold text-muted">Fora de uso</span>
}

function Check({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return <input type="checkbox" checked={checked} onChange={onChange} onClick={(e) => e.stopPropagation()} aria-label={label} className="size-5 shrink-0 cursor-pointer rounded-md accent-[var(--color-brand)]" />
}

const ghostBtn = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-edge bg-card px-3.5 text-[14.5px] font-medium transition hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50'

export default function Tables({ tenant }: { tenant: TenantInfo }) {
  const toast = useToast()
  const navigate = useNavigate()
  const { data, error, loading, reload } = useResyncLoad(() => api<{ tables: CafeTable[]; max: number }>('/tenant/admin/tables'), [])
  const [adding, setAdding] = useState(false)
  const [rotate, setRotate] = useState<CafeTable | null>(null)
  const [del, setDel] = useState<CafeTable | null>(null)
  const [off, setOff] = useState<CafeTable | null>(null)
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<'mesas' | 'qr'>('mesas')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [focusId, setFocusId] = useState<string | null>(null)
  const detailRef = useRef<HTMLElement>(null)

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true)
    try { await fn(); toast(ok); setRotate(null); setDel(null); setOff(null); await reload() } catch (e) { toast(errMsg(e), 'bad') } finally { setBusy(false) }
  }

  const tables = useMemo(() => data?.tables ?? [], [data])
  const inUse = tables.filter((t) => t.active).length
  const current = tables.find((t) => t.id === focusId) ?? tables[0] ?? null
  // Mesa apagada some também da seleção.
  const picked = tables.filter((t) => sel.has(t.id))
  const pickedActive = picked.filter((t) => t.active)
  const allOn = tables.length > 0 && picked.length === tables.length
  useEffect(() => { if (sel.size && picked.length !== sel.size) setSel(new Set(picked.map((t) => t.id))) }, [sel, picked])

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleAll = (list: CafeTable[]) => setSel(list.every((t) => sel.has(t.id)) ? new Set() : new Set(list.map((t) => t.id)))
  const copy = (text: string, ok: string) => void navigator.clipboard.writeText(text).then(() => toast(ok))
  async function download(t: CafeTable) {
    try {
      const url = await qrPng(tableUrl(t.qrCode), 1024)
      const a = document.createElement('a')
      a.href = url
      a.download = `qr-mesa-${t.number.replace(/[^\p{L}\p{N}]+/gu, '-')}.png`
      document.body.appendChild(a); a.click(); a.remove()
    } catch { toast('Não deu para gerar a imagem do QR. Tente de novo.', 'bad') }
  }
  const printSel = () => { if (pickedActive.length) navigate(printUrl(pickedActive.map((t) => t.id))) }
  const focus = (t: CafeTable) => {
    setFocusId(t.id)
    // No celular o painel de detalhes fica embaixo da grade: leva a tela até ele.
    if (window.matchMedia('(max-width: 1023px)').matches) window.setTimeout(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

  const qrView = view === 'qr'
  const qrTables = tables.filter((t) => t.active)

  return (
    <>
      <PageHeader
        title="Mesas e QR"
        subtitle={`Cada mesa tem o seu QR code e a sua tag NFC. Eles abrem o cardápio de ${tenant.name} já sabendo qual é a mesa.`}
        actions={<Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Adicionar mesas</Button>}
      />
      {loading && !data ? <Spinner /> : error ? <ErrorBox message={error} onRetry={() => void reload()} /> : tables.length === 0 ? (
        <Empty><p>Nenhuma mesa ainda. Adicione as mesas da casa para gerar os QR codes.</p><div className="mt-4"><Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Adicionar mesas</Button></div></Empty>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2" role="toolbar" aria-label="Ações das mesas">
            {qrView && <button type="button" onClick={() => setView('mesas')} className={ghostBtn}><ArrowLeft className="size-4" aria-hidden /> Voltar para as mesas</button>}
            <button type="button" onClick={() => toggleAll(qrView ? qrTables : tables)} className={ghostBtn}>
              <input type="checkbox" readOnly tabIndex={-1} aria-hidden checked={qrView ? qrTables.length > 0 && qrTables.every((t) => sel.has(t.id)) : allOn} className="size-4 accent-[var(--color-brand)]" />
              {(qrView ? qrTables.length > 0 && qrTables.every((t) => sel.has(t.id)) : allOn) ? 'Desmarcar todas' : 'Selecionar todas'}
            </button>
            <button type="button" onClick={printSel} disabled={pickedActive.length === 0} className={ghostBtn}><Printer className="size-4" aria-hidden /> Imprimir selecionadas{pickedActive.length ? ` (${pickedActive.length})` : ''}</button>
            {inUse > 0 && <Link to="/admin/mesas/imprimir" className={ghostBtn}><Printer className="size-4" aria-hidden /> Imprimir todos os QR</Link>}
            {!qrView && inUse > 0 && <button type="button" onClick={() => setView('qr')} className={ghostBtn}><QrCode className="size-4" aria-hidden /> Ver todos os QR</button>}
            <span className="ml-auto rounded-full bg-soft px-3 py-1.5 text-[13.5px] text-muted" role="status">{tables.length} {tables.length === 1 ? 'mesa cadastrada' : 'mesas cadastradas'} · {picked.length} {picked.length === 1 ? 'selecionada' : 'selecionadas'}</span>
          </div>

          {qrView ? (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="QR codes das mesas">
              {qrTables.map((t) => {
                const on = sel.has(t.id)
                return (
                  <li key={t.id} className={cx('ui-card rounded-2xl p-4', on && 'ring-2 ring-brand')}>
                    <div className="mb-3 flex items-center gap-3">
                      <Check checked={on} onChange={() => toggle(t.id)} label={`Selecionar o QR da mesa ${t.number}`} />
                      <p className="min-w-0 flex-1 truncate text-[18px] font-semibold">Mesa {t.number}</p>
                    </div>
                    <div className="flex justify-center rounded-xl bg-white p-2"><QrImage value={tableUrl(t.qrCode)} size={168} label={`QR code da mesa ${t.number}`} /></div>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => copy(tableUrl(t.qrCode), 'Link da mesa copiado.')} className={ghostBtn}><Link2 className="size-4" aria-hidden /> Copiar link</button>
                      <button type="button" onClick={() => copy(tableUrl(t.nfcCode), 'Endereço da tag NFC copiado.')} className={ghostBtn}><Copy className="size-4" aria-hidden /> Copiar NFC</button>
                      <button type="button" onClick={() => void download(t)} className={ghostBtn}><Download className="size-4" aria-hidden /> Baixar PNG</button>
                      <Link to={`/admin/mesas/imprimir?mesa=${t.id}`} className={ghostBtn}><Printer className="size-4" aria-hidden /> Imprimir</Link>
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : (
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
              <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" aria-label="Mesas">
                {tables.map((t) => {
                  const on = sel.has(t.id)
                  const isCur = current?.id === t.id
                  return (
                    <li key={t.id}>
                      <div role="button" tabIndex={0} onClick={() => focus(t)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focus(t) } }} aria-pressed={isCur} aria-label={`Mesa ${t.number}, ${t.active ? 'ativa' : 'fora de uso'}. Ver detalhes`}
                        className={cx('ui-card flex min-h-[132px] cursor-pointer flex-col justify-between rounded-2xl p-4 transition hover:border-edge', isCur && 'border-brand bg-brand-soft', !t.active && 'opacity-75')}>
                        <div className="flex items-start gap-3">
                          <Check checked={on} onChange={() => toggle(t.id)} label={`Selecionar a mesa ${t.number}`} />
                          <p className="min-w-0 truncate text-[26px] font-semibold leading-none tracking-tight">{t.number}</p>
                        </div>
                        <StatusPill active={t.active} />
                      </div>
                    </li>
                  )
                })}
              </ul>

              {current && (
                <section ref={detailRef} aria-label={`Detalhes da mesa ${current.number}`} className="ui-card rounded-2xl p-5 lg:sticky lg:top-20">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><h2 className="truncate text-[22px] font-semibold">Mesa {current.number}</h2><p className="mt-1 text-[13.5px] text-muted">QR code e tag NFC</p></div>
                    <StatusPill active={current.active} />
                  </div>
                  <div className={cx('mt-4 flex justify-center rounded-2xl bg-white p-3', !current.active && 'grayscale')}>
                    <QrImage value={tableUrl(current.qrCode)} size={190} label={`QR code da mesa ${current.number}`} />
                  </div>
                  <p className="mt-2 text-center text-[13px] text-muted">Escaneie para abrir o cardápio direto na mesa {current.number}</p>
                  <div className="mt-4 space-y-2">
                    {current.active && <Link to={`/admin/mesas/imprimir?mesa=${current.id}`} className="ui-btn ui-btn-primary inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-medium"><Printer className="size-4" aria-hidden /> Imprimir apenas este QR</Link>}
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => copy(tableUrl(current.qrCode), 'Link da mesa copiado.')} className={ghostBtn}><Link2 className="size-4" aria-hidden /> Copiar link</button>
                      <button type="button" onClick={() => copy(tableUrl(current.nfcCode), 'Endereço da tag NFC copiado.')} title="Copiar o endereço para gravar na tag NFC" className={ghostBtn}><Copy className="size-4" aria-hidden /> Copiar NFC</button>
                    </div>
                    <button type="button" onClick={() => void download(current)} className={cx(ghostBtn, 'w-full')}><Download className="size-4" aria-hidden /> Baixar QR Code (PNG)</button>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => setRotate(current)} className={ghostBtn}><RefreshCw className="size-4" aria-hidden /> Trocar códigos</button>
                      <button type="button" onClick={() => (current.active ? setOff(current) : void run(() => api(`/tenant/admin/tables/${current.id}`, { method: 'PATCH', body: { active: true } }), `Mesa ${current.number} voltou a ser usada.`))} className={ghostBtn}><Power className="size-4" aria-hidden /> {current.active ? 'Desativar' : 'Reativar'}</button>
                    </div>
                    <button type="button" onClick={() => setDel(current)} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-bad/50 text-[14.5px] font-medium text-bad transition hover:bg-bad-soft"><Trash2 className="size-4" aria-hidden /> Apagar mesa</button>
                  </div>
                </section>
              )}
            </div>
          )}
        </>
      )}
      {tables.length > 0 && <p className="mt-5 flex flex-wrap items-center gap-x-1 text-[13px] text-muted"><LayoutGrid className="size-3.5" aria-hidden /> {inUse} em uso{tables.length > inUse ? ` e ${tables.length - inUse} fora de uso` : ''} (limite de {data!.max}). Plaquinha com defeito? Desative a mesa: o histórico de comandas fica guardado e o QR antigo para de abrir. Se uma plaquinha foi fotografada ou perdida, troque os códigos: a plaquinha antiga para de funcionar.</p>}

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
