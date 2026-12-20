import { motion, Reorder, useDragControls, type DragControls } from 'framer-motion'
import { mediaAt } from '../../lib/media'
import { Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { revealInScroll } from '../../lib/reveal'
import { brl } from '../../lib/format'
import type { MenuProduct, OptionGroup } from '../types'
import { priceBreakdown, ruleText, toggleChoice } from './options'
import { cn } from './ui/cn'

/** Estilo visual: `dark` combina com o Feed (foto em tela cheia); `light` combina com a Lista (fundo creme). */
export type Tone = 'dark' | 'light' | 'night'

const T = {
  /** O redesign do cliente: fundo #0F0E0D, cartões #1A1816 e seleção âmbar. */
  night: {
    title: 'text-c-text', sub: 'text-c-muted', badgeReq: 'bg-[var(--menu-accent)] text-c-on-accent', badgeOpt: 'border border-c-line2 text-c-muted',
    card: 'bg-c-card border-c-line text-c-text', cardOn: 'border-[color:var(--menu-accent)] bg-[var(--menu-accent)]/10 ring-1 ring-[color:var(--menu-accent)]',
    check: 'bg-[var(--menu-accent)] text-c-on-accent', box: 'bg-c-card border-c-line text-c-text', line: 'border-c-line', muted: 'text-c-muted',
    hoverCard: 'hover:outline-[color:var(--menu-accent)]', hoverHead: 'hover:bg-c-text/10',
  },
  dark: {
    title: 'text-white', sub: 'text-white/60', badgeReq: 'bg-white text-[#1f1a14]', badgeOpt: 'bg-white/12 text-white/80',
    card: 'bg-white/[0.07] border-white/15 text-white', cardOn: 'border-white bg-white/[0.15] ring-2 ring-white',
    check: 'bg-white text-[#1f1a14]', box: 'bg-white/[0.07] border-white/15 text-white', line: 'border-white/15', muted: 'text-white/65',
    hoverCard: 'hover:outline-white/85', hoverHead: 'hover:bg-white/10',
  },
  light: {
    title: 'text-[#1f1a14]', sub: 'text-[#1f1a14]/55', badgeReq: 'bg-[#1f1a14] text-white', badgeOpt: 'bg-[#1f1a14]/8 text-[#1f1a14]/65',
    card: 'bg-white border-[#1f1a14]/10 text-[#1f1a14] shadow-[0_10px_24px_-16px_rgba(31,26,20,0.4)]', cardOn: 'border-[#1f1a14] ring-2 ring-[#1f1a14]',
    check: 'bg-[#1f1a14] text-white', box: 'bg-white border-[#1f1a14]/10 text-[#1f1a14]', line: 'border-[#1f1a14]/10', muted: 'text-[#1f1a14]/60',
    hoverCard: 'hover:outline-[#b45637]', hoverHead: 'hover:bg-[#1f1a14]/[0.06]',
  },
} as const

/**
 * Reordenar arrastando (só o cadastro do produto usa, na prévia; o cardápio do cliente nunca passa isto).
 * Sem botão nem seta: passou o mouse, o cartão se destaca; segurou e arrastou, a ordem muda. Os dois avisos abaixo
 * são o que o cadastro precisa fazer quando a ordem muda.
 */
export type Organize = {
  /** Arrastou os grupos: a nova ordem dos grupos que aparecem (os escondidos ficam onde estavam). */
  onSetGroupOrder: (visibleIds: string[]) => void
  /** Arrastou um cartão e passou por cima de outro do mesmo grupo: ele toma o lugar do outro. */
  onMoveChoiceOnto: (groupId: string, choiceId: string, targetId: string) => void
}

/**
 * Como se "pega" algo na prévia. Mouse: já ao apertar (só vira arraste depois de mexer uns pixels, então um clique
 * continua sendo clique). Dedo: segurando uns 0,3 s parado; mexer antes disso é rolar o celular. Depois de pegar, o dedo
 * arrasta o item e a tela não rola (o `touchmove` nativo, não passivo, é o que impede a rolagem).
 */
function useGrab(controls: DragControls, onArm?: () => void) {
  const el = useRef<HTMLDivElement>(null)
  const armed = useRef(false)
  const timer = useRef(0)
  const from = useRef({ x: 0, y: 0 })
  const cancel = () => { window.clearTimeout(timer.current); timer.current = 0 }
  useEffect(() => {
    const node = el.current
    if (!node) return
    const stopScroll = (e: TouchEvent) => { if (armed.current && e.cancelable) e.preventDefault() }
    node.addEventListener('touchmove', stopScroll, { passive: false })
    return () => { node.removeEventListener('touchmove', stopScroll); cancel() }
  }, [])
  const end = () => { cancel(); armed.current = false }
  const bind = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return
      if (e.pointerType === 'mouse') { controls.start(e); return }
      const ev = e.nativeEvent
      from.current = { x: e.clientX, y: e.clientY }
      cancel()
      timer.current = window.setTimeout(() => { timer.current = 0; armed.current = true; navigator.vibrate?.(12); onArm?.(); controls.start(ev) }, 320)
    },
    onPointerMove: (e: React.PointerEvent) => { if (timer.current && Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > 8) cancel() },
    onPointerUp: end,
    onPointerCancel: end,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(), // segurar com o dedo não pode abrir o menu do navegador
  }
  return { el, bind }
}

