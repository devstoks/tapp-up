/**
 * O robô de carga em si. Roda numa linha de execução separada (worker thread) do mesmo processo da API, para que o
 * trabalho de simular centenas de celulares não trave o atendimento: ele conversa com a API pelo HTTP de verdade,
 * exatamente como os celulares e os tablets da casa, só que na cópia de teste da empresa.
 *
 * Quem participa:
 *  - Clientes: chegam em grupos, em horários sorteados (a curva de movimento diz quanta gente a casa deveria ter);
 *    cada pessoa lê o QR, entra na mesa, olha o cardápio, pede (uma ou várias vezes), às vezes chama o garçom ou cria o
 *    cartão de fidelidade; o primeiro do grupo pede a conta; todos esperam o "pago", alguns avaliam, e vão embora.
 *  - Equipe: caixa (dono), cozinha e garçom com a tela ao vivo aberta, andando com os pedidos nos tempos configurados.
 *
 * A cada 5 s manda para a API (linha principal) um resumo da janela; a linha principal junta com as medidas do servidor.
 */
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import { parentPort, workerData } from 'node:worker_threads'
import { curva, explicarFalha, histAdd, histNew, sorteador, type Hist, type LoadTestConfig } from '../../shared/loadtest.js'

export type WorkerInput = {
  target: string // http://127.0.0.1:porta
  host: string // teste-xxxx.dominio
  config: LoadTestConfig
  semente: number
  tables: { number: string; qr: string }[]
  features: string[]
  ordersViaCounter: boolean
  tokens: { caixa: string; cozinha: string; garcom: string }
  /**
   * Robô rodando no computador de alguém (v30), chamando a API pela internet (https://<cópia>.dominio, passando pela Cloudflare
   * e pelo Nginx). A chave do teste vai em cada chamada: é ela que deixa a API aceitar o "endereço de internet" simulado de cada
   * celular (x-loadtest-ip), só para as cópias de teste deste teste.
   */
  remoto?: { chave: string }
}

/** Números de uma ação até agora (o histograma permite somar empresas diferentes). */
export type ActionRaw = { acao: string; n: number; erros: number; max: number; hist: Hist; falhas: Record<string, number> }
export type ActionStat = { acao: string; n: number; erros: number; p50: number; p95: number; p99: number; max: number; falhas: Record<string, number> }
export type Failure = { s: number; acao: string; metodo: string; rota: string; status: number; code: string | null; msg: string | null; titulo: string; porque: string; grave: boolean }
export type WorkerWindow = {
  s: number; clientes: number; alvo: number; chegadas: number; semMesa: number
  req: number; erros: number; errosGraves: number; hist: Hist; max: number
  pedidos: number; pagos: number; aoVivo: number
}
export type WorkerMsg =
  | { t: 'janela'; janela: WorkerWindow; acoes: ActionRaw[]; totais: Totais }
  | { t: 'falha'; falha: Failure }
  | { t: 'marco'; s: number; texto: string; tipo: 'info' | 'atencao' | 'ruim' }
  | { t: 'atividade'; s: number; texto: string; tipo: Atividade }
  | { t: 'fim'; acoes: ActionRaw[]; totais: Totais }

/** O que aparece no "Acontecendo agora" da tela do teste. */
export type Atividade = 'chegada' | 'pedido' | 'cozinha' | 'pronto' | 'entregue' | 'chamado' | 'conta' | 'pago' | 'avaliacao' | 'fidelidade' | 'lotado'

export type Totais = {
  pessoas: number; grupos: number; semMesa: number; visitasCompletas: number; pedidos: number; comandas: number; comandasPagas: number
  contaNaoFechou: number; chamados: number; fidelidade: number; avaliacoes: number; pagamentos: number; recebidoCentavos: number
  aoVivoAbertas: number; aoVivoFalhas: number; aoVivoQuedas: number; avisosRecebidos: number
  /** avisos que já chegaram com o estado da mesa (o celular não precisou perguntar) */
  estadosRecebidos: number
  /** Só dos celulares (os tablets da equipe ficam de fora) e sem o "ping": é a conta que diz quanto do aviso já chega com o estado. */
  avisosCelular: number
  pingsRecebidos: number
  cozinhaViuP50: number | null; cozinhaViuP95: number | null; req: number; erros: number; errosGraves: number
  /** tempo até a cozinha ver cada pedido, em faixas (para somar várias empresas) */
  cozinhaViuHist: Hist
}

const input = workerData as WorkerInput
const cfg = input.config
const VEL = cfg.velocidade
const DURACAO_MS = cfg.duracaoMin * 60_000
const alvoCurva = curva(cfg.perfil, input.semente)
const rnd = sorteador(input.semente ^ 0x9e3779b9)
const acaso = (a: number, b: number) => a + rnd() * (b - a)
const chance = (p: number) => rnd() < p
const escolher = <T>(l: readonly T[]): T => l[Math.floor(rnd() * l.length)]!
const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))
/** Tempo do restaurante (minutos) → milissegundos de relógio. */
const minutos = ([a, b]: [number, number]) => (acaso(a, b) * 60_000) / VEL

const alvoUrl = new URL(input.target)
const seguro = alvoUrl.protocol === 'https:'
const net = seguro ? https : http
const alvoHost = alvoUrl.hostname
const alvoPorta = Number(alvoUrl.port || (seguro ? 443 : 80))
/** Cabeçalhos do "celular": o endereço de internet simulado e, no robô remoto, a chave do teste. */
const ipHeaders = (ip?: string): Record<string, string> => input.remoto
  ? { 'x-loadtest-key': input.remoto.chave, ...(ip ? { 'x-loadtest-ip': ip } : {}) }
  : (ip ? { 'x-forwarded-for': ip } : {})
