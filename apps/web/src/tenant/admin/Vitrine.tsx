/**
 * Vitrine: o que o cliente vê no Início e no Cardápio do celular, em 5 seções (cada uma com a sua cor) e, ao lado, a prévia do celular
 * montada com as telas reais do app, que muda na hora.
 *   1 Início · 2 Topo do Cardápio · 3 Vitrines de produtos · 4 Entre as vitrines · 5 Aparência (escuro, claro ou automático)
 *
 * Ideia central: o dono nunca precisa cadastrar produto de mentira. As fileiras de fábrica podem ser AUTOMÁTICAS (o sistema olha os
 * pedidos e a data de cadastro) ou escolhidas à mão; fileira sem produto simplesmente não aparece para o cliente.
 */
import { ArrowDown, ArrowUp, CalendarDays, Check, Flame, GalleryHorizontal, Home, ImagePlus, Loader2, Moon, Palette, Pencil, Plus, Rows3, Search, SeparatorHorizontal, Smartphone, Sparkles, Sun, SunMoon, Trash2, X } from 'lucide-react'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { api, apiUpload, errMsg } from '../../lib/api'
import { bytesLabel, brl } from '../../lib/format'
import { useLoad } from '../../lib/hooks'
import { prepareImage } from '../../lib/image'
import { Badge, Button, CancelButton, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Switch, Textarea, useToast, cx } from '../../panel/ui'
import type { TenantInfo } from '../types'
import { useCompanyAuth } from './auth'
import {
  ACTIONS, PLACE_HELP, TONES, bannerStatus, whyHidden,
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

// ───────────────────────────── Formulário de banner ─────────────────────────────

function BannerForm({ data, placement, initial, onClose, onSaved }: { data: Data; placement: Placement; initial?: Banner; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [text, setText] = useState(initial?.text ?? '')
  const [action, setAction] = useState<Action>(initial?.action ?? 'NONE')
  const [ctaLabel, setCtaLabel] = useState(initial?.ctaLabel ?? '')
  const [productId, setProductId] = useState(initial?.productId ?? data.products.find((p) => p.active)?.id ?? '')
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? data.categories[0]?.id ?? '')
  const [url, setUrl] = useState(initial?.url ?? '')
  const [above, setAbove] = useState(initial?.aboveCategoryId ?? '')
  const [startsOn, setStartsOn] = useState(initial?.startsOn ?? '')
  const [endsOn, setEndsOn] = useState(initial?.endsOn ?? '')
  const [active, setActive] = useState(initial?.active ?? true)
  const [file, setFile] = useState<File | null>(null)
  const [removeImage, setRemoveImage] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const shown = preview ?? (removeImage ? null : initial?.imageUrl ?? null)
  const help = PLACE_HELP[placement]

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const body = {
      title, text: text.trim() || null, action, ctaLabel: action === 'NONE' ? null : ctaLabel.trim() || null, active,
      productId: action === 'PRODUCT' ? productId || null : null, categoryId: action === 'CATEGORY' ? categoryId || null : null, url: action === 'LINK' ? url.trim() || null : null,
      startsOn: startsOn || null, endsOn: endsOn || null,
      ...(placement === 'MENU_MID' ? { aboveCategoryId: above || null } : {}),
    }
    try {
      // Imagem primeiro no navegador: se a foto for inválida, nada é criado pela metade.
      const blob = file ? await prepareImage(file, { maxSide: 1600 }) : null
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

  return (
    <Modal title={initial ? 'Editar banner' : 'Novo banner'} onClose={onClose} wide dirty={!!file || removeImage || undefined}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <p className="mb-1.5 text-[15px] font-semibold">Imagem</p>
          <div className="flex flex-wrap items-center gap-3">
            <div className={cx('w-full max-w-xs overflow-hidden rounded-xl border border-line bg-soft', help.ratio)}>
              {shown ? <img src={shown} alt="Imagem do banner" className="size-full object-cover" /> : <div className="grid size-full place-items-center text-muted"><ImagePlus className="size-6" aria-hidden /></div>}
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <Button small type="button" onClick={() => input.current?.click()}><ImagePlus className="size-4" aria-hidden /> {shown ? 'Trocar imagem' : 'Escolher imagem'}</Button>
                {shown && <Button small type="button" variant="ghost" onClick={() => { setFile(null); setRemoveImage(true) }}><Trash2 className="size-4" aria-hidden /> Tirar</Button>}
              </div>
              <p className="max-w-[16rem] text-xs text-muted">Foto deitada, ideal {help.size}. Sem imagem, o banner usa a cor da loja. {initial?.imageBytes && !file && !removeImage ? `Ocupa ${bytesLabel(initial.imageBytes)}.` : ''}</p>
            </div>
          </div>
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) { setFile(f); setRemoveImage(false) } e.target.value = '' }} />
        </div>

        <Field label="Título" hint="Curto e direto. Ex.: Combo de Natal.">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} required />}</Field>
        <Field label="Texto curto (opcional)" hint="Uma frase. Ex.: Café + bolo por R$ 19,90.">{(id) => <Textarea id={id} rows={2} className="min-h-0" value={text} onChange={(e) => setText(e.target.value)} maxLength={140} />}</Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Ao tocar no banner">{(id) => <Select id={id} value={action} onChange={(e) => setAction(e.target.value as Action)}>{ACTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>}</Field>
          {action !== 'NONE' && <Field label="Texto do botão" hint="Ex.: Ver combo, Pedir agora.">{(id) => <Input id={id} value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} maxLength={24} />}</Field>}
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

        {placement === 'MENU_MID' && (
          <Field label="Onde aparece no cardápio" hint="Escolha a categoria: o banner fica logo acima dela.">{(id) => (
            <Select id={id} value={above} onChange={(e) => setAbove(e.target.value)}>
              <option value="">Antes da primeira categoria</option>
              {data.categories.map((c) => <option key={c.id} value={c.id}>Acima de {c.name}</option>)}
            </Select>
          )}</Field>
        )}

        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-[15px] font-semibold"><CalendarDays className="size-4 text-muted" aria-hidden /> Campanha com data (opcional)</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Mostrar a partir de">{(id) => <Input id={id} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />}</Field>
            <Field label="Mostrar até (inclusive)">{(id) => <Input id={id} type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} />}</Field>
          </div>
          <p className="mt-1.5 text-xs text-muted">Em branco = sempre no ar. As datas valem pelo horário de Brasília.</p>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl bg-soft px-3 py-2.5">
          <div><p className="text-sm font-medium">Banner ligado</p><p className="text-xs text-muted">Desligado, ele fica guardado aqui, mas o cliente não vê.</p></div>
          <Switch checked={active} onChange={setActive} label="Banner ligado" />
        </div>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><CancelButton /><Button type="submit" variant="primary" loading={busy}>Salvar banner</Button></div>
      </form>
    </Modal>
  )
}

