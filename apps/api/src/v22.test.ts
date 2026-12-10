/**
 * Testes da v22: ordem, foto e ícone das categorias; banner acima de uma categoria; ordem dos blocos do Cardápio.
 * Postgres real.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { resolveLayout } from './lib/showcases.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'
const png = (size = 2000) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(size - 8)])

describe('v22: ordem dos blocos (função pura)', () => {
  it('vazio = fileiras primeiro, depois categorias; chave velha some; o que falta entra no fim', () => {
    assert.deepEqual(resolveLayout([], ['s1'], ['c1', 'c2']), [{ kind: 'showcase', id: 's1' }, { kind: 'category', id: 'c1' }, { kind: 'category', id: 'c2' }])
    assert.deepEqual(
      resolveLayout(['c:c2', 's:velha', 's:s1', 'c:c2'], ['s1', 's2'], ['c1', 'c2']),
      [{ kind: 'category', id: 'c2' }, { kind: 'showcase', id: 's1' }, { kind: 'showcase', id: 's2' }, { kind: 'category', id: 'c1' }],
    )
  })
})

describe('v22: Cardápio novo — Postgres real', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  const cat: Record<string, string> = {}

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('v22-a', { features: ['staff_panel'] })
    B = await h.mkCompany('v22-b', { features: ['staff_panel'] })
    for (const n of ['Lanches', 'Bebidas', 'Doces']) {
      const c = await h.adm(A, 'POST', '/categories', { body: { name: n } })
      assert.equal(c.status, 201, JSON.stringify(c.body))
      cat[n] = c.body.category.id
      const p = await h.adm(A, 'POST', '/products', { body: { name: `Item ${n}`, categoryId: cat[n], priceCents: 1000, prepMinMinutes: 5, prepMaxMinutes: 10, servesMin: 1, servesMax: 1 } })
      assert.equal(p.status, 201, JSON.stringify(p.body))
    }
  })
  after(async () => { await h?.close() })

  it('categoria nova entra no fim da fila; a ordem pode ser trocada e vale no painel e no cardápio do cliente', async () => {
    const l = await h.adm(A, 'GET', '/categories')
    assert.deepEqual(l.body.categories.map((c: { name: string }) => c.name), ['Lanches', 'Bebidas', 'Doces'])
    const ord = await h.adm(A, 'PUT', '/category-order', { body: { ids: [cat.Doces, cat.Lanches, cat.Bebidas] } })
    assert.equal(ord.status, 200, JSON.stringify(ord.body))
    const m = await h.t(A.slug, 'GET', '/api/tenant/menu')
    assert.deepEqual(m.body.categories.map((c: { name: string }) => c.name), ['Doces', 'Lanches', 'Bebidas'])
    // lista incompleta é recusada (nada some sem querer)
    const bad = await h.adm(A, 'PUT', '/category-order', { body: { ids: [cat.Doces, cat.Lanches] } })
    assert.equal(bad.status, 400)
  })

  it('ícone pronto e cor: grava, aparece no cardápio e recusa formato estranho', async () => {
    const ok = await h.adm(A, 'PATCH', `/categories/${cat.Doces}`, { body: { iconKey: 'cake-slice', iconTone: 'pink' } })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    const m = await h.t(A.slug, 'GET', '/api/tenant/menu')
    const d = m.body.categories.find((c: { id: string }) => c.id === cat.Doces)
    assert.equal(d.iconKey, 'cake-slice')
    assert.equal(d.iconTone, 'pink')
    assert.equal(d.imageUrl, null)
    const bad = await h.adm(A, 'PATCH', `/categories/${cat.Doces}`, { body: { iconKey: '<script>' } })
    assert.equal(bad.status, 400)
    const badTone = await h.adm(A, 'PATCH', `/categories/${cat.Doces}`, { body: { iconTone: 'neon' } })
    assert.equal(badTone.status, 400)
  })

  it('foto da categoria: sobe, troca, aparece só na empresa dona e some ao apagar', async () => {
    const up = await h.adm(A, 'PUT', `/categories/${cat.Lanches}/image`, { raw: png(), contentType: 'image/png' })
    assert.equal(up.status, 201, JSON.stringify(up.body))
    const first = up.body.category.imageUrl
    assert.match(first, /^\/api\/tenant\/media\/[a-f0-9]{32}\.png$/)
    const up2 = await h.adm(A, 'PUT', `/categories/${cat.Lanches}/image`, { raw: png(3000), contentType: 'image/png' })
    assert.equal(up2.status, 201)
    assert.notEqual(up2.body.category.imageUrl, first)
    const m = await h.t(A.slug, 'GET', '/api/tenant/menu')
    assert.equal(m.body.categories.find((c: { id: string }) => c.id === cat.Lanches).imageUrl, up2.body.category.imageUrl)
    // outra empresa não consegue mexer na categoria desta
    const other = await h.adm(B, 'PUT', `/categories/${cat.Lanches}/image`, { raw: png(), contentType: 'image/png' })
    assert.equal(other.status, 404)
    const del = await h.adm(A, 'DELETE', `/categories/${cat.Lanches}/image`)
    assert.equal(del.status, 200)
    assert.equal(del.body.category.imageUrl, null)
    // arquivo que não é imagem é recusado
    const txt = await h.adm(A, 'PUT', `/categories/${cat.Lanches}/image`, { raw: Buffer.from('oi, não sou imagem'), contentType: 'image/png' })
    assert.equal(txt.status, 415)
  })

  it('banner "entre as vitrines" preso acima de uma categoria; categoria de outra empresa é recusada', async () => {
    const mk = await h.adm(A, 'POST', '/vitrine/banners', { body: { placement: 'MENU_MID', title: 'Café da tarde', aboveCategoryId: cat.Bebidas } })
    assert.equal(mk.status, 201, JSON.stringify(mk.body))
    assert.equal(mk.body.banner.aboveCategoryId, cat.Bebidas)
    const m = await h.t(A.slug, 'GET', '/api/tenant/menu')
    assert.equal(m.body.banners.find((b: { id: string }) => b.id === mk.body.banner.id).aboveCategoryId, cat.Bebidas)
    const bCat = await h.adm(B, 'POST', '/categories', { body: { name: 'De outra casa' } })
    const bad = await h.adm(A, 'POST', '/vitrine/banners', { body: { placement: 'MENU_MID', title: 'Errado', aboveCategoryId: bCat.body.category.id } })
    assert.equal(bad.status, 400)
    // banner do topo nunca guarda categoria de âncora
    const top = await h.adm(A, 'POST', '/vitrine/banners', { body: { placement: 'MENU', title: 'Topo', aboveCategoryId: cat.Bebidas } })
    assert.equal(top.status, 201)
    assert.equal(top.body.banner.aboveCategoryId, null)
    // mudar a âncora pelo PATCH
    const mv = await h.adm(A, 'PATCH', `/vitrine/banners/${mk.body.banner.id}`, { body: { aboveCategoryId: cat.Doces } })
    assert.equal(mv.body.banner.aboveCategoryId, cat.Doces)
  })

  it('ordem dos blocos do Cardápio: salva, mistura fileiras e categorias, e reordena as categorias junto', async () => {
    const v = await h.adm(A, 'GET', '/vitrine')
    assert.equal(v.status, 200)
    const layout: string[] = v.body.layout
    assert.ok(layout.length >= 5, JSON.stringify(layout)) // 2 fileiras prontas + 3 categorias
    const cats = layout.filter((k) => k.startsWith('c:'))
    const shows = layout.filter((k) => k.startsWith('s:'))
    const next = [cats[2]!, shows[0]!, cats[0]!, ...shows.slice(1), cats[1]!]
    const put = await h.adm(A, 'PUT', '/vitrine/layout', { body: { layout: next } })
    assert.equal(put.status, 200, JSON.stringify(put.body))
    const v2 = await h.adm(A, 'GET', '/vitrine')
    assert.deepEqual(v2.body.layout, next)
    const l = await h.adm(A, 'GET', '/categories')
    assert.deepEqual(l.body.categories.map((c: { id: string }) => `c:${c.id}`), [cats[2], cats[0], cats[1]])
    // lista que não bate com o que existe é recusada
    const bad = await h.adm(A, 'PUT', '/vitrine/layout', { body: { layout: next.slice(1) } })
    assert.equal(bad.status, 400)
    // o cardápio público devolve a ordem só com o que o cliente vê (categorias com produto ativo)
    const m = await h.t(A.slug, 'GET', '/api/tenant/menu')
    const pubCats = m.body.layout.filter((x: { kind: string }) => x.kind === 'category').map((x: { id: string }) => `c:${x.id}`)
    assert.deepEqual(pubCats, [cats[2], cats[0], cats[1]])
  })

  it('apagar a categoria leva a foto junto e solta o banner preso nela (ele não some)', async () => {
    const c = await h.adm(A, 'POST', '/categories', { body: { name: 'Temporária' } })
    const id = c.body.category.id
    await h.adm(A, 'PUT', `/categories/${id}/image`, { raw: png(), contentType: 'image/png' })
    const b = await h.adm(A, 'POST', '/vitrine/banners', { body: { placement: 'MENU_MID', title: 'Preso', aboveCategoryId: id } })
    const del = await h.adm(A, 'DELETE', `/categories/${id}`)
    assert.equal(del.status, 200, JSON.stringify(del.body))
    const v = await h.adm(A, 'GET', '/vitrine')
    const still = v.body.banners.find((x: { id: string }) => x.id === b.body.banner.id)
    assert.ok(still)
    assert.equal(still.aboveCategoryId, null)
    const files = await h.db.storedFile.count({ where: { companyId: A.id, kind: 'CATEGORY_IMAGE', categoryId: id } })
    assert.equal(files, 0)
  })
})
