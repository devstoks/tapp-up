import { useCallback, useEffect, useRef, useState } from 'react'
import { errMsg } from './api'

/** Carrega dados ao abrir a tela e permite recarregar. Ignora respostas que chegam fora de ordem. */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const seq = useRef(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(loader, deps)

  const reload = useCallback(async () => {
    const mine = ++seq.current
    setLoading(true)
    try {
      const d = await run()
      if (mine === seq.current) { setData(d); setError(null) }
    } catch (e) {
      if (mine === seq.current) setError(errMsg(e))
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [run])

  useEffect(() => { void reload() }, [reload])
  return { data, error, loading, reload, setData }
}
