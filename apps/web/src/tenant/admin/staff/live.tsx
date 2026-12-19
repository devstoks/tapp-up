/**
 * Tempo real da equipe (ADR 001: SSE).
 *
 * UMA conexão aberta para o painel inteiro (e não uma por tela): o servidor limita as telas ao vivo por empresa, e um tablet
 * que troca de aba não deve abrir e fechar conexões a toda hora. As telas só "assinam" os avisos.
 *
 * Regra de ouro (a mesma do servidor): o aviso diz apenas "mudou alguma coisa". A tela reage buscando a lista de novo.
 * Por isso nada se perde quando a conexão cai: ao voltar (ou quando a aba volta a ficar visível, ou a cada 60 s) a tela recarrega tudo.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../../../lib/api'
import { useLoad } from '../../../lib/hooks'
import { useToast } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { playDing, rememberKindsOff, rememberSound, soundKindsOff, soundWanted, unlockSound, type SoundKind } from './sound'
import type { LiveEvent, Settings } from './types'

type Listener = (e: LiveEvent | { type: 'resync' }) => void
type Live = {
  connected: boolean
  subscribe: (fn: Listener) => () => void
  soundOn: boolean
  toggleSound: () => Promise<void>
  /** Tipos de aviso que ESTE aparelho silenciou (cada aparelho escolhe os seus). */
  kindsOff: SoundKind[]
  toggleKind: (k: SoundKind) => void
  /** Os ajustes da casa (nulo até a primeira resposta). Uma busca só para o painel inteiro; quem precisa lê daqui. */
  settings: Settings | null
  /** Botão "Atualizar" da barra superior: manda todas as telas ao vivo buscarem de novo (o mesmo aviso de quando a conexão volta). */
  refresh: () => void
}
const Ctx = createContext<Live | null>(null)
export const useLive = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('useLive fora do LiveProvider')
  return v
}

const ATTENTION: Record<string, string> = {
  amount_mismatch: 'O Mercado Pago informou um valor diferente do cobrado. Abra a comanda e confira.',
  late_approval: 'Um pagamento foi aprovado depois de ter sido cancelado. Abra a comanda e confira.',
  refunded: 'Um pagamento foi estornado no Mercado Pago. Abra a comanda e confira.',
}

/** "Mesa 3 pediu a conta." ou, quando só uma pessoa quer pagar a parte dela, "Ana quer pagar a parte dela · mesa 3." */
const billToast = (e: LiveEvent, table: string) =>
  e.scope === 'INDIVIDUAL' && typeof e.person === 'string' ? `${e.person} quer pagar a parte dela · mesa ${table}.` : `Mesa ${table} pediu a conta.`

