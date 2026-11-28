import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, Check, ChevronLeft, Minus, Plus } from 'lucide-react'
import type { Diners, MenuView } from './identity'
import { cn } from './ui/cn'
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
  /** Quem já está declarado neste celular nesta visita; se houver, a entrada não pergunta de novo. */
  currentDiners: Diners | null
  /** Formato já escolhido por este celular nesta comanda; se houver, a entrada não pergunta de novo. */
  currentView: MenuView | null
  onComplete: (r: { diners: Diners; view: MenuView }) => void
}

/** Até quantas pessoas o celular pergunta o nome de cada uma ("para quem é?"). Mesa maior: cada um pede pelo próprio celular. */
export const MAX_NAMED = 6
const MAX_PARTY = 20

/** Ilustração do FEED: celular com foto grande, categorias no topo, nome/preço e botão de adicionar. */
function FeedIllustration() {
  return (
    <svg viewBox="0 0 120 104" fill="none" aria-hidden className="w-full h-full">
      <rect x="33" y="3" width="54" height="98" rx="11" stroke="currentColor" strokeWidth="2.2" />
      <rect x="38" y="9" width="44" height="86" rx="7" fill="currentColor" fillOpacity=".12" />
      <rect x="41" y="13" width="15" height="5" rx="2.5" fill="currentColor" fillOpacity=".6" />
      <rect x="59" y="13" width="15" height="5" rx="2.5" fill="currentColor" fillOpacity=".25" />
      <circle cx="60" cy="44" r="15" stroke="currentColor" strokeWidth="2" />
      <circle cx="60" cy="44" r="8" fill="currentColor" fillOpacity=".35" />
      <path d="M55 22c-2 -3 2 -4 0 -7M61 22c-2 -3 2 -4 0 -7M67 22c-2 -3 2 -4 0 -7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity=".55" />
      <rect x="42" y="68" width="27" height="4.5" rx="2.25" fill="currentColor" />
      <rect x="42" y="76" width="18" height="3" rx="1.5" fill="currentColor" fillOpacity=".5" />
      <circle cx="74" cy="82" r="6" stroke="currentColor" strokeWidth="1.8" />
      <path d="M74 79.2v5.6M71.2 82h5.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="92" cy="40" r="1.8" fill="currentColor" fillOpacity=".7" />
      <circle cx="92" cy="48" r="1.8" fill="currentColor" fillOpacity=".35" />
      <circle cx="92" cy="56" r="1.8" fill="currentColor" fillOpacity=".35" />
    </svg>
  )
}

/** Ilustração da LISTA: folha com linhas — foto pequena, nome, descrição e preço. */
function ListIllustration() {
  return (
    <svg viewBox="0 0 120 104" fill="none" aria-hidden className="w-full h-full">
      <rect x="14" y="3" width="92" height="98" rx="12" stroke="currentColor" strokeWidth="2.2" />
      <rect x="22" y="12" width="34" height="5" rx="2.5" fill="currentColor" fillOpacity=".6" />
      {[26, 50, 74].map((y, i) => (
        <g key={y}>
          <rect x="22" y={y} width="20" height="20" rx="5" fill="currentColor" fillOpacity=".3" />
          <rect x="48" y={y + 3} width={i === 1 ? 24 : 30} height="4" rx="2" fill="currentColor" />
          <rect x="48" y={y + 10} width="22" height="3" rx="1.5" fill="currentColor" fillOpacity=".45" />
          <rect x="82" y={y + 6} width="16" height="7" rx="3.5" fill="currentColor" fillOpacity=".7" />
          {i < 2 && <path d={`M22 ${y + 23}H98`} stroke="currentColor" strokeOpacity=".16" strokeWidth="1.2" />}
        </g>
      ))}
    </svg>
  )
}

const OPTIONS: { id: MenuView; title: string; text: string; Art: () => ReactNode }[] = [
  {
    id: 'feed', title: 'Feed', Art: FeedIllustration,
    text: 'Explore nosso cardápio visual com fotos, vídeos e detalhes de cada produto, como se estivesse conhecendo pessoalmente o que vai consumir.',
  },
  {
    id: 'list', title: 'Lista', Art: ListIllustration,
    text: 'Prefere praticidade? Visualize todos os produtos em uma lista organizada, com informações e preços de maneira rápida e objetiva.',
  },
]

