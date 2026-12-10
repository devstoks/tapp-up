/**
 * Testes da rodada v17: mesa desativável, ajustes de impressão/avisos, pedido por id, Histórico de comandas e modo demonstração.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { hashPassword } from './lib/passwords.js'
import { monthRange } from './lib/tabHistory.js'
import { ROLE_PRESETS } from './shared/catalog.js'
import { PASSWORD, createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('histórico: regras puras', () => {
  it('o mês vai de 1º à meia-noite de Brasília até o 1º do mês seguinte (inclusive dezembro → janeiro)', () => {
    const dez = monthRange('2026-12')
    assert.equal(dez.gte.toISOString(), '2026-12-01T03:00:00.000Z')
    assert.equal(dez.lt.toISOString(), '2027-01-01T03:00:00.000Z')
    assert.equal(monthRange('2026-02').lt.toISOString(), '2026-03-01T03:00:00.000Z')
  })
})

describe('rodada v17 (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let counter: Co
  let kitchen: Co
  let waiter: Co
  let cappuccino: string
  let n = 0

  const items = (...l: Array<[string, number]>) => l.map(([productId, quantity]) => ({ productId, quantity, choices: [] as string[] }))
  /** Uma comanda aberta por um "celular" numa mesa nova. */
  const openTab = async (c: Co = A) => {
    const t = await h.mkTable(c, `v${++n}`)
    const p = h.phone(c, t.qrCode)
    assert.equal((await p.enter()).status, 200)
    const r = await p.order({ tabId: null, partySize: 2, items: items([cappuccino, 1]) })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { t, p, tabId: r.body.tabId as string, orderId: r.body.order.id as string }
  }
  /** Cobra e paga em dinheiro: a comanda vira PAGA e entra no histórico. */
  const settle = async (tabId: string, c: Co = A) => {
    assert.equal((await h.adm(c, 'POST', `/tabs/${tabId}/charge`)).status, 200)
    const tab = await h.adm(c, 'GET', `/tabs/${tabId}`)
    const pay = await h.adm(c, 'POST', `/tabs/${tabId}/payments`, { body: { idempotencyKey: randomUUID(), method: 'CASH', amountCents: tab.body.tab.remainingCents } })
    assert.equal(pay.status, 201, JSON.stringify(pay.body))
  }

  before(async () => {
    h = await createHarness(adminUrl!, {}, { demoData: true })
    A = await h.mkCompany('v17-a', { features: ['staff_panel', 'waiter_bell'] })
    B = await h.mkCompany('v17-b')
    counter = await h.mkStaff(A, 'Bia Balcao')
    kitchen = await h.mkStaff(A, 'Kiko Cozinha', 'KITCHEN')
    waiter = await h.mkStaff(A, 'Gabi Garcom', 'WAITER')
    cappuccino = await h.mkProduct(A, await h.mkCategory(A))
  })
  after(async () => { await h.close() })

  describe('mesa desativável', () => {
    it('com comanda aberta recusa (409); sem comanda desativa e preserva o histórico', async () => {
      const x = await openTab()
      const busy = await h.adm(A, 'PATCH', `/tables/${x.t.id}`, { body: { active: false } })
      assert.equal(busy.status, 409)
      assert.equal(busy.body.code, 'TABLE_BUSY')
      await settle(x.tabId)

      const off = await h.adm(A, 'PATCH', `/tables/${x.t.id}`, { body: { active: false } })
      assert.equal(off.status, 200, JSON.stringify(off.body))
      const list = await h.adm(A, 'GET', '/tables')
      const row = list.body.tables.find((t: { id: string }) => t.id === x.t.id)
      assert.equal(row.active, false)
      assert.ok(row.deactivatedAt)

      // a mesa some do Salão e o QR antigo responde "fora de uso"
      const salon = await h.adm(A, 'GET', '/salon')
      assert.equal(salon.body.tables.some((t: { id: string }) => t.id === x.t.id), false)
      const pub = await h.t(A.slug, 'GET', `/api/tenant/table/${x.t.qrCode}`)
      assert.equal(pub.status, 410)
      assert.equal(pub.body.code, 'TABLE_INACTIVE')
      assert.equal((await h.phone(A, x.t.qrCode).enter()).status, 410)
      const staffOpen = await h.adm(A, 'POST', '/tabs', { body: { tableId: x.t.id } })
      assert.equal(staffOpen.status, 409)
      assert.equal(staffOpen.body.code, 'TABLE_INACTIVE')

      // o que já aconteceu nela continua nos registros
      assert.equal(await h.db.tab.count({ where: { id: x.tabId, status: 'PAID' } }), 1)
      const hist = await h.adm(A, 'GET', '/history/tabs?month=all')
      assert.ok(hist.body.tabs.some((t: { id: string }) => t.id === x.tabId), 'comanda antiga segue no histórico')

      // voltar a usar
      assert.equal((await h.adm(A, 'PATCH', `/tables/${x.t.id}`, { body: { active: true } })).status, 200)
      assert.equal((await h.t(A.slug, 'GET', `/api/tenant/table/${x.t.qrCode}`)).status, 200)
      assert.equal((await h.adm(A, 'GET', '/salon')).body.tables.some((t: { id: string }) => t.id === x.t.id), true)
    })

    it('mesa de outra empresa = 404; entrada inválida = 400; garçom não altera mesas (403)', async () => {
      const t = await h.mkTable(A, `v${++n}`)
      assert.equal((await h.adm(B, 'PATCH', `/tables/${t.id}`, { body: { active: false } })).status, 404)
      assert.equal((await h.adm(A, 'PATCH', `/tables/${randomUUID()}`, { body: { active: false } })).status, 404)
      assert.equal((await h.adm(A, 'PATCH', `/tables/${t.id}`, { body: { active: 'sim' } })).status, 400)
      assert.equal((await h.adm(waiter, 'PATCH', `/tables/${t.id}`, { body: { active: false } })).status, 403)
      assert.equal((await h.adm(A, 'GET', '/tables')).body.tables.find((x: { id: string }) => x.id === t.id).active, true)
    })

    it('avisa as telas ao vivo (table.updated)', async () => {
      const t = await h.mkTable(A, `v${++n}`)
      const s = await h.openStream(A)
      try {
        await h.adm(A, 'PATCH', `/tables/${t.id}`, { body: { active: false } })
        const ev = await s.waitFor((e) => e.data?.type === 'table.updated')
        assert.equal(ev.data.active, false)
      } finally { s.close() }
    })
  })

  describe('ajustes: impressão e avisos do balcão', () => {
    it('padrões: não imprime, balcão recebe os avisos do salão', async () => {
      const s = (await h.adm(A, 'GET', '/settings')).body.settings
      assert.equal(s.printTickets, false)
      assert.equal(s.autoPrintOrders, false)
      assert.equal(s.counterGetsAlerts, true)
    })
    it('impressão automática só vale com a impressão ligada', async () => {
      const off = await h.adm(A, 'PUT', '/settings', { body: { autoPrintOrders: true } })
      assert.equal(off.status, 200, JSON.stringify(off.body))
      assert.equal(off.body.settings.autoPrintOrders, false, 'sem printTickets não liga sozinha')
      const on = await h.adm(A, 'PUT', '/settings', { body: { printTickets: true, autoPrintOrders: true, counterGetsAlerts: false } })
      assert.equal(on.body.settings.printTickets, true)
      assert.equal(on.body.settings.autoPrintOrders, true)
      assert.equal(on.body.settings.counterGetsAlerts, false)
      const turnOff = await h.adm(A, 'PUT', '/settings', { body: { printTickets: false } })
      assert.equal(turnOff.body.settings.autoPrintOrders, false, 'desligar a impressão desliga a automática')
      assert.equal((await h.adm(counter, 'PUT', '/settings', { body: { printTickets: true } })).status, 403, 'só o dono muda')
      await h.adm(A, 'PUT', '/settings', { body: { counterGetsAlerts: true } })
    })
  })

  describe('pedido por id (impressão automática)', () => {
    it('balcão e garçom leem; cozinha só lê o que já foi liberado para ela; outra empresa = 404', async () => {
      const x = await openTab()
      assert.equal((await h.adm(counter, 'GET', `/orders/${x.orderId}`)).body.order.id, x.orderId)
      const fromWaiter = await h.adm(waiter, 'GET', `/orders/${x.orderId}`)
      assert.equal(fromWaiter.status, 200)
      assert.equal(fromWaiter.body.order.items[0].name, 'Cappuccino')
      assert.equal((await h.adm(kitchen, 'GET', `/orders/${x.orderId}`)).status, 200, 'direto para a cozinha')
      assert.equal((await h.adm(B, 'GET', `/orders/${x.orderId}`)).status, 404)
      assert.equal((await h.adm(A, 'GET', `/orders/${randomUUID()}`)).status, 404)
      assert.equal((await h.adm(A, 'GET', '/orders/nao-e-uuid')).status, 404)

      // pedido parado no balcão: a cozinha não enxerga
      await h.adm(A, 'PUT', '/settings', { body: { ordersViaCounter: true } })
      const y = await openTab()
      assert.equal((await h.adm(kitchen, 'GET', `/orders/${y.orderId}`)).status, 404)
      assert.equal((await h.adm(counter, 'GET', `/orders/${y.orderId}`)).status, 200)
      await h.adm(A, 'PUT', '/settings', { body: { ordersViaCounter: false } })
    })
  })

  describe('histórico de comandas', () => {
    let paid: { tabId: string; tableNumber: string }
    let canceled: string
    let customerId: string
    before(async () => {
      const x = await openTab()
      await settle(x.tabId)
      paid = { tabId: x.tabId, tableNumber: x.t.number }
      const cust = await h.db.loyaltyCustomer.create({ data: { companyId: A.id, name: 'Zélia Fiel', phone: '11988887777', consentVersion: 't' } })
      customerId = cust.id
      await h.db.tab.update({ where: { id: x.tabId }, data: { customerId } })
      const y = await openTab()
      assert.equal((await h.adm(A, 'POST', `/tabs/${y.tabId}/cancel`, { body: { reason: 'Abriu a mesa errada' } })).status, 200)
      canceled = y.tabId
      await openTab() // uma ABERTA: não entra no histórico
    })

    it('lista só as fechadas, com total e cliente da fidelidade; abertas ficam de fora', async () => {
      const r = await h.adm(A, 'GET', '/history/tabs')
      assert.equal(r.status, 200, JSON.stringify(r.body))
      const row = r.body.tabs.find((t: { id: string }) => t.id === paid.tabId)
      assert.equal(row.status, 'PAID')
      assert.equal(row.tableNumber, paid.tableNumber)
      assert.deepEqual(row.customers, ['Zélia Fiel'])
      assert.equal(row.totalCents, 1375) // 1250 + 10% de serviço
      assert.deepEqual(row.methods, ['CASH'])
      assert.ok(r.body.tabs.every((t: { status: string }) => t.status === 'PAID' || t.status === 'CANCELED'))
      assert.equal(r.body.summary.withCustomer >= 1, true)
    })
    it('filtros: situação, só fidelidade, busca por mesa e por cliente, mês', async () => {
      const ids = async (qs: string) => ((await h.adm(A, 'GET', `/history/tabs?${qs}`)).body.tabs as { id: string }[]).map((t) => t.id)
      assert.ok((await ids('status=canceled')).includes(canceled))
      assert.ok(!(await ids('status=canceled')).includes(paid.tabId))
      assert.deepEqual(await ids('loyalty=1'), [paid.tabId])
      assert.deepEqual(await ids(`q=${encodeURIComponent('zélia')}`), [paid.tabId])
      assert.deepEqual(await ids(`q=${encodeURIComponent(paid.tableNumber)}&status=paid`), [paid.tabId])
      assert.ok((await ids('month=all')).includes(paid.tabId))
      assert.deepEqual(await ids('month=2020-01'), [], 'mês antigo vazio')
      assert.equal((await h.adm(A, 'GET', '/history/tabs?month=2026-13')).status, 400)
      assert.equal((await h.adm(A, 'GET', '/history/tabs?status=outra')).status, 400)
    })
    it('não vaza comandas de outra empresa', async () => {
      assert.equal((await h.adm(B, 'GET', '/history/tabs?month=all')).body.tabs.length, 0)
    })
    it('cozinha e garçom não têm acesso (403)', async () => {
      assert.equal((await h.adm(kitchen, 'GET', '/history/tabs')).status, 403)
      assert.equal((await h.adm(waiter, 'GET', '/history/tabs')).status, 403)
      assert.equal((await h.adm(waiter, 'GET', '/history/export')).status, 403)
    })
    it('planilha: só o dono; UTF-8 com BOM, ";" e vírgula decimal', async () => {
      assert.equal((await h.adm(counter, 'GET', '/history/export?month=all')).status, 403)
      const r = await h.adm(A, 'GET', '/history/export?month=all')
      assert.equal(r.status, 200)
      assert.match(String(r.headers['content-type']), /text\/csv/)
      assert.match(String(r.headers['content-disposition']), /historico-comandas_all\.csv/)
      const text = r.raw.toString('utf8')
      assert.ok(text.startsWith('﻿'))
      assert.match(text, /Fechada em;Aberta em;Situação;Mesa/)
      assert.match(text, /Zélia Fiel/)
      assert.match(text, /13,75/)
    })
  })

  describe('modo demonstração', () => {
    let lara: string
    const demo = (c: Co, method: string, suffix = '', body?: unknown, cookie = h.panel) => h.call(method, `/api/platform/companies/${c.id}/demo${suffix}`, { cookie, body })
    const realTab = async () => h.db.tab.count({ where: { companyId: A.id, isDemo: false } })

    before(async () => {
      // gente com permissão de ligar recursos, mas que NÃO é dono da plataforma
      await h.db.platformUser.create({ data: { handle: 'dev', name: 'Dev', email: 'dev@teste.com', role: 'DEVELOPER', passwordHash: await hashPassword(PASSWORD), permissions: ROLE_PRESETS.DEVELOPER.permissions, mustChangePassword: false } })
      lara = (await h.call('POST', '/api/platform/auth/login', { body: { identifier: 'dev', password: PASSWORD } })).cookie!
      // mesas e fidelidade para a demonstração ter com o que trabalhar
      for (let i = 0; i < 8; i++) await h.mkTable(A, `d${i}`)
    })

    it('só o dono da plataforma (nem quem pode ligar recursos)', async () => {
      assert.equal((await demo(A, 'GET', '', undefined, lara)).status, 403)
      assert.equal((await demo(A, 'POST', '', { enabled: true }, lara)).status, 403)
      assert.equal((await h.call('GET', `/api/platform/companies/${A.id}/demo`)).status, 401)
    })

    it('começa desligado e sem dados', async () => {
      const r = await demo(A, 'GET')
      assert.equal(r.status, 200)
      assert.equal(r.body.available, true)
      assert.equal(r.body.enabled, false)
      assert.equal(r.body.counts.tabs, 0)
    })

    it('liga: gera meses de comandas, mesas abertas agora, clientes e avaliações; a faixa aparece para a empresa', async () => {
      const before = await realTab()
      const r = await demo(A, 'POST', '', { enabled: true, months: 3 })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      const c = r.body.counts
      assert.ok(c.closedTabs > 100, `poucas comandas fechadas: ${c.closedTabs}`)
      assert.ok(c.openTabs >= 1, 'mesas abertas agora')
      assert.ok(c.orders > c.tabs, 'mais de um pedido por comanda, em média')
      assert.ok(c.reviews > 0)
      assert.ok(new Date(c.since).getTime() < Date.now() - 80 * 86_400_000, 'começa há cerca de 3 meses')
      assert.equal(await realTab(), before, 'os dados reais não mudam')

      // a empresa vê a marca de "demonstração" e o Salão mostra as mesas em uso
      const info = await h.t(A.slug, 'GET', '/api/tenant/info')
      assert.equal(info.status, 200)
      assert.ok(info.body.features.includes('demo_data'), 'a empresa enxerga a marca de demonstração')
      const salon = await h.adm(A, 'GET', '/salon')
      assert.ok(salon.body.tables.filter((t: { tab: unknown }) => t.tab).length >= c.openTabs)

      // totais fecham: comanda paga = soma dos pagamentos aprovados
      const bad = await h.db.$queryRaw<{ n: bigint }[]>`
        SELECT count(*)::bigint AS n FROM tabs t WHERE t."companyId" = ${A.id}::uuid AND t."isDemo" AND t.status = 'PAID'
          AND (SELECT COALESCE(sum(p."amountCents"),0) FROM payments p WHERE p."tabId" = t.id AND p.status = 'APPROVED')
           <> (SELECT COALESCE(sum(o."totalCents"),0) FROM orders o WHERE o."tabId" = t.id AND o.status <> 'CANCELED') + round((SELECT COALESCE(sum(o."totalCents"),0) FROM orders o WHERE o."tabId" = t.id AND o.status <> 'CANCELED') * t."serviceFeeBps" / 10000.0)`
      assert.equal(Number(bad[0]!.n), 0, 'toda comanda paga fecha com o total')

      // toda comanda paga tem consumo (nada de R$ 0,00) e ninguém senta em duas mesas ao mesmo tempo
      const empty = await h.db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM tabs t WHERE t."companyId" = ${A.id}::uuid AND t."isDemo" AND t.status = 'PAID' AND NOT EXISTS (SELECT 1 FROM orders o WHERE o."tabId" = t.id AND o.status <> 'CANCELED')`
      assert.equal(Number(empty[0]!.n), 0, 'comanda paga sem nenhum pedido')
      const clash = await h.db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM tabs a JOIN tabs b ON a."customerId" = b."customerId" AND a.id < b.id WHERE a."companyId" = ${A.id}::uuid AND a."isDemo" AND b."isDemo" AND a.status = 'PAID' AND b.status = 'PAID' AND a."openedAt" < b."paidAt" AND b."openedAt" < a."paidAt"`
      assert.equal(Number(clash[0]!.n), 0, 'o mesmo cliente em duas mesas ao mesmo tempo')

      // o caixa (turno em andamento) só conta pagamento de verdade: o dinheiro de mentira não vira "caixa sem fechar"
      const realPaid = await h.db.payment.count({ where: { companyId: A.id, status: 'APPROVED', method: { not: 'REWARD' }, tab: { isDemo: false } } })
      assert.equal((await h.adm(A, 'GET', '/cash/current')).body.shift.payments, realPaid)

      // o Histórico enxerga, em vários meses
      const hist = await h.adm(A, 'GET', '/history/tabs?month=all')
      assert.ok(hist.body.summary.paid > 100)
      assert.ok(hist.body.tabs.some((t: { isDemo: boolean }) => t.isDemo))
      assert.ok(hist.body.tabs.some((t: { status: string }) => t.status === 'CANCELED'), 'também há canceladas')
      const times = (hist.body.tabs as { closedAt: string }[]).map((t) => new Date(t.closedAt).getTime())
      assert.ok(times.every((t, i) => i === 0 || times[i - 1]! >= t), 'do mais recente para o mais antigo, pagas e canceladas misturadas')
      const report = await h.adm(A, 'GET', '/reports/summary?from=2026-01-01&to=2026-01-01')
      assert.equal(report.status, 200)
    })

    it('com a demonstração ligada: ligar de novo = 409; exportar a empresa é recusado', async () => {
      assert.equal((await demo(A, 'POST', '', { enabled: true, months: 3 })).status, 409)
      const ex = await h.call('POST', `/api/platform/companies/${A.id}/export`, { cookie: h.panel })
      assert.equal(ex.status, 409)
      assert.equal(ex.body.code, 'DEMO_ON')
    })

    it('baixa a planilha das comandas fictícias', async () => {
      const r = await demo(A, 'GET', '/export')
      assert.equal(r.status, 200)
      assert.match(String(r.headers['content-disposition']), /demonstracao-v17-a\.csv/)
      assert.ok(r.raw.toString('utf8').split('\r\n').length > 100)
    })

    it('desliga: apaga TUDO que era fictício e só isso', async () => {
      const real = await realTab()
      const off = await demo(A, 'POST', '', { enabled: false })
      assert.equal(off.status, 200, JSON.stringify(off.body))
      assert.equal(off.body.counts.tabs, 0)
      assert.equal(off.body.counts.customers, 0)
      assert.equal(await h.db.tab.count({ where: { companyId: A.id, isDemo: true } }), 0)
      assert.equal(await h.db.loyaltyCustomer.count({ where: { companyId: A.id, isDemo: true } }), 0)
      assert.equal(await realTab(), real, 'comandas reais intactas')
      const orphans = await h.db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM orders o WHERE o."companyId" = ${A.id}::uuid AND NOT EXISTS (SELECT 1 FROM tabs t WHERE t.id = o."tabId")`
      assert.equal(Number(orphans[0]!.n), 0)
      assert.equal((await demo(A, 'GET')).body.enabled, false)
      assert.equal((await h.t(A.slug, 'GET', '/api/tenant/info')).body.features.includes('demo_data'), false, 'a faixa some')
      assert.equal((await h.call('POST', `/api/platform/companies/${A.id}/export`, { cookie: h.panel })).status, 200, 'exportar volta a funcionar')
      assert.equal((await demo(A, 'GET', '/export')).status, 404, 'sem dados, sem planilha')
    })

    it('empresa vazia (sem cardápio e sem mesas): a demonstração cria cardápio de exemplo e 10 mesas sozinha, e desligar não apaga o cadastro', async () => {
      assert.equal(await h.db.product.count({ where: { companyId: B.id } }), 0)
      assert.equal(await h.db.cafeTable.count({ where: { companyId: B.id } }), 0)
      const r = await demo(B, 'POST', '', { enabled: true, months: 1 })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.ok(r.body.counts.tabs > 0 && r.body.counts.orders > 0)
      assert.ok(await h.db.product.count({ where: { companyId: B.id } }) > 0, 'cardápio de exemplo criado')
      assert.equal(await h.db.cafeTable.count({ where: { companyId: B.id } }), 10)
      assert.equal((await demo(B, 'POST', '', { enabled: false })).status, 200)
      assert.equal(await h.db.tab.count({ where: { companyId: B.id } }), 0, 'a demonstração some')
      assert.ok(await h.db.product.count({ where: { companyId: B.id } }) > 0, 'o cadastro fica')
      assert.equal(await h.db.cafeTable.count({ where: { companyId: B.id } }), 10)
    })

    it('entrada inválida: meses fora de 1 a 6 = 400', async () => {
      assert.equal((await demo(A, 'POST', '', { enabled: true, months: 9 })).status, 400)
      assert.equal((await demo(A, 'POST', '', { enabled: 'sim' })).status, 400)
    })
  })
})

describe('modo demonstração desligado no servidor (padrão)', { skip }, () => {
  it('a rota recusa ligar sem ENABLE_DEMO_DATA', async () => {
    const h = await createHarness(adminUrl!)
    try {
      const c = await h.mkCompany('demo-off')
      const r = await h.call('POST', `/api/platform/companies/${c.id}/demo`, { cookie: h.panel, body: { enabled: true } })
      assert.equal(r.status, 404)
      assert.equal(r.body.code, 'DEMO_OFF')
      assert.equal((await h.call('GET', `/api/platform/companies/${c.id}/demo`, { cookie: h.panel })).body.available, false)
    } finally { await h.close() }
  })
})
