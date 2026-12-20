/**
 * Painel direito (imagem 1): Notificações, Registro geral e Funcionários em destaque. "Ver todas" e "Ver todos" abrem uma gaveta ao lado,
 * com a lista inteira e rolagem própria, sem sair da página. Os dados vêm de useFeeds (só o que o sistema já sabe, nada inventado).
 * Fechado, este componente nem existe (a AppShell não o desenha) e nada é buscado.
 */
import { Activity, ArrowRight, Bell, Users, X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { timeAgo } from '../../../lib/format'
import { cx } from '../../../panel/ui'
import type { TenantInfo } from '../../types'
import { Initial, personRole } from '../kit'
import { useActivity, type FeedItem, type FeedTone, type useNotifications } from './useFeeds'

export type Drawer = 'notificacoes' | 'registro' | null

const TONE: Record<FeedTone, string> = { ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn', bad: 'bg-bad-soft text-bad', info: 'bg-info-soft text-info', neutral: 'bg-soft text-muted' }

/** O que pede ação ganha fundo e contorno na cor do aviso (vermelho ou âmbar); o resto fica discreto. */
const URGENT: Partial<Record<FeedTone, string>> = { bad: 'bg-bad-soft/70 ring-1 ring-inset ring-bad/35', warn: 'bg-warn-soft/70 ring-1 ring-inset ring-warn/35' }

function FeedRow({ item }: { item: FeedItem }) {
  const inner = (
    <>
      <span aria-hidden className={cx('grid size-9 shrink-0 place-items-center rounded-full', TONE[item.tone])}><item.icon className="size-[17px]" strokeWidth={1.9} /></span>
      <span className="min-w-0 flex-1 leading-snug">
        <span className="block text-[14px] font-medium">{item.title}</span>
        {item.detail && <span className="block truncate text-[13px] text-muted">{item.detail}</span>}
        {item.at && <span className="block text-[12.5px] text-muted">{timeAgo(item.at)}</span>}
      </span>
    </>
  )
  const cls = cx('flex items-start gap-3 rounded-xl px-2 py-2.5', URGENT[item.tone])
  return (
    <li className={item.tone === 'bad' || item.tone === 'warn' ? 'py-0.5' : undefined}>
      {item.to ? <Link to={item.to} className={cx(cls, 'transition hover:brightness-110')}>{inner}</Link> : <div className={cls}>{inner}</div>}
    </li>
  )
}

function Section({ title, icon: Icon, onSeeAll, seeAll, badge, children }: { title: string; icon: typeof Bell; onSeeAll?: () => void; seeAll?: string; badge?: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="flex items-center gap-2 text-[16px] font-semibold"><Icon className="size-[17px] text-muted" strokeWidth={1.75} aria-hidden />{title}{!!badge && <span className="grid min-w-5 place-items-center rounded-full bg-bad px-1.5 text-xs font-bold leading-5 text-white" aria-label={`${badge} ${badge === 1 ? 'aviso urgente' : 'avisos urgentes'}`}>{badge}</span>}</h2>
        {onSeeAll && <button type="button" onClick={onSeeAll} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-muted transition hover:text-ink">{seeAll} <ArrowRight className="size-3.5" aria-hidden /></button>}
      </div>
      {children}
    </section>
  )
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="rounded-xl px-3 py-5 text-center text-[13.5px] text-muted">{children}</p>

export function RightRail({ tenant, notifications: n, drawer, setDrawer }: { tenant: TenantInfo; notifications: ReturnType<typeof useNotifications>; drawer: Drawer; setDrawer: (d: Drawer) => void }) {
  const f = useActivity(tenant)
  return (
    <>
      {/* Largura fixa: em tela grande fica ao lado do conteúdo; em tela média abre por cima, como uma gaveta. */}
      <aside aria-label="Painel lateral" className="fixed inset-y-0 right-0 z-40 w-[320px] max-w-[88vw] space-y-6 overflow-y-auto border-l border-line bg-page px-4 pb-8 pt-5 shadow-[var(--adm-shadow-lg)] xl:sticky xl:top-0 xl:z-auto xl:h-dvh xl:max-w-none xl:shadow-none print:hidden">
        {n.allowed && (
          <Section title="Notificações" icon={Bell} onSeeAll={() => setDrawer('notificacoes')} seeAll="Ver todas" badge={n.urgent}>
            <div className="ui-card max-h-[340px] overflow-y-auto rounded-2xl p-1.5">
              {n.items.length ? <ul>{n.items.slice(0, 6).map((i) => <FeedRow key={i.id} item={i} />)}</ul> : <Quiet>{n.loaded ? 'Nenhum aviso por enquanto. Tudo em ordem.' : 'Carregando…'}</Quiet>}
            </div>
          </Section>
        )}
        {f.allowed.activity && (
          <Section title="Registro geral" icon={Activity} onSeeAll={() => setDrawer('registro')} seeAll="Ver todos">
            <div className="max-h-[300px] overflow-y-auto rounded-2xl p-1">
              {f.activity.length ? <ul>{f.activity.slice(0, 5).map((i) => <FeedRow key={i.id} item={i} />)}</ul> : <Quiet>{f.loaded ? 'Nada registrado neste mês ainda.' : 'Carregando…'}</Quiet>}
            </div>
          </Section>
        )}
        {f.allowed.staff && (
          <Section title="Funcionários em destaque" icon={Users}>
            <div className="rounded-2xl p-1">
              {f.staff.length ? (
                <ul>
                  {f.staff.slice(0, 6).map((u) => (
                    <li key={u.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                      <Initial name={u.name} className="size-9 text-sm" />
                      <span className="min-w-0 leading-tight"><span className="block truncate text-[14px] font-medium">{u.name}</span><span className="block text-[12.5px] text-muted">{personRole(u)}</span></span>
                    </li>
                  ))}
                </ul>
              ) : <Quiet>Nenhum funcionário ativo.</Quiet>}
              <p className="px-3 pb-2 pt-1 text-[12.5px] text-muted">O ranking com ouro, prata e bronze chega em breve.</p>
            </div>
          </Section>
        )}
        {!n.allowed && !f.allowed.activity && !f.allowed.staff && <Quiet>Aqui aparecem os avisos e o que aconteceu na casa, de acordo com o que o seu cargo pode ver.</Quiet>}
      </aside>

      {drawer === 'registro' && <ListDrawer kind="registro" items={f.activity} onClose={() => setDrawer(null)} besideRail />}
    </>
  )
}

/** A lista completa, ao lado do painel direito. Esc ou o X fecham; rola sozinha. */
export function ListDrawer({ kind, items, onClose, besideRail }: { kind: Exclude<Drawer, null>; items: FeedItem[]; onClose: () => void; /** Painel direito aberto: a gaveta fica ao lado dele; senão, encostada na borda. */ besideRail: boolean }) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const title = kind === 'notificacoes' ? 'Todas as notificações' : 'Registro geral'
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <section role="dialog" aria-label={title} className={cx('tp-drawer fixed inset-y-0 z-40 flex w-[380px] flex-col border-l border-line bg-card shadow-[var(--adm-shadow-lg)] print:hidden', besideRail ? 'right-[min(320px,88vw)] max-w-[calc(100vw-min(320px,88vw))]' : 'right-0 max-w-[100vw]')}>
      <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <h2 className="text-[17px] font-semibold">{title}</h2>
        <button ref={closeRef} type="button" onClick={onClose} aria-label={`Fechar: ${title}`} className="grid size-11 place-items-center rounded-xl text-muted transition hover:bg-soft hover:text-ink"><X className="size-[19px]" aria-hidden /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {items.length ? <ul>{items.map((n) => <FeedRow key={n.id} item={n} />)}</ul> : <Quiet>Nada por aqui ainda.</Quiet>}
      </div>
    </section>
  )
}
