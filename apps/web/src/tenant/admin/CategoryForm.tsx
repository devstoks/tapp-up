/**
 * Criar ou editar uma categoria: nome, destaque e a IMAGEM do atalho no Cardápio do cliente — uma foto do aparelho (recortada no
 * quadrado) ou um ícone pronto de comida (biblioteca Lucide, busca em português) na cor escolhida. Prévia de como fica no app,
 * inclusive a barra fixa que aparece ao rolar (lá vira só o nome).
 */
import { Camera, ImagePlus, Search, Shapes, Trash2, UtensilsCrossed } from 'lucide-react'
import { mediaAt } from '../../lib/media'
import { useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { api, apiUpload, errMsg } from '../../lib/api'
import { useObjectUrl } from '../../lib/hooks'
import { FOOD_ICONS, ICON_TONES, foodIcon, searchFoodIcons, toneStyle } from '../../lib/foodIcons'
import { CROP, CropDialog } from '../../panel/CropDialog'
import { Button, CancelButton, ErrorBox, Field, Input, Modal, Switch, cx } from '../../panel/ui'
import type { Category } from '../types'

type Mode = 'photo' | 'icon'
/** As variáveis do tema do cliente que o ícone usa, apontando para a cor da loja do painel. */
const PREVIEW_VARS = { '--menu-accent': 'var(--co-accent, #f08a24)', '--c-accent-ink': 'var(--co-accent-ink, #b05409)', '--c-card': '#ffffff' } as CSSProperties

export function CategoryArt({ imageUrl, iconKey, iconTone, size = 64, className }: { imageUrl?: string | null; iconKey?: string | null; iconTone?: string | null; size?: number; className?: string }) {
  const ic = foodIcon(iconKey)
  if (imageUrl) return <img src={mediaAt(imageUrl, 320)} alt="" className={cx('shrink-0 rounded-2xl object-cover', className)} style={{ width: size, height: size }} />
  const Icon = ic?.Icon ?? UtensilsCrossed
  return (
    <span className={cx('grid shrink-0 place-items-center rounded-2xl', className)} style={{ width: size, height: size, ...PREVIEW_VARS, ...toneStyle(iconTone) }} aria-hidden>
      <Icon style={{ width: size * 0.46, height: size * 0.46 }} strokeWidth={1.9} />
    </span>
  )
}

export function CategoryForm({ initial, onClose, onSaved }: { initial?: Category; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial?.name ?? '')
  const [featured, setFeatured] = useState(initial?.featured ?? false)
  const [mode, setMode] = useState<Mode>(initial?.imageUrl ? 'photo' : 'icon')
  const [iconKey, setIconKey] = useState<string>(initial?.iconKey ?? guessIcon(initial?.name ?? '') ?? 'utensils-crossed')
  const [tone, setTone] = useState<string>(initial?.iconTone ?? 'brand')
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null)
  const photoObjUrl = useObjectUrl(photoBlob)
  const photo = photoBlob && photoObjUrl ? { blob: photoBlob, url: photoObjUrl } : null
  const [dropPhoto, setDropPhoto] = useState(false)
  const [cropFile, setCropFile] = useState<File | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const icons = useMemo(() => (q.trim() ? searchFoodIcons(q) : FOOD_ICONS), [q])
  const photoUrl = photo?.url ?? (dropPhoto ? null : initial?.imageUrl ?? null)
  const dirty = name !== (initial?.name ?? '') || featured !== (initial?.featured ?? false) || !!photoBlob || dropPhoto || mode !== (initial?.imageUrl ? 'photo' : 'icon') || (mode === 'icon' && (iconKey !== (initial?.iconKey ?? iconKey) || tone !== (initial?.iconTone ?? 'brand')))

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (mode === 'photo' && !photoUrl) return setError('Escolha uma foto ou troque para “Ícone pronto”.')
    setBusy(true)
    setError(null)
    try {
      // A Vitrine não sabe qual categoria é o destaque: só manda `featured` quando a pessoa mexeu nele (ou ao criar).
      const body = { name, ...(initial?.featured === undefined && featured === false && initial ? {} : { featured }), iconKey: mode === 'icon' ? iconKey : initial?.iconKey ?? null, iconTone: mode === 'icon' ? tone : initial?.iconTone ?? null }
      const saved = initial
        ? await api<{ category: Category }>(`/tenant/admin/categories/${initial.id}`, { method: 'PATCH', body })
        : await api<{ category: Category }>('/tenant/admin/categories', { method: 'POST', body })
      const id = saved.category?.id ?? initial?.id
      if (id && mode === 'photo' && photo) await apiUpload(`/tenant/admin/categories/${id}/image`, photo.blob, 'PUT')
      // Escolheu ícone (ou tirou a foto): a foto antiga sai, senão o app continuaria mostrando a foto.
      if (id && initial?.imageUrl && (mode === 'icon' || dropPhoto) && !photo) await api(`/tenant/admin/categories/${id}/image`, { method: 'DELETE' })
      onSaved()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  const art = (size: number) => <CategoryArt imageUrl={mode === 'photo' ? photoUrl : null} iconKey={iconKey} iconTone={tone} size={size} />

  return (
    <Modal side title={initial ? `Categoria: ${initial.name}` : 'Nova categoria'} onClose={onClose} dirty={dirty}
      footer={<div className="flex justify-end gap-2"><CancelButton /><Button type="submit" form="category-form" variant="primary" loading={busy}>{initial ? 'Salvar categoria' : 'Criar categoria'}</Button></div>}>
      <form id="category-form" onSubmit={submit} className="space-y-5">
        <Field label="Nome">{(id) => <Input id={id} value={name} onChange={(e) => { setName(e.target.value); if (!initial?.iconKey && mode === 'icon' && !q) { const g = guessIcon(e.target.value); if (g) setIconKey(g) } }} required maxLength={60} autoFocus />}</Field>

        <fieldset>
          <legend className="mb-2 text-[15px] font-semibold">Imagem da categoria</legend>
          <div role="tablist" aria-label="Imagem da categoria" className="mb-3 inline-flex gap-1 rounded-full bg-soft p-1">
            {([['photo', 'Foto do aparelho', Camera], ['icon', 'Ícone pronto', Shapes]] as const).map(([m, label, Icon]) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={cx('inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-[15px] font-semibold transition', mode === m ? 'bg-card text-ink shadow-[0_1px_3px_rgba(0,0,0,0.12)]' : 'text-muted hover:text-ink')}>
                <Icon className="size-4" aria-hidden /> {label}
              </button>
            ))}
          </div>

          {mode === 'photo' ? (
            <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line p-4">
              {photoUrl ? <img src={photoUrl} alt="Foto da categoria" className="size-24 rounded-2xl object-cover" /> : <span className="grid size-24 place-items-center rounded-2xl border-2 border-dashed border-line text-muted" aria-hidden><ImagePlus className="size-7" /></span>}
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-sm text-muted">Com foto, você escolhe do celular ou do computador e recorta no quadrado.</p>
                <div className="flex flex-wrap gap-2">
                  <Button small type="button" onClick={() => input.current?.click()} data-testid="category-photo"><ImagePlus className="size-4" aria-hidden /> {photoUrl ? 'Trocar e recortar' : 'Escolher foto'}</Button>
                  {photoUrl && <Button small type="button" variant="ghost" onClick={() => { setPhotoBlob(null); setDropPhoto(true) }}><Trash2 className="size-4" aria-hidden /> Tirar</Button>}
                </div>
              </div>
              <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setCropFile(f); e.target.value = '' }} />
            </div>
          ) : (
            <div className="space-y-3 rounded-2xl border border-line p-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input aria-label="Buscar ícone" placeholder="Buscar: café, pizza, doce…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
              </div>
              <ul role="radiogroup" aria-label="Ícone" className="grid max-h-64 grid-cols-[repeat(auto-fill,minmax(4.6rem,1fr))] gap-2 overflow-y-auto pr-1" data-testid="icon-grid">
                {icons.length === 0 && <li className="col-span-full py-4 text-center text-sm text-muted">Nenhum ícone com esse nome.</li>}
                {icons.map((ic) => (
                  <li key={ic.id}>
                    <button type="button" role="radio" aria-checked={iconKey === ic.id} onClick={() => setIconKey(ic.id)} className={cx('flex w-full flex-col items-center gap-1 rounded-xl border p-2 text-xs transition', iconKey === ic.id ? 'border-accent-ink bg-accent-soft/70 ring-1 ring-accent-ink' : 'border-line hover:bg-soft')}>
                      <ic.Icon className="size-6" strokeWidth={1.9} aria-hidden /><span className="w-full truncate text-center">{ic.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <div>
                <p className="mb-1.5 text-sm font-semibold">Cor do fundo</p>
                <div role="radiogroup" aria-label="Cor do fundo" className="flex flex-wrap gap-2">
                  {ICON_TONES.map((t) => (
                    <button key={t.id} type="button" role="radio" aria-checked={tone === t.id} onClick={() => setTone(t.id)} className={cx('inline-flex min-h-10 items-center gap-2 rounded-full border px-3 text-sm font-semibold', tone === t.id ? 'border-accent-ink ring-1 ring-accent-ink' : 'border-line hover:bg-soft')}>
                      <span className="size-5 rounded-full" style={{ ...PREVIEW_VARS, background: toneStyle(t.id).color }} aria-hidden /> {t.label}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-xs text-muted">Os ícones vêm da biblioteca Lucide, a mesma que o app já usa. A busca acha pelo nome em português.</p>
            </div>
          )}
        </fieldset>

        <div className="rounded-2xl bg-soft p-4" aria-label="Como fica no app">
          <p className="mb-3 text-sm font-semibold">Como fica no app</p>
          <div className="flex items-end gap-4">
            <span className="flex w-20 flex-col items-center gap-1.5 text-center text-xs font-medium">{art(64)}<span className="line-clamp-2">{name || 'Nome'}</span></span>
            <span className="min-w-0 flex-1">
              <span className="mb-1 block text-xs text-muted">Ao rolar, vira só o nome:</span>
              <span className="inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold text-white" style={{ background: 'var(--co-accent-ink, #b05409)' }}>{name || 'Nome'}</span>
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-2xl border border-line px-4 py-3">
          <div><p className="text-[15px] font-semibold">Categoria de destaque</p><p className="text-sm text-muted">O cardápio em Feed começa por ela. Só uma pode ser o destaque.</p></div>
          <Switch checked={featured} onChange={setFeatured} label="Categoria de destaque" />
        </div>
        {error && <ErrorBox message={error} />}
      </form>
      {cropFile && (
        <CropDialog file={cropFile} spec={CROP.category} title="Recortar a foto da categoria" onCancel={() => setCropFile(null)}
          onDone={(blob) => { setPhotoBlob(blob); setDropPhoto(false); setCropFile(null) }} />
      )}
    </Modal>
  )
}

/** Sugere um ícone pelo nome da categoria ("Cafés" → café). */
function guessIcon(name: string): string | null {
  const n = name.trim()
  if (n.length < 3) return null
  return searchFoodIcons(n)[0]?.id ?? null
}
