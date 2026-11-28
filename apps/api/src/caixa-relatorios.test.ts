/**
 * Testes de RELATÓRIOS e CAIXA, de ponta a ponta: HTTP + Postgres de verdade.
 * Relatórios: os números são conferidos à mão, com datas escolhidas para cair nas BORDAS do dia em São Paulo (UTC−3):
 * um erro de fuso apareceria como pedido no dia ou na hora errados.
 * Caixa: contagem cega, diferença exige observação, fechamento duplo, turno novo só enxerga o que veio depois, fechamento é carimbo.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { feeCents } from './lib/orders.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'
const Z = (iso: string) => new Date(iso)

describe('relatórios (Postgres real, fuso de São Paulo)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let staff: Co
  let tableId: string
  let orderNo = 0

  type Ord = { at: string; status?: 'RECEIVED' | 'DELIVERED' | 'CANCELED'; cancelAt?: string; items: [string, number, number][] }
  type Pay = { method: 'CASH' | 'PIX' | 'CARD'; cents: number; at: string; status?: 'APPROVED' | 'CANCELED' }
  /** Semeia direto no banco uma comanda PAGA com pedidos e pagamentos em datas exatas. */
  const seedTab = async (o: { paidAt: string; party: number | null; bps?: number; orders: Ord[]; pays: Pay[]; review?: { rating: number; at: string } }) => {
    const tab = await h.db.tab.create({ data: { companyId: A.id, tableId, status: 'PAID', partySize: o.party, serviceFeeBps: o.bps ?? 1000, paidAt: Z(o.paidAt) } })
    for (const ord of o.orders) {
      const total = ord.items.reduce((s, [, q, c]) => s + q * c, 0)
      const order = await h.db.order.create({
        data: {
          companyId: A.id, tabId: tab.id, number: ++orderNo, idempotencyKey: randomUUID(), totalCents: total, status: ord.status ?? 'DELIVERED', createdAt: Z(ord.at),
          canceledAt: ord.status === 'CANCELED' ? Z(ord.cancelAt ?? ord.at) : null,
        },
      })
      await h.db.orderItem.createMany({ data: ord.items.map(([name, quantity, unitPriceCents]) => ({ companyId: A.id, orderId: order.id, name, quantity, unitPriceCents })) })
    }
    for (const p of o.pays) {
      const st = p.status ?? 'APPROVED'
      await h.db.payment.create({ data: { companyId: A.id, tabId: tab.id, method: p.method, status: st, amountCents: p.cents, idempotencyKey: randomUUID(), approvedAt: st === 'APPROVED' ? Z(p.at) : null } })
    }
    if (o.review) await h.db.review.create({ data: { companyId: A.id, tabId: tab.id, rating: o.review.rating, createdAt: Z(o.review.at) } })
    return tab
  }
  const summary = (c: Co, from?: string, to?: string) => h.adm(c, 'GET', `/reports/summary${from || to ? `?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}` : ''}`)

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('rel-a')
    B = await h.mkCompany('rel-b')
    staff = await h.mkStaff(A)
    tableId = (await h.mkTable(A, '1')).id

    // Período do teste: 10 a 12/03/2026. São Paulo = UTC−3, então o dia 10 vai de 10T03:00Z até 11T03:00Z.
    // Fora (antes): pago 09/03 23:30 local; pedido 09/03 22:00 local.
    await seedTab({ paidAt: '2026-03-10T02:30:00Z', party: 2, orders: [{ at: '2026-03-10T01:00:00Z', items: [['Espresso', 1, 1000]] }], pays: [{ method: 'CASH', cents: 1100, at: '2026-03-10T02:30:00Z' }] })
    // T1: pago 10/03 00:00 local EXATO (entra, 1º instante do período). 2 pessoas. Um pedido entregue (2×R$10,00) e um cancelado (não conta).
    await seedTab({
      paidAt: '2026-03-10T03:00:00Z', party: 2,
      orders: [{ at: '2026-03-10T14:00:00Z', items: [['Espresso', 2, 1000]] }, { at: '2026-03-10T14:10:00Z', status: 'CANCELED', cancelAt: '2026-03-10T14:12:00Z', items: [['Espresso', 1, 500]] }],
      pays: [{ method: 'CASH', cents: 2200, at: '2026-03-10T03:00:00Z' }, { method: 'PIX', cents: 999, at: '2026-03-10T03:00:00Z', status: 'CANCELED' }],
      review: { rating: 5, at: '2026-03-10T16:00:00Z' },
    })
    // T2: pago 11/03 12:00 local. Sem número de pessoas.
    await seedTab({
      paidAt: '2026-03-11T15:00:00Z', party: null,
      orders: [{ at: '2026-03-11T14:30:00Z', items: [['Espresso', 1, 1000], ['Bolo', 2, 1000]] }],
      pays: [{ method: 'PIX', cents: 3300, at: '2026-03-11T15:00:00Z' }],
      review: { rating: 4, at: '2026-03-11T16:00:00Z' },
    })
    // T3: pago 12/03 23:59:59 local (último segundo do período). 3 pessoas. Pedido às 22h locais (01:00Z do dia 13 em UTC).
    await seedTab({ paidAt: '2026-03-13T02:59:59Z', party: 3, orders: [{ at: '2026-03-13T01:00:00Z', items: [['Bolo', 1, 1550]] }], pays: [{ method: 'CARD', cents: 1705, at: '2026-03-13T02:59:59Z' }] })
    // Fora (depois): pago 13/03 00:00 local; pedido 13/03 09:00 local.
    await seedTab({ paidAt: '2026-03-13T03:00:00Z', party: 2, orders: [{ at: '2026-03-13T12:00:00Z', items: [['Bolo', 4, 1000]] }], pays: [{ method: 'CARD', cents: 4400, at: '2026-03-13T03:00:00Z' }], review: { rating: 1, at: '2026-03-13T12:00:00Z' } })
    // Comanda cancelada dentro do período.
    await h.db.tab.create({ data: { companyId: A.id, tableId, status: 'CANCELED', serviceFeeBps: 1000, canceledAt: Z('2026-03-11T18:00:00Z') } })
  })
  after(async () => { await h?.close() })

  it('só o dono vê; exige login; datas inválidas e períodos grandes demais são recusados', async () => {
    assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/reports/summary')).status, 401)
    assert.equal((await summary(staff, '2026-03-10', '2026-03-12')).status, 403)
    assert.equal((await summary(A, '10/03/2026', '2026-03-12')).body.code, 'BAD_DATE')
    assert.equal((await summary(A, '2026-02-30', '2026-03-12')).body.code, 'BAD_DATE')
    assert.equal((await summary(A, '2026-03-12', '2026-03-10')).body.code, 'BAD_RANGE')
    assert.equal((await summary(A, '2026-01-01', '2026-04-04')).body.code, 'RANGE_TOO_LONG') // 94 dias
    assert.equal((await summary(A, '2026-01-01', '2026-04-03')).status, 200) // 93 dias
  })

  it('sem datas devolve só o dia de hoje', async () => {
    const r = await summary(A)
    assert.equal(r.status, 200)
    assert.equal(r.body.period.days, 1)
    assert.equal(r.body.period.from, r.body.period.to)
    assert.equal(r.body.revenue.paidTabs, 0)
  })

  it('faturamento, taxa, ticket médio e por pessoa batem com a conta feita à mão', async () => {
    const { body: s, status } = await summary(A, '2026-03-10', '2026-03-12')
    assert.equal(status, 200, JSON.stringify(s))
    // T1 2000 + 10% = 2200 · T2 3000 + 10% = 3300 · T3 1550 + 155 = 1705 (a mesma função de arredondamento da comanda)
    assert.equal(feeCents(1550, 1000), 155)
    assert.equal(s.revenue.paidTabs, 3)
    assert.equal(s.revenue.subtotalCents, 6550)
    assert.equal(s.revenue.serviceFeeCents, 655)
    assert.equal(s.revenue.totalCents, 7205)
    assert.equal(s.revenue.avgPerTabCents, 2402) // 7205 / 3 = 2401,67
    assert.equal(s.revenue.people, 5)
    assert.equal(s.revenue.tabsWithPartySize, 2)
    assert.equal(s.revenue.tabsWithoutPartySize, 1) // T2 fica fora da conta por pessoa
    assert.equal(s.revenue.avgPerPersonCents, 781) // (2200 + 1705) / 5
  })

  it('dia a dia respeita a meia-noite de São Paulo (00:00 e 23:59:59 entram; 23:30 do dia anterior e 00:00 do seguinte, não)', async () => {
    const { body: s } = await summary(A, '2026-03-10', '2026-03-12')
    assert.deepEqual(s.byDay, [
      { date: '2026-03-10', tabs: 1, totalCents: 2200 },
      { date: '2026-03-11', tabs: 1, totalCents: 3300 },
      { date: '2026-03-12', tabs: 1, totalCents: 1705 },
    ])
    // Puxando um dia a mais para trás, a comanda de 23:30 do dia 09 aparece no dia 09 (1000 + 10% = 1100) e nada muda no resto.
    const wide = (await summary(A, '2026-03-09', '2026-03-13')).body
    assert.equal(wide.byDay.length, 5)
    assert.deepEqual(wide.byDay[0], { date: '2026-03-09', tabs: 1, totalCents: 1100 })
    assert.deepEqual(wide.byDay[4], { date: '2026-03-13', tabs: 1, totalCents: 4400 })
  })

  it('formas de pagamento: só aprovado, pela data da aprovação', async () => {
    const { body: s } = await summary(A, '2026-03-10', '2026-03-12')
    assert.deepEqual(s.byMethod, [
      { method: 'PIX', payments: 1, cents: 3300 }, // o Pix cancelado de R$ 9,99 não entra
      { method: 'CASH', payments: 1, cents: 2200 },
      { method: 'CARD', payments: 1, cents: 1705 },
    ])
    assert.equal(s.receivedCents, 7205)
  })

  it('horários de pico: por hora local do pedido, sem cancelados', async () => {
    const { body: s } = await summary(A, '2026-03-10', '2026-03-12')
    const busy = s.byHour.filter((x: { orders: number }) => x.orders > 0)
    assert.deepEqual(busy, [
      { hour: 11, orders: 2, cents: 5000 }, // 14:00Z e 14:30Z = 11:00 e 11:30 locais
      { hour: 22, orders: 1, cents: 1550 }, // 01:00Z do dia 13 = 22:00 local do dia 12 (em UTC cairia fora do período)
    ])
    assert.equal(s.byHour.length, 24)
  })

  it('mais pedidos: soma por produto, sem pedidos cancelados, desempate por valor', async () => {
    const { body: s } = await summary(A, '2026-03-10', '2026-03-12')
    assert.deepEqual(s.topProducts.map((p: { name: string; quantity: number; cents: number }) => [p.name, p.quantity, p.cents]), [
      ['Bolo', 3, 3550], // 2×1000 + 1×1550
      ['Espresso', 3, 3000], // 2 + 1; o espresso cancelado (500) não entra
    ])
  })

  it('cancelamentos e avaliações do período', async () => {
    const { body: s } = await summary(A, '2026-03-10', '2026-03-12')
    assert.deepEqual(s.canceled, { orders: 1, ordersCents: 500, tabs: 1 })
    assert.deepEqual(s.reviews, { count: 2, average: 4.5 }) // a nota 1 do dia 13 fica de fora
  })

  it('período sem movimento devolve zeros e a lista de dias completa', async () => {
    const { body: s } = await summary(A, '2026-03-20', '2026-03-22')
    assert.equal(s.revenue.totalCents, 0)
    assert.equal(s.revenue.avgPerTabCents, null)
    assert.equal(s.revenue.avgPerPersonCents, null)
    assert.equal(s.byDay.length, 3)
    assert.deepEqual(s.topProducts, [])
    assert.deepEqual(s.reviews, { count: 0, average: null })
  })

  it('outra empresa nunca enxerga estes números', async () => {
    const { body: s } = await summary(B, '2026-03-09', '2026-03-13')
    assert.equal(s.revenue.totalCents, 0)
    assert.equal(s.byMethod.length, 0)
    assert.equal(s.topProducts.length, 0)
    assert.equal(s.reviews.count, 0)
  })

  // ───────── Exportação em CSV (as planilhas têm de bater com a tela) ─────────
  const csv = (c: Co, kind: string, from?: string, to?: string) =>
    h.adm(c, 'GET', `/reports/export?${new URLSearchParams({ kind, ...(from ? { from } : {}), ...(to ? { to } : {}) })}`)
  const text = (r: { raw: Buffer }) => r.raw.toString('utf8')
  /** Linhas do CSV sem o BOM do começo e sem a linha vazia do fim. */
  const rows = (r: { raw: Buffer }) => text(r).replace(/^﻿/, '').split('\r\n').filter(Boolean)

  it('csv: só o dono baixa, exige login, tipo e datas são conferidos', async () => {
    assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/reports/export?kind=dias')).status, 401)
    assert.equal((await csv(staff, 'dias', '2026-03-10', '2026-03-12')).status, 403)
    assert.equal((await csv(A, 'tudo', '2026-03-10', '2026-03-12')).status, 400)
    assert.equal((await h.adm(A, 'GET', '/reports/export?from=2026-03-10')).status, 400) // sem o tipo
    assert.equal((await csv(A, 'dias', '10/03/2026', '2026-03-12')).body.code, 'BAD_DATE')
    assert.equal((await csv(A, 'dias', '2026-03-12', '2026-03-10')).body.code, 'BAD_RANGE')
    assert.equal((await csv(A, 'dias', '2026-01-01', '2026-04-04')).body.code, 'RANGE_TOO_LONG')
  })

  it('csv: cabeçalhos do arquivo (texto, UTF-8 com BOM, nome com o período, sem cache)', async () => {
    const r = await csv(A, 'dias', '2026-03-10', '2026-03-12')
    assert.equal(r.status, 200)
    assert.match(String(r.headers['content-type']), /^text\/csv; charset=utf-8/)
    assert.equal(r.headers['content-disposition'], 'attachment; filename="relatorio-dias_2026-03-10_a_2026-03-12.csv"')
    assert.equal(r.headers['cache-control'], 'no-store')
    assert.deepEqual([...r.raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]) // BOM
    assert.equal((await csv(A, 'dias', '2026-03-10', '2026-03-10')).headers['content-disposition'], 'attachment; filename="relatorio-dias_2026-03-10.csv"')
  })

  it('csv dias: uma linha por dia, com o mesmo faturamento da tela', async () => {
    assert.deepEqual(rows(await csv(A, 'dias', '2026-03-10', '2026-03-12')), [
      'Data;Dia da semana;Comandas pagas;Faturamento (R$)',
      '10/03/2026;terça-feira;1;22,00',
      '11/03/2026;quarta-feira;1;33,00',
      '12/03/2026;quinta-feira;1;17,05',
    ])
  })

  it('csv comandas: uma linha por comanda paga, no horário de São Paulo, com taxa e valor pago em cada forma', async () => {
    const r = rows(await csv(A, 'comandas', '2026-03-10', '2026-03-12'))
    assert.equal(r[0], 'Pago em;Mesa;Pessoas;Consumo (R$);Taxa de serviço (R$);Total (R$);Dinheiro (R$);Pix (R$);Cartão (maquininha da casa) (R$);Maquininha Mercado Pago (R$);Outro (R$);Prêmio da fidelidade (R$)')
    assert.deepEqual(r.slice(1), [
      '10/03/2026 00:00;1;2;20,00;2,00;22,00;22,00;;;;;', // T1: 03:00Z = 00:00 local; o Pix cancelado não entra
      '11/03/2026 12:00;1;;30,00;3,00;33,00;;33,00;;;;', // T2: sem nº de pessoas
      '12/03/2026 23:59;1;3;15,50;1,55;17,05;;;17,05;;;', // T3: último minuto do período
    ])
    const total = r.slice(1).reduce((s, l) => s + Number(l.split(';')[5]!.replace(',', '.')), 0)
    assert.equal(Math.round(total * 100), 7205) // a soma da coluna Total é o faturamento da tela
  })

  it('csv pagamentos: só aprovados, pela data da aprovação, com o prêmio marcado como desconto', async () => {
    const tab = await h.db.tab.create({ data: { companyId: A.id, tableId, status: 'PAID', partySize: 1, serviceFeeBps: 0, paidAt: Z('2026-04-05T15:00:00Z') } })
    await h.db.payment.create({ data: { companyId: A.id, tabId: tab.id, method: 'CASH', status: 'APPROVED', amountCents: 900, idempotencyKey: randomUUID(), approvedAt: Z('2026-04-05T15:00:00Z') } })
    await h.db.payment.create({ data: { companyId: A.id, tabId: tab.id, method: 'REWARD', status: 'APPROVED', amountCents: 300, idempotencyKey: randomUUID(), approvedAt: Z('2026-04-05T15:00:01Z') } })
    await h.db.payment.create({ data: { companyId: A.id, tabId: tab.id, method: 'PIX', status: 'REJECTED', amountCents: 777, idempotencyKey: randomUUID() } })
    assert.deepEqual(rows(await csv(A, 'pagamentos', '2026-04-05', '2026-04-05')), [
      'Aprovado em;Mesa;Forma de pagamento;Valor (R$);É dinheiro recebido?',
      '05/04/2026 12:00;1;Dinheiro;9,00;Sim',
      '05/04/2026 12:00;1;Prêmio da fidelidade;3,00;Não (desconto do prêmio)',
    ])
    assert.equal(rows(await csv(A, 'pagamentos', '2026-03-10', '2026-03-12')).length, 4) // cabeçalho + 3 pagamentos aprovados do período
  })

  it('csv produtos: todos os itens (sem o limite de 15 da tela), do que mais saiu ao que menos saiu, sem cancelados', async () => {
    assert.deepEqual(rows(await csv(A, 'produtos', '2026-03-10', '2026-03-12')), [
      'Produto;Quantidade;Valor pedido (R$)',
      'Bolo;3;35,50',
      'Espresso;3;30,00',
    ])
    // 20 produtos diferentes num dia vazio: a tela mostra 15, a planilha tem os 20.
    const tab = await h.db.tab.create({ data: { companyId: A.id, tableId, status: 'PAID', partySize: 1, serviceFeeBps: 0, paidAt: Z('2026-05-05T15:00:00Z') } })
    const order = await h.db.order.create({ data: { companyId: A.id, tabId: tab.id, number: ++orderNo, idempotencyKey: randomUUID(), totalCents: 2000, status: 'DELIVERED', createdAt: Z('2026-05-05T15:00:00Z') } })
    await h.db.orderItem.createMany({ data: Array.from({ length: 20 }, (_, i) => ({ companyId: A.id, orderId: order.id, name: `Item ${String(i + 1).padStart(2, '0')}`, quantity: 1, unitPriceCents: 100 })) })
    assert.equal(rows(await csv(A, 'produtos', '2026-05-05', '2026-05-05')).length, 21)
    assert.equal((await summary(A, '2026-05-05', '2026-05-05')).body.topProducts.length, 15)
  })

  it('csv horarios: as 24 horas, com a hora local do pedido', async () => {
    const r = rows(await csv(A, 'horarios', '2026-03-10', '2026-03-12'))
    assert.equal(r.length, 25)
    assert.equal(r[0], 'Hora;Pedidos;Valor dos pedidos (R$)')
    assert.equal(r[12], '11h;2;50,00')
    assert.equal(r[23], '22h;1;15,50')
    assert.equal(r[1], '00h;0;0,00')
  })

  it('csv: nome que parece fórmula vira texto; aspas e ponto e vírgula não quebram a linha', async () => {
    const tab = await h.db.tab.create({ data: { companyId: A.id, tableId, status: 'PAID', partySize: 1, serviceFeeBps: 0, paidAt: Z('2026-06-05T15:00:00Z') } })
    const order = await h.db.order.create({ data: { companyId: A.id, tabId: tab.id, number: ++orderNo, idempotencyKey: randomUUID(), totalCents: 300, status: 'DELIVERED', createdAt: Z('2026-06-05T15:00:00Z') } })
    await h.db.orderItem.createMany({ data: [
      { companyId: A.id, orderId: order.id, name: '=HYPERLINK("http://x")', quantity: 1, unitPriceCents: 100 },
      { companyId: A.id, orderId: order.id, name: 'Pão; com "queijo"', quantity: 1, unitPriceCents: 100 },
      { companyId: A.id, orderId: order.id, name: '-5+3', quantity: 1, unitPriceCents: 100 },
    ] })
    const r = rows(await csv(A, 'produtos', '2026-06-05', '2026-06-05'))
    assert.deepEqual(r.slice(1).sort(), ['"\'=HYPERLINK(""http://x"")";1;1,00', '"Pão; com ""queijo""";1;1,00', "'-5+3;1;1,00"].sort())
  })

  it('csv: outra empresa nunca vê estes dados', async () => {
    assert.equal(rows(await csv(B, 'comandas', '2026-03-09', '2026-03-13')).length, 1) // só o cabeçalho
    assert.equal(rows(await csv(B, 'produtos', '2026-03-09', '2026-03-13')).length, 1)
    assert.equal(rows(await csv(B, 'pagamentos', '2026-03-09', '2026-03-13')).length, 1)
  })
})

