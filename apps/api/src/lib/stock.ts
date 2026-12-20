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
 * O QUE UMA UNIDADE GASTA (v43/v44): a ficha técnica do produto + os combos fixos (produtos componentes) + o que cada OPÇÃO escolhida soma ou tira
 * (adicional, retirada, troca), com tamanho (a opção gasta uma porcentagem da ficha) e opção que usa a ficha de outro produto (a bebida do combo).
 * Pedido novo guarda o id de cada opção escolhida; é por ele que a baixa e a disponibilidade enxergam as opções. Pedido antigo (sem id) baixa só o produto.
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

  const items = await tx.orderItem.findMany({ where: { companyId, orderId, productId: { not: null } }, select: { productId: true, quantity: true, choices: true } })
  if (items.length === 0) return none
  const lines = items.map((i) => ({ productId: i.productId as string, quantity: i.quantity, choiceIds: choiceIdsOf(i.choices) }))
  const book = await loadBook(tx, companyId, lines) // mesmo critério da disponibilidade: insumo desligado não é controlado
  const totals = new Map<string, number>()
  for (const l of lines) for (const [itemId, q] of unitUse(book, l.productId, l.choiceIds)) totals.set(itemId, (totals.get(itemId) ?? 0) + l.quantity * q)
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

// ───────────────────────── Cancelamento de pedido que já gastou insumo (v45) ─────────────────────────

export type LossType = 'EXPIRED' | 'BROKEN' | 'PREP_ERROR' | 'CANCELED_ORDER' | 'OTHER'
export const LOSS_TYPES: LossType[] = ['EXPIRED', 'BROKEN', 'PREP_ERROR', 'CANCELED_ORDER', 'OTHER']
export const LOSS_LABELS: Record<LossType, string> = { EXPIRED: 'Vencido', BROKEN: 'Quebra ou estrago', PREP_ERROR: 'Erro de preparo', CANCELED_ORDER: 'Pedido cancelado', OTHER: 'Outro motivo' }

/** O que fazer com os insumos de um pedido cancelado depois de a cozinha começar: devolver ao estoque (não foi feito) ou lançar como perda (já estava feito). */
export type CancelStockAction = 'RETURN' | 'LOSS'

export type CancelStockResult = { action: CancelStockAction | null; orders: number; items: number }

/**
 * Acerta o estoque de pedidos que estão sendo cancelados. Roda na MESMA transação do cancelamento (quem chama segurou `lockCompany`).
 *  - Pedido que nunca foi baixado (ainda estava na fila): não há nada a fazer.
 *  - RETURN: grava uma ENTRADA de estorno com o que o pedido tinha gasto (o livro não é reescrito: a baixa original continua lá).
 *  - LOSS: estorna e, em seguida, lança a perda "pedido cancelado" com a mesma quantidade. O saldo não muda (a comida já foi feita),
 *    mas o gasto passa a aparecer como perda nos relatórios, com data e quem cancelou.
 * Sem `action`: pedido que voltou para a fila (Recebido) devolve ao estoque; pedido já em preparo ou pronto vira perda.
 * Idempotente: um insumo de um pedido só é estornado uma vez (índice único no banco).
 */