/** Perto da borda de cima/baixo da área de rolagem do celular, ela rola sozinha enquanto se arrasta. */
function useEdgeScroll() {
  const raf = useRef(0)
  const box = useRef<HTMLElement | null>(null)
  const y = useRef(0)
  const tick = () => {
    const sc = box.current
    if (sc) {
      const r = sc.getBoundingClientRect()
      if (y.current < r.top + 46) sc.scrollTop -= 8
      else if (y.current > r.bottom - 46) sc.scrollTop += 8
    }
    raf.current = requestAnimationFrame(tick)
  }
  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  return {
    begin: (from: Element | null) => { box.current = from?.closest<HTMLElement>('[data-reveal-scroll]') ?? null; cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(tick) },
    track: (clientY: number) => { y.current = clientY },
    end: () => cancelAnimationFrame(raf.current),
  }
}

/**
 * Um cartão de opção que dá para pegar e soltar em outro lugar (grade de 2 colunas). Ao passar por cima de outro cartão do
 * mesmo grupo, os dois trocam e os demais deslizam para abrir espaço; ao soltar, o cartão encaixa onde ficou.
 * Um clique (sem arrastar) continua marcando/desmarcando a opção para testar; depois de arrastar o clique é ignorado.
 */
function DragCell({ groupId, id, onOnto, children }: { groupId: string; id: string; onOnto: (targetId: string) => void; children: React.ReactNode }) {
  const controls = useDragControls()
  const lastSwap = useRef(0)
  const moved = useRef(false)
  const edge = useEdgeScroll()
  const [lifted, setLifted] = useState(false)
  const grab = useGrab(controls, () => { moved.current = true; setLifted(true) })
  return (
    <motion.div
      ref={grab.el} layout="position" transition={{ duration: 0.3 }} data-cell={groupId} data-cell-id={id}
      drag dragControls={controls} dragListener={false} dragMomentum={false} dragElastic={0} dragSnapToOrigin
      whileDrag={{ scale: 1.06, zIndex: 40, boxShadow: '0 20px 34px -10px rgba(0,0,0,.55)' }}
      {...grab.bind}
      onPointerDownCapture={() => { moved.current = false }}
      onClickCapture={(e) => { if (moved.current) { e.preventDefault(); e.stopPropagation() } }}
      onDragStart={() => { moved.current = true; setLifted(true); edge.begin(grab.el.current) }}
      onDragEnd={() => { setLifted(false); edge.end() }}
      onDrag={(_, info) => {
        const x = info.point.x - window.scrollX
        const y = info.point.y - window.scrollY
        edge.track(y)
        if (performance.now() - lastSwap.current < 280) return // espera o vizinho terminar de deslizar, senão os dois ficam trocando
        for (const n of document.elementsFromPoint(x, y)) {
          const cell = n.closest<HTMLElement>('[data-cell]')
          if (cell && cell.dataset.cell === groupId && cell.dataset.cellId && cell.dataset.cellId !== id) {
            lastSwap.current = performance.now()
            onOnto(cell.dataset.cellId)
            return
          }
        }
      }}
      className={cn('relative flex rounded-[22px]', lifted && 'z-40')}
    >{children}</motion.div>
  )
}

type GroupBlockProps = {
  g: OptionGroup; value: string[]; onChange: (next: string[]) => void; t: (typeof T)[Tone]; tone: Tone
  organize?: Organize; freshId?: string | null
}

