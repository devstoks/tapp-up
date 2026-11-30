/**
 * Testes do que o visual da V1 pediu da API: o NOME do cliente na mesa, o LOGO e o BANNER da loja (dentro da cota de 5 GB)
 * e o link de avaliação do Google. HTTP de verdade + Postgres de verdade.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

const png = (size = 2000) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(size - 8)])
const jpg = (size = 2000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(size - 4)])

describe('visual da V1: nome na mesa, marca da loja e link do Google (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co // com Wi-Fi, avaliações e painel
  let AStaff: Co
  let B: Co // sem recursos
  let prod: string
  let n = 0
  const filesOnDisk = (companyId: string) => { try { return readdirSync(join(h.cfg.uploadDir, companyId)) } catch { return [] as string[] } }
  const brand = (c: Co, kind: string, data: Buffer, contentType = 'image/png') => h.adm(c, 'POST', `/brand/${kind}`, { raw: data, contentType })
  const menu = (c: Co) => h.t(c.slug, 'GET', '/api/tenant/menu')

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('visual-a', { features: ['wifi', 'reviews', 'waiter_bell', 'staff_panel'] })
    AStaff = await h.mkStaff(A)
    B = await h.mkCompany('visual-b')
    const cat = await h.mkCategory(A)
    prod = await h.mkProduct(A, cat, { name: 'Pão de queijo', priceCents: 800 })
    await h.mkProduct(B, await h.mkCategory(B))
  })
  after(async () => { await h?.close() })

  const openTab = async (name?: string) => {
    const t = await h.mkTable(A, String(++n))
    const p = h.phone(A, t.qrCode)
    await p.enter()
    const r = await p.order({ tabId: null, partySize: 2, items: [{ productId: prod, quantity: 1, choices: [] }], ...(name ? { name } : {}) })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { t, p, tabId: r.body.tabId as string }
  }
  const staffNames = async (tabId: string) => ((await h.adm(A, 'GET', `/tabs/${tabId}`)).body.tab.devices as { label: string }[]).map((d) => d.label)

  describe('nome do cliente na mesa', () => {
    it('o nome digitado no 1º pedido aparece para o atendente (comanda e cozinha) no lugar de "Celular 1"', async () => {
      const { tabId } = await openTab('Ana')
      assert.deepEqual(await staffNames(tabId), ['Ana'])
      const kitchen = (await h.adm(A, 'GET', '/orders')).body.orders as { tabId: string; deviceLabel: string }[]
      assert.equal(kitchen.find((o) => o.tabId === tabId)?.deviceLabel, 'Ana')
    })

    it('sem nome continua "Celular N"; o 2º celular entra com o nome pela entrada e o estado devolve o próprio nome', async () => {
      const { t, p, tabId } = await openTab()
      assert.deepEqual(await staffNames(tabId), ['Celular 1'])
      assert.equal((await p.tab()).body.me.name, null)
      const second = h.phone(A, t.qrCode)
      const entered = await second.enter({ name: 'Bruno' })
      assert.equal(entered.status, 200, JSON.stringify(entered.body))
      assert.equal(entered.body.me.name, 'Bruno')
      assert.deepEqual(await staffNames(tabId), ['Celular 1', 'Bruno'])
    })

    it('trocar o nome pela tela (/profile) vale para os próximos pedidos e para a visão do atendente', async () => {
      const { p, tabId } = await openTab('Ana')
      const r = await p.profile('Ana Clara')
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.me.name, 'Ana Clara')
      assert.deepEqual(await staffNames(tabId), ['Ana Clara'])
      // o nome também pode vir junto de um pedido seguinte
      const again = await p.order({ tabId, name: 'Aninha', items: [{ productId: prod, quantity: 1, choices: [] }] })
      assert.equal(again.status, 201, JSON.stringify(again.body))
      assert.deepEqual(await staffNames(tabId), ['Aninha'])
      // e na visão do cliente os pedidos dele continuam "meus" (o nome é só um rótulo)
      assert.ok((await p.tab()).body.tab.orders.every((o: any) => o.mine && o.deviceLabel === 'Aninha'))
    })

    it('nome inválido é recusado (vazio, longo demais, com quebra de linha ou caractere nulo) e nada é gravado', async () => {
      const { t, p, tabId } = await openTab('Ana')
      for (const bad of ['', '   ', 'x'.repeat(41), 'Ana\nBruno', 'Ana\u0000', 123 as unknown as string]) {
        assert.equal((await p.profile(bad)).status, 400, JSON.stringify(bad))
      }
      assert.equal((await h.phone(A, t.qrCode).enter({ name: 'x'.repeat(41) })).status, 400)
      assert.equal((await p.order({ tabId, name: 'Ana\nBruno', items: [{ productId: prod, quantity: 1, choices: [] }] })).status, 400)
      assert.deepEqual(await staffNames(tabId), ['Ana'])
    })

    it('pessoas da mesa: o 2º celular recebe os nomes um a um (sem repetir, sem acento/maiúscula) para perguntar "você é uma destas pessoas?"', async () => {
      const t = await h.mkTable(A, String(++n))
      const first = h.phone(A, t.qrCode)
      await first.enter()
      const opened = await first.order({ tabId: null, partySize: 3, name: 'Ana e Bruno', items: [{ productId: prod, quantity: 1, choices: [], dinerName: 'Carla' }] })
      assert.equal(opened.status, 201, JSON.stringify(opened.body))
      const named = await first.profile('Ana e Bruno', ['Ana', 'Bruno'])
      assert.equal(named.status, 200, JSON.stringify(named.body))
      assert.deepEqual(named.body.me.diners, ['Ana', 'Bruno'])
      assert.deepEqual(named.body.people, ['Ana', 'Bruno', 'Carla'], 'nomes dos celulares + "para quem" dos itens, na ordem em que apareceram')

      const second = h.phone(A, t.qrCode)
      const entered = await second.enter()
      assert.equal(entered.status, 200, JSON.stringify(entered.body))
      assert.deepEqual(entered.body.people, ['Ana', 'Bruno', 'Carla'])
      assert.deepEqual(entered.body.me.diners, [])
      // o 2º celular diz que é a "ana" (outra grafia): a lista não duplica e o celular guarda o nome dele
      const same = await second.enter({ name: 'ana', diners: ['ana'] })
      assert.deepEqual(same.body.people, ['Ana', 'Bruno', 'Carla'], 'mesma pessoa, uma vez só')
      assert.deepEqual(same.body.me, { name: 'ana', diners: ['ana'] })
      // e uma pessoa nova entra na lista para os próximos celulares
      const third = h.phone(A, t.qrCode)
      const nova = await third.enter({ name: 'Diego', diners: ['Diego'] })
      assert.deepEqual(nova.body.people, ['Ana', 'Bruno', 'Diego', 'Carla'], 'celulares primeiro, depois o "para quem" dos itens')
    })

    it('nomes por celular: repetidos somem, mais de 6 ou nome inválido é recusado, e quem não manda a lista não perde a que tinha', async () => {
      const { p, tabId } = await openTab('Ana')
      const dup = await p.profile('Ana e Bruno', ['Ana', ' ANA ', 'Bruno'])
      assert.deepEqual(dup.body.me.diners, ['Ana', 'Bruno'])
      assert.equal((await p.profile('x', ['a', 'b', 'c', 'd', 'e', 'f', 'g'])).status, 400)
      assert.equal((await p.profile('x', ['Ana', ''])).status, 400)
      assert.equal((await p.profile('x', ['Ana\nBruno'])).status, 400)
      assert.equal((await p.profile('x', 'Ana' as unknown as string[])).status, 400)
      const keep = await p.profile('Ana e Bruno')
      assert.deepEqual(keep.body.me.diners, ['Ana', 'Bruno'], 'sem a lista no corpo, a lista continua')
      assert.deepEqual(await staffNames(tabId), ['Ana e Bruno'], 'o atendente continua vendo o nome do celular')
    })

    it('a lista de pessoas só aparece para quem está na comanda, e mesa livre ou outra mesa não vaza nomes', async () => {
      const { t } = await openTab('Ana')
      const free = await h.mkTable(A, String(++n))
      const p = h.phone(A, free.qrCode)
      const st = await p.enter()
      assert.deepEqual(st.body.people, [])
      const other = await h.mkTable(A, String(++n))
      const q = h.phone(A, other.qrCode)
      await q.enter()
      await q.order({ tabId: null, partySize: 1, name: 'Zé', items: [{ productId: prod, quantity: 1, choices: [] }] })
      const joined = await h.phone(A, t.qrCode).enter()
      assert.deepEqual(joined.body.people, ['Ana'], 'só quem está nesta mesa')
    })

    it('/profile exige estar numa comanda: celular de fora e mesa livre levam 409', async () => {
      const { t } = await openTab('Ana')
      const stranger = h.phone(A, t.qrCode)
      await stranger.enter() // entra na comanda como "Celular 2"; um aparelho SEM cookie nunca chegou a entrar:
      const noCookie = h.phone(A, t.qrCode)
      assert.equal((await noCookie.profile('Zé')).status, 409)
      const free = await h.mkTable(A, String(++n))
      const p = h.phone(A, free.qrCode)
      await p.enter()
      assert.equal((await p.profile('Zé')).status, 409)
    })

    it('o nome vem de texto livre: HTML e aspas ficam como texto (o painel escapa), e o espaço nas pontas some', async () => {
      const { p, tabId } = await openTab('  <b>Ana</b> "oi"  ')
      assert.deepEqual(await staffNames(tabId), ['<b>Ana</b> "oi"'])
      assert.equal((await p.tab()).body.me.name, '<b>Ana</b> "oi"')
    })
  })

  describe('comanda da mesa: cada item diz de que produto é', () => {
    it('os itens trazem o productId (a tela usa para mostrar a foto na "Comanda da mesa")', async () => {
      const { p } = await openTab('Ana')
      const items = (await p.tab()).body.tab.orders[0].items as { productId: string }[]
      assert.equal(items[0]!.productId, prod)
    })
  })

  describe('logo e banner da loja', () => {
    it('sem imagem nenhuma o cardápio vem sem logo e sem banner (a tela usa o nome e a cor da casa)', async () => {
      const m = (await menu(B)).body.company
      assert.equal(m.logoUrl, null)
      assert.equal(m.bannerUrl, null)
    })

    it('o dono envia o logo e o banner; o cardápio público entrega os endereços e as imagens abrem', async () => {
      const logo = png(3000)
      const banner = jpg(5000)
      const l = await brand(A, 'logo', logo)
      const b = await brand(A, 'banner', banner, 'image/jpeg')
      assert.equal(l.status, 201, JSON.stringify(l.body))
      assert.equal(b.status, 201, JSON.stringify(b.body))
      assert.equal(b.body.brand.banner.bytes, 5000)
      const m = (await menu(A)).body.company
      assert.match(m.logoUrl, /^\/api\/tenant\/media\/[a-f0-9]{32}\.png$/)
      assert.match(m.bannerUrl, /^\/api\/tenant\/media\/[a-f0-9]{32}\.jpg$/)
      const got = await h.t(A.slug, 'GET', m.logoUrl)
      assert.equal(got.status, 200)
      assert.equal(got.headers['content-type'], 'image/png')
      assert.ok(got.raw.equals(logo))
      assert.equal(filesOnDisk(A.id).length >= 2, true)
    })

    it('enviar outro logo SUBSTITUI o anterior: continua um só no banco, o arquivo velho sai do disco e a cota acompanha', async () => {
      const before = (await h.adm(A, 'GET', '/brand')).body.brand.logo.url as string
      const oldName = before.split('/').pop()!
      const used0 = (await h.adm(A, 'GET', '/storage')).body.usedBytes as number
      const r = await brand(A, 'logo', png(1000), 'image/png')
      assert.equal(r.status, 201)
      assert.notEqual(r.body.brand.logo.url, before)
      assert.equal(await h.db.storedFile.count({ where: { companyId: A.id, kind: 'BRAND_LOGO' } }), 1)
      assert.equal(filesOnDisk(A.id).includes(oldName), false)
      assert.equal((await h.t(A.slug, 'GET', before)).status, 404)
      assert.equal((await h.adm(A, 'GET', '/storage')).body.usedBytes, used0 - 3000 + 1000)
      // tudo que está no disco está no banco, e vice-versa
      assert.deepEqual(filesOnDisk(A.id).sort(), (await h.db.storedFile.findMany({ where: { companyId: A.id } })).map((f) => f.fileName).sort())
    })

    it('COTA: logo e banner entram nos 5 GB; trocar não estoura por causa do arquivo que está saindo', async () => {
      const q = await h.mkCompany('visual-cota')
      await h.db.company.update({ where: { id: q.id }, data: { storageQuotaMb: 1 } })
      h.ctx.tenants.invalidate()
      assert.equal((await brand(q, 'logo', png(600 * 1024))).status, 201)
      const over = await brand(q, 'banner', png(600 * 1024)) // 1,2 MB > 1 MB
      assert.equal(over.status, 409)
      assert.equal(over.body.code, 'QUOTA_EXCEEDED')
      assert.equal(filesOnDisk(q.id).length, 1) // o recusado não ficou órfão
      assert.equal((await h.adm(q, 'GET', '/storage')).body.usedBytes, 600 * 1024)
      // trocar o logo por outro do mesmo tamanho cabe (o antigo deixa de contar)
      assert.equal((await brand(q, 'logo', png(900 * 1024))).status, 201)
      assert.equal((await h.adm(q, 'GET', '/storage')).body.usedBytes, 900 * 1024)
      // e se o novo NÃO cabe, o antigo continua valendo
      const tooBig = await brand(q, 'logo', png(1100 * 1024))
      assert.equal(tooBig.status, 409)
      assert.equal((await h.adm(q, 'GET', '/brand')).body.brand.logo.bytes, 900 * 1024)
      assert.equal(filesOnDisk(q.id).length, 1)
    })

    it('só aceita JPEG, PNG e WebP de verdade (pelos bytes); SVG, HTML e corpo vazio são recusados', async () => {
      assert.equal((await brand(A, 'logo', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/png')).status, 415)
      assert.equal((await brand(A, 'banner', Buffer.from('<html><body>oi</body></html>'), 'image/jpeg')).status, 415)
      assert.equal((await h.adm(A, 'POST', '/brand/logo', { body: { x: 1 } })).status, 415) // JSON no lugar da imagem
      assert.equal((await brand(A, 'logo', Buffer.alloc(0))).status, 415)
      assert.equal((await brand(A, 'logo', png(6 * 1024 * 1024))).status, 413) // acima de 5 MB
    })

    it('só o dono mexe na marca: funcionário lê mas não envia nem apaga; sem login é 401; tipo desconhecido é 404', async () => {
      assert.equal((await h.adm(AStaff, 'GET', '/brand')).status, 200)
      assert.equal((await brand(AStaff, 'logo', png())).status, 403)
      assert.equal((await h.adm(AStaff, 'DELETE', '/brand/logo')).status, 403)
      assert.equal((await h.t(A.slug, 'POST', '/api/tenant/admin/brand/logo', { raw: png(), contentType: 'image/png' })).status, 401)
      assert.equal((await brand(A, 'capa', png())).status, 404)
      assert.equal((await h.adm(A, 'DELETE', '/brand/capa')).status, 404)
    })

    it('uma empresa nunca vê (nem alcança pelo endereço) a marca da outra', async () => {
      const a = (await menu(A)).body.company
      assert.ok(a.logoUrl)
      assert.equal((await h.t(B.slug, 'GET', a.logoUrl)).status, 404)
      assert.equal((await h.adm(B, 'GET', '/brand')).body.brand.logo, null)
    })

    it('apagar remove do banco e do disco e devolve o espaço; apagar o que não existe é inofensivo', async () => {
      const q = await h.mkCompany('visual-apagar')
      await brand(q, 'banner', png(4000))
      assert.equal((await h.adm(q, 'GET', '/storage')).body.usedBytes, 4000)
      const del = await h.adm(q, 'DELETE', '/brand/banner')
      assert.equal(del.status, 200)
      assert.equal(del.body.brand.banner, null)
      assert.equal(filesOnDisk(q.id).length, 0)
      assert.equal((await h.adm(q, 'GET', '/storage')).body.usedBytes, 0)
      assert.equal((await h.adm(q, 'DELETE', '/brand/banner')).status, 200)
    })

    it('o banco barra o que o código não deveria deixar passar (foto sem produto, logo com produto, dois logos)', async () => {
      const f = () => `${randomBytes(16).toString('hex')}.png`
      const base = { companyId: A.id, mime: 'image/png', bytes: 10 }
      await assert.rejects(h.db.storedFile.create({ data: { ...base, kind: 'PRODUCT_IMAGE', fileName: f(), productId: null } }))
      await assert.rejects(h.db.storedFile.create({ data: { ...base, kind: 'BRAND_BANNER', fileName: f(), productId: prod } }))
      await assert.rejects(h.db.storedFile.create({ data: { ...base, kind: 'BRAND_LOGO', fileName: f(), productId: null } })) // já existe um logo
    })

    it('a exportação da empresa leva a marca junto (arquivos sem produto)', async () => {
      const { buildCompanyExport } = await import('./lib/exportPackage.js')
      const pack = await h.db.$transaction((tx) => buildCompanyExport(tx, A.id, { includeBilling: false, includeAudit: false, exportedBy: 'teste' }))
      const files = (pack as unknown as { files: { kind: string; productId: string | null }[]; settings: { googleReviewUrl: string | null } }).files
      const brandFiles = files.filter((x) => x.kind.startsWith('BRAND_'))
      assert.ok(brandFiles.length >= 1 && brandFiles.every((x) => x.productId === null))
      assert.ok(files.some((x) => x.kind === 'PRODUCT_IMAGE' ? x.productId !== null : true))
    })
  })

  describe('link de avaliação no Google', () => {
    const put = (c: Co, body: Record<string, unknown>) => h.adm(c, 'PUT', '/settings', { body })

    it('o dono salva um link https; o cardápio e o estado da mesa o entregam (recurso Avaliações ligado)', async () => {
      const url = 'https://g.page/r/CaFeDemo/review'
      const r = await put(A, { googleReviewUrl: `  ${url}  ` })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.settings.googleReviewUrl, url)
      assert.equal((await menu(A)).body.company.googleReviewUrl, url)
      const t = await h.mkTable(A, String(++n))
      assert.equal((await h.phone(A, t.qrCode).enter()).body.googleReviewUrl, url)
    })

    it('só https:// (nada de javascript:, http:// ou texto solto) e no máximo 300 letras; vazio apaga', async () => {
      for (const bad of ['javascript:alert(1)', 'http://g.page/x', 'g.page/x', 'https://a b', `https://x.com/${'a'.repeat(300)}`, 123]) {
        assert.equal((await put(A, { googleReviewUrl: bad })).status, 400, JSON.stringify(bad))
      }
      assert.equal((await put(A, { googleReviewUrl: '' })).body.settings.googleReviewUrl, null)
      assert.equal((await menu(A)).body.company.googleReviewUrl, null)
      await put(A, { googleReviewUrl: 'https://g.page/r/volta' })
    })

    it('funcionário não troca o link; e sem o recurso Avaliações ele não aparece para o cliente', async () => {
      assert.equal((await put(AStaff, { googleReviewUrl: 'https://g.page/r/x' })).status, 403)
      await h.db.companySettings.upsert({ where: { companyId: B.id }, create: { companyId: B.id, googleReviewUrl: 'https://g.page/r/sem-recurso' }, update: { googleReviewUrl: 'https://g.page/r/sem-recurso' } })
      assert.equal((await menu(B)).body.company.googleReviewUrl, null)
      const t = await h.mkTable(B, String(++n))
      assert.equal((await h.phone(B, t.qrCode).enter()).body.googleReviewUrl, null)
    })
  })

  describe('o cardápio diz quais atalhos existem (a tela inicial só aparece se algum estiver ligado)', () => {
    it('devolve só os recursos que mudam a tela do cliente', async () => {
      assert.deepEqual([...(await menu(A)).body.company.features].sort(), ['reviews', 'waiter_bell', 'wifi'])
      assert.deepEqual((await menu(B)).body.company.features, [])
    })
  })
})
