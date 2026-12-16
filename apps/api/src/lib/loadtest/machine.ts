/**
 * A máquina onde o teste roda: quem ela é e como ela está.
 *
 * Tudo é lido AQUI, no servidor onde a API está rodando (nunca no navegador de quem olha). Se o painel foi aberto em
 * painel.<domínio>, os números são da VPS; se foi aberto no computador (localhost), são do computador. Por isso a
 * identidade da máquina vai junto com cada teste e com o relatório.
 */
import { readFile, statfs } from 'node:fs/promises'
import os from 'node:os'
import type { Db } from '../../db.js'
import type { Config } from '../../env.js'

export type ServerInfo = {
  hostname: string
  /** "produção" quando a API roda com NODE_ENV=production */
  ambiente: 'produção' | 'desenvolvimento'
  dominio: string
  painel: string
  papel: 'principal' | 'secundário'
  servidor: { nome: string; slug: string } | null
  sistema: string
  processador: { modelo: string; nucleos: number }
  memoriaTotalMb: number
  disco: { usadoGb: number; totalGb: number } | null
  node: string
  versao: string
  banco: { versao: string | null; tamanhoMb: number | null; maxConexoes: number | null }
  /** a API roda dentro de um container (Docker)? Os números de processador/memória continuam sendo os da máquina. */
  container: boolean
  coletadoEm: string
}

let lastCpu: { busy: number; total: number } | null = null
/** Processador da máquina inteira (todas as empresas, o banco, tudo), em %. */
export async function machineCpu(): Promise<number | null> {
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

export async function machineMemory(): Promise<number | null> {
  const total = os.totalmem()
  if (!total) return null
  try {
    const m = /^MemAvailable:\s+(\d+)\s+kB/m.exec(await readFile('/proc/meminfo', 'utf8'))
    if (m) return Math.round((100 * (total - Number(m[1]) * 1024)) / total)
  } catch { /* fora do Linux */ }
  return Math.round((100 * (total - os.freemem())) / total)
}

/** Carga média do último minuto dividida pelos núcleos (100% = todos os núcleos ocupados o tempo todo). */
export function machineLoad(): number | null {
  const l = os.loadavg()[0]
  if (l == null || !Number.isFinite(l) || os.platform() === 'win32') return null
  return Math.round((l / Math.max(1, os.cpus().length)) * 100)
}

/** Conexões abertas no banco (todas: a API, o robô, outras ferramentas). */
export async function dbConnections(db: Db): Promise<number | null> {
  try {
    const r = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()`
    return r[0]?.n ?? null
  } catch {
    return null
  }
}

async function isContainer() {
  try { await readFile('/.dockerenv'); return true } catch { /* não é Docker */ }
  try { return /docker|containerd|kubepods/.test(await readFile('/proc/1/cgroup', 'utf8')) } catch { return false }
}

export async function serverInfo(db: Db, cfg: Config): Promise<ServerInfo> {
  const cpus = os.cpus()
  let disco: ServerInfo['disco'] = null
  for (const p of [cfg.uploadDir, '/']) {
    try {
      const s = await statfs(p)
      const total = Number(s.blocks) * Number(s.bsize)
      if (total > 0) { disco = { usadoGb: Math.round(((total - Number(s.bfree) * Number(s.bsize)) / 1e9) * 10) / 10, totalGb: Math.round((total / 1e9) * 10) / 10 }; break }
    } catch { /* tenta a próxima */ }
  }
  const banco: ServerInfo['banco'] = { versao: null, tamanhoMb: null, maxConexoes: null }
  try {
    const r = await db.$queryRaw<{ v: string; mb: number; max: string }[]>`SELECT split_part(version(), ' ', 2) AS v, (pg_database_size(current_database()) / 1048576)::int AS mb, current_setting('max_connections') AS max`
    banco.versao = r[0]?.v ?? null
    banco.tamanhoMb = r[0]?.mb ?? null
    banco.maxConexoes = r[0]?.max ? Number(r[0].max) : null
  } catch { /* sem permissão para alguma das leituras: fica nulo */ }
  const srv = await db.server.findFirst({ where: { isPrimary: true }, select: { name: true, slug: true } }).catch(() => null)
  return {
    hostname: os.hostname(),
    ambiente: cfg.isProd ? 'produção' : 'desenvolvimento',
    dominio: cfg.baseDomain,
    painel: `${cfg.panelSubdomain}.${cfg.baseDomain}`,
    papel: cfg.role === 'node' ? 'secundário' : 'principal',
    servidor: srv ? { nome: srv.name, slug: srv.slug } : null,
    sistema: `${os.type()} ${os.release()} (${os.arch()})`,
    processador: { modelo: (cpus[0]?.model ?? 'desconhecido').replace(/\s+/g, ' ').trim(), nucleos: Math.max(1, cpus.length) },
    memoriaTotalMb: Math.round(os.totalmem() / 1048576),
    disco,
    node: process.version,
    versao: process.env.APP_VERSION || 'dev',
    banco,
    container: await isContainer(),
    coletadoEm: new Date().toISOString(),
  }
}
