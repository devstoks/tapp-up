import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { api, apiUpload, errMsg } from '../../../lib/api'
import { brl, parseBrl } from '../../../lib/format'
import { Button, CancelButton, ErrorBox, Input, Modal, ModalClose, Select, Switch, Textarea, cx } from '../../../panel/ui'
import { useCompanyAuth } from '../auth'
import { ThemeButton } from '../shell/theme'
import type { RecipeLine, StockItem } from '../staff/types'
import type { Category, Image, Product, Storage } from '../../types'
import { renderCrop } from './crop'
import { NO_CROP, stepsFor, type ApiGroup, type ApiOptStock, type DChoice, type DComp, type DGroup, type DOptStock, type DPhoto, type DRecipeRow, type ProductFields, type StockProduct } from './draft'
import { OptionsEditor, OptionsPreview } from './OptionsStep'
import { FeedLook, type FeedInfo } from './FeedLook'
import PhotoShelf from './PhotoShelf'
import PhotoStage from './PhotoStage'
import { readPhotoFiles } from './photoIntake'
import { ModeToggle, VideoStage, type PreviewMode } from './PreviewToggle'
import { ROW_B, ROW_H, phoneFromHeight, phoneFromWidth } from './PhoneFrame'
import RecipeStep from './RecipeStep'
import VideoPicker, { type DVideo } from './VideoPicker'
import { optDefined } from './StockOptions'
import { compsProblem, fieldsProblem, optionsProblem, optStockProblem, recipeProblem, toNum } from './validate'

const toInput = (n: number | null | undefined) => (n == null ? '' : String(n))
const priceText = (c: number) => (c === 0 ? '' : (c / 100).toFixed(2).replace('.', ','))

const fpFields = (f: ProductFields) => JSON.stringify(f)
const fpPhotos = (ps: DPhoto[]) => JSON.stringify(ps.map((p) => [p.id ?? p.key, p.file ? 1 : 0, p.recrop ? 1 : 0]))
const fpGroups = (gs: DGroup[]) => JSON.stringify(gs.map((g) => [g.id, g.name, g.min, g.max, g.choices.map((c) => [c.id, c.name, c.price, c.active, c.imageUrl, c.photoRemoved ? 1 : 0])]))
const fpVideo = (v: DVideo) => (v ? (v.id ?? `novo:${v.url}`) : '')
const fpRecipe = (rows: DRecipeRow[]) => JSON.stringify(rows.map((r) => [r.itemId, r.qty ?? null]))
const fpComps = (cs: DComp[]) => JSON.stringify(cs.map((c) => [c.productId, c.qty.trim()]).sort())
/** Só as opções que dizem algo de estoque entram: mexer no nome ou no preço de uma opção (passo 2) não conta como mudança aqui. */
const fpOptStock = (gs: DGroup[], st: Record<number, DOptStock>) => JSON.stringify(gs.flatMap((g) => g.choices).filter((c) => optDefined(st[c.k])).map((c) => { const o = st[c.k]!; return [c.id ?? `k${c.k}`, o.scalePct.trim(), o.usesProductId, o.rows.map((r) => [r.itemId, r.minus ? 1 : 0, r.qty ?? null])] }))
const toBps = (pct: string) => (pct.trim() === '' ? 10000 : Math.round(Number(pct.replace(',', '.')) * 100))

/** Os passos no topo (dá para clicar em qualquer um): o que já passou tem um visto, o atual fica com o degradê do sistema. */
function StepProgress({ steps, step, onGo }: { steps: string[]; step: number; onGo: (n: number) => void }) {
  return (
    <ol aria-label="Passos do cadastro do produto" className="flex items-center gap-2 sm:gap-3">
      {steps.map((label, n) => {
        const done = n < step
        const current = n === step
        const lit = done || current
        return (
          <li key={label} className={cx('flex items-center gap-2 sm:gap-3', n < steps.length - 1 && 'flex-1')}>
            <button type="button" onClick={() => onGo(n)} aria-current={current ? 'step' : undefined} className="flex min-h-11 items-center gap-2.5 rounded-full py-0.5 pr-1 outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
              <span
                className={cx('grid size-9 shrink-0 place-items-center rounded-full border-2 text-[15px] font-bold transition', lit ? 'border-transparent' : 'border-edge bg-card text-muted')}
                style={lit ? { background: 'var(--tp-grad)', color: 'var(--tp-grad-ink)' } : undefined}
              >
                {done ? <Check className="size-[18px]" strokeWidth={3} aria-hidden /> : n + 1}
                {done && <span className="sr-only">(concluído)</span>}
              </span>
              <span className={cx('whitespace-nowrap text-[15px] transition', current ? 'inline font-semibold text-ink' : 'hidden text-muted sm:inline')}>{label}</span>
            </button>
            {n < steps.length - 1 && <span aria-hidden className="h-0.5 min-w-4 flex-1 overflow-hidden rounded bg-line"><span className="block h-full rounded bg-brand transition-all duration-500" style={{ width: done ? '100%' : '0%' }} /></span>}
          </li>
        )
      })}
    </ol>
  )
}

