/**
 * "Saúde" deste servidor para a Visão geral do painel da UPVO: processador, memória, disco, banco e há quanto tempo está no ar.
 * Tudo vem do próprio sistema operacional (nada é inventado nem guardado): se uma medida não puder ser lida, vem nula e a tela a esconde.
 */
import { readFile, statfs } from 'node:fs/promises'
import os from 'node:os'
import type { Db } from '../db.js'

export type SystemStats = {
  uptimeSec: number
  cpu: { cores: number; loadPct: number | null }
  memory: { usedBytes: number; totalBytes: number } | null
  disk: { usedBytes: number; totalBytes: number } | null
  db: { ok: boolean; ms: number | null }
  node: string
  version: string
}

/** Memória realmente livre (MemAvailable do Linux, que conta o que o sistema devolve sozinho). Fora do Linux, cai no que o Node informa. */
async function memory(): Promise<SystemStats['memory']> {
  const total = os.totalmem()
  if (!total) return null
  try {
    const m = /^MemAvailable:\s+(\d+)\s+kB/m.exec(await readFile('/proc/meminfo', 'utf8'))
    if (m) return { usedBytes: Math.max(0, total - Number(m[1]) * 1024), totalBytes: total }
  } catch {
    /* sem /proc: usa o valor do Node */
  }
  return { usedBytes: Math.max(0, total - os.freemem()), totalBytes: total }
}

async function disk(dir: string): Promise<SystemStats['disk']> {
  for (const p of [dir, '/']) {
    try {
      const s = await statfs(p)
      const total = Number(s.blocks) * Number(s.bsize)
      if (total > 0) return { usedBytes: total - Number(s.bfree) * Number(s.bsize), totalBytes: total }
    } catch {
      /* pasta ainda não existe: tenta a raiz */
    }
  }
  return null
}

export async function systemStats(db: Db, uploadDir: string): Promise<SystemStats> {
  const cores = Math.max(1, os.cpus().length)
  const load = os.loadavg()[0] ?? 0 // média do último minuto; no Windows vem 0 (a tela mostra mesmo assim)
  let dbOk = false
  let ms: number | null = null
  const t0 = performance.now()
  try {
    await db.$queryRaw`SELECT 1`
    dbOk = true
    ms = Math.round(performance.now() - t0)
  } catch {
    dbOk = false
  }
  return {
    uptimeSec: Math.round(process.uptime()),
    cpu: { cores, loadPct: Number.isFinite(load) ? Math.min(100, Math.round((load / cores) * 100)) : null },
    memory: await memory(),
    disk: await disk(uploadDir),
    db: { ok: dbOk, ms },
    node: process.version,
    version: process.env.APP_VERSION || 'dev',
  }
}
