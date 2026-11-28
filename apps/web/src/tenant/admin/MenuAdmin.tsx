import { ImageOff, Pencil, Plus, Trash2 } from 'lucide-react'
import { useCallback, useState, type FormEvent } from 'react'
import { api, errMsg } from '../../lib/api'
import { brl } from '../../lib/format'
import { useLoad } from '../../lib/hooks'
import { StorageBar } from '../../panel/StorageBar'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Switch, useToast, CancelButton, cx } from '../../panel/ui'
import type { Category, Product, Storage, TenantInfo } from '../types'
import ProductForm from './ProductForm'

function CategoryForm({ initial, onClose, onSaved }: { initial?: Category; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial?.name ?? '')
  const [featured, setFeatured] = useState(initial?.featured ?? false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (initial) await api(`/tenant/admin/categories/${initial.id}`, { method: 'PATCH', body: { name, featured } })
      else await api('/tenant/admin/categories', { method: 'POST', body: { name, featured } })
      onSaved()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Modal title={initial ? 'Renomear categoria' : 'Nova categoria'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nome" hint="Ex.: Cafés, Doces, Lanches.">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />}</Field>
        <div className="flex items-center justify-between gap-3 rounded-xl bg-soft px-3 py-2.5">
          <div><p className="text-sm font-medium">Categoria de destaque</p><p className="text-xs text-muted">O cardápio em Feed começa por ela. Só uma categoria pode ser o destaque: marcar esta desmarca a outra.</p></div>
          <Switch checked={featured} onChange={setFeatured} label="Categoria de destaque" />
        </div>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><CancelButton /><Button type="submit" variant="primary" loading={busy}>Salvar</Button></div>
      </form>
    </Modal>
  )
}

/** Apagar categoria. Se ela tem produtos, a pessoa escolhe para qual categoria eles vão: nada some sem querer. */
function DeleteCategory({ cat, others, onClose, onDone }: { cat: Category; others: Category[]; onClose: () => void; onDone: () => void }) {
  const [target, setTarget] = useState(others[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const needsTarget = cat.productCount > 0
  async function run() {
    setBusy(true)
    setError(null)
    try {
      await api(`/tenant/admin/categories/${cat.id}${needsTarget ? `?reassignTo=${target}` : ''}`, { method: 'DELETE' })
      onDone()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Modal title={`Apagar "${cat.name}"`} onClose={onClose}>
      {needsTarget ? (
        others.length === 0 ? <p className="text-sm text-muted">Esta categoria tem {cat.productCount} produto(s) e é a única que existe. Crie outra categoria antes de apagar esta.</p> : (
          <div className="space-y-3">
            <p className="text-sm text-muted">Esta categoria tem {cat.productCount} produto(s). Eles não são apagados: escolha para onde vão.</p>
            <Field label="Mover os produtos para">{(id) => <Select id={id} value={target} onChange={(e) => setTarget(e.target.value)}>{others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
          </div>
        )
      ) : <p className="text-sm text-muted">A categoria está vazia e será apagada.</p>}
      {error && <div className="mt-3"><ErrorBox message={error} /></div>}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Voltar</Button>
        <Button variant="danger" loading={busy} disabled={needsTarget && !target} onClick={() => void run()}>Apagar categoria</Button>
      </div>
    </Modal>
  )
}

function DeleteProduct({ p, onClose, onDone }: { p: Product; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  async function run() {
    setBusy(true)
    try {
      await api(`/tenant/admin/products/${p.id}`, { method: 'DELETE' })
      toast('Produto apagado.')
      onDone()
    } catch (err) {
      toast(errMsg(err), 'bad')
      setBusy(false)
    }
  }
  return (
    <Modal title={`Apagar "${p.name}"`} onClose={onClose}>
      <p className="text-sm text-muted">O produto e as {p.images.length} foto(s) dele serão apagados e não dá para desfazer. Se só acabou por hoje, é melhor desligar "Aparece no cardápio".</p>
      <div className="mt-4 flex justify-end gap-2"><Button onClick={onClose}>Voltar</Button><Button variant="danger" loading={busy} onClick={() => void run()}>Apagar produto</Button></div>
    </Modal>
  )
}

export default function MenuAdmin({ tenant }: { tenant: TenantInfo }) {
  const cats = useLoad(() => api<{ categories: Category[] }>('/tenant/admin/categories'), [])
  const prods = useLoad(() => api<{ products: Product[] }>('/tenant/admin/products'), [])
  const storage = useLoad(() => api<Storage>('/tenant/admin/storage'), [])
  const [catForm, setCatForm] = useState<Category | 'new' | null>(null)
  const [delCat, setDelCat] = useState<Category | null>(null)
  const [prodForm, setProdForm] = useState<Product | 'new' | null>(null)
  const [delProd, setDelProd] = useState<Product | null>(null)

  /** Recarrega tudo (categorias, produtos e espaço usado) e devolve a lista nova de produtos. */
  const reloadAll = useCallback(async (): Promise<Product[]> => {
    const [, p] = await Promise.all([cats.reload(), prods.reload(), storage.reload()])
    return p?.products ?? []
  }, [cats.reload, prods.reload, storage.reload]) // eslint-disable-line react-hooks/exhaustive-deps

  const categories = cats.data?.categories ?? []
  const products = prods.data?.products ?? []
  const loading = (cats.loading && !cats.data) || (prods.loading && !prods.data)
  const error = cats.error ?? prods.error

  return (
    <>
      <PageHeader
        title="Cardápio"
        subtitle="O que o cliente vê ao ler o QR da mesa."
        actions={<>
          <Button onClick={() => setCatForm('new')}><Plus className="size-4" aria-hidden /> Nova categoria</Button>
          <Button variant="primary" disabled={categories.length === 0} onClick={() => setProdForm('new')}><Plus className="size-4" aria-hidden /> Novo produto</Button>
        </>}
      />

      {storage.data && (
        <Card className="mb-5">
          <p className="mb-2 text-sm font-medium">Espaço das fotos</p>
          <StorageBar used={storage.data.usedBytes} quota={storage.data.quotaBytes} />
          {storage.data.usedBytes >= storage.data.quotaBytes * 0.9 && <p className="mt-2 text-sm text-bad">O espaço está quase no fim. Apague fotos que não usa mais ou fale com a UPVO para aumentar.</p>}
        </Card>
      )}

      {loading ? <Spinner /> : error ? <ErrorBox message={error} onRetry={() => void reloadAll()} /> : categories.length === 0 ? (
        <Empty>
          <p>Seu cardápio está vazio. Comece criando uma categoria, como "Cafés" ou "Doces".</p>
          <div className="mt-4"><Button variant="primary" onClick={() => setCatForm('new')}><Plus className="size-4" aria-hidden /> Criar a primeira categoria</Button></div>
        </Empty>
      ) : (
        <div className="space-y-6">
          {categories.map((c) => {
            const list = products.filter((p) => p.categoryId === c.id)
            return (
              <section key={c.id} aria-label={c.name}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="flex flex-wrap items-center gap-x-2 gap-y-1 font-display text-xl font-semibold">{c.name} <span className="text-sm font-normal text-muted">({list.length})</span>{c.featured && <Badge tone="brand">Destaque no Feed</Badge>}</h2>
                  <div className="flex gap-1">
                    <button onClick={() => setCatForm(c)} aria-label={`Renomear ${c.name}`} className="rounded-lg p-2 text-muted hover:bg-soft"><Pencil className="size-4" aria-hidden /></button>
                    <button onClick={() => setDelCat(c)} aria-label={`Apagar ${c.name}`} className="rounded-lg p-2 text-muted hover:bg-bad-soft hover:text-bad"><Trash2 className="size-4" aria-hidden /></button>
                  </div>
                </div>
                {list.length === 0 ? <p className="rounded-xl border border-dashed border-line px-4 py-5 text-center text-sm text-muted">Nenhum produto aqui ainda.</p> : (
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
                    {list.map((p) => (
                      <li key={p.id} className="group relative flex overflow-hidden rounded-2xl border border-line bg-card transition hover:border-edge hover:shadow-md">
                        <button onClick={() => setProdForm(p)} className="flex w-full min-w-0 flex-col text-left focus-visible:outline-offset-[-3px]" aria-label={`Editar ${p.name}`}>
                          <span className="relative block">
                            {p.images[0]
                              ? <img src={p.images[0].url} alt="" loading="lazy" className={cx('aspect-[4/3] w-full object-cover', !p.active && 'opacity-60 grayscale-[40%]')} />
                              : <span className="grid aspect-[4/3] w-full place-items-center bg-soft text-muted"><span className="flex flex-col items-center gap-1 text-xs"><ImageOff className="size-6" aria-hidden />Sem foto</span></span>}
                            {!p.active && <span className="absolute bottom-1.5 left-1.5"><Badge tone="warn">Fora do cardápio</Badge></span>}
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5 p-2.5">
                            <span className="line-clamp-2 font-medium leading-snug">{p.name}</span>
                            <span className="text-sm text-muted">{brl(p.priceCents)}</span>
                          </span>
                        </button>
                        <button onClick={() => setDelProd(p)} aria-label={`Apagar ${p.name}`} title="Apagar" className="absolute right-1.5 top-1.5 grid size-9 place-items-center rounded-full bg-card/90 text-muted shadow ring-1 ring-line backdrop-blur-sm transition hover:bg-bad-soft hover:text-bad"><Trash2 className="size-4" aria-hidden /></button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )
          })}
        </div>
      )}

      {catForm && <CategoryForm initial={catForm === 'new' ? undefined : catForm} onClose={() => setCatForm(null)} onSaved={() => { setCatForm(null); void reloadAll() }} />}
      {delCat && <DeleteCategory cat={delCat} others={categories.filter((c) => c.id !== delCat.id)} onClose={() => setDelCat(null)} onDone={() => { setDelCat(null); void reloadAll() }} />}
      {prodForm && <ProductForm initial={prodForm === 'new' ? undefined : prodForm} businessName={tenant.name} categories={categories} storage={storage.data} hasStock={tenant.features.includes('stock')} onClose={() => setProdForm(null)} onChanged={reloadAll} />}
      {delProd && <DeleteProduct p={delProd} onClose={() => setDelProd(null)} onDone={() => { setDelProd(null); void reloadAll() }} />}
    </>
  )
}
