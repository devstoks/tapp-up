import { mediaAt } from '../../lib/media'
/**
 * Vitrine: o que o cliente vê no Início e no Cardápio do celular, numa LISTA na mesma ordem do app (cada tipo com a sua cor) e,
 * ao lado, a prévia do celular montada com as telas reais do app, que muda na hora.
 *
 *   Início (laranja) · Cardápio, de cima para baixo: banner do topo (azul) → categorias com foto (roxo) → fileiras (verde) e categorias
 *   (roxo), na ordem que você arrastar, com banners acima de uma categoria (azul) · Aparência (rosa).
 *
 * Clicar num bloco abre o editor de lado, com Salvar e o aviso "Sair sem salvar?". Toda imagem passa pelo recorte antes de subir.
 */
import {
  ArrowDown, ArrowUp, CalendarDays, Check, Flame, GripVertical, Home, ImagePlus, LayoutGrid, Loader2, Lock, Moon, Palette, Pencil, Plus, Rows3,
  Search, Smartphone, Sparkles, Sun, SunMoon, Trash2, X,
} from 'lucide-react'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react'
import { api, apiUpload, errMsg } from '../../lib/api'
import { bytesLabel, brl } from '../../lib/format'
import { useLoad, useObjectUrl } from '../../lib/hooks'
import { CROP, CropDialog, type CropSpec } from '../../panel/CropDialog'
import { Badge, Button, CancelButton, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Switch, Textarea, useToast, cx } from '../../panel/ui'
import type { Category, TenantInfo } from '../types'
import { useCompanyAuth } from './auth'
import { CategoryArt, CategoryForm } from './CategoryForm'
import {
  ACTIONS, TONES, bannerStatus, whyHidden,
  type Action, type Banner, type FocusKey, type PickProduct, type Placement, type Showcase, type Theme, type Tone, type VitrineData as Data,
} from './vitrineShared'
import type { PreviewMode, PreviewScreen } from './VitrinePreview'

// A prévia usa as telas do cliente (e a animação delas): só é baixada por quem abre a Vitrine.
const VitrinePreview = lazy(() => import('./VitrinePreview'))

function useRun(reload: () => Promise<unknown>) {
  const toast = useToast()
  return async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn()
      await reload()
      if (ok) toast(ok)
      return true
    } catch (e) {
      toast(errMsg(e), 'bad')
      return false
    }
  }
}

const CROP_OF: Record<Placement, CropSpec> = { HOME: CROP.homeBanner, MENU: CROP.menuBanner, MENU_MID: CROP.midBanner }
const RATIO: Record<Placement, string> = { HOME: 'aspect-[3/2]', MENU: 'aspect-[16/9]', MENU_MID: 'aspect-[16/5]' }
const PLACE_NAME: Record<Placement, string> = { HOME: 'Banner do Início', MENU: 'Banner do topo do Cardápio', MENU_MID: 'Banner no meio do Cardápio' }

// ───────────────────────────── Editor de banner (de lado) ─────────────────────────────

