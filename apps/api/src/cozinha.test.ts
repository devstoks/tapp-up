/**
 * Testes do ATENDENTE e da COZINHA (Dia 3, passo 3.4): tempo real (SSE), fila de pedidos, mudança de estado, cancelamentos,
 * comandas (abrir, anotar pedido, ajustar, cancelar, reabrir) e o Salão. HTTP e Postgres de verdade.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('atendente e cozinha (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let staff: Co
  let cappuccino: string // R$ 12,50 (+ Tamanho obrigatório)
  let pao: string // R$ 8,00
  let tamG: string
  let n = 0
  const nextTable = (c: Co = A) => h.mkTable(c, String(++n))
  const items = (...l: Array<[string, number, string[]?]>) => l.map(([productId, quantity, choices]) => ({ productId, quantity, choices: choices ?? [] }))

  /** Mesa com comanda aberta pelo celular de um cliente e um pedido de R$ 15,50 (cappuccino grande). */
  const withTab = async (c: Co = A) => {
    const t = await nextTable(c)
    const p = h.phone(c, t.qrCode)
    await p.enter()
    const r = await p.order({ tabId: null, partySize: 2, items: items([cappuccino, 1, [tamG]]) })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { t, p, tabId: r.body.tabId as string, orderId: r.body.order.id as string }
  }
  const post = (c: Co, path: string, body?: unknown) => h.adm(c, 'POST', path, { body: body ?? {} })
  /** Espera as conexões ao vivo que acabaram de ser fechadas terminarem de sair (o fechamento é assíncrono). */
  const drained = async (companyId: string, to = 0) => {
    for (let i = 0; i < 80 && h.ctx.events.count(companyId) > to; i++) await new Promise((r) => setTimeout(r, 25))
  }
  const orderRow = (id: string) => h.db.order.findUniqueOrThrow({ where: { id } })
  const tabRow = (id: string) => h.db.tab.findUniqueOrThrow({ where: { id } })
  /** Pagamento aprovado direto no banco (o registro pela API é o passo 3.5). */
  const approve = (companyId: string, tabId: string, amountCents: number, status: 'APPROVED' | 'PENDING' = 'APPROVED') =>
    h.db.payment.create({ data: { companyId, tabId, method: 'CASH', status, amountCents, idempotencyKey: randomUUID(), approvedAt: status === 'APPROVED' ? new Date() : null } })

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('cozinha-a', { features: ['staff_panel'] })
    B = await h.mkCompany('cozinha-b')
    staff = await h.mkStaff(A)
    const cat = await h.mkCategory(A)
    cappuccino = await h.mkProduct(A, cat, { name: 'Cappuccino', priceCents: 1250 })
    pao = await h.mkProduct(A, cat, { name: 'Pão de queijo', priceCents: 800 })
    const put = await h.adm(A, 'PUT', `/products/${cappuccino}/options`, { body: { groups: [{ name: 'Tamanho', minSelect: 1, maxSelect: 1, choices: [{ name: 'Pequeno', priceDeltaCents: 0 }, { name: 'Grande', priceDeltaCents: 300 }] }] } })
    tamG = put.body.groups[0].choices[1].id
  })
  after(async () => { await h?.close() })

  describe('tempo real (SSE)', () => {
    it('sem login não abre; com login entrega os cabeçalhos certos e o "olá"', async () => {
      const anon = await h.t(A.slug, 'GET', '/api/tenant/admin/stream')
      assert.equal(anon.status, 401)
      const s = await h.openStream(A)
      try {
        assert.equal(s.status, 200)
        assert.match(String(s.headers['content-type']), /text\/event-stream/)
        assert.match(String(s.headers['cache-control']), /no-cache/)
        assert.equal(s.headers['x-accel-buffering'], 'no', 'sem isto o Nginx seguraria os eventos')
        await s.waitFor((e) => e.event === 'hello')
        assert.equal(h.ctx.events.count(A.id) >= 1, true)
      } finally { s.close() }
    })

    it('pedido do cliente chega na tela da cozinha na hora; a outra empresa não recebe nada', async () => {
      const sa = await h.openStream(A)
      const sb = await h.openStream(B)
      try {
        await sa.waitFor((e) => e.event === 'hello')
        await sb.waitFor((e) => e.event === 'hello')
        const { t, orderId } = await withTab()
        const ev = await sa.waitFor((e) => e.event === 'change' && e.data.type === 'order.created' && e.data.orderId === orderId)
        assert.equal(ev.data.tableNumber, t.number)
        assert.equal(typeof ev.data.number, 'number')
        await new Promise((r) => setTimeout(r, 150))
        assert.deepEqual(sb.events().filter((e) => e.event === 'change'), [], 'a empresa B não pode saber de pedido da A')
      } finally { sa.close(); sb.close() }
    })

    it('fechar a tela libera a assinatura; o desligamento do servidor encerra todas as conexões', async () => {
      await drained(A.id)
      assert.equal(h.ctx.events.count(A.id), 0)
      const s = await h.openStream(A)
      await s.waitFor((e) => e.event === 'hello')
      assert.equal(h.ctx.events.count(A.id), 1)
      s.close()
      await drained(A.id)
      assert.equal(h.ctx.events.count(A.id), 0)

      const s2 = await h.openStream(A)
      await s2.waitFor((e) => e.event === 'hello')
      h.ctx.events.closeAll()
      for (let i = 0; i < 40 && !s2.ended(); i++) await new Promise((r) => setTimeout(r, 25))
      assert.equal(s2.ended(), true)
    })

    it('há um limite de telas ao vivo por empresa', async () => {
      await drained(A.id)
      const open: Awaited<ReturnType<typeof h.openStream>>[] = []
      try {
        let refused = 0
        for (let i = 0; i < 34; i++) {
          const s = await h.openStream(A)
          if (s.status === 200) open.push(s)
          else { refused++; s.close() }
        }
        assert.ok(open.length <= 30)
        assert.ok(refused >= 4, `recusou ${refused}`)
      } finally { open.forEach((s) => s.close()) }
      await drained(A.id)
    })
  })

  describe('fila da cozinha e estados do pedido', () => {
    it('lista os pedidos ativos do mais antigo ao mais novo, com mesa, aparelho e opções; só da própria empresa', async () => {
      const a = await withTab()
      const b = await withTab()
      await h.db.order.update({ where: { id: b.orderId }, data: { status: 'DELIVERED', deliveredAt: new Date() } })
      const bTab = await withTab(B).catch(() => null) // B não tem produtos; só garante que nada de B aparece
      assert.equal(bTab, null)
      const r = await h.adm(staff, 'GET', '/orders') // funcionário também usa
      assert.equal(r.status, 200)
      const ids = r.body.orders.map((o: any) => o.id)
      assert.ok(ids.includes(a.orderId))
      assert.ok(!ids.includes(b.orderId), 'entregue não está mais na fila ativa')
      const mine = r.body.orders.find((o: any) => o.id === a.orderId)
      assert.equal(mine.tableNumber, a.t.number)
      assert.equal(mine.deviceLabel, 'Celular 1')
      assert.equal(mine.status, 'RECEIVED')
      assert.deepEqual(mine.items[0].choices, [{ id: tamG, group: 'Tamanho', name: 'Grande', priceDeltaCents: 300 }])
      const times = r.body.orders.map((o: any) => +new Date(o.createdAt))
      assert.deepEqual(times, [...times].sort((x, y) => x - y))
      const recent = (await h.adm(A, 'GET', '/orders?scope=recent')).body.orders.map((o: any) => o.id)
      assert.ok(recent.includes(b.orderId))
      assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/orders')).status, 401)
      assert.deepEqual((await h.adm(B, 'GET', '/orders')).body.orders, [])
    })

    it('Recebido → Preparando → Pronto → Entregue carimba cada etapa e avisa a tela', async () => {
      const { orderId, tabId } = await withTab()
      const seen: any[] = []
      const off = h.ctx.events.subscribe(A.id, (e) => seen.push(e))
      for (const status of ['PREPARING', 'READY', 'DELIVERED']) {
        const r = await post(staff, `/orders/${orderId}/status`, { status })
        assert.equal(r.status, 200, JSON.stringify(r.body))
        assert.equal(r.body.order.status, status)
      }
      off()
      const o = await orderRow(orderId)
      assert.ok(o.preparingAt && o.readyAt && o.deliveredAt)
      assert.deepEqual(seen.map((e) => [e.type, e.status]), [['order.updated', 'PREPARING'], ['order.updated', 'READY'], ['order.updated', 'DELIVERED']])
      assert.ok(seen.every((e) => e.tabId === tabId))
    })

    it('pode pular etapas para frente; voltar só um passo; repetir o mesmo estado não faz nada', async () => {
      const { orderId } = await withTab()
      assert.equal((await post(A, `/orders/${orderId}/status`, { status: 'DELIVERED' })).status, 200)
      const jumped = await orderRow(orderId)
      assert.ok(jumped.preparingAt && jumped.readyAt && jumped.deliveredAt, 'pular não deixa buraco nos horários')
      assert.equal((await post(A, `/orders/${orderId}/status`, { status: 'RECEIVED' })).body.code, 'BAD_TRANSITION')
      assert.equal((await post(A, `/orders/${orderId}/status`, { status: 'PREPARING' })).body.code, 'BAD_TRANSITION')
      assert.equal((await post(A, `/orders/${orderId}/status`, { status: 'READY' })).status, 200, 'um passo atrás pode')
      const back = await orderRow(orderId)
      assert.equal(back.status, 'READY')
      assert.equal(back.deliveredAt, null, 'ao voltar, o horário da entrega some')
      assert.ok(back.readyAt)
      const seen: any[] = []
      const off = h.ctx.events.subscribe(A.id, (e) => seen.push(e))
      assert.equal((await post(A, `/orders/${orderId}/status`, { status: 'READY' })).status, 200)
      off()
      assert.equal(seen.length, 0, 'sem mudança, sem aviso')
    })

    it('estado inválido, pedido de outra empresa e pedido cancelado', async () => {
      const { orderId } = await withTab()
      assert.equal((await post(A, `/orders/${orderId}/status`, { status: 'CANCELED' })).status, 400, 'cancelar tem rota própria, com motivo')
      assert.equal((await post(A, `/orders/${orderId}/status`, { status: 'VOANDO' })).status, 400)
      assert.equal((await post(B, `/orders/${orderId}/status`, { status: 'PREPARING' })).status, 404)
      assert.equal((await post(A, '/orders/nao-e-uuid/status', { status: 'PREPARING' })).status, 404)
      await post(A, `/orders/${orderId}/cancel`, { reason: 'Acabou o café' })
      assert.equal((await post(A, `/orders/${orderId}/status`, { status: 'PREPARING' })).body.code, 'ORDER_CANCELED')
      assert.equal((await orderRow(orderId)).status, 'CANCELED')
    })

    it('dois atendentes mexendo ao mesmo tempo: ninguém recebe erro 500 e o pedido termina num estado válido', async () => {
      const { orderId } = await withTab()
      const rs = await Promise.all([
        post(A, `/orders/${orderId}/status`, { status: 'PREPARING' }),
        post(staff, `/orders/${orderId}/status`, { status: 'READY' }),
        post(A, `/orders/${orderId}/status`, { status: 'PREPARING' }),
      ])
      assert.ok(rs.every((r) => r.status === 200 || r.status === 409), rs.map((r) => r.status).join())
      assert.ok(['PREPARING', 'READY'].includes((await orderRow(orderId)).status))
    })
  })

  describe('cancelar pedido', () => {
    it('exige motivo; cancela, tira da conta, mostra o motivo ao cliente e avisa a cozinha', async () => {
      const { p, orderId, tabId } = await withTab()
      await p.order({ tabId, items: items([pao, 2]) }) // + R$ 16,00
      assert.equal((await post(A, `/orders/${orderId}/cancel`, {})).status, 400)
      assert.equal((await post(A, `/orders/${orderId}/cancel`, { reason: '   ' })).status, 400)
      const seen: any[] = []
      const off = h.ctx.events.subscribe(A.id, (e) => seen.push(e))
      const r = await post(staff, `/orders/${orderId}/cancel`, { reason: 'Acabou o café' })
      off()
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.order.status, 'CANCELED')
      assert.equal(r.body.order.cancelReason, 'Acabou o café')
      assert.deepEqual(seen.map((e) => e.type), ['order.updated'])
      const view = (await p.tab()).body.tab
      assert.equal(view.subtotalCents, 1600, 'o pedido cancelado saiu da conta')
      assert.equal(view.orders[0].status, 'CANCELED')
      assert.equal((await post(A, `/orders/${orderId}/cancel`, { reason: 'de novo' })).body.code, 'ORDER_CANCELED')
      assert.equal((await post(B, `/orders/${orderId}/cancel`, { reason: 'x' })).status, 404)
    })

    it('comanda encerrada não aceita cancelamento de pedido', async () => {
      const { orderId, tabId } = await withTab()
      await h.db.tab.update({ where: { id: tabId }, data: { status: 'PAID', paidAt: new Date() } })
      assert.equal((await post(A, `/orders/${orderId}/cancel`, { reason: 'x' })).body.code, 'TAB_CLOSED')
    })

    it('não deixa a comanda ficar paga A MAIS; e se o que já foi pago passa a cobrir tudo, ela vira paga (D3)', async () => {
      const { p, orderId, tabId } = await withTab() // pedido 1 = 15,50
      const o2 = await p.order({ tabId, items: items([pao, 1]) }) // pedido 2 = 8,00 → subtotal 23,50, +10% = 25,85
      await h.db.tab.update({ where: { id: tabId }, data: { status: 'PAYING' } })
      await approve(A.id, tabId, 2585) // pagou tudo... mas a comanda não foi liquidada ainda (cenário artificial para testar a trava)
      const blocked = await post(A, `/orders/${orderId}/cancel`, { reason: 'erro' })
      assert.equal(blocked.status, 409)
      assert.equal(blocked.body.code, 'OVERPAID')
      assert.equal((await orderRow(orderId)).status, 'RECEIVED', 'nada mudou')

      // cenário real: pagou só 8,80 (= pedido 2 com taxa); cancelar o pedido 1 deixa a conta em 8,80 → coberta → PAGA
      await h.db.payment.deleteMany({ where: { tabId } })
      await approve(A.id, tabId, 880)
      const seen: any[] = []
      const off = h.ctx.events.subscribe(A.id, (e) => seen.push(e))
      const ok = await post(A, `/orders/${orderId}/cancel`, { reason: 'Cliente desistiu' })
      off()
      assert.equal(ok.status, 200, JSON.stringify(ok.body))
      assert.equal(ok.body.tabSettled, true)
      const t = await tabRow(tabId)
      assert.equal(t.status, 'PAID')
      assert.ok(t.paidAt)
      assert.ok(seen.some((e) => e.type === 'tab.paid'))
      assert.ok(o2)
    })
  })

  describe('comandas: abrir, anotar pedido, ajustar', () => {
    it('lista as comandas ativas com totais; as encerradas vão para "closed"', async () => {
      const { tabId, t } = await withTab()
      const list = (await h.adm(staff, 'GET', '/tabs')).body.tabs
      const mine = list.find((x: any) => x.id === tabId)
      assert.equal(mine.tableNumber, t.number)
      assert.equal(mine.status, 'OPEN')
      assert.equal(mine.partySize, 2)
      assert.equal(mine.devices, 1)
      assert.equal(mine.orders, 1)
      assert.equal(mine.pendingOrders, 1)
      assert.equal(mine.subtotalCents, 1550)
      assert.equal(mine.serviceFeeCents, 155)
      assert.equal(mine.totalCents, 1705)
      assert.equal(mine.remainingCents, 1705)
      await h.db.tab.update({ where: { id: tabId }, data: { status: 'PAID', paidAt: new Date() } })
      // (escrita direta no banco, sem passar pela API: na vida real a rota publica o aviso que vence o cache ao vivo)
      h.ctx.events.publish(A.id, { type: 'tab.paid', tabId })
      assert.ok(!(await h.adm(A, 'GET', '/tabs')).body.tabs.some((x: any) => x.id === tabId))
      assert.ok((await h.adm(A, 'GET', '/tabs?scope=closed')).body.tabs.some((x: any) => x.id === tabId))
      assert.deepEqual((await h.adm(B, 'GET', '/tabs')).body.tabs, [])
    })

    it('detalhe da comanda: aparelhos, todos os pagamentos (inclusive pendentes) e quem abriu', async () => {
      const t = await nextTable()
      const open = await post(staff, '/tabs', { tableId: t.id, partySize: 3 })
      assert.equal(open.status, 201, JSON.stringify(open.body))
      const id = open.body.tab.id
      await approve(A.id, id, 500, 'PENDING')
      const d = (await h.adm(A, 'GET', `/tabs/${id}`)).body.tab
      assert.equal(d.openedBy, 'Caio Caixa')
      assert.equal(d.partySize, 3)
      assert.deepEqual(d.devices, [])
      assert.deepEqual(d.payments.map((p: any) => [p.status, p.amountCents]), [['PENDING', 500]])
      assert.equal((await h.adm(B, 'GET', `/tabs/${id}`)).status, 404)
      assert.equal((await h.adm(A, 'GET', '/tabs/xyz')).status, 404)
    })

    it('o atendente abre a mesa; o cliente entra nela e pede; abrir de novo avisa qual é a comanda', async () => {
      const t = await nextTable()
      const open = await post(staff, '/tabs', { tableId: t.id, partySize: 2 })
      assert.equal(open.status, 201)
      const again = await post(A, '/tabs', { tableId: t.id })
      assert.equal(again.status, 409)
      assert.equal(again.body.code, 'TAB_EXISTS')
      assert.equal(again.body.tabId, open.body.tab.id)
      const p = h.phone(A, t.qrCode)
      const e = await p.enter()
      assert.equal(e.body.phase, 'OPEN')
      assert.equal(e.body.tab.id, open.body.tab.id)
      assert.equal((await p.order({ tabId: open.body.tab.id, items: items([pao, 1]) })).status, 201)
      assert.equal((await post(A, '/tabs', { tableId: randomUUID() })).status, 404)
      const tb = await h.mkTable(B, `B${++n}`)
      assert.equal((await post(A, '/tabs', { tableId: tb.id })).status, 404, 'mesa de outra empresa')
      assert.equal((await post(A, '/tabs', { tableId: t.id, partySize: 99 })).status, 400)
    })

    it('anotar pedido: aparece para a cozinha como "Atendente", é idempotente e usa o preço do servidor', async () => {
      const { tabId, p } = await withTab()
      const key = randomUUID()
      const body = { idempotencyKey: key, items: items([cappuccino, 2, [tamG]], [pao, 1]), note: 'Mesa quer junto' }
      const r = await post(staff, `/tabs/${tabId}/orders`, body)
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.equal(r.body.order.totalCents, 2 * 1550 + 800)
      const replay = await post(staff, `/tabs/${tabId}/orders`, body)
      assert.equal(replay.status, 200)
      assert.equal(replay.body.replay, true)
      assert.equal(replay.body.order.id, r.body.order.id)
      assert.equal(await h.db.order.count({ where: { companyId: A.id, idempotencyKey: key } }), 1)
      const row = (await h.adm(A, 'GET', '/orders')).body.orders.find((o: any) => o.id === r.body.order.id)
      assert.equal(row.deviceLabel, 'Atendente')
      assert.equal((await p.tab()).body.tab.orders.at(-1).deviceLabel, 'Atendente')
      assert.equal((await post(A, `/tabs/${tabId}/orders`, { idempotencyKey: randomUUID(), items: [] })).status, 400)
      assert.equal((await post(B, `/tabs/${tabId}/orders`, { idempotencyKey: randomUUID(), items: items([pao, 1]) })).status, 404)
    })

    it('anotar pedido numa conta já pedida reabre a comanda; em pagamento ou encerrada, não', async () => {
      const { p, tabId } = await withTab()
      await p.bill()
      assert.equal((await post(A, `/tabs/${tabId}/orders`, { idempotencyKey: randomUUID(), items: items([pao, 1]) })).status, 201)
      assert.equal((await tabRow(tabId)).status, 'OPEN')
      assert.equal((await tabRow(tabId)).billRequestedAt, null)
      await h.db.tab.update({ where: { id: tabId }, data: { status: 'PAYING' } })
      assert.equal((await post(A, `/tabs/${tabId}/orders`, { idempotencyKey: randomUUID(), items: items([pao, 1]) })).body.code, 'PAYING')
      await h.db.tab.update({ where: { id: tabId }, data: { status: 'PAID', paidAt: new Date() } })
      assert.equal((await post(A, `/tabs/${tabId}/orders`, { idempotencyKey: randomUUID(), items: items([pao, 1]) })).body.code, 'TAB_CLOSED')
    })

    it('número de pessoas e taxa de serviço: ajustar, tirar e devolver; recusa valores ruins e comanda encerrada', async () => {
      const { tabId } = await withTab()
      assert.equal((await h.adm(A, 'PATCH', `/tabs/${tabId}`, { body: { partySize: 5 } })).status, 200)
      assert.equal((await tabRow(tabId)).partySize, 5)
      for (const body of [{}, { partySize: 0 }, { partySize: 51 }, { partySize: 2.5 }, { waiveServiceFee: 'sim' }]) {
        assert.equal((await h.adm(A, 'PATCH', `/tabs/${tabId}`, { body })).status, 400, JSON.stringify(body))
      }
      await h.adm(A, 'PATCH', `/tabs/${tabId}`, { body: { waiveServiceFee: true } })
      assert.equal((await tabRow(tabId)).serviceFeeBps, 0)
      assert.equal((await h.adm(A, 'GET', `/tabs/${tabId}`)).body.tab.totalCents, 1550)
      await h.adm(A, 'PATCH', `/tabs/${tabId}`, { body: { waiveServiceFee: false } })
      assert.equal((await tabRow(tabId)).serviceFeeBps, 1000)
      assert.equal((await h.adm(B, 'PATCH', `/tabs/${tabId}`, { body: { partySize: 2 } })).status, 404)
      await h.db.tab.update({ where: { id: tabId }, data: { status: 'CANCELED', canceledAt: new Date() } })
      assert.equal((await h.adm(A, 'PATCH', `/tabs/${tabId}`, { body: { partySize: 2 } })).body.code, 'TAB_CLOSED')
    })

    it('tirar a taxa nunca deixa a comanda paga a mais; e se o pago já cobre a conta sem a taxa, ela vira paga', async () => {
      const { tabId } = await withTab() // 15,50 + 1,55 = 17,05
      await h.db.tab.update({ where: { id: tabId }, data: { status: 'PAYING' } })
      await approve(A.id, tabId, 1550)
      // com a taxa a conta é 17,05 e falta pagar; sem a taxa é 15,50 e já está paga → vira PAGA
      const r = await h.adm(A, 'PATCH', `/tabs/${tabId}`, { body: { waiveServiceFee: true } })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.tabSettled, true)
      assert.equal((await tabRow(tabId)).status, 'PAID')

      const second = await withTab()
      await h.db.tab.update({ where: { id: second.tabId }, data: { status: 'PAYING', serviceFeeBps: 0 } })
      await approve(A.id, second.tabId, 1550) // pagou a conta sem taxa e a comanda ainda não tinha sido liquidada
      await h.db.tab.update({ where: { id: second.tabId }, data: { status: 'PAYING' } })
      // devolver a taxa faria a conta (17,05) ficar MAIOR que o pago: isso é permitido (só falta pagar o resto)
      const back = await h.adm(A, 'PATCH', `/tabs/${second.tabId}`, { body: { waiveServiceFee: false } })
      assert.equal(back.status, 200)
      assert.equal(back.body.tabSettled, false)
      assert.equal((await tabRow(second.tabId)).status, 'PAYING')
    })
  })

  describe('cancelar e reabrir comanda', () => {
    it('cancelar a comanda: exige motivo, cancela os pedidos e libera a mesa', async () => {
      const { t, p, tabId, orderId } = await withTab()
      await post(A, `/tabs/${tabId}/orders`, { idempotencyKey: randomUUID(), items: items([pao, 1]) })
      assert.equal((await post(A, `/tabs/${tabId}/cancel`, {})).status, 400)
      const seen: any[] = []
      const off = h.ctx.events.subscribe(A.id, (e) => seen.push(e))
      assert.equal((await post(staff, `/tabs/${tabId}/cancel`, { reason: 'Abri a mesa errada' })).status, 200)
      off()
      assert.deepEqual(seen.map((e) => e.type), ['tab.canceled'])
      const tab = await tabRow(tabId)
      assert.equal(tab.status, 'CANCELED')
      assert.equal(tab.cancelReason, 'Abri a mesa errada')
      const orders = await h.db.order.findMany({ where: { tabId } })
      assert.ok(orders.every((o) => o.status === 'CANCELED' && o.cancelReason === 'Comanda cancelada: Abri a mesa errada'))
      assert.equal((await orderRow(orderId)).status, 'CANCELED')
      assert.equal((await h.adm(A, 'GET', '/orders')).body.orders.some((o: any) => o.tabId === tabId), false, 'a cozinha não vê mais')
      assert.equal((await p.tab()).body.phase, 'CANCELED')
      const novo = h.phone(A, t.qrCode)
      assert.equal((await novo.enter()).body.phase, 'FREE', 'a mesa ficou livre')
      assert.equal((await post(A, `/tabs/${tabId}/cancel`, { reason: 'de novo' })).body.code, 'TAB_CLOSED')
    })

    it('não cancela comanda com pagamento aprovado; pagamento pendente é cancelado junto', async () => {
      const a = await withTab()
      await approve(A.id, a.tabId, 300)
      const r = await post(A, `/tabs/${a.tabId}/cancel`, { reason: 'x' })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'HAS_PAYMENTS')
      assert.equal((await tabRow(a.tabId)).status, 'OPEN')

      const b = await withTab()
      const pending = await approve(A.id, b.tabId, 300, 'PENDING')
      assert.equal((await post(A, `/tabs/${b.tabId}/cancel`, { reason: 'x' })).status, 200)
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: pending.id } })).status, 'CANCELED')
      assert.equal((await post(B, `/tabs/${a.tabId}/cancel`, { reason: 'x' })).status, 404)
    })

    it('reabrir: conta pedida volta a aberta; em pagamento cancela a cobrança pendente e MANTÉM o que já foi aprovado (D3)', async () => {
      const a = await withTab()
      await a.p.bill()
      assert.equal((await post(A, `/tabs/${a.tabId}/reopen`)).body.changed, true)
      assert.equal((await tabRow(a.tabId)).status, 'OPEN')
      assert.equal((await post(A, `/tabs/${a.tabId}/reopen`)).body.changed, false, 'já estava aberta')

      const b = await withTab()
      await h.db.tab.update({ where: { id: b.tabId }, data: { status: 'PAYING', billRequestedAt: new Date() } })
      const ok = await approve(A.id, b.tabId, 500)
      const pend = await approve(A.id, b.tabId, 700, 'PENDING')
      const seen: any[] = []
      const off = h.ctx.events.subscribe(A.id, (e) => seen.push(e))
      assert.equal((await post(staff, `/tabs/${b.tabId}/reopen`)).status, 200)
      off()
      assert.deepEqual(seen.map((e) => e.type), ['tab.reopened'])
      assert.equal((await tabRow(b.tabId)).status, 'OPEN')
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: ok.id } })).status, 'APPROVED')
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: pend.id } })).status, 'CANCELED')
      assert.equal((await b.p.tab()).body.tab.paidCents, 500)
      assert.equal((await b.p.order({ tabId: b.tabId, items: items([pao, 1]) })).status, 201, 'o cliente volta a poder pedir')

      await h.db.tab.update({ where: { id: b.tabId }, data: { status: 'PAID', paidAt: new Date() } })
      assert.equal((await post(A, `/tabs/${b.tabId}/reopen`)).body.code, 'TAB_CLOSED')
    })
  })

  describe('Salão (recurso staff_panel)', () => {
    it('empresa sem o recurso não vê o Salão', async () => {
      const r = await h.adm(B, 'GET', '/salon')
      assert.equal(r.status, 404)
      assert.equal(r.body.code, 'FEATURE_OFF')
    })

    it('mostra todas as mesas em ordem numérica, com a comanda ativa de cada uma', async () => {
      const C = await h.mkCompany('cozinha-salao', { features: ['staff_panel'] })
      const cat = await h.mkCategory(C)
      const prod = await h.mkProduct(C, cat, { name: 'Café', priceCents: 700 })
      for (const num of ['10', '2', '1']) await h.mkTable(C, num)
      const t2 = (await h.adm(C, 'GET', '/tables')).body.tables.find((x: any) => x.number === '2')
      const p = h.phone(C, t2.qrCode)
      await p.enter()
      await p.order({ tabId: null, partySize: 4, items: [{ productId: prod, quantity: 2, choices: [] }] })
      const r = await h.adm(C, 'GET', '/salon')
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.deepEqual(r.body.tables.map((x: any) => x.number), ['1', '2', '10'])
      assert.deepEqual(r.body.tables.map((x: any) => x.tab?.status ?? null), [null, 'OPEN', null])
      assert.equal(r.body.tables[1].tab.subtotalCents, 1400)
      assert.equal(r.body.tables[1].tab.pendingOrders, 1)
      assert.equal(r.body.tables[1].tab.partySize, 4)
    })
  })

  describe('acesso', () => {
    it('sem login, nada do atendente abre', async () => {
      for (const [m, path] of [['GET', '/orders'], ['GET', '/tabs'], ['GET', '/salon'], ['POST', '/tabs'], ['POST', `/orders/${randomUUID()}/status`], ['POST', `/tabs/${randomUUID()}/cancel`]] as const) {
        assert.equal((await h.t(A.slug, m, `/api/tenant/admin${path}`, { body: m === 'POST' ? {} : undefined })).status, 401, `${m} ${path}`)
      }
    })
  })
})
