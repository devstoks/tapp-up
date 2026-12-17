/**
 * Quem liga, acompanha e desliga o robô de carga (linha principal da API).
 *
 *  - Uma ou VÁRIAS empresas no mesmo teste (até 20): cada uma ganha a sua cópia de teste (a empresa real nunca é tocada)
 *    e o seu robô, numa linha de execução separada (worker.ts). Todos rodam ao mesmo tempo, como num sábado à noite em
 *    que várias casas lotam juntas.
 *  - A cada 5 s junta o que os robôs mediram (somando as empresas e também empresa por empresa) com a saúde do servidor:
 *    processador e memória da máquina, carga, quanto a API está engasgando (atraso do event loop), tempo e conexões do
 *    banco e quantas telas ao vivo estão abertas (de TODAS as empresas: é o que mostra se o teste incomoda as outras).
 *  - Tudo é medido AQUI, no servidor onde a API roda: abra o painel no domínio de produção para medir a VPS.
 *  - Proteção: se o servidor começar a sofrer, o teste para sozinho e anota o porquê.
 *  - Guarda tudo em load_test_runs para a tela de resultado (gráficos, falhas, linha do tempo) e para o relatório.
 * Um teste por vez.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { Worker } from 'node:worker_threads'
import type { Db } from '../../db.js'
import type { Config } from '../../env.js'
import type { EventHub } from '../events.js'
import type { TenantCache } from '../tenant.js'
import { HttpError } from '../errors.js'
import { at, writeAudit, type Actor } from '../audit.js'
import { DUMMY_HASH } from '../passwords.js'
import { explicarFalha, histCount, histMerge, histNew, histPercentile, MAX_EMPRESAS, type Hist, type LoadTestConfig, type SeriesPoint } from '../../shared/loadtest.js'
import { prepareSandbox, sandboxHost } from './sandbox.js'
import { dbConnections, machineCpu, machineLoad, machineMemory, serverInfo, type ServerInfo } from './machine.js'
import type { ActionRaw, ActionStat, Atividade, Failure, Totais, WorkerInput, WorkerMsg } from './worker.js'

export type Marco = { s: number; texto: string; tipo: 'info' | 'atencao' | 'ruim'; empresa?: string }
type Veredito = { tipo: 'ok' | 'atencao' | 'ruim'; texto: string }
export type FalhaEmpresa = Failure & { empresa?: string }
export type AtividadeItem = { s: number; empresa: string; cor: number; texto: string; tipo: Atividade }
/** O que o teste guarda de cada empresa (coluna targets). */
export type Target = { sourceId: string; sourceName: string; sourceSlug: string; sandboxId: string; sandboxSlug: string; sandboxName: string; clientesPico: number; mesas: number; cor: number; created: boolean }
export type TotaisSoma = Omit<Totais, 'cozinhaViuHist'>

type Pendente = { req: number; erros: number; errosGraves: number; hist: Hist; max: number; chegadas: number; semMesa: number; pedidos: number; pagos: number }
const pendenteNovo = (): Pendente => ({ req: 0, erros: 0, errosGraves: 0, hist: histNew(), max: 0, chegadas: 0, semMesa: 0, pedidos: 0, pagos: 0 })

type Alvo = {
  t: Target
  /** O robô desta empresa: uma linha de execução aqui dentro, ou null quando ele roda no computador de alguém (modo remoto). */
  worker: Worker | null
  acoes: ActionRaw[]
  totais: Totais | null
  agora: { clientes: number; alvo: number; aoVivo: number }
  pend: Pendente
  falhas: number
  terminou: boolean
}

type Active = {
  id: string
  startedAt: number
  config: LoadTestConfig
  alvos: Alvo[]
  series: SeriesPoint[]
  acoes: ActionStat[]
  totais: TotaisSoma | null
  failures: FalhaEmpresa[]
  timeline: Marco[]
  atividade: AtividadeItem[]
  server: ServerInfo
  endStatus: 'DONE' | 'STOPPED' | 'ABORTED' | 'FAILED' | null
  endReason: string | null
  seguidas: { resposta: number; atraso: number }
  relogio: NodeJS.Timeout | null
  finished: Promise<void>
  /** Gravação periódica em andamento (a final espera ela, senão um "RUNNING" atrasado sobrescreveria o resultado). */
  saving: Promise<void> | null
  closing: boolean
  /** Robô rodando no computador de alguém (v30): o servidor só mede a si mesmo e recebe os números pela internet. */
  remoto: Remoto | null
}

