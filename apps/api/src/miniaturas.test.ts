/**
 * Miniaturas das fotos (v29): ?w= devolve a foto menor em WebP, feita uma vez, apagada junto com a foto.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import sharp from 'sharp'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('miniaturas das fotos', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let produto: string
  let url: string
  let original: Buffer

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('mini-a')
    B = await h.mkCompany('mini-b')
    produto = await h.mkProduct(A, await h.mkCategory(A))
    // Foto como a que o painel envia: 900 × 1600 (9:16), JPEG, com algum detalhe para não comprimir a nada.
    original = await sharp({ create: { width: 900, height: 1600, channels: 3, background: { r: 180, g: 90, b: 40 } } })
      .composite([{ input: Buffer.from(`<svg width="900" height="1600"><g fill="#fff">${Array.from({ length: 300 }, (_, i) => `<circle cx="${(i * 37) % 900}" cy="${(i * 53) % 1600}" r="${8 + (i % 20)}" opacity="0.${(i % 8) + 1}"/>`).join('')}</g></svg>`) }])
      .jpeg({ quality: 88 }).toBuffer()
    const up = await h.adm(A, 'POST', `/products/${produto}/photos`, { raw: original, contentType: 'image/jpeg' })
    assert.equal(up.status, 201, JSON.stringify(up.body))
    url = up.body.image?.url ?? up.body.images?.at(-1)?.url ?? up.body.product?.images?.at(-1)?.url
    assert.match(url, /^\/api\/tenant\/media\/[a-f0-9]{32}\.jpg$/)
  })
  after(async () => { await h?.close() })

  it('?w=320 devolve WebP com 320 px, bem menor que a original, e guardável por 1 ano', async () => {
    const r = await h.t(A.slug, 'GET', `${url}?w=320`)
    assert.equal(r.status, 200)
    assert.equal(r.headers['content-type'], 'image/webp')
    assert.match(String(r.headers['cache-control']), /max-age=31536000.*immutable/)
    const meta = await sharp(r.raw).metadata()
    assert.equal(meta.format, 'webp')
    assert.equal(meta.width, 320)
    assert.equal(meta.height, Math.round((1600 * 320) / 900))
    assert.ok(r.raw.length * 5 < original.length, `miniatura ${r.raw.length} B vs original ${original.length} B`)
  })

  it('feita uma vez só, mesmo com muitos celulares pedindo ao mesmo tempo', async () => {
    const all = await Promise.all(Array.from({ length: 12 }, () => h.t(A.slug, 'GET', `${url}?w=480`)))
    assert.ok(all.every((r) => r.status === 200 && r.headers['content-type'] === 'image/webp'))
    const sizes = new Set(all.map((r) => r.raw.length))
    assert.equal(sizes.size, 1, 'todos recebem o mesmo arquivo')
    const dir = join(h.cfg.uploadDir, A.id, '.thumbs')
    const files = readdirSync(dir)
    assert.ok(files.some((f) => f.endsWith('.w480.webp')))
    assert.ok(!files.some((f) => f.endsWith('.tmp')), 'nenhum temporário sobrando')
  })

  it('foto menor que o tamanho pedido não é aumentada', async () => {
    const r = await h.t(A.slug, 'GET', `${url}?w=1080`)
    assert.equal((await sharp(r.raw).metadata()).width, 900)
  })

  it('sem ?w, ou largura fora da lista, manda a original (ninguém enche o disco pedindo mil tamanhos)', async () => {
    for (const q of ['', '?w=999', '?w=abc', '?w=320.5']) {
      const r = await h.t(A.slug, 'GET', `${url}${q}`)
      assert.equal(r.status, 200, q)
      assert.equal(r.headers['content-type'], 'image/jpeg', q)
      assert.equal(r.raw.length, original.length, q)
    }
    const files = readdirSync(join(h.cfg.uploadDir, A.id, '.thumbs'))
    assert.ok(files.every((f) => /\.w(160|320|480|1080)\.webp$/.test(f)))
  })

  it('outra empresa não acha a foto, nem a miniatura; foto inexistente dá 404', async () => {
    assert.equal((await h.t(B.slug, 'GET', `${url}?w=320`)).status, 404)
    assert.equal((await h.t(A.slug, 'GET', `/api/tenant/media/${'0'.repeat(32)}.jpg?w=320`)).status, 404)
    assert.ok(!existsSync(join(h.cfg.uploadDir, B.id, '.thumbs')), 'nada foi gerado na pasta da outra empresa')
  })

  it('apagar o produto apaga a foto e as miniaturas', async () => {
    const name = url.split('/').pop()!.split('.')[0]!
    const dir = join(h.cfg.uploadDir, A.id, '.thumbs')
    assert.ok(readdirSync(dir).some((f) => f.startsWith(name)))
    assert.equal((await h.adm(A, 'DELETE', `/products/${produto}`)).status, 200)
    assert.ok(!readdirSync(dir).some((f) => f.startsWith(name)), 'miniaturas apagadas')
    assert.equal((await h.t(A.slug, 'GET', `${url}?w=320`)).status, 404)
  })
})
