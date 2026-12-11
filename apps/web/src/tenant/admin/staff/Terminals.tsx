/**
 * Ajustes → Maquininhas: como a casa cobra no cartão, quais maquininhas conversam com o sistema e para qual maquininha vai cada cobrança.
 * Hoje funciona o Mercado Pago Point como "maquininha separada". Os modos "na própria maquininha" e "mandar para outra" e as outras
 * empresas aparecem como "Em breve" e só ficam escolhíveis quando a UPVO libera o recurso para a loja (flags pos_on_terminal / pos_forward).
 */
import { ArrowLeft, Check, Copy, Plug, Unplug } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, errMsg } from '../../../lib/api'
import { dateTime } from '../../../lib/format'
import { useLoad } from '../../../lib/hooks'
import { Badge, Button, ErrorBox, Field, Input, Modal, PageHeader, Spinner, cx, useToast } from '../../../panel/ui'
import { SectionCard, SectionIndex, type SectionDef } from '../sections'
import type { CardMode, MpAccount, MpTerminal, Settings } from './types'

const SECTIONS: SectionDef[] = [
  { id: 'mq-modo', n: 1, title: 'Como a casa cobra', tone: 'green' },
  { id: 'mq-lista', n: 2, title: 'Maquininhas da casa', tone: 'blue' },
  { id: 'mq-nova', n: 3, title: 'Adicionar maquininha', tone: 'purple' },
  { id: 'mq-rota', n: 4, title: 'Para onde vai a cobrança', tone: 'orange' },
]

const MODES: { key: CardMode; title: string; help: string }[] = [
  { key: 'SEPARATE', title: 'Maquininha separada', help: 'O sistema manda o valor para a maquininha conectada e a pessoa paga nela. É o jeito de hoje.' },
  { key: 'ON_TERMINAL', title: 'Na própria maquininha', help: 'O sistema roda dentro de uma maquininha Android e cobra nela mesma, sem outro aparelho.' },
  { key: 'FORWARD', title: 'Mandar para outra maquininha', help: 'Quem está numa maquininha com o sistema manda a cobrança para outra maquininha da casa.' },
]

const PROVIDERS: { name: string; sub: string; ready: boolean }[] = [
  { name: 'Mercado Pago', sub: 'Disponível · Point Smart, Point Pro', ready: true },
  { name: 'Stone', sub: 'Em breve', ready: false }, { name: 'PagBank', sub: 'Em breve', ready: false }, { name: 'Cielo', sub: 'Em breve', ready: false },
  { name: 'SumUp', sub: 'Em breve', ready: false }, { name: 'Rede', sub: 'Em breve', ready: false }, { name: 'InfinitePay', sub: 'Em breve', ready: false }, { name: 'Getnet', sub: 'Em breve', ready: false },
]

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
    <div className="rounded-2xl border border-line bg-card p-4" data-testid="mp-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-[15px] font-semibold"><span className="grid size-9 place-items-center rounded-xl bg-[#E7F0FF] font-bold text-[#1D4FB0]" aria-hidden>M</span> Mercado Pago · Point</p>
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
    </div>
  )
}


