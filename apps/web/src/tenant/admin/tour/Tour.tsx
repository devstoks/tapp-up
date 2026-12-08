/**
 * "Vamos entender o fluxo de trabalho": um passeio simulado, por cargo, que mostra um turno inteiro com pedidos de mentira
 * (pedido chegando com som e aviso, cozinha, conta, Pix, caixa...) e explica o PORQUÊ de cada aviso.
 *
 * Nada aqui fala com a API de pedidos, mesas ou caixa: as telas leem só o roteiro (`script.ts`). Ao terminar não há o que apagar,
 * mas a tela de "Apagando os pedidos de teste" existe de propósito: quem nunca usou um sistema assim precisa ouvir que a loja
 * continua do jeito que configurou. Único efeito real: marcar o passeio como visto (para não abrir sozinho de novo).
 */
import { ArrowLeft, ArrowRight, Bell, Volume2, VolumeX, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../lib/api'
import type { NicheInfo } from '../../../lib/types'
import { Button, cx, useToast } from '../../../panel/ui'
import type { CompanyRole, TenantInfo } from '../../types'
import { useCompanyAuth } from '../auth'
import { BrandMark } from '../brandTheme'
import { IconSquare, Initial } from '../kit'
import { playDing, unlockSound } from '../staff/sound'
import { READY_TEXT, buildSteps, makeSample, type Page, type Target, type TourRole } from './script'
import { MENU, PAGES, SCREEN } from './Sim'

type Stage = 'intro' | 'tour' | 'ready' | 'cleaning'

export default function Tour({ tenant, role, firstTime, niche, onClose }: { tenant: TenantInfo; role: CompanyRole; firstTime: boolean; niche: NicheInfo | null; onClose: () => void }) {
  const toast = useToast()
  const { user } = useCompanyAuth()
  const isOwner = role === 'OWNER'
  const [who, setWho] = useState<TourRole>(isOwner ? 'owner' : 'staff')
  const [stage, setStage] = useState<Stage>('intro')
  const [idx, setIdx] = useState(0)
  const [sound, setSound] = useState(true)
  /** null = ainda não tentamos; false = este aparelho não deixou tocar. */
  const [soundOk, setSoundOk] = useState<boolean | null>(null)
  const [nudge, setNudge] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [progress, setProgress] = useState(0)

  const sample = useMemo(() => makeSample(niche?.items), [niche])
  const steps = useMemo(() => buildSteps(who, sample), [who, sample])
  const step = steps[Math.min(idx, steps.length - 1)]!
  const inTour = stage === 'tour'
  const target: Target | null = inTour ? step.target ?? null : null
  const snap = step.snap
  const page: Page = step.page

  const timers = useRef<number[]>([])
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), [])
  const heading = useRef<HTMLHeadingElement>(null)
  const main = useRef<HTMLDivElement>(null)

  // A cada passo: o título do passo recebe o foco (quem usa leitor de tela ouve o que mudou) e a tela rola até o que está destacado.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    if (stage !== 'tour') return
    const t = window.setTimeout(() => {
      const el = main.current?.querySelector('.tour-hl, [data-tour-new]')
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (el) el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' })
      else main.current?.scrollTo({ top: 0 })
    }, 60)
    return () => window.clearTimeout(t)
  }, [stage, idx, who])

  // Esc pergunta se quer sair (e fecha a pergunta se ela já está aberta).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setLeaving((v) => !v) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const markSeen = () => { if (firstTime) void api('/tenant/admin/tutorial/seen', { method: 'POST' }).catch(() => {}) }
  const leave = () => { markSeen(); onClose() }

  const start = (r: TourRole) => {
    setWho(r); setIdx(0); setNudge(false); setStage('tour')
    void unlockSound().then(setSoundOk) // dentro do clique: é isso que libera o som do navegador
  }
  const go = (n: number) => {
    const nx = Math.max(0, Math.min(steps.length - 1, n))
    setIdx(nx); setNudge(false)
    const d = steps[nx]!.ding
    if (nx > idx && d && sound) playDing(d === 'urgent')
  }
  const advance = () => (idx >= steps.length - 1 ? (setNudge(false), setStage('ready')) : go(idx + 1))
  const back = () => (idx > 0 ? go(idx - 1) : setStage('intro'))
  const nudgeNow = () => setNudge(true)
  const act = { target, hit: (t: Target) => (target === t ? advance() : nudgeNow()), nudge: nudgeNow }

  const hear = async () => {
    const ok = await unlockSound()
    setSoundOk(ok)
    if (ok) playDing(step.ding === 'urgent')
  }
  const toggleSound = () => {
    const on = !sound
    setSound(on)
    if (on) void unlockSound().then(setSoundOk)
  }
  const finish = () => {
    setStage('cleaning'); setProgress(0)
    timers.current.push(window.setTimeout(() => setProgress(100), 60))
    timers.current.push(window.setTimeout(() => {
      markSeen()
      toast('Tutorial concluído. Os pedidos de teste foram descartados e a loja está do jeito que você configurou.')
      onClose()
    }, 1600))
  }

  const name = user?.name ?? (who === 'owner' ? 'Dono' : 'Equipe')
  const roleLabel = who === 'owner' ? 'Dono' : 'Equipe'
  const badge = snap.badge
  const bell = snap.toast ? 1 : 0
  const overlay = stage !== 'tour'

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="tour-title" className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-page lg:flex-row">
      <div inert={overlay} aria-hidden={overlay || undefined} className="contents">
        {/* Menu lateral (só computador e tablet deitado) */}
        <aside className="hidden h-full w-60 shrink-0 flex-col px-3 lg:flex" aria-label="Menu do tutorial">
          <div className="flex shrink-0 items-center gap-3 px-2 pb-3 pt-4">
            <BrandMark name={tenant.name} className="size-11" />
            <div className="min-w-0 flex-1 leading-tight"><p className="truncate text-[17px] font-bold">{tenant.name}</p><p className="flex items-center gap-1.5 text-sm font-semibold text-ok"><span className="size-2 rounded-full bg-dot-ok" aria-hidden />Ao vivo</p></div>
          </div>
          <nav className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-2">
            {MENU[who].map((g, n) => (
              <div key={g.title ?? n}>
                {g.title && <p className="mb-0.5 px-2.5 text-[12px] font-bold uppercase tracking-wider text-muted">{g.title}</p>}
                <ul>
                  {g.pages.map((p) => {
                    const on = p === page
                    const P = PAGES[p]
                    return (
                      <li key={p}>
                        <button type="button" onClick={() => (on ? undefined : nudgeNow())} aria-current={on ? 'page' : undefined} className={cx('flex min-h-11 w-full items-center gap-3 rounded-2xl px-2 py-0.5 text-left text-[15px] font-semibold transition', on ? 'bg-card shadow-[var(--adm-shadow)]' : 'hover:bg-white/60')}>
                          <IconSquare icon={P.icon} tone={P.tone} active={on} className="size-9" />
                          <span className="min-w-0 flex-1 truncate">{P.label}</span>
                          {p === 'cozinha' && badge > 0 && <span className="grid min-w-6 place-items-center rounded-full bg-accent px-2 text-xs font-bold leading-6 text-ink" aria-label={`${badge} pedido novo`}>{badge}</span>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </nav>
          <div className="shrink-0 pb-4 pt-3">
            <div className="flex items-center gap-3 rounded-2xl bg-card p-2 shadow-[var(--adm-shadow)]">
              <Initial name={name} className="size-10 text-base" />
              <span className="min-w-0 leading-tight"><span className="block truncate text-[15px] font-semibold">{name}</span><span className="block text-[13px] text-muted">{roleLabel}</span></span>
            </div>
          </div>
        </aside>

        {/* Tela de mentira */}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <p className="shrink-0 bg-accent-ink px-4 py-1.5 text-center text-[13px] font-semibold text-white">Tutorial: tudo aqui é de mentira · {step.time}</p>
          <header className="flex shrink-0 items-center gap-1 px-4 py-2 md:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 lg:hidden"><BrandMark name={tenant.name} className="size-10 !rounded-xl" /><p className="truncate text-[17px] font-bold">{tenant.name}</p></div>
            <div className="hidden flex-1 lg:block" />
            <button type="button" onClick={toggleSound} aria-pressed={sound} aria-label={sound ? 'Som ligado. Tocar para desligar' : 'Som desligado. Tocar para ligar'} className="grid size-11 place-items-center rounded-xl text-ink hover:bg-white/70">
              {sound ? <Volume2 className="size-5" aria-hidden /> : <VolumeX className="size-5 text-muted" aria-hidden />}
            </button>
            <button type="button" onClick={nudgeNow} aria-label={bell ? 'Notificações: 1 nova' : 'Notificações: nenhuma nova'} className="relative grid size-11 place-items-center rounded-xl text-ink hover:bg-white/70">
              <Bell className="size-5" aria-hidden />
              {bell > 0 && <span className="absolute right-1.5 top-1.5 grid size-4 place-items-center rounded-full bg-bad text-[10px] font-bold text-white" aria-hidden>{bell}</span>}
            </button>
            <button type="button" onClick={() => setLeaving(true)} aria-label="Sair do tutorial" className="grid size-11 place-items-center rounded-xl text-muted hover:bg-white/70 hover:text-ink"><X className="size-5" aria-hidden /></button>
          </header>
          <nav aria-label="Telas" className="flex shrink-0 gap-2 overflow-x-auto px-4 pb-2 lg:hidden">
            {MENU[who].flatMap((g) => g.pages).map((p) => {
              const on = p === page
              return (
                <button key={p} type="button" onClick={() => (on ? undefined : nudgeNow())} aria-current={on ? 'page' : undefined} className={cx('flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 text-[15px] font-semibold', on ? 'bg-ink text-white' : 'bg-card text-ink shadow-[var(--adm-shadow)]')}>
                  {PAGES[p].label.replace('Visão do dia', 'Hoje')}
                  {p === 'cozinha' && badge > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-accent px-1 text-[11px] font-bold leading-5 text-ink" aria-label={`${badge} pedido novo`}>{badge}</span>}
                </button>
              )
            })}
          </nav>

          {/* Os três avisos de "pedido novo": o som (botão abaixo), esta notificação e o número no menu Cozinha.
              No celular entra no fluxo (para não cobrir a mesa que a pessoa precisa tocar); no computador fica no canto. */}
          <div className="pointer-events-none shrink-0 px-4 md:px-6 lg:absolute lg:right-4 lg:top-[100px] lg:z-10 lg:w-[320px] lg:px-0" role="status" aria-live="polite">
            {snap.toast && (
              <div className="pointer-events-auto mb-2 flex items-center gap-3 rounded-2xl bg-card p-3.5 shadow-[var(--adm-shadow-lg)] ring-1 ring-line lg:mb-0">
                <span aria-hidden className={cx('grid size-10 shrink-0 place-items-center rounded-xl', snap.toast === 'conta' ? 'bg-warn-soft text-warn' : 'bg-accent-soft text-accent-ink')}><Bell className="size-5" /></span>
                <span className="min-w-0 leading-tight">
                  <span className="block text-[15px] font-bold">{snap.toast === 'conta' ? 'Mesa 5 pediu a conta' : 'Pedido novo'}</span>
                  <span className="block text-[14px] text-muted">{snap.toast === 'conta' ? 'Toque na mesa para cobrar' : 'Mesa 5 · 3 itens'}</span>
                </span>
              </div>
            )}
          </div>

          <div ref={main} id="tour-main" className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-2 md:px-6 lg:px-8">
            <div className="@container">{SCREEN[page]({ s: sample, snap, act })}</div>
          </div>

        </div>

        {/* Quem explica: à direita no computador, embaixo no celular */}
        {inTour && (
          <aside aria-label="Tutorial" className="flex max-h-[54dvh] shrink-0 flex-col border-t-2 border-accent-ink bg-card shadow-[0_-12px_30px_rgba(0,0,0,0.06)] lg:max-h-none lg:w-[360px] lg:border-l-2 lg:border-t-0 lg:shadow-none">
            <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4 max-lg:pb-9 max-lg:[mask-image:linear-gradient(to_bottom,#000_calc(100%-28px),transparent)] sm:p-5">
              <span className="inline-flex min-h-8 items-center rounded-full bg-accent-ink px-3.5 text-[14px] font-semibold text-white">Tutorial {who === 'owner' ? 'do Dono' : 'da Equipe'} · passo {idx + 1} de {steps.length}</span>
              <div className="flex gap-1" aria-hidden>{steps.map((_, i) => <span key={i} className={cx('h-1.5 flex-1 rounded-full', i <= idx ? 'bg-accent-ink' : 'bg-line')} />)}</div>
              <h2 id="tour-title" ref={heading} tabIndex={-1} style={{ outline: 'none' }} className="text-[24px] font-bold leading-[1.15] tracking-tight lg:text-[26px]">{step.title}</h2>
              <p className="text-[16px] leading-relaxed lg:text-[17px]">{step.text}</p>
              {step.why && (
                <div className="rounded-2xl bg-accent-soft p-3.5">
                  <p className="text-[15px] font-bold text-accent-ink">Por que isso acontece?</p>
                  <p className="mt-1 text-[15px] leading-relaxed">{step.why}</p>
                </div>
              )}
              {step.sound && (
                <>
                  <Button variant="secondary" onClick={() => void hear()} className="!min-h-12 w-full"><Volume2 className="size-5" aria-hidden /> Ouvir o som do aviso</Button>
                  {soundOk === false && <p className="text-[14px] leading-snug text-muted">Este aparelho não deixou tocar o som agora. Na loja, ligue o som em Cozinha. O aviso na tela aparece do mesmo jeito.</p>}
                </>
              )}
              {nudge && <p role="status" className="rounded-xl bg-warn-soft px-3.5 py-2.5 text-[14px] font-semibold leading-snug text-warn">{target ? 'Quase! Neste passo o certo é tocar no item destacado.' : 'Neste tutorial o menu segue o roteiro. Use o botão grande para avançar.'}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-2 border-t border-line p-3 sm:p-4">
              <Button variant="secondary" onClick={back} aria-label="Voltar" className="!min-h-12 !px-4"><ArrowLeft className="size-4" aria-hidden /><span className="max-sm:hidden">Voltar</span></Button>
              <Button variant="dark" onClick={advance} className="!min-h-12 min-w-0 flex-1 !px-4 !text-[16px] !font-bold">{step.next} <ArrowRight className="size-4 shrink-0" aria-hidden /></Button>
            </div>
          </aside>
        )}
      </div>

      {/* Telas de abertura, de fim e de "apagando" por cima da tela de mentira */}
      {overlay && (
        <div className="absolute inset-0 z-20 grid place-items-center overflow-y-auto bg-page/75 p-4 backdrop-blur-md sm:p-6">
          <div className="w-full max-w-3xl rounded-[28px] bg-card p-6 shadow-[var(--adm-shadow-lg)] sm:p-10">
            {stage === 'intro' && (
              <div className="space-y-6">
                <div className="space-y-3">
                  <h1 id="tour-title" ref={heading} tabIndex={-1} style={{ outline: 'none' }} className="text-[30px] font-bold leading-[1.1] tracking-tight sm:text-[38px]">Vamos entender o fluxo de trabalho</h1>
                  <p className="text-[17px] leading-relaxed sm:text-[18px]">Vou simular um turno com pedidos de mentira, para você ver o que acontece em cada tela e por quê. Nada do que você tocar aqui fica salvo.{isOwner && ' Quem vai usar o painel?'}</p>
                </div>
                <div className="flex flex-wrap gap-3.5">
                  {isOwner && (
                    <button type="button" onClick={() => start('owner')} className="flex min-w-[240px] flex-1 flex-col items-start gap-1.5 rounded-3xl border-2 border-accent-ink bg-accent-soft p-5 text-left">
                      <span className="text-[22px] font-bold">Eu sou o dono</span>
                      <span className="text-[15px] leading-snug">Hoje, Salão, Cozinha, Caixa, Cardápio e Estoque. Uns 4 minutos.</span>
                    </button>
                  )}
                  <button type="button" onClick={() => start('staff')} className={cx('flex min-w-[240px] flex-1 flex-col items-start gap-1.5 rounded-3xl p-5 text-left', isOwner ? 'border-2 border-transparent bg-soft' : 'border-2 border-accent-ink bg-accent-soft')}>
                    <span className="text-[22px] font-bold">{isOwner ? 'Sou da equipe' : 'Começar o tutorial'}</span>
                    <span className="text-[15px] leading-snug">{isOwner ? 'Garçom, cozinha ou caixa: Cozinha e Salão. Uns 2 minutos.' : 'Cozinha e Salão, do pedido novo até o pagamento. Uns 2 minutos.'}</span>
                  </button>
                </div>
                <div className="flex justify-end"><Button variant="ghost" onClick={leave}>Agora não</Button></div>
              </div>
            )}
            {stage === 'ready' && (
              <div className="space-y-6">
                <div className="space-y-3">
                  <h1 id="tour-title" ref={heading} tabIndex={-1} style={{ outline: 'none' }} className="text-[30px] font-bold leading-[1.1] tracking-tight sm:text-[38px]">Pronto para começar?</h1>
                  <p className="text-[17px] leading-relaxed sm:text-[18px]">{READY_TEXT[who]}</p>
                  <p className="text-[16px] leading-relaxed text-muted">Ao tocar em <b className="text-ink">Estou pronto</b>, os pedidos e os valores de teste somem. Nada do que você tocou foi salvo: a loja fica exatamente como você configurou, com mesas livres e o cardápio e a equipe do jeito que você deixou.</p>
                </div>
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button variant="secondary" onClick={() => { setIdx(0); setStage('intro') }} className="!min-h-12">Ver o tutorial de novo</Button>
                  <Button variant="dark" onClick={finish} className="!min-h-12 !px-6 !font-bold">Estou pronto, vamos começar <ArrowRight className="size-4" aria-hidden /></Button>
                </div>
              </div>
            )}
            {stage === 'cleaning' && (
              <div className="space-y-5 py-4" role="status">
                <h1 id="tour-title" ref={heading} tabIndex={-1} style={{ outline: 'none' }} className="text-[28px] font-bold leading-tight tracking-tight sm:text-[34px]">Apagando os pedidos de teste</h1>
                <div className="h-2 overflow-hidden rounded-full bg-line" aria-hidden><div className="h-full rounded-full bg-accent-ink" style={{ width: `${progress}%`, transition: 'width 1.4s ease-out' }} /></div>
                <p className="text-[16px] text-muted">Só um instante. Os dados que você configurou ficam.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {leaving && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-ink/45 p-4" role="alertdialog" aria-modal="true" aria-labelledby="tour-leave">
          <div className="w-full max-w-md rounded-3xl bg-card p-6 shadow-[var(--adm-shadow-lg)]">
            <h2 id="tour-leave" className="text-xl font-bold">Sair do tutorial?</h2>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">Dá para rever quando quiser, em <b className="text-ink">Ajustes</b>. Nada do que você tocou aqui foi salvo.</p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={leave}>Sair do tutorial</Button>
              <Button variant="dark" autoFocus onClick={() => setLeaving(false)}>Continuar</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