// A API fecha uma conexão parada depois de 5 s (padrão do Node). Se o robô reaproveitar a conexão bem nesse instante, ela
// cai (ECONNRESET) sem o servidor ter culpa. Por isso o robô larga as conexões paradas antes (4 s) e, numa leitura (GET)
// que cai assim, tenta de novo uma vez, como o navegador faz.
const agente = seguro ? new https.Agent({ keepAlive: true, maxSockets: 2048, timeout: 4000 }) : new http.Agent({ keepAlive: true, maxSockets: 2048, timeout: 4000 })
const inicio = performance.now()
const agoraS = () => (performance.now() - inicio) / 1000

let parando = false
let terminado = false
const ativo = () => !parando && performance.now() - inicio < DURACAO_MS
const vivo = () => !terminado

// ───────────── Medidas ─────────────
type Acum = { n: number; max: number; hist: Hist; erros: number; falhas: Map<string, number> }
const porAcao = new Map<string, Acum>()
let janela = { req: 0, erros: 0, errosGraves: 0, hist: histNew(), max: 0, chegadas: 0, semMesa: 0, pedidos: 0, pagos: 0 }
const totais: Totais = {
  pessoas: 0, grupos: 0, semMesa: 0, visitasCompletas: 0, pedidos: 0, comandas: 0, comandasPagas: 0, contaNaoFechou: 0, chamados: 0, fidelidade: 0,
  avaliacoes: 0, pagamentos: 0, recebidoCentavos: 0, aoVivoAbertas: 0, aoVivoFalhas: 0, aoVivoQuedas: 0, avisosRecebidos: 0, estadosRecebidos: 0, avisosCelular: 0, pingsRecebidos: 0,
  cozinhaViuP50: null, cozinhaViuP95: null, req: 0, erros: 0, errosGraves: 0, cozinhaViuHist: histNew(),
}
let falhasEnviadas = 0
let clientesNaCasa = 0
let aoVivoAgora = 0
const enviadoEm = new Map<string, number>()
const vistoEm = new Map<string, number>()
const atrasosCozinha: number[] = []

const enviar = (m: WorkerMsg) => parentPort?.postMessage(m)
const marco = (texto: string, tipo: 'info' | 'atencao' | 'ruim' = 'info') => enviar({ t: 'marco', s: Math.round(agoraS()), texto, tipo })
/** "Acontecendo agora": no máximo 3 por segundo, para não inundar a tela (o que passa disso só não aparece na lista). */
let atividadeSeg = 0, atividadeN = 0
const contar = (tipo: Atividade, texto: string) => {
  const seg = Math.floor(agoraS())
  if (seg !== atividadeSeg) { atividadeSeg = seg; atividadeN = 0 }
  if (++atividadeN > 3) return
  enviar({ t: 'atividade', s: Math.round(agoraS()), texto, tipo })
}
const nomeProduto = new Map<string, string>()

const percentil = (ordenado: number[], p: number) => (ordenado.length ? ordenado[Math.min(ordenado.length - 1, Math.floor((p / 100) * ordenado.length))]! : 0)

function registrar(acao: string, metodo: string, rota: string, r: Resp, esperados: number[]) {
  let a = porAcao.get(acao)
  if (!a) porAcao.set(acao, (a = { n: 0, max: 0, hist: histNew(), erros: 0, falhas: new Map() }))
  a.n++; a.max = Math.max(a.max, r.ms); histAdd(a.hist, r.ms)
  janela.req++; totais.req++
  histAdd(janela.hist, r.ms); janela.max = Math.max(janela.max, r.ms)
  if (esperados.includes(r.status)) return
  const code = r.status === 0 ? (r.erro ?? null) : (r.body?.code ?? null)
  const exp = explicarFalha(r.status, code)
  a.erros++; janela.erros++; totais.erros++
  if (exp.grave) { janela.errosGraves++; totais.errosGraves++ }
  const chave = `${r.status === 0 ? 'rede' : r.status}${code ? ` ${code}` : ''}`
  a.falhas.set(chave, (a.falhas.get(chave) ?? 0) + 1)
  // Guardamos os exemplos: as primeiras de cada tipo sempre, e no máximo 300 no total.
  const jaDesteTipo = a.falhas.get(chave)!
  if (falhasEnviadas < 300 && (jaDesteTipo <= 5 || falhasEnviadas < 120)) {
    falhasEnviadas++
    enviar({ t: 'falha', falha: { s: Math.round(agoraS() * 10) / 10, acao, metodo, rota, status: r.status, code, msg: r.body?.error ?? r.body?.message ?? null, ...exp } })
  }
}

function estatisticas(): ActionRaw[] {
  return [...porAcao.entries()].map(([acao, a]) => ({ acao, n: a.n, erros: a.erros, max: Math.round(a.max), hist: [...a.hist], falhas: Object.fromEntries(a.falhas) }))
}

function fecharJanela(): WorkerWindow {
  const w: WorkerWindow = {
    s: Math.round(agoraS()), clientes: clientesNaCasa, alvo: Math.round(cfg.clientesPico * alvoCurva(Math.min(1, (performance.now() - inicio) / DURACAO_MS))),
    chegadas: janela.chegadas, semMesa: janela.semMesa, req: janela.req, erros: janela.erros, errosGraves: janela.errosGraves,
    hist: janela.hist, max: Math.round(janela.max), pedidos: janela.pedidos, pagos: janela.pagos, aoVivo: aoVivoAgora,
  }
  janela = { req: 0, erros: 0, errosGraves: 0, hist: histNew(), max: 0, chegadas: 0, semMesa: 0, pedidos: 0, pagos: 0 }
  const a = [...atrasosCozinha].sort((x, y) => x - y)
  totais.cozinhaViuP50 = a.length ? Math.round(percentil(a, 50)) : null
  totais.cozinhaViuP95 = a.length ? Math.round(percentil(a, 95)) : null
  return w
}

