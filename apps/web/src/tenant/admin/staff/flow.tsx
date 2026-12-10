/**
 * Como esta casa trabalha: hoje só uma escolha, "o pedido do cliente passa pelo balcão antes da cozinha?" (Ajustes).
 * Carregado uma vez pelo painel e relido sozinho quando o dono muda o ajuste (aviso ao vivo `settings.updated`).
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useLive } from './live'

type Flow = { viaCounter: boolean; ready: boolean }
const Ctx = createContext<Flow>({ viaCounter: false, ready: false })
export const useFlow = () => useContext(Ctx)

export function FlowProvider({ children }: { children: ReactNode }) {
  const { settings } = useLive() // a busca dos ajustes mora no ao-vivo (live.tsx): uma só para o painel inteiro
  const value = useMemo<Flow>(() => ({ viaCounter: settings?.ordersViaCounter ?? false, ready: !!settings }), [settings])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
