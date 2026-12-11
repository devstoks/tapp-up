/**
 * Escolher o CARGO de quem entra no painel: Balcão, Garçom, Cozinha ou Dono. Usado ao criar a conta (Equipe e primeiros passos)
 * e ao trocar o cargo de alguém depois. O cargo decide o que a pessoa vê e quais avisos recebe (controle de fluxo por área).
 */
import { BriefcaseBusiness, ChefHat, ConciergeBell, ShieldCheck, Store, type LucideIcon } from 'lucide-react'
import { useId } from 'react'
import { cx } from '../../panel/ui'
import type { CompanyRole, StaffPosition } from '../types'
import { POSITION_HELP, POSITION_LABEL } from './kit'

export type Access = { role: CompanyRole; position: StaffPosition | null }
type Key = StaffPosition | 'OWNER'

const OPTIONS: { key: Key; title: string; help: string; icon: LucideIcon }[] = [
  { key: 'COUNTER', title: POSITION_LABEL.COUNTER, help: POSITION_HELP.COUNTER, icon: Store },
  { key: 'WAITER', title: POSITION_LABEL.WAITER, help: POSITION_HELP.WAITER, icon: ConciergeBell },
  { key: 'KITCHEN', title: POSITION_LABEL.KITCHEN, help: POSITION_HELP.KITCHEN, icon: ChefHat },
  { key: 'MANAGER', title: POSITION_LABEL.MANAGER, help: POSITION_HELP.MANAGER, icon: BriefcaseBusiness },
  { key: 'OWNER', title: 'Dono', help: 'Mexe em tudo, inclusive na equipe, nos ajustes e nos relatórios.', icon: ShieldCheck },
]

export const accessKey = (a: Access): Key => (a.role === 'OWNER' ? 'OWNER' : a.position ?? 'COUNTER')
export const accessFrom = (k: Key): Access => (k === 'OWNER' ? { role: 'OWNER', position: null } : { role: 'STAFF', position: k })
/** O corpo que a API espera ao criar ou editar a conta. */
export const accessBody = (a: Access) => (a.role === 'OWNER' ? { role: 'OWNER' as const } : { role: 'STAFF' as const, position: a.position ?? 'COUNTER' })

export function PositionPicker({ value, onChange, label = 'Cargo', allowOwner = true, disabledKeys = [] }: { value: Access; onChange: (a: Access) => void; label?: string; allowOwner?: boolean; disabledKeys?: Key[] }) {
  const name = useId()
  const current = accessKey(value)
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-semibold">{label}</legend>
      <div role="radiogroup" aria-label={label} className="grid gap-2 sm:grid-cols-2">
        {OPTIONS.filter((o) => allowOwner || o.key !== 'OWNER').map((o) => {
          const on = current === o.key
          const off = disabledKeys.includes(o.key)
          return (
            <label key={o.key} className={cx('flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition', on ? 'border-accent-ink bg-accent-soft/60 ring-1 ring-accent-ink' : 'border-line bg-card hover:bg-soft', off && 'cursor-not-allowed opacity-50')}>
              <input type="radio" name={name} value={o.key} checked={on} disabled={off} onChange={() => onChange(accessFrom(o.key))} className="sr-only" />
              <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl', on ? 'bg-accent-ink text-white' : 'bg-soft text-ink')} aria-hidden><o.icon className="size-[18px]" strokeWidth={1.9} /></span>
              <span className="min-w-0 leading-snug">
                <span className="block text-[15px] font-semibold">{o.title}</span>
                <span className="block text-[13px] text-muted">{o.help}</span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