// ───────────── HTTP ─────────────
type Resp = { status: number; body: any; ms: number; erro?: string; cookies: string[]; etag?: string }

async function chamar(metodo: string, caminho: string, o: { corpo?: unknown; cookie?: string; ip?: string; etag?: string } = {}): Promise<Resp> {
  const r = await chamar1(metodo, caminho, o)
  if (metodo === 'GET' && r.status === 0 && (r.erro === 'ECONNRESET' || r.erro === 'EPIPE')) {
    const r2 = await chamar1(metodo, caminho, o)
    return { ...r2, ms: r.ms + r2.ms }
  }
  return r
}

function chamar1(metodo: string, caminho: string, o: { corpo?: unknown; cookie?: string; ip?: string; etag?: string } = {}): Promise<Resp> {
  return new Promise((resolve) => {
    const t0 = performance.now()
    const dados = o.corpo === undefined ? undefined : JSON.stringify(o.corpo)
    const req = net.request({
      host: alvoHost, port: alvoPorta, method: metodo, path: caminho, agent: agente, ...(seguro ? { servername: input.host } : {}),
      headers: {
        host: input.host, accept: 'application/json', 'user-agent': 'TappUp-RoboCarga/2',
        ...ipHeaders(o.ip),
        ...(dados ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(dados) } : {}),
        ...(o.cookie ? { cookie: o.cookie } : {}),
        // Como o navegador: se já tem a versão, pergunta "mudou?" (o servidor responde 304 sem corpo).
        ...(o.etag ? { 'if-none-match': o.etag } : {}),
      },
    }, (res) => {
      const partes: Buffer[] = []
      res.on('data', (c: Buffer) => partes.push(c))
      res.on('end', () => {
        let body: any = null
        const txt = Buffer.concat(partes).toString('utf8')
        if (txt && /json/.test(String(res.headers['content-type']))) { try { body = JSON.parse(txt) } catch { body = null } }
        const sc = res.headers['set-cookie']
        const et = res.headers.etag
        resolve({ status: res.statusCode ?? 0, body, ms: performance.now() - t0, cookies: Array.isArray(sc) ? sc : sc ? [sc] : [], ...(typeof et === 'string' ? { etag: et } : {}) })
      })
      res.on('error', (e: NodeJS.ErrnoException) => resolve({ status: 0, body: null, ms: performance.now() - t0, erro: e.code ?? e.message, cookies: [] }))
    })
    req.setTimeout(30_000, () => req.destroy(Object.assign(new Error('tempo'), { code: 'TEMPO_ESGOTADO' })))
    req.on('error', (e: NodeJS.ErrnoException) => resolve({ status: 0, body: null, ms: performance.now() - t0, erro: e.code ?? e.message, cookies: [] }))
    if (dados) req.write(dados)
    req.end()
  })
}

class Pote {
  private c = new Map<string, string>()
  guardar(lista: string[]) {
    for (const linha of lista) {
      const [par, ...attrs] = linha.split(';')
      const i = par!.indexOf('=')
      const nome = par!.slice(0, i).trim(), valor = par!.slice(i + 1).trim()
      if (!valor || attrs.some((a) => /max-age=0/i.test(a) || /expires=thu, 01 jan 1970/i.test(a))) this.c.delete(nome)
      else this.c.set(nome, valor)
    }
  }
  get texto() { return [...this.c].map(([k, v]) => `${k}=${v}`).join('; ') || undefined }
}

/** Chamada medida, com nome de ação para o relatório. A rota vai "limpa" (sem códigos) para agrupar. */
async function api(acao: string, metodo: string, caminho: string, o: { corpo?: unknown; pote?: Pote; cookie?: string; ip?: string; esperados?: number[]; rota?: string; etag?: string } = {}) {
  const r = await chamar(metodo, caminho, { corpo: o.corpo, cookie: o.pote?.texto ?? o.cookie, ip: o.ip, etag: o.etag })
  o.pote?.guardar(r.cookies)
  if (!terminado) registrar(acao, metodo, o.rota ?? caminho, r, o.esperados ?? [200, 201])
  return r
}

