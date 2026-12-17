import { ArrowLeft, Copy, CopyPlus, Download, ExternalLink, KeyRound, LayoutDashboard, Palette, Plus, Server as ServerIcon } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, downloadFile, errMsg } from '../lib/api'
import { brl, dateOnly, dateTime, nextMonth, parseBrl, tenantHost, tenantUrl, timeAgo } from '../lib/format'
import { LogoMark, presetOf } from '../lib/brandUi'
import { useLoad } from '../lib/hooks'
import type { Charge, CompanyDetail as Detail, CompanyStatus, ServerRow } from '../lib/types'
import ActivityList from './ActivityList'
import { useAuth } from './auth'
import { PaymentBadge, StatusBadge } from './badges'
import DemoCard from './DemoCard'
import { GerarEmpresas } from './GerarEmpresas'
import { StorageBar } from './StorageBar'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, Select, Spinner, Switch, Textarea, cx, useToast } from './ui'

type Tab = 'resumo' | 'recursos' | 'cobrancas' | 'atividade'
type Reload = () => Promise<void>

// ─────────────────────────── Resumo ───────────────────────────

function StatusCard({ d, reload }: { d: Detail; reload: Reload }) {
  const { can } = useAuth()
  const toast = useToast()
  const [target, setTarget] = useState<CompanyStatus | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [clonando, setClonando] = useState(false)
  const nav = useNavigate()
  const c = d.company
  const needsReason = target === 'SUSPENDED' || target === 'CANCELED'

  async function apply() {
    if (!target) return
    setBusy(true)
    try {
      await api(`/platform/companies/${c.id}/status`, { method: 'POST', body: { status: target, reason: reason || undefined } })
      toast('Situação atualizada.')
      setTarget(null); setReason('')
      await reload()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
    }
  }

  const actions: { to: CompanyStatus; label: string; variant: 'primary' | 'secondary' | 'danger' }[] =
    c.status === 'ONBOARDING' ? [{ to: 'ACTIVE', label: 'Colocar no ar', variant: 'primary' }]
    : c.status === 'ACTIVE' ? [{ to: 'SUSPENDED', label: 'Suspender', variant: 'secondary' }, { to: 'CANCELED', label: 'Cancelar contrato', variant: 'danger' }]
    : c.status === 'SUSPENDED' ? [{ to: 'ACTIVE', label: 'Reativar', variant: 'primary' }, { to: 'CANCELED', label: 'Cancelar contrato', variant: 'danger' }]
    : [{ to: 'ACTIVE', label: 'Reativar', variant: 'primary' }]

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted">Situação</p>
          <div className="mt-1 flex items-center gap-2"><StatusBadge status={c.status} />{d.billing && <PaymentBadge payment={d.billing} />}</div>
          {c.statusReason && c.status !== 'ACTIVE' && <p className="mt-2 text-sm text-muted">Motivo: {c.statusReason}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/empresas/${c.id}/identidade`} className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-sm font-medium text-brand hover:bg-soft">
            <Palette className="size-4" aria-hidden /> Identidade
          </Link>
          {can('companies.write') && d.company.server?.isPrimary !== false && (
            <button type="button" onClick={() => setClonando(true)} className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-sm font-medium text-brand hover:bg-soft">
              <CopyPlus className="size-4" aria-hidden /> Clonar
            </button>
          )}
          <a href={`${tenantUrl(c.slug)}/admin`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-sm font-medium text-brand hover:bg-soft">
            <LayoutDashboard className="size-4" aria-hidden /> Abrir painel da empresa
          </a>
          <a href={tenantUrl(c.slug)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-sm font-medium text-brand hover:bg-soft" title={tenantHost(c.slug)}>
            <ExternalLink className="size-4" aria-hidden /> Abrir cardápio
          </a>
        </div>
      </div>
      {can('companies.status') && (
        <div className="mt-4 flex flex-wrap gap-2">{actions.map((a) => <Button key={a.to} variant={a.variant} onClick={() => setTarget(a.to)}>{a.label}</Button>)}</div>
      )}
      {clonando && <GerarEmpresas base={{ id: c.id, name: c.name, slug: c.slug, tablesCount: c.tablesCount }} onClose={() => setClonando(false)} onDone={() => { setClonando(false); nav('/empresas') }} />}
      {target && (
        <Modal title={actions.find((a) => a.to === target)?.label ?? ''} onClose={() => setTarget(null)}>
          <p className="mb-3 text-sm text-muted">
            {target === 'SUSPENDED' ? 'O cardápio desta empresa sai do ar na hora. Os dados ficam guardados e dá para reativar quando quiser.'
              : target === 'CANCELED' ? 'O cardápio sai do ar. Os dados continuam guardados.' : 'O cardápio volta a funcionar na hora.'}
          </p>
          {needsReason && <Field label="Motivo (fica registrado no log)">{(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: mensalidade de dezembro em atraso" className="!min-h-20" />}</Field>}
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setTarget(null)}>Voltar</Button>
            <Button variant={target === 'CANCELED' ? 'danger' : 'primary'} loading={busy} disabled={needsReason && reason.trim().length < 3} onClick={() => void apply()}>Confirmar</Button>
          </div>
        </Modal>
      )}
    </Card>
  )
}

function ServerCard({ d, reload }: { d: Detail; reload: Reload }) {
  const { can } = useAuth()
  const toast = useToast()
  const c = d.company
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const servers = useLoad(() => (open ? api<{ servers: ServerRow[] }>('/platform/servers') : Promise.resolve(null)), [open])
  const options = servers.data?.servers.filter((x) => x.active && x.id !== c.server.id) ?? []
  const picked = options.find((x) => x.id === target)

  async function move() {
    setBusy(true)
    try {
      await api(`/platform/companies/${c.id}/server`, { method: 'POST', body: { serverId: target } })
      toast('Empresa mudou de servidor.')
      setOpen(false); setTarget('')
      await reload()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-muted">Servidor</p>
          <p className="mt-1 flex flex-wrap items-center gap-2 font-medium"><ServerIcon className="size-4 text-muted" aria-hidden /> {c.server.name} {c.server.isPrimary && <Badge tone="brand">Principal</Badge>}</p>
          {c.server.publicHost && <p className="mt-0.5 text-xs text-muted">Endereço: {c.server.publicHost}</p>}
        </div>
        {can('servers.manage') && <Button onClick={() => setOpen(true)}>Mover para outro servidor</Button>}
      </div>
      {open && (
        <Modal title="Mover para outro servidor" onClose={() => setOpen(false)}>
          {servers.loading && !servers.data ? <Spinner /> : options.length === 0 ? (
            <p className="text-sm text-muted">Não há outro servidor ativo. Cadastre um na tela <b>Servidores</b> primeiro.</p>
          ) : (
            <div className="space-y-4">
              <Field label="Novo servidor">
                {(id) => <Select id={id} value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Escolha…</option>{options.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}
              </Field>
              <div className="space-y-2 rounded-xl bg-warn-soft p-3 text-sm text-warn">
                <p className="font-medium">Antes de confirmar:</p>
                <ol className="list-decimal space-y-1 pl-5">
                  <li>Leve os dados da empresa para o servidor novo (exportar e importar).</li>
                  <li>Aponte o endereço <b>{tenantHost(c.slug)}</b> para o IP do servidor novo{picked?.publicHost ? <> (<b>{picked.publicHost}</b>)</> : ''} no DNS.</li>
                </ol>
                <p>Ao confirmar, o servidor atual <b>para de atender</b> esta empresa em até 15 segundos.</p>
              </div>
              <div className="flex justify-end gap-2"><Button onClick={() => setOpen(false)}>Cancelar</Button><Button variant="primary" disabled={!target} loading={busy} onClick={() => void move()}>Mover empresa</Button></div>
            </div>
          )}
        </Modal>
      )}
    </Card>
  )
}

function StorageCard({ d }: { d: Detail }) {
  const s = d.storage
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-semibold">Espaço das fotos e vídeos</h2>
        <p className="text-xs text-muted">
          {s.live ? 'Medido agora' : s.reportedAt ? `Informado pelo servidor ${timeAgo(s.reportedAt)}` : 'O servidor desta empresa ainda não informou'}
        </p>
      </div>
      <div className="mt-3"><StorageBar used={s.usedBytes} quota={s.quotaBytes} /></div>
      <p className="mt-1 text-sm text-muted">{s.files} {s.files === 1 ? 'foto guardada' : 'fotos guardadas'}. O limite pode ser mudado em Dados da empresa.</p>
    </Card>
  )
}

/** Link de primeiro acesso do dono do restaurante: aparece uma vez, vale 72 h e só pode ser usado uma vez. */
function AccessCard({ d, reload }: { d: Detail; reload: Reload }) {
  const { can } = useAuth()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState<{ url: string; hours: number } | null>(null)
  const c = d.company
  if (!can('companies.access')) return null
  const blocked = c.status === 'SUSPENDED' || c.status === 'CANCELED'

  async function generate() {
    setBusy(true)
    try {
      const r = await api<{ code: string; hours: number }>(`/platform/companies/${c.id}/access`, { method: 'POST' })
      setLink({ url: `${tenantUrl(c.slug)}/admin/ativar#${r.code}`, hours: r.hours })
      await reload()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold">Acesso do dono</h2>
          <p className="mt-1 text-sm text-muted">
            {d.access.pending && d.access.expiresAt ? `Há um link esperando o dono, válido até ${dateTime(d.access.expiresAt)}.` : 'O dono usa um link para criar a própria senha. Gere outro se ele perder a senha.'}
          </p>
        </div>
        <Button onClick={() => void generate()} loading={busy} disabled={blocked}><KeyRound className="size-4" aria-hidden /> Gerar link de acesso</Button>
      </div>
      {blocked && <p className="mt-2 text-sm text-warn">Reative a empresa antes de gerar o acesso.</p>}
      {link && (
        <Modal title="Link de acesso do dono" onClose={() => setLink(null)}>
          <p className="text-sm text-muted">Envie este link só para o dono. Ele vale {link.hours} horas e funciona uma única vez. Gerar outro cancela este. Ele aparece só agora: depois de fechar, não dá para ver de novo.</p>
          <div className="my-4 break-all rounded-xl border border-line bg-soft p-3 font-mono text-sm">{link.url}</div>
          <div className="flex justify-end gap-2">
            <Button onClick={() => void navigator.clipboard.writeText(link.url).then(() => toast('Link copiado.'))}><Copy className="size-4" aria-hidden /> Copiar link</Button>
            <Button variant="primary" onClick={() => setLink(null)}>Já enviei</Button>
          </div>
        </Modal>
      )}
    </Card>
  )
}

