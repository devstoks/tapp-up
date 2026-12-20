/**
 * Ajustes da loja em 6 seções coloridas, com o índice fixo ao lado: 1 Atendimento e pedidos · 2 Conta e pagamento · 3 Impressão ·
 * 4 Para o cliente · 5 Marca da loja · 6 Primeiros passos. As chaves salvam na hora; os campos de texto têm o "Salvar" da própria seção.
 * A maquininha virou uma tela própria (Ajustes → Maquininhas), com o menu lateral de sempre.
 */
import { Check, ChevronRight, ConciergeBell, CreditCard, ImagePlus, Loader2, Palette, Printer, Rocket, Smartphone, Trash2, Wallet } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, apiUpload, errMsg } from '../../../lib/api'
import { Swatch } from '../../../lib/brandUi'
import { setFavicon } from '../../../lib/favicon'
import { bytesLabel } from '../../../lib/format'
import { useLoad } from '../../../lib/hooks'
import { CROP, CropDialog, type CropSpec } from '../../../panel/CropDialog'
import { Badge, Button, ErrorBox, Field, Input, PageHeader, Spinner, Switch, cx, useToast } from '../../../panel/ui'
import type { BrandPreset } from '../../../lib/types'
import { useCompanyBrand } from '../brandTheme'
import { BLOCK, SectionCard, SectionIndex, ToggleRow, UnsavedBar, type SectionDef } from '../sections'
import { useCompanyAuth } from '../auth'
import { useFirstRun } from '../setup/FirstRun'
import { ChapterList } from '../tour/chapters'
import { autoPrintMode, rememberAutoPrintMode, type AutoPrintMode } from './print'
import type { Brand, Identity, MpAccount, Settings } from './types'

/** 1000 → "10"; 1050 → "10,5". */
const bpsToPercent = (bps: number) => String(bps / 100).replace('.', ',')
/** "10" / "10,5" / "10.5" → 1000 / 1050. null = não é um número. */
function percentToBps(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(n) ? Math.round(n * 100) : null
}

const SECTIONS: SectionDef[] = [
  { id: 'aj-atendimento', n: 1, title: 'Atendimento e pedidos', icon: ConciergeBell },
  { id: 'aj-pagamento', n: 2, title: 'Conta e pagamento', icon: Wallet },
  { id: 'aj-impressao', n: 3, title: 'Impressão', icon: Printer },
  { id: 'aj-cliente', n: 4, title: 'Para o cliente', icon: Smartphone },
  { id: 'aj-marca', n: 5, title: 'Marca da loja', icon: Palette },
  { id: 'aj-passos', n: 6, title: 'Primeiros passos', icon: Rocket },
]

type Data = { settings: Settings; wifiAvailable: boolean; reviewsAvailable: boolean; identity: Identity; cardModes?: string[] }

/** Chaves (ligar/desligar e escolhas) valem na hora. Em caso de erro voltam ao que eram. */
function useSaveNow() {
  const toast = useToast()
  return async (patch: Record<string, unknown>, undo: () => void) => {
    try {
      await api('/tenant/admin/settings', { method: 'PUT', body: patch })
      toast('Salvo.')
    } catch (err) {
      undo()
      toast(errMsg(err), 'bad')
    }
  }
}

function Choice<T extends string | boolean>({ name, value, options, onPick }: { name: string; value: T; options: readonly (readonly [T, string, string])[]; onPick: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-2 sm:grid-cols-2">
      {options.map(([val, title, help]) => (
        <label key={String(val)} className={cx('flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition', value === val ? 'border-accent-ink bg-accent-soft ring-1 ring-accent-ink' : 'border-line bg-card hover:bg-soft')}>
          <input type="radio" name={name} checked={value === val} onChange={() => onPick(val)} className="sr-only" />
          <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2', value === val ? 'border-accent-ink' : 'border-line')} aria-hidden>{value === val && <span className="size-2.5 rounded-full bg-accent-ink" />}</span>
          <span className="min-w-0 leading-snug"><span className="block text-[15px] font-semibold">{title}</span><span className="block text-[13px] text-muted">{help}</span></span>
        </label>
      ))}
    </div>
  )
}

