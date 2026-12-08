import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, List, Receipt, ShoppingBag, Check, Plus } from 'lucide-react'
import { cn } from './cn'
import { GLASS, BTN_PRIMARY } from './Stage'
import { ProductMeta } from './ProductMeta'

// v2: o tutorial foi refeito (lista, opções, tempo de preparo, comanda); quem já viu a versão antiga vê esta uma vez.
export const TUTORIAL_STORAGE_KEY = 'mc_tutorial_seen_v2'

/* ---------- ilustrações (só decoração: o texto abaixo explica tudo) ---------- */

const PANEL = 'relative w-full h-[148px] rounded-[22px] bg-black/25 border border-white/10 overflow-hidden grid place-items-center'
const CHIP_ON = 'h-8 px-3 rounded-full bg-[#F5F1E8] text-[#1f1a14] text-[11.5px] font-semibold grid place-items-center'
const CHIP_OFF = 'h-8 px-3 rounded-full border border-white/35 text-white text-[11.5px] font-medium grid place-items-center'

function IlluExplore({ still }: { still: boolean }) {
  return (
    <div className={PANEL} aria-hidden>
      <motion.div
        animate={still ? undefined : { y: [0, -9, 0, 9, 0] }}
        transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
        className="w-[92px] h-[92px] rounded-2xl bg-gradient-to-b from-[color-mix(in_srgb,var(--menu-accent)_55%,#000)] to-[color-mix(in_srgb,var(--menu-accent)_20%,#000)] border border-white/15 p-2.5 flex flex-col justify-end gap-1.5 shadow-lg"
      >
        <div className="h-2 w-12 rounded-full bg-white/85" />
        <div className="h-1.5 w-16 rounded-full bg-white/45" />
        <div className="h-2 w-8 rounded-full bg-white/85" />
      </motion.div>
      <ChevronUp className="absolute left-1/2 -translate-x-1/2 top-2 w-5 h-5 text-white/60" strokeWidth={2} />
      <ChevronDown className="absolute left-1/2 -translate-x-1/2 bottom-2 w-5 h-5 text-white/60" strokeWidth={2} />
      <ChevronLeft className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-white/45" strokeWidth={2} />
      <ChevronRight className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-white/45" strokeWidth={2} />
    </div>
  )
}

