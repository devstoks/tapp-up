/**
 * Testes dos CARGOS da equipe (Cozinha / Balcão / Garçom) e do fluxo "pedido passa pelo balcão". HTTP e Postgres de verdade.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { allowedFor, effectivePosition } from './lib/position.js'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('cargos: regras puras', () => {
  it('dono não tem cargo; funcionário sem cargo gravado vale Balcão', () => {
    assert.equal(effectivePosition({ role: 'OWNER', position: null }), null)
    assert.equal(effectivePosition({ role: 'STAFF', position: null }), 'COUNTER')
    assert.equal(effectivePosition({ role: 'STAFF', position: 'KITCHEN' }), 'KITCHEN')
    assert.equal(effectivePosition({ role: 'STAFF', position: 'WAITER' }), 'WAITER')
    assert.equal(effectivePosition({ role: 'STAFF', position: 'QUALQUER' }), 'COUNTER')
  })
  it('lista de rotas: cozinha só pedidos; garçom salão e comandas; balcão tudo', () => {
    assert.equal(allowedFor('KITCHEN', 'GET', '/orders'), true)
    assert.equal(allowedFor('KITCHEN', 'POST', '/orders/abc/status'), true)
    assert.equal(allowedFor('KITCHEN', 'GET', '/tabs'), false)
    assert.equal(allowedFor('KITCHEN', 'POST', '/orders/abc/send-to-kitchen'), false)
    assert.equal(allowedFor('KITCHEN', 'POST', '/orders/abc/cancel'), false)
    assert.equal(allowedFor('WAITER', 'GET', '/tabs'), true)
    assert.equal(allowedFor('WAITER', 'POST', '/tabs/abc/charge'), true)
    assert.equal(allowedFor('WAITER', 'POST', '/calls/abc/resolve'), true)
    assert.equal(allowedFor('WAITER', 'POST', '/products'), false)
    assert.equal(allowedFor('WAITER', 'GET', '/cash/current'), false)
    assert.equal(allowedFor('WAITER', 'GET', '/stock/items'), false)
    assert.equal(allowedFor('WAITER', 'POST', '/orders/abc/cancel'), false)
    assert.equal(allowedFor('COUNTER', 'POST', '/products'), true)
  })
})

describe('cargos da equipe (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let counter: Co
  let kitchen: Co
  let waiter: Co
  let cappuccino: string
  let n = 0
  const items = (...l: Array<[string, number]>) => l.map(([productId, quantity]) => ({ productId, quantity, choices: [] as string[] }))
  const mkTab = async (c: Co = A) => {
    const t = await h.mkTable(c, `c${++n}`)
    const p = h.phone(c, t.qrCode)
    await p.enter()
    const r = await p.order({ tabId: null, partySize: 2, items: items([cappuccino, 1]) })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { t, p, tabId: r.body.tabId as string, orderId: r.body.order.id as string }
  }
  const status = (c: Co, id: string, to: string) => h.adm(c, 'POST', `/orders/${id}/status`, { body: { status: to } })
  const setViaCounter = async (on: boolean) => {
    const r = await h.adm(A, 'PUT', '/settings', { body: { ordersViaCounter: on } })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.settings.ordersViaCounter, on)
  }

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('cargos-a', { features: ['staff_panel', 'waiter_bell'] })
    B = await h.mkCompany('cargos-b')
    counter = await h.mkStaff(A, 'Bia Balcao')
    kitchen = await h.mkStaff(A, 'Kiko Cozinha', 'KITCHEN')
    waiter = await h.mkStaff(A, 'Gabi Garcom', 'WAITER')
    const cat = await h.mkCategory(A)
    cappuccino = await h.mkProduct(A, cat, { name: 'Cappuccino', priceCents: 1250 })
  })
  after(async () => { await h?.close() })

  describe('cadastro do cargo', () => {
    it('funcionário sem cargo escolhido vira Balcão; dono não tem cargo; /me devolve o cargo', async () => {
      const r = await h.t(A.slug, 'GET', '/api/tenant/auth/me', { cookie: counter.cookie })
      assert.equal(r.body.user.role, 'STAFF')
      assert.equal(r.body.user.position, 'COUNTER')
      assert.equal((await h.t(A.slug, 'GET', '/api/tenant/auth/me', { cookie: kitchen.cookie })).body.user.position, 'KITCHEN')
      assert.equal((await h.t(A.slug, 'GET', '/api/tenant/auth/me', { cookie: waiter.cookie })).body.user.position, 'WAITER')
      assert.equal((await h.t(A.slug, 'GET', '/api/tenant/auth/me', { cookie: A.cookie })).body.user.position, null)
    })

    it('equipe lista o cargo; cargo inválido é recusado; dono criado com cargo fica sem', async () => {
      const list = await h.adm(A, 'GET', '/team')
      const byName = (name: string) => list.body.users.find((u: any) => u.name === name)
      assert.equal(byName('Kiko Cozinha').position, 'KITCHEN')
      assert.equal(byName('Gabi Garcom').position, 'WAITER')
      assert.equal(byName('Bia Balcao').position, 'COUNTER')
      assert.equal(byName('Dona do Café').position, null)
      const bad = await h.adm(A, 'POST', '/team', { body: { name: 'Fulano', email: 'fulano@cargos-a.com', position: 'CHEFE' } })
      assert.equal(bad.status, 400)
      const own = await h.adm(A, 'POST', '/team', { body: { name: 'Sócia Dona', email: 'socia@cargos-a.com', role: 'OWNER', position: 'KITCHEN' } })
      assert.equal(own.status, 201)
      assert.equal(own.body.user.position, null, 'dono vê tudo: não tem cargo')
    })

    it('trocar o cargo vale NA HORA, com o mesmo login; a Cozinha não troca o próprio cargo (equipe é do dono)', async () => {
      const cook = await h.mkStaff(A, 'Troca Cargo', 'KITCHEN')
      assert.equal((await h.adm(cook, 'GET', '/tabs')).status, 403)
      const list = await h.adm(A, 'GET', '/team')
      const id = list.body.users.find((u: any) => u.name === 'Troca Cargo').id
      const up = await h.adm(A, 'PATCH', `/team/${id}`, { body: { position: 'WAITER' } })
      assert.equal(up.status, 200, JSON.stringify(up.body))
      assert.equal(up.body.user.position, 'WAITER')
      assert.equal((await h.adm(cook, 'GET', '/tabs')).status, 200, 'o mesmo login já abre as comandas')
      assert.equal((await h.adm(cook, 'POST', '/products', { body: { name: 'x' } })).status, 403)
      // Quem não é dono nunca mexe em equipe.
      assert.equal((await h.adm(cook, 'PATCH', `/team/${id}`, { body: { position: 'KITCHEN' } })).status, 403)
      // Dono virando funcionário sem escolher: começa no Balcão. Funcionário virando dono: perde o cargo.
      const up2 = await h.adm(A, 'PATCH', `/team/${id}`, { body: { role: 'OWNER' } })
      assert.equal(up2.body.user.position, null)
      const up3 = await h.adm(A, 'PATCH', `/team/${id}`, { body: { role: 'STAFF' } })
      assert.equal(up3.body.user.position, 'COUNTER')
    })

    it('o cargo é só da empresa dele: outra empresa não vê nem mexe', async () => {
      const list = await h.adm(A, 'GET', '/team')
      const id = list.body.users.find((u: any) => u.name === 'Kiko Cozinha').id
      assert.equal((await h.adm(B, 'PATCH', `/team/${id}`, { body: { position: 'WAITER' } })).status, 404)
    })
  })

  describe('o que cada cargo alcança', () => {
    it('Cozinha: vê e muda pedidos; nada de comandas, cardápio, caixa, estoque, cancelar ou ajustes', async () => {
      const { orderId } = await mkTab()
      assert.equal((await h.adm(kitchen, 'GET', '/orders')).status, 200)
      assert.equal((await h.adm(kitchen, 'GET', '/settings')).status, 200)
      const live = await h.openStream(kitchen)
      assert.equal(live.status, 200, 'a Cozinha precisa do tempo real')
      live.close()
      for (const [m, path, body] of [
        ['GET', '/tabs'], ['GET', '/products'], ['GET', '/categories'], ['GET', '/salon'], ['GET', '/calls'], ['GET', '/tables'], ['GET', '/cash/current'],
        ['GET', '/stock/items'], ['GET', '/loyalty/program'], ['GET', '/payments/mercadopago'], ['POST', `/orders/${orderId}/cancel`, { reason: 'x' }],
        ['POST', `/orders/${orderId}/send-to-kitchen`], ['PUT', '/settings', { serviceFeeBps: 0 }],
      ] as Array<[string, string, unknown?]>) {
        const r = await h.adm(kitchen, m, path, { body })
        assert.equal(r.status, 403, `${m} ${path} deveria ser negado à Cozinha, veio ${r.status}`)
      }
      const a = await status(kitchen, orderId, 'PREPARING')
      assert.equal(a.status, 200, JSON.stringify(a.body))
      assert.equal((await status(kitchen, orderId, 'READY')).status, 200)
    })

    it('Garçom: salão, comandas, chamados e entregar; não prepara, não cancela pedido, não vê caixa, estoque nem cardápio (só leitura)', async () => {
      const { orderId, tabId } = await mkTab()
      for (const path of ['/orders', '/tabs', `/tabs/${tabId}`, '/calls', '/salon', '/tables', '/products', '/categories', '/settings', '/payments/mercadopago']) {
        const r = await h.adm(waiter, 'GET', path)
        assert.equal(r.status, 200, `GET ${path} deveria abrir para o Garçom, veio ${r.status} ${JSON.stringify(r.body)}`)
      }
      for (const [m, path, body] of [
        ['GET', '/cash/current'], ['GET', '/stock/items'], ['POST', '/products', { name: 'x' }], ['DELETE', '/tables/abc'], ['PUT', '/settings', { serviceFeeBps: 0 }],
        ['POST', `/orders/${orderId}/cancel`, { reason: 'x' }], ['POST', `/orders/${orderId}/send-to-kitchen`], ['GET', '/reports/summary'], ['GET', '/team'],
      ] as Array<[string, string, unknown?]>) {
        const r = await h.adm(waiter, m, path, { body })
        assert.equal(r.status, 403, `${m} ${path} deveria ser negado ao Garçom, veio ${r.status}`)
      }
      // Preparar é da cozinha: o Garçom só entrega.
      const prep = await status(waiter, orderId, 'PREPARING')
      assert.equal(prep.status, 403)
      assert.equal(prep.body.code, 'FORBIDDEN_POSITION')
      await status(kitchen, orderId, 'PREPARING')
      await status(kitchen, orderId, 'READY')
      const done = await status(waiter, orderId, 'DELIVERED')
      assert.equal(done.status, 200, JSON.stringify(done.body))
      assert.equal(done.body.order.status, 'DELIVERED')
      // Anotar pedido na comanda e resolver chamado continuam sendo dele.
      const t2 = await mkTab()
      const add = await h.adm(waiter, 'POST', `/tabs/${t2.tabId}/orders`, { body: { idempotencyKey: randomUUID(), items: items([cappuccino, 1]) } })
      assert.equal(add.status, 201, JSON.stringify(add.body))
    })

    it('Balcão (e dono): continua como o funcionário sempre foi, inclusive cancelar pedido', async () => {
      const { orderId } = await mkTab()
      for (const path of ['/orders', '/tabs', '/products', '/salon', '/calls', '/cash/current']) assert.equal((await h.adm(counter, 'GET', path)).status, 200, path)
      assert.equal((await h.adm(counter, 'POST', `/orders/${orderId}/cancel`, { body: { reason: 'cliente desistiu' } })).status, 200)
      // Dono segue vendo equipe e relatórios.
      assert.equal((await h.adm(A, 'GET', '/team')).status, 200)
    })

    it('sem login nenhum cargo passa, e o cargo não atravessa para outra empresa', async () => {
      assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/orders')).status, 401)
      assert.equal((await h.t(B.slug, 'GET', '/api/tenant/admin/orders', { cookie: kitchen.cookie })).status, 401)
    })
  })

  describe('avisos por cargo (tempo real)', () => {
    it('Cozinha só recebe pedidos; Garçom recebe chamado, mesa ocupada, conta pedida e pedido pronto (com a mesa); Balcão recebe tudo', async () => {
      const sk = await h.openStream(kitchen)
      const sw = await h.openStream(waiter)
      const sc = await h.openStream(counter)
      try {
        await Promise.all([sk, sw, sc].map((s) => s.waitFor((e) => e.event === 'hello')))
        const { t, p, orderId } = await mkTab()
        const bell = await h.t(A.slug, 'POST', `/api/tenant/table/${t.qrCode}/bell`, { cookie: p.cookie })
        assert.equal(bell.status, 201, JSON.stringify(bell.body))
        assert.equal((await p.bill()).status, 200)
        await status(kitchen, orderId, 'PREPARING')
        await status(kitchen, orderId, 'READY')

        const types = (s: typeof sk) => s.events().filter((e) => e.event === 'change').map((e) => e.data.type as string)
        await sw.waitFor((e) => e.data?.type === 'order.updated' && e.data.status === 'READY')
        await sc.waitFor((e) => e.data?.type === 'order.updated' && e.data.status === 'READY')
        await sk.waitFor((e) => e.data?.type === 'order.updated' && e.data.status === 'READY')

        const w = types(sw)
        for (const need of ['tab.opened', 'call.created', 'tab.bill_requested', 'order.updated']) assert.ok(w.includes(need), `o Garçom deveria receber ${need}; recebeu ${w.join(',')}`)
        const ready = sw.events().find((e) => e.data?.type === 'order.updated' && e.data.status === 'READY')!
        assert.equal(ready.data.tableNumber, t.number, 'o aviso de pronto diz a mesa')
        assert.ok(ready.data.number > 0)

        const k = types(sk)
        assert.ok(k.length > 0 && k.every((x) => x.startsWith('order.')), `a Cozinha só pode receber pedidos; recebeu ${k.join(',')}`)

        const c = types(sc)
        for (const need of ['tab.opened', 'call.created', 'tab.bill_requested', 'order.created']) assert.ok(c.includes(need), `o Balcão deveria receber ${need}`)
      } finally { sk.close(); sw.close(); sc.close() }
    })

    it('Garçom não recebe estoque nem avaliação', async () => {
      const sw = await h.openStream(waiter)
      try {
        await sw.waitFor((e) => e.event === 'hello')
        h.ctx.events.publish(A.id, { type: 'stock.updated' })
        h.ctx.events.publish(A.id, { type: 'review.created', rating: 1 })
        h.ctx.events.publish(A.id, { type: 'loyalty.updated' })
        h.ctx.events.publish(A.id, { type: 'call.created', tableNumber: '9' })
        await sw.waitFor((e) => e.data?.type === 'call.created')
        const got = sw.events().filter((e) => e.event === 'change').map((e) => e.data.type)
        assert.deepEqual(got, ['call.created'])
      } finally { sw.close() }
    })
  })

  describe('pedido passa pelo balcão', () => {
    it('padrão: desligado; pedido vai direto e a cozinha vê na hora', async () => {
      const s = await h.adm(A, 'GET', '/settings')
      assert.equal(s.body.settings.ordersViaCounter, false)
      const { orderId } = await mkTab()
      assert.ok((await h.db.order.findUniqueOrThrow({ where: { id: orderId } })).sentToKitchenAt, 'já nasce enviado')
      const k = await h.adm(kitchen, 'GET', '/orders')
      assert.ok(k.body.orders.some((o: any) => o.id === orderId && o.sentToKitchenAt))
    })

    it('só o dono liga/desliga o ajuste', async () => {
      assert.equal((await h.adm(counter, 'PUT', '/settings', { body: { ordersViaCounter: true } })).status, 403)
      assert.equal((await h.adm(waiter, 'PUT', '/settings', { body: { ordersViaCounter: true } })).status, 403)
    })

    it('ligado: o pedido do cliente fica no balcão; a Cozinha nem vê; o Balcão envia; a Cozinha recebe o aviso', async () => {
      await setViaCounter(true)
      try {
        const sk = await h.openStream(kitchen)
        const sc = await h.openStream(counter)
        try {
          await Promise.all([sk, sc].map((s) => s.waitFor((e) => e.event === 'hello')))
          const { orderId, t } = await mkTab()
          const row = await h.db.order.findUniqueOrThrow({ where: { id: orderId } })
          assert.equal(row.sentToKitchenAt, null)
          assert.equal(row.status, 'RECEIVED')

          // O Balcão é avisado (order.created com viaCounter); a Cozinha não recebe nem o aviso.
          const created = await sc.waitFor((e) => e.data?.type === 'order.created' && e.data.orderId === orderId)
          assert.equal(created.data.viaCounter, true)
          assert.equal(sk.events().some((e) => e.data?.orderId === orderId), false, 'a Cozinha não pode ser avisada de pedido parado no balcão')

          // Listas: Balcão e dono veem (sem envio); Cozinha não.
          const cl = await h.adm(counter, 'GET', '/orders')
          assert.equal(cl.body.orders.find((o: any) => o.id === orderId).sentToKitchenAt, null)
          assert.equal((await h.adm(A, 'GET', '/orders')).body.orders.some((o: any) => o.id === orderId), true)
          assert.equal((await h.adm(kitchen, 'GET', '/orders')).body.orders.some((o: any) => o.id === orderId), false)

          // Cozinha e Garçom não conseguem mexer nele.
          assert.equal((await status(kitchen, orderId, 'PREPARING')).status, 404)
          const w = await status(waiter, orderId, 'DELIVERED')
          assert.equal(w.status, 409)
          assert.equal(w.body.code, 'AT_COUNTER')
          assert.equal((await h.adm(kitchen, 'POST', `/orders/${orderId}/send-to-kitchen`)).status, 403)
          assert.equal((await h.adm(waiter, 'POST', `/orders/${orderId}/send-to-kitchen`)).status, 403)

          // Balcão envia: a Cozinha é avisada e passa a ver.
          const sent = await h.adm(counter, 'POST', `/orders/${orderId}/send-to-kitchen`)
          assert.equal(sent.status, 200, JSON.stringify(sent.body))
          assert.ok(sent.body.order.sentToKitchenAt)
          const ev = await sk.waitFor((e) => e.data?.type === 'order.sent' && e.data.orderId === orderId)
          assert.equal(ev.data.tableNumber, t.number)
          assert.equal((await h.adm(kitchen, 'GET', '/orders')).body.orders.some((o: any) => o.id === orderId), true)
          assert.equal((await status(kitchen, orderId, 'PREPARING')).status, 200)

          // Repetir o toque não faz mal e não avisa de novo.
          const before = sk.events().filter((e) => e.data?.type === 'order.sent' && e.data.orderId === orderId).length
          const again = await h.adm(A, 'POST', `/orders/${orderId}/send-to-kitchen`)
          assert.equal(again.status, 200)
          await new Promise((r) => setTimeout(r, 80))
          assert.equal(sk.events().filter((e) => e.data?.type === 'order.sent' && e.data.orderId === orderId).length, before)
        } finally { sk.close(); sc.close() }
      } finally { await setViaCounter(false) }
    })

    it('pedido cancelado no balcão não pode ser enviado; pedido de outra empresa é 404', async () => {
      await setViaCounter(true)
      try {
        const { orderId } = await mkTab()
        assert.equal((await h.adm(counter, 'POST', `/orders/${orderId}/cancel`, { body: { reason: 'sem estoque' } })).status, 200)
        assert.equal((await h.adm(counter, 'POST', `/orders/${orderId}/send-to-kitchen`)).status, 409)
        assert.equal((await h.adm(B, 'POST', `/orders/${orderId}/send-to-kitchen`)).status, 404)
      } finally { await setViaCounter(false) }
    })

    it('o Balcão pode tocar direto no estado de um pedido parado: isso já o envia', async () => {
      await setViaCounter(true)
      try {
        const { orderId } = await mkTab()
        const r = await status(counter, orderId, 'PREPARING')
        assert.equal(r.status, 200, JSON.stringify(r.body))
        assert.ok((await h.db.order.findUniqueOrThrow({ where: { id: orderId } })).sentToKitchenAt)
      } finally { await setViaCounter(false) }
    })

    it('pedido anotado por atendente (balcão/garçom) já vai para a cozinha, mesmo com o ajuste ligado', async () => {
      await setViaCounter(true)
      try {
        const { tabId } = await mkTab()
        const add = await h.adm(waiter, 'POST', `/tabs/${tabId}/orders`, { body: { idempotencyKey: randomUUID(), items: items([cappuccino, 1]) } })
        assert.equal(add.status, 201, JSON.stringify(add.body))
        assert.ok((await h.db.order.findUniqueOrThrow({ where: { id: add.body.order.id } })).sentToKitchenAt)
        assert.equal((await h.adm(kitchen, 'GET', '/orders')).body.orders.some((o: any) => o.id === add.body.order.id), true)
      } finally { await setViaCounter(false) }
    })

    it('desligar o ajuste libera para a cozinha o que estava parado no balcão', async () => {
      await setViaCounter(true)
      const a = await mkTab()
      const b = await mkTab()
      assert.equal((await h.adm(kitchen, 'GET', '/orders')).body.orders.some((o: any) => o.id === a.orderId), false)
      const sk = await h.openStream(kitchen)
      try {
        await sk.waitFor((e) => e.event === 'hello')
        await setViaCounter(false)
        await sk.waitFor((e) => e.data?.type === 'order.sent')
        const ids = (await h.adm(kitchen, 'GET', '/orders')).body.orders.map((o: any) => o.id)
        assert.ok(ids.includes(a.orderId) && ids.includes(b.orderId))
      } finally { sk.close() }
    })

    it('a baixa de estoque e a comanda não mudam: pedido parado já conta na conta do cliente', async () => {
      await setViaCounter(true)
      try {
        const { p } = await mkTab()
        const tab = await p.tab()
        assert.equal(tab.status, 200)
        assert.equal(tab.body.tab.orders.length, 1)
        assert.equal(tab.body.tab.totalCents > 0, true)
      } finally { await setViaCounter(false) }
    })
  })
})
