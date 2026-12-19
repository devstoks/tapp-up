/**
 * A cara da empresa dentro do painel dela: a cor escolhida (preset) e o logo.
 *
 * Desde o redesign Tappup o painel tem identidade própria (azul e violeta, ver index.css): a cor da empresa NÃO pinta mais botões nem
 * ícones. Ela fica nas variáveis `--co-accent*` da tag <html>, só para o que mostra a casa do cliente (prévias do app do cliente, o
 * logo sem foto). O logo aparece no menu lateral e na tela de entrada; quem ainda não enviou logo vê a inicial do nome, na cor da marca.
 * Ajustes > Marca avisa este contexto quando a empresa troca a cor ou o logo, então o painel muda na hora, sem recarregar.
 */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { mediaAt } from '../../lib/media'
import { inkOn } from '../customer/ui/ink'
import { cx } from '../../panel/ui'
import type { TenantIdentity, TenantInfo } from '../types'

type Colors = Pick<TenantIdentity, 'presetId' | 'main' | 'deep' | 'soft'>
type Value = { colors: Colors | null; logoUrl: string | null; setColors: (c: Colors) => void; setLogoUrl: (u: string | null) => void }

const Ctx = createContext<Value>({ colors: null, logoUrl: null, setColors: () => {}, setLogoUrl: () => {} })
export const useCompanyBrand = () => useContext(Ctx)

const VARS = ['--co-accent', '--co-accent-ink', '--co-accent-soft'] as const

export function CompanyBrandProvider({ tenant, children }: { tenant: TenantInfo; children: ReactNode }) {
  const [colors, setColorsState] = useState<Colors | null>(tenant.identity ?? null)
  const [logoUrl, setLogoState] = useState<string | null>(tenant.identity?.logoUrl ?? null)
  const setColors = useCallback((c: Colors) => setColorsState({ presetId: c.presetId, main: c.main, deep: c.deep, soft: c.soft }), [])
  const setLogoUrl = useCallback((u: string | null) => setLogoState(u), [])

  // Na tag <html> (e não numa <div>): janelas e avisos saem do React para o <body> e só herdam a cor se ela estiver no topo.
  useLayoutEffect(() => {
    if (!colors) return
    const root = document.documentElement
    root.style.setProperty('--co-accent', colors.main)
    root.style.setProperty('--co-accent-ink', colors.deep)
    root.style.setProperty('--co-accent-soft', colors.soft)
    return () => { for (const v of VARS) root.style.removeProperty(v) }
  }, [colors])

  const value = useMemo(() => ({ colors, logoUrl, setColors, setLogoUrl }), [colors, logoUrl, setColors, setLogoUrl])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** O logo da empresa (ou a inicial do nome, na cor da marca). Quadrado de cantos arredondados, do tamanho que a classe disser. */
export function BrandMark({ name, className }: { name: string; className?: string }) {
  const { logoUrl, colors } = useCompanyBrand()
  const base = cx('shrink-0 rounded-[14px]', className ?? 'size-11')
  if (logoUrl) return <img src={mediaAt(logoUrl, 320)} alt={`Logo de ${name}`} className={cx(base, 'bg-white object-cover shadow-[0_6px_16px_rgba(0,0,0,0.18)]')} />
  return (
    <span aria-hidden className={cx(base, 'grid place-items-center text-xl font-bold shadow-[0_6px_16px_rgba(0,0,0,0.18)]')} style={{ background: colors?.main ?? '#7c9bff', color: colors?.main ? inkOn(colors.main) : '#0a0a14' }}>
      {(name.trim().match(/\p{L}/u)?.[0] ?? '?').toUpperCase()}
    </span>
  )
}
