/**
 * Estoque por ficha técnica: as regras que não dependem de rota (saldo, situação do insumo, baixa de um pedido).
 *
 * Ideia central: NÃO existe "saldo guardado". O saldo de um insumo é a SOMA do livro (`stock_movements`), que só recebe
 * lançamentos novos. Assim o saldo nunca discorda do histórico e todo número tem data, motivo e responsável.
 *
 *   entrada (ENTRY) .......... positiva  — chegou mercadoria
 *   perda (LOSS) ............. negativa  — venceu, quebrou, queimou (exige motivo)
 *   contagem (COUNT) ......... a diferença entre o que foi contado e o que o sistema achava (pode ser 0, positiva ou negativa)
 *   baixa automática ......... negativa  — a cozinha começou a preparar um pedido (CONSUMPTION)
 *
 * REGRA: o saldo NUNCA fica negativo. Três travas, de fora para dentro:
 *   1. Pedido novo só entra se o que a ficha técnica pede cabe no que sobra: saldo − o que os pedidos "Recebido" (a fila) já vão gastar.
 *      Assim, quem vê "Esgotado" no cardápio sabe o motivo, e a cozinha nunca recebe um pedido que não dá para fazer (placeOrder → assertStockFor).
 *   2. A baixa da cozinha (consumeForOrder) nunca passa do saldo: se algo mudou desde o pedido (perda lançada, contagem, ficha editada),
 *      baixa só o que há e anota "baixa parcial" no histórico, em vez de negativar.
 *   3. O banco recusa qualquer lançamento que deixaria o saldo abaixo de zero (gatilho em stock_movements).
 */
import type { Db, Tx } from '../db.js'

export const MAX_MOVEMENT_QTY = 1_000_000_000 // mesmo limite do banco (CHECK); protege a soma de estourar
export const MAX_RECIPE_QTY = 1_000_000 // por unidade de produto: 1.000 kg ou 1.000 L já é erro de digitação em ficha técnica

export type StockStatus = 'OK' | 'LOW' | 'OUT' | 'NEGATIVE'

/**
 * Situação do insumo, na ordem de gravidade:
 *  - NEGATIVE: o sistema baixou mais do que foi lançado de entrada (a ficha técnica gastou o que "não existia"): falta lançar entrada ou contar.
 *  - OUT: acabou (saldo zero).
 *  - LOW: no mínimo ou abaixo dele (só se o dono definiu um mínimo).
 */
export function stockStatus(balance: number, minQty: number): StockStatus {
  if (balance < 0) return 'NEGATIVE'
  if (balance === 0) return 'OUT'
  if (minQty > 0 && balance <= minQty) return 'LOW'
  return 'OK'
}

/** Saldo de cada insumo da empresa (ou só dos listados em `itemIds`). Insumo sem nenhum lançamento fica fora do mapa: saldo 0. */
export async function stockBalances(db: Db | Tx, companyId: string, itemIds?: string[]): Promise<Map<string, number>> {
  const groups = await db.stockMovement.groupBy({
    by: ['itemId'],
    where: { companyId, ...(itemIds ? { itemId: { in: itemIds } } : {}) },
    _sum: { qty: true },
  })
  return new Map(groups.map((g) => [g.itemId, g._sum.qty ?? 0]))
}

/** "1,5 kg", "250 ml", "12 un": só para mensagens de erro. As telas têm o próprio formatador. */
export function qtyLabel(n: number, unit: string): string {
  const fmt = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
  if (unit === 'G') return n >= 1000 ? `${fmt(n / 1000)} kg` : `${fmt(n)} g`
  if (unit === 'ML') return n >= 1000 ? `${fmt(n / 1000)} L` : `${fmt(n)} ml`
  return `${fmt(n)} un`
}

export type Actor = { id: string; name: string } | null

/**
 * Baixa o estoque de UM pedido: para cada item do pedido, soma (quantidade × quanto a ficha técnica gasta) por insumo.
 * Devolve quantos insumos foram baixados.
 *
 * Regras importantes:
 *  - Roda DENTRO da transação que muda o pedido para "Preparando" (quem chama já segurou `lockCompany`): ou muda o pedido E baixa, ou nenhum dos dois.
 *  - Acontece UMA vez por pedido. Se o pedido voltar um passo e avançar de novo, não baixa em dobro (o banco também impede, por índice único).
 *  - Produto sem ficha técnica, ou item cujo produto foi apagado, simplesmente não baixa nada: o pedido segue normalmente.
 *  - A baixa NUNCA trava a cozinha (a comida já está na mão), mas também NUNCA negativa o saldo: baixa até o que há e anota a diferença
 *    ("Baixa parcial: faltaram 200 ml") no histórico. Na prática isso só acontece se algo mudou depois do pedido entrar na fila.
 *  - A ficha técnica vale como estava NA HORA da baixa. Mudar a ficha depois não mexe no que já foi baixado (o livro não é reescrito).
 */