// ───────────── 1. Atendimento e pedidos ─────────────
function ServiceSection({ s }: { s: Settings }) {
  const saveNow = useSaveNow()
  const [staffOpens, setStaffOpens] = useState(s.staffOpensTables)
  const [viaCounter, setViaCounter] = useState(s.ordersViaCounter)
  const [alerts, setAlerts] = useState(s.counterGetsAlerts)
  return (
    <SectionCard def={SECTIONS[0]!} subtitle="Quem abre a mesa e por onde o pedido passa.">
      <ToggleRow title="Só o atendente abre a mesa" help="Ligado: quem lê o QR vê “Chame um atendente” e só pede depois que a comanda for aberta.">
        <Switch checked={staffOpens} onChange={(v) => { const was = staffOpens; setStaffOpens(v); void saveNow({ staffOpensTables: v }, () => setStaffOpens(was)) }} label="Só o atendente abre a mesa" />
      </ToggleRow>
      <div className={BLOCK}>
        <p className="text-[15px] font-semibold">Para onde vai o pedido do cliente</p>
        <p className="mb-3 text-sm text-muted">Vale para os pedidos feitos pelo celular. O que o garçom anota já vai direto para a cozinha.</p>
        <Choice name="Para onde vai o pedido do cliente" value={viaCounter} onPick={(v) => { const was = viaCounter; setViaCounter(v); void saveNow({ ordersViaCounter: v }, () => setViaCounter(was)) }}
          options={[[false, 'Direto para a cozinha', 'O pedido aparece na hora na tela da cozinha.'], [true, 'Passa pelo balcão', 'O balcão confere e manda para a cozinha.']] as const} />
      </div>
      <ToggleRow title="Balcão recebe os avisos do salão" help="Chamado de garçom, pedido de conta e pedido pronto também tocam no balcão.">
        <Switch checked={alerts} onChange={(v) => { const was = alerts; setAlerts(v); void saveNow({ counterGetsAlerts: v }, () => setAlerts(was)) }} label="Balcão recebe os avisos do salão" />
      </ToggleRow>
    </SectionCard>
  )
}

