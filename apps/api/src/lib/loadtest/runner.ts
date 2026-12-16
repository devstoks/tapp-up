/**
 * Quem liga, acompanha e desliga o robô de carga (linha principal da API).
 *
 *  - Prepara a cópia de teste da empresa escolhida (a empresa real nunca é tocada).
 *  - Liga o robô numa linha de execução separada (worker.ts) e, a cada 5 s, junta o que ele mediu com a saúde do
 *    servidor: processador e memória da máquina, quanto a API está engasgando (atraso do event loop), tempo do banco
 *    e quantas telas ao vivo estão abertas (de TODAS as empresas: é o que mostra se o teste incomoda as outras).
 *  - Proteção: se o servidor começar a sofrer, o teste para sozinho e anota o porquê.
 *  - Guarda tudo em load_test_runs para a tela de resultado (gráficos, falhas, linha do tempo).
 * Um teste por vez.
 */
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { Worker } from 'node:worker_threads'
import type { Db } from '../../db.js'
import type { Config } from '../../env.js'
import type { EventHub } from '../events.js'
import type { TenantCache } from '../tenant.js'
import { HttpError } from '../errors.js'
import { at, writeAudit, type Actor } from '../audit.js'
import { explicarFalha, type LoadTestConfig, type SeriesPoint } from '../../shared/loadtest.js'
import { prepareSandbox, sandboxHost } from './sandbox.js'
import type { ActionStat, Failure, Totais, WorkerInput, WorkerMsg } from './worker.js'

type Marco = { s: number; texto: string; tipo: 'info' | 'atencao' | 'ruim' }
type Veredito = { tipo: 'ok' | 'atencao' | 'ruim'; texto: string }

type Active = {
  id: string
  startedAt: number
  config: LoadTestConfig
  worker: Worker
  series: SeriesPoint[]
  acoes: ActionStat[]
  totais: Totais | null
  failures: Failure[]
  timeline: Marco[]
  sandbox: { id: string; slug: string; name: string; created: boolean }
  source: { id: string; name: string }
  endStatus: 'DONE' | 'STOPPED' | 'ABORTED' | 'FAILED' | null
  endReason: string | null
  seguidas: { resposta: number; atraso: number }
  finished: Promise<void>
  /** Gravação periódica em andamento (a final espera ela, senão um "RUNNING" atrasado sobrescreveria o resultado). */
  saving: Promise<void> | null
  closing: boolean
}

// ───────────── Saúde do servidor ─────────────
let lastCpu: { busy: number; total: number } | null = null
async function machineCpu(): Promise<number | null> {
  try {
    const line = (await readFile('/proc/stat', 'utf8')).split('\n')[0]!
    const v = line.trim().split(/\s+/).slice(1).map(Number)
    const idle = (v[3] ?? 0) + (v[4] ?? 0)
    const total = v.reduce((a, b) => a + b, 0)
    const prev = lastCpu
    lastCpu = { busy: total - idle, total }
    if (!prev || total === prev.total) return null
    return Math.round((100 * (lastCpu.busy - prev.busy)) / (total - prev.total))
  } catch {
    const l = os.loadavg()[0] ?? 0
    return Number.isFinite(l) ? Math.min(100, Math.round((l / Math.max(1, os.cpus().length)) * 100)) : null
  }
}
async function machineMemory(): Promise<number | null> {
  const total = os.totalmem()
  if (!total) return null
  try {
    const m = /^MemAvailable:\s+(\d+)\s+kB/m.exec(await readFile('/proc/meminfo', 'utf8'))
    if (m) return Math.round((100 * (total - Number(m[1]) * 1024)) / total)
  } catch { /* fora do Linux */ }
  return Math.round((100 * (total - os.freemem())) / total)
}

const percentil = (l: number[], p: number) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! : 0 }

export class LoadTestRunner {
  /** Endereço onde a própria API escuta (o robô chama por aqui). O server.ts e os testes preenchem. */
  target: string | null = null
  private active: Active | null = null
  private recovered = false
  private loop = monitorEventLoopDelay({ resolution: 10 })
  private lastProc = { cpu: process.cpuUsage(), at: performance.now() }

  constructor(private db: Db, private cfg: Config, private events: EventHub, private tenants: TenantCache) {}

  get running() { return this.active ? { id: this.active.id } : null }

