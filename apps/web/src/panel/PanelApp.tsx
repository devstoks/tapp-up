import { Building2, CircleUser, FlaskConical, History, LayoutDashboard, Server, Users } from 'lucide-react'
import { useEffect } from 'react'
import { BrowserRouter, NavLink, Navigate, Route, Routes } from 'react-router-dom'
import Account from './Account'
import Activity from './Activity'
import ChangePassword from './ChangePassword'
import CompanyDetail from './CompanyDetail'
import CompanyIdentity from './CompanyIdentity'
import Companies from './Companies'
import Login from './Login'
import Overview from './Overview'
import Servers from './Servers'
import Team from './Team'
import LoadTests from './loadtest/LoadTests'
import LoadTestDetail from './loadtest/LoadTestDetail'
import { AuthProvider, useAuth } from './auth'
import { Card, Spinner, ToastProvider, cx } from './ui'

/** A classe `upvo` na tag <html> liga o tema do painel (ver index.css). Fica no <html> para valer também nas janelas, que saem para o <body>. */
function useUpvoTheme() {
  useEffect(() => {
    document.documentElement.classList.add('upvo')
    return () => document.documentElement.classList.remove('upvo')
  }, [])
}

function Shell({ brand }: { brand: string }) {
  const { can, user, meta } = useAuth()
  const items = [
    { to: '/', label: 'Visão geral', short: 'Início', icon: LayoutDashboard, show: can('companies.read'), end: true },
    { to: '/empresas', label: 'Empresas', icon: Building2, show: can('companies.read') },
    { to: '/servidores', label: 'Servidores', short: 'Servidor', icon: Server, show: can('companies.read') },
    { to: '/atividade', label: 'Atividade', short: 'Log', icon: History, show: can('audit.read') },
    { to: '/testes', label: 'Testes', icon: FlaskConical, show: can('tests.run') },
    { to: '/equipe', label: 'Equipe', icon: Users, show: can('team.manage') },
    { to: '/conta', label: 'Conta', icon: CircleUser, show: true },
  ].filter((i) => i.show)
  const roleLabel = user ? meta?.roles[user.role]?.label ?? '' : ''

  return (
    <div className="min-h-dvh md:flex md:gap-6 md:p-5">
      {/* Menu lateral (computador) */}
      <aside className="glass hidden w-[228px] shrink-0 flex-col gap-1.5 rounded-3xl px-3.5 py-5 md:sticky md:top-5 md:flex md:h-[calc(100dvh-2.5rem)]">
        <div className="mb-3 flex items-center gap-3 px-2.5">
          <div className="grid size-[42px] place-items-center rounded-[14px] text-white" style={{ background: 'linear-gradient(145deg, #7c5cf0, #4a31c7)' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 4v9a6 6 0 0 0 12 0V4" /></svg>
          </div>
          <div className="leading-tight"><p className="text-xl font-bold tracking-tight">{brand}</p><p className="text-[13px] text-muted">Painel da plataforma</p></div>
        </div>
        <nav className="flex flex-col gap-1.5" aria-label="Menu">
          {items.map((i) => (
            <NavLink
              key={i.to} to={i.to} end={i.end}
              className={({ isActive }) => cx('flex min-h-[42px] items-center gap-3 rounded-2xl px-3.5 text-[14px] font-semibold transition', isActive ? 'bg-white text-ink shadow-[0_1px_2px_rgba(23,21,31,.06),0_6px_16px_rgba(60,50,120,.08)]' : 'text-muted hover:bg-white/60')}
            >
              {({ isActive }) => (<><i.icon className={cx('size-5', isActive && 'text-brand')} aria-hidden /> {i.label}</>)}
            </NavLink>
          ))}
        </nav>
        <NavLink to="/conta" className="mt-auto flex items-center gap-3 rounded-[18px] bg-white/80 p-3 hover:bg-white">
          <div className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-base font-bold text-brand-dark" aria-hidden>{(user?.name ?? '?').charAt(0).toUpperCase()}</div>
          <div className="min-w-0 leading-tight"><p className="truncate text-[15px] font-semibold">{user?.name}</p><p className="truncate text-[13px] text-muted">{roleLabel || `@${user?.handle}`}</p></div>
        </NavLink>
      </aside>

      <div className="min-w-0 flex-1">
        <main className="mx-auto max-w-[1180px] px-4 pb-28 pt-5 md:px-6 md:pb-12 md:pt-5">
          <Routes>
            <Route path="/" element={can('companies.read') ? <Overview /> : <Navigate to="/conta" replace />} />
            <Route path="/empresas" element={<Companies />} />
            <Route path="/empresas/:id" element={<CompanyDetail />} />
            <Route path="/empresas/:id/identidade" element={<CompanyIdentity />} />
            <Route path="/servidores" element={<Servers />} />
            <Route path="/atividade" element={<Activity />} />
            <Route path="/testes" element={<LoadTests />} />
            <Route path="/testes/:id" element={<LoadTestDetail />} />
            <Route path="/equipe" element={<Team />} />
            <Route path="/conta" element={<Account />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>

      {/* Barra inferior (celular) */}
      <nav className="glass safe-bottom fixed inset-x-2 bottom-2 z-40 flex rounded-3xl md:hidden" aria-label="Menu">
        {items.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cx('flex min-h-[56px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-3xl text-[11px] font-semibold', isActive ? 'text-brand' : 'text-muted')}>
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
  useUpvoTheme()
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
