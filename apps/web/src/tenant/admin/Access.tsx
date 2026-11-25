/** Telas de entrada do restaurante: login e ativação do acesso do dono (link enviado pela UPVO). */
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, errMsg } from '../../lib/api'
import { Button, Card, ErrorBox, Field, Input } from '../../panel/ui'
import type { TenantInfo } from '../types'
import { useCompanyAuth } from './auth'

const Brand = ({ tenant, subtitle }: { tenant: TenantInfo; subtitle: string }) => (
  <div className="mb-8 text-center">
    <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-brand font-display text-2xl font-semibold text-white" aria-hidden>{tenant.name.slice(0, 1).toUpperCase()}</div>
    <h1 className="font-display text-3xl font-semibold">{tenant.name}</h1>
    <p className="mt-1 text-sm text-muted">{subtitle}</p>
  </div>
)

export function Login({ tenant }: { tenant: TenantInfo }) {
  const { refresh } = useCompanyAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/auth/login', { method: 'POST', body: { email, password } })
      await refresh()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
      <Brand tenant={tenant} subtitle="Painel do restaurante" />
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <Field label="E-mail">{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus required />}</Field>
          <Field label="Senha">{(id) => <Input id={id} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />}</Field>
          {error && <ErrorBox message={error} />}
          <Button type="submit" variant="primary" loading={busy} className="w-full">Entrar</Button>
        </form>
      </Card>
      <p className="mt-6 text-center text-xs text-muted">Esqueceu a senha? Peça um novo link de acesso à UPVO.</p>
    </main>
  )
}

/** O código vem depois do "#" do endereço: o navegador não o envia ao servidor, então ele não fica em registro de acesso. */
export function Activate({ tenant }: { tenant: TenantInfo }) {
  const { refresh } = useCompanyAuth()
  const nav = useNavigate()
  const code = decodeURIComponent(window.location.hash.replace(/^#/, ''))
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (password !== again) return setError('As duas senhas não são iguais.')
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/auth/activate', { method: 'POST', body: { code, name, email, password } })
      await refresh()
      nav('/admin/cardapio', { replace: true }) // some com o código do endereço
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  if (!code) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
        <Brand tenant={tenant} subtitle="Ativar o acesso" />
        <ErrorBox message="Este link está incompleto. Abra o link inteiro que a UPVO enviou ou peça um novo." />
      </main>
    )
  }
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
      <Brand tenant={tenant} subtitle="Crie o seu acesso de dono" />
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Seu nome">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" autoFocus required minLength={2} />}</Field>
          <Field label="E-mail" hint="É com ele que você vai entrar.">{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoCapitalize="none" required />}</Field>
          <Field label="Senha" hint="Pelo menos 10 caracteres, com letras e números.">{(id) => <Input id={id} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required minLength={10} />}</Field>
          <Field label="Repita a senha">{(id) => <Input id={id} type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />}</Field>
          {error && <ErrorBox message={error} />}
          <Button type="submit" variant="primary" loading={busy} className="w-full">Criar acesso e entrar</Button>
        </form>
      </Card>
    </main>
  )
}
