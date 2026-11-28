import { Banknote, Boxes, ChartColumn, ChefHat, ChevronRight, CircleUserRound, Ellipsis, HeartHandshake, LayoutGrid, QrCode, ReceiptText, Settings, Star, UsersRound, UtensilsCrossed, type LucideIcon } from 'lucide-react'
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
import type { StaffOrder, StockList, WaiterCall } from './staff/types'

type Tone = 'brand' | 'ok' | 'warn' | 'ink'
type NavItem = { to: string; label: string; icon: LucideIcon; tone: Tone; badge?: number; badgeNote?: string }

/** Cada grupo do menu tem uma cor: o ícone vive dentro de um quadradinho colorido, cheio quando a página está aberta. Dá para achar o item de relance. */
const TILE: Record<Tone, { idle: string; on: string }> = {
  brand: { idle: 'bg-brand-soft text-brand-dark', on: 'bg-brand text-white' },
  ok: { idle: 'bg-ok-soft text-ok', on: 'bg-ok text-white' },
  warn: { idle: 'bg-warn-soft text-warn', on: 'bg-warn text-white' },
  ink: { idle: 'bg-soft text-ink', on: 'bg-ink text-white' },
}
const Tile = ({ i, active, size = 'size-10' }: { i: NavItem; active: boolean; size?: string }) => (
  <span className={cx('relative grid shrink-0 place-items-center rounded-xl transition-colors', size, active ? TILE[i.tone].on : TILE[i.tone].idle)}><i.icon className="size-[22px]" strokeWidth={2.1} aria-hidden /></span>
)

