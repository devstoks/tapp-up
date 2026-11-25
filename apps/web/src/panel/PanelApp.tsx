import { Building2, CircleUser, History, LayoutDashboard, Server, Users } from 'lucide-react'
import { useEffect } from 'react'
import { BrowserRouter, NavLink, Navigate, Route, Routes } from 'react-router-dom'
import Account from './Account'
import Activity from './Activity'
import ChangePassword from './ChangePassword'
import CompanyDetail from './CompanyDetail'
import Companies from './Companies'
import Login from './Login'
import Overview from './Overview'
import Servers from './Servers'
import Team from './Team'
import { AuthProvider, useAuth } from './auth'
import { Card, Spinner, ToastProvider, cx } from './ui'

function Shell({ brand }: { brand: string }) {
  const { can, user } = useAuth()
  const items = [
    { to: '/', label: 'Visão geral', short: 'Início', icon: LayoutDashboard, show: can('companies.read'), end: true },
    { to: '/empresas', label: 'Empresas', icon: Building2, show: can('companies.read') },
    { to: '/servidores', label: 'Servidores', short: 'Servidor', icon: Server, show: can('companies.read') },
    { to: '/atividade', label: 'Atividade', short: 'Log', icon: History, show: can('audit.read') },
    { to: '/equipe', label: 'Equipe', icon: Users, show: can('team.manage') },
    { to: '/conta', label: 'Conta', icon: CircleUser, show: true },
  ].filter((i) => i.show)

  return (
    <div className="min-h-dvh md:flex">
      {/* Menu lateral (computador) */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-card p-4 md:flex">
        <div className="mb-6 flex items-center gap-3 px-2">
          <div className="grid size-9 place-items-center rounded-xl bg-brand font-display font-semibold text-white">{brand.slice(0, 1)}</div>
          <div className="leading-tight"><p className="font-display text-lg font-semibold">{brand}</p><p className="text-xs text-muted">Painel da UPVO</p></div>
        </div>
        <nav className="space-y-1">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition', isActive ? 'bg-brand-soft text-brand-dark' : 'text-muted hover:bg-soft')}>
              <i.icon className="size-5" aria-hidden /> {i.label}
            </NavLink>
          ))}
        </nav>
        <p className="mt-auto px-2 text-xs text-muted">@{user?.handle}</p>
      </aside>

      <div className="min-w-0 flex-1">
        <main className="mx-auto max-w-5xl px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-8">
          <Routes>
            <Route path="/" element={can('companies.read') ? <Overview /> : <Navigate to="/conta" replace />} />
            <Route path="/empresas" element={<Companies />} />
            <Route path="/empresas/:id" element={<CompanyDetail />} />
            <Route path="/servidores" element={<Servers />} />
            <Route path="/atividade" element={<Activity />} />
            <Route path="/equipe" element={<Team />} />
            <Route path="/conta" element={<Account />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>

      {/* Barra inferior (celular) */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-card/95 backdrop-blur md:hidden" aria-label="Menu">
        {items.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cx('flex min-w-0 flex-1 flex-col items-center gap-0.5 whitespace-nowrap py-2 text-[11px] font-medium', isActive ? 'text-brand' : 'text-muted')}>
            <i.icon className="size-5" aria-hidden /> {'short' in i ? i.short : i.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

function Gate({ brand }: { brand: string }) {
  const { user, loading, refresh } = useAuth()
  useEffect(() => { document.title = `${brand} · Painel da UPVO` }, [brand])
  if (loading) return <Spinner />
  if (!user) return <Login brand={brand} />
  if (user.mustChangePassword) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
        <h1 className="font-display text-2xl font-semibold">Crie a sua senha</h1>
        <p className="mb-5 mt-1 text-sm text-muted">Este é o seu primeiro acesso. A senha temporária só serve para entrar agora: defina uma só sua.</p>
        <Card><ChangePassword endpoint="/platform/auth/password" refresh={refresh} /></Card>
      </main>
    )
  }
  return <Shell brand={brand} />
}

export default function PanelApp({ brand }: { brand: string }) {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Gate brand={brand} />
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  )
}
