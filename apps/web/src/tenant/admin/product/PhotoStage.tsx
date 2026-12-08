import { ChevronLeft, ChevronRight, ImagePlus, Loader2, Minus, Plus, Replace, Star, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { cx } from '../../../panel/ui'
import { MAX_ZOOM, MIN_ZOOM, clampCrop, isDefaultCrop, isOffVertical, loadBitmap, shownSize } from './crop'
import { NO_CROP, type Crop, type DPhoto } from './draft'
import { PhoneFrame, ROW_B, ROW_H } from './PhoneFrame'

const uid = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random()).slice(2))

/** Barra de zoom na vertical, na lateral do palco. Sem foto fica apagada. */
function ZoomSlider({ value, onChange, disabled }: { value: number; onChange: (z: number) => void; disabled: boolean }) {
  const track = useRef<HTMLDivElement>(null)
  const pct = (value - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)
  const fromPointer = (clientY: number) => {
    const r = track.current!.getBoundingClientRect()
    const t = 1 - Math.min(1, Math.max(0, (clientY - r.top) / r.height)) // em cima = mais zoom
    onChange(MIN_ZOOM + t * (MAX_ZOOM - MIN_ZOOM))
  }
  const down = (e: RPointerEvent) => {
    if (disabled) return
    e.currentTarget.setPointerCapture(e.pointerId)
    fromPointer(e.clientY)
  }
  const move = (e: RPointerEvent) => { if (!disabled && e.currentTarget.hasPointerCapture(e.pointerId)) fromPointer(e.clientY) }
  const key = (e: KeyboardEvent) => {
    const step = (MAX_ZOOM - MIN_ZOOM) / 20
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); onChange(Math.min(MAX_ZOOM, value + step)) }
    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); onChange(Math.max(MIN_ZOOM, value - step)) }
  }
  return (
    <div className={cx('flex w-9 shrink-0 flex-col items-center gap-2 py-1', disabled && 'opacity-40')}>
      <button type="button" disabled={disabled} onClick={() => onChange(Math.min(MAX_ZOOM, value + 0.25))} aria-label="Aproximar" className="grid size-8 place-items-center rounded-full border border-line bg-card text-ink hover:bg-soft disabled:cursor-not-allowed"><Plus className="size-4" aria-hidden /></button>
      <div
        ref={track} role="slider" tabIndex={disabled ? -1 : 0} aria-label="Zoom da foto" aria-orientation="vertical"
        aria-valuemin={MIN_ZOOM} aria-valuemax={MAX_ZOOM} aria-valuenow={Number(value.toFixed(2))} aria-valuetext={`${value.toFixed(1).replace('.', ',')}×`}
        onPointerDown={down} onPointerMove={move} onKeyDown={key}
        className="relative w-9 flex-1 touch-none cursor-pointer outline-none focus-visible:[&>span:first-child]:ring-2 focus-visible:[&>span:first-child]:ring-brand/50"
      >
        <span className="absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full bg-line" />
        <span className="absolute bottom-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full bg-brand/70" style={{ height: `${pct * 100}%` }} />
        <span className="absolute left-1/2 size-5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-brand bg-card shadow" style={{ bottom: `${pct * 100}%` }} />
      </div>
      <button type="button" disabled={disabled} onClick={() => onChange(Math.max(MIN_ZOOM, value - 0.25))} aria-label="Afastar" className="grid size-8 place-items-center rounded-full border border-line bg-card text-ink hover:bg-soft disabled:cursor-not-allowed"><Minus className="size-4" aria-hidden /></button>
    </div>
  )
}

/** Setas de trocar de foto: vidro transparente com a seta branca, para a foto continuar bem visível por trás. */
const arrowBtn = 'grid size-11 place-items-center rounded-full bg-black/20 text-white ring-1 ring-white/45 backdrop-blur-[3px] transition hover:bg-black/40 [&>svg]:drop-shadow-[0_1px_2px_rgba(0,0,0,.6)]'
/** Botões da barra acima do celular: com texto, para quem nunca viu o sistema entender de cara. */
const toolBtn = 'inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-card px-3 text-[14px] font-semibold text-ink shadow transition hover:bg-soft disabled:cursor-wait disabled:opacity-60'
/** Botões da barra com a foto já escolhida: ficam sempre numa linha só, na largura do celular, e se ajustam a ela (ver `toolTier`). */
const rowBtn = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-[14px] font-semibold shadow transition disabled:cursor-wait disabled:opacity-60'
/** Cores da barra: botão comum, o de apagar e a "Capa" quando a foto mostrada já é a capa. */
const rowIdle = 'bg-card text-ink hover:bg-soft'
const rowDanger = 'bg-card text-bad hover:bg-bad-soft'
const rowCover = 'cursor-default bg-brand text-white'

