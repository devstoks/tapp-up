import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../lib/api'
import { Button, Field, Input, useToast } from './ui'
import { useAuth } from './auth'

/** Formulário de troca de senha. Usado no primeiro acesso (tela cheia) e em "Minha conta". */
export default function ChangePassword({ onDone }: { onDone?: () => void }) {
  const { refresh } = useAuth()
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (next !== again) return setError('As duas senhas novas não são iguais.')
    setBusy(true)
    setError(null)
    try {
      await api('/platform/auth/password', { method: 'POST', body: { currentPassword: current, newPassword: next } })
      toast('Senha alterada.')
      setCurrent(''); setNext(''); setAgain('')
      await refresh()
      onDone?.()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Senha atual">{(id) => <Input id={id} type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />}</Field>
      <Field label="Senha nova" hint="Pelo menos 10 caracteres, com letras e números.">
        {(id) => <Input id={id} type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={10} />}
      </Field>
      <Field label="Repita a senha nova">{(id) => <Input id={id} type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />}</Field>
      {error && <p className="text-sm text-bad" role="alert">{error}</p>}
      <Button type="submit" variant="primary" loading={busy}>Salvar senha nova</Button>
    </form>
  )
}
