/**
 * Equipe e acessos: quem trabalha na casa, o cargo de cada um, o que cada cargo abre no painel (tabela que o dono liga e desliga),
 * acessos próprios de uma pessoa, o PIN e os tablets onde o PIN vale. Pede a senha (sessão por PIN não entra) e o cadeado do PIN.
 */
import { Check, Copy, Grid3x3, KeyRound, Lock, LockKeyhole, Minus, Plus, ShieldCheck, Tablet, UserMinus, Users } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { api, errMsg } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { useLoad } from '../../lib/hooks'
import { Badge, Button, CancelButton, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Spinner, Switch, cx, useToast } from '../../panel/ui'
import type { Area, StaffPosition, TeamMember } from '../types'
import { AREAS, DEFAULT_ROLE_PERMS, ROLE_LABEL, areaLabel } from './areaAccess'
import { SectionCard, SectionIndex, UnsavedBar, type SectionDef } from './sections'
import { Devices } from './Devices'
import { useCompanyAuth } from './auth'
import { Initial, StateChip } from './kit'
import { PositionPicker, accessBody, type Access } from './PositionPicker'

function TempPassword({ name, password, onClose }: { name: string; password: string; onClose: () => void }) {
  const toast = useToast()
  return (
    <Modal title="Senha temporária" onClose={onClose}>
      <p className="text-sm text-muted">Passe esta senha para <b>{name}</b>. Ela aparece só agora e precisa ser trocada no primeiro acesso.</p>
      <div className="my-4 flex items-center gap-2 rounded-xl border border-line bg-soft p-3">
        <code className="min-w-0 flex-1 break-all font-mono text-base">{password}</code>
        <Button small onClick={() => void navigator.clipboard.writeText(password).then(() => toast('Copiada.'))}><Copy className="size-4" aria-hidden /> Copiar</Button>
      </div>
      <div className="flex justify-end"><Button variant="primary" onClick={onClose}>Já anotei</Button></div>
    </Modal>
  )
}

function NewMember({ onClose, onCreated, boss }: { onClose: () => void; onCreated: (name: string, pw: string) => void; boss: boolean }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [access, setAccess] = useState<Access>({ role: 'STAFF', position: 'COUNTER' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ tempPassword: string }>('/tenant/admin/team', { method: 'POST', body: { name, email, ...accessBody(access) } })
      onCreated(name, r.tempPassword)
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Modal title="Nova conta" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nome">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />}</Field>
        <Field label="E-mail">{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoCapitalize="none" required />}</Field>
        <PositionPicker value={access} onChange={setAccess} label="Qual é o cargo" allowOwner={boss} disabledKeys={boss ? [] : ['MANAGER']} />
        {!boss && <p className="text-sm text-muted">Gerente e dono só o dono da casa cria.</p>}
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Voltar</Button><Button type="submit" variant="primary" loading={busy}>Criar conta</Button></div>
      </form>
    </Modal>
  )
}

/** Escolher um PIN de 4 números, ou deixar o sistema gerar um. O PIN gerado aparece UMA vez, grande, para o dono anotar. */
function PinDialog({ person, onClose, onDone }: { person: TeamMember; onClose: () => void; onDone: () => void }) {
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState<'save' | 'gen' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [shown, setShown] = useState<string | null>(null)

  async function save(body: { pin: string } | { generate: true }, kind: 'save' | 'gen') {
    setBusy(kind)
    setError(null)
    try {
      const r = await api<{ pin?: string }>(`/tenant/admin/team/${person.id}/pin`, { method: 'PUT', body })
      if (r.pin) { setShown(r.pin); setBusy(null) } else onDone()
    } catch (err) {
      setError(errMsg(err))
      setBusy(null)
    }
  }

  if (shown) {
    return (
      <Modal title={`PIN de ${person.name}`} onClose={onDone} dirty={false}>
        <p className="text-[15px] leading-relaxed text-muted">Passe este PIN para <b className="text-ink">{person.name}</b>. Ele aparece <b className="text-ink">só agora</b>: depois, só dá para trocar por outro.</p>
        <p className="my-5 rounded-2xl bg-soft py-5 text-center font-mono text-[44px] font-bold tracking-[0.35em] text-ink" aria-label={`PIN: ${shown.split('').join(' ')}`}>{shown}</p>
        <div className="flex justify-end"><Button variant="primary" onClick={onDone}>Já anotei</Button></div>
      </Modal>
    )
  }
  return (
    <Modal title={`${person.hasPin ? 'Trocar' : 'Definir'} o PIN de ${person.name}`} onClose={onClose} dirty={false}>
      <form onSubmit={(e) => { e.preventDefault(); void save({ pin }, 'save') }} className="space-y-4">
        <Field label="PIN de 4 números" hint="Evite 0000, 1234 e datas fáceis. Quem tem PIN entra pelo tablet do balcão.">
          {(id) => <Input id={id} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="off" autoFocus className="text-center font-mono text-2xl tracking-[0.5em]" />}
        </Field>
        {error && <ErrorBox message={error} />}
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="button" loading={busy === 'gen'} disabled={busy === 'save'} onClick={() => void save({ generate: true }, 'gen')}>Gerar um PIN para mim</Button>
          <div className="flex gap-2"><CancelButton>Voltar</CancelButton><Button type="submit" variant="primary" loading={busy === 'save'} disabled={pin.length !== 4 || busy === 'gen'}>Salvar PIN</Button></div>
        </div>
      </form>
    </Modal>
  )
}

