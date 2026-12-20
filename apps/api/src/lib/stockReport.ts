/**
 * Relatório do estoque de um período (v45): para cada insumo, o que entrou, o que as vendas gastaram, o que se perdeu (por tipo)
 * e o que as CONTAGENS de inventário encontraram de diferente do que o sistema achava.
 *
 * "Contagem × sistema": toda contagem grava a diferença (contado − sistema). Aqui a diferença volta a ser mostrada como dois números
 * (o que o sistema achava e o que foi contado), porque é isso que o dono quer ver. Diferença negativa repetida no mesmo insumo é o sinal
 * clássico de desperdício, porção maior que a ficha ou furto.
 *
 * Quantidades de insumos diferentes (g, ml, un) não se somam entre si: os totais são contagens de ocorrências e, quando há custo (v46), valores em reais.
 */
import type { Db } from '../db.js'
import { REPORT_TZ } from './reports.js'
import { LOSS_LABELS, LOSS_TYPES, type LossType } from './stock.js'
import { unitCostCents } from './stockCost.js'

export type StockReportItem = {
  itemId: string; name: string; unit: string
  bought: number // entradas (compras), sem estornos
  sold: number // gasto pelas vendas, já sem o que foi estornado
  lost: number // perdas de todos os tipos
  lostByType: Partial<Record<LossType, number>>
  countDiff: number // soma das diferenças das contagens (negativo = faltou)
  counts: number // quantas contagens
  lostCostCents: number | null // quanto as perdas custaram (null = insumo sem custo informado)
  countDiffCostCents: number | null // quanto a diferença das contagens vale (negativo = dinheiro que sumiu)
}
export type StockReportCount = { id: string; at: Date; by: string | null; itemId: string; name: string; unit: string; system: number; counted: number; diff: number; diffCostCents: number | null; note: string | null }

export async function buildStockReport(db: Db, companyId: string, from: string, to: string) {
  const tz = REPORT_TZ
  const agg = await db.$queryRaw<{
    itemId: string; name: string; unit: string; bought: bigint; consumed: bigint; reversed: bigint; counts: number; countDiff: bigint; lossType: string | null; lossQty: bigint
  }[]>`
    SELECT s.id::text AS "itemId", s.name, s.unit::text AS unit,
           COALESCE(SUM(m.qty) FILTER (WHERE m.kind = 'ENTRY' AND NOT m.reversal), 0)::bigint AS bought,
           COALESCE(-SUM(m.qty) FILTER (WHERE m.kind = 'CONSUMPTION'), 0)::bigint AS consumed,
           COALESCE(SUM(m.qty) FILTER (WHERE m.reversal), 0)::bigint AS reversed,
           COALESCE(count(*) FILTER (WHERE m.kind = 'COUNT'), 0)::int AS counts,
           COALESCE(SUM(m.qty) FILTER (WHERE m.kind = 'COUNT'), 0)::bigint AS "countDiff",
           CASE WHEN m.kind = 'LOSS' THEN COALESCE(m."lossType"::text, 'OTHER') END AS "lossType",
           COALESCE(-SUM(m.qty) FILTER (WHERE m.kind = 'LOSS'), 0)::bigint AS "lossQty"
    FROM stock_movements m JOIN stock_items s ON s.id = m."itemId" AND s."companyId" = m."companyId"
    WHERE m."companyId" = ${companyId}::uuid
      AND m."createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      AND m."createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
    GROUP BY s.id, s.name, s.unit, CASE WHEN m.kind = 'LOSS' THEN COALESCE(m."lossType"::text, 'OTHER') END`
  const byItem = new Map<string, StockReportItem>()
  for (const r of agg) {
    const it = byItem.get(r.itemId) ?? { itemId: r.itemId, name: r.name, unit: r.unit, bought: 0, sold: 0, lost: 0, lostByType: {}, countDiff: 0, counts: 0, lostCostCents: null, countDiffCostCents: null }
    // a consulta devolve uma linha por (insumo, tipo de perda): os totais que não dependem do tipo vêm repetidos, então só a linha "sem tipo" os traz
    if (r.lossType === null) {
      it.bought = Number(r.bought); it.sold = Number(r.consumed) - Number(r.reversed); it.countDiff = Number(r.countDiff); it.counts = r.counts
    } else {
      const q = Number(r.lossQty)
      it.lostByType[r.lossType as LossType] = (it.lostByType[r.lossType as LossType] ?? 0) + q
      it.lost += q
    }
    byItem.set(r.itemId, it)
  }
  const items = [...byItem.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  const costRows = await db.stockItem.findMany({ where: { companyId }, select: { id: true, purchaseQty: true, purchaseCostCents: true } })
  const unitCost = new Map(costRows.map((c) => [c.id, unitCostCents(c)]))
  for (const i of items) {
    const uc = unitCost.get(i.itemId) ?? null
    i.lostCostCents = uc == null ? null : Math.round(i.lost * uc)
    i.countDiffCostCents = uc == null ? null : Math.round(i.countDiff * uc)
  }

  const counts = await db.$queryRaw<{ id: string; at: Date; by: string | null; itemId: string; name: string; unit: string; before: bigint; diff: number; note: string | null }[]>`
    WITH led AS (
      SELECT m.*, COALESCE(SUM(m.qty) OVER (PARTITION BY m."itemId" ORDER BY m."createdAt", m.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
      FROM stock_movements m WHERE m."companyId" = ${companyId}::uuid
    )
    SELECT l.id::text AS id, l."createdAt" AS at, l."createdByName" AS by, s.id::text AS "itemId", s.name, s.unit::text AS unit, l.before::bigint AS before, l.qty AS diff, l.note
    FROM led l JOIN stock_items s ON s.id = l."itemId" AND s."companyId" = l."companyId"
    WHERE l.kind = 'COUNT'
      AND l."createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      AND l."createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
    ORDER BY l."createdAt" DESC, l.id DESC LIMIT 500`
  const countRows: StockReportCount[] = counts.map((c) => ({ id: c.id, at: c.at, by: c.by, itemId: c.itemId, name: c.name, unit: c.unit, system: Number(c.before), counted: Number(c.before) + c.diff, diff: c.diff, diffCostCents: unitCost.get(c.itemId) == null ? null : Math.round(c.diff * unitCost.get(c.itemId)!), note: c.note }))

  const lossEvents = Object.fromEntries(LOSS_TYPES.map((t) => [t, items.filter((i) => (i.lostByType[t] ?? 0) > 0).length])) as Record<LossType, number>
  return {
    from, to, items, counts: countRows,
    lossTypes: LOSS_TYPES.map((t) => ({ type: t, label: LOSS_LABELS[t], items: lossEvents[t] })),
    summary: {
      itemsWithLoss: items.filter((i) => i.lost > 0).length,
      countsDone: countRows.length,
      countsWithDifference: countRows.filter((c) => c.diff !== 0).length,
      countsMissing: countRows.filter((c) => c.diff < 0).length,
      lostCostCents: items.reduce((n, i) => n + (i.lostCostCents ?? 0), 0), // só dos insumos com custo informado
      missingCostCents: countRows.reduce((n, c) => n + (c.diffCostCents != null && c.diffCostCents < 0 ? -c.diffCostCents : 0), 0),
      itemsLossWithoutCost: items.filter((i) => i.lost > 0 && i.lostCostCents == null).length,
    },
  }
}