/** Tela ao vivo (SSE): fica conectada e reconecta sozinha, como o navegador. */
function aoVivo(nome: string, caminho: string, cookie: () => string | undefined, ip: string | undefined, aoEvento: (tipo: string, data: any) => void, enquanto: () => boolean, reciclarMs?: () => number) {
  let req: http.ClientRequest | null = null
  let fechado = false
  // Tablets de verdade caem e voltam (Wi-Fi oscilando, tela recarregada): o robô reproduz isso de tempos em tempos.
  let reciclar: NodeJS.Timeout | null = null
  let reciclando = false
  const agendarQueda = () => {
    if (!reciclarMs || fechado) return
    reciclar = setTimeout(() => { if (!fechado && enquanto() && vivo()) { reciclando = true; req?.destroy(); setTimeout(() => { reciclando = false; conectar() }, 1000); agendarQueda() } }, reciclarMs())
  }
  agendarQueda()
  const conectar = () => {
    if (fechado || !enquanto() || !vivo()) return
    req = net.request({
      host: alvoHost, port: alvoPorta, method: 'GET', path: caminho, agent: false, ...(seguro ? { servername: input.host } : {}),
      headers: { host: input.host, accept: 'text/event-stream', 'user-agent': 'TappUp-RoboCarga/2', ...ipHeaders(ip), ...(cookie() ? { cookie: cookie()! } : {}) },
    }, (res) => {
      if (res.statusCode !== 200) {
        totais.aoVivoFalhas++
        let txt = ''
        res.setEncoding('utf8')
        res.on('data', (c) => { txt += c })
        res.on('end', () => {
          let body: any = null
          try { body = JSON.parse(txt) } catch { /* nada */ }
          if (!terminado) registrar(`ao vivo: ${nome}`, 'GET', caminho.replace(/table\/[^/]+/, 'table/:mesa'), { status: res.statusCode ?? 0, body, ms: 0, cookies: [] }, [200])
        })
        if (!fechado) setTimeout(conectar, 5000)
        return
      }
      totais.aoVivoAbertas++
      aoVivoAgora++
      let buf = ''
      let contado = true
      const desconta = () => { if (contado) { contado = false; aoVivoAgora-- } }
      res.setEncoding('utf8')
      res.on('data', (pedaco: string) => {
        buf += pedaco
        let i: number
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const bloco = buf.slice(0, i)
          buf = buf.slice(i + 2)
          if (!bloco.trim() || bloco.startsWith(':') || bloco.startsWith('retry')) continue
          let tipo = 'message', data: any = null
          for (const l of bloco.split('\n')) {
            if (l.startsWith('event:')) tipo = l.slice(6).trim()
            else if (l.startsWith('data:')) { try { data = JSON.parse(l.slice(5).trim()) } catch { data = null } }
          }
          if (tipo !== 'ping') totais.avisosRecebidos++
          try { aoEvento(tipo, data) } catch { /* aviso estranho não derruba o robô */ }
        }
      })
      res.on('end', () => { desconta(); if (!reciclando && !fechado && enquanto() && vivo()) { totais.aoVivoQuedas++; setTimeout(conectar, 1000) } })
      res.on('close', desconta)
      res.on('error', () => {})
    })
    req.on('error', () => { if (reciclando) return; totais.aoVivoFalhas++; if (!fechado && enquanto() && vivo()) setTimeout(conectar, 3000) })
    req.end()
  }
  conectar()
  return { fechar() { fechado = true; if (reciclar) clearTimeout(reciclar); req?.destroy() } }
}

// ───────────── Cardápio (para montar pedidos válidos) ─────────────
type Produto = { id: string; grupos: { min: number; max: number; ids: string[] }[] }
let produtos: Produto[] = []

async function carregarCardapio() {
  const r = await chamar('GET', '/api/tenant/menu')
  const cats = (r.body?.categories ?? []) as any[]
  for (const p of cats.flatMap((c) => c.products ?? []) as any[]) nomeProduto.set(p.id, p.name)
  produtos = cats.flatMap((c) => c.products ?? []).filter((p: any) => !p.soldOut).map((p: any) => ({
    id: p.id,
    grupos: (p.options ?? []).map((g: any) => ({ min: g.minSelect ?? 0, max: g.maxSelect ?? 1, ids: (g.choices ?? []).map((c: any) => c.id) })),
  }))
}

/** 1 a 3 produtos, com as escolhas obrigatórias (e às vezes as opcionais) preenchidas. */
function itens(nome: string) {
  const n = 1 + Math.floor(rnd() * Math.min(3, produtos.length))
  const usados = new Set<string>()
  const out: { productId: string; quantity: number; choices: string[]; dinerName?: string }[] = []
  for (let k = 0; k < 10 && out.length < n; k++) {
    const p = escolher(produtos)
    if (usados.has(p.id)) continue
    usados.add(p.id)
    const choices: string[] = []
    for (const g of p.grupos) {
      const quer = Math.min(g.ids.length, Math.max(g.min, chance(0.4) ? Math.min(g.max, 1) : 0))
      const pool = [...g.ids]
      for (let i = 0; i < quer; i++) choices.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]!)
    }
    out.push({ productId: p.id, quantity: chance(0.2) ? 2 : 1, choices })
  }
  return out
}

// ───────────── O salão ─────────────
type Mesa = { number: string; qr: string; ocupada: boolean; tabId: string | null; abrindo: Promise<string | null> | null; pessoas: number; pedindo: number; faltamEntrar: number; suja: boolean; contaPedida: boolean }
const mesas: Mesa[] = input.tables.map((t) => ({ ...t, ocupada: false, tabId: null, abrindo: null, pessoas: 0, pedindo: 0, faltamEntrar: 0, suja: false, contaPedida: false }))
const NOMES = ['Ana', 'Bruno', 'Carla', 'Diego', 'Eduarda', 'Felipe', 'Gabi', 'Heitor', 'Isa', 'João', 'Karen', 'Léo', 'Marina', 'Nico', 'Olívia', 'Paulo', 'Rafa', 'Sofia', 'Thiago', 'Vitória']
const IP_DA_CASA = `177.${20 + Math.floor(rnd() * 200)}.${Math.floor(rnd() * 250)}.${1 + Math.floor(rnd() * 250)}`
const ipDoCelular = () => {
  const wifi = cfg.rede === 'wifi' || (cfg.rede === 'misto' && chance(0.6))
  return wifi ? IP_DA_CASA : `189.${Math.floor(rnd() * 255)}.${Math.floor(rnd() * 255)}.${1 + Math.floor(rnd() * 250)}`
}
let seqTel = 30_000_000 + Math.floor(rnd() * 40_000_000)
const temFidelidade = input.features.includes('loyalty')
const temSino = input.features.includes('waiter_bell')
const temAvaliacao = input.features.includes('reviews')

