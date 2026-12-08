/**
 * Moldura das telas de entrada do restaurante (Entrar, primeiro acesso, criar senha): painel escuro de café à esquerda
 * e o formulário à direita. No celular o painel vira uma faixa curta no topo.
 */
import { Eye, EyeOff } from 'lucide-react'
import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { cx } from '../../panel/ui'
import type { TenantInfo } from '../types'
import { BrandMark } from './brandTheme'

const WHATS = '(21) 98494-7929'
const WHATS_URL = 'https://wa.me/5521984947929'

export function AuthShell({ tenant, title, subtitle, children, below }: { tenant: TenantInfo; title: string; subtitle?: string; children: ReactNode; below?: ReactNode }) {
  return (
    <div className="grid min-h-dvh gap-5 p-3 sm:p-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      {/* Painel de café. As cores são fixas (e não as variáveis do tema): ele tem que ser escuro em qualquer tema. */}
      <aside
        className="relative flex flex-col justify-between overflow-hidden rounded-[28px] p-6 text-white lg:min-h-[calc(100dvh-2.5rem)] lg:rounded-[32px] lg:p-10"
        style={{ background: 'radial-gradient(520px 420px at 78% 12%, color-mix(in srgb, var(--color-accent) 42%, transparent), transparent 62%), linear-gradient(160deg, #2b1a10 0%, #150d08 50%, #0b0705 100%)' }}
      >
        <div className="flex items-center gap-3.5">
          <BrandMark name={tenant.name} className="size-12 !rounded-2xl lg:size-14" />
          <div className="min-w-0 leading-tight"><p className="truncate text-xl font-bold">{tenant.name}</p><p className="text-[15px] text-white/75">Painel da casa · MeetCoffe</p></div>
        </div>
        <div className="mt-7 lg:mt-0">
          <p className="text-[32px] font-bold leading-[1.05] tracking-tight lg:text-[54px]">Tudo da casa,<br />num lugar só.</p>
          <p className="mt-3 max-w-md text-[16px] leading-relaxed text-white/75 max-lg:hidden lg:mt-5 lg:text-lg">Pedidos chegando ao vivo, mesas, caixa e estoque. Feito para o tablet do balcão e o celular do dono.</p>
        </div>
        <p className="text-sm text-white/65 max-lg:hidden">UP-VO · suporte pelo WhatsApp <a href={WHATS_URL} className="underline underline-offset-2 hover:text-white">{WHATS}</a></p>
      </aside>

      <main className="flex items-center justify-center px-2 py-6 sm:px-6 lg:py-10">
        <div className="w-full max-w-[480px]">
          <h1 className="text-[34px] font-bold leading-tight tracking-tight lg:text-[38px]">{title}</h1>
          {subtitle && <p className="mt-1.5 text-base text-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
          {below}
          <p className="mt-8 text-center text-sm text-muted lg:hidden">UP-VO · suporte pelo WhatsApp <a href={WHATS_URL} className="font-semibold underline underline-offset-2">{WHATS}</a></p>
        </div>
      </main>
    </div>
  )
}

/** Vários campos num cartão só, separados por uma linha (o rótulo pequeno em cima de cada um), como nos ajustes do celular. */
export const FieldGroup = ({ children }: { children: ReactNode }) => (
  <div className="divide-y divide-line overflow-hidden rounded-[22px] bg-card shadow-[var(--adm-shadow)] focus-within:ring-2 focus-within:ring-ink">{children}</div>
)

/** Um campo de dentro do `FieldGroup`. Senha ganha o olhinho para mostrar o que foi digitado (muita gente erra a senha no tablet). */
export function GroupField({ label, hint, password, className, ...input }: { label: string; hint?: string; password?: boolean } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  const [shown, setShown] = useState(false)
  return (
    <div className={cx('flex items-center gap-2 px-5 py-2.5', className)}>
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-[13px] font-semibold text-muted">{label}</label>
        <input id={id} {...input} type={password && shown ? 'text' : input.type} className="bare-input block min-h-9 w-full bg-transparent text-[17px] text-ink outline-none placeholder:text-muted/60" />
        {hint && <p className="pb-0.5 text-[13px] text-muted">{hint}</p>}
      </div>
      {password && (
        <button type="button" onClick={() => setShown((v) => !v)} aria-pressed={shown} aria-label={shown ? 'Esconder a senha' : 'Mostrar a senha'} className="grid size-11 shrink-0 place-items-center rounded-xl text-muted hover:bg-soft hover:text-ink">
          {shown ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
        </button>
      )}
    </div>
  )
}
