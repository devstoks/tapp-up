/**
 * Cache ao vivo (lib/liveCache.ts): as leituras repetidas da comanda e das listas da equipe saem do cache, mas NUNCA
 * entregam coisa velha — qualquer mudança (de outro celular, da cozinha, do caixa, do painel) vale na consulta seguinte.
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { LiveCache } from './lib/liveCache.js'
import { createHarness, type Co } from './testing/harness.js'

describe('cache ao vivo (unidade)', () => {
  it('pedidos juntos viram uma busca só; aviso da mesa vence só a mesa; aviso sem mesa vence a empresa', async () => {
    const c = new LiveCache()
    let buscas = 0
    const load = async () => { buscas++; await new Promise((r) => setTimeout(r, 20)); return buscas }
    const v = c.version('E', { tableNumber: '1' })
    const [a, b] = await Promise.all([c.get('k', v, 5000, load), c.get('k', v, 5000, load)])
    assert.equal(buscas, 1)
    assert.equal(a, b)
    c.onEvent('E', { type: 'order.updated', tableNumber: '2' }) // outra mesa: a 1 continua valendo
    assert.equal(c.version('E', { tableNumber: '1' }), v)
    c.onEvent('E', { type: 'call.created', tableNumber: '1' })
    assert.notEqual(c.version('E', { tableNumber: '1' }), v)
    const v2 = c.version('E', { tableNumber: '1' })
    c.onEvent('E', { type: 'settings.updated' })
    assert.notEqual(c.version('E', { tableNumber: '1' }), v2)
    // comanda ligada à mesa: aviso só com a comanda vence a mesa também
    c.linkTab('T1', 'E', '3')
    const v3 = c.version('E', { tableNumber: '3' })
    c.onEvent('E', { type: 'tab.paid', tabId: 'T1' })
    assert.notEqual(c.version('E', { tableNumber: '3' }), v3)
    // vence sozinho pelo tempo
    const v4 = c.version('X')
    await c.get('t', v4, 10, async () => 1)
    await new Promise((r) => setTimeout(r, 20))
    let novo = false
    await c.get('t', v4, 10, async () => { novo = true; return 2 })
    assert.equal(novo, true)
  })
})

const adminUrl = process.env.TEST_DATABASE_URL

describe('cache ao vivo (API)', { skip: !adminUrl && 'defina TEST_DATABASE_URL' }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let product = ''
  let qr = ''
  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('cache-vivo', { features: ['waiter_bell', 'staff_panel'] })
    const cat = await h.mkCategory(A, 'Cafés')
    product = await h.mkProduct(A, cat, { name: 'Espresso', priceCents: 800 })
    qr = (await h.mkTable(A, '1')).qrCode
  })
  after(async () => { await h?.close() })

  it('o que um celular faz aparece na hora para o outro; a cozinha também; e a consulta repetida sai do cache', async () => {
    const maria = h.phone(A, qr), joao = h.phone(A, qr)
    await maria.enter()
    const r1 = await maria.order({ tabId: null, partySize: 2, name: 'Maria', items: [{ productId: product, quantity: 1, choices: [] }] })
    assert.equal(r1.status, 201, JSON.stringify(r1.body))
    const tabId = r1.body.tabId as string
    await joao.enter({ name: 'João' })
    assert.equal((await maria.tab()).body.tab.orders.length, 1)
    const antes = h.ctx.cache.stats().acertos
    await maria.tab(); await maria.tab()
    assert.ok(h.ctx.cache.stats().acertos > antes, 'consulta repetida sem mudança sai do cache')
    // João pede: a próxima consulta da Maria já mostra (o pedido dele não é "meu" para ela)
    const r2 = await joao.order({ tabId, items: [{ productId: product, quantity: 2, choices: [] }] })
    assert.equal(r2.status, 201, JSON.stringify(r2.body) + ' tab=' + tabId)
    const m = (await maria.tab()).body
    assert.equal(m.tab.orders.length, 2)
    assert.deepEqual(m.tab.orders.map((o: any) => o.mine), [true, false])
    assert.deepEqual((await joao.tab()).body.tab.orders.map((o: any) => o.mine), [false, true])
    assert.deepEqual(m.people.sort(), ['João', 'Maria'])
    // a cozinha marca pronto: aparece para a Maria
    const orders = (await h.adm(A, 'GET', '/orders')).body.orders
    assert.equal((await h.adm(A, 'POST', `/orders/${orders[0].id}/status`, { body: { status: 'READY' } })).status, 200)
    assert.equal((await maria.tab()).body.tab.orders[0].status, 'READY')
    // a lista da equipe também muda na hora
    assert.equal((await h.adm(A, 'GET', '/orders')).body.orders.find((o: any) => o.id === orders[0].id).status, 'READY')
    // o sino: chamou e o garçom atendeu
    const t = h.phone(A, qr); t.cookie = maria.cookie
    const sino = await h.t(A.slug, 'POST', `/api/tenant/table/${qr}/bell`, { cookie: maria.cookie, body: {} })
    assert.equal(sino.status, 201, JSON.stringify(sino.body))
    assert.equal((await maria.tab()).body.bell.open, true)
    const call = (await h.adm(A, 'GET', '/calls')).body.calls[0]
    await h.adm(A, 'POST', `/calls/${call.id}/resolve`, { body: {} })
    assert.equal((await maria.tab()).body.bell.open, false)
  })

  it('o aviso ao vivo já leva o estado da mesa de cada celular (sem precisar perguntar)', async () => {
    const t2 = await h.mkTable(A, '7')
    const ana = h.phone(A, t2.qrCode), bia = h.phone(A, t2.qrCode)
    await ana.enter()
    const r1 = await ana.order({ tabId: null, partySize: 2, name: 'Ana', items: [{ productId: product, quantity: 1, choices: [] }] })
    assert.equal(r1.status, 201, JSON.stringify(r1.body))
    await bia.enter({ name: 'Bia' })
    const tela = await h.openStream(A, { path: `/api/tenant/table/${t2.qrCode}/stream`, cookie: ana.cookie })
    assert.equal(tela.status, 200)
    // celular sem crachá: recebe só o aviso antigo (busca do jeito de sempre)
    const anonimo = await h.openStream(A, { path: `/api/tenant/table/${t2.qrCode}/stream`, cookie: '' })
    assert.equal((await bia.order({ tabId: r1.body.tabId, items: [{ productId: product, quantity: 3, choices: [] }] })).status, 201)
    const st = await tela.waitFor((e) => e.event === 'state' && e.data?.tab?.orders?.length === 2)
    // o estado é o desta pessoa: o pedido da Bia não é "meu" para a Ana
    assert.deepEqual(st.data.tab.orders.map((o: any) => o.mine), [true, false])
    assert.ok(st.data.me, 'o aviso traz o "eu" deste celular')
    assert.ok(!JSON.stringify(st.data).includes('tokenHash'), 'nada interno vai no aviso')
    await anonimo.waitFor((e) => e.event === 'sync')
    assert.ok(!anonimo.events().some((e) => e.event === 'state'))
    tela.close(); anonimo.close()
  })

  it('mudança no painel (ajustes, código da mesa) vale na hora', async () => {
    const maria = h.phone(A, qr)
    await maria.enter()
    assert.equal((await maria.tab()).body.payWholeTable, false)
    assert.equal((await h.adm(A, 'PUT', '/settings', { body: { payWholeTable: true } })).status, 200)
    assert.equal((await maria.tab()).body.payWholeTable, true)
    const mesa = (await h.adm(A, 'GET', '/tables')).body.tables[0]
    assert.equal((await h.adm(A, 'POST', `/tables/${mesa.id}/rotate`, { body: { which: 'qr' } })).status, 200)
    assert.equal((await maria.tab()).status, 404) // o QR antigo deixou de abrir a mesa
  })
})