/** Um grupo de opções (título, regra e cartões). Na prévia do cadastro o grupo inteiro se arrasta pelo título. */
function GroupBlock({ g, value, onChange, t, tone, organize, freshId }: GroupBlockProps) {
  const controls = useDragControls()
  const edge = useEdgeScroll()
  const [lifted, setLifted] = useState(false)
  const grab = useGrab(controls, () => setLifted(true))
  const chosen = value.filter((v) => g.choices.some((c) => c.id === v))
  const full = g.maxSelect > 1 && chosen.length >= g.maxSelect
  const single = g.maxSelect === 1
  // Grupo de escolha única com até 3 opções sem foto (ex.: tamanho): três botões lado a lado, como no redesign.
  const compact = tone === 'night' && single && g.choices.length <= 3 && !g.choices.some((c) => c.imageUrl)
  const newGroup = freshId === g.id
  // -m-2 + p-2 se anulam (nada muda de lugar); só dão espaço para o anel do "grupo novo" aparecer inteiro.
  const cls = cn(freshId !== undefined && '-m-2 rounded-3xl p-2', newGroup && 'fresh-ring', lifted && cn('rounded-3xl shadow-[0_20px_40px_-16px_rgba(0,0,0,.55)] ring-1 ring-black/10', tone === 'dark' ? 'bg-[#1c120a]' : tone === 'night' ? 'bg-c-card' : 'bg-[#F5F1E8]'))

  const content = (
    <>
      <div
        ref={organize ? grab.el : undefined} {...(organize ? grab.bind : {})}
        className={cn('flex items-start justify-between gap-3', organize && cn('-mx-2 -my-1 cursor-grab rounded-2xl px-2 py-1 transition-colors active:cursor-grabbing', t.hoverHead))}
      >
        <div className="min-w-0 flex-1">
          <h3 className={cn('text-[18px] leading-tight font-bold tracking-tight', t.title)}>{g.name}{newGroup && <span aria-hidden className="fresh-tag ml-2 inline-block -translate-y-px rounded-full bg-brand px-2 py-0.5 align-middle text-[11px] font-bold leading-none text-white">Novo</span>}</h3>
          <p className={cn('mt-0.5 text-[12.5px]', t.sub)}>{ruleText(g)}</p>
        </div>
        <div className="flex flex-col items-end gap-1 flex-shrink-0">
          <span className={cn('px-2.5 py-1 rounded-full text-[10.5px] font-bold uppercase tracking-wider', g.minSelect > 0 ? t.badgeReq : t.badgeOpt)}>{g.minSelect > 0 ? 'Obrigatório' : 'Opcional'}</span>
          {!single && <span className={cn('text-[11.5px] tabular-nums', t.sub)}>{chosen.length}/{g.maxSelect}</span>}
        </div>
      </div>
      <div role={single ? 'radiogroup' : 'group'} aria-label={g.name} className={cn('mt-3 grid gap-3', compact ? 'grid-cols-3 gap-2.5' : 'grid-cols-2')}>
        {g.choices.map((c) => {
          const on = chosen.includes(c.id)
          const gone = !!c.soldOut && !on // a opção acabou (estoque): não dá para escolher, mas quem já tinha escolhido vê o que houve
          const blocked = (full && !on) || gone
          const isNew = freshId === c.id
          const card = (
            <button
              key={organize ? undefined : c.id}
              data-fresh-target={c.id}
              type="button"
              role={single ? 'radio' : 'checkbox'}
              aria-checked={on}
              // Na prévia o cartão não pode ficar "desabilitado": o navegador não deixaria pegar e arrastar. O clique já ignora (toggleChoice).
              disabled={blocked && !organize}
              aria-disabled={blocked || undefined}
              onClick={() => onChange(toggleChoice(g, value, c.id))}
              className={cn(
                'relative text-left rounded-[22px] border min-h-[78px] flex flex-col justify-between gap-1.5 transition disabled:opacity-40 disabled:active:scale-100',
                organize ? 'w-full cursor-grab select-none outline-2 outline-offset-2 outline-transparent hover:-translate-y-0.5 hover:shadow-[0_16px_28px_-12px_rgba(0,0,0,.5)] active:cursor-grabbing' : 'active:scale-[0.98]',
                organize && t.hoverCard, organize && blocked && 'opacity-40',
                compact ? 'min-h-0 items-center justify-center gap-1 rounded-2xl px-2 py-3.5 text-center' : c.imageUrl ? 'p-1.5 pb-3' : 'px-3.5 py-3', isNew && 'fresh-ring', on ? t.cardOn : t.card,
              )}
            >
              {isNew && <span aria-hidden className="fresh-tag absolute -top-2.5 left-4 z-20 rounded-full bg-brand px-2.5 py-1 text-[11px] font-bold leading-none text-white shadow">Nova</span>}
              {c.imageUrl && <img src={mediaAt(c.imageUrl, 480)} alt="" loading="lazy" draggable={false} className="aspect-[4/3] w-full rounded-[17px] object-cover" />}
              {on && !compact && <span className={cn('absolute right-2.5 top-2.5 w-6 h-6 rounded-full grid place-items-center shadow', t.check)}><Check className="w-3.5 h-3.5" strokeWidth={2.8} /></span>}
              <span className={cn('block text-[14px] font-semibold leading-tight line-clamp-3 break-words', compact ? 'text-center' : c.imageUrl ? 'px-2' : 'pr-7')}>{c.name}</span>
              <span className={cn('block text-[12px] font-medium tabular-nums', t.muted, c.imageUrl && 'px-2')}>
                {gone ? 'Esgotada' : c.priceDeltaCents === 0 ? 'Sem custo' : `${c.priceDeltaCents > 0 ? '+ ' : '− '}${brl(Math.abs(c.priceDeltaCents))}`}
              </span>
            </button>
          )
          if (!organize) return card
          return <DragCell key={c.id} groupId={g.id} id={c.id} onOnto={(target) => organize.onMoveChoiceOnto(g.id, c.id, target)}>{card}</DragCell>
        })}
      </div>
    </>
  )

  if (!organize) return <section aria-label={g.name} data-fresh-target={g.id} className={cls}>{content}</section>
  return (
    <Reorder.Item
      as="section" value={g.id} aria-label={g.name} data-fresh-target={g.id} className={cls}
      dragListener={false} dragControls={controls} layout="position" transition={{ duration: 0.3 }}
      onDragStart={() => { setLifted(true); edge.begin(grab.el.current) }}
      onDrag={(_, info) => edge.track(info.point.y - window.scrollY)}
      onDragEnd={() => { setLifted(false); edge.end() }}
    >{content}</Reorder.Item>
  )
}

