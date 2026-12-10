import { useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, ChevronLeft, Plus, UserRound } from 'lucide-react'
import type { Diners } from './identity'
import { cn } from './ui/cn'
import { NIGHT } from './ui/night'
import { useKeyboardViewport } from './ui/useKeyboardViewport'

type Props = {
  businessName: string
  tableNumber: string | null
  /** true = a comanda ainda não existe (este celular é o primeiro a entrar); false = a mesa já está aberta. */
  openingTab: boolean
  /** Nome que este aparelho já usou antes (preenche o primeiro campo). */
  savedName: string
  /** Quem já está à mesa (um nome por pessoa). Com a mesa já aberta e gente com nome, a 1ª pergunta é "você é uma destas pessoas, ou é uma nova?". */
  people?: string[]
  /** Os nomes que o servidor já tem para ESTE celular (ex.: a página foi reaberta e o aparelho esqueceu): dá para continuar com um toque. */
  meDiners?: string[]
  onComplete: (r: { diners: Diners }) => void
}


const fade = { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 }, transition: { duration: 0.28, ease: 'easeOut' as const } }

/**
 * Entrada na mesa: é a PRIMEIRA tela da visita (antes do Início), uma vez por visita. Não pergunta "quantas pessoas":
 *   - já há alguém com nome na mesa (ou este celular já estava nela) → "Você é uma destas pessoas?": um toque no próprio nome
 *     entra como ela; "Sou uma pessoa nova" abre o campo de nome;
 *   - ninguém ainda → só o campo "Como podemos te chamar?".
 * Quem pede por mais gente no mesmo celular usa "+ Outra pessoa" dentro do app ("para quem é?" a cada item).
 * O cardápio é um só (lista com fotos + Feed de cada produto).
 */
type Step = 'who' | 'name'

/** Mesma ideia do servidor (memberKeys.ts): "Maria", "maria " e "MÁRIA" são a mesma pessoa. */
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

