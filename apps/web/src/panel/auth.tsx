import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, SESSION_EXPIRED, api } from '../lib/api'
import type { Me, Meta } from '../lib/types'

type AuthState = {
  user: Me | null
  meta: Meta | null
  loading: boolean
  refresh: () => Promise<void>
  logout: () => Promise<void>
  can: (permission: string) => boolean
}
const Ctx = createContext<AuthState | null>(null)
export const useAuth = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAuth fora do AuthProvider')
  return v
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null)
  const [meta, setMeta] = useState<Meta | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      const { user } = await api<{ user: Me }>('/platform/auth/me')
      setUser(user)
      // O catálogo só é liberado depois de trocar a senha provisória.
      setMeta(user.mustChangePassword ? null : await api<Meta>('/platform/meta'))
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setUser(null); setMeta(null) }
      else throw e
    } finally {
      setLoading(false)
    }
  }, [])

  const logout = useCallback(async () => {
    await api('/platform/auth/logout', { method: 'POST' }).catch(() => {})
    setUser(null)
    setMeta(null)
  }, [])

  useEffect(() => { refresh().catch(() => setLoading(false)) }, [refresh])
  useEffect(() => {
    const onExpired = () => { setUser(null); setMeta(null) }
    window.addEventListener(SESSION_EXPIRED, onExpired)
    return () => window.removeEventListener(SESSION_EXPIRED, onExpired)
  }, [])

  const value = useMemo<AuthState>(
    () => ({ user, meta, loading, refresh, logout, can: (p) => user?.permissions.includes(p) ?? false }),
    [user, meta, loading, refresh, logout],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
