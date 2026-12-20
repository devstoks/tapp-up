/**
 * Lado do ATENDENTE e da COZINHA (admin do restaurante, precisa de login da empresa; dono e funcionário usam o mesmo):
 *  - /stream ........ tempo real (SSE): avisa "mudou alguma coisa" para a tela buscar de novo (ADR 001);
 *  - /orders ........ fila da cozinha, mudar o estado do pedido (Recebido → Preparando → Pronto → Entregue), cancelar com motivo;
 *  - /tabs .......... comandas: abrir a mesa, anotar pedido de quem não usa celular, número de pessoas, tirar a taxa,
 *                     cancelar a comanda, reabrir uma conta já pedida/em pagamento;
 *  - /calls ......... sino do garçom (recurso "waiter_bell"): chamados abertos e "já atendi";
 *  - /salon ......... visão do salão (recurso pago "staff_panel"): todas as mesas e o estado de cada uma (e chamado aberto).
 * Pagamentos ficam em routes/tenantPayments.ts.
 *
 * Duas regras que atravessam tudo aqui:
 *  1. Mudança que mexe em DINHEIRO (cancelar pedido, tirar a taxa) nunca pode deixar a comanda "paga a mais": se já foi pago mais do que
 *     o novo total, a mudança é recusada. Se, ao contrário, o novo total passa a estar coberto, a comanda em pagamento vira PAGA (D3).
 *  2. Dois atendentes tocando no mesmo pedido ao mesmo tempo: o segundo recebe 409 em vez de sobrescrever o primeiro (compare-and-set).
 */
import { createHash } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import { z } from 'zod'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { itemsSchema, orderNoteSchema, placeOrder } from '../lib/placeOrder.js'
import { lockCompany, lockTable, lockTableOfTab } from '../lib/storageUsage.js'
import { ACTIVE_TAB_STATUSES, deviceDisplay, loadSettings, loadTabTotals, loadTabView, settleIfPaid } from '../lib/tabs.js'
import { tabTotals } from '../lib/orders.js'
import { requireFeature } from '../lib/tenant.js'
import type { StaffEvent } from '../lib/events.js'
import { effectivePosition, type StaffPosition } from '../lib/position.js'
import { consumeForOrderDetailed, qtyLabel, settleStockOnCancel, type StockShort } from '../lib/stock.js'
import { loyaltyBlockForStaff } from '../lib/loyalty.js'
import { loadMembers } from '../lib/members.js'
import type { Ctx } from '../app.js'
import type { Tx } from '../db.js'

const MAX_STREAMS_PER_COMPANY = 30
const MAX_STREAM_MS = 30 * 60e3 // a cada 30 min a conexão é refeita: confere de novo o login (a pessoa pode ter sido desligada) e a empresa (pode ter sido suspensa)
const PING_MS = 25_000 // o "ainda estou aqui" que impede o Nginx e o Wi-Fi de derrubarem uma conexão parada

const ORDER_FLOW = ['RECEIVED', 'PREPARING', 'READY', 'DELIVERED'] as const
type Flow = (typeof ORDER_FLOW)[number]

const reasonSchema = z.object({ reason: z.string().trim().min(1, 'Informe o motivo.').max(200, 'Motivo: no máximo 200 letras.') })
/** Cancelar também diz o que fazer com os insumos que o pedido já gastou: voltar ao estoque (não foi feito) ou virar perda (já estava feito). */
const cancelSchema = reasonSchema.extend({ stockAction: z.enum(['RETURN', 'LOSS']).optional() })

/**
 * Quais avisos cada cargo recebe (controle de fluxo por área). Dono e Balcão recebem tudo.
 *  - Cozinha: só pedidos, e só os que já foram liberados para ela (pedido parado no balcão não toca a campainha da cozinha).
 *  - Garçom: tudo do salão (chamados, mesa ocupada, conta pedida, pedido pronto, pagamento) e nada de estoque, avaliação ou fidelidade.
 */
export function eventVisibleTo(position: StaffPosition | null, e: StaffEvent): boolean {
  if (e.type === 'table.sync') return false // só serve para os celulares da mesa se atualizarem (a equipe já recebe os avisos de verdade)
  if (position === 'KITCHEN') return e.type.startsWith('order.') && !(e.type === 'order.created' && e.viaCounter === true)
  if (position === 'WAITER') return !(e.type === 'stock.updated' || e.type === 'review.created' || e.type.startsWith('loyalty.'))
  return true
}

/**
 * Quem pediu para pagar SÓ a parte dele (conta individual). A comanda segue aberta, então este aviso é o que mostra ao atendente que alguém quer pagar.
 * Só vale com a comanda aberta ou com a conta da mesa já pedida: em pagamento ou fechada, o pedido individual já foi atendido.
 */
export function individualBillsOf(devices: { name: string | null; label: string; billMethod: string | null; billRequestedAt: Date | null }[], tabStatus: string) {
  if (tabStatus !== 'OPEN' && tabStatus !== 'BILL_REQUESTED') return []
  return devices.filter((d) => d.billRequestedAt).map((d) => ({ name: deviceDisplay(d), method: d.billMethod, since: d.billRequestedAt! }))
}

