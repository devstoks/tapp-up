/**
 * Vitrine do app do cliente: as fileiras horizontais de produtos ("Mais vendidos", "Novidades", "Combos especiais"...) e os banners.
 *
 * Duas ideias para guardar:
 *  1. As duas fileiras de fábrica (Mais vendidos e Novidades) existem em toda empresa. Podem ser AUTOMÁTICAS (o sistema escolhe com
 *     base nos pedidos e na data de cadastro) ou MANUAIS (o dono escolhe os produtos e a ordem). As personalizadas são sempre manuais.
 *  2. Fileira vazia NUNCA chega ao cliente: sem venda, sem produto novo ou com os produtos escolhidos desligados, ela simplesmente
 *     não aparece. E nada aqui cria produto de mentira: tudo vem dos produtos e pedidos reais da empresa.
 *
 * Quem lê o cardápio (cliente) não grava nada: se as linhas de fábrica ainda não existem, valem os padrões (automáticas, ligadas).
 * As linhas só nascem quando o dono abre a tela "Vitrine" no painel.
 */
import type { Db } from '../db.js'
import { todayLocal } from './reports.js'

export const BEST_SELLERS_DAYS = 30
export const NEWS_DAYS = 14
export const AUTO_LIMIT = 8
export const MAX_MANUAL_PRODUCTS = 20
export const MAX_CUSTOM_SHOWCASES = 8
export const MAX_BANNERS_PER_PLACEMENT = 10

export type ShowcaseKindName = 'BEST_SELLERS' | 'NEWS' | 'CUSTOM'
export const BUILTIN_TITLES = { BEST_SELLERS: 'Mais vendidos', NEWS: 'Novidades' } as const
const BUILTIN_POSITION = { BEST_SELLERS: 0, NEWS: 1 } as const

/** Uma fileira como o servidor a conhece (do banco, ou o padrão quando a linha de fábrica ainda não existe). */
export type ShowcaseRow = {
  id: string
  kind: ShowcaseKindName
  title: string
  mode: 'AUTO' | 'MANUAL'
  productIds: string[]
  active: boolean
  position: number
  /** true = ainda não existe no banco (padrão de fábrica). */
  virtual: boolean
}

const daysAgo = (days: number, now: Date) => new Date(now.getTime() - days * 24 * 3600_000)

/** Garante as duas fileiras de fábrica no banco (o dono abriu a Vitrine). Não mexe nas que já existem. */
export async function ensureBuiltIns(db: Db, companyId: string) {
  await db.showcase.createMany({
    data: (['BEST_SELLERS', 'NEWS'] as const).map((kind) => ({ companyId, kind, title: BUILTIN_TITLES[kind], mode: 'AUTO' as const, productIds: [], active: true, position: BUILTIN_POSITION[kind] })),
    skipDuplicates: true,
  })
}

/** As fileiras da empresa em ordem, com os padrões no lugar das de fábrica que ainda não foram gravadas. */
export async function loadShowcaseRows(db: Db, companyId: string): Promise<ShowcaseRow[]> {
  const rows = await db.showcase.findMany({ where: { companyId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] })
  const out: ShowcaseRow[] = rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, mode: r.mode, productIds: r.productIds, active: r.active, position: r.position, virtual: false }))
  for (const kind of ['BEST_SELLERS', 'NEWS'] as const) {
    if (!out.some((r) => r.kind === kind)) out.push({ id: `builtin-${kind}`, kind, title: BUILTIN_TITLES[kind], mode: 'AUTO', productIds: [], active: true, position: BUILTIN_POSITION[kind], virtual: true })
  }
  return out.sort((a, b) => a.position - b.position || (a.kind === b.kind ? 0 : a.kind === 'CUSTOM' ? 1 : -1))
}

/** Quanto cada produto vendeu nos últimos 30 dias (pedido cancelado não conta). Só produtos que ainda existem no cardápio. */
export async function salesLastDays(db: Db, companyId: string, now = new Date(), days = BEST_SELLERS_DAYS): Promise<Map<string, number>> {
  const grouped = await db.orderItem.groupBy({
    by: ['productId'],
    where: { companyId, productId: { not: null }, order: { status: { not: 'CANCELED' }, createdAt: { gte: daysAgo(days, now) } } },
    _sum: { quantity: true },
  })
  const out = new Map<string, number>()
  for (const g of grouped) if (g.productId && (g._sum.quantity ?? 0) > 0) out.set(g.productId, g._sum.quantity ?? 0)
  return out
}

