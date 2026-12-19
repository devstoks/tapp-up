/**
 * Cadeado dos Ajustes e da Equipe: mesmo quem tem acesso confirma quem é com o PIN (ou a própria senha, se não tem PIN).
 * Protege o tablet que ficou aberto no balcão. Abre por 5 minutos e fecha sozinho depois de 5 minutos parado.
 * (A trava de verdade de quem PODE mexer é no servidor; este cadeado é a confirmação "sou eu mesmo".)
 */
import { Delete, Lock, LockKeyhole } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errMsg } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Button, ErrorBox, Field, Input, PageHeader, Spinner, cx } from '../../panel/ui'
import { ROLE_LABEL } from './areaAccess'
import { Initial } from './kit'

type Person = { id: string; name: string; who: keyof typeof ROLE_LABEL; hasPin: boolean; locked: boolean }
const IDLE_MS = 5 * 60_000
const KEY = (area: string) => `tappup.lock.${area}`

function readOpen(area: string): boolean {
  try {
    const at = Number(sessionStorage.getItem(KEY(area)) ?? 0)
    return at > 0 && Date.now() - at < IDLE_MS
  } catch {
    return false
  }
}
const touch = (area: string) => { try { sessionStorage.setItem(KEY(area), String(Date.now())) } catch { /* modo privado: fica só na memória */ } }
const forget = (area: string) => { try { sessionStorage.removeItem(KEY(area)) } catch { /* ignora */ } }

export function AccessLock({ area, children }: { area: 'ajustes' | 'equipe'; children: ReactNode }) {
  const [open, setOpen] = useState(() => readOpen(area))

  // Aberto: cada toque renova os 5 minutos; parado por 5 minutos, fecha.
  useEffect(() => {
    if (!open) return
    touch(area)
    const mark = () => touch(area)
    const evs = ['pointerdown', 'keydown', 'wheel'] as const
    for (const e of evs) window.addEventListener(e, mark, { passive: true, capture: true })
    const t = window.setInterval(() => { if (!readOpen(area)) { forget(area); setOpen(false) } }, 15_000)
    return () => { for (const e of evs) window.removeEventListener(e, mark, { capture: true }); window.clearInterval(t) }
  }, [open, area])

  if (open) return <>{children}</>
  return <LockScreen area={area} onOpen={() => { touch(area); setOpen(true) }} />
}

