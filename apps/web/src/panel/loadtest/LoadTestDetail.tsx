/**
 * Painel da UPVO → Testes → um teste: acompanha ao vivo e guarda o resultado.
 * Mostra o veredito, cada casa (com "ver como a casa" para abrir o painel da cópia e ver os pedidos chegando), o que está
 * acontecendo agora, os números, os gráficos do movimento e do servidor, onde e por que falhou, cada ação, a linha do
 * tempo e como o teste foi configurado. O relatório em Markdown é para mandar a um agente de IA analisar.
 */
import { AlertTriangle, ArrowLeft, Bell, Check, CheckCircle2, ChefHat, ClipboardCopy, CreditCard, Download, ExternalLink, FileText, Info, LayoutDashboard, Receipt, Square, Star, Store, Trash2, UserPlus, Users, Utensils, XCircle } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, errMsg } from '../../lib/api'
import { brl, dateTime, tenantUrl } from '../../lib/format'
import { useLoad } from '../../lib/hooks'
import { Badge, Button, Card, Empty, ErrorBox, Modal, Spinner, cx, useToast } from '../ui'
import Chart, { SERIE, relogio } from './Chart'
import { CHANCES, Maquina, PERFIS, REDES, STATUS, TEMPOS, minutosTxt } from './LoadTests'
import { cor } from './cores'
import type { AtividadeItem, AtividadeTipo, EmpresaResumo, Failure, Marco, RunDetail, Target } from './types'

