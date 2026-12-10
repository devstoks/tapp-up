import { useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, ChevronLeft, Minus, Plus, UserRound } from 'lucide-react'
import type { Diners } from './identity'
import { cn } from './ui/cn'
import { NIGHT } from './ui/night'
import { useKeyboardViewport } from './ui/useKeyboardViewport'

type Props = {
  businessName: string
  tableNumber: string | null
  /**
   * true  = a comanda ainda não existe: o número é o total de pessoas da mesa e vira o "nº de pessoas" da comanda (ticket médio por pessoa).
   * false = a mesa já está aberta (outro celular ou o atendente abriu): só se pergunta quantos pedem por este celular.
   */
  openingTab: boolean
  /** Nome que este aparelho já usou antes (preenche o primeiro campo). */
  savedName: string
  /** Quem já está à mesa (um nome por pessoa). Com a mesa já aberta e gente com nome, a 1ª pergunta é "você é uma destas pessoas, ou é uma nova?". */
  people?: string[]
  /** Os nomes que o servidor já tem para ESTE celular (ex.: a página foi reaberta e o aparelho esqueceu): dá para continuar com um toque. */
  meDiners?: string[]
  onComplete: (r: { diners: Diners }) => void
}

/** Até quantas pessoas o celular pergunta o nome de cada uma ("para quem é?"). Mesa maior: cada um pede pelo próprio celular. */
export const MAX_NAMED = 6
const MAX_PARTY = 20

const fade = { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 }, transition: { duration: 0.28, ease: 'easeOut' as const } }

/**
 * Entrada na mesa: é a PRIMEIRA tela da visita (antes do Início), uma vez por visita:
 *   - mesa ainda livre → "Quantas pessoas estão na mesa?" e o nome de cada uma (2 a 6 pessoas), ou só o seu;
 *   - mesa já aberta e com gente com nome → "Você é uma destas pessoas da mesa?": um toque no próprio nome entra como ela;
 *     "Sou uma pessoa nova" segue para "quantas pessoas vão pedir por este celular?" e os nomes;
 *   - mesa aberta e ninguém com nome → direto em "quantas pessoas vão pedir por este celular?".
 * Depois o app pergunta "para quem é?" a cada item (quando o celular tem 2 ou mais nomes).
 * O cardápio é um só (lista com fotos + Feed de cada produto): não há mais a escolha entre Feed e Lista.
 */
type Step = 'who' | 'party' | 'names'

/** Mesma ideia do servidor (memberKeys.ts): "Maria", "maria " e "MÁRIA" são a mesma pessoa. */
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

