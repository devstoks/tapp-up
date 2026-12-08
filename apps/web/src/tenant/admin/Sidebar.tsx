/**
 * Navegação do painel do restaurante: menu lateral (tablet e computador), barra de baixo e página "Mais" (celular).
 * Tudo sai da MESMA lista de grupos (montada no AdminApp), então o menu nunca fica diferente entre os tamanhos de tela.
 */
import { ArrowLeftRight, ChevronRight, Ellipsis, ExternalLink } from 'lucide-react'
import { NavLink, useLocation } from 'react-router-dom'
import { PageHeader, cx } from '../../panel/ui'
import type { TenantInfo } from '../types'
import { BrandMark } from './brandTheme'
import { IconSquare, Initial, ROLE_LABEL, type IconTone } from './kit'
import { useCompanyAuth } from './auth'
import { useLive } from './staff/live'
import type { LucideIcon } from 'lucide-react'

/** `badgeTone`: a cor do número. Salão e Cozinha chamam atenção em âmbar/laranja; Estoque em vermelho (é falta de insumo). */
export type NavItem = { to: string; label: string; /** Nome curto para a barra de baixo do celular ('Hoje' em vez de 'Visão do dia'). */ short?: string; icon: LucideIcon; tone: IconTone; badge?: number; badgeNote?: string; badgeTone?: 'warn' | 'accent' | 'bad' }
export type NavGroup = { title?: string; items: NavItem[] }

const BADGE = { warn: 'bg-dot-warn text-ink', accent: 'bg-accent text-ink', bad: 'bg-bad text-white' } as const
const pillLabel = (n: number, note?: string) => (note ? `${n} ${note}` : `${n} novo${n > 1 ? 's' : ''}`)
const Pill = ({ i, className }: { i: NavItem; className?: string }) =>
  i.badge ? <span className={cx('grid min-w-6 place-items-center rounded-full px-2 text-xs font-bold leading-6', BADGE[i.badgeTone ?? 'bad'], className)} aria-label={pillLabel(i.badge, i.badgeNote)}>{i.badge}</span> : null

/**
 * Quem está usando o painel agora. O nome leva para "Minha conta" (trocar a senha); o botão ao lado é o "Trocar":
 * sai da sessão e volta para a entrada. Em tablet pareado a entrada é o "Quem está usando?" (PIN), sem pedir e-mail.
 */
export function UserCard({ className }: { className?: string }) {
  const { user, logout } = useCompanyAuth()
  if (!user) return null
  return (
    <div className={cx('flex items-center gap-1 rounded-2xl bg-card p-2 shadow-[var(--adm-shadow)]', className)}>
      <NavLink to="/admin/conta" className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl px-1 hover:bg-soft" aria-label={`${user.name}, ${ROLE_LABEL[user.role]}. Minha conta`}>
        <Initial name={user.name} className="size-10 text-base" />
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[15px] font-semibold">{user.name}</span>
          <span className="block whitespace-nowrap text-[13px] text-muted">{ROLE_LABEL[user.role]} · Trocar</span>
        </span>
      </NavLink>
      <button type="button" onClick={() => void logout()} aria-label="Trocar de pessoa" title="Trocar de pessoa" className="grid size-11 shrink-0 place-items-center rounded-xl text-muted hover:bg-soft hover:text-ink">
        <ArrowLeftRight className="size-[18px]" aria-hidden />
      </button>
    </div>
  )
}

/** "Aberto agora" só seria verdade se o sistema soubesse o horário da casa. O que ele sabe é se esta tela está recebendo ao vivo. */
function LiveLine() {
  const { connected } = useLive()
  return (
    <p className={cx('flex items-center gap-1.5 text-sm font-semibold', connected ? 'text-ok' : 'text-warn')} role="status">
      <span className={cx('size-2 rounded-full', connected ? 'bg-dot-ok' : 'bg-dot-warn')} aria-hidden />
      {connected ? 'Ao vivo' : 'Reconectando…'}
    </p>
  )
}