function ExportCard({ d }: { d: Detail }) {
  const { can } = useAuth()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  if (!can('companies.export')) return null

  async function run() {
    setBusy(true)
    try {
      const name = await downloadFile(`/platform/companies/${d.company.id}/export`, `upvo-${d.company.slug}.json`)
      toast(`Arquivo ${name} baixado. A exportação ficou registrada no log.`)
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <h2 className="font-display text-lg font-semibold">Exportar tudo desta empresa</h2>
      <p className="mt-1 text-sm text-muted">
        Baixa um arquivo com todos os dados da empresa (cadastro, recursos, cobranças e histórico) para levar para outra hospedagem ou guardar uma cópia.
        Cardápio, pedidos e fotos entram aqui quando esses módulos forem criados. O arquivo tem dados de contato e de cobrança: guarde com cuidado.
      </p>
      <div className="mt-4"><Button loading={busy} onClick={() => void run()}><Download className="size-4" aria-hidden /> Exportar dados</Button></div>
    </Card>
  )
}

function DataForm({ d, reload }: { d: Detail; reload: Reload }) {
  const { can } = useAuth()
  const toast = useToast()
  const c = d.company
  const editable = can('companies.write')
  const [f, setF] = useState({
    name: c.name, contactName: c.contactName ?? '', contactPhone: c.contactPhone ?? '', contactEmail: c.contactEmail ?? '',
    tablesCount: String(c.tablesCount), contractMonths: c.contractMonths ? String(c.contractMonths) : '', storageGb: String(c.storageQuotaMb / 1024),
    notes: c.notes ?? '', basePrice: c.basePriceCents === null ? '' : (c.basePriceCents / 100).toFixed(2).replace('.', ','), billingDay: String(c.billingDay),
  })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }))
  const showBilling = can('billing.write') && c.basePriceCents !== null

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const base = parseBrl(f.basePrice)
      await api(`/platform/companies/${c.id}`, {
        method: 'PATCH',
        body: {
          name: f.name, contactName: f.contactName, contactPhone: f.contactPhone, contactEmail: f.contactEmail, notes: f.notes,
          tablesCount: Number(f.tablesCount) || 0, contractMonths: f.contractMonths ? Number(f.contractMonths) : null,
          storageQuotaMb: Math.round(Number(f.storageGb.replace(',', '.')) * 1024) || c.storageQuotaMb,
          ...(showBilling && base !== null ? { basePriceCents: base, billingDay: Number(f.billingDay) || c.billingDay } : {}),
        },
      })
      toast('Dados salvos.')
      await reload()
    } catch (err) {
      toast(errMsg(err), 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <h2 className="mb-4 font-display text-lg font-semibold">Dados da empresa</h2>
      <form onSubmit={save} className="space-y-4">
        <fieldset disabled={!editable} className="grid gap-3 md:grid-cols-2">
          <Field label="Nome">{(id) => <Input id={id} value={f.name} onChange={set('name')} required />}</Field>
          <Field label="Responsável">{(id) => <Input id={id} value={f.contactName} onChange={set('contactName')} />}</Field>
          <Field label="WhatsApp">{(id) => <Input id={id} value={f.contactPhone} onChange={set('contactPhone')} inputMode="tel" />}</Field>
          <Field label="E-mail">{(id) => <Input id={id} type="email" value={f.contactEmail} onChange={set('contactEmail')} />}</Field>
          <Field label="Nº de mesas">{(id) => <Input id={id} value={f.tablesCount} onChange={(e) => setF((s) => ({ ...s, tablesCount: e.target.value.replace(/\D/g, '') }))} inputMode="numeric" />}</Field>
          <Field label="Contrato">{(id) => <Select id={id} value={f.contractMonths} onChange={set('contractMonths')}><option value="">A definir</option><option value="6">6 meses</option><option value="12">12 meses</option></Select>}</Field>
          <Field label="Espaço para fotos e vídeos (GB)" hint="Padrão: 5 GB por empresa.">{(id) => <Input id={id} value={f.storageGb} onChange={set('storageGb')} inputMode="decimal" />}</Field>
          {showBilling && <Field label="Mensalidade do pacote base (R$)">{(id) => <Input id={id} value={f.basePrice} onChange={set('basePrice')} inputMode="decimal" />}</Field>}
          {showBilling && <Field label="Dia do vencimento" hint="De 1 a 28.">{(id) => <Input id={id} value={f.billingDay} onChange={(e) => setF((s) => ({ ...s, billingDay: e.target.value.replace(/\D/g, '') }))} inputMode="numeric" />}</Field>}
          <div className="md:col-span-2"><Field label="Anotações internas">{(id) => <Textarea id={id} value={f.notes} onChange={set('notes')} className="!min-h-20" />}</Field></div>
        </fieldset>
        {editable && <Button type="submit" variant="primary" loading={busy}>Salvar dados</Button>}
      </form>
    </Card>
  )
}

