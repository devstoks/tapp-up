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

/** Situação da empresa com bolinha E palavra (a cor nunca fala sozinha). */
const CHIP = {
  ONBOARDING: { dot: '#ff9f0a', cls: 'bg-warn-soft text-warn' },
  ACTIVE: { dot: '#34c759', cls: 'bg-ok-soft text-ok' },
  SUSPENDED: { dot: '#ff9f0a', cls: 'bg-warn-soft text-warn' },
  CANCELED: { dot: '#e5484d', cls: 'bg-bad-soft text-bad' },
} as const
export const StatusChip = ({ status }: { status: CompanyStatus }) => (
  <span className={`inline-flex min-h-8 items-center gap-2 whitespace-nowrap rounded-full px-3 text-sm font-semibold ${CHIP[status].cls}`}>
    <span aria-hidden className="size-2 rounded-full" style={{ background: CHIP[status].dot }} />{STATUS_LABEL[status]}
  </span>
)
