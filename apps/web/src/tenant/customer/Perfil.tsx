import { Check, Gift, MonitorSmartphone, Moon, Sun, UserRound } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { Menu } from '../types'
import { BrandMark } from './Home'
import { ClubCarousel } from './ClubCarousel'
import { JoinSheet, StampCard } from './Loyalty'
import type { TableState } from './types'
import { cn } from './ui/cn'
import { firstName } from './ui/greeting'
import { NIGHT } from './ui/night'
import { useCustomerTheme, type ThemeChoice } from './ui/theme'

const carimbos = (n: number) => `${n} ${n === 1 ? 'carimbo' : 'carimbos'}`

function Card({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return <section aria-label={label} className={cn('rounded-[22px] border border-c-line bg-c-card p-[18px]', className)}>{children}</section>
}

const THEMES: { id: ThemeChoice; label: string; icon: ReactNode }[] = [
  { id: 'AUTO', label: 'Automático', icon: <MonitorSmartphone className="size-4" strokeWidth={1.9} aria-hidden /> },
  { id: 'LIGHT', label: 'Claro', icon: <Sun className="size-4" strokeWidth={1.9} aria-hidden /> },
  { id: 'DARK', label: 'Escuro', icon: <Moon className="size-4" strokeWidth={1.9} aria-hidden /> },
]

/**
 * Perfil: quem sou eu nesta mesa, o clube de fidelidade e a aparência do cardápio.
 *  - Clube: se este celular já tem o cartão, mostra os pontos (carimbos) e as informações; se não, pergunta
 *    "Você já faz parte do clube de fidelidade?" — "Sim" entra com o WhatsApp, "Ainda não" cria o cartão.
 *  - O clube só existe com o QR da mesa lido (é a mesa que liga o celular à comanda e ao carimbo).
 */
export function Perfil({ company, tableNumber, customerName, state, hasTable, onLoyaltyJoin, onLoyaltyUse, onLoyaltyForget }: {
  company: Menu['company']
  tableNumber: string | null
  customerName: string
  state: TableState | null
  hasTable: boolean
  onLoyaltyJoin: (b: { name: string; phone: string; consent: true }) => Promise<void>
  onLoyaltyUse: () => Promise<void>
  onLoyaltyForget: () => Promise<void>
}) {
  const theme = useCustomerTheme()
  const [join, setJoin] = useState<'new' | 'existing' | null>(null)
  const loyalty = hasTable ? state?.loyalty ?? null : null
  const card = loyalty?.card ?? null
  const display = firstName(state?.me?.name || customerName)

  return (
    <div className={cn('absolute inset-0 overflow-y-auto overscroll-contain bg-c-bg text-c-text', NIGHT.noBar)} data-testid="perfil" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 92px)' }}>
      <header className="flex items-center gap-3.5 px-5 pt-[calc(env(safe-area-inset-top)+22px)]">
        <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-full bg-[var(--menu-accent)] text-[22px] font-bold text-c-on-accent">
          {display ? display.charAt(0).toUpperCase() : <UserRound className="size-6" strokeWidth={1.9} />}
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <h1 className="text-[22px] font-bold tracking-tight truncate">{display || 'Visitante'}</h1>
          <p className={cn('text-[13px] truncate', NIGHT.muted)}>{tableNumber ? `Mesa ${tableNumber} · ` : ''}{company.name}</p>
        </div>
        <BrandMark company={company} size={40} />
      </header>

      <div className="mt-6 flex flex-col gap-4 px-5">
        {/* Fotos do clube (o dono escolhe na Vitrine): só aparecem com o clube ativo */}
        {loyalty && (company.clubImages?.length ?? 0) > 0 && <ClubCarousel images={company.clubImages!} label={`Fotos de ${company.name}`} />}

        {/* Clube de fidelidade */}
        {loyalty && card && (
          <div data-testid="perfil-club">
            <p className="px-1 pb-2 text-[12.5px] font-semibold text-c-muted">Clube de fidelidade</p>
            <StampCard loyalty={{ ...loyalty, card }} onUse={onLoyaltyUse} onForget={onLoyaltyForget} />
            <p className={cn('mt-2.5 px-1 text-[12.5px] leading-snug', NIGHT.muted)}>A cada {carimbos(loyalty.stampsNeeded)} você ganha {loyalty.rewardLabel}. O carimbo entra quando a comanda é paga{loyalty.minPurchaseCents > 0 ? ' (veja o valor mínimo na casa)' : ''}.</p>
          </div>
        )}

        {loyalty && !card && loyalty.canJoin && (
          <Card label="Clube de fidelidade" className="" >
            <div data-testid="perfil-club-ask">
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--menu-accent)]/14 text-c-accent-ink"><Gift className="size-5" strokeWidth={1.8} aria-hidden /></span>
                <div className="min-w-0">
                  <h2 className="text-[16.5px] font-bold leading-tight">Você já faz parte do clube de fidelidade?</h2>
                  <p className={cn('mt-1 text-[13px] leading-snug', NIGHT.muted)}>A cada {carimbos(loyalty.stampsNeeded)} você ganha {loyalty.rewardLabel}.</p>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <button type="button" onClick={() => setJoin('existing')} data-testid="club-yes" className="h-12 rounded-2xl bg-[var(--menu-accent)] text-[14px] font-bold text-c-on-accent active:scale-[0.98] transition">Sim, já participo</button>
                <button type="button" onClick={() => setJoin('new')} data-testid="club-no" className="h-12 rounded-2xl border border-c-line2 text-[14px] font-semibold text-c-text active:scale-[0.98] transition">Ainda não</button>
              </div>
            </div>
          </Card>
        )}

        {loyalty && !card && !loyalty.canJoin && loyalty.tab?.linked && (
          <Card label="Clube de fidelidade">
            <h2 className="text-[16px] font-bold leading-tight">Seu cartão de carimbos</h2>
            <p className={cn('mt-1.5 text-[13px] leading-snug', NIGHT.muted)}>Esta comanda está ligada a um cartão, mas este celular não o mostra. Para ver os carimbos aqui, peça ao atendente para liberar.</p>
          </Card>
        )}

        {loyalty && !card && !loyalty.canJoin && !loyalty.tab && (
          <Card label="Clube de fidelidade">
            <h2 className="text-[16px] font-bold leading-tight">Clube de fidelidade</h2>
            <p className={cn('mt-1.5 text-[13px] leading-snug', NIGHT.muted)}>Faça seu primeiro pedido para entrar no clube e ganhar {loyalty.rewardLabel}.</p>
          </Card>
        )}

        {!loyalty && (
          <Card label="Clube de fidelidade">
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-c-chip text-c-muted"><Gift className="size-5" strokeWidth={1.8} aria-hidden /></span>
              <div className="min-w-0">
                <h2 className="text-[15.5px] font-bold leading-tight">Clube de fidelidade</h2>
                <p className={cn('mt-1 text-[13px] leading-snug', NIGHT.muted)}>{hasTable ? 'Esta casa ainda não tem clube de fidelidade.' : 'Leia o QR code da sua mesa para ver seus pontos ou entrar no clube, se a casa tiver.'}</p>
              </div>
            </div>
          </Card>
        )}

        {/* Aparência */}
        <Card label="Aparência">
          <h2 className="text-[15.5px] font-bold leading-tight">Aparência</h2>
          <p className={cn('mt-1 text-[13px] leading-snug', NIGHT.muted)}>Vale só neste celular. “Automático” acompanha o tema do aparelho.</p>
          <div role="radiogroup" aria-label="Tema do cardápio" className="mt-3.5 grid grid-cols-3 gap-1.5 rounded-2xl bg-c-inset p-1">
            {THEMES.map((t) => {
              const on = theme.choice === t.id
              return (
                <button
                  key={t.id} type="button" role="radio" aria-checked={on} onClick={() => theme.setChoice(t.id)} data-testid={`theme-${t.id.toLowerCase()}`}
                  className={cn('flex h-10 items-center justify-center gap-1.5 rounded-xl text-[12.5px] transition', on ? 'bg-c-card font-bold text-c-text shadow-[var(--c-shadow)] ring-1 ring-c-line2' : 'font-medium text-c-muted')}
                >
                  {on ? <Check className="size-4" strokeWidth={2.4} aria-hidden /> : t.icon}{t.label}
                </button>
              )
            })}
          </div>
        </Card>

        {/* Informações */}
        <Card label="Informações">
          <dl className="flex flex-col gap-2.5 text-[13.5px]">
            <div className="flex items-baseline justify-between gap-4"><dt className={NIGHT.muted}>Casa</dt><dd className="min-w-0 truncate font-semibold">{company.name}</dd></div>
            {tableNumber && <div className="flex items-baseline justify-between gap-4"><dt className={NIGHT.muted}>Mesa</dt><dd className="font-semibold">{tableNumber}</dd></div>}
            {display && <div className="flex items-baseline justify-between gap-4"><dt className={NIGHT.muted}>Pedindo como</dt><dd className="min-w-0 truncate font-semibold">{state?.me?.name || customerName}</dd></div>}
          </dl>
        </Card>
      </div>

      {join && loyalty && (
        <JoinSheet mode={join} loyalty={loyalty} businessName={company.name} initialName={state?.me?.name ?? customerName} onJoin={onLoyaltyJoin} onClose={() => setJoin(null)} />
      )}
    </div>
  )
}
