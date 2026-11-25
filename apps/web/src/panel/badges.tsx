import type { CompanyStatus, PaymentState } from '../lib/types'
import { Badge } from './ui'

export const STATUS_LABEL: Record<CompanyStatus, string> = { ONBOARDING: 'Em implantação', ACTIVE: 'Ativa', SUSPENDED: 'Suspensa', CANCELED: 'Cancelada' }
const STATUS_TONE = { ONBOARDING: 'neutral', ACTIVE: 'ok', SUSPENDED: 'warn', CANCELED: 'bad' } as const

export const StatusBadge = ({ status }: { status: CompanyStatus }) => <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>

export function PaymentBadge({ payment }: { payment: PaymentState | null }) {
  if (!payment) return null
  if (payment.state === 'OVERDUE') return <Badge tone="bad">Atrasado</Badge>
  if (payment.state === 'PENDING') return <Badge tone="warn">A vencer</Badge>
  return <Badge tone="ok">Em dia</Badge>
}