export async function settleStockOnCancel(
  tx: Tx, companyId: string, orders: { id: string; number: number; status: string }[], action: CancelStockAction | undefined, actor: Actor,
): Promise<CancelStockResult> {
  if (orders.length === 0) return { action: null, orders: 0, items: 0 }
  const ids = orders.map((o) => o.id)
  const [taken, done] = await Promise.all([
    tx.stockMovement.findMany({ where: { companyId, orderId: { in: ids }, kind: 'CONSUMPTION', qty: { lt: 0 } }, select: { orderId: true, itemId: true, qty: true } }),
    tx.stockMovement.findMany({ where: { companyId, orderId: { in: ids }, reversal: true }, select: { orderId: true, itemId: true } }),
  ])
  const already = new Set(done.map((d) => `${d.orderId}:${d.itemId}`))
  const rows = taken.filter((t) => !already.has(`${t.orderId}:${t.itemId}`))
  if (rows.length === 0) return { action: null, orders: 0, items: 0 }
  const byOrder = new Map(orders.map((o) => [o.id, o]))
  const who = { createdByUserId: actor?.id ?? null, createdByName: actor?.name ?? null }
  const numberOf = (orderId: string | null) => byOrder.get(orderId ?? '')?.number
  // Cada pedido decide sozinho quando a ação não foi informada.
  const actionOf = (orderId: string | null): CancelStockAction => action ?? (byOrder.get(orderId ?? '')?.status === 'RECEIVED' ? 'RETURN' : 'LOSS')

  await tx.stockMovement.createMany({
    data: rows.map((t) => ({ companyId, itemId: t.itemId, kind: 'ENTRY' as const, qty: -t.qty, orderId: t.orderId, reversal: true, note: `Estorno: pedido #${numberOf(t.orderId)} cancelado`, ...who })),
  })
  const losses = rows.filter((t) => actionOf(t.orderId) === 'LOSS')
  if (losses.length > 0) {
    await tx.stockMovement.createMany({
      data: losses.map((t) => ({ companyId, itemId: t.itemId, kind: 'LOSS' as const, qty: t.qty, orderId: t.orderId, lossType: 'CANCELED_ORDER' as const, note: `Perda: pedido #${numberOf(t.orderId)} cancelado depois de feito`, ...who })),
    })
  }
  return { action: action ?? (losses.length > 0 ? 'LOSS' : 'RETURN'), orders: new Set(rows.map((t) => t.orderId)).size, items: rows.length }
}

export async function consumeForOrder(tx: Tx, companyId: string, orderId: string, actor: Actor): Promise<number> {
  return (await consumeForOrderDetailed(tx, companyId, orderId, actor)).count
}

// ───────────────────────── O que uma unidade gasta (produto + combo + opções) ─────────────────────────

type RecipeRow = { productId: string; itemId: string; qty: number }
type Use = Map<string, number>

/** Fichas técnicas dos produtos (ou de todos). Só conta insumo ATIVO: insumo desligado não trava a venda. */
async function activeRecipes(db: Db | Tx, companyId: string, productIds?: string[]): Promise<RecipeRow[]> {
  return db.recipeLine.findMany({
    where: { companyId, item: { active: true }, ...(productIds ? { productId: { in: productIds } } : {}) },
    select: { productId: true, itemId: true, qty: true },
  })
}

/** Ids das opções que o pedido guardou em `OrderItem.choices` (pedido antigo não tinha id: devolve só as que têm). */
export function choiceIdsOf(choices: unknown): string[] {
  if (!Array.isArray(choices)) return []
  const out: string[] = []
  for (const c of choices) if (c && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string') out.push((c as { id: string }).id)
  return out
}

type BookChoice = { scaleBps: number; usesProductId: string | null; lines: { itemId: string; qty: number }[]; productId?: string }
/** Tudo o que se precisa saber para dizer quanto uma unidade gasta: fichas, componentes de combo e as opções escolhidas. */
type Book = { recipe: Map<string, { itemId: string; qty: number }[]>; comps: Map<string, { componentProductId: string; qty: number }[]>; choices: Map<string, BookChoice> }

const choiceSelect = { id: true, scaleBps: true, usesProductId: true, group: { select: { productId: true } }, lines: { where: { item: { active: true } }, select: { itemId: true, qty: true } } } as const

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) { const k = key(r); const l = m.get(k); if (l) l.push(r); else m.set(k, [r]) }
  return m
}

