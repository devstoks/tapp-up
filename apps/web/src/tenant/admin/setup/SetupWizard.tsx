/**
 * Assistente de primeiros passos: a primeira pessoa (o dono) passa por telas curtas, uma coisa por vez, e a casa fica pronta:
 * Wi-Fi (se o recurso está ligado), link de avaliação do Google (idem), logo e banner, cor da loja (com o celular de prévia ao lado),
 * equipe, mesas e cardápio. Cada passo é opcional ("Pular por agora") e o que foi feito fica salvo na hora, então fechar no meio não perde nada.
 * No fim vem o convite para o passeio ("vamos entender o fluxo de trabalho").
 */
import { ArrowLeft, ArrowRight, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, errMsg } from '../../../lib/api'
import { MenuPreview, MiniPreview, presetOf } from '../../../lib/brandUi'
import { useLoad } from '../../../lib/hooks'
import { Button, ErrorBox } from '../../../panel/ui'
import type { CompanyMe, TenantInfo } from '../../types'
import { BrandMark, useCompanyBrand } from '../brandTheme'
import type { Brand, Identity, Settings } from '../staff/types'
import { BrandStep, ColorsStep, DoneStep, GoogleStep, IntroStep, MenuStep, TablesStep, TeamStep, WifiStep, type Ctx, type MenuChoice } from './SetupSteps'
import type { AddedPerson, Onboarding, StepId } from './types'

const TITLE: Record<StepId, (c: Ctx) => string> = {
  intro: (c) => `Vamos deixar a ${c.companyName} pronta`,
  wifi: () => 'Wi-Fi para os clientes',
  google: () => 'Avaliações no Google',
  brand: () => 'A marca da sua loja',
  colors: () => 'Qual cor combina com a sua loja?',
  team: () => 'Quem trabalha com você?',
  tables: () => 'Quantas mesas a casa tem?',
  menu: () => 'Como você quer começar o cardápio?',
  done: (c) => `Tudo pronto, ${c.firstName}!`,
}