/** Uma pessoa do grupo, do QR até ir embora. */
async function pessoa(mesa: Mesa, lider: boolean, tamanhoGrupo: number): Promise<boolean> {
  totais.pessoas++
  clientesNaCasa++
  janela.chegadas++
  const pote = new Pote()
  const ip = ipDoCelular()
  const nome = escolher(NOMES)
  const base = `/api/tenant/table/${mesa.qr}`
  const ir = (acao: string, metodo: string, sufixo: string, corpo?: unknown, esperados?: number[], etag?: string) =>
    api(acao, metodo, `${base}${sufixo}`, { pote, ip, corpo, esperados, rota: `/api/tenant/table/:mesa${sufixo}`, etag })
  let tela: { fechar(): void } | null = null
  let fim = false
  let pago = false
  let contouEntrada = lider
  const entrou = () => { if (!contouEntrada) { contouEntrada = true; mesa.faltamEntrar = Math.max(0, mesa.faltamEntrar - 1) } }
  // Igual ao app (useTable.ts, v28): o aviso ao vivo já traz o estado novo ("state") e o celular só aplica, sem perguntar.
  // Busca a comanda só quando o aviso pede ("sync"/"hello", esperando 120 ms para juntar uma rajada) e, por segurança,
  // a cada 60 s. Manda o ETag: se nada mudou, o servidor responde 304.
  let etag: string | undefined
  let olhando = false
  let deNovo = false
  const olharComanda = async () => {
    if (olhando) { deNovo = true; return }
    olhando = true
    try {
      const t = await ir('cliente: ver a comanda', 'GET', '/tab', undefined, [200, 304], etag)
      if (t.etag) etag = t.etag
      if (t.body?.phase === 'PAID') pago = true
    } finally { olhando = false; if (deNovo && !fim && vivo()) { deNovo = false; void olharComanda() } }
  }
  let espera: NodeJS.Timeout | null = null
  const avisou = () => { if (espera) clearTimeout(espera); espera = setTimeout(() => { espera = null; void olharComanda() }, 120) }
  // Igual ao app (v30): a pergunta de segurança só acontece se o aviso ao vivo ficou mudo (o "ping" chega a cada 25 s).
  let sinal = 0
  const seguranca = setInterval(() => { if (!fim && vivo() && Date.now() - sinal > 70_000) void olharComanda() }, 60_000)
  const aviso = (tipo: string, data: any) => {
    sinal = Date.now()
    if (tipo === 'ping') { totais.pingsRecebidos++; return }
    totais.avisosCelular++
    if (tipo === 'state') { totais.estadosRecebidos++; if (data?.phase === 'PAID') pago = true; return }
    avisou()
  }
  try {
    await api('cliente: abrir o cardápio', 'GET', '/api/tenant/menu', { pote, ip })
    await api('cliente: ler o QR da mesa', 'GET', base, { pote, ip, rota: '/api/tenant/table/:mesa' })
    const qr = await ir('cliente: entrar na mesa', 'POST', '/enter', { fresh: true })
    if (qr.status !== 200) throw new Error('não entrou')

    // O líder abre a comanda (nome + quantas pessoas); os outros esperam ela existir e entram nela.
    let tabId: string | null = null
    if (lider) {
      mesa.abrindo = (async () => {
        const r = await ir('cliente: abrir a comanda', 'POST', '/enter', { name: nome, partySize: tamanhoGrupo })
        return (r.body?.tab?.id as string | undefined) ?? null
      })()
      tabId = await mesa.abrindo
      if (!tabId) throw new Error('não abriu a comanda')
      mesa.tabId = tabId
      totais.comandas++
    } else {
      const aberta = mesa.abrindo ? await mesa.abrindo : mesa.tabId
      if (!aberta) throw new Error('mesa sem comanda')
      const r = await ir('cliente: juntar-se à mesa', 'POST', '/enter', { name: nome })
      tabId = (r.body?.tab?.id as string | undefined) ?? null
      if (!tabId) throw new Error('não entrou na comanda')
    }
    mesa.pedindo++
    entrou()
    tela = aoVivo('mesa', `${base}/stream`, () => pote.texto, ip, aviso, () => !fim && vivo())

    await dormir(minutos(cfg.tempos.olharCardapio))
    let feitos = 0
    const pedir = async () => {
      const t0 = performance.now()
      const lista = itens(nome)
      const r = await ir('cliente: fazer pedido', 'POST', '/orders', { idempotencyKey: randomUUID(), tabId, name: nome, items: lista })
      if (r.status === 200 || r.status === 201) {
        feitos++; totais.pedidos++; janela.pedidos++
        contar('pedido', `Mesa ${mesa.number} · ${nome} pediu ${lista.map((i) => `${i.quantity > 1 ? `${i.quantity}× ` : ''}${nomeProduto.get(i.productId) ?? 'um item'}`).join(', ')}`)
        const id = r.body?.order?.id as string | undefined
        if (id) { enviadoEm.set(id, t0); casar(id) }
        return true
      }
      return false
    }
    if (!(await pedir())) throw new Error('primeiro pedido falhou')

    // Coisas que podem acontecer durante a visita (sorteadas uma vez).
    const vaiChamar = temSino && chance(cfg.chances.chamarGarcom)
    const vaiFidelidade = temFidelidade && chance(cfg.chances.fidelidade)
    if (vaiFidelidade) {
      await dormir(minutos([0.2, 1.5]))
      const f = await ir('cliente: criar cartão fidelidade', 'POST', '/loyalty/join', { name: `${nome} Teste`, phone: `219${String(++seqTel).padStart(8, '0')}`, consent: true }, [200, 201, 409])
      if (f.status === 200 || f.status === 201) { totais.fidelidade++; contar('fidelidade', `Mesa ${mesa.number} · ${nome} entrou no clube de fidelidade`) }
    }
    let chamou = false
    // (Quando o líder pede a conta, a tela de todos mostra "conta pedida": ninguém pede mais.)
    while (ativo() && !mesa.contaPedida && feitos < cfg.maxPedidosPorPessoa && chance(cfg.chances.maisUmPedido)) {
      await dormir(minutos(cfg.tempos.entrePedidos))
      if (!ativo() || mesa.contaPedida) break
      if (vaiChamar && !chamou) {
        chamou = true
        const b = await ir('cliente: chamar o garçom', 'POST', '/bell', {}, [200, 201])
        if (b.status === 201) { totais.chamados++; contar('chamado', `Mesa ${mesa.number} chamou o garçom`) }
      }
      await pedir()
    }
    if (vaiChamar && !chamou) {
      const b = await ir('cliente: chamar o garçom', 'POST', '/bell', {}, [200, 201])
      if (b.status === 201) { totais.chamados++; contar('chamado', `Mesa ${mesa.number} chamou o garçom`) }
    }
    mesa.pedindo = Math.max(0, mesa.pedindo - 1)

    // O líder pede a conta da mesa quando todos terminaram de pedir (ou o tempo acabou).
    if (lider) {
      const espera = cfg.tempos.olharCardapio[1] + cfg.maxPedidosPorPessoa * cfg.tempos.entrePedidos[1] + 2
      const limite = performance.now() + minutos([espera, espera])
      while ((mesa.pedindo > 0 || mesa.faltamEntrar > 0) && performance.now() < limite && !parando) await dormir(1000)
      await dormir(minutos(cfg.tempos.ateAConta))
      mesa.contaPedida = true
      contar('conta', `Mesa ${mesa.number} pediu a conta`)
      await ir('cliente: pedir a conta', 'POST', '/bill', { method: escolher(['PIX', 'CREDIT', 'DEBIT', 'CASH']), scope: 'TABLE' }, [200, 409])
    }
    // Espera o "pago" (a tela ao vivo avisa; uma olhada de vez em quando garante).
    const limitePago = performance.now() + Math.max(minutos([cfg.tempos.caixa[1] * 3, cfg.tempos.caixa[1] * 3]), 90_000)
    while (!pago && performance.now() < limitePago && !parando) await dormir(1000) // o aviso ao vivo (ou a olhada de 15 s) traz o "pago"
    if (lider) { if (pago) { totais.comandasPagas++; janela.pagos++; contar('pago', `Mesa ${mesa.number} pagou a conta`) } else if (!parando) { totais.contaNaoFechou++ } }
    if (pago && temAvaliacao && chance(cfg.chances.avaliar)) {
      const nota = escolher([5, 5, 5, 4, 4, 3, 2, 1])
      const av = await ir('cliente: avaliar', 'POST', '/review', { rating: nota, comment: chance(0.4) ? 'Teste do robô de carga' : undefined }, [200, 201, 409])
      if (av.status === 200 || av.status === 201) { totais.avaliacoes++; contar('avaliacao', `Mesa ${mesa.number} avaliou: ${'★'.repeat(nota)}${'☆'.repeat(5 - nota)}`) }
    }
    if (pago) {
      await ir('cliente: ir embora', 'POST', '/leave', {}, [200])
      totais.visitasCompletas++
    }
  } catch {
    // A falha já está contada na ação. A pessoa vai embora.
  } finally {
    entrou()
    fim = true
    tela?.fechar(); clearInterval(seguranca); if (espera) clearTimeout(espera)
    clientesNaCasa--
  }
  return pago
}