async function buildBook(db: Db | Tx, companyId: string, productIds: Set<string> | null, choiceRows: { id: string; scaleBps: number; usesProductId: string | null; group: { productId: string }; lines: { itemId: string; qty: number }[] }[]): Promise<Book> {
  const choices = new Map<string, BookChoice>(choiceRows.map((c) => [c.id, { scaleBps: c.scaleBps, usesProductId: c.usesProductId, lines: c.lines, productId: c.group.productId }]))
  const roots = new Set(productIds ?? [])
  for (const c of choices.values()) if (c.usesProductId) roots.add(c.usesProductId)
  const compRows = await db.productComponent.findMany({ where: { companyId, ...(productIds ? { productId: { in: [...roots] } } : {}) }, select: { productId: true, componentProductId: true, qty: true } })
  const all = new Set(roots)
  for (const c of compRows) all.add(c.componentProductId)
  const recipes = await activeRecipes(db, companyId, productIds ? [...all] : undefined)
  return {
    recipe: groupBy(recipes, (r) => r.productId),
    comps: groupBy(compRows, (c) => c.productId),
    choices,
  }
}

/** Livro só do que o pedido usa (poucas consultas pequenas). */
export async function loadBook(db: Db | Tx, companyId: string, lines: { productId: string; choiceIds: string[] }[]): Promise<Book> {
  const productIds = new Set(lines.map((l) => l.productId))
  const choiceIds = [...new Set(lines.flatMap((l) => l.choiceIds))]
  const rows = choiceIds.length ? await db.optionChoice.findMany({ where: { companyId, id: { in: choiceIds } }, select: choiceSelect }) : []
  return buildBook(db, companyId, productIds, rows)
}

/** O que um produto gasta por unidade: a própria ficha + a ficha de cada componente do combo (um nível só) × quantidade do componente. */
function expandProduct(book: Book, productId: string): Use {
  const out: Use = new Map()
  for (const l of book.recipe.get(productId) ?? []) out.set(l.itemId, (out.get(l.itemId) ?? 0) + l.qty)
  for (const c of book.comps.get(productId) ?? []) for (const l of book.recipe.get(c.componentProductId) ?? []) out.set(l.itemId, (out.get(l.itemId) ?? 0) + l.qty * c.qty)
  return out
}

/** Quanto UMA unidade de `productId`, com estas opções escolhidas, gasta de cada insumo. Nunca devolve zero ou negativo (retirada só tira o que o produto gastava). */
export function unitUse(book: Book, productId: string, choiceIds: string[]): Use {
  const base = expandProduct(book, productId)
  let num = 1
  let den = 1
  const chosen: BookChoice[] = []
  for (const id of choiceIds) {
    const c = book.choices.get(id)
    if (!c) continue
    chosen.push(c)
    if (c.scaleBps !== 10000) { num *= c.scaleBps; den *= 10000 }
  }
  const out: Use = new Map()
  for (const [itemId, q] of base) out.set(itemId, num === den ? q : Math.round((q * num) / den))
  for (const c of chosen) {
    for (const l of c.lines) out.set(l.itemId, (out.get(l.itemId) ?? 0) + l.qty)
    if (c.usesProductId) for (const [itemId, q] of expandProduct(book, c.usesProductId)) out.set(itemId, (out.get(itemId) ?? 0) + q)
  }
  for (const [k, v] of out) if (v <= 0) out.delete(k)
  return out
}

// ───────────────────────── Disponibilidade (o que ainda dá para pedir) ─────────────────────────

/**
 * O que a FILA já vai gastar de cada insumo: pedidos "Recebido" ainda sem baixa (a baixa acontece quando a cozinha começa a preparar).
 * Pedido em preparo ou além já baixou (está no saldo); cancelado não gasta nada.
 */
async function queuedUse(db: Db | Tx, companyId: string): Promise<Use> {
  const rows = await db.orderItem.findMany({
    where: { companyId, productId: { not: null }, order: { status: 'RECEIVED' } },
    select: { productId: true, quantity: true, choices: true },
  })
  const out: Use = new Map()
  if (rows.length === 0) return out
  const lines = rows.map((r) => ({ productId: r.productId as string, quantity: r.quantity, choiceIds: choiceIdsOf(r.choices) }))
  const book = await loadBook(db, companyId, lines)
  for (const l of lines) for (const [itemId, q] of unitUse(book, l.productId, l.choiceIds)) out.set(itemId, (out.get(itemId) ?? 0) + l.quantity * q)
  return out
}

