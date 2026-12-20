/**
 * Custo, margem e lista de compras (v46).
 *
 * O custo de um insumo é o preço de UMA embalagem ÷ quanto vem nela (ex.: pacote de 1 kg de café a R$ 38,00 → R$ 0,038 por grama).
 * O custo de um prato é a soma do que a ficha técnica gasta × o custo de cada insumo. A margem é o preço de venda menos esse custo.
 * Só entra na conta o que tem custo informado: prato com insumo sem custo aparece como "incompleto" (com o nome do que falta),
 * nunca com um número que pareça certo e esteja errado.
 */
import type { Db } from '../db.js'
import { loadBook, stockBalances, stockForecasts, stockStatus, unitUse } from './stock.js'
import { todayLocal } from './reports.js'

export type CostedItem = { purchaseQty: number | null; purchaseCostCents: number | null }

/** Custo de 1 g, 1 ml ou 1 un, em centavos (pode ser fracionado). null = sem custo informado. */
export function unitCostCents(i: CostedItem): number | null {
  return i.purchaseQty && i.purchaseCostCents != null ? i.purchaseCostCents / i.purchaseQty : null
}

/** Margem em pontos-base (10000 = 100%). Preço zero não tem margem. */
export const marginBps = (priceCents: number, costCents: number): number | null => (priceCents > 0 ? Math.round(((priceCents - costCents) / priceCents) * 10000) : null)

/** Abaixo disto o prato aparece como "margem baixa" (30%). */
export const LOW_MARGIN_BPS = 3000

type Use = Map<string, number>
const costOf = (use: Use, cost: Map<string, number | null>) => {
  let total = 0
  const missing: string[] = []
  for (const [id, q] of use) {
    const c = cost.get(id)
    if (c == null) missing.push(id)
    else total += q * c
  }
  return { total, missing }
}

export async function buildMargins(db: Db, companyId: string) {
  const [items, products] = await Promise.all([
    db.stockItem.findMany({ where: { companyId }, select: { id: true, name: true, purchaseQty: true, purchaseCostCents: true } }),
    db.product.findMany({
      where: { companyId, active: true }, orderBy: [{ category: { name: 'asc' } }, { name: 'asc' }],
      select: { id: true, name: true, priceCents: true, category: { select: { name: true } }, optionGroups: { select: { choices: { where: { active: true }, select: { id: true, name: true, priceDeltaCents: true } } } } },
    }),
  ])
  const cost = new Map(items.map((i) => [i.id, unitCostCents(i)]))
  const names = new Map(items.map((i) => [i.id, i.name]))
  const lines = products.map((p) => ({ productId: p.id, choiceIds: p.optionGroups.flatMap((g) => g.choices.map((c) => c.id)) }))
  const book = await loadBook(db, companyId, lines)

  const rows = products.map((p) => {
    const use = unitUse(book, p.id, [])
    const base = costOf(use, cost)
    const complete = use.size > 0 && base.missing.length === 0
    const costCents = complete ? Math.round(base.total) : null
    const options = p.optionGroups.flatMap((g) => g.choices).flatMap((c) => {
      const withChoice = unitUse(book, p.id, [c.id])
      let same = withChoice.size === use.size
      if (same) for (const [k, v] of use) if (withChoice.get(k) !== v) { same = false; break }
      if (same && c.priceDeltaCents === 0) return [] // a opção não muda nada: não há o que mostrar
      const w = costOf(withChoice, cost)
      const ok = complete && w.missing.length === 0
      const extra = ok ? Math.round(w.total - base.total) : null
      return [{ choiceId: c.id, name: c.name, priceDeltaCents: c.priceDeltaCents, extraCostCents: extra, marginCents: extra == null ? null : c.priceDeltaCents - extra }]
    })
    return {
      id: p.id, name: p.name, categoryName: p.category.name, priceCents: p.priceCents,
      hasRecipe: use.size > 0,
      costCents, marginCents: costCents == null ? null : p.priceCents - costCents, marginBps: costCents == null ? null : marginBps(p.priceCents, costCents),
      missingCost: base.missing.map((id) => names.get(id) ?? 'Insumo'),
      options,
    }
  })
  const done = rows.filter((r) => r.costCents != null)
  return {
    products: rows,
    lowMarginBps: LOW_MARGIN_BPS,
    summary: {
      complete: done.length,
      incomplete: rows.filter((r) => r.hasRecipe && r.costCents == null).length,
      withoutRecipe: rows.filter((r) => !r.hasRecipe).length,
      lowMargin: done.filter((r) => r.marginBps != null && r.marginBps < LOW_MARGIN_BPS).length,
      negative: done.filter((r) => (r.marginCents ?? 0) < 0).length,
      itemsWithoutCost: items.filter((i) => i.purchaseQty == null).length,
    },
  }
}