export type StockShort = { itemId: string; name: string; unit: string; qty: number }

export async function consumeForOrderDetailed(tx: Tx, companyId: string, orderId: string, actor: Actor): Promise<{ count: number; short: StockShort[] }> {
  const none = { count: 0, short: [] as StockShort[] }
  const already = await tx.stockMovement.findFirst({ where: { companyId, orderId, kind: 'CONSUMPTION' }, select: { id: true } })
  if (already) return none

  const items = await tx.orderItem.findMany({ where: { companyId, orderId, productId: { not: null } }, select: { productId: true, quantity: true } })
  if (items.length === 0) return none
  const productIds = [...new Set(items.map((i) => i.productId as string))]
  const lines = await activeRecipes(tx, companyId, productIds) // mesmo critério da disponibilidade: insumo desligado não é controlado
  if (lines.length === 0) return none

  const byProduct = new Map<string, { itemId: string; qty: number }[]>()
  for (const l of lines) byProduct.set(l.productId, [...(byProduct.get(l.productId) ?? []), { itemId: l.itemId, qty: l.qty }])

  const totals = new Map<string, number>()
  for (const it of items) {
    for (const l of byProduct.get(it.productId as string) ?? []) totals.set(l.itemId, (totals.get(l.itemId) ?? 0) + it.quantity * l.qty)
  }
  const wanted = [...totals].filter(([, q]) => q > 0)
  if (wanted.length === 0) return none

  const ids = wanted.map(([id]) => id)
  const [balances, info] = await Promise.all([
    stockBalances(tx, companyId, ids),
    tx.stockItem.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true, unit: true } }),
  ])
  const meta = new Map(info.map((i) => [i.id, i]))
  const short: StockShort[] = []
  const rows = wanted.map(([itemId, q]) => {
    const need = Math.min(q, MAX_MOVEMENT_QTY)
    const take = Math.min(need, Math.max(balances.get(itemId) ?? 0, 0)) // nunca passa do que há
    const missing = need - take
    let note: string | null = null
    if (missing > 0) {
      const m = meta.get(itemId)
      short.push({ itemId, name: m?.name ?? 'Insumo', unit: m?.unit ?? 'UN', qty: missing })
      note = `Baixa parcial: faltaram ${qtyLabel(missing, m?.unit ?? 'UN')} (o pedido pedia ${qtyLabel(need, m?.unit ?? 'UN')}).`
    }
    // Mesmo com saldo zero grava o lançamento (qty 0): é ele que prova que este pedido já foi baixado e impede baixar de novo.
    return { companyId, itemId, kind: 'CONSUMPTION' as const, qty: -take, orderId, note, createdByUserId: actor?.id ?? null, createdByName: actor?.name ?? null }
  })
  await tx.stockMovement.createMany({ data: rows })
  return { count: rows.length, short }
}

export async function consumeForOrder(tx: Tx, companyId: string, orderId: string, actor: Actor): Promise<number> {
  return (await consumeForOrderDetailed(tx, companyId, orderId, actor)).count
}

// ───────────────────────── Disponibilidade (o que ainda dá para pedir) ─────────────────────────

type RecipeRow = { productId: string; itemId: string; qty: number }

/** Fichas técnicas dos produtos (ou de todos). Só conta insumo ATIVO: insumo desligado não trava a venda. */
async function activeRecipes(db: Db | Tx, companyId: string, productIds?: string[]): Promise<RecipeRow[]> {
  return db.recipeLine.findMany({
    where: { companyId, item: { active: true }, ...(productIds ? { productId: { in: productIds } } : {}) },
    select: { productId: true, itemId: true, qty: true },
  })
}

/**
 * O que a FILA já vai gastar de cada insumo: pedidos "Recebido" ainda sem baixa (a baixa acontece quando a cozinha começa a preparar).
 * Pedido em preparo ou além já baixou (está no saldo); cancelado não gasta nada.
 */