/**
 * A prévia do produto no passo 1: um "celular" 9:16, como o cliente vê no Feed. Foto vazia = área branca com "+".
 * Tem recorte no lugar (arrastar), zoom na lateral, setas entre as fotos (como no Instagram) e até `max` fotos.
 * A faixa amarela no alto é a área reservada às categorias do cardápio: fica vazia de propósito, para não pôr o assunto da foto embaixo dela.
 */
/** A foto do produto dentro do celular da prévia: arrastar enquadra, o controle ao lado dá zoom. `overlay` = o texto do Feed por cima. */
export default function PhotoStage({ photos, onChange, max, onError, phone, overlay }: { photos: DPhoto[]; onChange: (next: DPhoto[]) => void; max: number; onError: (msg: string | null) => void; phone: { w: number; h: number }; overlay?: ReactNode }) {
  const [index, setIndex] = useState(0)
  const [reading, setReading] = useState(false)
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const [natural, setNatural] = useState<Record<string, { w: number; h: number }>>({})
  const [dragOver, setDragOver] = useState(false)
  const stageRef = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const replacing = useRef(false)
  const pan = useRef<{ x: number; y: number; crop: Crop } | null>(null)

  const i = Math.min(index, Math.max(0, photos.length - 1))
  const cur = photos[i]
  const free = max - photos.length

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setStage({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  const nat = cur ? natural[cur.key] : undefined
  const setCrop = useCallback((key: string, crop: Crop) => {
    onChange(photos.map((p) => (p.key === key ? { ...p, crop, ...(p.id ? { recrop: !isDefaultCrop(crop) } : {}) } : p)))
  }, [photos, onChange])

  // Zoom com a roda do mouse (precisa de ouvinte não passivo para segurar a rolagem da página).
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {})
  wheelRef.current = (e) => {
    if (!cur || !nat || stage.w === 0) return
    e.preventDefault()
    setCrop(cur.key, clampCrop({ ...cur.crop, zoom: cur.crop.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08) }, nat, stage))
  }
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const h = (e: WheelEvent) => wheelRef.current(e)
    el.addEventListener('wheel', h, { passive: false })
    return () => el.removeEventListener('wheel', h)
  }, [])

  async function accept(files: FileList | File[] | null) {
    const list = [...(files ?? [])]
    if (!list.length) return
    onError(null)
    const slots = replacing.current ? 1 : free
    if (slots <= 0) return onError(`Cada produto aceita ${max} fotos. Tire uma para trocar por outra.`)
    const take = list.slice(0, slots)
    if (!replacing.current && list.length > slots) onError(`Cada produto aceita ${max} fotos. Só as primeiras couberam.`)
    setReading(true)
    const made: DPhoto[] = []
    try {
      for (const f of take) {
        if (!/^image\//.test(f.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)) { onError(`"${f.name}" não é uma imagem. Use JPEG, PNG ou WebP.`); continue }
        try { (await loadBitmap(f)).close() } catch (e) { onError(e instanceof Error ? e.message : 'Não consegui abrir essa foto.'); continue }
        made.push({ key: uid(), url: URL.createObjectURL(f), file: f, crop: NO_CROP })
      }
    } finally {
      setReading(false)
    }
    if (!made.length) return
    if (replacing.current && cur) {
      if (cur.file) URL.revokeObjectURL(cur.url)
      onChange(photos.map((p, n) => (n === i ? made[0]! : p)))
    } else {
      onChange([...photos, ...made])
      setIndex(photos.length) // vai para a foto que acabou de entrar
    }
  }

  function choose(forReplace: boolean) {
    replacing.current = forReplace
    picker.current?.click()
  }

  function remove() {
    if (!cur) return
    if (cur.file) URL.revokeObjectURL(cur.url)
    onChange(photos.filter((p) => p.key !== cur.key))
    setIndex(Math.max(0, i - 1))
  }

  function makeCover() {
    if (!cur || i === 0) return
    onChange([cur, ...photos.filter((p) => p.key !== cur.key)])
    setIndex(0)
  }

  const down = (e: RPointerEvent) => {
    if (!cur || !nat) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pan.current = { x: e.clientX, y: e.clientY, crop: cur.crop }
  }
  const move = (e: RPointerEvent) => {
    if (!pan.current || !cur || !nat || stage.w === 0) return
    const dx = (e.clientX - pan.current.x) / stage.w
    const dy = (e.clientY - pan.current.y) / stage.h
    setCrop(cur.key, clampCrop({ ...pan.current.crop, x: pan.current.crop.x + dx, y: pan.current.crop.y + dy }, nat, stage))
  }
  const up = () => { pan.current = null }
  const key = (e: KeyboardEvent) => {
    if (!cur || !nat) return
    const s = 0.02
    const d: Record<string, [number, number]> = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }
    if (d[e.key]) { e.preventDefault(); setCrop(cur.key, clampCrop({ ...cur.crop, x: cur.crop.x + d[e.key]![0], y: cur.crop.y + d[e.key]![1] }, nat, stage)) }
    if (e.key === '+' || e.key === '=') { e.preventDefault(); setCrop(cur.key, clampCrop({ ...cur.crop, zoom: cur.crop.zoom + 0.1 }, nat, stage)) }
    if (e.key === '-') { e.preventDefault(); setCrop(cur.key, clampCrop({ ...cur.crop, zoom: cur.crop.zoom - 0.1 }, nat, stage)) }
  }

  const size = cur && nat && stage.w > 0 ? shownSize(nat, stage, cur.crop.zoom) : null

  // A barra de botões da foto nunca quebra de linha: com o celular largo mostra ícone + texto; mais estreito, só o texto; bem estreito, só o ícone.
  const tier = phone.w >= 368 ? 'full' : phone.w >= 282 ? 'text' : 'icon'
  const iconOnly = tier === 'icon'
  const showIcon = tier !== 'text'
  const label = (t: string) => (iconOnly ? null : t)
  const off = !!nat && isOffVertical(nat.w, nat.h)
  const caption = cur
    ? off ? `Fora da vertical · arraste e use o zoom` : `Foto ${i + 1} de ${photos.length}${i === 0 ? ' (capa)' : ''} · arraste para enquadrar`
    : `Até ${max} fotos · toque no celular`

  return (
    <div className="flex items-stretch justify-center gap-3" style={{ height: phone.h + ROW_H + ROW_B }}>
      <div className="flex flex-col items-center" style={{ width: phone.w }}>
        <div className="flex shrink-0 flex-nowrap items-center justify-center gap-1.5" style={{ minHeight: ROW_H, width: phone.w }}>
          {cur ? (
            <>
              {free > 0 && <button type="button" onClick={() => choose(false)} disabled={reading} aria-label="Adicionar outra foto" title="Adicionar outra foto" className={cx(rowBtn, rowIdle, iconOnly && 'min-w-11 px-0')}>{showIcon && (reading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />)}{label('Adicionar')}</button>}
              <button type="button" onClick={() => choose(true)} disabled={reading} aria-label="Trocar esta foto por outra" title="Trocar esta foto por outra" className={cx(rowBtn, rowIdle, iconOnly && 'min-w-11 px-0')}>{showIcon && <Replace className="size-4" aria-hidden />}{label('Trocar')}</button>
              <button
                type="button" onClick={makeCover} aria-pressed={i === 0}
                aria-label={i === 0 ? 'Esta foto é a capa' : 'Usar esta foto como capa'} title={i === 0 ? 'Esta foto é a capa do produto' : 'Usar esta foto como capa'}
                className={cx(rowBtn, i === 0 ? rowCover : rowIdle, iconOnly && 'min-w-11 px-0')}
              >{showIcon && <Star className={cx('size-4', i === 0 && 'fill-current')} aria-hidden />}{label('Capa')}</button>
              <button type="button" onClick={remove} aria-label="Tirar esta foto" title="Tirar esta foto" className={cx(rowBtn, rowDanger, iconOnly && 'min-w-11 px-0')}>{showIcon && <Trash2 className="size-4" aria-hidden />}{label('Tirar')}</button>
            </>
          ) : (
            <button type="button" onClick={() => choose(false)} disabled={reading} className={toolBtn}>{reading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}Adicionar foto</button>
          )}
        </div>
        <PhoneFrame w={phone.w} h={phone.h}>
          <div
            ref={stageRef}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); replacing.current = false; void accept(e.dataTransfer.files) }}
            className={cx('absolute inset-0 overflow-hidden bg-[#1c1c18]', dragOver && 'ring-4 ring-inset ring-brand')}
          >
            {!cur ? (
              <button
                type="button" onClick={() => choose(false)} disabled={reading} aria-label="Adicionar foto do produto"
                className="absolute inset-0 grid place-items-center bg-gradient-to-br from-[#4a2a12] via-[#2a1a0e] to-[#150e08] text-white/80 transition hover:text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-brand disabled:cursor-wait"
              >
                <span className="flex flex-col items-center gap-3">
                  <span className="grid size-16 place-items-center rounded-full border-2 border-dashed border-white/60">{reading ? <Loader2 className="size-8 animate-spin" aria-hidden /> : <Plus className="size-8" strokeWidth={1.75} aria-hidden />}</span>
                  <span className="text-[15px] font-semibold">Adicionar foto</span>
                </span>
              </button>
            ) : (
              <div
                role="group" aria-label={`Enquadramento da foto ${i + 1} de ${photos.length}. Arraste para mover, use o zoom ao lado.`} tabIndex={0}
                onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}
                className={cx('absolute inset-0 touch-none select-none outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-brand', nat ? 'cursor-grab active:cursor-grabbing' : '')}
              >
                <img
                  key={cur.key} src={cur.url} alt={`Foto ${i + 1} do produto`} draggable={false}
                  onLoad={(e) => {
                    const t = e.currentTarget
                    setNatural((m) => ({ ...m, [cur.key]: { w: t.naturalWidth, h: t.naturalHeight } }))
                    // Foto já salva que NÃO é vertical (de antes do recorte automático): marca para ser recortada de novo ao salvar, do jeito que está na prévia.
                    if (cur.id && !cur.autoRecrop && isOffVertical(t.naturalWidth, t.naturalHeight)) onChange(photos.map((p) => (p.key === cur.key ? { ...p, autoRecrop: true } : p)))
                  }}
                  className={size ? 'pointer-events-none absolute left-1/2 top-1/2 max-w-none' : 'pointer-events-none absolute inset-0 size-full object-cover'}
                  style={size ? { width: size.w, height: size.h, transform: `translate(calc(-50% + ${cur.crop.x * stage.w}px), calc(-50% + ${cur.crop.y * stage.h}px))` } : undefined}
                />
              </div>
            )}

            {/* O texto do Feed (nome, preço, categorias…) vem de fora e muda enquanto a pessoa digita. Não pega o mouse: arrastar a foto continua funcionando. */}
            {overlay}

            {cur && (
              <>
                {photos.length > 1 && (
                  <>
                    <button type="button" onClick={() => setIndex((i - 1 + photos.length) % photos.length)} aria-label="Foto anterior" className={cx(arrowBtn, 'absolute left-2 top-[46%] z-30')}><ChevronLeft className="size-6" strokeWidth={2.4} aria-hidden /></button>
                    <button type="button" onClick={() => setIndex((i + 1) % photos.length)} aria-label="Próxima foto" className={cx(arrowBtn, 'absolute right-2 top-[46%] z-30')}><ChevronRight className="size-6" strokeWidth={2.4} aria-hidden /></button>
                  </>
                )}
                <div className="absolute inset-x-0 bottom-[17px] z-30 flex items-center justify-center gap-1.5">
                  {photos.map((p, n) => (
                    <button key={p.key} type="button" onClick={() => setIndex(n)} aria-label={`Ir para a foto ${n + 1}`} aria-current={n === i} className="grid h-5 place-items-center px-0.5">
                      <span className={cx('block h-1.5 rounded-full shadow transition-all', n === i ? 'w-6 bg-white' : 'w-1.5 bg-white/60')} />
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </PhoneFrame>
        <div className="flex shrink-0 items-center justify-center" style={{ height: ROW_B }}>
          <p className="rounded-full bg-ink/75 px-3.5 py-1.5 text-center text-[13.5px] font-medium leading-tight text-white">{caption}</p>
        </div>
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => { void accept(e.target.files); e.target.value = '' }} />
      </div>
      <div className="flex" style={{ paddingTop: ROW_H, paddingBottom: ROW_B }}>
        <ZoomSlider value={cur?.crop.zoom ?? 1} disabled={!cur || !nat} onChange={(z) => cur && nat && setCrop(cur.key, clampCrop({ ...cur.crop, zoom: z }, nat, stage))} />
      </div>
    </div>
  )
}
