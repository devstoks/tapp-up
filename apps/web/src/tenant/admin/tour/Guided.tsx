/**
 * Tutorial guiado: um capítulo curto (3 passos) por ÁREA do painel. O tutorial de cada pessoa junta os capítulos das áreas que ela abre
 * (Equipe e acessos), na ordem do cargo. A tela escurece e só o lugar do passo fica aceso; passos "Faça você" só seguem quando a pessoa
 * toca no lugar aceso. Tudo roda numa simulação com dados de exemplo: nada fala com a API de pedidos, mesas ou caixa.
 * Ganhou uma área nova? O capítulo dela aparece sozinho: "Você ganhou acesso ao Balcão. Quer ver como funciona?".
 */
import { Check, ChevronLeft, Hand, Sparkles, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../lib/api'
import { Button, cx } from '../../../panel/ui'
import type { Area, StaffPosition } from '../../types'
import { ROLE_LABEL } from '../areaAccess'
import { chaptersFor, markDone } from './chapters'

// ───────────── Telas de exemplo (o que fica atrás da máscara) ─────────────

const T = (id: string) => ({ 'data-tour': id })
const pill = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold'

function Mock({ area, step }: { area: Area; step: number }) {
  switch (area) {
    case 'salao': {
      const st = (n: number) => (n === 5 ? (step >= 1 ? 'Aberta' : 'Livre') : n === 4 ? 'Pediu a conta' : [2, 6, 8, 11].includes(n) ? 'Aberta' : 'Livre')
      const tone = (s: string) => (s === 'Livre' ? 'bg-[#E3F6EA] text-[#14693A]' : s === 'Aberta' ? 'bg-[#FFF0E0] text-[#9A4A06]' : 'bg-[#FDE2E2] text-[#9B1C1C]')
      return (
        <div className="relative">
          <div {...T('mapa')} className="grid grid-cols-3 gap-2.5 rounded-2xl p-1 sm:grid-cols-4">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
              <div key={n} {...(n === 5 ? T('m5') : {})} className={cx('rounded-2xl border bg-white p-3', n === 5 && step >= 1 && 'border-[#E8730C]')}>
                <p className="font-bold">Mesa {n}</p><span className={cx(pill, 'mt-1.5', tone(st(n)))}><span className="size-1.5 rounded-full bg-current" />{st(n)}</span>
              </div>
            ))}
          </div>
          {step >= 1 && <div {...T('aviso')} className="absolute -top-2 right-0 rounded-2xl border border-[#E8730C] bg-white px-3 py-2 text-sm shadow-lg"><b>Mesa 5 ocupada</b><br /><span className="text-muted">Matheus abriu a comanda · agora</span></div>}
        </div>
      )
    }
    case 'anotar':
      return (
        <div className="grid gap-3 md:grid-cols-[1fr_260px]">
          <ul className="space-y-2">{[['Cappuccino', 'R$ 12,50'], ['Pão de queijo', 'R$ 11,00'], ['Croissant', 'R$ 14,00']].map(([n, p], i) => (
            <li key={n} {...(i === 0 ? T('item') : {})} className={cx('flex items-center justify-between rounded-2xl border bg-white px-4 py-3', i === 0 && step >= 1 && 'border-[#1F9D55] bg-[#E3F6EA]')}><span className="font-semibold">{n}</span><span>{p}</span></li>
          ))}</ul>
          <div className="space-y-3 rounded-2xl border bg-white p-4">
            <p className="font-bold">Pedido · Mesa 5</p>
            <p className="text-sm">{step >= 1 ? '1× Cappuccino · R$ 12,50' : 'Nenhum item ainda'}</p>
            <div {...T('pessoa')} className="flex flex-wrap gap-1.5"><span className={cx(pill, 'bg-[#E7F0FF] text-[#1D4FB0]')}>Matheus</span><span className={cx(pill, 'bg-soft')}>Ana</span><span className={cx(pill, 'bg-soft')}>Mesa toda</span></div>
            <button type="button" {...T('enviar')} className="w-full rounded-xl bg-[#1F9D55] py-2.5 font-bold text-white">Enviar para a cozinha</button>
          </div>
        </div>
      )
    case 'cozinha':
      return (
        <div {...T('colunas')} className="grid gap-3 sm:grid-cols-3">
          {(['Novos', 'Preparando', 'Pronto'] as const).map((col, ci) => {
            const at = step === 0 ? 0 : step === 1 ? 0 : step >= 2 ? 1 : 0
            return (
              <div key={col} className="min-h-40 rounded-2xl bg-soft p-2.5" {...(ci === 2 ? T('pronto') : {})}>
                <p className="mb-2 text-sm font-bold">{col}</p>
                {ci === at && <div {...T('novo')} className="space-y-2 rounded-xl border bg-white p-3"><p className="font-bold">Mesa 5 · #12</p><p className="text-sm">1× Cappuccino<br />1× Pão de queijo</p>
                  {ci === 0 && <button type="button" {...T('comecar')} className="w-full rounded-lg bg-[#E8730C] py-2 text-sm font-bold text-white">Começar</button>}
                  {ci === 1 && <button type="button" className="w-full rounded-lg bg-[#1F9D55] py-2 text-sm font-bold text-white">Pronto</button>}</div>}
              </div>
            )
          })}
        </div>
      )
    case 'balcao':
      return (
        <div className="grid gap-3 md:grid-cols-[1.2fr_1fr_1fr]">
          <div {...T('fila')} className="rounded-2xl bg-[#FFF0E0] p-3"><p className="mb-2 text-sm font-bold">No balcão</p>
            {step < 2 ? <div className="space-y-2 rounded-xl border bg-white p-3"><p className="font-bold">Mesa 5 · #13</p><p className="text-sm">2× Café com leite</p><button type="button" {...T('enviar')} className="w-full rounded-lg bg-[#1F9D55] py-2 text-sm font-bold text-white">Enviar para a cozinha</button></div> : <p className="text-sm text-muted">Nada esperando.</p>}
          </div>
          <div {...T('colunas')} className="col-span-2 grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-soft p-3"><p className="mb-2 text-sm font-bold">Em preparo</p>{step >= 2 && <div className="rounded-xl border bg-white p-3 text-sm"><b>Mesa 5</b> · 2× Café com leite</div>}</div>
            <div className="rounded-2xl bg-soft p-3"><p className="mb-2 text-sm font-bold">Saiu da cozinha</p><div className="rounded-xl border bg-white p-3 text-sm"><b>Mesa 2</b> · 1× Torrada</div></div>
          </div>
        </div>
      )
    case 'pagamento':
      return (
        <div className="grid gap-3 md:grid-cols-2">
          <div {...T('total')} className="rounded-2xl border bg-white p-4"><p className="font-bold">Comanda · Mesa 5</p><p className="mt-2 text-sm">1× Combo Café da manhã · R$ 18,00<br />1× Café com leite · R$ 6,50</p><p className="mt-3 border-t pt-2 text-lg font-bold">Total R$ 24,50</p></div>
          <div className="space-y-2 rounded-2xl border bg-white p-4">
            <p className="font-bold">Como o cliente vai pagar?</p>
            <button type="button" className="w-full rounded-xl border py-2.5 font-semibold">Cartão na maquininha</button>
            <button type="button" className="w-full rounded-xl border py-2.5 font-semibold">Dinheiro</button>
            <button type="button" {...T('pix')} className={cx('w-full rounded-xl py-2.5 font-bold', step >= 2 ? 'bg-[#1F9D55] text-white' : 'border border-[#0F8A8A] text-[#0B5F5F]')}>{step >= 2 ? 'Pago no Pix ✓' : 'Receber no Pix'}</button>
            <div {...T('partes')} className="rounded-xl bg-soft p-2.5 text-sm">Partes: <b>Matheus</b> R$ 18,00 · <b>Ana</b> R$ 6,50</div>
          </div>
        </div>
      )
    case 'cardapio':
      return (
        <div className="space-y-2">
          <div className="flex justify-end"><button type="button" {...T('novo')} className="rounded-xl bg-[#E8730C] px-4 py-2 text-sm font-bold text-white">+ Novo produto</button></div>
          <ul {...T('lista')} className="space-y-2">{[['Cappuccino', 'R$ 12,50', true], ['Pão de queijo', 'R$ 11,00', step < 2], ['Croissant', 'R$ 14,00', true]].map(([n, p, on], i) => (
            <li key={n as string} className={cx('flex items-center gap-3 rounded-2xl border bg-white px-4 py-3', !on && 'opacity-60')}>
              <span className="size-10 rounded-xl bg-soft" /><span className="flex-1 font-semibold">{n as string}<span className="block text-sm font-normal text-muted">{p as string}{!on && ' · fora do cardápio'}</span></span>
              <span {...(i === 1 ? T('chave') : {})} className={cx('h-7 w-12 rounded-full p-1 transition', on ? 'bg-[#1F9D55]' : 'bg-line')}><span className={cx('block size-5 rounded-full bg-white transition', on && 'translate-x-5')} /></span>
            </li>
          ))}</ul>
        </div>
      )
    case 'vitrine':
      return (
        <div className="grid gap-3 md:grid-cols-[1fr_180px]">
          <ul {...T('lista')} className="space-y-2">
            {[['Banner do topo', '#2F6FE4', '#E7F0FF'], ['Mais vendidos', '#1F9D55', '#E3F6EA'], ['Cafés', '#7A45D6', '#F0E9FD'], ['Doces', '#7A45D6', '#F0E9FD']].map(([n, c, s], i) => (
              <li key={n} {...(i === 1 ? T('bloco') : {})} className="flex items-center gap-3 rounded-2xl border px-3 py-3" style={{ borderColor: `${c}55`, background: s }}><span className="text-muted">⋮⋮</span><b className="flex-1">{n}</b><span className="text-sm font-bold" style={{ color: c }}>Editar</span></li>
            ))}
          </ul>
          <div {...T('celular')} className="mx-auto h-64 w-36 rounded-[1.6rem] bg-[#15130f] p-1.5"><div className="h-full rounded-[1.2rem] bg-[#fbf6ee] p-2"><div className="h-12 rounded-lg bg-[#2F6FE4]/30" /><div className="mt-2 flex gap-1">{[0, 1, 2].map((k) => <span key={k} className="size-7 rounded-lg bg-[#7A45D6]/30" />)}</div><div className={cx('mt-2 h-16 rounded-lg', step >= 1 ? 'bg-[#1F9D55]/40 ring-2 ring-[#1F9D55]' : 'bg-[#1F9D55]/20')} /></div></div>
        </div>
      )
    case 'estoque':
      return (
        <div className="space-y-3">
          <div {...T('resumo')} className="grid grid-cols-3 gap-2">{[['Tudo certo', '18', '#1F9D55'], ['Vai acabar', '3', '#E8730C'], ['Acabou', '1', '#C2410C']].map(([t, v, c]) => <div key={t} className="rounded-2xl border bg-white p-3"><p className="text-2xl font-bold" style={{ color: c }}>{v}</p><p className="text-sm">{t}</p></div>)}</div>
          <ul className="space-y-2">
            <li {...T('baixo')} className="flex items-center gap-3 rounded-2xl border border-[#F3B4B4] bg-[#FDE2E2] px-4 py-3"><b className="flex-1">Leite integral</b><span className="text-sm">{step >= 2 ? '12 L' : '2 L'} · mínimo 6 L</span><button type="button" {...T('entrada')} className="rounded-lg bg-white px-3 py-1.5 text-sm font-bold">Registrar entrada</button></li>
            <li className="flex items-center gap-3 rounded-2xl border bg-white px-4 py-3"><b className="flex-1">Café em grão</b><span className="text-sm">4 kg</span></li>
          </ul>
        </div>
      )
    case 'relatorios':
      return (
        <div className="space-y-3">
          <div {...T('numeros')} className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[['Vendas', 'R$ 18.420'], ['Pedidos', '612'], ['Ticket médio', 'R$ 30,10'], ['Taxa de serviço', 'R$ 1.674']].map(([t, v]) => <div key={t} className="rounded-2xl border bg-white p-3"><p className="text-sm text-muted">{t}</p><p className="text-xl font-bold">{v}</p></div>)}</div>
          <div {...T('grafico')} className="flex h-32 items-end gap-1.5 rounded-2xl border bg-white p-3">{[40, 55, 38, 62, 70, 95, 80].map((h, i) => <span key={i} className="flex-1 rounded-t-md bg-[#7c5cf0]/70" style={{ height: `${h}%` }} />)}</div>
          <div className="flex justify-end"><button type="button" {...T('exportar')} className="rounded-xl border bg-white px-4 py-2 text-sm font-bold">Exportar planilha</button></div>
        </div>
      )
    case 'equipe':
      return (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-2">
            <ul {...T('pessoas')} className="space-y-2">{[['Matheus', 'Dono'], ['Ana', 'Gerente'], ['Bruno', 'Balcão'], ['Carla', 'Cozinha']].map(([n, r]) => <li key={n} className="flex items-center gap-3 rounded-2xl border bg-white px-3 py-2.5"><span className="grid size-8 place-items-center rounded-full bg-soft text-sm font-bold">{n?.[0]}</span><b className="flex-1">{n}</b><span className={cx(pill, 'bg-soft')}>{r}</span></li>)}</ul>
            <button type="button" {...T('adicionar')} className="rounded-xl bg-[#1F9D55] px-4 py-2 text-sm font-bold text-white">+ Adicionar pessoa</button>
          </div>
          <div {...T('tabela')} className="rounded-2xl border bg-white p-3 text-sm">
            {[['Salão', [1, 1, 1, 0, 1]], ['Cozinha', [1, 1, 1, 1, 0]], ['Cardápio', [1, 1, 1, 0, 0]], ['Ajustes', [1, 1, 0, 0, 0]]].map(([a, v]) => (
              <div key={a as string} className="flex items-center gap-1.5 py-1"><span className="flex-1">{a as string}</span>{(v as number[]).map((x, i) => <span key={i} className={cx('grid size-6 place-items-center rounded-md text-xs', x ? 'bg-[#1F9D55] text-white' : 'border')}>{x ? '✓' : '–'}</span>)}</div>
            ))}
          </div>
        </div>
      )
    case 'ajustes':
      return (
        <div className="grid gap-3 md:grid-cols-[160px_1fr]">
          <ul {...T('indice')} className="space-y-1.5">{[['1', 'Atendimento', '#2F6FE4'], ['2', 'Conta e pagamento', '#1F9D55'], ['3', 'Impressão', '#E8730C'], ['4', 'Para o cliente', '#D6457A'], ['5', 'Marca da loja', '#7A45D6']].map(([n, t, c]) => <li key={n} className="flex items-center gap-2 text-sm font-semibold"><span className="grid size-6 place-items-center rounded-full text-xs text-white" style={{ background: c }}>{n}</span>{t}</li>)}</ul>
          <div {...T('secao')} className="space-y-2 rounded-2xl border-2 border-[#1F9D55]/40 bg-white p-3">
            <p className="font-bold text-[#14693A]">2. Conta e pagamento</p>
            <div className="rounded-xl border p-2.5 text-sm">Taxa de serviço: <b>{step >= 2 ? '10' : '12'} %</b></div>
            <div className="flex items-center gap-2 rounded-xl border border-[#E8B04A] bg-[#FFF6E5] p-2.5 text-sm"><span className="flex-1">{step >= 2 ? 'Salvo.' : 'Taxa mudou de 10% para 12%. Falta salvar.'}</span>{step < 2 && <button type="button" {...T('salvar')} className="rounded-lg bg-[#1F9D55] px-3 py-1.5 font-bold text-white">Salvar</button>}</div>
          </div>
        </div>
      )
    default:
      return null
  }
}

