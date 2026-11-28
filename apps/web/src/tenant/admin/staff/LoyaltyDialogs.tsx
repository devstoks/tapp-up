import { Minus, Plus, Smartphone, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { api, errMsg } from '../../../lib/api'
import { brl, dateTime, parseBrl } from '../../../lib/format'
import { useLoad } from '../../../lib/hooks'
import { Badge, Button, ErrorBox, Field, Input, Modal, Spinner, Switch, cx, useToast } from '../../../panel/ui'
import { useLiveLoad } from './live'
import type { LoyaltyCustomerDetail, LoyaltyLedgerRow, LoyaltyList, LoyaltyProgram } from './types'

const centsToInput = (c: number) => (c / 100).toFixed(2).replace('.', ',')
export const stampWord = (n: number) => (Math.abs(n) === 1 ? 'carimbo' : 'carimbos')

/** "A cada 10 comandas pagas, ganha Café grátis (R$ 10,00 de desconto)": a regra em uma frase, igual para a equipe e para o dono. */
export const ruleLine = (p: LoyaltyProgram) => `${p.stampsNeeded} carimbos = ${p.rewardLabel} (${brl(p.rewardCents)} de desconto)`

/** Barra fina de progresso: o saldo do cliente até o próximo prêmio. */
export function StampBar({ stamps, needed }: { stamps: number; needed: number }) {
  const pct = Math.min(100, Math.round((stamps / needed) * 100))
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-soft" role="img" aria-label={`${stamps} de ${needed} carimbos`}>
      <div className={cx('h-full rounded-full transition-all', stamps >= needed ? 'bg-ok' : 'bg-brand')} style={{ width: `${pct}%` }} />
    </div>
  )
}

