import { ImagePlus, Loader2, Star, Trash2 } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { api, apiUpload, errMsg } from '../../lib/api'
import { bytesLabel, brl, parseBrl } from '../../lib/format'
import { prepareImage } from '../../lib/image'
import { Button, ErrorBox, Field, Input, Modal, Select, Switch, Textarea, cx, useToast } from '../../panel/ui'
import type { Category, Product, Storage } from '../types'
import OptionsEditor from './OptionsEditor'

const toInput = (n: number | null | undefined) => (n == null ? '' : String(n))
const toNum = (s: string) => (s.trim() === '' ? null : Number(s))

/** Até 3 fotos por produto. A primeira é a capa. Cada foto é reduzida no próprio aparelho antes de subir. */
function Photos({ product, storage, onChanged }: { product: Product; storage: Storage | null; onChanged: () => Promise<void> }) {
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null) // "enviando" ou id da foto sendo mexida
  const max = storage?.maxPhotosPerProduct ?? 3
  const free = max - product.images.length

  async function add(files: FileList | null) {
    if (!files?.length) return
    const list = [...files].slice(0, free)
    if (files.length > free) toast(`Cada produto aceita ${max} fotos. Vou enviar só ${free}.`, 'bad')
    setBusy('enviando')
    try {
      for (const f of list) {
        const blob = await prepareImage(f)
        await apiUpload(`/tenant/admin/products/${product.id}/photos`, blob)
        await onChanged()
      }
    } catch (e) {
      toast(errMsg(e), 'bad')
      await onChanged()
    } finally {
      setBusy(null)
      if (input.current) input.current.value = ''
    }
  }

  async function remove(id: string) {
    setBusy(id)
    try {
      await api(`/tenant/admin/products/${product.id}/photos/${id}`, { method: 'DELETE' })
      await onChanged()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(null)
    }
  }

  async function makeCover(id: string) {
    setBusy(id)
    try {
      const order = [id, ...product.images.map((i) => i.id).filter((x) => x !== id)]
      await api(`/tenant/admin/products/${product.id}/photos/order`, { method: 'PUT', body: { order } })
      await onChanged()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <p className="mb-2 text-sm font-medium">Fotos ({product.images.length} de {max})</p>
      <ul className="grid grid-cols-3 gap-3">
        {product.images.map((img, n) => (
          <li key={img.id} className="relative aspect-square overflow-hidden rounded-xl border border-line bg-soft">
            <img src={img.url} alt={`Foto ${n + 1} de ${product.name}`} className="size-full object-cover" />
            {n === 0 && <span className="absolute left-1.5 top-1.5 rounded-full bg-ink/75 px-2 py-0.5 text-[11px] font-medium text-white">Capa</span>}
            <div className="absolute inset-x-0 bottom-0 flex justify-end gap-1 bg-gradient-to-t from-ink/70 to-transparent p-1.5">
              {n > 0 && <button type="button" onClick={() => void makeCover(img.id)} disabled={!!busy} aria-label="Usar como capa" className="grid size-8 place-items-center rounded-lg bg-white/90 text-ink disabled:opacity-50"><Star className="size-4" aria-hidden /></button>}
              <button type="button" onClick={() => void remove(img.id)} disabled={!!busy} aria-label="Apagar foto" className="grid size-8 place-items-center rounded-lg bg-white/90 text-bad disabled:opacity-50"><Trash2 className="size-4" aria-hidden /></button>
            </div>
            {busy === img.id && <div className="absolute inset-0 grid place-items-center bg-white/60"><Loader2 className="size-5 animate-spin" aria-hidden /></div>}
          </li>
        ))}
        {free > 0 && (
          <li>
            <button type="button" onClick={() => input.current?.click()} disabled={!!busy} className="grid aspect-square w-full place-items-center rounded-xl border-2 border-dashed border-line text-muted transition hover:border-brand hover:text-brand disabled:opacity-60">
              {busy === 'enviando' ? <span className="flex flex-col items-center gap-1 text-xs"><Loader2 className="size-5 animate-spin" aria-hidden /> Enviando</span> : <span className="flex flex-col items-center gap-1 text-xs"><ImagePlus className="size-6" aria-hidden /> Adicionar</span>}
            </button>
          </li>
        )}
      </ul>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => void add(e.target.files)} />
      <p className="mt-2 text-xs text-muted">A foto é reduzida no seu aparelho antes de enviar{storage ? ` (limite de ${bytesLabel(storage.maxPhotoBytes)} cada)` : ''}.</p>
    </div>
  )
}

