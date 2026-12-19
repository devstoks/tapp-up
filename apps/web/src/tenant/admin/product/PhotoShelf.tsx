import { ImagePlus, Loader2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { cx } from '../../../panel/ui'
import type { DPhoto } from './draft'

/**
 * "Imagem do produto" no formulário: área de clicar ou arrastar e as miniaturas (a primeira é a capa). Clicar numa miniatura
 * mostra aquela foto no celular, onde se enquadra e dá zoom; o X tira a foto do rascunho. Mesmas fotos e mesmo limite do celular.
 */
export default function PhotoShelf({ photos, index, onIndex, onRemove, onFiles, reading, max }: {
  photos: DPhoto[]; index: number; onIndex: (n: number) => void; onRemove: (key: string) => void
  onFiles: (files: FileList | File[]) => void; reading: boolean; max: number
}) {
  const picker = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const full = photos.length >= max
  return (
    <div className="flex flex-wrap items-stretch gap-3">
      <button
        type="button" disabled={reading || full} onClick={() => picker.current?.click()}
        onDragOver={(e) => { e.preventDefault(); if (!full) setOver(true) }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!full) onFiles(e.dataTransfer.files) }}
        className={cx('flex min-h-[92px] min-w-56 flex-1 items-center gap-3.5 rounded-2xl border-2 border-dashed px-4 text-left transition disabled:cursor-not-allowed disabled:opacity-60', over ? 'border-brand bg-brand-soft' : 'border-edge bg-soft/40 hover:border-brand hover:bg-soft')}
      >
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">{reading ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <ImagePlus className="size-5" aria-hidden />}</span>
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold">{full ? `Limite de ${max} fotos` : 'Clique para adicionar ou arraste aqui'}</span>
          <span className="block text-sm text-muted">{full ? 'Tire uma foto para colocar outra.' : `JPG, PNG ou WEBP · até ${max} fotos`}</span>
        </span>
      </button>
      <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => { if (e.target.files) onFiles(e.target.files); e.target.value = '' }} />
      {photos.length > 0 && (
        <ul className="flex items-center gap-2.5" aria-label="Fotos do produto">
          {photos.map((p, n) => (
            <li key={p.key} className="relative">
              <button
                type="button" onClick={() => onIndex(n)} aria-current={n === Math.min(index, photos.length - 1)} aria-label={`Mostrar a foto ${n + 1}${n === 0 ? ' (capa)' : ''} no celular`}
                className={cx('block size-[76px] overflow-hidden rounded-xl border-2 bg-soft transition', n === Math.min(index, photos.length - 1) ? 'border-brand' : 'border-edge hover:border-muted')}
              ><img src={p.url} alt="" draggable={false} className="size-full object-cover" /></button>
              {n === 0 && <span className="pointer-events-none absolute inset-x-1 bottom-1 rounded-md bg-black/65 py-0.5 text-center text-[11px] font-semibold text-white">Capa</span>}
              <button type="button" onClick={() => onRemove(p.key)} aria-label={`Tirar a foto ${n + 1}`} className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-ink text-page shadow ring-2 ring-card"><X className="size-3.5" aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
