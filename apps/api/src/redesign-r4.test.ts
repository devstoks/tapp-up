/**
 * Testes da R4 do redesign (Vitrine): banner só com imagem, descrição do produto na Vitrine e carrossel do Clube
 * (escolher imagem já cadastrada, enviar nova com cota, ordenar, tirar, e o que o cliente recebe no /menu).
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { companyDir } from './lib/files.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'
const png = (size = 2000) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(size - 8)])

describe('R4: Vitrine — banner sem texto, descrição na prévia e carrossel do Clube (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co // com fidelidade
  let B: Co // sem
  let cat: string
  let prod: string
  let photoUrl: string

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('r4-a', { features: ['loyalty'] })
    B = await h.mkCompany('r4-b')
    cat = await h.mkCategory(A)
    prod = await h.mkProduct(A, cat, { description: 'Espresso com leite vaporizado e cacau.' })
    photoUrl = (await h.adm(A, 'POST', `/products/${prod}/photos`, { raw: png(), contentType: 'image/png' })).body.image.url as string
  })
  after(async () => { await h?.close?.() })

  const menu = async (c: Co = A) => (await h.t(c.slug, 'GET', '/api/tenant/menu')).body
  const club = async (c: Co = A) => (await h.adm(c, 'GET', '/vitrine/club')).body
  const put = (data: Buffer, type = 'image/png', c: Co = A) => h.adm(c, 'PUT', '/vitrine/club/image', { raw: data, contentType: type })

  it('banner: pode ser só a imagem (sem título, texto nem botão), e o título pode ser apagado depois', async () => {
    const r = await h.adm(A, 'POST', '/vitrine/banners', { body: { placement: 'MENU' } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.banner.title, '')
    assert.equal(r.body.banner.text, null)
    assert.equal(r.body.banner.action, 'NONE')
    const withTitle = await h.adm(A, 'POST', '/vitrine/banners', { body: { placement: 'MENU', title: '  Combo  ', text: 'Café + bolo' } })
    assert.equal(withTitle.body.banner.title, 'Combo')
    const cleared = await h.adm(A, 'PATCH', `/vitrine/banners/${withTitle.body.banner.id}`, { body: { title: '', text: '' } })
    assert.equal(cleared.status, 200)
    assert.equal(cleared.body.banner.title, '')
    assert.equal(cleared.body.banner.text, null)
    assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { placement: 'MENU', title: 'x'.repeat(61) } })).status, 400) // o limite de tamanho continua
  })

  it('banner: editar só um campo não mexe nos outros (título, botão e "no ar" ficam como estavam)', async () => {
    const prodId = prod
    const b = await h.adm(A, 'POST', '/vitrine/banners', { body: { placement: 'MENU', title: 'Promo', ctaLabel: 'Pedir', action: 'PRODUCT', productId: prodId, active: false } })
    assert.equal(b.status, 201, JSON.stringify(b.body))
    const r = await h.adm(A, 'PATCH', `/vitrine/banners/${b.body.banner.id}`, { body: { startsOn: '2030-01-01' } })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.banner.title, 'Promo')
    assert.equal(r.body.banner.action, 'PRODUCT')
    assert.equal(r.body.banner.productId, prodId)
    assert.equal(r.body.banner.active, false)
    assert.equal(r.body.banner.ctaLabel, 'Pedir')
  })

  it('vitrine: os produtos trazem descrição, preparo e porções (a prévia mostra o mesmo que o cliente)', async () => {
    const p = (await h.adm(A, 'GET', '/vitrine')).body.products.find((x: any) => x.id === prod)
    assert.equal(p.description, 'Espresso com leite vaporizado e cacau.')
    assert.deepEqual(p.prep, { min: 5, max: 10 })
    assert.deepEqual(p.serves, { min: 1, max: 1 })
  })

  it('clube: começa vazio e a biblioteca oferece o que a casa já tem (foto do produto), com o espaço usado e o total', async () => {
    const c = await club()
    assert.deepEqual(c.images, [])
    assert.equal(c.max, 8)
    assert.ok(c.library.some((f: any) => f.url === photoUrl && f.label === 'Cappuccino'))
    assert.ok(c.storage.usedBytes > 0 && c.storage.quotaBytes >= 100 * 1024 * 1024)
  })

  it('clube: escolher imagem já cadastrada não gasta espaço, não repete e some da biblioteca', async () => {
    const before = (await club()).storage.usedBytes
    const fileId = (await club()).library.find((f: any) => f.url === photoUrl).fileId
    const r = await h.adm(A, 'POST', '/vitrine/club/pick', { body: { fileId } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.images.length, 1)
    assert.equal(r.body.images[0].owned, false)
    assert.ok(!r.body.library.some((f: any) => f.fileId === fileId))
    assert.equal(r.body.storage.usedBytes, before)
    assert.equal((await h.adm(A, 'POST', '/vitrine/club/pick', { body: { fileId } })).status, 409)
    assert.equal((await h.adm(A, 'POST', '/vitrine/club/pick', { body: { fileId: '00000000-0000-4000-8000-000000000000' } })).status, 404)
    assert.equal((await h.adm(B, 'POST', '/vitrine/club/pick', { body: { fileId } })).status, 404) // arquivo de outra empresa
  })

  it('clube: enviar imagem nova gasta espaço, valida o tipo e fica em segundo na ordem', async () => {
    assert.equal((await put(Buffer.from('<html>oi</html>'.repeat(5)))).status, 415)
    assert.equal((await put(png(), 'image/svg+xml')).status, 415)
    const before = (await club()).storage.usedBytes
    const r = await put(png(5000))
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.images.length, 2)
    assert.equal(r.body.images[1].owned, true)
    assert.equal(r.body.images[1].bytes, 5000)
    assert.equal(r.body.storage.usedBytes, before + 5000)
    assert.equal(r.body.images[1].label, 'Enviada para o Clube')
  })

  it('clube: a ordem vale para o cliente (/menu) e precisa vir completa', async () => {
    const imgs = (await club()).images as { id: string; url: string }[]
    const [a, b] = imgs
    assert.deepEqual((await menu()).company.clubImages, [a!.url, b!.url])
    assert.equal((await h.adm(A, 'PUT', '/vitrine/club/order', { body: { ids: [a!.id] } })).status, 400) // faltou uma
    assert.equal((await h.adm(A, 'PUT', '/vitrine/club/order', { body: { ids: [a!.id, a!.id] } })).status, 400)
    const r = await h.adm(A, 'PUT', '/vitrine/club/order', { body: { ids: [b!.id, a!.id] } })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual(r.body.images.map((x: any) => x.id), [b!.id, a!.id])
    assert.deepEqual((await menu()).company.clubImages, [b!.url, a!.url])
  })

  it('clube: sem o recurso de fidelidade o cliente não recebe imagens, e uma empresa não alcança a vitrine da outra', async () => {
    assert.deepEqual((await menu(B)).company.clubImages, [])
    assert.deepEqual((await club(B)).images, [])
    const own = (await club()).images[0]
    assert.equal((await h.adm(B, 'DELETE', `/vitrine/club/${own.id}`)).status, 404)
  })

  it('clube: tirar a imagem ENVIADA apaga o arquivo e devolve o espaço; tirar a que a casa já tinha só a tira do carrossel', async () => {
    const c0 = await club()
    const sent = c0.images.find((x: any) => x.owned)
    const file = sent.url.split('/').pop()!
    assert.ok(existsSync(join(companyDir(h.cfg, A.id), file)))
    const r = await h.adm(A, 'DELETE', `/vitrine/club/${sent.id}`)
    assert.equal(r.status, 200)
    assert.equal(r.body.images.length, 1)
    assert.equal(r.body.storage.usedBytes, c0.storage.usedBytes - 5000)
    assert.ok(!existsSync(join(companyDir(h.cfg, A.id), file)), 'o arquivo saiu do disco')

    const picked = r.body.images[0]
    const r2 = await h.adm(A, 'DELETE', `/vitrine/club/${picked.id}`)
    assert.equal(r2.body.images.length, 0)
    assert.equal((await h.t(A.slug, 'GET', photoUrl)).status, 200, 'a foto do produto continua no ar')
    assert.ok(r2.body.library.some((f: any) => f.url === photoUrl), 'e volta para a biblioteca')
  })

  it('clube: apagar a foto do produto tira a imagem do carrossel junto', async () => {
    const fileId = (await club()).library.find((f: any) => f.url === photoUrl).fileId
    await h.adm(A, 'POST', '/vitrine/club/pick', { body: { fileId } })
    assert.equal((await club()).images.length, 1)
    await h.db.storedFile.delete({ where: { id: fileId } })
    assert.equal((await club()).images.length, 0)
  })

  it('clube: no máximo 8 imagens, e a cota de espaço barra o envio (nada fica pela metade)', async () => {
    for (let i = 0; i < 8; i++) assert.equal((await put(png(3000 + i))).status, 201)
    const full = await put(png())
    assert.equal(full.status, 400)
    assert.equal(full.body.code, 'LIMIT')
    for (const x of (await club()).images) await h.adm(A, 'DELETE', `/vitrine/club/${x.id}`)

    await h.db.company.update({ where: { id: A.id }, data: { storageQuotaMb: 1 } })
    h.ctx.tenants.invalidate() // a cota vem do cadastro da empresa, que fica guardado por alguns segundos
    const used = (await club()).storage.usedBytes
    const over = await put(png(1_500_000))
    assert.equal(over.status, 409, `usado ${used}: ${JSON.stringify(over.body)}`)
    assert.equal(over.body.code, 'QUOTA_EXCEEDED')
    assert.equal((await club()).images.length, 0)
    assert.equal(await h.db.storedFile.count({ where: { companyId: A.id, kind: 'LOYALTY_IMAGE' } }), 0)
  })
})
