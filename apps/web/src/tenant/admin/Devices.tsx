/**
 * Aparelhos com PIN: os tablets do balcão e da cozinha em que a equipe entra tocando no nome e digitando o PIN.
 * O dono "pareia" o tablet (entrando nele com a senha); só um aparelho pareado mostra os nomes da equipe. Revogar corta na hora.
 */
import { Tablet } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { useLoad } from '../../lib/hooks'
import { Badge, Button, CancelButton, ErrorBox, Field, Input, Modal, Spinner, useToast } from '../../panel/ui'
import type { PinDevice } from '../types'

type DeviceList = { devices: PinDevice[]; max: number }

function PairDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('Balcão')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/admin/devices', { method: 'POST', body: { name } })
      onDone()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Modal title="Usar este aparelho com PIN" onClose={onClose} dirty={false}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-[15px] leading-relaxed text-muted">Este tablet vai mostrar <b className="text-ink">Quem está usando?</b> no lugar de pedir e-mail e senha. Só faça isso em um aparelho que fica na casa (balcão, cozinha).</p>
        <Field label="Nome do aparelho" hint="Só para você reconhecer na lista. Ex.: Balcão, Cozinha.">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} autoFocus />}</Field>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><CancelButton>Voltar</CancelButton><Button type="submit" variant="primary" loading={busy}>Parear este aparelho</Button></div>
      </form>
    </Modal>
  )
}

function RevokeDialog({ device, onClose, onDone }: { device: PinDevice; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function go() {
    setBusy(true)
    setError(null)
    try {
      await api(`/tenant/admin/devices/${device.id}`, { method: 'DELETE' })
      onDone()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Modal title={`Revogar “${device.name}”?`} onClose={onClose} dirty={false}>
      <p className="text-[15px] leading-relaxed text-muted">O tablet deixa de aceitar PIN e <b className="text-ink">quem está logado por ele sai agora</b>. Para voltar a usar, é preciso parear de novo.{device.current && ' Este é o aparelho que você está usando: ele volta para e-mail e senha.'}</p>
      {error && <div className="mt-3"><ErrorBox message={error} /></div>}
      <div className="mt-5 flex justify-end gap-2"><CancelButton>Voltar</CancelButton><Button type="button" variant="danger" loading={busy} onClick={() => void go()}>Revogar aparelho</Button></div>
    </Modal>
  )
}

export function Devices() {
  const toast = useToast()
  const { data, error, loading, reload } = useLoad(() => api<DeviceList>('/tenant/admin/devices'), [])
  const [pairing, setPairing] = useState(false)
  const [revoking, setRevoking] = useState<PinDevice | null>(null)
  const paired = data?.devices.some((d) => d.current) ?? false

  return (
    <section aria-labelledby="devices-h" className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="devices-h" className="text-xl font-bold">Aparelhos com PIN</h2>
          <p className="text-[15px] text-muted">Tablets do balcão e da cozinha onde a equipe entra tocando no nome e digitando o PIN.</p>
        </div>
        {data && !paired && <Button variant="primary" onClick={() => setPairing(true)}><Tablet className="size-4" aria-hidden /> Usar este aparelho com PIN</Button>}
      </div>

      {loading && !data ? <Spinner /> : error ? <ErrorBox message={error} onRetry={() => void reload()} /> : (
        <>
          {data!.devices.length === 0 ? (
            <p className="rounded-2xl bg-card p-4 text-[15px] leading-relaxed text-muted shadow-[var(--adm-shadow)]">Nenhum aparelho pareado ainda. Abra o painel <b className="text-ink">no tablet do balcão</b>, entre com a sua senha e toque em “Usar este aparelho com PIN”.</p>
          ) : (
            <ul className="space-y-3">
              {data!.devices.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-card p-3.5 shadow-[var(--adm-shadow)]">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink" aria-hidden><Tablet className="size-5" strokeWidth={1.9} /></span>
                  <div className="min-w-0 flex-1 leading-tight">
                    <p className="flex flex-wrap items-center gap-2 text-base font-bold">{d.name} {d.current && <Badge tone="ok">Este aparelho</Badge>}</p>
                    <p className="text-sm text-muted">{d.lastUsedAt ? `Último PIN em ${dateTime(d.lastUsedAt)}` : 'Ainda ninguém entrou por ele'} · pareado em {dateTime(d.createdAt)}</p>
                  </div>
                  <Button onClick={() => setRevoking(d)} aria-label={`Revogar o aparelho ${d.name}`}>Revogar</Button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-sm text-muted">Até {data!.max} aparelhos. Perdeu um tablet? Revogue aqui: ele para de aceitar PIN na hora.</p>
        </>
      )}

      {pairing && <PairDialog onClose={() => setPairing(false)} onDone={() => { setPairing(false); toast('Aparelho pareado. Ao tocar em “Trocar”, este tablet mostra Quem está usando?'); void reload() }} />}
      {revoking && <RevokeDialog device={revoking} onClose={() => setRevoking(null)} onDone={() => { setRevoking(null); toast('Aparelho revogado.'); void reload() }} />}
    </section>
  )
}