// ─────────────────────────── Recursos ───────────────────────────

function FeaturesTab({ d, reload }: { d: Detail; reload: Reload }) {
  const { can } = useAuth()
  const toast = useToast()
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [priceFor, setPriceFor] = useState<Detail['features'][number] | null>(null)
  const [priceText, setPriceText] = useState('')

  async function put(key: string, body: { enabled: boolean; priceCents?: number | null }) {
    setBusyKey(key)
    try {
      await api(`/platform/companies/${d.company.id}/features/${key}`, { method: 'PUT', body })
      await reload()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusyKey(null)
    }
  }
  const toggle = (f: Detail['features'][number], on: boolean) => (on && !f.ready ? setConfirm(f.key) : void put(f.key, { enabled: on }))
  const priceLabel = (f: Detail['features'][number]) => {
    const p = f.priceCents ?? f.listPriceCents
    if (p === null) return 'preço a definir'
    if (p === 0) return 'incluso no base'
    return `${brl(p)}/mês${f.priceCents !== null ? ' (combinado)' : ''}`
  }
  const confirming = d.features.find((f) => f.key === confirm)

  return (
    <div className="space-y-4">
      {d.billing && (
        <Card>
          <p className="text-xs uppercase tracking-wide text-muted">Mensalidade com o que está ligado hoje</p>
          <p className="mt-1 font-display text-3xl font-semibold">{brl(d.billing.monthly.totalCents)}</p>
          <ul className="mt-2 space-y-0.5 text-sm text-muted">{d.billing.monthly.lines.map((l) => <li key={l.key} className="flex justify-between gap-3"><span>{l.label}</span><span>{brl(l.amountCents)}</span></li>)}</ul>
          {d.billing.monthly.unpriced.length > 0 && <p className="mt-3 rounded-xl bg-warn-soft p-3 text-sm text-warn">Sem preço definido (fora do total): {d.billing.monthly.unpriced.join(', ')}.</p>}
        </Card>
      )}
      <ul className="space-y-3">
        {d.features.map((f) => (
          <li key={f.key}>
            <Card className={cx('flex items-start gap-4 !p-4', !f.enabled && 'bg-card/60')}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">{f.label} {f.ready ? <Badge tone="ok">Pronto</Badge> : <Badge tone="neutral">Em construção</Badge>}</p>
                <p className="mt-1 text-sm text-muted">{f.description}</p>
                <p className="mt-2 text-sm font-medium">
                  {priceLabel(f)}
                  {can('billing.write') && <button onClick={() => { setPriceFor(f); setPriceText(f.priceCents === null ? '' : (f.priceCents / 100).toFixed(2).replace('.', ',')) }} className="ml-2 text-xs font-normal text-brand hover:underline">alterar preço</button>}
                </p>
              </div>
              <Switch checked={f.enabled} onChange={(v) => toggle(f, v)} disabled={!can('features.write') || busyKey === f.key} label={`${f.label}: ${f.enabled ? 'ligado' : 'desligado'}`} />
            </Card>
          </li>
        ))}
      </ul>

      {confirming && (
        <Modal title={`Ligar "${confirming.label}"?`} onClose={() => setConfirm(null)}>
          <p className="text-sm text-muted">Este recurso <b>ainda não está pronto</b>. Ligar só registra que a empresa contratou, e ele entra na mensalidade. Só ligue se o cliente já sabe que vai receber depois.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Voltar</Button>
            <Button variant="primary" onClick={() => { const k = confirming.key; setConfirm(null); void put(k, { enabled: true }) }}>Ligar mesmo assim</Button>
          </div>
        </Modal>
      )}
      {priceFor && (
        <Modal title={`Preço de "${priceFor.label}"`} onClose={() => setPriceFor(null)}>
          <Field label="Preço combinado com esta empresa (R$/mês)" hint="Deixe vazio para usar o preço de tabela.">{(id) => <Input id={id} value={priceText} onChange={(e) => setPriceText(e.target.value)} inputMode="decimal" autoFocus />}</Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setPriceFor(null)}>Cancelar</Button>
            <Button variant="primary" onClick={() => { const k = priceFor; const v = priceText.trim() === '' ? null : parseBrl(priceText); setPriceFor(null); if (v === undefined) return; void put(k.key, { enabled: k.enabled, priceCents: v }) }}>Salvar</Button>
          </div>
        </Modal>
      )}
    </div>
  )
}

