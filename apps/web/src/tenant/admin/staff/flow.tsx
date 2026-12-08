/**
 * Como esta casa trabalha: hoje só uma escolha, "o pedido do cliente passa pelo balcão antes da cozinha?" (Ajustes).
 * Carregado uma vez pelo painel e relido sozinho quando o dono muda o ajuste (aviso ao vivo `settings.updated`).
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { api } from '../../../lib/api'
import { useLiveLoad } from './live'
import type { Settings } from './types'

type Flow = { viaCounter: boolean; ready: boolean }
const Ctx = createContext<Flow>({ viaCounter: false, ready: false })
export const useFlow = () => useContext(Ctx)

export function FlowProvider({ children }: { children: ReactNode }) {
  const s = useLiveLoad(() => api<{ settings: Settings }>('/tenant/admin/settings'), [], (e) => e.type === 'settings.updated')
  const value = useMemo<Flow>(() => ({ viaCounter: s.data?.settings.ordersViaCounter ?? false, ready: !!s.data }), [s.data])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