type Remoto = {
  chaveHash: Buffer
  /** O que cada robô precisa saber (na mesma ordem de a.alvos); o endereço de destino quem decide é o computador. */
  inputs: Omit<WorkerInput, 'target'>[]
  hosts: Set<string>
  conectado: boolean
  ultimoContato: number
  parar: boolean
  esperando: NodeJS.Timeout | null
  done: () => void
}

/** Quanto tempo o robô no computador tem para se conectar depois de "Ligar", e o silêncio máximo durante o teste. */
const REMOTO_CONECTAR_MS = 15 * 60_000
const REMOTO_SILENCIO_MS = 45_000
const hashChave = (k: string) => createHash('sha256').update(k).digest()

const MAX_FALHAS = 300
const MAX_ATIVIDADE = 150

/** Junta os números por ação de várias empresas (somando as faixas de tempo) e calcula os percentis. */
export function juntarAcoes(listas: ActionRaw[][]): ActionStat[] {
  const m = new Map<string, { n: number; erros: number; max: number; hist: Hist; falhas: Record<string, number> }>()
  for (const l of listas) for (const a of l) {
    const x = m.get(a.acao) ?? { n: 0, erros: 0, max: 0, hist: histNew(), falhas: {} }
    x.n += a.n; x.erros += a.erros; x.max = Math.max(x.max, a.max); histMerge(x.hist, a.hist)
    for (const [k, v] of Object.entries(a.falhas)) x.falhas[k] = (x.falhas[k] ?? 0) + v
    m.set(a.acao, x)
  }
  // o percentil sai do limite de cima da faixa: nunca passa do maior tempo medido de verdade
  const pc = (h: Hist, p: number, max: number) => Math.min(max, histPercentile(h, p))
  return [...m.entries()].map(([acao, x]) => ({ acao, n: x.n, erros: x.erros, p50: pc(x.hist, 50, x.max), p95: pc(x.hist, 95, x.max), p99: pc(x.hist, 99, x.max), max: x.max, falhas: x.falhas }))
}

/** Soma os totais das empresas; o "a cozinha viu em" sai das faixas de tempo somadas. */
export function somarTotais(l: (Totais | null)[]): TotaisSoma | null {
  const v = l.filter((x): x is Totais => !!x)
  if (!v.length) return null
  const hist = histNew()
  const out: Record<string, number | null> = {}
  for (const t of v) {
    histMerge(hist, t.cozinhaViuHist ?? [])
    for (const [k, n] of Object.entries(t)) if (typeof n === 'number' && !k.startsWith('cozinhaViu')) out[k] = ((out[k] as number) ?? 0) + n
  }
  const tem = histCount(hist) > 0
  return { ...(out as unknown as TotaisSoma), cozinhaViuP50: tem ? histPercentile(hist, 50) : null, cozinhaViuP95: tem ? histPercentile(hist, 95) : null }
}

export class LoadTestRunner {
  /** Endereço onde a própria API escuta (o robô chama por aqui). O server.ts e os testes preenchem. */
  target: string | null = null
  private active: Active | null = null
  private recovered = false
  private loop = monitorEventLoopDelay({ resolution: 10 })
  private lastProc = { cpu: process.cpuUsage(), at: performance.now() }

  constructor(private db: Db, private cfg: Config, private events: EventHub, private tenants: TenantCache) {}

  get running() { return this.active ? { id: this.active.id } : null }

