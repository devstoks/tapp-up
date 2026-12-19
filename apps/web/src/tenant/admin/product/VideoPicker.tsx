import { Film, Trash2, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../../../panel/ui'

/** Vídeo do prato no rascunho: o que está no servidor (id) ou um arquivo escolhido agora (file). */
export type DVideo = { id?: string; url: string; file?: File; durationMs: number | null; bytes: number } | null

export const MAX_VIDEO_MB = 40
export const MAX_VIDEO_S = 15

/** Lê a duração do vídeo no próprio navegador (sem enviar nada). */
function readDuration(url: string): Promise<number | null> {
  return new Promise((ok) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.muted = true
    const done = (n: number | null) => { v.removeAttribute('src'); v.load(); ok(n) }
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : null)
    v.onerror = () => done(null)
    v.src = url
  })
}

const mb = (b: number) => (b / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })

/**
 * "Vídeo do prato": um por produto, até 15 s. Confere tamanho e duração aqui mesmo; o formato (H.264) o servidor confere
 * ao salvar e explica o que fazer se vier em HEVC (iPhone em "Alta eficiência").
 */
export default function VideoPicker({ video, onChange }: { video: DVideo; onChange: (v: DVideo) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const madeUrl = useRef<string | null>(null)
  useEffect(() => () => { if (madeUrl.current) URL.revokeObjectURL(madeUrl.current) }, [])

  async function accept(file: File | undefined) {
    if (!file) return
    setProblem(null)
    if (file.type && !/^video\/(mp4|quicktime)$/.test(file.type)) return setProblem('Envie um vídeo MP4 ou MOV (o formato da câmera do celular).')
    if (file.size > MAX_VIDEO_MB * 1024 * 1024) return setProblem(`O vídeo tem ${mb(file.size)} MB. O limite é ${MAX_VIDEO_MB} MB: grave em 1080p (não em 4K).`)
    setReading(true)
    const url = URL.createObjectURL(file)
    const ms = await readDuration(url)
    setReading(false)
    if (ms != null && ms > MAX_VIDEO_S * 1000 + 500) {
      URL.revokeObjectURL(url)
      return setProblem(`O vídeo tem ${Math.round(ms / 1000)} segundos. O limite é ${MAX_VIDEO_S}: corte no próprio celular e escolha de novo.`)
    }
    if (madeUrl.current) URL.revokeObjectURL(madeUrl.current)
    madeUrl.current = url
    onChange({ url, file, durationMs: ms, bytes: file.size })
  }

  return (
    <div>
      <p className="mb-1.5 text-[15px] font-semibold">Vídeo do produto <span className="font-normal text-muted">(opcional)</span></p>
      {!video ? (
        <button
          type="button" onClick={() => input.current?.click()} disabled={reading}
          className="flex min-h-[72px] w-full items-center gap-3.5 rounded-2xl border-2 border-dashed border-edge bg-soft/40 px-4 text-left transition hover:border-brand hover:bg-soft disabled:cursor-wait disabled:opacity-60"
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"><Upload className="size-5" aria-hidden /></span>
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold">{reading ? 'Lendo o vídeo…' : 'Clique para adicionar um vídeo'}</span>
            <span className="block text-sm text-muted">MP4 ou MOV · até {MAX_VIDEO_S} segundos · máx. {MAX_VIDEO_MB} MB · sem som · aparece antes das fotos</span>
          </span>
        </button>
      ) : (
        <div className="flex items-center gap-3 rounded-2xl border border-line bg-soft/40 p-3">
          <video src={video.url} muted loop playsInline autoPlay className="h-24 w-[54px] shrink-0 rounded-lg bg-black object-cover" aria-label="Prévia do vídeo do prato" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="flex items-center gap-1.5 font-medium"><Film className="size-4 text-muted" aria-hidden />
              {video.durationMs != null ? `${(video.durationMs / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s` : 'Vídeo'} · {mb(video.bytes)} MB
            </p>
            <p className="text-muted">{video.file ? 'Vai ser enviado ao salvar.' : 'Já está no cardápio.'}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button type="button" small onClick={() => input.current?.click()}>Trocar vídeo</Button>
              <Button type="button" small onClick={() => { setProblem(null); onChange(null) }}><Trash2 className="size-4" aria-hidden /> Tirar vídeo</Button>
            </div>
          </div>
        </div>
      )}
      <input ref={input} type="file" accept="video/mp4,video/quicktime" className="sr-only" tabIndex={-1} aria-hidden
        onChange={(e) => { void accept(e.target.files?.[0]); e.target.value = '' }} />
      {problem && <p role="alert" className="mt-3 rounded-lg bg-bad-soft px-3 py-2 text-sm font-medium text-bad">{problem}</p>}
    </div>
  )
}
