/**
 * Recortar imagem: a pessoa arrasta a foto dentro do quadro, aproxima e gira; o que fica fora do quadro não aparece no app.
 * Sai um arquivo já no formato certo (ex.: banner 1600 × 1000, logo 512 × 512), menor e sem os dados de GPS da foto do celular.
 * Usado em todos os envios de imagem: banners, logo, foto da loja, ícone da aba, foto da categoria e foto da opção do produto.
 */
import { ImagePlus, Minus, Plus, RotateCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { useObjectUrl } from '../lib/hooks'
import { Button, ErrorBox, Modal, cx } from './ui'

export type CropSpec = {
  /** Largura ÷ altura do quadro (1 = quadrado, 16/10 = banner...). */
  aspect: number
  outW: number
  outH: number
  /** PNG guarda a transparência (logo, ícone); JPEG é menor (fotos). */
  format?: 'jpeg' | 'png'
  round?: boolean
  /** Onde a imagem aparece ("Topo do Início, de ponta a ponta"). */
  where: string
  /** "1600 × 1000" etc., só para mostrar. */
  label?: string
}

type Crop = { zoom: number; x: number; y: number; rot: 0 | 90 | 180 | 270 }
const MIN_ZOOM = 1
const MAX_ZOOM = 4
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

function geometry(img: { w: number; h: number }, stage: { w: number; h: number }, c: Crop) {
  const turned = c.rot % 180 !== 0
  const rw = turned ? img.h : img.w
  const rh = turned ? img.w : img.h
  const s = Math.max(stage.w / rw, stage.h / rh) * c.zoom
  return { s, rw, rh, maxX: Math.max(0, (rw * s - stage.w) / 2 / stage.w), maxY: Math.max(0, (rh * s - stage.h) / 2 / stage.h) }
}
const fit = (img: { w: number; h: number }, stage: { w: number; h: number }, c: Crop): Crop => {
  const zoom = clamp(c.zoom, MIN_ZOOM, MAX_ZOOM)
  const g = geometry(img, stage, { ...c, zoom })
  return { ...c, zoom, x: clamp(c.x, -g.maxX, g.maxX), y: clamp(c.y, -g.maxY, g.maxY) }
}

/** Desenha o recorte no tamanho final. */
export async function renderCrop(src: Blob, spec: Pick<CropSpec, 'outW' | 'outH' | 'format'>, c: Crop): Promise<Blob> {
  const bmp = await createImageBitmap(src, { imageOrientation: 'from-image' })
  try {
    const out = { w: spec.outW, h: spec.outH }
    const img = { w: bmp.width, h: bmp.height }
    const g = geometry(img, out, c)
    const canvas = document.createElement('canvas')
    canvas.width = out.w
    canvas.height = out.h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Seu navegador não conseguiu preparar a imagem.')
    const png = spec.format === 'png'
    if (!png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.w, out.h) }
    ctx.imageSmoothingQuality = 'high'
    ctx.translate(out.w / 2 + c.x * out.w, out.h / 2 + c.y * out.h)
    ctx.rotate((c.rot * Math.PI) / 180)
    ctx.drawImage(bmp, (-img.w * g.s) / 2, (-img.h * g.s) / 2, img.w * g.s, img.h * g.s)
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, png ? 'image/png' : 'image/jpeg', 0.88))
    if (!blob) throw new Error('Não consegui preparar a imagem. Tente outra.')
    return blob
  } finally {
    bmp.close()
  }
}