export function LiveProvider({ children }: { children: ReactNode }) {
  const toast = useToast()
  const { isOwner, position } = useCompanyAuth()
  const [connected, setConnected] = useState(false)
  const [soundOn, setSoundOn] = useState(soundWanted)
  const [kindsOff, setKindsOff] = useState<SoundKind[]>(soundKindsOff)
  const [settings, setSettings] = useState<Settings | null>(null)
  const listeners = useRef(new Set<Listener>())
  const soundRef = useRef(soundOn)
  const kindsOffRef = useRef(kindsOff)
  const settingsRef = useRef<Settings | null>(null)
  const ownerRef = useRef(isOwner)
  const positionRef = useRef(position)
  useEffect(() => { soundRef.current = soundOn; kindsOffRef.current = kindsOff; settingsRef.current = settings; ownerRef.current = isOwner; positionRef.current = position })

  // Os ajustes da casa mudam o que o painel faz (imprimir, avisos do balcão, passar pelo balcão). Relidos quando o dono mexe, quando a conexão volta e quando a aba acorda.
  const loadSettings = useCallback(async () => {
    try { setSettings((await api<{ settings: Settings }>('/tenant/admin/settings')).settings) } catch { /* fica com o que já tinha; a próxima busca acerta */ }
  }, [])
  useEffect(() => { void loadSettings() }, [loadSettings])

  const emit = useCallback((e: LiveEvent | { type: 'resync' }) => { for (const fn of [...listeners.current]) { try { fn(e) } catch { /* uma tela com defeito não pode calar as outras */ } } }, [])
  const subscribe = useCallback((fn: Listener) => { listeners.current.add(fn); return () => void listeners.current.delete(fn) }, [])

  // Alertas que valem em QUALQUER tela (a cozinha pode estar com o painel aberto em Comandas, por exemplo).
  const alert = useCallback((e: LiveEvent) => {
    const table = typeof e.tableNumber === 'string' ? e.tableNumber : ''
    const pos = positionRef.current
    // `kind`: cada aparelho escolhe quais avisos tocam (botão do sino). O pagamento que precisa de atenção toca sempre que o som está ligado.
    const ding = (kind: SoundKind | null, urgent = false) => { if (soundRef.current && (kind === null || !kindsOffRef.current.includes(kind))) playDing(urgent) }
    // Cada cargo recebe só os avisos da sua área (o servidor já filtra o que cada um nem precisa receber).
    if (pos === 'KITCHEN') {
      if (e.type === 'order.created') { ding('order'); if (e.by !== 'staff') toast(`Pedido ${String(e.number)} novo${table ? ` · mesa ${table}` : ''}.`) }
      else if (e.type === 'order.sent') { ding('order'); if (typeof e.number === 'number') toast(`Pedido ${e.number} chegou do balcão${table ? ` · mesa ${table}` : ''}.`) }
      return
    }
    if (pos === 'WAITER') {
      if (e.type === 'call.created') { ding('call', true); toast(`Mesa ${table} chamou o garçom.`) }
      else if (e.type === 'tab.bill_requested') { ding('bill', true); toast(billToast(e, table)) }
      else if (e.type === 'tab.opened' && e.by !== 'staff') { ding('arrival'); toast(`Mesa ${table} foi ocupada.`) }
      else if (e.type === 'payment.attention') { ding(null, true); toast(ATTENTION[String(e.reason)] ?? 'Um pagamento precisa de atenção. Abra a comanda e confira.', 'bad') }
      return
    }
    // Dono e Balcão. Os avisos do SALÃO (chamado, mesa ocupada, conta, pedido pronto) chegam quando a casa deixa (Ajustes, "Balcão recebe os avisos do salão").
    const salon = settingsRef.current?.counterGetsAlerts !== false
    if (e.type === 'order.created' && e.viaCounter === true) {
      // "Passa pelo balcão": o pedido espera aqui, quem está no balcão precisa saber.
      ding('order')
      toast(`Pedido ${String(e.number)} novo${table ? ` · mesa ${table}` : ''}. Envie para a cozinha.`)
    } else if (e.type === 'order.created') {
      // Pedido que foi direto para a cozinha: só o Dono é avisado. O cargo Balcão não vê a fila da cozinha, então também não é chamado por ela.
      if (ownerRef.current) {
        ding('order')
        // Pedido anotado por um atendente: quem anotou já viu "enviado para a cozinha". O som continua, para a cozinha ouvir.
        if (e.by !== 'staff') toast(`Pedido ${e.number} novo${table ? ` · mesa ${table}` : ''}.`)
      }
    } else if (e.type === 'call.created' && salon) {
      ding('call', true)
      toast(`Mesa ${table} chamou o garçom.`)
    } else if (e.type === 'tab.opened' && e.by !== 'staff' && salon) {
      ding('arrival')
      toast(`Mesa ${table} foi ocupada.`)
    } else if (e.type === 'tab.bill_requested' && salon) {
      ding('bill', true)
      toast(billToast(e, table))
    } else if (e.type === 'payment.attention') {
      ding(null, true)
      toast(ATTENTION[String(e.reason)] ?? 'Um pagamento precisa de atenção. Abra a comanda e confira.', 'bad')
    } else if (e.type === 'review.created' && e.low === true && ownerRef.current) {
      toast(`Avaliação com nota ${String(e.rating)}${table ? ` · mesa ${table}` : ''}. Veja em Avaliações.`, 'bad')
    }
  }, [toast])

  useEffect(() => {
    let es: EventSource | null = null
    let retry: number | undefined
    let delay = 3000
    let everConnected = false
    let alive = true

    const open = () => {
      if (!alive) return
      es = new EventSource('/api/tenant/admin/stream')
      es.addEventListener('hello', () => {
        delay = 3000
        setConnected(true)
        if (everConnected) { void loadSettings(); emit({ type: 'resync' }) } // voltou depois de cair: o que aconteceu no meio tempo vem numa busca nova
        everConnected = true
      })
      es.addEventListener('change', (m) => {
        try {
          const e = JSON.parse((m as MessageEvent<string>).data) as LiveEvent
          if (e.type === 'settings.updated') void loadSettings()
          alert(e)
          emit(e)
        } catch { /* aviso torto: ignora, a próxima busca acerta */ }
      })
      es.onerror = () => {
        setConnected(false)
        // Queda de rede: o próprio navegador tenta de novo (retry: 3000). Mas se o servidor RECUSOU (login vencido, limite de telas),
        // o navegador desiste (CLOSED). Aí conferimos o login (um 401 devolve a tela de entrar) e tentamos sozinhos, com espera crescente.
        if (es?.readyState === EventSource.CLOSED) {
          es.close()
          es = null
          void api('/tenant/auth/me').catch(() => {})
          retry = window.setTimeout(open, delay)
          delay = Math.min(delay * 2, 30_000)
        }
      }
    }
    open()

    // Tablet que dormiu: a conexão pode estar morta sem o navegador ter notado. Ao acordar, busca tudo de novo.
    const onVisible = () => { if (document.visibilityState === 'visible') { void loadSettings(); emit({ type: 'resync' }) } }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      window.clearTimeout(retry)
      document.removeEventListener('visibilitychange', onVisible)
      es?.close()
    }
  }, [alert, emit, loadSettings])

  // O som precisa de um toque na tela para ser liberado pelo navegador. Se a pessoa já tinha ligado o som e recarregou a página,
  // o primeiro toque em qualquer lugar liberta de novo, sem ela precisar ir ao botão.
  useEffect(() => {
    if (!soundOn) return
    const arm = () => void unlockSound()
    window.addEventListener('pointerdown', arm, { once: true })
    return () => window.removeEventListener('pointerdown', arm)
  }, [soundOn])

  const toggleSound = useCallback(async () => {
    if (soundRef.current) {
      rememberSound(false)
      setSoundOn(false)
      return
    }
    const ok = await unlockSound()
    if (!ok) { toast('Este aparelho não deixou ligar o som.', 'bad'); return }
    rememberSound(true)
    setSoundOn(true)
    playDing() // prova de que está funcionando
  }, [toast])

  const toggleKind = useCallback((k: SoundKind) => {
    const next = kindsOffRef.current.includes(k) ? kindsOffRef.current.filter((x) => x !== k) : [...kindsOffRef.current, k]
    rememberKindsOff(next)
    kindsOffRef.current = next
    setKindsOff(next)
    if (soundRef.current && !next.includes(k)) playDing(k === 'call' || k === 'bill') // ao ligar um tipo, toca para a pessoa ouvir como é
  }, [])

  const refresh = useCallback(() => { void loadSettings(); emit({ type: 'resync' }) }, [emit, loadSettings])
  const value = useMemo<Live>(() => ({ connected, subscribe, soundOn, toggleSound, kindsOff, toggleKind, settings, refresh }), [connected, subscribe, soundOn, toggleSound, kindsOff, toggleKind, settings, refresh])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/**
 * Carrega dados e recarrega sozinho quando algo muda (aviso ao vivo), quando a conexão volta e, por segurança, de tempos em tempos
 * (60 s com o ao vivo funcionando; 15 s se caiu). Eventos em sequência viram UMA busca (espera 250 ms).
 */
