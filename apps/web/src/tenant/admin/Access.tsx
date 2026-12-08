/** Telas de entrada do restaurante: login e ativação do acesso do dono (link enviado pela UPVO). */
import { ChevronRight, Grid3x3 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, errMsg } from '../../lib/api'
import { Button, ErrorBox, Spinner } from '../../panel/ui'
import type { PinPeople, TenantInfo } from '../types'
import { AuthShell, FieldGroup, GroupField } from './AuthShell'
import { useCompanyAuth } from './auth'
import { WhoIsUsing } from './PinLogin'

export function Login({ tenant }: { tenant: TenantInfo }) {
  const { refresh, loginHint, clearLoginHint } = useCompanyAuth()
  const [hint] = useState(loginHint) // o que a tela anterior pediu (ir direto para a senha, ou um aviso); guardado antes de limpar
  useEffect(() => { clearLoginHint() }, [clearLoginHint])
  const [pin, setPin] = useState<PinPeople | null>(null) // null = ainda perguntando ao servidor
  const [mode, setMode] = useState<'pin' | 'password'>('password')
  const [notice, setNotice] = useState<string | null>(hint.notice ?? null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [forgot, setForgot] = useState(false)

  // Este aparelho é um tablet pareado? Só então o servidor devolve os nomes da equipe que têm PIN.
  useEffect(() => {
    let off = false
    api<PinPeople>('/tenant/auth/pin/people')
      .then((r) => { if (!off) { setPin(r); setMode(r.paired && r.people.length > 0 && !hint.toPassword ? 'pin' : 'password') } })
      .catch(() => { if (!off) setPin({ paired: false, people: [] }) })
    return () => { off = true }
  }, [hint.toPassword])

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

  if (!pin) return <Spinner />
  if (mode === 'pin') {
    return (
      <WhoIsUsing
        tenant={tenant}
        people={pin.people}
        deviceName={pin.deviceName}
        notice={notice}
        onPassword={() => { setNotice(null); setMode('password') }}
        onUnpaired={(message) => { setPin({ paired: false, people: [] }); setNotice(message); setMode('password') }}
      />
    )
  }

  const canPin = pin.paired && pin.people.length > 0
  return (
    <AuthShell tenant={tenant} title="Entrar no painel" subtitle="Use o e-mail e a senha que você criou no primeiro acesso.">
      {notice && <p role="status" className="mb-5 rounded-2xl bg-warn-soft p-4 text-[15px] leading-relaxed text-warn">{notice}</p>}
      <form onSubmit={submit} className="space-y-4">
        <FieldGroup>
          <GroupField label="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus required />
          <GroupField label="Senha" password type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </FieldGroup>
        {error && <ErrorBox message={error} />}
        <Button type="submit" variant="primary" loading={busy} className="min-h-[54px] w-full text-[17px] font-bold">Entrar</Button>
      </form>

      <div className="my-5 flex items-center gap-4 text-sm text-muted" aria-hidden><span className="h-px flex-1 bg-line" />ou<span className="h-px flex-1 bg-line" /></div>

      {canPin ? (
        <button type="button" onClick={() => { setNotice(null); setMode('pin') }} className="flex min-h-[72px] w-full items-center gap-4 rounded-[22px] bg-card p-3.5 text-left shadow-[var(--adm-shadow)] transition hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink" aria-hidden><Grid3x3 className="size-5" strokeWidth={1.9} /></span>
          <span className="min-w-0 flex-1 leading-tight"><span className="block text-base font-bold">Entrar com PIN da equipe</span><span className="block text-sm text-muted">Para o tablet do balcão e da cozinha</span></span>
          <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
        </button>
      ) : (
        <div className="flex min-h-[72px] items-center gap-4 rounded-[22px] bg-card p-3.5 shadow-[var(--adm-shadow)]">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-soft text-muted" aria-hidden><Grid3x3 className="size-5" strokeWidth={1.9} /></span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block text-base font-bold">PIN da equipe</span>
            <span className="block text-sm text-muted">{pin.paired ? 'Este tablet já está pareado, mas ninguém tem PIN ainda. O dono define em Equipe e PINs.' : 'Para ligar neste tablet, o dono entra com a senha e faz o pareamento em Equipe e PINs.'}</span>
          </span>
        </div>
      )}

      <p className="mt-6 text-center text-sm text-muted">
        Primeiro acesso? Abra o link que a UP-VO enviou.{' '}
        <button type="button" onClick={() => setForgot((v) => !v)} aria-expanded={forgot} className="font-semibold text-accent-ink underline underline-offset-2">Esqueci a senha</button>
      </p>
      {forgot && (
        <p className="mt-3 rounded-2xl bg-card p-4 text-[15px] leading-relaxed text-muted shadow-[var(--adm-shadow)]" role="note">
          A senha não pode ser lida nem enviada por e-mail. Para criar outra, peça um <b className="text-ink">novo link de acesso</b> à UP-VO pelo WhatsApp (21) 98494-7929: você abre o link e escolhe uma senha nova.
        </p>
      )}
    </AuthShell>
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
      <AuthShell tenant={tenant} title="Ativar o acesso">
        <ErrorBox message="Este link está incompleto. Abra o link inteiro que a UPVO enviou ou peça um novo." />
      </AuthShell>
    )
  }
  return (
    <AuthShell tenant={tenant} title="Crie o seu acesso" subtitle="Você é o dono da casa. Escolha o e-mail e a senha com que vai entrar.">
      <form onSubmit={submit} className="space-y-4">
        <FieldGroup>
          <GroupField label="Seu nome" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" autoFocus required minLength={2} />
          <GroupField label="E-mail" hint="É com ele que você vai entrar." type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoCapitalize="none" required />
          <GroupField label="Senha" hint="Pelo menos 10 caracteres, com letras e números." password type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required minLength={10} />
          <GroupField label="Repita a senha" password type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
        </FieldGroup>
        {error && <ErrorBox message={error} />}
        <Button type="submit" variant="primary" loading={busy} className="min-h-[54px] w-full text-[17px] font-bold">Criar acesso e entrar</Button>
      </form>
    </AuthShell>
  )
}
