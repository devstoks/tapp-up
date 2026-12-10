import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { MenuThemePref } from '../../types'

/**
 * Tema do cardápio do cliente (escuro / claro / automático).
 *  - A empresa escolhe o padrão no painel (Vitrine → Aparência).
 *  - O cliente pode trocar no Perfil; a escolha fica só neste aparelho (localStorage) e some sozinha quando a casa muda o padrão no painel (aí vale o da casa).
 *  - "Automático" acompanha o tema do celular.
 * O resultado vira uma classe na tag <html> (cust-dark / cust-light); todas as cores da tela do cliente leem variáveis CSS (index.css),
 * então trocar o tema repinta tudo sem trocar uma classe sequer nos componentes.
 */
export type ThemeChoice = 'AUTO' | 'LIGHT' | 'DARK'
const KEY = 'tappup.customer.theme'

/** A escolha do cliente é guardada junto com o padrão da casa de quando ela foi feita: se a casa muda o padrão, a escolha velha deixa de valer sozinha. */
type Saved = { c: ThemeChoice; b: ThemeChoice }
const okChoice = (v: unknown): v is ThemeChoice => v === 'AUTO' || v === 'LIGHT' || v === 'DARK'
const choiceKey = (slug: string) => `${KEY}.choice:${slug}`
function readSaved(slug: string): Saved | null {
  try {
    const raw = localStorage.getItem(choiceKey(slug)); if (!raw) return null
    const o = JSON.parse(raw) as Partial<Saved>
    return okChoice(o.c) && okChoice(o.b) ? { c: o.c, b: o.b } : null
  } catch { return null }
}
function systemDark(): boolean {
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches } catch { return true }
}

type Ctx = {
  /** O que está valendo agora na tela. */ mode: 'dark' | 'light'
  /** A escolha do cliente (ou o padrão da empresa). */ choice: ThemeChoice
  /** Se o cliente já escolheu por conta própria neste aparelho. */ custom: boolean
  setChoice: (c: ThemeChoice | null) => void
  /** O padrão da empresa chega junto com o cardápio; fica guardado para a próxima abertura já nascer na cor certa. */
  setCompanyDefault: (t: MenuThemePref) => void
}
const ThemeCtx = createContext<Ctx>({ mode: 'dark', choice: 'DARK', custom: false, setChoice: () => {}, setCompanyDefault: () => {} })

const defKey = (slug: string) => `${KEY}.default:${slug}`
function readDefault(slug: string): MenuThemePref {
  try { const v = localStorage.getItem(defKey(slug)); return v === 'AUTO' || v === 'LIGHT' || v === 'DARK' ? v : 'DARK' } catch { return 'DARK' }
}

export function CustomerThemeProvider({ slug, children }: { slug: string; children: ReactNode }) {
  const [companyDefault, setDefault] = useState<MenuThemePref>(() => readDefault(slug))
  const [savedRaw, setSaved] = useState<Saved | null>(() => readSaved(slug))
  // Só vale a escolha feita sobre o padrão atual da casa; se a casa mudou o padrão no painel, vale o da casa.
  const saved: ThemeChoice | null = savedRaw && savedRaw.b === companyDefault ? savedRaw.c : null
  const [sysDark, setSysDark] = useState<boolean>(() => systemDark())
  const choice: ThemeChoice = saved ?? companyDefault
  const mode: 'dark' | 'light' = choice === 'AUTO' ? (sysDark ? 'dark' : 'light') : choice === 'LIGHT' ? 'light' : 'dark'

  useEffect(() => {
    let mq: MediaQueryList | null = null
    try { mq = window.matchMedia('(prefers-color-scheme: dark)') } catch { /* sem suporte: fica escuro */ }
    if (!mq) return
    const on = () => setSysDark(mq!.matches)
    mq.addEventListener('change', on)
    return () => mq!.removeEventListener('change', on)
  }, [])

  // A classe fica na tag <html> enquanto o cardápio está aberto (janelas e avisos saem para o <body> e precisam herdar o tema).
  useEffect(() => {
    const root = document.documentElement
    const had = [root.classList.contains('cust-dark'), root.classList.contains('cust-light')]
    root.classList.remove('cust-dark', 'cust-light')
    root.classList.add(mode === 'light' ? 'cust-light' : 'cust-dark')
    const prevScheme = root.style.colorScheme
    root.style.colorScheme = mode
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const created = !meta
    if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta) }
    const prevColor = meta.content
    meta.content = mode === 'light' ? '#faf9f6' : '#0f0e0d'
    return () => {
      root.classList.remove('cust-dark', 'cust-light')
      if (had[0]) root.classList.add('cust-dark')
      if (had[1]) root.classList.add('cust-light')
      root.style.colorScheme = prevScheme
      if (created) meta!.remove(); else meta!.content = prevColor
    }
  }, [mode])

  const setChoice = useCallback((c: ThemeChoice | null) => {
    const next: Saved | null = c ? { c, b: companyDefault } : null
    try { if (next) localStorage.setItem(choiceKey(slug), JSON.stringify(next)); else localStorage.removeItem(choiceKey(slug)) } catch { /* modo privado: vale só nesta visita */ }
    setSaved(next)
  }, [slug, companyDefault])

  const setCompanyDefault = useCallback((t: MenuThemePref) => {
    try { localStorage.setItem(defKey(slug), t); localStorage.removeItem(KEY) } catch { /* sem armazenamento: vale só nesta visita */ }
    setDefault(t)
  }, [slug])

  const value = useMemo<Ctx>(() => ({ mode, choice, custom: saved !== null, setChoice, setCompanyDefault }), [mode, choice, saved, setChoice, setCompanyDefault])
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>
}

export const useCustomerTheme = () => useContext(ThemeCtx)
