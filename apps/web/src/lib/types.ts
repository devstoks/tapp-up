export type Role = 'OWNER' | 'MANAGER' | 'DEVELOPER' | 'SUPPORT' | 'FINANCE'
export type CompanyStatus = 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED' | 'CANCELED'

export type Me = { id: string; handle: string; name: string; email: string; role: Role; permissions: string[]; mustChangePassword: boolean }

export type Meta = {
  brand: string
  permissions: { key: string; label: string }[]
  roles: Record<Role, { label: string; description: string; permissions: string[] }>
  features: { key: string; label: string; description: string; priceCents: number | null; ready: boolean }[]
}

export type PaymentState = { state: 'OK' | 'PENDING' | 'OVERDUE'; pendingCents: number; overdueCents: number; nextDue: string | null }

export type CompanyRow = {
  id: string; slug: string; name: string; status: CompanyStatus; tablesCount: number; contractMonths: number | null
  features: string[]; payment: PaymentState | null; createdAt: string
}

export type Charge = {
  id: string; kind: 'MONTHLY' | 'SETUP' | 'OTHER'; referenceMonth: string | null; description: string; amountCents: number
  dueDate: string; status: 'PENDING' | 'PAID' | 'CANCELED'; overdue: boolean; paidAt: string | null; paidMethod: string | null; note: string | null
}

export type CompanyDetail = {
  company: {
    id: string; slug: string; name: string; status: CompanyStatus; statusReason: string | null; contactName: string | null; contactPhone: string | null
    contactEmail: string | null; tablesCount: number; contractMonths: number | null; basePriceCents: number | null; billingDay: number
    storageQuotaMb: number; notes: string | null; createdAt: string
  }
  features: { key: string; label: string; description: string; ready: boolean; enabled: boolean; listPriceCents: number | null; priceCents: number | null }[]
  billing: (PaymentState & { monthly: { lines: { key: string; label: string; amountCents: number }[]; totalCents: number; unpriced: string[] }; charges: Charge[] }) | null
}

export type AuditItem = {
  id: string; createdAt: string; kind: 'ACTION' | 'NOTE'; action: string; actorHandle: string; companyId: string | null
  companySlug: string | null; summary: string; ip: string | null
}

export type TeamUser = {
  id: string; handle: string; name: string; email: string; role: Role; permissions: string[]; active: boolean
  mustChangePassword: boolean; lastLoginAt: string | null; createdAt: string
}