  /** Teste que ficou "rodando" porque a API reiniciou no meio: marca como interrompido. */
  async recover() {
    if (this.recovered) return
    this.recovered = true
    await this.db.loadTestRun.updateMany({
      where: { status: 'RUNNING', ...(this.active ? { id: { not: this.active.id } } : {}) },
      data: { status: 'FAILED', endedAt: new Date(), endReason: 'O servidor reiniciou durante o teste (atualização ou queda). Os dados até ali foram guardados.' },
    })
  }

  live(id: string) {
    const a = this.active
    if (!a || a.id !== id) return null
    return { series: a.series, actions: a.acoes, failures: a.failures, timeline: a.timeline, totais: a.totais, sandbox: a.sandbox }
  }

  async start(o: { sourceId: string; config: LoadTestConfig; recreate: boolean; actor: Actor | null; ip?: string }): Promise<string> {
    await this.recover()
    if (this.active) throw new HttpError(409, 'Já tem um teste rodando. Espere terminar ou pare o atual.', 'TEST_RUNNING')
    if (!this.target) throw new HttpError(503, 'O robô ainda não sabe o endereço da API. Tente de novo em alguns segundos.', 'NOT_READY')
    const source = await this.db.company.findUnique({ where: { id: o.sourceId }, select: { id: true, name: true, slug: true, isLoadTest: true } })
    if (!source || source.isLoadTest) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')

    const sandbox = await prepareSandbox(this.db, this.cfg, source.id, { recreate: o.recreate, actor: o.actor, ip: o.ip })
    this.tenants.invalidate(sandbox.slug)
    const run = await this.db.$transaction(async (tx) => {
      const r = await tx.loadTestRun.create({ data: { sourceCompanyId: source.id, sandboxCompanyId: sandbox.id, createdById: o.actor?.id ?? null, config: o.config as object } })
      await writeAudit(tx, {
        action: 'loadtest.started', actor: o.actor, company: { id: source.id, slug: source.slug }, ip: o.ip,
        summary: `${at(o.actor)} ligou o robô de carga em ${source.name} (na cópia de teste ${sandbox.slug}): ${o.config.clientesPico} clientes, ${o.config.duracaoMin} min`,
        details: { runId: r.id, config: o.config },
      })
      return r
    })

    const semente = Math.floor(Math.random() * 2 ** 31)
    const input: WorkerInput = { target: this.target, host: sandboxHost(this.cfg, sandbox.slug), config: o.config, semente, tables: sandbox.tables, features: sandbox.features, ordersViaCounter: sandbox.ordersViaCounter, tokens: sandbox.tokens }
    const here = new URL(import.meta.url)
    const ext = here.pathname.endsWith('.ts') ? '.ts' : '.js'
    const worker = new Worker(new URL(`./worker${ext}`, here), { workerData: input })

    let done!: () => void
    const a: Active = {
      id: run.id, startedAt: Date.now(), config: o.config, worker, series: [], acoes: [], totais: null, failures: [], timeline: [],
      sandbox: { id: sandbox.id, slug: sandbox.slug, name: sandbox.name, created: sandbox.created }, source: { id: source.id, name: source.name },
      endStatus: null, endReason: null, seguidas: { resposta: 0, atraso: 0 }, saving: null, closing: false, finished: new Promise<void>((r) => { done = r }),
    }
    this.active = a
    a.timeline.push({ s: 0, tipo: 'info', texto: sandbox.created ? `Cópia de teste criada (${sandbox.slug}) com o cardápio, as mesas e os ajustes de ${source.name}.` : `Cópia de teste reaproveitada (${sandbox.slug}); sobras do teste anterior encerradas.` })
    this.loop.reset(); this.loop.enable()
    this.lastProc = { cpu: process.cpuUsage(), at: performance.now() }
    void machineCpu()

    let janelas = 0
    worker.on('message', (m: WorkerMsg) => {
      if (m.t === 'falha') { if (a.failures.length < 300) a.failures.push(m.falha) }
      else if (m.t === 'marco') a.timeline.push({ s: m.s, texto: m.texto, tipo: m.tipo })
      else if (m.t === 'janela') {
        a.acoes = m.acoes; a.totais = m.totais
        void this.sample().then((srv) => {
          a.series.push({ t: m.janela.s, clientes: m.janela.clientes, alvo: m.janela.alvo, chegadas: m.janela.chegadas, semMesa: m.janela.semMesa, req: m.janela.req, erros: m.janela.erros, errosGraves: m.janela.errosGraves, p50: m.janela.p50, p95: m.janela.p95, max: m.janela.max, pedidos: m.janela.pedidos, pagos: m.janela.pagos, aoVivo: m.janela.aoVivo, ...srv })
          this.guard(a)
          if (++janelas % 6 === 0 && !a.closing && !a.saving) a.saving = this.persist(a, 'RUNNING').catch(() => {}).finally(() => { a.saving = null })
        })
      } else if (m.t === 'fim') {
        a.acoes = m.acoes; a.totais = m.totais
        void this.finish(a).finally(() => { void worker.terminate(); done() })
      }
    })
    worker.on('error', (e) => {
      a.endStatus = 'FAILED'; a.endReason = `O robô parou por um erro interno: ${e.message}`
      a.timeline.push({ s: Math.round((Date.now() - a.startedAt) / 1000), tipo: 'ruim', texto: a.endReason })
      void this.finish(a).finally(done)
    })
    // Segurança: se o robô travar, ele é desligado 5 min depois do previsto.
    setTimeout(() => { if (this.active === a) { a.endStatus ??= 'FAILED'; a.endReason ??= 'O robô não terminou no tempo previsto e foi desligado.'; a.worker.postMessage({ t: 'parar' }); setTimeout(() => { if (this.active === a) { void a.worker.terminate(); void this.finish(a).finally(done) } }, 15_000) } }, o.config.duracaoMin * 60_000 + 5 * 60_000).unref()
    return run.id
  }