export function EntryFlow(p: Props) {
  const meKeys = new Set((p.meDiners ?? []).map(norm))
  // Quem este celular já é (se o servidor sabe) fica no botão "Continuar como…"; os outros nomes formam a lista.
  const others = (p.people ?? []).filter((n) => !meKeys.has(norm(n)))
  const hasMe = (p.meDiners ?? []).length > 0
  const canAsk = !p.openingTab && (others.length > 0 || hasMe)
  const [step, setStep] = useState<Step>(canAsk ? 'who' : 'name')
  const cameFromWho = canAsk
  const [name, setName] = useState(p.savedName.trim())
  const [dupName, setDupName] = useState<string | null>(null)

  const keyboard = useKeyboardViewport()
  const trimmed = name.trim()
  const namesOk = !!trimmed

  const onTable = new Set((p.people ?? []).map(norm))
  function submitNames() {
    if (!namesOk) return
    // Um nome que já é de alguém da mesa: a cozinha e a conta não conseguiriam separar.
    if (!p.openingTab && onTable.has(norm(trimmed))) { setDupName(trimmed); return }
    setDupName(null)
    p.onComplete({ diners: { party: 1, names: [trimmed] } })
  }

  const pick = (list: string[]) => p.onComplete({ diners: { party: list.length, names: list } })

  return createPortal(
    <motion.div
      data-no-swipe
      role="dialog"
      aria-modal="true"
      aria-label="Boas-vindas"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.45, ease: 'easeInOut' }}
      className={cn('fixed left-0 right-0 z-[110] overflow-y-auto', NIGHT.page, !keyboard && 'inset-y-0')}
      // com o teclado aberto, a tela se encaixa só na área visível (acima do teclado)
      style={{ touchAction: 'pan-y', ...(keyboard ? { top: keyboard.top, height: keyboard.height } : {}) }}
    >
      <div className={cn('mx-auto max-w-[480px] min-h-full flex flex-col px-5 pt-[calc(env(safe-area-inset-top)+16px)]', keyboard ? 'pb-3' : 'pb-[calc(env(safe-area-inset-bottom)+20px)]')}>
        <div className="flex items-center justify-between h-10">
          {step === 'name' && cameFromWho ? (
            <button onClick={() => { setDupName(null); setStep('who') }} className="-ml-1 h-10 pl-1 pr-3 rounded-full text-[13.5px] font-medium text-[#A39C94] flex items-center gap-1 active:scale-95 transition">
              <ChevronLeft className="w-5 h-5" strokeWidth={1.7} /> Voltar
            </button>
          ) : <span className="text-[17px] font-bold tracking-tight truncate max-w-[65%]">{p.businessName}</span>}
          {p.tableNumber && <span className="rounded-full bg-[#1A1816] border border-[#2A2724] px-3 py-1.5 text-[12px] font-semibold">Mesa {p.tableNumber}</span>}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {step === 'who' ? (
            <motion.div key="who" {...fade} className="flex-1 flex flex-col">
              <div className="mt-8">
                <h1 className="text-[28px] leading-[1.1] font-bold tracking-tight">Você é uma destas pessoas da mesa?</h1>
                <p className={cn('mt-2 text-[14px] leading-relaxed', NIGHT.muted)}>
                  {hasMe ? 'Este celular já está na mesa. Continue de onde parou ou escolha outra pessoa.' : 'Toque no seu nome. Se você acabou de chegar, escolha "Sou uma pessoa nova".'}
                </p>
              </div>
              <div className="mt-6 flex flex-col gap-2.5">
                {hasMe && (
                  <button type="button" onClick={() => pick(p.meDiners!)} className={cn(NIGHT.cta, 'w-full cta-nudge')}>
                    Continuar como {(p.meDiners ?? []).join(' e ')} <ArrowRight className="w-4 h-4" strokeWidth={2.2} />
                  </button>
                )}
                {others.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => pick([n])}
                    className="w-full h-14 px-4 rounded-2xl border border-[#2A2724] bg-[#1A1816] flex items-center gap-3 text-left active:scale-[0.98] active:border-[color:var(--menu-accent)] transition"
                  >
                    <span className="w-8 h-8 rounded-full bg-[#2A2724] grid place-items-center text-[13px] font-bold text-[color:var(--menu-accent)]" aria-hidden>{n.trim().charAt(0).toLocaleUpperCase('pt-BR')}</span>
                    <span className="flex-1 min-w-0 truncate text-[16px] font-semibold">{n}</span>
                  </button>
                ))}
                {/* logo depois dos nomes que já estão na mesa, na mesma lista */}
                <button
                  type="button"
                  onClick={() => setStep('name')}
                  className="w-full h-14 px-4 rounded-2xl border border-dashed border-[#3A352F] flex items-center gap-3 text-left text-[#F5F1EC] active:scale-[0.98] transition"
                >
                  <span className="w-8 h-8 rounded-full bg-[color:var(--menu-accent)]/15 grid place-items-center text-[color:var(--menu-accent)]" aria-hidden><UserRound className="w-4 h-4" strokeWidth={2} /></span>
                  <span className="flex-1 min-w-0 truncate text-[16px] font-semibold">Sou uma pessoa nova</span>
                  <Plus className="w-4 h-4 text-[color:var(--menu-accent)]" strokeWidth={2.2} aria-hidden />
                </button>
              </div>
            </motion.div>
          ) : (
            <motion.form key="name" {...fade} onSubmit={(e) => { e.preventDefault(); submitNames() }} className="flex-1 flex flex-col">
              <div className={keyboard ? 'mt-4' : 'mt-10'}>
                <h1 className="text-[28px] leading-[1.1] font-bold tracking-tight">Como podemos te chamar?</h1>
                <p className={cn('mt-2 text-[14px] leading-relaxed', NIGHT.muted)}>Seu nome ajuda a equipe a saber de quem é cada pedido da mesa.</p>
              </div>
              <div className={cn(keyboard ? 'mt-4' : 'mt-8', 'flex flex-col gap-3')}>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => { setDupName(null); setName(e.target.value) }}
                  placeholder="Seu nome"
                  aria-label="Seu nome"
                  autoFocus
                  autoComplete="given-name"
                  maxLength={40}
                  enterKeyHint="go"
                  className="w-full h-14 px-5 rounded-2xl border border-[#2A2724] bg-[#1A1816] text-[16px] text-[#F5F1EC] placeholder:text-[#6F6860] outline-none focus:border-[color:var(--menu-accent)] transition"
                />
                {dupName && (
                  <p role="alert" className="px-2 text-[13px] leading-relaxed text-[#ffb4a8]">
                    Já tem alguém chamado {dupName} nesta mesa. Se é você, volte e toque no seu nome. Se é outra pessoa, acrescente uma letra (ex.: {dupName} S.).
                  </p>
                )}
              </div>
              {/* o botão acompanha o teclado: fica sempre visível logo acima dele e chama o clique quando os nomes estão preenchidos */}
              <div className="mt-auto sticky bottom-0 -mx-5 px-5 pt-5 pb-1 bg-gradient-to-t from-[#0F0E0D] via-[#0F0E0D] to-[#0F0E0D]/0">
                <button type="submit" disabled={!namesOk} className={cn(NIGHT.cta, 'w-full', namesOk && 'cta-nudge')}>
                  Ver o cardápio <ArrowRight className="w-4 h-4" strokeWidth={2.2} />
                </button>
              </div>
            </motion.form>
          )}
        </AnimatePresence>
      </div>
    </motion.div>,
    document.body,
  )
}
