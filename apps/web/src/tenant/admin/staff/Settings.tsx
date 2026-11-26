import { Check, Copy, Plug, Unplug } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../../../lib/api'
import { dateTime } from '../../../lib/format'
import { useLoad } from '../../../lib/hooks'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Spinner, Switch, cx, useToast } from '../../../panel/ui'
import type { MpAccount, MpTerminal, Settings } from './types'

/** 1000 → "10"; 1050 → "10,5". */
const bpsToPercent = (bps: number) => String(bps / 100).replace('.', ',')
/** "10" / "10,5" / "10.5" → 1000 / 1050. null = não é um número. */
function percentToBps(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(n) ? Math.round(n * 100) : null
}

function HouseSettings({ initial, wifiAvailable, onSaved }: { initial: Settings; wifiAvailable: boolean; onSaved: () => void }) {
  const toast = useToast()
  const [fee, setFee] = useState(bpsToPercent(initial.serviceFeeBps))
  const [staffOpens, setStaffOpens] = useState(initial.staffOpensTables)
  const [wifiName, setWifiName] = useState(initial.wifiName ?? '')
  const [wifiPass, setWifiPass] = useState(initial.wifiPassword ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const bps = percentToBps(fee)
    if (bps == null || bps < 0 || bps > 3000) return setError('A taxa de serviço vai de 0% a 30%. Ex.: 10 ou 12,5.')
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/admin/settings', {
        method: 'PUT',
        body: { serviceFeeBps: bps, staffOpensTables: staffOpens, ...(wifiAvailable ? { wifiName: wifiName.trim() || null, wifiPassword: wifiPass.trim() || null } : {}) },
      })
      toast('Ajustes salvos.')
      onSaved()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-5">
        <h2 className="font-display text-xl font-semibold">A casa</h2>
        <Field label="Taxa de serviço (%)" hint="Entra na conta de cada mesa. Mudar aqui vale para as comandas novas: contas já abertas não mudam no meio do atendimento. Use 0 para não cobrar.">
          {(id) => <Input id={id} value={fee} onChange={(e) => setFee(e.target.value)} inputMode="decimal" className="max-w-32" />}
        </Field>
        <div className="flex items-center justify-between gap-3 rounded-xl bg-soft px-3 py-2.5">
          <div>
            <p className="text-sm font-medium">Só o atendente abre a mesa</p>
            <p className="text-xs text-muted">Ligado: quem lê o QR vê “Chame um atendente” e só pede depois que a comanda for aberta. Desligado: o próprio cliente abre a mesa ao pedir.</p>
          </div>
          <Switch checked={staffOpens} onChange={setStaffOpens} label="Só o atendente abre a mesa" />
        </div>
        {wifiAvailable && (
          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-medium">Wi-Fi na tela do cliente</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome da rede">{(id) => <Input id={id} value={wifiName} onChange={(e) => setWifiName(e.target.value)} maxLength={32} autoComplete="off" />}</Field>
              <Field label="Senha">{(id) => <Input id={id} value={wifiPass} onChange={(e) => setWifiPass(e.target.value)} maxLength={63} autoComplete="off" />}</Field>
            </div>
            <p className="text-xs text-muted">Aparece na comanda do cliente, com botão de copiar. Deixe em branco para não mostrar.</p>
          </fieldset>
        )}
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end"><Button type="submit" variant="primary" loading={busy}>Salvar ajustes</Button></div>
      </form>
    </Card>
  )
}

function CopyLine({ label, value }: { label: string; value: string }) {
  const toast = useToast()
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-soft px-3 py-2 text-xs">{value}</code>
        <Button small aria-label={`Copiar ${label}`} onClick={() => void navigator.clipboard.writeText(value).then(() => toast('Copiado.'))}><Copy className="size-4" aria-hidden /></Button>
      </div>
    </div>
  )
}

