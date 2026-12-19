import { Film, Image as ImageIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from '../../../panel/ui'
import { PhoneFrame, ROW_B, ROW_H } from './PhoneFrame'
import type { DVideo } from './VideoPicker'

export type PreviewMode = 'foto' | 'video'

/** A chave "Foto | Vídeo" embaixo do celular: o cliente vê o vídeo antes das fotos, então a pessoa confere os dois. */
export function ModeToggle({ mode, onChange }: { mode: PreviewMode; onChange: (m: PreviewMode) => void }) {
  return (
    <div role="group" aria-label="O que mostrar no celular" className="inline-flex rounded-full bg-soft p-1 ring-1 ring-line">
      {([['foto', 'Foto', ImageIcon], ['video', 'Vídeo', Film]] as const).map(([m, label, Icon]) => (
        <button
          key={m} type="button" aria-pressed={mode === m} onClick={() => onChange(m)}
          className={cx('inline-flex min-h-9 items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold transition', mode === m ? 'bg-accent-soft text-accent-ink ring-1 ring-brand/40' : 'text-muted hover:text-ink')}
        ><Icon className="size-4" aria-hidden />{label}</button>
      ))}
    </div>
  )
}

/** O celular da prévia mostrando o vídeo do prato (mudo, em laço), com o texto do Feed por cima. Sem vídeo, explica onde escolher. */
export function VideoStage({ video, phone, overlay, bottom, slider }: { video: DVideo; phone: { w: number; h: number }; overlay: ReactNode; bottom: ReactNode; slider: number }) {
  return (
    <div className="flex items-stretch justify-center gap-3" style={{ height: phone.h + ROW_H + ROW_B }}>
      <div className="flex flex-col items-center" style={{ width: phone.w }}>
        <div className="shrink-0" style={{ height: ROW_H }} />
        <PhoneFrame w={phone.w} h={phone.h}>
          <div className="absolute inset-0 overflow-hidden bg-gradient-to-br from-[#4a2a12] via-[#2a1a0e] to-[#150e08]">
            {video ? (
              <video key={video.url} src={video.url} muted loop playsInline autoPlay aria-label="Prévia do vídeo do produto" className="absolute inset-0 size-full object-cover" />
            ) : (
              <div className="absolute inset-0 grid place-items-center px-[10cqw] text-center text-white/85">
                <span className="flex flex-col items-center gap-[3cqw]">
                  <span className="grid size-[16cqw] place-items-center rounded-full border-2 border-dashed border-white/60"><Film className="size-[7cqw]" aria-hidden /></span>
                  <span className="text-[4cqw] font-semibold">Ainda sem vídeo</span>
                  <span className="text-[3.2cqw] leading-snug text-white/65">Escolha o vídeo em “Vídeo do produto”, no formulário.</span>
                </span>
              </div>
            )}
          </div>
          {overlay}
        </PhoneFrame>
        <div className="flex shrink-0 flex-col items-center justify-center gap-1.5" style={{ height: ROW_B }}>
          {bottom}
          <p className="max-w-full truncate rounded-full bg-ink/75 px-3 py-1 text-center text-[12.5px] font-medium leading-tight text-white">{video ? 'O vídeo toca antes das fotos' : 'Vídeo opcional · até 15 s'}</p>
        </div>
      </div>
      <div style={{ width: slider }} aria-hidden />
    </div>
  )
}
