/** Servidor secundário: avisa o painel central, a cada minuto, que está vivo (e qual versão roda). */
import type { Config } from '../env.js'
import type { CompanyUsage } from './storageUsage.js'

/** `usage` (opcional): devolve o espaço usado por empresa neste servidor, para o painel da UPVO mostrar. */
export function startHeartbeat(cfg: Config, usage?: () => Promise<CompanyUsage[]>, fetchImpl: typeof fetch = fetch, intervalMs = 60_000) {
  let lastOk: boolean | null = null
  const beat = async () => {
    let ok = false
    try {
      // Se não conseguir somar o espaço agora, manda só o sinal de vida (sem o campo, o painel mantém os números que já tem).
      const used = usage ? await usage().catch(() => undefined) : undefined
      const res = await fetchImpl(`${cfg.controlUrl}/api/node/heartbeat`, {
        method: 'POST',
        headers: { authorization: `Bearer ${cfg.nodeToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ version: process.env.APP_VERSION || 'dev', ...(used ? { usage: used } : {}) }),
        signal: AbortSignal.timeout(4000),
      })
      ok = res.ok
      if (!ok && lastOk !== false) console.error(`[servidor] o painel central respondeu ${res.status} ao sinal de vida. Confira o NODE_TOKEN e se o servidor está ativo em Servidores.`)
    } catch {
      if (lastOk !== false) console.error('[servidor] sem conexão com o painel central. Seguindo com o que já sei das empresas.')
    }
    if (ok && lastOk === false) console.log('[servidor] conexão com o painel central restabelecida.')
    lastOk = ok
  }
  void beat()
  const timer = setInterval(() => void beat(), intervalMs)
  timer.unref()
  return () => clearInterval(timer)
}
