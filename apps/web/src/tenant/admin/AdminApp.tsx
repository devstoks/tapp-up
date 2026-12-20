import { Banknote, Boxes, ChartColumn, ChefHat, ConciergeBell, GalleryHorizontal, HeartHandshake, History as HistoryIcon, LayoutDashboard, LayoutGrid, QrCode, ReceiptText, Settings, Star, Store, UsersRound, UtensilsCrossed } from 'lucide-react'
import '@fontsource-variable/inter'
import { Suspense, lazy, useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import ChangePassword from '../../panel/ChangePassword'
import { api } from '../../lib/api'
import { Card, Spinner, ToastProvider } from '../../panel/ui'
import type { Area, TenantInfo } from '../types'
import { Activate, Login } from './Access'
import { AuthShell } from './AuthShell'
import { CompanyBrandProvider } from './brandTheme'
import { FirstRunProvider } from './setup/FirstRun'
import { CompanyAuthProvider, useCompanyAuth } from './auth'
import { AccessLock } from './AccessLock'
import { MobileBar, MorePage, type NavGroup, type NavItem } from './Sidebar'
import { AppShell, type ShellVariant } from './shell/AppShell'
import { AdminThemeProvider } from './shell/theme'
import Counter from './staff/Counter'
import Deliveries from './staff/Deliveries'
import Kitchen from './staff/Kitchen'
import { DemoBanner } from './DemoBanner'
import { DeliveryAlert } from './staff/DeliveryAlert'
import { PrintProvider } from './staff/print'
import { FlowProvider, useFlow } from './staff/flow'
import { LiveProvider, useLive, useLiveLoad } from './staff/live'
import Salon from './staff/Salon'
import Tabs from './staff/Tabs'
import Today from './staff/Today'
import { SoundButton } from './staff/parts'
import type { StaffOrder, StockList, WaiterCall } from './staff/types'

// Áreas de gestão carregam só quando abertas (v30): o tablet da cozinha, do balcão e do garçom não baixa cardápio, relatórios,
// estoque, equipe e ajustes que nunca vai abrir. As telas do dia a dia (cozinha, balcão, salão, comandas, hoje) continuam no pacote principal.
const Account = lazy(() => import('./Account'))
const MenuAdmin = lazy(() => import('./MenuAdmin'))
const PrintTables = lazy(() => import('./PrintTables'))
const Tables = lazy(() => import('./Tables'))
const Team = lazy(() => import('./Team'))
const Vitrine = lazy(() => import('./Vitrine'))
const Terminals = lazy(() => import('./staff/Terminals'))
const Cash = lazy(() => import('./staff/Cash'))
const Loyalty = lazy(() => import('./staff/Loyalty'))
const Reports = lazy(() => import('./staff/Reports'))
const Reviews = lazy(() => import('./staff/Reviews'))
const SettingsPage = lazy(() => import('./staff/Settings'))
const Stock = lazy(() => import('./staff/Stock'))

/**
 * Os números nos ícones do menu (e no título da aba). Cada cargo só pergunta ao servidor o que pode ver:
 * a Cozinha não tem chamados nem estoque, o Garçom não tem estoque.
 */
function useBadges(tenant: TenantInfo) {
  const { can } = useCompanyAuth()
  const bell = tenant.features.includes('waiter_bell') && (can('salao') || can('balcao'))
  const orders = useLiveLoad(() => api<{ orders: StaffOrder[] }>('/tenant/admin/orders'), [], (e) => e.type.startsWith('order.') || e.type === 'tab.canceled')
  const calls = useLiveLoad(() => (bell ? api<{ calls: WaiterCall[] }>('/tenant/admin/calls') : Promise.resolve({ calls: [] as WaiterCall[] })), [bell], (e) => e.type.startsWith('call.'))
  const hasStock = tenant.features.includes('stock') && can('estoque')
  const stock = useLiveLoad(() => (hasStock ? api<StockList>('/tenant/admin/stock/items') : Promise.resolve(null)), [hasStock], (e) => e.type === 'stock.updated')
  const list = orders.data?.orders ?? []
  // Pedido parado no balcão (ainda não enviado) não conta para a cozinha: só aparece no "Balcão".
  const fresh = list.filter((o) => o.status === 'RECEIVED' && o.sentToKitchenAt !== null).length
  const atCounter = list.filter((o) => o.status === 'RECEIVED' && o.sentToKitchenAt === null).length
  const toDeliver = list.filter((o) => o.status === 'READY').length
  const ready = list.filter((o) => o.status === 'READY')
  return { ready, ordersLoaded: orders.data !== null && orders.data !== undefined, kitchen: fresh, counter: atCounter, deliver: toDeliver, calls: calls.data?.calls.length ?? 0, stock: stock.data ? stock.data.summary.attention + stock.data.summary.soon : 0 }
}

/**
 * Quais telas levam o painel direito da imagem 1 (além do menu esquerdo e da barra superior, que todas levam). As outras (Vitrine, Equipe,
 * Ajustes, Cardápio, Salão, Balcão, Cozinha...) ficam sem o painel direito e desenham a própria tela.
 */
const FULL_SHELL = new Set(['hoje', 'clientes', 'mesas', 'relatorios', 'avaliacoes', 'caixa', 'comandas', 'conta'])
function useShellVariant(): ShellVariant {
  const { pathname } = useLocation()
  const area = pathname.replace(/^\/admin\/?/, '').split('/')[0] ?? ''
  const sub = pathname.replace(/^\/admin\/?/, '').split('/')[1]
  // A impressão das placas não leva barra nenhuma; as demais telas levam a barra superior, e as "completas" também o painel direito.
  if (area === 'mesas' && sub === 'imprimir') return 'bare'
  return FULL_SHELL.has(area) ? 'full' : 'lite'
}

function ShellInner({ tenant }: { tenant: TenantInfo }) {
  const { position, can, refresh } = useCompanyAuth()
  const variant = useShellVariant()
  const { viaCounter, ready: flowReady } = useFlow()
  const badges = useBadges(tenant)
  const { settings: houseSettings, subscribe } = useLive()
  const hasSalon = tenant.features.includes('staff_panel')
  const hasReviews = tenant.features.includes('reviews')
  const hasStock = tenant.features.includes('stock')
  const hasLoyalty = tenant.features.includes('loyalty')
  // Cozinha "pura" (só a área Cozinha): tela cheia, sem menu. Se o dono der mais áreas para ela, ganha o menu como todo mundo.
  const isKitchen = position === 'KITCHEN' && !['salao', 'balcao', 'cardapio', 'vitrine', 'estoque', 'relatorios', 'ajustes', 'equipe', 'pagamento', 'anotar'].some((a) => can(a as Area))
  const isWaiter = position === 'WAITER'
  // Cargo Balcão: a tela "Balcão" já traz o que está em preparo e o que saiu da cozinha, então ele não tem uma "Cozinha" separada.
  const isCounter = position === 'COUNTER'

  // O dono mudou os acessos em "Equipe e acessos": o menu desta pessoa muda na hora.
  useEffect(() => subscribe((e) => { if (e.type === 'settings.updated') void refresh() }), [subscribe, refresh])

  // Aviso de pedido pronto para levar: o garçom sempre recebe; dono e balcão quando a casa deixou (Ajustes, "Balcão recebe os avisos do salão").
  const showDeliveryAlert = !isKitchen && (isWaiter || houseSettings?.counterGetsAlerts !== false)

  // Título da aba mostra o que espera a pessoa: pedidos novos (cozinha), pedidos no balcão ou pedidos prontos para levar.
  // Cargo Balcão: só conta o que está esperando conferência no balcão. Sem "Passa pelo balcão" não há nada a conferir, e a fila da cozinha não é dele.
  const counterCount = viaCounter ? badges.counter : 0
  const titleCount = isKitchen ? badges.kitchen : isWaiter ? badges.deliver + badges.calls : isCounter ? counterCount : viaCounter ? badges.counter : badges.kitchen
  useEffect(() => {
    document.title = `${titleCount > 0 ? `(${titleCount}) ` : ''}${tenant.name} · ${isKitchen ? 'Cozinha' : 'Painel'}`
  }, [titleCount, tenant.name, isKitchen])

  // O que cada pessoa abre vem de "Equipe e acessos" (áreas). A trava de verdade é no servidor; aqui o menu e as rotas só seguem.
  const show = {
    today: can('relatorios'),
    counter: can('balcao') && (isCounter || viaCounter),
    salon: hasSalon && (can('salao') || can('balcao')),
    kitchen: can('cozinha') && !isCounter && !isWaiter,
    deliver: isWaiter,
    tabs: (can('salao') || can('balcao') || can('pagamento')) && !(isWaiter && hasSalon),
    cash: can('balcao'),
    menu: can('cardapio'),
    vitrine: can('vitrine'),
    tables: can('balcao') || can('ajustes'),
    stock: hasStock && can('estoque'),
    loyalty: hasLoyalty && (can('relatorios') || can('balcao')),
    reports: can('relatorios'),
    reviews: hasReviews && can('relatorios'),
    team: can('equipe'),
    settings: can('ajustes'),
  }

  const today: NavItem = { to: '/admin/hoje', label: 'Visão geral', short: 'Hoje', icon: LayoutDashboard, tone: 'day' }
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
  const team: NavItem = { to: '/admin/equipe', label: 'Equipe e acessos', short: 'Equipe', icon: UsersRound, tone: 'mgmt' }
  const settings: NavItem = { to: '/admin/ajustes', label: 'Ajustes', icon: Settings, tone: 'mgmt' }

  const pick = (pairs: [boolean, NavItem][]) => pairs.filter(([on]) => on).map(([, i]) => i)
  // Mesma lista para o menu lateral (tablet e computador), a barra de baixo e a página "Mais" (celular: quatro atalhos + "Mais").
  const groups: NavGroup[] = [
    { title: isWaiter ? 'No salão' : 'No dia a dia', items: pick([[show.today, today], [show.counter, counter], [show.salon, salon], [show.kitchen, kitchen], [show.deliver, deliver], [show.tabs, tabs], [show.cash, cash]]) },
    { title: 'Minha casa', items: pick([[show.menu, menu], [show.vitrine, vitrine], [show.tables, tables], [show.stock, stock], [show.loyalty, loyalty]]) },
    { title: 'Gestão', items: pick([[show.reports, reports], [show.reviews, reviews], [show.team, team], [show.settings, settings]]) },
  ].filter((g) => g.items.length > 0)
  const mobilePrimary = pick([[show.today, today], [show.counter, counter], [show.salon, salon], [show.kitchen, kitchen], [show.deliver, deliver], [show.tabs && !show.salon, tabs], [show.menu, menu]]).slice(0, 4)
  const more = groups.flatMap((g) => g.items).filter((i) => !mobilePrimary.includes(i))

  // Onde cada um cai ao entrar (e para onde voltam os endereços que a pessoa não alcança): a primeira tela do menu dela.
  const landing = groups[0]?.items[0]?.to ?? '/admin/conta'

  // Enquanto o jeito da casa trabalhar (pedido direto ou pelo balcão) não chega, ninguém é mandado para a tela errada.
  const go = flowReady ? <Navigate to={landing} replace /> : null
  // Cozinha: tela cheia, sem menu. A pessoa está ali só para ver os pedidos chegando.
  if (isKitchen) {
    return (
      <div className="panel-legible min-h-dvh">
        <DemoBanner tenant={tenant} />
        <main className="mx-auto max-w-[1600px] px-4 pb-10 pt-4 md:px-8 md:pt-6">
          <Suspense fallback={<div className="grid min-h-[40vh] place-items-center"><Spinner /></div>}>
            <Routes>
              <Route path="cozinha" element={<Kitchen kiosk={tenant} />} />
              <Route path="conta" element={<Account />} />
              <Route path="*" element={<Navigate to="/admin/cozinha" replace />} />
            </Routes>
          </Suspense>
        </main>
      </div>
    )
  }

  return (
    <>
      <AppShell variant={variant} tenant={tenant} groups={groups}>
        <main className="mx-auto max-w-7xl px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-8 print:max-w-none print:p-0">
          {isWaiter && <div className="mb-4 flex items-center justify-end gap-3"><SoundButton /></div>}
          {showDeliveryAlert && <DeliveryAlert ready={badges.ready} loaded={badges.ordersLoaded} hasListPage={isWaiter} />}
          <Suspense fallback={<div className="grid min-h-[40vh] place-items-center"><Spinner /></div>}>
            <Routes>
              <Route path="hoje" element={show.today ? <Today tenant={tenant} /> : go} />
              <Route path="cozinha" element={can('cozinha') && !isCounter && !isWaiter ? <Kitchen /> : go} />
              <Route path="balcao" element={can('balcao') ? <Counter /> : go} />
              <Route path="levar" element={isWaiter ? <Deliveries /> : go} />
              <Route path="comandas" element={show.tabs ? <Tabs tenant={tenant} /> : go} />
              <Route path="salao" element={hasSalon ? (show.salon ? <Salon /> : go) : <Navigate to="/admin/comandas" replace />} />
              <Route path="cardapio" element={show.menu ? <MenuAdmin tenant={tenant} /> : go} />
              <Route path="vitrine" element={show.vitrine ? <Vitrine tenant={tenant} /> : go} />
              <Route path="mesas" element={show.tables ? <Tables tenant={tenant} /> : go} />
              <Route path="mesas/imprimir" element={show.tables ? <PrintTables tenant={tenant} /> : go} />
              <Route path="caixa" element={show.cash ? <Cash /> : go} />
              <Route path="estoque" element={show.stock ? <Stock /> : go} />
              <Route path="clientes" element={show.loyalty ? <Loyalty /> : go} />
              <Route path="relatorios" element={show.reports ? <Reports /> : go} />
              <Route path="avaliacoes" element={show.reviews ? <Reviews /> : go} />
              <Route path="ajustes" element={show.settings ? <AccessLock area="ajustes"><SettingsPage /></AccessLock> : go} />
              <Route path="ajustes/maquininhas" element={show.settings ? <AccessLock area="ajustes"><Terminals /></AccessLock> : go} />
              <Route path="equipe" element={show.team ? <AccessLock area="equipe"><Team /></AccessLock> : go} />
              <Route path="conta" element={<Account />} />
              <Route path="mais" element={<MorePage groups={groups} hidden={mobilePrimary} />} />
              <Route path="*" element={go} />
            </Routes>
          </Suspense>
        </main>
      </AppShell>

      <MobileBar primary={mobilePrimary} more={more} />
    </>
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

export default function AdminApp({ tenant }: { tenant: TenantInfo }) {
  return (
    <AdminThemeProvider>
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
    </AdminThemeProvider>
  )
}