/**
 * Escolha das opções em cartões (grade de 2 colunas), no visual da V1.
 * Cada cartão mostra a foto da opção (quando a casa cadastrou), o nome e, embaixo, quanto custa a mais (ou a menos).
 * Sem foto, o cartão é só texto, como sempre foi. É o mesmo componente que a tela de cadastro do produto usa na prévia.
 */
export function OptionsPicker({ groups, value, onChange, tone = 'dark', organize, freshId }: { groups: OptionGroup[]; value: string[]; onChange: (next: string[]) => void; tone?: Tone; organize?: Organize; freshId?: string | null }) {
  const t = T[tone]
  const root = useRef<HTMLDivElement>(null)
  // Item recém-criado no cadastro (só a prévia passa `freshId`): a área rola até ele e ele ganha o destaque. O cliente nunca passa isso.
  useEffect(() => {
    if (!freshId) return
    const el = root.current?.querySelector<HTMLElement>(`[data-fresh-target="${freshId}"]`)
    if (el) requestAnimationFrame(() => revealInScroll(el))
  }, [freshId])
  const blocks = groups.map((g) => <GroupBlock key={g.id} g={g} value={value} onChange={onChange} t={t} tone={tone} organize={organize} freshId={freshId} />)
  if (!organize) return <div ref={root} className="flex flex-col gap-7">{blocks}</div>
  return (
    <Reorder.Group ref={root} as="div" axis="y" values={groups.map((g) => g.id)} onReorder={organize.onSetGroupOrder} className="flex select-none flex-col gap-7">{blocks}</Reorder.Group>
  )
}

/** Resumo claro antes de adicionar: o que foi escolhido, valor original, adicionais e valor final. */
export function OptionsSummary({ product, choices, tone = 'dark' }: { product: MenuProduct; choices: string[]; tone?: Tone }) {
  const t = T[tone]
  const { baseCents, extraCents, totalCents } = priceBreakdown(product, choices)
  const rows = product.options.flatMap((g) => g.choices.filter((c) => choices.includes(c.id)).map((c) => ({ key: c.id, group: g.name, label: c.name, cents: c.priceDeltaCents })))
  return (
    <div className={cn('rounded-[24px] border p-4', t.box)}>
      <div className="text-[11px] font-bold uppercase tracking-[0.16em] opacity-60">Resumo do seu pedido</div>
      <div className="mt-1 text-[18px] font-bold tracking-tight">{product.name}</div>
      {rows.length > 0 && (
        <ul className="mt-2.5 flex flex-col gap-1.5">
          {rows.map((r) => (
            <li key={r.key} className="flex items-baseline justify-between gap-3 text-[14px]">
              <span className="min-w-0"><span className={cn('text-[11.5px] mr-1.5', t.muted)}>{r.group}</span>{r.label}</span>
              {r.cents !== 0 && <span className="tabular-nums whitespace-nowrap">{r.cents > 0 ? '+ ' : '− '}{brl(Math.abs(r.cents))}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className={cn('mt-3 pt-3 border-t flex flex-col gap-1 text-[13.5px]', t.line)}>
        <div className="flex justify-between"><span className={t.muted}>Valor original</span><span className="tabular-nums">{brl(baseCents)}</span></div>
        <div className="flex justify-between"><span className={t.muted}>Adicionais</span><span className="tabular-nums">{extraCents === 0 ? '—' : `${extraCents > 0 ? '+ ' : '− '}${brl(Math.abs(extraCents))}`}</span></div>
        <div className="flex justify-between items-baseline pt-1"><span className="font-semibold">Valor final</span><span className="text-[20px] font-bold tabular-nums">{brl(totalCents)}</span></div>
      </div>
    </div>
  )
}
