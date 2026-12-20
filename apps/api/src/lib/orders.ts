/**
 * Regras de PREÇO do pedido. Funções puras (sem banco, sem HTTP): por isso são fáceis de testar e é aqui que o dinheiro é decidido.
 *
 * Princípio: o celular do cliente NUNCA diz quanto custa. Ele manda só "quero o produto X, quantidade 2, com as opções Y e Z".
 * O servidor busca o preço atual no banco, confere as regras de cada grupo de opções e calcula tudo. O total que o cliente
 * vê na tela é conveniência; o que vale é o que o servidor grava. (Se os dois divergirem, o servidor avisa — ver `expectedTotalCents`.)
 *
 * Todo dinheiro é INTEIRO, em centavos. Nunca usamos número com vírgula para dinheiro (0,1 + 0,2 ≠ 0,3 em computador).
 */
import { HttpError } from './errors.js'

export const MAX_LINES_PER_ORDER = 30
export const MAX_QTY_PER_LINE = 99
export const MAX_ORDER_CENTS = 100_000_000 // o mesmo limite do CHECK do banco: R$ 1.000.000,00

export type ProductForOrder = {
  id: string
  name: string
  priceCents: number
  active: boolean
  optionGroups: { id: string; name: string; minSelect: number; maxSelect: number; choices: { id: string; name: string; priceDeltaCents: number; active: boolean }[] }[]
}
/** `id` é a opção escolhida: é por ele que o estoque sabe o que a opção gasta. Pedido antigo não tem id (baixa só o produto). */
export type ChosenOption = { id?: string; group: string; name: string; priceDeltaCents: number }
export type LineInput = { productId: string; quantity: number; note?: string | null; choices: string[]; dinerName?: string | null }
export type PricedLine = { productId: string; name: string; unitPriceCents: number; quantity: number; note: string | null; dinerName: string | null; choices: ChosenOption[] }

/** Preço de UMA unidade: produto + opções. Confere cada regra dos grupos (obrigatório, máximo, opção ligada). */
export function priceUnit(product: ProductForOrder, chosenIds: string[]): { unitPriceCents: number; choices: ChosenOption[] } {
  if (new Set(chosenIds).size !== chosenIds.length) throw new HttpError(400, `${product.name}: a mesma opção foi escolhida duas vezes.`, 'VALIDATION')

  const byId = new Map<string, { group: ProductForOrder['optionGroups'][number]; choice: ProductForOrder['optionGroups'][number]['choices'][number] }>()
  for (const g of product.optionGroups) for (const c of g.choices) byId.set(c.id, { group: g, choice: c })

  const countByGroup = new Map<string, number>()
  const picked: ChosenOption[] = []
  let delta = 0
  for (const id of chosenIds) {
    const hit = byId.get(id)
    // Opção desconhecida OU desligada nesse meio tempo: o cardápio do celular está velho. Quem recebe isso recarrega o cardápio.
    if (!hit || !hit.choice.active) throw new HttpError(409, `O cardápio mudou (${product.name}). Atualize a página e escolha de novo.`, 'MENU_CHANGED')
    countByGroup.set(hit.group.id, (countByGroup.get(hit.group.id) ?? 0) + 1)
    picked.push({ id: hit.choice.id, group: hit.group.name, name: hit.choice.name, priceDeltaCents: hit.choice.priceDeltaCents })
    delta += hit.choice.priceDeltaCents
  }

  for (const g of product.optionGroups) {
    const n = countByGroup.get(g.id) ?? 0
    const available = g.choices.filter((c) => c.active).length
    if (available === 0) continue // grupo sem nenhuma opção ligada não aparece no cardápio, então não dá para exigir nada dele
    if (n < g.minSelect) throw new HttpError(400, `${product.name}: escolha ${g.minSelect === 1 ? 'uma opção' : `pelo menos ${g.minSelect} opções`} em "${g.name}".`, 'OPTION_REQUIRED')
    if (n > g.maxSelect) throw new HttpError(400, `${product.name}: "${g.name}" aceita no máximo ${g.maxSelect}.`, 'OPTION_TOO_MANY')
  }
  return { unitPriceCents: product.priceCents + delta, choices: picked }
}

/** Preço do pedido inteiro. `products` é o que o servidor leu do banco (só vale produto ATIVO da própria empresa). */
export function priceOrder(products: Map<string, ProductForOrder>, lines: LineInput[]): { lines: PricedLine[]; totalCents: number } {
  if (lines.length === 0) throw new HttpError(400, 'O pedido está vazio.', 'VALIDATION')
  if (lines.length > MAX_LINES_PER_ORDER) throw new HttpError(400, `Um pedido aceita até ${MAX_LINES_PER_ORDER} itens diferentes.`, 'VALIDATION')
  const priced: PricedLine[] = []
  let total = 0
  for (const l of lines) {
    const p = products.get(l.productId)
    if (!p || !p.active) throw new HttpError(409, 'Um item do seu pedido saiu do cardápio. Atualize a página.', 'MENU_CHANGED')
    const { unitPriceCents, choices } = priceUnit(p, l.choices)
    total += unitPriceCents * l.quantity
    if (total > MAX_ORDER_CENTS) throw new HttpError(400, 'Valor do pedido alto demais. Fale com um atendente.', 'VALIDATION')
    priced.push({ productId: p.id, name: p.name, unitPriceCents, quantity: l.quantity, note: l.note?.trim() || null, dinerName: l.dinerName?.trim() || null, choices })
  }
  return { lines: priced, totalCents: total }
}

/** Taxa de serviço em pontos-base (1000 = 10%), arredondada para o centavo mais próximo (metade sobe). */
export function feeCents(subtotalCents: number, bps: number): number {
  return Math.floor((subtotalCents * bps + 5000) / 10_000)
}

/**
 * Fechamento da comanda. Pedido CANCELADO não conta; pagamento só conta se APROVADO (D3).
 * A taxa é calculada UMA vez sobre o subtotal (não por pedido), para não acumular erro de arredondamento.
 */
export function tabTotals(args: { orders: { status: string; totalCents: number }[]; payments: { status: string; amountCents: number }[]; serviceFeeBps: number }) {
  const subtotalCents = args.orders.filter((o) => o.status !== 'CANCELED').reduce((s, o) => s + o.totalCents, 0)
  const serviceFeeCents = feeCents(subtotalCents, args.serviceFeeBps)
  const totalCents = subtotalCents + serviceFeeCents
  const paidCents = args.payments.filter((p) => p.status === 'APPROVED').reduce((s, p) => s + p.amountCents, 0)
  return { subtotalCents, serviceFeeCents, totalCents, paidCents, remainingCents: Math.max(0, totalCents - paidCents) }
}
