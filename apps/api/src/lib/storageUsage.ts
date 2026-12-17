/**
 * Espaço usado por empresa (a "cota" de 5 GB).
 *
 * A fonte da verdade é a SOMA da coluna `bytes` da tabela `stored_files` do servidor onde a empresa mora.
 * (A V1 caminhava pelas pastas somando tamanhos; somar uma coluna indexada é instantâneo e não depende do disco.)
 *
 * Quem vê o quê:
 *  - o painel do restaurante lê AO VIVO (a tabela está no mesmo servidor);
 *  - o painel da UPVO lê as colunas `storage*` da empresa, que são atualizadas assim:
 *      · empresa no servidor principal → a cada upload/remoção e por uma varredura a cada 10 min;
 *      · empresa em servidor secundário → o servidor manda o resumo junto do sinal de vida (heartbeat), a cada minuto.
 */
import type { Db, Tx } from '../db.js'
import { HttpError } from './errors.js'

export type Usage = { usedBytes: number; files: number }
export type CompanyUsage = Usage & { companyId: string }

export const MB = 1024 * 1024

export async function companyUsage(db: Db | Tx, companyId: string): Promise<Usage> {
  const r = await db.storedFile.aggregate({ where: { companyId }, _sum: { bytes: true }, _count: { _all: true } })
  return { usedBytes: Number(r._sum.bytes ?? 0), files: r._count._all }
}

/** Resumo de TODAS as empresas que têm arquivo neste servidor (é o que o servidor secundário manda no heartbeat). */
export async function allCompaniesUsage(db: Db): Promise<CompanyUsage[]> {
  const rows = await db.storedFile.groupBy({ by: ['companyId'], _sum: { bytes: true }, _count: { _all: true } })
  return rows.map((r) => ({ companyId: r.companyId, usedBytes: Number(r._sum.bytes ?? 0), files: r._count._all }))
}

/** Dentro da transação: recusa se a foto nova estouraria a cota. */
export async function assertQuota(tx: Tx, companyId: string, quotaMb: number, incomingBytes: number): Promise<void> {
  const { usedBytes } = await companyUsage(tx, companyId)
  const quota = quotaMb * MB
  if (usedBytes + incomingBytes > quota) {
    const gb = (n: number) => (n / (1024 * MB)).toLocaleString('pt-BR', { maximumFractionDigits: 2 })
    throw new HttpError(409, `O espaço desta empresa acabou (${gb(usedBytes)} GB de ${gb(quota)} GB). Apague fotos que não usa mais ou fale com a UPVO para aumentar o espaço.`, 'QUOTA_EXCEEDED')
  }
}

/** Serializa os uploads de UMA empresa (dois uploads ao mesmo tempo não conseguem furar a cota nem o limite de 3 fotos). */
export async function lockCompany(tx: Tx, companyId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`
}

/**
 * Serializa o que acontece numa MESA (entrar, abrir a comanda): dois celulares da mesma mesa entrando juntos não furam o
 * limite de aparelhos nem repetem o "Celular 2", e mesas diferentes da mesma casa entram em paralelo (antes, a casa toda
 * esperava em fila: era o que mais pesava com muita gente chegando junto). Quem abre comanda com o lock da empresa
 * (pedido, atendente) também pega este, sempre DEPOIS do da empresa (ordem fixa: nunca trava em círculo).
 */
export async function lockTable(tx: Tx, tableId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'mesa:' + tableId}))`
}

/** Servidor principal: copia o uso para as colunas da empresa (para o painel da UPVO). */
export async function refreshLocalUsage(db: Db, companyId: string): Promise<void> {
  const u = await companyUsage(db, companyId)
  await db.company.updateMany({ where: { id: companyId }, data: { storageUsedBytes: BigInt(u.usedBytes), storageFiles: u.files, storageReportedAt: new Date() } })
}

/** Servidor principal: varredura de todas as empresas que moram nele (rede de segurança contra qualquer atualização perdida). */
export async function refreshAllLocalUsage(db: Db): Promise<void> {
  await db.$executeRaw`
    UPDATE companies c SET "storageUsedBytes" = u.used, "storageFiles" = u.files, "storageReportedAt" = now()
    FROM (
      SELECT c2.id, COALESCE(SUM(f.bytes), 0)::bigint AS used, COUNT(f.id)::int AS files
      FROM companies c2
      JOIN servers s ON s.id = c2."serverId" AND s."isPrimary"
      LEFT JOIN stored_files f ON f."companyId" = c2.id
      GROUP BY c2.id
    ) u WHERE c.id = u.id`
}

export function startUsageRefresh(db: Db, everyMs = 10 * 60_000) {
  const run = () => refreshAllLocalUsage(db).catch((err) => console.error('[espaço] falha ao atualizar o uso das empresas:', err))
  void run()
  const t = setInterval(run, everyMs)
  t.unref()
  return () => clearInterval(t)
}

/**
 * Trava a MESA de uma comanda (v30). Toda mudança numa comanda pega esta trava, sempre DEPOIS de `lockCompany` quando as duas são
 * necessárias (ordem fixa: empresa → mesa, nunca o contrário). Assim o celular pedindo a conta (que só trava a mesa) e o caixa
 * cobrando (empresa + mesa) nunca passam um por cima do outro, e mesas diferentes não esperam umas pelas outras.
 */
export async function lockTableOfTab(tx: Tx, companyId: string, tabId: string): Promise<void> {
  const tab = await tx.tab.findFirst({ where: { id: tabId, companyId }, select: { tableId: true } })
  if (tab) await lockTable(tx, tab.tableId)
}