export function EntryFlow(p: Props) {
  const meKeys = new Set((p.meDiners ?? []).map(norm))
  // Quem este celular já é (se o servidor sabe) fica no botão "Continuar como…"; os outros nomes formam a lista.
  const others = (p.people ?? []).filter((n) => !meKeys.has(norm(n)))
  const hasMe = (p.meDiners ?? []).length > 0
  const canAsk = !p.openingTab && (others.length > 0 || hasMe)
  const [step, setStep] = useState<Step>(canAsk ? 'who' : 'party')
  const [cameFromWho, setCameFromWho] = useState(canAsk)
  // Começa em 1 (a maioria vai sozinha ou cada um pede pelo próprio celular); quem está em grupo toca em "+".
  const [party, setParty] = useState(1)
  const [names, setNames] = useState<string[]>(() => {
    const first = p.savedName.trim()
    return Array.from({ length: MAX_NAMED }, (_, i) => (i === 0 ? first : ''))
  })
  const [dupName, setDupName] = useState<string | null>(null)

  const keyboard = useKeyboardViewport()
  const named = party >= 2 && party <= MAX_NAMED
  const shown = named ? names.slice(0, party) : names.slice(0, 1)
  const trimmed = shown.map((n) => n.trim())
  const namesOk = trimmed.every(Boolean)

  const onTable = new Set((p.people ?? []).map(norm))
  function submitNames() {
    if (!namesOk) return
    const keys = trimmed.map(norm)
    // Dois nomes iguais no mesmo celular, ou um nome que já é de alguém da mesa: a cozinha e a conta não conseguiriam separar.
    const repeated = trimmed.find((n, i) => keys.indexOf(norm(n)) !== i)
    const taken = p.openingTab ? undefined : trimmed.find((n) => onTable.has(norm(n)))
    if (repeated || taken) { setDupName(repeated ? 'same' : taken!); return }
    setDupName(null)
    p.onComplete({ diners: { party, names: trimmed } })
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
          {step === 'names' ? (
            <button onClick={() => setStep('party')} className="-ml-1 h-10 pl-1 pr-3 rounded-full text-[13.5px] font-medium text-[#A39C94] flex items-center gap-1 active:scale-95 transition">
              <ChevronLeft className="w-5 h-5" strokeWidth={1.7} /> Pessoas
            </button>
          ) : step === 'party' && cameFromWho ? (
            <button onClick={() => setStep('who')} className="-ml-1 h-10 pl-1 pr-3 rounded-full text-[13.5px] font-medium text-[#A39C94] flex items-center gap-1 active:scale-95 transition">
              <ChevronLeft className="w-5 h-5" strokeWidth={1.7} /> Voltar
            </button>
          ) : <span className="text-[17px] font-bold tracking-tight truncate max-w-[65%]">{p.businessName}</span>}
          {p.tableNumber && <span className="rounded-full bg-[#1A1816] border border-[#2A2724] px-3 py-1.5 text-[12px] font-semibold">Mesa {p.tableNumber}</span>}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {step === 'who' ? (
            <motion.div key="who" {...fade} className="flex-1 flex flex-col">
              <div className="mt-10">
                <h1 className="text-[28px] leading-[1.1] font-bold tracking-tight">Você é uma destas pessoas da mesa?</h1>
                <p className={cn('mt-2 text-[14px] leading-relaxed', NIGHT.muted)}>
                  {hasMe ? 'Este celular já está na mesa. Continue de onde parou ou escolha outra pessoa.' : 'Toque no seu nome. Se você acabou de chegar, escolha "Sou uma pessoa nova".'}
                </p>
              </div>
              <div className="mt-8 flex flex-col gap-2.5">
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
              </div>
              <div className="mt-auto pt-8">
                <button
                  type="button"
                  onClick={() => { setParty(1); setStep('party') }}
                  className="w-full h-14 rounded-2xl border border-dashed border-[#3A352F] text-[15px] font-semibold text-[#F5F1EC] flex items-center justify-center gap-2 active:scale-[0.98] transition"
                >
                  <UserRound className="w-4 h-4 text-[color:var(--menu-accent)]" strokeWidth={2} /> Sou uma pessoa nova
                </button>
              </div>
            </motion.div>
          ) : step === 'party' ? (
            <motion.form key="party" {...fade} onSubmit={(e) => { e.preventDefault(); setStep('names') }} className="flex-1 flex flex-col">
              <div className="mt-10">
                <h1 className="text-[28px] leading-[1.1] font-bold tracking-tight">{p.openingTab ? 'Quantas pessoas estão na mesa?' : 'Quantas pessoas vão pedir por este celular?'}</h1>
                <p className={cn('mt-2 text-[14px] leading-relaxed', NIGHT.muted)}>
                  {p.openingTab
                    ? 'Conte você também. Se todos pedem por este celular, vamos anotar o nome de cada um para a cozinha saber para quem é cada item.'
                    : 'Se for só você, deixe em 1. Com mais gente no mesmo celular, anotamos o nome de cada um.'}
                </p>
              </div>
              <div className="mt-10 flex items-center justify-center gap-7" role="group" aria-label="Número de pessoas">
                <button type="button" aria-label="Menos uma pessoa" disabled={party <= 1} onClick={() => setParty((n) => Math.max(1, n - 1))} className="w-14 h-14 rounded-full border border-[#3A352F] bg-[#1A1816] grid place-items-center active:scale-90 transition disabled:opacity-30"><Minus className="w-5 h-5" strokeWidth={1.8} /></button>
                <span className="min-w-[2.2ch] text-center text-[64px] leading-none font-bold tabular-nums" aria-live="polite">{party}</span>
                <button type="button" aria-label="Mais uma pessoa" disabled={party >= MAX_PARTY} onClick={() => setParty((n) => Math.min(MAX_PARTY, n + 1))} className="w-14 h-14 rounded-full border border-[#3A352F] bg-[#1A1816] grid place-items-center active:scale-90 transition disabled:opacity-30"><Plus className="w-5 h-5" strokeWidth={1.8} /></button>
              </div>
              <p className={cn('mt-5 text-center text-[13px] min-h-[1.25rem]', NIGHT.muted)}>
                {party === 1 ? 'Só você.' : party <= MAX_NAMED ? `${party} pessoas.` : `${party} pessoas. Cada um pode pedir pelo próprio celular.`}
              </p>
              <div className="mt-auto pt-8">
                <button type="submit" className={cn(NIGHT.cta, 'w-full cta-nudge')}>
                  Continuar <ArrowRight className="w-4 h-4" strokeWidth={2.2} />
                </button>
              </div>
            </motion.form>
          ) : (
            <motion.form key="names" {...fade} onSubmit={(e) => { e.preventDefault(); submitNames() }} className="flex-1 flex flex-col">
              <div className={keyboard ? 'mt-4' : 'mt-10'}>
                <h1 className="text-[28px] leading-[1.1] font-bold tracking-tight">{named ? 'Quem está na mesa?' : 'Como podemos te chamar?'}</h1>
                <p className={cn('mt-2 text-[14px] leading-relaxed', NIGHT.muted)}>
                  {named ? 'A cozinha vai saber para quem é cada pedido, e a conta fica certa para cada um.' : 'Seu nome ajuda a equipe a saber de quem é cada pedido da mesa.'}
                </p>
              </div>
              <div className={cn(keyboard ? 'mt-4' : 'mt-8', 'flex flex-col gap-3')}>
                {shown.map((v, i) => (
                  <input
                    key={i}
                    type="text"
                    value={v}
                    onChange={(e) => { setDupName(null); setNames((all) => all.map((x, j) => (j === i ? e.target.value : x))) }}
                    placeholder={named ? `Nome da pessoa ${i + 1}` : 'Seu nome'}
                    aria-label={named ? `Nome da pessoa ${i + 1}` : 'Seu nome'}
                    autoFocus={i === Math.max(0, shown.findIndex((x) => !x.trim()))}
                    autoComplete={i === 0 ? 'given-name' : 'off'}
                    maxLength={40}
                    enterKeyHint={i === shown.length - 1 ? 'go' : 'next'}
                    className="w-full h-14 px-5 rounded-2xl border border-[#2A2724] bg-[#1A1816] text-[16px] text-[#F5F1EC] placeholder:text-[#6F6860] outline-none focus:border-[color:var(--menu-accent)] transition"
                  />
                ))}
                {dupName === 'same' && <p role="alert" className="px-2 text-[13px] text-[#ffb4a8]">Use um nome diferente para cada pessoa, senão a cozinha não consegue separar.</p>}
                {dupName && dupName !== 'same' && (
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