// ───────────── O tutorial ─────────────

type Stage = { k: 'intro' } | { k: 'run'; c: number; s: number } | { k: 'end' }

export default function Guided({ userId, name, who, areas, position, only, onClose }: {
  userId: string; name: string; who: keyof typeof ROLE_LABEL; areas: Area[]; position: StaffPosition | null
  /** Abrir direto num capítulo (Ajustes › Primeiros passos ou o aviso de área nova). */ only?: Area
  onClose: (finished: boolean) => void
}) {
  const chapters = useMemo(() => {
    const all = chaptersFor(areas, position)
    return only ? all.filter((c) => c.area === only) : all
  }, [areas, position, only])
  const [stage, setStage] = useState<Stage>(only ? { k: 'run', c: 0, s: 0 } : { k: 'intro' })
  const [box, setBox] = useState<DOMRect | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const ch = stage.k === 'run' ? chapters[stage.c] : null
  const step = ch && stage.k === 'run' ? ch.steps[stage.s] : null
  const total = chapters.reduce((n, c) => n + c.steps.length, 0)
  const doneBefore = stage.k === 'run' ? chapters.slice(0, stage.c).reduce((n, c) => n + c.steps.length, 0) + stage.s : 0

  const next = useCallback(() => {
    setStage((st) => {
      if (st.k !== 'run') return st
      const c = chapters[st.c]!
      if (st.s + 1 < c.steps.length) return { k: 'run', c: st.c, s: st.s + 1 }
      markDone(userId, c.area)
      if (st.c + 1 < chapters.length) return { k: 'run', c: st.c + 1, s: 0 }
      return { k: 'end' }
    })
  }, [chapters, userId])
  const back = () => setStage((st) => (st.k !== 'run' ? st : st.s > 0 ? { ...st, s: st.s - 1 } : st.c > 0 ? { k: 'run', c: st.c - 1, s: chapters[st.c - 1]!.steps.length - 1 } : st))

  // O lugar aceso: mede o elemento do passo (e mede de novo ao rolar ou mudar o tamanho da tela).
  useLayoutEffect(() => {
    if (!step) { setBox(null); return }
    const measure = () => {
      const el = stageRef.current?.querySelector<HTMLElement>(`[data-tour="${step.target}"]`)
      setBox(el ? el.getBoundingClientRect() : null)
    }
    measure()
    const t = window.setTimeout(measure, 60)
    window.addEventListener('resize', measure)
    const sc = stageRef.current
    sc?.addEventListener('scroll', measure, true)
    return () => { window.clearTimeout(t); window.removeEventListener('resize', measure); sc?.removeEventListener('scroll', measure, true) }
  }, [step, stage])

  // "Faça você": só segue quando a pessoa toca no lugar aceso.
  const onStageClick = (e: React.MouseEvent) => {
    if (!step?.doIt) return
    if ((e.target as HTMLElement).closest(`[data-tour="${step.target}"]`)) next()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const finish = async () => {
    try { await api('/tenant/admin/tutorial/seen', { method: 'POST' }) } catch { /* sem rede: abre de novo depois, sem problema */ }
    onClose(true)
  }

  const pad = 8
  const coachBelow = box ? box.bottom + 220 < window.innerHeight : true
  return (
    <div className="tp-light fixed inset-0 z-[70] flex flex-col bg-[#F3F4F2]" role="dialog" aria-modal="true" aria-label="Tutorial guiado" data-testid="guided-tour">
      <header className="relative z-[72] flex items-center gap-3 border-b border-line bg-white px-4 py-3">
        <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent-ink" aria-hidden><Sparkles className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-tight">Tutorial guiado{ch ? ` · ${ch.name}` : ''}</p>
          <p className="text-xs text-muted">Simulação · dados de exemplo, somem no fim</p>
        </div>
        {stage.k === 'run' && <div className="hidden h-2 w-40 overflow-hidden rounded-full bg-soft sm:block" aria-hidden><div className="h-full bg-accent-ink transition-all" style={{ width: `${(doneBefore / total) * 100}%` }} /></div>}
        <button type="button" onClick={() => onClose(false)} aria-label="Fechar o tutorial" className="rounded-lg p-2 text-muted hover:bg-soft"><X className="size-5" /></button>
      </header>

      {chapters.length > 1 && stage.k === 'run' && (
        <nav aria-label="Capítulos" className="relative z-[72] flex gap-1.5 overflow-x-auto border-b border-line bg-white px-4 py-2">
          {chapters.map((c, i) => (
            <button key={c.area} type="button" onClick={() => setStage({ k: 'run', c: i, s: 0 })} className={cx('shrink-0 rounded-full px-3 py-1 text-sm font-semibold', i === stage.c ? 'bg-accent-ink text-white' : i < stage.c ? 'bg-[#E3F6EA] text-[#14693A]' : 'bg-soft text-muted')}>
              {i < stage.c && '✓ '}{c.name}
            </button>
          ))}
        </nav>
      )}

      <div ref={stageRef} onClick={onStageClick} className="relative min-h-0 flex-1 overflow-y-auto p-4 md:p-8">
        {ch && <div className="mx-auto max-w-4xl"><p className="mb-3 text-xl font-bold">{ch.name}</p><Mock area={ch.area} step={stage.k === 'run' ? stage.s : 0} /></div>}
      </div>

      {/* A máscara: escurece tudo e deixa só o lugar do passo aceso. */}
      {step && box && (
        <div aria-hidden className="pointer-events-none fixed rounded-2xl transition-all duration-300"
          style={{ left: box.left - pad, top: box.top - pad, width: box.width + pad * 2, height: box.height + pad * 2, boxShadow: '0 0 0 9999px rgba(17,15,12,0.62)', outline: step.doIt ? '3px solid #FFC24B' : '3px solid rgba(255,255,255,0.9)' }}>
          {step.doIt && <span className="absolute -right-3 -top-3 grid size-8 animate-bounce place-items-center rounded-full bg-[#FFC24B] text-[#3a2a00] shadow"><Hand className="size-4" /></span>}
        </div>
      )}
      {/* Clique fora do lugar aceso não faz nada (só o lugar aceso responde). */}
      {step && box && <div className="fixed inset-0" style={{ clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 ${box.top - pad}px, ${box.left - pad}px ${box.top - pad}px, ${box.left - pad}px ${box.bottom + pad}px, ${box.right + pad}px ${box.bottom + pad}px, ${box.right + pad}px ${box.top - pad}px, 0 ${box.top - pad}px)` }} />}

      {step && ch && stage.k === 'run' && (
        <div role="status" aria-live="polite" data-testid="coachmark"
          className="fixed inset-x-3 bottom-3 z-[71] mx-auto max-w-md rounded-3xl bg-white p-4 shadow-2xl md:inset-x-auto md:w-[380px]"
          style={box && window.innerWidth >= 768 ? { left: Math.min(Math.max(12, box.left), window.innerWidth - 392), top: coachBelow ? box.bottom + pad + 12 : undefined, bottom: coachBelow ? 'auto' : window.innerHeight - box.top + pad + 12 } : undefined}>
          <p className="text-xs font-bold text-accent-ink">Passo {stage.s + 1} de {ch.steps.length} · {step.doIt ? 'Faça você' : ch.group}</p>
          <p className="mt-1 text-lg font-bold leading-tight">{step.title}</p>
          <p className="mt-1 text-[15px] text-ink/80">{step.text}</p>
          <p className="mt-2 text-sm text-muted"><b>Por quê:</b> {step.why}</p>
          <div className="mt-3 flex items-center justify-between gap-2">
            <Button small variant="ghost" onClick={back} disabled={stage.c === 0 && stage.s === 0}><ChevronLeft className="size-4" aria-hidden /> Voltar</Button>
            {step.doIt ? <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FFF3D6] px-3 py-1.5 text-sm font-bold text-[#6B4300]"><Hand className="size-4" aria-hidden /> {step.doIt}</span>
              : <Button small variant="primary" onClick={next} data-testid="coach-next">{stage.s + 1 < ch.steps.length ? 'Entendi, e agora?' : stage.c + 1 < chapters.length ? `Próximo: ${chapters[stage.c + 1]!.name}` : 'Terminar'}</Button>}
          </div>
        </div>
      )}

      {stage.k === 'intro' && (
        <div className="fixed inset-0 z-[72] grid place-items-center bg-[rgba(17,15,12,0.62)] p-4">
          <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl">
            <p className="text-2xl font-bold">Vamos simular um dia na casa</p>
            <p className="mt-2 text-[15px] text-muted">Em uns {Math.max(1, Math.round(total / 3))} minutos você vê como cada tela funciona. Tudo com dados de exemplo, que somem no fim. Nada vai para clientes de verdade.</p>
            <ol className="mt-4 space-y-1.5">
              {(['No dia a dia', 'Minha casa', 'Gestão'] as const).map((g) => {
                const list = chapters.filter((c) => c.group === g)
                return list.length ? <li key={g} className="rounded-xl bg-soft px-3 py-2 text-sm"><b>{g}:</b> {list.map((c) => c.name).join(', ')}</li> : null
              })}
            </ol>
            <p className="mt-3 text-sm text-muted">Você entrou como <b>{ROLE_LABEL[who]}</b>{name ? ` (${name})` : ''}. Cada pessoa vê o tutorial das áreas que abre.</p>
            <div className="mt-5 flex justify-end gap-2"><Button onClick={() => onClose(false)}>Agora não</Button><Button variant="primary" onClick={() => setStage({ k: 'run', c: 0, s: 0 })} data-testid="tour-start">Começar</Button></div>
          </div>
        </div>
      )}
      {stage.k === 'end' && (
        <div className="fixed inset-0 z-[72] grid place-items-center bg-[rgba(17,15,12,0.62)] p-4">
          <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl" data-testid="tour-end">
            <span className="grid size-12 place-items-center rounded-2xl bg-[#E3F6EA] text-[#14693A]" aria-hidden><Check className="size-6" strokeWidth={3} /></span>
            <p className="mt-3 text-2xl font-bold">Pronto! Você já sabe usar.</p>
            <ul className="mt-3 space-y-1">{chapters.map((c) => <li key={c.area} className="flex items-center gap-2 text-[15px]"><Check className="size-4 text-[#1F9D55]" aria-hidden strokeWidth={3} />{c.name}</li>)}</ul>
            <p className="mt-3 text-sm text-muted">Os dados de exemplo já foram apagados. Dá para refazer em Ajustes › Primeiros passos.</p>
            <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setStage({ k: 'run', c: 0, s: 0 })}>Refazer</Button><Button variant="primary" onClick={() => void finish()}>Fechar</Button></div>
          </div>
        </div>
      )}
    </div>
  )
}

