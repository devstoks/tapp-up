import type { NicheInfo } from '../../../lib/types'
import type { CompanyRole, StaffPosition } from '../../types'
import type { Identity } from '../staff/types'

/** O que a API diz sobre a "primeira vez" desta empresa e desta pessoa (GET /tenant/admin/onboarding). */
export type Onboarding = {
  setup: { pending: boolean; completedAt: string | null }
  tutorial: { seen: boolean; seenAt: string | null }
  identity: Identity & { niche: NicheInfo | null }
  niches: NicheInfo[]
  features: { wifi: boolean; reviews: boolean }
  progress: { tables: number; categories: number; products: number; people: number; wifi: boolean; googleReview: boolean }
}

/** Quem entrou na equipe durante o assistente (para mostrar a senha temporária e o resumo no fim). */
export type AddedPerson = { name: string; email: string; role: CompanyRole; position: StaffPosition | null; tempPassword: string }

export type StepId = 'intro' | 'wifi' | 'google' | 'brand' | 'colors' | 'team' | 'tables' | 'menu' | 'done'
