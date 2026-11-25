import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, SESSION_EXPIRED, api } from '../../lib/api'
import type { CompanyMe } from '../types'

type State = {
  user: CompanyMe | null
  loading: boolean
  refresh: () => Promise<void>
  logout: () => Promise<void>
  isOwner: boolean
}
const Ctx = createContext<State | null>(null)
export const useCompanyAuth = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('useCompanyAuth fora do provedor')
  return v
}

export function CompanyAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CompanyMe | null>(null)
  const [loading, setLoading] = useState(true)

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

  const logout = useCallback(async () => {
    await api('/tenant/auth/logout', { method: 'POST' }).catch(() => {})
    setUser(null)
  }, [])

  useEffect(() => { refresh().catch(() => setLoading(false)) }, [refresh])
  useEffect(() => {
    const onExpired = () => setUser(null)
    window.addEventListener(SESSION_EXPIRED, onExpired)
    return () => window.removeEventListener(SESSION_EXPIRED, onExpired)
  }, [])

  const value = useMemo<State>(() => ({ user, loading, refresh, logout, isOwner: user?.role === 'OWNER' }), [user, loading, refresh, logout])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
