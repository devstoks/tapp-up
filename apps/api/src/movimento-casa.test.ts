/**
 * Testes do MOVIMENTO DA CASA (Visão geral): vendas, pessoas e mesas ocupadas, hora a hora e dia a dia, no fuso de São Paulo (UTC−3).
 * Os números são conferidos à mão, com uma comanda que atravessa a meia-noite local (cai em dois dias).
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'
const Z = (iso: string) => new Date(iso)

describe('movimento da casa (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let staff: Co
  let n = 0
  const flow = (c: Co, from?: string, to?: string) => h.adm(c, 'GET', `/reports/flow${from || to ? `?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}` : ''}`)

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('mov-a')
    B = await h.mkCompany('mov-b')
    staff = await h.mkStaff(A)
    const tableId = (await h.mkTable(A, '1')).id
    const seed = async (o: { open: string; end: string | null; party: number | null; status?: 'PAID' | 'CANCELED'; order?: [string, number, 'DELIVERED' | 'CANCELED'] }) => {
      const status = o.end ? (o.status ?? 'PAID') : 'OPEN'
      const tab = await h.db.tab.create({ data: { companyId: A.id, tableId, status, partySize: o.party, serviceFeeBps: 0, openedAt: Z(o.open), paidAt: status === 'PAID' ? Z(o.end!) : null, canceledAt: status === 'CANCELED' ? Z(o.end!) : null } })
      if (o.order) await h.db.order.create({ data: { companyId: A.id, tabId: tab.id, number: ++n, idempotencyKey: randomUUID(), totalCents: o.order[1], status: o.order[2], createdAt: Z(o.order[0]), canceledAt: o.order[2] === 'CANCELED' ? Z(o.order[0]) : null } })
    }
    // Dia 10/03/2026 em São Paulo vai de 10T03:00Z a 11T03:00Z.
    await seed({ open: '2026-03-10T14:20:00Z', end: '2026-03-10T16:10:00Z', party: 3, order: ['2026-03-10T14:25:00Z', 1000, 'DELIVERED'] }) // 11:20 → 13:10 local
    await seed({ open: '2026-03-10T15:05:00Z', end: '2026-03-10T15:30:00Z', party: 2, order: ['2026-03-10T15:10:00Z', 500, 'DELIVERED'] }) // 12:05 → 12:30
    await seed({ open: '2026-03-10T02:30:00Z', end: '2026-03-10T03:30:00Z', party: 4 }) // 09/03 23:30 → 10/03 00:30: atravessa a meia-noite
    await seed({ open: '2026-03-10T15:40:00Z', end: '2026-03-10T15:50:00Z', party: null, status: 'CANCELED', order: ['2026-03-10T15:41:00Z', 9999, 'CANCELED'] }) // cancelada: pedido não conta, mesa ocupou 12h
  })
  after(async () => { await h?.close() })

  it('exige login, só o dono vê e recusa período grande ou data ruim', async () => {
    assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/reports/flow')).status, 401)
    assert.equal((await flow(staff, '2026-03-10', '2026-03-10')).status, 403)
    assert.equal((await flow(A, '10/03/2026')).body.code, 'BAD_DATE')
    assert.equal((await flow(A, '2026-03-01', '2026-04-01')).body.code, 'RANGE_TOO_LONG') // 32 dias
    assert.equal((await flow(A, '2026-03-01', '2026-03-31')).status, 200) // 31 dias
  })

  it('um dia: 24 horas, com vendas, pessoas e mesas ocupadas conferidas à mão', async () => {
    const { body } = await flow(A, '2026-03-10', '2026-03-10')
    assert.equal(body.unit, 'hour')
    assert.equal(body.points.length, 24)
    const at = (hr: number) => body.points[hr]
    // 00h: só a comanda da meia-noite ainda aberta (abriu ontem: não conta pessoas de hoje).
    assert.deepEqual([at(0).occupied, at(0).people, at(0).tabsOpened, at(0).cents], [1, 0, 0, 0])
    // 11h: abre a comanda de 3 pessoas e entra o pedido de R$ 10,00.
    assert.deepEqual([at(11).occupied, at(11).people, at(11).tabsOpened, at(11).cents, at(11).orders], [1, 3, 1, 1000, 1])
    // 12h: a primeira segue aberta, abrem a segunda (2 pessoas) e a que será cancelada (sem nº de pessoas); o pedido cancelado não conta.
    assert.deepEqual([at(12).occupied, at(12).people, at(12).tabsOpened, at(12).cents, at(12).orders], [3, 2, 2, 500, 1])
    // 13h: só a primeira (fecha 13:10). 14h: ninguém.
    assert.equal(at(13).occupied, 1)
    assert.equal(at(14).occupied, 0)
  })

  it('vários dias: dia a dia, e a comanda da meia-noite aparece nos dois dias', async () => {
    const { body } = await flow(A, '2026-03-09', '2026-03-10')
    assert.equal(body.unit, 'day')
    assert.deepEqual(body.points.map((p: { key: string }) => p.key), ['2026-03-09', '2026-03-10'])
    assert.deepEqual([body.points[0].tabsOpened, body.points[0].people, body.points[0].occupied, body.points[0].cents], [1, 4, 1, 0])
    assert.deepEqual([body.points[1].tabsOpened, body.points[1].people, body.points[1].occupied, body.points[1].cents], [3, 5, 4, 1500])
  })

  it('outra empresa não enxerga estes números', async () => {
    const { body } = await flow(B, '2026-03-10', '2026-03-10')
    assert.equal(body.points.reduce((s: number, p: { tabsOpened: number; cents: number }) => s + p.tabsOpened + p.cents, 0), 0)
  })
})
