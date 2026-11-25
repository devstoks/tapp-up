import { CircleUser, QrCode, UtensilsCrossed, Users } from 'lucide-react'
import { useEffect } from 'react'
import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import ChangePassword from '../../panel/ChangePassword'
import { Card, Spinner, ToastProvider, cx } from '../../panel/ui'
import type { TenantInfo } from '../types'
import { Activate, Login } from './Access'
import Account from './Account'
import MenuAdmin from './MenuAdmin'
import PrintTables from './PrintTables'
import Tables from './Tables'
import Team from './Team'
import { CompanyAuthProvider, useCompanyAuth } from './auth'

function Shell({ tenant }: { tenant: TenantInfo }) {
  const { isOwner } = useCompanyAuth()
  const items = [
    { to: '/admin/cardapio', label: 'Cardápio', icon: UtensilsCrossed, show: true },
    { to: '/admin/mesas', label: 'Mesas', icon: QrCode, show: true },
    { to: '/admin/equipe', label: 'Equipe', icon: Users, show: isOwner },
    { to: '/admin/conta', label: 'Conta', icon: CircleUser, show: true },
  ].filter((i) => i.show)

  return (
    <div className="min-h-dvh md:flex print:block">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-card p-4 md:flex print:hidden">
        <div className="mb-6 flex items-center gap-3 px-2">
          <div className="grid size-9 place-items-center rounded-xl bg-brand font-display font-semibold text-white" aria-hidden>{tenant.name.slice(0, 1).toUpperCase()}</div>
          <div className="min-w-0 leading-tight"><p className="truncate font-display text-lg font-semibold">{tenant.name}</p><p className="text-xs text-muted">Painel do restaurante</p></div>
        </div>
        <nav className="space-y-1">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} className={({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition', isActive ? 'bg-brand-soft text-brand-dark' : 'text-muted hover:bg-soft')}>
              <i.icon className="size-5" aria-hidden /> {i.label}
            </NavLink>
          ))}
        </nav>
        <a href="/" className="mt-auto px-2 text-sm font-medium text-brand hover:underline">Ver o cardápio dos clientes</a>
      </aside>

      <div className="min-w-0 flex-1">
        <main className="mx-auto max-w-5xl px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-8 print:max-w-none print:p-0">
          <Routes>
            <Route path="cardapio" element={<MenuAdmin />} />
            <Route path="mesas" element={<Tables tenant={tenant} />} />
            <Route path="mesas/imprimir" element={<PrintTables tenant={tenant} />} />
            <Route path="equipe" element={isOwner ? <Team /> : <Navigate to="/admin/cardapio" replace />} />
            <Route path="conta" element={<Account />} />
            <Route path="*" element={<Navigate to="/admin/cardapio" replace />} />
          </Routes>
        </main>
      </div>

      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-card/95 backdrop-blur md:hidden print:hidden" aria-label="Menu">
        {items.map((i) => (
          <NavLink key={i.to} to={i.to} className={({ isActive }) => cx('flex min-w-0 flex-1 flex-col items-center gap-0.5 whitespace-nowrap py-2 text-[11px] font-medium', isActive ? 'text-brand' : 'text-muted')}>
            <i.icon className="size-5" aria-hidden /> {i.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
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