async function queuedUse(db: Db | Tx, companyId: string): Promise<Map<string, number>> {
  const rows = await db.orderItem.findMany({
    where: { companyId, productId: { not: null }, order: { status: 'RECEIVED' } },
    select: { productId: true, quantity: true },
  })
  const perProduct = new Map<string, number>()
  for (const r of rows) perProduct.set(r.productId as string, (perProduct.get(r.productId as string) ?? 0) + r.quantity)
  const out = new Map<string, number>()
  if (perProduct.size === 0) return out
  for (const l of await activeRecipes(db, companyId, [...perProduct.keys()])) out.set(l.itemId, (out.get(l.itemId) ?? 0) + (perProduct.get(l.productId) ?? 0) * l.qty)
  return out
}

/** Quanto de cada insumo está LIVRE: saldo menos o que a fila já vai gastar. */
async function freeStock(db: Db | Tx, companyId: string, itemIds?: string[]): Promise<Map<string, number>> {
  const [bal, queue] = await Promise.all([stockBalances(db, companyId, itemIds), queuedUse(db, companyId)])
  const ids = itemIds ?? [...bal.keys()]
  return new Map(ids.map((id) => [id, (bal.get(id) ?? 0) - (queue.get(id) ?? 0)]))
}

/** Quantas unidades de um produto ainda dá para fazer com o que está livre (0 se faltar qualquer insumo). */
function unitsLeft(recipe: { itemId: string; qty: number }[], free: Map<string, number>): number {
  let left = Infinity
  for (const l of recipe) left = Math.min(left, Math.floor(Math.max(free.get(l.itemId) ?? 0, 0) / l.qty))
  return left === Infinity ? Infinity : left
}

/**
 * Produtos que o estoque limita, com quantas unidades ainda dá para fazer. Produto sem ficha técnica (ou só com insumo desligado)
 * não aparece: ele não depende de estoque. É daqui que sai o "Esgotado" do cardápio.
 */
export async function productsLeft(db: Db | Tx, companyId: string): Promise<Map<string, number>> {
  const recipes = await activeRecipes(db, companyId)
  const out = new Map<string, number>()
  if (recipes.length === 0) return out
  const free = await freeStock(db, companyId, [...new Set(recipes.map((r) => r.itemId))])
  const byProduct = new Map<string, RecipeRow[]>()
  for (const r of recipes) byProduct.set(r.productId, [...(byProduct.get(r.productId) ?? []), r])
  for (const [productId, lines] of byProduct) out.set(productId, unitsLeft(lines, free))
  return out
}

export type Shortage = { productId: string; name: string; wanted: number; left: number }

/** Mensagem para o cliente, em uma frase. */
export function shortageMessage(list: Shortage[]): string {
  const parts = list.map((s) => (s.left <= 0 ? `${s.name} acabou` : s.left < s.wanted ? `de ${s.name} só restam ${s.left}` : `${s.name}: o estoque não dá para tudo que foi pedido`))
  return `Não temos o suficiente: ${parts.join('; ')}. Ajuste o pedido para continuar.`
}

/**
 * Confere se o pedido cabe no estoque LIVRE. Quem chama já segurou `lockCompany` (dois pedidos pelo último item não passam os dois).
 * `wanted` = quantidade por produto (somando linhas do mesmo produto). Devolve os produtos que não cabem (vazio = pode seguir).
 */
export async function shortagesFor(tx: Tx, companyId: string, wanted: Map<string, { name: string; qty: number }>): Promise<Shortage[]> {
  const recipes = await activeRecipes(tx, companyId, [...wanted.keys()])
  if (recipes.length === 0) return []
  const free = await freeStock(tx, companyId, [...new Set(recipes.map((r) => r.itemId))])
  const need = new Map<string, number>()
  for (const r of recipes) need.set(r.itemId, (need.get(r.itemId) ?? 0) + (wanted.get(r.productId)?.qty ?? 0) * r.qty)
  const broke = new Set([...need].filter(([id, n]) => n > (free.get(id) ?? 0)).map(([id]) => id))
  if (broke.size === 0) return []
  const byProduct = new Map<string, RecipeRow[]>()
  for (const r of recipes) byProduct.set(r.productId, [...(byProduct.get(r.productId) ?? []), r])
  const out: Shortage[] = []
  for (const [productId, lines] of byProduct) {
    if (!lines.some((l) => broke.has(l.itemId))) continue
    const w = wanted.get(productId)!
    out.push({ productId, name: w.name, wanted: w.qty, left: unitsLeft(lines, free) })
  }
  return out
}

// ───────────────────────── Previsão de reposição (consumo médio das vendas) ─────────────────────────

/** A média olha os últimos 14 dias: pega duas vezes cada dia da semana (fim de semana forte e segunda fraca se compensam). */
export const FORECAST_WINDOW_DAYS = 14
/** Até quantos dias faltando o insumo entra em "repor logo" (NOW) e "repor em breve" (SOON). */
export const FORECAST_NOW_DAYS = 2
export const FORECAST_SOON_DAYS = 7