export function Sidebar({ tenant, groups }: { tenant: TenantInfo; groups: NavGroup[] }) {
  return (
    // Fixa na tela: o conteúdo da direita rola, a navegação fica. Cabeçalho e rodapé não rolam; se faltar altura, só a lista de itens rola.
    <aside className="hidden h-dvh w-60 shrink-0 flex-col self-start px-3 md:sticky md:top-0 md:flex print:hidden">
      <div className="flex shrink-0 items-center gap-3 px-2 pb-3 pt-4">
        <BrandMark name={tenant.name} className="size-11" />
        <div className="min-w-0 flex-1 leading-tight"><p className="truncate text-[17px] font-bold">{tenant.name}</p><LiveLine /></div>
        <a href="/" aria-label="Ver o cardápio dos clientes" title="Ver o cardápio dos clientes" className="grid size-11 shrink-0 place-items-center rounded-xl text-muted hover:bg-white/60 hover:text-ink"><ExternalLink className="size-[18px]" aria-hidden /></a>
      </div>
      <nav aria-label="Menu" className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-2">
        {groups.map((g, n) => (
          <div key={g.title ?? n}>
            {g.title && <p className="mb-0.5 px-2.5 text-[12px] font-bold uppercase tracking-wider text-muted">{g.title}</p>}
            <ul>
              {g.items.map((i) => (
                <li key={i.to}>
                  <NavLink to={i.to} className={({ isActive }) => cx('flex min-h-11 items-center gap-3 rounded-2xl px-2 py-0.5 text-[15px] font-semibold transition', isActive ? 'bg-card text-ink shadow-[var(--adm-shadow)]' : 'text-ink hover:bg-white/60')}>
                    {({ isActive }) => <><IconSquare icon={i.icon} tone={i.tone} active={isActive} className="size-9" /> <span className="min-w-0 flex-1 truncate">{i.label}</span> <Pill i={i} /></>}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="shrink-0 pb-4 pt-3"><UserCard /></div>
    </aside>
  )
}

/** Celular: os atalhos do dia a dia na barra de baixo + "Mais". */
export function MobileBar({ primary, more }: { primary: NavItem[]; more: NavItem[] }) {
  const { pathname } = useLocation()
  const moreActive = (isActive: boolean) => isActive || more.some((m) => pathname.startsWith(m.to))
  return (
    <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex bg-card/95 shadow-[0_-1px_0_rgba(0,0,0,0.06),0_-10px_30px_rgba(0,0,0,0.04)] backdrop-blur md:hidden print:hidden" aria-label="Menu">
      {primary.map((i) => (
        <NavLink key={i.to} to={i.to} className={({ isActive }) => cx('relative flex min-h-14 min-w-0 flex-1 flex-col items-center gap-1 whitespace-nowrap py-2 text-xs font-semibold', isActive ? 'text-ink' : 'text-muted')}>
          {({ isActive }) => <>
            <IconSquare icon={i.icon} tone={i.tone} active={isActive} className="h-8 w-14 !rounded-full" /> {i.short ?? i.label}
            {i.badge ? <span className={cx('absolute right-[16%] top-1 grid min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold leading-5', BADGE[i.badgeTone ?? 'bad'])} aria-label={pillLabel(i.badge, i.badgeNote)}>{i.badge}</span> : null}
          </>}
        </NavLink>
      ))}
      <NavLink to="/admin/mais" className={({ isActive }) => cx('relative flex min-h-14 min-w-0 flex-1 flex-col items-center gap-1 whitespace-nowrap py-2 text-xs font-semibold', moreActive(isActive) ? 'text-ink' : 'text-muted')}>
        {({ isActive }) => <>
          <span aria-hidden className={cx('grid h-8 w-14 place-items-center rounded-full transition-colors', moreActive(isActive) ? 'bg-ink text-white' : 'bg-soft text-ink')}><Ellipsis className="size-[22px]" strokeWidth={1.9} /></span> Mais
        </>}
      </NavLink>
    </nav>
  )
}

/** Celular: o que não coube na barra de baixo, nos mesmos grupos do menu lateral. */
export function MorePage({ groups, hidden }: { groups: NavGroup[]; hidden: NavItem[] }) {
  const shown = groups.map((g) => ({ ...g, items: g.items.filter((i) => !hidden.includes(i)) })).filter((g) => g.items.length > 0)
  return (
    <>
      <PageHeader title="Mais" />
      <div className="space-y-5">
        {shown.map((g, n) => (
          <section key={g.title ?? n} aria-label={g.title}>
            {g.title && <h2 className="mb-1.5 px-1 text-[12px] font-bold uppercase tracking-wider text-muted">{g.title}</h2>}
            <ul className="space-y-2">
              {g.items.map((i) => (
                <li key={i.to}>
                  <NavLink to={i.to} className="flex min-h-14 items-center gap-3 rounded-2xl bg-card px-3 py-2 text-base font-semibold shadow-[var(--adm-shadow)]">
                    <IconSquare icon={i.icon} tone={i.tone} /> <span className="flex-1">{i.label}</span> <Pill i={i} /><ChevronRight className="size-5 text-muted" aria-hidden />
                  </NavLink>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <ul className="space-y-2">
          <li><NavLink to="/admin/conta" className="flex min-h-14 items-center rounded-2xl bg-card px-4 text-base font-semibold shadow-[var(--adm-shadow)]">Minha conta <ChevronRight className="ml-auto size-5 text-muted" aria-hidden /></NavLink></li>
          <li><a href="/" className="flex min-h-14 items-center rounded-2xl bg-card px-4 text-base font-semibold shadow-[var(--adm-shadow)]">Ver o cardápio dos clientes <ChevronRight className="ml-auto size-5 text-muted" aria-hidden /></a></li>
        </ul>
        <UserCard />
      </div>
    </>
  )
}
