/**
 * Testes da v21: a prévia do celular na Vitrine do painel usa a foto da loja (a mesma que o Início do cliente mostra quando não há banner).
 * Postgres real.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'
const png = (size = 2000) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(size - 8)])

describe('v21: Vitrine entrega a foto da loja para a prévia — Postgres real', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('v21-a', { features: ['staff_panel'] })
    B = await h.mkCompany('v21-b', { features: ['staff_panel'] })
  })
  after(async () => { await h?.close() })

  it('sem foto cadastrada, storeBannerUrl vem nulo (o Início cai na cor da loja)', async () => {
    const r = await h.adm(A, 'GET', '/vitrine')
    assert.equal(r.status, 200)
    assert.equal(r.body.storeBannerUrl, null)
  })

  it('com a foto da loja, vem o mesmo endereço que o cardápio do cliente usa, e só para a empresa dona', async () => {
    const up = await h.adm(A, 'POST', '/brand/banner', { raw: png(), contentType: 'image/png' })
    assert.equal(up.status, 201, JSON.stringify(up.body))
    const v = await h.adm(A, 'GET', '/vitrine')
    assert.match(v.body.storeBannerUrl, /^\/api\/tenant\/media\/[a-f0-9]{32}\.png$/)
    const m = await h.t(A.slug, 'GET', '/api/tenant/menu')
    assert.equal(v.body.storeBannerUrl, m.body.company.bannerUrl)
    // outra empresa não enxerga a foto desta
    const other = await h.adm(B, 'GET', '/vitrine')
    assert.equal(other.body.storeBannerUrl, null)
  })

  it('a resposta continua trazendo tudo o que a Vitrine já usava (tema, regras, banners, vitrines, produtos, categorias)', async () => {
    const r = await h.adm(A, 'GET', '/vitrine')
    for (const k of ['theme', 'rules', 'banners', 'showcases', 'products', 'categories']) assert.ok(k in r.body, `faltou ${k}`)
    assert.equal(r.body.theme, 'DARK')
  })
})