function ModeSection({ mode, allowed, onSaved }: { mode: CardMode; allowed: string[]; onSaved: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState<CardMode | null>(null)
  async function pick(m: CardMode) {
    if (m === mode || !allowed.includes(m)) return
    setBusy(m)
    try {
      await api('/tenant/admin/settings', { method: 'PUT', body: { cardMode: m } })
      toast('Salvo.')
      onSaved()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(null)
    }
  }
  return (
    <SectionCard def={SECTIONS[0]!} subtitle="Escolha um jeito. Os outros chegam por liberação da UPVO.">
      <div role="radiogroup" aria-label="Como a casa cobra no cartão" className="grid gap-2 md:grid-cols-3">
        {MODES.map((m) => {
          const on = mode === m.key
          const free = allowed.includes(m.key)
          return (
            <button key={m.key} type="button" role="radio" aria-checked={on} aria-disabled={!free} onClick={() => void pick(m.key)} data-testid={`mode-${m.key}`}
              className={cx('flex flex-col items-start gap-1.5 rounded-2xl border-2 p-4 text-left transition', on ? 'border-[#1F9D55] bg-[#E3F6EA]' : free ? 'border-line bg-card hover:bg-soft' : 'cursor-not-allowed border-dashed border-line bg-soft/60')}>
              <span className="flex w-full items-center gap-2 text-[15px] font-semibold">{m.title}{on && <span className="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#1F9D55] px-2 py-0.5 text-xs font-bold text-white"><Check className="size-3" aria-hidden /> Em uso</span>}{busy === m.key && <span className="ml-auto text-xs text-muted">Salvando…</span>}</span>
              <span className="text-sm text-muted">{m.help}</span>
              {!free && <span className="mt-1 flex flex-wrap gap-1.5"><Badge tone="warn">Em breve</Badge><Badge>Liberado pela UPVO</Badge></span>}
            </button>
          )
        })}
      </div>
      <p className="text-sm text-muted">Os modos “Em breve” aparecem para escolher quando a UPVO liberar para a sua loja.</p>
    </SectionCard>
  )
}

function RouteSection({ mode, connected }: { mode: CardMode; connected: boolean }) {
  const rows: { title: string; help: string; to: string; soon?: boolean }[] = [
    { title: 'Computador ou tablet do balcão', help: 'Quando o balcão fecha a conta de uma mesa.', to: connected ? 'Maquininha do Balcão' : 'Registra à mão' },
    { title: 'Maquininha do garçom, com o sistema', help: 'O garçom cobra na mesa, na mesma maquininha em que abre a comanda.', to: 'Nela mesma', soon: mode !== 'ON_TERMINAL' },
    { title: 'Maquininha do garçom, mandando para outra', help: 'Se a do garçom não cobra cartão, a cobrança vai para outra maquininha.', to: connected ? 'Maquininha do Balcão' : '—', soon: mode !== 'FORWARD' },
  ]
  return (
    <SectionCard def={SECTIONS[3]!} subtitle="De cada aparelho, qual maquininha recebe o valor.">
      <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
        {rows.map((r) => (
          <li key={r.title} className={cx('flex flex-wrap items-center gap-3 px-4 py-3', r.soon && 'opacity-70')}>
            <div className="min-w-0 flex-1 basis-56">
              <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">{r.title}{r.soon && <Badge tone="warn">Em breve</Badge>}</p>
              <p className="text-sm text-muted">{r.help}</p>
            </div>
            <span className="rounded-xl bg-soft px-3 py-1.5 text-sm font-semibold">{r.to}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted">Sem maquininha conectada, o pagamento continua sendo registrado à mão, como hoje.</p>
    </SectionCard>
  )
}

export default function Terminals() {
  const s = useLoad(() => api<{ settings: Settings; cardModes?: string[] }>('/tenant/admin/settings'), [])
  const mp = useLoad(() => api<MpAccount>('/tenant/admin/payments/mercadopago'), [])
  const [adding, setAdding] = useState(false)
  const mode = s.data?.settings.cardMode ?? 'SEPARATE'
  return (
    <>
      <Link to="/admin/ajustes" className="mb-2 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft className="size-4" aria-hidden /> Ajustes</Link>
      <PageHeader title="Maquininhas" subtitle="Quais maquininhas a casa usa, como o sistema cobra no cartão e para qual maquininha vai cada cobrança." />
      {s.loading && !s.data ? <Spinner /> : s.error && !s.data ? <ErrorBox message={s.error} onRetry={() => void s.reload()} /> : (
        <div className="grid items-start gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
          <SectionIndex items={SECTIONS} />
          <div className="min-w-0 space-y-6">
            <ModeSection mode={mode} allowed={s.data?.cardModes ?? ['SEPARATE']} onSaved={() => void s.reload()} />
            <SectionCard def={SECTIONS[1]!} subtitle="As que já conversam com o sistema." actions={<Button onClick={() => { setAdding(true); document.getElementById('mq-nova')?.scrollIntoView({ behavior: 'smooth' }) }}>Adicionar maquininha</Button>}>
              <MercadoPagoCard />
            </SectionCard>
            <SectionCard def={SECTIONS[2]!} subtitle="Outras empresas além do Mercado Pago.">
              <p className="text-sm text-muted">Escolha a empresa da maquininha. A conexão pede o login da conta dela e testa uma cobrança de R$ 0,00.</p>
              <ul className={cx('grid gap-2 sm:grid-cols-2 lg:grid-cols-4', adding && 'rounded-2xl ring-2 ring-[#7A45D6]/40 ring-offset-2')}>
                {PROVIDERS.map((p) => (
                  <li key={p.name} className={cx('flex items-center gap-3 rounded-2xl border border-line p-3', p.ready ? 'bg-card' : 'bg-soft/60')}>
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-soft text-lg font-bold" aria-hidden>{p.name[0]}</span>
                    <span className="min-w-0"><span className="block font-semibold">{p.name}</span><span className="block text-xs text-muted">{p.sub}</span></span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted">O Mercado Pago se conecta no cartão “Maquininhas da casa”, acima.</p>
            </SectionCard>
            <RouteSection mode={mode} connected={!!mp.data?.connected} />
          </div>
        </div>
      )}
    </>
  )
}
