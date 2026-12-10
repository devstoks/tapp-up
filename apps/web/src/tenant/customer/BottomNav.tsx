import { Home, ReceiptText, User, UtensilsCrossed } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './ui/cn'

export type Screen = 'home' | 'menu' | 'profile'

function Item({ label, icon, active, badge, onClick, testId }: { label: string; icon: ReactNode; active?: boolean; badge?: number; onClick: () => void; testId: string }) {
  return (
    <button
      type="button" onClick={onClick} aria-current={active ? 'page' : undefined} data-testid={testId}
      className={cn('relative flex flex-col items-center justify-center gap-1 pt-2.5 pb-1.5 text-[11px] leading-none transition-colors', active ? 'font-bold text-c-accent-ink' : 'font-medium text-c-faint active:text-c-text')}
    >
      <span aria-hidden className={cn('absolute top-0 h-[3px] w-8 rounded-full transition-opacity', active ? 'bg-[var(--menu-accent)] opacity-100' : 'opacity-0')} />
      <span className="relative">
        {icon}
        {!!badge && <span aria-label={`${badge} no pedido`} className="absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--menu-accent)] text-c-on-accent text-[10px] font-extrabold grid place-items-center">{badge > 99 ? '99+' : badge}</span>}
      </span>
      {label}
    </button>
  )
}

/**
 * Barra de baixo do cliente: Início · Cardápio · Minha Comanda · Perfil.
 * "Minha Comanda" abre a comanda da mesa (não é uma tela à parte) e só existe com o QR da mesa; sem ele a barra fica com 3 itens.
 */
export function BottomNav({ screen, onGo, canComanda, draftCount, onOpenComanda }: {
  screen: Screen
  onGo: (s: Screen) => void
  canComanda: boolean
  draftCount: number
  onOpenComanda: () => void
}) {
  const n = canComanda ? 4 : 3
  return (
    <nav
      aria-label="Navegação" data-testid="bottom-nav"
      className="absolute inset-x-0 bottom-0 z-20 border-t border-c-line bg-c-bg/92 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        <Item testId="nav-home" label="Início" active={screen === 'home'} onClick={() => onGo('home')} icon={<Home className="w-[22px] h-[22px]" strokeWidth={1.8} />} />
        <Item testId="nav-menu" label="Cardápio" active={screen === 'menu'} onClick={() => onGo('menu')} icon={<UtensilsCrossed className="w-[22px] h-[22px]" strokeWidth={1.8} />} />
        {canComanda && <Item testId="nav-comanda" label="Minha Comanda" badge={draftCount} onClick={onOpenComanda} icon={<ReceiptText className="w-[22px] h-[22px]" strokeWidth={1.8} />} />}
        <Item testId="nav-profile" label="Perfil" active={screen === 'profile'} onClick={() => onGo('profile')} icon={<User className="w-[22px] h-[22px]" strokeWidth={1.8} />} />
      </div>
    </nav>
  )
}
