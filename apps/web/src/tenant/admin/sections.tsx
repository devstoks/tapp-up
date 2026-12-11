/**
 * Páginas longas do painel em SEÇÕES coloridas e numeradas, com um índice fixo ao lado (computador) ou no topo (celular).
 * Usado em Ajustes, Maquininhas e Equipe e acessos: cada assunto tem a sua cor, para bater o olho e achar.
 */
import { Undo2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Button, cx } from '../../panel/ui'

export type SectionTone = { main: string; soft: string; ink: string }
export const SECTION_TONES = {
  blue: { main: '#2F6FE4', soft: '#E7F0FF', ink: '#1D4FB0' },
  green: { main: '#1F9D55', soft: '#E3F6EA', ink: '#14693A' },
  orange: { main: '#E8730C', soft: '#FFF0E0', ink: '#9A4A06' },
  pink: { main: '#D6457A', soft: '#FCE8F0', ink: '#9C2453' },
  purple: { main: '#7A45D6', soft: '#F0E9FD', ink: '#53299B' },
  teal: { main: '#0F8A8A', soft: '#E0F4F3', ink: '#0B5F5F' },
} satisfies Record<string, SectionTone>
export type ToneKey = keyof typeof SECTION_TONES

export type SectionDef = { id: string; n: number; title: string; tone: ToneKey }

/** Índice das seções: fica parado ao lado enquanto a página rola, e marca a seção que está na tela. */
export function SectionIndex({ items }: { items: SectionDef[] }) {
  const [active, setActive] = useState(items[0]?.id)
  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter((x): x is HTMLElement => !!x)
    const io = new IntersectionObserver((entries) => {
      const seen = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
      if (seen[0]) setActive(seen[0].target.id)
    }, { rootMargin: '-10% 0px -60% 0px' })
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [items])
  return (
    <nav aria-label="Seções desta página" className="flex gap-2 overflow-x-auto pb-1 lg:sticky lg:top-6 lg:flex-col lg:overflow-visible">
      {items.map((i) => {
        const t = SECTION_TONES[i.tone]
        const on = active === i.id
        return (
          <a key={i.id} href={`#${i.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(i.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); setActive(i.id) }}
            aria-current={on ? 'true' : undefined}
            className={cx('flex min-h-11 shrink-0 items-center gap-2.5 rounded-xl px-2.5 text-[15px] font-semibold transition', on ? '' : 'text-muted hover:bg-soft hover:text-ink')}
            style={on ? { background: t.soft, color: t.ink } : undefined}>
            <span className="grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold text-white" style={{ background: on ? t.main : `${t.main}99` }}>{i.n}</span>
            <span className="whitespace-nowrap">{i.title}</span>
          </a>
        )
      })}
    </nav>
  )
}

export function SectionCard({ def, subtitle, children, actions }: { def: SectionDef; subtitle?: string; children: ReactNode; actions?: ReactNode }) {
  const t = SECTION_TONES[def.tone]
  return (
    <section id={def.id} aria-labelledby={`${def.id}-t`} className="scroll-mt-6 overflow-hidden rounded-3xl border-2 bg-card shadow-[0_2px_10px_rgba(40,25,10,0.05)]" style={{ borderColor: `${t.main}40` }}>
      <header className="flex flex-wrap items-center gap-3 px-4 py-3.5 md:px-5" style={{ background: t.soft, borderBottom: `2px solid ${t.main}2e` }}>
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-2xl text-lg font-bold text-white" style={{ background: t.main }}>{def.n}</span>
        <div className="min-w-0 flex-1 basis-48">
          <h2 id={`${def.id}-t`} className="font-display text-xl font-semibold leading-tight" style={{ color: t.ink }}>{def.title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
        </div>
        {actions}
      </header>
      <div className="space-y-3 p-4 md:p-5">{children}</div>
    </section>
  )
}

/** Uma linha de chave (liga/desliga) dentro de uma seção. */
export function ToggleRow({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-card px-4 py-3">
      <div className="min-w-0">
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="text-sm text-muted">{help}</p>
      </div>
      {children}
    </div>
  )
}

/** Barra "Falta salvar" de uma seção com campos de texto. */
export function UnsavedBar({ text, onUndo, onSave, busy }: { text: string; onUndo: () => void; onSave: () => void; busy?: boolean }) {
  return (
    <div role="status" className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-[#E8B04A] bg-[#FFF6E5] px-4 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.12)]">
      <p className="min-w-0 flex-1 text-[15px] font-medium text-[#6B4300]">{text}</p>
      <Button small type="button" onClick={onUndo}><Undo2 className="size-4" aria-hidden /> Desfazer</Button>
      <Button small type="button" variant="primary" loading={busy} onClick={onSave}>Salvar</Button>
    </div>
  )
}