export type ShoppingLine = {
  itemId: string; name: string; unit: string; balance: number; status: string; targetQty: number; needQty: number
  purchaseLabel: string | null; packs: number | null; buyQty: number; estimatedCostCents: number | null; reason: 'OUT' | 'LOW' | 'SOON'
}

/**
 * Lista de compras: o que está baixo ou acabando, até quanto repor e quanto isso deve custar.
 *  - Nível de reposição: o "alvo" do insumo; sem alvo, o dobro do mínimo. Sem nenhum dos dois não dá para saber quanto comprar: vai em `withoutTarget`.
 *  - Com embalagem informada, a quantidade é arredondada PARA CIMA em embalagens inteiras (não se compra meio pacote).
 *  - `SOON`: está em ordem hoje, mas no ritmo das vendas acaba em até 7 dias.
 */
export async function buildShoppingList(db: Db, companyId: string, now = new Date()) {
  const items = await db.stockItem.findMany({ where: { companyId, active: true }, orderBy: { name: 'asc' } })
  const balances = await stockBalances(db, companyId)
  const forecasts = await stockForecasts(db, companyId, items.map((i) => ({ id: i.id, balance: balances.get(i.id) ?? 0, minQty: i.minQty })), todayLocal(now), now)
  const lines: ShoppingLine[] = []
  const withoutTarget: { itemId: string; name: string; unit: string; balance: number; status: string }[] = []
  for (const i of items) {
    const balance = balances.get(i.id) ?? 0
    const status = stockStatus(balance, i.minQty)
    const f = forecasts.get(i.id)
    const soon = status === 'OK' && !!f && (f.level === 'NOW' || f.level === 'SOON')
    if (status === 'OK' && !soon) continue
    const target = i.targetQty > 0 ? i.targetQty : i.minQty * 2
    if (target <= 0) { withoutTarget.push({ itemId: i.id, name: i.name, unit: i.unit, balance, status }); continue }
    const need = target - Math.max(balance, 0)
    if (need <= 0) continue
    const packs = i.purchaseQty ? Math.ceil(need / i.purchaseQty) : null
    const buyQty = packs && i.purchaseQty ? packs * i.purchaseQty : need
    const unit = unitCostCents(i)
    const estimated = packs != null && i.purchaseCostCents != null ? packs * i.purchaseCostCents : unit != null ? Math.round(need * unit) : null
    lines.push({
      itemId: i.id, name: i.name, unit: i.unit, balance, status, targetQty: target, needQty: need, purchaseLabel: i.purchaseLabel,
      packs, buyQty, estimatedCostCents: estimated, reason: status === 'OUT' || status === 'NEGATIVE' ? 'OUT' : status === 'LOW' ? 'LOW' : 'SOON',
    })
  }
  const rank = { OUT: 0, LOW: 1, SOON: 2 } as const
  lines.sort((a, b) => rank[a.reason] - rank[b.reason] || a.name.localeCompare(b.name, 'pt-BR'))
  return {
    lines, withoutTarget,
    totalEstimatedCents: lines.reduce((n, l) => n + (l.estimatedCostCents ?? 0), 0),
    linesWithoutCost: lines.filter((l) => l.estimatedCostCents == null).length,
  }
}