/** Quanto de cada insumo está LIVRE: saldo menos o que a fila já vai gastar. */
async function freeStock(db: Db | Tx, companyId: string, itemIds?: string[]): Promise<Map<string, number>> {
  const [bal, queue] = await Promise.all([stockBalances(db, companyId, itemIds), queuedUse(db, companyId)])
  const ids = itemIds ?? [...bal.keys()]
  return new Map(ids.map((id) => [id, (bal.get(id) ?? 0) - (queue.get(id) ?? 0)]))
}

/** Quantas unidades ainda dá para fazer com o que está livre (0 se faltar qualquer insumo; Infinity se não gasta nada). */
function unitsLeft(use: Use, free: Map<string, number>): number {
  let left = Infinity
  for (const [itemId, q] of use) left = Math.min(left, Math.floor(Math.max(free.get(itemId) ?? 0, 0) / q))
  return left
}

export type Availability = {
  /** Produtos que o estoque limita, com quantas unidades ainda dá para fazer. */
  products: Map<string, number>
  /** Opções que o estoque limita (adicional, troca, tamanho, bebida do combo). 0 = a opção acabou (só ela some; o produto segue à venda). */
  choices: Map<string, number>
}

/**
 * O que o estoque limita hoje, de uma vez: produtos (com ficha própria ou combo) e opções. Produto/opção sem ficha não aparece: não depende de estoque.
 * É daqui que sai o "Esgotado" do cardápio.
 */
export async function stockAvailability(db: Db | Tx, companyId: string): Promise<Availability> {
  const out: Availability = { products: new Map(), choices: new Map() }
  const choiceRows = await db.optionChoice.findMany({
    where: { companyId, active: true, OR: [{ lines: { some: { qty: { gt: 0 } } } }, { usesProductId: { not: null } }, { scaleBps: { gt: 10000 } }] },
    select: choiceSelect,
  })
  const book = await buildBook(db, companyId, null, choiceRows)
  const productIds = new Set<string>([...book.recipe.keys(), ...book.comps.keys()])
  if (productIds.size === 0 && choiceRows.length === 0) return out

  const uses = new Map<string, Use>()
  for (const id of productIds) { const u = expandProduct(book, id); if (u.size > 0) uses.set(id, u) }
  const choiceUse = new Map<string, { use: Use; marginal: Use }>()
  for (const [id, c] of book.choices) {
    const pid = c.productId as string
    const base = unitUse(book, pid, [])
    const withIt = unitUse(book, pid, [id])
    const marginal: Use = new Map()
    for (const [itemId, q] of withIt) { const extra = q - (base.get(itemId) ?? 0); if (extra > 0) marginal.set(itemId, extra) }
    if (marginal.size > 0) choiceUse.set(id, { use: withIt, marginal })
  }
  if (uses.size === 0 && choiceUse.size === 0) return out

  const needed = new Set<string>()
  for (const u of uses.values()) for (const k of u.keys()) needed.add(k)
  for (const c of choiceUse.values()) for (const k of c.use.keys()) needed.add(k)
  const free = await freeStock(db, companyId, [...needed])
  for (const [id, u] of uses) out.products.set(id, unitsLeft(u, free))
  for (const [id, c] of choiceUse) {
    let left = Infinity
    for (const itemId of c.marginal.keys()) left = Math.min(left, Math.floor(Math.max(free.get(itemId) ?? 0, 0) / (c.use.get(itemId) as number)))
    out.choices.set(id, left)
  }
  return out
}

/** Só os produtos (compatível com quem já usava). */
export async function productsLeft(db: Db | Tx, companyId: string): Promise<Map<string, number>> {
  return (await stockAvailability(db, companyId)).products
}

export type Shortage = { productId: string; name: string; wanted: number; left: number }

