/**
 * Barra superior das telas com as barras da imagem 1. À esquerda, recolher/expandir o menu; à direita, o sol (tema claro/escuro),
 * atualizar os dados da tela e ocultar/mostrar o painel direito. Nada além disso. No celular não há menu lateral: aparece o nome da casa.
 */
import { PanelLeft, PanelRight, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cx } from '../../../panel/ui'
import type { TenantInfo } from '../../types'
import { BrandMark } from '../brandTheme'
import { useLive } from '../staff/live'
import { ThemeButton } from './theme'

const btn = 'grid size-11 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-soft hover:text-ink'

export function TopBar({ tenant, collapsed, onToggleMenu, railOpen, onToggleRail }: { tenant: TenantInfo; collapsed: boolean; onToggleMenu: () => void; railOpen: boolean; onToggleRail: () => void }) {
  const { refresh } = useLive()
  const [spin, setSpin] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const reload = () => {
    refresh()
    setSpin(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setSpin(false), 800)
  }
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-1 border-b border-line bg-page/80 px-3 backdrop-blur md:px-5 print:hidden">
      <button type="button" onClick={onToggleMenu} aria-label={collapsed ? 'Expandir o menu' : 'Recolher o menu'} aria-expanded={!collapsed} className={cx(btn, 'hidden md:grid')}>
        <PanelLeft className="size-[19px]" strokeWidth={1.75} aria-hidden />
      </button>
      <div className="flex min-w-0 items-center gap-2.5 md:hidden"><BrandMark name={tenant.name} className="size-9" /><span className="truncate text-[15px] font-semibold">{tenant.name}</span></div>
      <div className="ml-auto flex items-center gap-0.5">
        <ThemeButton />
        <button type="button" onClick={reload} aria-label="Atualizar os dados desta tela" title="Atualizar os dados desta tela" className={btn}>
          <RefreshCw className={cx('size-[18px]', spin && 'animate-spin')} strokeWidth={1.75} aria-hidden />
        </button>
        <button type="button" onClick={onToggleRail} aria-label={railOpen ? 'Ocultar o painel da direita' : 'Mostrar o painel da direita'} aria-pressed={railOpen} className={cx(btn, 'hidden lg:grid', railOpen && 'text-ink')}>
          <PanelRight className="size-[19px]" strokeWidth={1.75} aria-hidden />
        </button>
      </div>
    </header>
  )
}