const ms = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v).toLocaleString('pt-BR')} ms`)
const num = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR'))

function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="ui-card rounded-2xl border border-line bg-card p-4">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold leading-tight">{value}</p>
      {sub && <p className="mt-0.5 text-[12px] text-muted">{sub}</p>}
    </div>
  )
}

const ICONE = {
  ok: { Icon: CheckCircle2, cls: 'bg-ok-soft text-ok', nome: 'Bom' },
  atencao: { Icon: AlertTriangle, cls: 'bg-warn-soft text-warn', nome: 'Atenção' },
  ruim: { Icon: XCircle, cls: 'bg-bad-soft text-bad', nome: 'Problema' },
  info: { Icon: Info, cls: 'bg-info-soft text-info', nome: 'Aviso' },
} as const

function Linha({ tipo, children }: { tipo: keyof typeof ICONE; children: ReactNode }) {
  const { Icon, cls, nome } = ICONE[tipo]
  return (
    <li className={cx('flex items-start gap-2.5 rounded-xl px-3 py-2 text-[14px]', cls)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden /><span className="sr-only">{nome}: </span><span className="text-ink">{children}</span>
    </li>
  )
}

function Secao({ titulo, sub, children, acoes }: { titulo: string; sub?: string; children: ReactNode; acoes?: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h2 className="text-lg font-semibold">{titulo}</h2>{sub && <p className="text-[14px] text-muted">{sub}</p>}</div>
        {acoes}
      </div>
      {children}
    </section>
  )
}

function Falhas({ falhas, varias }: { falhas: Failure[]; varias: boolean }) {
  const [filtro, setFiltro] = useState<string>('')
  const tipos = useMemo(() => [...new Set(falhas.map((f) => f.titulo))], [falhas])
  const lista = filtro ? falhas.filter((f) => f.titulo === filtro) : falhas
  if (!falhas.length) return <Empty>Nenhuma falha registrada.</Empty>
  return (
    <Card className="!p-0">
      <div className="flex flex-wrap gap-2 border-b border-line p-3">
        <button type="button" onClick={() => setFiltro('')} aria-pressed={!filtro} className={cx('rounded-full px-3 py-1 text-[13px] font-medium', !filtro ? 'bg-ink text-white' : 'bg-soft text-muted')}>Todas ({falhas.length})</button>
        {tipos.map((t) => <button key={t} type="button" onClick={() => setFiltro(t)} aria-pressed={filtro === t} className={cx('rounded-full px-3 py-1 text-[13px] font-medium', filtro === t ? 'bg-ink text-white' : 'bg-soft text-muted')}>{t} ({falhas.filter((f) => f.titulo === t).length})</button>)}
      </div>
      <div className="max-h-[420px] overflow-auto">
        <table className="w-full text-[13px]">
          <thead className="sticky top-0 bg-white text-left text-muted">
            <tr><th className="px-3 py-2 font-medium">Quando</th>{varias && <th className="px-3 py-2 font-medium">Empresa</th>}<th className="px-3 py-2 font-medium">Ação</th><th className="px-3 py-2 font-medium">Resposta</th><th className="px-3 py-2 font-medium">O que o sistema disse</th></tr>
          </thead>
          <tbody>
            {lista.map((f, i) => (
              <tr key={i} className="border-t border-line align-top">
                <td className="px-3 py-2 tabular-nums">{relogio(f.s)}</td>
                {varias && <td className="px-3 py-2">{f.empresa ?? '—'}</td>}
                <td className="px-3 py-2"><p className="font-medium">{f.acao}</p><p className="font-mono text-[11px] text-muted">{f.metodo} {f.rota}</p></td>
                <td className="px-3 py-2"><Badge tone={f.grave ? 'bad' : 'warn'}>{f.status === 0 ? 'sem resposta' : f.status}</Badge>{f.code && <p className="mt-1 font-mono text-[11px] text-muted">{f.code}</p>}</td>
                <td className="px-3 py-2 text-muted">{f.msg ?? f.titulo}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function Configuracao({ run }: { run: RunDetail }) {
  const c = run.config
  const linhas: [string, ReactNode][] = [
    [run.targets.length > 1 ? 'Empresas testadas' : 'Empresa testada', run.targets.length ? run.targets.map((t) => `${t.sourceName} (${t.clientesPico} clientes no pico)`).join(', ') : run.company?.name ?? '—'],
    ['Cópias de teste', run.targets.length ? <span className="font-mono text-[12px]">{run.targets.map((t) => t.sandboxSlug).join(', ')}</span> : '—'],
    ['Máquina', run.server ? `${run.server.hostname} (${run.server.ambiente}) · ${run.server.processador.nucleos} núcleos · ${Math.round(run.server.memoriaTotalMb / 102.4) / 10} GB · versão ${run.server.versao}` : 'não registrada (teste antigo)'],
    ['Quem ligou', run.by ? `@${run.by.handle}` : '—'],
    ['Início / fim', `${dateTime(run.startedAt)}${run.endedAt ? ` → ${dateTime(run.endedAt)}` : ''}`],
    ['Duração', `${minutosTxt(c.duracaoMin)} de teste = ${minutosTxt(c.duracaoMin * c.velocidade)} de restaurante (relógio ${c.velocidade}x)`],
    ['Movimento', `${PERFIS[c.perfil]?.label ?? c.perfil}, grupos de ${c.grupo[0]} a ${c.grupo[1]}`],
    ['Internet dos clientes', REDES[c.rede]],
    ['Pedidos por pessoa', `até ${c.maxPedidosPorPessoa}`],
    ...TEMPOS.map((t) => [`${t.quem}: ${t.label.toLowerCase()}`, `${minutosTxt(c.tempos[t.k][0])} a ${minutosTxt(c.tempos[t.k][1])}`] as [string, ReactNode]),
    ...CHANCES.map((x) => [x.label, `${Math.round(c.chances[x.k] * 100)}%`] as [string, ReactNode]),
    ['Proteção', `para com mais de ${c.protecao.erroMaxPct}% de erros, p95 acima de ${c.protecao.respostaMaxMs} ms ou atraso da API acima de ${c.protecao.atrasoMaxMs} ms`],
  ]
  return (
    <Card className="!p-0">
      <dl className="divide-y divide-line text-[14px]">
        {linhas.map(([k, v]) => <div key={k} className="grid gap-1 px-4 py-2.5 md:grid-cols-[280px_1fr]"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}
      </dl>
    </Card>
  )
}

const ATIV: Record<AtividadeTipo, typeof Bell> = {
  chegada: UserPlus, pedido: Utensils, cozinha: ChefHat, pronto: Check, entregue: Utensils, chamado: Bell,
  conta: Receipt, pago: CreditCard, avaliacao: Star, fidelidade: Star, lotado: Users,
}

/** "Acontecendo agora": o que os robôs acabaram de fazer, das casas todas (bom para apresentar). */
function Acontecendo({ itens, live, varias }: { itens: AtividadeItem[]; live: boolean; varias: boolean }) {
  const lista = [...itens].reverse().slice(0, 40)
  if (!lista.length) return <Empty>{live ? 'Os primeiros clientes estão chegando…' : 'Nada registrado.'}</Empty>
  return (
    <Card className="!p-0">
      <ol className="max-h-[420px] overflow-auto" aria-live={live ? 'polite' : undefined} aria-relevant="additions">
        {lista.map((a, i) => {
          const Icon = ATIV[a.tipo] ?? Info
          return (
            <li key={`${a.s}-${i}-${a.texto}`} className="grid grid-cols-[44px_22px_1fr] items-start gap-2 border-t border-line px-4 py-2 text-[14px] first:border-t-0">
              <span className="pt-0.5 text-[12px] tabular-nums text-muted">{relogio(a.s)}</span>
              <Icon className={cx('mt-0.5 size-4', a.tipo === 'lotado' ? 'text-warn' : 'text-muted')} aria-hidden />
              <span className="min-w-0">
                {varias && <span className="mr-1.5 inline-flex items-center gap-1.5 text-[13px] font-semibold"><span className="size-2.5 rounded-full" style={{ background: cor(a.cor) }} aria-hidden />{a.empresa}</span>}
                {a.texto}
              </span>
            </li>
          )
        })}
      </ol>
    </Card>
  )
}

/** Uma casa do teste: os números dela e os atalhos para ver o painel e o cardápio da cópia. */
function Casa({ t, e, live, varias }: { t: Target; e: EmpresaResumo | undefined; live: boolean; varias: boolean }) {
  const toast = useToast()
  const [abrindo, setAbrindo] = useState(false)
  async function verComoACasa() {
    // A aba abre já (senão o navegador bloqueia) e vai para o painel da cópia quando o código chega.
    const aba = window.open('about:blank', '_blank')
    setAbrindo(true)
    try {
      const r = await api<{ code: string; slug: string }>(`/platform/load-tests/sandboxes/${t.sandboxId}/enter`, { method: 'POST' })
      const url = `${tenantUrl(r.slug)}/api/tenant/auth/load-test-enter?code=${encodeURIComponent(r.code)}`
      if (aba) aba.location.href = url
      else window.location.href = url
    } catch (err) {
      aba?.close()
      toast(errMsg(err))
    } finally { setAbrindo(false) }
  }
  return (
    <div className="ui-card flex flex-col rounded-2xl border border-line bg-card p-4">
      <div className="flex items-start gap-2.5">
        {varias && <span className="mt-1.5 size-3 shrink-0 rounded-full" style={{ background: cor(t.cor) }} aria-hidden />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-semibold">{t.sourceName}</p>
          <p className="truncate font-mono text-[12px] text-muted">{t.sandboxSlug}</p>
        </div>
        {live && e && <Badge tone={e.terminou ? 'neutral' : 'info'}>{e.terminou ? 'Terminou' : `${e.clientesAgora} na casa`}</Badge>}
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-[13px]">
        <div><dt className="text-muted">Pedidos</dt><dd className="text-lg font-semibold tabular-nums">{num(e?.pedidos)}</dd></div>
        <div><dt className="text-muted">Pagas</dt><dd className="text-lg font-semibold tabular-nums">{num(e?.comandasPagas)}</dd></div>
        <div><dt className="text-muted">p95</dt><dd className="text-lg font-semibold tabular-nums">{e?.req ? ms(e.p95) : '—'}</dd></div>
        <div><dt className="text-muted">Passaram</dt><dd className="tabular-nums">{num(e?.pessoas)} <span className="text-muted">pessoas</span></dd></div>
        <div><dt className="text-muted">Erros</dt><dd className={cx('tabular-nums', (e?.errosGraves ?? 0) > 0 && 'font-semibold text-bad')}>{num(e?.erros)}{e && e.errosGraves > 0 ? ` (${e.errosGraves} graves)` : ''}</dd></div>
        <div><dt className="text-muted">Sem mesa</dt><dd className="tabular-nums">{num(e?.semMesa)}</dd></div>
      </dl>
      {t.sandboxAlive ? (
        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          <Button small variant={live ? 'primary' : 'secondary'} onClick={() => void verComoACasa()} loading={abrindo}><LayoutDashboard className="size-4" aria-hidden /> Ver como a casa</Button>
          <a href={tenantUrl(t.sandboxSlug)} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-[14px] font-medium text-muted hover:bg-soft hover:text-ink"><Store className="size-4" aria-hidden /> Cardápio <ExternalLink className="size-3.5" aria-hidden /></a>
        </div>
      ) : <p className="mt-auto pt-4 text-[13px] text-muted">A cópia de teste foi descartada.</p>}
    </div>
  )
}

/** Teste com o robô no computador, ainda sem o computador conectado: o comando para colar no terminal. */
function EsperandoComputador({ id }: { id: string }) {
  const toast = useToast()
  const chave = useMemo(() => { try { return sessionStorage.getItem(`robo-chave:${id}`) } catch { return null } }, [id])
  const cmd = chave ? `cd upvo-plataforma/apps/api && npx tsx src/cli/robo-remoto.ts --painel ${window.location.origin} --teste ${id} --chave ${chave}` : null
  async function copiar() {
    if (!cmd) return
    try { await navigator.clipboard.writeText(cmd); toast('Comando copiado.') } catch { toast('Não deu para copiar: selecione o texto e copie à mão.') }
  }
  return (
    <div className="mt-4 rounded-2xl bg-info-soft/60 p-4 text-[14px]">
      <p className="font-semibold">Esperando o robô no seu computador</p>
      {cmd ? (
        <>
          <p className="mt-1 text-muted">Abra o terminal na pasta onde fica a upvo-plataforma (a mesma do <code>npm run dev</code>) e cole o comando. O teste começa quando ele conectar; se ninguém conectar em 15 min, ele se encerra sozinho.</p>
          <pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-all rounded-xl bg-card p-3 text-[12.5px]">{cmd}</pre>
          <Button className="mt-3" variant="ghost" small onClick={() => void copiar()}><ClipboardCopy className="size-4" aria-hidden /> Copiar comando</Button>
          <p className="mt-2 text-[13px] text-muted">A chave vale só para este teste e some quando ele termina. Não mande para ninguém.</p>
        </>
      ) : (
        <p className="mt-1 text-muted">A chave deste teste só aparece na aba em que ele foi ligado. Pare este teste e ligue de novo por aqui.</p>
      )}
    </div>
  )
}

export default function LoadTestDetail() {
  const { id } = useParams()
  const toast = useToast()
  const navigate = useNavigate()
  const { data, error, reload } = useLoad(() => api<{ run: RunDetail }>(`/platform/load-tests/${id}`), [id])
  const run = data?.run
  const [parando, setParando] = useState(false)
  const [apagar, setApagar] = useState(false)
  const [agora, setAgora] = useState(Date.now())

  // Ao vivo: atualiza a cada 3 s enquanto o teste roda.
  useEffect(() => {
    if (!run?.live && run?.status !== 'RUNNING') return
    const t = setInterval(() => { void reload(); setAgora(Date.now()) }, 3000)
    return () => clearInterval(t)
  }, [run?.live, run?.status, reload])

  if (error) return <ErrorBox message={error} onRetry={() => void reload()} />
  if (!run) return <Spinner />

  const s = run.series
  const tempos = s.map((p) => p.t)
  const c = run.config
  const total = run.summary?.totais ?? run.totais
  const inicio = new Date(run.remoto?.desde ?? run.startedAt).getTime()
  const decorrido = run.endedAt ? (new Date(run.endedAt).getTime() - new Date(run.startedAt).getTime()) / 1000 : (agora - inicio) / 1000
  const esperandoComputador = run.live && run.remoto != null && !run.remoto.conectado
  const previsto = c.duracaoMin * 60
  const terminando = run.live && decorrido > previsto
  const acoes = run.actions
  const errosPorS = s.map((p) => Math.round((p.erros / 5) * 10) / 10)
  const varias = run.targets.length > 1
  const clientesTotal = run.targets.length ? run.targets.reduce((n, t) => n + t.clientesPico, 0) : c.clientesPico
  type PE = NonNullable<(typeof s)[number]['porEmpresa']>[string]
  // Até 8 casas com cor própria; com mais, as 7 primeiras + "Outras casas" (soma ou pior valor, conforme o gráfico).
  const porCasa = (f: (v: PE) => number | null, juntar: 'soma' | 'pior') => {
    const cheias = run.targets.length > 8 ? run.targets.slice(0, 7) : run.targets
    const resto = run.targets.length > 8 ? run.targets.slice(7) : []
    const linhas = cheias.map((t) => ({ nome: t.sourceName, cor: cor(t.cor), valores: s.map((p) => { const v = p.porEmpresa?.[t.sourceSlug]; return v ? f(v) : null }) }))
    if (resto.length) {
      linhas.push({ nome: `Outras ${resto.length} casas (${juntar === 'soma' ? 'somadas' : 'a pior'})`, cor: '#8a8a8a', valores: s.map((p) => {
        const v = resto.map((t) => p.porEmpresa?.[t.sourceSlug]).filter((x): x is PE => !!x).map(f).filter((x): x is number => x != null)
        return v.length ? (juntar === 'soma' ? v.reduce((a, b) => a + b, 0) : Math.max(...v)) : null
      }) })
    }
    return linhas
  }

  async function parar() {
    setParando(true)
    try { await api(`/platform/load-tests/${id}/stop`, { method: 'POST' }); toast('Parando: as pessoas saem e o resultado é salvo.'); void reload() } catch (e) { toast(errMsg(e)) } finally { setParando(false) }
  }
  async function remover() {
    try { await api(`/platform/load-tests/${id}`, { method: 'DELETE' }); toast('Teste apagado.'); navigate('/testes') } catch (e) { toast(errMsg(e)) }
  }
  async function relatorio(): Promise<string> {
    const r = await fetch(`/api/platform/load-tests/${id}/report.md`, { credentials: 'include' })
    if (!r.ok) throw new Error('Não deu para gerar o relatório. Tente de novo.')
    return r.text()
  }
  async function baixarRelatorio() {
    try {
      const md = await relatorio()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }))
      a.download = `relatorio-teste-de-carga-${run!.startedAt.slice(0, 16).replace(/[:T]/g, '-')}.md`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    } catch (e) { toast(errMsg(e)) }
  }
  async function copiarRelatorio() {
    try {
      const md = await relatorio()
      await navigator.clipboard.writeText(md)
      toast('Relatório copiado. Cole no chat do agente de IA.')
    } catch (e) { toast(errMsg(e)) }
  }
  function baixar() {
    const blob = new Blob([JSON.stringify(run, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `teste-de-carga-${(run!.targets.length > 1 ? `${run!.targets.length}-empresas` : run!.company?.slug ?? 'empresa')}-${run!.startedAt.slice(0, 16).replace(/[:T]/g, '-')}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }

  return (
    <div className="space-y-8">
      <div>
        <Link to="/testes" className="mb-3 inline-flex items-center gap-1.5 text-[14px] font-medium text-muted hover:text-ink"><ArrowLeft className="size-4" aria-hidden /> Testes</Link>
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-3xl font-semibold leading-tight">{varias ? `${run.targets.length} empresas ao mesmo tempo` : run.targets[0]?.sourceName ?? run.company?.name ?? 'Teste de carga'}</h1>
              <Badge tone={STATUS[run.status].tone}>{run.live && terminando ? 'Terminando as visitas' : STATUS[run.status].label}</Badge>
            </div>
            <p className="mt-1 text-[15px] text-muted">
              {varias && <>{run.targets.map((t) => t.sourceName).join(', ')} · </>}{PERFIS[c.perfil]?.label} · até {clientesTotal} clientes{varias ? ' somando as casas' : ''} · {minutosTxt(c.duracaoMin)} de teste ({minutosTxt(c.duracaoMin * c.velocidade)} de restaurante) · {dateTime(run.startedAt)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {run.live && <Button variant="danger" onClick={() => void parar()} loading={parando}><Square className="size-4" aria-hidden /> Parar agora</Button>}
            <Button onClick={() => void baixarRelatorio()}><FileText className="size-4" aria-hidden /> Relatório para IA</Button>
            <Button variant="ghost" onClick={() => void copiarRelatorio()}><ClipboardCopy className="size-4" aria-hidden /> Copiar relatório</Button>
            {!run.live && <Button variant="ghost" onClick={baixar}><Download className="size-4" aria-hidden /> Dados (JSON)</Button>}
            {!run.live && <Button variant="ghost" onClick={() => setApagar(true)}><Trash2 className="size-4" aria-hidden /> Apagar</Button>}
          </div>
        </header>
        {esperandoComputador && <EsperandoComputador id={run.id} />}
        {run.live && !esperandoComputador && (
          <div className="mt-4">
            <div className="h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round((100 * decorrido) / previsto))} aria-label="Andamento do teste">
              <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${Math.min(100, (100 * decorrido) / previsto)}%` }} />
            </div>
            <p className="mt-1.5 text-[13px] text-muted">
              {terminando ? 'Tempo acabou: ninguém novo entra, quem está na casa termina a visita (até 3 min).' : `${relogio(decorrido)} de ${relogio(previsto)} · a tela atualiza sozinha`}
            </p>
          </div>
        )}
        {run.endReason && !run.live && <p className="mt-3 rounded-xl bg-soft px-3 py-2 text-[14px] text-muted">{run.endReason}</p>}
        {run.server && <div className="mt-4"><Maquina m={run.server} compacto /></div>}
      </div>

      {run.targets.length > 0 && (
        <Secao titulo={varias ? 'As casas' : 'A casa'} sub={run.live ? 'Abra o painel da cópia para ver as mesas, os pedidos e a cozinha andando sozinhos, como a casa veria. O cardápio abre como o cliente vê.' : 'O painel e o cardápio das cópias continuam no ar até você descartar a cópia.'}>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {run.targets.map((t) => <Casa key={t.sandboxId} t={t} e={run.porEmpresa.find((x) => x.sandboxId === t.sandboxId)} live={run.live} varias={varias} />)}
          </div>
        </Secao>
      )}

      <Secao titulo={run.live ? 'Acontecendo agora' : 'Últimos acontecimentos'} sub={run.live ? 'Clientes chegando, pedindo, a cozinha e o garçom trabalhando: atualiza sozinho.' : undefined}>
        <Acontecendo itens={run.atividade} live={run.live} varias={varias} />
      </Secao>

      {run.summary && (
        <Secao titulo={run.live ? 'Resultado até agora' : 'Resultado'} sub={run.live ? 'Atualizado a cada 30 s enquanto o teste roda; o final sai quando ele termina.' : undefined}>
          <ul className="space-y-1.5">{run.summary.veredito.map((v, i) => <Linha key={i} tipo={v.tipo}>{v.texto}</Linha>)}</ul>
        </Secao>
      )}

      <Secao titulo="Números" sub={run.live ? 'Ao vivo' : undefined}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Clientes ao mesmo tempo (pico)" value={num(run.summary?.clientesPico ?? (s.length ? Math.max(...s.map((p) => p.clientes)) : 0))} sub={`${num(total?.pessoas)} pessoas passaram · ${num(total?.semMesa)} sem mesa`} />
          <Tile label="Requisições" value={num(total?.req)} sub={run.summary ? `${num(run.summary.rpsMedio)}/s em média · pico ${num(run.summary.rpsPico)}/s` : undefined} />
          <Tile label="Erros" value={num(total?.erros)} sub={`${num(total?.errosGraves)} graves${run.summary ? ` · ${run.summary.pctErro.toLocaleString('pt-BR')}%` : ''}`} />
          <Tile label="Tempo de resposta (p95)" value={ms(run.summary?.p95Tipico ?? (s.length ? s.at(-1)!.p95 : null))} sub={run.summary ? `pior momento: ${ms(run.summary.p95Pior)}` : 'última janela'} />
          <Tile label="Pedidos" value={num(total?.pedidos)} sub={`${num(total?.comandas)} comandas abertas`} />
          <Tile label="Comandas pagas" value={num(total?.comandasPagas)} sub={total ? `${brl(total.recebidoCentavos)} recebidos` : undefined} />
          <Tile label="Pedido até a cozinha ver (p95)" value={ms(total?.cozinhaViuP95)} sub={`metade em até ${ms(total?.cozinhaViuP50)}`} />
          <Tile label="Processador da máquina (pico)" value={run.summary?.cpuPico != null ? `${run.summary.cpuPico}%` : s.length && s.at(-1)!.cpu != null ? `${s.at(-1)!.cpu}%` : '—'} sub={run.summary?.memPico != null ? `memória até ${run.summary.memPico}%` : undefined} />
        </div>
        {total && (
          <p className="text-[13px] text-muted">
            Também: {num(total.chamados)} chamados do garçom, {num(total.fidelidade)} cartões de fidelidade, {num(total.avaliacoes)} avaliações, {num(total.visitasCompletas)} visitas completas,
            {' '}{num(total.aoVivoAbertas)} conexões ao vivo abertas ({num(total.aoVivoFalhas)} recusadas, {num(total.aoVivoQuedas)} quedas) e {num(total.avisosRecebidos)} avisos ao vivo recebidos{total.avisosCelular ? `; nos celulares, ${num(total.estadosRecebidos ?? 0)} de ${num(total.avisosCelular)} já vieram com o estado da mesa, sem precisar perguntar` : total.estadosRecebidos ? ` (${num(total.estadosRecebidos)} já com o estado da mesa, sem precisar perguntar)` : ''}.
          </p>
        )}
      </Secao>

      {varias && run.porEmpresa.length > 0 && (
        <Secao titulo="Cada empresa" sub="Os mesmos números, separados por casa">
          <Card className="!p-0 overflow-x-auto">
            <table className="w-full min-w-[760px] text-[13px] tabular-nums">
              <thead className="text-left text-muted">
                <tr><th className="px-4 py-2 font-medium">Empresa</th><th className="px-3 py-2 text-right font-medium">Mesas</th><th className="px-3 py-2 text-right font-medium">Pessoas</th><th className="px-3 py-2 text-right font-medium">Pedidos</th><th className="px-3 py-2 text-right font-medium">Pagas</th><th className="px-3 py-2 text-right font-medium">Requisições</th><th className="px-3 py-2 text-right font-medium">Erros</th><th className="px-3 py-2 text-right font-medium">p50</th><th className="px-3 py-2 text-right font-medium">p95</th><th className="px-3 py-2 text-right font-medium">Cozinha viu (p95)</th></tr>
              </thead>
              <tbody>
                {run.porEmpresa.map((e) => (
                  <tr key={e.sandboxId} className="border-t border-line">
                    <td className="px-4 py-2"><span className="flex items-center gap-2 font-medium"><span className="size-2.5 shrink-0 rounded-full" style={{ background: cor(e.cor) }} aria-hidden />{e.nome}</span></td>
                    <td className="px-3 py-2 text-right">{e.mesas}</td>
                    <td className="px-3 py-2 text-right">{num(e.pessoas)}{e.semMesa > 0 && <span className="text-warn"> ({e.semMesa} sem mesa)</span>}</td>
                    <td className="px-3 py-2 text-right">{num(e.pedidos)}</td>
                    <td className="px-3 py-2 text-right">{num(e.comandasPagas)}</td>
                    <td className="px-3 py-2 text-right">{num(e.req)}</td>
                    <td className={cx('px-3 py-2 text-right', e.errosGraves > 0 && 'font-semibold text-bad')}>{num(e.erros)} <span className="text-muted">({e.pctErro.toLocaleString('pt-BR')}%)</span></td>
                    <td className="px-3 py-2 text-right">{e.req ? ms(e.p50) : '—'}</td>
                    <td className="px-3 py-2 text-right">{e.req ? ms(e.p95) : '—'}</td>
                    <td className="px-3 py-2 text-right">{ms(e.cozinhaViuP95)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </Secao>
      )}

      <Secao titulo="Gráficos" sub="Um ponto a cada 5 segundos de teste. Passe o mouse (ou use as setas) para ver cada momento.">
        <div className="grid gap-4 lg:grid-cols-2">
          {varias && (
            <>
              <Chart titulo="Pessoas em cada casa" descricao="Quantas pessoas estavam dentro de cada empresa" tempos={tempos} unidade="pessoas" series={porCasa((v) => v.clientes, 'soma')} />
              <Chart titulo="Tempo de resposta em cada casa (p95)" descricao="95% das respostas de cada empresa saíram em até este tempo" tempos={tempos} unidade="ms" series={porCasa((v) => (v.req ? v.p95 : null), 'pior')} />
            </>
          )}
          <Chart titulo="Movimento na casa" descricao="Pessoas dentro da casa e a lotação que a curva pedia" tempos={tempos} unidade="pessoas"
            series={[{ nome: 'Na casa', cor: SERIE.azul, valores: s.map((p) => p.clientes) }, { nome: 'Planejado pela curva', cor: SERIE.laranja, valores: s.map((p) => p.alvo), tracejada: true }]} />
          <Chart titulo="Chegadas" descricao="Pessoas que chegaram em cada janela de 5 s (sorteado: vem em ondas)" tempos={tempos} unidade="pessoas"
            series={[{ nome: 'Chegaram', cor: SERIE.azul, valores: s.map((p) => p.chegadas), tipo: 'colunas' }, { nome: 'Foram embora sem mesa', cor: SERIE.laranja, valores: s.map((p) => p.semMesa), tipo: 'colunas' }]} />
          <Chart titulo="Requisições por segundo" descricao="Tudo o que os celulares e os tablets pediram ao servidor" tempos={tempos} unidade="/s" formatar={(v) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}/s`}
            series={[{ nome: 'Requisições', cor: SERIE.azul, valores: s.map((p) => Math.round((p.req / 5) * 10) / 10) }, { nome: 'Erros', cor: SERIE.erro, valores: errosPorS }]} />
          <Chart titulo="Tempo de resposta" descricao="Metade das respostas (p50) e 95% delas (p95)" tempos={tempos} unidade="ms"
            referencia={{ valor: c.protecao.respostaMaxMs, nome: 'Limite da proteção' }}
            series={[{ nome: 'p50', cor: SERIE.azul, valores: s.map((p) => (p.req ? p.p50 : null)) }, { nome: 'p95', cor: SERIE.laranja, valores: s.map((p) => (p.req ? p.p95 : null)) }]} />
          <Chart titulo="Processador e memória da máquina" descricao="O servidor inteiro (todas as empresas + o robô). Carga = média do último minuto ÷ núcleos" tempos={tempos} unidade="%" teto={100}
            series={[{ nome: 'Processador', cor: SERIE.azul, valores: s.map((p) => p.cpu) }, { nome: 'Memória', cor: SERIE.laranja, valores: s.map((p) => p.memoria) }, ...(s.some((p) => p.carga != null) ? [{ nome: 'Carga', cor: cor(2), valores: s.map((p) => p.carga ?? null), tracejada: true }] : [])]} />
          <Chart titulo="Engasgo da API e tempo do banco" descricao="Atraso para a API atender (todas as empresas sentem) e uma consulta simples no banco" tempos={tempos} unidade="ms"
            referencia={{ valor: c.protecao.atrasoMaxMs, nome: 'Limite da proteção' }}
            series={[{ nome: 'Atraso da API (p99)', cor: SERIE.azul, valores: s.map((p) => p.atrasoP99) }, { nome: 'Banco', cor: SERIE.laranja, valores: s.map((p) => p.bancoMs) }]} />
          <Chart titulo="Telas ao vivo abertas" descricao="Celulares e tablets conectados em tempo real" tempos={tempos} unidade="telas"
            series={[{ nome: 'No servidor (todas as empresas)', cor: SERIE.azul, valores: s.map((p) => p.conexoesAoVivo) }, { nome: 'Só do teste', cor: SERIE.laranja, valores: s.map((p) => p.aoVivo) }]} />
 {s.some((p) => p.bancoConexoes != null) && (
            <Chart titulo="Conexões abertas no banco" descricao={`A API, o robô e outras ferramentas${run.server?.banco.maxConexoes ? ` (o banco aceita até ${run.server.banco.maxConexoes})` : ''}`} tempos={tempos} unidade="conexões"
              series={[{ nome: 'Conexões', cor: SERIE.azul, valores: s.map((p) => p.bancoConexoes ?? null) }]} />
          )}
          <Chart titulo="Pedidos e contas pagas" descricao="Em cada janela de 5 s" tempos={tempos} unidade=""
            series={[{ nome: 'Pedidos', cor: SERIE.azul, valores: s.map((p) => p.pedidos), tipo: 'colunas' }, { nome: 'Contas pagas', cor: SERIE.laranja, valores: s.map((p) => p.pagos), tipo: 'colunas' }]} />
        </div>
      </Secao>

      <Secao titulo="Onde falhou e por quê" sub="As falhas agrupadas por tipo, com a explicação. Abaixo, cada uma registrada.">
        {run.summary?.diagnostico.length ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {run.summary.diagnostico.map((d, i) => (
              <li key={i} className={cx('rounded-2xl border p-4', d.grave ? 'border-bad/30 bg-bad-soft/60' : 'border-warn/30 bg-warn-soft/60')}>
                <p className="flex items-center gap-2 font-semibold">{d.grave ? <XCircle className="size-4 text-bad" aria-hidden /> : <AlertTriangle className="size-4 text-warn" aria-hidden />}{d.titulo} <span className="ml-auto tabular-nums text-[14px] text-muted">{d.total}×</span></p>
                <p className="mt-1 text-[14px] text-muted">{d.porque}</p>
                <p className="mt-2 text-[13px]"><span className="text-muted">Em:</span> {d.acoes.join(', ')}</p>
              </li>
            ))}
          </ul>
        ) : run.summary ? <Linha tipo="ok">Nenhuma falha neste teste.</Linha> : null}
        <Falhas falhas={run.failures} varias={varias} />
      </Secao>

      <Secao titulo="Cada ação" sub="Quantas vezes, quantos erros e quanto tempo levou (p50 = metade das vezes, p95 = 95% das vezes)">
        {!acoes.length ? <Empty>Ainda sem números.</Empty> : (
          <Card className="!p-0 overflow-x-auto">
            <table className="w-full min-w-[640px] text-[13px] tabular-nums">
              <thead className="text-left text-muted">
                <tr><th className="px-4 py-2 font-medium">Ação</th><th className="px-3 py-2 text-right font-medium">Vezes</th><th className="px-3 py-2 text-right font-medium">Erros</th><th className="px-3 py-2 text-right font-medium">p50</th><th className="px-3 py-2 text-right font-medium">p95</th><th className="px-3 py-2 text-right font-medium">p99</th><th className="px-3 py-2 text-right font-medium">Máximo</th></tr>
              </thead>
              <tbody>
                {acoes.map((a) => (
                  <tr key={a.acao} className="border-t border-line">
                    <td className="px-4 py-2"><p className="font-medium">{a.acao}</p>{a.erros > 0 && <p className="text-[12px] text-bad">{Object.entries(a.falhas).map(([k, v]) => `${k} ×${v}`).join(' · ')}</p>}</td>
                    <td className="px-3 py-2 text-right">{a.n.toLocaleString('pt-BR')}</td>
                    <td className={cx('px-3 py-2 text-right', a.erros > 0 && 'font-semibold text-bad')}>{a.erros}</td>
                    <td className="px-3 py-2 text-right">{a.p50} ms</td>
                    <td className="px-3 py-2 text-right">{a.p95} ms</td>
                    <td className="px-3 py-2 text-right">{a.p99} ms</td>
                    <td className="px-3 py-2 text-right">{a.max} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </Secao>

      <Secao titulo="Linha do tempo">
        <Card>
          <ol className="space-y-2">
            {run.timeline.map((m: Marco, i) => (
              <li key={i} className="grid grid-cols-[52px_1fr] gap-3 text-[14px]">
                <span className="tabular-nums text-muted">{relogio(m.s)}</span>
                <span className={cx(m.tipo === 'ruim' && 'font-medium text-bad', m.tipo === 'atencao' && 'text-warn')}>{m.empresa && <b className="font-semibold text-ink">{m.empresa}: </b>}{m.texto}</span>
              </li>
            ))}
          </ol>
        </Card>
      </Secao>

      <Secao titulo="Como foi executado">
        <Configuracao run={run} />
        <p className="text-[13px] text-muted">
          Cada empresa tem o seu robô, todos ao mesmo tempo, dentro do próprio servidor (numa linha separada), e conversa com a API pelo mesmo caminho dos celulares: cardápio, QR da mesa, comanda, pedidos, chamado, fidelidade, conta e avaliação.
          A equipe (cozinha, garçom e caixa) fica com a tela ao vivo aberta e, de tempos em tempos, a conexão cai e volta, como um tablet de verdade no Wi-Fi.
          Os números do servidor (processador, memória, atraso da API e banco) são do servidor inteiro, então mostram também o efeito nas outras empresas.
          Como o robô chama a API por dentro do servidor, a internet e o HTTPS não entram na conta: no celular de verdade some uns 50 a 200 ms de rede.
        </p>
      </Secao>

      {apagar && (
        <Modal title="Apagar este teste?" onClose={() => setApagar(false)}>
          <p className="text-[15px] text-muted">Some do histórico com os gráficos e as falhas. A cópia de teste da empresa continua (dá para descartar em Testes).</p>
          <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setApagar(false)}>Cancelar</Button><Button variant="danger" onClick={() => void remover()}>Apagar</Button></div>
        </Modal>
      )}
    </div>
  )
}