// ─────────────────────────── Cobranças ───────────────────────────

const CHARGE_BADGE = { PENDING: ['warn', 'Pendente'], PAID: ['ok', 'Pago'], CANCELED: ['neutral', 'Cancelada'] } as const

function ChargesTab({ d, reload }: { d: Detail; reload: Reload }) {
  const { can } = useAuth()
  const toast = useToast()
  const b = d.billing!
  const [modal, setModal] = useState<null | 'monthly' | 'other' | { pay: Charge } | { cancel: Charge }>(null)
  const [busy, setBusy] = useState(false)
  const [month, setMonth] = useState(nextMonth())
  const [kind, setKind] = useState<'SETUP' | 'OTHER'>('SETUP')
  const [desc, setDesc] = useState('Implantação')
  const [amount, setAmount] = useState('')
  const [due, setDue] = useState('')
  const [method, setMethod] = useState('PIX')
  const [note, setNote] = useState('')
  const close = () => { setModal(null); setBusy(false); setNote('') }

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true)
    try { await fn(); toast(ok); close(); await reload() } catch (e) { toast(errMsg(e), 'bad'); setBusy(false) }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Card className="!p-4"><p className="text-xs text-muted">A receber</p><p className="mt-1 font-display text-2xl font-semibold">{brl(b.pendingCents)}</p></Card>
        <Card className="!p-4"><p className="text-xs text-muted">Em atraso</p><p className={cx('mt-1 font-display text-2xl font-semibold', b.overdueCents > 0 && 'text-bad')}>{brl(b.overdueCents)}</p></Card>
      </div>
      {can('billing.write') && (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => setModal('monthly')}><Plus className="size-4" aria-hidden /> Gerar mensalidade</Button>
          <Button onClick={() => { setKind('SETUP'); setDesc('Implantação'); setAmount(''); setDue(''); setModal('other') }}>Nova cobrança</Button>
        </div>
      )}
      {b.charges.length === 0 ? <Empty>Nenhuma cobrança ainda.</Empty> : (
        <ul className="space-y-3">
          {b.charges.map((c) => {
            const [tone, label] = c.overdue ? (['bad', 'Atrasada'] as const) : CHARGE_BADGE[c.status]
            return (
              <li key={c.id}>
                <Card className="!p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><p className="font-semibold">{c.description}</p><p className="text-xs text-muted">vence {dateOnly(c.dueDate)}{c.paidAt ? ` · pago em ${dateTime(c.paidAt)}${c.paidMethod ? ` (${c.paidMethod})` : ''}` : ''}</p></div>
                    <div className="text-right"><p className="font-semibold">{brl(c.amountCents)}</p><Badge tone={tone}>{label}</Badge></div>
                  </div>
                  {c.note && <p className="mt-2 text-xs text-muted">{c.note}</p>}
                  {c.status === 'PENDING' && can('billing.write') && (
                    <div className="mt-3 flex gap-2"><Button small variant="primary" onClick={() => setModal({ pay: c })}>Dar baixa</Button><Button small onClick={() => setModal({ cancel: c })}>Cancelar</Button></div>
                  )}
                </Card>
              </li>
            )
          })}
        </ul>
      )}

      {modal === 'monthly' && (
        <Modal title="Gerar mensalidade" onClose={close}>
          <Field label="Mês de referência">{(id) => <Input id={id} type="month" value={month} onChange={(e) => setMonth(e.target.value)} />}</Field>
          <p className="mt-3 text-sm text-muted">Vai cobrar <b>{brl(b.monthly.totalCents)}</b> (pacote base + recursos ligados hoje), com vencimento no dia {d.company.billingDay}. O valor fica fixo na cobrança, mesmo que os recursos mudem depois.</p>
          {b.monthly.unpriced.length > 0 && <p className="mt-2 rounded-xl bg-warn-soft p-3 text-sm text-warn">Fora do total, sem preço: {b.monthly.unpriced.join(', ')}.</p>}
          <div className="mt-4 flex justify-end gap-2"><Button onClick={close}>Cancelar</Button><Button variant="primary" loading={busy} onClick={() => void run(() => api(`/platform/companies/${d.company.id}/charges/monthly`, { method: 'POST', body: { month } }), 'Mensalidade gerada.')}>Gerar</Button></div>
        </Modal>
      )}
      {modal === 'other' && (
        <Modal title="Nova cobrança" onClose={close}>
          <div className="space-y-3">
            <Field label="Tipo">{(id) => <Select id={id} value={kind} onChange={(e) => { const k = e.target.value as 'SETUP' | 'OTHER'; setKind(k); setDesc(k === 'SETUP' ? 'Implantação' : '') }}><option value="SETUP">Implantação</option><option value="OTHER">Outra</option></Select>}</Field>
            <Field label="Descrição">{(id) => <Input id={id} value={desc} onChange={(e) => setDesc(e.target.value)} />}</Field>
            <Field label="Valor (R$)" hint={kind === 'SETUP' ? 'Vazio = valor sugerido pela tabela (nº de mesas e prazo do contrato).' : undefined}>{(id) => <Input id={id} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />}</Field>
            <Field label="Vencimento">{(id) => <Input id={id} type="date" value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
          </div>
          <div className="mt-4 flex justify-end gap-2"><Button onClick={close}>Cancelar</Button><Button variant="primary" loading={busy} disabled={!due || desc.trim().length < 2} onClick={() => void run(() => api(`/platform/companies/${d.company.id}/charges`, { method: 'POST', body: { kind, description: desc, dueDate: due, ...(amount.trim() && parseBrl(amount) ? { amountCents: parseBrl(amount) } : {}) } }), 'Cobrança criada.')}>Criar</Button></div>
        </Modal>
      )}
      {typeof modal === 'object' && modal && 'pay' in modal && (
        <Modal title={`Dar baixa: ${modal.pay.description}`} onClose={close}>
          <Field label="Como foi pago?">{(id) => <Select id={id} value={method} onChange={(e) => setMethod(e.target.value)}>{['PIX', 'Boleto', 'Cartão', 'Dinheiro', 'Outro'].map((m) => <option key={m}>{m}</option>)}</Select>}</Field>
          <div className="mt-4 flex justify-end gap-2"><Button onClick={close}>Cancelar</Button><Button variant="primary" loading={busy} onClick={() => void run(() => api(`/platform/charges/${modal.pay.id}/pay`, { method: 'POST', body: { paidMethod: method } }), 'Baixa registrada.')}>Confirmar pagamento de {brl(modal.pay.amountCents)}</Button></div>
        </Modal>
      )}
      {typeof modal === 'object' && modal && 'cancel' in modal && (
        <Modal title={`Cancelar: ${modal.cancel.description}`} onClose={close}>
          <Field label="Motivo (fica no log)">{(id) => <Textarea id={id} value={note} onChange={(e) => setNote(e.target.value)} className="!min-h-20" />}</Field>
          <div className="mt-4 flex justify-end gap-2"><Button onClick={close}>Voltar</Button><Button variant="danger" loading={busy} disabled={note.trim().length < 2} onClick={() => void run(() => api(`/platform/charges/${modal.cancel.id}/cancel`, { method: 'POST', body: { note } }), 'Cobrança cancelada.')}>Cancelar cobrança</Button></div>
        </Modal>
      )}
    </div>
  )
}

