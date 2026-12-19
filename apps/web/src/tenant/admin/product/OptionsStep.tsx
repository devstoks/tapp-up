import { Reorder, useDragControls } from 'framer-motion'
import { Boxes, Check, GripVertical, ImagePlus, PackagePlus, Plus, Sparkles, Trash2, X, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { brl, parseBrl } from '../../../lib/format'
import { CROP, CropDialog } from '../../../panel/CropDialog'
import { revealInScroll } from '../../../lib/reveal'
import { Button, Input, Switch, cx, useToast } from '../../../panel/ui'
import { optionsProblem as selectionProblem } from '../../customer/cart'
import { OptionsPicker, type Organize, type Tone } from '../../customer/OptionsPicker'
import { priceBreakdown } from '../../customer/options'
import type { MenuProduct, OptionGroup } from '../../types'
import { MAX_CHOICES, MAX_GROUPS, type DChoice, type DGroup } from './draft'
import { FeedLook, type FeedInfo } from './FeedLook'
import { PhoneFrame, ROW_B, ROW_H } from './PhoneFrame'

const isServerUrl = (u: string | null) => !!u && !u.startsWith('blob:')

/** Passa o item de `from` para `to`, sem mexer no resto. */
function moved<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list
  const next = [...list]
  next.splice(to, 0, next.splice(from, 1)[0]!)
  return next
}

/** Resumo do que o cliente vai ver, no mesmo jeito de escrever do cardápio. */
function summary(min: number, max: number): string {
  if (min >= 1) return max === 1 ? 'Obrigatório · escolha 1' : `Obrigatório · escolha de ${min} a ${max}`
  return max === 1 ? 'Opcional · escolha 1' : `Opcional · até ${max}`
}

/**
 * Item recém-criado: a lista rola até ele, o campo do nome já fica pronto para digitar (só no computador, para não abrir o
 * teclado do celular sem querer) e ele ganha o destaque. `box` é qualquer elemento de dentro do item.
 */
