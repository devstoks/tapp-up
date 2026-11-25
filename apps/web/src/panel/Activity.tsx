import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../lib/api'
import { useAuth } from './auth'
import ActivityList from './ActivityList'
import { Button, Card, Input, PageHeader, Textarea, cx, useToast } from './ui'

const KINDS = [{ v: '', l: 'Tudo' }, { v: 'ACTION', l: 'Ações' }, { v: 'NOTE', l: 'Atualizações' }] as const

export default function Activity() {
  const { can, user } = useAuth()
  const toast = useToast()
  const [kind, setKind] = useState<'' | 'ACTION' | 'NOTE'>('')
  const [actor, setActor] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)

  async function post(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/platform/audit/notes', { method: 'POST', body: { message } })
      setMessage('')
      setTick((t) => t + 1)
      toast('Atualização registrada.')
    } catch (err) {
      toast(errMsg(err), 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title="Atividade" subtitle="Tudo que foi mexido na plataforma, quem fez e quando. Ninguém consegue apagar ou editar este histórico." />
      {can('audit.write') && (
        <Card className="mb-5">
          <form onSubmit={post} className="space-y-3">
            <label htmlFor="note" className="block text-sm font-medium">Registrar uma atualização</label>
            <Textarea id="note" value={message} onChange={(e) => setMessage(e.target.value)} placeholder={`Ex.: subi um update corrigindo um bug visual na lista de empresas`} maxLength={300} className="!min-h-20" />
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-muted">Aparece como <b>@{user?.handle}</b>: sua mensagem.</p>
              <Button type="submit" variant="primary" loading={busy} disabled={message.trim().length < 3}>Registrar</Button>
            </div>
          </form>
        </Card>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {KINDS.map((k) => (
          <button key={k.v} onClick={() => setKind(k.v)} className={cx('rounded-full border px-3.5 py-1.5 text-sm font-medium', kind === k.v ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line bg-card text-muted hover:bg-soft')}>{k.l}</button>
        ))}
        <Input value={actor} onChange={(e) => setActor(e.target.value.replace(/[^a-z0-9_@]/gi, ''))} placeholder="@pessoa" aria-label="Filtrar por pessoa" className="!w-32" />
      </div>
      <ActivityList kind={kind} actor={actor} refreshKey={tick} />
    </>
  )
}
