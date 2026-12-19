import { Eye, EyeOff, LogOut, ShieldCheck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../../lib/api'
import { Badge, Button, PageHeader, cx, useToast } from '../../panel/ui'
import { useCompanyAuth } from './auth'
import { Initial } from './kit'

/** Campo de senha com "mostrar/ocultar". Só desenho: a senha segue o mesmo caminho de sempre. */
function PasswordField({ id, label, hint, value, onChange, autoComplete, error, minLength }: { id: string; label: string; hint?: string; value: string; onChange: (v: string) => void; autoComplete: string; error?: string | null; minLength?: number }) {
  const [shown, setShown] = useState(false)
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[14px] font-medium">{label}</label>
      <div className="relative">
        <input id={id} type={shown ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} required minLength={minLength}
          aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-erro` : hint ? `${id}-dica` : undefined}
          className={cx('ui-field min-h-11 w-full rounded-xl border px-3.5 py-2.5 pr-12 text-ink focus:outline-none focus:ring-2 focus:ring-brand/25', error ? 'border-bad' : 'border-edge focus:border-brand')} />
        <button type="button" onClick={() => setShown((s) => !s)} aria-label={shown ? `Ocultar: ${label}` : `Mostrar: ${label}`} aria-pressed={shown}
          className="absolute right-1 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-lg text-muted transition hover:text-ink">
          {shown ? <EyeOff className="size-[18px]" aria-hidden /> : <Eye className="size-[18px]" aria-hidden />}
        </button>
      </div>
      {error ? <p id={`${id}-erro`} className="mt-1.5 text-[13px] text-bad" role="alert">{error}</p> : hint ? <p id={`${id}-dica`} className="mt-1.5 text-[13px] text-muted">{hint}</p> : null}
    </div>
  )
}

/**
 * Troca de senha no desenho novo. Mesmo endpoint e mesmas regras do formulário de primeiro acesso (panel/ChangePassword, que continua
 * valendo para o /panel e para a tela "Crie a sua senha"): pelo menos 10 caracteres, com letras e números.
 */
function PasswordCard({ refresh }: { refresh: () => Promise<void> }) {
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)

  const rules = next.length >= 10 && /[A-Za-z]/.test(next) && /\d/.test(next)
  const nextError = touched && next && !rules ? 'Use pelo menos 10 caracteres, com letras e números.' : null
  const againError = touched && again && again !== next ? 'As duas senhas novas não são iguais.' : null

  async function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (!rules || next !== again) return
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/auth/password', { method: 'POST', body: { currentPassword: current, newPassword: next } })
      toast('Senha alterada.')
      setCurrent(''); setNext(''); setAgain(''); setTouched(false)
      await refresh()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <PasswordField id="senha-atual" label="Senha atual" value={current} onChange={setCurrent} autoComplete="current-password" />
      <PasswordField id="senha-nova" label="Senha nova" hint="Pelo menos 10 caracteres, com letras e números." value={next} onChange={setNext} autoComplete="new-password" minLength={10} error={nextError} />
      <PasswordField id="senha-repita" label="Repita a senha nova" value={again} onChange={setAgain} autoComplete="new-password" error={againError} />
      {error && <p className="rounded-xl bg-bad-soft px-3 py-2.5 text-[14px] text-bad" role="alert">{error}</p>}
      <Button type="submit" variant="primary" loading={busy} className="w-full sm:w-auto">Salvar senha nova</Button>
    </form>
  )
}

export default function Account() {
  const { user, logout, refresh, viaPin } = useCompanyAuth()
  if (!user) return null
  const owner = user.role === 'OWNER'
  return (
    <>
      <PageHeader title="Minha conta" />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section aria-label="Seus dados" className="ui-card rounded-3xl p-6">
          <div className="flex items-center gap-4">
            <Initial name={user.name} className="size-16 text-2xl" />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-[20px] font-semibold">{user.name}</p>
              <p className="mt-1 truncate text-[14px] text-muted">{user.email}</p>
              <div className="mt-2"><Badge tone="brand">{owner ? 'Dono' : 'Equipe'}</Badge></div>
            </div>
          </div>
          <p className="mt-5 flex items-start gap-2.5 rounded-2xl bg-soft px-4 py-3 text-[14.5px] leading-relaxed text-muted">
            <ShieldCheck className="mt-0.5 size-[18px] shrink-0" aria-hidden />
            {owner ? 'Você mexe no cardápio, nas mesas e na equipe.' : 'Você mexe no cardápio e nas mesas.'}
          </p>
          <Button variant="secondary" className="mt-5 text-bad" onClick={() => void logout()}><LogOut className="size-[17px]" aria-hidden />Sair deste aparelho</Button>
        </section>

        <section aria-label="Trocar senha" className="ui-card rounded-3xl p-6">
          <h2 className="mb-4 text-[18px] font-semibold">Trocar senha</h2>
          {viaPin ? (
            <>
              <p className="text-[15px] leading-relaxed text-muted">Você entrou com o PIN do balcão. Para trocar a senha, entre com e-mail e senha.</p>
              <Button variant="primary" className="mt-4" onClick={() => void logout({ toPassword: true })}>Entrar com e-mail e senha</Button>
            </>
          ) : <PasswordCard refresh={refresh} />}
        </section>
      </div>
    </>
  )
}