function useFreshItem(fresh: boolean, box: React.RefObject<HTMLElement | null>, itemSelector: string) {
  useEffect(() => {
    if (!fresh) return
    const el = box.current?.closest<HTMLElement>(itemSelector)
    if (!el) return
    const id = requestAnimationFrame(() => {
      revealInScroll(el)
      if (window.matchMedia('(min-width: 1024px)').matches) box.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(id)
  }, [fresh, box, itemSelector])
}

/** A alça de arrastar. Com o teclado: setas para cima/baixo trocam de lugar. */
function Handle({ label, onPointerDown, onMove }: { label: string; onPointerDown: (e: React.PointerEvent) => void; onMove: (dir: -1 | 1) => void }) {
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp') { e.preventDefault(); onMove(-1) }
    if (e.key === 'ArrowDown') { e.preventDefault(); onMove(1) }
  }
  return (
    <button
      type="button" onPointerDown={onPointerDown} onKeyDown={key} aria-label={`${label}. Arraste, ou use as setas para cima e para baixo.`} title="Arraste para mudar a ordem"
      className="grid size-11 shrink-0 cursor-grab touch-none place-items-center rounded-xl text-muted hover:bg-soft hover:text-ink active:cursor-grabbing"
    ><GripVertical className="size-5" aria-hidden /></button>
  )
}

function ChoiceRow({ choice, groupName, onChange, onRemove, onMove, canRemove, fresh }: {
  choice: DChoice; groupName: string; onChange: (p: Partial<DChoice>) => void; onRemove: () => void; onMove: (dir: -1 | 1) => void; canRemove: boolean; fresh: boolean
}) {
  const toast = useToast()
  const nameBox = useRef<HTMLDivElement>(null)
  useFreshItem(fresh, nameBox, 'li')
  const controls = useDragControls()
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const label = choice.name.trim() || 'nova opção'

  const [cropFile, setCropFile] = useState<File | null>(null)
  function pick(file: File | undefined) {
    if (file) setCropFile(file)
    if (picker.current) picker.current.value = ''
  }
  async function use(blob: Blob) {
    setCropFile(null)
    setBusy(true)
    try {
      if (choice.imageUrl?.startsWith('blob:')) URL.revokeObjectURL(choice.imageUrl)
      onChange({ imageUrl: URL.createObjectURL(blob), newPhoto: blob, photoRemoved: false })
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Não consegui usar essa foto.', 'bad')
    } finally {
      setBusy(false)
      if (picker.current) picker.current.value = ''
    }
  }
  function drop() {
    if (choice.imageUrl?.startsWith('blob:')) URL.revokeObjectURL(choice.imageUrl)
    onChange({ imageUrl: null, newPhoto: undefined, photoRemoved: choice.photoRemoved || isServerUrl(choice.imageUrl) })
  }

  return (
    <Reorder.Item
      value={choice} dragListener={false} dragControls={controls} as="li"
      className={cx('relative flex flex-wrap items-center gap-2 rounded-xl bg-soft p-2.5', !choice.active && 'opacity-70', fresh && 'fresh-row')}
      whileDrag={{ scale: 1.01, boxShadow: '0 12px 28px -14px rgba(60,40,20,.5)', zIndex: 5 }}
    >
      {fresh && <span aria-hidden className="fresh-tag absolute -top-2.5 left-14 z-10 rounded-full bg-brand px-2.5 py-1 text-[12px] font-bold leading-none text-white shadow">Nova opção</span>}
      <Handle label={`Mover a opção ${label}`} onPointerDown={(e) => controls.start(e)} onMove={onMove} />
      <div className="relative shrink-0">
        <button
          type="button" onClick={() => picker.current?.click()} disabled={busy}
          aria-label={choice.imageUrl ? `Trocar a foto da opção ${label}` : `Adicionar foto à opção ${label}`}
          className="grid size-12 place-items-center overflow-hidden rounded-xl border border-dashed border-edge bg-card text-muted transition hover:border-brand hover:text-brand disabled:opacity-60"
        >
          {choice.imageUrl ? <img src={choice.imageUrl} alt="" className="size-full object-cover" /> : <ImagePlus className="size-5" aria-hidden />}
        </button>
        {choice.imageUrl && (
          <button type="button" onClick={drop} aria-label={`Tirar a foto da opção ${label}`} className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-ink text-white shadow"><X className="size-3.5" aria-hidden /></button>
        )}
        <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
        {cropFile && <CropDialog file={cropFile} spec={CROP.option} title={`Recortar a foto de ${label}`} onCancel={() => setCropFile(null)} onDone={(b) => use(b)} />}
      </div>
      <div ref={nameBox} className="min-w-32 flex-1"><Input aria-label={`Nome da opção em ${groupName || 'grupo novo'}`} placeholder="Opção (ex.: Grande)" value={choice.name} onChange={(e) => onChange({ name: e.target.value })} maxLength={60} /></div>
      <div className="w-32"><Input aria-label="Acréscimo no preço em reais (deixe vazio ou 0 para sem custo)" placeholder="+ R$ 0,00" inputMode="decimal" value={choice.price} onChange={(e) => onChange({ price: e.target.value })} /></div>
      <Switch checked={choice.active} onChange={(v) => onChange({ active: v })} label={`Opção ${label} disponível`} />
      <button type="button" onClick={onRemove} disabled={!canRemove} aria-label={`Apagar a opção ${label}`} className="grid size-11 place-items-center rounded-xl text-muted hover:bg-bad-soft hover:text-bad disabled:opacity-30"><Trash2 className="size-5" aria-hidden /></button>
    </Reorder.Item>
  )
}

function GroupCard({ group, basePriceCents, onChange, onRemove, onMove, nextK, fresh, onFresh }: {
  group: DGroup; basePriceCents: number; onChange: (p: Partial<DGroup>) => void; onRemove: () => void; onMove: (dir: -1 | 1) => void; nextK: () => number
  fresh: string | null; onFresh: (id: string) => void
}) {
  const controls = useDragControls()
  const nameBox = useRef<HTMLDivElement>(null)
  const newGroup = fresh === `g${group.k}`
  useFreshItem(newGroup, nameBox, 'li')
  const min = Number(group.min)
  const max = Number(group.max)
  const valid = Number.isInteger(min) && Number.isInteger(max) && min >= 0 && max >= 1 && max >= min
  const required = min >= 1
  const setChoice = (k: number, patch: Partial<DChoice>) => onChange({ choices: group.choices.map((c) => (c.k === k ? { ...c, ...patch } : c)) })
  const extras = group.choices.map((c) => parseBrl(c.price) ?? 0)
  const top = Math.max(0, ...extras)

  return (
    <Reorder.Item
      value={group} dragListener={false} dragControls={controls} as="li" className={cx('relative list-none rounded-2xl border border-edge bg-card p-3.5', newGroup && 'fresh-ring')}
      whileDrag={{ scale: 1.005, boxShadow: '0 18px 36px -18px rgba(60,40,20,.45)', zIndex: 5 }}
    >
      {newGroup && <span aria-hidden className="fresh-tag absolute -top-3 left-5 z-10 rounded-full bg-brand px-3 py-1 text-[12px] font-bold leading-none text-white shadow">Novo grupo</span>}
      <fieldset>
        <legend className="sr-only">Grupo {group.name || 'novo'}</legend>
        <div className="flex items-start gap-2">
          <Handle label={`Mover o grupo ${group.name || 'novo'}`} onPointerDown={(e) => controls.start(e)} onMove={onMove} />
          <div ref={nameBox} className="min-w-0 flex-1"><Input aria-label="Nome do grupo" placeholder="Nome do grupo (ex.: Tamanho)" value={group.name} onChange={(e) => onChange({ name: e.target.value })} maxLength={40} /></div>
          <button type="button" onClick={onRemove} aria-label={`Apagar o grupo ${group.name || 'novo'}`} className="grid size-11 shrink-0 place-items-center rounded-xl border border-edge text-muted hover:bg-bad-soft hover:text-bad"><Trash2 className="size-5" aria-hidden /></button>
        </div>

        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div role="group" aria-label="O cliente precisa escolher?" className="inline-flex rounded-xl bg-soft p-1 ring-1 ring-edge/40">
            {([['Opcional', false], ['Obrigatório', true]] as const).map(([label, req]) => (
              <button
                key={label} type="button" aria-pressed={required === req}
                onClick={() => onChange(req ? { min: String(Math.max(1, min || 1)) } : { min: '0' })}
                className={cx('min-h-10 rounded-lg px-4 py-2 text-[15px] font-medium transition', required === req ? 'bg-card text-ink shadow-sm ring-1 ring-edge/50' : 'text-muted hover:text-ink')}
              >{label}</button>
            ))}
          </div>
          <label className="flex flex-col text-sm font-medium text-ink">Mínimo<Input inputMode="numeric" value={group.min} onChange={(e) => onChange({ min: e.target.value })} className="mt-1 !w-20 text-ink" /></label>
          <label className="flex flex-col text-sm font-medium text-ink">Máximo<Input inputMode="numeric" value={group.max} onChange={(e) => onChange({ max: e.target.value })} className="mt-1 !w-20 text-ink" /></label>
          <p className={cx('pb-3 text-sm', valid ? 'text-muted' : 'font-medium text-bad')}>{valid ? `Ele verá: ${summary(min, max)}` : 'Mínimo 0 ou mais; máximo 1 ou mais, sem passar do mínimo.'}</p>
        </div>

        <Reorder.Group axis="y" values={group.choices} onReorder={(choices) => onChange({ choices })} as="ul" className="mt-3 space-y-2">
          {group.choices.map((c, n) => (
            <ChoiceRow
              key={c.k} choice={c} groupName={group.name}
              onChange={(p) => setChoice(c.k, p)}
              onRemove={() => onChange({ choices: group.choices.filter((x) => x.k !== c.k) })}
              onMove={(dir) => onChange({ choices: moved(group.choices, n, n + dir) })}
              canRemove={group.choices.length > 1} fresh={fresh === `c${c.k}`}
            />
          ))}
        </Reorder.Group>
        <div className="mt-2">
          <Button type="button" small onClick={() => { const k = nextK(); onChange({ choices: [...group.choices, { k, name: '', price: '', active: true, imageUrl: null }] }); onFresh(`c${k}`) }} disabled={group.choices.length >= MAX_CHOICES}><Plus className="size-4" aria-hidden /> Adicionar opção</Button>
        </div>
        {top > 0 && <p className="mt-2 text-sm text-muted">Exemplo: produto {brl(basePriceCents)} + opção mais cara {brl(top)} = {brl(basePriceCents + top)}. O acréscimo <b>soma</b> ao preço do produto.</p>}
      </fieldset>
    </Reorder.Item>
  )
}

/**
 * Atalhos do passo 2: os três jeitos mais comuns de montar as opções. Não existe tipo "combo" ou "adicional" no sistema, todo
 * mundo é um grupo de opções; cada atalho só começa um grupo já com nome e regra de escolha prontos (dá para mudar tudo depois).
 * Se o grupo com esse nome já existe, o atalho acrescenta uma opção nele.
 */
const PRESETS: { name: string; add: string; hint: string; icon: LucideIcon; min: string; max: string }[] = [
  { name: 'Combos', add: 'Combo', hint: 'O cliente escolhe 1 entre as versões do prato.', icon: Boxes, min: '1', max: '1' },
  { name: 'Complementos', add: 'Complemento', hint: 'Itens que acompanham o prato, opcionais.', icon: Sparkles, min: '0', max: '3' },
  { name: 'Adicionais', add: 'Adicional', hint: 'Extras com acréscimo no preço.', icon: PackagePlus, min: '0', max: '5' },
]

/** Lado direito do passo 2: os grupos e as opções. Arrastar pela alça muda a ordem (grupos e opções). */
export function OptionsEditor({ groups, setGroups, basePriceCents, nextK, fresh, onFresh }: { groups: DGroup[]; setGroups: (g: DGroup[]) => void; basePriceCents: number; nextK: () => number; fresh: string | null; onFresh: (id: string) => void }) {
  const patch = (k: number, p: Partial<DGroup>) => setGroups(groups.map((g) => (g.k === k ? { ...g, ...p } : g)))
  const blank = (): DChoice => ({ k: nextK(), name: '', price: '', active: true, imageUrl: null })
  function startWith(pr: (typeof PRESETS)[number]) {
    const same = groups.find((g) => g.name.trim().toLowerCase() === pr.name.toLowerCase())
    if (same) {
      if (same.choices.length >= MAX_CHOICES) return
      const c = blank()
      patch(same.k, { choices: [...same.choices, c] })
      return onFresh(`c${c.k}`)
    }
    if (groups.length >= MAX_GROUPS) return
    const k = nextK()
    setGroups([...groups, { k, name: pr.name, min: pr.min, max: pr.max, choices: [blank()] }])
    onFresh(`g${k}`)
  }
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-3">
        {PRESETS.map((pr) => {
          const Icon = pr.icon
          const used = groups.find((g) => g.name.trim().toLowerCase() === pr.name.toLowerCase())
          return (
            <div key={pr.name} className="flex flex-col rounded-2xl border border-line bg-soft/40 p-3.5">
              <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent-ink" aria-hidden><Icon className="size-[18px]" strokeWidth={1.9} /></span>
              <p className="mt-2.5 text-[15px] font-semibold">{pr.name}</p>
              <p className="mb-3 mt-0.5 flex-1 text-[13.5px] leading-snug text-muted">{pr.hint}</p>
              <Button type="button" small onClick={() => startWith(pr)} disabled={used ? used.choices.length >= MAX_CHOICES : groups.length >= MAX_GROUPS}><Plus className="size-4" aria-hidden /> {pr.add}</Button>
            </div>
          )
        })}
      </div>
      <p className="mb-4 mt-4 text-[15px] text-muted">Cada opção pode ter foto e <b>soma</b> ao preço do produto (ou custa zero). Deixe sem nada se o produto não tem variações.</p>
      {groups.length === 0 && <p className="rounded-xl bg-soft px-4 py-5 text-[15px] text-muted">Nenhuma opção ainda. Este produto é vendido do jeito que está.</p>}
      <Reorder.Group axis="y" values={groups} onReorder={setGroups} as="ul" className="space-y-4">
        {groups.map((g, n) => (
          <GroupCard
            key={g.k} group={g} basePriceCents={basePriceCents} nextK={nextK} fresh={fresh} onFresh={onFresh}
            onChange={(p) => patch(g.k, p)}
            onRemove={() => setGroups(groups.filter((x) => x.k !== g.k))}
            onMove={(dir) => setGroups(moved(groups, n, n + dir))}
          />
        ))}
      </Reorder.Group>
      <div className="mt-3">
        <Button type="button" onClick={() => { const k = nextK(); setGroups([...groups, { k, name: '', min: '0', max: '1', choices: [blank()] }]); onFresh(`g${k}`) }} disabled={groups.length >= MAX_GROUPS}>
          <Plus className="size-4" aria-hidden /> Outro grupo de opções
        </Button>
      </div>
    </div>
  )
}

