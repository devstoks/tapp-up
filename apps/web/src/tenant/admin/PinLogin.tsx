/**
 * "Quem está usando?": a entrada do tablet do balcão e da cozinha. Só aparece em aparelho pareado pelo dono.
 * Primeiro a pessoa toca no próprio nome, depois digita o PIN de 4 números num teclado grande (o dedo acerta no tablet).
 * O servidor decide tudo (PIN certo, bloqueio por erros); aqui só mostramos o que ele respondeu.
 */
import { ArrowLeft, Delete } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../../lib/api'
import { cx } from '../../panel/ui'
import type { PinPerson, TenantInfo } from '../types'
import { AuthShell } from './AuthShell'
import { useCompanyAuth } from './auth'
import { Initial, ROLE_LABEL, StateChip } from './kit'

const LEN = 4

export function WhoIsUsing({ tenant, people: first, deviceName, notice, onPassword, onUnpaired }: {
  tenant: TenantInfo
  people: PinPerson[]
  deviceName?: string
  notice?: string | null
  onPassword: () => void
  /** O servidor disse que este aparelho não vale mais (revogado): volta para e-mail e senha com a explicação. */
  onUnpaired: (message: string) => void
}) {
  const { refresh } = useCompanyAuth()
  const [people, setPeople] = useState(first)
  const [chosen, setChosen] = useState<PinPerson | null>(null)
  const [pin, setPinState] = useState('')
  // O código vive também numa ref: a 4ª tecla dispara o envio UMA vez (um efeito dentro do setState rodaria duas vezes em desenvolvimento, e cada tentativa conta para o bloqueio).
  const code = useRef('')
  const setPin = useCallback((v: string) => { code.current = v; setPinState(v) }, [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(notice ?? null)

  const back = useCallback(() => { setChosen(null); setPin(''); setError(null) }, [setPin])

  const submit = useCallback(async (who: PinPerson, digits: string) => {
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/auth/pin/login', { method: 'POST', body: { userId: who.id, pin: digits } })
      await refresh() // abre o painel
    } catch (e) {
      const err = e instanceof ApiError ? e : null
      setPin('')
      setBusy(false)
      if (err?.code === 'DEVICE_NOT_PAIRED') return onUnpaired(err.message)
      if (err?.code === 'PIN_LOCKED') {
        // O servidor bloqueou esta pessoa (5 erros): ela some do teclado e volta para a lista, marcada como bloqueada.
        setPeople((list) => list.map((p) => (p.id === who.id ? { ...p, locked: true } : p)))
        setChosen(null)
      }
      setError(err ? err.message : 'Algo deu errado. Tente de novo.')
    }
  }, [refresh, onUnpaired, setPin])

  const press = useCallback((d: string) => {
    if (busy || !chosen) return
    if (code.current.length >= LEN) return
    setError(null)
    const next = code.current + d
    setPin(next)
    if (next.length === LEN) void submit(chosen, next)
  }, [busy, chosen, submit, setPin])
  const erase = useCallback(() => { if (!busy) { setError(null); setPin(code.current.slice(0, -1)) } }, [busy, setPin])

  // Teclado de verdade (computador): números, apagar e Esc para voltar.
  useEffect(() => {
    if (!chosen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key) }
      else if (e.key === 'Backspace') { e.preventDefault(); erase() }
      else if (e.key === 'Escape') back()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [chosen, press, erase, back])

  if (!chosen) {
    return (
      <AuthShell tenant={tenant} title="Quem está usando?" subtitle={deviceName ? `Toque no seu nome e digite o PIN. Este aparelho: ${deviceName}.` : 'Toque no seu nome e digite o PIN.'}>
        {error && <p role="status" className="mb-4 rounded-2xl bg-warn-soft p-4 text-[15px] leading-relaxed text-warn">{error}</p>}
        <ul className="space-y-3">
          {people.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={p.locked}
                onClick={() => { setChosen(p); setPin(''); setError(null) }}
                className="flex min-h-[72px] w-full items-center gap-4 rounded-[22px] bg-card p-3.5 text-left shadow-[var(--adm-shadow)] transition hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-not-allowed"
              >
                <Initial name={p.name} className={cx('size-12 text-lg', p.locked && 'opacity-50')} />
                <span className={cx('min-w-0 flex-1 leading-tight', p.locked && 'opacity-60')}>
                  <span className="block truncate text-[17px] font-bold">{p.name}</span>
                  <span className="block text-sm text-muted">{ROLE_LABEL[p.role]}</span>
                </span>
                {p.locked && <StateChip state="alert">Bloqueado por erros</StateChip>}
              </button>
            </li>
          ))}
        </ul>
        {people.some((p) => p.locked) && <p className="mt-3 text-sm text-muted">Quem está bloqueado volta a poder entrar em 15 minutos, ou assim que o dono trocar o PIN.</p>}
        <p className="mt-6 text-center">
          <button type="button" onClick={onPassword} className="min-h-11 px-2 text-[15px] font-semibold text-accent-ink underline underline-offset-2">Entrar com e-mail e senha</button>
        </p>
      </AuthShell>
    )
  }

  const first1 = chosen.name.trim().split(/\s+/)[0] ?? chosen.name
  return (
    <AuthShell tenant={tenant} title={`Olá, ${first1}`} subtitle="Digite o seu PIN de 4 números.">
      <button type="button" onClick={back} className="mb-5 inline-flex min-h-11 items-center gap-2 rounded-xl pr-3 text-[15px] font-semibold text-muted hover:text-ink">
        <ArrowLeft className="size-[18px]" aria-hidden /> Trocar de pessoa
      </button>

      <div className="flex flex-col items-center">
        <div role="img" aria-label={`${pin.length} de ${LEN} números digitados`} className="flex h-8 items-center gap-4">
          {Array.from({ length: LEN }, (_, i) => (
            <span key={i} aria-hidden className={cx('size-4 rounded-full border-2 transition-colors', i < pin.length ? 'border-ink bg-ink' : 'border-dot-free')} />
          ))}
        </div>
        <p role="alert" className={cx('mt-3 min-h-[44px] max-w-[340px] text-center text-[15px] leading-snug', error ? 'font-semibold text-bad' : 'text-muted')}>
          {error ?? (busy ? 'Conferindo…' : '')}
        </p>

        <div className="grid w-full max-w-[340px] grid-cols-3 gap-3" role="group" aria-label="Teclado numérico">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <Key key={d} onClick={() => press(d)} disabled={busy}>{d}</Key>)}
          <span aria-hidden />
          <Key onClick={() => press('0')} disabled={busy}>0</Key>
          <Key onClick={erase} disabled={busy || pin.length === 0} label="Apagar o último número" quiet><Delete className="size-7" strokeWidth={1.9} aria-hidden /></Key>
        </div>
      </div>

      <p className="mt-6 text-center">
        <button type="button" onClick={onPassword} className="min-h-11 px-2 text-[15px] font-semibold text-accent-ink underline underline-offset-2">Entrar com e-mail e senha</button>
      </p>
    </AuthShell>
  )
}

function Key({ children, onClick, disabled, label, quiet }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; label?: string; quiet?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cx(
        'grid min-h-[72px] place-items-center rounded-[22px] text-[28px] font-semibold tabular-nums transition active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-45',
        quiet ? 'bg-transparent text-muted hover:bg-white/60' : 'bg-card shadow-[var(--adm-shadow)] hover:bg-white',
      )}
    >
      {children}
    </button>
  )
}
