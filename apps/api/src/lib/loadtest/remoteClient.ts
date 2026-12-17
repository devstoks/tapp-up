/**
 * O lado do computador no "robô no meu computador" (v30): conecta no painel, liga um robô (worker.ts) por empresa e
 * repassa os números ao painel a cada 2 s, obedecendo ao "parar" que vem na resposta. Usado pelo cli/robo-remoto.ts e
 * pelos testes automáticos (que trocam a conversa com o painel por chamadas diretas).
 */
import { Worker } from 'node:worker_threads'
import type { WorkerInput, WorkerMsg } from './worker.js'

export type FalarComPainel = <T>(caminho: 'connect' | 'ingest', corpo: unknown) => Promise<T>

export function rodarRemoto(painel: FalarComPainel, o: { alvo?: string; log?: (s: string) => void; intervaloMs?: number } = {}) {
  const log = o.log ?? (() => {})
  const hora = () => new Date().toLocaleTimeString('pt-BR')
  let workers: Worker[] = []
  let terminou: boolean[] = []
  let parando = false
  const parar = () => {
    if (parando) return
    parando = true
    workers.forEach((w, i) => { if (!terminou[i]) w.postMessage({ t: 'parar' }) })
  }

  const fim = (async () => {
    const { inputs, duracaoMin } = await painel<{ inputs: Omit<WorkerInput, 'target'>[]; duracaoMin: number }>('connect', {})
    log(`[${hora()}] Conectado. ${inputs.length} empresa(s), ${duracaoMin} min. Ligando os robôs neste computador...`)
    const here = new URL(import.meta.url)
    const ext = here.pathname.endsWith('.ts') ? '.ts' : '.js'
    const fila: WorkerMsg[][] = inputs.map(() => [])
    terminou = inputs.map(() => false)
    const agora = inputs.map(() => ({ clientes: 0, req: 0, erros: 0 }))
    const ultimo: (Extract<WorkerMsg, { t: 'janela' }> | null)[] = inputs.map(() => null)
    workers = inputs.map((inp, i) => {
      const w = new Worker(new URL(`./worker${ext}`, here), { workerData: { ...inp, target: o.alvo ?? `https://${inp.host}` } satisfies WorkerInput })
      w.on('message', (m: WorkerMsg) => {
        fila[i]!.push(m)
        if (m.t === 'janela') { ultimo[i] = m; agora[i]!.clientes = m.janela.clientes; agora[i]!.req += m.janela.req; agora[i]!.erros += m.janela.erros }
        if (m.t === 'fim') { terminou[i] = true; void w.terminate() }
      })
      w.on('error', (e) => {
        log(`[${hora()}] O robô de ${inp.host} parou por um erro: ${e.message}`)
        fila[i]!.push({ t: 'marco', s: 0, tipo: 'ruim', texto: `O robô no computador parou por um erro interno: ${e.message}` })
        // Avisa o painel que este robô acabou (com os últimos números dele), senão o teste ficaria esperando por ele.
        const u = ultimo[i]
        if (!terminou[i]) fila[i]!.push({ t: 'fim', acoes: u?.acoes ?? [], totais: u?.totais ?? (null as never) })
        terminou[i] = true
        parar()
      })
      return w
    })
    if (parando) { parando = false; parar() } // pediram para parar antes dos robôs existirem

    // Se a internet falhar, guarda e tenta de novo (o painel desiste depois de 45 s sem notícias).
    let falhasSeguidas = 0
    let ultimoLog = 0
    const enviar = async () => {
      const lotes = fila.map((msgs, i) => ({ i, msgs: msgs.splice(0, msgs.length) })).filter((l) => l.msgs.length)
      try {
        const r = await painel<{ parar: boolean }>('ingest', { lotes })
        falhasSeguidas = 0
        if (r.parar && !parando) { log(`[${hora()}] O painel pediu para parar (botão "Parar" ou proteção da VPS).`); parar() }
      } catch (e) {
        for (const l of lotes) fila[l.i]!.unshift(...l.msgs)
        falhasSeguidas++
        log(`[${hora()}] Não consegui mandar os números ao painel (${(e as Error).message}). Tentando de novo...`)
        if (falhasSeguidas >= 20) { log('O painel não responde há ~1 min. Parando os robôs.'); parar() }
      }
      if (Date.now() - ultimoLog > 10_000) {
        ultimoLog = Date.now()
        const c = agora.reduce((n, x) => n + x.clientes, 0), req = agora.reduce((n, x) => n + x.req, 0), err = agora.reduce((n, x) => n + x.erros, 0)
        log(`[${hora()}] ${c} clientes na casa agora · ${req} chamadas · ${err} com erro`)
      }
    }
    while (!terminou.every(Boolean)) {
      await new Promise((r) => setTimeout(r, o.intervaloMs ?? 2000))
      await enviar()
    }
    // O que sobrou (inclusive o "fim" de cada robô, que leva os números finais).
    for (let t = 0; t < 5 && fila.some((f) => f.length); t++) await enviar()
  })()
  return { parar, fim }
}
