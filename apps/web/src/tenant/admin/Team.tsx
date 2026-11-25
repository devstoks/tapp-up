import { Copy, KeyRound, Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { useLoad } from '../../lib/hooks'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Switch, useToast } from '../../panel/ui'
import type { CompanyRole, TeamMember } from '../types'
import { useCompanyAuth } from './auth'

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

function NewMember({ onClose, onCreated }: { onClose: () => void; onCreated: (name: string, pw: string) => void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<CompanyRole>('STAFF')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ tempPassword: string }>('/tenant/admin/team', { method: 'POST', body: { name, email, role } })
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
        <Field label="O que a pessoa pode fazer" hint={role === 'OWNER' ? 'Dono mexe em tudo, inclusive na equipe.' : 'Equipe mexe no cardápio e nas mesas.'}>
          {(id) => <Select id={id} value={role} onChange={(e) => setRole(e.target.value as CompanyRole)}><option value="STAFF">Equipe</option><option value="OWNER">Dono</option></Select>}
        </Field>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Voltar</Button><Button type="submit" variant="primary" loading={busy}>Criar conta</Button></div>
      </form>
    </Modal>
  )
}

export default function Team() {
  const { user: me } = useCompanyAuth()
  const toast = useToast()
  const { data, error, loading, reload } = useLoad(() => api<{ users: TeamMember[] }>('/tenant/admin/team'), [])
  const [creating, setCreating] = useState(false)
  const [temp, setTemp] = useState<{ name: string; password: string } | null>(null)

  async function patch(u: TeamMember, body: Record<string, unknown>, ok: string) {
    try {
      const r = await api<{ tempPassword: string | null }>(`/tenant/admin/team/${u.id}`, { method: 'PATCH', body })
      if (r.tempPassword) setTemp({ name: u.name, password: r.tempPassword })
      else toast(ok)
      await reload()
    } catch (e) {
      toast(errMsg(e), 'bad')
    }
  }

  return (
    <>
      <PageHeader title="Equipe" subtitle="Quem pode entrar no painel do restaurante." actions={<Button variant="primary" onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> Nova conta</Button>} />
      {loading && !data ? <Spinner /> : error ? <ErrorBox message={error} onRetry={() => void reload()} /> : data!.users.length === 0 ? <Empty>Nenhuma conta ainda.</Empty> : (
        <ul className="space-y-3">
          {data!.users.map((u) => (
            <li key={u.id}>
              <Card className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">{u.name} <Badge tone={u.role === 'OWNER' ? 'brand' : 'neutral'}>{u.role === 'OWNER' ? 'Dono' : 'Equipe'}</Badge>{!u.active && <Badge tone="warn">Desativada</Badge>}{u.mustChangePassword && <Badge tone="warn">Ainda não entrou</Badge>}</p>
                  <p className="text-sm text-muted">{u.email}</p>
                  <p className="text-xs text-muted">{u.lastLoginAt ? `Último acesso em ${dateTime(u.lastLoginAt)}` : 'Nunca entrou'}</p>
                </div>
                <div className="flex items-center gap-3">
                  <Button small onClick={() => void patch(u, { resetPassword: true }, '')}><KeyRound className="size-4" aria-hidden /> Nova senha</Button>
                  {u.id !== me?.id && <Switch checked={u.active} label={u.active ? `Desativar ${u.name}` : `Ativar ${u.name}`} onChange={(v) => void patch(u, { active: v }, v ? 'Conta ativada.' : 'Conta desativada.')} />}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {creating && <NewMember onClose={() => setCreating(false)} onCreated={(name, password) => { setCreating(false); setTemp({ name, password }); void reload() }} />}
      {temp && <TempPassword name={temp.name} password={temp.password} onClose={() => setTemp(null)} />}
    </>
  )
}