/** Um campo do formulário: rótulo (com * quando é obrigatório), contador de letras à direita e dica embaixo. */
function Row({ label, required, count, hint, children }: { label: string; required?: boolean; count?: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[15px] font-semibold">{label}{required && <><span aria-hidden className="ml-0.5 text-bad">*</span><span className="sr-only"> (obrigatório)</span></>}</label>
        {count && <span aria-hidden className="text-[13px] tabular-nums text-muted">{count}</span>}
      </div>
      {children(id)}
      {hint && <p className="text-sm text-muted">{hint}</p>}
    </div>
  )
}

// Medidas do palco (computador): celular à esquerda, cartão do formulário à direita, os dois da mesma altura.
const GAP = 24 // entre o celular e o cartão
const SLIDER = 36 // barra de zoom ao lado do celular
const SLIDER_GAP = 12
const MIN_CARD = 560
const HEAD_H = 132 // topo (título + passos)

/** Fator do zoom do painel (80% no computador, ver index.css). O tamanho da janela vem em pixels "de verdade", o desenho em pixels com zoom. */
const zoomOf = () => (typeof document === 'undefined' ? 1 : parseFloat(getComputedStyle(document.documentElement).zoom) || 1)

/** Tamanho da tela do navegador (já na medida do desenho do painel), atualizado ao redimensionar. */
function useViewport() {
  const read = () => { const k = zoomOf(); return { w: typeof window === 'undefined' ? 1280 : window.innerWidth / k, h: typeof window === 'undefined' ? 800 : window.innerHeight / k } }
  const [v, setV] = useState(read)
  useEffect(() => {
    const f = () => setV(read())
    window.addEventListener('resize', f)
    return () => window.removeEventListener('resize', f)
  }, [])
  return v
}

/** `true` quando cabem celular e cartão lado a lado (a partir de 1024 px). Abaixo disso o celular fica em cima e o cartão embaixo. */
function useDesktop() {
  const q = '(min-width: 1024px)'
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const f = () => setOn(m.matches)
    f()
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [])
  return on
}

function layoutFor(vp: { w: number; h: number }, desktop: boolean) {
  if (desktop) {
    const maxW = Math.min(vp.w - 64, 1280)
    const availH = Math.min(Math.max(vp.h - HEAD_H - 48, 520), 940)
    let phone = phoneFromHeight(availH - ROW_H - ROW_B)
    const limit = maxW - MIN_CARD - GAP - SLIDER - SLIDER_GAP
    if (phone.w > limit) phone = phoneFromWidth(limit)
    const col = phone.w + SLIDER_GAP + SLIDER // coluna do celular (com a barra de zoom)
    return { phone, col, H: phone.h + ROW_H + ROW_B, maxW }
  }
  const phone = phoneFromWidth(Math.min(Math.max(vp.w - 24 - SLIDER - SLIDER_GAP, 220), 300))
  return { phone, col: phone.w + SLIDER_GAP + SLIDER, H: 0, maxW: 0 }
}

/** O "foi salvo!" que aparece por cima de tudo logo antes de a janela fechar: círculo verde, visto desenhado e uma frase curta. */
function SavedFlash({ created, name }: { created: boolean; name: string }) {
  return (
    <motion.div
      role="status" aria-live="assertive"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}
      className="fixed inset-0 z-[70] grid place-items-center bg-ink/55 p-4"
    >
      <motion.div
        initial={{ scale: 0.88, opacity: 0, y: 12 }} animate={{ scale: 1, opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 320, damping: 24 }}
        className="flex w-full max-w-sm flex-col items-center rounded-3xl bg-card px-8 pb-9 pt-10 text-center shadow-2xl"
      >
        <svg viewBox="0 0 96 96" className="size-24" aria-hidden>
          <motion.circle cx="48" cy="48" r="44" fill="var(--color-ok)" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 18 }} style={{ transformOrigin: '48px 48px' }} />
          <motion.path d="M28 49 L42 63 L69 34" fill="none" stroke="#fff" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.4, delay: 0.22, ease: 'easeOut' }} />
        </svg>
        <p className="mt-5 font-display text-2xl font-semibold">{created ? 'Produto criado!' : 'Produto salvo!'}</p>
        <p className="mt-1.5 break-words text-base text-muted">{name.trim() ? `${name.trim()} já está atualizado no cardápio.` : 'Tudo certo.'}</p>
      </motion.div>
    </motion.div>
  )
}

