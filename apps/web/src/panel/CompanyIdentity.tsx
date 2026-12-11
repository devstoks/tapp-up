/**
 * Identidade da empresa no painel da UPVO: nicho, cor da marca, logo e banner, com a prévia do cardápio ao lado.
 * Nicho e cor só gravam quando a pessoa clica em "Salvar identidade". Logo e banner são enviados na hora (são arquivos,
 * e a API já os guarda assim que chegam); a tela diz isso ao lado de cada um.
 * A empresa muda a cor dela sozinha em Ajustes > Marca; nicho só a UPVO muda.
 */
import { ArrowLeft, ExternalLink, ImagePlus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, apiUpload, errMsg } from '../lib/api'
import { BannerBlock, LogoMark, MenuPreview, Swatch, presetOf } from '../lib/brandUi'
import { bytesLabel, tenantHost, tenantUrl } from '../lib/format'
import { CROP, CropDialog } from './CropDialog'
import { useLoad } from '../lib/hooks'
import type { CompanyDetail } from '../lib/types'
import { useAuth } from './auth'
import { Button, Card, ErrorBox, Spinner, cx, useToast } from './ui'

type Brand = CompanyDetail['brand']

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <Card className="!p-5 md:!p-6">
      <h2 className="text-xl font-bold">{title}</h2>
      <p className="mb-4 mt-1 text-sm text-muted">{hint}</p>
      {children}
    </Card>
  )
}