/** Mensagem para o cliente, em uma frase. */
export function shortageMessage(list: Shortage[]): string {
  const parts = list.map((s) => (s.left <= 0 ? `${s.name} acabou` : s.left < s.wanted ? `de ${s.name} só restam ${s.left}` : `${s.name}: o estoque não dá para tudo que foi pedido`))
  return `Não temos o suficiente: ${parts.join('; ')}. Ajuste o pedido para continuar.`
}

export type WantedLine = { productId: string; name: string; quantity: number; choices: { id?: string; name: string }[] }

/**
 * Confere se o pedido cabe no estoque LIVRE. Quem chama já segurou `lockCompany` (dois pedidos pelo último item não passam os dois).
 * Linhas iguais (mesmo produto, mesmas opções) são somadas. Devolve o que não cabe (vazio = pode seguir); quando a falta vem de uma
 * OPÇÃO (bacon extra acabou), o nome dela aparece na mensagem.
 */
export async function shortagesFor(tx: Tx, companyId: string, wantedLines: WantedLine[]): Promise<Shortage[]> {
  type Merged = { productId: string; name: string; quantity: number; choiceIds: string[]; choiceNames: Map<string, string> }
  const merged = new Map<string, Merged>()
  for (const l of wantedLines) {
    const ids = l.choices.flatMap((c) => (c.id ? [c.id] : [])).sort()
    const key = `${l.productId}|${ids.join(',')}`
    const prev = merged.get(key)
    if (prev) prev.quantity += l.quantity
    else merged.set(key, { productId: l.productId, name: l.name, quantity: l.quantity, choiceIds: ids, choiceNames: new Map(l.choices.flatMap((c) => (c.id ? [[c.id, c.name] as [string, string]] : []))) })
  }
  const lines = [...merged.values()]
  const book = await loadBook(tx, companyId, lines)
  const unit = lines.map((l) => unitUse(book, l.productId, l.choiceIds))
  const need: Use = new Map()
  lines.forEach((l, i) => { for (const [itemId, q] of unit[i]!) need.set(itemId, (need.get(itemId) ?? 0) + l.quantity * q) })
  if (need.size === 0) return []
  const free = await freeStock(tx, companyId, [...need.keys()])
  const broke = new Set([...need].filter(([id, n]) => n > (free.get(id) ?? 0)).map(([id]) => id))
  if (broke.size === 0) return []

  const out: Shortage[] = []
  lines.forEach((l, i) => {
    const u = unit[i]!
    if (![...u.keys()].some((k) => broke.has(k))) return
    // Se o produto sozinho (sem as opções) cabe, a culpa é da opção: o nome dela é o que o cliente precisa ler.
    let name = l.name
    if (l.choiceIds.length > 0) {
      const baseLeft = unitsLeft(unitUse(book, l.productId, []), free)
      if (baseLeft >= l.quantity) {
        const culprit = l.choiceIds.find((id) => {
          const withIt = unitUse(book, l.productId, [id])
          return [...withIt].some(([k, q]) => broke.has(k) && q > (unitUse(book, l.productId, []).get(k) ?? 0))
        })
        if (culprit) name = `${l.choiceNames.get(culprit) ?? 'Opção'} (${l.name})`
      }
    }
    out.push({ productId: l.productId, name, wanted: l.quantity, left: unitsLeft(u, free) })
  })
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
    WHERE "companyId" = ${companyId}::uuid AND (kind = 'CONSUMPTION' OR reversal OR "lossType" = 'CANCELED_ORDER')
    GROUP BY "itemId"`
  const by = new Map(rows.map((r) => [r.itemId, r]))
  return new Map(items.map((i) => {
    const r = by.get(i.id)
    const spanDays = r ? Math.ceil((now.getTime() - r.firstAt.getTime()) / 86_400_000) : FORECAST_WINDOW_DAYS
    return [i.id, stockForecast({ balance: i.balance, minQty: i.minQty, consumed: r ? Number(r.used) : 0, windowDays: spanDays, today })]
  }))
}