// ───────── Programa (dono) ─────────
export function ProgramModal({ program, onClose, onSaved }: { program: LoyaltyProgram | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [active, setActive] = useState(program?.active ?? true)
  const [needed, setNeeded] = useState(String(program?.stampsNeeded ?? 10))
  const [label, setLabel] = useState(program?.rewardLabel ?? 'Café grátis')
  const [reward, setReward] = useState(centsToInput(program?.rewardCents ?? 1000))
  const [min, setMin] = useState(centsToInput(program?.minPurchaseCents ?? 0))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const stampsNeeded = Number(needed)
    const rewardCents = parseBrl(reward)
    const minPurchaseCents = parseBrl(min || '0')
    if (!Number.isInteger(stampsNeeded) || stampsNeeded < 2 || stampsNeeded > 50) return setError('Quantos carimbos formam um prêmio? Escolha de 2 a 50.')
    if (!label.trim()) return setError('Escreva o que o cliente ganha (ex.: Café grátis).')
    if (rewardCents == null || rewardCents < 1) return setError('Informe o valor do desconto (ex.: 10,00).')
    if (minPurchaseCents == null) return setError('Valor mínimo inválido. Use 0,00 para não ter mínimo.')
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/admin/loyalty/program', { method: 'PUT', body: { active, stampsNeeded, rewardLabel: label.trim(), rewardCents, minPurchaseCents } })
      toast(program ? 'Programa atualizado.' : 'Programa criado.')
      onSaved()
      onClose()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  return (
    <Modal title={program ? 'Programa de carimbos' : 'Criar o programa de carimbos'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-xl bg-soft px-3 py-2.5">
          <div><p className="text-sm font-medium">Programa {active ? 'ligado' : 'pausado'}</p><p className="text-xs text-muted">{active ? 'Comandas pagas rendem carimbos.' : 'Ninguém ganha nem cria cartão enquanto estiver pausado.'}</p></div>
          <Switch checked={active} onChange={setActive} label="Programa ligado" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Carimbos por prêmio" hint="De 2 a 50.">{(id) => <Input id={id} value={needed} onChange={(e) => setNeeded(e.target.value.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" required />}</Field>
          <Field label="Desconto do prêmio (R$)">{(id) => <Input id={id} value={reward} onChange={(e) => setReward(e.target.value)} inputMode="decimal" required />}</Field>
        </div>
        <Field label="O que o cliente ganha" hint="Aparece no cartão dele. Ex.: Café grátis, Sobremesa por conta da casa.">{(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} required />}</Field>
        <Field label="Consumo mínimo para ganhar carimbo (R$)" hint="Sem taxa de serviço. Use 0,00 para toda comanda paga valer carimbo.">{(id) => <Input id={id} value={min} onChange={(e) => setMin(e.target.value)} inputMode="decimal" />}</Field>
        <ul className="space-y-1 rounded-xl border border-line px-3 py-2.5 text-xs text-muted">
          <li>Cada cliente ganha no máximo <b className="text-ink">1 carimbo por dia</b>, mesmo com várias comandas.</li>
          <li>O desconto nunca passa do que falta pagar, e a comanda que usa o prêmio <b className="text-ink">não ganha carimbo</b>.</li>
          <li>Mudar o programa vale para os próximos resgates; os carimbos que o cliente já tem continuam.</li>
        </ul>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Voltar</Button><Button type="submit" variant="primary" loading={busy}>{program ? 'Salvar' : 'Criar programa'}</Button></div>
      </form>
    </Modal>
  )
}

// ───────── Ajuste de carimbos (dono) ─────────
const QUICK_NOTES = ['Presente da casa', 'Carimbo esquecido', 'Lançado em dobro', 'Erro de contagem']

function AdjustModal({ customerId, name, stamps, onClose, onDone }: { customerId: string; name: string; stamps: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [dir, setDir] = useState<1 | -1>(1)
  const [n, setN] = useState(1)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const qty = dir * n
  const after = stamps + qty

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!note.trim()) return setError('Escreva o motivo (ou toque num dos atalhos).')
    if (after < 0) return setError(`${name} tem ${stamps} ${stampWord(stamps)}: não dá para tirar ${n}.`)
    setBusy(true)
    setError(null)
    try {
      await api(`/tenant/admin/loyalty/customers/${customerId}/adjust`, { method: 'POST', body: { qty, note: note.trim() } })
      toast(`${qty > 0 ? 'Carimbos somados' : 'Carimbos retirados'}.`)
      onDone()
      onClose()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="Ajustar carimbos" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted">{name} tem <b className="text-ink">{stamps} {stampWord(stamps)}</b>. O ajuste fica no histórico com o seu nome e o motivo.</p>
        <div role="radiogroup" aria-label="Somar ou tirar" className="grid grid-cols-2 gap-2">
          {([[1, 'Somar'], [-1, 'Tirar']] as const).map(([d, label]) => (
            <button key={d} type="button" role="radio" aria-checked={dir === d} onClick={() => setDir(d)} className={cx('min-h-11 rounded-xl border px-3 py-2 text-sm font-medium', dir === d ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted hover:bg-soft')}>{label}</button>
          ))}
        </div>
        <div className="flex items-center justify-center gap-4">
          <Button type="button" aria-label="Menos um" onClick={() => setN((v) => Math.max(1, v - 1))}><Minus className="size-4" aria-hidden /></Button>
          <span className="w-12 text-center font-display text-3xl font-semibold tabular-nums" aria-live="polite">{n}</span>
          <Button type="button" aria-label="Mais um" onClick={() => setN((v) => Math.min(1000, v + 1))}><Plus className="size-4" aria-hidden /></Button>
        </div>
        <p className="text-center text-sm text-muted">Fica com <b className={cx(after < 0 ? 'text-bad' : 'text-ink')}>{after} {stampWord(after)}</b>.</p>
        <div className="flex flex-wrap gap-2">
          {QUICK_NOTES.map((q) => <button key={q} type="button" onClick={() => setNote(q)} className={cx('rounded-full border px-3 py-1.5 text-sm', note === q ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted hover:bg-soft')}>{q}</button>)}
        </div>
        <Field label="Motivo">{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />}</Field>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Voltar</Button><Button type="submit" variant="primary" loading={busy}>Confirmar</Button></div>
      </form>
    </Modal>
  )
}

// ───────── Ficha do cliente ─────────
const LEDGER_LABEL: Record<LoyaltyLedgerRow['kind'], string> = { STAMP: 'Carimbo', REDEEM: 'Prêmio trocado', REVERSAL: 'Prêmio desfeito', ADJUST: 'Ajuste do dono' }

function LedgerLine({ l }: { l: LoyaltyLedgerRow }) {
  const detail = l.kind === 'STAMP' ? (l.tableNumber ? `mesa ${l.tableNumber}` : null) : l.kind === 'REDEEM' ? (l.tableNumber ? `mesa ${l.tableNumber}` : null) : l.kind === 'REVERSAL' ? 'carimbos devolvidos' : null
  return (
    <li className="flex items-start justify-between gap-3 px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-sm font-medium">{LEDGER_LABEL[l.kind]}{detail && <span className="font-normal text-muted"> · {detail}</span>}</p>
        <p className="text-xs text-muted">{dateTime(l.createdAt)}{l.by && l.kind !== 'STAMP' ? ` · ${l.by}` : ''}</p>
        {l.note && <p className="mt-0.5 text-xs text-muted">{l.note}</p>}
      </div>
      <span className={cx('shrink-0 font-display text-base font-semibold tabular-nums', l.qty > 0 ? 'text-ok' : 'text-bad')}>{l.qty > 0 ? '+' : '−'}{Math.abs(l.qty)}</span>
    </li>
  )
}

export function CustomerModal({ id, isOwner, onClose, onChanged }: { id: string; isOwner: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast()
  const { data, error, loading, reload } = useLiveLoad(() => api<LoyaltyCustomerDetail>(`/tenant/admin/loyalty/customers/${id}`), [id], (e) => e.type.startsWith('loyalty.') || e.type === 'tab.paid')
  const [sub, setSub] = useState<'adjust' | 'delete' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const refresh = async () => { await reload(); onChanged() }
  if (!data) {
    return (
      <Modal title="Cliente" onClose={onClose}>
        {loading ? <Spinner /> : <ErrorBox message={error ?? 'Cliente não encontrado.'} onRetry={() => void reload()} />}
      </Modal>
    )
  }
  const { customer: c, ledger, program } = data
  const needed = program?.stampsNeeded ?? 0
  const ready = !!program && c.stamps >= needed

  if (sub === 'adjust') return <AdjustModal customerId={c.id} name={c.name} stamps={c.stamps} onClose={() => setSub(null)} onDone={() => void refresh()} />
  if (sub === 'delete') {
    return (
      <Modal title="Apagar os dados deste cliente?" onClose={() => setSub(null)}>
        <p className="text-sm text-muted">O nome e o WhatsApp de <b className="text-ink">{c.name}</b> são apagados e não dá para recuperar. Os carimbos continuam no histórico da casa, sem ligação com ninguém. Se a pessoa voltar, cria um cartão novo.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setSub(null)}>Voltar</Button>
          <Button variant="danger" loading={busy === 'delete'} onClick={() => {
            setBusy('delete')
            api(`/tenant/admin/loyalty/customers/${c.id}`, { method: 'DELETE' })
              .then(() => { toast('Dados apagados.'); onChanged(); onClose() })
              .catch((e) => { toast(errMsg(e), 'bad'); setBusy(null); setSub(null); void refresh() })
          }}><Trash2 className="size-4" aria-hidden /> Apagar dados</Button>
        </div>
      </Modal>
    )
  }

  const claimOpen = c.claimOpenUntil && new Date(c.claimOpenUntil).getTime() > Date.now() ? c.claimOpenUntil : null
  async function unlock() {
    setBusy('unlock')
    try { await api(`/tenant/admin/loyalty/customers/${c.id}/unlock`, { method: 'POST' }); toast('Liberado por 30 minutos.'); await refresh() } catch (e) { toast(errMsg(e), 'bad') } finally { setBusy(null) }
  }

  return (
    <Modal title={c.name} onClose={onClose} wide>
      <div className="space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm text-muted">{c.phone ?? 'Sem WhatsApp'} · cliente desde {dateTime(c.createdAt).slice(0, 8)}</p>
          {ready && <Badge tone="ok">Pode trocar: {program!.rewardLabel}</Badge>}
        </div>

        <section aria-label="Saldo" className="rounded-2xl bg-soft p-4">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <p className="font-display text-3xl font-semibold tabular-nums">{c.stamps}<span className="ml-1.5 text-base font-normal text-muted">{stampWord(c.stamps)}{program ? ` de ${needed}` : ''}</span></p>
            {program && !ready && <p className="text-sm text-muted">faltam {needed - c.stamps}</p>}
          </div>
          {program ? <StampBar stamps={c.stamps} needed={needed} /> : <p className="text-sm text-muted">O programa ainda não foi criado.</p>}
          {program && <p className="mt-2 text-xs text-muted">{ruleLine(program)}{program.active ? '' : ' · programa pausado'}</p>}
          <p className="mt-2 text-xs text-muted">O prêmio é aplicado na comanda, na hora de cobrar: abra a comanda e toque em “Aplicar prêmio”.</p>
        </section>

        <div className="flex flex-wrap gap-2">
          {isOwner && <Button onClick={() => setSub('adjust')}><Plus className="size-4" aria-hidden /> Ajustar carimbos</Button>}
          <Button onClick={() => void unlock()} loading={busy === 'unlock'} disabled={!!claimOpen} title="O cliente trocou de celular e não vê mais o cartão">
            <Smartphone className="size-4" aria-hidden /> {claimOpen ? `Liberado até ${new Date(claimOpen).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}` : 'Liberar celular novo'}
          </Button>
          {isOwner && <button onClick={() => setSub('delete')} className="ml-auto rounded-lg px-3 py-2 text-sm text-bad hover:bg-bad-soft"><Trash2 className="mr-1 inline size-3.5" aria-hidden />Apagar dados</button>}
        </div>
        <p className="-mt-2 text-xs text-muted">{c.hasDevice ? 'O cartão está num celular.' : 'Nenhum celular tem o cartão agora.'} “Liberar celular novo” vale por 30 minutos: nesse tempo, quem criar o cartão com este WhatsApp recebe acesso. Confira que é a própria pessoa.</p>

        <section aria-label="Histórico">
          <h3 className="mb-2 font-display text-lg font-semibold">Histórico</h3>
          {ledger.length === 0 ? <p className="rounded-xl border border-dashed border-line px-3 py-5 text-center text-sm text-muted">Nenhum carimbo ainda. O primeiro vem quando a comanda ligada a este cartão for paga.</p> : (
            <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-xl border border-line">{ledger.map((l) => <LedgerLine key={l.id} l={l} />)}</ul>
          )}
          {ledger.length >= 100 && <p className="mt-1 text-xs text-muted">Mostrando os 100 lançamentos mais recentes.</p>}
        </section>

        <p className="border-t border-line pt-3 text-xs text-muted">Aceitou guardar o nome e o WhatsApp em {dateTime(c.consentAt)} (termo {c.consentVersion}).</p>
      </div>
    </Modal>
  )
}

// ───────── Ligar a fidelidade a uma pessoa da mesa (atendente) ─────────
const maskPhone = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 11)
  if (d.length <= 2) return d
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}
/** "Celular 2" e "Pedidos do atendente" não são nomes de verdade: não vale sugerir como nome do cartão. */
const isRealName = (n: string) => !/^Celular \d+$/.test(n) && n !== 'Pedidos do atendente' && n !== 'Atendente'

/**
 * Liga um cartão a UMA pessoa da mesa (ou à comanda toda, quando `member` não vem). Dois caminhos: escolher um cartão que já existe
 * ou criar o cartão agora, no balcão, quando a pessoa não tem celular à mão. Criar exige a confirmação de que a pessoa concordou.
 */
export function LinkCustomerModal({ tabId, member, onClose, onLinked }: { tabId: string; member?: { key: string; name: string }; onClose: () => void; onLinked: () => void }) {
  const toast = useToast()
  const [mode, setMode] = useState<'find' | 'create'>('find')
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [name, setName] = useState(member && isRealName(member.name) ? member.name : '')
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const t = window.setTimeout(() => setSearch(q.trim()), 300)
    return () => window.clearTimeout(t)
  }, [q])
  const list = useLoad(() => (mode === 'find' ? api<LoyaltyList>(`/tenant/admin/loyalty/customers?limit=20${search ? `&q=${encodeURIComponent(search)}` : ''}`) : Promise.resolve(null)), [search, mode])

  async function send(key: string, body: Record<string, unknown>, done: string) {
    setBusy(key)
    setError(null)
    try {
      await api(`/tenant/admin/tabs/${tabId}/loyalty/link`, { method: 'POST', body: { ...(member ? { memberKey: member.key } : {}), ...body } })
      toast(done)
      onLinked()
    } catch (e) {
      const msg = errMsg(e)
      if (mode === 'create') setError(msg); else toast(msg, 'bad')
      setBusy(null)
    }
  }
  const who = member ? member.name : 'a comanda'
  const rows = list.data?.customers ?? []

  function create(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setError('Informe o nome da pessoa.')
    if (maskPhone(phone).replace(/\D/g, '').length !== 11) return setError('Informe o WhatsApp com DDD, por exemplo (21) 98765-4321.')
    if (!consent) return setError('Confirme que a pessoa concordou em guardar o nome e o WhatsApp.')
    void send('create', { newCustomer: { name: name.trim(), phone, consent: true } }, 'Cartão criado e ligado.')
  }

  return (
    <Modal title={member ? `Fidelidade de ${member.name}` : 'Ligar a um cliente'} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted">Quando a comanda for paga, o carimbo entra no cartão ligado a {who}.</p>
        <div role="radiogroup" aria-label="Como ligar" className="grid grid-cols-2 gap-2">
          {([['find', 'Cartão que já existe'], ['create', 'Criar cartão agora']] as const).map(([m, label]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => { setMode(m); setError(null) }} className={cx('min-h-11 rounded-xl border px-3 py-2 text-sm font-medium', mode === m ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line text-muted hover:bg-soft')}>{label}</button>
          ))}
        </div>

        {mode === 'find' ? (
          <div className="space-y-3">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome ou WhatsApp" aria-label="Procurar cliente" maxLength={40} />
            {list.loading && !list.data ? <Spinner /> : list.error && !list.data ? <ErrorBox message={list.error} onRetry={() => void list.reload()} /> : rows.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-3 py-5 text-center text-sm text-muted">{search ? `Ninguém encontrado para “${search}”. Use “Criar cartão agora”.` : 'Ainda não há clientes com cartão. Use “Criar cartão agora”.'}</p>
            ) : (
              <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-xl border border-line">
                {rows.map((c) => (
                  <li key={c.id}>
                    <button disabled={!!busy} onClick={() => void send(c.id, { customerId: c.id }, 'Cartão ligado.')} className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left hover:bg-soft/60 disabled:opacity-60">
                      <span className="min-w-0"><span className="block truncate text-sm font-medium">{c.name}</span><span className="block truncate text-xs text-muted">{c.phone ?? 'Sem WhatsApp'}</span></span>
                      <span className="shrink-0 text-sm tabular-nums text-muted">{c.stamps} {stampWord(c.stamps)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <form onSubmit={create} className="space-y-3">
            <Field label="Nome no cartão">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" />}</Field>
            <Field label="WhatsApp" hint="Se o número já tem cartão, ligamos o que já existe.">{(id) => <Input id={id} value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} inputMode="tel" placeholder="(21) 98765-4321" autoComplete="off" />}</Field>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-soft px-3 py-3 text-sm">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-brand" />
              <span>A pessoa concordou em guardar o nome e o WhatsApp para o cartão de fidelidade.</span>
            </label>
            {error && <ErrorBox message={error} />}
            <Button type="submit" variant="primary" className="w-full" loading={busy === 'create'}>Criar cartão e ligar</Button>
          </form>
        )}
        <div className="flex justify-end"><Button onClick={onClose}>Voltar</Button></div>
      </div>
    </Modal>
  )
}
