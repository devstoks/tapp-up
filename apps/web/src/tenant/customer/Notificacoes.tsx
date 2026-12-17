import { AnimatePresence, motion } from 'framer-motion'
import { mediaAt } from '../../lib/media'
import { ArrowLeft, Bell, BellRing, CheckCircle2, ChefHat, ConciergeBell, Tag, X, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { askPhoneNotify, phoneNotifyState } from '../../lib/phoneNotify'
import { ago, type Notif } from './notifications'
import { cn } from './ui/cn'
import { NIGHT } from './ui/night'

type Filter = 'all' | 'order' | 'promo'

function NotifIcon({ n }: { n: Notif }) {
  const strong = n.kind === 'order' && n.tone === 'ready' && !n.read
  const cls = cn('grid size-11 shrink-0 place-items-center rounded-full', strong ? 'bg-[var(--menu-accent)] text-c-on-accent' : n.kind === 'promo' ? 'bg-[#FCEBDD] text-[#9A3412]' : n.tone === 'bad' ? 'bg-c-bad/12 text-c-bad' : 'bg-[var(--menu-accent)]/14 text-c-accent-ink')
  const I = n.kind === 'promo' ? Tag : n.kind === 'bell' ? Bell : n.tone === 'bad' ? XCircle : n.title.startsWith('Seu pedido saiu') ? ConciergeBell : n.title.startsWith('A cozinha') ? ChefHat : CheckCircle2
  return <span className={cls}><I className="size-5" strokeWidth={1.9} aria-hidden /></span>
}

/**
 * Tela de notificações (abre pelo sino do Cardápio): o que aconteceu com os pedidos desta mesa, o garçom e as promoções da casa.
 * Novas em cima, com bolinha; "Marcar como lidas" zera o número do sino.
 */
export function Notificacoes({ list, onClose, onMarkAll, onOpenPromo }: { list: Notif[]; onClose: () => void; onMarkAll: () => void; onOpenPromo: (bannerId: string) => void }) {
  const [filter, setFilter] = useState<Filter>('all')
  const shown = list.filter((n) => filter === 'all' || (filter === 'order' ? n.kind !== 'promo' : n.kind === 'promo'))
  const fresh = shown.filter((n) => !n.read)
  const old = shown.filter((n) => n.read)
  const group = (title: string, items: Notif[]) => items.length > 0 && (
    <section aria-label={title} className="flex flex-col gap-2.5">
      <h2 className="px-0.5 text-[14px] font-bold text-c-text2">{title}</h2>
      <div className="overflow-hidden rounded-[22px] border border-c-line bg-c-card">
        {items.map((n, i) => (
          <div key={n.id} className={cn('flex gap-3.5 p-4', i > 0 && 'border-t border-c-line', !n.read && 'bg-[var(--menu-accent)]/[0.05]')} data-testid="notif">
            <NotifIcon n={n} />
            <div className="min-w-0 flex-1">
              <p className={cn('text-[15.5px] leading-snug', n.read ? 'font-semibold' : 'font-bold')}>{n.title}</p>
              <p className={cn('mt-0.5 text-[14px] leading-snug', NIGHT.muted)}>{n.text}</p>
              {n.kind === 'promo' && n.bannerId
                ? <button type="button" onClick={() => onOpenPromo(n.bannerId!)} className="mt-1.5 text-[14px] font-bold text-c-accent-ink">Ver no cardápio</button>
                : <p className={cn('mt-1 text-[12.5px]', NIGHT.faint)}>{ago(n.at)}</p>}
            </div>
            {n.kind === 'promo' && n.imageUrl && <img src={mediaAt(n.imageUrl, 160)} alt="" className="size-[60px] shrink-0 rounded-[14px] object-cover" />}
            {!n.read && n.kind !== 'promo' && <span aria-label="Não lida" className="mt-1.5 size-2.5 shrink-0 rounded-full bg-[#C2410C]" />}
          </div>
        ))}
      </div>
    </section>
  )
  return (
    <motion.div
      role="dialog" aria-modal="true" aria-label="Notificações" data-testid="notifications"
      className={cn('absolute inset-0 z-40 overflow-y-auto overscroll-contain bg-c-bg text-c-text', NIGHT.noBar)}
      initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', damping: 32, stiffness: 330 }}
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}
    >
      <header className="flex items-center gap-3 px-5 pb-3 pt-[calc(env(safe-area-inset-top)+16px)]">
        <button type="button" onClick={onClose} aria-label="Voltar" className={cn(NIGHT.round, 'size-11')}><ArrowLeft className="size-5" strokeWidth={2} /></button>
        <h1 className="flex-1 text-[21px] font-bold tracking-tight">Notificações</h1>
        {list.some((n) => !n.read) && <button type="button" onClick={onMarkAll} className="py-2 text-[14px] font-semibold text-c-accent-ink">Marcar como lidas</button>}
      </header>
      <div role="tablist" aria-label="Filtro" className="flex gap-2 px-5 pb-4">
        {([['all', 'Tudo'], ['order', 'Pedidos'], ['promo', 'Promoções']] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
            className={cn('h-[38px] rounded-full px-4 text-[14px] transition-colors', filter === k ? 'bg-[var(--menu-accent)] font-bold text-c-on-accent' : 'border border-c-line bg-c-card font-semibold text-c-text2')}>{label}</button>
        ))}
      </div>
      <div className="flex flex-col gap-5 px-5">
        <PhoneNotifyCard />
        {group('Novas', fresh)}
        {group('Mais cedo', old)}
        {shown.length === 0 && (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="grid size-14 place-items-center rounded-full bg-c-card2 text-c-faint"><Bell className="size-6" strokeWidth={1.8} aria-hidden /></span>
            <p className="text-[15px] font-semibold">Nada por aqui ainda</p>
            <p className={cn('max-w-[260px] text-[13.5px] leading-snug', NIGHT.muted)}>Quando você fizer um pedido, as novidades dele aparecem aqui: cozinha, saída e entrega.</p>
          </div>
        )}
      </div>
    </motion.div>
  )
}

