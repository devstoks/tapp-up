/**
 * Testes da R3 do redesign: planilha .xlsx dos Relatórios (só o que foi marcado), indicadores extras e filtros/paginação das Avaliações.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { buildXlsx } from './lib/xlsx.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

/** Abre o .xlsx (zip) e devolve nome → texto de cada arquivo interno. */
function unzip(buf: Buffer): Record<string, string> {
  const out: Record<string, string> = {}
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  assert.ok(eocd >= 0, 'não é um zip')
  const n = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  for (let i = 0; i < n; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50)
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8')
    const lnlen = buf.readUInt16LE(off + 26), lelen = buf.readUInt16LE(off + 28)
    const data = buf.subarray(off + 30 + lnlen + lelen, off + 30 + lnlen + lelen + csize)
    assert.equal(method, 8)
    out[name] = inflateRawSync(data).toString('utf8')
    p += 46 + nlen + elen + clen
  }
  return out
}
const sheetNamesOf = (z: Record<string, string>) => [...z['xl/workbook.xml']!.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]!)

describe('gerador de .xlsx', () => {
  it('abas, estilos, texto nunca vira fórmula e nome de aba repetido ganha número', () => {
    const z = unzip(buildXlsx([
      { name: 'Resumo', header: ['A', 'B'], rows: [['=1+1', { money: 1250 }], ['x & <y>', { pct: 0.25 }], [3, 2.5]] },
      { name: 'Resumo', header: ['C'], rows: [] },
      { name: 'Bad:/?*[]name', header: ['D'], rows: [] },
    ]))
    assert.deepEqual(sheetNamesOf(z), ['Resumo', 'Resumo 2', 'Bad name'])
    const s1 = z['xl/worksheets/sheet1.xml']!
    assert.match(s1, /<c r="A2" t="inlineStr"><is><t xml:space="preserve">=1\+1<\/t>/) // texto, não <f>
    assert.ok(!s1.includes('<f>'))
    assert.match(s1, /<c r="B2" s="2"><v>12\.50<\/v>/)
    assert.match(s1, /x &amp; &lt;y&gt;/)
    assert.match(s1, /<c r="B3" s="4"><v>0\.25<\/v>/)
    assert.match(s1, /<c r="A4" s="3"><v>3<\/v>/)
    assert.match(s1, /<c r="B4" s="5"><v>2\.5<\/v>/)
  })
})

