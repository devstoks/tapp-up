import { ChefHat, ChevronRight, CircleUser, Ellipsis, LayoutGrid, QrCode, Receipt, Settings2, Star, UtensilsCrossed, Users, type LucideIcon } from 'lucide-react'
import { useEffect } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import ChangePassword from '../../panel/ChangePassword'
import { api } from '../../lib/api'
import { Card, PageHeader, Spinner, ToastProvider, cx } from '../../panel/ui'
import type { TenantInfo } from '../types'
import { Activate, Login } from './Access'
import Account from './Account'
import MenuAdmin from './MenuAdmin'
import PrintTables from './PrintTables'
import Tables from './Tables'
import Team from './Team'
import { CompanyAuthProvider, useCompanyAuth } from './auth'
import Kitchen from './staff/Kitchen'
import { LiveProvider, useLiveLoad } from './staff/live'
import Reviews from './staff/Reviews'
import Salon from './staff/Salon'
import SettingsPage from './staff/Settings'
import Tabs from './staff/Tabs'
import type { StaffOrder, WaiterCall } from './staff/types'

type NavItem = { to: string; label: string; icon: LucideIcon; badge?: number }

const Pill = ({ n }: { n?: number }) => (n ? <span className="ml-auto grid min-w-5 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-semibold leading-5 text-white" aria-label={`${n} novo${n > 1 ? 's' : ''}`}>{n}</span> : null)

/** Quantos pedidos esperam a cozinha e quantas mesas chamam: os números nos ícones do menu (e no título da aba). */
function useBadges(tenant: TenantInfo) {
  const bell = tenant.features.includes('waiter_bell')
  const orders = useLiveLoad(() => api<{ orders: StaffOrder[] }>('/tenant/admin/orders'), [], (e) => e.type.startsWith('order.') || e.type === 'tab.canceled')
  const calls = useLiveLoad(() => (bell ? api<{ calls: WaiterCall[] }>('/tenant/admin/calls') : Promise.resolve({ calls: [] as WaiterCall[] })), [bell], (e) => e.type.startsWith('call.'))
  const fresh = (orders.data?.orders ?? []).filter((o) => o.status === 'RECEIVED').length
  return { kitchen: fresh, calls: calls.data?.calls.length ?? 0 }
}

