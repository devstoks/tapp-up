import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api, errMsg } from '../../lib/api'
import type { TableState } from './types'

const POLL_MS = 4000

/**
 * O estado da mesa vista deste celular. Ao abrir a página "entra" na mesa (POST /enter: o servidor reconhece o aparelho por um cookie e
 * responde em que pé está a mesa) e depois pergunta de tempos em tempos (GET /tab). A resposta usa ETag: o navegador revalida sozinho e,
 * se nada mudou, o servidor responde 304 (quase sem tráfego). Sem `code` (cardápio aberto fora da mesa) não há estado: é só vitrine.
 */
export function useTable(code: string | undefined, name = '', diners: string[] = []) {
  const [state, setState] = useState<TableState | null>(null)
  const [error, setError] = useState<{ message: string; code?: string } | null>(null)
  const [loading, setLoading] = useState(!!code)
  const base = code ? `/tenant/table/${encodeURIComponent(code)}` : null
  const seq = useRef(0)
  // O nome mais recente vai junto de cada "entrar" (sem refazer a função a cada letra digitada).
  const nameRef = useRef(name)
  nameRef.current = name
  const dinersRef = useRef(diners)
  dinersRef.current = diners

  const apply = useCallback((next: TableState) => {
    // Só troca o estado se mudou de fato: evita redesenhar a tela inteira a cada consulta.
    setState((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    setError(null)
  }, [])

  const enter = useCallback(async () => {
    if (!base) return
    const mine = ++seq.current
    try {
      const nm = nameRef.current.trim()
      const list = dinersRef.current
      const s = await api<TableState>(`${base}/enter`, { method: 'POST', ...(nm ? { body: { name: nm, ...(list.length > 0 ? { diners: list } : {}) } } : {}) })
      if (mine === seq.current) apply(s)
      return s
    } catch (e) {
      if (mine === seq.current) setError({ message: errMsg(e), code: e instanceof ApiError ? e.code : undefined })
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [base, apply])

  const refresh = useCallback(async () => {
    if (!base) return
    const mine = ++seq.current
    try {
      const s = await api<TableState>(`${base}/tab`)
      if (mine !== seq.current) return s
      // Perdeu o crachá do aparelho (cookie apagado) ou a comanda mudou: entra de novo, o servidor refaz o vínculo.
      if (s.phase === 'JOIN_REQUIRED') return await enter()
      apply(s)
      return s
    } catch (e) {
      // Falha de rede numa consulta de rotina não derruba a tela: mantém o último estado e tenta de novo no próximo ciclo.
      if (mine === seq.current && !(e instanceof ApiError && e.code === 'NETWORK')) setError({ message: errMsg(e), code: e instanceof ApiError ? e.code : undefined })
    }
  }, [base, apply, enter])

  useEffect(() => { void enter() }, [enter])

  useEffect(() => {
    if (!base) return
    const tick = () => { if (document.visibilityState === 'visible') void refresh() }
    const id = setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [base, refresh])

  /** Ação que devolve o estado novo (pedir a conta, voltar a pedir). */
  const act = useCallback(async (path: string, body?: Record<string, unknown>) => {
    if (!base) throw new Error('Sem mesa.')
    const s = await api<TableState>(`${base}${path}`, { method: 'POST', ...(body ? { body } : {}) })
    apply(s)
    return s
  }, [base, apply])

  /**
   * Troca o nome (e os nomes, um a um) na comanda em que este celular já está. Fora de uma comanda não há o que gravar:
   * o nome segue junto do 1º pedido e, assim que a comanda existe, os nomes são gravados por aqui.
   */
  const rename = useCallback(async (next: string, list?: string[]) => {
    if (!base) return
    const s = await api<TableState>(`${base}/profile`, { method: 'POST', body: { name: next.trim(), ...(list && list.length > 0 ? { diners: list } : {}) } })
    apply(s)
  }, [base, apply])

  /** Cria o cartão de fidelidade (nome + WhatsApp + aceite) e liga a comanda atual a ele. Devolve o estado novo, já com o cartão. */
  const loyaltyJoin = useCallback(async (body: { name: string; phone: string; consent: true }) => {
    if (!base) throw new Error('Sem mesa.')
    const s = await api<TableState>(`${base}/loyalty/join`, { method: 'POST', body })
    apply(s)
    return s
  }, [base, apply])

  /** Quem já tem o cartão neste celular liga a comanda de agora a ele com um toque. */
  const loyaltyUse = useCallback(async () => {
    if (!base) throw new Error('Sem mesa.')
    const s = await api<TableState>(`${base}/loyalty/use`, { method: 'POST' })
    apply(s)
    return s
  }, [base, apply])

  /** "Apagar meus dados": apaga o cartão deste celular. */
  const loyaltyForget = useCallback(async () => {
    if (!base) throw new Error('Sem mesa.')
    await api(`${base}/loyalty/me`, { method: 'DELETE' })
    await refresh()
  }, [base, refresh])

  return { state, error, loading, enter, refresh, act, rename, base, loyaltyJoin, loyaltyUse, loyaltyForget }
}
export type TableApi = ReturnType<typeof useTable>
