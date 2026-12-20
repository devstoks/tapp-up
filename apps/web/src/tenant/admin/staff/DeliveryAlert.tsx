/**
 * Aviso de "pedido pronto para levar".
 *
 * Um aviso que some sozinho em 3 segundos se perde quando o garçom está com as mãos ocupadas. Por isso aqui o aviso FICA na tela,
 * com a mesa em letras grandes e o botão "Entregue na mesa", até o pedido sair da lista de prontos (entregue ou cancelado).
 * O som é a campainha forte (`playBell`): toca assim que o pedido fica pronto e repete a cada 30 s enquanto houver pedido esperando.
 *
 * A fonte da verdade é a lista de pedidos do painel (a mesma da tela "Para levar"): se a conexão cair e voltar, nada se perde.
 */
import { ConciergeBell } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api, errMsg } from '../../../lib/api'
import { Button, useToast } from '../../../panel/ui'
import { useLive } from './live'
import { minutesSince, waitLabel } from './parts'
import { playBell } from './sound'
import type { StaffOrder } from './types'

const REPEAT_MS = 30_000
const pad = (n: string) => (/^\d$/.test(n) ? `0${n}` : n)
/** Cor do tempo esperando: cinza até 3 min, âmbar a partir de 4, vermelho a partir de 8 (a comida esfria). */
const waitTone = (min: number) => (min >= 8 ? 'bg-bad-soft text-bad' : min >= 4 ? 'bg-warn-soft text-warn' : 'bg-ok-soft text-ok')

/** `loaded`: a lista já chegou do servidor (sem isso, os prontos que já existiam ao abrir a tela tocariam como se fossem novos). `hasListPage`: existe a tela "Para levar" para este cargo. */
export function DeliveryAlert({ ready, loaded, hasListPage }: { ready: StaffOrder[]; loaded: boolean; hasListPage: boolean }) {
  const toast = useToast()
  const { pathname } = useLocation()
  const { soundOn, kindsOff } = useLive()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [, tick] = useState(0)

  // Mais antigo primeiro: quem espera há mais tempo é quem se leva antes.
  const list = useMemo(
    () => [...ready].sort((a, b) => new Date(a.readyAt ?? a.createdAt).getTime() - new Date(b.readyAt ?? b.createdAt).getTime()),
    [ready],
  )

  // Campainha: toca na hora para o pedido que acabou de ficar pronto (os que já estavam prontos quando a tela abriu não tocam de novo)
  // e repete enquanto houver alguém esperando. Quem desligou "Pedido para levar" no sino fica sem som, mas continua vendo o aviso.
  const seen = useRef<Set<string> | null>(null)
  const muted = !soundOn || kindsOff.includes('ready')
  const mutedRef = useRef(muted)
  useEffect(() => { mutedRef.current = muted })
  useEffect(() => {
    if (!loaded) return
    if (seen.current === null) { seen.current = new Set(list.map((o) => o.id)); return }
    const fresh = list.filter((o) => !seen.current!.has(o.id))
    list.forEach((o) => seen.current!.add(o.id))
    if (fresh.length > 0 && !mutedRef.current) playBell()
  }, [list, loaded])
  const waiting = list.length > 0
  useEffect(() => {
    if (!waiting) return
    const t = window.setInterval(() => { if (document.visibilityState === 'visible' && !mutedRef.current) playBell() }, REPEAT_MS)
    return () => window.clearInterval(t)
  }, [waiting])
  // O tempo na etiqueta anda sozinho.
  useEffect(() => {
    if (!waiting) return
    const t = window.setInterval(() => tick((n) => n + 1), 30_000)
    return () => window.clearInterval(t)
  }, [waiting])

  async function deliver(o: StaffOrder) {
    setBusyId(o.id)
    try {
      await api(`/tenant/admin/orders/${o.id}/status`, { method: 'POST', body: { status: 'DELIVERED' } })
      toast(`Pedido ${o.number} entregue na mesa ${o.tableNumber}.`)
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusyId(null)
    }
  }

  // Na tela "Para levar" a lista já está na frente da pessoa: só o som, sem o cartão por cima.
  if (!waiting || pathname.endsWith('/levar')) return null
  const first = list[0]!
  const min = minutesSince(first.readyAt ?? first.createdAt, Date.now())
  const more = list.length - 1
  return (
    <section
      role="alert" aria-live="assertive" aria-label={`Pedido ${first.number} pronto para levar à mesa ${first.tableNumber}`} data-testid="delivery-alert"
      className="sticky top-[4.5rem] z-20 mb-5 flex flex-col gap-3 rounded-[22px] border border-ok/40 bg-card p-3 shadow-[0_18px_44px_-16px_rgba(20,60,30,0.5)] ring-4 ring-ok/15 sm:flex-row sm:items-center"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="relative grid size-14 shrink-0 place-items-center rounded-2xl bg-ok text-white">
          <ConciergeBell className="size-7" aria-hidden />
          <span aria-hidden className="absolute inset-0 animate-ping rounded-2xl bg-ok/40 motion-reduce:hidden" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-ok">Pedido {first.number} pronto para levar</p>
          <p className="truncate text-[24px] font-bold leading-tight">Mesa {pad(first.tableNumber)}</p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13.5px] text-muted">
            <span className={`rounded-full px-2 py-0.5 text-[12.5px] font-bold tabular-nums ${waitTone(min)}`}>{waitLabel(min)}</span>
            {more > 0 && (hasListPage
              ? <Link to="/admin/levar" className="inline-flex min-h-9 items-center font-semibold text-accent underline-offset-2 hover:underline">e mais {more} {more === 1 ? 'pedido pronto' : 'pedidos prontos'}</Link>
              : <span className="font-semibold">e mais {more} {more === 1 ? 'pedido pronto' : 'pedidos prontos'}</span>)}
          </p>
        </div>
      </div>
      <Button variant="primary" className="min-h-[56px] w-full shrink-0 !bg-ok px-6 text-[17px] font-bold hover:!bg-ok/90 sm:w-auto" loading={busyId === first.id} onClick={() => void deliver(first)}>
        Entregue na mesa
      </Button>
    </section>
  )
}