describe('caixa (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let staff: Co
  let staffB: Co
  const pao: Record<string, string> = {}
  let n = 0
  const TOTAL = 1760 // 2 × R$ 8,00 + 10%

  const payingTab = async (co: Co, who: Co) => {
    const t = await h.mkTable(co, String(++n))
    const p = h.phone(co, t.qrCode)
    await p.enter()
    const r = await p.order({ tabId: null, partySize: 2, items: [{ productId: pao[co.slug]!, quantity: 2, choices: [] as string[] }] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    const tabId = r.body.tabId as string
    assert.equal((await h.adm(who, 'POST', `/tabs/${tabId}/charge`)).status, 200)
    return tabId
  }
  const pay = (co: Co, tabId: string, method: string, cents: number) =>
    h.adm(co, 'POST', `/tabs/${tabId}/payments`, { body: { idempotencyKey: randomUUID(), method, amountCents: cents } })
  /** Comanda inteira paga em uma forma de pagamento. */
  const sale = async (co: Co, who: Co, method: string) => {
    const tabId = await payingTab(co, who)
    const r = await pay(who, tabId, method, TOTAL)
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { tabId, paymentId: r.body.payment.id as string }
  }
  const current = (who: Co) => h.adm(who, 'GET', '/cash/current')
  const close = (who: Co, lastClosingId: string | null, counted: Record<string, number>, note?: string) =>
    h.adm(who, 'POST', '/cash/closings', { body: { lastClosingId, counted, ...(note !== undefined ? { note } : {}) } })

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('caixa-a')
    B = await h.mkCompany('caixa-b')
    staff = await h.mkStaff(A)
    staffB = await h.mkStaff(B, 'Bia Caixa')
    pao[A.slug] = await h.mkProduct(A, await h.mkCategory(A), { name: 'Pão de queijo', priceCents: 800 })
    pao[B.slug] = await h.mkProduct(B, await h.mkCategory(B), { name: 'Pão de queijo', priceCents: 800 })
  })
  after(async () => { await h?.close() })

  it('exige login; histórico é só do dono', async () => {
    assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/cash/current')).status, 401)
    assert.equal((await h.t(A.slug, 'POST', '/api/tenant/admin/cash/closings', { body: {} })).status, 401)
    assert.equal((await h.adm(staff, 'GET', '/cash/closings')).status, 403)
    assert.equal((await h.adm(A, 'GET', '/cash/closings')).status, 200)
  })

  it('sem pagamentos desde o último fechamento, não há o que fechar', async () => {
    const cur = await current(staff)
    assert.equal(cur.body.shift.payments, 0)
    const r = await close(staff, null, { CASH: 0 })
    assert.equal(r.status, 409)
    assert.equal(r.body.code, 'NOTHING_TO_CLOSE')
  })

  it('contagem cega: o atendente não vê o esperado; o dono vê', async () => {
    await sale(A, staff, 'CASH')
    await sale(A, staff, 'PIX')
    const open = await payingTab(A, staff) // uma mesa ainda em cobrança
    const s = (await current(staff)).body
    assert.equal(s.blind, true)
    assert.equal(s.shift.payments, 2)
    assert.equal(s.shift.openTabs, 1)
    assert.equal(s.shift.expectedTotalCents, undefined)
    for (const m of s.shift.methods) assert.equal(m.expectedCents, undefined, JSON.stringify(m))
    assert.ok(!/expected/i.test(JSON.stringify(s)), 'o valor esperado vazou para o atendente')
    const o = (await current(A)).body
    assert.equal(o.blind, false)
    assert.equal(o.shift.expectedTotalCents, TOTAL * 2)
    assert.deepEqual(o.shift.methods.filter((m: { expectedCents: number }) => m.expectedCents > 0).map((m: { method: string; expectedCents: number }) => [m.method, m.expectedCents]), [['CASH', TOTAL], ['PIX', TOTAL]])
    await h.adm(A, 'POST', `/tabs/${open}/cancel`, { body: { reason: 'teste' } }) // não deixa mesa pendurada
  })

  it('valida a contagem: forma desconhecida, valor negativo/quebrado/enorme, falta de contagem onde há esperado', async () => {
    const id = (await current(staff)).body.shift.lastClosingId
    assert.equal((await close(staff, id, { CASH: TOTAL, PIX: TOTAL, BITCOIN: 1 })).body.code, 'BAD_METHOD')
    for (const bad of [-1, 10.5, 100_000_001, '17.60' as unknown as number]) {
      assert.equal((await close(staff, id, { CASH: bad, PIX: TOTAL })).status, 400, `aceitou ${bad}`)
    }
    const miss = await close(staff, id, { CASH: TOTAL })
    assert.equal(miss.status, 400)
    assert.equal(miss.body.code, 'COUNT_MISSING') // o Pix tem esperado e não foi contado
    assert.equal((await h.adm(staff, 'POST', '/cash/closings', { body: { counted: { CASH: 1 } } })).status, 400) // sem lastClosingId
    assert.equal((await h.adm(staff, 'POST', '/cash/closings', { body: { lastClosingId: 'x', counted: {} } })).status, 400)
    assert.equal((await h.adm(A, 'GET', '/cash/closings')).body.closings.length, 0) // nada foi gravado
  })

  it('diferença em qualquer forma de pagamento exige observação', async () => {
    const id = (await current(staff)).body.shift.lastClosingId
    const r = await close(staff, id, { CASH: TOTAL - 50, PIX: TOTAL })
    assert.equal(r.status, 400)
    assert.equal(r.body.code, 'NOTE_REQUIRED')
    assert.equal((await close(staff, id, { CASH: TOTAL - 50, PIX: TOTAL }, '   ')).body.code, 'NOTE_REQUIRED') // só espaços não vale
    // total igual com sobra num lado e falta no outro: ainda é diferença
    assert.equal((await close(staff, id, { CASH: TOTAL + 100, PIX: TOTAL - 100 })).body.code, 'NOTE_REQUIRED')
    assert.equal((await close(staff, id, { CASH: TOTAL - 50, PIX: TOTAL }, 'x'.repeat(501))).status, 400)
  })

  it('fechar com tudo certo: carimbo com esperado, contado e diferença; o atendente vê o resultado', async () => {
    const id = (await current(staff)).body.shift.lastClosingId
    const r = await close(staff, id, { CASH: TOTAL, PIX: TOTAL, CARD: 0 })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.message, 'Caixa fechado: tudo certo.')
    const c = r.body.closing
    assert.equal(c.closedByName, 'Caio Caixa')
    assert.deepEqual(c.expected, { CASH: TOTAL, PIX: TOTAL, CARD: 0 })
    assert.deepEqual(c.counted, { CASH: TOTAL, PIX: TOTAL, CARD: 0 })
    assert.deepEqual(c.differences, { CASH: 0, PIX: 0, CARD: 0 })
    assert.equal(c.expectedTotalCents, TOTAL * 2)
    assert.equal(c.countedTotalCents, TOTAL * 2)
    assert.equal(c.differenceCents, 0)
    assert.equal(c.periodStart, null) // primeiro turno
    const hist = (await h.adm(A, 'GET', '/cash/closings')).body.closings
    assert.equal(hist.length, 1)
    assert.equal(hist[0].id, c.id)
  })

  it('fechamento duplo: clique repetido e dois atendentes ao mesmo tempo → só um fecha', async () => {
    await sale(A, staff, 'CASH')
    const cur = (await current(staff)).body.shift
    const stale = cur.lastClosingId
    const both = await Promise.all([close(staff, stale, { CASH: TOTAL }), close(A, stale, { CASH: TOTAL })])
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409])
    const loser = both.find((r) => r.status === 409)!
    assert.equal(loser.body.code, 'SHIFT_CHANGED')
    const again = await close(staff, stale, { CASH: TOTAL }) // tela velha tentando de novo
    assert.equal(again.status, 409)
    assert.equal(again.body.code, 'SHIFT_CHANGED')
    assert.equal((await h.adm(A, 'GET', '/cash/closings')).body.closings.length, 2)
  })

  it('turno novo só enxerga o que foi pago depois do último fechamento', async () => {
    const empty = (await current(A)).body.shift
    assert.equal(empty.payments, 0)
    assert.equal(empty.expectedTotalCents, 0)
    assert.ok(empty.since)
    await sale(A, staff, 'CARD')
    const s = (await current(A)).body.shift
    assert.equal(s.payments, 1)
    assert.equal(s.expectedTotalCents, TOTAL)
    assert.deepEqual(s.methods.filter((m: { expectedCents: number }) => m.expectedCents > 0).map((m: { method: string }) => m.method), ['CARD'])
    // o dono fecha o turno: esperado só do cartão; o período começa no fechamento anterior
    const hist = (await h.adm(A, 'GET', '/cash/closings')).body.closings
    const r = await close(A, s.lastClosingId, { CARD: TOTAL })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.deepEqual(r.body.closing.expected, { CARD: TOTAL })
    assert.equal(new Date(r.body.closing.periodStart).getTime(), new Date(hist[0].closedAt).getTime())
    assert.ok(r.body.closing.closedByName.length > 0) // quem fechou fica registrado, dono ou atendente
  })

  it('com diferença: grava falta/sobra, a observação e avisa o valor', async () => {
    await sale(A, staff, 'CASH')
    const id = (await current(staff)).body.shift.lastClosingId
    const falta = await close(staff, id, { CASH: TOTAL - 250 }, 'Troco dado a mais na mesa 3')
    assert.equal(falta.status, 201, JSON.stringify(falta.body))
    assert.equal(falta.body.closing.differenceCents, -250)
    assert.deepEqual(falta.body.closing.differences, { CASH: -250 })
    assert.equal(falta.body.closing.note, 'Troco dado a mais na mesa 3')
    assert.match(falta.body.message, /Faltam R\$ 2,50/)

    await sale(A, staff, 'PIX')
    const id2 = (await current(staff)).body.shift.lastClosingId
    const sobra = await close(staff, id2, { PIX: TOTAL + 100 }, 'Cliente deixou gorjeta no Pix')
    assert.match(sobra.body.message, /Sobram R\$ 1,00/)

    await sale(A, staff, 'CASH')
    await sale(A, staff, 'PIX')
    const id3 = (await current(staff)).body.shift.lastClosingId
    const mix = await close(staff, id3, { CASH: TOTAL + 100, PIX: TOTAL - 100 }, 'Troquei Pix por dinheiro com um cliente')
    assert.equal(mix.body.closing.differenceCents, 0)
    assert.match(mix.body.message, /há diferença entre formas de pagamento/)
  })

  it('pagamento de turno já fechado não pode ser desfeito; o do turno aberto, sim', async () => {
    const closed = await sale(A, staff, 'CASH')
    const id = (await current(staff)).body.shift.lastClosingId
    assert.equal((await close(staff, id, { CASH: TOTAL })).status, 201)
    const refused = await h.adm(staff, 'POST', `/tabs/${closed.tabId}/payments/${closed.paymentId}/cancel`, { body: { reason: 'errei' } })
    // a comanda já está PAGA, então o aviso mais básico pode vir primeiro; em qualquer caso o pagamento continua aprovado
    assert.equal(refused.status, 409, JSON.stringify(refused.body))
    assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: closed.paymentId } })).status, 'APPROVED')

    // comanda ainda em cobrança com pagamento parcial no turno aberto: desfazer funciona
    const tabId = await payingTab(A, staff)
    const part = await pay(staff, tabId, 'CASH', 500)
    assert.equal(part.status, 201)
    const ok = await h.adm(staff, 'POST', `/tabs/${tabId}/payments/${part.body.payment.id}/cancel`, { body: { reason: 'errei o valor' } })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.changed, true)
    await h.adm(A, 'POST', `/tabs/${tabId}/cancel`, { body: { reason: 'teste' } })
  })

  it('pagamento aprovado numa comanda ainda em cobrança entra no caixa e, fechado o turno, fica travado', async () => {
    const tabId = await payingTab(A, staff)
    const part = await pay(staff, tabId, 'CASH', 700)
    assert.equal(part.status, 201)
    const s = (await current(A)).body.shift
    assert.equal(s.expectedTotalCents, 700)
    assert.equal((await close(A, s.lastClosingId, { CASH: 700 })).status, 201)
    const r = await h.adm(staff, 'POST', `/tabs/${tabId}/payments/${part.body.payment.id}/cancel`, { body: { reason: 'errei' } })
    assert.equal(r.status, 409, JSON.stringify(r.body))
    assert.equal(r.body.code, 'CASH_CLOSED')
    assert.match(r.body.error, /fechamento de caixa/)
    assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: part.body.payment.id } })).status, 'APPROVED')
  })

  it('o fechamento é um carimbo: o banco não deixa alterar nem apagar', async () => {
    const row = await h.db.cashClosing.findFirstOrThrow({ where: { companyId: A.id } })
    await assert.rejects(h.db.cashClosing.update({ where: { id: row.id }, data: { note: 'adulterado' } }))
    await assert.rejects(h.db.cashClosing.delete({ where: { id: row.id } }))
    await assert.rejects(h.db.$executeRaw`TRUNCATE cash_closings`)
    await assert.rejects(h.db.$executeRaw`UPDATE cash_closings SET "differenceCents" = 0`)
    // e as contas do próprio registro são conferidas pelo banco
    await assert.rejects(h.db.cashClosing.create({ data: { companyId: A.id, closedByName: 'x', expected: {}, counted: {}, differences: {}, expectedTotalCents: 100, countedTotalCents: 100, differenceCents: 5 } }))
    await assert.rejects(h.db.cashClosing.create({ data: { companyId: A.id, closedByName: 'x', expected: {}, counted: {}, differences: {}, expectedTotalCents: -1, countedTotalCents: 0, differenceCents: 1 } }))
  })

  it('empresas separadas: o caixa de uma não enxerga nem trava o da outra', async () => {
    const ownerB = B
    assert.equal((await current(ownerB)).body.shift.payments, 0)
    assert.equal((await h.adm(ownerB, 'GET', '/cash/closings')).body.closings.length, 0)
    await sale(B, staffB, 'CASH')
    const cur = (await current(staffB)).body.shift
    assert.equal(cur.payments, 1)
    assert.equal(cur.lastClosingId, null)
    // usar o id de fechamento da empresa A não funciona na B
    const aLast = (await h.adm(A, 'GET', '/cash/closings')).body.closings[0].id as string
    const r = await close(staffB, aLast, { CASH: TOTAL })
    assert.equal(r.status, 409)
    assert.equal(r.body.code, 'SHIFT_CHANGED')
    const ok = await close(staffB, null, { CASH: TOTAL })
    assert.equal(ok.status, 201, JSON.stringify(ok.body))
    assert.equal(ok.body.closing.closedByName, 'Bia Caixa')
    // o histórico de cada uma só tem o que é dela
    const a = (await h.adm(A, 'GET', '/cash/closings')).body.closings as { id: string }[]
    const b = (await h.adm(ownerB, 'GET', '/cash/closings')).body.closings as { id: string }[]
    assert.equal(b.length, 1)
    assert.ok(!a.some((x) => x.id === b[0]!.id))
    assert.ok(a.length >= 5)
  })
})