/** Uma moldura que mostra a mesma parte da foto (para as prévias "Como fica no app"). */
function Framed({ url, img, c, className, round }: { url: string; img: { w: number; h: number }; c: Crop; className?: string; round?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const g = box.w ? geometry(img, box, c) : null
  return (
    <div ref={ref} className={cx('relative overflow-hidden bg-soft', round && 'rounded-full', className)}>
      {g && <img src={url} alt="" draggable={false} className="pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none"
        style={{ width: img.w * g.s, height: img.h * g.s, transform: `translate(-50%, -50%) translate(${c.x * box.w}px, ${c.y * box.h}px) rotate(${c.rot}deg)` }} />}
    </div>
  )
}

export function CropDialog({ file, spec, title = 'Ajustar imagem', previews, onCancel, onDone }: {
  file: File
  spec: CropSpec
  title?: string
  /** Prévias extras de "Como fica no app": recebem a moldura pronta. */
  previews?: (frame: (className: string, round?: boolean) => ReactNode) => ReactNode
  onCancel: () => void
  onDone: (blob: Blob) => Promise<void> | void
}) {
  const [src, setSrc] = useState<File>(file)
  const url = useObjectUrl(src) ?? ''
  const [img, setImg] = useState<{ w: number; h: number } | null>(null)
  const [c, setC] = useState<Crop>({ zoom: 1, x: 0, y: 0, rot: 0 })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const pan = useRef<{ x: number; y: number; c: Crop } | null>(null)
  const swap = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let alive = true
    setImg(null)
    setError(null)
    createImageBitmap(src, { imageOrientation: 'from-image' })
      .then((b) => { if (alive) { setImg({ w: b.width, h: b.height }); setC({ zoom: 1, x: 0, y: 0, rot: 0 }) } b.close() })
      .catch(() => alive && setError('Não consegui abrir essa foto. Tente uma em JPEG, PNG ou WebP.'))
    return () => { alive = false }
  }, [src])

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const set = useCallback((next: Crop) => { if (img && stage.w) setC(fit(img, stage, next)) }, [img, stage])
  const g = img && stage.w ? geometry(img, stage, c) : null

  const onDown = (e: RPointerEvent<HTMLDivElement>) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); pan.current = { x: e.clientX, y: e.clientY, c } }
  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (!pan.current || !stage.w) return
    set({ ...pan.current.c, x: pan.current.c.x + (e.clientX - pan.current.x) / stage.w, y: pan.current.c.y + (e.clientY - pan.current.y) / stage.h })
  }
  const onUp = () => { pan.current = null }
  const onKey = (e: React.KeyboardEvent) => {
    const d: Record<string, [number, number]> = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }
    if (d[e.key]) { e.preventDefault(); set({ ...c, x: c.x + d[e.key]![0], y: c.y + d[e.key]![1] }) }
    if (e.key === '+' || e.key === '=') set({ ...c, zoom: c.zoom + 0.1 })
    if (e.key === '-') set({ ...c, zoom: c.zoom - 0.1 })
  }

  async function finish() {
    setBusy(true)
    setError(null)
    try {
      const blob = await renderCrop(src, spec, c)
      await onDone(blob)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não consegui usar este recorte.')
      setBusy(false)
    }
  }

  const frame = (className: string, round?: boolean) => (img && url ? <Framed url={url} img={img} c={c} className={className} round={round} /> : <div className={cx('bg-soft', className)} />)

  return (
    <Modal title={title} onClose={onCancel} wide dirty={false}>
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_220px]">
        <div className="min-w-0 space-y-3">
          <p className="text-sm text-muted">{spec.where}{spec.label ? ` · ${spec.label}` : ''}</p>
          <div
            ref={stageRef} data-testid="crop-stage" tabIndex={0} role="application" aria-label="Arraste para posicionar a foto. Setas movem, + e − aproximam."
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
            onWheel={(e) => set({ ...c, zoom: c.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06) })}
            className={cx('relative w-full cursor-grab touch-none select-none overflow-hidden bg-[#2a2622] outline-none ring-accent-ink focus-visible:ring-2 active:cursor-grabbing', spec.round ? 'mx-auto max-w-[340px] rounded-full' : 'rounded-2xl')}
            style={{ aspectRatio: String(spec.aspect) }}
          >
            {g && img && url && <img src={url} alt="Foto sendo recortada" draggable={false} className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
              style={{ width: img.w * g.s, height: img.h * g.s, transform: `translate(-50%, -50%) translate(${c.x * stage.w}px, ${c.y * stage.h}px) rotate(${c.rot}deg)` }} />}
            <div aria-hidden className={cx('pointer-events-none absolute inset-0 border-2 border-white/80', spec.round ? 'rounded-full' : 'rounded-2xl')} />
            <div aria-hidden className="pointer-events-none absolute inset-0 [background:linear-gradient(to_right,transparent_33%,rgba(255,255,255,.25)_33%,rgba(255,255,255,.25)_calc(33%+1px),transparent_calc(33%+1px),transparent_66%,rgba(255,255,255,.25)_66%,rgba(255,255,255,.25)_calc(66%+1px),transparent_calc(66%+1px)),linear-gradient(to_bottom,transparent_33%,rgba(255,255,255,.25)_33%,rgba(255,255,255,.25)_calc(33%+1px),transparent_calc(33%+1px),transparent_66%,rgba(255,255,255,.25)_66%,rgba(255,255,255,.25)_calc(66%+1px),transparent_calc(66%+1px))]" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex min-w-48 flex-1 items-center gap-2 text-sm font-medium">
              <button type="button" onClick={() => set({ ...c, zoom: c.zoom - 0.2 })} aria-label="Afastar" className="grid size-9 place-items-center rounded-xl border border-line hover:bg-soft"><Minus className="size-4" aria-hidden /></button>
              <span className="sr-only">Aproximar</span>
              <input type="range" min={MIN_ZOOM} max={MAX_ZOOM} step={0.01} value={c.zoom} onChange={(e) => set({ ...c, zoom: Number(e.target.value) })} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label="Aproximar" />
              <button type="button" onClick={() => set({ ...c, zoom: c.zoom + 0.2 })} aria-label="Aproximar mais" className="grid size-9 place-items-center rounded-xl border border-line hover:bg-soft"><Plus className="size-4" aria-hidden /></button>
            </label>
            <Button small type="button" onClick={() => set({ zoom: c.zoom, x: 0, y: 0, rot: (((c.rot + 90) % 360) as Crop['rot']) })}><RotateCw className="size-4" aria-hidden /> Girar</Button>
            <Button small type="button" onClick={() => swap.current?.click()}><ImagePlus className="size-4" aria-hidden /> Trocar foto</Button>
            <input ref={swap} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setSrc(f); e.target.value = '' }} />
          </div>
          <p className="text-xs text-muted">Arraste a foto para posicionar. O que fica fora do quadro não aparece no app.</p>
        </div>
        <aside aria-label="Como fica no app" className="space-y-3">
          <p className="text-sm font-semibold">Como fica no app</p>
          {frame(spec.round ? 'mx-auto size-28' : 'w-full', spec.round)}
          {previews?.(frame)}
        </aside>
      </div>
      {error && <div className="mt-3"><ErrorBox message={error} /></div>}
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" onClick={onCancel}>Cancelar</Button>
        <Button type="button" variant="primary" loading={busy} disabled={!img} onClick={() => void finish()} data-testid="crop-use">Usar este recorte</Button>
      </div>
    </Modal>
  )
}