/** Cadastro do produto em 3 passos, no mesmo vaivém para criar e para editar. Tudo fica no rascunho até salvar. */
export default function ProductWizard({ initial, businessName, categories, storage, hasStock, onClose, onChanged }: {
  initial?: Product
  /** Nome da casa: aparece no topo do celular da prévia, igual ao cardápio do cliente. */
  businessName: string
  categories: Category[]
  storage: Storage | null
  hasStock: boolean
  onClose: () => void
  /** Recarrega a lista do fundo (e o espaço usado). */
  onChanged: () => Promise<Product[]>
}) {
  const { isOwner } = useCompanyAuth()
  const seq = useRef(0)
  const nextK = () => ++seq.current
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ step: number; message: string } | null>(null)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [productId, setProductId] = useState<string | null>(initial?.id ?? null)
  const [flash, setFlash] = useState<null | { created: boolean }>(null)
  const closeTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(closeTimer.current), [])
  const desktop = useDesktop()
  const vp = useViewport()
  const lay = layoutFor(vp, desktop)
  const bodyRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [photoIndex, setPhotoIndex] = useState(0) // foto mostrada no celular
  const [readingPhoto, setReadingPhoto] = useState(false)
  const [previewMode, setPreviewMode] = useState<PreviewMode>('foto')
  // Opção/grupo recém-criado (passo 2): a lista e o celular rolam até ele e o destacam por ~2,5 s.
  const [fresh, setFresh] = useState<string | null>(null)
  const freshTimer = useRef<number | undefined>(undefined)
  const markFresh = (id: string) => { window.clearTimeout(freshTimer.current); setFresh(id); freshTimer.current = window.setTimeout(() => setFresh(null), 2700) }
  useEffect(() => () => window.clearTimeout(freshTimer.current), [])
  useEffect(() => { window.clearTimeout(freshTimer.current); setFresh(null) }, [step]) // trocou de passo: o destaque não volta quando a pessoa retornar

  // ───── passo 1 ─────
  const [fields, setFields] = useState<ProductFields>(() => ({
    name: initial?.name ?? '', categoryId: initial?.categoryId ?? categories[0]?.id ?? '',
    price: initial ? (initial.priceCents / 100).toFixed(2).replace('.', ',') : '', description: initial?.description ?? '',
    prepMin: toInput(initial?.prepMinMinutes), prepMax: toInput(initial?.prepMaxMinutes),
    servesMin: toInput(initial?.servesMin ?? 1), servesMax: toInput(initial?.servesMax ?? 1), active: initial?.active ?? true,
  }))
  const set = <K extends keyof ProductFields>(k: K, v: ProductFields[K]) => setFields((f) => ({ ...f, [k]: v }))
  const [photos, setPhotos] = useState<DPhoto[]>(() => (initial?.images ?? []).map((i) => ({ key: i.id, id: i.id, url: i.url, crop: NO_CROP })))
  const serverIds = useRef<string[]>((initial?.images ?? []).map((i) => i.id)) // as fotos que o servidor tem, na ordem dele
  const [video, setVideo] = useState<DVideo>(() => (initial?.video ? { id: initial.video.id, url: initial.video.url, durationMs: initial.video.durationMs, bytes: initial.video.bytes } : null))
  const serverVideo = useRef<string | null>(initial?.video?.id ?? null) // o vídeo que o servidor tem

  // ───── passo 2: opções (carregadas do servidor ao editar) ─────
  const [groups, setGroups] = useState<DGroup[]>([])
  const [groupsLoad, setGroupsLoad] = useState<{ loading: boolean; error: string | null }>({ loading: !!initial, error: null })

  // ───── passo 3: ficha técnica ─────
  const canRecipe = hasStock && isOwner
  const steps = stepsFor(canRecipe) // sem estoque (ou sem ser o dono) são 2 passos: não existe passo vazio no lugar do estoque
  const [rows, setRows] = useState<DRecipeRow[]>([])
  const [items, setItems] = useState<StockItem[]>([])
  const [saved, setSaved] = useState<RecipeLine[]>([])
  const [stockLoad, setStockLoad] = useState<{ loading: boolean; error: string | null }>({ loading: canRecipe, error: null })
  const [reload, setReload] = useState(0)
  // combo e gasto de cada opção (v43/v44)
  const [products, setProducts] = useState<StockProduct[]>([])
  const [comps, setComps] = useState<DComp[]>([])
  const [optStock, setOptStock] = useState<Record<number, DOptStock>>({})
  const [optApi, setOptApi] = useState<ApiOptStock | null>(null)
  const optInit = useRef(false)

  // o que existia ao abrir (e depois de cada salvamento parcial): serve para saber o que mudou
  const [base, setBase] = useState<{ fields: string; photos: string; video: string; groups: string | null; recipe: string | null; comps: string | null; optStock: string | null }>(() => ({
    fields: fpFields(fields), photos: fpPhotos(photos), video: fpVideo(video), groups: initial ? null : '[]', recipe: canRecipe && initial ? null : canRecipe ? '[]' : null,
    comps: canRecipe && initial ? null : canRecipe ? '[]' : null, optStock: canRecipe && initial ? null : canRecipe ? '[]' : null,
  }))

  useEffect(() => {
    if (!initial) return
    let live = true
    setGroupsLoad({ loading: true, error: null })
    api<{ groups: ApiGroup[] }>(`/tenant/admin/products/${initial.id}/options`)
      .then((r) => {
        if (!live) return
        const d = toDraft(r.groups)
        setGroups(d)
        setBase((b) => ({ ...b, groups: fpGroups(d) }))
        setGroupsLoad({ loading: false, error: null })
      })
      .catch((e) => live && setGroupsLoad({ loading: false, error: errMsg(e) }))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial?.id, reload])

  useEffect(() => {
    if (!canRecipe) return
    let live = true
    setStockLoad({ loading: true, error: null })
    Promise.all([
      api<{ items: StockItem[] }>('/tenant/admin/stock/items'),
      initial ? api<{ lines: RecipeLine[] }>(`/tenant/admin/stock/recipes/${initial.id}`) : Promise.resolve({ lines: [] as RecipeLine[] }),
      api<{ products: StockProduct[] }>('/tenant/admin/stock/recipes'),
      initial ? api<ApiOptStock>(`/tenant/admin/stock/option-recipes/${initial.id}`) : Promise.resolve(null),
    ])
      .then(([i, r, list, o]) => {
        if (!live) return
        const rs = r.lines.map((l) => ({ key: nextK(), itemId: l.itemId, qty: l.qty, initial: l.qty }))
        const cs = (o?.components ?? []).map((c) => ({ key: nextK(), productId: c.productId, qty: String(c.qty) }))
        setItems(i.items); setSaved(r.lines); setRows(rs); setProducts(list.products); setComps(cs); setOptApi(o)
        setBase((b) => ({ ...b, recipe: fpRecipe(rs), comps: fpComps(cs), optStock: initial ? b.optStock : '[]' }))
        if (!initial) optInit.current = true
        setStockLoad({ loading: false, error: null })
      })
      .catch((e) => live && setStockLoad({ loading: false, error: errMsg(e) }))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRecipe, initial?.id, reload])

  // O gasto de cada opção chega pelo id da opção; as opções chegam por outra chamada. Quando as duas estão prontas, casa uma com a outra (uma vez).
  useEffect(() => {
    if (!initial || optInit.current || !optApi || groupsLoad.loading || groupsLoad.error || stockLoad.loading) return
    optInit.current = true
    const byId = new Map(optApi.groups.flatMap((g) => g.choices).map((c) => [c.id, c]))
    const st: Record<number, DOptStock> = {}
    for (const g of groups) for (const c of g.choices) {
      const a = c.id ? byId.get(c.id) : undefined
      if (!a) continue
      const o: DOptStock = {
        scalePct: a.scaleBps === 10000 ? '' : String(a.scaleBps / 100),
        usesProductId: a.usesProductId ?? '',
        rows: a.lines.map((l) => ({ key: nextK(), itemId: l.itemId, qty: Math.abs(l.qty), initial: Math.abs(l.qty), minus: l.qty < 0 })),
      }
      if (optDefined(o)) st[c.k] = o
    }
    setOptStock(st)
    setBase((b) => ({ ...b, optStock: fpOptStock(groups, st) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optApi, groups, groupsLoad.loading, groupsLoad.error, stockLoad.loading])

  function toDraft(list: ApiGroup[]): DGroup[] {
    return list.map((g) => ({
      k: nextK(), id: g.id, name: g.name, min: String(g.minSelect), max: String(g.maxSelect),
      choices: g.choices.map((c): DChoice => ({ k: nextK(), id: c.id, name: c.name, price: priceText(c.priceDeltaCents), active: c.active, imageUrl: c.imageUrl })),
    }))
  }

  const changed = {
    fields: fpFields(fields) !== base.fields,
    photos: fpPhotos(photos) !== base.photos,
    video: fpVideo(video) !== base.video,
    groups: base.groups != null && fpGroups(groups) !== base.groups,
    recipe: base.recipe != null && fpRecipe(rows) !== base.recipe,
    comps: base.comps != null && fpComps(comps) !== base.comps,
    optStock: base.optStock != null && fpOptStock(groups, optStock) !== base.optStock,
  }
  const dirty = changed.fields || changed.photos || changed.video || changed.groups || changed.recipe || changed.comps || changed.optStock || (!productId && (groups.length > 0 || rows.length > 0))

  const baseCents = parseBrl(fields.price) ?? 0
  const editing = !!productId
  const where = (n: number) => { setStep(n); setError(null); bodyRef.current?.scrollTo({ top: 0 }); scrollRef.current?.scrollTo({ top: 0 }) }
  /** "Próximo" confere só o passo em que a pessoa está, para o aviso aparecer no lugar certo (a barra de cima continua livre). */
  function next() {
    const problem = step === 0 ? fieldsProblem(fields) : step === 1 ? optionsProblem(groups) : null
    if (problem) return setError({ step, message: problem })
    where(step + 1)
  }

  /** Foto do produto: o que mudou no rascunho vira chamadas ao servidor. Apaga primeiro (libera vaga), depois envia, depois ordena. */
  async function syncPhotos(id: string) {
    const keep = new Set(photos.filter((p) => p.id && !p.recrop && !p.autoRecrop).map((p) => p.id!))
    // 1. prepara os arquivos novos AGORA, antes de apagar qualquer coisa (se falhar aqui, nada mudou)
    const prepared = new Map<string, Blob>()
    for (const p of photos) if (p.file || p.recrop || p.autoRecrop) prepared.set(p.key, await renderCrop(p.file ?? p.url, p.crop))
    // 2. apaga as que saíram (ou que vão ser trocadas pelo recorte novo)
    for (const sid of serverIds.current.filter((x) => !keep.has(x))) {
      await api(`/tenant/admin/products/${id}/photos/${sid}`, { method: 'DELETE' })
      serverIds.current = serverIds.current.filter((x) => x !== sid)
    }
    // 3. envia as novas
    const out: DPhoto[] = []
    for (const p of photos) {
      const blob = prepared.get(p.key)
      if (!blob) { out.push(p); continue }
      const r = await apiUpload<{ image: Image }>(`/tenant/admin/products/${id}/photos`, blob)
      serverIds.current = [...serverIds.current, r.image.id]
      if (p.file) URL.revokeObjectURL(p.url)
      const done: DPhoto = { key: p.key, id: r.image.id, url: r.image.url, crop: NO_CROP }
      out.push(done)
      setPhotos((cur) => cur.map((x) => (x.key === p.key ? done : x)))
    }
    // 4. ordem (a primeira é a capa)
    const order = out.map((p) => p.id!)
    if (order.length > 1 && JSON.stringify(order) !== JSON.stringify(serverIds.current)) await api(`/tenant/admin/products/${id}/photos/order`, { method: 'PUT', body: { order } })
    serverIds.current = order
    setBase((b) => ({ ...b, photos: fpPhotos(out) }))
  }

  /** Grupos e opções: o conjunto inteiro de uma vez; depois, a foto de cada opção (precisa do id que o servidor acabou de dar). */
  async function syncOptions(id: string): Promise<DGroup[]> {
    const body = {
      groups: groups.map((g) => ({
        id: g.id, name: g.name.trim(), minSelect: Number(g.min), maxSelect: Number(g.max),
        choices: g.choices.map((c) => ({ id: c.id, name: c.name.trim(), priceDeltaCents: c.price.trim() ? parseBrl(c.price)! : 0, active: c.active })),
      })),
    }
    const r = await api<{ groups: ApiGroup[] }>(`/tenant/admin/products/${id}/options`, { method: 'PUT', body })
    // guarda os ids novos já no rascunho: se um passo seguinte falhar, tentar de novo NÃO duplica grupos
    let next: DGroup[] = groups.map((g, gi) => ({ ...g, id: r.groups[gi]?.id, choices: g.choices.map((c, ci) => ({ ...c, id: r.groups[gi]?.choices[ci]?.id })) }))
    setGroups(next)
    for (const g of next) {
      for (const c of g.choices) {
        if (!c.id) continue
        if (c.newPhoto) {
          const up = await apiUpload<{ image: { url: string } }>(`/tenant/admin/products/${id}/choices/${c.id}/photo`, c.newPhoto, 'PUT')
          if (c.imageUrl?.startsWith('blob:')) URL.revokeObjectURL(c.imageUrl)
          next = next.map((x) => (x.k === g.k ? { ...x, choices: x.choices.map((y) => (y.k === c.k ? { ...y, imageUrl: up.image.url, newPhoto: undefined, photoRemoved: false } : y)) } : x))
          setGroups(next)
        } else if (c.photoRemoved) {
          await api(`/tenant/admin/products/${id}/choices/${c.id}/photo`, { method: 'DELETE' }).catch((e) => { if (!(e instanceof Error && /não tem foto/i.test(e.message))) throw e })
          next = next.map((x) => (x.k === g.k ? { ...x, choices: x.choices.map((y) => (y.k === c.k ? { ...y, photoRemoved: false } : y)) } : x))
          setGroups(next)
        }
      }
    }
    setBase((b) => ({ ...b, groups: fpGroups(next) }))
    return next
  }

  /**
   * Vídeo: tirou → apaga do servidor; escolheu um novo → envia (o servidor confere formato e duração). Trocar manda o novo
   * com ?replace=1: o antigo só sai depois que o novo foi aceito (vídeo em HEVC recusado não deixa o prato sem vídeo).
   */
  async function syncVideo(id: string) {
    if (serverVideo.current && !video) {
      await api(`/tenant/admin/products/${id}/video`, { method: 'DELETE' })
      serverVideo.current = null
    }
    if (video?.file) {
      const f = video.file
      const q = serverVideo.current ? '?replace=1' : ''
      const r = await apiUpload<{ video: NonNullable<Product['video']> }>(`/tenant/admin/products/${id}/video${q}`, f.type ? f : f.slice(0, f.size, 'video/mp4'))
      serverVideo.current = r.video.id
      const saved: DVideo = { id: r.video.id, url: r.video.url, durationMs: r.video.durationMs, bytes: r.video.bytes }
      setVideo(saved)
      setBase((b) => ({ ...b, video: fpVideo(saved) }))
    } else setBase((b) => ({ ...b, video: fpVideo(video) }))
  }

  async function save() {
    const p1 = fieldsProblem(fields)
    if (p1) { setError({ step: 0, message: p1 }); return setStep(0) }
    const p2 = optionsProblem(groups)
    if (p2) { setError({ step: 1, message: p2 }); return setStep(1) }
    const p3 = canRecipe ? recipeProblem(rows) : null
    if (p3) { setError({ step: 2, message: p3 }); return setStep(2) }
    const p4 = canRecipe ? compsProblem(comps) ?? optStockProblem(groups, optStock) : null
    if (p4) { setError({ step: 2, message: p4 }); return setStep(2) }

    setBusy(true)
    setError(null)
    let at = 0
    let id = productId
    const wasNew = !id
    try {
      if (!id || changed.fields) {
        const body = {
          name: fields.name.trim(), categoryId: fields.categoryId, priceCents: parseBrl(fields.price)!, description: fields.description, active: fields.active,
          prepMinMinutes: toNum(fields.prepMin), prepMaxMinutes: toNum(fields.prepMax), servesMin: toNum(fields.servesMin), servesMax: toNum(fields.servesMax),
        }
        const r = id
          ? await api<{ product: Product }>(`/tenant/admin/products/${id}`, { method: 'PATCH', body })
          : await api<{ product: Product }>('/tenant/admin/products', { method: 'POST', body })
        id = r.product.id
        setProductId(id) // se um passo seguinte falhar, tentar de novo atualiza este produto em vez de criar outro
        setBase((b) => ({ ...b, fields: fpFields(fields) }))
      }
      if (changed.photos || photos.some((p) => p.autoRecrop)) { at = 0; await syncPhotos(id) }
      if (changed.video) { at = 0; await syncVideo(id) }
      let finalGroups = groups
      if (changed.groups || (wasNew && groups.length > 0)) { at = 1; finalGroups = await syncOptions(id) }
      if (canRecipe && (changed.recipe || (wasNew && rows.length > 0))) {
        at = 2
        await api(`/tenant/admin/stock/recipes/${id}`, { method: 'PUT', body: { lines: rows.map((r) => ({ itemId: r.itemId, qty: r.qty })) } })
        setBase((b) => ({ ...b, recipe: fpRecipe(rows) }))
      }
      if (canRecipe && (changed.comps || (wasNew && comps.length > 0))) {
        at = 2
        await api(`/tenant/admin/stock/components/${id}`, { method: 'PUT', body: { components: comps.map((c) => ({ productId: c.productId, qty: Number(c.qty) })) } })
        setBase((b) => ({ ...b, comps: fpComps(comps) }))
      }
      if (canRecipe && (changed.optStock || (wasNew && finalGroups.some((g) => g.choices.some((c) => optDefined(optStock[c.k])))))) {
        at = 2
        // manda TODAS as opções que já têm id: as que ficaram sem nada preenchido voltam ao padrão (não gastam estoque)
        const choices = finalGroups.flatMap((g) => g.choices).filter((c) => c.id).map((c) => {
          const o = optDefined(optStock[c.k]) ? optStock[c.k]! : null
          return { choiceId: c.id!, scaleBps: o ? toBps(o.scalePct) : 10000, usesProductId: o?.usesProductId || null, lines: (o?.rows ?? []).map((r) => ({ itemId: r.itemId, qty: r.minus ? -(r.qty as number) : (r.qty as number) })) }
        })
        await api(`/tenant/admin/stock/option-recipes/${id}`, { method: 'PUT', body: { choices } })
        setBase((b) => ({ ...b, optStock: fpOptStock(finalGroups, optStock) }))
      }
      await onChanged()
      // o "foi salvo!" aparece por cima, o visto se desenha e só então a janela fecha
      setFlash({ created: wasNew })
      closeTimer.current = window.setTimeout(onClose, 1400)
    } catch (e) {
      const prefix = id && wasNew ? 'O produto foi criado, mas ' : ''
      const what = at === 1 ? 'as opções não foram salvas' : at === 2 ? 'a ficha técnica não foi salva' : 'as alterações não foram salvas'
      setError({ step: at, message: `${prefix}${prefix ? what : 'Não foi possível salvar'}: ${errMsg(e)}` })
      setStep(at)
      await onChanged().catch(() => undefined) // a lista do fundo já mostra o que ficou salvo
    } finally {
      setBusy(false)
    }
  }

  const s3 = canRecipe && step === 2
  const last = step === steps.length - 1
  const cover = photos[0]?.url ?? null
  const maxPhotos = storage?.maxPhotosPerProduct ?? 3

  // Fotos escolhidas pela área "Imagem do produto" do formulário (o celular tem a dele, com o mesmo limite).
  async function addPhotoFiles(files: FileList | File[]) {
    const list = [...files]
    if (!list.length) return
    setPhotoError(null)
    const free = maxPhotos - photos.length
    if (free <= 0) return setPhotoError(`Cada produto aceita ${maxPhotos} fotos. Tire uma para trocar por outra.`)
    const take = list.slice(0, free)
    if (list.length > free) setPhotoError(`Cada produto aceita ${maxPhotos} fotos. Só as primeiras couberam.`)
    setReadingPhoto(true)
    try {
      const made = await readPhotoFiles(take, setPhotoError)
      if (!made.length) return
      setPhotos((cur) => [...cur, ...made])
      setPhotoIndex(photos.length) // vai para a foto que acabou de entrar
      setPreviewMode('foto')
    } finally {
      setReadingPhoto(false)
    }
  }
  function removePhoto(key: string) {
    const gone = photos.find((p) => p.key === key)
    if (!gone) return
    if (gone.file) URL.revokeObjectURL(gone.url)
    setPhotos(photos.filter((p) => p.key !== key))
    setPhotoIndex((i) => Math.max(0, Math.min(i, photos.length - 2)))
  }

  // O que o cliente vê no Feed, montado com o que a pessoa já preencheu. Muda a cada letra digitada.
  const range = (a: string, b: string) => {
    const lo = toNum(a), hi = toNum(b)
    return lo != null && hi != null && Number.isInteger(lo) && Number.isInteger(hi) && lo >= 1 && hi >= lo ? { min: lo, max: hi } : null
  }
  const feed: FeedInfo = {
    businessName, categories: categories.map((c) => ({ id: c.id, name: c.name })), activeId: fields.categoryId,
    name: fields.name, description: fields.description, priceCents: baseCents,
    prep: range(fields.prepMin, fields.prepMax), serves: range(fields.servesMin, fields.servesMax),
    hasOptions: groups.some((g) => g.choices.some((c) => c.active)),
  }
  const toggle = <ModeToggle mode={previewMode} onChange={setPreviewMode} />
  const leftContent = step === 0
    ? (previewMode === 'video'
      ? <VideoStage video={video} phone={lay.phone} overlay={<FeedLook info={feed} />} bottom={toggle} slider={SLIDER} />
      : <PhotoStage photos={photos} onChange={setPhotos} index={photoIndex} onIndex={setPhotoIndex} max={maxPhotos} onError={setPhotoError} phone={lay.phone} overlay={<FeedLook info={feed} />} bottom={toggle} />)
    : <OptionsPreview groups={groups} setGroups={setGroups} name={fields.name} priceCents={baseCents} image={cover} feed={feed} phone={lay.phone} fresh={fresh} />

  const cardTitle = steps[step]!
  const cardHint = step === 0 ? 'Preencha os dados básicos.' : step === 1 ? 'Combos, complementos e adicionais que o cliente escolhe ao pedir.' : 'Quanto de cada insumo este produto consome em cada venda.'

  const infoForm = (
    <div className="space-y-5">
      {photoError && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-[15px] font-medium text-bad">{photoError}</p>}
      <Row label="Nome do produto" required count={`${fields.name.length}/80`}>{(fid) => <Input id={fid} value={fields.name} onChange={(e) => set('name', e.target.value)} maxLength={80} autoFocus={!initial && desktop} />}</Row>
      <div className="grid gap-5 sm:grid-cols-2">
        <Row label="Categoria" required>{(fid) => (
          <Select id={fid} value={fields.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
            {categories.length === 0 && <option value="">Crie uma categoria primeiro</option>}
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        )}</Row>
        <Row label="Preço (R$)" required>{(fid) => <Input id={fid} value={fields.price} onChange={(e) => set('price', e.target.value)} inputMode="decimal" placeholder="12,50" />}</Row>
      </div>
      <Row label="Descrição" count={`${fields.description.length}/500`} hint="O que vem no prato. Aparece embaixo da foto.">{(fid) => <Textarea id={fid} value={fields.description} onChange={(e) => set('description', e.target.value)} maxLength={500} className="!min-h-24" />}</Row>
      <div>
        <p className="mb-1.5 text-[15px] font-semibold">Imagem do produto</p>
        <PhotoShelf photos={photos} index={photoIndex} onIndex={(n) => { setPhotoIndex(n); setPreviewMode('foto') }} onRemove={removePhoto} onFiles={(f) => void addPhotoFiles(f)} reading={readingPhoto} max={maxPhotos} />
        <p className="mt-1.5 text-sm text-muted">A primeira é a capa. Enquadre e dê zoom no celular ao lado.</p>
      </div>
      <VideoPicker video={video} onChange={(v) => { setVideo(v); if (v) setPreviewMode('video') }} />
      <fieldset className="grid gap-5 border-t border-line pt-5 sm:grid-cols-2">
        <legend className="sr-only">Preparo e porção</legend>
        <div>
          <p className="mb-1.5 text-[15px] font-semibold">Tempo de preparo (minutos)</p>
          <div className="flex items-center gap-2">
            <Input aria-label="Preparo mínimo, em minutos" value={fields.prepMin} onChange={(e) => set('prepMin', e.target.value)} inputMode="numeric" placeholder="5" />
            <span className="text-[15px] text-muted">a</span>
            <Input aria-label="Preparo máximo, em minutos" value={fields.prepMax} onChange={(e) => set('prepMax', e.target.value)} inputMode="numeric" placeholder="10" />
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-[15px] font-semibold">Serve (pessoas)</p>
          <div className="flex items-center gap-2">
            <Input aria-label="Serve no mínimo, pessoas" value={fields.servesMin} onChange={(e) => set('servesMin', e.target.value)} inputMode="numeric" placeholder="1" />
            <span className="text-[15px] text-muted">a</span>
            <Input aria-label="Serve no máximo, pessoas" value={fields.servesMax} onChange={(e) => set('servesMax', e.target.value)} inputMode="numeric" placeholder="2" />
          </div>
        </div>
      </fieldset>
      <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-soft/40 px-4 py-3.5">
        <div><p className="text-[15px] font-semibold">Aparece no cardápio</p><p className="text-sm text-muted">Desligue quando acabar o produto. Ele some para o cliente, mas continua aqui.</p></div>
        <Switch checked={fields.active} onChange={(v) => set('active', v)} label="Aparece no cardápio" />
      </div>
    </div>
  )
  const optionsForm = groupsLoad.loading ? <p className="py-10 text-center text-base text-muted" role="status">Carregando as opções…</p>
    : groupsLoad.error ? <ErrorBox message={groupsLoad.error} onRetry={() => setReload((n) => n + 1)} />
    : <OptionsEditor groups={groups} setGroups={setGroups} basePriceCents={baseCents} nextK={nextK} fresh={fresh} onFresh={markFresh} />
  const stockForm = (
    <RecipeStep
      hasStock={hasStock} isOwner={isOwner} loading={stockLoad.loading} error={stockLoad.error} onRetry={() => setReload((n) => n + 1)}
      items={items} saved={saved} rows={rows} setRows={setRows} nextKey={nextK} productName={fields.name}
      products={products} selfId={productId} comps={comps} setComps={setComps} groups={groups} optStock={optStock} setOptStock={setOptStock}
      optSavedItemIds={new Set(optApi?.groups.flatMap((g) => g.choices.flatMap((c) => c.lines.map((l) => l.itemId))) ?? [])}
    />
  )

  const heading = initial ? 'Editar produto' : 'Criar produto'

  const body = (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={step} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.2 }}>
        {step === 0 ? infoForm : step === 1 ? optionsForm : stockForm}
      </motion.div>
    </AnimatePresence>
  )

  const footer = (
    <div className={cx('border-t border-line bg-card px-5 py-3.5 md:px-6', !desktop && 'sticky bottom-0 z-10 rounded-b-3xl')}>
      {error && <div className="mb-3"><ErrorBox message={error.message} /></div>}
      <div className="flex items-center justify-between gap-2 sm:gap-3">
        {step === 0
          ? <CancelButton variant="ghost" disabled={busy} className="min-h-12 !px-3 text-base sm:!px-5" />
          : <Button type="button" onClick={() => where(step - 1)} disabled={busy} className="min-h-12 text-base sm:min-w-28"><ChevronLeft className="size-5" aria-hidden /> Voltar</Button>}
        {!last && <Button type="button" variant="primary" onClick={next} disabled={busy} className="min-h-12 text-base sm:min-w-36">Próximo <ChevronRight className="size-5" aria-hidden /></Button>}
        {last && <Button type="button" variant="primary" loading={busy} onClick={() => void save()} className="min-h-12 text-base sm:min-w-44"><Check className="size-5" aria-hidden /><span>Salvar<span className="hidden sm:inline"> produto</span></span></Button>}
      </div>
    </div>
  )

  const card = (
    <section
      aria-label={cardTitle} data-testid="wizard-card"
      className={cx('ui-card flex min-w-0 flex-col rounded-3xl', desktop ? 'flex-1 overflow-hidden' : 'w-full')}
      style={desktop ? { height: lay.H, maxWidth: s3 ? 760 : 840 } : undefined}
    >
      <div className="px-5 pb-1 pt-5 md:px-6">
        <h3 className="font-display text-xl font-semibold">{cardTitle}</h3>
        <p className="mt-0.5 text-[15px] text-muted">{cardHint}</p>
      </div>
      <div ref={bodyRef} className={cx('px-5 pb-5 pt-4 md:px-6', desktop && 'min-h-0 flex-1 overflow-y-auto')}>{body}</div>
      {footer}
    </section>
  )

  return (
    <Modal title={heading} onClose={() => !busy && !flash && onClose()} screen dirty={dirty}>
      <MotionConfig reducedMotion="user">
        <header className="shrink-0 border-b border-line bg-card/70 px-4 backdrop-blur md:px-8">
          <div className="mx-auto flex h-16 max-w-[1280px] items-center gap-2">
            {step > 0 && <button type="button" onClick={() => where(step - 1)} disabled={busy} aria-label="Voltar um passo" className="-ml-2 grid size-11 place-items-center rounded-xl text-muted transition hover:bg-soft hover:text-ink"><ChevronLeft className="size-6" aria-hidden /></button>}
            <h2 className="min-w-0 flex-1 truncate font-display text-xl font-semibold">{heading}</h2>
            <ThemeButton />
            <ModalClose className="-mr-2" />
          </div>
          <div className="mx-auto max-w-[920px] pb-3"><StepProgress steps={steps} step={step} onGo={where} /></div>
        </header>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
          {desktop ? (
            // Computador: o celular (prévia do Feed) à esquerda e o cartão do formulário à direita, da mesma altura.
            // No passo do estoque o celular sai e o cartão fica sozinho, no centro.
            <div className="mx-auto flex items-start justify-center" style={{ maxWidth: lay.maxW, gap: GAP }}>
              {!s3 && <div style={{ width: lay.col }} className="shrink-0"><motion.div key={step === 0 ? `photo-${previewMode}` : 'preview'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>{leftContent}</motion.div></div>}
              {card}
            </div>
          ) : (
            // Celular/tablet: o celular da prévia em cima e o cartão embaixo.
            <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-5">
              {!s3 && <div style={{ width: lay.col }}><motion.div key={step === 0 ? `photo-${previewMode}` : 'preview'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>{leftContent}</motion.div></div>}
              {card}
            </div>
          )}
        </div>

        {flash && <SavedFlash created={flash.created} name={fields.name} />}
      </MotionConfig>
    </Modal>
  )
}