  stop(id: string, actor: Actor | null) {
    const a = this.active
    if (!a || a.id !== id) throw new HttpError(409, 'Este teste não está rodando.', 'NOT_RUNNING')
    if (!a.endStatus) {
      a.endStatus = 'STOPPED'
      a.endReason = `Parado à mão por ${at(actor)}.`
      a.timeline.push({ s: Math.round((Date.now() - a.startedAt) / 1000), tipo: 'atencao', texto: a.endReason })
    }
    a.worker.postMessage({ t: 'parar' })
  }

  /** Espera o teste atual terminar (usado nos testes automáticos). */
  async waitIdle() { await this.active?.finished }

  private async sample() {
    const [cpu, memoria] = await Promise.all([machineCpu(), machineMemory()])
    const now = performance.now()
    const used = process.cpuUsage(this.lastProc.cpu)
    const cpuApi = Math.round(((used.user + used.system) / 1000 / Math.max(1, now - this.lastProc.at)) * 100)
    this.lastProc = { cpu: process.cpuUsage(), at: now }
    const atrasoP99 = Math.round(this.loop.percentile(99) / 1e6)
    this.loop.reset()
    let bancoMs: number | null = null
    const t0 = performance.now()
    try { await this.db.$queryRaw`SELECT 1`; bancoMs = Math.round(performance.now() - t0) } catch { bancoMs = null }
    return { cpu, cpuApi, memoria, memApiMb: Math.round(process.memoryUsage().rss / 1048576), atrasoP99, bancoMs, conexoesAoVivo: this.events.count() }
  }

  /** Proteção das outras empresas: para o teste se o servidor começar a sofrer. */
  private guard(a: Active) {
    if (a.endStatus) return
    const p = a.config.protecao
    const last = a.series.at(-1)!
    const recent = a.series.slice(-6)
    const req = recent.reduce((s, x) => s + x.req, 0)
    const err = recent.reduce((s, x) => s + x.erros, 0)
    a.seguidas.resposta = last.req > 0 && last.p95 > p.respostaMaxMs ? a.seguidas.resposta + 1 : 0
    a.seguidas.atraso = (last.atrasoP99 ?? 0) > p.atrasoMaxMs ? a.seguidas.atraso + 1 : 0
    let motivo: string | null = null
    if (last.t >= 30 && req >= 30 && (100 * err) / req > p.erroMaxPct) motivo = `${Math.round((100 * err) / req)}% das requisições falharam nos últimos 30 s (limite: ${p.erroMaxPct}%).`
    else if (a.seguidas.resposta >= 3) motivo = `As respostas passaram de ${p.respostaMaxMs} ms (p95) por 15 s seguidos.`
    else if (a.seguidas.atraso >= 3) motivo = `A API ficou engasgada (atraso de ${last.atrasoP99} ms) por 15 s seguidos: outras empresas já sentiriam.`
    else if ((last.memoria ?? 0) >= 92) motivo = `A memória do servidor chegou a ${last.memoria}%.`
    if (!motivo) return
    a.endStatus = 'ABORTED'
    a.endReason = `Proteção acionada: ${motivo}`
    a.timeline.push({ s: last.t, tipo: 'ruim', texto: a.endReason })
    a.worker.postMessage({ t: 'parar' })
  }