// ───────────────────────────── Seção (cartão colorido) ─────────────────────────────

type SectionKey = 'home' | 'top' | 'shelves' | 'mid' | 'theme'

/**
 * O cartão de uma seção: faixa colorida no topo com o número, o título e uma frase dizendo ONDE isso aparece no celular.
 * A cor e o número são os mesmos do contorno que a prévia desenha. Passar o mouse (ou tocar) na seção avisa a prévia.
 */
function Section({ id, n, k, icon: Icon, title, where, children, actions, onFocus }: {
  id: string; n: number; k: SectionKey; icon: typeof Home; title: string; where: string; children: ReactNode; actions?: ReactNode; onFocus: () => void
}) {
  const t: Tone = TONES[k]
  return (
    <section
      id={id} data-testid={`sec-${k}`} aria-labelledby={`${id}-t`} onMouseEnter={onFocus} onFocusCapture={onFocus} onPointerDown={onFocus}
      className="scroll-mt-4 overflow-hidden rounded-3xl border-2 bg-card shadow-[0_2px_10px_rgba(40,25,10,0.06)]" style={{ borderColor: `${t.main}55` }}
    >
      <header className="flex flex-wrap items-center gap-3 px-4 py-3.5 md:px-5" style={{ background: t.soft, borderBottom: `2px solid ${t.main}33` }}>
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl text-xl font-bold text-white shadow-sm" style={{ background: t.main }}>{n}</span>
        <div className="min-w-0 flex-1 basis-56">
          <h2 id={`${id}-t`} className="flex items-center gap-2 font-display text-xl font-semibold leading-tight" style={{ color: t.ink }}><Icon className="size-5 shrink-0" aria-hidden />{title}</h2>
          <p className="mt-0.5 text-sm text-muted">{where}</p>
        </div>
        {actions}
      </header>
      <div className="space-y-3 p-4 md:p-5">{children}</div>
    </section>
  )
}