function ShellInner({ tenant }: { tenant: TenantInfo }) {
  const { isOwner } = useCompanyAuth()
  const badges = useBadges(tenant)
  const hasSalon = tenant.features.includes('staff_panel')
  const hasReviews = tenant.features.includes('reviews')

  // Título da aba mostra pedidos novos: com o painel em segundo plano na cozinha, dá para ver sem abrir.
  useEffect(() => {
    document.title = `${badges.kitchen > 0 ? `(${badges.kitchen}) ` : ''}${tenant.name} · Painel`
  }, [badges.kitchen, tenant.name])

  const kitchen: NavItem = { to: '/admin/cozinha', label: 'Cozinha', icon: ChefHat, badge: badges.kitchen }
  const tabs: NavItem = { to: '/admin/comandas', label: 'Comandas', icon: Receipt, badge: hasSalon ? 0 : badges.calls }
  const salon: NavItem = { to: '/admin/salao', label: 'Salão', icon: LayoutGrid, badge: badges.calls }
  const menu: NavItem = { to: '/admin/cardapio', label: 'Cardápio', icon: UtensilsCrossed }
  const tables: NavItem = { to: '/admin/mesas', label: 'Mesas', icon: QrCode }
  const reviews: NavItem = { to: '/admin/avaliacoes', label: 'Avaliações', icon: Star }
  const settings: NavItem = { to: '/admin/ajustes', label: 'Ajustes', icon: Settings2 }
  const team: NavItem = { to: '/admin/equipe', label: 'Equipe', icon: Users }
  const account: NavItem = { to: '/admin/conta', label: 'Conta', icon: CircleUser }

  // Barra lateral (tablet e computador): tudo. Celular: quatro atalhos do dia a dia + "Mais".
  const all: NavItem[] = [kitchen, tabs, ...(hasSalon ? [salon] : []), menu, tables, ...(isOwner && hasReviews ? [reviews] : []), ...(isOwner ? [settings, team] : []), account]
  const mobilePrimary = [kitchen, tabs, ...(hasSalon ? [salon] : []), menu, ...(hasSalon ? [] : [tables])].slice(0, 4)
  const more = all.filter((i) => !mobilePrimary.includes(i))
  const { pathname } = useLocation()

  return (
    <div className="min-h-dvh md:flex print:block">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-card p-4 md:flex print:hidden">
        <div className="mb-6 flex items-center gap-3 px-2">
          <div className="grid size-9 place-items-center rounded-xl bg-brand font-display font-semibold text-white" aria-hidden>{tenant.name.slice(0, 1).toUpperCase()}</div>
          <div className="min-w-0 leading-tight"><p className="truncate font-display text-lg font-semibold">{tenant.name}</p><p className="text-xs text-muted">Painel do restaurante</p></div>
        </div>
        <nav className="space-y-1" aria-label="Menu">
          {all.map((i) => (
            <NavLink key={i.to} to={i.to} className={({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition', isActive ? 'bg-brand-soft text-brand-dark' : 'text-muted hover:bg-soft')}>
              <i.icon className="size-5" aria-hidden /> {i.label} <Pill n={i.badge} />
            </NavLink>
          ))}
        </nav>
        <a href="/" className="mt-auto px-2 text-sm font-medium text-brand hover:underline">Ver o cardápio dos clientes</a>
      </aside>

      <div className="min-w-0 flex-1">
        <main className="mx-auto max-w-6xl px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-8 print:max-w-none print:p-0">
          <Routes>
            <Route path="cozinha" element={<Kitchen />} />
            <Route path="comandas" element={<Tabs tenant={tenant} />} />
            <Route path="salao" element={hasSalon ? <Salon /> : <Navigate to="/admin/comandas" replace />} />
            <Route path="cardapio" element={<MenuAdmin />} />
            <Route path="mesas" element={<Tables tenant={tenant} />} />
            <Route path="mesas/imprimir" element={<PrintTables tenant={tenant} />} />
            <Route path="avaliacoes" element={isOwner && hasReviews ? <Reviews /> : <Navigate to="/admin/cozinha" replace />} />
            <Route path="ajustes" element={isOwner ? <SettingsPage /> : <Navigate to="/admin/cozinha" replace />} />
            <Route path="equipe" element={isOwner ? <Team /> : <Navigate to="/admin/cozinha" replace />} />
            <Route path="conta" element={<Account />} />
            <Route path="mais" element={<More items={more} />} />
            <Route path="*" element={<Navigate to="/admin/cozinha" replace />} />
          </Routes>
        </main>
      </div>

      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-card/95 backdrop-blur md:hidden print:hidden" aria-label="Menu">
        {mobilePrimary.map((i) => (
          <NavLink key={i.to} to={i.to} className={({ isActive }) => cx('relative flex min-w-0 flex-1 flex-col items-center gap-0.5 whitespace-nowrap py-2 text-[11px] font-medium', isActive ? 'text-brand' : 'text-muted')}>
            <i.icon className="size-5" aria-hidden /> {i.label}
            {i.badge ? <span className="absolute right-1/4 top-1 grid min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-semibold leading-4 text-white" aria-label={`${i.badge} novo${i.badge > 1 ? 's' : ''}`}>{i.badge}</span> : null}
          </NavLink>
        ))}
        <NavLink to="/admin/mais" className={({ isActive }) => cx('relative flex min-w-0 flex-1 flex-col items-center gap-0.5 whitespace-nowrap py-2 text-[11px] font-medium', isActive || more.some((m) => pathname.startsWith(m.to)) ? 'text-brand' : 'text-muted')}>
          <Ellipsis className="size-5" aria-hidden /> Mais
        </NavLink>
      </nav>
    </div>
  )
}

/** Celular: o que não coube na barra de baixo. */
function More({ items }: { items: NavItem[] }) {
  return (
    <>
      <PageHeader title="Mais" />
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.to}>
            <NavLink to={i.to} className="flex items-center gap-3 rounded-2xl border border-line bg-card px-4 py-3.5 text-sm font-medium">
              <i.icon className="size-5 text-muted" aria-hidden /> {i.label} <ChevronRight className="ml-auto size-4 text-muted" aria-hidden />
            </NavLink>
          </li>
        ))}
        <li><a href="/" className="flex items-center gap-3 rounded-2xl border border-line bg-card px-4 py-3.5 text-sm font-medium text-brand">Ver o cardápio dos clientes <ChevronRight className="ml-auto size-4" aria-hidden /></a></li>
      </ul>
    </>
  )
}

function Shell({ tenant }: { tenant: TenantInfo }) {
  // Um único ao-vivo para o painel inteiro (ver staff/live.tsx).
  return <LiveProvider><ShellInner tenant={tenant} /></LiveProvider>
}

function Gate({ tenant }: { tenant: TenantInfo }) {
  const { user, loading, refresh } = useCompanyAuth()
  useEffect(() => { document.title = `${tenant.name} · Painel` }, [tenant.name])
  if (loading) return <Spinner />
  if (!user) return <Login tenant={tenant} />
  if (user.mustChangePassword) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
        <h1 className="font-display text-2xl font-semibold">Crie a sua senha</h1>
        <p className="mb-5 mt-1 text-sm text-muted">Este é o seu primeiro acesso. A senha temporária só serve para entrar agora: defina uma só sua.</p>
        <Card><ChangePassword endpoint="/tenant/auth/password" refresh={refresh} /></Card>
      </main>
    )
  }
  return <Shell tenant={tenant} />
}

export default function AdminApp({ tenant }: { tenant: TenantInfo }) {
  return (
    <ToastProvider>
      <CompanyAuthProvider>
        <Routes>
          <Route path="ativar" element={<Activate tenant={tenant} />} />
          <Route path="*" element={<Gate tenant={tenant} />} />
        </Routes>
      </CompanyAuthProvider>
    </ToastProvider>
  )
}