function LockScreen({ area, onOpen }: { area: 'ajustes' | 'equipe'; onOpen: () => void }) {
  const list = useLoad(() => api<{ me: string; people: Person[] }>(`/tenant/admin/access/unlockers?area=${area}`), [area])
  const [who, setWho] = useState<string | null>(null)
  const [pin, setPin] = useState('')
  const [password, setPassword] = useState('')
  const [usePassword, setUsePassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const title = area === 'ajustes' ? 'Ajustes protegidos' : 'Equipe protegida'

  const people = list.data?.people ?? []
  const me = list.data?.me
  const withPin = people.filter((p) => p.hasPin)
  const meHasPin = people.some((p) => p.id === me && p.hasPin)
  // Começa já em quem está usando (se tem PIN); sem PIN, oferece a senha.
  useEffect(() => {
    if (!list.data || who) return
    if (meHasPin) setWho(me ?? null)
    else if (withPin.length === 0) setUsePassword(true)
  }, [list.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const submitPin = useCallback(async (value: string) => {
    if (!who) return
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/admin/access/unlock', { method: 'POST', body: { area, userId: who, pin: value } })
      onOpen()
    } catch (e) {
      setError(errMsg(e))
      setPin('')
      setBusy(false)
    }
  }, [who, area, onOpen])

  const press = (d: string) => {
    if (busy) return
    setError(null)
    const next = (pin + d).slice(0, 4)
    setPin(next)
    if (next.length === 4) void submitPin(next)
  }
  const pinRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (usePassword || !who) return
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/admin/access/unlock', { method: 'POST', body: { area, password } })
      onOpen()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  const person = people.find((p) => p.id === who)
  return (
    <>
      <PageHeader title={area === 'ajustes' ? 'Ajustes' : 'Equipe e acessos'} />
      <section data-testid="access-lock" className="mx-auto mt-2 max-w-3xl overflow-hidden rounded-3xl border border-line bg-card shadow-[0_2px_10px_rgba(40,25,10,0.06)]">
        <div className="grid md:grid-cols-[1fr_320px]">
          <div className="p-5 md:p-7">
            <span className="grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent-ink" aria-hidden><LockKeyhole className="size-6" /></span>
            <h2 className="mt-3 font-display text-2xl font-semibold">{title}</h2>
            <p className="mt-1 text-[15px] text-muted">Só quem tem acesso entra aqui. Toque em quem você é e digite o seu PIN.</p>
            {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox message={list.error} onRetry={() => void list.reload()} /> : (
              <ul className="mt-5 grid gap-2 sm:grid-cols-2" aria-label="Quem pode abrir">
                {withPin.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => { setWho(p.id); setUsePassword(false); setPin(''); setError(null) }} disabled={p.locked}
                      className={cx('flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition', who === p.id && !usePassword ? 'border-accent-ink bg-accent-soft/60 ring-1 ring-accent-ink' : 'border-line hover:bg-soft', p.locked && 'opacity-50')}>
                      <Initial name={p.name} />
                      <span className="min-w-0"><span className="block truncate font-semibold">{p.name}</span><span className="block text-sm text-muted">{p.locked ? 'PIN bloqueado' : ROLE_LABEL[p.who]}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!meHasPin && list.data && (
              <button type="button" onClick={() => { setUsePassword(true); setWho(null); setError(null) }} className="mt-4 text-sm font-semibold text-accent-ink underline-offset-2 hover:underline">
                Entrar com a minha senha
              </button>
            )}
            <p className="mt-5 text-xs text-muted">Fecha sozinho depois de 5 minutos parado. Esqueceu o PIN? O dono troca em Equipe e acessos.</p>
          </div>

          <div className="border-t border-line bg-soft/60 p-5 md:border-l md:border-t-0 md:p-6">
            {usePassword ? (
              <form onSubmit={submitPassword} className="space-y-3">
                <p className="flex items-center gap-2 font-semibold"><Lock className="size-4" aria-hidden /> Sua senha do painel</p>
                <Field label="Senha">{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />}</Field>
                {error && <ErrorBox message={error} />}
                <Button type="submit" variant="primary" className="w-full" loading={busy}>Abrir</Button>
              </form>
            ) : person ? (
              <div ref={pinRef}>
                <p className="text-center font-semibold">PIN de {person.name.split(' ')[0]}</p>
                <div className="my-4 flex justify-center gap-3" aria-label={`${pin.length} de 4 números digitados`}>
                  {[0, 1, 2, 3].map((i) => <span key={i} className={cx('size-4 rounded-full border-2', i < pin.length ? 'border-accent-ink bg-accent-ink' : 'border-line bg-card')} />)}
                </div>
                {error && <p role="alert" className="mb-3 text-center text-sm text-bad">{error}</p>}
                <div className="grid grid-cols-3 gap-2">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                    <button key={d} type="button" onClick={() => press(d)} disabled={busy} className="h-14 rounded-2xl border border-line bg-card text-xl font-semibold transition hover:bg-soft active:scale-95">{d}</button>
                  ))}
                  <span />
                  <button type="button" onClick={() => press('0')} disabled={busy} className="h-14 rounded-2xl border border-line bg-card text-xl font-semibold transition hover:bg-soft active:scale-95">0</button>
                  <button type="button" onClick={() => setPin((p) => p.slice(0, -1))} aria-label="Apagar" className="grid h-14 place-items-center rounded-2xl text-muted hover:bg-card"><Delete className="size-5" aria-hidden /></button>
                </div>
              </div>
            ) : (
              <p className="grid h-full place-items-center text-center text-sm text-muted">{withPin.length ? 'Escolha quem você é ao lado.' : 'Ninguém com acesso tem PIN ainda. Entre com a sua senha.'}</p>
            )}
          </div>
        </div>
      </section>
    </>
  )
}