export default function ProductForm({ initial, categories, storage, onClose, onChanged }: {
  initial?: Product
  categories: Category[]
  storage: Storage | null
  onClose: () => void
  /** Recarrega a lista do fundo (e o espaço usado). Devolve a lista nova para o formulário achar o produto atualizado. */
  onChanged: () => Promise<Product[]>
}) {
  const toast = useToast()
  const [saved, setSaved] = useState<Product | undefined>(initial) // depois de criar, o mesmo formulário passa a permitir fotos
  const [name, setName] = useState(initial?.name ?? '')
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? categories[0]?.id ?? '')
  const [price, setPrice] = useState(initial ? (initial.priceCents / 100).toFixed(2).replace('.', ',') : '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [prepMin, setPrepMin] = useState(toInput(initial?.prepMinMinutes))
  const [prepMax, setPrepMax] = useState(toInput(initial?.prepMaxMinutes))
  const [servesMin, setServesMin] = useState(toInput(initial?.servesMin ?? 1))
  const [servesMax, setServesMax] = useState(toInput(initial?.servesMax ?? 1))
  const [active, setActive] = useState(initial?.active ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const priceCents = parseBrl(price)
    if (priceCents == null || priceCents < 1) return setError('Informe o preço (ex.: 12,50).')
    setBusy(true)
    setError(null)
    const body = {
      name, categoryId, priceCents, description, active,
      prepMinMinutes: toNum(prepMin), prepMaxMinutes: toNum(prepMax), servesMin: toNum(servesMin), servesMax: toNum(servesMax),
    }
    try {
      const r = saved
        ? await api<{ product: Product }>(`/tenant/admin/products/${saved.id}`, { method: 'PATCH', body })
        : await api<{ product: Product }>('/tenant/admin/products', { method: 'POST', body })
      await onChanged()
      if (saved) { toast('Produto salvo.'); onClose() }
      else { setSaved(r.product); toast('Produto criado. Agora dá para adicionar fotos.') }
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  // As fotos mexem no produto já salvo; este estado local acompanha a lista do fundo.
  const [images, setImages] = useState(saved?.images ?? [])
  const current = saved ? { ...saved, images } : null
  async function refreshPhotos() {
    const list = await onChanged()
    const fresh = list.find((p) => p.id === saved?.id)
    if (fresh) setImages(fresh.images)
  }

  return (
    <Modal title={initial ? 'Editar produto' : saved ? 'Produto criado' : 'Novo produto'} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nome">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus={!initial} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Categoria">{(id) => <Select id={id} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
          <Field label="Preço (R$)">{(id) => <Input id={id} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="12,50" required />}</Field>
        </div>
        <Field label="Descrição" hint="O que vem no prato. Aparece embaixo da foto.">{(id) => <Textarea id={id} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} className="!min-h-20" />}</Field>
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="sr-only">Preparo e porção</legend>
          <div>
            <p className="mb-1.5 text-sm font-medium">Tempo de preparo (minutos)</p>
            <div className="flex items-center gap-2">
              <Input aria-label="Mínimo" value={prepMin} onChange={(e) => setPrepMin(e.target.value)} inputMode="numeric" placeholder="5" required />
              <span className="text-sm text-muted">a</span>
              <Input aria-label="Máximo" value={prepMax} onChange={(e) => setPrepMax(e.target.value)} inputMode="numeric" placeholder="10" required />
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium">Serve (pessoas)</p>
            <div className="flex items-center gap-2">
              <Input aria-label="Mínimo" value={servesMin} onChange={(e) => setServesMin(e.target.value)} inputMode="numeric" placeholder="1" required />
              <span className="text-sm text-muted">a</span>
              <Input aria-label="Máximo" value={servesMax} onChange={(e) => setServesMax(e.target.value)} inputMode="numeric" placeholder="2" required />
            </div>
          </div>
        </fieldset>
        <div className="flex items-center justify-between gap-3 rounded-xl bg-soft px-3 py-2.5">
          <div><p className="text-sm font-medium">Aparece no cardápio</p><p className="text-xs text-muted">Desligue quando acabar o produto. Ele some para o cliente, mas continua aqui.</p></div>
          <Switch checked={active} onChange={setActive} label="Aparece no cardápio" />
        </div>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>{saved && !initial ? 'Fechar' : 'Cancelar'}</Button>
          <Button type="submit" variant="primary" loading={busy}>{saved ? 'Salvar alterações' : `Criar produto${price && parseBrl(price) ? ` (${brl(parseBrl(price)!)})` : ''}`}</Button>
        </div>
      </form>
      <div className={cx('mt-5 border-t border-line pt-5', !current && 'opacity-60')}>
        {current ? <Photos product={current} storage={storage} onChanged={refreshPhotos} /> : <p className="text-sm text-muted">Salve o produto para adicionar até 3 fotos.</p>}
      </div>
      <div className={cx('mt-5 border-t border-line pt-5', !current && 'opacity-60')}>
        {current ? <OptionsEditor productId={current.id} basePriceCents={current.priceCents} /> : <p className="text-sm text-muted">Salve o produto para configurar opções (tamanho, adicionais…).</p>}
      </div>
    </Modal>
  )
}
