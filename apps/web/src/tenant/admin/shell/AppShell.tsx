/**
 * A moldura do painel. Duas variantes, como pede a diretriz de redesign:
 *   • "full": menu esquerdo + barra superior + painel direito (Visão do dia, Clube, Mesas e QR, Relatórios, Avaliações, Caixa, Histórico, Minha conta);
 *   • "lite": menu esquerdo + barra superior (Vitrine, Equipe, Ajustes, Cardápio, Salão, Balcão...), que ganham layout próprio, sem o painel direito (o sino da barra abre as notificações);
 *   • "bare": só o menu (impressão das placas).
 * Quem escolhe a variante é o AdminApp, pela rota. O menu recolhido e o painel direito aberto ficam lembrados neste aparelho.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { TenantInfo } from '../../types'
import { DemoBanner } from '../DemoBanner'
import type { NavGroup } from '../Sidebar'
import { LeftSidebar } from './LeftSidebar'
import { ListDrawer, RightRail, type Drawer } from './RightRail'
import { TopBar } from './TopBar'
import { useNotifications } from './useFeeds'

/** full = menu + barra superior + painel direito; lite = menu + barra superior; bare = só o menu (impressão das placas). */
export type ShellVariant = 'full' | 'lite' | 'bare'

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
  const bar = variant !== 'bare'
  // Os avisos moram aqui em cima: o painel direito e o sino da barra superior leem a mesma lista.
  const notifications = useNotifications(tenant)
  useEffect(() => { if (!bar) setDrawer(null) }, [bar])
  useEffect(() => { if (!full && drawer === 'registro') setDrawer(null) }, [full, drawer])

  return (
    <div className="panel-legible min-h-dvh md:flex print:block">
      <LeftSidebar tenant={tenant} groups={groups} collapsed={collapsed} showTheme={!bar} />
      <div className="min-w-0 flex-1">
        <DemoBanner tenant={tenant} />
        {bar && (
          <TopBar
            tenant={tenant} collapsed={collapsed} onToggleMenu={() => setCollapsed((c) => !c)} railOpen={railOpen} onToggleRail={full ? () => setRailOpen((o) => !o) : undefined}
            bell={notifications.allowed ? { urgent: notifications.urgent, open: drawer === 'notificacoes', onClick: () => setDrawer(drawer === 'notificacoes' ? null : 'notificacoes') } : undefined}
          />
        )}
        {children}
      </div>
      {full && railOpen && <RightRail tenant={tenant} notifications={notifications} drawer={drawer} setDrawer={setDrawer} />}
      {bar && drawer === 'notificacoes' && <ListDrawer kind="notificacoes" items={notifications.items} onClose={() => setDrawer(null)} besideRail={full && railOpen} />}
    </div>
  )
}
