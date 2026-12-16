export type Role = 'OWNER' | 'MANAGER' | 'DEVELOPER' | 'SUPPORT' | 'FINANCE'
export type CompanyStatus = 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED' | 'CANCELED'

export type Me = { id: string; handle: string; name: string; email: string; role: Role; permissions: string[]; mustChangePassword: boolean }

export type Meta = {
  brand: string
  permissions: { key: string; label: string }[]
  roles: Record<Role, { label: string; description: string; permissions: string[] }>
  features: { key: string; label: string; description: string; priceCents: number | null; ready: boolean }[]
  niches: NicheInfo[]
  brandPresets: BrandPreset[]
}

/** Cor da marca: `main` é a cor viva, `deep` a escura (para texto sobre fundo claro) e `soft` o fundo suave. */
export type BrandPreset = { id: string; label: string; main: string; deep: string; soft: string; night: string; night2: string }
/** Tipo de negócio com o que a prévia precisa: 3 categorias e 2 itens de exemplo. */
export type NicheInfo = { key: string; label: string; categories: string[]; items: { name: string; priceCents: number }[] }

export type BrandFile = { path: string; bytes: number }

export type PaymentState = { state: 'OK' | 'PENDING' | 'OVERDUE'; pendingCents: number; overdueCents: number; nextDue: string | null }

export type ServerRef = { id: string; name: string; isPrimary: boolean }

export type ServerRow = {
  id: string; slug: string; name: string; isPrimary: boolean; active: boolean; publicHost: string | null; notes: string | null
  companiesCount: number; online: boolean; lastSeenAt: string | null; lastSeenVersion: string | null; hasToken: boolean; tokenCreatedAt: string | null
}

export type CompanyRow = {
  id: string; slug: string; name: string; status: CompanyStatus; tablesCount: number; contractMonths: number | null
  features: string[]; payment: PaymentState | null; createdAt: string; server: ServerRef
  niche: string | null; brandPreset: string; logoPath: string | null
  storage: { usedBytes: number; quotaBytes: number }
  /** Empresa de teste gerada no painel (Gerar empresas / Clonar). */
  isClone: boolean
  cloneOf: { id: string; name: string } | null
}

export type Charge = {
  id: string; kind: 'MONTHLY' | 'SETUP' | 'OTHER'; referenceMonth: string | null; description: string; amountCents: number
  dueDate: string; status: 'PENDING' | 'PAID' | 'CANCELED'; overdue: boolean; paidAt: string | null; paidMethod: string | null; note: string | null
}

export type CompanyDetail = {
  /** Espaço de fotos. `live` = número ao vivo (empresa no servidor principal); senão é o último resumo enviado pelo servidor dela. */
  storage: { quotaBytes: number; usedBytes: number; files: number; reportedAt: string | null; live: boolean }
  /** `pending` = existe um link de primeiro acesso gerado e ainda válido. */
  access: { pending: boolean; expiresAt: string | null }
  company: {
    id: string; slug: string; name: string; status: CompanyStatus; statusReason: string | null; contactName: string | null; contactPhone: string | null
    contactEmail: string | null; tablesCount: number; contractMonths: number | null; basePriceCents: number | null; billingDay: number
    storageQuotaMb: number; notes: string | null; createdAt: string
    niche: string | null; brandPreset: string
    /** A cor que a própria empresa escolheu em Ajustes (vale no lugar da da UPVO). Nulo = ela não escolheu (ou mora em outro servidor). */
    companyBrandPreset: string | null
    server: ServerRef & { slug: string; publicHost: string | null }
  }
  /** Logo e banner. `path` é relativo: abre no endereço da própria empresa. `editable: false` = a empresa mora em outro servidor. */
  brand: { editable: boolean; logo: BrandFile | null; banner: BrandFile | null }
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

/** Visão geral do painel da UPVO (GET /platform/overview). */
export type OverviewData = {
  counts: Record<string, number>
  billing: { pendingCents: number; overdueCents: number; overdueCompanies: { id: string; name: string; slug: string; cents: number; oldestDue: string }[] } | null
  recent: { id: string; createdAt: string; kind: string; summary: string; actorHandle: string }[] | null
  today: { orders: number; salesCents: number | null; openTabs: number }
  ordersByHour: number[]
  system: {
    uptimeSec: number
    cpu: { cores: number; loadPct: number | null }
    memory: { usedBytes: number; totalBytes: number } | null
    disk: { usedBytes: number; totalBytes: number } | null
    db: { ok: boolean; ms: number | null }
    node: string
    version: string
  }
  servers: { primary: string | null; extra: { id: string; name: string; active: boolean; online: boolean; companies: number }[] }
  attention: { id: string; tone: 'warn' | 'info' | 'brand' | 'bad'; title: string; text: string; to: string | null }[]
}
