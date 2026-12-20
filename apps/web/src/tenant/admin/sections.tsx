/**
 * Páginas longas do painel em SEÇÕES coloridas e numeradas, com um índice fixo ao lado (computador) ou no topo (celular).
 * Usado em Ajustes, Maquininhas e Equipe e acessos: cartões grafite com o ícone de cada assunto e um índice para achar rápido.
 */
import { Undo2, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Button, cx } from '../../panel/ui'

/** Antes cada seção tinha uma cor própria. No Tappup a cor é uma só (azul/violeta); `tone` ficou só para não quebrar quem ainda passa. */
export type ToneKey = 'blue' | 'green' | 'orange' | 'pink' | 'purple' | 'teal'

export type SectionDef = { id: string; n: number; title: string; tone?: ToneKey; icon?: LucideIcon }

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
    <nav aria-label="Seções desta página" className="flex gap-1.5 overflow-x-auto pb-1 lg:sticky lg:top-6 lg:flex-col lg:overflow-visible lg:rounded-2xl lg:border lg:border-line lg:bg-card lg:p-2">
      {items.map((i) => {
        const on = active === i.id
        return (
          <a key={i.id} href={`#${i.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(i.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); setActive(i.id) }}
            aria-current={on ? 'true' : undefined}
            className={cx('flex min-h-11 shrink-0 items-center gap-2.5 rounded-xl px-2.5 text-[14px] font-semibold transition', on ? 'bg-accent-soft text-accent-ink' : 'text-muted hover:bg-soft hover:text-ink')}>
            <span className={cx('grid size-7 shrink-0 place-items-center rounded-lg text-[12px] font-bold', on ? 'text-[var(--tp-grad-ink)]' : 'bg-soft text-muted')} style={on ? { background: 'var(--tp-grad)' } : undefined}>{i.n}</span>
            <span className="whitespace-nowrap lg:whitespace-normal lg:leading-tight">{i.title}</span>
          </a>
        )
      })}
    </nav>
  )
}

/** Cartão de uma seção: grafite, contorno fino, cabeçalho com o ícone da seção e o título. Igual em Ajustes, Maquininhas e Equipe. */
export function SectionCard({ def, subtitle, children, actions }: { def: SectionDef; subtitle?: string; children: ReactNode; actions?: ReactNode }) {
  const Icon = def.icon
  return (
    <section id={def.id} aria-labelledby={`${def.id}-t`} className="ui-card scroll-mt-6 overflow-hidden rounded-3xl">
      <header className="flex flex-wrap items-center gap-3.5 border-b border-line px-4 py-4 md:px-6">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent-ink">
          {Icon ? <Icon className="size-[22px]" strokeWidth={1.8} /> : <span className="text-base font-bold">{def.n}</span>}
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <h2 id={`${def.id}-t`} className="text-[19px] font-bold leading-tight">{def.title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
        </div>
        {actions}
      </header>
      <div className="space-y-3 p-4 md:p-6">{children}</div>
    </section>
  )
}

/** Bloco interno de uma seção (campo, grupo de opções): um degrau mais claro que o cartão, para separar sem pesar. */
export const BLOCK = 'rounded-2xl border border-line bg-soft/40 p-4'

/** Uma linha de chave (liga/desliga) dentro de uma seção. */
export function ToggleRow({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-soft/40 px-4 py-3.5">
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
    <div role="status" className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-warn/40 bg-warn-soft px-4 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.12)]">
      <p className="min-w-0 flex-1 text-[15px] font-medium text-warn">{text}</p>
      <Button small type="button" onClick={onUndo}><Undo2 className="size-4" aria-hidden /> Desfazer</Button>
      <Button small type="button" variant="primary" loading={busy} onClick={onSave}>Salvar</Button>
    </div>
  )
}
