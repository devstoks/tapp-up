/** As telas do assistente de primeiros passos. Cada uma só desenha e preenche; quem grava na API é o SetupWizard, no "Continuar". */
import { Check, Copy, ImagePlus, Loader2, Minus, Plus, Trash2, UtensilsCrossed, Upload, Pencil } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { api, apiUpload, errMsg } from '../../../lib/api'
import { Swatch } from '../../../lib/brandUi'
import { CROP, CropDialog } from '../../../panel/CropDialog'
import { brl } from '../../../lib/format'
import type { BrandPreset, NicheInfo } from '../../../lib/types'
import { Button, ErrorBox, Field, Input, Select, cx, useToast } from '../../../panel/ui'
import { personRole } from '../kit'
import { PositionPicker, accessBody, type Access } from '../PositionPicker'
import type { AddedPerson, Onboarding } from './types'

export type MenuChoice = 'sample' | 'later'

/** Tudo que as telas leem e mudam. Fica no SetupWizard para sobreviver a "Voltar" e "Continuar". */
export type Ctx = {
  data: Onboarding
  firstName: string
  companyName: string
  wifiName: string; setWifiName: (v: string) => void
  wifiPass: string; setWifiPass: (v: string) => void
  google: string; setGoogle: (v: string) => void
  logoUrl: string | null; bannerUrl: string | null; reloadBrand: () => Promise<void>
  presets: BrandPreset[]; presetId: string; setPresetId: (v: string) => void; savedPresetId: string
  people: AddedPerson[]; addPerson: (p: AddedPerson) => void
  tables: number; setTables: (v: number) => void; existingTables: number
  menuChoice: MenuChoice | null; setMenuChoice: (v: MenuChoice) => void
  nicheKey: string; setNicheKey: (v: string) => void
  menuProducts: number
}

const Lead = ({ children }: { children: ReactNode }) => <p className="mt-2 max-w-xl text-lg leading-relaxed text-muted">{children}</p>
const Note = ({ children }: { children: ReactNode }) => <p className="rounded-2xl bg-soft px-4 py-3 text-[15px] leading-relaxed text-muted">{children}</p>

// ───────────── Boas-vindas ─────────────
export function IntroStep({ c, total }: { c: Ctx; total: number }) {
  return (
    <>
      <Lead>Olá, {c.firstName}! São {total} passos rápidos, uns 5 minutos. Você pode pular qualquer um e mexer depois em <b className="text-ink">Ajustes</b>: nada aqui é definitivo.</Lead>
      <ul className="mt-6 grid max-w-xl gap-2.5 text-[16px]">
        {['Wi-Fi e avaliações no Google', 'Logo e cores da loja', 'Equipe, mesas e cardápio'].map((t) => (
          <li key={t} className="flex items-center gap-3 rounded-2xl bg-card px-4 py-3 shadow-[var(--adm-shadow)]"><Check className="size-5 shrink-0 text-accent-ink" aria-hidden />{t}</li>
        ))}
      </ul>
    </>
  )
}

// ───────────── Wi-Fi ─────────────
export function WifiStep({ c }: { c: Ctx }) {
  return (
    <>
      <Lead>Quem sentar à mesa vê a rede e a senha na tela inicial do cardápio, com um botão para copiar. Assim ninguém precisa chamar o garçom para pedir.</Lead>
      <div className="mt-6 grid max-w-md gap-4">
        <Field label="Nome da rede (Wi-Fi)">{(id) => <Input id={id} value={c.wifiName} onChange={(e) => c.setWifiName(e.target.value)} maxLength={32} autoComplete="off" placeholder="Ex.: Casa_Clientes" />}</Field>
        <Field label="Senha" hint="Deixe em branco se a rede não tem senha.">{(id) => <Input id={id} value={c.wifiPass} onChange={(e) => c.setWifiPass(e.target.value)} maxLength={63} autoComplete="off" />}</Field>
      </div>
    </>
  )
}

