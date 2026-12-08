/**
 * Grava um pedido numa comanda que JÁ existe. É o miolo compartilhado entre o cliente (celular) e o atendente (que anota o pedido
 * de quem não usa celular): preço calculado no servidor, conferência do total esperado, limite de pedidos parados e número da senha.
 *
 * Chamar SEMPRE dentro de `db.$transaction` com `lockCompany` ativo (o número da senha depende disso).
 */
import { z } from 'zod'
import type { Tx } from '../db.js'
import { HttpError } from './errors.js'
import { priceOrder, type LineInput, type ProductForOrder } from './orders.js'
import { shortageMessage, shortagesFor } from './stock.js'
import { nextOrderNumber } from './tabs.js'

/** Os itens do pedido como chegam pela API (do celular ou do atendente). Só ids e quantidades: nunca preço. */
export const itemsSchema = z.array(z.object({
  productId: z.string().uuid(),
  quantity: z.number().int().min(1, 'Quantidade inválida.').max(99, 'Quantidade máxima: 99.'),
  note: z.string().trim().max(140, 'Observação do item: no máximo 140 letras.').optional(),
  choices: z.array(z.string().uuid()).max(30).default([]),
  dinerName: z.string().trim().min(1, 'Informe para quem é o item.').max(40, 'Nome: no máximo 40 letras.').optional(),
})).min(1, 'O pedido está vazio.').max(30, 'Um pedido aceita até 30 itens diferentes.')
export const orderNoteSchema = z.string().trim().max(200, 'Observação: no máximo 200 letras.').optional()

export const MAX_PENDING_ORDERS_PER_TAB = 20 // pedidos ainda na cozinha; barra quem fica enviando sem parar

export const brl = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`

export type PlaceOrderInput = {
  companyId: string
  tabId: string
  deviceId: string | null // null = anotado pelo atendente
  idempotencyKey: string
  note?: string | null
  expectedTotalCents?: number
  items: LineInput[]
  /** Cliente: barra quem enche a cozinha de pedidos parados. O atendente não é barrado. */
  capPending: boolean
  /** Empresa com o recurso Estoque: o pedido só entra se couber no que sobra (saldo menos a fila). */
  stock?: boolean
  /**
   * O pedido já nasce liberado para a cozinha? Padrão: sim. Falso = fica no balcão até alguém enviar (empresa com "pedido passa pelo balcão").
   * Pedido anotado por atendente é sempre enviado: quem anotou já está com o pedido na mão.
   */
  sendToKitchen?: boolean
}

export async function placeOrder(tx: Tx, o: PlaceOrderInput) {
  const { companyId, tabId } = o
  if (o.capPending) {
    const pending = await tx.order.count({ where: { companyId, tabId, status: { in: ['RECEIVED', 'PREPARING'] } } })
    if (pending >= MAX_PENDING_ORDERS_PER_TAB) throw new HttpError(429, 'Há muitos pedidos aguardando na cozinha. Chame um atendente.', 'TOO_MANY_PENDING')
  }

  // O PREÇO é calculado aqui, com o que está no banco agora. O celular não manda preço.
  const wanted = [...new Set(o.items.map((i) => i.productId))]
  const rows = await tx.product.findMany({
    where: { id: { in: wanted }, companyId, active: true },
    include: { optionGroups: { include: { choices: true } } },
  })
  const products = new Map<string, ProductForOrder>(rows.map((p) => [p.id, p]))
  const priced = priceOrder(products, o.items)
  if (o.expectedTotalCents != null && o.expectedTotalCents !== priced.totalCents) {
    throw new HttpError(409, `O preço mudou: este pedido agora custa ${brl(priced.totalCents)}. Confira e envie de novo.`, 'PRICE_CHANGED')
  }

  if (o.stock) {
    // Soma por produto (o mesmo produto pode vir em linhas diferentes: tamanhos, observações).
    const wantedQty = new Map<string, { name: string; qty: number }>()
    for (const l of priced.lines) {
      if (!l.productId) continue
      const prev = wantedQty.get(l.productId)
      wantedQty.set(l.productId, { name: l.name, qty: (prev?.qty ?? 0) + l.quantity })
    }
    const short = await shortagesFor(tx, companyId, wantedQty)
    if (short.length > 0) throw new HttpError(409, shortageMessage(short), 'OUT_OF_STOCK', { items: short.map((s) => ({ productId: s.productId, name: s.name, wanted: s.wanted, left: s.left })) })
  }

  const order = await tx.order.create({
    data: {
      companyId, tabId, deviceId: o.deviceId, number: await nextOrderNumber(tx, companyId), totalCents: priced.totalCents,
      idempotencyKey: o.idempotencyKey, note: o.note || null,
      sentToKitchenAt: o.sendToKitchen === false ? null : new Date(),
    },
  })
  await tx.orderItem.createMany({
    data: priced.lines.map((l) => ({ companyId, orderId: order.id, productId: l.productId, name: l.name, unitPriceCents: l.unitPriceCents, quantity: l.quantity, note: l.note, dinerName: l.dinerName, choices: l.choices })),
  })
  return order
}