/** Medidas de cada uso (uma lista só, para todo envio de imagem do sistema recortar igual). */
export const CROP = {
  homeBanner: { aspect: 3 / 2, outW: 1500, outH: 1000, where: 'Topo do Início, de ponta a ponta', label: '1500 × 1000' },
  menuBanner: { aspect: 16 / 9, outW: 1600, outH: 900, where: 'Banner do Cardápio (carrossel do topo)', label: '1600 × 900' },
  midBanner: { aspect: 16 / 5, outW: 1600, outH: 500, where: 'Faixa entre as categorias do Cardápio', label: '1600 × 500' },
  storePhoto: { aspect: 3 / 2, outW: 1500, outH: 1000, where: 'Foto da loja: primeira foto do Início', label: '1500 × 1000' },
  logo: { aspect: 1, outW: 512, outH: 512, format: 'png', round: true, where: 'Logo: Início, cabeçalho do Cardápio e menu do painel', label: '512 × 512' },
  favicon: { aspect: 1, outW: 256, outH: 256, format: 'png', where: 'Ícone da aba do navegador e da tela inicial do celular', label: '256 × 256' },
  club: { aspect: 16 / 10, outW: 1280, outH: 800, where: 'Carrossel do Clube, no Perfil do cliente', label: '1280 × 800' },
  category: { aspect: 1, outW: 600, outH: 600, where: 'Atalho da categoria no Cardápio', label: '600 × 600' },
  option: { aspect: 1, outW: 800, outH: 800, where: 'Foto da opção do produto', label: '800 × 800' },
} satisfies Record<string, CropSpec>
