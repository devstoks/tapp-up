import { Banknote, Boxes, ChartColumn, ChefHat, ConciergeBell, GalleryHorizontal, HeartHandshake, History as HistoryIcon, LayoutDashboard, LayoutGrid, QrCode, ReceiptText, Settings, Star, Store, UsersRound, UtensilsCrossed } from 'lucide-react'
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
import Vitrine from './Vitrine'
import { CompanyBrandProvider } from './brandTheme'
import { FirstRunProvider } from './setup/FirstRun'
import { CompanyAuthProvider, useCompanyAuth } from './auth'
import { MobileBar, MorePage, Sidebar, type NavGroup, type NavItem } from './Sidebar'
import Cash from './staff/Cash'
import Counter from './staff/Counter'
import Deliveries from './staff/Deliveries'
import Kitchen from './staff/Kitchen'
import { DemoBanner } from './DemoBanner'
import { DeliveryAlert } from './staff/DeliveryAlert'
import { PrintProvider } from './staff/print'
import { FlowProvider, useFlow } from './staff/flow'
import { LiveProvider, useLive, useLiveLoad } from './staff/live'
import Loyalty from './staff/Loyalty'
import Reports from './staff/Reports'
import Reviews from './staff/Reviews'
import Salon from './staff/Salon'
import SettingsPage from './staff/Settings'
import Stock from './staff/Stock'
import Tabs from './staff/Tabs'
import Today from './staff/Today'
import { SoundButton } from './staff/parts'
import type { StaffOrder, StockList, WaiterCall } from './staff/types'

/**
 * Os números nos ícones do menu (e no título da aba). Cada cargo só pergunta ao servidor o que pode ver:
 * a Cozinha não tem chamados nem estoque, o Garçom não tem estoque.
 */
function useBadges(tenant: TenantInfo) {
  const { isOwner, position } = useCompanyAuth()
  const bell = tenant.features.includes('waiter_bell') && position !== 'KITCHEN'
  const orders = useLiveLoad(() => api<{ orders: StaffOrder[] }>('/tenant/admin/orders'), [], (e) => e.type.startsWith('order.') || e.type === 'tab.canceled')
  const calls = useLiveLoad(() => (bell ? api<{ calls: WaiterCall[] }>('/tenant/admin/calls') : Promise.resolve({ calls: [] as WaiterCall[] })), [bell], (e) => e.type.startsWith('call.'))
  const hasStock = tenant.features.includes('stock') && (isOwner || position === 'COUNTER')
  const stock = useLiveLoad(() => (hasStock ? api<StockList>('/tenant/admin/stock/items') : Promise.resolve(null)), [hasStock], (e) => e.type === 'stock.updated')
  const list = orders.data?.orders ?? []
  // Pedido parado no balcão (ainda não enviado) não conta para a cozinha: só aparece no "Balcão".
  const fresh = list.filter((o) => o.status === 'RECEIVED' && o.sentToKitchenAt !== null).length
  const atCounter = list.filter((o) => o.status === 'RECEIVED' && o.sentToKitchenAt === null).length
  const toDeliver = list.filter((o) => o.status === 'READY').length
  const ready = list.filter((o) => o.status === 'READY')
  return { ready, ordersLoaded: orders.data !== null && orders.data !== undefined, kitchen: fresh, counter: atCounter, deliver: toDeliver, calls: calls.data?.calls.length ?? 0, stock: stock.data ? stock.data.summary.attention + stock.data.summary.soon : 0 }
}

