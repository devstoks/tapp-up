import { Check, Copy, ImagePlus, Loader2, Plug, Trash2, Unplug } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, apiUpload, errMsg } from '../../../lib/api'
import { Swatch } from '../../../lib/brandUi'
import { bytesLabel, dateTime } from '../../../lib/format'
import { useLoad } from '../../../lib/hooks'
import { prepareImage } from '../../../lib/image'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Spinner, Switch, cx, useToast } from '../../../panel/ui'
import type { BrandPreset } from '../../../lib/types'
import { useCompanyBrand } from '../brandTheme'
import { useFirstRun } from '../setup/FirstRun'
import { autoPrintMode, rememberAutoPrintMode, type AutoPrintMode } from './print'
import type { Brand, Identity, MpAccount, MpTerminal, Settings } from './types'

/** 1000 → "10"; 1050 → "10,5". */
const bpsToPercent = (bps: number) => String(bps / 100).replace('.', ',')
/** "10" / "10,5" / "10.5" → 1000 / 1050. null = não é um número. */
function percentToBps(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(n) ? Math.round(n * 100) : null
}

function HouseSettings({ initial, wifiAvailable, reviewsAvailable, onSaved }: { initial: Settings; wifiAvailable: boolean; reviewsAvailable: boolean; onSaved: () => void }) {
  const toast = useToast()
  const [fee, setFee] = useState(bpsToPercent(initial.serviceFeeBps))
  const [staffOpens, setStaffOpens] = useState(initial.staffOpensTables)
  const [viaCounter, setViaCounter] = useState(initial.ordersViaCounter)
  const [printTickets, setPrintTickets] = useState(initial.printTickets)
  const [autoPrint, setAutoPrint] = useState(initial.autoPrintOrders)
  const [counterAlerts, setCounterAlerts] = useState(initial.counterGetsAlerts)
  const [wholeTable, setWholeTable] = useState(initial.payWholeTable ?? false)
  const [deviceMode, setDeviceMode] = useState<AutoPrintMode>(autoPrintMode)
  const [wifiName, setWifiName] = useState(initial.wifiName ?? '')
  const [wifiPass, setWifiPass] = useState(initial.wifiPassword ?? '')
  const [google, setGoogle] = useState(initial.googleReviewUrl ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** Chaves (ligar/desligar e escolhas) valem na hora, sem depender do botão "Salvar ajustes" lá embaixo. Em caso de erro volta ao que era. */
  async function saveNow(patch: Record<string, boolean>, undo: () => void) {
    setError(null)
    try {
      await api('/tenant/admin/settings', { method: 'PUT', body: patch })
      toast('Salvo.')
    } catch (err) {
      undo()
      setError(errMsg(err))
    }
  }
  const pickViaCounter = (v: boolean) => { const was = viaCounter; setViaCounter(v); void saveNow({ ordersViaCounter: v }, () => setViaCounter(was)) }
  const pickStaffOpens = (v: boolean) => { const was = staffOpens; setStaffOpens(v); void saveNow({ staffOpensTables: v }, () => setStaffOpens(was)) }
  const pickCounterAlerts = (v: boolean) => { const was = counterAlerts; setCounterAlerts(v); void saveNow({ counterGetsAlerts: v }, () => setCounterAlerts(was)) }
  const pickWholeTable = (v: boolean) => { const was = wholeTable; setWholeTable(v); void saveNow({ payWholeTable: v }, () => setWholeTable(was)) }
  const pickPrintTickets = (v: boolean) => {
    const was = { p: printTickets, a: autoPrint }
    setPrintTickets(v); if (!v) setAutoPrint(false)
    void saveNow(v ? { printTickets: true } : { printTickets: false, autoPrintOrders: false }, () => { setPrintTickets(was.p); setAutoPrint(was.a) })
  }
  const pickAutoPrint = (v: boolean) => { const was = autoPrint; setAutoPrint(v); void saveNow({ autoPrintOrders: v }, () => setAutoPrint(was)) }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const bps = percentToBps(fee)
    if (bps == null || bps < 0 || bps > 3000) return setError('A taxa de serviço vai de 0% a 30%. Ex.: 10 ou 12,5.')
    if (reviewsAvailable && google.trim() && !/^https:\/\/\S+$/i.test(google.trim())) return setError('O link do Google precisa começar com https://')
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/admin/settings', {
        method: 'PUT',
        body: { serviceFeeBps: bps, staffOpensTables: staffOpens, ordersViaCounter: viaCounter, printTickets, autoPrintOrders: printTickets && autoPrint, counterGetsAlerts: counterAlerts, ...(wifiAvailable ? { wifiName: wifiName.trim() || null, wifiPassword: wifiPass.trim() || null } : {}), ...(reviewsAvailable ? { googleReviewUrl: google.trim() || null } : {}) },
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
          <Switch checked={staffOpens} onChange={pickStaffOpens} label="Só o atendente abre a mesa" />
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Para onde vai o pedido do cliente</legend>
          <div role="radiogroup" aria-label="Para onde vai o pedido do cliente" className="grid gap-2 sm:grid-cols-2">
            {([
              [false, 'Direto para a cozinha', 'O pedido aparece na hora para quem está na cozinha. O balcão acompanha, sem precisar enviar nada.'],
              [true, 'Passa pelo balcão', 'O pedido chega primeiro no balcão. Quem está no balcão confere e toca em “Enviar para a cozinha”.'],
            ] as const).map(([val, title, help]) => (
              <label key={String(val)} className={cx('flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition', viaCounter === val ? 'border-accent-ink bg-accent-soft/60 ring-1 ring-accent-ink' : 'border-line bg-card hover:bg-soft')}>
                <input type="radio" name="fluxo-pedido" checked={viaCounter === val} onChange={() => pickViaCounter(val)} className="sr-only" />
                <span className="min-w-0 leading-snug"><span className="block text-[15px] font-semibold">{title}</span><span className="block text-[13px] text-muted">{help}</span></span>
              </label>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted">Vale para os pedidos feitos pelo celular do cliente. Pedido que o garçom ou o balcão anota na comanda já vai direto para a cozinha. Se voltar para “Direto”, o que estiver esperando no balcão é enviado na hora.</p>
        </fieldset>
        <div className="flex items-center justify-between gap-3 rounded-xl bg-soft px-3 py-2.5">
          <div>
            <p className="text-sm font-medium">Balcão recebe os avisos do salão</p>
            <p className="text-xs text-muted">Ligado: quem está no balcão (e o dono) também vê e ouve chamado de garçom, mesa ocupada, pedido de conta e pedido pronto. Desligado: esses avisos ficam só com os garçons. Cada aparelho ainda escolhe quais avisos tocam, no botão ao lado do sino.</p>
          </div>
          <Switch checked={counterAlerts} onChange={pickCounterAlerts} label="Balcão recebe os avisos do salão" />
        </div>
        <div className="flex items-center justify-between gap-3 rounded-xl bg-soft px-3 py-2.5">
          <div>
            <p className="text-sm font-medium">Cliente pode pagar a mesa toda</p>
            <p className="text-xs text-muted">Desligado (padrão): na hora de pagar, o cliente vê só “Minha parte” e a comanda dele não fecha a mesa para os outros. Ligado: aparece também “Mesa toda”, uma conta só para todo mundo.</p>
          </div>
          <Switch checked={wholeTable} onChange={pickWholeTable} label="Cliente pode pagar a mesa toda" />
        </div>
        <fieldset className="space-y-3">
          <legend className="sr-only">Impressão</legend>
          <div className="flex items-center justify-between gap-3 rounded-xl bg-soft px-3 py-2.5">
            <div>
              <p className="text-sm font-medium">Imprimir comandas</p>
              <p className="text-xs text-muted">Ligado: aparece o botão “Imprimir” no pedido, na comanda da mesa e em cada pessoa da mesa. Serve para quem não tem tablet na cozinha. Funciona com qualquer impressora que o computador ou o tablet já enxerga (papel de 80 mm ou folha comum).</p>
            </div>
            <Switch checked={printTickets} onChange={pickPrintTickets} label="Imprimir comandas" />
          </div>
          {printTickets && (
            <div className="space-y-3 rounded-xl border border-line px-3 py-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">Imprimir cada pedido novo sozinho</p>
                  <p className="text-xs text-muted">O papel sai assim que o pedido chega, sem ninguém tocar em nada. Quem usa tablet na cozinha pode deixar desligado: os dois jeitos funcionam juntos.</p>
                </div>
                <Switch checked={autoPrint} onChange={pickAutoPrint} label="Imprimir cada pedido novo sozinho" />
              </div>
              {autoPrint && (
                <div>
                  <p className="text-sm font-medium">Neste aparelho</p>
                  <p className="mb-2 text-xs text-muted">Escolha no aparelho que está ao lado da impressora. Vale só para ele e já fica guardado.</p>
                  <div role="radiogroup" aria-label="Quando este aparelho imprime" className="grid gap-2 sm:grid-cols-3">
                    {([
                      ['off', 'Não imprime sozinho', 'Só pelo botão “Imprimir”.'],
                      ['counter', 'Quando o pedido chega', 'Todo pedido novo, assim que a mesa pede.'],
                      ['kitchen', 'Quando vai para a cozinha', 'O pedido direto e o que o balcão enviar.'],
                    ] as const).map(([val, title, help]) => (
                      <label key={val} className={cx('flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition', deviceMode === val ? 'border-accent-ink bg-accent-soft/60 ring-1 ring-accent-ink' : 'border-line bg-card hover:bg-soft')}>
                        <input type="radio" name="impressao-aparelho" checked={deviceMode === val} onChange={() => { setDeviceMode(val); rememberAutoPrintMode(val) }} className="sr-only" />
                        <span className="min-w-0 leading-snug"><span className="block text-[15px] font-semibold">{title}</span><span className="block text-[13px] text-muted">{help}</span></span>
                      </label>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-muted">O navegador abre a janela de impressão a cada papel. Para o papel sair direto, abra o Google Chrome deste aparelho com a opção <code className="rounded bg-soft px-1">--kiosk-printing</code> (o suporte configura em um minuto) e deixe a impressora da cozinha como a padrão.</p>
                </div>
              )}
            </div>
          )}
        </fieldset>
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
        {reviewsAvailable && (
          <Field label="Link para avaliar no Google" hint="Aparece na tela inicial do cardápio e na tela de obrigado, com o botão “Avaliar no Google”. No Google Maps: abra a sua empresa, toque em “Compartilhar” e copie o link de avaliação. Deixe em branco para não mostrar.">
            {(id) => <Input id={id} value={google} onChange={(e) => setGoogle(e.target.value)} inputMode="url" placeholder="https://g.page/r/..." maxLength={300} autoComplete="off" spellCheck={false} />}
          </Field>
        )}
        {error && <ErrorBox message={error} />}
        <div className="flex items-center justify-between gap-3"><p className="text-xs text-muted">As chaves e escolhas acima já salvam na hora. Este botão grava a taxa, o Wi-Fi e o link do Google.</p><Button type="submit" variant="primary" loading={busy}>Salvar ajustes</Button></div>
      </form>
    </Card>
  )
}

/** Logo e banner da loja: aparecem na tela inicial do cardápio. Cada imagem é reduzida no aparelho antes de subir e conta no espaço do plano. */
function BrandCard() {
  const toast = useToast()
  const brand = useLoad(() => api<{ brand: Brand }>('/tenant/admin/brand'), [])
  const [busy, setBusy] = useState<'logo' | 'banner' | null>(null)
  const logoInput = useRef<HTMLInputElement>(null)
  const bannerInput = useRef<HTMLInputElement>(null)
  const b = brand.data?.brand
  const { setLogoUrl } = useCompanyBrand()
  // O logo do menu lateral acompanha o que foi enviado aqui, sem recarregar a página.
  useEffect(() => { if (b) setLogoUrl(b.logo?.url ?? null) }, [b, setLogoUrl])

  async function upload(kind: 'logo' | 'banner', files: FileList | null) {
    const file = files?.[0]
    if (!file) return
    setBusy(kind)
    try {
      const blob = await prepareImage(file, kind === 'logo' ? { square: true, maxSide: 512, format: 'png' } : { maxSide: 1600 })
      await apiUpload(`/tenant/admin/brand/${kind}`, blob)
      await brand.reload()
      toast(kind === 'logo' ? 'Logo atualizado.' : 'Banner atualizado.')
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(null)
      if (logoInput.current) logoInput.current.value = ''
      if (bannerInput.current) bannerInput.current.value = ''
    }
  }
  async function remove(kind: 'logo' | 'banner') {
    setBusy(kind)
    try {
      await api(`/tenant/admin/brand/${kind}`, { method: 'DELETE' })
      await brand.reload()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(null)
    }
  }

  const pick = (kind: 'logo' | 'banner') => (kind === 'logo' ? logoInput : bannerInput).current?.click()
  const row = (kind: 'logo' | 'banner', title: string, hint: string, img: { url: string; bytes: number } | null) => (
    <div className="flex flex-wrap items-center gap-4">
      {img ? (
        <img src={img.url} alt={`${title} atual`} className={kind === 'logo' ? 'size-20 rounded-full border border-line object-cover' : 'h-20 w-40 rounded-xl border border-line object-cover'} />
      ) : (
        <div className={cx('grid place-items-center border-2 border-dashed border-line text-muted', kind === 'logo' ? 'size-20 rounded-full' : 'h-20 w-40 rounded-xl')} aria-hidden><ImagePlus className="size-6" /></div>
      )}
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted">{hint}{img ? ` · ocupa ${bytesLabel(img.bytes)}` : ''}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button small onClick={() => pick(kind)} disabled={!!busy}>
            {busy === kind ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />} {img ? 'Trocar' : 'Enviar'}
          </Button>
          {img && <Button small variant="ghost" onClick={() => void remove(kind)} disabled={!!busy}><Trash2 className="size-4" aria-hidden /> Remover</Button>}
        </div>
      </div>
    </div>
  )

  return (
    <Card>
      <h2 className="font-display text-xl font-semibold">Marca da loja</h2>
      <p className="mb-4 mt-1 text-sm text-muted">O logo aparece no topo do Início e do Cardápio. A foto da loja é o banner do Início enquanto você não criar banners na Vitrine. Sem imagem, o cliente vê o nome da loja.</p>
      {brand.loading && !b ? <Spinner /> : brand.error && !b ? <ErrorBox message={brand.error} onRetry={() => void brand.reload()} /> : (
        <div className="space-y-5">
          {row('banner', 'Banner', 'Foto larga da casa. Funciona melhor deitada (ex.: 1600 × 800).', b?.banner ?? null)}
          {row('logo', 'Logo', 'Quadrada: se não for, cortamos o centro.', b?.logo ?? null)}
          <p className="text-xs text-muted">As imagens contam no espaço de arquivos do seu plano, junto com as fotos dos produtos. A imagem é reduzida no seu aparelho antes de enviar.</p>
        </div>
      )}
      <input ref={bannerInput} type="file" accept="image/*" hidden onChange={(e) => void upload('banner', e.target.files)} />
      <input ref={logoInput} type="file" accept="image/*" hidden onChange={(e) => void upload('logo', e.target.files)} />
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

/** Cor da loja: 12 opções prontas. Vale já no painel; a UPVO define a inicial e a empresa pode trocar quando quiser. */
function ColorCard({ identity, onChanged }: { identity: Identity; onChanged: () => void }) {
  const toast = useToast()
  const { setColors } = useCompanyBrand()
  const [busy, setBusy] = useState<string | null>(null)
  const current = identity.presetId
  const byId = (id: string) => identity.presets.find((p) => p.id === id)

  async function choose(id: string | null) {
    setBusy(id ?? 'upvo')
    try {
      const r = await api<{ identity: Identity }>('/tenant/admin/settings', { method: 'PUT', body: { brandPreset: id } })
      const p = byId(r.identity.presetId)
      if (p) setColors({ presetId: p.id, main: p.main, deep: p.deep, soft: p.soft })
      toast(id ? `Cor ${p?.label ?? ''} aplicada.` : 'Voltou para a cor sugerida.')
      onChanged()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card>
      <h2 className="font-display text-xl font-semibold">Cor da loja</h2>
      <p className="mb-4 mt-1 text-sm text-muted">A cor muda os botões e os destaques deste painel e também o cardápio que o cliente vê na mesa. Escolha a que combina com a sua marca.</p>
      <div role="radiogroup" aria-label="Cor da loja" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {identity.presets.map((p: BrandPreset) => {
          const on = p.id === current
          return (
            <button
              key={p.id} type="button" role="radio" aria-checked={on} disabled={!!busy} onClick={() => !on && void choose(p.id)}
              className={cx('flex min-h-12 items-center gap-2.5 rounded-2xl border-2 bg-card px-3 text-left text-[15px] font-semibold transition disabled:opacity-60', on ? 'border-accent-ink bg-accent-soft' : 'border-transparent shadow-[var(--adm-shadow)] hover:bg-soft')}
            >
              <Swatch preset={p} size={26} /> <span className="min-w-0 flex-1 truncate">{p.label}</span> {on && <Check className="size-4 shrink-0 text-accent-ink" aria-hidden />}
            </button>
          )
        })}
      </div>
      {identity.companyPresetId && (
        <p className="mt-3 text-sm text-muted">
          A cor sugerida pela UPVO é {byId(identity.upvoPresetId)?.label ?? 'outra'}.{' '}
          <button type="button" disabled={!!busy} onClick={() => void choose(null)} className="font-semibold text-accent-ink underline underline-offset-2">Voltar para ela</button>
        </p>
      )}
    </Card>
  )
}

/** Rever o assistente e o passeio (quem pulou ou quer mostrar para alguém novo). */
function FirstStepsCard() {
  const { open } = useFirstRun()
  return (
    <Card>
      <h2 className="font-display text-xl font-semibold">Primeiros passos</h2>
      <p className="mb-4 mt-1 text-sm text-muted">Refaça a configuração guiada da casa ou veja de novo o passeio que explica o dia a dia (com pedidos simulados). Nada do passeio é de verdade.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => open('setup')}>Refazer a configuração guiada</Button>
        <Button onClick={() => open('tour')}>Rever o passeio</Button>
      </div>
    </Card>
  )
}

export default function SettingsPage() {
  const s = useLoad(() => api<{ settings: Settings; wifiAvailable: boolean; reviewsAvailable: boolean; identity: Identity }>('/tenant/admin/settings'), [])
  return (
    <>
      <PageHeader title="Ajustes" subtitle="Como a casa cobra e atende. Só o dono mexe aqui." />
      {s.loading && !s.data ? <Spinner /> : s.error && !s.data ? <ErrorBox message={s.error} onRetry={() => void s.reload()} /> : s.data && (
        <div className="space-y-5">
          <HouseSettings key={JSON.stringify(s.data.settings)} initial={s.data.settings} wifiAvailable={s.data.wifiAvailable} reviewsAvailable={s.data.reviewsAvailable} onSaved={() => void s.reload()} />
          <ColorCard identity={s.data.identity} onChanged={() => void s.reload()} />
          <BrandCard />
          <MercadoPagoCard />
          <FirstStepsCard />
        </div>
      )}
    </>
  )
}
