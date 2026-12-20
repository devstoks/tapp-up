/**
 * Testes das regras de PREÇO do pedido (puras, sem banco). É aqui que o dinheiro é decidido, então cada regra tem o seu caso.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { HttpError } from './lib/errors.js'
import { feeCents, priceOrder, priceUnit, tabTotals, type ProductForOrder } from './lib/orders.js'

const cappuccino: ProductForOrder = {
  id: 'p1', name: 'Cappuccino', priceCents: 1250, active: true,
  optionGroups: [
    { id: 'g-tam', name: 'Tamanho', minSelect: 1, maxSelect: 1, choices: [
      { id: 'c-p', name: 'Pequeno', priceDeltaCents: 0, active: true },
      { id: 'c-g', name: 'Grande', priceDeltaCents: 300, active: true },
    ] },
    { id: 'g-add', name: 'Adicionais', minSelect: 0, maxSelect: 2, choices: [
      { id: 'c-ch', name: 'Chantilly', priceDeltaCents: 200, active: true },
      { id: 'c-ca', name: 'Calda', priceDeltaCents: 150, active: true },
      { id: 'c-ce', name: 'Canela', priceDeltaCents: 0, active: true },
      { id: 'c-off', name: 'Desligado', priceDeltaCents: 999, active: false },
    ] },
  ],
}
const pao: ProductForOrder = { id: 'p2', name: 'Pão de queijo', priceCents: 800, active: true, optionGroups: [] }
const products = new Map([[cappuccino.id, cappuccino], [pao.id, pao]])

const fails = (fn: () => unknown, status: number, code: string) => {
  assert.throws(fn, (e: unknown) => e instanceof HttpError && e.status === status && e.code === code, `esperava ${status} ${code}`)
}

describe('preço do item', () => {
  it('soma o produto e as opções escolhidas', () => {
    const r = priceUnit(cappuccino, ['c-g', 'c-ch', 'c-ca'])
    assert.equal(r.unitPriceCents, 1250 + 300 + 200 + 150)
    // cada opção escolhida leva o id: é por ele que o estoque sabe o que ela gasta
    assert.deepEqual(r.choices, [
      { id: 'c-g', group: 'Tamanho', name: 'Grande', priceDeltaCents: 300 },
      { id: 'c-ch', group: 'Adicionais', name: 'Chantilly', priceDeltaCents: 200 },
      { id: 'c-ca', group: 'Adicionais', name: 'Calda', priceDeltaCents: 150 },
    ])
  })
  it('grupo obrigatório sem escolha é recusado', () => fails(() => priceUnit(cappuccino, []), 400, 'OPTION_REQUIRED'))
  it('mais opções que o máximo do grupo é recusado', () => {
    fails(() => priceUnit(cappuccino, ['c-p', 'c-g']), 400, 'OPTION_TOO_MANY')
    fails(() => priceUnit(cappuccino, ['c-p', 'c-ch', 'c-ca', 'c-ce']), 400, 'OPTION_TOO_MANY')
  })
  it('opção desligada ou que não é deste produto: o cardápio do celular está velho (409)', () => {
    fails(() => priceUnit(cappuccino, ['c-p', 'c-off']), 409, 'MENU_CHANGED')
    fails(() => priceUnit(cappuccino, ['c-p', 'c-de-outro-produto']), 409, 'MENU_CHANGED')
  })
  it('a mesma opção duas vezes é recusada (não dá para pagar menos "repetindo" nem inflar o máximo)', () => fails(() => priceUnit(cappuccino, ['c-p', 'c-ch', 'c-ch']), 400, 'VALIDATION'))
  it('produto sem grupos aceita lista vazia e recusa opção qualquer', () => {
    assert.equal(priceUnit(pao, []).unitPriceCents, 800)
    fails(() => priceUnit(pao, ['c-p']), 409, 'MENU_CHANGED')
  })
  it('grupo cujas opções estão todas desligadas não exige nada (some do cardápio)', () => {
    const p: ProductForOrder = { ...pao, optionGroups: [{ id: 'g', name: 'Molho', minSelect: 1, maxSelect: 1, choices: [{ id: 'x', name: 'x', priceDeltaCents: 100, active: false }] }] }
    assert.equal(priceUnit(p, []).unitPriceCents, 800)
  })
})

describe('preço do pedido', () => {
  it('multiplica pela quantidade e soma as linhas', () => {
    const r = priceOrder(products, [
      { productId: 'p1', quantity: 2, choices: ['c-g', 'c-ch'] },
      { productId: 'p2', quantity: 3, choices: [], note: '  bem quentinho  ' },
    ])
    assert.equal(r.lines[0]!.unitPriceCents, 1750)
    assert.equal(r.totalCents, 2 * 1750 + 3 * 800)
    assert.equal(r.lines[1]!.note, 'bem quentinho')
    assert.equal(r.lines[0]!.name, 'Cappuccino', 'o nome vem do banco, não do celular')
  })
  it('pedido vazio, produto fora do cardápio ou desligado', () => {
    fails(() => priceOrder(products, []), 400, 'VALIDATION')
    fails(() => priceOrder(products, [{ productId: 'nao-existe', quantity: 1, choices: [] }]), 409, 'MENU_CHANGED')
    fails(() => priceOrder(new Map([['p2', { ...pao, active: false }]]), [{ productId: 'p2', quantity: 1, choices: [] }]), 409, 'MENU_CHANGED')
  })
  it('mais de 30 linhas e valor acima do limite do banco são recusados', () => {
    fails(() => priceOrder(products, Array.from({ length: 31 }, () => ({ productId: 'p2', quantity: 1, choices: [] }))), 400, 'VALIDATION')
    const caro: ProductForOrder = { ...pao, priceCents: 100_000_000 }
    fails(() => priceOrder(new Map([['p2', caro]]), [{ productId: 'p2', quantity: 2, choices: [] }]), 400, 'VALIDATION')
  })
})

describe('taxa de serviço e fechamento da comanda', () => {
  it('10% arredondado para o centavo mais próximo (metade sobe)', () => {
    assert.equal(feeCents(10_000, 1000), 1000)
    assert.equal(feeCents(1_234, 1000), 123) // 123,4 → 123
    assert.equal(feeCents(1_235, 1000), 124) // 123,5 → 124
    assert.equal(feeCents(1_236, 1000), 124)
    assert.equal(feeCents(0, 1000), 0)
    assert.equal(feeCents(5_000, 0), 0)
    assert.equal(feeCents(1_000, 3000), 300)
  })
  it('a taxa é calculada uma vez sobre o subtotal (não soma arredondamentos por pedido)', () => {
    const orders = Array.from({ length: 3 }, () => ({ status: 'DELIVERED', totalCents: 1_235 }))
    const t = tabTotals({ orders, payments: [], serviceFeeBps: 1000 })
    assert.equal(t.subtotalCents, 3_705)
    assert.equal(t.serviceFeeCents, 371) // 370,5 → 371; por pedido seriam 3 × 124 = 372
    assert.equal(t.totalCents, 4_076)
  })
  it('pedido cancelado não entra; só pagamento aprovado abate (D3)', () => {
    const t = tabTotals({
      orders: [{ status: 'DELIVERED', totalCents: 2_000 }, { status: 'CANCELED', totalCents: 9_000 }, { status: 'RECEIVED', totalCents: 1_000 }],
      payments: [{ status: 'APPROVED', amountCents: 1_000 }, { status: 'PENDING', amountCents: 500 }, { status: 'REJECTED', amountCents: 700 }, { status: 'CANCELED', amountCents: 800 }],
      serviceFeeBps: 1000,
    })
    assert.equal(t.subtotalCents, 3_000)
    assert.equal(t.totalCents, 3_300)
    assert.equal(t.paidCents, 1_000)
    assert.equal(t.remainingCents, 2_300)
  })
  it('o que falta nunca fica negativo', () => {
    const t = tabTotals({ orders: [{ status: 'DELIVERED', totalCents: 1_000 }], payments: [{ status: 'APPROVED', amountCents: 5_000 }], serviceFeeBps: 0 })
    assert.equal(t.remainingCents, 0)
  })
})