  /** A máquina onde a API está (para a tela mostrar de onde vêm os números antes mesmo de ligar um teste). */
  machine() { return serverInfo(this.db, this.cfg) }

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
    return {
      series: a.series, actions: a.acoes, failures: a.failures, timeline: a.timeline, totais: a.totais, server: a.server,
      atividade: a.atividade.slice(-60), targets: a.alvos.map((x) => x.t),
      porEmpresa: porEmpresa(a),
      remoto: a.remoto ? { conectado: a.remoto.conectado, desde: new Date(a.startedAt).toISOString() } : null,
    }
  }

  /** Alguma destas empresas (ou a cópia dela) está no teste que roda agora? */
  usesAny(ids: string[]) { return !!this.active?.alvos.some((x) => ids.includes(x.t.sourceId) || ids.includes(x.t.sandboxId)) }

  // ───────────── "Ver como a casa": entrar no painel da cópia de teste ─────────────
  private entradas = new Map<string, { companyId: string; userId: string; exp: number }>()

  /**
   * Gera um código de uso único (vale 2 min) para abrir o painel da cópia de teste sem senha. Só para cópias de teste:
   * uma empresa de verdade nunca é aberta por aqui. Quem entra é o usuário "Observador" da cópia (dono), assim o que
   * ele fizer aparece com esse nome e não como um dos robôs.
   */
  async entryCode(sandboxId: string, actor: Actor | null, ip?: string) {
    const c = await this.db.company.findUnique({ where: { id: sandboxId }, select: { id: true, slug: true, isLoadTest: true, status: true } })
    if (!c || !c.isLoadTest || c.status === 'CANCELED') throw new HttpError(404, 'Cópia de teste não encontrada.', 'NOT_FOUND')
    const email = 'observador@robo.teste'
    let u = await this.db.companyUser.findFirst({ where: { companyId: c.id, email } })
    if (!u) u = await this.db.companyUser.create({ data: { companyId: c.id, email, name: 'Observador (painel UPVO)', passwordHash: DUMMY_HASH, role: 'OWNER', tutorialSeenAt: new Date() } })
    else if (!u.active) await this.db.companyUser.update({ where: { id: u.id }, data: { active: true } })
    const now = Date.now()
    for (const [k, v] of this.entradas) if (v.exp < now) this.entradas.delete(k)
    const code = randomBytes(24).toString('base64url')
    this.entradas.set(code, { companyId: c.id, userId: u.id, exp: now + 120_000 })
    await writeAudit(this.db, { action: 'loadtest.sandbox_viewed', actor, company: c, ip, summary: `${at(actor)} abriu o painel da cópia de teste ${c.slug}` })
    return { code, slug: c.slug }
  }

  /** Troca o código pelo usuário (uma vez só, e só na cópia certa). */
  useEntryCode(code: string, companyId: string): string | null {
    const e = this.entradas.get(code)
    if (!e) return null
    this.entradas.delete(code)
    if (e.exp < Date.now() || e.companyId !== companyId) return null
    return e.userId
  }

  async start(o: { targets: { companyId: string; clientesPico?: number }[]; config: LoadTestConfig; recreate: boolean; actor: Actor | null; ip?: string; remoto?: boolean }): Promise<{ id: string; chave: string | null }> {
    await this.recover()
    if (this.active) throw new HttpError(409, 'Já tem um teste rodando. Espere terminar ou pare o atual.', 'TEST_RUNNING')
    if (!this.target && !o.remoto) throw new HttpError(503, 'O robô ainda não sabe o endereço da API. Tente de novo em alguns segundos.', 'NOT_READY')
    if (!o.targets.length || o.targets.length > MAX_EMPRESAS) throw new HttpError(400, `Escolha de 1 a ${MAX_EMPRESAS} empresas.`, 'VALIDATION')
    const sources = await this.db.company.findMany({ where: { id: { in: o.targets.map((t) => t.companyId) }, isLoadTest: false }, select: { id: true, name: true, slug: true } })
    if (sources.length !== o.targets.length) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')

    // Prepara as cópias uma por uma (a mesma empresa nunca é tocada; se uma falhar, nenhum robô liga).
    const preparados: { t: Target; input: Omit<WorkerInput, 'target' | 'semente' | 'config'> }[] = []
    for (const [i, alvo] of o.targets.entries()) {
      const src = sources.find((x) => x.id === alvo.companyId)!
      const sb = await prepareSandbox(this.db, this.cfg, src.id, { recreate: o.recreate, actor: o.actor, ip: o.ip })
      this.tenants.invalidate(sb.slug)
      preparados.push({
        t: { sourceId: src.id, sourceName: src.name, sourceSlug: src.slug, sandboxId: sb.id, sandboxSlug: sb.slug, sandboxName: sb.name, clientesPico: alvo.clientesPico ?? o.config.clientesPico, mesas: sb.tables.length, cor: i, created: sb.created },
        input: { host: sandboxHost(this.cfg, sb.slug), tables: sb.tables, features: sb.features, ordersViaCounter: sb.ordersViaCounter, tokens: sb.tokens },
      })
    }
    const server = await serverInfo(this.db, this.cfg)
    const targets = preparados.map((p) => p.t)
    const totalClientes = targets.reduce((n, t) => n + t.clientesPico, 0)
    const run = await this.db.$transaction(async (tx) => {
      const r = await tx.loadTestRun.create({
        data: { sourceCompanyId: targets[0]!.sourceId, sandboxCompanyId: targets[0]!.sandboxId, createdById: o.actor?.id ?? null, config: o.config as object, targets: targets as object, server: server as object },
      })
      for (const t of targets) {
        await writeAudit(tx, {
          action: 'loadtest.started', actor: o.actor, company: { id: t.sourceId, slug: t.sourceSlug }, ip: o.ip,
          summary: `${at(o.actor)} ligou o robô de carga${o.remoto ? ' (rodando no computador)' : ''} em ${t.sourceName} (na cópia de teste ${t.sandboxSlug}): ${t.clientesPico} clientes, ${o.config.duracaoMin} min${targets.length > 1 ? `, junto com mais ${targets.length - 1} empresa(s)` : ''}`,
          details: { runId: r.id, config: o.config, empresas: targets.length, totalClientes },
        })
      }
      return r
    })

    let done!: () => void
    const a: Active = {
      id: run.id, startedAt: Date.now(), config: o.config, alvos: [], series: [], acoes: [], totais: null, failures: [], timeline: [], atividade: [], server,
      endStatus: null, endReason: null, seguidas: { resposta: 0, atraso: 0 }, relogio: null, saving: null, closing: false, finished: new Promise<void>((r) => { done = r }), remoto: null,
    }
    this.active = a
    const porEmpresaMax = Math.ceil(MAX_FALHAS / targets.length)

    if (o.remoto) {
      // Modo "robô no computador": nada de robô aqui. Guarda o que o computador vai precisar e espera ele se conectar.
      const chave = randomBytes(24).toString('base64url')
      for (const p of preparados) a.alvos.push({ t: p.t, worker: null, acoes: [], totais: null, agora: { clientes: 0, alvo: 0, aoVivo: 0 }, pend: pendenteNovo(), falhas: 0, terminou: false })
      a.remoto = {
        chaveHash: hashChave(chave),
        inputs: preparados.map((p) => ({ ...p.input, semente: Math.floor(Math.random() * 2 ** 31), config: { ...o.config, clientesPico: p.t.clientesPico }, remoto: { chave } })),
        hosts: new Set(preparados.map((p) => p.input.host.toLowerCase())),
        conectado: false, ultimoContato: Date.now(), parar: false, esperando: null, done,
      }
      a.timeline.push({ s: 0, tipo: 'info', texto: `Cópias prontas (${targets.length === 1 ? '1 empresa' : `${targets.length} empresas`}, até ${totalClientes} clientes no pico). Esperando o robô no computador se conectar (até ${REMOTO_CONECTAR_MS / 60_000} min).` })
      for (const t of targets) a.timeline.push({ s: 0, tipo: 'info', empresa: t.sourceName, texto: t.created ? `Cópia de teste criada (${t.sandboxSlug}).` : `Cópia de teste reaproveitada (${t.sandboxSlug}); sobras do teste anterior encerradas.` })
      a.remoto.esperando = setTimeout(() => {
        if (this.active !== a || a.remoto?.conectado) return
        a.endStatus = 'FAILED'; a.endReason = 'O robô no computador não se conectou a tempo. Ligue de novo e rode o comando logo em seguida.'
        for (const x of a.alvos) x.terminou = true
        void this.finish(a).finally(done)
      }, REMOTO_CONECTAR_MS)
      a.remoto.esperando.unref()
      return { id: run.id, chave }
    }

    a.timeline.push({ s: 0, tipo: 'info', texto: `Teste ligado em ${server.hostname} (${server.ambiente}, ${server.processador.nucleos} núcleos, ${Math.round(server.memoriaTotalMb / 1024 * 10) / 10} GB de memória): ${targets.length === 1 ? '1 empresa' : `${targets.length} empresas ao mesmo tempo`}, até ${totalClientes} clientes no pico.` })
    for (const t of targets) a.timeline.push({ s: 0, tipo: 'info', empresa: t.sourceName, texto: t.created ? `Cópia de teste criada (${t.sandboxSlug}) com o cardápio, as fotos, as mesas e os ajustes de ${t.sourceName}.` : `Cópia de teste reaproveitada (${t.sandboxSlug}); sobras do teste anterior encerradas.` })
    this.loop.reset(); this.loop.enable()
    this.lastProc = { cpu: process.cpuUsage(), at: performance.now() }
    void machineCpu()

    const here = new URL(import.meta.url)
    const ext = here.pathname.endsWith('.ts') ? '.ts' : '.js'
    for (const p of preparados) {
      const input: WorkerInput = { ...p.input, target: this.target!, semente: Math.floor(Math.random() * 2 ** 31), config: { ...o.config, clientesPico: p.t.clientesPico } }
      const worker = new Worker(new URL(`./worker${ext}`, here), { workerData: input })
      const alvo: Alvo = { t: p.t, worker, acoes: [], totais: null, agora: { clientes: 0, alvo: 0, aoVivo: 0 }, pend: pendenteNovo(), falhas: 0, terminou: false }
      a.alvos.push(alvo)
      const nome = targets.length > 1 ? p.t.sourceName : undefined
      worker.on('message', (m: WorkerMsg) => this.receber(a, alvo, m, nome, porEmpresaMax, done))
      worker.on('error', (e) => {
        alvo.terminou = true
        if (!a.endStatus) { a.endStatus = 'FAILED'; a.endReason = `O robô de ${p.t.sourceName} parou por um erro interno: ${e.message}` }
        a.timeline.push({ s: Math.round((Date.now() - a.startedAt) / 1000), tipo: 'ruim', empresa: nome, texto: `O robô parou por um erro interno: ${e.message}` })
        this.pararTodos(a)
        if (a.alvos.every((x) => x.terminou)) void this.finish(a).finally(done)
      })
    }
    this.ligarRelogio(a, done)
    return { id: run.id, chave: null }
  }

  /** Uma mensagem de um robô (daqui de dentro ou do computador): junta nos números do teste. */
  private receber(a: Active, alvo: Alvo, m: WorkerMsg, nome: string | undefined, porEmpresaMax: number, done: () => void) {
    if (alvo.terminou && m.t !== 'fim') return
    if (m.t === 'falha') { if (alvo.falhas < porEmpresaMax && a.failures.length < MAX_FALHAS) { alvo.falhas++; a.failures.push({ ...m.falha, empresa: alvo.t.sourceName }) } }
    else if (m.t === 'marco') a.timeline.push({ s: m.s, texto: m.texto, tipo: m.tipo, empresa: nome })
    else if (m.t === 'atividade') {
      a.atividade.push({ s: Math.round((Date.now() - a.startedAt) / 1000), empresa: alvo.t.sourceName, cor: alvo.t.cor, texto: m.texto, tipo: m.tipo })
      if (a.atividade.length > MAX_ATIVIDADE) a.atividade.splice(0, a.atividade.length - MAX_ATIVIDADE)
    } else if (m.t === 'janela') {
      const j = m.janela, q = alvo.pend
      alvo.acoes = m.acoes; alvo.totais = m.totais
      alvo.agora = { clientes: j.clientes, alvo: j.alvo, aoVivo: j.aoVivo }
      q.req += j.req; q.erros += j.erros; q.errosGraves += j.errosGraves; q.chegadas += j.chegadas; q.semMesa += j.semMesa; q.pedidos += j.pedidos; q.pagos += j.pagos
      q.max = Math.max(q.max, j.max); histMerge(q.hist, j.hist)
    } else if (m.t === 'fim') {
      if (alvo.terminou) return
      alvo.acoes = m.acoes; alvo.totais = m.totais; alvo.terminou = true
      if (alvo.worker) void alvo.worker.terminate()
      if (a.alvos.every((x) => x.terminou)) void this.finish(a).finally(done)
    }
  }

  /** Pede a todos os robôs que parem (os de dentro na hora; o do computador na próxima vez que ele mandar números). */
  private pararTodos(a: Active) {
    for (const x of a.alvos) if (!x.terminou) x.worker?.postMessage({ t: 'parar' })
    if (a.remoto) a.remoto.parar = true
  }

  private ligarRelogio(a: Active, done: () => void) {
    // O relógio do teste: a cada 5 s fecha um ponto dos gráficos com tudo o que os robôs mandaram e a saúde do servidor.
    let janelas = 0
    a.relogio = setInterval(() => {
      void this.tick(a).then(() => {
        this.guard(a)
        // Robô no computador que sumiu (internet caiu, computador dormiu, terminal fechado): encerra com o que já chegou.
        const r = a.remoto
        if (r && !a.closing && Date.now() - r.ultimoContato > REMOTO_SILENCIO_MS) {
          a.endStatus ??= 'FAILED'
          a.endReason ??= `O robô no computador parou de mandar notícias há mais de ${REMOTO_SILENCIO_MS / 1000} s (internet caiu, o computador dormiu ou o terminal foi fechado).`
          a.timeline.push({ s: Math.round((Date.now() - a.startedAt) / 1000), tipo: 'ruim', texto: a.endReason })
          for (const x of a.alvos) x.terminou = true
          void this.finish(a).finally(done)
          return
        }
        if (++janelas % 6 === 0 && !a.closing && !a.saving) a.saving = this.persist(a, 'RUNNING').catch(() => {}).finally(() => { a.saving = null })
      })
    }, 5000)
    // Segurança: se algum robô travar, todos são desligados 5 min depois do previsto.
    setTimeout(() => {
      if (this.active !== a) return
      a.endStatus ??= 'FAILED'; a.endReason ??= 'O robô não terminou no tempo previsto e foi desligado.'
      this.pararTodos(a)
      setTimeout(() => { if (this.active === a) { for (const x of a.alvos) { x.terminou = true; void x.worker?.terminate() } void this.finish(a).finally(done) } }, 15_000)
    }, a.config.duracaoMin * 60_000 + 5 * 60_000).unref()
  }

  // ───────────── Robô no computador (modo remoto) ─────────────

  private remotoDe(id: string, chave: string) {
    const a = this.active
    if (!a || a.id !== id || !a.remoto) throw new HttpError(404, 'Este teste não está esperando um robô no computador (já terminou ou foi parado).', 'NOT_RUNNING')
    const h = hashChave(chave)
    if (!timingSafeEqual(h, a.remoto.chaveHash)) throw new HttpError(403, 'Chave do teste errada.', 'BAD_KEY')
    return { a, r: a.remoto }
  }

  /** O computador se conectou: entrega o que cada robô precisa e liga o relógio do teste a partir de agora. */
  remoteConnect(id: string, chave: string) {
    const { a, r } = this.remotoDe(id, chave)
    if (r.conectado) throw new HttpError(409, 'Já tem um computador rodando este teste.', 'ALREADY_CONNECTED')
    if (a.endStatus) throw new HttpError(409, 'Este teste já foi parado.', 'NOT_RUNNING')
    r.conectado = true; r.ultimoContato = Date.now()
    if (r.esperando) clearTimeout(r.esperando)
    a.startedAt = Date.now()
    this.loop.reset(); this.loop.enable()
    this.lastProc = { cpu: process.cpuUsage(), at: performance.now() }
    a.timeline.push({ s: 0, tipo: 'info', texto: 'Robô no computador conectado: o teste começou agora. Os tempos medidos incluem o caminho pela internet (Cloudflare → VPS).' })
    this.ligarRelogio(a, r.done)
    return { inputs: r.inputs, duracaoMin: a.config.duracaoMin }
  }

  /** Números que o computador mandou (lotes por empresa, na ordem de a.alvos). Responde se é para parar. */
  remoteIngest(id: string, chave: string, lotes: { i: number; msgs: WorkerMsg[] }[]) {
    const { a, r } = this.remotoDe(id, chave)
    if (!r.conectado) throw new HttpError(409, 'Conecte antes de mandar números.', 'NOT_CONNECTED')
    r.ultimoContato = Date.now()
    const porEmpresaMax = Math.ceil(MAX_FALHAS / a.alvos.length)
    const nomeDe = (x: Alvo) => (a.alvos.length > 1 ? x.t.sourceName : undefined)
    for (const l of lotes) {
      const alvo = a.alvos[l.i]
      if (!alvo) continue
      for (const m of l.msgs) this.receber(a, alvo, m, nomeDe(alvo), porEmpresaMax, r.done)
    }
    return { parar: r.parar || !!a.endStatus }
  }

  /** A chamada veio de um robô no computador, para uma cópia deste teste? (aí vale o endereço de internet simulado) */
  remoteIpOk(host: string | undefined, chave: string) {
    const r = this.active?.remoto
    if (!r || !r.conectado || !host) return false
    if (!r.hosts.has(host.toLowerCase().split(':')[0]!)) return false
    const h = hashChave(chave)
    return timingSafeEqual(h, r.chaveHash)
  }

  stop(id: string, actor: Actor | null) {
    const a = this.active
    if (!a || a.id !== id) throw new HttpError(409, 'Este teste não está rodando.', 'NOT_RUNNING')
    if (!a.endStatus) {
      a.endStatus = 'STOPPED'
      a.endReason = `Parado à mão por ${at(actor)}.`
      a.timeline.push({ s: Math.round((Date.now() - a.startedAt) / 1000), tipo: 'atencao', texto: a.endReason })
    }
    this.pararTodos(a)
    // Robô no computador que nem chegou a se conectar: não há quem avisar, encerra aqui mesmo.
    if (a.remoto && !a.remoto.conectado) {
      if (a.remoto.esperando) clearTimeout(a.remoto.esperando)
      for (const x of a.alvos) x.terminou = true
      void this.finish(a).finally(a.remoto.done)
    }
  }

  /** Espera o teste atual terminar (usado nos testes automáticos). */
  async waitIdle() { await this.active?.finished }

  /** Fecha um ponto dos gráficos (o somatório das empresas + cada empresa + o servidor). */
  private async tick(a: Active) {
    const hist = histNew()
    const ponto = { req: 0, erros: 0, errosGraves: 0, max: 0, chegadas: 0, semMesa: 0, pedidos: 0, pagos: 0, clientes: 0, alvo: 0, aoVivo: 0 }
    const pe: NonNullable<SeriesPoint['porEmpresa']> = {}
    for (const x of a.alvos) {
      const q = x.pend
      histMerge(hist, q.hist)
      ponto.req += q.req; ponto.erros += q.erros; ponto.errosGraves += q.errosGraves; ponto.max = Math.max(ponto.max, q.max)
      ponto.chegadas += q.chegadas; ponto.semMesa += q.semMesa; ponto.pedidos += q.pedidos; ponto.pagos += q.pagos
      ponto.clientes += x.agora.clientes; ponto.alvo += x.agora.alvo; ponto.aoVivo += x.agora.aoVivo
      pe[x.t.sourceSlug] = { clientes: x.agora.clientes, req: q.req, erros: q.erros, p95: Math.min(q.max, histPercentile(q.hist, 95)), pedidos: q.pedidos }
      x.pend = pendenteNovo()
    }
    a.acoes = juntarAcoes(a.alvos.map((x) => x.acoes))
    a.totais = somarTotais(a.alvos.map((x) => x.totais))
    const srv = await this.sample()
    a.series.push({
      t: Math.round((Date.now() - a.startedAt) / 1000), ...ponto, p50: Math.min(ponto.max, histPercentile(hist, 50)), p95: Math.min(ponto.max, histPercentile(hist, 95)), ...srv,
      ...(a.alvos.length > 1 ? { porEmpresa: pe } : {}),
    })
  }

  private async sample() {
    const [cpu, memoria, bancoConexoes] = await Promise.all([machineCpu(), machineMemory(), dbConnections(this.db)])
    const now = performance.now()
    const used = process.cpuUsage(this.lastProc.cpu)
    const cpuApi = Math.round(((used.user + used.system) / 1000 / Math.max(1, now - this.lastProc.at)) * 100)
    this.lastProc = { cpu: process.cpuUsage(), at: now }
    const atrasoP99 = Math.round(this.loop.percentile(99) / 1e6)
    this.loop.reset()
    let bancoMs: number | null = null
    const t0 = performance.now()
    try { await this.db.$queryRaw`SELECT 1`; bancoMs = Math.round(performance.now() - t0) } catch { bancoMs = null }
    return { cpu, cpuApi, memoria, memApiMb: Math.round(process.memoryUsage().rss / 1048576), atrasoP99, bancoMs, conexoesAoVivo: this.events.count(), carga: machineLoad(), bancoConexoes }
  }

  /** Proteção das outras empresas: para o teste se o servidor começar a sofrer. */
  private guard(a: Active) {
    if (a.endStatus || !a.series.length) return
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
    this.pararTodos(a)
  }

  private async finish(a: Active) {
    if (this.active !== a || a.closing) return
    a.closing = true
    if (a.relogio) clearInterval(a.relogio)
    await a.saving
    await this.tick(a).catch(() => {}) // o último pedaço (desde o último ponto)
    this.loop.disable()
    // O que ficou parado nas cópias de teste? (pedido que ninguém andou, comanda que não fechou)
    const ids = a.alvos.map((x) => x.t.sandboxId)
    const desde = new Date(a.startedAt)
    const [pedidos, comandas] = await Promise.all([
      this.db.order.groupBy({ by: ['companyId'], where: { companyId: { in: ids }, status: { in: ['RECEIVED', 'PREPARING', 'READY'] }, createdAt: { gte: desde } }, _count: { _all: true } }).catch(() => null),
      this.db.tab.groupBy({ by: ['companyId'], where: { companyId: { in: ids }, status: { in: ['OPEN', 'BILL_REQUESTED', 'PAYING'] }, openedAt: { gte: desde } }, _count: { _all: true } }).catch(() => null),
    ])
    const soma = (l: { _count: { _all: number } }[] | null) => (l ? l.reduce((n, x) => n + x._count._all, 0) : null)
    const fim = Math.round((Date.now() - a.startedAt) / 1000)
    a.timeline.push({ s: fim, tipo: 'info', texto: a.endStatus === 'STOPPED' || a.endStatus === 'ABORTED' ? 'Teste encerrado antes do fim.' : 'Teste concluído.' })
    const status = a.endStatus ?? 'DONE'
    const sobrasPor = Object.fromEntries(a.alvos.map((x) => [x.t.sourceSlug, {
      pedidosParados: pedidos?.find((p) => p.companyId === x.t.sandboxId)?._count._all ?? (pedidos ? 0 : null),
      comandasAbertas: comandas?.find((p) => p.companyId === x.t.sandboxId)?._count._all ?? (comandas ? 0 : null),
    }]))
    try {
      await this.persist(a, status, { pedidosParados: soma(pedidos), comandasAbertas: soma(comandas) }, sobrasPor)
    } finally {
      this.active = null
    }
  }

  private async persist(a: Active, status: string, sobras?: { pedidosParados: number | null; comandasAbertas: number | null }, sobrasPor?: Record<string, { pedidosParados: number | null; comandasAbertas: number | null }>) {
    const summary = { ...resumo(a, sobras), porEmpresa: porEmpresa(a, sobrasPor), atividade: a.atividade.slice(-100) }
    await this.db.loadTestRun.update({
      where: { id: a.id },
      data: {
        status, summary: summary as object, series: a.series as object, actions: a.acoes as object, failures: a.failures as object, timeline: a.timeline as object,
        ...(status !== 'RUNNING' ? { endedAt: new Date(), endReason: a.endReason } : {}),
      },
    })
  }
}