const pillLabel = (n: number, note?: string) => (note ? `${n} ${note}` : `${n} novo${n > 1 ? 's' : ''}`)
const Pill = ({ n, note }: { n?: number; note?: string }) => (n ? <span className="ml-auto grid min-w-6 place-items-center rounded-full bg-bad px-2 text-xs font-bold leading-6 text-white" aria-label={pillLabel(n, note)}>{n}</span> : null)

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

  const kitchen: NavItem = { to: '/admin/cozinha', label: 'Cozinha', icon: ChefHat, tone: 'brand', badge: badges.kitchen }
  const tabs: NavItem = { to: '/admin/comandas', label: 'Comandas', icon: ReceiptText, tone: 'brand', badge: hasSalon ? 0 : badges.calls }
  const salon: NavItem = { to: '/admin/salao', label: 'Salão', icon: LayoutGrid, tone: 'brand', badge: badges.calls }
  const cash: NavItem = { to: '/admin/caixa', label: 'Caixa', icon: Banknote, tone: 'brand' }
  const menu: NavItem = { to: '/admin/cardapio', label: 'Cardápio', icon: UtensilsCrossed, tone: 'ok' }
  const tables: NavItem = { to: '/admin/mesas', label: 'Mesas', icon: QrCode, tone: 'ok' }
  const stock: NavItem = { to: '/admin/estoque', label: 'Estoque', icon: Boxes, tone: 'ok', badge: badges.stock, badgeNote: 'insumos para repor' }
  const loyalty: NavItem = { to: '/admin/clientes', label: 'Clientes', icon: HeartHandshake, tone: 'ok' }
  const reports: NavItem = { to: '/admin/relatorios', label: 'Relatórios', icon: ChartColumn, tone: 'warn' }
  const reviews: NavItem = { to: '/admin/avaliacoes', label: 'Avaliações', icon: Star, tone: 'warn' }
  const settings: NavItem = { to: '/admin/ajustes', label: 'Ajustes', icon: Settings, tone: 'warn' }
  const team: NavItem = { to: '/admin/equipe', label: 'Equipe', icon: UsersRound, tone: 'warn' }
  const account: NavItem = { to: '/admin/conta', label: 'Conta', icon: CircleUserRound, tone: 'ink' }

  // Barra lateral (tablet e computador): tudo, em grupos. Celular: quatro atalhos do dia a dia + "Mais".
  const groups: { title?: string; items: NavItem[] }[] = [
    { title: 'No dia a dia', items: [kitchen, tabs, ...(hasSalon ? [salon] : []), cash] },
    { title: 'Minha casa', items: [menu, tables, ...(hasStock ? [stock] : []), ...(hasLoyalty ? [loyalty] : [])] },
    ...(isOwner ? [{ title: 'Gestão', items: [reports, ...(hasReviews ? [reviews] : []), settings, team] }] : []),
    { items: [account] },
  ]
  const all: NavItem[] = groups.flatMap((g) => g.items)
  const mobilePrimary = [kitchen, tabs, ...(hasSalon ? [salon] : []), menu, ...(hasSalon ? [] : [tables])].slice(0, 4)
  const more = all.filter((i) => !mobilePrimary.includes(i))
  const { pathname } = useLocation()

  return (
    <div className="panel-legible min-h-dvh md:flex print:block">
      {/* Fixa na tela: o conteúdo da direita rola, a navegação fica. Se o menu for maior que a tela, ele mesmo rola por dentro. */}
      <aside className="hidden w-64 shrink-0 flex-col self-start overflow-y-auto border-r border-line bg-card px-3.5 py-5 md:sticky md:top-0 md:flex md:h-dvh print:hidden">
        <div className="mb-5 flex items-center gap-3 px-2">
          <div className="grid size-11 place-items-center rounded-2xl bg-brand font-display text-xl font-semibold text-white" aria-hidden>{tenant.name.slice(0, 1).toUpperCase()}</div>
          <div className="min-w-0 leading-tight"><p className="truncate font-display text-lg font-semibold">{tenant.name}</p><p className="text-sm text-muted">Painel do restaurante</p></div>
        </div>
        <nav aria-label="Menu" className="space-y-4">
          {groups.map((g, n) => (
            <div key={g.title ?? n} className={cx(!g.title && 'border-t border-line pt-3')}>
              {g.title && <p className="mb-1.5 px-2 text-sm font-semibold text-muted">{g.title}</p>}
              <ul className="space-y-1">
                {g.items.map((i) => (
                  <li key={i.to}>
                    <NavLink to={i.to} className={({ isActive }) => cx('flex min-h-12 items-center gap-3 rounded-2xl px-2 py-1 text-[15px] font-semibold transition', isActive ? 'bg-soft text-ink' : 'text-muted hover:bg-soft/70 hover:text-ink')}>
                      {({ isActive }) => <><Tile i={i} active={isActive} /> {i.label} <Pill n={i.badge} note={i.badgeNote} /></>}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <a href="/" className="mt-auto rounded-xl px-2 pt-5 text-sm font-semibold text-brand-dark hover:underline">Ver o cardápio dos clientes</a>
      </aside>

      <div className="min-w-0 flex-1">
        <main className="mx-auto max-w-7xl px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-8 print:max-w-none print:p-0">
          <Routes>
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
            <Route path="mais" element={<More items={more} />} />
            <Route path="*" element={<Navigate to="/admin/cozinha" replace />} />
          </Routes>
        </main>
      </div>

      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-card/95 backdrop-blur md:hidden print:hidden" aria-label="Menu">
        {mobilePrimary.map((i) => (
          <NavLink key={i.to} to={i.to} className={({ isActive }) => cx('relative flex min-w-0 flex-1 flex-col items-center gap-1 whitespace-nowrap py-2 text-xs font-semibold', isActive ? 'text-ink' : 'text-muted')}>
            {({ isActive }) => <>
              <Tile i={i} active={isActive} size="h-8 w-14 !rounded-full" /> {i.label}
              {i.badge ? <span className="absolute right-[18%] top-1 grid min-w-5 place-items-center rounded-full bg-bad px-1 text-[11px] font-bold leading-5 text-white" aria-label={pillLabel(i.badge, i.badgeNote)}>{i.badge}</span> : null}
            </>}
          </NavLink>
        ))}
        <NavLink to="/admin/mais" className={({ isActive }) => cx('relative flex min-w-0 flex-1 flex-col items-center gap-1 whitespace-nowrap py-2 text-xs font-semibold', isActive || more.some((m) => pathname.startsWith(m.to)) ? 'text-ink' : 'text-muted')}>
          {({ isActive }) => <>
            <span className={cx('grid h-8 w-14 place-items-center rounded-full transition-colors', isActive || more.some((m) => pathname.startsWith(m.to)) ? 'bg-ink text-white' : 'bg-soft text-ink')}><Ellipsis className="size-[22px]" strokeWidth={2.1} aria-hidden /></span> Mais
          </>}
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
            <NavLink to={i.to} className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-card px-3 py-2 text-base font-semibold">
              <Tile i={i} active={false} /> {i.label} <Pill n={i.badge} note={i.badgeNote} /><ChevronRight className={cx('size-5 text-muted', !i.badge && 'ml-auto')} aria-hidden />
            </NavLink>
          </li>
        ))}
        <li><a href="/" className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-card px-4 py-3.5 text-base font-semibold text-brand-dark">Ver o cardápio dos clientes <ChevronRight className="ml-auto size-4" aria-hidden /></a></li>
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
      <main className="panel-legible mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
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
