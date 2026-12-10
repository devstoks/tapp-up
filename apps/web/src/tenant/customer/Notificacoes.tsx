import { motion } from 'framer-motion'
import { ArrowLeft, Bell, CheckCircle2, ChefHat, ConciergeBell, Tag, XCircle } from 'lucide-react'
import { useState } from 'react'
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
            {n.kind === 'promo' && n.imageUrl && <img src={n.imageUrl} alt="" className="size-[60px] shrink-0 rounded-[14px] object-cover" />}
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