export function useLiveLoad<T>(loader: () => Promise<T>, deps: unknown[] = [], relevant?: (e: LiveEvent) => boolean, opts: { minGapMs?: number } = {}) {
  const base = useLoad(loader, deps)
  // Telas de resumo (ex.: o faturamento da Visão do dia) não precisam recalcular a cada pedido: no máximo uma vez a cada `minGapMs`.
  const lastRun = useRef(0)
  const minGap = opts.minGapMs ?? 0
  const { subscribe, connected } = useLive()
  const { reload } = base
  const timer = useRef<number | undefined>(undefined)
  const relevantRef = useRef(relevant)
  useEffect(() => { relevantRef.current = relevant })

  useEffect(() => {
    const off = subscribe((e) => {
      if (e.type !== 'resync' && relevantRef.current && !relevantRef.current(e as LiveEvent)) return
      window.clearTimeout(timer.current)
      const wait = e.type === 'resync' ? 0 : Math.max(250, minGap - (Date.now() - lastRun.current))
      timer.current = window.setTimeout(() => { lastRun.current = Date.now(); void reload() }, wait)
    })
    return () => { off(); window.clearTimeout(timer.current) }
  }, [subscribe, reload, minGap])

  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void reload() }, connected ? 60_000 : 15_000)
    return () => window.clearInterval(t)
  }, [connected, reload])

  return base
}

/**
 * Como `useLoad`, mas também busca de novo no "Atualizar" da barra superior e quando a conexão ao vivo volta.
 * Sem busca periódica: serve para telas de consulta (Mesas, Relatórios) que não precisam acompanhar cada pedido.
 */
export function useResyncLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const base = useLoad(loader, deps)
  const { subscribe } = useLive()
  const { reload } = base
  useEffect(() => subscribe((e) => { if (e.type === 'resync') void reload() }), [subscribe, reload])
  return base
}
