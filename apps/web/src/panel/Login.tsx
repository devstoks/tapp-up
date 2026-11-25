import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../lib/api'
import { Button, Card, ErrorBox, Field, Input } from './ui'
import { useAuth } from './auth'

export default function Login({ brand }: { brand: string }) {
  const { refresh } = useAuth()
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/platform/auth/login', { method: 'POST', body: { identifier, password } })
      await refresh()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-brand font-display text-2xl font-semibold text-white">{brand.slice(0, 1)}</div>
        <h1 className="font-display text-3xl font-semibold">{brand}</h1>
        <p className="mt-1 text-sm text-muted">Painel da UPVO</p>
      </div>
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Usuário ou e-mail">
            {(id) => <Input id={id} value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus required placeholder="@seu-usuario" />}
          </Field>
          <Field label="Senha">
            {(id) => <Input id={id} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />}
          </Field>
          {error && <ErrorBox message={error} />}
          <Button type="submit" variant="primary" loading={busy} className="w-full">Entrar</Button>
        </form>
      </Card>
      <p className="mt-6 text-center text-xs text-muted">Acesso restrito à equipe da UPVO.</p>
    </main>
  )
}
