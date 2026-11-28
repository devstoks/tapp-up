import { BellRing, Check, X } from 'lucide-react'
import { cn } from './cn'

type Tone = 'dark' | 'light'

const DARK = 'border-white/30 bg-black/25 backdrop-blur-md text-white'
const LIGHT = 'border-[#1f1a14]/15 bg-white text-[#1f1a14]'

/** "Chamar o garçom", com o sino. Vira "Garçom chamado" (com o visto) enquanto a equipe não atende. */
export function BellPill({ tone, open, busy, onClick }: { tone: Tone; open: boolean; busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || open}
      aria-label={open ? 'Garçom chamado' : 'Chamar o garçom'}
      className={cn('flex-shrink-0 h-10 pl-3 pr-3.5 rounded-full border inline-flex items-center gap-1.5 text-[12.5px] font-medium whitespace-nowrap active:scale-95 transition disabled:opacity-90', tone === 'dark' ? DARK : LIGHT)}
    >
      {open ? <Check className="w-4 h-4" strokeWidth={2.2} aria-hidden /> : <BellRing className="w-4 h-4" strokeWidth={1.8} aria-hidden />}
      {open ? 'Garçom chamado' : 'Chamar o garçom'}
    </button>
  )
}

/** O "X" do canto: sai do cardápio e volta à tela inicial do app. */
export function CloseX({ tone, onClick }: { tone: Tone; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Fechar o cardápio e voltar ao início"
      className={cn('flex-shrink-0 w-10 h-10 rounded-full border grid place-items-center active:scale-90 transition', tone === 'dark' ? DARK : LIGHT)}
    >
      <X className="w-[18px] h-[18px]" strokeWidth={1.8} aria-hidden />
    </button>
  )
}