/** O rascunho no formato que o cartão do cliente entende (só o que o cliente enxergaria: opções ligadas, grupos com alguma opção). */
function toCustomerGroups(groups: DGroup[]): OptionGroup[] {
  return groups.flatMap((g) => {
    const choices = g.choices.filter((c) => c.active).map((c) => ({ id: `c${c.k}`, name: c.name.trim() || 'Opção', priceDeltaCents: parseBrl(c.price) ?? 0, imageUrl: c.imageUrl }))
    if (choices.length === 0) return []
    const min = Number(g.min)
    const max = Number(g.max)
    const okMin = Number.isInteger(min) && min >= 0 ? min : 0
    const okMax = Number.isInteger(max) && max >= 1 ? Math.max(max, okMin) : Math.max(1, okMin)
    return [{ id: `g${g.k}`, name: g.name.trim() || 'Grupo', minSelect: okMin, maxSelect: okMax, choices }]
  })
}

/**
 * Lado esquerdo do passo 2: os MESMOS cartões que o cliente vê no celular (componente da tela do cliente), ao vivo.
 * Dá para clicar e testar as regras de mínimo e máximo; o valor final soma o preço do produto com as opções marcadas.
 */
export function OptionsPreview({ groups, setGroups, name, priceCents, image, feed, phone, fresh }: { groups: DGroup[]; setGroups: (g: DGroup[]) => void; name: string; priceCents: number; image: string | null; feed: FeedInfo; phone: { w: number; h: number }; fresh: string | null }) {
  const [tone, setTone] = useState<Tone>('light')
  const [picked, setPicked] = useState<string[]>([])
  const customer = useMemo(() => toCustomerGroups(groups), [groups])
  const valid = new Set(customer.flatMap((g) => g.choices.map((c) => c.id)))
  const value = picked.filter((id) => valid.has(id)) // opção apagada ou desligada some da escolha de teste
  const product: MenuProduct = { id: 'preview', name: name.trim() || 'Seu produto', description: null, priceCents, prep: null, serves: null, images: image ? [image] : [], options: customer }
  const problem = selectionProblem(product, value)
  const { totalCents } = priceBreakdown(product, value)
  const dark = tone === 'dark'

  // Arrastar no celular muda a mesma lista da direita. A prévia só mostra o que o cliente veria (opção desligada e grupo vazio
  // ficam de fora): arrastar reencaixa só os que aparecem, e os escondidos continuam onde estavam.
  const shown = new Set(customer.map((g) => g.id))
  const organize: Organize = {
    onSetGroupOrder: (ids) => {
      const queue = [...ids]
      const next = groups.map((g) => {
        if (!shown.has(`g${g.k}`)) return g
        const id = queue.shift() // um id por vaga (não dentro do find, que chama a função várias vezes)
        return groups.find((x) => `g${x.k}` === id) ?? g
      })
      if (next.every((g, n) => g === groups[n])) return
      setGroups(next)
    },
    onMoveChoiceOnto: (groupId, choiceId, targetId) => {
      const gi = groups.findIndex((g) => `g${g.k}` === groupId)
      const g = groups[gi]
      if (!g) return
      const i = g.choices.findIndex((c) => `c${c.k}` === choiceId)
      const j = g.choices.findIndex((c) => `c${c.k}` === targetId)
      if (i < 0 || j < 0 || i === j) return
      setGroups(groups.map((x, n) => (n === gi ? { ...x, choices: moved(x.choices, i, j) } : x)))
    },
  }

  return (
    <div className="flex flex-col items-center" style={{ width: phone.w }}>
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-2" style={{ minHeight: ROW_H }}>
        <div role="group" aria-label="Como o cliente vê" className="flex w-fit rounded-xl bg-card p-1 shadow">
          {([['light', 'Na Lista'], ['dark', 'No Feed']] as const).map(([t, label]) => (
            <button key={t} type="button" aria-pressed={tone === t} onClick={() => setTone(t)} className={cx('min-h-10 rounded-lg px-3.5 py-1.5 text-[15px] font-semibold transition', tone === t ? 'bg-ink text-white' : 'text-muted hover:text-ink')}>{label}</button>
          ))}
        </div>
      </div>
      <PhoneFrame w={phone.w} h={phone.h}>
        <div className="absolute inset-0 bg-gradient-to-br from-[#4a2a12] via-[#2a1a0e] to-[#150e08]">
          {image && <img src={image} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />}
          <FeedLook info={feed} dim />
        </div>
        {/* A folha que sobe quando o cliente toca em "Personalizar": os cartões de verdade, clicáveis para testar. */}
        <div className={cx('absolute inset-x-0 bottom-0 top-[15%] z-30 flex flex-col overflow-hidden rounded-t-[7cqw] border-t shadow-[0_-14px_34px_-10px_rgba(0,0,0,.55)]', dark ? 'border-white/15 bg-[#1c120a] text-white' : 'border-white/60 bg-[#F5F1E8] text-[#1f1a14]')}>
          <div aria-hidden className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-current opacity-25" />
          <div className="flex items-center gap-3 px-5 pb-2 pt-3">
            {image ? <img src={image} alt="" className="size-12 shrink-0 rounded-2xl object-cover" /> : <div className={cx('grid size-12 shrink-0 place-items-center rounded-2xl text-lg font-semibold', dark ? 'bg-white/10' : 'bg-[#1f1a14]/8')} aria-hidden>{(name.trim()[0] ?? '·').toUpperCase()}</div>}
            <div className="min-w-0">
              <p className="break-words text-[18px] font-bold leading-tight tracking-tight">{product.name}</p>
              <p className={cx('text-[13px]', dark ? 'text-white/70' : 'text-[#1f1a14]/65')}>Monte do seu jeito.</p>
            </div>
          </div>
          <div data-reveal-scroll className="flex-1 overflow-y-auto px-5 pb-3 pt-3 [scrollbar-width:thin]">
            {customer.length === 0
              ? <p className={cx('rounded-2xl border border-dashed px-4 py-8 text-center text-[15px]', dark ? 'border-white/25 text-white/75' : 'border-[#1f1a14]/25 text-[#1f1a14]/70')}>Quando você criar um grupo de opções, os cartões aparecem aqui, do jeito que o cliente vai ver.</p>
              : <OptionsPicker groups={customer} value={value} onChange={setPicked} tone={tone} organize={organize} freshId={fresh} />}
          </div>
          <div className={cx('shrink-0 space-y-2 border-t px-5 pb-[7cqw] pt-3', dark ? 'border-white/15' : 'border-[#1f1a14]/10')}>
            {problem && <p role="status" className={cx('text-[13px] font-medium', dark ? 'text-[#ffb4a6]' : 'text-bad')}>{problem}</p>}
            <div className={cx('flex h-11 items-center justify-between rounded-full px-5 text-[14px] font-semibold', problem ? (dark ? 'bg-white/20 text-white/60' : 'bg-[#1f1a14]/15 text-[#1f1a14]/50') : (dark ? 'bg-[#F5F1E8] text-[#1f1a14]' : 'bg-[#1f1a14] text-white'))}>
              <span className="inline-flex items-center gap-1.5">{!problem && <Check className="size-4" aria-hidden />}Adicionar</span>
              <span className="tabular-nums">{brl(totalCents)}</span>
            </div>
          </div>
        </div>
      </PhoneFrame>
      <div className="flex shrink-0 items-center justify-center" style={{ height: ROW_B }}>
        <p className="rounded-full bg-ink/75 px-3.5 py-1.5 text-center text-[13.5px] font-medium leading-tight text-white">Segure e arraste para reordenar</p>
      </div>
    </div>
  )
}
