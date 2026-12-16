/**
 * Empresas → Gerar empresas de teste (clonar) e Apagar várias de uma vez.
 * Garante: o clone sai com o cardápio, as fotos e as mesas pedidas; a base não muda; os clones aparecem com a etiqueta
 * de teste e não contam na visão geral; apagar tira do ar e some das listas (empresa de verdade exige digitar APAGAR).
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL

describe('empresas de teste (clonar, gerar, apagar)', { skip: !adminUrl && 'defina TEST_DATABASE_URL' }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  const panel = (method: string, path: string, body?: unknown) => h.call(method, `/api/platform/companies${path}`, { cookie: h.panel, ...(body === undefined ? {} : { body }) })

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('base-real', { features: ['waiter_bell', 'staff_panel', 'stock'] })
    const cat = await h.mkCategory(A, 'Lanches')
    const p = await h.mkProduct(A, cat, { name: 'X-Salada', priceCents: 2200 })
    const { writeImage } = await import('./lib/files.js')
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 2)])
    const fn = await writeImage(h.cfg, A.id, png, 'png')
    await h.db.storedFile.create({ data: { companyId: A.id, kind: 'PRODUCT_IMAGE', fileName: fn, mime: 'image/png', bytes: png.length, productId: p } })
    for (let i = 1; i <= 3; i++) await h.mkTable(A, String(i))
  })
  after(async () => { await h?.close() })

  it('gera várias empresas com números de mesas diferentes, a partir da base', async () => {
    const r = await panel('POST', `/${A.id}/clone`, { mesas: [2, 5, 9] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.deepEqual(r.body.companies.map((c: any) => c.slug), ['base-real-t-1', 'base-real-t-2', 'base-real-t-3'])
    for (const [i, c] of r.body.companies.entries()) {
      const co = await h.db.company.findUniqueOrThrow({ where: { id: c.id } })
      assert.equal(co.isClone, true)
      assert.equal(co.cloneOfId, A.id)
      assert.equal(co.status, 'ACTIVE')
      assert.equal(co.basePriceCents, 0)
      assert.equal(await h.db.cafeTable.count({ where: { companyId: c.id } }), [2, 5, 9][i])
      assert.equal(await h.db.product.count({ where: { companyId: c.id, name: 'X-Salada' } }), 1)
      assert.equal(await h.db.storedFile.count({ where: { companyId: c.id, kind: 'PRODUCT_IMAGE' } }), 1)
      // a mesa abre como na casa de verdade (o clone não é a cópia do robô) e o estoque não vem junto
      assert.equal(await h.db.companyFeature.count({ where: { companyId: c.id, featureKey: 'stock' } }), 0)
    }
    // o cardápio do clone está no ar
    const menu = await h.t('base-real-t-2', 'GET', '/api/tenant/menu')
    assert.equal(menu.status, 200)
    // a base não mudou
    assert.equal(await h.db.cafeTable.count({ where: { companyId: A.id } }), 3)
    // gerar de novo continua a numeração
    const r2 = await panel('POST', `/${A.id}/clone`, { mesas: [4], prefixo: 'base-real-t' })
    assert.equal(r2.body.companies[0].slug, 'base-real-t-4')
  })

  it('lista com a etiqueta de teste, filtra, e a visão geral não conta os clones', async () => {
    const all = (await panel('GET', '')).body.companies
    const clones = all.filter((c: any) => c.isClone)
    assert.equal(clones.length, 4)
    assert.equal(clones[0].cloneOf.id, A.id)
    assert.equal((await panel('GET', '?kind=clones')).body.companies.length, 4)
    assert.ok((await panel('GET', '?kind=real')).body.companies.every((c: any) => !c.isClone))
    const ov = await h.call('GET', '/api/platform/overview', { cookie: h.panel })
    const total = Object.values(ov.body.counts as Record<string, number>).reduce((n, v) => n + v, 0)
    assert.equal(total, all.length - 4)
    // os clones podem ser escolhidos no robô de carga
    const testaveis = (await h.call('GET', '/api/platform/load-tests/companies', { cookie: h.panel })).body.companies
    assert.equal(testaveis.filter((c: any) => c.isClone).length, 4)
  })

  it('valida: no máximo 30 de uma vez, mesas entre 1 e 300', async () => {
    assert.equal((await panel('POST', `/${A.id}/clone`, { mesas: Array(31).fill(2) })).status, 400)
    assert.equal((await panel('POST', `/${A.id}/clone`, { mesas: [0] })).status, 400)
    assert.equal((await panel('POST', `/${A.id}/clone`, { mesas: [301] })).status, 400)
  })

  it('apaga várias de uma vez: sai do ar e some das listas; empresa de verdade pede APAGAR', async () => {
    const clones = (await panel('GET', '?kind=clones')).body.companies as { id: string; slug: string }[]
    const r = await panel('POST', '/archive', { ids: clones.slice(0, 3).map((c) => c.id) })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.apagadas, 3)
    assert.equal((await panel('GET', '?kind=clones')).body.companies.length, 1)
    assert.equal((await h.t(clones[0]!.slug, 'GET', '/api/tenant/menu')).status === 200, false)
    const co = await h.db.company.findUniqueOrThrow({ where: { id: clones[0]!.id } })
    assert.equal(co.status, 'CANCELED')
    assert.ok(co.archivedAt)
    // apagar de novo: já não está na lista
    assert.equal((await panel('POST', '/archive', { ids: [clones[0]!.id] })).status, 404)
    // misturando uma de verdade: precisa digitar APAGAR
    const mix = [clones[3]!.id, A.id]
    const sem = await panel('POST', '/archive', { ids: mix })
    assert.equal(sem.status, 400)
    assert.equal(sem.body.code, 'CONFIRM_REQUIRED')
    assert.equal((await panel('POST', '/archive', { ids: mix, confirmacao: 'APAGAR' })).status, 200)
    assert.equal((await panel('GET', '')).body.companies.some((c: any) => c.id === A.id), false)
    // o endereço continua reservado
    assert.equal((await panel('POST', '', { name: 'Outra', slug: 'base-real' })).status === 201, false)
  })
})