export function tenantStaffRoutes({ db, events, cache }: Ctx) {
  const r = Router()
  // Ação da equipe (mudar pedido, cobrar...): ao terminar, as listas guardadas da empresa vencem na hora.
  r.use((req, res, next) => { if (req.method !== 'GET' && req.tenant) { const id = req.tenant.id; res.once('finish', () => cache.touch(id)) } next() })
  /**
   * Listas da equipe (pedidos, comandas, chamados, salão) com cache ao vivo: quando chega um aviso, todos os tablets da
   * casa recarregam juntos; o primeiro monta a lista e os outros recebem a mesma (até 3 s, ou até a próxima mudança).
   */
  const shared = <T>(companyId: string, key: string, load: () => Promise<T>) => cache.get(`staff|${companyId}|${key}`, cache.versionAny(companyId), 3_000, load)
  /**
   * Responde uma lista dos tablets (v31). O corpo já serializado e o ETag ficam no cache ao vivo: o 1º tablet monta, os outros 4 só
   * recebem o mesmo texto (sem refazer o JSON). Se o tablet já tem esta versão (If-None-Match), a resposta é 304, sem corpo.
   * O relógio do servidor (`now`) fica FORA do que é guardado e do ETag (senão cada resposta seria diferente): vai colado no fim do
   * corpo e, no 304, no cabeçalho X-Server-Now (o navegador do tablet junta os dois).
   */
  async function sendList(req: Request, res: Response, companyId: string, key: string, field: string, build: () => Promise<unknown>) {
    const l = await shared(companyId, key, async () => {
      const json = JSON.stringify({ [field]: await build() })
      return { json, etag: `"${createHash('sha1').update(json).digest('base64url').slice(0, 22)}"` }
    })
    const now = Date.now()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('ETag', l.etag)
    res.setHeader('X-Server-Now', String(now))
    if (req.headers['if-none-match'] === l.etag) { res.status(304).end(); return }
    res.type('application/json').send(`${l.json.slice(0, -1)},"now":${now}}`)
  }
  // Telas ao vivo da EQUIPE por empresa. Antes o limite contava também os celulares dos clientes (que usam o mesmo
  // canal de avisos): com a casa cheia (30+ celulares), um tablet da cozinha que caía do Wi-Fi não conseguia voltar
  // (429). Achado pelo robô de carga. Agora o limite vale só para os tablets da equipe.
  const staffStreams = new Map<string, number>()

  // ───────────── Tempo real (SSE) ─────────────
  r.get('/stream', (req, res) => {
    const companyId = req.tenant!.id
    const abertas = staffStreams.get(companyId) ?? 0
    if (abertas >= MAX_STREAMS_PER_COMPANY) throw new HttpError(429, 'Telas ao vivo demais abertas. Feche alguma.', 'STREAM_LIMIT')
    staffStreams.set(companyId, abertas + 1)

    res.status(200)
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no') // diz ao Nginx para NÃO segurar a resposta: sem isto os eventos só chegam em blocos, com atraso
    req.socket.setTimeout(0)
    req.socket.setNoDelay(true)
    res.flushHeaders()

    const send = (chunk: string) => {
      try {
        res.write(chunk)
      } catch {
        cleanup()
      }
    }
    send('retry: 3000\n\n') // se cair, o navegador tenta de novo em 3 s, sozinho
    send(`event: hello\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`)

    const position = effectivePosition(req.companyUser!)
    const unsub = events.subscribe(companyId, (e) => { if (eventVisibleTo(position, e)) send(`id: ${e.id}\nevent: change\ndata: ${JSON.stringify(e)}\n\n`) })
    const ping = setInterval(() => send(': ping\n\n'), PING_MS)
    const expire = setTimeout(() => res.end(), MAX_STREAM_MS)
    const forget = events.addStream(() => res.end())
    let contada = true
    function cleanup() {
      if (contada) {
        contada = false
        const n = (staffStreams.get(companyId) ?? 1) - 1
        if (n <= 0) staffStreams.delete(companyId); else staffStreams.set(companyId, n)
      }
      clearInterval(ping)
      clearTimeout(expire)
      unsub()
      forget()
    }
    req.on('close', cleanup)
  })

  // ───────────── Cozinha: pedidos ─────────────
  const orderDto = (o: {
    id: string; number: number; status: string; note: string | null; totalCents: number; createdAt: Date
    sentToKitchenAt: Date | null; preparingAt: Date | null; readyAt: Date | null; deliveredAt: Date | null; canceledAt: Date | null; cancelReason: string | null
    tabId: string; device: { label: string; name: string | null } | null; tab: { status: string; table: { number: string } }
    items: { id: string; name: string; quantity: number; unitPriceCents: number; note: string | null; dinerName: string | null; choices: unknown }[]
  }, stockTaken = false) => ({
    id: o.id, number: o.number, status: o.status, note: o.note, totalCents: o.totalCents, createdAt: o.createdAt,
    sentToKitchenAt: o.sentToKitchenAt, preparingAt: o.preparingAt, readyAt: o.readyAt, deliveredAt: o.deliveredAt, canceledAt: o.canceledAt, cancelReason: o.cancelReason,
    tabId: o.tabId, tabStatus: o.tab.status, tableNumber: o.tab.table.number, deviceLabel: deviceDisplay(o.device),
    stockTaken,
    items: o.items.map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, unitPriceCents: i.unitPriceCents, note: i.note, dinerName: i.dinerName, choices: i.choices as { group: string; name: string; priceDeltaCents: number }[] })),
  })
  /** Quais pedidos já tiveram insumos baixados (e ainda não estornados): é só nesses que cancelar precisa perguntar o que fazer com o estoque. */
  const stockTakenOf = async (companyId: string, orderIds: string[]): Promise<Set<string>> => {
    if (orderIds.length === 0) return new Set()
    const rows = await db.stockMovement.findMany({ where: { companyId, orderId: { in: orderIds }, OR: [{ kind: 'CONSUMPTION', qty: { lt: 0 } }, { reversal: true }] }, select: { orderId: true, reversal: true } })
    const taken = new Set(rows.filter((r) => !r.reversal).map((r) => r.orderId as string))
    for (const r of rows) if (r.reversal) taken.delete(r.orderId as string)
    return taken
  }
  const orderInclude = {
    items: { orderBy: { id: 'asc' as const } },
    device: { select: { label: true, name: true } },
    tab: { select: { status: true, table: { select: { number: true } } } },
  }

  /** `scope=active` (padrão): o que a cozinha ainda precisa fazer ou entregar. `scope=recent`: entregues e cancelados das últimas 12 h. */
  /** Um pedido só (para imprimir a comanda dele quando chega pelo aviso ao vivo). A cozinha não enxerga o que ainda espera no balcão. */
  r.get('/orders/:id', async (req, res) => {
    const companyId = req.tenant!.id
    const released = effectivePosition(req.companyUser!) === 'KITCHEN' ? { sentToKitchenAt: { not: null } } : {}
    const row = await db.order.findFirst({ where: { id: uuidParam(req.params.id), companyId, ...released }, include: orderInclude })
    if (!row) throw new HttpError(404, 'Pedido não encontrado.', 'NOT_FOUND')
    res.setHeader('Cache-Control', 'no-store')
    res.json({ order: orderDto(row, (await stockTakenOf(companyId, [row.id])).has(row.id)) })
  })

  r.get('/orders', async (req, res) => {
    const companyId = req.tenant!.id
    const scope = req.query.scope === 'recent' ? 'recent' : 'active'
    // A cozinha só enxerga o que já foi liberado para ela; o balcão e o dono veem também o que ainda espera o envio.
    const released = effectivePosition(req.companyUser!) === 'KITCHEN' ? { sentToKitchenAt: { not: null } } : {}
    await sendList(req, res, companyId, `orders|${scope}|${'sentToKitchenAt' in released ? 'k' : 'all'}`, 'orders', async () => {
      const rows = scope === 'active'
        ? await db.order.findMany({ where: { companyId, ...released, status: { in: ['RECEIVED', 'PREPARING', 'READY'] } }, orderBy: { createdAt: 'asc' }, take: 200, include: orderInclude })
        : await db.order.findMany({
          where: { companyId, ...released, OR: [{ status: 'DELIVERED', deliveredAt: { gte: new Date(Date.now() - 12 * 3600e3) } }, { status: 'CANCELED', canceledAt: { gte: new Date(Date.now() - 12 * 3600e3) } }] },
          orderBy: { createdAt: 'desc' }, take: 100, include: orderInclude,
        })
      const taken = await stockTakenOf(companyId, rows.map((o) => o.id))
      return rows.map((o) => orderDto(o, taken.has(o.id)))
    })
  })

  /**
   * Muda o estado do pedido. Para frente, qualquer estado (um café simples pode ir de Recebido direto a Entregue).
   * Para trás, só UM passo (desfazer um toque errado). Cancelado é outro caminho (/cancel), com motivo.
   */
  r.post('/orders/:id/status', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const { status: to } = parse(z.object({ status: z.enum(ORDER_FLOW) }), req.body)
    const position = effectivePosition(req.companyUser!)
    // O garçom só leva o pedido pronto à mesa: marcar "Entregue" é com ele; preparar é da cozinha.
    if (position === 'WAITER' && to !== 'DELIVERED') throw new HttpError(403, 'O cargo Garçom só marca o pedido como entregue.', 'FORBIDDEN_POSITION')
    const order = await db.order.findFirst({ where: { id, companyId }, include: { tab: { select: { table: { select: { number: true } } } } } })
    if (!order) throw new HttpError(404, 'Pedido não encontrado.', 'NOT_FOUND')
    if (order.status === 'CANCELED') throw new HttpError(409, 'Este pedido foi cancelado.', 'ORDER_CANCELED')
    const from = order.status as Flow
    // Pedido ainda parado no balcão (empresa com "passa pelo balcão"): a cozinha nem o vê; o garçom não prepara.
    // Quem é do balcão (ou o dono) que mexe nele de frente está, na prática, liberando-o: o envio é registrado junto.
    const stillAtCounter = order.sentToKitchenAt === null && from !== to
    if (stillAtCounter && position === 'KITCHEN') throw new HttpError(404, 'Pedido não encontrado.', 'NOT_FOUND')
    if (stillAtCounter && position === 'WAITER') throw new HttpError(409, 'Este pedido ainda está no balcão, esperando ser enviado para a cozinha.', 'AT_COUNTER')
    let short: StockShort[] = []
    if (from !== to) {
      const iFrom = ORDER_FLOW.indexOf(from)
      const iTo = ORDER_FLOW.indexOf(to)
      if (iTo < iFrom - 1) throw new HttpError(409, 'Só dá para voltar um passo.', 'BAD_TRANSITION')
      const now = new Date()
      const stamps = { PREPARING: 'preparingAt', READY: 'readyAt', DELIVERED: 'deliveredAt' } as const
      const data: Record<string, unknown> = { status: to }
      if (stillAtCounter) data.sentToKitchenAt = now
      for (const [state, col] of Object.entries(stamps)) {
        const idx = ORDER_FLOW.indexOf(state as Flow)
        if (idx <= iTo && idx > iFrom) data[col] = now // chegou (ou passou) por este estado agora
        if (idx > iTo) data[col] = null // voltou: este estado ainda não aconteceu
      }
      // "só muda se ainda estiver como eu li": se outro atendente mexeu no meio tempo, este toque é recusado.
      const move = async (c: Tx) => {
        const { count } = await c.order.updateMany({ where: { id, companyId, status: from }, data })
        if (count !== 1) throw new HttpError(409, 'Outra pessoa acabou de mudar este pedido. A tela foi atualizada.', 'CONFLICT')
      }
      // Estoque ligado + o pedido saiu de "Recebido" (a cozinha começou): muda o pedido E baixa o estoque na MESMA transação.
      // Se a baixa falhar, o pedido também não muda (e vice-versa): o saldo nunca discorda do que a cozinha fez.
      let consumed = 0
      if (from === 'RECEIVED' && req.tenant!.features.includes('stock')) {
        const user = req.companyUser!
        const r = await db.$transaction(async (tx) => {
          await lockCompany(tx, companyId)
          await move(tx)
          return consumeForOrderDetailed(tx, companyId, id, { id: user.id, name: user.name })
        })
        consumed = r.count
        short = r.short
      } else {
        await move(db)
      }
      events.publish(companyId, { type: 'order.updated', orderId: id, status: to, tabId: order.tabId, number: order.number, tableNumber: order.tab.table.number })
      if (stillAtCounter) events.publish(companyId, { type: 'order.sent', orderId: id, number: order.number, tableNumber: order.tab.table.number })
      if (consumed > 0) events.publish(companyId, { type: 'stock.updated' })
    }
    const fresh = await db.order.findFirstOrThrow({ where: { id, companyId }, include: orderInclude })
    // A baixa nunca negativa o saldo: se algo mudou depois do pedido entrar na fila, baixou só o que havia e a tela da cozinha avisa.
    const stockWarning = short.length > 0 ? `Estoque insuficiente: ${short.map((x) => `faltaram ${qtyLabel(x.qty, x.unit)} de ${x.name}`).join('; ')}. A baixa foi parcial; confira o estoque.` : null
    res.json({ order: orderDto(fresh, (await stockTakenOf(companyId, [id])).has(id)), ...(stockWarning ? { stockWarning } : {}) })
  })

  /**
   * Balcão → cozinha. Só para a empresa que escolheu "pedido passa pelo balcão" (Ajustes): o pedido do cliente chega aqui parado e a cozinha só
   * o vê depois deste toque. Repetir o toque não faz mal (já enviado devolve o pedido como está), e dois balcões tocando juntos mandam uma vez só.
   */
  r.post('/orders/:id/send-to-kitchen', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const order = await db.order.findFirst({ where: { id, companyId }, include: { tab: { select: { table: { select: { number: true } } } } } })
    if (!order) throw new HttpError(404, 'Pedido não encontrado.', 'NOT_FOUND')
    if (order.status === 'CANCELED') throw new HttpError(409, 'Este pedido foi cancelado.', 'ORDER_CANCELED')
    if (order.sentToKitchenAt === null) {
      const { count } = await db.order.updateMany({ where: { id, companyId, sentToKitchenAt: null, status: { not: 'CANCELED' } }, data: { sentToKitchenAt: new Date() } })
      if (count === 1) events.publish(companyId, { type: 'order.sent', orderId: id, number: order.number, tableNumber: order.tab.table.number })
    }
    const fresh = await db.order.findFirstOrThrow({ where: { id, companyId }, include: orderInclude })
    res.json({ order: orderDto(fresh) })
  })

  r.post('/orders/:id/cancel', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const { reason, stockAction } = parse(cancelSchema, req.body)

    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId) // não cancela no meio de um pagamento sendo registrado
      { const o = await tx.order.findFirst({ where: { id, companyId }, select: { tabId: true } }); if (o) await lockTableOfTab(tx, companyId, o.tabId) } // e a mesa (v30)
      const order = await tx.order.findFirst({ where: { id, companyId }, include: { tab: true } })
      if (!order) throw new HttpError(404, 'Pedido não encontrado.', 'NOT_FOUND')
      if (order.status === 'CANCELED') throw new HttpError(409, 'Este pedido já foi cancelado.', 'ORDER_CANCELED')
      if (order.tab.status === 'PAID' || order.tab.status === 'CANCELED') throw new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')
      const after = await loadTabTotals(tx, companyId, order.tabId, { ignoreOrderId: id })
      if (after && after.paidCents > after.totalCents) {
        throw new HttpError(409, 'Já foi pago mais do que a conta ficaria sem este pedido. Resolva os pagamentos antes.', 'OVERPAID')
      }
      await tx.order.update({ where: { id_companyId: { id, companyId } }, data: { status: 'CANCELED', canceledAt: new Date(), cancelReason: reason } })
      const stock = await settleStockOnCancel(tx, companyId, [{ id, number: order.number, status: order.status }], stockAction, { id: req.companyUser!.id, name: req.companyUser!.name })
      const settled = await settleIfPaid(tx, companyId, order.tabId, req.tenant!.features)
      return { tabId: order.tabId, settled, stock }
    })
    events.publish(companyId, { type: 'order.updated', orderId: id, status: 'CANCELED', tabId: out.tabId })
    if (out.settled) events.publish(companyId, { type: 'tab.paid', tabId: out.tabId })
    const fresh = await db.order.findFirstOrThrow({ where: { id, companyId }, include: orderInclude })
    if (out.stock.items > 0) events.publish(companyId, { type: 'stock.updated' })
    res.json({ order: orderDto(fresh), tabSettled: out.settled, stock: out.stock })
  })

  // ───────────── Comandas ─────────────
  const tabRow = (t: {
    id: string; status: string; partySize: number | null; openedAt: Date; billRequestedAt: Date | null; billMethod: string | null; billScope: string | null; paidAt: Date | null; canceledAt: Date | null
    serviceFeeBps: number; table: { number: string }
    orders: { status: string; totalCents: number }[]; payments: { status: string; amountCents: number }[]; _count: { devices: number }
    devices: { name: string | null; label: string; billMethod: string | null; billRequestedAt: Date | null }[]
  }) => {
    const totals = tabTotals({ orders: t.orders, payments: t.payments, serviceFeeBps: t.serviceFeeBps })
    return {
      id: t.id, status: t.status, tableNumber: t.table.number, partySize: t.partySize, openedAt: t.openedAt, billRequestedAt: t.billRequestedAt, billMethod: t.billMethod, billScope: t.billScope,
      paidAt: t.paidAt, canceledAt: t.canceledAt, devices: t._count.devices, serviceFeeBps: t.serviceFeeBps,
      orders: t.orders.filter((o) => o.status !== 'CANCELED').length,
      pendingOrders: t.orders.filter((o) => o.status === 'RECEIVED' || o.status === 'PREPARING').length,
      individualBills: individualBillsOf(t.devices, t.status),
      ...totals,
    }
  }
  const tabRowInclude = {
    table: { select: { number: true } },
    orders: { select: { status: true, totalCents: true } },
    payments: { select: { status: true, amountCents: true } },
    _count: { select: { devices: true } },
    devices: { where: { billRequestedAt: { not: null } }, orderBy: { billRequestedAt: 'asc' as const }, select: { name: true, label: true, billMethod: true, billRequestedAt: true } },
  }

  /** `scope=active` (padrão) ou `scope=closed` (pagas e canceladas nas últimas 24 h). */
  r.get('/tabs', async (req, res) => {
    const companyId = req.tenant!.id
    const closed = req.query.scope === 'closed'
    const since = new Date(Date.now() - 24 * 3600e3)
    await sendList(req, res, companyId, `tabs|${closed ? 'closed' : 'open'}`, 'tabs', async () => {
      const rows = await db.tab.findMany({
        where: closed
          ? { companyId, OR: [{ status: 'PAID', paidAt: { gte: since } }, { status: 'CANCELED', canceledAt: { gte: since } }] }
          : { companyId, status: { in: [...ACTIVE_TAB_STATUSES] } },
        orderBy: { openedAt: closed ? 'desc' : 'asc' }, take: closed ? 100 : 300, include: tabRowInclude,
      })
      return rows.map(tabRow)
    })
  })

  r.get('/tabs/:id', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    // As consultas independentes saem juntas (v30): antes eram 6 idas ao banco, uma depois da outra ("caixa: abrir a comanda" era a ação
    // mais lenta do caixa nos testes de carga).
    const [view, extra, loyalty, people] = await Promise.all([
      loadTabView(db, companyId, id, null),
      db.tab.findFirst({
        where: { id, companyId },
        select: {
          cancelReason: true, openedByUserId: true,
          status: true,
          devices: { orderBy: { createdAt: 'asc' }, select: { label: true, name: true, createdAt: true, billMethod: true, billRequestedAt: true } },
          payments: { orderBy: { createdAt: 'asc' }, select: { id: true, method: true, status: true, amountCents: true, note: true, createdAt: true, approvedAt: true } },
        },
      }),
      loyaltyBlockForStaff(db, companyId, id, req.tenant!.features),
      loadMembers(db, companyId, id, req.tenant!.features),
    ])
    if (!view || !extra) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
    const openedBy = extra.openedByUserId ? await db.companyUser.findFirst({ where: { id: extra.openedByUserId, companyId }, select: { name: true } }) : null
    res.setHeader('Cache-Control', 'no-store')
    const taken = await stockTakenOf(companyId, view.orders.map((o) => o.id))
    res.json({ tab: { ...view, stockTakenOrderIds: [...taken], cancelReason: extra.cancelReason, openedBy: openedBy?.name ?? null, devices: extra.devices.map((d) => ({ label: deviceDisplay(d), createdAt: d.createdAt })), individualBills: individualBillsOf(extra.devices, extra.status), payments: extra.payments, loyalty, members: people?.members ?? [], looseCard: people?.looseCard ?? null } })
  })

  /** O atendente abre a mesa (sempre pode, mesmo que o cliente também possa). */
  r.post('/tabs', async (req, res) => {
    const companyId = req.tenant!.id
    const body = parse(z.object({ tableId: z.string().uuid(), partySize: z.number().int().min(1, 'Pessoas: de 1 a 50.').max(50, 'Pessoas: de 1 a 50.').optional() }), req.body)
    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const table = await tx.cafeTable.findFirst({ where: { id: body.tableId, companyId } })
      if (!table) throw new HttpError(404, 'Mesa não encontrada.', 'NOT_FOUND')
      await lockTable(tx, table.id) // o cliente entrando na mesma mesa usa este lock (lib/storageUsage.ts)
      if (table.deactivatedAt) throw new HttpError(409, `A mesa ${table.number} está desativada. Reative em Mesas e QR para usar.`, 'TABLE_INACTIVE')
      const active = await tx.tab.findFirst({ where: { companyId, tableId: table.id, status: { in: [...ACTIVE_TAB_STATUSES] } } })
      if (active) throw new HttpError(409, `A mesa ${table.number} já tem uma comanda aberta.`, 'TAB_EXISTS', { tabId: active.id })
      const settings = await loadSettings(tx, companyId)
      const tab = await tx.tab.create({ data: { companyId, tableId: table.id, serviceFeeBps: settings.serviceFeeBps, partySize: body.partySize ?? null, openedByUserId: req.companyUser!.id } })
      return { tab, tableNumber: table.number }
    })
    events.publish(companyId, { type: 'tab.opened', tabId: out.tab.id, tableNumber: out.tableNumber, by: 'staff' })
    res.status(201).json({ tab: { id: out.tab.id, tableNumber: out.tableNumber, status: out.tab.status, partySize: out.tab.partySize } })
  })

  /** O atendente anota um pedido na comanda (cliente sem celular, ou pediu "mais um café" ao garçom). */
  r.post('/tabs/:id/orders', async (req, res) => {
    const companyId = req.tenant!.id
    const tabId = uuidParam(req.params.id)
    const body = parse(z.object({ idempotencyKey: z.string().uuid(), note: orderNoteSchema, items: itemsSchema, expectedTotalCents: z.number().int().min(0).optional() }), req.body)

    const done = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, tabId) // e a mesa (v30)
      const prev = await tx.order.findUnique({ where: { companyId_idempotencyKey: { companyId, idempotencyKey: body.idempotencyKey } } })
      if (prev) {
        if (prev.tabId !== tabId || prev.deviceId !== null) throw new HttpError(409, 'Chave de pedido já usada. Atualize a página.', 'IDEMPOTENCY_CONFLICT')
        return { order: prev, replay: true as const, reopened: false }
      }
      const tab = await tx.tab.findFirst({ where: { id: tabId, companyId }, include: { table: { select: { number: true } } } })
      if (!tab) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
      if (tab.status === 'PAYING') throw new HttpError(409, 'A comanda está em pagamento. Reabra a comanda para anotar mais pedidos.', 'PAYING')
      if (tab.status === 'PAID' || tab.status === 'CANCELED') throw new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')
      const order = await placeOrder(tx, {
        companyId, tabId, deviceId: null, idempotencyKey: body.idempotencyKey, note: body.note, expectedTotalCents: body.expectedTotalCents,
        items: body.items.map((i) => ({ productId: i.productId, quantity: i.quantity, note: i.note ?? null, choices: i.choices, dinerName: i.dinerName ?? null })), capPending: false,
        stock: req.tenant!.features.includes('stock'),
      })
      // Pedido novo muda a conta que o cliente tinha pedido: a comanda volta a ficar aberta.
      const reopened = tab.status === 'BILL_REQUESTED'
      if (reopened) await tx.tab.update({ where: { id_companyId: { id: tabId, companyId } }, data: { status: 'OPEN', billRequestedAt: null, billMethod: null, billScope: null } })
      return { order, replay: false as const, reopened, tableNumber: tab.table.number }
    })
    if (!done.replay) {
      events.publish(companyId, { type: 'order.created', orderId: done.order.id, number: done.order.number, tabId, tableNumber: done.tableNumber, by: 'staff' })
      if (done.reopened) events.publish(companyId, { type: 'tab.reopened', tabId, tableNumber: done.tableNumber })
    }
    res.status(done.replay ? 200 : 201).json({ replay: done.replay, order: { id: done.order.id, number: done.order.number, status: done.order.status, totalCents: done.order.totalCents } })
  })

  /** Ajustes da comanda: número de pessoas e tirar/devolver a taxa de serviço (o cliente pediu para não pagar). */
  r.patch('/tabs/:id', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const body = parse(z.object({
      partySize: z.number().int().min(1, 'Pessoas: de 1 a 50.').max(50, 'Pessoas: de 1 a 50.').optional(),
      waiveServiceFee: z.boolean().optional(),
    }), req.body)
    if (body.partySize === undefined && body.waiveServiceFee === undefined) throw new HttpError(400, 'Nada para alterar.', 'VALIDATION')

    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, id) // e a mesa (v30)
      const tab = await tx.tab.findFirst({ where: { id, companyId }, include: { table: { select: { number: true } } } })
      if (!tab) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
      if (tab.status === 'PAID' || tab.status === 'CANCELED') throw new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')
      const data: { partySize?: number; serviceFeeBps?: number } = {}
      if (body.partySize !== undefined) data.partySize = body.partySize
      if (body.waiveServiceFee !== undefined) {
        data.serviceFeeBps = body.waiveServiceFee ? 0 : (await loadSettings(tx, companyId)).serviceFeeBps
        const after = await loadTabTotals(tx, companyId, id, { serviceFeeBps: data.serviceFeeBps })
        if (after && after.paidCents > after.totalCents) throw new HttpError(409, 'Já foi pago mais do que a conta ficaria sem a taxa. Resolva os pagamentos antes.', 'OVERPAID')
      }
      await tx.tab.update({ where: { id_companyId: { id, companyId } }, data })
      return { tableNumber: tab.table.number, settled: await settleIfPaid(tx, companyId, id, req.tenant!.features) }
    })
    events.publish(companyId, { type: 'tab.updated', tabId: id, tableNumber: out.tableNumber })
    if (out.settled) events.publish(companyId, { type: 'tab.paid', tabId: id })
    res.json({ ok: true, tabSettled: out.settled })
  })

  /** Cancela a comanda inteira (abriu a mesa errada, o cliente foi embora sem pedir). Não cancela se já houve pagamento aprovado. */
  r.post('/tabs/:id/cancel', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const { reason, stockAction } = parse(cancelSchema, req.body)
    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, id) // e a mesa (v30)
      const tab = await tx.tab.findFirst({ where: { id, companyId }, include: { table: { select: { number: true } } } })
      if (!tab) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
      if (tab.status === 'PAID' || tab.status === 'CANCELED') throw new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')
      if (await tx.payment.count({ where: { companyId, tabId: id, status: 'APPROVED' } })) {
        throw new HttpError(409, 'Esta comanda já tem pagamento aprovado e não pode ser cancelada.', 'HAS_PAYMENTS')
      }
      if (await tx.payment.count({ where: { companyId, tabId: id, method: 'MP_POINT', status: 'PENDING' } })) {
        throw new HttpError(409, 'Há uma cobrança aguardando na maquininha. Cancele essa cobrança primeiro.', 'POINT_PENDING')
      }
      const now = new Date()
      const open = await tx.order.findMany({ where: { companyId, tabId: id, status: { not: 'CANCELED' } }, select: { id: true, number: true, status: true } })
      await tx.order.updateMany({ where: { companyId, tabId: id, status: { not: 'CANCELED' } }, data: { status: 'CANCELED', canceledAt: now, cancelReason: `Comanda cancelada: ${reason}` } })
      const stock = await settleStockOnCancel(tx, companyId, open, stockAction, { id: req.companyUser!.id, name: req.companyUser!.name })
      await tx.payment.updateMany({ where: { companyId, tabId: id, status: 'PENDING' }, data: { status: 'CANCELED' } })
      await tx.tab.update({ where: { id_companyId: { id, companyId } }, data: { status: 'CANCELED', canceledAt: now, cancelReason: reason } })
      return { tableNumber: tab.table.number, stock }
    })
    events.publish(companyId, { type: 'tab.canceled', tabId: id, tableNumber: out.tableNumber })
    if (out.stock.items > 0) events.publish(companyId, { type: 'stock.updated' })
    res.json({ ok: true, stock: out.stock })
  })

  /**
   * O atendente reabre uma comanda com conta pedida ou em pagamento ("mais um café"). Cobrança ainda não aprovada é cancelada;
   * pagamento JÁ aprovado continua valendo (D3): o saldo é recalculado e a comanda só vira paga quando tudo estiver coberto.
   */
  r.post('/tabs/:id/reopen', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, id) // e a mesa (v30)
      const tab = await tx.tab.findFirst({ where: { id, companyId }, include: { table: { select: { number: true } } } })
      if (!tab) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
      if (tab.status === 'PAID' || tab.status === 'CANCELED') throw new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')
      if (tab.status === 'OPEN') return { changed: false, tableNumber: tab.table.number }
      if (await tx.payment.count({ where: { companyId, tabId: id, method: 'MP_POINT', status: 'PENDING' } })) {
        throw new HttpError(409, 'Há uma cobrança aguardando na maquininha. Cancele essa cobrança primeiro.', 'POINT_PENDING')
      }
      await tx.payment.updateMany({ where: { companyId, tabId: id, status: 'PENDING' }, data: { status: 'CANCELED' } })
      await tx.tab.update({ where: { id_companyId: { id, companyId } }, data: { status: 'OPEN', billRequestedAt: null, billMethod: null, billScope: null } })
      return { changed: true, tableNumber: tab.table.number }
    })
    if (out.changed) events.publish(companyId, { type: 'tab.reopened', tabId: id, tableNumber: out.tableNumber })
    res.json({ ok: true, changed: out.changed })
  })

  // ───────────── Sino do garçom (recurso "waiter_bell") ─────────────
  /** Chamados em aberto, o mais antigo primeiro (quem espera há mais tempo aparece no topo). */
  r.get('/calls', requireFeature('waiter_bell'), async (req, res) => {
    const companyId = req.tenant!.id
    await sendList(req, res, companyId, 'calls', 'calls', async () => {
      const rows = await db.waiterCall.findMany({
        where: { companyId, resolvedAt: null }, orderBy: { createdAt: 'asc' }, take: 100,
        include: { table: { select: { number: true } } },
      })
      return rows.map((c) => ({ id: c.id, tableId: c.tableId, tableNumber: c.table.number, createdAt: c.createdAt }))
    })
  })

  /** "Já atendi". Repetir (dois atendentes tocando juntos) não dá erro: o segundo só vê que já estava resolvido. */
  r.post('/calls/:id/resolve', requireFeature('waiter_bell'), async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const call = await db.waiterCall.findFirst({ where: { id, companyId }, include: { table: { select: { number: true } } } })
    if (!call) throw new HttpError(404, 'Chamado não encontrado.', 'NOT_FOUND')
    const { count } = await db.waiterCall.updateMany({ where: { id, companyId, resolvedAt: null }, data: { resolvedAt: new Date(), resolvedByUserId: req.companyUser!.id } })
    if (count === 1) events.publish(companyId, { type: 'call.resolved', callId: id, tableNumber: call.table.number })
    res.json({ ok: true, changed: count === 1 })
  })

  // ───────────── Salão (recurso pago: staff_panel) ─────────────
  r.get('/salon', requireFeature('staff_panel'), async (req, res) => {
    const companyId = req.tenant!.id
    const bell = req.tenant!.features.includes('waiter_bell')
    await sendList(req, res, companyId, `salon|${bell}`, 'tables', async () => {
      const tables = await db.cafeTable.findMany({ where: { companyId, deactivatedAt: null } })
      const tabs = await db.tab.findMany({ where: { companyId, status: { in: [...ACTIVE_TAB_STATUSES] } }, include: tabRowInclude })
      const byTable = new Map(tabs.map((t) => [t.tableId, tabRow(t)]))
      // Com o sino ligado, cada mesa mostra se há chamado aberto (e desde quando).
      const calls = bell ? await db.waiterCall.findMany({ where: { companyId, resolvedAt: null }, select: { id: true, tableId: true, createdAt: true } }) : []
      const callByTable = new Map(calls.map((c) => [c.tableId, { id: c.id, since: c.createdAt }]))
      const num = (n: string) => Number.parseInt(n, 10)
      return tables
        .sort((a, b) => (Number.isNaN(num(a.number)) || Number.isNaN(num(b.number)) ? a.number.localeCompare(b.number, 'pt-BR') : num(a.number) - num(b.number)))
        .map((t) => ({ id: t.id, number: t.number, tab: byTable.get(t.id) ?? null, call: callByTable.get(t.id) ?? null }))
    })
  })

  return r
}