function BannerForm({ data, placement, initial, above: aboveStart, onClose, onSaved }: {
  data: Data; placement: Placement; initial?: Banner; above?: string | null; onClose: () => void; onSaved: () => void
}) {
  const photoOnly = placement === 'HOME' // o Início mostra só a foto: sem texto e sem botão
  const [title, setTitle] = useState(initial?.title ?? '')
  const [text, setText] = useState(initial?.text ?? '')
  const [action, setAction] = useState<Action>(initial?.action ?? 'NONE')
  const [ctaLabel, setCtaLabel] = useState(initial?.ctaLabel ?? '')
  const [productId, setProductId] = useState(initial?.productId ?? data.products.find((p) => p.active)?.id ?? '')
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? data.categories[0]?.id ?? '')
  const [url, setUrl] = useState(initial?.url ?? '')
  const [above, setAbove] = useState(initial?.aboveCategoryId ?? aboveStart ?? '')
  const [startsOn, setStartsOn] = useState(initial?.startsOn ?? '')
  const [endsOn, setEndsOn] = useState(initial?.endsOn ?? '')
  const [active, setActive] = useState(initial?.active ?? true)
  const [blob, setBlob] = useState<Blob | null>(null)
  const [removeImage, setRemoveImage] = useState(false)
  const [cropFile, setCropFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [del, setDel] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const preview = useObjectUrl(blob)
  const shown = preview ?? (removeImage ? null : initial?.imageUrl ?? null)
  const run = useRun(async () => onSaved())

  const start = JSON.stringify([initial?.title ?? '', initial?.text ?? '', initial?.action ?? 'NONE', initial?.ctaLabel ?? '', initial?.aboveCategoryId ?? aboveStart ?? '', initial?.startsOn ?? '', initial?.endsOn ?? '', initial?.active ?? true])
  const now = JSON.stringify([title, text, action, ctaLabel, above, startsOn, endsOn, active])
  const dirty = start !== now || !!blob || removeImage

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (photoOnly && !shown) return setError('O banner do Início é só a foto: escolha uma imagem.')
    setBusy(true)
    setError(null)
    const body = {
      title: title.trim() || (photoOnly ? 'Foto do Início' : title), text: photoOnly ? null : text.trim() || null, action, ctaLabel: photoOnly || action === 'NONE' ? null : ctaLabel.trim() || null, active,
      productId: action === 'PRODUCT' ? productId || null : null, categoryId: action === 'CATEGORY' ? categoryId || null : null, url: action === 'LINK' ? url.trim() || null : null,
      startsOn: startsOn || null, endsOn: endsOn || null,
      ...(placement === 'MENU_MID' ? { aboveCategoryId: above || null } : {}),
    }
    try {
      const saved = initial
        ? await api<{ banner: Banner }>(`/tenant/admin/vitrine/banners/${initial.id}`, { method: 'PATCH', body })
        : await api<{ banner: Banner }>('/tenant/admin/vitrine/banners', { method: 'POST', body: { ...body, placement } })
      if (blob) await apiUpload(`/tenant/admin/vitrine/banners/${saved.banner.id}/image`, blob, 'PUT')
      else if (removeImage && initial?.imageUrl) await api(`/tenant/admin/vitrine/banners/${saved.banner.id}/image`, { method: 'DELETE' })
      onSaved()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  const aboveName = data.categories.find((c) => c.id === above)?.name
  const heading = initial ? (placement === 'MENU_MID' && aboveName ? `Banner acima de ${aboveName}` : PLACE_NAME[placement]) : `Novo ${PLACE_NAME[placement].toLowerCase()}`
  return (
    <Modal side title={heading} onClose={onClose} dirty={dirty} badge={dirty ? <Badge tone="warn">Não salvo</Badge> : undefined}
      footer={<div className="flex items-center justify-between gap-2">
        {initial ? <Button type="button" variant="ghost" className="text-bad" onClick={() => setDel(true)}><Trash2 className="size-4" aria-hidden /> Excluir banner</Button> : <span />}
        <div className="flex gap-2"><CancelButton /><Button type="submit" form="banner-form" variant="primary" loading={busy}>Salvar</Button></div>
      </div>}>
      <form id="banner-form" onSubmit={submit} className="space-y-4">
        <div>
          <p className="mb-1.5 text-[15px] font-semibold">Imagem</p>
          <div className={cx('relative w-full overflow-hidden rounded-2xl border border-line bg-soft', RATIO[placement])}>
            {shown ? <img src={shown} alt="Imagem do banner" className="size-full object-cover" /> : <div className="grid size-full place-items-center text-muted"><ImagePlus className="size-7" aria-hidden /></div>}
            {!photoOnly && shown && (title || text) && (
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-3 text-white">
                <p className="font-bold leading-tight">{title}</p>{text && <p className="text-sm opacity-90">{text}</p>}
              </div>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button small type="button" onClick={() => input.current?.click()} data-testid="banner-image"><ImagePlus className="size-4" aria-hidden /> {shown ? 'Trocar e recortar' : 'Escolher e recortar'}</Button>
            {shown && <Button small type="button" variant="ghost" onClick={() => { setBlob(null); setRemoveImage(true) }}><Trash2 className="size-4" aria-hidden /> Tirar</Button>}
          </div>
          <p className="mt-1.5 text-xs text-muted">Qualquer foto serve: depois de escolher, você recorta no formato certo ({CROP_OF[placement].label}).{initial?.imageBytes && !blob && !removeImage ? ` Ocupa ${bytesLabel(initial.imageBytes)}.` : ''}</p>
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setCropFile(f); e.target.value = '' }} />
        </div>

        {photoOnly ? (
          <>
            <p className="rounded-xl bg-soft px-3 py-2.5 text-sm text-muted">O banner do Início é só a foto, de ponta a ponta, com o logo e o nome da loja por cima. Sem texto e sem botão.</p>
            <Field label="Nome (só para você)" hint="Para achar na lista. O cliente não vê.">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} placeholder="Ex.: Salão à noite" />}</Field>
          </>
        ) : (
          <>
            <Field label="Título" hint="Curto e direto. Ex.: Combo de Natal.">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} required />}</Field>
            <Field label="Texto (opcional)" hint="Uma frase. Ex.: Café + bolo por R$ 19,90.">{(id) => <Textarea id={id} rows={2} className="min-h-0" value={text} onChange={(e) => setText(e.target.value)} maxLength={140} />}</Field>
          </>
        )}

        {placement === 'MENU_MID' && (
          <Field label="Onde aparece" hint="O banner fica logo acima da categoria escolhida.">{(id) => (
            <Select id={id} value={above} onChange={(e) => setAbove(e.target.value)}>
              <option value="">Antes da primeira categoria</option>
              {data.categories.map((c) => <option key={c.id} value={c.id}>Acima de {c.name}</option>)}
            </Select>
          )}</Field>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Ao tocar">{(id) => <Select id={id} value={action} onChange={(e) => setAction(e.target.value as Action)}>{ACTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>}</Field>
          {!photoOnly && action !== 'NONE' && <Field label="Texto do botão" hint="Ex.: Ver combo, Pedir agora.">{(id) => <Input id={id} value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} maxLength={24} />}</Field>}
        </div>
        {action === 'PRODUCT' && (
          <Field label="Produto">{(id) => (
            <Select id={id} value={productId} onChange={(e) => setProductId(e.target.value)} required>
              {data.products.map((p) => <option key={p.id} value={p.id}>{p.name}{p.active ? '' : ' (fora do cardápio)'}</option>)}
            </Select>
          )}</Field>
        )}
        {action === 'CATEGORY' && <Field label="Categoria">{(id) => <Select id={id} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>{data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>}
        {action === 'LINK' && <Field label="Link" hint="Precisa começar com https://">{(id) => <Input id={id} type="url" inputMode="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} maxLength={300} required />}</Field>}

        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-[15px] font-semibold"><CalendarDays className="size-4 text-muted" aria-hidden /> Datas (opcional)</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Começa em">{(id) => <Input id={id} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />}</Field>
            <Field label="Termina em">{(id) => <Input id={id} type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} />}</Field>
          </div>
          <p className="mt-1.5 text-xs text-muted">Em branco = sempre no ar. As datas valem pelo horário de Brasília.</p>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-2xl border border-line px-4 py-3">
          <div><p className="text-[15px] font-semibold">Ligado</p><p className="text-sm text-muted">Aparece para o cliente nas datas acima.</p></div>
          <Switch checked={active} onChange={setActive} label="Banner ligado" />
        </div>
        {error && <ErrorBox message={error} />}
      </form>
      {cropFile && <CropDialog file={cropFile} spec={CROP_OF[placement]} title="Recortar o banner" onCancel={() => setCropFile(null)} onDone={(b) => { setBlob(b); setRemoveImage(false); setCropFile(null) }} />}
      {del && initial && (
        <Modal title={`Excluir "${initial.title}"?`} onClose={() => setDel(false)} dirty={false}>
          <p className="text-sm text-muted">O banner e a imagem dele saem de vez. Se só quer parar de mostrar por um tempo, é melhor desligar.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setDel(false)}>Voltar</Button>
            <Button variant="danger" onClick={() => void run(() => api(`/tenant/admin/vitrine/banners/${initial.id}`, { method: 'DELETE' }), 'Banner excluído.')}>Excluir banner</Button>
          </div>
        </Modal>
      )}
    </Modal>
  )
}

// ───────────────────────────── Lista de banners de um lugar (de lado) ─────────────────────────────

function BannerList({ data, place, reload, onClose, onEdit }: { data: Data; place: Placement; reload: () => Promise<unknown>; onClose: () => void; onEdit: (b: Banner | 'new') => void }) {
  const run = useRun(reload)
  const list = data.banners.filter((b) => b.placement === place && (place !== 'MENU_MID'))
  const full = list.length >= data.rules.maxBannersPerPlacement
  const move = (i: number, dir: -1 | 1) => {
    const ids = list.map((b) => b.id)
    const j = i + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
    void run(() => api('/tenant/admin/vitrine/banner-order', { method: 'PUT', body: { placement: place, ids } }))
  }
  return (
    <Modal side title={place === 'HOME' ? 'Banner do Início' : 'Banner do topo do Cardápio'} onClose={onClose} dirty={false}
      footer={<div className="flex justify-between gap-2"><Button onClick={onClose}>Fechar</Button><Button variant="primary" disabled={full} onClick={() => onEdit('new')}><Plus className="size-4" aria-hidden /> {place === 'HOME' ? 'Adicionar foto' : 'Novo banner'}</Button></div>}>
      <p className="mb-3 text-sm text-muted">{place === 'HOME'
        ? 'Fotos de ponta a ponta no topo do Início. A primeira é a foto da loja (Ajustes → Marca da loja); as daqui vêm depois. Com mais de uma, passa sozinho a cada 5 segundos.'
        : 'Carrossel de promoções, combos e lançamentos logo abaixo do cabeçalho do Cardápio. Com mais de um, vira carrossel.'}</p>
      {place === 'HOME' && (
        <div className="mb-3 flex items-center gap-3 rounded-2xl border border-dashed border-line bg-soft/60 p-2.5">
          <div className={cx('w-28 shrink-0 overflow-hidden rounded-lg bg-soft', RATIO.HOME)}>{data.storeBannerUrl ? <img src={mediaAt(data.storeBannerUrl, 320)} alt="" className="size-full object-cover" /> : <span className="grid size-full place-items-center text-muted"><Home className="size-5" aria-hidden /></span>}</div>
          <div className="min-w-0 flex-1"><p className="font-semibold">Foto da loja</p><p className="text-sm text-muted">{data.storeBannerUrl ? 'Sempre a primeira. Troque em Ajustes → Marca da loja.' : 'Ainda sem foto. Envie em Ajustes → Marca da loja.'}</p></div>
          <Lock className="size-4 shrink-0 text-muted" aria-hidden />
        </div>
      )}
      {list.length === 0 ? <p className="rounded-2xl border-2 border-dashed border-line px-4 py-6 text-center text-sm text-muted">Nenhum banner aqui ainda.</p> : (
        <ul className="space-y-2">
          {list.map((b, i) => {
            const st = bannerStatus(b)
            return (
              <li key={b.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-card p-2.5">
                <button type="button" onClick={() => onEdit(b)} className={cx('w-28 shrink-0 overflow-hidden rounded-lg bg-soft', RATIO[place])} aria-label={`Editar ${b.title}`}>
                  {b.imageUrl ? <img src={mediaAt(b.imageUrl, 480)} alt="" loading="lazy" className={cx('size-full object-cover', !b.live && 'opacity-60')} /> : <span className="grid size-full place-items-center text-muted"><ImagePlus className="size-5" aria-hidden /></span>}
                </button>
                <div className="min-w-0 flex-1 basis-32"><p className="truncate font-semibold">{b.title}</p><Badge tone={st.tone}>{st.label}</Badge></div>
                <div className="flex items-center gap-1">
                  <button onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Subir ${b.title}`} className="rounded-lg p-2 text-muted hover:bg-soft disabled:opacity-30"><ArrowUp className="size-4" aria-hidden /></button>
                  <button onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={`Descer ${b.title}`} className="rounded-lg p-2 text-muted hover:bg-soft disabled:opacity-30"><ArrowDown className="size-4" aria-hidden /></button>
                  <Switch checked={b.active} onChange={(v) => void run(() => api(`/tenant/admin/vitrine/banners/${b.id}`, { method: 'PATCH', body: { active: v } }))} label={`Banner ${b.title} ligado`} />
                  <button onClick={() => onEdit(b)} aria-label={`Editar ${b.title}`} className="rounded-lg p-2 text-muted hover:bg-soft"><Pencil className="size-4" aria-hidden /></button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {full && <p className="mt-2 text-xs text-muted">Este lugar já tem {data.rules.maxBannersPerPlacement} banners (o máximo).</p>}
    </Modal>
  )
}

// ───────────────────────────── Fileiras de produtos ─────────────────────────────

/** Escolher produtos e a ordem. Os de cima são os primeiros que o cliente vê. */
function ProductPicker({ data, ids, setIds }: { data: Data; ids: string[]; setIds: (v: string[]) => void }) {
  const [q, setQ] = useState('')
  const byId = useMemo(() => new Map(data.products.map((p) => [p.id, p])), [data.products])
  const max = data.rules.maxManualProducts
  const rest = data.products.filter((p) => !ids.includes(p.id) && p.name.toLowerCase().includes(q.trim().toLowerCase()))
  const move = (i: number, dir: -1 | 1) => {
    const next = [...ids]
    const j = i + dir
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j]!, next[i]!]
    setIds(next)
  }
  const thumb = (p: PickProduct) => (p.imageUrl ? <img src={mediaAt(p.imageUrl, 160)} alt="" className="size-10 shrink-0 rounded-lg object-cover" /> : <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-soft text-muted"><ImagePlus className="size-4" aria-hidden /></span>)

  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1.5 text-[15px] font-semibold">Na vitrine ({ids.length}/{max})</p>
        {ids.length === 0 ? <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-sm text-muted">Nenhum produto ainda. Escolha na lista abaixo.</p> : (
          <ul className="space-y-1.5">
            {ids.map((id, i) => {
              const p = byId.get(id)
              if (!p) return null
              return (
                <li key={id} className="flex items-center gap-2 rounded-xl border border-line px-2 py-1.5">
                  <span className="w-5 text-center text-xs tabular-nums text-muted">{i + 1}</span>
                  {thumb(p)}
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{p.name}</span><span className="block text-xs text-muted">{brl(p.priceCents)}{p.active ? '' : ' · fora do cardápio (o cliente não vê)'}</span></span>
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Subir ${p.name}`} className="rounded-lg p-1.5 text-muted hover:bg-soft disabled:opacity-30"><ArrowUp className="size-4" aria-hidden /></button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === ids.length - 1} aria-label={`Descer ${p.name}`} className="rounded-lg p-1.5 text-muted hover:bg-soft disabled:opacity-30"><ArrowDown className="size-4" aria-hidden /></button>
                  <button type="button" onClick={() => setIds(ids.filter((x) => x !== id))} aria-label={`Tirar ${p.name}`} className="rounded-lg p-1.5 text-muted hover:bg-bad-soft hover:text-bad"><X className="size-4" aria-hidden /></button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <div>
        <p className="mb-1.5 text-[15px] font-semibold">Adicionar produtos</p>
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input aria-label="Buscar produto" placeholder="Buscar produto" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
        <ul className="max-h-64 space-y-1 overflow-y-auto pr-1">
          {rest.length === 0 && <li className="px-2 py-3 text-center text-sm text-muted">{data.products.length === ids.length ? 'Todos os produtos já estão na vitrine.' : 'Nenhum produto encontrado.'}</li>}
          {rest.map((p) => (
            <li key={p.id}>
              <button type="button" disabled={ids.length >= max} onClick={() => setIds([...ids, p.id])} className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-soft disabled:opacity-40">
                {thumb(p)}
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{p.name}</span><span className="block text-xs text-muted">{brl(p.priceCents)}{p.active ? '' : ' · fora do cardápio'}</span></span>
                <Plus className="size-4 text-muted" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {ids.length >= max && <p className="mt-1 text-xs text-muted">Chegou ao máximo de {max} produtos por vitrine.</p>}
      </div>
    </div>
  )
}


function ShowcaseForm({ data, initial, reload, onClose, onSaved }: { data: Data; initial?: Showcase; reload: () => Promise<unknown>; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [ids, setIds] = useState<string[]>(initial?.productIds ?? [])
  const [mode, setMode] = useState<'AUTO' | 'MANUAL'>(initial?.mode ?? 'MANUAL')
  const [active, setActive] = useState(initial?.active ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [del, setDel] = useState(false)
  const run = useRun(reload)
  const builtin = !!initial && initial.kind !== 'CUSTOM'
  const manual = !builtin || mode === 'MANUAL'
  const dirty = title !== (initial?.title ?? '') || ids.join() !== (initial?.productIds ?? []).join() || mode !== (initial?.mode ?? 'MANUAL') || active !== (initial?.active ?? true)
  const how = builtin && mode === 'AUTO'
    ? initial!.kind === 'BEST_SELLERS'
      ? `Automático: os que mais saíram nos últimos ${data.rules.bestSellersDays} dias (até ${data.rules.autoLimit}). Pedido cancelado e produto fora do cardápio não contam.`
      : `Automático: os cadastrados nos últimos ${data.rules.newsDays} dias (até ${data.rules.autoLimit}). Só aparece se o cardápio também tiver produtos mais antigos.`
    : `Você escolhe os produtos e a ordem (até ${data.rules.maxManualProducts}).`
  const hidden = initial ? whyHidden({ ...initial, active, mode }, data.rules) : null

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (initial) await api(`/tenant/admin/vitrine/showcases/${initial.id}`, { method: 'PATCH', body: { title, active, ...(builtin ? { mode } : {}), ...(manual ? { productIds: ids } : {}) } })
      else await api('/tenant/admin/vitrine/showcases', { method: 'POST', body: { title, productIds: ids } })
      onSaved()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Modal side title={initial ? initial.title : 'Nova fileira de produtos'} onClose={onClose} dirty={dirty} badge={dirty ? <Badge tone="warn">Não salvo</Badge> : undefined}
      footer={<div className="flex items-center justify-between gap-2">
        {initial && !builtin ? <Button type="button" variant="ghost" className="text-bad" onClick={() => setDel(true)}><Trash2 className="size-4" aria-hidden /> Excluir fileira</Button> : <span />}
        <div className="flex gap-2"><CancelButton /><Button type="submit" form="showcase-form" variant="primary" loading={busy}>Salvar</Button></div>
      </div>}>
      <form id="showcase-form" onSubmit={submit} className="space-y-4">
        <Field label="Título da fileira" hint="O que o cliente lê acima da fileira. Ex.: Combos especiais, Para o dia a dia.">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={40} required />}</Field>
        {builtin && (
          <div role="tablist" aria-label="Como escolher os produtos" className="inline-flex gap-1 rounded-full bg-[#e8e8ed] p-1">
            {([['AUTO', 'Automático'], ['MANUAL', 'Escolher à mão']] as const).map(([m, label]) => (
              <button key={m} role="tab" type="button" aria-selected={mode === m} onClick={() => setMode(m)}
                className={cx('inline-flex min-h-10 items-center rounded-full px-4 text-[15px] font-semibold transition', mode === m ? 'bg-card text-ink shadow-[0_1px_3px_rgba(0,0,0,0.12)]' : 'text-muted hover:text-ink')}>{label}</button>
            ))}
          </div>
        )}
        <p className="text-sm text-muted">{how}</p>
        {manual ? <ProductPicker data={data} ids={ids} setIds={setIds} /> : initial && initial.preview.length > 0 && (
          <ul className="flex gap-2.5 overflow-x-auto pb-1" aria-label="Produtos agora">
            {initial.preview.map((p) => (
              <li key={p.id} className="w-20 shrink-0">
                {p.imageUrl ? <img src={mediaAt(p.imageUrl, 320)} alt="" className="aspect-square w-full rounded-xl object-cover" /> : <span className="grid aspect-square w-full place-items-center rounded-xl bg-soft text-muted"><ImagePlus className="size-4" aria-hidden /></span>}
                <span className="mt-1 line-clamp-2 block text-xs leading-tight">{p.name}</span>
                {p.sold !== null && <span className="block text-[11px] text-muted">{p.sold} {p.sold === 1 ? 'vendido' : 'vendidos'}</span>}
              </li>
            ))}
          </ul>
        )}
        {initial && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-line px-4 py-3">
            <div><p className="text-[15px] font-semibold">Ligada</p><p className="text-sm text-muted">Desligada, ela fica guardada aqui, mas o cliente não vê.</p></div>
            <Switch checked={active} onChange={setActive} label="Fileira ligada" />
          </div>
        )}
        {hidden && <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">Não aparece para o cliente agora: {hidden}</p>}
        {error && <ErrorBox message={error} />}
      </form>
      {del && initial && (
        <Modal title={`Excluir "${initial.title}"?`} onClose={() => setDel(false)} dirty={false}>
          <p className="text-sm text-muted">A fileira sai do Cardápio. Os produtos continuam no cardápio, nada deles é apagado.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setDel(false)}>Voltar</Button>
            <Button variant="danger" onClick={() => void run(() => api(`/tenant/admin/vitrine/showcases/${initial.id}`, { method: 'DELETE' }), 'Fileira excluída.').then(onSaved)}>Excluir fileira</Button>
          </div>
        </Modal>
      )}
    </Modal>
  )
}

// ───────────────────────────── Categorias com foto (de lado) ─────────────────────────────

function CategoriesDrawer({ data, onClose, onEdit }: { data: Data; onClose: () => void; onEdit: (c: Data['categories'][number] | 'new') => void }) {
  return (
    <Modal side title="Categorias com foto" onClose={onClose} dirty={false}
      footer={<div className="flex justify-between gap-2"><Button onClick={onClose}>Fechar</Button><Button variant="primary" onClick={() => onEdit('new')}><Plus className="size-4" aria-hidden /> Nova categoria</Button></div>}>
      <p className="mb-3 text-sm text-muted">Atalhos no topo do Cardápio, na mesma ordem das categorias da lista. Cada uma usa a foto que você recortou, ou um ícone pronto; sem nenhum dos dois, a foto do primeiro produto.</p>
      <ul className="space-y-2">
        {data.categories.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onEdit(c)} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-card p-2.5 text-left hover:bg-soft">
              <CategoryArt imageUrl={c.imageUrl} iconKey={c.iconKey} iconTone={c.iconTone} size={52} />
              <span className="min-w-0 flex-1"><span className="block font-semibold">{c.name}</span><span className="block text-sm text-muted">{c.imageUrl ? 'Com foto' : c.iconKey ? 'Ícone pronto' : 'Usa a foto do 1º produto'}</span></span>
              <Pencil className="size-4 text-muted" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}

// ───────────────────────────── Aparência (de lado) ─────────────────────────────

/** Mini-desenho do tema: o que a pessoa vai ver, sem precisar ler. A bolinha usa a cor da loja. */
function Swatch({ kind }: { kind: Theme }) {
  const mock = (bg: string, ink: string, card: string) => (
    <span aria-hidden className="relative block h-full w-full" style={{ background: bg }}>
      <span className="absolute left-2 top-2 h-1.5 w-9 rounded-full" style={{ background: ink }} />
      <span className="absolute left-2 top-5 h-4 w-12 rounded-md" style={{ background: card, boxShadow: '0 0 0 1px rgba(128,128,128,.25)' }} />
      <span className="absolute bottom-1.5 right-2 size-3.5 rounded-full" style={{ background: 'var(--color-accent)' }} />
    </span>
  )
  const dark = mock('#0f0e0d', '#f5f1ec', '#1a1816')
  const light = mock('#fbf6ee', '#1c1a17', '#ffffff')
  return (
    <span aria-hidden className="relative block h-14 w-full overflow-hidden rounded-xl border border-black/15">
      {kind === 'DARK' ? dark : kind === 'LIGHT' ? light : (
        <>
          <span className="absolute inset-y-0 left-0 w-1/2 overflow-hidden">{light}</span>
          <span className="absolute inset-y-0 right-0 w-1/2 overflow-hidden"><span className="absolute inset-y-0 right-0 block w-[200%]">{dark}</span></span>
        </>
      )}
    </span>
  )
}



function ThemeDrawer({ data, reload, onClose }: { data: Data; reload: () => Promise<unknown>; onClose: () => void }) {
  const { isOwner } = useCompanyAuth()
  const run = useRun(reload)
  const opts: readonly (readonly [Theme, string, string, typeof Moon])[] = [
    ['DARK', 'Escuro', 'Fundo grafite. Combina com a luz baixa do salão.', Moon],
    ['LIGHT', 'Claro', 'Fundo claro com um toque da cor da loja. Bom para lugares claros e para a tarde.', Sun],
    ['AUTO', 'Automático', 'Cada cliente vê o que o celular dele usa: claro de dia, escuro à noite.', SunMoon],
  ]
  const t = TONES.theme
  return (
    <Modal side title="Aparência do cardápio" onClose={onClose} dirty={false} footer={<div className="flex justify-end"><Button onClick={onClose}>Fechar</Button></div>}>
      <p className="mb-3 text-sm text-muted">Cores de todo o app do cliente. A cor principal é a da sua loja (Ajustes). Ao trocar aqui, todos os celulares passam a usar a nova aparência; depois disso o cliente pode trocar de novo no Perfil. Vale na hora.</p>
      <div role="radiogroup" aria-label="Aparência do cardápio" className="grid gap-3">
        {opts.map(([val, title, help, Icon]) => {
          const on = data.theme === val
          return (
            <label key={val} className={cx('flex items-center gap-3 rounded-2xl border-2 p-3 transition', isOwner ? 'cursor-pointer hover:bg-soft/60' : 'cursor-not-allowed opacity-70')} style={on ? { borderColor: t.main, background: t.soft } : { borderColor: 'var(--color-line)', background: '#fff' }}>
              <input type="radio" name="tema-cardapio" className="sr-only" disabled={!isOwner} checked={on} onChange={() => void run(() => api('/tenant/admin/settings', { method: 'PUT', body: { menuTheme: val } }), 'Aparência atualizada.')} />
              <span className="w-28 shrink-0"><Swatch kind={val} /></span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-[15px] font-semibold"><Icon className="size-4" aria-hidden />{title}{on && <span className="ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold text-white" style={{ background: t.main }}><Check className="size-3" aria-hidden /> Em uso</span>}</span>
                <span className="block text-[13px] leading-snug text-muted">{help}</span>
              </span>
            </label>
          )
        })}
      </div>
      {!isOwner && <p className="mt-2 text-xs text-muted">Só o dono muda a aparência.</p>}
    </Modal>
  )
}

// ───────────────────────────── A lista (linha colorida) ─────────────────────────────

type Kind = 'home' | 'banner' | 'fileira' | 'categoria' | 'aparencia'
const ROW_TONE: Record<Kind, Tone> = { home: TONES.home, banner: TONES.top, fileira: TONES.shelves, categoria: TONES.cats, aparencia: TONES.theme }
const ROW_TAG: Record<Kind, string> = { home: 'Início', banner: 'Banner', fileira: 'Fileira', categoria: 'Categoria', aparencia: 'Aparência' }

type RowProps = {
  kind: Kind; n?: number; title: string; sub: string; img?: ReactNode; status?: { tone: 'ok' | 'neutral' | 'warn'; label: string }
  indent?: boolean; locked?: boolean; draggable?: boolean; testid?: string
  onEdit: () => void; onFocus: () => void; extra?: ReactNode
  dnd?: { onDragStart: () => void; onDragOver: (e: DragEvent) => void; onDrop: () => void; onDragEnd: () => void; dragging: boolean; over: boolean }
  onMove?: (dir: -1 | 1) => void
}

function Row(p: RowProps) {
  const t = ROW_TONE[p.kind]
  const statusStyle = p.status?.tone === 'ok' ? 'bg-[#E2F3E8] text-[#17623A]' : p.status?.tone === 'warn' ? 'bg-[#FDF0D9] text-[#7A4B00]' : 'bg-[#EEF0EE] text-[#4A504C]'
  return (
    <li
      data-testid={p.testid ?? 'vitrine-row'} data-kind={p.kind}
      onMouseEnter={p.onFocus} onFocusCapture={p.onFocus}
      draggable={p.draggable} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; p.dnd?.onDragStart() }} onDragOver={p.dnd?.onDragOver} onDrop={(e) => { e.preventDefault(); p.dnd?.onDrop() }} onDragEnd={p.dnd?.onDragEnd}
      className={cx('flex min-h-[76px] items-center gap-2 rounded-2xl border px-2 py-2.5 transition sm:gap-3 sm:px-3', p.indent && 'ml-4 md:ml-9', p.dnd?.dragging && 'opacity-40', p.dnd?.over && 'ring-2 ring-offset-2')}
      style={{ borderColor: t.main + '55', background: t.soft + '99', ...(p.dnd?.over ? ({ '--tw-ring-color': t.main } as React.CSSProperties) : null) }}
    >
      {p.draggable ? (
        <button type="button" aria-label={`Mudar a ordem de ${p.title} (setas para cima e para baixo)`} className="grid h-10 w-6 shrink-0 cursor-grab place-items-center rounded-lg text-muted hover:bg-white/70 active:cursor-grabbing"
          onKeyDown={(e) => { if (e.key === 'ArrowUp') { e.preventDefault(); p.onMove?.(-1) } if (e.key === 'ArrowDown') { e.preventDefault(); p.onMove?.(1) } }}>
          <GripVertical className="size-5" aria-hidden />
        </button>
      ) : <span className="grid h-10 w-6 shrink-0 place-items-center text-muted" title={p.locked ? 'Fica sempre aqui' : undefined}>{p.locked && <Lock className="size-4" aria-hidden />}</span>}
      {p.n !== undefined && <span className="hidden size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold text-white sm:grid" style={{ background: t.ink }}>{p.n}</span>}
       {p.img ?? <span className="grid h-10 w-12 shrink-0 place-items-center rounded-xl sm:h-[46px] sm:w-16" style={{ background: t.soft, color: t.ink }}>{p.kind === 'categoria' ? <LayoutGrid className="size-5" aria-hidden /> : <Rows3 className="size-5" aria-hidden />}</span>}
      <button type="button" onClick={p.onEdit} className="min-w-0 flex-1 text-left">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5"><span className="text-[15px] font-bold leading-tight sm:text-[16px]">{p.title}</span><span className="rounded-full px-2 py-0.5 text-xs font-bold" style={{ background: t.soft, color: t.ink, boxShadow: `inset 0 0 0 1px ${t.main}40` }}>{ROW_TAG[p.kind]}</span></span>
        <span className="block truncate text-sm text-[#4A504C]">{p.sub}</span>
      </button>
      {p.status && <span className={cx('hidden h-7 shrink-0 items-center rounded-full px-3 text-[13px] font-bold sm:inline-flex', statusStyle)}>{p.status.label}</span>}
      {p.extra}
      <button type="button" onClick={p.onEdit} className="shrink-0 px-1 py-2 text-[15px] font-bold" style={{ color: t.ink }} aria-label={`Editar ${p.title}`}>Editar</button>
    </li>
  )
}

const thumb = (url: string | null | undefined, ratio = 'h-10 w-12 sm:h-[46px] sm:w-16') => (
  <span className={cx('shrink-0 overflow-hidden rounded-xl bg-soft', ratio)}>{url ? <img src={mediaAt(url, 480)} alt="" loading="lazy" className="size-full object-cover" /> : <span className="grid size-full place-items-center text-muted"><ImagePlus className="size-4" aria-hidden /></span>}</span>
)

// ───────────────────────────── Página ─────────────────────────────

type Editing =
  | { t: 'list'; place: 'HOME' | 'MENU' }
  | { t: 'banner'; place: Placement; banner?: Banner; above?: string | null; back?: 'HOME' | 'MENU' }
  | { t: 'showcase'; showcase?: Showcase }
  | { t: 'cats' }
  | { t: 'cat'; cat?: Category; back?: boolean }
  | { t: 'theme' }

function VitrineBody({ data, reload, loading, tenant }: { data: Data; reload: () => Promise<unknown>; loading: boolean; tenant: TenantInfo }) {
  const toast = useToast()
  const [focus, setFocus] = useState<FocusKey | null>('home')
  const [screen, setScreen] = useState<PreviewScreen>('home')
  const [mode, setMode] = useState<PreviewMode>(() => {
    if (data.theme === 'LIGHT') return 'light'
    if (data.theme === 'AUTO') { try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' } catch { return 'dark' } }
    return 'dark'
  })
  const [phone, setPhone] = useState(false)
  const [edit, setEdit] = useState<Editing | null>(null)
  useEffect(() => { if (data.theme === 'DARK') setMode('dark'); else if (data.theme === 'LIGHT') setMode('light') }, [data.theme])

  // Ordem dos blocos (fileiras + categorias). Arrastar muda só aqui; "Salvar ordem" grava.
  const saved = useMemo(() => data.layout ?? [...[...data.showcases].sort((a, b) => a.position - b.position).map((s) => `s:${s.id}`), ...data.categories.map((c) => `c:${c.id}`)], [data.layout, data.showcases, data.categories])
  const [order, setOrder] = useState<string[]>(saved)
  useEffect(() => setOrder(saved), [saved])
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [savingOrder, setSavingOrder] = useState(false)
  const changed = order.join() !== saved.join()

  const focusOn = useCallback((k: FocusKey) => {
    setFocus(k)
    if (k === 'home') setScreen('home')
    else if (k !== 'theme') setScreen('menu')
  }, [])

  const byShow = useMemo(() => new Map(data.showcases.map((s) => [s.id, s])), [data.showcases])
  const byCat = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories])
  const nameOf = (k: string) => (k.startsWith('s:') ? byShow.get(k.slice(2))?.title : byCat.get(k.slice(2))?.name) ?? 'um bloco'
  const moveKey = (k: string, dir: -1 | 1) => setOrder((o) => {
    const i = o.indexOf(k)
    const j = i + dir
    if (i < 0 || j < 0 || j >= o.length) return o
    const next = [...o]
    ;[next[i], next[j]] = [next[j]!, next[i]!]
    return next
  })
  const dropOn = (target: string) => {
    if (!drag || drag === target) return
    setOrder((o) => {
      const next = o.filter((k) => k !== drag)
      next.splice(next.indexOf(target), 0, drag)
      return next
    })
  }
  const orderMsg = () => {
    const firstDiff = order.findIndex((k, i) => k !== saved[i])
    if (firstDiff < 0) return ''
    const moved = order[firstDiff]!
    const next = order[firstDiff + 1]
    return next ? `Você mudou a ordem: ${nameOf(moved)} agora vem antes de ${nameOf(next)}.` : `Você mudou a ordem: ${nameOf(moved)} agora é o último.`
  }
  async function saveOrder() {
    setSavingOrder(true)
    try {
      await api('/tenant/admin/vitrine/layout', { method: 'PUT', body: { layout: order } })
      await reload()
      toast('Ordem salva.')
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setSavingOrder(false)
    }
  }

  const banners = (p: Placement) => data.banners.filter((b) => b.placement === p)
  const liveOf = (p: Placement) => banners(p).filter((b) => b.live)
  const mid = banners('MENU_MID')
  const loose = mid.filter((b) => !b.aboveCategoryId || !byCat.has(b.aboveCategoryId))
  const firstCat = order.find((k) => k.startsWith('c:'))
  const homeLive = liveOf('HOME')
  const topLive = liveOf('MENU')
  const close = () => setEdit(null)
  const done = () => { setEdit(null); void reload() }
  let n = 2

  const bannerRow = (b: Banner, indent: boolean) => (
    <Row key={b.id} kind="banner" indent={indent} title={b.aboveCategoryId && byCat.get(b.aboveCategoryId) ? `Banner acima de ${byCat.get(b.aboveCategoryId)!.name}` : 'Banner no meio do Cardápio'}
      sub={`${b.title}${b.endsOn ? ` · até ${b.endsOn.slice(8, 10)}/${b.endsOn.slice(5, 7)}` : ''}`} img={thumb(b.imageUrl)} status={bannerStatus(b)} testid="vitrine-banner-row"
      onEdit={() => setEdit({ t: 'banner', place: 'MENU_MID', banner: b })} onFocus={() => focusOn('mid')} />
  )

  const preview = (
    <Suspense fallback={<Spinner />}>
      <VitrinePreview data={{ ...data, layout: order }} tenant={tenant} focus={focus} screen={screen} setScreen={setScreen} mode={mode} setMode={setMode}
        onCreate={(place) => { setPhone(false); setEdit(place === 'MENU_MID' ? { t: 'banner', place } : place === 'HOME' ? { t: 'banner', place: 'HOME', back: 'HOME' } : { t: 'banner', place: 'MENU', back: 'MENU' }) }} />
    </Suspense>
  )

  const group = (k: 'home' | 'top' | 'theme', title: string, hint: string, children: ReactNode, actions?: ReactNode) => (
    <section aria-label={title} className="rounded-3xl border border-line bg-card p-4 shadow-[0_2px_10px_rgba(40,25,10,0.05)] md:p-5">
      <header className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="font-display text-xl font-semibold">{title}</h2><p className="text-sm text-muted">{hint}</p></div>
        {actions}
      </header>
      <ul className="space-y-2">{children}</ul>
      {k === 'top' && changed && (
        <div role="status" className="sticky bottom-3 z-10 mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-[#E8B04A] bg-[#FFF6E5] px-4 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.12)]" data-testid="order-bar">
          <p className="min-w-0 flex-1 text-[15px] font-medium text-[#6B4300]">{orderMsg()}</p>
          <Button small onClick={() => setOrder(saved)}>Desfazer</Button>
          <Button small variant="primary" loading={savingOrder} onClick={() => void saveOrder()}>Salvar ordem</Button>
        </div>
      )}
    </section>
  )

  return (
    <>
      <PageHeader title="Vitrine" subtitle="O que o cliente vê no Início e no Cardápio. Clique num bloco para editar. A ordem da lista é a ordem do app."
        actions={<Button className="min-[1180px]:hidden" onClick={() => setPhone(true)}><Smartphone className="size-4" aria-hidden /> Ver no celular</Button>} />
      <div className="grid items-start gap-6 min-[1180px]:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          {group('home', 'Início', 'Banner de ponta a ponta no topo da tela inicial. Só foto, sem texto.', (
            <Row kind="home" title="Banner do Início" testid="vitrine-home-row"
              sub={`${data.storeBannerUrl ? 'Foto da loja' : 'Sem foto da loja'}${homeLive.length ? ` + ${homeLive.length} ${homeLive.length === 1 ? 'foto' : 'fotos'}` : ''}${(data.storeBannerUrl ? 1 : 0) + homeLive.length > 1 ? ' · passa sozinho a cada 5 s' : ''}`}
              img={thumb(homeLive[0]?.imageUrl ?? data.storeBannerUrl)} status={(data.storeBannerUrl || homeLive.length) ? { tone: 'ok', label: 'No ar' } : { tone: 'warn', label: 'Sem foto' }}
              onEdit={() => setEdit({ t: 'list', place: 'HOME' })} onFocus={() => focusOn('home')} />
          ))}

          {group('top', 'Cardápio, de cima para baixo', 'Arraste pela alça para mudar a ordem. Vale para fileiras e categorias.', (
            <>
              <Row kind="banner" n={1} title="Banner do topo" locked testid="vitrine-top-row"
                sub={topLive.length ? `${topLive.length} ${topLive.length === 1 ? 'banner' : 'banners'}${topLive.length > 1 ? ' · vira carrossel' : ''}` : 'Nenhum no ar: o Cardápio começa pelas categorias'}
                img={thumb(topLive[0]?.imageUrl)} status={topLive.length ? { tone: 'ok', label: 'No ar' } : { tone: 'neutral', label: 'Vazio' }}
                onEdit={() => setEdit({ t: 'list', place: 'MENU' })} onFocus={() => focusOn('top')} />
              <Row kind="categoria" n={2} title="Categorias com foto" locked testid="vitrine-tiles-row"
                sub={`Atalhos para as ${data.categories.length} categorias, na ordem abaixo`} status={{ tone: 'ok', label: 'No ar' }}
                onEdit={() => setEdit({ t: 'cats' })} onFocus={() => focusOn('tiles')} />
              {order.map((k) => {
                const isShow = k.startsWith('s:')
                const id = k.slice(2)
                const dnd = { onDragStart: () => setDrag(k), onDragOver: (e: DragEvent) => { e.preventDefault(); if (over !== k) setOver(k) }, onDrop: () => { dropOn(k); setDrag(null); setOver(null) }, onDragEnd: () => { setDrag(null); setOver(null) }, dragging: drag === k, over: over === k && drag !== k }
                n += 1
                if (isShow) {
                  const s = byShow.get(id)
                  if (!s) return null
                  const hidden = whyHidden(s, data.rules)
                  return (
                    <Row key={k} kind="fileira" n={n} title={s.title} draggable dnd={dnd} onMove={(d) => moveKey(k, d)} testid="vitrine-shelf-row"
                      sub={s.mode === 'AUTO' ? (s.kind === 'BEST_SELLERS' ? `Automático · os ${data.rules.autoLimit} que mais saíram em ${data.rules.bestSellersDays} dias` : `Automático · cadastrados nos últimos ${data.rules.newsDays} dias`) : `Escolhida à mão · ${s.productIds.length} ${s.productIds.length === 1 ? 'produto' : 'produtos'}`}
                      img={thumb(s.preview[0]?.imageUrl)} status={!s.active ? { tone: 'neutral', label: 'Desligada' } : hidden ? { tone: 'warn', label: 'Não aparece' } : { tone: 'ok', label: 'No ar' }}
                      extra={s.kind === 'BEST_SELLERS' ? <Flame className="hidden size-4 shrink-0 text-[#1F9D55] sm:block" aria-hidden /> : s.kind === 'NEWS' ? <Sparkles className="hidden size-4 shrink-0 text-[#1F9D55] sm:block" aria-hidden /> : undefined}
                      onEdit={() => setEdit({ t: 'showcase', showcase: s })} onFocus={() => focusOn(`shelf:${s.id}`)} />
                  )
                }
                const c = byCat.get(id)
                if (!c) return null
                const anchored = mid.filter((b) => b.aboveCategoryId === c.id)
                const count = data.products.filter((p) => p.active && p.categoryId === c.id).length
                return (
                  <li key={k} className="list-none space-y-2">
                    <ul className="space-y-2">
                      {k === firstCat && loose.map((b) => bannerRow(b, false))}
                      {anchored.map((b) => bannerRow(b, true))}
                      <Row kind="categoria" n={n} title={c.name} draggable dnd={dnd} onMove={(d) => moveKey(k, d)} testid="vitrine-cat-row"
                        sub={`Categoria · ${count} ${count === 1 ? 'produto' : 'produtos'}`}
                        img={<CategoryArt imageUrl={c.imageUrl} iconKey={c.iconKey} iconTone={c.iconTone} size={46} className="rounded-xl" />}
                        status={c.imageUrl || c.iconKey ? undefined : { tone: 'warn', label: 'Sem foto' }}
                        extra={<button type="button" onClick={() => setEdit({ t: 'banner', place: 'MENU_MID', above: c.id })} className="hidden shrink-0 rounded-full border border-dashed px-2.5 py-1 text-xs font-bold md:inline-flex" style={{ borderColor: TONES.top.main, color: TONES.top.ink }} aria-label={`Pôr um banner acima de ${c.name}`}>+ Banner acima</button>}
                        onEdit={() => setEdit({ t: 'cat', cat: c as Category })} onFocus={() => focusOn(`cat:${c.id}`)} />
                    </ul>
                  </li>
                )
              })}
              {!firstCat && loose.map((b) => bannerRow(b, false))}
            </>
          ), (
            <div className="flex flex-wrap gap-2">
              <Button small onClick={() => setEdit({ t: 'banner', place: 'MENU_MID' })}><Plus className="size-4" aria-hidden /> Banner</Button>
              <Button small disabled={data.showcases.filter((s) => s.kind === 'CUSTOM').length >= data.rules.maxCustom} onClick={() => setEdit({ t: 'showcase' })}><Plus className="size-4" aria-hidden /> Fileira de produtos</Button>
              <Button small onClick={() => setEdit({ t: 'cat' })}><Plus className="size-4" aria-hidden /> Categoria</Button>
            </div>
          ))}

          {group('theme', 'Aparência', 'Cores de todo o app do cliente.', (
            <Row kind="aparencia" title={`Tema do cardápio: ${data.theme === 'DARK' ? 'Escuro' : data.theme === 'LIGHT' ? 'Claro' : 'Automático'}`} testid="vitrine-theme-row"
              sub="O cliente pode trocar no Perfil até a casa mudar o tema." img={<span className="w-16 shrink-0"><Swatch kind={data.theme} /></span>}
              onEdit={() => setEdit({ t: 'theme' })} onFocus={() => focusOn('theme')} />
          ))}
          {loading && <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="size-4 animate-spin" aria-hidden /> Atualizando…</p>}
        </div>

        <aside aria-label="Prévia do celular" className="sticky top-4 hidden max-h-[calc(100dvh-2rem)] self-start overflow-y-auto rounded-3xl border border-line bg-card p-3.5 shadow-[0_2px_10px_rgba(40,25,10,0.06)] min-[1180px]:block" data-testid="vitrine-preview">
          <p className="mb-2.5 flex items-center gap-2 text-sm font-semibold"><span className="relative flex size-2.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-dot-ok opacity-60" /><span className="relative inline-flex size-2.5 rounded-full bg-dot-ok" /></span> Prévia no celular · ao vivo</p>
          {preview}
          <p className="mt-2 text-center text-xs text-muted">O bloco em que o mouse está fica marcado no celular.</p>
        </aside>
      </div>

      {phone && <Modal title="Como o cliente vê" onClose={() => setPhone(false)}>{preview}</Modal>}
      {edit?.t === 'list' && <BannerList data={data} place={edit.place} reload={reload} onClose={close} onEdit={(b) => setEdit(b === 'new' ? { t: 'banner', place: edit.place, back: edit.place } : { t: 'banner', place: edit.place, banner: b, back: edit.place })} />}
      {edit?.t === 'banner' && <BannerForm data={data} placement={edit.place} initial={edit.banner} above={edit.above} onClose={() => setEdit(edit.back ? { t: 'list', place: edit.back } : null)} onSaved={() => { void reload(); setEdit(edit.back ? { t: 'list', place: edit.back } : null) }} />}
      {edit?.t === 'showcase' && <ShowcaseForm data={data} initial={edit.showcase} reload={reload} onClose={close} onSaved={done} />}
      {edit?.t === 'cats' && <CategoriesDrawer data={data} onClose={close} onEdit={(c) => setEdit({ t: 'cat', cat: c === 'new' ? undefined : (c as Category), back: true })} />}
      {edit?.t === 'cat' && <CategoryForm initial={edit.cat} onClose={() => setEdit(edit.back ? { t: 'cats' } : null)} onSaved={() => { void reload(); setEdit(edit.back ? { t: 'cats' } : null) }} />}
      {edit?.t === 'theme' && <ThemeDrawer data={data} reload={reload} onClose={close} />}
    </>
  )
}

export default function Vitrine({ tenant }: { tenant: TenantInfo }) {
  const v = useLoad(() => api<Data>('/tenant/admin/vitrine'), [])
  if (v.loading && !v.data) return <><PageHeader title="Vitrine" /><Spinner /></>
  if (v.error && !v.data) return <><PageHeader title="Vitrine" /><ErrorBox message={v.error} onRetry={() => void v.reload()} /></>
  if (!v.data) return null
  return <VitrineBody data={v.data} reload={v.reload} loading={v.loading} tenant={tenant} />
}
