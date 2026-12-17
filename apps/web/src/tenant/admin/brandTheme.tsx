/**
 * A cara da empresa dentro do painel dela: a cor escolhida (preset) e o logo.
 *
 * A cor entra trocando o valor das variáveis `--color-accent*` na tag <html> (o mesmo mecanismo do tema `adm`): todo botão, ícone
 * e número que já usava o laranja passa a usar a cor da empresa, sem tela nenhuma mudar de classe. O logo aparece no menu lateral
 * e na tela de entrada; quem ainda não enviou logo vê a inicial do nome, na cor da marca.
 * Ajustes > Marca avisa este contexto quando a empresa troca a cor ou o logo, então o painel muda na hora, sem recarregar.
 */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { mediaAt } from '../../lib/media'
import { cx } from '../../panel/ui'
import type { TenantIdentity, TenantInfo } from '../types'

type Colors = Pick<TenantIdentity, 'presetId' | 'main' | 'deep' | 'soft'>
type Value = { colors: Colors | null; logoUrl: string | null; setColors: (c: Colors) => void; setLogoUrl: (u: string | null) => void }

const Ctx = createContext<Value>({ colors: null, logoUrl: null, setColors: () => {}, setLogoUrl: () => {} })
export const useCompanyBrand = () => useContext(Ctx)

const VARS = ['--color-accent', '--color-accent-ink', '--color-accent-soft'] as const

export function CompanyBrandProvider({ tenant, children }: { tenant: TenantInfo; children: ReactNode }) {
  const [colors, setColorsState] = useState<Colors | null>(tenant.identity ?? null)
  const [logoUrl, setLogoState] = useState<string | null>(tenant.identity?.logoUrl ?? null)
  const setColors = useCallback((c: Colors) => setColorsState({ presetId: c.presetId, main: c.main, deep: c.deep, soft: c.soft }), [])
  const setLogoUrl = useCallback((u: string | null) => setLogoState(u), [])

  // Na tag <html> (e não numa <div>): janelas e avisos saem do React para o <body> e só herdam a cor se ela estiver no topo.
  useLayoutEffect(() => {
    if (!colors) return
    const root = document.documentElement
    root.style.setProperty('--color-accent', colors.main)
    root.style.setProperty('--color-accent-ink', colors.deep)
    root.style.setProperty('--color-accent-soft', colors.soft)
    return () => { for (const v of VARS) root.style.removeProperty(v) }
  }, [colors])

  const value = useMemo(() => ({ colors, logoUrl, setColors, setLogoUrl }), [colors, logoUrl, setColors, setLogoUrl])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** O logo da empresa (ou a inicial do nome, na cor da marca). Quadrado de cantos arredondados, do tamanho que a classe disser. */
export function BrandMark({ name, className }: { name: string; className?: string }) {
  const { logoUrl } = useCompanyBrand()
  const base = cx('shrink-0 rounded-[14px]', className ?? 'size-11')
  if (logoUrl) return <img src={mediaAt(logoUrl, 320)} alt={`Logo de ${name}`} className={cx(base, 'bg-white object-cover shadow-[0_6px_16px_rgba(23,21,31,0.16)]')} />
  return (
    <span aria-hidden className={cx(base, 'grid place-items-center bg-accent-ink text-xl font-bold text-white shadow-[0_6px_16px_rgba(23,21,31,0.16)]')}>
      {(name.trim().match(/\p{L}/u)?.[0] ?? '?').toUpperCase()}
    </span>
  )
}
