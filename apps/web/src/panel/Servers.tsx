import { Copy, KeyRound, Plus, Server as ServerIcon } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../lib/api'
import { dateTime, timeAgo } from '../lib/format'
import { useLoad } from '../lib/hooks'
import type { ServerRow } from '../lib/types'
import { useAuth } from './auth'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Spinner, Textarea, useToast } from './ui'

/** A chave do servidor aparece UMA vez. Já mostra as 3 linhas prontas para o arquivo .env do servidor novo. */
function TokenShown({ name, token, onClose }: { name: string; token: string; onClose: () => void }) {
  const toast = useToast()
  const env = `NODE_ROLE=node\nCONTROL_URL=${location.origin}\nNODE_TOKEN=${token}`
  return (
    <Modal title="Chave do servidor" onClose={onClose} wide>
      <p className="text-sm text-muted">Esta é a chave do servidor <b>{name}</b>. Ela aparece só agora: guarde no arquivo <code>.env</code> dele e em nenhum outro lugar.</p>
      <pre className="my-4 overflow-x-auto whitespace-pre-wrap break-all rounded-xl border border-line bg-soft p-3 font-mono text-xs leading-relaxed">{env}</pre>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={() => void navigator.clipboard.writeText(env).then(() => toast('Copiado.'))}><Copy className="size-4" aria-hidden /> Copiar as 3 linhas</Button>
        <Button variant="primary" onClick={onClose}>Já guardei</Button>
      </div>
    </Modal>
  )
}

const HOST_RE = /[^A-Za-z0-9._:-]/g