// ───────────────────────────── Banners (uma seção por lugar) ─────────────────────────────

function BannerSection({ data, reload, place, n, k, icon, title, where, signal, onFocus }: {
  data: Data; reload: () => Promise<unknown>; place: Placement; n: number; k: 'home' | 'top' | 'mid'; icon: typeof Home; title: string; where: string
  /** Muda quando a legenda da prévia pede "Criar banner" neste lugar. */ signal: number; onFocus: () => void
}) {
  const [form, setForm] = useState<Banner | 'new' | null>(null)
  const [del, setDel] = useState<Banner | null>(null)
  const run = useRun(reload)
  const list = data.banners.filter((b) => b.placement === place)
  const help = PLACE_HELP[place]
  const full = list.length >= data.rules.maxBannersPerPlacement
  const live = list.filter((b) => b.live).length
  useEffect(() => { if (signal > 0 && !full) setForm('new') }, [signal]) // eslint-disable-line react-hooks/exhaustive-deps

  const move = (i: number, dir: -1 | 1) => {
    const ids = list.map((b) => b.id)
    const j = i + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
    void run(() => api('/tenant/admin/vitrine/banner-order', { method: 'PUT', body: { placement: place, ids } }))
  }

  return (
    <Section
      id={`sec-${k}`} n={n} k={k} icon={icon} title={title} where={where} onFocus={onFocus}
      actions={<Button variant="primary" disabled={full} onClick={() => setForm('new')}><Plus className="size-4" aria-hidden /> Novo banner</Button>}
    >
      <p className="text-sm text-muted">{help.text}</p>
      {list.length === 0 ? (
        <p className="rounded-xl border-2 border-dashed px-4 py-6 text-center text-sm text-muted" style={{ borderColor: `${TONES[k].main}55`, background: `${TONES[k].main}0d` }}>Nenhum banner aqui ainda. {place === 'HOME' ? 'Sem banner, o Início mostra a foto da loja.' : 'O Cardápio funciona normalmente sem eles.'}</p>
      ) : (
        <>
          <p className="text-xs font-semibold" style={{ color: TONES[k].ink }}>{live} no ar · {list.length - live} {list.length - live === 1 ? 'guardado' : 'guardados'} (ordem = ordem no celular)</p>
          <ul className="space-y-2">
            {list.map((b, i) => {
              const st = bannerStatus(b)
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-card p-2.5 sm:flex-nowrap">
                  <div className={cx('w-28 shrink-0 overflow-hidden rounded-lg bg-soft sm:w-36', help.ratio)}>
                    {b.imageUrl ? <img src={b.imageUrl} alt="" loading="lazy" className={cx('size-full object-cover', !b.live && 'opacity-60')} /> : <div className="grid size-full place-items-center text-muted"><ImagePlus className="size-5" aria-hidden /></div>}
                  </div>
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="truncate font-medium">{b.title}</p>
                    {b.text && <p className="line-clamp-1 text-sm text-muted">{b.text}</p>}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {b.action !== 'NONE' && <Badge>{ACTIONS.find(([v]) => v === b.action)?.[1]}</Badge>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Subir ${b.title}`} className="rounded-lg p-2 text-muted hover:bg-soft disabled:opacity-30"><ArrowUp className="size-4" aria-hidden /></button>
                    <button onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={`Descer ${b.title}`} className="rounded-lg p-2 text-muted hover:bg-soft disabled:opacity-30"><ArrowDown className="size-4" aria-hidden /></button>
                    <Switch checked={b.active} onChange={(v) => void run(() => api(`/tenant/admin/vitrine/banners/${b.id}`, { method: 'PATCH', body: { active: v } }))} label={`Banner ${b.title} ligado`} />
                    <button onClick={() => setForm(b)} aria-label={`Editar ${b.title}`} className="rounded-lg p-2 text-muted hover:bg-soft"><Pencil className="size-4" aria-hidden /></button>
                    <button onClick={() => setDel(b)} aria-label={`Apagar ${b.title}`} className="rounded-lg p-2 text-muted hover:bg-bad-soft hover:text-bad"><Trash2 className="size-4" aria-hidden /></button>
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {full && <p className="text-xs text-muted">Este lugar já tem {data.rules.maxBannersPerPlacement} banners (o máximo). Apague um para criar outro.</p>}

      {form && <BannerForm data={data} placement={place} initial={form === 'new' ? undefined : form} onClose={() => setForm(null)} onSaved={() => { setForm(null); void reload() }} />}
      {del && (
        <Modal title={`Apagar "${del.title}"`} onClose={() => setDel(null)}>
          <p className="text-sm text-muted">O banner e a imagem dele serão apagados. Se só quer parar de mostrar por um tempo, é melhor desligar.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setDel(null)}>Voltar</Button>
            <Button variant="danger" onClick={() => void run(() => api(`/tenant/admin/vitrine/banners/${del.id}`, { method: 'DELETE' }), 'Banner apagado.').then(() => setDel(null))}>Apagar banner</Button>
          </div>
        </Modal>
      )}
    </Section>
  )
}

// ───────────────────────────── Vitrines (fileiras de produtos) ─────────────────────────────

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
  const thumb = (p: PickProduct) => (p.imageUrl ? <img src={p.imageUrl} alt="" className="size-10 shrink-0 rounded-lg object-cover" /> : <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-soft text-muted"><ImagePlus className="size-4" aria-hidden /></span>)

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

function ShowcaseForm({ data, initial, onClose, onSaved }: { data: Data; initial?: Showcase; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [ids, setIds] = useState<string[]>(initial?.productIds ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const manual = !initial || initial.kind === 'CUSTOM' || initial.mode === 'MANUAL'

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (initial) await api(`/tenant/admin/vitrine/showcases/${initial.id}`, { method: 'PATCH', body: { title, ...(manual ? { productIds: ids } : {}) } })
      else await api('/tenant/admin/vitrine/showcases', { method: 'POST', body: { title, productIds: ids } })
      onSaved()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Modal title={initial ? `Editar "${initial.title}"` : 'Nova vitrine'} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Título da vitrine" hint="O que o cliente lê acima da fileira. Ex.: Combos especiais, Para o dia a dia.">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={40} required />}</Field>
        {manual ? <ProductPicker data={data} ids={ids} setIds={setIds} /> : <p className="rounded-xl bg-soft px-3 py-2.5 text-sm text-muted">Esta vitrine está no modo automático: o sistema escolhe os produtos. Para escolher à mão, mude o modo no cartão da vitrine.</p>}
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><CancelButton /><Button type="submit" variant="primary" loading={busy}>Salvar vitrine</Button></div>
      </form>
    </Modal>
  )
}

function ShowcasesSection({ data, reload, onFocus, onShelf }: { data: Data; reload: () => Promise<unknown>; onFocus: () => void; onShelf: (id: string) => void }) {
  const [form, setForm] = useState<Showcase | 'new' | null>(null)
  const [del, setDel] = useState<Showcase | null>(null)
  const run = useRun(reload)
  const list = [...data.showcases].sort((a, b) => a.position - b.position)
  const custom = list.filter((s) => s.kind === 'CUSTOM').length
  const t = TONES.shelves

  const move = (i: number, dir: -1 | 1) => {
    const ids = list.map((s) => s.id)
    const j = i + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
    void run(() => api('/tenant/admin/vitrine/showcase-order', { method: 'PUT', body: { ids } }))
  }
  const patch = (s: Showcase, body: Record<string, unknown>) => run(() => api(`/tenant/admin/vitrine/showcases/${s.id}`, { method: 'PATCH', body }))

  const how = (s: Showcase) => {
    if (s.mode === 'MANUAL') return `Você escolhe os produtos e a ordem (até ${data.rules.maxManualProducts}).`
    return s.kind === 'BEST_SELLERS'
      ? `O sistema mostra o que mais saiu nos últimos ${data.rules.bestSellersDays} dias (até ${data.rules.autoLimit} produtos). Pedido cancelado e produto fora do cardápio não contam.`
      : `O sistema mostra o que foi cadastrado nos últimos ${data.rules.newsDays} dias (até ${data.rules.autoLimit}). Só aparece se o cardápio também tiver produtos mais antigos.`
  }

  return (
    <Section
      id="sec-shelves" n={3} k="shelves" icon={Rows3} title="Vitrines de produtos" where="Cardápio do celular, abaixo dos banners. Fileira vazia nunca aparece." onFocus={onFocus}
      actions={<Button disabled={custom >= data.rules.maxCustom} onClick={() => setForm('new')}><Plus className="size-4" aria-hidden /> Nova vitrine</Button>}
    >
      <p className="text-sm text-muted">Fileiras de produtos, uma abaixo da outra, na ordem abaixo. “Mais vendidos” e “Novidades” podem ser automáticas ou escolhidas à mão.</p>
      <ul className="space-y-3">
        {list.map((s, i) => {
          const hidden = whyHidden(s, data.rules)
          const builtin = s.kind !== 'CUSTOM'
          return (
            <li key={s.id} onMouseEnter={() => onShelf(s.id)} onFocusCapture={() => onShelf(s.id)} className={cx('rounded-2xl border-2 p-3', !s.active && 'opacity-80')} style={{ borderColor: `${t.main}33`, background: s.active ? '#fff' : t.soft }}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="grid size-8 place-items-center rounded-full text-white" style={{ background: s.active ? t.main : '#9a9a9a' }} aria-hidden>{s.kind === 'BEST_SELLERS' ? <Flame className="size-4" /> : s.kind === 'NEWS' ? <Sparkles className="size-4" /> : <Pencil className="size-4" />}</span>
                <h3 className="min-w-0 flex-1 truncate font-semibold">{s.title}</h3>
                <div className="flex items-center gap-1">
                  <button onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Subir ${s.title}`} className="rounded-lg p-2 text-muted hover:bg-soft disabled:opacity-30"><ArrowUp className="size-4" aria-hidden /></button>
                  <button onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={`Descer ${s.title}`} className="rounded-lg p-2 text-muted hover:bg-soft disabled:opacity-30"><ArrowDown className="size-4" aria-hidden /></button>
                  <Switch checked={s.active} onChange={(v) => void patch(s, { active: v })} label={`Vitrine ${s.title} ligada`} />
                  <button onClick={() => setForm(s)} aria-label={`Editar ${s.title}`} className="rounded-lg p-2 text-muted hover:bg-soft"><Pencil className="size-4" aria-hidden /></button>
                  {!builtin && <button onClick={() => setDel(s)} aria-label={`Apagar ${s.title}`} className="rounded-lg p-2 text-muted hover:bg-bad-soft hover:text-bad"><Trash2 className="size-4" aria-hidden /></button>}
                </div>
              </div>

              {builtin && (
                <div role="tablist" aria-label={`Como escolher os produtos de ${s.title}`} className="mt-2 inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-[#e8e8ed] p-1">
                  {([['AUTO', 'Automático'], ['MANUAL', 'Escolher à mão']] as const).map(([m, label]) => (
                    <button key={m} role="tab" type="button" aria-selected={s.mode === m} onClick={() => void patch(s, { mode: m })}
                      className={cx('inline-flex min-h-10 shrink-0 items-center rounded-full px-4 text-[15px] font-semibold transition', s.mode === m ? 'bg-card text-ink shadow-[0_1px_3px_rgba(0,0,0,0.12)]' : 'text-muted hover:text-ink')}>{label}</button>
                  ))}
                </div>
              )}
              <p className="mt-2 text-sm text-muted">{builtin ? how(s) : how({ ...s, mode: 'MANUAL' })}</p>

              {s.mode === 'MANUAL' && (
                <Button small className="mt-2" onClick={() => setForm(s)}><Check className="size-4" aria-hidden /> {s.productIds.length ? 'Mudar produtos e ordem' : 'Escolher produtos'}</Button>
              )}

              {s.preview.length > 0 && (
                <ul className="mt-3 flex gap-2.5 overflow-x-auto pb-1" aria-label={`Produtos de ${s.title} agora`}>
                  {s.preview.map((p) => (
                    <li key={p.id} className="w-20 shrink-0">
                      {p.imageUrl ? <img src={p.imageUrl} alt="" loading="lazy" className="aspect-square w-full rounded-xl object-cover" /> : <span className="grid aspect-square w-full place-items-center rounded-xl bg-soft text-muted"><ImagePlus className="size-4" aria-hidden /></span>}
                      <span className="mt-1 line-clamp-2 block text-xs leading-tight">{p.name}</span>
                      {p.sold !== null && s.mode === 'AUTO' && <span className="block text-[11px] text-muted">{p.sold} {p.sold === 1 ? 'vendido' : 'vendidos'}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {hidden && <p className="mt-3 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">Não aparece para o cliente agora: {hidden}</p>}
            </li>
          )
        })}
      </ul>

      {form && <ShowcaseForm data={data} initial={form === 'new' ? undefined : form} onClose={() => setForm(null)} onSaved={() => { setForm(null); void reload() }} />}
      {del && (
        <Modal title={`Apagar "${del.title}"`} onClose={() => setDel(null)}>
          <p className="text-sm text-muted">A vitrine sai do Cardápio. Os produtos continuam no cardápio, nada deles é apagado.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setDel(null)}>Voltar</Button>
            <Button variant="danger" onClick={() => void run(() => api(`/tenant/admin/vitrine/showcases/${del.id}`, { method: 'DELETE' }), 'Vitrine apagada.').then(() => setDel(null))}>Apagar vitrine</Button>
          </div>
        </Modal>
      )}
    </Section>
  )
}

// ───────────────────────────── Aparência ─────────────────────────────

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

function ThemeSection({ data, reload, onFocus }: { data: Data; reload: () => Promise<unknown>; onFocus: () => void }) {
  const { isOwner } = useCompanyAuth()
  const run = useRun(reload)
  const t = TONES.theme
  const opts: readonly (readonly [Theme, string, string, typeof Moon])[] = [
    ['DARK', 'Escuro', 'Fundo grafite, como o cardápio sempre foi. Combina com a luz baixa do salão.', Moon],
    ['LIGHT', 'Claro', 'Fundo claro com um toque da cor da loja. Bom para lugares claros e para a tarde.', Sun],
    ['AUTO', 'Automático', 'Cada cliente vê o que o celular dele usa: claro de dia, escuro à noite.', SunMoon],
  ]
  return (
    <Section id="sec-theme" n={5} k="theme" icon={Palette} title="Aparência do cardápio" where="Cores de todo o app do cliente (Início, Cardápio, Comanda e Perfil)." onFocus={onFocus}>
      <p className="text-sm text-muted">A cor principal é a da sua loja (Ajustes). Ao trocar aqui, todos os celulares passam a usar a nova aparência, mesmo quem já tinha escolhido outra no Perfil. Depois disso o cliente pode trocar de novo.</p>
      <div role="radiogroup" aria-label="Aparência do cardápio" className="grid gap-3 sm:grid-cols-3">
        {opts.map(([val, title, help, Icon]) => {
          const on = data.theme === val
          return (
            <label key={val} className={cx('flex flex-col gap-2.5 rounded-2xl border-2 p-3 transition', isOwner ? 'cursor-pointer hover:bg-soft/60' : 'cursor-not-allowed opacity-70')} style={on ? { borderColor: t.main, background: t.soft, boxShadow: `0 0 0 3px ${t.main}30` } : { borderColor: 'var(--color-line)', background: '#fff' }}>
              <input type="radio" name="tema-cardapio" className="sr-only" disabled={!isOwner} checked={on} onChange={() => void run(() => api('/tenant/admin/settings', { method: 'PUT', body: { menuTheme: val } }), 'Aparência atualizada.')} />
              <Swatch kind={val} />
              <span className="flex items-center gap-2 text-[15px] font-semibold"><Icon className="size-4 shrink-0" style={{ color: on ? t.ink : undefined }} aria-hidden />{title}{on && <span className="ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold text-white" style={{ background: t.main }}><Check className="size-3" aria-hidden /> Em uso</span>}</span>
              <span className="block text-[13px] leading-snug text-muted">{help}</span>
            </label>
          )
        })}
      </div>
      {!isOwner && <p className="text-xs text-muted">Só o dono muda a aparência.</p>}
    </Section>
  )
}

// ───────────────────────────── Página ─────────────────────────────

const NAV: readonly { k: SectionKey; n: number; label: string; id: string }[] = [
  { k: 'home', n: 1, label: 'Início', id: 'sec-home' }, { k: 'top', n: 2, label: 'Topo do Cardápio', id: 'sec-top' }, { k: 'shelves', n: 3, label: 'Vitrines', id: 'sec-shelves' },
  { k: 'mid', n: 4, label: 'Entre as vitrines', id: 'sec-mid' }, { k: 'theme', n: 5, label: 'Aparência', id: 'sec-theme' },
]

function VitrineBody({ data, reload, loading, tenant }: { data: Data; reload: () => Promise<unknown>; loading: boolean; tenant: TenantInfo }) {
  const [focus, setFocus] = useState<FocusKey | null>('home')
  const [screen, setScreen] = useState<PreviewScreen>('home')
  const [mode, setMode] = useState<PreviewMode>(() => {
    if (data.theme === 'LIGHT') return 'light'
    if (data.theme === 'AUTO') { try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' } catch { return 'dark' } }
    return 'dark'
  })
  const [phone, setPhone] = useState(false)
  const [create, setCreate] = useState<{ place: Placement; n: number } | null>(null)

  // Trocou a aparência da casa (seção 5): a prévia passa a mostrar essa. "Automático" deixa como está.
  useEffect(() => { if (data.theme === 'DARK') setMode('dark'); else if (data.theme === 'LIGHT') setMode('light') }, [data.theme])

  const focusOn = useCallback((k: FocusKey) => {
    setFocus(k)
    if (k === 'home') setScreen('home')
    else if (k !== 'theme') setScreen('menu')
  }, [])
  const goTo = (s: { k: SectionKey; id: string }) => { focusOn(s.k); document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  const onCreate = (place: Placement) => {
    setPhone(false)
    setCreate((c) => ({ place, n: (c?.n ?? 0) + 1 }))
    document.getElementById(place === 'HOME' ? 'sec-home' : place === 'MENU' ? 'sec-top' : 'sec-mid')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const signal = (p: Placement) => (create?.place === p ? create.n : 0)

  const preview = (
    <Suspense fallback={<Spinner />}>
      <VitrinePreview data={data} tenant={tenant} focus={focus} screen={screen} setScreen={setScreen} mode={mode} setMode={setMode} onCreate={onCreate} />
    </Suspense>
  )

  return (
    <>
      <PageHeader
        title="Vitrine" subtitle="O que o cliente vê no Início e no Cardápio do celular. Mexa nas seções e veja como fica na prévia."
        actions={<Button className="min-[1180px]:hidden" onClick={() => setPhone(true)}><Smartphone className="size-4" aria-hidden /> Ver no celular</Button>}
      />
      <div className="grid items-start gap-6 min-[1180px]:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <nav aria-label="Seções da Vitrine" className="flex flex-wrap gap-2">
            {NAV.map((s) => (
              <button key={s.k} type="button" onClick={() => goTo(s)} data-testid={`nav-${s.k}`} className="inline-flex h-10 items-center gap-2 rounded-full border-2 bg-card pl-1.5 pr-3.5 text-sm font-semibold transition hover:brightness-95" style={{ borderColor: `${TONES[s.k].main}66`, color: TONES[s.k].ink, background: TONES[s.k].soft }}>
                <span className="grid size-7 place-items-center rounded-full text-sm font-bold text-white" style={{ background: TONES[s.k].main }}>{s.n}</span>{s.label}
              </button>
            ))}
          </nav>

          <BannerSection data={data} reload={reload} place="HOME" n={1} k="home" icon={Home} title="Banners do Início" where="Primeira tela do celular, logo que o cliente abre o app." signal={signal('HOME')} onFocus={() => focusOn('home')} />
          <BannerSection data={data} reload={reload} place="MENU" n={2} k="top" icon={GalleryHorizontal} title="Banners do topo do Cardápio" where="Tela Cardápio, logo abaixo do cabeçalho." signal={signal('MENU')} onFocus={() => focusOn('top')} />
          <ShowcasesSection data={data} reload={reload} onFocus={() => focusOn('shelves')} onShelf={(id) => focusOn(`shelf:${id}`)} />
          <BannerSection data={data} reload={reload} place="MENU_MID" n={4} k="mid" icon={SeparatorHorizontal} title="Banners entre as vitrines" where="Tela Cardápio, faixas pequenas no meio das fileiras de produtos." signal={signal('MENU_MID')} onFocus={() => focusOn('mid')} />
          <ThemeSection data={data} reload={reload} onFocus={() => focusOn('theme')} />
          {loading && <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="size-4 animate-spin" aria-hidden /> Atualizando…</p>}
        </div>

        <aside aria-label="Prévia do celular" className="sticky top-4 hidden max-h-[calc(100dvh-2rem)] self-start overflow-y-auto rounded-3xl border border-line bg-card p-3.5 shadow-[0_2px_10px_rgba(40,25,10,0.06)] min-[1180px]:block">
          <p className="mb-2.5 flex items-center gap-2 text-sm font-semibold"><span className="relative flex size-2.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-dot-ok opacity-60" /><span className="relative inline-flex size-2.5 rounded-full bg-dot-ok" /></span> Como o cliente vê, ao vivo</p>
          {preview}
        </aside>
      </div>

      {phone && <Modal title="Como o cliente vê" onClose={() => setPhone(false)}>{preview}</Modal>}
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