// ───────────── Avaliação no Google ─────────────
export function GoogleStep({ c }: { c: Ctx }) {
  return (
    <>
      <Lead>Cliente feliz ganha um botão para avaliar a sua casa no Google. Cole aqui o link de avaliação.</Lead>
      <div className="mt-6 max-w-xl space-y-4">
        <Field label="Link para avaliar no Google" hint="Tem que começar com https://">{(id) => <Input id={id} value={c.google} onChange={(e) => c.setGoogle(e.target.value)} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="https://g.page/r/..." />}</Field>
        <details className="rounded-2xl bg-soft px-4 py-3 text-[15px] text-muted">
          <summary className="min-h-8 cursor-pointer font-semibold text-ink">Onde encontro esse link?</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 leading-relaxed">
            <li>Pesquise o nome da sua loja no Google.</li>
            <li>No perfil da empresa (o cartão que aparece à direita ou no topo), toque em <b className="text-ink">Pedir avaliações</b>.</li>
            <li>Copie o link e cole aqui.</li>
          </ol>
        </details>
      </div>
    </>
  )
}

// ───────────── Logo e banner ─────────────
export function BrandStep({ c }: { c: Ctx }) {
  const toast = useToast()
  const [busy, setBusy] = useState<'logo' | 'banner' | null>(null)
  const logoInput = useRef<HTMLInputElement>(null)
  const bannerInput = useRef<HTMLInputElement>(null)

  const [crop, setCrop] = useState<{ kind: 'logo' | 'banner'; file: File } | null>(null)
  function upload(kind: 'logo' | 'banner', files: FileList | null) {
    const file = files?.[0]
    if (file) setCrop({ kind, file })
    if (logoInput.current) logoInput.current.value = ''
    if (bannerInput.current) bannerInput.current.value = ''
  }
  async function send(kind: 'logo' | 'banner', blob: Blob) {
    setBusy(kind)
    setCrop(null)
    try {
      await apiUpload(`/tenant/admin/brand/${kind}`, blob)
      await c.reloadBrand()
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
    try { await api(`/tenant/admin/brand/${kind}`, { method: 'DELETE' }); await c.reloadBrand() } catch (e) { toast(errMsg(e), 'bad') } finally { setBusy(null) }
  }
  const row = (kind: 'logo' | 'banner', title: string, hint: string, url: string | null) => (
    <div className="flex flex-wrap items-center gap-4 rounded-3xl bg-card p-4 shadow-[var(--adm-shadow)]">
      {url ? <img src={url} alt="" className={kind === 'logo' ? 'size-20 rounded-[22px] object-cover' : 'h-20 w-36 rounded-2xl object-cover'} /> : (
        <span aria-hidden className={cx('grid place-items-center border-2 border-dashed border-edge text-muted', kind === 'logo' ? 'size-20 rounded-[22px]' : 'h-20 w-36 rounded-2xl')}><ImagePlus className="size-7" /></span>
      )}
      <div className="min-w-0 flex-1 space-y-2">
        <div><p className="text-[17px] font-semibold">{title}</p><p className="text-sm text-muted">{hint}</p></div>
        <div className="flex flex-wrap gap-2">
          <Button small onClick={() => (kind === 'logo' ? logoInput : bannerInput).current?.click()} disabled={!!busy}>
            {busy === kind ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />} {url ? 'Trocar' : `Enviar ${title.toLowerCase()}`}
          </Button>
          {url && <Button small variant="ghost" onClick={() => void remove(kind)} disabled={!!busy}><Trash2 className="size-4" aria-hidden /> Remover</Button>}
        </div>
      </div>
    </div>
  )
  return (
    <>
      <Lead>O logo aparece no menu do painel e no topo do cardápio. O banner é a foto larga da tela inicial. Sem eles, usamos a inicial do nome da loja.</Lead>
      <div className="mt-6 grid max-w-xl gap-3">
        {row('logo', 'Logo', 'Quadrado. Se não for, cortamos o centro.', c.logoUrl)}
        {row('banner', 'Banner', 'Foto larga da casa, de preferência deitada. É opcional.', c.bannerUrl)}
      </div>
      <input ref={logoInput} type="file" accept="image/*" hidden onChange={(e) => void upload('logo', e.target.files)} />
      <input ref={bannerInput} type="file" accept="image/*" hidden onChange={(e) => void upload('banner', e.target.files)} />
      {crop && <CropDialog file={crop.file} spec={crop.kind === 'logo' ? CROP.logo : CROP.storePhoto} title={crop.kind === 'logo' ? 'Recortar o logo' : 'Recortar a foto da loja'} onCancel={() => setCrop(null)} onDone={(b) => send(crop.kind, b)} />}
    </>
  )
}

// ───────────── Cores ─────────────
export function ColorsStep({ c }: { c: Ctx }) {
  const same = c.presetId === c.savedPresetId
  return (
    <>
      <Lead>Escolha a cor dos botões e destaques. A prévia mostra como o cardápio fica. {same ? 'Gostou da cor atual? É só continuar.' : 'A cor só vale quando você continuar.'}</Lead>
      <div role="radiogroup" aria-label="Cor da loja" className="mt-6 grid max-w-xl grid-cols-2 gap-2.5 sm:grid-cols-3">
        {c.presets.map((p) => {
          const on = p.id === c.presetId
          return (
            <button key={p.id} type="button" role="radio" aria-checked={on} onClick={() => c.setPresetId(p.id)}
              style={on ? { borderColor: p.deep, background: p.soft } : undefined}
              className={cx('flex min-h-14 items-center gap-3 rounded-2xl border-2 px-3.5 text-left text-base font-semibold transition', on ? '' : 'border-transparent bg-card shadow-[var(--adm-shadow)] hover:bg-soft')}>
              <Swatch preset={p} size={30} />
              <span className="min-w-0 flex-1 leading-tight">{p.label}{p.id === c.savedPresetId && <span className="block text-xs font-medium text-muted">atual</span>}</span>
              {on && <Check className="size-4 shrink-0" style={{ color: p.deep }} aria-hidden />}
            </button>
          )
        })}
      </div>
    </>
  )
}

// ───────────── Equipe ─────────────
export function TeamStep({ c }: { c: Ctx }) {
  const toast = useToast()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [access, setAccess] = useState<Access>({ role: 'STAFF', position: 'COUNTER' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function add() {
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ tempPassword: string }>('/tenant/admin/team', { method: 'POST', body: { name: name.trim(), email: email.trim(), ...accessBody(access) } })
      c.addPerson({ name: name.trim(), email: email.trim(), role: access.role, position: access.position, tempPassword: r.tempPassword })
      setName(''); setEmail(''); setAccess({ role: 'STAFF', position: 'COUNTER' })
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  const valid = name.trim().length >= 2 && /.+@.+\..+/.test(email.trim())
  return (
    <>
      <Lead>Crie o acesso de quem vai usar o painel e escolha o cargo: a cozinha vê só os pedidos chegando, o garçom cuida das mesas e o balcão recebe e envia. Cada pessoa entra com a própria senha. Se preferir, deixe para depois em <b className="text-ink">Equipe e PINs</b>.</Lead>

      {c.people.length > 0 && (
        <ul className="mt-6 grid max-w-xl gap-2.5" aria-label="Pessoas adicionadas">
          {c.people.map((p) => (
            <li key={p.email} className="rounded-2xl bg-ok-soft p-4">
              <p className="flex items-center gap-2 font-semibold text-ok"><Check className="size-4" aria-hidden /> {p.name} · {personRole(p)}</p>
              <p className="mt-1 text-sm text-ink/80">{p.email}. Passe esta senha temporária (ela só aparece agora; a pessoa troca no primeiro acesso):</p>
              <div className="mt-2 flex items-center gap-2 rounded-xl bg-white p-2.5">
                <code className="min-w-0 flex-1 break-all font-mono text-base">{p.tempPassword}</code>
                <Button small onClick={() => void navigator.clipboard.writeText(p.tempPassword).then(() => toast('Senha copiada.'))}><Copy className="size-4" aria-hidden /> Copiar</Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={(e) => { e.preventDefault(); if (valid) void add() }} className="mt-6 grid max-w-xl gap-4 rounded-3xl bg-card p-5 shadow-[var(--adm-shadow)]">
        <p className="text-[17px] font-semibold">{c.people.length ? 'Adicionar outra pessoa' : 'Adicionar uma pessoa'}</p>
        <Field label="Nome">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />}</Field>
        <Field label="E-mail" hint="É com ele que a pessoa entra.">{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoCapitalize="none" autoComplete="off" />}</Field>
        <PositionPicker value={access} onChange={setAccess} label="Qual é o cargo" />
        {error && <ErrorBox message={error} />}
        <div><Button type="submit" variant="dark" loading={busy} disabled={!valid}><Plus className="size-4" aria-hidden /> Criar acesso</Button></div>
      </form>
    </>
  )
}

// ───────────── Mesas ─────────────
export function TablesStep({ c }: { c: Ctx }) {
  const set = (n: number) => c.setTables(Math.max(1, Math.min(200, Math.round(n || 1))))
  return (
    <>
      <Lead>As mesas são numeradas de 1 até o número que você escolher. Cada uma ganha um QR Code próprio, que você imprime depois em <b className="text-ink">Mesas e QR</b>.</Lead>
      {c.existingTables > 0 && <div className="mt-5 max-w-xl"><Note>A casa já tem {c.existingTables} {c.existingTables === 1 ? 'mesa' : 'mesas'}. Se escolher um número maior, só as que faltam são criadas.</Note></div>}
      <div className="mt-6 flex items-center gap-4">
        <Button className="!size-14 !p-0" aria-label="Menos uma mesa" onClick={() => set(c.tables - 1)} disabled={c.tables <= 1}><Minus className="size-6" aria-hidden /></Button>
        <div className="text-center">
          <label htmlFor="mesas" className="sr-only">Quantidade de mesas</label>
          <input id="mesas" value={c.tables} onChange={(e) => set(Number(e.target.value.replace(/\D/g, '')))} inputMode="numeric" className="w-28 rounded-2xl border border-edge bg-card py-2 text-center text-[44px] font-bold leading-none outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-ink" />
          <p className="mt-1.5 text-sm text-muted">mesas</p>
        </div>
        <Button className="!size-14 !p-0" aria-label="Mais uma mesa" onClick={() => set(c.tables + 1)} disabled={c.tables >= 200}><Plus className="size-6" aria-hidden /></Button>
      </div>
      <div className="mt-5 flex flex-wrap gap-2" aria-label="Atalhos">
        {[4, 8, 12, 20, 30].map((n) => <button key={n} type="button" onClick={() => set(n)} className={cx('min-h-11 rounded-full px-4 text-[15px] font-semibold transition', c.tables === n ? 'bg-accent-ink text-white' : 'bg-card text-ink shadow-[var(--adm-shadow)] hover:bg-soft')}>{n}</button>)}
      </div>
    </>
  )
}

// ───────────── Cardápio ─────────────
export function MenuStep({ c }: { c: Ctx }) {
  const { products, categories } = c.data.progress
  const niche: NicheInfo | undefined = c.data.niches.find((n) => n.key === c.nicheKey)
  if (products > 0 || categories > 0) {
    return (
      <>
        <Lead>Seu cardápio já tem {products} {products === 1 ? 'produto' : 'produtos'}. Nada a fazer por aqui: continue, e depois ajuste tudo em <b className="text-ink">Cardápio</b>.</Lead>
      </>
    )
  }
  const opt = (id: MenuChoice, icon: ReactNode, title: string, text: string, extra?: ReactNode) => {
    const on = c.menuChoice === id
    return (
      <div className={cx('rounded-3xl border-2 bg-card p-4 transition', on ? 'border-accent-ink' : 'border-transparent shadow-[var(--adm-shadow)]')}>
        <button type="button" role="radio" aria-checked={on} onClick={() => c.setMenuChoice(id)} className="flex min-h-14 w-full items-start gap-3.5 text-left">
          <span aria-hidden className={cx('grid size-11 shrink-0 place-items-center rounded-xl', on ? 'bg-accent-ink text-white' : 'bg-accent-soft text-accent-ink')}>{icon}</span>
          <span className="min-w-0 flex-1"><span className="block text-[17px] font-semibold">{title}</span><span className="mt-0.5 block text-[15px] leading-snug text-muted">{text}</span></span>
          <span aria-hidden className={cx('mt-1 grid size-6 shrink-0 place-items-center rounded-full border-2', on ? 'border-accent-ink bg-accent-ink text-white' : 'border-edge')}>{on && <Check className="size-3.5" />}</span>
        </button>
        {on && extra}
      </div>
    )
  }
  return (
    <>
      <Lead>Um cardápio de exemplo ajuda a ver o sistema funcionando agora. Você troca nomes, preços e fotos depois.</Lead>
      <div role="radiogroup" aria-label="Como começar o cardápio" className="mt-6 grid max-w-xl gap-3">
        {opt('sample', <UtensilsCrossed className="size-6" strokeWidth={1.9} />, 'Usar um cardápio de exemplo', 'Criamos 3 categorias e 9 itens do tipo de negócio que você escolher.', (
          <div className="mt-3 space-y-3 border-t border-line pt-3">
            <Field label="Tipo de negócio">{(id) => <Select id={id} value={c.nicheKey} onChange={(e) => c.setNicheKey(e.target.value)}>{c.data.niches.map((n) => <option key={n.key} value={n.key}>{n.label}</option>)}</Select>}</Field>
            {niche && <p className="text-[15px] text-muted">Categorias: <b className="text-ink">{niche.categories.join(', ')}</b>. Itens como {niche.items.map((i) => `${i.name} (${brl(i.priceCents)})`).join(' e ')}.</p>}
          </div>
        ))}
        {opt('later', <Pencil className="size-6" strokeWidth={1.9} />, 'Montar do zero, depois', 'Em Cardápio você cadastra produto por produto ou importa de uma planilha.')}
      </div>
    </>
  )
}

// ───────────── Final ─────────────
export function DoneStep({ c }: { c: Ctx }) {
  const t = c.data.progress
  const items: { ok: boolean; label: string; later: string }[] = [
    ...(c.data.features.wifi ? [{ ok: !!c.wifiName.trim() || t.wifi, label: 'Wi-Fi na tela do cliente', later: 'em Ajustes' }] : []),
    ...(c.data.features.reviews ? [{ ok: !!c.google.trim() || t.googleReview, label: 'Link de avaliação no Google', later: 'em Ajustes' }] : []),
    { ok: !!c.logoUrl, label: 'Logo da loja', later: 'em Ajustes > Marca da loja' },
    { ok: true, label: `Cor ${c.presets.find((p) => p.id === c.savedPresetId)?.label ?? ''}`.trim(), later: '' },
    { ok: c.people.length > 0 || t.people > 1, label: c.people.length ? `${c.people.length} ${c.people.length === 1 ? 'pessoa' : 'pessoas'} na equipe` : 'Equipe', later: 'em Equipe e PINs' },
    { ok: c.existingTables > 0, label: `${c.existingTables} ${c.existingTables === 1 ? 'mesa' : 'mesas'}`, later: 'em Mesas e QR' },
    { ok: c.menuProducts > 0, label: c.menuProducts > 0 ? `Cardápio com ${c.menuProducts} produtos` : 'Cardápio', later: 'em Cardápio' },
  ]
  return (
    <>
      <Lead>Agora vamos <b className="text-ink">entender o fluxo de trabalho</b>: um passeio rápido, com pedidos simulados, para ver como a casa funciona no dia a dia. Nada do que você vir lá é de verdade, e no final tudo volta como estava.</Lead>
      <ul className="mt-6 grid max-w-xl gap-2" aria-label="Resumo">
        {items.map((i) => (
          <li key={i.label} className={cx('flex items-center gap-3 rounded-2xl px-4 py-3 text-[16px]', i.ok ? 'bg-card shadow-[var(--adm-shadow)]' : 'bg-soft text-muted')}>
            <span aria-hidden className={cx('grid size-6 shrink-0 place-items-center rounded-full', i.ok ? 'bg-ok text-white' : 'border-2 border-edge')}>{i.ok && <Check className="size-3.5" />}</span>
            <span className="min-w-0 flex-1 leading-tight"><span className="block font-medium">{i.label}</span>{!i.ok && <span className="block text-sm">fica para depois, {i.later}</span>}</span>
          </li>
        ))}
      </ul>
    </>
  )
}
