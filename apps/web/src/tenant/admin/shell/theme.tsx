/**
 * Tema do painel do restaurante: escuro (padrão, imagem 1) ou claro. A escolha fica neste aparelho (localStorage) e vale para todas as
 * telas do /admin. As cores em si estão em index.css (`html.adm` e `html.adm[data-tp="light"]`); aqui só se liga o atributo na tag <html>.
 * Vive no <html> e não numa <div> porque janelas e avisos saem para o <body> e só herdam as cores se elas estiverem no topo.
 */
import { Moon, Sun } from 'lucide-react'
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { cx } from '../../../panel/ui'

export type ThemeMode = 'dark' | 'light'
const KEY = 'tappup:adm-tema'
const META_COLOR: Record<ThemeMode, string> = { dark: '#09090d', light: '#f3f4f8' }

function read(): ThemeMode {
  try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark' } catch { return 'dark' }
}

type Value = { mode: ThemeMode; toggle: () => void }
const Ctx = createContext<Value>({ mode: 'dark', toggle: () => {} })
export const useAdminTheme = () => useContext(Ctx)

export function AdminThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(read)

  useLayoutEffect(() => {
    const root = document.documentElement
    root.classList.add('adm')
    root.dataset.tp = mode
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const before = meta?.content
    if (meta) meta.content = META_COLOR[mode]
    return () => {
      // Sair do /admin: o cardápio do cliente e o /panel nunca veem o tema.
      root.classList.remove('adm')
      delete root.dataset.tp
      if (meta && before !== undefined) meta.content = before
    }
  }, [mode])

  const toggle = useCallback(() => {
    setMode((m) => {
      const next: ThemeMode = m === 'dark' ? 'light' : 'dark'
      try { localStorage.setItem(KEY, next) } catch { /* sem armazenamento: vale só até recarregar */ }
      return next
    })
  }, [])

  const value = useMemo(() => ({ mode, toggle }), [mode, toggle])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** O sol (no escuro) e a lua (no claro): o ícone mostra para onde a troca leva. */
export function ThemeButton({ className }: { className?: string }) {
  const { mode, toggle } = useAdminTheme()
  const Icon = mode === 'dark' ? Sun : Moon
  const label = mode === 'dark' ? 'Mudar para o tema claro' : 'Mudar para o tema escuro'
  return (
    <button type="button" onClick={toggle} aria-label={label} title={label} className={cx('grid size-11 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-soft hover:text-ink', className)}>
      <Icon className="size-[19px]" strokeWidth={1.75} aria-hidden />
    </button>
  )
}