const fade = { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 }, transition: { duration: 0.28, ease: 'easeOut' as const } }

/**
 * Entrada na mesa, uma vez por visita:
 *   1. "Quantas pessoas estão na mesa?" (ou, se a mesa já estava aberta, "quantas pedem por este celular?");
 *   2. o nome de cada uma (2 a 6 pessoas) — depois o app pergunta "para quem é?" a cada item;
 *   3. "Como deseja visualizar nosso cardápio?" — Feed ou Lista.
 */
type Step = 'party' | 'names' | 'view'

export function EntryFlow(p: Props) {
  const steps: Step[] = [...(p.currentDiners ? [] : (['party', 'names'] as Step[])), ...(p.currentView ? [] : (['view'] as Step[]))]
  const [at, setAt] = useState(0)
  const step = steps[at] ?? 'view'
  const [party, setParty] = useState(p.currentDiners?.party ?? (p.openingTab ? 2 : 1))
  const [names, setNames] = useState<string[]>(() => {
    const first = p.savedName.trim()
    return Array.from({ length: MAX_NAMED }, (_, i) => (i === 0 ? first : ''))
  })
  const [view, setView] = useState<MenuView | null>(p.currentView)
  const [dupName, setDupName] = useState(false)

  const keyboard = useKeyboardViewport()
  const named = party >= 2 && party <= MAX_NAMED
  const shown = named ? names.slice(0, party) : names.slice(0, 1)
  const trimmed = shown.map((n) => n.trim())
  const namesOk = trimmed.every(Boolean)

  const finish = (v: MenuView) => p.onComplete({ diners: { party, names: trimmed }, view: v })

  function submitNames() {
    if (!namesOk) return
    if (new Set(trimmed.map((n) => n.toLocaleLowerCase('pt-BR'))).size !== trimmed.length) { setDupName(true); return }
    setDupName(false)
    if (at + 1 < steps.length) setAt(at + 1)
    else finish(p.currentView ?? 'feed')
  }

  function confirmView() {
    if (!view) return
    if (p.currentDiners) p.onComplete({ diners: p.currentDiners, view })
    else finish(view)
  }

  const back = at > 0 ? () => setAt(at - 1) : null
  const backLabel = step === 'names' ? 'Pessoas' : step === 'view' && !p.currentDiners ? (named ? 'Nomes' : 'Nome') : ''

  return createPortal(
    <motion.div
      data-no-swipe
      role="dialog"
      aria-modal="true"
      aria-label="Boas-vindas"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.45, ease: 'easeInOut' }}
      className={cn('fixed left-0 right-0 z-[110] bg-white text-[#1f1a14] overflow-y-auto', !keyboard && 'inset-y-0')}
      // com o teclado aberto, a tela se encaixa só na área visível (acima do teclado)
      style={{ touchAction: 'pan-y', ...(keyboard ? { top: keyboard.top, height: keyboard.height } : {}) }}
    >
      <div className={cn('mx-auto max-w-[480px] min-h-full flex flex-col px-5 pt-[calc(env(safe-area-inset-top)+16px)]', keyboard ? 'pb-3' : 'pb-[calc(env(safe-area-inset-bottom)+20px)]')}>
        <div className="flex items-center justify-between h-10">
          {back ? (
            <button onClick={back} className="-ml-1 h-10 pl-1 pr-3 rounded-full text-[13.5px] font-medium text-[#1f1a14]/70 flex items-center gap-1 active:scale-95 transition">
              <ChevronLeft className="w-5 h-5" strokeWidth={1.7} /> {backLabel}
            </button>
          ) : <span className="text-[17px] font-bold tracking-tight">{p.businessName}</span>}
          {p.tableNumber && <span className="rounded-full bg-[#F5F1E8] px-3 py-1.5 text-[12px] font-semibold">Mesa {p.tableNumber}</span>}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {step === 'party' ? (
            <motion.form key="party" {...fade} onSubmit={(e) => { e.preventDefault(); setAt(at + 1) }} className="flex-1 flex flex-col">
              <div className="mt-10">
                <h1 className="text-[28px] leading-[1.1] font-bold tracking-tight">{p.openingTab ? 'Quantas pessoas estão na mesa?' : 'Quantas pessoas vão pedir por este celular?'}</h1>
                <p className="mt-2 text-[14px] leading-relaxed text-[#1f1a14]/60">
                  {p.openingTab
                    ? 'Conte você também. Se todos pedem por este celular, vamos anotar o nome de cada um para a cozinha saber para quem é cada item.'
                    : 'Se for só você, deixe em 1. Com mais gente no mesmo celular, anotamos o nome de cada um.'}
                </p>
              </div>
              <div className="mt-10 flex items-center justify-center gap-7" role="group" aria-label="Número de pessoas">
                <button type="button" aria-label="Menos uma pessoa" disabled={party <= 1} onClick={() => setParty((n) => Math.max(1, n - 1))} className="w-14 h-14 rounded-full border border-[#1f1a14]/20 grid place-items-center active:scale-90 transition disabled:opacity-30"><Minus className="w-5 h-5" strokeWidth={1.8} /></button>
                <span className="min-w-[2.2ch] text-center text-[64px] leading-none font-bold tabular-nums" aria-live="polite">{party}</span>
                <button type="button" aria-label="Mais uma pessoa" disabled={party >= MAX_PARTY} onClick={() => setParty((n) => Math.min(MAX_PARTY, n + 1))} className="w-14 h-14 rounded-full border border-[#1f1a14]/20 grid place-items-center active:scale-90 transition disabled:opacity-30"><Plus className="w-5 h-5" strokeWidth={1.8} /></button>
              </div>
              <p className="mt-5 text-center text-[13px] text-[#1f1a14]/55 min-h-[1.25rem]">
                {party === 1 ? 'Só você.' : party <= MAX_NAMED ? `${party} pessoas.` : `${party} pessoas. Cada um pode pedir pelo próprio celular.`}
              </p>
              <div className="mt-auto pt-8">
                <button type="submit" className="w-full h-14 rounded-full bg-[#1f1a14] text-white text-[14.5px] font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition cta-nudge">
                  Continuar <ArrowRight className="w-4 h-4" strokeWidth={2.2} />
                </button>
              </div>
            </motion.form>
          ) : step === 'names' ? (
            <motion.form key="names" {...fade} onSubmit={(e) => { e.preventDefault(); submitNames() }} className="flex-1 flex flex-col">
              <div className={keyboard ? 'mt-4' : 'mt-10'}>
                <h1 className="text-[28px] leading-[1.1] font-bold tracking-tight">{named ? 'Quem está na mesa?' : 'Como podemos te chamar?'}</h1>
                <p className="mt-2 text-[14px] leading-relaxed text-[#1f1a14]/60">
                  {named ? 'A cozinha vai saber para quem é cada pedido, e a conta fica certa para cada um.' : 'Seu nome ajuda a equipe a saber de quem é cada pedido da mesa.'}
                </p>
              </div>
              <div className={cn(keyboard ? 'mt-4' : 'mt-8', 'flex flex-col gap-3')}>
                {shown.map((v, i) => (
                  <input
                    key={i}
                    type="text"
                    value={v}
                    onChange={(e) => { setDupName(false); setNames((all) => all.map((x, j) => (j === i ? e.target.value : x))) }}
                    placeholder={named ? `Nome da pessoa ${i + 1}` : 'Seu nome'}
                    aria-label={named ? `Nome da pessoa ${i + 1}` : 'Seu nome'}
                    autoFocus={i === Math.max(0, shown.findIndex((x) => !x.trim()))}
                    autoComplete={i === 0 ? 'given-name' : 'off'}
                    maxLength={40}
                    enterKeyHint={i === shown.length - 1 ? 'go' : 'next'}
                    className="w-full h-14 px-5 rounded-full border border-[#1f1a14]/15 bg-white text-[16px] outline-none focus:border-[#1f1a14] transition shadow-[0_10px_28px_-18px_rgba(31,26,20,0.4)]"
                  />
                ))}
                {dupName && <p role="alert" className="px-2 text-[13px] text-[#b3261e]">Use um nome diferente para cada pessoa, senão a cozinha não consegue separar.</p>}
              </div>
              {/* o botão acompanha o teclado: fica sempre visível logo acima dele e chama o clique quando os nomes estão preenchidos */}
              <div className="mt-auto sticky bottom-0 -mx-5 px-5 pt-5 pb-1 bg-gradient-to-t from-white via-white to-white/0">
                <button
                  type="submit"
                  disabled={!namesOk}
                  className={cn(
                    'w-full h-14 rounded-full bg-[#1f1a14] text-white text-[14.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed active:scale-[0.98] transition',
                    namesOk && 'cta-nudge',
                  )}
                >
                  {at + 1 < steps.length ? 'Continuar' : 'Ver o cardápio'} <ArrowRight className="w-4 h-4" strokeWidth={2.2} />
                </button>
              </div>
            </motion.form>
          ) : (
            <motion.div key="view" {...fade} className="flex-1 flex flex-col">
              <div className="mt-8">
                <h1 className="text-[28px] leading-[1.1] font-bold tracking-tight">Como deseja visualizar nosso cardápio?</h1>
                <p className="mt-2 text-[14px] text-[#1f1a14]/60">Escolha o jeito que for mais confortável para você{(p.currentDiners?.names[0] ?? trimmed[0]) ? `, ${(p.currentDiners?.names[0] ?? trimmed[0]!).split(' ')[0]}` : ''}.</p>
              </div>

              <div role="radiogroup" aria-label="Formato do cardápio" className="mt-7 grid grid-cols-2 gap-4">
                {OPTIONS.map(({ id, title, text, Art }, i) => {
                  const active = view === id
                  return (
                    <motion.button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      initial={{ opacity: 0, scale: 0.92 }}
                      animate={{ opacity: 1, scale: active ? 1.03 : 1 }}
                      transition={{ type: 'spring', stiffness: 300, damping: 22, delay: active ? 0 : 0.06 * i }}
                      whileTap={{ scale: 0.96 }}
                      onClick={() => setView(id)}
                      className={cn(
                        'relative min-h-[272px] rounded-[30px] px-3.5 pt-5 pb-4 flex flex-col items-center gap-3 text-center border transition-colors',
                        active
                          ? 'bg-[#1f1a14] text-white border-[#1f1a14] shadow-[0_18px_36px_-14px_rgba(31,26,20,0.65)]'
                          : 'bg-white text-[#1f1a14] border-[#1f1a14]/10 shadow-[0_10px_28px_-14px_rgba(31,26,20,0.35)] hover:border-[#1f1a14]/30',
                      )}
                    >
                      <div className="w-[104px] h-[90px] flex-shrink-0"><Art /></div>
                      <span className="text-[19px] font-bold tracking-tight">{title}</span>
                      <span className={cn('text-[12px] leading-snug', active ? 'text-white/75' : 'text-[#1f1a14]/60')}>{text}</span>
                      <AnimatePresence>
                        {active && (
                          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} className="absolute top-3 right-3 w-6 h-6 rounded-full bg-white text-[#1f1a14] grid place-items-center">
                            <Check className="w-3.5 h-3.5" strokeWidth={2.6} />
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </motion.button>
                  )
                })}
              </div>

              <div className="mt-auto pt-8">
                <button
                  onClick={confirmView}
                  disabled={!view}
                  className="w-full h-14 rounded-full bg-[#1f1a14] text-white text-[14.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed active:scale-[0.98] transition"
                >
                  {view ? `Ver cardápio em ${view === 'feed' ? 'Feed' : 'Lista'}` : 'Escolha uma opção para continuar'}
                </button>
                <p className="mt-3 text-center text-[11.5px] text-[#1f1a14]/45">Você escolhe uma vez por visita.</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>,
    document.body,
  )
}
