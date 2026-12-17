import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api, errMsg } from '../../lib/api'
import type { TableState } from './types'

/**
 * Com o aviso ao vivo conectado, o próprio aviso já traz o estado novo da mesa: a consulta vira só uma rede de segurança
 * (a cada 60 s). Sem ele, a cada 4 s como sempre foi.
 */
const POLL_MS = 4000
const POLL_LIVE_MS = 60000

/**
 * O estado da mesa vista deste celular. Ao abrir a página "entra" na mesa (POST /enter: o servidor reconhece o aparelho por um cookie e
 * responde em que pé está a mesa) e depois pergunta de tempos em tempos (GET /tab). A resposta usa ETag: o navegador revalida sozinho e,
 * se nada mudou, o servidor responde 304 (quase sem tráfego). Sem `code` (cardápio aberto fora da mesa) não há estado: é só vitrine.
 */
export function useTable(code: string | undefined, name = '', diners: string[] = [], opts: { fresh?: boolean; viewOnly?: boolean } = {}) {
  const [state, setState] = useState<TableState | null>(null)
  // Página aberta do zero (acabou de ler o QR/NFC): o "entrar" não leva os nomes de uma visita antiga e avisa o servidor para esquecer a comanda já paga.
  const freshRef = useRef(!!opts.fresh)
  // Visita encerrada: a tela "Até a próxima!" está aberta e este celular NÃO deve entrar sozinho na comanda de quem sentar depois.
  const holdRef = useRef(!!opts.viewOnly)
  const [live, setLive] = useState(false)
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
      const fresh = freshRef.current
      const nm = fresh ? '' : nameRef.current.trim()
      const list = dinersRef.current
      const body = { ...(nm ? { name: nm, ...(list.length > 0 ? { diners: list } : {}) } : {}), ...(fresh ? { fresh: true } : {}) }
      const s = await api<TableState>(`${base}/enter`, { method: 'POST', ...(Object.keys(body).length > 0 ? { body } : {}) })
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
      if (s.phase === 'JOIN_REQUIRED' && !holdRef.current) return await enter()
      apply(s)
      return s
    } catch (e) {
      // Falha de rede numa consulta de rotina não derruba a tela: mantém o último estado e tenta de novo no próximo ciclo.
      if (mine === seq.current && !(e instanceof ApiError && e.code === 'NETWORK')) setError({ message: errMsg(e), code: e instanceof ApiError ? e.code : undefined })
    }
  }, [base, apply, enter])

  // Página recarregada na tela "Até a próxima!": só olha a mesa (GET), sem entrar na comanda de quem sentou depois.
  // (Uma vez só por mesa: o modo de desenvolvimento do React roda este efeito duas vezes, e dois "entrar" ao mesmo tempo, sem o crachá ainda gravado, criariam dois aparelhos.)
  const bootedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!base || bootedFor.current === base) return
    bootedFor.current = base
    void (holdRef.current ? refresh() : enter())
  }, [enter]) // eslint-disable-line react-hooks/exhaustive-deps

  // Última vez que o aviso ao vivo deu sinal de vida (qualquer aviso, inclusive o "ping" de 25 em 25 s). Enquanto ele fala, a
  // pergunta de segurança não precisa acontecer (v30): antes, todo celular perguntava a comanda a cada 60 s mesmo com o aviso
  // funcionando, e isso era um terço de todas as requisições nos testes de carga.
  const lastSignal = useRef(0)
  useEffect(() => {
    if (!base) return
    const tick = () => {
      if (document.visibilityState !== 'visible') return
      if (live && Date.now() - lastSignal.current < POLL_LIVE_MS + 10_000) return // o aviso está vivo: nada a perguntar
      void refresh()
    }
    const id = setInterval(tick, live ? POLL_LIVE_MS : POLL_MS)
    // Sem aviso ao vivo, quem cuida da volta à tela é esta consulta; com ele, o próprio aviso reconecta e busca (efeito abaixo).
    const onVis = () => { if (typeof EventSource === 'undefined') tick() }
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVis) }
  }, [base, refresh, live])

  // Aviso ao vivo: quando outro celular da mesa (ou o atendente) mexe em algo, este celular se atualiza na hora em vez de esperar a consulta.
  // O aviso não leva dado; ele só manda buscar o estado de novo. Sem EventSource (navegador muito antigo) ou com a conexão caída, a consulta periódica cobre.
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  useEffect(() => {
    if (!base || typeof EventSource === 'undefined') return
    let es: EventSource | null = null
    let debounce: ReturnType<typeof setTimeout> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const poke = () => { clearTimeout(debounce); debounce = setTimeout(() => { if (document.visibilityState === 'visible') void refreshRef.current() }, 120) }
    const connect = () => {
      if (stopped || document.visibilityState !== 'visible') return
      es = new EventSource(`/api${base}/stream`)
      const alive = () => { lastSignal.current = Date.now() }
      es.addEventListener('ping', alive)
      es.addEventListener('hello', () => { alive(); setLive(true); poke() }) // (re)conectou: pode ter perdido algum aviso, então busca de novo
      es.addEventListener('sync', () => { alive(); poke() })
      // O aviso que já traz o estado (v28): aplica direto, sem perguntar ao servidor. Se este celular precisa "entrar" de novo,
      // o servidor manda "sync" no lugar e o caminho normal (refresh → enter) resolve.
      es.addEventListener('state', (m) => {
        alive()
        try {
          const next = JSON.parse((m as MessageEvent<string>).data) as TableState
          if (next.phase === 'JOIN_REQUIRED') { poke(); return }
          seq.current++ // uma consulta que ainda estava a caminho é mais velha que este aviso: ela é ignorada
          setLoading(false)
          apply(next)
        } catch { poke() }
      })
      es.onerror = () => {
        setLive(false)
        // O navegador tenta de novo sozinho, mas se o servidor recusou (mesa desativada, limite) ele para: tentamos mais tarde, devagar.
        if (es?.readyState === EventSource.CLOSED) { es = null; clearTimeout(retry); retry = setTimeout(connect, 20000) }
      }
    }
    // Celular com a tela apagada/aba escondida não precisa da conexão aberta (economiza bateria e o limite de telas da mesa).
    const onVis = () => {
      if (document.visibilityState === 'visible') { if (!es) connect(); poke() }
      else { es?.close(); es = null; setLive(false) }
    }
    connect()
    document.addEventListener('visibilitychange', onVis)
    return () => { stopped = true; clearTimeout(debounce); clearTimeout(retry); es?.close(); document.removeEventListener('visibilitychange', onVis); setLive(false) }
  }, [base])

  /** A visita deste celular acabou (fechou o "obrigado"): a comanda paga não volta mais e a mesa fica livre. Falha de rede não impede a tela de seguir. */
  const leave = useCallback(async () => {
    if (!base) return
    try { apply(await api<TableState>(`${base}/leave`, { method: 'POST' })) } catch { /* a consulta seguinte acerta */ }
  }, [base, apply])

  /** Liga/desliga a "visita encerrada": enquanto ligada, a consulta periódica só mostra o estado e nunca entra na comanda de outra pessoa. */
  const hold = useCallback((on: boolean) => { holdRef.current = on }, [])

  /** Passou a primeira conferência da visita (os nomes guardados já foram comparados com o que o servidor sabe): daqui em diante "entrar" volta a levar os nomes. */
  const settle = useCallback(() => { freshRef.current = false }, [])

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

  return { state, error, loading, enter, refresh, act, rename, leave, hold, settle, live, base, loyaltyJoin, loyaltyUse, loyaltyForget }
}
export type TableApi = ReturnType<typeof useTable>
