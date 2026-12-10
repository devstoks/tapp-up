/**
 * Notificações do cliente (o sino do Cardápio). Saem do que o celular já recebe da mesa, sem servidor novo:
 *  - pedido enviado, cozinha começou, saiu da cozinha, entregue e cancelado (status de cada pedido da comanda);
 *  - garçom chamado e chamado atendido (o sino da mesa);
 *  - promoções (banners da Vitrine que têm título).
 * Valem para a visita desta mesa: guardadas no celular por comanda. Comanda nova, lista nova.
 */
import { useEffect, useMemo, useState } from 'react'
import { brl } from '../../lib/format'
import type { MenuBanner } from '../types'
import type { OrderStatus, TableState } from './types'

export type NotifKind = 'order' | 'bell' | 'promo'
export type Notif = { id: string; kind: NotifKind; tone: 'ready' | 'normal' | 'bad'; title: string; text: string; at: number; read: boolean; bannerId?: string; imageUrl?: string | null }

/** `ready`: já processou a mesa uma vez (antes disso, o que já tinha acontecido entra como lido). */
type Store = { tab: string | null; ready: boolean; seen: Record<string, OrderStatus>; bell: boolean | null; promos: string[]; list: Notif[] }
const empty = (tab: string | null): Store => ({ tab, ready: false, seen: {}, bell: null, promos: [], list: [] })
const MAX = 40

function load(key: string): Store | null {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as Store) : null } catch { return null }
}
function save(key: string, s: Store) {
  try { localStorage.setItem(key, JSON.stringify(s)) } catch { /* modo privado: vale só nesta visita */ }
}

const orderText = (status: OrderStatus, n: number, table: string, items: string, total: number): Pick<Notif, 'title' | 'text' | 'tone'> | null => {
  switch (status) {
    case 'RECEIVED': return { title: 'Pedido enviado', text: `O nº ${n} foi para a comanda da Mesa ${table}. Total ${brl(total)}.`, tone: 'normal' }
    case 'PREPARING': return { title: 'A cozinha recebeu seu pedido', text: `O pedido nº ${n} já está sendo preparado.`, tone: 'normal' }
    case 'READY': return { title: 'Seu pedido saiu da cozinha', text: `${items} ${items.includes(' e ') ? 'estão' : 'está'} a caminho da Mesa ${table}.`, tone: 'ready' }
    case 'DELIVERED': return { title: 'Pedido entregue', text: `O pedido nº ${n} chegou à mesa. Bom apetite!`, tone: 'normal' }
    case 'CANCELED': return { title: 'Pedido cancelado', text: `O pedido nº ${n} foi cancelado pela casa. Fale com o garçom se precisar.`, tone: 'bad' }
    default: return null
  }
}
const itemsLabel = (names: string[]) => (names.length <= 1 ? names[0] ?? 'O pedido' : names.length === 2 ? `${names[0]} e ${names[1]}` : `${names[0]}, ${names[1]} e mais ${names.length - 2}`)

export function useNotifications(slug: string, code: string | undefined, state: TableState | null, banners: MenuBanner[]) {
  const key = `mc-notif:${slug}:${code ?? '-'}`
  const [store, setStore] = useState<Store>(() => load(key) ?? empty(null))

  useEffect(() => {
    setStore((prev0) => {
      const tabId = state?.tab?.id ?? null
      // Comanda nova (ou acabou de entrar): começa uma lista nova para esta visita.
      let prev = prev0
      // Outra comanda nesta mesa (visita nova): lista nova. Entrar numa comanda pela primeira vez não apaga nada.
      if (tabId && prev.tab && prev.tab !== tabId) prev = empty(tabId)
      const first = !prev.ready
      const now = Date.now()
      const add: Notif[] = []
      const seen = { ...prev.seen }
      const table = state?.table.number ?? ''
      for (const o of state?.tab?.orders ?? []) {
        const before = seen[o.id]
        if (before === o.status) continue
        seen[o.id] = o.status
        const t = orderText(o.status, o.number, table, itemsLabel(o.items.map((i) => (i.quantity > 1 ? `${i.quantity}× ${i.name}` : i.name))), o.totalCents)
        if (!t) continue
        // Na primeira vez que a tela abre, o que já tinha acontecido entra como lido (não vira um monte de avisos de uma vez).
        add.push({ id: `o:${o.id}:${o.status}`, kind: 'order', ...t, at: first ? new Date(o.createdAt).getTime() : now, read: first })
      }
      let bell = prev.bell
      const open = state?.bell ? state.bell.open : null
      if (open !== null && bell !== null && open !== bell) {
        add.push(open
          ? { id: `b:${now}`, kind: 'bell', tone: 'normal', title: 'Garçom chamado', text: `Avisamos a equipe. Já vem alguém até a Mesa ${table}.`, at: now, read: false }
          : { id: `b:${now}`, kind: 'bell', tone: 'normal', title: 'Chamado atendido', text: 'O garçom já viu o seu chamado.', at: now, read: false })
      }
      if (open !== null) bell = open
      const promos = [...prev.promos]
      for (const b of banners) {
        if (!b.title || promos.includes(b.id)) continue
        promos.push(b.id)
        add.push({ id: `p:${b.id}`, kind: 'promo', tone: 'normal', title: b.title, text: b.text ?? 'Veja no cardápio.', at: now, read: false, bannerId: b.id, imageUrl: b.imageUrl })
      }
      if (add.length === 0 && bell === prev.bell && prev === prev0 && prev.ready && (tabId ?? prev.tab) === prev.tab) return prev0
      const next: Store = { tab: tabId ?? prev.tab, ready: true, seen, bell, promos, list: [...add, ...prev.list].sort((a, b) => b.at - a.at).slice(0, MAX) }
      save(key, next)
      return next
    })
  }, [key, state, banners])

  const unread = useMemo(() => store.list.filter((n) => !n.read).length, [store.list])
  const markAllRead = () => setStore((s) => { const next = { ...s, list: s.list.map((n) => ({ ...n, read: true })) }; save(key, next); return next })
  return { list: store.list, unread, markAllRead }
}

/** "agora", "há 6 min", "há 2 h", "ontem". */
export function ago(at: number, now = Date.now()) {
  const m = Math.max(0, Math.round((now - at) / 60000))
  if (m < 1) return 'agora'
  if (m < 60) return `há ${m} min`
  const h = Math.round(m / 60)
  if (h < 24) return `há ${h} h`
  return h < 48 ? 'ontem' : `há ${Math.round(h / 24)} dias`
}