/** Escolhe um arquivo, prepara (reduz e tira os metadados) e envia na hora. */
function ImageSlot({ kind, companyId, file, canEdit, onChange }: { kind: 'logo' | 'banner'; companyId: string; file: Brand['logo']; canEdit: boolean; onChange: (b: Brand) => void }) {
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const label = kind === 'logo' ? 'logo' : 'banner'

  const [cropFile, setCropFile] = useState<File | null>(null)
  function pick(f: File | undefined) {
    if (f) setCropFile(f)
    if (input.current) input.current.value = ''
  }
  async function send(blob: Blob) {
    setCropFile(null)
    setBusy(true)
    try {
      const r = await apiUpload<{ brand: Brand }>(`/platform/companies/${companyId}/brand/${kind}`, blob)
      onChange(r.brand)
      toast(`${kind === 'logo' ? 'Logo enviado' : 'Banner enviado'}.`)
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }
  async function remove() {
    setBusy(true)
    try {
      onChange((await api<{ brand: Brand }>(`/platform/companies/${companyId}/brand/${kind}`, { method: 'DELETE' })).brand)
      toast(`${kind === 'logo' ? 'Logo removido' : 'Banner removido'}.`)
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label={`Escolher ${label}`} tabIndex={-1} onChange={(e) => void pick(e.target.files?.[0])} />
      {cropFile && <CropDialog file={cropFile} spec={kind === 'logo' ? CROP.logo : CROP.storePhoto} title={kind === 'logo' ? 'Recortar o logo' : 'Recortar a foto da loja'} onCancel={() => setCropFile(null)} onDone={(b) => send(b)} />}
      <Button type="button" loading={busy} disabled={!canEdit} onClick={() => input.current?.click()}><ImagePlus className="size-4" aria-hidden /> {file ? `Trocar ${label}` : `Enviar ${label}`}</Button>
      {file && <Button type="button" variant="ghost" disabled={busy || !canEdit} onClick={() => void remove()} aria-label={`Remover ${label}`}><Trash2 className="size-4" aria-hidden /> Remover</Button>}
      {file && <span className="text-sm text-muted">{bytesLabel(file.bytes)}</span>}
    </div>
  )
}

export default function CompanyIdentity() {
  const { id = '' } = useParams()
  const { meta, can } = useAuth()
  const toast = useToast()
  const { data, error, loading, reload } = useLoad(() => api<CompanyDetail>(`/platform/companies/${id}`), [id])
  const [niche, setNiche] = useState<string | null>(null)
  const [preset, setPreset] = useState('laranja')
  const [brand, setBrand] = useState<Brand | null>(null)
  const [saved, setSaved] = useState<{ niche: string | null; preset: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [own, setOwn] = useState<string | null>(null)

  useEffect(() => {
    if (!data) return
    setOwn(data.company.companyBrandPreset)
    setNiche(data.company.niche)
    setPreset(data.company.brandPreset)
    setBrand(data.brand)
    setSaved({ niche: data.company.niche, preset: data.company.brandPreset })
  }, [data])

  if (loading && !data) return <Spinner />
  if (error || !data || !meta || !brand) return <ErrorBox message={error ?? 'Sem dados.'} onRetry={() => void reload()} />
  const c = data.company
  const canWrite = can('companies.write')
  const p = presetOf(meta.brandPresets, preset)
  const n = meta.niches.find((x) => x.key === niche) ?? null
  const dirty = !!saved && (saved.niche !== niche || saved.preset !== preset)
  const host = tenantUrl(c.slug)
  const src = (f: Brand['logo']) => (f ? `${host}${f.path}` : null)

  async function save() {
    setBusy(true)
    try {
      await api(`/platform/companies/${id}`, { method: 'PATCH', body: { niche, brandPreset: preset } })
      setSaved({ niche, preset })
      toast(own ? 'Identidade salva. Atenção: a empresa tem cor própria, que continua valendo.' : 'Identidade salva. O painel e o cardápio da empresa já usam essas cores.')
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
    }
  }

  async function useUpvoColor() {
    setBusy(true)
    try {
      await api(`/platform/companies/${id}`, { method: 'PATCH', body: { niche, brandPreset: preset, clearCompanyBrandPreset: true } })
      setSaved({ niche, preset })
      setOwn(null)
      toast('Pronto: a empresa agora usa a cor da UPVO no painel e no cardápio.')
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  const ownP = own ? presetOf(meta.brandPresets, own) : null

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex min-w-0 items-center gap-3.5">
          <Link to={`/empresas/${id}`} aria-label={`Voltar para ${c.name}`} className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-white shadow-[0_1px_2px_rgba(23,21,31,.1)] hover:bg-[#f7f6fc]"><ArrowLeft className="size-5" aria-hidden /></Link>
          <LogoMark name={c.name} preset={p} src={src(brand.logo)} size={52} />
          <div className="min-w-0 leading-tight"><h1 className="truncate text-[26px] font-bold md:text-[30px]">{c.name}</h1><p className="text-[15px] text-muted">{tenantHost(c.slug)} · Identidade</p></div>
        </div>
        <a href={`${host}/admin`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-[14px] bg-brand px-4 text-[15px] font-semibold text-white hover:bg-brand-dark"><ExternalLink className="size-4" aria-hidden /> Abrir painel da empresa</a>
      </header>

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[1.5_1_460px] flex-col gap-5">
          <Section title="Nicho" hint="Define os exemplos de cardápio que a empresa pode criar com um clique. Só a UPVO muda o nicho.">
            <div className="flex flex-wrap gap-2.5" role="group" aria-label="Nicho">
              {meta.niches.map((x) => (
                <button
                  key={x.key} type="button" aria-pressed={niche === x.key} disabled={!canWrite} onClick={() => setNiche(x.key)}
                  className={cx('min-h-11 rounded-full border-2 px-[18px] text-[15px] font-semibold shadow-[0_1px_2px_rgba(23,21,31,.08)] transition disabled:opacity-60', niche === x.key ? 'border-brand bg-brand-soft text-brand-dark' : 'border-transparent bg-white text-ink hover:bg-[#f7f6fc]')}
                >{x.label}</button>
              ))}
            </div>
            {!niche && <p className="mt-3 text-sm text-muted">Ainda não definido. Sem nicho, a empresa escolhe o tipo do negócio ao criar o cardápio de exemplo.</p>}
          </Section>

          <Section title="Cores" hint={`Escolha um preset. A empresa troca quando quiser em Ajustes, na aba Marca. Agora: ${p.label}.`}>
            {ownP && (
              <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl bg-warn-soft p-4 text-sm text-warn">
                <span className="min-w-0 flex-1 basis-60">Esta empresa escolheu a própria cor (<b>{ownP.label}</b>) em Ajustes. Ela vale no painel e no cardápio, no lugar da cor que você escolher aqui.</span>
                <Button type="button" loading={busy} disabled={!canWrite} onClick={() => void useUpvoColor()}>Usar a cor da UPVO na empresa</Button>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4" role="group" aria-label="Cor da marca">
              {meta.brandPresets.map((x) => (
                <button
                  key={x.id} type="button" aria-pressed={preset === x.id} disabled={!canWrite} onClick={() => setPreset(x.id)}
                  className="flex min-h-12 items-center gap-2.5 rounded-2xl border-2 px-3 text-[15px] font-semibold shadow-[0_1px_2px_rgba(23,21,31,.08)] transition disabled:opacity-60"
                  style={{ borderColor: preset === x.id ? x.deep : 'transparent', background: preset === x.id ? x.soft : '#fff', color: '#17151f' }}
                ><Swatch preset={x} />{x.label}</button>
              ))}
            </div>
          </Section>

          <Section title="Logo e banner" hint="Aparecem no menu lateral do painel da empresa e no topo do cardápio. PNG, JPG ou WebP; a tela reduz o arquivo antes de enviar. O envio é imediato.">
            {!brand.editable ? (
              <p className="rounded-2xl bg-info-soft p-4 text-sm text-info">Esta empresa mora no servidor {c.server.name}, e os arquivos ficam lá. O dono envia o logo e o banner pelo próprio painel, em Ajustes, na aba Marca.</p>
            ) : (
              <div className="flex flex-col gap-5">
                <div className="flex flex-wrap items-center gap-4">
                  <LogoMark name={c.name} preset={p} src={src(brand.logo)} size={64} />
                  <div className="min-w-0 flex-1 basis-48 leading-tight"><p className="text-[15px] font-semibold">Logo</p><p className="mt-0.5 text-sm text-muted">Quadrado. Sem logo, o painel usa a inicial do nome.</p></div>
                  <ImageSlot kind="logo" companyId={id} file={brand.logo} canEdit={canWrite} onChange={setBrand} />
                </div>
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="min-w-0 flex-1 basis-48 leading-tight"><p className="text-[15px] font-semibold">Banner</p><p className="mt-0.5 text-sm text-muted">Faixa larga no topo do cardápio. Opcional.</p></div>
                    <ImageSlot kind="banner" companyId={id} file={brand.banner} canEdit={canWrite} onChange={setBrand} />
                  </div>
                  <BannerBlock preset={p} src={src(brand.banner)} height={110} radius={18} />
                </div>
              </div>
            )}
          </Section>
        </div>

        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-5 lg:sticky lg:top-4">
          <Card className="!p-5">
            <p className="mb-3 text-[15px] font-semibold">Prévia do cardápio do cliente</p>
            <MenuPreview name={c.name} preset={p} niche={n} logoSrc={src(brand.logo)} bannerSrc={src(brand.banner)} />
          </Card>
          {canWrite && (
            <Card className="!p-5">
              <Button variant="primary" className="w-full" loading={busy} disabled={!dirty} onClick={() => void save()}>Salvar identidade</Button>
              <p className="mt-2.5 text-center text-sm text-muted" role="status">{dirty ? 'Há mudanças de nicho ou cor sem salvar.' : 'Nicho e cor estão salvos.'}</p>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
