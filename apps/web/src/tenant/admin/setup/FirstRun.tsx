/**
 * "Primeira vez" no painel da empresa: decide o que mostrar por cima do painel.
 *   1. O DONO que ainda não configurou a casa vê o assistente de primeiros passos (Wi-Fi, marca, cores, mesas, cardápio...).
 *   2. Quem ainda não viu o tutorial (dono ou equipe) vê o TUTORIAL GUIADO: um capítulo por área que a pessoa abre (Equipe e acessos).
 *   3. Quem ganhou uma área nova vê o aviso "Você ganhou acesso ao Balcão. Quer ver como funciona?".
 * Os dois podem ser abertos de novo em Ajustes ("Rever primeiros passos") por `useFirstRun().open(...)`.
 * Só o código de quem abre é baixado: o painel do dia a dia não carrega nada disso.
 */
import { Suspense, createContext, lazy, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../../../lib/api'
import { useLoad } from '../../../lib/hooks'
import type { Area, TenantInfo } from '../../types'
import { Button } from '../../../panel/ui'
import { areaLabel } from '../areaAccess'
import { newAreasSince } from '../tour/chapters'
import { useCompanyAuth } from '../auth'
import { useFlow } from '../staff/flow'
import type { Onboarding } from './types'

const SetupWizard = lazy(() => import('./SetupWizard'))
const Guided = lazy(() => import('../tour/Guided'))

type Phase = 'setup' | 'tour' | null
const Ctx = createContext<{ open: (p: 'setup' | 'tour', only?: Area) => void }>({ open: () => {} })
export const useFirstRun = () => useContext(Ctx)

export function FirstRunProvider({ tenant, children }: { tenant: TenantInfo; children: ReactNode }) {
  const { user, areas } = useCompanyAuth()
  const [only, setOnly] = useState<Area | undefined>(undefined)
  const [gained, setGained] = useState<Area[]>([])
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

  // Ganhou área nova (o dono mudou os acessos)? Oferece o capítulo dela.
  useEffect(() => {
    if (!user || !ob.data || !ob.data.tutorial.seen) return
    const fresh = newAreasSince(user.id, areas)
    if (fresh.length) setGained(fresh)
  }, [user, areas, ob.data])

  const value = useMemo(() => ({ open: (p: 'setup' | 'tour', a?: Area) => { void ob.reload(); setOnly(a); setPhase(p) } }), [ob])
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
          <Guided userId={user.id} name={user.name} who={user.role === 'OWNER' ? 'OWNER' : user.position ?? 'COUNTER'} areas={areas} position={user.position} only={only}
            onClose={(finished) => { setPhase(null); setOnly(undefined); if (finished || !data.tutorial.seen) void api('/tenant/admin/tutorial/seen', { method: 'POST' }).catch(() => {}).finally(() => void ob.reload()) }} />
        </Suspense>
      )}
      {gained.length > 0 && phase === null && (
        <div role="status" data-testid="area-gained" className="fixed bottom-24 right-4 z-40 w-[min(360px,calc(100vw-2rem))] rounded-3xl border border-line bg-card p-4 shadow-2xl md:bottom-6">
          <p className="font-bold">Você ganhou acesso {gained.length === 1 ? `a ${areaLabel(gained[0]!)}` : `a ${gained.map(areaLabel).join(', ')}`}.</p>
          <p className="mt-1 text-sm text-muted">Quer ver como funciona? Leva uns minutos, com dados de exemplo.</p>
          <div className="mt-3 flex justify-end gap-2">
            <Button small onClick={() => setGained([])}>Agora não</Button>
            <Button small variant="primary" onClick={() => { setOnly(gained.length === 1 ? gained[0] : undefined); setGained([]); setPhase('tour') }}>Ver como funciona</Button>
          </div>
        </div>
      )}
    </Ctx.Provider>
  )
}
