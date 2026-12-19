/**
 * A moldura do painel. Duas variantes, como pede a diretriz de redesign:
 *   • "full": menu esquerdo + barra superior + painel direito (Visão do dia, Clube, Mesas e QR, Relatórios, Avaliações, Caixa, Histórico, Minha conta);
 *   • "lite": só o menu esquerdo (Vitrine, Equipe, Ajustes, Cardápio, Salão, Balcão...), que ganham layout próprio, sem a barra superior nem o painel direito.
 * Quem escolhe a variante é o AdminApp, pela rota. O menu recolhido e o painel direito aberto ficam lembrados neste aparelho.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { TenantInfo } from '../../types'
import { DemoBanner } from '../DemoBanner'
import type { NavGroup } from '../Sidebar'
import { LeftSidebar } from './LeftSidebar'
import { RightRail, type Drawer } from './RightRail'
import { TopBar } from './TopBar'

export type ShellVariant = 'full' | 'lite'

/** Um sim/não lembrado neste aparelho. `initial` decide só na primeira vez (pela largura da tela). */
function usePref(key: string, initial: () => boolean): [boolean, (v: boolean | ((p: boolean) => boolean)) => void] {
  const [v, setV] = useState<boolean>(() => {
    try { const s = localStorage.getItem(key); if (s === '1' || s === '0') return s === '1' } catch { /* sem armazenamento: vale a largura */ }
    return initial()
  })
  const set = useCallback((next: boolean | ((p: boolean) => boolean)) => {
    setV((prev) => {
      const n = typeof next === 'function' ? next(prev) : next
      try { localStorage.setItem(key, n ? '1' : '0') } catch { /* só não fica lembrado */ }
      return n
    })
  }, [key])
  return [v, set]
}

export function AppShell({ variant, tenant, groups, children }: { variant: ShellVariant; tenant: TenantInfo; groups: NavGroup[]; children: ReactNode }) {
  const [collapsed, setCollapsed] = usePref('tappup:adm-menu', () => window.innerWidth < 1100)
  const [railOpen, setRailOpen] = usePref('tappup:adm-direita', () => window.innerWidth >= 1280)
  const [drawer, setDrawer] = useState<Drawer>(null)
  const full = variant === 'full'
  useEffect(() => { if (!full || !railOpen) setDrawer(null) }, [full, railOpen])

  return (
    <div className="panel-legible min-h-dvh md:flex print:block">
      <LeftSidebar tenant={tenant} groups={groups} collapsed={collapsed} showTheme={!full} />
      <div className="min-w-0 flex-1">
        <DemoBanner tenant={tenant} />
        {full && <TopBar tenant={tenant} collapsed={collapsed} onToggleMenu={() => setCollapsed((c) => !c)} railOpen={railOpen} onToggleRail={() => setRailOpen((o) => !o)} />}
        {children}
      </div>
      {full && railOpen && <RightRail tenant={tenant} drawer={drawer} setDrawer={setDrawer} />}
    </div>
  )
}