  private async finish(a: Active) {
    if (this.active !== a || a.closing) return
    a.closing = true
    await a.saving
    this.loop.disable()
    // O que ficou parado na cópia de teste? (pedido que ninguém andou, comanda que não fechou)
    const [pedidos, comandas] = await Promise.all([
      this.db.order.count({ where: { companyId: a.sandbox.id, status: { in: ['RECEIVED', 'PREPARING', 'READY'] }, createdAt: { gte: new Date(a.startedAt) } } }).catch(() => null),
      this.db.tab.count({ where: { companyId: a.sandbox.id, status: { in: ['OPEN', 'BILL_REQUESTED', 'PAYING'] }, openedAt: { gte: new Date(a.startedAt) } } }).catch(() => null),
    ])
    const fim = Math.round((Date.now() - a.startedAt) / 1000)
    a.timeline.push({ s: fim, tipo: 'info', texto: a.endStatus === 'STOPPED' || a.endStatus === 'ABORTED' ? 'Teste encerrado antes do fim.' : 'Teste concluído.' })
    const status = a.endStatus ?? 'DONE'
    try {
      await this.persist(a, status, { pedidosParados: pedidos, comandasAbertas: comandas })
    } finally {
      this.active = null
    }
  }

  private async persist(a: Active, status: string, sobras?: { pedidosParados: number | null; comandasAbertas: number | null }) {
    const summary = resumo(a, sobras)
    await this.db.loadTestRun.update({
      where: { id: a.id },
      data: {
        status, summary: summary as object, series: a.series as object, actions: a.acoes as object, failures: a.failures as object, timeline: a.timeline as object,
        ...(status !== 'RUNNING' ? { endedAt: new Date(), endReason: a.endReason } : {}),
      },
    })
  }
}