function ServerForm({ server, onClose, onSaved, onToken }: { server?: ServerRow; onClose: () => void; onSaved: () => void; onToken: (name: string, token: string) => void }) {
  const toast = useToast()
  const [name, setName] = useState(server?.name ?? '')
  const [slug, setSlug] = useState(server?.slug ?? '')
  const [host, setHost] = useState(server?.publicHost ?? '')
  const [notes, setNotes] = useState(server?.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (server) {
        await api(`/platform/servers/${server.id}`, { method: 'PATCH', body: { name, publicHost: host, notes } })
        toast('Servidor atualizado.')
        onSaved()
      } else {
        const r = await api<{ token: string }>('/platform/servers', { method: 'POST', body: { name, slug, publicHost: host, notes } })
        onSaved()
        onToken(name, r.token)
      }
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  return (
    <Modal title={server ? `Editar ${server.name}` : 'Novo servidor'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nome">{(id) => <Input id={id} value={name} required autoFocus onChange={(e) => setName(e.target.value)} placeholder="Servidor Rio" />}</Field>
        {!server && (
          <Field label="Apelido curto" hint="Letras minúsculas, números e hífen. Não muda depois. Ex.: rio">
            {(id) => <Input id={id} value={slug} required onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} autoCapitalize="none" placeholder="rio" />}
          </Field>
        )}
        <Field label="Endereço do servidor (IP)" hint="O IP da VPS. Serve de lembrete para apontar o DNS das empresas que moram nele.">
          {(id) => <Input id={id} value={host} onChange={(e) => setHost(e.target.value.replace(HOST_RE, ''))} placeholder="203.0.113.10" inputMode="url" />}
        </Field>
        <Field label="Anotações">{(id) => <Textarea id={id} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />}</Field>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" loading={busy}>{server ? 'Salvar' : 'Cadastrar e gerar chave'}</Button></div>
      </form>
    </Modal>
  )
}

function StatusBadge({ s }: { s: ServerRow }) {
  if (!s.active) return <Badge tone="bad">Desativado</Badge>
  if (s.isPrimary) return <Badge tone="ok">No ar</Badge>
  if (s.online) return <Badge tone="ok">Online</Badge>
  return <Badge tone="warn">{s.lastSeenAt ? 'Sem sinal' : 'Nunca conectou'}</Badge>
}

export default function Servers() {
  const { can } = useAuth()
  const toast = useToast()
  const manage = can('servers.manage')
  const { data, error, loading, reload } = useLoad(() => api<{ servers: ServerRow[] }>('/platform/servers'))
  const [editing, setEditing] = useState<ServerRow | 'new' | null>(null)
  const [token, setToken] = useState<{ name: string; token: string } | null>(null)
  const [confirm, setConfirm] = useState<{ s: ServerRow; what: 'rotate' | 'deactivate' } | null>(null)
  const [busy, setBusy] = useState(false)

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    try {
      await fn()
      setConfirm(null)
      await reload()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
    }
  }

  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox message={error ?? 'Sem dados'} onRetry={() => void reload()} />
  const single = data.servers.length === 1
  return (
    <>
      <PageHeader
        title="Servidores"
        subtitle="Onde cada empresa mora. Você gerencia todos por aqui, mesmo os que ficam em outra VPS."
        actions={manage && <Button variant="primary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> Novo servidor</Button>}
      />
      {single && <Empty>Por enquanto tudo roda no servidor principal. Quando precisar de uma segunda VPS, cadastre-a aqui e depois mude as empresas de lugar.</Empty>}
      <ul className={single ? 'mt-4 space-y-3' : 'space-y-3'}>
        {data.servers.map((s) => (
          <li key={s.id}>
            <Card className="!p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    <ServerIcon className="size-4 text-muted" aria-hidden /> {s.name}
                    {s.isPrimary && <Badge tone="brand">Principal</Badge>}
                    <StatusBadge s={s} />
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {s.companiesCount} empresa(s){s.publicHost ? ` · ${s.publicHost}` : ''}
                    {!s.isPrimary && s.lastSeenAt ? ` · último sinal ${timeAgo(s.lastSeenAt)}${s.lastSeenVersion ? ` (versão ${s.lastSeenVersion})` : ''}` : ''}
                  </p>
                  {!s.isPrimary && s.tokenCreatedAt && <p className="text-xs text-muted">Chave gerada em {dateTime(s.tokenCreatedAt)}</p>}
                  {s.notes && <p className="mt-2 text-sm text-muted">{s.notes}</p>}
                </div>
                {manage && (
                  <div className="flex flex-wrap gap-2">
                    <Button small onClick={() => setEditing(s)}>Editar</Button>
                    {!s.isPrimary && <Button small onClick={() => setConfirm({ s, what: 'rotate' })}><KeyRound className="size-4" aria-hidden /> Trocar chave</Button>}
                    {!s.isPrimary && (s.active
                      ? <Button small variant="danger" onClick={() => setConfirm({ s, what: 'deactivate' })}>Desativar</Button>
                      : <Button small variant="primary" loading={busy} onClick={() => void run(async () => { await api(`/platform/servers/${s.id}`, { method: 'PATCH', body: { active: true } }); toast('Servidor reativado.') })}>Reativar</Button>)}
                  </div>
                )}
              </div>
            </Card>
          </li>
        ))}
      </ul>

      {editing && <ServerForm server={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload() }} onToken={(name, t) => setToken({ name, token: t })} />}
      {token && <TokenShown name={token.name} token={token.token} onClose={() => setToken(null)} />}

      {confirm?.what === 'rotate' && (
        <Modal title="Trocar a chave?" onClose={() => setConfirm(null)}>
          <p className="text-sm text-muted">A chave antiga de <b>{confirm.s.name}</b> deixa de valer <b>na hora</b>. O servidor para de atender as empresas dele até você colocar a chave nova no <code>.env</code> e reiniciar. Use também se achar que a chave vazou.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Cancelar</Button>
            <Button variant="danger" loading={busy} onClick={() => void run(async () => { const r = await api<{ token: string }>(`/platform/servers/${confirm.s.id}/token`, { method: 'POST' }); setToken({ name: confirm.s.name, token: r.token }) })}>Trocar chave</Button>
          </div>
        </Modal>
      )}
      {confirm?.what === 'deactivate' && (
        <Modal title="Desativar servidor?" onClose={() => setConfirm(null)}>
          <p className="text-sm text-muted">
            {confirm.s.companiesCount > 0
              ? <>As <b>{confirm.s.companiesCount} empresa(s)</b> de <b>{confirm.s.name}</b> deixam de ser atendidas em até 15 segundos. Mude-as de servidor antes, se quiser que continuem no ar.</>
              : <>Nenhuma empresa mora em <b>{confirm.s.name}</b>. A chave dele deixa de valer.</>}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Cancelar</Button>
            <Button variant="danger" loading={busy} onClick={() => void run(async () => { await api(`/platform/servers/${confirm.s.id}`, { method: 'PATCH', body: { active: false } }); toast('Servidor desativado.') })}>Desativar</Button>
          </div>
        </Modal>
      )}
    </>
  )
}