export type ForecastLevel = 'NOW' | 'SOON' | 'OK' | 'UNKNOWN'
export type StockForecast = {
  /** Quanto o insumo gasta por dia, em média, na unidade-base (g, ml ou un) — 2 casas. 0 quando não houve consumo. */
  avgDailyUse: number
  /** Quantos dias de vendas a média usa (de 1 a 14): insumo que começou a ser vendido há pouco tem média de poucos dias. */
  windowDays: number
  /** Dias até acabar se o ritmo continuar (1 casa); `null` sem consumo para medir. 0 = já acabou. */
  daysLeft: number | null
  /** Dia previsto para acabar ("AAAA-MM-DD", horário de Brasília). */
  outOn: string | null
  /** Dia para repor: quando chegar no estoque mínimo (se o dono definiu um) ou quando acabar. Nunca antes de hoje. */
  reorderOn: string | null
  level: ForecastLevel
}

/** Soma dias a "AAAA-MM-DD" só com calendário (sem fuso). */
export function addDaysYmd(ymd: string, n: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places

/**
 * Previsão de um insumo: consumo médio por dia (vendas dos últimos dias) e quando ele acaba / precisa ser reposto.
 *  - `consumed` = o que as VENDAS baixaram nos últimos `windowDays` dias (só baixa por pedido; entrada, perda e contagem não entram).
 *  - `daysLeft` = saldo ÷ média diária; saldo zero ou negativo = 0.
 *  - Sem consumo nenhum não dá para prever: nível UNKNOWN (a tela diz "sem vendas recentes", em vez de chutar).
 * É uma estimativa pelo ritmo médio: não sabe de feriado, promoção nem prazo de entrega do fornecedor.
 */
export function stockForecast(a: { balance: number; minQty: number; consumed: number; windowDays: number; today: string }): StockForecast {
  const windowDays = Math.max(1, Math.min(FORECAST_WINDOW_DAYS, Math.round(a.windowDays)))
  if (!(a.consumed > 0)) return { avgDailyUse: 0, windowDays, daysLeft: null, outOn: null, reorderOn: null, level: 'UNKNOWN' }
  const avg = a.consumed / windowDays
  const daysLeft = a.balance > 0 ? a.balance / avg : 0
  const toMin = a.minQty > 0 ? Math.max(0, (a.balance - a.minQty) / avg) : daysLeft
  return {
    avgDailyUse: round(avg, 2),
    windowDays,
    daysLeft: round(daysLeft, 1),
    outOn: addDaysYmd(a.today, Math.floor(daysLeft)),
    reorderOn: addDaysYmd(a.today, Math.floor(toMin)),
    level: daysLeft <= FORECAST_NOW_DAYS ? 'NOW' : daysLeft <= FORECAST_SOON_DAYS ? 'SOON' : 'OK',
  }
}

/**
 * Previsão de todos os insumos de uma vez (uma consulta só). A janela de cada insumo começa na PRIMEIRA baixa dele (no máximo 14 dias atrás):
 * quem começou a vender ontem não tem a média diluída por 13 dias sem venda (isso faria o estoque parecer durar mais do que dura).
 */
export async function stockForecasts(
  db: Db | Tx, companyId: string, items: { id: string; balance: number; minQty: number }[], today: string, now = new Date(),
): Promise<Map<string, StockForecast>> {
  const since = new Date(now.getTime() - FORECAST_WINDOW_DAYS * 86_400_000)
  const rows = await db.$queryRaw<{ itemId: string; firstAt: Date; used: bigint }[]>`
    SELECT "itemId"::text AS "itemId", MIN("createdAt") AS "firstAt",
           COALESCE(-SUM(qty) FILTER (WHERE "createdAt" >= ${since}), 0)::bigint AS used
    FROM stock_movements
    WHERE "companyId" = ${companyId}::uuid AND kind = 'CONSUMPTION'
    GROUP BY "itemId"`
  const by = new Map(rows.map((r) => [r.itemId, r]))
  return new Map(items.map((i) => {
    const r = by.get(i.id)
    const spanDays = r ? Math.ceil((now.getTime() - r.firstAt.getTime()) / 86_400_000) : FORECAST_WINDOW_DAYS
    return [i.id, stockForecast({ balance: i.balance, minQty: i.minQty, consumed: r ? Number(r.used) : 0, windowDays: spanDays, today })]
  }))
}