/** Cada empresa do teste, com os números só dela. */
function porEmpresa(a: Active, sobras?: Record<string, { pedidosParados: number | null; comandasAbertas: number | null }>) {
  return a.alvos.map((x) => {
    const hist = histNew()
    let maior = 0
    for (const ac of x.acoes) { histMerge(hist, ac.hist); maior = Math.max(maior, ac.max) }
    const t = x.totais
    const req = t?.req ?? 0
    const viu = t?.cozinhaViuHist && histCount(t.cozinhaViuHist) ? histPercentile(t.cozinhaViuHist, 95) : null
    return {
      slug: x.t.sourceSlug, nome: x.t.sourceName, cor: x.t.cor, sandboxSlug: x.t.sandboxSlug, sandboxId: x.t.sandboxId, mesas: x.t.mesas, clientesPico: x.t.clientesPico,
      clientesAgora: x.agora.clientes, terminou: x.terminou,
      req, erros: t?.erros ?? 0, errosGraves: t?.errosGraves ?? 0, pctErro: req ? Math.round((10000 * (t?.erros ?? 0)) / req) / 100 : 0,
      p50: Math.min(maior, histPercentile(hist, 50)), p95: Math.min(maior, histPercentile(hist, 95)), p99: Math.min(maior, histPercentile(hist, 99)),
      pessoas: t?.pessoas ?? 0, grupos: t?.grupos ?? 0, semMesa: t?.semMesa ?? 0, pedidos: t?.pedidos ?? 0, comandas: t?.comandas ?? 0, comandasPagas: t?.comandasPagas ?? 0,
      contaNaoFechou: t?.contaNaoFechou ?? 0, chamados: t?.chamados ?? 0, recebidoCentavos: t?.recebidoCentavos ?? 0, cozinhaViuP95: viu,
      sobras: sobras?.[x.t.sourceSlug] ?? null,
    }
  })
}