export default function SetupWizard({ tenant, user, data, onFinish }: { tenant: TenantInfo; user: CompanyMe; data: Onboarding; onFinish: (next: 'tour' | 'panel') => Promise<unknown> }) {
  const { setColors } = useCompanyBrand()
  const brandCtx = useCompanyBrand()
  const brand = useLoad(() => api<{ brand: Brand }>('/tenant/admin/brand'), [])
  const settings = useLoad(() => api<{ settings: Settings; identity: Identity }>('/tenant/admin/settings'), [])

  const steps = useMemo<StepId[]>(() => ['intro', ...(data.features.wifi ? ['wifi' as const] : []), ...(data.features.reviews ? ['google' as const] : []), 'brand', 'colors', 'team', 'tables', 'menu', 'done'], [data.features])
  const [i, setI] = useState(0)
  const step = steps[i]!
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)

  const [wifiName, setWifiName] = useState('')
  const [wifiPass, setWifiPass] = useState('')
  const [google, setGoogle] = useState('')
  const [savedPresetId, setSavedPresetId] = useState(data.identity.presetId)
  const [presetId, setPresetId] = useState(data.identity.presetId)
  const [people, setPeople] = useState<AddedPerson[]>([])
  const [existingTables, setExistingTables] = useState(data.progress.tables)
  const [tables, setTables] = useState(Math.max(data.progress.tables, 8))
  const [menuChoice, setMenuChoice] = useState<MenuChoice | null>('sample')
  const [nicheKey, setNicheKey] = useState(data.identity.niche?.key ?? data.niches[0]?.key ?? '')
  const [menuProducts, setMenuProducts] = useState(data.progress.products)

  // Preenche com o que a empresa já tinha (assistente reaberto, ou uma parte feita antes).
  const filled = useRef(false)
  useEffect(() => {
    const s = settings.data?.settings
    if (!s || filled.current) return
    filled.current = true
    setWifiName(s.wifiName ?? ''); setWifiPass(s.wifiPassword ?? ''); setGoogle(s.googleReviewUrl ?? '')
  }, [settings.data])

  const logoUrl = brand.data?.brand.logo?.url ?? null
  const bannerUrl = brand.data?.brand.banner?.url ?? null
  async function reloadBrand() {
    const r = await brand.reload()
    brandCtx.setLogoUrl(r?.brand.logo?.url ?? null) // o logo do menu lateral acompanha
  }

  const ctx: Ctx = {
    data, companyName: tenant.name, firstName: user.name.split(' ')[0] ?? user.name,
    wifiName, setWifiName, wifiPass, setWifiPass, google, setGoogle,
    logoUrl, bannerUrl, reloadBrand,
    presets: data.identity.presets, presetId, setPresetId, savedPresetId,
    people, addPerson: (p) => setPeople((l) => [...l, p]),
    tables, setTables, existingTables, menuChoice, setMenuChoice, nicheKey, setNicheKey, menuProducts,
  }

  // Cada passo grava o que preencheu ao continuar. Se não preencheu nada, só segue.
  async function commit() {
    const put = (body: object) => api('/tenant/admin/settings', { method: 'PUT', body })
    if (step === 'wifi') {
      if (wifiPass.trim() && !wifiName.trim()) throw new Error('Informe o nome da rede junto com a senha.')
      if (wifiName.trim() !== (settings.data?.settings.wifiName ?? '') || wifiPass !== (settings.data?.settings.wifiPassword ?? '')) await put({ wifiName: wifiName.trim(), wifiPassword: wifiPass })
    } else if (step === 'google') {
      if (google.trim() !== (settings.data?.settings.googleReviewUrl ?? '')) await put({ googleReviewUrl: google.trim() })
    } else if (step === 'colors') {
      if (presetId !== savedPresetId) {
        const r = await api<{ identity: Identity }>('/tenant/admin/settings', { method: 'PUT', body: { brandPreset: presetId } })
        const p = data.identity.presets.find((x) => x.id === r.identity.presetId)
        if (p) setColors({ presetId: p.id, main: p.main, deep: p.deep, soft: p.soft })
        setSavedPresetId(r.identity.presetId)
      }
    } else if (step === 'tables') {
      if (tables > existingTables) {
        await api('/tenant/admin/tables', { method: 'POST', body: { from: 1, to: tables } })
        setExistingTables(tables)
      }
    } else if (step === 'menu') {
      if (menuChoice === 'sample' && data.progress.products === 0 && data.progress.categories === 0 && menuProducts === 0) {
        const r = await api<{ categories: number; products: number }>('/tenant/admin/onboarding/sample-menu', { method: 'POST', body: { niche: nicheKey } })
        setMenuProducts(r.products)
      }
    }
  }

  async function next() {
    setBusy(true)
    setError(null)
    try {
      await commit()
      setI((n) => Math.min(steps.length - 1, n + 1))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  const skip = () => { setError(null); setI((n) => Math.min(steps.length - 1, n + 1)) }
  const back = () => { setError(null); setI((n) => Math.max(0, n - 1)) }

  // Chegou no fim: a casa está configurada (some o assistente nas próximas vezes).
  const completed = useRef(false)
  useEffect(() => {
    if (step === 'done' && !completed.current) { completed.current = true; void api('/tenant/admin/onboarding/complete', { method: 'POST' }).catch(() => { completed.current = false }) }
  }, [step])

  async function finish(to: 'tour' | 'panel') {
    setBusy(true)
    try {
      await api('/tenant/admin/onboarding/complete', { method: 'POST' })
      await onFinish(to)
    } catch (e) {
      setError(errMsg(e))
      setBusy(false)
    }
  }

  // A cada passo: volta ao topo e leva o foco para o título (quem usa leitor de tela ouve o passo novo).
  const heading = useRef<HTMLHeadingElement>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => { root.current?.scrollTo({ top: 0 }); heading.current?.focus() }, [step])

  const preset = presetOf(data.identity.presets, step === 'colors' ? presetId : savedPresetId)
  const showPreview = step === 'brand' || step === 'colors'
  const optional = step !== 'intro' && step !== 'done'
  const primaryLabel =
    step === 'intro' ? 'Começar'
    : step === 'tables' ? (tables > existingTables ? `Criar ${existingTables > 0 ? 'as que faltam' : `${tables} ${tables === 1 ? 'mesa' : 'mesas'}`}` : 'Continuar')
    : step === 'menu' ? (menuChoice === 'sample' && menuProducts === 0 && data.progress.products === 0 ? 'Criar o cardápio de exemplo' : 'Continuar')
    : step === 'team' && people.length === 0 ? 'Continuar sem adicionar'
    : 'Continuar'
  const total = steps.length - 2 // sem a boas-vindas e o final

  return (
    <div ref={root} role="dialog" aria-modal="true" aria-labelledby="fr-title" className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-page">
      <header className="sticky top-0 z-10 shrink-0 bg-page">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-4 py-3 md:px-8">
          <BrandMark name={tenant.name} className="size-10 !rounded-xl" />
          <p className="min-w-0 flex-1 truncate text-[17px] font-bold">{tenant.name}</p>
          {step !== 'intro' && step !== 'done' && <p className="whitespace-nowrap text-sm font-semibold text-muted">Passo {i} de {total}</p>}
          <button type="button" onClick={() => setLeaving(true)} aria-label="Sair do assistente" className="grid size-11 place-items-center rounded-xl text-muted hover:bg-soft hover:text-ink"><X className="size-5" aria-hidden /></button>
        </div>
        {showPreview && (
          <div className="mx-auto w-full max-w-5xl px-4 pt-3 md:px-8 lg:hidden">
            <MiniPreview name={tenant.name} preset={preset} niche={data.identity.niche} logoSrc={logoUrl} bannerSrc={bannerUrl} />
          </div>
        )}
        <div className="mx-auto mt-3 h-1.5 w-full max-w-5xl px-4 md:px-8" role="progressbar" aria-label="Andamento" aria-valuemin={0} aria-valuemax={steps.length - 1} aria-valuenow={i}>
          <div className="h-full overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-accent-ink transition-all duration-300" style={{ width: `${(i / (steps.length - 1)) * 100}%` }} /></div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-5xl flex-1 content-start gap-8 px-4 pb-6 pt-8 md:px-8 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-12">
        <section className="min-w-0" aria-live="polite">
          <h1 id="fr-title" ref={heading} tabIndex={-1} style={{ outline: "none" }} className="text-[32px] font-bold leading-[1.1] tracking-tight md:text-[40px]">{TITLE[step](ctx)}</h1>
          {step === 'intro' && <IntroStep c={ctx} total={total} />}
          {step === 'wifi' && <WifiStep c={ctx} />}
          {step === 'google' && <GoogleStep c={ctx} />}
          {step === 'brand' && <BrandStep c={ctx} />}
          {step === 'colors' && <ColorsStep c={ctx} />}
          {step === 'team' && <TeamStep c={ctx} />}
          {step === 'tables' && <TablesStep c={ctx} />}
          {step === 'menu' && <MenuStep c={ctx} />}
          {step === 'done' && <DoneStep c={ctx} />}
          {error && <div className="mt-5 max-w-xl"><ErrorBox message={error} /></div>}
        </section>
        {showPreview && (
          <aside aria-label="Prévia" className="hidden lg:sticky lg:top-28 lg:block lg:self-start">
            <p className="mb-3 text-center text-sm font-semibold text-muted">Assim fica o cardápio do cliente</p>
            <MenuPreview name={tenant.name} preset={preset} niche={data.identity.niche} logoSrc={logoUrl} bannerSrc={bannerUrl} className="max-w-[300px]" />
          </aside>
        )}
      </main>

      <footer className="sticky bottom-0 z-10 shrink-0 border-t border-line bg-page">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 px-4 py-3 md:px-8">
          {i > 0 ? <Button variant="ghost" onClick={back} disabled={busy} aria-label="Voltar" className={step === 'done' ? 'max-sm:hidden' : ''}><ArrowLeft className="size-4" aria-hidden /> <span className="max-sm:hidden">Voltar</span></Button> : <span />}
          {step !== 'done' ? (
            <div className="flex items-center justify-end gap-1.5 sm:gap-2">
              {optional && <Button variant="ghost" onClick={skip} disabled={busy}>Pular<span className="max-sm:hidden"> por agora</span></Button>}
              <Button variant="dark" onClick={() => void next()} loading={busy} className="!min-h-12 !px-6">{primaryLabel} <ArrowRight className="size-4" aria-hidden /></Button>
            </div>
          ) : (
            <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
              <Button onClick={() => void finish('panel')} disabled={busy}>Ir direto para o painel</Button>
              <Button variant="dark" onClick={() => void finish('tour')} loading={busy} className="!min-h-12 !px-6">Vamos entender o fluxo de trabalho <ArrowRight className="size-4" aria-hidden /></Button>
            </div>
          )}
        </div>
      </footer>

      {leaving && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-ink/45 p-4" role="alertdialog" aria-modal="true" aria-labelledby="fr-leave">
          <div className="w-full max-w-md rounded-3xl bg-card p-6 shadow-[var(--adm-shadow-lg)]">
            <h2 id="fr-leave" className="text-xl font-bold">Sair do assistente?</h2>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">Tudo o que você já preencheu está salvo. Dá para configurar o resto quando quiser, em <b className="text-ink">Ajustes</b>, <b className="text-ink">Mesas e QR</b> e <b className="text-ink">Cardápio</b>.</p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button onClick={() => setLeaving(false)}>Continuar configurando</Button>
              <Button variant="dark" loading={busy} onClick={() => void finish('panel')}>Sair</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
