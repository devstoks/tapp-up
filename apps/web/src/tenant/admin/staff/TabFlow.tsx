import { Minus, Plus } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { api, errMsg } from '../../../lib/api'
import { useLoad } from '../../../lib/hooks'
import { Button, ErrorBox, Field, Modal, Select, Spinner } from '../../../panel/ui'
import type { CafeTable } from '../../types'
import TabDetail from './TabDetail'
import type { TabRow } from './types'

/** Abre uma comanda para uma mesa livre. O atendente sempre pode abrir, mesmo que o cliente também possa. */
function OpenTabModal({ preselect, onClose, onOpened }: { preselect?: string; onClose: () => void; onOpened: (tabId: string) => void }) {
  const tables = useLoad(() => api<{ tables: CafeTable[] }>('/tenant/admin/tables'), [])
  const active = useLoad(() => api<{ tabs: TabRow[] }>('/tenant/admin/tabs'), [])
  const [tableId, setTableId] = useState(preselect ?? '')
  const [party, setParty] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const taken = new Set((active.data?.tabs ?? []).map((t) => t.tableNumber))
  const free = (tables.data?.tables ?? []).filter((t) => !taken.has(t.number))
  const chosen = tableId || free[0]?.id || ''

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!chosen) return
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ tab: { id: string } }>('/tenant/admin/tabs', { method: 'POST', body: { tableId: chosen, partySize: party ?? undefined } })
      onOpened(r.tab.id)
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="Abrir mesa" onClose={onClose}>
      {(tables.loading && !tables.data) || (active.loading && !active.data) ? <Spinner /> : tables.error || active.error ? <ErrorBox message={(tables.error ?? active.error)!} /> : (tables.data?.tables.length ?? 0) === 0 ? (
        <p className="text-sm text-muted">Ainda não há mesas. Cadastre as mesas em “Mesas”.</p>
      ) : free.length === 0 ? <p className="text-sm text-muted">Todas as mesas já têm comanda aberta.</p> : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Mesa">{(id) => <Select id={id} value={chosen} onChange={(e) => setTableId(e.target.value)}>{free.map((t) => <option key={t.id} value={t.id}>Mesa {t.number}</option>)}</Select>}</Field>
          <div>
            <p className="mb-1.5 text-sm font-medium">Quantas pessoas? <span className="font-normal text-muted">(opcional)</span></p>
            <div className="flex items-center gap-3">
              <Button type="button" aria-label="Menos uma pessoa" onClick={() => setParty((v) => (v && v > 1 ? v - 1 : null))}><Minus className="size-4" aria-hidden /></Button>
              <span className="w-10 text-center text-xl font-semibold tabular-nums" aria-live="polite">{party ?? '–'}</span>
              <Button type="button" aria-label="Mais uma pessoa" onClick={() => setParty((v) => Math.min(50, (v ?? 0) + 1))}><Plus className="size-4" aria-hidden /></Button>
            </div>
          </div>
          {error && <ErrorBox message={error} />}
          <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Voltar</Button><Button type="submit" variant="primary" loading={busy}>Abrir mesa</Button></div>
        </form>
      )}
    </Modal>
  )
}

/**
 * Cuida das janelas de comanda para quem precisa delas (a lista de Comandas e o Salão): ver uma comanda e abrir uma mesa.
 * Devolve o `element` para a tela renderizar e as duas funções para abrir.
 */
export function useTabFlow(onChanged: () => void, opts?: { /** O Salão em tela larga mostra a comanda no painel ao lado: depois de abrir, só precisa atualizar a lista (sem abrir a janela). */ onOpened?: (tabId: string) => void }): { element: ReactNode; openTab: (id: string) => void; openNewTab: (tableId?: string) => void } {
  const [tabId, setTabId] = useState<string | null>(null)
  const [opening, setOpening] = useState<{ tableId?: string } | null>(null)
  const element = (
    <>
      {tabId && <TabDetail id={tabId} onClose={() => { setTabId(null); onChanged() }} onChanged={onChanged} />}
      {opening && <OpenTabModal preselect={opening.tableId} onClose={() => setOpening(null)} onOpened={(id) => { setOpening(null); if (opts?.onOpened) opts.onOpened(id); else setTabId(id); onChanged() }} />}
    </>
  )
  return { element, openTab: setTabId, openNewTab: (tableId) => setOpening({ tableId }) }
}
