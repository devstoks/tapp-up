/** "Equipe e PINs": as contas do restaurante, o PIN de cada pessoa e os tablets onde o PIN vale. Só o dono, e só entrando com a senha. */
import { ArrowRightLeft, Copy, Grid3x3, KeyRound, LockKeyhole, Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { useLoad } from '../../lib/hooks'
import { Badge, Button, CancelButton, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Switch, useToast } from '../../panel/ui'
import type { TeamMember } from '../types'
import { Devices } from './Devices'
import { useCompanyAuth } from './auth'
import { Initial, StateChip, personRole } from './kit'
import { PositionPicker, accessBody, accessKey, type Access } from './PositionPicker'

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
        <PositionPicker value={access} onChange={setAccess} label="Qual é o cargo" />
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Voltar</Button><Button type="submit" variant="primary" loading={busy}>Criar conta</Button></div>
      </form>
    </Modal>
  )
}

/** Trocar o cargo de alguém. Vale na hora: a pessoa só precisa tocar em qualquer coisa (ou recarregar) para ver o painel do novo cargo. */
function ChangePosition({ person, isMe, onClose, onSave }: { person: TeamMember; isMe: boolean; onClose: () => void; onSave: (a: Access) => Promise<void> }) {
  const [access, setAccess] = useState<Access>({ role: person.role, position: person.position })
  const [busy, setBusy] = useState(false)
  const same = accessKey(access) === accessKey({ role: person.role, position: person.position })
  return (
    <Modal title={`Cargo de ${person.name}`} onClose={onClose} dirty={!same}>
      <form onSubmit={(e) => { e.preventDefault(); setBusy(true); void onSave(access).finally(() => setBusy(false)) }} className="space-y-4">
        <PositionPicker value={access} onChange={setAccess} label="Novo cargo" disabledKeys={isMe ? ['COUNTER', 'WAITER', 'KITCHEN'] : []} />
        {isMe && <p className="text-sm text-muted">Você não pode rebaixar a própria conta. Peça a outro dono.</p>}
        <div className="flex justify-end gap-2"><CancelButton>Voltar</CancelButton><Button type="submit" variant="primary" loading={busy} disabled={same || isMe}>Salvar cargo</Button></div>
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
      <PageHeader title="Equipe e PINs" />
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
  return <TeamPage meId={me?.id} />
}

function TeamPage({ meId }: { meId?: string }) {
  const toast = useToast()
  const { data, error, loading, reload } = useLoad(() => api<{ users: TeamMember[] }>('/tenant/admin/team'), [])
  const [creating, setCreating] = useState(false)
  const [temp, setTemp] = useState<{ name: string; password: string } | null>(null)
  const [pinFor, setPinFor] = useState<TeamMember | null>(null)
  const [removeFor, setRemoveFor] = useState<TeamMember | null>(null)
  const [positionFor, setPositionFor] = useState<TeamMember | null>(null)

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
      <PageHeader title="Equipe e PINs" subtitle="Quem pode entrar no painel e como: e-mail e senha em qualquer aparelho, ou PIN de 4 números nos tablets do balcão." actions={<Button variant="primary" onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> Nova conta</Button>} />

      <Devices />

      <section aria-labelledby="people-h">
        <h2 id="people-h" className="mb-3 text-xl font-bold">Pessoas</h2>
        {loading && !data ? <Spinner /> : error ? <ErrorBox message={error} onRetry={() => void reload()} /> : data!.users.length === 0 ? <Empty>Nenhuma conta ainda.</Empty> : (
          <ul className="space-y-3">
            {data!.users.map((u) => (
              <li key={u.id}>
                <Card className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                  <div className="flex min-w-0 flex-1 basis-64 items-center gap-3.5">
                    <Initial name={u.name} className="size-12 text-lg" />
                    <div className="min-w-0 leading-tight">
                      <p className="flex flex-wrap items-center gap-2 font-semibold">{u.name} <Badge tone={u.role === 'OWNER' ? 'brand' : 'neutral'}>{personRole(u)}</Badge>{!u.active && <Badge tone="warn">Desativada</Badge>}{u.mustChangePassword && <Badge tone="warn">Ainda não entrou</Badge>}</p>
                      <p className="truncate text-sm text-muted">{u.email}</p>
                      <p className="text-xs text-muted">{u.lastLoginAt ? `Último acesso em ${dateTime(u.lastLoginAt)}` : 'Nunca entrou'}</p>
                      <p className="mt-1.5">
                        {u.pinLocked ? <StateChip state="alert">PIN bloqueado por erros</StateChip>
                          : u.hasPin ? <StateChip state="open">PIN definido</StateChip>
                          : <StateChip state="free">Sem PIN</StateChip>}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button onClick={() => setPinFor(u)} disabled={u.mustChangePassword || !u.active} title={u.mustChangePassword ? 'A pessoa precisa entrar uma vez com a senha e criar a própria antes de ter PIN.' : undefined}>
                      <Grid3x3 className="size-4" aria-hidden /> {u.hasPin ? (u.pinLocked ? 'Trocar PIN e liberar' : 'Trocar PIN') : 'Definir PIN'}
                    </Button>
                    {u.hasPin && <Button variant="ghost" onClick={() => setRemoveFor(u)} aria-label={`Remover o PIN de ${u.name}`}>Remover PIN</Button>}
                    <Button onClick={() => setPositionFor(u)} aria-label={`Mudar o cargo de ${u.name}`}><ArrowRightLeft className="size-4" aria-hidden /> Mudar cargo</Button>
                    <Button onClick={() => void patch(u, { resetPassword: true }, '')}><KeyRound className="size-4" aria-hidden /> Nova senha</Button>
                    {u.id !== meId && <Switch checked={u.active} label={u.active ? `Desativar ${u.name}` : `Ativar ${u.name}`} onChange={(v) => void patch(u, { active: v }, v ? 'Conta ativada.' : 'Conta desativada.')} />}
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      {creating && <NewMember onClose={() => setCreating(false)} onCreated={(name, password) => { setCreating(false); setTemp({ name, password }); void reload() }} />}
      {temp && <TempPassword name={temp.name} password={temp.password} onClose={() => setTemp(null)} />}
      {pinFor && <PinDialog person={pinFor} onClose={() => setPinFor(null)} onDone={() => { const p = pinFor; setPinFor(null); toast(`PIN de ${p.name} salvo.`); void reload() }} />}
      {positionFor && <ChangePosition person={positionFor} isMe={positionFor.id === meId} onClose={() => setPositionFor(null)} onSave={async (a) => { const p = positionFor; setPositionFor(null); await patch(p, accessBody(a), `${p.name} agora é ${personRole(a)}.`) }} />}
      {removeFor && <RemovePin person={removeFor} onClose={() => setRemoveFor(null)} onDone={() => { const p = removeFor; setRemoveFor(null); toast(`PIN de ${p.name} removido.`); void reload() }} />}
    </>
  )
}
