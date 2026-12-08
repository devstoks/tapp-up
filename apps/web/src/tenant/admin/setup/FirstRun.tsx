/**
 * "Primeira vez" no painel da empresa: decide o que mostrar por cima do painel.
 *   1. O DONO que ainda não configurou a casa vê o assistente de primeiros passos (Wi-Fi, marca, cores, mesas, cardápio...).
 *   2. Quem ainda não viu o passeio (dono ou equipe) vê o passeio simulado do seu cargo.
 * Os dois podem ser abertos de novo em Ajustes ("Rever primeiros passos") por `useFirstRun().open(...)`.
 * Só o código de quem abre é baixado: o painel do dia a dia não carrega nada disso.
 */
import { Suspense, createContext, lazy, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../../../lib/api'
import { useLoad } from '../../../lib/hooks'
import type { TenantInfo } from '../../types'
import { useCompanyAuth } from '../auth'
import { useFlow } from '../staff/flow'
import type { Onboarding } from './types'

const SetupWizard = lazy(() => import('./SetupWizard'))
const Tour = lazy(() => import('../tour/Tour'))

type Phase = 'setup' | 'tour' | null
const Ctx = createContext<{ open: (p: 'setup' | 'tour') => void }>({ open: () => {} })
export const useFirstRun = () => useContext(Ctx)

export function FirstRunProvider({ tenant, children }: { tenant: TenantInfo; children: ReactNode }) {
  const { user } = useCompanyAuth()
  const flow = useFlow()
  const ob = useLoad(() => api<Onboarding>('/tenant/admin/onboarding'), [])
  const [phase, setPhase] = useState<Phase>(null)
  const decided = useRef(false)

  // Decide uma vez, quando os dados chegam: assistente (só dono, só se ainda pendente) > passeio (se ainda não viu).
  useEffect(() => {
    if (!ob.data || decided.current) return
    decided.current = true
    if (ob.data.setup.pending) setPhase('setup')
    else if (!ob.data.tutorial.seen) setPhase('tour')
  }, [ob.data])

  const value = useMemo(() => ({ open: (p: 'setup' | 'tour') => { void ob.reload(); setPhase(p) } }), [ob])
  const data = ob.data

  return (
    <Ctx.Provider value={value}>
      {children}
      {phase === 'setup' && data && user && (
        <Suspense fallback={null}>
          <SetupWizard
            tenant={tenant} user={user} data={data}
            onFinish={async (next) => { const d = await ob.reload(); setPhase(next === 'tour' ? 'tour' : null); return d }}
          />
        </Suspense>
      )}
      {phase === 'tour' && flow.ready && data && user && (
        <Suspense fallback={null}>
          <Tour tenant={tenant} role={user.role} position={user.position} firstTime={!data.tutorial.seen} niche={data.identity.niche} onClose={() => { setPhase(null); void ob.reload() }} />
        </Suspense>
      )}
    </Ctx.Provider>
  )
}
