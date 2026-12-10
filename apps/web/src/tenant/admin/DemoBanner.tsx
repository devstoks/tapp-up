import { FlaskConical } from 'lucide-react'
import type { TenantInfo } from '../types'

/** Faixa fina no topo do painel da empresa quando o "Modo demonstração" está ligado (feito pela UPVO). Para remover o recurso: apague este arquivo e as duas linhas em AdminApp.tsx. */
export function DemoBanner({ tenant }: { tenant: TenantInfo }) {
  if (!tenant.features.includes('demo_data')) return null
  return (
    <div role="status" className="print:hidden flex items-center justify-center gap-2 bg-warn-soft px-4 py-1.5 text-center text-[13px] font-medium text-warn">
      <FlaskConical className="size-4 shrink-0" aria-hidden />
      <span>Modo demonstração: os pedidos, clientes e valores que você vê aqui são de mentira.</span>
    </div>
  )
}