/** Um grupo chega, senta numa mesa livre e cada um entra com o seu celular (não todos no mesmo segundo). */
async function grupo() {
  const [gMin, gMax] = cfg.grupo
  const tamanho = Math.round(acaso(gMin, gMax))
  const livres = mesas.filter((m) => !m.ocupada && !m.suja)
  if (!livres.length) {
    totais.semMesa += tamanho; janela.semMesa += tamanho
    contar('lotado', `Casa lotada: um grupo de ${tamanho} foi embora sem mesa`)
    if (totais.semMesa === tamanho) marco('Casa lotada: um grupo chegou e não havia mesa livre.', 'atencao')
    return
  }
  const mesa = escolher(livres)
  mesa.ocupada = true; mesa.tabId = null; mesa.abrindo = null; mesa.pessoas = tamanho; mesa.pedindo = 0; mesa.faltamEntrar = tamanho - 1; mesa.contaPedida = false
  totais.grupos++
  contar('chegada', `Mesa ${mesa.number}: ${tamanho === 1 ? 'chegou 1 pessoa' : `chegou um grupo de ${tamanho}`}`)
  try {
    const todos: Promise<boolean>[] = [pessoa(mesa, true, tamanho)]
    for (let i = 1; i < tamanho; i++) todos.push(dormir(minutos([0.05, 1])).then(() => pessoa(mesa, false, tamanho)))
    const [liderPagou] = await Promise.all(todos)
    // Mesa que ficou com comanda aberta (algo falhou no meio) não é usada de novo neste teste: na vida real alguém da equipe resolveria.
    if (!liderPagou && !parando) { mesa.suja = true; marco(`A mesa ${mesa.number} ficou com a comanda aberta (algo falhou na visita) e saiu do teste.`, 'atencao') }
  } finally {
    await dormir(minutos([0.5, 2])) // limpar a mesa
    mesa.ocupada = false; mesa.tabId = null; mesa.abrindo = null
  }
}

// ───────────── A equipe ─────────────
const prazo = new Map<string, number>() // "pedido:estado" → quando a equipe faz o próximo passo