function ConnectForm({ connected, onClose, onSaved }: { connected: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [token, setToken] = useState('')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/admin/payments/mercadopago', { method: 'PUT', body: { accessToken: token.trim() || undefined, webhookSecret: secret.trim() || undefined } })
      toast(connected ? 'Dados do Mercado Pago atualizados.' : 'Mercado Pago conectado.')
      onSaved()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Modal title={connected ? 'Trocar os dados do Mercado Pago' : 'Conectar o Mercado Pago'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted">{connected ? 'Preencha só o que mudou. O que ficar em branco continua como está.' : 'Estes dados ficam guardados com criptografia e nunca voltam para a tela.'}</p>
        <Field label="Token de acesso (Access Token)" hint="Começa com APP_USR- (produção) ou TEST- (teste). Fica nas credenciais da sua aplicação no painel de desenvolvedores do Mercado Pago.">
          {(id) => <Input id={id} value={token} onChange={(e) => setToken(e.target.value)} required={!connected} autoComplete="off" spellCheck={false} />}
        </Field>
        <Field label="Assinatura secreta do webhook" hint="O Mercado Pago mostra ao configurar as notificações. É com ela que conferimos que o aviso de pagamento é verdadeiro.">
          {(id) => <Input id={id} value={secret} onChange={(e) => setSecret(e.target.value)} required={!connected} autoComplete="off" spellCheck={false} />}
        </Field>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Voltar</Button><Button type="submit" variant="primary" loading={busy}>Salvar</Button></div>
      </form>
    </Modal>
  )
}

function MercadoPagoCard() {
  const toast = useToast()
  const acc = useLoad(() => api<MpAccount>('/tenant/admin/payments/mercadopago'), [])
  const [form, setForm] = useState(false)
  const [disconnect, setDisconnect] = useState(false)
  const [terminals, setTerminals] = useState<MpTerminal[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const a = acc.data

  async function run<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(key)
    setError(null)
    try { return await fn() } catch (e) { setError(errMsg(e)); return undefined } finally { setBusy(null) }
  }
  const testConnection = () => run('test', async () => { const r = await api<{ terminals: MpTerminal[] }>('/tenant/admin/payments/mercadopago/test', { method: 'POST' }); setTerminals(r.terminals) })
  const chooseTerminal = (id: string | null) => run('terminal', async () => { await api('/tenant/admin/payments/mercadopago', { method: 'PUT', body: { terminalId: id } }); toast(id ? 'Maquininha escolhida.' : 'Maquininha removida.'); await acc.reload() })

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-semibold">Maquininha Mercado Pago</h2>
        {a && <Badge tone={a.connected ? (a.pointReady ? 'ok' : 'warn') : 'neutral'}>{a.connected ? (a.pointReady ? 'Pronta para cobrar' : 'Conectada, falta escolher a maquininha') : 'Não conectada'}</Badge>}
      </div>
      {acc.loading && !a ? <Spinner /> : acc.error && !a ? <ErrorBox message={acc.error} onRetry={() => void acc.reload()} /> : a && (
        <div className="space-y-4">
          <p className="text-sm text-muted">Opcional. Com a conta Mercado Pago <b>do seu restaurante</b> conectada, o atendente cobra a mesa direto na maquininha Point e a comanda se fecha sozinha quando o cliente paga. O dinheiro cai na conta do restaurante, nunca passa pela UPVO.</p>
          {!a.available && <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">O servidor ainda não está preparado para guardar o token com segurança (falta a chave SECRETS_KEY). Peça à UPVO para configurar antes de conectar.</p>}

          {a.connected ? (
            <>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div><dt className="text-muted">Token</dt><dd className="font-mono">{a.tokenHint ?? '—'}</dd></div>
                {a.connectedAt && <div><dt className="text-muted">Conectado em</dt><dd>{dateTime(a.connectedAt)}</dd></div>}
                <div className="sm:col-span-2"><dt className="text-muted">Maquininha escolhida</dt><dd className="font-mono">{a.terminalId ?? 'nenhuma'}</dd></div>
              </dl>
              {a.webhookUrl && (
                <div className="space-y-2 rounded-xl bg-soft p-3">
                  <CopyLine label="Endereço para o aviso de pagamento (webhook)" value={a.webhookUrl} />
                  <p className="text-xs text-muted">No painel de desenvolvedores do Mercado Pago, em Webhooks, cadastre este endereço e marque o evento de pedidos (“Order”). Os nomes dos menus no Mercado Pago podem mudar com o tempo.</p>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button loading={busy === 'test'} onClick={() => void testConnection()}><Plug className="size-4" aria-hidden /> Testar e listar maquininhas</Button>
                <Button onClick={() => setForm(true)}>Trocar token ou assinatura</Button>
                <Button variant="ghost" onClick={() => setDisconnect(true)}><Unplug className="size-4" aria-hidden /> Desconectar</Button>
              </div>
              {terminals && (
                <div>
                  {terminals.length === 0 ? <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">O token funciona, mas o Mercado Pago não listou nenhuma maquininha nesta conta. Vincule a Point à conta e tente de novo.</p> : (
                    <>
                      <p className="mb-2 text-sm font-medium">Escolha a maquininha que vai cobrar:</p>
                      <ul className="space-y-2" role="radiogroup" aria-label="Maquininhas">
                        {terminals.map((t) => {
                          const sel = a.terminalId === t.id
                          return (
                            <li key={t.id}>
                              <button role="radio" aria-checked={sel} disabled={!!busy} onClick={() => void chooseTerminal(t.id)} className={cx('flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left text-sm', sel ? 'border-brand bg-brand-soft' : 'border-line hover:bg-soft')}>
                                <span><span className="font-mono">{t.id}</span>{t.operatingMode && <span className="block text-xs text-muted">Modo: {t.operatingMode}{t.operatingMode !== 'PDV' ? ' (para cobrar por aqui precisa estar em modo PDV)' : ''}</span>}</span>
                                {sel && <Check className="size-4 text-brand" aria-hidden />}
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </>
          ) : a.available && <Button variant="primary" onClick={() => setForm(true)}><Plug className="size-4" aria-hidden /> Conectar o Mercado Pago</Button>}
          {error && <ErrorBox message={error} />}
        </div>
      )}
      {form && a && <ConnectForm connected={a.connected} onClose={() => setForm(false)} onSaved={() => { setForm(false); setTerminals(null); void acc.reload() }} />}
      {disconnect && (
        <Modal title="Desconectar o Mercado Pago" onClose={() => setDisconnect(false)}>
          <p className="text-sm text-muted">O token e a assinatura são apagados daqui e a cobrança na maquininha deixa de funcionar. Pagamentos já feitos continuam no histórico. Dá para conectar de novo quando quiser.</p>
          <div className="mt-4 flex justify-end gap-2"><Button onClick={() => setDisconnect(false)}>Voltar</Button><Button variant="danger" loading={busy === 'disc'} onClick={() => void run('disc', async () => { await api('/tenant/admin/payments/mercadopago', { method: 'DELETE' }); toast('Mercado Pago desconectado.'); setDisconnect(false); setTerminals(null); await acc.reload() })}>Desconectar</Button></div>
          {error && <div className="mt-3"><ErrorBox message={error} /></div>}
        </Modal>
      )}
    </Card>
  )
}

export default function SettingsPage() {
  const s = useLoad(() => api<{ settings: Settings; wifiAvailable: boolean }>('/tenant/admin/settings'), [])
  return (
    <>
      <PageHeader title="Ajustes" subtitle="Como a casa cobra e atende. Só o dono mexe aqui." />
      {s.loading && !s.data ? <Spinner /> : s.error && !s.data ? <ErrorBox message={s.error} onRetry={() => void s.reload()} /> : s.data && (
        <div className="space-y-5">
          <HouseSettings key={JSON.stringify(s.data.settings)} initial={s.data.settings} wifiAvailable={s.data.wifiAvailable} onSaved={() => void s.reload()} />
          <MercadoPagoCard />
        </div>
      )}
    </>
  )
}
