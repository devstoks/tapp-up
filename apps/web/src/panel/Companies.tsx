import { Plus, Search } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, errMsg } from '../lib/api'
import { LogoMark, Swatch, logoSrc, presetOf } from '../lib/brandUi'
import { bytesLabel, slugify, tenantHost, tenantUrl } from '../lib/format'
import { useLoad } from '../lib/hooks'
import type { CompanyRow, CompanyStatus, ServerRow } from '../lib/types'
import { useAuth } from './auth'
import { PaymentBadge, STATUS_LABEL, StatusChip } from './badges'
import { StorageBar } from './StorageBar'
import { Badge, Button, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, cx, CancelButton } from './ui'

const linkBtn = 'inline-flex min-h-11 items-center justify-center rounded-[14px] px-4 text-sm font-semibold'

const FILTERS: { value: CompanyStatus | ''; label: string }[] = [{ value: '', label: 'Todas' }, ...(['ACTIVE', 'ONBOARDING', 'SUSPENDED', 'CANCELED'] as const).map((s) => ({ value: s, label: STATUS_LABEL[s] }))]

function NewCompany({ onClose }: { onClose: () => void }) {
  const nav = useNavigate()
  const { can, meta } = useAuth()
  const canPick = can('servers.manage')
  const servers = useLoad(() => (canPick ? api<{ servers: ServerRow[] }>('/platform/servers') : Promise.resolve(null)), [canPick])
  const choices = servers.data?.servers.filter((x) => x.active) ?? []
  const [serverId, setServerId] = useState('')
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [contactName, setContactName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [tables, setTables] = useState('')
  const [months, setMonths] = useState('')
  const [niche, setNiche] = useState('')
  const [preset, setPreset] = useState('laranja')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ company: { id: string } }>('/platform/companies', {
        method: 'POST',
        body: { name, slug, contactName, contactPhone, tablesCount: Number(tables) || 0, contractMonths: months ? Number(months) : null, brandPreset: preset, ...(niche && { niche }), ...(serverId && { serverId }) },
      })
      nav(`/empresas/${r.company.id}`)
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="Nova empresa" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nome do estabelecimento">
          {(id) => <Input id={id} value={name} required autoFocus onChange={(e) => { setName(e.target.value); if (!slugTouched) setSlug(slugify(e.target.value)) }} placeholder="Café Central" />}
        </Field>
        <Field label="Endereço" hint={slug ? `O cardápio ficará em ${tenantHost(slug)}` : 'Letras minúsculas, números e hífen.'}>
          {(id) => <Input id={id} value={slug} required onChange={(e) => { setSlug(e.target.value.toLowerCase()); setSlugTouched(true) }} autoCapitalize="none" placeholder="cafe-central" />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Responsável">{(id) => <Input id={id} value={contactName} onChange={(e) => setContactName(e.target.value)} />}</Field>
          <Field label="WhatsApp">{(id) => <Input id={id} value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} inputMode="tel" />}</Field>
          <Field label="Nº de mesas">{(id) => <Input id={id} value={tables} onChange={(e) => setTables(e.target.value.replace(/\D/g, ''))} inputMode="numeric" />}</Field>
          <Field label="Contrato">
            {(id) => (
              <Select id={id} value={months} onChange={(e) => setMonths(e.target.value)}>
                <option value="">A definir</option><option value="6">6 meses</option><option value="12">12 meses</option>
              </Select>
            )}
          </Field>
        </div>
        <Field label="Tipo de negócio" hint="Define os exemplos de cardápio. Dá para mudar depois, em Identidade.">
          {(id) => (
            <Select id={id} value={niche} onChange={(e) => setNiche(e.target.value)}>
              <option value="">Definir depois</option>
              {meta?.niches.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </Select>
          )}
        </Field>
        <fieldset>
          <legend className="mb-1.5 block text-[15px] font-semibold">Cor da marca</legend>
          <div className="flex flex-wrap gap-2.5">
            {meta?.brandPresets.map((x) => (
              <button key={x.id} type="button" aria-pressed={preset === x.id} aria-label={x.label} title={x.label} onClick={() => setPreset(x.id)} className="grid size-11 place-items-center rounded-full border-2 transition" style={{ borderColor: preset === x.id ? x.deep : 'transparent', background: preset === x.id ? x.soft : 'transparent' }}><Swatch preset={x} size={26} /></button>
            ))}
          </div>
          <p className="mt-1.5 text-sm text-muted">A empresa pode trocar a cor dela depois, no próprio painel. Logo e banner entram na tela Identidade, depois de criar.</p>
        </fieldset>
        {choices.length > 1 && (
          <Field label="Servidor" hint="Onde esta empresa vai ser atendida. Em dúvida, deixe no principal.">
            {(id) => (
              <Select id={id} value={serverId} onChange={(e) => setServerId(e.target.value)}>
                <option value="">Servidor principal</option>
                {choices.filter((x) => !x.isPrimary).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            )}
          </Field>
        )}
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2 pt-1">
          <CancelButton />
          <Button type="submit" variant="primary" loading={busy}>Criar empresa</Button>
        </div>
      </form>
    </Modal>
  )
}

export default function Companies() {
  const { can, meta } = useAuth()
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [status, setStatus] = useState<CompanyStatus | ''>('')
  const [creating, setCreating] = useState(false)
  useEffect(() => { const t = setTimeout(() => setDebounced(search), 250); return () => clearTimeout(t) }, [search])

  const { data, error, loading, reload } = useLoad(
    () => api<{ companies: CompanyRow[] }>(`/platform/companies?${new URLSearchParams({ ...(debounced && { search: debounced }), ...(status && { status }) })}`),
    [debounced, status],
  )

  return (
    <>
      <PageHeader title="Empresas" subtitle="Abra o painel de cada empresa ou toque em Ver mais para os detalhes e a identidade." actions={can('companies.write') && <Button variant="primary" onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> Nova empresa</Button>} />

      <div className="mb-4 space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nome ou endereço" className="!pl-9" aria-label="Buscar empresa" />
        </div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
          {FILTERS.map((f) => (
            <button key={f.value} onClick={() => setStatus(f.value)} className={cx('shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium transition', status === f.value ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line bg-card text-muted hover:bg-soft')}>{f.label}</button>
          ))}
        </div>
      </div>

      {loading && !data ? <Spinner /> : error ? <ErrorBox message={error} onRetry={() => void reload()} /> : data!.companies.length === 0 ? (
        <Empty>{debounced || status ? 'Nenhuma empresa com esse filtro.' : 'Nenhuma empresa cadastrada ainda. Clique em "Nova empresa" para começar.'}</Empty>
      ) : (
        <ul className="glass flex flex-col rounded-3xl px-2.5 py-2 md:px-3">
          {data!.companies.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-ink/[.06] px-2 py-4 last:border-b-0">
              <div className="flex min-w-0 flex-[1_1_250px] items-center gap-3.5">
                <LogoMark name={c.name} preset={presetOf(meta?.brandPresets, c.brandPreset)} src={logoSrc(c)} size={48} />
                <div className="min-w-0 leading-tight">
                  <Link to={`/empresas/${c.id}`} className="block truncate text-[17px] font-semibold hover:text-brand">{c.name}</Link>
                  <span className="block truncate text-sm text-ink/75">{meta?.niches.find((x) => x.key === c.niche)?.label ?? 'Nicho não definido'} · {c.tablesCount} {c.tablesCount === 1 ? 'mesa' : 'mesas'}</span>
                  <span className="block truncate text-[13px] text-muted">{tenantHost(c.slug)}{!c.server.isPrimary && <> · <Badge tone="brand">{c.server.name}</Badge></>}</span>
                </div>
              </div>
              <div className="w-28 shrink-0"><StorageBar used={c.storage.usedBytes} quota={c.storage.quotaBytes} compact /><p className="mt-1 text-xs text-muted">{bytesLabel(c.storage.usedBytes)} de fotos</p></div>
              <div className="flex w-[150px] shrink-0 flex-col items-start gap-1.5"><StatusChip status={c.status} /><PaymentBadge payment={c.payment} /></div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Link to={`/empresas/${c.id}`} className={cx(linkBtn, 'bg-white shadow-[0_1px_2px_rgba(23,21,31,.1)] hover:bg-[#f7f6fc]')}>Ver mais</Link>
                <a href={`${tenantUrl(c.slug)}/admin`} target="_blank" rel="noreferrer" className={cx(linkBtn, 'bg-brand text-white hover:bg-brand-dark')}>Abrir painel</a>
              </div>
            </li>
          ))}
        </ul>
      )}
      {creating && <NewCompany onClose={() => setCreating(false)} />}
    </>
  )
}