/** O resumo e o "veredito" que a tela mostra no topo. */
export function resumo(a: Pick<Active, 'series' | 'acoes' | 'totais' | 'failures' | 'config' | 'endStatus' | 'endReason'>, sobras?: { pedidosParados: number | null; comandasAbertas: number | null }) {
  const s = a.series
  const t = a.totais
  const comReq = s.filter((x) => x.req > 0)
  const p95Tipico = comReq.length ? Math.round(percentil(comReq.map((x) => x.p95), 50)) : null
  const p95Pior = comReq.length ? Math.max(...comReq.map((x) => x.p95)) : null
  const duracao = s.at(-1)?.t ?? 0
  const req = t?.req ?? 0
  const erros = t?.erros ?? 0
  const graves = t?.errosGraves ?? 0
  const pctErro = req ? (100 * erros) / req : 0
  const max = (k: keyof SeriesPoint) => { const v = s.map((x) => x[k]).filter((x): x is number => typeof x === 'number'); return v.length ? Math.max(...v) : null }
  const cpuPico = max('cpu'), memPico = max('memoria'), atrasoPico = max('atrasoP99'), bancoPico = max('bancoMs')
  const clientesPico = max('clientes') ?? 0
  const rpsPico = comReq.length ? Math.max(...comReq.map((x) => x.req / 5)) : 0

  const v: Veredito[] = []
  v.push(graves === 0 ? { tipo: 'ok', texto: 'O servidor não quebrou: nenhum erro interno (5xx), nenhuma queda de conexão.' } : { tipo: 'ruim', texto: `${graves} erros graves (erro interno ou conexão caída). Veja "Onde falhou".` })
  v.push(pctErro < 1 ? { tipo: 'ok', texto: `Erros no total: ${pctErro.toFixed(2)}% das ${req} requisições.` } : pctErro < 5 ? { tipo: 'atencao', texto: `Erros no total: ${pctErro.toFixed(2)}% das requisições. Veja quais ações falharam.` } : { tipo: 'ruim', texto: `Erros no total: ${pctErro.toFixed(1)}% das requisições: muita coisa falhando.` })
  if (p95Tipico != null) v.push(p95Tipico < 400 ? { tipo: 'ok', texto: `Rápido: em geral 95% das respostas saem em até ${p95Tipico} ms (pior momento: ${p95Pior} ms).` } : p95Tipico < 1200 ? { tipo: 'atencao', texto: `Aceitável: 95% das respostas em até ${p95Tipico} ms (pior momento: ${p95Pior} ms). O cliente já sente.` } : { tipo: 'ruim', texto: `Lento: 95% das respostas em até ${p95Tipico} ms (pior momento: ${p95Pior} ms).` })
  if (t?.cozinhaViuP95 != null) v.push(t.cozinhaViuP95 < 2000 ? { tipo: 'ok', texto: `Tempo real: a cozinha viu os pedidos em até ${t.cozinhaViuP95} ms (95% dos casos).` } : { tipo: 'atencao', texto: `A cozinha demorou até ${t.cozinhaViuP95} ms para ver 95% dos pedidos.` })
  if (cpuPico != null) v.push(cpuPico < 70 ? { tipo: 'ok', texto: `Processador do servidor chegou a ${cpuPico}% no pico: sobra fôlego.` } : cpuPico < 90 ? { tipo: 'atencao', texto: `Processador do servidor chegou a ${cpuPico}% no pico: está perto do limite.` } : { tipo: 'ruim', texto: `Processador do servidor bateu ${cpuPico}%: no limite.` })
  if (atrasoPico != null && atrasoPico >= 200) v.push({ tipo: 'atencao', texto: `A API engasgou em algum momento (atraso de ${atrasoPico} ms): todas as empresas sentem isso.` })
  if (bancoPico != null && bancoPico >= 200) v.push({ tipo: 'atencao', texto: `O banco chegou a demorar ${bancoPico} ms para uma consulta simples.` })
  const travados = (sobras?.pedidosParados ?? 0) + (sobras?.comandasAbertas ?? 0)
  if (sobras) v.push(travados === 0 ? { tipo: 'ok', texto: 'Nada ficou travado: todos os pedidos andaram e todas as comandas fecharam.' } : { tipo: a.endStatus === 'DONE' || !a.endStatus ? 'atencao' : 'ok', texto: `No fim ficaram ${sobras.pedidosParados ?? 0} pedidos e ${sobras.comandasAbertas ?? 0} comandas em aberto${a.endStatus === 'DONE' || !a.endStatus ? '.' : ' (normal: o teste foi interrompido).'}` })
  if (t && t.contaNaoFechou > 0) v.push({ tipo: 'atencao', texto: `${t.contaNaoFechou} mesas pediram a conta e não viram "pago" a tempo.` })
  if (t && t.semMesa > 0) v.push({ tipo: 'atencao', texto: `${t.semMesa} pessoas chegaram e não acharam mesa livre (casa lotada): o número de clientes passou do que a casa comporta.` })
  if (a.endStatus === 'ABORTED' && a.endReason) v.unshift({ tipo: 'ruim', texto: a.endReason })

  // Diagnóstico: as falhas agrupadas por tipo, com o porquê.
  const tipos = new Map<string, { titulo: string; porque: string; grave: boolean; total: number; acoes: Set<string> }>()
  for (const ac of a.acoes) {
    for (const [chave, n] of Object.entries(ac.falhas)) {
      const [st, ...rest] = chave.split(' ')
      const status = st === 'rede' ? 0 : Number(st)
      const code = rest.join(' ') || null
      const e = explicarFalha(status, code)
      const k = `${e.titulo}|${code ?? ''}`
      const g = tipos.get(k) ?? { ...e, total: 0, acoes: new Set<string>() }
      g.total += n; g.acoes.add(ac.acao)
      tipos.set(k, g)
    }
  }
  const diagnostico = [...tipos.values()].sort((x, y) => Number(y.grave) - Number(x.grave) || y.total - x.total).map((g) => ({ titulo: g.titulo, porque: g.porque, grave: g.grave, total: g.total, acoes: [...g.acoes] }))

  return {
    duracaoS: duracao, clientesPico, rpsPico: Math.round(rpsPico * 10) / 10, rpsMedio: duracao ? Math.round((req / duracao) * 10) / 10 : 0,
    req, erros, errosGraves: graves, pctErro: Math.round(pctErro * 100) / 100, p95Tipico, p95Pior,
    cpuPico, memPico, atrasoPico, bancoPico, totais: t, sobras: sobras ?? null, veredito: v, diagnostico,
  }
}