// ───────────── 2. Conta e pagamento ─────────────
const MODE_LABEL: Record<string, string> = { SEPARATE: 'cobra na maquininha separada', ON_TERMINAL: 'cobra na própria maquininha', FORWARD: 'manda a cobrança para outra maquininha' }
function PaySection({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const toast = useToast()
  const saveNow = useSaveNow()
  const start = bpsToPercent(s.serviceFeeBps)
  const [fee, setFee] = useState(start)
  const [whole, setWhole] = useState(s.payWholeTable ?? false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mp = useLoad(() => api<MpAccount>('/tenant/admin/payments/mercadopago'), [])
  const dirty = fee.trim() !== start

  async function save() {
    const bps = percentToBps(fee)
    if (bps == null || bps < 0 || bps > 3000) return setError('A taxa de serviço vai de 0% a 30%. Ex.: 10 ou 12,5.')
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/admin/settings', { method: 'PUT', body: { serviceFeeBps: bps } })
      toast('Taxa de serviço salva.')
      onSaved()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  const a = mp.data
  const status = !a ? null : a.connected ? (a.pointReady ? ['ok', 'Conectada'] as const : ['warn', 'Falta escolher a maquininha'] as const) : ['neutral', 'Nenhuma conectada'] as const
  return (
    <SectionCard def={SECTIONS[1]!} subtitle="Taxa, pagamento da mesa e maquininha.">
      <div className={BLOCK}>
        <Field label="Taxa de serviço" hint="Entra na conta de cada mesa. Contas já abertas não mudam. Use 0 para não cobrar.">
          {(id) => <div className="flex items-center gap-2"><Input id={id} value={fee} onChange={(e) => setFee(e.target.value)} inputMode="decimal" className="max-w-28" /><span className="text-lg font-semibold text-muted">%</span></div>}
        </Field>
      </div>
      <ToggleRow title="Cliente pode pagar a mesa toda" help="Desligado: o cliente vê só “Minha parte”. Ligado: aparece também “Mesa toda”.">
        <Switch checked={whole} onChange={(v) => { const was = whole; setWhole(v); void saveNow({ payWholeTable: v }, () => setWhole(was)) }} label="Cliente pode pagar a mesa toda" />
      </ToggleRow>
      <Link to="/admin/ajustes/maquininhas" data-testid="open-terminals" className="flex items-center gap-4 rounded-2xl border border-line bg-soft/40 px-4 py-3.5 transition hover:bg-soft">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink" aria-hidden><CreditCard className="size-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">Maquininhas e cartão</span>
          <span className="block text-sm text-muted">{a?.connected ? '1 conectada (Mercado Pago)' : 'Nenhuma conectada'} · {MODE_LABEL[s.cardMode ?? 'SEPARATE']}</span>
        </span>
        {status && <Badge tone={status[0]}>{status[1]}</Badge>}
        <span className="inline-flex items-center gap-1 text-[15px] font-semibold text-accent-ink">Configurar <ChevronRight className="size-4" aria-hidden /></span>
      </Link>
      {error && <ErrorBox message={error} />}
      {dirty && <UnsavedBar text={`Taxa de serviço mudou de ${start}% para ${fee || '?'}%. Falta salvar.`} onUndo={() => { setFee(start); setError(null) }} onSave={() => void save()} busy={busy} />}
    </SectionCard>
  )
}

// ───────────── 3. Impressão ─────────────
function PrintSection({ s }: { s: Settings }) {
  const saveNow = useSaveNow()
  const [printTickets, setPrintTickets] = useState(s.printTickets)
  const [autoPrint, setAutoPrint] = useState(s.autoPrintOrders)
  const [deviceMode, setDeviceMode] = useState<AutoPrintMode>(autoPrintMode)
  return (
    <SectionCard def={SECTIONS[2]!} subtitle="Papel na cozinha, para quem não usa tablet.">
      <ToggleRow title="Imprimir comandas" help="Aparece o botão “Imprimir” no pedido, na comanda e em cada pessoa da mesa. Funciona com qualquer impressora que o aparelho já enxerga.">
        <Switch checked={printTickets} onChange={(v) => {
          const was = { p: printTickets, a: autoPrint }
          setPrintTickets(v); if (!v) setAutoPrint(false)
          void saveNow(v ? { printTickets: true } : { printTickets: false, autoPrintOrders: false }, () => { setPrintTickets(was.p); setAutoPrint(was.a) })
        }} label="Imprimir comandas" />
      </ToggleRow>
      {printTickets && (
        <ToggleRow title="Imprimir cada pedido novo sozinho" help="O papel sai assim que o pedido chega, sem ninguém tocar em nada.">
          <Switch checked={autoPrint} onChange={(v) => { const was = autoPrint; setAutoPrint(v); void saveNow({ autoPrintOrders: v }, () => setAutoPrint(was)) }} label="Imprimir cada pedido novo sozinho" />
        </ToggleRow>
      )}
      {printTickets && autoPrint && (
        <div className={BLOCK}>
          <p className="text-[15px] font-semibold">Neste aparelho</p>
          <p className="mb-3 text-sm text-muted">Escolha no aparelho ao lado da impressora. Vale só para ele.</p>
          <div role="radiogroup" aria-label="Quando este aparelho imprime" className="grid gap-2 sm:grid-cols-3">
            {([['counter', 'Imprime tudo', 'Pedidos novos, assim que a mesa pede.'], ['kitchen', 'Quando vai para a cozinha', 'O pedido direto e o que o balcão enviar.'], ['off', 'Nunca sozinho', 'Só pelo botão Imprimir.']] as const).map(([val, title, help]) => (
              <label key={val} className={cx('flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition', deviceMode === val ? 'border-accent-ink bg-accent-soft ring-1 ring-accent-ink' : 'border-line bg-card hover:bg-soft')}>
                <input type="radio" name="impressao-aparelho" checked={deviceMode === val} onChange={() => { setDeviceMode(val); rememberAutoPrintMode(val) }} className="sr-only" />
                <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2', deviceMode === val ? 'border-accent-ink' : 'border-line')} aria-hidden>{deviceMode === val && <span className="size-2.5 rounded-full bg-accent-ink" />}</span>
                <span className="min-w-0 leading-snug"><span className="block text-[15px] font-semibold">{title}</span><span className="block text-[13px] text-muted">{help}</span></span>
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">O navegador abre a janela de impressão a cada papel. Para o papel sair direto, abra o Google Chrome deste aparelho com a opção <code className="rounded bg-soft px-1">--kiosk-printing</code> e deixe a impressora da cozinha como a padrão.</p>
        </div>
      )}
    </SectionCard>
  )
}

// ───────────── 4. Para o cliente ─────────────
function ClientSection({ s, wifiAvailable, reviewsAvailable, onSaved }: { s: Settings; wifiAvailable: boolean; reviewsAvailable: boolean; onSaved: () => void }) {
  const toast = useToast()
  const init = { name: s.wifiName ?? '', pass: s.wifiPassword ?? '', google: s.googleReviewUrl ?? '' }
  const [name, setName] = useState(init.name)
  const [pass, setPass] = useState(init.pass)
  const [google, setGoogle] = useState(init.google)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const changed = [name.trim() !== init.name && 'o nome do Wi-Fi', pass.trim() !== init.pass && 'a senha do Wi-Fi', google.trim() !== init.google && 'o link do Google'].filter(Boolean) as string[]
  async function save() {
    if (reviewsAvailable && google.trim() && !/^https:\/\/\S+$/i.test(google.trim())) return setError('O link do Google precisa começar com https://')
    setBusy(true)
    setError(null)
    try {
      await api('/tenant/admin/settings', { method: 'PUT', body: { ...(wifiAvailable ? { wifiName: name.trim() || null, wifiPassword: pass.trim() || null } : {}), ...(reviewsAvailable ? { googleReviewUrl: google.trim() || null } : {}) } })
      toast('Salvo.')
      onSaved()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  if (!wifiAvailable && !reviewsAvailable) {
    return <SectionCard def={SECTIONS[3]!} subtitle="O que aparece no app de quem está na mesa."><p className="text-sm text-muted">O Wi-Fi na tela e o link de avaliação no Google chegam quando a UPVO liga esses recursos para a sua loja.</p></SectionCard>
  }
  return (
    <SectionCard def={SECTIONS[3]!} subtitle="O que aparece no app de quem está na mesa.">
      {wifiAvailable && (
        <div className={BLOCK}>
          <p className="text-[15px] font-semibold">Wi-Fi da casa</p>
          <p className="mb-3 text-sm text-muted">Aparece no Início do cliente, com botão de copiar. Em branco = não mostra.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nome da rede">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={32} autoComplete="off" />}</Field>
            <Field label="Senha">{(id) => <Input id={id} value={pass} onChange={(e) => setPass(e.target.value)} maxLength={63} autoComplete="off" />}</Field>
          </div>
        </div>
      )}
      {reviewsAvailable && (
        <div className={BLOCK}>
          <Field label="Link para avaliar no Google" hint="No Google Maps: abra a sua empresa, toque em Compartilhar e copie o link de avaliação.">
            {(id) => <Input id={id} value={google} onChange={(e) => setGoogle(e.target.value)} inputMode="url" placeholder="https://g.page/r/..." maxLength={300} autoComplete="off" spellCheck={false} />}
          </Field>
        </div>
      )}
      {error && <ErrorBox message={error} />}
      {changed.length > 0 && <UnsavedBar text={`Você mudou ${changed.join(', ')}. Falta salvar.`} onUndo={() => { setName(init.name); setPass(init.pass); setGoogle(init.google); setError(null) }} onSave={() => void save()} busy={busy} />}
    </SectionCard>
  )
}

// ───────────── 5. Marca da loja ─────────────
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
    <div className={BLOCK}>
      <p className="text-[15px] font-semibold">Cor da loja</p>
      <p className="mb-3 text-sm text-muted">Pinta o logo e os botões do app que o cliente vê. O painel mantém o visual do Tappup.</p>
      <div role="radiogroup" aria-label="Cor da loja" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {identity.presets.map((p: BrandPreset) => {
          const on = p.id === current
          return (
            <button
              key={p.id} type="button" role="radio" aria-checked={on} disabled={!!busy} onClick={() => !on && void choose(p.id)}
              className={cx('flex min-h-12 items-center gap-2.5 rounded-2xl border-2 bg-card px-3 text-left text-[15px] font-semibold transition disabled:opacity-60', on ? 'border-accent-ink bg-accent-soft' : 'border-line hover:bg-soft')}
            >
              <Swatch preset={p} size={26} /> <span className="min-w-0 flex-1 truncate">{p.label}</span> {on && <Check className="size-4 shrink-0 text-accent-ink" aria-hidden />}
            </button>
          )
        })}
      </div>
      {byId(current) && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-card px-3.5 py-3" aria-label="Prévia no app do cliente">
          <span className="text-sm text-muted">Prévia no app do cliente</span>
          <span className="inline-flex min-h-9 items-center rounded-full px-4 text-sm font-bold text-white" style={{ background: byId(current)!.main }}>Pedir agora</span>
          <span className="inline-flex min-h-9 items-center rounded-full px-4 text-sm font-semibold" style={{ background: byId(current)!.soft, color: byId(current)!.deep }}>Minha parte</span>
        </div>
      )}
      {identity.companyPresetId && (
        <p className="mt-3 text-sm text-muted">
          A cor sugerida pela UPVO é {byId(identity.upvoPresetId)?.label ?? 'outra'}.{' '}
          <button type="button" disabled={!!busy} onClick={() => void choose(null)} className="font-semibold text-accent-ink underline underline-offset-2">Voltar para ela</button>
        </p>
      )}
    </div>
  )
}


type BrandKind = 'logo' | 'banner' | 'favicon'
const BRAND_ROWS: { kind: BrandKind; title: string; hint: string; spec: CropSpec }[] = [
  { kind: 'logo', title: 'Logo', hint: 'Quadrado. Aparece no Início, no Cardápio e no menu do painel.', spec: CROP.logo },
  { kind: 'banner', title: 'Foto da loja', hint: 'Primeira foto do banner do Início.', spec: CROP.storePhoto },
  { kind: 'favicon', title: 'Ícone da aba', hint: 'O desenho pequeno da aba do navegador e da tela inicial do celular.', spec: CROP.favicon },
]

function BrandImages() {
  const toast = useToast()
  const brand = useLoad(() => api<{ brand: Brand }>('/tenant/admin/brand'), [])
  const [busy, setBusy] = useState<BrandKind | null>(null)
  const [crop, setCrop] = useState<{ kind: BrandKind; file: File } | null>(null)
  const inputs = { logo: useRef<HTMLInputElement>(null), banner: useRef<HTMLInputElement>(null), favicon: useRef<HTMLInputElement>(null) }
  const b = brand.data?.brand
  const { setLogoUrl } = useCompanyBrand()
  // O logo do menu e o ícone da aba acompanham o que foi enviado aqui, sem recarregar a página.
  useEffect(() => { if (b) { setLogoUrl(b.logo?.url ?? null); setFavicon(b.favicon?.url, b.logo?.url) } }, [b, setLogoUrl])

  async function upload(kind: BrandKind, blob: Blob) {
    setBusy(kind)
    try {
      await apiUpload(`/tenant/admin/brand/${kind}`, blob)
      await brand.reload()
      setCrop(null)
      toast(kind === 'logo' ? 'Logo atualizado.' : kind === 'banner' ? 'Foto da loja atualizada.' : 'Ícone da aba atualizado.')
    } finally {
      setBusy(null)
    }
  }
  async function remove(kind: BrandKind) {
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

  if (brand.loading && !b) return <Spinner />
  if (brand.error && !b) return <ErrorBox message={brand.error} onRetry={() => void brand.reload()} />
  return (
    <>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-soft/40">
        {BRAND_ROWS.map((r) => {
          const img = b?.[r.kind] ?? null
          const usingLogo = r.kind === 'favicon' && !img
          const shown = img ?? (usingLogo ? b?.logo ?? null : null)
          return (
            <li key={r.kind} className="flex flex-wrap items-center gap-4 px-4 py-3">
              {shown ? <img src={shown.url} alt="" className={cx('shrink-0 border border-line object-cover', r.kind === 'banner' ? 'h-14 w-24 rounded-xl' : r.kind === 'logo' ? 'size-14 rounded-full' : 'size-10 rounded-lg')} />
                : <span className={cx('grid shrink-0 place-items-center border-2 border-dashed border-line text-muted', r.kind === 'banner' ? 'h-14 w-24 rounded-xl' : 'size-14 rounded-full')} aria-hidden><ImagePlus className="size-5" /></span>}
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-[15px] font-semibold">{r.title}</p>
                <p className="text-sm text-muted">{usingLogo ? 'Usando o logo da loja.' : r.hint}{img ? ` · ${bytesLabel(img.bytes)}` : ''}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button small onClick={() => inputs[r.kind].current?.click()} disabled={!!busy} data-testid={`brand-${r.kind}`}>
                  {busy === r.kind ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />} {img ? 'Trocar e recortar' : 'Escolher e recortar'}
                </Button>
                {img && <Button small variant="ghost" onClick={() => void remove(r.kind)} disabled={!!busy}><Trash2 className="size-4" aria-hidden /> {r.kind === 'favicon' ? 'Usar o logo' : 'Tirar'}</Button>}
              </div>
              <input ref={inputs[r.kind]} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setCrop({ kind: r.kind, file: f }); e.target.value = '' }} />
            </li>
          )
        })}
      </ul>
      <p className="text-xs text-muted">As imagens contam no espaço de arquivos do seu plano, junto com as fotos dos produtos.</p>
      {crop && (
        <CropDialog
          file={crop.file} spec={BRAND_ROWS.find((r) => r.kind === crop.kind)!.spec} title={`Recortar: ${BRAND_ROWS.find((r) => r.kind === crop.kind)!.title.toLowerCase()}`}
          previews={crop.kind === 'favicon' ? (frame) => (
            <div className="rounded-xl border border-line bg-soft p-2">
              <div className="flex items-center gap-2 rounded-t-lg bg-card px-2 py-1.5 text-xs">{frame('size-4 rounded-sm')}<span className="truncate">Cardápio da loja</span></div>
            </div>
          ) : undefined}
          onCancel={() => setCrop(null)} onDone={(blob) => upload(crop.kind, blob)}
        />
      )}
    </>
  )
}

function BrandSection({ identity, onChanged }: { identity: Identity; onChanged: () => void }) {
  return (
    <SectionCard def={SECTIONS[4]!} subtitle="Cor, logo, foto da loja e ícone da aba.">
      <ColorCard identity={identity} onChanged={onChanged} />
      <BrandImages />
    </SectionCard>
  )
}

// ───────────── 6. Primeiros passos ─────────────
function StepsSection() {
  const { open } = useFirstRun()
  const { user, areas, position } = useCompanyAuth()
  return (
    <SectionCard def={SECTIONS[5]!} subtitle="Tutorial e configuração inicial.">
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-soft/40 px-4 py-3.5">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-[15px] font-semibold">Ver o tutorial de novo</p>
          <p className="text-sm text-muted">Mostra como cada tela funciona, com dados de exemplo que somem no fim.</p>
        </div>
        <Button onClick={() => open('tour')} data-testid="open-tutorial">Abrir tutorial</Button>
      </div>
      {user && (
        <div className={BLOCK}>
          <p className="mb-2 text-[15px] font-semibold">Capítulos do seu tutorial</p>
          <p className="mb-3 text-sm text-muted">Um por área que você abre. ✓ = já feito. Toque para ver um capítulo só.</p>
          <ChapterList userId={user.id} areas={areas} position={position} onOpen={(a) => open('tour', a)} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-soft/40 px-4 py-3.5">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-[15px] font-semibold">Refazer a configuração guiada</p>
          <p className="text-sm text-muted">Nicho, cor, logo, mesas e equipe, passo a passo.</p>
        </div>
        <Button onClick={() => open('setup')}>Refazer</Button>
      </div>
    </SectionCard>
  )
}

export default function SettingsPage() {
  const s = useLoad(() => api<Data>('/tenant/admin/settings'), [])
  return (
    <>
      <PageHeader title="Ajustes da loja" subtitle="Como a casa atende, cobra e aparece para o cliente. As chaves salvam na hora; os campos de texto têm o Salvar da própria seção." />
      {s.loading && !s.data ? <Spinner /> : s.error && !s.data ? <ErrorBox message={s.error} onRetry={() => void s.reload()} /> : s.data && (
        <div className="grid items-start gap-6 lg:grid-cols-[236px_minmax(0,1fr)]">
          <SectionIndex items={SECTIONS} />
          <div className="min-w-0 space-y-6" key={JSON.stringify(s.data.settings)}>
            <ServiceSection s={s.data.settings} />
            <PaySection s={s.data.settings} onSaved={() => void s.reload()} />
            <PrintSection s={s.data.settings} />
            <ClientSection s={s.data.settings} wifiAvailable={s.data.wifiAvailable} reviewsAvailable={s.data.reviewsAvailable} onSaved={() => void s.reload()} />
            <BrandSection identity={s.data.identity} onChanged={() => void s.reload()} />
            <StepsSection />
          </div>
        </div>
      )}
    </>
  )
}
