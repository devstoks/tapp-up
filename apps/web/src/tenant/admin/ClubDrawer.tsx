/**
 * Carrossel do Clube de fidelidade (Vitrine → Clube): as fotos que passam no topo do Clube, no Perfil do cliente (até 8).
 * Duas formas de pôr uma foto: escolher uma que a casa JÁ tem (produto, banner, categoria, foto da loja: não gasta espaço novo)
 * ou enviar uma nova (gasta espaço: a tela mostra quanto vai ocupar e quanto sobra ANTES de enviar).
 */
import { ArrowDown, ArrowUp, Check, HardDrive, ImagePlus, Images, Loader2, Trash2, TriangleAlert, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { api, apiUpload, errMsg } from '../../lib/api'
import { bytesLabel } from '../../lib/format'
import { useLoad, useObjectUrl } from '../../lib/hooks'
import { mediaAt } from '../../lib/media'
import { CROP, CropDialog } from '../../panel/CropDialog'
import { Badge, Button, ErrorBox, Modal, Spinner, useToast, cx } from '../../panel/ui'
import { ClubCarousel } from '../customer/ClubCarousel'

type ClubImage = { id: string; url: string; bytes: number; owned: boolean; label: string }
type LibraryImage = { fileId: string; url: string; bytes: number; label: string; kind: string }
export type ClubData = { max: number; images: ClubImage[]; library: LibraryImage[]; storage: { usedBytes: number; quotaBytes: number } }

/** Barra de espaço da casa: muda de cor perto do limite. */
export function StorageBar({ used, quota, extra = 0 }: { used: number; quota: number; extra?: number }) {
  const pct = quota > 0 ? Math.min(100, (used / quota) * 100) : 0
  const after = quota > 0 ? Math.min(100, ((used + extra) / quota) * 100) : 0
  const tone = after >= 95 ? 'var(--color-bad)' : after >= 80 ? 'var(--color-warn)' : 'var(--color-ok)'
  return (
    <div role="img" aria-label={`Espaço usado: ${bytesLabel(used)} de ${bytesLabel(quota)}`}>
      <div className="relative h-2 overflow-hidden rounded-full bg-soft">
        {extra > 0 && <span className="absolute inset-y-0 left-0 rounded-full opacity-45" style={{ width: `${after}%`, background: tone }} />}
        <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: tone }} />
      </div>
    </div>
  )
}