// ─────────────────────────── Página ───────────────────────────

export default function CompanyDetail() {
  const { id } = useParams()
  const { can, meta } = useAuth()
  const [tab, setTab] = useState<Tab>('resumo')
  const { data, error, loading, reload } = useLoad(() => api<Detail>(`/platform/companies/${id}`), [id])
  const reloadQuiet: Reload = async () => { await reload() }

  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox message={error ?? 'Empresa não encontrada.'} onRetry={() => void reload()} />
  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: 'resumo', label: 'Resumo', show: true },
    { id: 'recursos', label: 'Recursos', show: true },
    { id: 'cobrancas', label: 'Cobranças', show: !!data.billing },
    { id: 'atividade', label: 'Atividade', show: can('audit.read') },
  ]
  return (
    <>
      <Link to="/empresas" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-brand"><ArrowLeft className="size-4" aria-hidden /> Empresas</Link>
      <header className="mb-5 flex items-center gap-4">
        <LogoMark name={data.company.name} preset={presetOf(meta?.brandPresets, data.company.brandPreset)} src={data.brand.logo ? `${tenantUrl(data.company.slug)}${data.brand.logo.path}` : null} size={60} />
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-semibold leading-tight md:text-4xl">{data.company.name}</h1>
          <p className="mt-1.5 text-base text-muted">{data.company.slug} · {data.company.tablesCount} mesas{data.company.contractMonths ? ` · contrato de ${data.company.contractMonths} meses` : ''}</p>
        </div>
      </header>
      <div role="tablist" className="-mx-4 mb-5 flex gap-1 overflow-x-auto border-b border-line px-4 md:mx-0 md:px-0">
        {tabs.filter((t) => t.show).map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={cx('shrink-0 border-b-2 px-3 py-2.5 md:px-4 text-sm font-medium transition', tab === t.id ? 'border-brand text-brand-dark' : 'border-transparent text-muted hover:text-ink')}>{t.label}</button>
        ))}
      </div>
      {tab === 'resumo' && <div className="space-y-4"><StatusCard d={data} reload={reloadQuiet} /><ServerCard d={data} reload={reloadQuiet} /><AccessCard d={data} reload={reloadQuiet} /><StorageCard d={data} /><ExportCard d={data} /><DemoCard d={data} /><DataForm key={data.company.id + data.company.name} d={data} reload={reloadQuiet} /></div>}
      {tab === 'recursos' && <FeaturesTab d={data} reload={reloadQuiet} />}
      {tab === 'cobrancas' && data.billing && <ChargesTab d={data} reload={reloadQuiet} />}
      {tab === 'atividade' && <ActivityList companyId={data.company.id} />}
    </>
  )
}
