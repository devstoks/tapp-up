/**
 * v31: as listas dos tablets (pedidos, comandas, chamados, salão) saem do cache já serializadas e respondem 304
 * quando o tablet já tem a versão atual. O relógio do servidor (`now`) não entra no ETag.
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL

describe('listas dos tablets: ETag e 304 (v31)', { skip: !adminUrl && 'defina TEST_DATABASE_URL' }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let product = ''
  let qr = ''
  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('listas-tablet', { features: ['waiter_bell', 'staff_panel'] })
    const cat = await h.mkCategory(A, 'Cafés')
    product = await h.mkProduct(A, cat, { name: 'Espresso', priceCents: 800 })
    qr = (await h.mkTable(A, '1')).qrCode
  })
  after(async () => { await h?.close() })

  const etagOf = (r: { headers: Record<string, unknown> }) => String(r.headers['etag'])

  it('mesma lista = mesmo ETag e 304 sem corpo; relógio vem no corpo e no cabeçalho', async () => {
    for (const path of ['/orders', '/orders?scope=recent', '/tabs', '/tabs?scope=closed', '/calls', '/salon']) {
      const a = await h.adm(A, 'GET', path)
      assert.equal(a.status, 200, path)
      assert.ok(etagOf(a).startsWith('"'), `${path}: sem ETag`)
      assert.equal(typeof a.body.now, 'number', `${path}: sem now no corpo`)
      assert.ok(Number(a.headers['x-server-now']) > 0)
      assert.equal(a.headers['cache-control'], 'no-store')
      const b = await h.adm(A, 'GET', path)
      assert.equal(etagOf(b), etagOf(a), `${path}: o ETag não pode depender do relógio`)
      const c = await h.adm(A, 'GET', path, { headers: { 'if-none-match': etagOf(a) } })
      assert.equal(c.status, 304, path)
      assert.ok(Number(c.headers['x-server-now']) > 0, `${path}: 304 sem relógio`)
    }
  })

  it('uma mudança troca o ETag (nunca devolve 304 de lista velha) e a nova lista traz o pedido', async () => {
    const before = await h.adm(A, 'GET', '/orders')
    assert.equal(before.body.orders.length, 0)
    const maria = h.phone(A, qr)
    await maria.enter()
    const r = await maria.order({ tabId: null, partySize: 1, name: 'Maria', items: [{ productId: product, quantity: 1, choices: [] }] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    const withOld = await h.adm(A, 'GET', '/orders', { headers: { 'if-none-match': etagOf(before) } })
    assert.equal(withOld.status, 200)
    assert.equal(withOld.body.orders.length, 1)
    assert.notEqual(etagOf(withOld), etagOf(before))
    // o salão e as comandas também mudaram
    const tabs = await h.adm(A, 'GET', '/tabs')
    assert.equal(tabs.body.tabs.length, 1)
    // ação da equipe (mudar o pedido) também vence a lista
    const id = withOld.body.orders[0].id as string
    const mv = await h.adm(A, 'POST', `/orders/${id}/status`, { body: { status: 'PREPARING' } })
    assert.equal(mv.status, 200, JSON.stringify(mv.body))
    const after = await h.adm(A, 'GET', '/orders', { headers: { 'if-none-match': etagOf(withOld) } })
    assert.equal(after.status, 200)
    assert.equal(after.body.orders[0].status, 'PREPARING')
  })
})