export type CatalogProduct = { id: string; createdAt: Date }

/**
 * Os produtos de cada fileira, na ordem em que o cliente vê. `catalog` = os produtos ATIVOS da empresa (só eles podem aparecer).
 * Devolve também quanto cada um vendeu (para o painel mostrar "vendeu 18 em 30 dias").
 */
export async function resolveShowcases(db: Db, companyId: string, rows: ShowcaseRow[], catalog: CatalogProduct[], now = new Date()) {
  const byId = new Map(catalog.map((p) => [p.id, p]))
  const needSales = rows.some((r) => r.kind === 'BEST_SELLERS' && r.mode === 'AUTO')
  const sales = needSales ? await salesLastDays(db, companyId, now) : new Map<string, number>()

  const autoBest = () =>
    [...sales.entries()]
      .filter(([id]) => byId.has(id))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, AUTO_LIMIT)
      .map(([id]) => id)

  const autoNews = () => {
    const since = daysAgo(NEWS_DAYS, now)
    // Se TODO o cardápio é recente (empresa que acabou de cadastrar tudo), "novidade" não quer dizer nada: a fileira some.
    if (!catalog.some((p) => p.createdAt < since)) return []
    return catalog
      .filter((p) => p.createdAt >= since)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, AUTO_LIMIT)
      .map((p) => p.id)
  }

  return rows.map((r) => {
    let ids: string[]
    if (r.mode === 'MANUAL') ids = r.productIds.filter((id, i) => byId.has(id) && r.productIds.indexOf(id) === i)
    else ids = r.kind === 'BEST_SELLERS' ? autoBest() : r.kind === 'NEWS' ? autoNews() : []
    return { row: r, productIds: ids, sales }
  })
}

/** O dia de hoje (no fuso do restaurante) como "AAAA-MM-DD", para comparar com as datas dos banners. */
export const bannerToday = (now = new Date()) => todayLocal(now)

const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)

/** O banner está no ar agora? Ligado e dentro da janela de datas (inclusive os dois dias). */
export function bannerLive(b: { active: boolean; startsOn: Date | null; endsOn: Date | null }, today: string): boolean {
  if (!b.active) return false
  const s = isoDay(b.startsOn)
  const e = isoDay(b.endsOn)
  if (s && today < s) return false
  if (e && today > e) return false
  return true
}

/** Um bloco do Cardápio do cliente, na ordem em que aparece: uma fileira de produtos ou uma categoria. */
export type LayoutItem = { kind: 'showcase' | 'category'; id: string }

/**
 * A ordem salva pela casa ("s:<fileira>", "c:<categoria>") aplicada ao que existe AGORA.
 * Chave de coisa que não existe mais é ignorada; o que ainda não está na ordem entra no fim (fileiras antes das categorias),
 * então nada some do cardápio por causa de uma ordem velha. Ordem vazia = fileiras primeiro, depois as categorias.
 */
export function resolveLayout(keys: string[], showcaseIds: string[], categoryIds: string[]): LayoutItem[] {
  const sSet = new Set(showcaseIds)
  const cSet = new Set(categoryIds)
  const out: LayoutItem[] = []
  const seen = new Set<string>()
  for (const k of keys) {
    const kind = k.startsWith('s:') ? 'showcase' : k.startsWith('c:') ? 'category' : null
    const id = k.slice(2)
    if (!kind || seen.has(k)) continue
    if ((kind === 'showcase' && sSet.has(id)) || (kind === 'category' && cSet.has(id))) { out.push({ kind, id }); seen.add(k) }
  }
  for (const id of showcaseIds) if (!seen.has(`s:${id}`)) out.push({ kind: 'showcase', id })
  for (const id of categoryIds) if (!seen.has(`c:${id}`)) out.push({ kind: 'category', id })
  return out
}
export const layoutKey = (i: LayoutItem) => `${i.kind === 'showcase' ? 's' : 'c'}:${i.id}`