function equipe() {
  const coz = input.tokens.cozinha, gar = input.tokens.garcom, cx = input.tokens.caixa
  const ck = (t: string) => `company_token=${t}`
  const adm = (acao: string, tok: string, metodo: string, c: string, corpo?: unknown, esperados?: number[]) =>
    api(acao, metodo, `/api/tenant/admin${c}`, { cookie: ck(tok), corpo, esperados, rota: `/api/tenant/admin${c.replace(/[0-9a-f-]{36}/g, ':id')}` })
  const depois = (chave: string, faixa: [number, number]) => {
    if (!prazo.has(chave)) prazo.set(chave, performance.now() + minutos(faixa))
    return performance.now() >= prazo.get(chave)!
  }

  // Cada tablet, igual ao app (useLiveLoad): tela ao vivo; quando chega aviso, relê a lista (esperando 250 ms para juntar
  // uma rajada); por segurança relê a cada 60 s. Entre uma leitura e outra a "pessoa" olha a tela que já tem: o robô
  // confere a lista guardada a cada segundo e age quando chega a hora (preparo pronto, levar à mesa, cobrar) — sem ir ao servidor.
  const tablet = (nome: string, tok: string, trabalho: (reler: boolean) => Promise<void>, aoAviso?: (tipo: string, data: any) => void) => {
    let rodando = false, pedido: boolean | null = null
    const rodar = async (reler: boolean) => {
      if (rodando) { pedido = (pedido ?? false) || reler; return }
      rodando = true
      try { await trabalho(reler) } catch { /* conta na ação */ } finally {
        rodando = false
        if (pedido != null && vivo()) { const r = pedido; pedido = null; void rodar(r) }
      }
    }
    let espera: NodeJS.Timeout | null = null
    const avisou = () => { if (espera) clearTimeout(espera); espera = setTimeout(() => { espera = null; void rodar(true) }, 250) }
    const tela = aoVivo(nome, '/api/tenant/admin/stream', () => ck(tok), undefined, (tipo, data) => { aoAviso?.(tipo, data); if (tipo === 'change' || tipo === 'hello') avisou() }, vivo, () => 60_000 + rnd() * 120_000)
    const olhar = setInterval(() => void rodar(false), 1000)
    const seguranca = setInterval(() => void rodar(true), 60_000)
    void rodar(true)
    return { fechar() { clearInterval(olhar); clearInterval(seguranca); if (espera) clearTimeout(espera); tela.fechar() } }
  }

  let pedidosCozinha: any[] = []
  const cozinha = tablet('cozinha', coz, async (reler) => {
    if (reler) pedidosCozinha = ((await adm('cozinha: ver pedidos', coz, 'GET', '/orders')).body?.orders ?? []) as any[]
    for (const o of pedidosCozinha) {
      if (o.status === 'RECEIVED' && depois(`${o.id}:R`, [0.1, 1])) {
        const x = await adm('cozinha: começar a preparar', coz, 'POST', `/orders/${o.id}/status`, { status: 'PREPARING' }, [200, 409])
        o.status = x.status === 200 ? 'PREPARING' : 'ESPERA'
        if (x.status === 200) contar('cozinha', `Cozinha começou o pedido ${o.number} (mesa ${o.tableNumber})`)
      } else if (o.status === 'PREPARING' && depois(`${o.id}:P`, cfg.tempos.preparo)) {
        const x = await adm('cozinha: marcar pronto', coz, 'POST', `/orders/${o.id}/status`, { status: 'READY' }, [200, 409])
        o.status = x.status === 200 ? 'READY' : 'ESPERA'
        if (x.status === 200) contar('pronto', `Pedido ${o.number} pronto (mesa ${o.tableNumber})`)
      }
    }
  }, (tipo, data) => {
    // "A cozinha viu": com o balcão, o pedido chega à cozinha quando o caixa manda (aviso order.sent); sem o balcão, quando é feito.
    if (tipo !== 'change' || typeof data?.orderId !== 'string' || vistoEm.has(data.orderId)) return
    const chegou = data.type === 'order.sent' || (data.type === 'order.created' && !data.viaCounter)
    if (chegou) { vistoEm.set(data.orderId, performance.now()); casar(data.orderId) }
  })

  let pedidosGarcom: any[] = [], chamados: any[] = []
  const garcom = tablet('garçom', gar, async (reler) => {
    if (reler) {
      pedidosGarcom = ((await adm('garçom: ver pedidos', gar, 'GET', '/orders')).body?.orders ?? []) as any[]
      if (temSino) chamados = ((await adm('garçom: ver chamados', gar, 'GET', '/calls')).body?.calls ?? []) as any[]
    }
    for (const o of pedidosGarcom) {
      if (o.status === 'READY' && depois(`${o.id}:E`, cfg.tempos.levarAMesa)) {
        const x = await adm('garçom: entregar pedido', gar, 'POST', `/orders/${o.id}/status`, { status: 'DELIVERED' }, [200, 409])
        o.status = 'FEITO'
        if (x.status === 200) contar('entregue', `Garçom entregou o pedido ${o.number} na mesa ${o.tableNumber}`)
      }
    }
    for (const c of chamados) {
      if (!c.feito && depois(`${c.id}:C`, cfg.tempos.atenderChamado)) { c.feito = true; await adm('garçom: atender chamado', gar, 'POST', `/calls/${c.id}/resolve`, {}, [200]) }
    }
  })

  let balcao: any[] = [], comandas: any[] = []
  const caixa = tablet('caixa', cx, async (reler) => {
    if (reler) {
      if (input.ordersViaCounter) balcao = ((await adm('balcão: ver pedidos', cx, 'GET', '/orders')).body?.orders ?? []) as any[]
      comandas = ((await adm('caixa: ver comandas', cx, 'GET', '/tabs')).body?.tabs ?? []) as any[]
    }
    for (const x of balcao) {
      if (x.sentToKitchenAt == null && x.status === 'RECEIVED' && depois(`${x.id}:B`, [0.1, 0.8])) {
        x.sentToKitchenAt = 'agora'
        enviadoEm.set(x.id, performance.now()) // "a cozinha viu" conta a partir daqui no fluxo com balcão
        await adm('balcão: mandar para a cozinha', cx, 'POST', `/orders/${x.id}/send-to-kitchen`, {}, [200, 409])
        casar(x.id)
      }
    }
    for (const t of comandas) {
      if (t.status === 'BILL_REQUESTED' && depois(`${t.id}:Q`, cfg.tempos.caixa)) {
        t.status = 'COBRANDO'
        await adm('caixa: começar a cobrar', cx, 'POST', `/tabs/${t.id}/charge`, undefined, [200, 409])
      } else if (t.status === 'PAYING' && !t.cobrado) {
        t.cobrado = true
        const d = await adm('caixa: abrir a comanda', cx, 'GET', `/tabs/${t.id}`)
        const falta = d.body?.tab?.remainingCents
        if (typeof falta === 'number' && falta > 0) {
          const p = await adm('caixa: registrar pagamento', cx, 'POST', `/tabs/${t.id}/payments`, { idempotencyKey: randomUUID(), method: escolher(['CASH', 'PIX', 'CARD']), amountCents: falta }, [200, 201, 409])
          if (p.status === 200 || p.status === 201) { totais.pagamentos++; totais.recebidoCentavos += falta }
        }
      }
    }
  })
  return [cozinha, garcom, caixa]
}

