import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError, PASSWORD_REQUIRED, SESSION_EXPIRED, api } from '../../lib/api'
import { Button, Modal } from '../../panel/ui'
import type { Area, CompanyMe, StaffPosition } from '../types'
import { areasOf } from './areaAccess'

/** O que a tela de entrada deve mostrar ao reaparecer: ir direto para e-mail e senha, ou um aviso ("bloqueado por falta de uso"). */
export type LoginHint = { toPassword?: boolean; notice?: string }

type State = {
  user: CompanyMe | null
  loading: boolean
  refresh: () => Promise<void>
  /** Sai da sessão. O crachá do tablet (cookie do PIN) fica: com ele a entrada volta no "Quem está usando?". `toPassword` abre e-mail e senha. */
  logout: (opts?: { toPassword?: boolean }) => Promise<void>
  isOwner: boolean
  /** Cargo de quem é Equipe (Cozinha, Balcão ou Garçom). Dono: nulo. */
  position: StaffPosition | null
  /** Entrou com PIN (sessão "de balcão"): equipe, aparelhos, Mercado Pago, exportação e troca de senha pedem a senha. */
  viaPin: boolean
  /** O que a pessoa abre no painel (Equipe e acessos). */
  areas: Area[]
  can: (a: Area) => boolean
  loginHint: LoginHint
  clearLoginHint: () => void
}
const Ctx = createContext<State | null>(null)
export const useCompanyAuth = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('useCompanyAuth fora do provedor')
  return v
}

/** Sessão aberta com PIN: sem toque nem tecla por 15 min, o tablet volta para "Quem está usando?" (ninguém deixa o balcão aberto). */
export const PIN_IDLE_MS = 15 * 60_000

/** Chama `onIdle` quando passa `ms` sem nenhum toque, clique, tecla ou rolagem. Também confere ao voltar de um tablet que dormiu (o relógio já passou). */
function useIdle(active: boolean, ms: number, onIdle: () => void) {
  const cb = useRef(onIdle)
  useEffect(() => { cb.current = onIdle })
  useEffect(() => {
    if (!active) return
    let last = Date.now()
    const mark = () => { last = Date.now() }
    const check = () => { if (Date.now() - last >= ms) cb.current() }
    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    const events = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const
    for (const e of events) window.addEventListener(e, mark, { passive: true, capture: true })
    document.addEventListener('visibilitychange', onVisible)
    const t = window.setInterval(check, 10_000)
    return () => {
      for (const e of events) window.removeEventListener(e, mark, { capture: true })
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(t)
    }
  }, [active, ms])
}

export function CompanyAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CompanyMe | null>(null)
  const [loading, setLoading] = useState(true)
  const [loginHint, setLoginHint] = useState<LoginHint>({})
  const [needPassword, setNeedPassword] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setUser((await api<{ user: CompanyMe }>('/tenant/auth/me')).user)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setUser(null)
      else throw e
    } finally {
      setLoading(false)
    }
  }, [])

  const logout = useCallback(async (opts?: { toPassword?: boolean }) => {
    await api('/tenant/auth/logout', { method: 'POST' }).catch(() => {})
    setNeedPassword(null)
    setLoginHint(opts?.toPassword ? { toPassword: true } : {})
    setUser(null)
  }, [])
  const clearLoginHint = useCallback(() => setLoginHint({}), [])

  useEffect(() => { refresh().catch(() => setLoading(false)) }, [refresh])
  useEffect(() => {
    const onExpired = () => setUser(null)
    window.addEventListener(SESSION_EXPIRED, onExpired)
    return () => window.removeEventListener(SESSION_EXPIRED, onExpired)
  }, [])
  // Uma sessão de PIN tentou algo que pede a senha: em vez de só um erro solto, abre o aviso com o atalho.
  useEffect(() => {
    const onNeed = (e: Event) => setNeedPassword((e as CustomEvent<string>).detail || 'Para fazer isso, entre com e-mail e senha.')
    window.addEventListener(PASSWORD_REQUIRED, onNeed)
    return () => window.removeEventListener(PASSWORD_REQUIRED, onNeed)
  }, [])

  const viaPin = !!user?.viaPin
  useIdle(viaPin, PIN_IDLE_MS, () => {
    void api('/tenant/auth/logout', { method: 'POST' }).catch(() => {})
    setLoginHint({ notice: 'O tablet foi bloqueado por falta de uso. Escolha quem está usando para continuar.' })
    setUser(null)
  })

  const value = useMemo<State>(() => {
    const areas = areasOf(user)
    return { user, loading, refresh, logout, isOwner: user?.role === 'OWNER', position: user?.position ?? null, viaPin, areas, can: (a: Area) => areas.includes(a), loginHint, clearLoginHint }
  }, [user, loading, refresh, logout, viaPin, loginHint, clearLoginHint])
  return (
    <Ctx.Provider value={value}>
      {children}
      {viaPin && needPassword && (
        <Modal title="Isso pede a senha" onClose={() => setNeedPassword(null)} dirty={false}>
          <p className="text-[15px] leading-relaxed text-muted">{needPassword}</p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button type="button" onClick={() => setNeedPassword(null)}>Agora não</Button>
            <Button type="button" variant="primary" onClick={() => void logout({ toPassword: true })}>Entrar com e-mail e senha</Button>
          </div>
        </Modal>
      )}
    </Ctx.Provider>
  )
}
