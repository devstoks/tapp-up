/**
 * Menu lateral do painel (tablet e computador), no desenho da imagem 1: nome da casa no alto, grupos que abrem e fecham, item da página
 * aberta em destaque claro, e no rodapé a pessoa que está usando e a marca Tappup / Fable. Recolhe para uma faixa de ícones.
 * A lista de grupos é a MESMA da barra de baixo e da página "Mais" do celular (montada no AdminApp, já filtrada por cargo e por recurso).
 */
import { ChevronDown, ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import { cx } from '../../../panel/ui'
import type { TenantInfo } from '../../types'
import { BrandMark } from '../brandTheme'
import { LiveLine, Pill, UserCard, type NavGroup } from '../Sidebar'
import { ThemeButton } from './theme'

/** A marca no rodapé: "Tappup" com "Fable" embaixo; recolhido vira um T num quadradinho. */
function BrandFooter({ collapsed }: { collapsed: boolean }) {
  if (collapsed) {
    return <p aria-label="Tappup, da Fable" title="Tappup · Fable" className="mx-auto grid size-10 place-items-center rounded-xl border border-line text-lg font-bold tracking-tight">T</p>
  }
  return (
    <div className="px-2 leading-none" aria-label="Tappup, da Fable">
      <p className="text-[28px] font-bold tracking-tight">Tappup</p>
      <p className="mt-1.5 text-[13px] font-medium text-muted">Fable</p>
    </div>
  )
}

export function LeftSidebar({ tenant, groups, collapsed, showTheme }: { tenant: TenantInfo; groups: NavGroup[]; collapsed: boolean; /** Telas sem barra superior (Vitrine, Equipe...) não têm o sol lá em cima: ele vem para cá. */ showTheme: boolean }) {
  const [shut, setShut] = useState<Record<string, boolean>>({})
  return (
    // Fixa na tela: o conteúdo da direita rola, o menu fica. Se faltar altura, só a lista de itens rola.
    <aside aria-label="Menu lateral" className={cx('hidden h-dvh shrink-0 flex-col self-start transition-[width] duration-200 md:sticky md:top-0 md:flex print:hidden', collapsed ? 'w-[76px]' : 'w-[248px]')}>
      <div className={cx('flex shrink-0 items-center gap-3 pb-3 pt-5', collapsed ? 'justify-center px-2' : 'px-4')}>
        <BrandMark name={tenant.name} className={collapsed ? 'size-10' : 'size-11'} />
        {!collapsed && (
          <>
            <div className="min-w-0 flex-1 leading-tight"><p className="truncate text-[16px] font-semibold">{tenant.name}</p><LiveLine /></div>
            <a href="/" aria-label="Ver o cardápio dos clientes" title="Ver o cardápio dos clientes" className="grid size-10 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-soft hover:text-ink"><ExternalLink className="size-[17px]" aria-hidden /></a>
          </>
        )}
      </div>

      <nav aria-label="Menu" className={cx('min-h-0 flex-1 space-y-4 overflow-y-auto pb-3', collapsed ? 'px-3' : 'px-3')}>
        {groups.map((g, n) => {
          const key = g.title ?? String(n)
          const open = collapsed || !shut[key]
          return (
            <div key={key} className={cx(collapsed && n > 0 && 'border-t border-line pt-4')}>
              {g.title && !collapsed && (
                <button type="button" aria-expanded={open} onClick={() => setShut((s) => ({ ...s, [key]: !s[key] }))} className="mb-1 flex min-h-9 w-full items-center gap-1.5 rounded-lg px-2.5 text-left text-[12px] font-semibold uppercase tracking-wider text-muted transition hover:text-ink">
                  {g.title}
                  <ChevronDown className={cx('size-3.5 transition-transform', !open && '-rotate-90')} aria-hidden />
                </button>
              )}
              {open && (
                <ul className="space-y-0.5">
                  {g.items.map((i) => (
                    <li key={i.to}>
                      <NavLink to={i.to} title={collapsed ? i.label : undefined} aria-label={collapsed ? i.label : undefined}
                        className={({ isActive }) => cx('relative flex min-h-11 items-center rounded-xl text-[15px] font-medium transition', collapsed ? 'justify-center' : 'gap-3 px-3', isActive ? 'tp-nav-on' : 'text-muted hover:bg-soft hover:text-ink')}>
                        <i.icon className="size-[20px] shrink-0" strokeWidth={1.75} aria-hidden />
                        {!collapsed && <><span className="min-w-0 flex-1 truncate">{i.label}</span><Pill i={i} /></>}
                        {collapsed && i.badge ? <span aria-label={`${i.badge}`} className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-dot-bad px-1 text-[10px] font-bold leading-4 text-white">{i.badge}</span> : null}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
      </nav>

      <div className={cx('shrink-0 space-y-4 pb-5 pt-3', collapsed ? 'px-2' : 'px-3')}>
        <UserCard compact={collapsed} />
        {/* Telas sem barra superior (Vitrine, Equipe, Ajustes...) não têm o sol lá em cima: ele mora aqui, ao lado da marca. */}
        <div className={cx('flex items-center', collapsed ? 'flex-col gap-3' : 'justify-between')}>
          <BrandFooter collapsed={collapsed} />
          {showTheme && <ThemeButton />}
        </div>
      </div>
    </aside>
  )
}
