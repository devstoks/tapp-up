/**
 * Dados de DEMONSTRAÇÃO: meses de comandas fictícias (pedidos, pagamentos, clientes da fidelidade, avaliações) e mesas abertas
 * "agora", para mostrar o painel cheio a quem ainda não é cliente.
 *
 *  - Tudo que é criado aqui nasce marcado `isDemo` (comandas e clientes); o resto (pedidos, pagamentos, avaliações) é achado pela comanda.
 *    Por isso `clearDemo` apaga exatamente isto e nada mais, e os dados reais da empresa nunca são tocados.
 *  - Usa o cardápio e as mesas que a empresa JÁ tem. Se a empresa está vazia, cria um cardápio de exemplo (do nicho) e 10 mesas; elas ficam (são cadastro, não dado de mentira).
 *  - Gera com semente: a mesma semente repete os mesmos números.
 *
 * Para REMOVER o recurso do sistema por completo: docs/20-modo-demonstracao.md.
 */
import { randomUUID } from 'node:crypto'
import type { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../lib/errors.js'
import { feeCents } from '../lib/orders.js'
import { NICHES, nicheByKey } from '../shared/identity.js'
import { randomBytes } from 'node:crypto'
import { makeRng, type Rng } from './random.js'

type Tx = Prisma.TransactionClient

export const DEMO_FEATURE = 'demo_data'
export const DEMO_MAX_MONTHS = 6
const DAY = 86_400_000
const MIN = 60_000
/** Brasília é UTC-3 o ano todo (sem horário de verão). Uma hora "local" vira UTC somando 3. */
const BRT = 3 * 3_600_000

const FIRST = ['Ana', 'Bruno', 'Camila', 'Diego', 'Elisa', 'Felipe', 'Gabriela', 'Henrique', 'Isabela', 'João', 'Karina', 'Lucas', 'Marina', 'Nicolas', 'Olívia', 'Pedro', 'Rafaela', 'Sérgio', 'Tatiana', 'Vinícius', 'Yasmin', 'Rodrigo', 'Beatriz', 'Thiago', 'Larissa', 'Gustavo', 'Fernanda', 'Mateus', 'Letícia', 'André']
const LAST = ['Souza', 'Lima', 'Pereira', 'Costa', 'Almeida', 'Ribeiro', 'Martins', 'Carvalho', 'Rocha', 'Gomes', 'Barbosa', 'Moreira', 'Araújo', 'Dias', 'Nunes']
const COMMENTS = ['Atendimento ótimo e comida saborosa.', 'Voltarei com certeza!', 'Demorou um pouco, mas valeu a pena.', 'Ambiente agradável.', 'Ótimo custo-benefício.', 'Adorei o cardápio.', 'Café excelente.', 'Mesa limpa e equipe simpática.', 'O pedido veio certinho.']
const BAD_COMMENTS = ['Esperamos muito pelo pedido.', 'A conta demorou a chegar.', 'Faltou um item que pedimos.']

export type DemoCounts = { tabs: number; closedTabs: number; openTabs: number; orders: number; customers: number; reviews: number; since: Date | null }

export async function demoCounts(tx: Tx, companyId: string): Promise<DemoCounts> {
  // uma consulta por vez: dentro de uma transação o banco só atende uma de cada vez
  const tabs = await tx.tab.count({ where: { companyId, isDemo: true } })
  const openTabs = await tx.tab.count({ where: { companyId, isDemo: true, status: { in: ['OPEN', 'BILL_REQUESTED', 'PAYING'] } } })
  const customers = await tx.loyaltyCustomer.count({ where: { companyId, isDemo: true } })
  const orders = await tx.order.count({ where: { companyId, tab: { isDemo: true } } })
  const first = await tx.tab.findFirst({ where: { companyId, isDemo: true }, orderBy: { openedAt: 'asc' }, select: { openedAt: true } })
  const reviews = await tx.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM reviews r WHERE r."companyId" = ${companyId}::uuid AND r."tabId" IN (SELECT id FROM tabs WHERE "companyId" = ${companyId}::uuid AND "isDemo")`
  return { tabs, closedTabs: tabs - openTabs, openTabs, orders, customers, reviews: Number(reviews[0]?.n ?? 0), since: first?.openedAt ?? null }
}

/** Apaga TUDO que o modo demonstração criou nesta empresa (a ordem importa: as chaves estrangeiras são "Restrict"). */
export async function clearDemo(tx: Tx, companyId: string): Promise<void> {
  const demoTab = { isDemo: true as const }
  await tx.loyaltyLedger.deleteMany({ where: { companyId, OR: [{ tab: demoTab }, { customer: demoTab }] } })
  await tx.$executeRaw`DELETE FROM reviews WHERE "companyId" = ${companyId}::uuid AND "tabId" IN (SELECT id FROM tabs WHERE "companyId" = ${companyId}::uuid AND "isDemo")`
  await tx.payment.deleteMany({ where: { companyId, tab: demoTab } })
  await tx.order.deleteMany({ where: { companyId, tab: demoTab } }) // os itens saem junto (cascata)
  await tx.tabMemberCard.deleteMany({ where: { companyId, tab: demoTab } })
  await tx.tabDevice.deleteMany({ where: { companyId, tab: demoTab } })
  await tx.tab.deleteMany({ where: { companyId, isDemo: true } })
  await tx.loyaltyCustomer.deleteMany({ where: { companyId, isDemo: true } })
}

type Product = { id: string; name: string; priceCents: number }
type Line = { productId: string; name: string; unitPriceCents: number; quantity: number; dinerName: string | null }

const chunk = <T,>(arr: T[], n = 800): T[][] => { const out: T[][] = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out }

/** Empresa nova (sem cardápio ou sem mesas): cria um cardápio de exemplo do nicho dela e 10 mesas, para a demonstração funcionar sozinha. Quem já tem não é tocado. */
async function ensureMenuAndTables(tx: Tx, companyId: string) {
  const [cats, prods, tableCount] = await Promise.all([
    tx.category.count({ where: { companyId } }), tx.product.count({ where: { companyId } }), tx.cafeTable.count({ where: { companyId } }),
  ])
  if (cats === 0 && prods === 0) {
    const c = await tx.company.findUnique({ where: { id: companyId }, select: { niche: true } })
    const niche = nicheByKey(c?.niche ?? undefined) ?? NICHES[0]!
    for (const cat of niche.categories) {
      const made = await tx.category.create({ data: { companyId, name: cat.name } })
      for (const i of cat.items) {
        await tx.product.create({
          data: { companyId, categoryId: made.id, name: i.name, description: i.description, priceCents: i.priceCents, active: true, prepMinMinutes: i.prepMin, prepMaxMinutes: i.prepMax, servesMin: i.servesMin ?? 1, servesMax: i.servesMax ?? 1 },
        })
      }
    }
  }
  if (tableCount === 0) {
    await tx.cafeTable.createMany({
      data: Array.from({ length: 10 }, (_, i) => ({ companyId, number: String(i + 1), qrCode: randomBytes(9).toString('base64url'), nfcCode: randomBytes(9).toString('base64url') })),
      skipDuplicates: true,
    })
  }
}

export async function generateDemo(tx: Tx, companyId: string, opts: { months: number; seed?: number; now?: Date }): Promise<DemoCounts> {
  const now = (opts.now ?? new Date()).getTime()
  const rng: Rng = makeRng(opts.seed ?? 20261209)
  const days = Math.min(Math.max(Math.round(opts.months), 1), DEMO_MAX_MONTHS) * 30

  await ensureMenuAndTables(tx, companyId)
  const tables = await tx.cafeTable.findMany({ where: { companyId, deactivatedAt: null }, select: { id: true, number: true } })
  const productsRaw = await tx.product.findMany({ where: { companyId, active: true }, select: { id: true, name: true, priceCents: true } })
  const settings = await tx.companySettings.findUnique({ where: { companyId }, select: { serviceFeeBps: true } })
  const program = await tx.loyaltyProgram.findUnique({ where: { companyId } })
  const features = await tx.companyFeature.findMany({ where: { companyId, enabled: true }, select: { featureKey: true } })
  const products: Product[] = productsRaw.filter((p) => p.priceCents > 0)
  if (tables.length === 0 || products.length === 0) throw new HttpError(409, 'Esta empresa precisa ter cardápio e mesas cadastrados antes de gerar a demonstração.', 'DEMO_NEEDS_MENU')
  if ((await tx.tab.count({ where: { companyId, isDemo: true } })) > 0) throw new HttpError(409, 'A demonstração já está ligada.', 'DEMO_ALREADY_ON')
  const feeBps = settings?.serviceFeeBps ?? 1000
  const hasLoyalty = features.some((f) => f.featureKey === 'loyalty') && !!program

  // Os produtos mais pedidos são sempre os mesmos (peso decrescente numa ordem sorteada): o "mais vendido" do relatório faz sentido.
  const ranked = rng.shuffle(products)
  const productWeights = ranked.map((_, i) => 1 / (i + 1) ** 0.85)

  let orderNumber = ((await tx.order.aggregate({ where: { companyId }, _max: { number: true } }))._max.number ?? 0) + 1

  // ── Clientes da fidelidade (com frequências diferentes: uns voltam muito, outros uma vez) ──
  const customers = Array.from({ length: 36 }, (_, i) => ({
    id: randomUUID(),
    name: `${FIRST[i % FIRST.length]!} ${LAST[(i * 7 + 3) % LAST.length]!}`,
    phone: `0000000${String(1000 + i)}`, // número que não existe: ninguém é contatado por engano
    createdAt: new Date(now - rng.int(5, days) * DAY),
  }))
  const customerWeights = customers.map((_, i) => 1 / (i + 1) ** 0.7)

  const tabs: Prisma.TabCreateManyInput[] = []
  const orders: Prisma.OrderCreateManyInput[] = []
  const items: Prisma.OrderItemCreateManyInput[] = []
  const payments: Prisma.PaymentCreateManyInput[] = []
  const ledger: Prisma.LoyaltyLedgerCreateManyInput[] = []
  const reviews: Prisma.ReviewCreateManyInput[] = []

  /** Monta os pedidos de uma comanda e devolve o subtotal e o instante em que o último foi entregue. */
  function buildOrders(tabId: string, party: number, openedAt: number, mode: 'closed' | 'live', nowMs: number) {
    const names = party > 1 ? Array.from({ length: party }, () => rng.pick(FIRST)) : []
    const perPerson = rng.weighted([1, 2, 3], [45, 40, 15])
    const wanted = Math.max(1, party * perPerson - rng.int(0, 1))
    const orderCount = Math.min(wanted, rng.weighted([1, 2, 3], [55, 33, 12]))
    const lines: Line[] = []
    for (let i = 0; i < wanted; i++) {
      const p = rng.weighted(ranked, productWeights)
      lines.push({ productId: p.id, name: p.name, unitPriceCents: p.priceCents, quantity: rng.weighted([1, 2, 3], [78, 18, 4]), dinerName: names.length ? rng.pick(names) : null })
    }
    let subtotal = 0
    let lastDelivered = openedAt
    for (let o = 0; o < orderCount; o++) {
      const mine = lines.filter((_, i) => i % orderCount === o)
      if (mine.length === 0) continue
      const createdAt = openedAt + o * rng.int(8, 35) * MIN + rng.int(0, 4) * MIN
      if (mode === 'live' && createdAt > nowMs - MIN) continue // mesa aberta agora: nada de pedido "no futuro"
      const canceled = mode === 'closed' && o > 0 && rng.chance(0.02) // o primeiro pedido nunca é cancelado: comanda paga sempre tem consumo
      const total = mine.reduce((s, l) => s + l.unitPriceCents * l.quantity, 0)
      const preparing = createdAt + rng.int(1, 4) * MIN
      const ready = preparing + rng.int(6, 16) * MIN
      const delivered = ready + rng.int(1, 4) * MIN
      // Mesa aberta AGORA: o pedido mais novo ainda está na cozinha.
      let status: 'RECEIVED' | 'PREPARING' | 'READY' | 'DELIVERED' | 'CANCELED' = 'DELIVERED'
      if (canceled) status = 'CANCELED'
      else if (delivered > nowMs) status = ready <= nowMs ? 'READY' : preparing <= nowMs ? 'PREPARING' : 'RECEIVED'
      const orderId = randomUUID()
      orders.push({
        id: orderId, companyId, tabId, number: orderNumber++, status, totalCents: total, idempotencyKey: `demo-${orderId}`,
        createdAt: new Date(createdAt), sentToKitchenAt: new Date(createdAt),
        preparingAt: status === 'RECEIVED' || status === 'CANCELED' ? null : new Date(preparing),
        readyAt: status === 'READY' || status === 'DELIVERED' ? new Date(ready) : null,
        deliveredAt: status === 'DELIVERED' ? new Date(delivered) : null,
        canceledAt: status === 'CANCELED' ? new Date(createdAt + 2 * MIN) : null, cancelReason: status === 'CANCELED' ? 'Cliente desistiu' : null,
      })
      for (const l of mine) items.push({ id: randomUUID(), companyId, orderId, productId: l.productId, name: l.name, unitPriceCents: l.unitPriceCents, quantity: l.quantity, dinerName: l.dinerName, choices: [] })
      if (status !== 'CANCELED') { subtotal += total; lastDelivered = Math.max(lastDelivered, Math.min(delivered, nowMs)) }
    }
    return { subtotal, lastDelivered }
  }

  const seen = new Map<string, Array<[number, number]>>() // horários em que cada cliente de fidelidade já esteve em uma mesa
  // ── Comandas fechadas: dia a dia, do mais antigo até hoje ──
  const startDay = Math.floor((now - BRT) / DAY) * DAY + BRT - (days - 1) * DAY // meia-noite de Brasília do primeiro dia
  for (let d = 0; d < days; d++) {
    const dayStart = startDay + d * DAY
    const weekday = new Date(dayStart - BRT + 12 * 3_600_000).getUTCDay() // 0 = domingo
    const base = [1.5, 0.7, 0.85, 0.9, 1, 1.4, 1.7][weekday]! // fim de semana mais cheio
    const growth = 0.85 + 0.3 * (d / days) // o movimento cresce um pouco ao longo do tempo
    const perDay = Math.max(2, Math.round(Math.min(tables.length * 2.2, 16) * base * growth * (0.8 + rng.next() * 0.4)))
    for (let n = 0; n < perDay; n++) {
      const hour = rng.weighted([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22], [3, 12, 14, 7, 4, 4, 5, 8, 14, 13, 8, 3])
      const openedAt = dayStart + hour * 3_600_000 + rng.int(0, 59) * MIN
      if (openedAt > now - 100 * MIN) continue // o que acontece nos últimos ~100 min é das mesas abertas agora
      const tabId = randomUUID()
      const party = rng.weighted([1, 2, 3, 4, 5, 6, 8], [14, 38, 16, 20, 5, 5, 2])
      const table = rng.pick(tables)
      if (rng.chance(0.03)) {
        tabs.push({ id: tabId, companyId, tableId: table.id, status: 'CANCELED', partySize: party, serviceFeeBps: feeBps, openedAt: new Date(openedAt), canceledAt: new Date(openedAt + 4 * MIN), cancelReason: 'Mesa aberta por engano', isDemo: true })
        continue
      }
      const { subtotal, lastDelivered } = buildOrders(tabId, party, openedAt, 'closed', now)
      const fee = feeCents(subtotal, feeBps)
      const total = subtotal + fee
      const paidCap = now - 2 * MIN // nada "pago no futuro" (as comandas de hoje fecham até agora)
      const billAt = Math.min(lastDelivered + rng.int(10, 55) * MIN, paidCap - 3 * MIN)
      const paidAt = Math.min(billAt + rng.int(3, 12) * MIN, paidCap)
      let customer = rng.chance(0.32) ? rng.weighted(customers, customerWeights) : null // ~1 em cada 3 comandas tem cliente da fidelidade
      if (customer) {
        // a mesma pessoa não pode estar em duas mesas ao mesmo tempo
        const mine = seen.get(customer.id) ?? []
        if (mine.some(([a, b]) => openedAt < b && paidAt > a)) customer = null
        else seen.set(customer.id, [...mine, [openedAt, paidAt]])
      }
      tabs.push({
        id: tabId, companyId, tableId: table.id, status: 'PAID', partySize: party, serviceFeeBps: feeBps, openedAt: new Date(openedAt),
        billRequestedAt: new Date(billAt), paidAt: new Date(paidAt), customerId: customer?.id ?? null, isDemo: true,
      })
      // Pagamento: 1 forma (82%) ou a conta dividida em duas.
      const method = () => rng.weighted(['PIX', 'CARD', 'CASH', 'MP_POINT'] as const, [45, 38, 13, 4])
      const split = total >= 2000 && rng.chance(0.18)
      const first = split ? Math.round((total * rng.int(35, 65)) / 100) : total
      for (const [i, cents] of (split ? [first, total - first] : [total]).entries()) {
        if (cents <= 0) continue
        const pid = randomUUID()
        payments.push({ id: pid, companyId, tabId, method: method(), status: 'APPROVED', amountCents: cents, idempotencyKey: `demo-${pid}`, createdAt: new Date(paidAt - i * MIN), approvedAt: new Date(paidAt) })
      }
      if (customer && hasLoyalty) ledger.push({ id: randomUUID(), companyId, customerId: customer.id, kind: 'STAMP', qty: 1, tabId, createdAt: new Date(paidAt) })
      if (rng.chance(0.3)) {
        const rating = rng.weighted([5, 4, 3, 2, 1], [55, 25, 10, 6, 4])
        reviews.push({ id: randomUUID(), companyId, tabId, rating, comment: rng.chance(0.45) ? rng.pick(rating <= 2 ? BAD_COMMENTS : COMMENTS) : null, createdAt: new Date(paidAt + 5 * MIN) })
      }
    }
  }

  // ── Mesas abertas AGORA ("tantas mesas sendo usadas"): em mesas que não têm comanda aberta de verdade ──
  const busy = new Set((await tx.tab.findMany({ where: { companyId, status: { in: ['OPEN', 'BILL_REQUESTED', 'PAYING'] } }, select: { tableId: true } })).map((t) => t.tableId))
  const free = rng.shuffle(tables.filter((t) => !busy.has(t.id)))
  const liveCount = Math.min(free.length, Math.max(1, Math.round(tables.length * 0.45)))
  for (let i = 0; i < liveCount; i++) {
    const tabId = randomUUID()
    const openedAt = now - rng.int(8, 100) * MIN
    const party = rng.weighted([1, 2, 3, 4, 5, 6], [12, 38, 18, 20, 7, 5])
    const { subtotal } = buildOrders(tabId, party, openedAt, 'live', now)
    const status = subtotal === 0 ? 'OPEN' : rng.weighted(['OPEN', 'BILL_REQUESTED', 'PAYING'] as const, [62, 22, 16])
    tabs.push({
      id: tabId, companyId, tableId: free[i]!.id, status, partySize: party, serviceFeeBps: feeBps, openedAt: new Date(openedAt),
      billRequestedAt: status === 'OPEN' ? null : new Date(Math.max(openedAt + MIN, now - rng.int(1, 12) * MIN)), isDemo: true, // pediu a conta há poucos minutos
    })
  }

  // ── Grava tudo, em lotes (a ordem respeita as chaves estrangeiras) ──
  const usedCustomers = new Set(tabs.map((t) => t.customerId).filter((c): c is string => !!c))
  const rows = customers.filter((c) => usedCustomers.has(c.id)).map((c) => ({ id: c.id, companyId, name: c.name, phone: c.phone, consentVersion: 'demo', consentAt: c.createdAt, createdAt: c.createdAt, isDemo: true }))
  for (const c of chunk(rows)) await tx.loyaltyCustomer.createMany({ data: c })
  for (const c of chunk(tabs)) await tx.tab.createMany({ data: c })
  for (const c of chunk(orders)) await tx.order.createMany({ data: c })
  for (const c of chunk(items)) await tx.orderItem.createMany({ data: c })
  for (const c of chunk(payments)) await tx.payment.createMany({ data: c })
  for (const c of chunk(ledger)) await tx.loyaltyLedger.createMany({ data: c })
  for (const c of chunk(reviews)) await tx.review.createMany({ data: c })
  return demoCounts(tx, companyId)
}
