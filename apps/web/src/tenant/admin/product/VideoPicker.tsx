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
    <div className="rounded-xl border border-line bg-soft px-4 py-3.5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold">Vídeo do prato</p>
          <p className="text-sm text-muted">Opcional. Até {MAX_VIDEO_S} segundos, sem som. Aparece antes das fotos no cardápio.</p>
        </div>
        {!video && (
          <Button type="button" onClick={() => input.current?.click()} disabled={reading} className="min-h-11 shrink-0">
            <Upload className="size-4" aria-hidden /> {reading ? 'Lendo…' : 'Escolher vídeo'}
          </Button>
        )}
      </div>
      <input ref={input} type="file" accept="video/mp4,video/quicktime" className="sr-only" tabIndex={-1} aria-hidden
        onChange={(e) => { void accept(e.target.files?.[0]); e.target.value = '' }} />
      {video && (
        <div className="mt-3 flex items-center gap-3">
          <video src={video.url} muted loop playsInline autoPlay className="h-28 w-[63px] shrink-0 rounded-lg bg-black object-cover" aria-label="Prévia do vídeo do prato" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="flex items-center gap-1.5 font-medium"><Film className="size-4 text-muted" aria-hidden />
              {video.durationMs != null ? `${(video.durationMs / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s` : 'Vídeo'} · {mb(video.bytes)} MB
            </p>
            <p className="text-muted">{video.file ? 'Vai ser enviado ao salvar.' : 'Já está no cardápio.'}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button type="button" onClick={() => input.current?.click()} className="min-h-10">Trocar vídeo</Button>
              <Button type="button" onClick={() => { setProblem(null); onChange(null) }} className="min-h-10"><Trash2 className="size-4" aria-hidden /> Tirar vídeo</Button>
            </div>
          </div>
        </div>
      )}
      {problem && <p role="alert" className="mt-3 rounded-lg bg-bad-soft px-3 py-2 text-sm font-medium text-bad">{problem}</p>}
    </div>
  )
}
