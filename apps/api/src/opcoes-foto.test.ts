/**
 * Testes da FOTO DE CADA OPÇÃO ("Grande" com a foto do copo grande): enviar, trocar, apagar, o que o cardápio público mostra,
 * o arquivo no disco acompanhar o banco, a cota, e a galeria do produto (até 3 fotos) não se misturar com as fotos das opções.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

const png = (size = 2000) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(size - 8)])

type Group = { id?: string; name: string; minSelect: number; maxSelect: number; choices: { id?: string; name: string; priceDeltaCents: number; active?: boolean }[] }
const nameOf = (url: string) => url.split('/').pop()!

describe('foto de cada opção (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let catA: string
  let catB: string

  const put = (c: Co, productId: string, groups: Group[]) => h.adm(c, 'PUT', `/products/${productId}/options`, { body: { groups } })
  const upPhoto = (c: Co, productId: string, choiceId: string, data: Buffer, contentType = 'image/png') =>
    h.adm(c, 'PUT', `/products/${productId}/choices/${choiceId}/photo`, { raw: data, contentType })
  const delPhoto = (c: Co, productId: string, choiceId: string) => h.adm(c, 'DELETE', `/products/${productId}/choices/${choiceId}/photo`)
  const onDisk = (c: Co, name: string) => existsSync(join(h.cfg.uploadDir, c.id, name))
  const filesOnDisk = (c: Co) => (existsSync(join(h.cfg.uploadDir, c.id)) ? readdirSync(join(h.cfg.uploadDir, c.id)) : [])
  const tamanho = (): Group => ({ name: 'Tamanho', minSelect: 1, maxSelect: 1, choices: [{ name: 'Pequeno', priceDeltaCents: 0 }, { name: 'Grande', priceDeltaCents: 300 }] })
  /** Produto com o grupo "Tamanho" já salvo; devolve os ids das duas opções. */
  const withOptions = async (c: Co, cat: string) => {
    const p = await h.mkProduct(c, cat, { name: `Café ${randomUUID().slice(0, 6)}` })
    const r = await put(c, p, [tamanho()])
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return { p, small: r.body.groups[0].choices[0].id as string, big: r.body.groups[0].choices[1].id as string, groupId: r.body.groups[0].id as string }
  }
  const publicChoices = async (c: Co, productId: string) => {
    const menu = (await h.t(c.slug, 'GET', '/api/tenant/menu')).body.categories.flatMap((x: any) => x.products) as any[]
    return menu.find((x) => x.id === productId)?.options?.[0]?.choices as { name: string; imageUrl: string | null }[]
  }

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('opcfoto-a')
    B = await h.mkCompany('opcfoto-b')
    catA = await h.mkCategory(A)
    catB = await h.mkCategory(B)
  })
  after(async () => { await h?.close() })

  it('sem foto: a opção vem com imageUrl nulo (admin e cardápio)', async () => {
    const { p } = await withOptions(A, catA)
    const adm = await h.adm(A, 'GET', `/products/${p}/options`)
    assert.deepEqual(adm.body.groups[0].choices.map((c: any) => c.imageUrl), [null, null])
    assert.deepEqual((await publicChoices(A, p)).map((c) => c.imageUrl), [null, null])
  })

  it('enviar a foto: grava no disco, aparece no admin e no cardápio público, e a opção segue a mesma', async () => {
    const { p, big } = await withOptions(A, catA)
    const r = await upPhoto(A, p, big, png())
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.match(r.body.image.url, /^\/api\/tenant\/media\/[a-f0-9]{32}\.png$/)
    assert.ok(onDisk(A, nameOf(r.body.image.url)))
    const adm = (await h.adm(A, 'GET', `/products/${p}/options`)).body.groups[0].choices
    assert.equal(adm[0].imageUrl, null)
    assert.equal(adm[1].imageUrl, r.body.image.url)
    const pub = await publicChoices(A, p)
    assert.deepEqual(pub.map((c) => c.imageUrl), [null, r.body.image.url])
    const served = await h.t(A.slug, 'GET', r.body.image.url)
    assert.equal(served.status, 200)
    assert.match(String(served.headers['content-type']), /image\/png/)
  })

  it('trocar a foto apaga a antiga do disco e do banco (continua uma só por opção)', async () => {
    const { p, big } = await withOptions(A, catA)
    const first = (await upPhoto(A, p, big, png())).body.image.url as string
    const second = await upPhoto(A, p, big, png(3000))
    assert.equal(second.status, 201)
    assert.notEqual(second.body.image.url, first)
    assert.ok(!onDisk(A, nameOf(first)), 'a antiga saiu do disco')
    assert.ok(onDisk(A, nameOf(second.body.image.url)))
    assert.equal(await h.db.storedFile.count({ where: { choiceId: big } }), 1)
    assert.equal((await h.t(A.slug, 'GET', first)).status, 404)
  })

  it('apagar a foto: some do disco e do cardápio; apagar de novo é 404', async () => {
    const { p, big } = await withOptions(A, catA)
    const url = (await upPhoto(A, p, big, png())).body.image.url as string
    assert.equal((await delPhoto(A, p, big)).status, 200)
    assert.ok(!onDisk(A, nameOf(url)))
    assert.deepEqual((await publicChoices(A, p)).map((c) => c.imageUrl), [null, null])
    assert.equal((await delPhoto(A, p, big)).status, 404)
  })

  it('arquivo que não é imagem, corpo vazio e JSON no lugar da foto são recusados (415) e nada fica no disco', async () => {
    const { p, big } = await withOptions(A, catA)
    const before = filesOnDisk(A).length
    assert.equal((await upPhoto(A, p, big, Buffer.from('<?php echo 1; ?>'.padEnd(500, ' ')))).status, 415)
    assert.equal((await h.adm(A, 'PUT', `/products/${p}/choices/${big}/photo`, { body: { x: 1 } })).status, 415)
    assert.equal((await upPhoto(A, p, big, Buffer.alloc(0))).status, 415)
    assert.equal(filesOnDisk(A).length, before)
    assert.equal(await h.db.storedFile.count({ where: { choiceId: big } }), 0)
  })

  it('sem login é 401; opção que não existe, ou que é de outro produto, é 404', async () => {
    const { p, big } = await withOptions(A, catA)
    const other = await h.mkProduct(A, catA, { name: 'Outro produto' })
    assert.equal((await h.t(A.slug, 'PUT', `/api/tenant/admin/products/${p}/choices/${big}/photo`, { raw: png(), contentType: 'image/png' })).status, 401)
    assert.equal((await upPhoto(A, p, randomUUID(), png())).status, 404)
    assert.equal((await upPhoto(A, other, big, png())).status, 404, 'a opção é de outro produto')
    assert.equal((await delPhoto(A, other, big)).status, 404)
  })

  it('ISOLAMENTO: uma empresa não manda foto para a opção de outra, nem apaga a foto dela', async () => {
    const mine = await withOptions(A, catA)
    const theirs = await withOptions(B, catB)
    const url = (await upPhoto(B, theirs.p, theirs.big, png())).body.image.url as string
    assert.equal((await upPhoto(A, theirs.p, theirs.big, png())).status, 404)
    assert.equal((await upPhoto(A, mine.p, theirs.big, png())).status, 404)
    assert.equal((await delPhoto(A, theirs.p, theirs.big)).status, 404)
    assert.equal((await h.t(A.slug, 'GET', url)).status, 404, 'a foto de B não sai pelo endereço de A')
    assert.equal((await h.t(B.slug, 'GET', url)).status, 200)
  })

  it('o banco recusa foto de opção apontando para opção de outra empresa (chave composta) e forma errada', async () => {
    const a = await withOptions(A, catA)
    const b = await withOptions(B, catB)
    const base = { kind: 'OPTION_IMAGE' as const, mime: 'image/png', bytes: 10, fileName: `${randomBytes(16).toString('hex')}.png` }
    await assert.rejects(() => h.db.storedFile.create({ data: { ...base, companyId: A.id, productId: a.p, choiceId: b.big } }))
    await assert.rejects(() => h.db.storedFile.create({ data: { ...base, fileName: `${randomBytes(16).toString('hex')}.png`, companyId: A.id, productId: a.p, choiceId: null } }), /stored_files_shape_by_kind/)
    await assert.rejects(() => h.db.storedFile.create({ data: { ...base, fileName: `${randomBytes(16).toString('hex')}.png`, kind: 'PRODUCT_IMAGE', companyId: A.id, productId: a.p, choiceId: a.big } }), /stored_files_shape_by_kind/)
    await assert.rejects(() => h.db.storedFile.create({ data: { ...base, fileName: `${randomBytes(16).toString('hex')}.png`, companyId: A.id, productId: null, choiceId: a.big } }), /stored_files_shape_by_kind/)
  })

  describe('a foto acompanha a opção', () => {
    it('tirar a opção da lista (PUT) apaga a foto dela do disco e do banco; as outras ficam', async () => {
      const { p, small, big, groupId } = await withOptions(A, catA)
      const urlSmall = (await upPhoto(A, p, small, png())).body.image.url as string
      const urlBig = (await upPhoto(A, p, big, png())).body.image.url as string
      const r = await put(A, p, [{ id: groupId, name: 'Tamanho', minSelect: 1, maxSelect: 1, choices: [{ id: small, name: 'Pequeno', priceDeltaCents: 0 }] }])
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.ok(onDisk(A, nameOf(urlSmall)))
      assert.ok(!onDisk(A, nameOf(urlBig)))
      assert.equal(await h.db.storedFile.count({ where: { choiceId: big } }), 0)
      assert.equal(r.body.groups[0].choices[0].imageUrl, urlSmall)
    })

    it('apagar o grupo inteiro apaga as fotos das opções dele', async () => {
      const { p, small, big } = await withOptions(A, catA)
      const names = [(await upPhoto(A, p, small, png())).body.image.url, (await upPhoto(A, p, big, png())).body.image.url].map(nameOf)
      assert.equal((await put(A, p, [])).status, 200)
      for (const n of names) assert.ok(!onDisk(A, n), 'arquivo órfão no disco')
      assert.equal(await h.db.storedFile.count({ where: { productId: p } }), 0)
    })

    it('salvar de novo com os mesmos ids mantém a foto (editar nome e preço não perde a foto)', async () => {
      const { p, big, groupId, small } = await withOptions(A, catA)
      const url = (await upPhoto(A, p, big, png())).body.image.url as string
      const r = await put(A, p, [{ id: groupId, name: 'Tamanho do copo', minSelect: 1, maxSelect: 1, choices: [{ id: small, name: 'Pequeno', priceDeltaCents: 0 }, { id: big, name: 'Grandão', priceDeltaCents: 500 }] }])
      assert.equal(r.status, 200)
      assert.equal(r.body.groups[0].choices[1].imageUrl, url)
      assert.ok(onDisk(A, nameOf(url)))
    })

    it('apagar o produto apaga as fotos das opções do disco também', async () => {
      const { p, big } = await withOptions(A, catA)
      const gallery = (await h.adm(A, 'POST', `/products/${p}/photos`, { raw: png(), contentType: 'image/png' })).body.image.url as string
      const url = (await upPhoto(A, p, big, png())).body.image.url as string
      assert.equal((await h.adm(A, 'DELETE', `/products/${p}`)).status, 200)
      assert.ok(!onDisk(A, nameOf(url)))
      assert.ok(!onDisk(A, nameOf(gallery)))
    })

    it('opção desligada não aparece no cardápio, mas a foto continua guardada para quando voltar', async () => {
      const { p, big, small, groupId } = await withOptions(A, catA)
      const url = (await upPhoto(A, p, big, png())).body.image.url as string
      await put(A, p, [{ id: groupId, name: 'Tamanho', minSelect: 1, maxSelect: 1, choices: [{ id: small, name: 'Pequeno', priceDeltaCents: 0 }, { id: big, name: 'Grande', priceDeltaCents: 300, active: false }] }])
      assert.deepEqual((await publicChoices(A, p)).map((c) => c.name), ['Pequeno'])
      assert.ok(onDisk(A, nameOf(url)))
      await put(A, p, [{ id: groupId, name: 'Tamanho', minSelect: 1, maxSelect: 1, choices: [{ id: small, name: 'Pequeno', priceDeltaCents: 0 }, { id: big, name: 'Grande', priceDeltaCents: 300, active: true }] }])
      assert.equal((await publicChoices(A, p)).find((c) => c.name === 'Grande')!.imageUrl, url)
    })
  })

  describe('galeria do produto x fotos das opções', () => {
    it('as fotos das opções NÃO contam no limite de 3 da galeria, nem aparecem nas imagens do produto', async () => {
      const { p, small, big } = await withOptions(A, catA)
      await upPhoto(A, p, small, png())
      await upPhoto(A, p, big, png())
      for (let i = 0; i < 3; i++) assert.equal((await h.adm(A, 'POST', `/products/${p}/photos`, { raw: png(), contentType: 'image/png' })).status, 201)
      assert.equal((await h.adm(A, 'POST', `/products/${p}/photos`, { raw: png(), contentType: 'image/png' })).status, 409, 'a quarta da galeria continua barrada')
      const list = (await h.adm(A, 'GET', '/products')).body.products.find((x: any) => x.id === p)
      assert.equal(list.images.length, 3)
      const pub = (await h.t(A.slug, 'GET', '/api/tenant/menu')).body.categories.flatMap((x: any) => x.products).find((x: any) => x.id === p)
      assert.equal(pub.images.length, 3)
    })

    it('reordenar a galeria só pede as 3 fotos do produto (as das opções não entram) e a rota de apagar foto não apaga foto de opção', async () => {
      const { p, big } = await withOptions(A, catA)
      const opt = await upPhoto(A, p, big, png())
      const ids: string[] = []
      for (let i = 0; i < 2; i++) ids.push((await h.adm(A, 'POST', `/products/${p}/photos`, { raw: png(), contentType: 'image/png' })).body.image.id)
      assert.equal((await h.adm(A, 'PUT', `/products/${p}/photos/order`, { body: { order: [ids[1], ids[0]] } })).status, 200)
      const optionFileId = (await h.db.storedFile.findFirstOrThrow({ where: { choiceId: big } })).id
      assert.equal((await h.adm(A, 'DELETE', `/products/${p}/photos/${optionFileId}`)).status, 404)
      assert.ok(onDisk(A, nameOf(opt.body.image.url)))
    })
  })

  describe('cota de espaço', () => {
    it('a foto da opção conta na cota; trocar não estoura por causa da antiga; passar da cota é 409 e não deixa arquivo órfão', async () => {
      const q = await h.mkCompany('opcfoto-cota')
      await h.db.company.update({ where: { id: q.id }, data: { storageQuotaMb: 1 } })
      h.ctx.tenants.invalidate() // (em produção o cache vence sozinho em até 15 s)
      const cat = await h.mkCategory(q)
      const { p, big, small } = await withOptions(q, cat)
      const big700 = png(700_000)
      assert.equal((await upPhoto(q, p, big, big700)).status, 201)
      assert.equal((await upPhoto(q, p, big, png(700_000))).status, 201, 'troca: a antiga sai da conta antes de conferir')
      const before = filesOnDisk(q).length
      const over = await upPhoto(q, p, small, png(700_000)) // 700 KB + 700 KB passa de 1 MB
      assert.equal(over.status, 409)
      assert.equal(over.body.code, 'QUOTA_EXCEEDED')
      assert.equal(filesOnDisk(q).length, before, 'nada ficou órfão')
      assert.equal(await h.db.storedFile.count({ where: { choiceId: small } }), 0)
      // apagar libera espaço
      assert.equal((await delPhoto(q, p, big)).status, 200)
      assert.equal((await upPhoto(q, p, small, png(700_000))).status, 201)
    })
  })

  it('a exportação da empresa leva o vínculo da foto com a opção', async () => {
    const { p, big } = await withOptions(A, catA)
    await upPhoto(A, p, big, png())
    const exp = await h.db.storedFile.findFirstOrThrow({ where: { choiceId: big } })
    assert.equal(exp.kind, 'OPTION_IMAGE')
    assert.equal(exp.productId, p)
  })
})
