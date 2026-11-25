import { Copy, KeyRound, Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../lib/api'
import { dateTime } from '../lib/format'
import { useLoad } from '../lib/hooks'
import type { Role, TeamUser } from '../lib/types'
import { useAuth } from './auth'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Switch, useToast } from './ui'

/** Mostra a senha temporária UMA vez, com botão de copiar. */
function TempPassword({ handle, password, onClose }: { handle: string; password: string; onClose: () => void }) {
  const toast = useToast()
  return (
    <Modal title="Senha temporária" onClose={onClose}>
      <p className="text-sm text-muted">Passe esta senha para <b>@{handle}</b>. Ela aparece só agora e precisa ser trocada no primeiro acesso.</p>
      <div className="my-4 flex items-center gap-2 rounded-xl border border-line bg-soft p-3">
        <code className="min-w-0 flex-1 break-all font-mono text-base">{password}</code>
        <Button small onClick={() => void navigator.clipboard.writeText(password).then(() => toast('Copiada.'))}><Copy className="size-4" aria-hidden /> Copiar</Button>
      </div>
      <div className="flex justify-end"><Button variant="primary" onClick={onClose}>Já anotei</Button></div>
    </Modal>
  )
}

function PermissionBoxes({ value, onChange, disabled }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const { meta } = useAuth()
  return (
    <div className="space-y-2">
      {meta?.permissions.map((p) => (
        <label key={p.key} className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-brand)]" disabled={disabled} checked={value.includes(p.key)} onChange={(e) => onChange(e.target.checked ? [...value, p.key] : value.filter((k) => k !== p.key))} />
          <span>{p.label}</span>
        </label>
      ))}
    </div>
  )
}

function UserForm({ user, onClose, onSaved, onTemp }: { user?: TeamUser; onClose: () => void; onSaved: () => void; onTemp: (handle: string, pw: string) => void }) {
  const { meta, user: me } = useAuth()
  const toast = useToast()
  const [handle, setHandle] = useState(user?.handle ?? '')
  const [name, setName] = useState(user?.name ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [role, setRole] = useState<Role>(user?.role ?? 'DEVELOPER')
  const [perms, setPerms] = useState<string[]>(user?.permissions ?? meta!.roles.DEVELOPER.permissions)
  const [active, setActive] = useState(user?.active ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isSelf = user?.id === me?.id

  function pickRole(r: Role) {
    setRole(r)
    setPerms(meta!.roles[r].permissions) // trocar o papel carrega a lista-modelo; dá para ajustar depois
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (user) {
        await api(`/platform/team/${user.id}`, { method: 'PATCH', body: { name, email, ...(isSelf ? {} : { role, permissions: perms, active }) } })
        toast('Conta atualizada.')
        onSaved()
      } else {
        const r = await api<{ user: { handle: string }; temporaryPassword: string }>('/platform/team', { method: 'POST', body: { handle, name, email, role, permissions: perms } })
        onSaved()
        onTemp(r.user.handle, r.temporaryPassword)
      }
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  return (
    <Modal title={user ? `Editar @${user.handle}` : 'Nova conta'} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          {!user && <Field label="Usuário" hint="É o @ que aparece no log. Ex.: matt">{(id) => <Input id={id} value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))} required autoCapitalize="none" />}</Field>}
          <Field label="Nome">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required />}</Field>
          <Field label="E-mail">{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />}</Field>
        </div>
        {isSelf ? (
          <p className="rounded-xl bg-soft p-3 text-sm text-muted">Você não pode mudar o seu próprio acesso. Peça a outro dono.</p>
        ) : (
          <>
            <Field label="Papel" hint={meta!.roles[role].description}>
              {(id) => <Select id={id} value={role} onChange={(e) => pickRole(e.target.value as Role)}>{(Object.keys(meta!.roles) as Role[]).map((r) => <option key={r} value={r}>{meta!.roles[r].label}</option>)}</Select>}
            </Field>
            <div>
              <p className="mb-2 text-sm font-medium">O que esta pessoa pode fazer</p>
              <PermissionBoxes value={role === 'OWNER' ? meta!.permissions.map((p) => p.key) : perms} onChange={setPerms} disabled={role === 'OWNER'} />
            </div>
            {user && (
              <div className="flex items-center justify-between rounded-xl border border-line p-3">
                <div><p className="text-sm font-medium">Conta ativa</p><p className="text-xs text-muted">Desativar derruba o acesso na hora.</p></div>
                <Switch checked={active} onChange={setActive} label="Conta ativa" />
              </div>
            )}
          </>
        )}
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" loading={busy}>{user ? 'Salvar' : 'Criar conta'}</Button></div>
      </form>
    </Modal>
  )
}

export default function Team() {
  const { meta, user: me } = useAuth()
  const toast = useToast()
  const { data, error, loading, reload } = useLoad(() => api<{ users: TeamUser[] }>('/platform/team'))
  const [editing, setEditing] = useState<TeamUser | 'new' | null>(null)
  const [temp, setTemp] = useState<{ handle: string; password: string } | null>(null)

  async function reset(u: TeamUser) {
    try {
      const r = await api<{ temporaryPassword: string }>(`/platform/team/${u.id}/reset-password`, { method: 'POST' })
      setTemp({ handle: u.handle, password: r.temporaryPassword })
      void reload()
    } catch (e) {
      toast(errMsg(e), 'bad')
    }
  }

  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox message={error ?? 'Sem dados'} onRetry={() => void reload()} />
  return (
    <>
      <PageHeader title="Equipe da UPVO" subtitle="Quem acessa este painel e o que cada pessoa pode fazer." actions={<Button variant="primary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> Nova conta</Button>} />
      <ul className="space-y-3">
        {data.users.map((u) => (
          <li key={u.id}>
            <Card className="flex flex-wrap items-center justify-between gap-3 !p-4">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {u.name} <span className="font-normal text-muted">@{u.handle}</span>
                  <Badge tone="brand">{meta?.roles[u.role].label}</Badge>
                  {!u.active && <Badge tone="bad">Desativada</Badge>}
                  {u.mustChangePassword && <Badge tone="warn">Ainda não trocou a senha</Badge>}
                </p>
                <p className="mt-0.5 text-xs text-muted">{u.email} · {u.lastLoginAt ? `último acesso ${dateTime(u.lastLoginAt)}` : 'nunca entrou'}</p>
              </div>
              <div className="flex gap-2">
                {u.id !== me?.id && <Button small onClick={() => void reset(u)}><KeyRound className="size-4" aria-hidden /> Nova senha</Button>}
                <Button small onClick={() => setEditing(u)}>Editar</Button>
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {editing && <UserForm user={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload() }} onTemp={(handle, password) => setTemp({ handle, password })} />}
      {temp && <TempPassword handle={temp.handle} password={temp.password} onClose={() => setTemp(null)} />}
    </>
  )
}