export function ClubDrawer({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const toast = useToast()
  const q = useLoad(() => api<ClubData>('/tenant/admin/vitrine/club'), [])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cropFile, setCropFile] = useState<File | null>(null)
  const [blob, setBlob] = useState<Blob | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const preview = useObjectUrl(blob)
  const d = q.data

  async function act(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key)
    setError(null)
    try {
      await fn()
      await q.reload()
      onChanged()
      if (ok) toast(ok)
      return true
    } catch (e) {
      setError(errMsg(e))
      return false
    } finally {
      setBusy(null)
    }
  }

  if (!d) {
    return (
      <Modal side title="Carrossel do Clube" onClose={onClose} dirty={false}>
        {q.error ? <ErrorBox message={q.error} onRetry={() => void q.reload()} /> : <Spinner />}
      </Modal>
    )
  }

  const { images, library, max, storage } = d
  const full = images.length >= max
  const left = Math.max(0, storage.quotaBytes - storage.usedBytes)
  const sizeNew = blob?.size ?? 0
  const fits = sizeNew <= left
  const move = (i: number, dir: -1 | 1) => {
    const ids = images.map((x) => x.id)
    const j = i + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
    void act('order', () => api('/tenant/admin/vitrine/club/order', { method: 'PUT', body: { ids } }))
  }

  return (
    <Modal side title="Carrossel do Clube" onClose={onClose} dirty={false} badge={<Badge tone={images.length ? 'ok' : 'neutral'}>{images.length} de {max}</Badge>}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Fechar</Button></div>}>
      <div className="space-y-5">
        <p className="text-sm text-muted">Estas fotos passam no topo do Clube de fidelidade, no Perfil do cliente. Sem nenhuma, o Clube aparece só com o cartão de carimbos.</p>

        <section aria-label="Espaço da casa" className="rounded-2xl border border-line bg-soft/60 p-3.5">
          <div className="mb-2 flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-2 font-semibold"><HardDrive className="size-4 text-muted" aria-hidden /> Espaço de armazenamento</span>
            <span className="text-muted" data-testid="club-storage">{bytesLabel(storage.usedBytes)} de {bytesLabel(storage.quotaBytes)}</span>
          </div>
          <StorageBar used={storage.usedBytes} quota={storage.quotaBytes} />
          <p className="mt-2 text-xs text-muted">Sobram {bytesLabel(left)}. Fotos que a casa já tem (produtos, banners, categorias) podem ir para o carrossel sem gastar espaço novo.</p>
        </section>

        {images.length > 0 && (
          <section aria-label="Como aparece">
            <p className="mb-1.5 text-[15px] font-semibold">Como aparece no celular</p>
            <div className="mx-auto max-w-[340px]"><ClubCarousel images={images.map((x) => x.url)} label="Prévia do carrossel do Clube" /></div>
          </section>
        )}

        <section aria-label="Fotos do carrossel">
          <p className="mb-1.5 text-[15px] font-semibold">Fotos no carrossel</p>
          {images.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-edge px-4 py-5 text-center text-sm text-muted">Nenhuma foto ainda. Escolha uma que você já tem ou envie uma nova.</p>
          ) : (
            <ol className="space-y-2" data-testid="club-images">
              {images.map((x, i) => (
                <li key={x.id} className="flex items-center gap-3 rounded-2xl border border-line bg-soft/50 p-2">
                  <img src={mediaAt(x.url, 160)} alt="" className="h-12 w-[76px] shrink-0 rounded-xl object-cover" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold">{x.label}</p>
                    <p className="text-xs text-muted">{x.owned ? `Enviada para o Clube · ocupa ${bytesLabel(x.bytes)}` : 'Já cadastrada · não gasta espaço novo'}</p>
                  </div>
                  <div className="flex shrink-0 items-center">
                    <button type="button" onClick={() => move(i, -1)} disabled={i === 0 || !!busy} aria-label={`Subir ${x.label}`} className="rounded-lg p-2 text-muted hover:bg-soft disabled:opacity-30"><ArrowUp className="size-4" aria-hidden /></button>
                    <button type="button" onClick={() => move(i, 1)} disabled={i === images.length - 1 || !!busy} aria-label={`Descer ${x.label}`} className="rounded-lg p-2 text-muted hover:bg-soft disabled:opacity-30"><ArrowDown className="size-4" aria-hidden /></button>
                    <button type="button" disabled={!!busy} aria-label={`Tirar ${x.label} do carrossel`} className="rounded-lg p-2 text-bad hover:bg-bad-soft disabled:opacity-30"
                      onClick={() => void act(`rm:${x.id}`, () => api(`/tenant/admin/vitrine/club/${x.id}`, { method: 'DELETE' }), x.owned ? 'Foto apagada. O espaço voltou.' : 'Foto tirada do carrossel.')}>
                      {busy === `rm:${x.id}` ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />}
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          )}
          {images.some((x) => x.owned) && <p className="mt-1.5 text-xs text-muted">Tirar uma foto enviada para o Clube apaga o arquivo e devolve o espaço.</p>}
        </section>

        <section aria-label="Enviar foto nova" className="rounded-2xl border border-line p-3.5">
          <p className="flex items-center gap-2 text-[15px] font-semibold"><Upload className="size-4 text-muted" aria-hidden /> Enviar foto nova</p>
          {!blob ? (
            <>
              <p className="mt-1 text-xs text-muted">Qualquer foto serve: depois de escolher, você recorta no formato certo ({CROP.club.label}). Antes de enviar, mostramos quanto ela ocupa.</p>
              <Button small className="mt-2.5" type="button" disabled={full || !!busy} onClick={() => input.current?.click()} data-testid="club-upload"><ImagePlus className="size-4" aria-hidden /> Escolher e recortar</Button>
              {full && <p className="mt-1.5 text-xs text-warn">O carrossel já tem {max} fotos. Tire uma para pôr outra.</p>}
            </>
          ) : (
            <div className="mt-2.5 space-y-3" data-testid="club-confirm">
              {preview && <img src={preview} alt="Foto recortada" className="mx-auto aspect-[16/10] w-full max-w-[300px] rounded-xl object-cover" />}
              <dl className="grid grid-cols-3 gap-2 text-center text-sm">
                <div className="rounded-xl bg-soft px-2 py-2"><dt className="text-xs text-muted">Esta foto</dt><dd className="font-bold">{bytesLabel(sizeNew)}</dd></div>
                <div className="rounded-xl bg-soft px-2 py-2"><dt className="text-xs text-muted">Em uso</dt><dd className="font-bold">{bytesLabel(storage.usedBytes)}</dd></div>
                <div className="rounded-xl bg-soft px-2 py-2"><dt className="text-xs text-muted">Vai sobrar</dt><dd className={cx('font-bold', !fits && 'text-bad')}>{fits ? bytesLabel(left - sizeNew) : '0 B'}</dd></div>
              </dl>
              <StorageBar used={storage.usedBytes} quota={storage.quotaBytes} extra={sizeNew} />
              {!fits
                ? <p className="flex items-start gap-2 rounded-xl bg-bad-soft px-3 py-2 text-sm text-bad"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> Não cabe: faltam {bytesLabel(sizeNew - left)}. Apague fotos que não usa mais ou fale com a UPVO para aumentar o espaço.</p>
                : (storage.usedBytes + sizeNew) / storage.quotaBytes >= 0.8
                  ? <p className="flex items-start gap-2 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> Depois desta foto, o espaço da casa passa de 80%.</p>
                  : <p className="flex items-start gap-2 text-sm text-muted"><Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden /> Cabe com folga.</p>}
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" disabled={busy === 'up'} onClick={() => setBlob(null)}>Cancelar</Button>
                <Button type="button" variant="primary" disabled={!fits} loading={busy === 'up'} data-testid="club-send"
                  onClick={() => void act('up', () => apiUpload('/tenant/admin/vitrine/club/image', blob, 'PUT'), 'Foto adicionada ao carrossel.').then((ok) => { if (ok) setBlob(null) })}>Enviar e usar</Button>
              </div>
            </div>
          )}
        </section>

        <section aria-label="Fotos que a casa já tem">
          <p className="mb-1 flex items-center gap-2 text-[15px] font-semibold"><Images className="size-4 text-muted" aria-hidden /> Escolher uma que a casa já tem</p>
          <p className="mb-2 text-xs text-muted">Não gasta espaço novo. Toque na foto para pôr no carrossel.</p>
          {library.length === 0 ? <p className="text-sm text-muted">Nenhuma outra foto cadastrada ainda.</p> : (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" data-testid="club-library">
              {library.map((f) => (
                <li key={f.fileId}>
                  <button type="button" disabled={full || !!busy} onClick={() => void act(`pick:${f.fileId}`, () => api('/tenant/admin/vitrine/club/pick', { method: 'POST', body: { fileId: f.fileId } }), 'Foto no carrossel.')}
                    aria-label={`Usar ${f.label} no carrossel`} className="group relative block aspect-[4/3] w-full overflow-hidden rounded-xl border border-line bg-soft transition hover:border-edge disabled:opacity-40">
                    <img src={mediaAt(f.url, 160)} alt="" loading="lazy" className="size-full object-cover" />
                    <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/75 to-transparent px-1.5 pb-1 pt-4 text-left text-[11px] font-semibold text-white">{f.label}</span>
                    {busy === `pick:${f.fileId}` && <span className="absolute inset-0 grid place-items-center bg-black/40"><Loader2 className="size-5 animate-spin text-white" aria-hidden /></span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {error && <ErrorBox message={error} />}
      </div>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setCropFile(f); e.target.value = '' }} />
      {cropFile && <CropDialog file={cropFile} spec={CROP.club} title="Recortar a foto do Clube" onCancel={() => setCropFile(null)} onDone={(b) => { setBlob(b); setCropFile(null) }} />}
    </Modal>
  )
}
