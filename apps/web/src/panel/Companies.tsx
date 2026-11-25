import { Plus, Search } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, errMsg } from '../lib/api'
import { bytesLabel, slugify, tenantHost } from '../lib/format'
import { useLoad } from '../lib/hooks'
import type { CompanyRow, CompanyStatus, ServerRow } from '../lib/types'
import { useAuth } from './auth'
import { PaymentBadge, STATUS_LABEL, StatusBadge } from './badges'
import { StorageBar } from './StorageBar'
import { Badge, Button, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, cx } from './ui'

const FILTERS: { value: CompanyStatus | ''; label: string }[] = [{ value: '', label: 'Todas' }, ...(['ACTIVE', 'ONBOARDING', 'SUSPENDED', 'CANCELED'] as const).map((s) => ({ value: s, label: STATUS_LABEL[s] }))]

function NewCompany({ onClose }: { onClose: () => void }) {
  const nav = useNavigate()
  const { can } = useAuth()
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ company: { id: string } }>('/platform/companies', {
        method: 'POST',
        body: { name, slug, contactName, contactPhone, tablesCount: Number(tables) || 0, contractMonths: months ? Number(months) : null, ...(serverId && { serverId }) },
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
          <Button type="button" onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" loading={busy}>Criar empresa</Button>
        </div>
      </form>
    </Modal>
  )
}

export default function Companies() {
  const { can } = useAuth()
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
      <PageHeader title="Empresas" subtitle="Todos os estabelecimentos que atendemos." actions={can('companies.write') && <Button variant="primary" onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> Nova empresa</Button>} />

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
        <>
          {/* Computador: tabela */}
          <div className="hidden overflow-hidden rounded-2xl border border-line bg-card md:block">
            <table className="w-full text-sm">
              <thead className="bg-soft text-left text-xs uppercase tracking-wide text-muted">
                <tr><th className="px-4 py-3">Empresa</th><th className="px-4 py-3">Situação</th><th className="px-4 py-3">Recursos</th><th className="px-4 py-3">Mesas</th><th className="px-4 py-3">Espaço</th>{data!.companies[0]?.payment && <th className="px-4 py-3">Pagamento</th>}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data!.companies.map((c) => (
                  <tr key={c.id} className="hover:bg-soft/60">
                    <td className="px-4 py-3"><Link to={`/empresas/${c.id}`} className="font-medium hover:text-brand">{c.name}</Link><p className="text-xs text-muted">{c.slug}{!c.server.isPrimary && <> · <Badge tone="brand">{c.server.name}</Badge></>}</p></td>
                    <td className="px-4 py-3"><StatusBadge status={c.status} /></td>
                    <td className="px-4 py-3 text-muted">{c.features.length} ligado(s)</td>
                    <td className="px-4 py-3 text-muted">{c.tablesCount}</td>
                    <td className="w-36 px-4 py-3"><StorageBar used={c.storage.usedBytes} quota={c.storage.quotaBytes} compact /><p className="mt-1 text-xs text-muted">{bytesLabel(c.storage.usedBytes)}</p></td>
                    {c.payment && <td className="px-4 py-3"><PaymentBadge payment={c.payment} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Celular: cartões */}
          <ul className="space-y-3 md:hidden">
            {data!.companies.map((c) => (
              <li key={c.id}>
                <Link to={`/empresas/${c.id}`} className="block rounded-2xl border border-line bg-card p-4 active:bg-soft">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><p className="truncate font-semibold">{c.name}</p><p className="text-xs text-muted">{c.slug}{!c.server.isPrimary && <> · {c.server.name}</>}</p></div>
                    <StatusBadge status={c.status} />
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-muted">
                    <span>{c.features.length} recurso(s) · {c.tablesCount} mesas</span>
                    <PaymentBadge payment={c.payment} />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {creating && <NewCompany onClose={() => setCreating(false)} />}
    </>
  )
}
