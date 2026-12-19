import { ArrowLeft, Printer } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Button, ErrorBox, Spinner } from '../../panel/ui'
import type { CafeTable, TenantInfo } from '../types'
import QrImage from './QrImage'
import { tableUrl } from './Tables'

/** Folha para imprimir: um cartão por mesa, com o QR grande. Na impressão só aparecem os cartões. */
export default function PrintTables({ tenant }: { tenant: TenantInfo }) {
  const [params] = useSearchParams()
  const only = params.get('mesa')
  const ids = params.get('ids')?.split(',').filter(Boolean)
  const { data, error, loading, reload } = useLoad(() => api<{ tables: CafeTable[] }>('/tenant/admin/tables'), [])
  const tables = (data?.tables ?? []).filter((t) => t.active && (!only || t.id === only) && (!ids || ids.includes(t.id)))

  return (
    // Os cartões são brancos (papel): dentro deles o texto sempre usa a paleta clara, mesmo com o painel escuro.
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link to="/admin/mesas" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline"><ArrowLeft className="size-4" aria-hidden /> Voltar para as mesas</Link>
        <Button variant="primary" onClick={() => window.print()} disabled={tables.length === 0}><Printer className="size-4" aria-hidden /> Imprimir</Button>
      </div>
      {loading && !data ? <Spinner /> : error ? <ErrorBox message={error} onRetry={() => void reload()} /> : (
        <ul className="tp-light grid grid-cols-1 gap-5 bg-transparent sm:grid-cols-2 print:grid-cols-2 print:gap-4">
          {tables.map((t) => (
            <li key={t.id} className="break-inside-avoid rounded-3xl border-2 border-[#12131a]/80 bg-white p-6 text-[#12131a] text-center print:rounded-2xl">
              <p className="font-display text-lg font-semibold">{tenant.name}</p>
              <div className="my-3 flex justify-center"><QrImage value={tableUrl(t.qrCode)} size={220} label={`QR code da mesa ${t.number}`} /></div>
              <p className="font-display text-4xl font-semibold">Mesa {t.number}</p>
              <p className="mt-2 text-sm text-muted">Aponte a câmera do celular para ver o cardápio.</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