describe('R3: relatórios em .xlsx, extras e avaliações (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let staff: Co
  let tableId: string
  let n = 0
  const tabIds: string[] = []

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('r3-a', { features: ['reviews', 'stock'] })
    B = await h.mkCompany('r3-b') // sem recursos
    staff = await h.mkStaff(A)
    tableId = (await h.mkTable(A, '7')).id
    // 12 comandas pagas em 10/03/2026 (meio-dia local = 15:00Z), cada uma com 1 pedido e 1 avaliação (notas 5,5,5,5,5,4,4,3,2,1 + 2 sem comentário)
    const notes: [number, string | null][] = [[5, 'Café maravilhoso'], [5, 'Atendimento rápido'], [5, null], [5, 'Ótimo ambiente'], [5, 'Voltarei'], [4, 'Bom, mas demorou'], [4, null], [3, 'Razoável'], [2, 'Frio'], [1, 'Péssimo'], [5, 'Croissant perfeito'], [4, 'Legal']]
    for (const [i, [rating, comment]] of notes.entries()) {
      const tab = await h.db.tab.create({ data: { companyId: A.id, tableId, status: 'PAID', partySize: 2, serviceFeeBps: 1000, paidAt: new Date('2026-03-10T15:00:00Z') } })
      tabIds.push(tab.id)
      const order = await h.db.order.create({ data: { companyId: A.id, tabId: tab.id, number: ++n, idempotencyKey: randomUUID(), totalCents: 1000, status: 'DELIVERED', createdAt: new Date('2026-03-10T15:00:00Z') } })
      await h.db.orderItem.createMany({ data: [{ companyId: A.id, orderId: order.id, name: i === 10 ? 'Croissant' : 'Cappuccino', quantity: 2, unitPriceCents: 500 }] })
      await h.db.payment.create({ data: { companyId: A.id, tabId: tab.id, method: 'PIX', status: 'APPROVED', amountCents: 1100, idempotencyKey: randomUUID(), approvedAt: new Date('2026-03-10T15:00:00Z') } })
      await h.db.review.create({ data: { companyId: A.id, tabId: tab.id, rating, comment, createdAt: new Date(Date.now() - i * 3_600_000) } })
    }
    await h.db.loyaltyCustomer.create({ data: { companyId: A.id, name: 'Ana', phone: '21999990001', consentVersion: 'v1', createdAt: new Date('2026-03-10T15:00:00Z') } })
    await h.db.loyaltyCustomer.create({ data: { companyId: A.id, name: 'Beto', phone: '21999990002', consentVersion: 'v1', createdAt: new Date('2026-01-01T15:00:00Z') } })
    const si = await h.db.stockItem.create({ data: { companyId: A.id, name: 'Café em grão', unit: 'G' } })
    await h.db.stockMovement.create({ data: { companyId: A.id, itemId: si.id, kind: 'ENTRY', qty: 5000, createdByName: 'Dono', createdAt: new Date('2026-03-10T15:00:00Z') } })
    await h.db.stockMovement.create({ data: { companyId: A.id, itemId: si.id, kind: 'LOSS', qty: -100, note: 'Quebrou', createdAt: new Date('2026-03-10T16:00:00Z') } })
  })
  after(async () => { await h?.close?.() })

  const xlsx = (c: Co, items: string, from = '2026-03-10', to = '2026-03-10') => h.adm(c, 'GET', `/reports/export-xlsx?${new URLSearchParams({ items, from, to })}`)

  it('extras: fidelizados, total vendido, reposições (só entrada) e notas do período', async () => {
    const e = (await h.adm(A, 'GET', '/reports/extras?from=2026-03-10&to=2026-03-10')).body
    assert.deepEqual(e.loyalty, { total: 2, newInPeriod: 1 })
    assert.deepEqual(e.products, { totalUnits: 24, distinct: 2 })
    assert.deepEqual(e.restocks, { count: 1 }) // a perda não é reposição
    assert.equal(e.reviews.byDay.length, 1)
  })

  it('extras: casa sem estoque não recebe reposições (null)', async () => {
    assert.equal((await h.adm(B, 'GET', '/reports/extras')).body.restocks, null)
  })

  it('xlsx: só o dono baixa; exige login; itens são conferidos', async () => {
    assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/reports/export-xlsx?items=faturamento')).status, 401)
    assert.equal((await xlsx(staff, 'faturamento')).status, 403)
    assert.equal((await h.adm(A, 'GET', '/reports/export-xlsx')).status, 400)
    assert.equal((await xlsx(A, 'faturamento,voo')).body.code, 'BAD_ITEM')
    assert.equal((await xlsx(A, 'faturamento', '2026-03-12', '2026-03-10')).body.code, 'BAD_RANGE')
  })

  it('xlsx: cabeçalhos, e só as abas dos indicadores marcados, com os números da tela', async () => {
    const res = await xlsx(A, 'faturamento,fatDia,pagamentos,maisPedidos,distribuicao')
    assert.equal(res.status, 200)
    assert.equal(res.headers['content-type'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    assert.match(String(res.headers['content-disposition']), /relatorio_2026-03-10\.xlsx/)
    assert.equal(res.headers['cache-control'], 'no-store')
    const z = unzip(res.raw)
    assert.deepEqual(sheetNamesOf(z), ['Resumo', 'Faturamento por dia', 'Formas de pagamento', 'Mais pedidos', 'Notas das avaliações'])
    // 12 comandas × (R$10,00 + 10% = R$11,00) = R$132,00; só os indicadores marcados entram no Resumo
    const resumo = z['xl/worksheets/sheet1.xml']!
    assert.match(resumo, /Faturamento<\/t>.*?<v>132\.00<\/v>/)
    assert.match(resumo, /Comandas pagas/)
    assert.ok(!resumo.includes('Ticket médio por pessoa'))
    assert.ok(!resumo.includes('Clientes fidelizados'))
    assert.match(z['xl/worksheets/sheet4.xml']!, /Cappuccino.*?<v>22<\/v>/) // 11 pedidos × 2
  })

  it('xlsx: reposições só aparecem com estoque; sem o recurso o item é ignorado', async () => {
    const com = unzip((await xlsx(A, 'reposicoes,fidelizados')).raw)
    assert.deepEqual(sheetNamesOf(com), ['Resumo', 'Reposições de estoque'])
    assert.match(com['xl/worksheets/sheet2.xml']!, /Café em grão/)
    assert.match(com['xl/worksheets/sheet1.xml']!, /Clientes fidelizados \(total\)/)
    const sem = unzip((await xlsx(B, 'reposicoes')).raw)
    assert.deepEqual(sheetNamesOf(sem), ['Resumo'])
    assert.match(sem['xl/worksheets/sheet1.xml']!, /Nada para mostrar/)
  })

  const rev = (q: Record<string, string> = {}) => h.adm(A, 'GET', `/reviews?${new URLSearchParams(q)}`)

  it('avaliações: página 1 tem 10, página 2 tem o resto, com o produto da mesa', async () => {
    const p1 = (await rev()).body
    assert.equal(p1.summary.count, 12)
    assert.equal(p1.summary.withComment, 10)
    assert.deepEqual(p1.page, { number: 1, size: 10, total: 12, pages: 2 })
    assert.equal(p1.reviews.length, 10)
    assert.deepEqual(p1.reviews[0].items, ['Cappuccino'])
    assert.equal(p1.reviews[0].tableNumber, '7')
    const p2 = (await rev({ page: '2' })).body
    assert.equal(p2.reviews.length, 2)
  })

  it('avaliações: filtro por nota e só com comentário; o resumo não muda com a nota', async () => {
    const five = (await rev({ rating: '5' })).body
    assert.equal(five.page.total, 6)
    assert.ok(five.reviews.every((x: any) => x.rating === 5))
    assert.equal(five.summary.count, 12) // as abas mostram contagens da base, não do filtro
    const c = (await rev({ comment: '1' })).body
    assert.equal(c.page.total, 10)
    assert.ok(c.reviews.every((x: any) => x.comment))
  })

  it('avaliações: busca no comentário, no item do pedido e no número da mesa; período', async () => {
    assert.equal((await rev({ q: 'frio' })).body.page.total, 1)
    assert.equal((await rev({ q: 'croissant' })).body.page.total, 1) // pelo comentário OU pelo item: a mesma comanda
    assert.equal((await rev({ q: 'Cappuccino' })).body.page.total, 11)
    assert.equal((await rev({ q: '7' })).body.page.total, 12)
    assert.equal((await rev({ days: '30' })).body.summary.count, 12)
    await h.db.review.updateMany({ where: { companyId: A.id, comment: 'Legal' }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } })
    const old = (await rev({ days: '30' })).body
    assert.equal(old.summary.count, 11) // a de 40 dias atrás saiu do período
    assert.equal(old.summary.distribution['4'], 2)
    assert.equal((await rev()).body.summary.count, 12) // sem período = todas
    assert.equal((await rev({ rating: '9' })).status, 400)
  })

  it('avaliações: continuam só do dono e de quem tem o recurso', async () => {
    assert.equal((await h.adm(B, 'GET', '/reviews')).status, 404)
  })
})
