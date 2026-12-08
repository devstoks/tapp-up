import { Banknote, Boxes, ChartColumn, ChefHat, HeartHandshake, LayoutDashboard, LayoutGrid, QrCode, ReceiptText, Settings, Star, UsersRound, UtensilsCrossed } from 'lucide-react'
import { useEffect, useLayoutEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import ChangePassword from '../../panel/ChangePassword'
import { api } from '../../lib/api'
import { Card, Spinner, ToastProvider } from '../../panel/ui'
import type { TenantInfo } from '../types'
import { Activate, Login } from './Access'
import { AuthShell } from './AuthShell'
import Account from './Account'
import MenuAdmin from './MenuAdmin'
import PrintTables from './PrintTables'
import Tables from './Tables'
import Team from './Team'
import { CompanyBrandProvider } from './brandTheme'
import { FirstRunProvider } from './setup/FirstRun'
import { CompanyAuthProvider, useCompanyAuth } from './auth'
import { MobileBar, MorePage, Sidebar, type NavGroup, type NavItem } from './Sidebar'
import Cash from './staff/Cash'
import Kitchen from './staff/Kitchen'
import { LiveProvider, useLiveLoad } from './staff/live'
import Loyalty from './staff/Loyalty'
import Reports from './staff/Reports'
import Reviews from './staff/Reviews'
import Salon from './staff/Salon'
import SettingsPage from './staff/Settings'
import Stock from './staff/Stock'
import Tabs from './staff/Tabs'
import Today from './staff/Today'
import type { StaffOrder, StockList, WaiterCall } from './staff/types'

/** Quantos pedidos esperam a cozinha e quantas mesas chamam: os números nos ícones do menu (e no título da aba). */
function useBadges(tenant: TenantInfo) {
  const bell = tenant.features.includes('waiter_bell')
  const orders = useLiveLoad(() => api<{ orders: StaffOrder[] }>('/tenant/admin/orders'), [], (e) => e.type.startsWith('order.') || e.type === 'tab.canceled')
  const calls = useLiveLoad(() => (bell ? api<{ calls: WaiterCall[] }>('/tenant/admin/calls') : Promise.resolve({ calls: [] as WaiterCall[] })), [bell], (e) => e.type.startsWith('call.'))
  const hasStock = tenant.features.includes('stock')
  const stock = useLiveLoad(() => (hasStock ? api<StockList>('/tenant/admin/stock/items') : Promise.resolve(null)), [hasStock], (e) => e.type === 'stock.updated')
  const fresh = (orders.data?.orders ?? []).filter((o) => o.status === 'RECEIVED').length
  return { kitchen: fresh, calls: calls.data?.calls.length ?? 0, stock: stock.data ? stock.data.summary.attention + stock.data.summary.soon : 0 }
}

function ShellInner({ tenant }: { tenant: TenantInfo }) {
  const { isOwner } = useCompanyAuth()
  const badges = useBadges(tenant)
  const hasSalon = tenant.features.includes('staff_panel')
  const hasReviews = tenant.features.includes('reviews')
  const hasStock = tenant.features.includes('stock')
  const hasLoyalty = tenant.features.includes('loyalty')

  // Título da aba mostra pedidos novos: com o painel em segundo plano na cozinha, dá para ver sem abrir.
  useEffect(() => {
    document.title = `${badges.kitchen > 0 ? `(${badges.kitchen}) ` : ''}${tenant.name} · Painel`
  }, [badges.kitchen, tenant.name])

  const today: NavItem = { to: '/admin/hoje', label: 'Visão do dia', short: 'Hoje', icon: LayoutDashboard, tone: 'day' }
  const kitchen: NavItem = { to: '/admin/cozinha', label: 'Cozinha', icon: ChefHat, tone: 'day', badge: badges.kitchen, badgeTone: 'accent' }
  const tabs: NavItem = { to: '/admin/comandas', label: 'Comandas', icon: ReceiptText, tone: 'day', badge: hasSalon ? 0 : badges.calls, badgeTone: 'warn' }
  const salon: NavItem = { to: '/admin/salao', label: 'Salão', icon: LayoutGrid, tone: 'day', badge: badges.calls, badgeTone: 'warn' }
  const cash: NavItem = { to: '/admin/caixa', label: 'Caixa', icon: Banknote, tone: 'day' }
  const menu: NavItem = { to: '/admin/cardapio', label: 'Cardápio', icon: UtensilsCrossed, tone: 'house' }
  const tables: NavItem = { to: '/admin/mesas', label: 'Mesas e QR', icon: QrCode, tone: 'house' }
  const stock: NavItem = { to: '/admin/estoque', label: 'Estoque', icon: Boxes, tone: 'house', badge: badges.stock, badgeNote: 'insumos para repor', badgeTone: 'bad' }
  const loyalty: NavItem = { to: '/admin/clientes', label: 'Clientes', icon: HeartHandshake, tone: 'house' }
  const reports: NavItem = { to: '/admin/relatorios', label: 'Relatórios', icon: ChartColumn, tone: 'mgmt' }
  const reviews: NavItem = { to: '/admin/avaliacoes', label: 'Avaliações', icon: Star, tone: 'mgmt' }
  const team: NavItem = { to: '/admin/equipe', label: 'Equipe e PINs', short: 'Equipe', icon: UsersRound, tone: 'mgmt' }
  const settings: NavItem = { to: '/admin/ajustes', label: 'Ajustes', icon: Settings, tone: 'mgmt' }

  // Mesma lista para o menu lateral (tablet e computador), a barra de baixo e a página "Mais" (celular: quatro atalhos + "Mais").
  // A "Conta" (trocar a senha) saiu da lista: fica no rodapé do menu, junto de quem está usando.
  const groups: NavGroup[] = [
    { title: 'No dia a dia', items: [...(isOwner ? [today] : []), ...(hasSalon ? [salon] : []), kitchen, tabs, cash] },
    { title: 'Minha casa', items: [menu, tables, ...(hasStock ? [stock] : []), ...(hasLoyalty ? [loyalty] : [])] },
    ...(isOwner ? [{ title: 'Gestão', items: [reports, ...(hasReviews ? [reviews] : []), team, settings] }] : []),
  ]
  const mobilePrimary = [...(isOwner ? [today] : []), kitchen, tabs, ...(hasSalon ? [salon] : []), menu, ...(hasSalon ? [] : [tables])].slice(0, 4)
  const more = groups.flatMap((g) => g.items).filter((i) => !mobilePrimary.includes(i))

  return (
    <div className="panel-legible min-h-dvh md:flex print:block">
      <Sidebar tenant={tenant} groups={groups} />

      <div className="min-w-0 flex-1">
        <main className="mx-auto max-w-7xl px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-8 print:max-w-none print:p-0">
          <Routes>
            <Route path="hoje" element={isOwner ? <Today tenant={tenant} /> : <Navigate to="/admin/cozinha" replace />} />
            <Route path="cozinha" element={<Kitchen />} />
            <Route path="comandas" element={<Tabs tenant={tenant} />} />
            <Route path="salao" element={hasSalon ? <Salon /> : <Navigate to="/admin/comandas" replace />} />
            <Route path="cardapio" element={<MenuAdmin tenant={tenant} />} />
            <Route path="mesas" element={<Tables tenant={tenant} />} />
            <Route path="mesas/imprimir" element={<PrintTables tenant={tenant} />} />
            <Route path="caixa" element={<Cash />} />
            <Route path="estoque" element={hasStock ? <Stock /> : <Navigate to="/admin/cozinha" replace />} />
            <Route path="clientes" element={hasLoyalty ? <Loyalty /> : <Navigate to="/admin/cozinha" replace />} />
            <Route path="relatorios" element={isOwner ? <Reports /> : <Navigate to="/admin/cozinha" replace />} />
            <Route path="avaliacoes" element={isOwner && hasReviews ? <Reviews /> : <Navigate to="/admin/cozinha" replace />} />
            <Route path="ajustes" element={isOwner ? <SettingsPage /> : <Navigate to="/admin/cozinha" replace />} />
            <Route path="equipe" element={isOwner ? <Team /> : <Navigate to="/admin/cozinha" replace />} />
            <Route path="conta" element={<Account />} />
            <Route path="mais" element={<MorePage groups={groups} hidden={mobilePrimary} />} />
            <Route path="*" element={<Navigate to={isOwner ? '/admin/hoje' : '/admin/cozinha'} replace />} />
          </Routes>
        </main>
      </div>

      <MobileBar primary={mobilePrimary} more={more} />
    </div>
  )
}

function Shell({ tenant }: { tenant: TenantInfo }) {
  // Um único ao-vivo para o painel inteiro (ver staff/live.tsx).
  return <LiveProvider><FirstRunProvider tenant={tenant}><ShellInner tenant={tenant} /></FirstRunProvider></LiveProvider>
}

function Gate({ tenant }: { tenant: TenantInfo }) {
  const { user, loading, refresh } = useCompanyAuth()
  useEffect(() => { document.title = `${tenant.name} · Painel` }, [tenant.name])
  if (loading) return <Spinner />
  if (!user) return <Login tenant={tenant} />
  if (user.mustChangePassword) {
    return (
      <AuthShell tenant={tenant} title="Crie a sua senha" subtitle="Este é o seu primeiro acesso. A senha temporária só serve para entrar agora: defina uma só sua.">
        <Card><ChangePassword endpoint="/tenant/auth/password" refresh={refresh} /></Card>
      </AuthShell>
    )
  }
  return <Shell tenant={tenant} />
}

/**
 * Liga o visual "claro premium" só enquanto o /admin está aberto (ver `html.adm` no index.css). Fica no <html> para valer também
 * nas janelas e avisos, que o React desenha fora da página. Ao sair do /admin a classe sai junto: o cardápio do cliente e o
 * /panel nunca a veem.
 */
function useAdminTheme() {
  useLayoutEffect(() => {
    document.documentElement.classList.add('adm')
    return () => document.documentElement.classList.remove('adm')
  }, [])
}

export default function AdminApp({ tenant }: { tenant: TenantInfo }) {
  useAdminTheme()
  return (
    <ToastProvider>
      <CompanyBrandProvider tenant={tenant}>
        <CompanyAuthProvider>
          <Routes>
            <Route path="ativar" element={<Activate tenant={tenant} />} />
            <Route path="*" element={<Gate tenant={tenant} />} />
          </Routes>
        </CompanyAuthProvider>
      </CompanyBrandProvider>
    </ToastProvider>
  )
}