/** O resumo e o "veredito" que a tela mostra no topo. */
export function resumo(a: { series: SeriesPoint[]; acoes: ActionStat[]; totais: TotaisSoma | null; endStatus: Active['endStatus']; endReason: string | null }, sobras?: { pedidosParados: number | null; comandasAbertas: number | null }) {
  const s = a.series
  const t = a.totais
  const comReq = s.filter((x) => x.req > 0)
  const p95s = comReq.map((x) => x.p95).sort((x, y) => x - y)
  const p95Tipico = p95s.length ? p95s[Math.floor(p95s.length / 2)]! : null
  const p95Pior = comReq.length ? Math.max(...comReq.map((x) => x.p95)) : null
  const duracao = s.at(-1)?.t ?? 0
  const req = t?.req ?? 0
  const erros = t?.erros ?? 0
  const graves = t?.errosGraves ?? 0
  const pctErro = req ? (100 * erros) / req : 0
  const max = (k: keyof SeriesPoint) => { const v = s.map((x) => x[k]).filter((x): x is number => typeof x === 'number'); return v.length ? Math.max(...v) : null }
  const cpuPico = max('cpu'), memPico = max('memoria'), atrasoPico = max('atrasoP99'), bancoPico = max('bancoMs'), cargaPico = max('carga'), bancoConexoesPico = max('bancoConexoes'), aoVivoPico = max('conexoesAoVivo')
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
    cpuPico, memPico, atrasoPico, bancoPico, cargaPico, bancoConexoesPico, aoVivoPico, totais: t, sobras: sobras ?? null, veredito: v, diagnostico,
  }
}