function casar(id: string) {
  const a = enviadoEm.get(id), b = vistoEm.get(id)
  if (a != null && b != null) { atrasosCozinha.push(Math.max(0, b - a)); histAdd(totais.cozinhaViuHist, Math.max(0, b - a)); enviadoEm.delete(id); vistoEm.delete(id) }
}

// ───────────── Chegadas ─────────────
/**
 * Lei de Little: lotação = chegadas por segundo × tempo de visita. A curva diz a lotação desejada a cada instante; daí sai
 * quantas pessoas deveriam chegar por segundo. As chegadas são sorteadas (processo de Poisson) e ainda passam por um
 * "humor do movimento" que muda a cada 20–60 s: por isso num minuto chegam 2 grupos e no seguinte 9.
 */
const media = ([a, b]: [number, number]) => (a + b) / 2
const pedidosEsperados = Math.min(cfg.maxPedidosPorPessoa, 1 / Math.max(0.05, 1 - cfg.chances.maisUmPedido))
const visitaMs = ((media(cfg.tempos.olharCardapio) + (pedidosEsperados - 1) * media(cfg.tempos.entrePedidos) + media(cfg.tempos.ateAConta) + media(cfg.tempos.caixa) + 1.5) * 60_000) / VEL
const tamanhoMedio = media(cfg.grupo)
const poisson = (l: number) => { let k = 0, p = Math.exp(-l), s = p; const u = rnd(); while (u > s && k < 50) { k++; p *= l / k; s += p } return k }

async function chegadas() {
  let humor = 1, trocaHumor = 0
  const grupos: Promise<void>[] = []
  let picoAvisado = false
  while (ativo()) {
    const x = (performance.now() - inicio) / DURACAO_MS
    const alvo = cfg.clientesPico * alvoCurva(x)
    if (performance.now() > trocaHumor) { humor = Math.exp((rnd() + rnd() + rnd() - 1.5) * 0.9); trocaHumor = performance.now() + 20_000 + rnd() * 40_000 }
    const faltam = Math.max(0, alvo - clientesNaCasa)
    let porSegundo = (alvo / (visitaMs / 1000)) * humor + faltam / Math.max(5, visitaMs / 1000 / 4)
    if (clientesNaCasa >= cfg.clientesPico) porSegundo = 0
    const n = poisson(porSegundo / tamanhoMedio)
    for (let i = 0; i < n; i++) grupos.push(grupo())
    if (!picoAvisado && clientesNaCasa >= cfg.clientesPico * 0.95) { picoAvisado = true; marco(`Casa cheia: ${clientesNaCasa} clientes ao mesmo tempo.`) }
    await dormir(1000)
  }
  return grupos
}

// ───────────── Início ─────────────
async function principal() {
  await carregarCardapio()
  if (!produtos.length) { marco('A cópia de teste não tem produtos disponíveis: nada para pedir.', 'ruim'); enviar({ t: 'fim', acoes: estatisticas(), totais }); return }
  marco(`Robô começou: ${input.tables.length} mesas, ${produtos.length} produtos, até ${cfg.clientesPico} clientes, relógio ${VEL}x.`)
  const tablets = equipe()
  const relogio = setInterval(() => enviar({ t: 'janela', janela: fecharJanela(), acoes: estatisticas(), totais }), 5000)
  const grupos = await chegadas()
  if (!parando) marco('Tempo do teste acabou: ninguém novo entra; quem está na casa termina a visita.')
  // Quem está na casa termina (até 3 min de relógio); se mandaram parar, sai na hora.
  await Promise.race([Promise.all(grupos), dormir(parando ? 3000 : 180_000), new Promise<void>((r) => { const i = setInterval(() => { if (parando) { clearInterval(i); r() } }, 500) })])
  await dormir(parando ? 0 : 4000)
  terminado = true
  for (const t of tablets) t.fechar()
  clearInterval(relogio)
  enviar({ t: 'janela', janela: fecharJanela(), acoes: estatisticas(), totais })
  enviar({ t: 'fim', acoes: estatisticas(), totais })
}

parentPort?.on('message', (m: { t: string }) => { if (m.t === 'parar') parando = true })
principal().catch((e) => { marco(`O robô parou por um erro interno: ${String((e as Error)?.message ?? e)}`, 'ruim'); terminado = true; enviar({ t: 'fim', acoes: estatisticas(), totais }) })
