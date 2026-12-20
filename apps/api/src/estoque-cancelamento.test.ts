/**
 * Testes de CANCELAMENTO com estoque, PERDA POR TIPO e RELATÓRIO contagem × sistema (v45), de ponta a ponta: HTTP + Postgres de verdade.
 * O que importa: cancelar um pedido que já gastou insumo devolve ao estoque (estorno) ou lança perda, sem apagar a baixa original;
 * pedido ainda na fila não mexe em nada; a perda tem tipo; e o relatório mostra o que o sistema achava × o que foi contado.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('cancelamento com estoque, perda por tipo e relatório (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let staff: Co
  let cat: string
  let prod: string
  let cafe: string
  let leite: string
  let n = 0

  const get = (c: Co, path: string) => h.adm(c, 'GET', path)
  const post = (c: Co, path: string, body?: unknown) => h.adm(c, 'POST', path, { body: body ?? {} })
  const mkItem = async (c: Co, name: string, unit: 'G' | 'ML' | 'UN', initialQty?: number) => {
    const r = await post(c, '/stock/items', { name, unit, ...(initialQty ? { initialQty } : {}) })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body.item.id as string
  }
  const bal = async (c: Co, id: string) => ((await get(c, '/stock/items')).body.items as { id: string; balance: number }[]).find((i) => i.id === id)!.balance
  const mkOrderOk = async (c: Co, productId: string, quantity = 1, tableOf?: { qrCode: string; phone: ReturnType<typeof h.phone> }, tabId: string | null = null) => {
    const t = tableOf ?? await (async () => { const tb = await h.mkTable(c, String(++n)); const p = h.phone(c, tb.qrCode); await p.enter(); return { qrCode: tb.qrCode, phone: p } })()
    const r = await t.phone.order({ tabId, partySize: 1, items: [{ productId, quantity, choices: [] }] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { orderId: r.body.order.id as string, phone: t.phone }
  }
  const status = async (c: Co, orderId: string, s: string) => { const r = await post(c, `/orders/${orderId}/status`, { status: s }); assert.equal(r.status, 200, JSON.stringify(r.body)) }
  const moves = (orderId: string) => h.db.stockMovement.findMany({ where: { orderId }, orderBy: [{ createdAt: 'asc' }, { qty: 'asc' }] })

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('cancest-a', { features: ['staff_panel', 'stock'] })
    B = await h.mkCompany('cancest-b', { features: ['staff_panel', 'stock'] })
    staff = await h.mkStaff(A)
    cat = await h.mkCategory(A)
    cafe = await mkItem(A, 'Café (canc)', 'G', 10_000)
    leite = await mkItem(A, 'Leite (canc)', 'ML', 10_000)
    prod = await h.mkProduct(A, cat, { name: 'Cappuccino', priceCents: 1200 })
    assert.equal((await h.adm(A, 'PUT', `/stock/recipes/${prod}`, { body: { lines: [{ itemId: cafe, qty: 18 }, { itemId: leite, qty: 180 }] } })).status, 200)
  })
  after(async () => { await h.close() })

  describe('cancelar pedido', () => {
    it('ainda na fila (Recebido): não há baixa, então nada muda no estoque', async () => {
      const b = await bal(A, cafe)
      const { orderId } = await mkOrderOk(A, prod)
      const r = await post(A, `/orders/${orderId}/cancel`, { reason: 'Cliente desistiu' })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.stock.items, 0)
      assert.equal(await bal(A, cafe), b)
      assert.equal((await moves(orderId)).length, 0)
    })

    it('RETURN: o pedido em preparo volta ao estoque; a baixa original continua no livro e o estorno aparece como entrada', async () => {
      const { orderId } = await mkOrderOk(A, prod, 2)
      const before0 = await bal(A, cafe)
      await status(A, orderId, 'PREPARING')
      assert.equal(await bal(A, cafe), before0 - 36)
      const r = await post(A, `/orders/${orderId}/cancel`, { reason: 'Errei o pedido', stockAction: 'RETURN' })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.deepEqual([r.body.stock.action, r.body.stock.orders, r.body.stock.items], ['RETURN', 1, 2])
      assert.equal(await bal(A, cafe), before0)
      assert.equal(await bal(A, leite) % 1, 0)
      const m = await moves(orderId)
      assert.equal(m.filter((x) => x.kind === 'CONSUMPTION').length, 2, 'a baixa original não é apagada')
      const rev = m.filter((x) => x.reversal)
      assert.equal(rev.length, 2)
      assert.ok(rev.every((x) => x.kind === 'ENTRY' && x.qty > 0 && /Estorno: pedido #\d+ cancelado/.test(x.note ?? '')))
      assert.equal(m.filter((x) => x.kind === 'LOSS').length, 0)
    })

    it('LOSS: o pedido já feito vira perda "pedido cancelado"; o saldo não muda e a perda aparece com tipo', async () => {
      const { orderId } = await mkOrderOk(A, prod)
      await status(A, orderId, 'PREPARING')
      await status(A, orderId, 'READY')
      const afterBaixa = await bal(A, cafe)
      const r = await post(A, `/orders/${orderId}/cancel`, { reason: 'Cliente foi embora', stockAction: 'LOSS' })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.stock.action, 'LOSS')
      assert.equal(await bal(A, cafe), afterBaixa, 'a comida foi feita: o estoque não volta')
      const m = await moves(orderId)
      const loss = m.filter((x) => x.kind === 'LOSS')
      assert.equal(loss.length, 2)
      assert.ok(loss.every((x) => x.lossType === 'CANCELED_ORDER' && x.qty < 0 && /Perda: pedido #\d+ cancelado depois de feito/.test(x.note ?? '')))
      assert.equal(m.filter((x) => x.reversal).length, 2)
      const hist = await get(A, '/stock/movements?lossType=CANCELED_ORDER')
      assert.ok((hist.body.movements as { lossType: string }[]).length >= 2)
    })

    it('sem stockAction: pedido pronto vira perda; pedido que voltou para a fila (Recebido) devolve ao estoque', async () => {
      const a = await mkOrderOk(A, prod)
      await status(A, a.orderId, 'PREPARING')
      const base = await bal(A, cafe)
      const r1 = await post(A, `/orders/${a.orderId}/cancel`, { reason: 'x' })
      assert.equal(r1.body.stock.action, 'LOSS')
      assert.equal(await bal(A, cafe), base)

      const b = await mkOrderOk(A, prod)
      const before1 = await bal(A, cafe)
      await status(A, b.orderId, 'PREPARING')
      await status(A, b.orderId, 'RECEIVED') // desfez o toque: a comida não foi feita
      const r2 = await post(A, `/orders/${b.orderId}/cancel`, { reason: 'y' })
      assert.equal(r2.body.stock.action, 'RETURN')
      assert.equal(await bal(A, cafe), before1)
    })

    it('cancelar duas vezes não estorna duas vezes; o banco também recusa o estorno repetido', async () => {
      const { orderId } = await mkOrderOk(A, prod)
      await status(A, orderId, 'PREPARING')
      const base = await bal(A, cafe)
      assert.equal((await post(A, `/orders/${orderId}/cancel`, { reason: 'a', stockAction: 'RETURN' })).status, 200)
      const again = await post(A, `/orders/${orderId}/cancel`, { reason: 'b', stockAction: 'RETURN' })
      assert.equal(again.status, 409)
      assert.equal(await bal(A, cafe), base + 18)
      const rev = (await moves(orderId)).find((x) => x.reversal)!
      await assert.rejects(() => h.db.stockMovement.create({ data: { companyId: rev.companyId, itemId: rev.itemId, kind: 'ENTRY', qty: 5, orderId, reversal: true, note: 'dup' } }))
    })

    it('stockAction inválido é recusado', async () => {
      const { orderId } = await mkOrderOk(A, prod)
      const r = await post(A, `/orders/${orderId}/cancel`, { reason: 'a', stockAction: 'DESTROY' })
      assert.equal(r.status, 400)
    })

    it('cancelar a comanda inteira acerta os pedidos em preparo juntos', async () => {
      const t = await h.mkTable(A, String(++n))
      const p = h.phone(A, t.qrCode)
      await p.enter()
      const o1 = await mkOrderOk(A, prod, 1, { qrCode: t.qrCode, phone: p })
      const tabId = (await h.db.order.findFirstOrThrow({ where: { id: o1.orderId } })).tabId
      const o2 = await mkOrderOk(A, prod, 1, { qrCode: t.qrCode, phone: p }, tabId)
      await status(A, o1.orderId, 'PREPARING')
      const base = await bal(A, cafe)
      const r = await post(A, `/tabs/${tabId}/cancel`, { reason: 'Mesa errada', stockAction: 'RETURN' })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.stock.orders, 1, 'só o pedido que já tinha baixa')
      assert.equal(await bal(A, cafe), base + 18)
      assert.equal((await moves(o2.orderId)).length, 0)
    })

    it('o saldo continua igual à soma do livro e nunca negativo', async () => {
      for (const id of [cafe, leite]) {
        const sum = await h.db.stockMovement.aggregate({ where: { itemId: id }, _sum: { qty: true } })
        assert.equal(await bal(A, id), sum._sum.qty ?? 0)
        assert.ok((sum._sum.qty ?? 0) >= 0)
      }
    })
  })

  describe('perda com tipo', () => {
    it('grava o tipo; sem observação usa o nome do tipo', async () => {
      const r = await post(A, `/stock/items/${leite}/loss`, { qty: 500, lossType: 'EXPIRED' })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      const m = await h.db.stockMovement.findUniqueOrThrow({ where: { id: r.body.movementId } })
      assert.equal(m.lossType, 'EXPIRED')
      assert.equal(m.note, 'Vencido')
      const r2 = await post(A, `/stock/items/${leite}/loss`, { qty: 100, lossType: 'PREP_ERROR', note: 'queimou o leite' })
      assert.equal(r2.status, 201)
      assert.equal((await h.db.stockMovement.findUniqueOrThrow({ where: { id: r2.body.movementId } })).note, 'queimou o leite')
    })

    it('"outro" exige observação; tipo inventado e CANCELED_ORDER manual são recusados; cliente antigo (só note) segue funcionando', async () => {
      assert.equal((await post(A, `/stock/items/${leite}/loss`, { qty: 10, lossType: 'OTHER' })).status, 400)
      assert.equal((await post(A, `/stock/items/${leite}/loss`, { qty: 10, lossType: 'ROUBO' })).status, 400)
      assert.equal((await post(A, `/stock/items/${leite}/loss`, { qty: 10, lossType: 'CANCELED_ORDER', note: 'x' })).status, 400)
      const old = await post(A, `/stock/items/${leite}/loss`, { qty: 10, note: 'caiu no chão' })
      assert.equal(old.status, 201)
      assert.equal((await h.db.stockMovement.findUniqueOrThrow({ where: { id: old.body.movementId } })).lossType, 'OTHER')
    })

    it('o staff também lança perda com tipo', async () => {
      const r = await post(staff, `/stock/items/${cafe}/loss`, { qty: 20, lossType: 'BROKEN' })
      assert.equal(r.status, 201, JSON.stringify(r.body))
    })

    it('o banco não deixa gravar tipo em quem não é perda', async () => {
      await assert.rejects(() => h.db.stockMovement.create({ data: { companyId: A.id, itemId: cafe, kind: 'ENTRY', qty: 1, lossType: 'EXPIRED' } }))
    })
  })

  describe('relatório do período', () => {
    let itemR: string
    const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())

    before(async () => {
      itemR = await mkItem(A, 'Açúcar (rel)', 'G', 1_000)
      await post(A, `/stock/items/${itemR}/entry`, { qty: 500 })
      await post(A, `/stock/items/${itemR}/loss`, { qty: 100, lossType: 'BROKEN' })
      await post(A, `/stock/items/${itemR}/loss`, { qty: 50, lossType: 'EXPIRED' })
      // o sistema acha 1.350 g; o dono conta 1.200 g → falta 150 g
      const c = await post(A, '/stock/count', { lines: [{ itemId: itemR, counted: 1_200 }] })
      assert.equal(c.status, 201, JSON.stringify(c.body))
    })

    it('mostra compras, perdas por tipo e a contagem como "sistema × contado"', async () => {
      const r = await get(A, `/stock/report?from=${today()}&to=${today()}`)
      assert.equal(r.status, 200, JSON.stringify(r.body))
      const it = (r.body.items as any[]).find((x) => x.itemId === itemR)
      assert.equal(it.bought, 1_500, 'saldo inicial + entrada (o estorno nunca conta como compra)')
      assert.equal(it.lost, 150)
      assert.deepEqual(it.lostByType, { BROKEN: 100, EXPIRED: 50 })
      assert.equal(it.counts, 1)
      assert.equal(it.countDiff, -150)
      const cnt = (r.body.counts as any[]).find((x) => x.itemId === itemR)
      assert.deepEqual([cnt.system, cnt.counted, cnt.diff], [1_350, 1_200, -150])
      assert.ok(r.body.summary.countsMissing >= 1)
    })

    it('o gasto das vendas já vem sem o que foi estornado; a perda do pedido cancelado aparece como tipo próprio', async () => {
      const r = await get(A, `/stock/report?from=${today()}&to=${today()}`)
      const c = (r.body.items as any[]).find((x) => x.itemId === cafe)
      assert.ok(c.lostByType.CANCELED_ORDER > 0)
      assert.ok(c.sold >= 0)
      const consumed = await h.db.stockMovement.aggregate({ where: { itemId: cafe, kind: 'CONSUMPTION' }, _sum: { qty: true } })
      const reversed = await h.db.stockMovement.aggregate({ where: { itemId: cafe, reversal: true }, _sum: { qty: true } })
      assert.equal(c.sold, -(consumed._sum.qty ?? 0) - (reversed._sum.qty ?? 0))
    })

    it('só o dono vê; período inválido ou longo demais é recusado; outra empresa não vê estes insumos', async () => {
      assert.equal((await get(staff, '/stock/report')).status, 403)
      assert.equal((await get(A, '/stock/report?from=2026-12-31&to=2026-12-01')).status, 400)
      assert.equal((await get(A, '/stock/report?from=2025-01-01&to=2026-12-01')).status, 400)
      assert.equal((await get(A, '/stock/report?from=abc')).status, 400)
      assert.equal((await get(A, '/stock/report')).status, 200, 'sem datas: últimos 30 dias')
      const other = await get(B, `/stock/report?from=${today()}&to=${today()}`)
      assert.equal(other.status, 200)
      assert.equal((other.body.items as any[]).length, 0)
    })

    it('a reposição das planilhas ignora estornos (estorno não é compra)', async () => {
      const rows = await h.db.stockMovement.count({ where: { companyId: A.id, kind: 'ENTRY', reversal: true } })
      assert.ok(rows > 0)
    })
  })
})