/** Liga os avisos do sistema no celular (o botão aparece só quando o aparelho deixa e a pessoa ainda não respondeu). */
export function PhoneNotifyCard({ className }: { className?: string }) {
  const [st, setSt] = useState(phoneNotifyState)
  if (st !== 'default') return null
  return (
    <div className={cn('flex items-center gap-3 rounded-2xl border border-c-line bg-c-card p-3.5', className)} data-testid="phone-notify-card">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--menu-accent)]/14 text-c-accent-ink"><BellRing className="size-5" strokeWidth={1.9} aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14.5px] font-semibold leading-tight">Avisar no celular</span>
        <span className={cn('block text-[12.5px] leading-snug', NIGHT.muted)}>O aviso aparece no topo da tela quando o pedido sair da cozinha.</span>
      </span>
      <button type="button" onClick={async () => { await askPhoneNotify(); setSt(phoneNotifyState()) }} className="h-10 shrink-0 rounded-full bg-[var(--menu-accent)] px-4 text-[14px] font-bold text-c-on-accent active:scale-95">Ativar</button>
    </div>
  )
}

/**
 * O aviso que desce do topo da tela quando chega uma novidade com o app aberto (pedido na cozinha, saiu, entregue, garçom...).
 * Some sozinho em 6 s; tocar abre as Notificações; arrastar para cima fecha. O sino continua guardando tudo.
 */
export function NotifPopup({ n, onOpen, onClose }: { n: Notif | null; onOpen: () => void; onClose: () => void }) {
  useEffect(() => {
    if (!n) return
    const t = window.setTimeout(onClose, 6000)
    return () => window.clearTimeout(t)
  }, [n, onClose])
  return (
    <AnimatePresence>
      {n && (
        <motion.div
          key={n.id} role="status" aria-live="polite" data-testid="notif-popup"
          className="absolute inset-x-3 top-[calc(env(safe-area-inset-top)+10px)] z-[70]"
          initial={{ y: -120, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -120, opacity: 0 }} transition={{ type: 'spring', damping: 26, stiffness: 320 }}
          drag="y" dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0.6, bottom: 0 }} onDragEnd={(_, i) => { if (i.offset.y < -30) onClose() }}
        >
          <div className="flex items-start gap-3 rounded-[22px] border border-c-line bg-c-card/95 p-3.5 text-c-text shadow-[0_14px_40px_rgba(0,0,0,0.28)] backdrop-blur-md">
            <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-3 text-left">
              <NotifIcon n={n} />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold leading-tight">{n.title}</span>
                <span className={cn('mt-0.5 block text-[13px] leading-snug', NIGHT.muted)}>{n.text}</span>
              </span>
            </button>
            <button type="button" onClick={onClose} aria-label="Fechar aviso" className="-mr-1 -mt-1 grid size-9 shrink-0 place-items-center rounded-full text-c-text/50"><X className="size-4" aria-hidden /></button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