function RemovePin({ person, onClose, onDone }: { person: TeamMember; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function go() {
    setBusy(true)
    setError(null)
    try {
      await api(`/tenant/admin/team/${person.id}/pin`, { method: 'DELETE' })
      onDone()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Modal title={`Remover o PIN de ${person.name}?`} onClose={onClose} dirty={false}>
      <p className="text-[15px] leading-relaxed text-muted">{person.name} deixa de aparecer no “Quem está usando?” e, se estiver logado por PIN agora, <b className="text-ink">sai na hora</b>. A conta e a senha continuam.</p>
      {error && <div className="mt-3"><ErrorBox message={error} /></div>}
      <div className="mt-5 flex justify-end gap-2"><CancelButton>Voltar</CancelButton><Button type="button" variant="danger" loading={busy} onClick={() => void go()}>Remover PIN</Button></div>
    </Modal>
  )
}

/** Quem entrou com PIN não mexe na equipe: aparece um aviso curto com o atalho para entrar com a senha. */
function NeedsPassword() {
  const { logout } = useCompanyAuth()
  return (
    <>
      <PageHeader title="Equipe e acessos" />
      <Card className="max-w-xl">
        <div className="flex items-start gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent-ink" aria-hidden><LockKeyhole className="size-6" strokeWidth={1.9} /></span>
          <div>
            <h2 className="text-lg font-bold">Esta área pede a sua senha</h2>
            <p className="mt-1 text-[15px] leading-relaxed text-muted">Você entrou com o PIN do balcão. Para mexer em equipe, PINs e aparelhos, entre com e-mail e senha: assim ninguém usa um tablet esquecido aberto para trocar acessos.</p>
            <Button variant="primary" className="mt-4" onClick={() => void logout({ toPassword: true })}>Entrar com e-mail e senha</Button>
          </div>
        </div>
      </Card>
    </>
  )
}

export default function Team() {
  const { user: me, viaPin } = useCompanyAuth()
  if (viaPin) return <NeedsPassword />
  return <TeamPage meId={me?.id} boss={me?.role === 'OWNER'} />
}

type RoleKey = Exclude<StaffPosition, never>
const ROLE_COLS: RoleKey[] = ['MANAGER', 'COUNTER', 'KITCHEN', 'WAITER']
type AccessInfo = { roles: Record<RoleKey, Area[]> }
const SECTIONS: SectionDef[] = [
  { id: 'eq-pessoas', n: 1, title: 'Colaboradores', icon: Users },
  { id: 'eq-aparelhos', n: 2, title: 'Aparelhos autorizados', icon: Tablet },
  { id: 'eq-cargos', n: 3, title: 'Níveis de acesso e permissões', icon: ShieldCheck },
]
/** Colunas da lista de colaboradores (a partir do tablet; no celular cada linha vira um cartão). */
const PEOPLE_GRID = 'xl:grid-cols-[minmax(0,1.9fr)_80px_minmax(0,1.4fr)_146px_132px_76px]'
const roleOf = (u: { role: string; position: StaffPosition | null }): 'OWNER' | RoleKey => (u.role === 'OWNER' ? 'OWNER' : u.position ?? 'COUNTER')

/** "Tudo, sempre" · "Padrão do cargo" · "Personalizado: + Balcão, − Cardápio". */
function accessSummary(u: TeamMember, roles: Record<RoleKey, Area[]>): string {
  if (u.role === 'OWNER') return 'Tudo, sempre'
  if (!u.customPerms) return 'Padrão do cargo'
  const base = roles[u.position ?? 'COUNTER'] ?? []
  const mine = u.areas ?? u.perms ?? []
  const plus = mine.filter((a) => !base.includes(a)).map((a) => `+ ${areaLabel(a)}`)
  const minus = base.filter((a) => !mine.includes(a)).map((a) => `− ${areaLabel(a)}`)
  return `Personalizado${plus.length + minus.length ? `: ${[...plus, ...minus].join(', ')}` : ''}`
}

function Cell({ on, locked, fixed, label, onToggle }: { on: boolean; locked?: boolean; fixed?: boolean; label: string; onToggle?: () => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label={`${label}: ${on ? 'Pode' : 'Não pode'}`} disabled={locked} onClick={onToggle}
      style={on && !fixed ? { background: 'var(--tp-grad)', color: 'var(--tp-grad-ink)' } : undefined}
      className={cx('relative mx-auto grid size-10 place-items-center rounded-xl border transition',
        on ? (fixed ? 'border-transparent bg-accent-soft text-accent-ink' : 'border-transparent') : 'border-line bg-soft text-muted',
        locked ? 'cursor-not-allowed' : 'hover:scale-105', locked && !fixed && 'opacity-60')}>
      {on ? <Check className="size-5" aria-hidden strokeWidth={3} /> : <Minus className="size-4" aria-hidden />}
      {locked && !fixed && <Lock className="absolute -right-1 -top-1 size-3.5 rounded-full bg-card p-0.5 text-muted" aria-hidden />}
    </button>
  )
}

function RolesMatrix({ info, boss, onSaved }: { info: AccessInfo; boss: boolean; onSaved: () => void }) {
  const toast = useToast()
  const [draft, setDraft] = useState(info.roles)
  const [busy, setBusy] = useState(false)
  const changes = useMemo(() => {
    const out: string[] = []
    for (const r of ROLE_COLS) for (const a of AREAS) {
      const was = info.roles[r].includes(a.key)
      const now = draft[r].includes(a.key)
      if (was !== now) out.push(`${now ? 'deu' : 'tirou'} “${a.label}” ${now ? 'para' : 'de'} ${r === 'COUNTER' ? 'o' : 'a'} ${ROLE_LABEL[r]}`)
    }
    return out
  }, [draft, info.roles])
  const toggle = (r: RoleKey, a: Area) => setDraft((d) => ({ ...d, [r]: d[r].includes(a) ? d[r].filter((x) => x !== a) : [...d[r], a] }))
  async function save() {
    setBusy(true)
    try {
      await api('/tenant/admin/access/roles', { method: 'PUT', body: { roles: boss ? draft : { COUNTER: draft.COUNTER, KITCHEN: draft.KITCHEN, WAITER: draft.WAITER } } })
      toast('Acessos dos cargos salvos.')
      onSaved()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <SectionCard def={SECTIONS[2]!} subtitle="Cada cargo abre só o que estiver marcado. Clique num quadrado para ligar ou desligar; o dono acessa tudo e não muda.">
      <div className="overflow-x-auto rounded-2xl border border-line">
        <table className="w-full min-w-[640px] border-collapse text-[15px]" data-testid="roles-matrix">
          <thead>
            <tr className="border-b border-line bg-soft/60 text-left">
              <th scope="col" className="sticky left-0 z-10 bg-[color:var(--color-card)] px-4 py-3 font-semibold">Área do painel</th>
              <th scope="col" className="w-24 px-2 py-3 text-center font-semibold"><span className="block">Dono</span><span className="block text-xs font-normal text-muted">{AREAS.length} de {AREAS.length}</span></th>
              {ROLE_COLS.map((r) => <th key={r} scope="col" className="w-24 px-2 py-3 text-center font-semibold"><span className="block">{ROLE_LABEL[r]}</span><span className="block text-xs font-normal text-muted">{draft[r].length} de {AREAS.length}</span></th>)}
            </tr>
          </thead>
          <tbody>
            {AREAS.map((a) => (
              <tr key={a.key} className="border-b border-line transition-colors last:border-0 hover:bg-soft/40">
                <th scope="row" className="sticky left-0 z-10 bg-[color:var(--color-card)] px-4 py-2.5 text-left font-medium"><span className="block">{a.label}</span><span className="block max-w-[34ch] text-xs font-normal text-muted">{a.hint}</span></th>
                <td className="px-2 py-2.5"><Cell on locked fixed label={`Dono · ${a.label}`} /></td>
                {ROLE_COLS.map((r) => {
                  const lockedCell = (a.key === 'equipe' && r !== 'MANAGER') || (r === 'MANAGER' && !boss)
                  return <td key={r} className="px-2 py-2.5"><Cell on={draft[r].includes(a.key)} locked={lockedCell} label={`${ROLE_LABEL[r]} · ${a.label}`} onToggle={() => toggle(r, a.key)} /></td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex min-w-0 flex-1 basis-72 items-center gap-2 text-sm text-muted"><LockKeyhole className="size-4 shrink-0" aria-hidden /> Ajustes e Equipe pedem o PIN de novo toda vez, mesmo para quem tem acesso.{!boss && ' A coluna do Gerente só o dono muda.'}</p>
        <Button small onClick={() => setDraft(boss ? DEFAULT_ROLE_PERMS : { ...DEFAULT_ROLE_PERMS, MANAGER: info.roles.MANAGER })}>Voltar ao padrão</Button>
      </div>
      {changes.length > 0 && <UnsavedBar text={`Você ${changes.slice(0, 2).join(' e ')}${changes.length > 2 ? ` (+${changes.length - 2})` : ''}. Falta salvar.`} onUndo={() => setDraft(info.roles)} onSave={() => void save()} busy={busy} />}
    </SectionCard>
  )
}

/** Editar uma pessoa: cargo, acessos próprios, PIN, senha e tirar da equipe. Abre de lado, com Salvar e o aviso ao sair sem salvar. */
function PersonDrawer({ person, roles, boss, isMe, onClose, onSaved, onPin, onRemovePin, onTemp }: {
  person: TeamMember; roles: Record<RoleKey, Area[]>; boss: boolean; isMe: boolean
  onClose: () => void; onSaved: (msg: string) => void; onPin: () => void; onRemovePin: () => void; onTemp: (pw: string) => void
}) {
  const [access, setAccess] = useState<Access>({ role: person.role, position: person.position })
  const [custom, setCustom] = useState(!!person.customPerms)
  const startPerms = person.customPerms ? (person.perms ?? []) : roles[person.position ?? 'COUNTER'] ?? []
  const [perms, setPerms] = useState<Area[]>(startPerms)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const owner = person.role === 'OWNER'
  const pos = (access.role === 'OWNER' ? null : access.position ?? 'COUNTER') as RoleKey | null
  const base = pos ? roles[pos] : []
  const shown = custom ? perms : base
  const dirty = access.role !== person.role || access.position !== person.position || custom !== !!person.customPerms || (custom && perms.slice().sort().join() !== (person.perms ?? []).slice().sort().join())
  const canEdit = boss || (!owner && person.position !== 'MANAGER')

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!dirty) return onClose()
    setBusy(true)
    setError(null)
    try {
      await api(`/tenant/admin/team/${person.id}`, { method: 'PATCH', body: { ...accessBody(access), customPerms: custom, ...(custom ? { perms } : {}) } })
      onSaved(`${person.name}: acessos salvos.`)
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  async function patchNow(body: Record<string, unknown>, msg: string) {
    try {
      const r = await api<{ tempPassword: string | null }>(`/tenant/admin/team/${person.id}`, { method: 'PATCH', body })
      if (r.tempPassword) onTemp(r.tempPassword)
      else onSaved(msg)
    } catch (err) {
      setError(errMsg(err))
    }
  }

  return (
    <Modal side title={person.name} onClose={onClose} dirty={dirty} badge={dirty ? <Badge tone="warn">Não salvo</Badge> : undefined}
      footer={<div className="flex justify-end gap-2"><CancelButton /><Button type="submit" form="person-form" variant="primary" loading={busy} disabled={!canEdit}>Salvar</Button></div>}>
      <form id="person-form" onSubmit={submit} className="space-y-5">
        <div className="flex items-center gap-3">
          <Initial name={person.name} className="size-12 text-lg" />
          <div className="min-w-0"><p className="truncate text-sm text-muted">{person.email}</p><p className="text-xs text-muted">{person.lastLoginAt ? `Último acesso em ${dateTime(person.lastLoginAt)}` : 'Nunca entrou'}</p></div>
        </div>
        {owner ? (
          <p className="flex items-center gap-2 rounded-2xl bg-soft px-4 py-3 text-[15px]"><ShieldCheck className="size-5 text-accent-ink" aria-hidden /> Dono: acessa tudo, sempre.</p>
        ) : (
          <>
            <PositionPicker value={access} onChange={(a) => { setAccess(a); if (!custom) setPerms(a.role === 'OWNER' ? [] : roles[(a.position ?? 'COUNTER') as RoleKey]) }} label="Cargo" allowOwner={boss && !isMe} disabledKeys={boss ? [] : ['MANAGER']} />
            <p className="-mt-2 text-xs text-muted">O cargo liga os acessos padrão. Gerente só o dono pode dar.</p>
            {access.role !== 'OWNER' && (
              <div className="rounded-2xl border border-line">
                <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
                  <div><p className="text-[15px] font-semibold">Igual ao cargo</p><p className="text-sm text-muted">Desligado: você escolhe os acessos desta pessoa.</p></div>
                  <Switch checked={!custom} onChange={(v) => { setCustom(!v); if (!v) setPerms(base) }} label="Igual ao cargo" />
                </div>
                <ul className="divide-y divide-line">
                  {AREAS.filter((a) => a.key !== 'equipe' || pos === 'MANAGER').map((a) => {
                    const on = shown.includes(a.key)
                    const extra = custom && on && !base.includes(a.key)
                    return (
                      <li key={a.key} className={cx('flex items-center justify-between gap-3 px-4 py-2.5', !custom && 'opacity-70')}>
                        <span className="min-w-0"><span className="flex items-center gap-2 text-[15px] font-medium">{a.label}{extra && <Badge tone="brand">a mais que o cargo</Badge>}</span></span>
                        <Switch checked={on} disabled={!custom} onChange={(v) => setPerms((p) => (v ? [...p, a.key] : p.filter((x) => x !== a.key)))} label={a.label} />
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </>
        )}
        <div className="space-y-2 rounded-2xl border border-line p-4">
          <p className="text-[15px] font-semibold">PIN</p>
          <p className="text-sm text-muted">4 números. A pessoa usa para entrar no tablet e para abrir Ajustes e Equipe.</p>
          <p>{person.pinLocked ? <StateChip state="alert">PIN bloqueado por erros</StateChip> : person.hasPin ? <StateChip state="open">PIN ok</StateChip> : <StateChip state="free">Sem PIN</StateChip>}</p>
          <div className="flex flex-wrap gap-2">
            <Button small type="button" onClick={onPin} disabled={!canEdit || person.mustChangePassword || !person.active}><Grid3x3 className="size-4" aria-hidden /> {person.hasPin ? 'Trocar PIN' : 'Definir PIN'}</Button>
            {person.hasPin && <Button small type="button" variant="ghost" onClick={onRemovePin} disabled={!canEdit}>Remover PIN</Button>}
            <Button small type="button" onClick={() => void patchNow({ resetPassword: true }, '')} disabled={!canEdit}><KeyRound className="size-4" aria-hidden /> Nova senha</Button>
          </div>
          {person.mustChangePassword && <p className="text-xs text-muted">A pessoa precisa entrar uma vez com e-mail e senha antes de ter PIN.</p>}
        </div>
        {!isMe && canEdit && (
          <Button type="button" variant="ghost" className="text-bad" onClick={() => void patchNow({ active: !person.active }, person.active ? `${person.name} saiu da equipe.` : `${person.name} voltou para a equipe.`)}>
            <UserMinus className="size-4" aria-hidden /> {person.active ? 'Tirar da equipe' : 'Trazer de volta'}
          </Button>
        )}
        {error && <ErrorBox message={error} />}
      </form>
    </Modal>
  )
}

function TeamPage({ meId, boss }: { meId?: string; boss: boolean }) {
  const toast = useToast()
  const { data, error, loading, reload } = useLoad(() => api<{ users: TeamMember[] }>('/tenant/admin/team'), [])
  const access = useLoad(() => api<AccessInfo>('/tenant/admin/access'), [])
  const [creating, setCreating] = useState(false)
  const [temp, setTemp] = useState<{ name: string; password: string } | null>(null)
  const [pinFor, setPinFor] = useState<TeamMember | null>(null)
  const [removeFor, setRemoveFor] = useState<TeamMember | null>(null)
  const [edit, setEdit] = useState<TeamMember | null>(null)
  const roles = access.data?.roles ?? DEFAULT_ROLE_PERMS

  return (
    <>
      <PageHeader title="Equipe e acessos" subtitle="Quem trabalha na casa e o que cada um pode abrir no painel. Cargos: dono, gerente, balcão, cozinha e garçom." />
      <div className="grid items-start gap-6 lg:grid-cols-[236px_minmax(0,1fr)]">
        <SectionIndex items={SECTIONS} />
        <div className="min-w-0 space-y-6">
          <SectionCard def={SECTIONS[0]!} subtitle="Cada pessoa entra com o próprio PIN e vê só o que o cargo dela libera."
            actions={<Button variant="primary" onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> Adicionar pessoa</Button>}>
            {loading && !data ? <Spinner /> : error ? <ErrorBox message={error} onRetry={() => void reload()} /> : data!.users.length === 0 ? <Empty>Nenhuma conta ainda.</Empty> : (
              <div className="overflow-hidden rounded-2xl border border-line">
                <div aria-hidden className={cx('hidden gap-3 xl:grid border-b border-line bg-soft/60 px-4 py-2.5 text-xs font-semibold text-muted', PEOPLE_GRID)}>
                  <span>Colaborador</span><span>Cargo</span><span>Acessos</span><span>PIN</span><span>Situação</span><span className="text-right">Ações</span>
                </div>
                <ul className="divide-y divide-line" data-testid="people">
                  {data!.users.map((u) => {
                    const r = roleOf(u)
                    return (
                      <li key={u.id} className={cx('flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-soft/40 xl:grid', PEOPLE_GRID, !u.active && 'opacity-60')}>
                        <span className="flex min-w-0 basis-full items-center gap-3 xl:basis-auto">
                          <Initial name={u.name} className="size-11" />
                          <span className="min-w-0 leading-tight"><span className="block truncate text-[15px] font-semibold">{u.name}</span><span className="block truncate text-sm text-muted">{u.email}</span></span>
                        </span>
                        <span><Badge tone={r === 'OWNER' ? 'brand' : 'neutral'}>{ROLE_LABEL[r]}</Badge></span>
                        <span className="min-w-0 basis-full text-sm text-muted xl:basis-auto"><span className="xl:hidden">Acessos: </span>{accessSummary(u, roles)}</span>
                        <span>{u.pinLocked ? <StateChip state="alert">PIN bloqueado</StateChip> : u.hasPin ? <StateChip state="open">PIN ativo</StateChip> : <StateChip state="free">Sem PIN</StateChip>}</span>
                        <span className="flex flex-wrap gap-1.5">{!u.active ? <Badge tone="warn">Fora da equipe</Badge> : u.mustChangePassword ? <Badge tone="warn">Ainda não entrou</Badge> : <Badge tone="ok">Ativo</Badge>}</span>
                        <span className="xl:text-right"><Button small onClick={() => setEdit(u)} aria-label={`${r === 'OWNER' && !boss ? 'Ver' : 'Editar'} ${u.name}`}>{r === 'OWNER' ? 'Ver' : 'Editar'}</Button></span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </SectionCard>

          <Devices def={SECTIONS[1]!} />

          {access.data ? <RolesMatrix key={JSON.stringify(access.data.roles)} info={access.data} boss={boss} onSaved={() => { void access.reload(); void reload() }} /> : access.error ? <ErrorBox message={access.error} onRetry={() => void access.reload()} /> : <Spinner />}
        </div>
      </div>

      {creating && <NewMember boss={boss} onClose={() => setCreating(false)} onCreated={(name, password) => { setCreating(false); setTemp({ name, password }); void reload() }} />}
      {edit && <PersonDrawer key={edit.id} person={edit} roles={roles} boss={boss} isMe={edit.id === meId} onClose={() => setEdit(null)}
        onSaved={(msg) => { setEdit(null); if (msg) toast(msg); void reload() }}
        onPin={() => { setPinFor(edit); setEdit(null) }} onRemovePin={() => { setRemoveFor(edit); setEdit(null) }}
        onTemp={(pw) => { setTemp({ name: edit.name, password: pw }); setEdit(null); void reload() }} />}
      {temp && <TempPassword name={temp.name} password={temp.password} onClose={() => setTemp(null)} />}
      {pinFor && <PinDialog person={pinFor} onClose={() => setPinFor(null)} onDone={() => { const p = pinFor; setPinFor(null); toast(`PIN de ${p.name} salvo.`); void reload() }} />}
      {removeFor && <RemovePin person={removeFor} onClose={() => setRemoveFor(null)} onDone={() => { const p = removeFor; setRemoveFor(null); toast(`PIN de ${p.name} removido.`); void reload() }} />}
    </>
  )
}