function ShellInner({ tenant }: { tenant: TenantInfo }) {
  const { isOwner, position } = useCompanyAuth()
  const { viaCounter, ready: flowReady } = useFlow()
  const badges = useBadges(tenant)
  const { settings: houseSettings } = useLive()
  const hasSalon = tenant.features.includes('staff_panel')
  const hasReviews = tenant.features.includes('reviews')
  const hasStock = tenant.features.includes('stock')
  const hasLoyalty = tenant.features.includes('loyalty')
  const isKitchen = position === 'KITCHEN'
  const isWaiter = position === 'WAITER'
  // Cargo Balcão: a tela "Balcão" já traz o que está em preparo e o que saiu da cozinha, então ele não tem uma "Cozinha" separada.
  const isCounter = position === 'COUNTER'

  // Aviso de pedido pronto para levar: o garçom sempre recebe; dono e balcão quando a casa deixou (Ajustes, "Balcão recebe os avisos do salão").
  const showDeliveryAlert = !isKitchen && (isWaiter || houseSettings?.counterGetsAlerts !== false)

  // Título da aba mostra o que espera a pessoa: pedidos novos (cozinha), pedidos no balcão ou pedidos prontos para levar.
  // Cargo Balcão: só conta o que está esperando conferência no balcão. Sem "Passa pelo balcão" não há nada a conferir, e a fila da cozinha não é dele.
  const counterCount = viaCounter ? badges.counter : 0
  const titleCount = isKitchen ? badges.kitchen : isWaiter ? badges.deliver + badges.calls : isCounter ? counterCount : viaCounter ? badges.counter : badges.kitchen
  useEffect(() => {
    document.title = `${titleCount > 0 ? `(${titleCount}) ` : ''}${tenant.name} · ${isKitchen ? 'Cozinha' : 'Painel'}`
  }, [titleCount, tenant.name, isKitchen])

  // Onde cada um cai ao entrar (e para onde voltam os endereços que o cargo não alcança).
  const landing = isOwner ? '/admin/hoje' : isKitchen ? '/admin/cozinha' : isWaiter ? (hasSalon ? '/admin/salao' : '/admin/comandas') : isCounter || viaCounter ? '/admin/balcao' : '/admin/cozinha'

  // Enquanto o jeito da casa trabalhar (pedido direto ou pelo balcão) não chega, ninguém é mandado para a tela errada.
  const go = flowReady ? <Navigate to={landing} replace /> : null

  const today: NavItem = { to: '/admin/hoje', label: 'Visão do dia', short: 'Hoje', icon: LayoutDashboard, tone: 'day' }
  const kitchen: NavItem = { to: '/admin/cozinha', label: 'Cozinha', icon: ChefHat, tone: 'day', badge: badges.kitchen, badgeTone: 'accent' }
  // Com o Salão, as mesas abertas ficam lá e "Comandas" vira o Histórico das que já fecharam.
  const tabs: NavItem = hasSalon
    ? { to: '/admin/comandas', label: 'Histórico', icon: HistoryIcon, tone: 'day' }
    : { to: '/admin/comandas', label: 'Comandas', icon: ReceiptText, tone: 'day', badge: badges.calls, badgeTone: 'warn' }
  const salon: NavItem = { to: '/admin/salao', label: 'Salão', icon: LayoutGrid, tone: 'day', badge: badges.calls, badgeTone: 'warn' }
  const counter: NavItem = { to: '/admin/balcao', label: 'Balcão', icon: Store, tone: 'day', badge: isCounter ? counterCount : badges.counter, badgeTone: 'accent' }
  const deliver: NavItem = { to: '/admin/levar', label: 'Para levar', icon: ConciergeBell, tone: 'day', badge: badges.deliver, badgeNote: 'prontos', badgeTone: 'accent' }
  const cash: NavItem = { to: '/admin/caixa', label: 'Caixa', icon: Banknote, tone: 'day' }
  const menu: NavItem = { to: '/admin/cardapio', label: 'Cardápio', icon: UtensilsCrossed, tone: 'house' }
  const vitrine: NavItem = { to: '/admin/vitrine', label: 'Vitrine', icon: GalleryHorizontal, tone: 'house' }
  const tables: NavItem = { to: '/admin/mesas', label: 'Mesas e QR', icon: QrCode, tone: 'house' }
  const stock: NavItem = { to: '/admin/estoque', label: 'Estoque', icon: Boxes, tone: 'house', badge: badges.stock, badgeNote: 'insumos para repor', badgeTone: 'bad' }
  const loyalty: NavItem = { to: '/admin/clientes', label: 'Clientes', icon: HeartHandshake, tone: 'house' }
  const reports: NavItem = { to: '/admin/relatorios', label: 'Relatórios', icon: ChartColumn, tone: 'mgmt' }
  const reviews: NavItem = { to: '/admin/avaliacoes', label: 'Avaliações', icon: Star, tone: 'mgmt' }
  const team: NavItem = { to: '/admin/equipe', label: 'Equipe e PINs', short: 'Equipe', icon: UsersRound, tone: 'mgmt' }
  const settings: NavItem = { to: '/admin/ajustes', label: 'Ajustes', icon: Settings, tone: 'mgmt' }

  // Mesma lista para o menu lateral (tablet e computador), a barra de baixo e a página "Mais" (celular: quatro atalhos + "Mais").
  // A "Conta" (trocar a senha) saiu da lista: fica no rodapé do menu, junto de quem está usando.
  const groups: NavGroup[] = isWaiter
    ? [{ title: 'No salão', items: [...(hasSalon ? [salon] : [tabs]), deliver] }]
    : [
      { title: 'No dia a dia', items: [...(isOwner ? [today] : []), ...(isCounter || viaCounter ? [counter] : []), ...(hasSalon ? [salon] : []), ...(isCounter ? [] : [kitchen]), tabs, cash] },
      { title: 'Minha casa', items: [menu, vitrine, tables, ...(hasStock ? [stock] : []), ...(hasLoyalty ? [loyalty] : [])] },
      ...(isOwner ? [{ title: 'Gestão', items: [reports, ...(hasReviews ? [reviews] : []), team, settings] }] : []),
    ]
  const mobilePrimary = isWaiter
    ? [...(hasSalon ? [salon] : [tabs]), deliver]
    : [...(isOwner ? [today] : []), ...(isCounter || viaCounter ? [counter] : []), ...(isCounter ? [] : [kitchen]), tabs, ...(hasSalon ? [salon] : []), menu, ...(hasSalon ? [] : [tables])].slice(0, 4)
  const more = groups.flatMap((g) => g.items).filter((i) => !mobilePrimary.includes(i))

  // Cozinha: tela cheia, sem menu. A pessoa está ali só para ver os pedidos chegando.
  if (isKitchen) {
    return (
      <div className="panel-legible min-h-dvh">
        <DemoBanner tenant={tenant} />
        <main className="mx-auto max-w-[1600px] px-4 pb-10 pt-4 md:px-8 md:pt-6">
          <Routes>
            <Route path="cozinha" element={<Kitchen kiosk={tenant} />} />
            <Route path="conta" element={<Account />} />
            <Route path="*" element={<Navigate to="/admin/cozinha" replace />} />
          </Routes>
        </main>
      </div>
    )
  }

  return (
    <div className="panel-legible min-h-dvh md:flex print:block">
      <Sidebar tenant={tenant} groups={groups} />

      <div className="min-w-0 flex-1">
        <DemoBanner tenant={tenant} />
        <main className="mx-auto max-w-7xl px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-8 print:max-w-none print:p-0">
          {isWaiter && <div className="mb-4 flex items-center justify-end gap-3"><SoundButton /></div>}
          {showDeliveryAlert && <DeliveryAlert ready={badges.ready} loaded={badges.ordersLoaded} hasListPage={isWaiter} />}
          <Routes>
            <Route path="hoje" element={isOwner ? <Today tenant={tenant} /> : go} />
            <Route path="cozinha" element={isWaiter || isCounter ? go : <Kitchen />} />
            <Route path="balcao" element={isWaiter ? go : <Counter />} />
            <Route path="levar" element={isWaiter ? <Deliveries /> : go} />
            <Route path="comandas" element={isWaiter && hasSalon ? go : <Tabs tenant={tenant} />} />
            <Route path="salao" element={hasSalon ? <Salon /> : <Navigate to="/admin/comandas" replace />} />
            <Route path="cardapio" element={isWaiter ? go : <MenuAdmin tenant={tenant} />} />
            <Route path="vitrine" element={isWaiter ? go : <Vitrine tenant={tenant} />} />
            <Route path="mesas" element={isWaiter ? go : <Tables tenant={tenant} />} />
            <Route path="mesas/imprimir" element={isWaiter ? go : <PrintTables tenant={tenant} />} />
            <Route path="caixa" element={isWaiter ? go : <Cash />} />
            <Route path="estoque" element={hasStock && !isWaiter ? <Stock /> : go} />
            <Route path="clientes" element={hasLoyalty && !isWaiter ? <Loyalty /> : go} />
            <Route path="relatorios" element={isOwner ? <Reports /> : go} />
            <Route path="avaliacoes" element={isOwner && hasReviews ? <Reviews /> : go} />
            <Route path="ajustes" element={isOwner ? <SettingsPage /> : go} />
            <Route path="equipe" element={isOwner ? <Team /> : go} />
            <Route path="conta" element={<Account />} />
            <Route path="mais" element={<MorePage groups={groups} hidden={mobilePrimary} />} />
            <Route path="*" element={go} />
          </Routes>
        </main>
      </div>

      <MobileBar primary={mobilePrimary} more={more} />
    </div>
  )
}

function Shell({ tenant }: { tenant: TenantInfo }) {
  // Um único ao-vivo para o painel inteiro (ver staff/live.tsx).
  return <LiveProvider><FlowProvider><PrintProvider company={tenant.name}><FirstRunProvider tenant={tenant}><ShellInner tenant={tenant} /></FirstRunProvider></PrintProvider></FlowProvider></LiveProvider>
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