function IlluViews({ still }: { still: boolean }) {
  return (
    <div className={cn(PANEL, 'content-center gap-3')} aria-hidden>
      <div className="flex gap-1.5 items-center">
        <span className={CHIP_ON}>Todos</span>
        <span className={CHIP_OFF}>Bebidas</span>
        <span className={CHIP_OFF}>Lanches</span>
      </div>
      <div className="flex items-center gap-2">
        <motion.span
          animate={still ? undefined : { boxShadow: ['0 0 0 0 rgba(245,241,232,0.55)', '0 0 0 9px rgba(245,241,232,0)'] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeOut' }}
          className="h-9 pl-3 pr-3.5 rounded-full border border-white/60 bg-white/15 text-white text-[12px] font-semibold inline-flex items-center gap-1.5"
        >
          <List className="w-4 h-4" strokeWidth={2.2} /> Ver em lista
        </motion.span>
      </div>
    </div>
  )
}

function IlluOptions({ still }: { still: boolean }) {
  return (
    <div className={cn(PANEL, 'content-center gap-2')} aria-hidden>
      <div className="w-[210px] flex flex-col gap-1.5">
        {['Croissant de frango', 'Suco de uva'].map((n, i) => (
          <div key={n} className={cn('h-8 px-3 rounded-xl border flex items-center justify-between text-[11.5px] font-medium', i === 0 ? 'border-[#F5F1E8]/80 bg-white/10 text-white' : 'border-white/20 text-white/70')}>
            {n}
            {i === 0 && (
              <motion.span
                initial={still ? false : { scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ delay: 0.3, type: 'spring', stiffness: 380, damping: 18 }}
                className="w-4 h-4 rounded-full bg-[#F5F1E8] text-[#1f1a14] grid place-items-center"
              >
                <Check className="w-3 h-3" strokeWidth={3} />
              </motion.span>
            )}
          </div>
        ))}
      </div>
      <ProductMeta product={{ prep: { min: 30, max: 40 }, serves: { min: 1, max: 2 } }} tone="dark" className="justify-center" />
    </div>
  )
}

function IlluComanda({ still }: { still: boolean }) {
  return (
    <div className={cn(PANEL, 'content-center gap-3')} aria-hidden>
      <div className="flex items-center gap-2">
        <div className="h-11 pl-2.5 pr-5 rounded-full border border-white/50 bg-white/10 text-white text-[12px] font-medium inline-flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-white text-[#1f1a14] grid place-items-center"><Plus className="w-3.5 h-3.5" strokeWidth={2.6} /></span>
          Adicionar à comanda
        </div>
        <div className="relative w-11 h-11 rounded-full border border-white/35 bg-black/30 grid place-items-center text-white">
          <ShoppingBag className="w-[18px] h-[18px]" strokeWidth={1.7} />
          <motion.span
            animate={still ? undefined : { scale: [1, 1.25, 1] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
            className="absolute -top-1 -right-1 w-[18px] h-[18px] rounded-full bg-[#F5F1E8] text-[#1f1a14] text-[10.5px] font-bold grid place-items-center"
          >2</motion.span>
        </div>
      </div>
      <div className="h-9 w-[210px] rounded-full bg-[#F5F1E8] text-[#1f1a14] text-[12px] font-semibold grid place-items-center">Enviar pedido</div>
    </div>
  )
}

const STEPS = ['Recebido', 'Preparando', 'Pronto']
function IlluTrack({ still }: { still: boolean }) {
  return (
    <div className={cn(PANEL, 'content-center gap-3.5')} aria-hidden>
      <div className="flex items-center gap-1.5">
        {STEPS.map((s, i) => (
          <motion.span
            key={s}
            initial={still ? false : { opacity: 0.35 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.25 + i * 0.5, duration: 0.4 }}
            className={cn('h-8 px-2.5 rounded-full text-[11px] font-semibold grid place-items-center', i === 2 ? 'bg-[#F5F1E8] text-[#1f1a14]' : 'bg-white/12 border border-white/25 text-white')}
          >{s}</motion.span>
        ))}
      </div>
      <div className="h-9 px-4 rounded-full bg-[#F5F1E8] text-[#1f1a14] text-[11.5px] font-bold tracking-[0.12em] inline-flex items-center gap-1.5">
        <Receipt className="w-3.5 h-3.5" strokeWidth={1.8} /> ENCERRAR COMANDA
      </div>
    </div>
  )
}

/* ---------- passos ---------- */

type Slide = { title: string; text: string; art: (still: boolean) => React.ReactNode }

const slides: Slide[] = [
  {
    title: 'Explore o cardápio',
    text: 'Deslize para cima ou para baixo para trocar de produto. Deslize para os lados para ver mais fotos.',
    art: (still) => <IlluExplore still={still} />,
  },
  {
    title: 'Feed ou lista, você escolhe',
    text: 'Filtre pelas categorias no topo. No último botão você muda para o cardápio em lista, e da lista volta ao Feed quando quiser.',
    art: (still) => <IlluViews still={still} />,
  },
  {
    title: 'Monte do seu jeito',
    text: 'Kits e combos têm opções: escolha o que quiser e veja o valor na hora. Cada produto mostra o tempo de preparo e para quantas pessoas serve.',
    art: (still) => <IlluOptions still={still} />,
  },
  {
    title: 'Adicione e envie',
    text: 'Toque em "Adicionar à comanda" quantas vezes quiser. Na sacola você revisa tudo e envia o pedido para a cozinha.',
    art: (still) => <IlluComanda still={still} />,
  },
  {
    title: 'Acompanhe e encerre',
    text: 'Veja o andamento do pedido em tempo real e peça mais quando quiser, na mesma mesa. Para pagar, toque em "Encerrar comanda" e o atendente cuida da cobrança.',
    art: (still) => <IlluTrack still={still} />,
  },
]

export function Tutorial({ onClose }: { onClose: () => void }) {
  const [index, setIndex] = useState(0)
  const [dir, setDir] = useState(1)
  const still = !!useReducedMotion()
  const nextRef = useRef<HTMLButtonElement>(null)
  const isLast = index === slides.length - 1
  const slide = slides[index] ?? slides[0]!

  function finish() {
    try { localStorage.setItem(TUTORIAL_STORAGE_KEY, 'true') } catch { /* storage indisponível */ }
    onClose()
  }
  function go(to: number) {
    if (to < 0 || to >= slides.length || to === index) return
    setDir(to > index ? 1 : -1)
    setIndex(to)
  }
  function next() { if (isLast) finish(); else go(index + 1) }

  useEffect(() => { nextRef.current?.focus() }, [])
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') finish()
      else if (e.key === 'ArrowRight') next()
      else if (e.key === 'ArrowLeft') go(index - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index])

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-title"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.25 }}
      className="fixed inset-0 z-[100] bg-black/65 backdrop-blur-md grid place-items-center p-5 pt-[calc(env(safe-area-inset-top)+20px)] pb-[calc(env(safe-area-inset-bottom)+20px)]"
    >
      <motion.div
        initial={still ? false : { opacity: 0, y: 24, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className={cn(GLASS, 'w-full max-w-[360px] max-h-full overflow-y-auto bg-[color-mix(in_srgb,var(--menu-accent)_12%,#0F0E0D)]/95 px-5 pt-5 pb-5 flex flex-col')}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="text-[10px] uppercase tracking-[3px] text-white/50 font-semibold">Como funciona · {index + 1}/{slides.length}</div>
          <button onClick={finish} className="h-8 px-3 -mr-2 rounded-full text-[12px] text-white/60 hover:text-white hover:bg-white/10 transition">Pular</button>
        </div>

        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.div
            key={index}
            custom={dir}
            initial={still ? false : { opacity: 0, x: dir * 28 }}
            animate={{ opacity: 1, x: 0 }}
            exit={still ? { opacity: 0 } : { opacity: 0, x: dir * -28 }}
            transition={{ duration: 0.26, ease: 'easeOut' }}
            className="flex flex-col"
          >
            {slide.art(still)}
            <h2 id="tutorial-title" className="mt-5 text-[22px] font-bold tracking-tight leading-tight">{slide.title}</h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-white/70 min-h-[92px]">{slide.text}</p>
          </motion.div>
        </AnimatePresence>

        <div className="flex justify-center gap-2 my-4" role="tablist" aria-label="Passos do tutorial">
          {slides.map((s, i) => (
            <button
              key={s.title}
              role="tab"
              aria-selected={i === index}
              aria-label={`Passo ${i + 1}: ${s.title}`}
              onClick={() => go(i)}
              className="h-5 grid place-items-center"
            >
              <span className={cn('block h-1.5 rounded-full transition-all duration-300', i === index ? 'w-6 bg-[#F5F1E8]' : 'w-1.5 bg-white/25')} />
            </button>
          ))}
        </div>

        <div className="flex gap-2.5">
          {index > 0 && (
            <button onClick={() => go(index - 1)} className="h-12 px-5 rounded-full border border-white/35 text-white text-[14px] font-medium active:scale-[0.98] transition hover:bg-white/10">Voltar</button>
          )}
          <button ref={nextRef} onClick={next} className={cn(BTN_PRIMARY, 'flex-1')}>
            {isLast ? 'Vamos começar' : 'Próximo'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  )
}
