/**
 * Testes da v20: Vitrine do app do cliente — banners (Início e Cardápio), fileiras "Mais vendidos" / "Novidades" (automáticas ou manuais),
 * vitrines próprias, aparência (escuro/claro/automático). Postgres real.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { companyDir } from './lib/files.js'
import { todayLocal } from './lib/reports.js'
import { companyUsage } from './lib/storageUsage.js'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

const png = (size = 2000) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(size - 8)])
const DAY = 24 * 3600_000
const shiftDay = (iso: string, days: number) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * DAY).toISOString().slice(0, 10)

describe('v20: Vitrine (banners, mais vendidos, novidades, aparência) — Postgres real', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let cat: string
  let n = 0

  const menu = async (c: Co = A) => (await h.t(c.slug, 'GET', '/api/tenant/menu')).body
  const showcase = async (kind: string, c: Co = A) => ((await menu(c)).showcases as { id: string; kind: string; title: string; productIds: string[] }[]).find((s) => s.kind === kind)
  const vitrine = async (c: Co = A) => (await h.adm(c, 'GET', '/vitrine')).body
  const items = (...l: Array<[string, number]>) => l.map(([productId, quantity]) => ({ productId, quantity, choices: [] as string[] }))
  // Escrita direta no banco (envelhecer o produto), fora da API: avisa o cache ao vivo como o painel faria.
  const age = async (productId: string, days: number) => {
    const p = await h.db.product.update({ where: { id: productId }, data: { createdAt: new Date(Date.now() - days * DAY) } })
    h.ctx.cache.onEvent(p.companyId, { type: 'admin.write' })
    return p
  }

  /** Uma mesa nova com pedidos reais feitos pelo "celular" do cliente. Devolve os ids dos pedidos. */
  const sell = async (c: Co, ...lines: Array<Array<[string, number]>>) => {
    const t = await h.mkTable(c, `v20-${++n}`)
    const p = h.phone(c, t.qrCode)
    const r = await p.enter({ name: 'Ana', diners: ['Ana'], partySize: 2 })
    assert.equal(r.body.phase, 'OPEN', JSON.stringify(r.body))
    const ids: string[] = []
    for (const l of lines) {
      const o = await p.order({ tabId: r.body.tab.id, items: items(...l) })
      assert.equal(o.status, 201, JSON.stringify(o.body))
      ids.push(o.body.order.id)
    }
    return ids
  }
  const banner = async (c: Co, body: Record<string, unknown>) => {
    const r = await h.adm(c, 'POST', '/vitrine/banners', { body })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body.banner as { id: string; imageUrl: string | null; live: boolean; position: number }
  }

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('v20-a', { features: ['staff_panel'] })
    B = await h.mkCompany('v20-b', { features: ['staff_panel'] })
    cat = await h.mkCategory(A)
  })
  after(async () => { await h?.close() })

  describe('padrões (empresa que nunca abriu a Vitrine)', () => {
    it('o cardápio vem sem banners e sem fileiras vazias, no tema escuro, e a leitura pública não grava nada', async () => {
      const p1 = await h.mkProduct(A, cat, { name: 'Café Coado' })
      assert.ok(p1)
      const m = await menu()
      assert.equal(m.theme, 'DARK')
      assert.deepEqual(m.banners, [])
      assert.deepEqual(m.showcases, []) // sem venda não há "Mais vendidos"; cardápio todo novo não tem "Novidades"
      assert.equal(await h.db.showcase.count({ where: { companyId: A.id } }), 0)
    })
  })

  describe('Mais vendidos (automático)', () => {
    let a: string, b: string, c: string, off: string
    before(async () => {
      a = await h.mkProduct(A, cat, { name: 'Pão de Queijo' })
      b = await h.mkProduct(A, cat, { name: 'Bolo de Cenoura' })
      c = await h.mkProduct(A, cat, { name: 'Suco' })
      off = await h.mkProduct(A, cat, { name: 'Torta' })
    })

    it('ordena pelo que mais saiu nos últimos 30 dias, ignora cancelado, antigo e produto desligado', async () => {
      const [o1, o2, o3, o4] = await sell(A, [[a, 3], [b, 1]], [[c, 10]], [[off, 7]], [[b, 5]])
      await h.db.order.update({ where: { id: o2! }, data: { status: 'CANCELED', canceledAt: new Date() } }) // 10 sucos cancelados: não contam
      await h.db.order.update({ where: { id: o4! }, data: { createdAt: new Date(Date.now() - 40 * DAY) } }) // 5 bolos há 40 dias: fora da janela
      assert.ok(o1 && o3)
      await h.adm(A, 'PATCH', `/products/${off}`, { body: { active: false } })
      const s = await showcase('BEST_SELLERS')
      assert.deepEqual(s?.productIds, [a, b]) // pão (3) antes do bolo (1); suco cancelado, torta desligada
      assert.equal(s?.title, 'Mais vendidos')
    })

    it('painel mostra quanto cada um vendeu e as linhas de fábrica passam a existir', async () => {
      const v = await vitrine()
      const best = v.showcases.find((s: any) => s.kind === 'BEST_SELLERS')
      assert.equal(best.mode, 'AUTO')
      assert.equal(best.preview[0].id, a)
      assert.equal(best.preview[0].sold, 3)
      assert.ok(v.showcases.some((s: any) => s.kind === 'NEWS'))
      assert.equal(await h.db.showcase.count({ where: { companyId: A.id } }), 2)
      // abrir de novo não duplica
      await vitrine()
      assert.equal(await h.db.showcase.count({ where: { companyId: A.id } }), 2)
    })

    it('modo manual: vale a lista do dono, na ordem dele; produto desligado some; automático volta', async () => {
      const v = await vitrine()
      const best = v.showcases.find((s: any) => s.kind === 'BEST_SELLERS')
      const put = await h.adm(A, 'PATCH', `/vitrine/showcases/${best.id}`, { body: { mode: 'MANUAL', productIds: [c, off, a] } })
      assert.equal(put.status, 200, JSON.stringify(put.body))
      assert.deepEqual((await showcase('BEST_SELLERS'))?.productIds, [c, a]) // a torta está desligada: não aparece para o cliente
      await h.adm(A, 'PATCH', `/products/${off}`, { body: { active: true } })
      assert.deepEqual((await showcase('BEST_SELLERS'))?.productIds, [c, off, a]) // ligou: entra na posição que o dono escolheu
      await h.adm(A, 'PATCH', `/products/${off}`, { body: { active: false } })
      const empty = await h.adm(A, 'PATCH', `/vitrine/showcases/${best.id}`, { body: { productIds: [] } })
      assert.equal(empty.status, 200)
      assert.equal(await showcase('BEST_SELLERS'), undefined) // manual sem produto: a fileira não aparece
      const back = await h.adm(A, 'PATCH', `/vitrine/showcases/${best.id}`, { body: { mode: 'AUTO' } })
      assert.equal(back.status, 200)
      assert.deepEqual((await showcase('BEST_SELLERS'))?.productIds, [a, b])
    })

    it('desligar a vitrine tira do cardápio; o título pode mudar; produto de outra empresa é recusado', async () => {
      const v = await vitrine()
      const best = v.showcases.find((s: any) => s.kind === 'BEST_SELLERS')
      await h.adm(A, 'PATCH', `/vitrine/showcases/${best.id}`, { body: { active: false, title: 'Os queridinhos' } })
      assert.equal(await showcase('BEST_SELLERS'), undefined)
      await h.adm(A, 'PATCH', `/vitrine/showcases/${best.id}`, { body: { active: true } })
      assert.equal((await showcase('BEST_SELLERS'))?.title, 'Os queridinhos')

      const catB = await h.mkCategory(B)
      const prodB = await h.mkProduct(B, catB, { name: 'Do vizinho' })
      const bad = await h.adm(A, 'PATCH', `/vitrine/showcases/${best.id}`, { body: { mode: 'MANUAL', productIds: [prodB] } })
      assert.equal(bad.status, 400)
      assert.equal((await h.adm(A, 'PATCH', `/vitrine/showcases/${best.id}`, { body: { productIds: [a, a] } })).status, 400) // repetido
      assert.equal((await h.adm(B, 'PATCH', `/vitrine/showcases/${best.id}`, { body: { title: 'invasão' } })).status, 404) // de outra empresa
      await h.adm(A, 'PATCH', `/vitrine/showcases/${best.id}`, { body: { title: 'Mais vendidos' } })
    })
  })

  describe('Novidades (automático)', () => {
    it('só produto cadastrado nos últimos 14 dias, e só se existir cardápio mais antigo', async () => {
      const all = await h.db.product.findMany({ where: { companyId: A.id }, select: { id: true, name: true } })
      // Tudo cadastrado agora: "novidade" não quer dizer nada, a fileira some.
      assert.equal(await showcase('NEWS'), undefined)
      for (const p of all) if (p.name !== 'Suco') await age(p.id, 60)
      const suco = all.find((p) => p.name === 'Suco')!
      assert.deepEqual((await showcase('NEWS'))?.productIds, [suco.id])
      assert.equal((await showcase('NEWS'))?.title, 'Novidades')
    })

    it('modo manual e vitrines próprias (limite, ordem, não apaga as de fábrica)', async () => {
      const v = await vitrine()
      const news = v.showcases.find((s: any) => s.kind === 'NEWS')
      const del = await h.adm(A, 'DELETE', `/vitrine/showcases/${news.id}`)
      assert.equal(del.status, 400)

      const prods = v.products.map((p: any) => p.id as string)
      const created = await h.adm(A, 'POST', '/vitrine/showcases', { body: { title: 'Combos especiais', productIds: prods.slice(0, 2) } })
      assert.equal(created.status, 201, JSON.stringify(created.body))
      const mine = created.body.showcase
      assert.equal(mine.kind, 'CUSTOM')
      assert.equal(mine.mode, 'MANUAL')
      assert.deepEqual((await showcase('CUSTOM'))?.productIds, prods.slice(0, 2))
      assert.equal((await h.adm(A, 'PATCH', `/vitrine/showcases/${mine.id}`, { body: { mode: 'AUTO' } })).status, 400)

      // ordem: a própria passa para a frente
      const order = [mine.id, ...v.showcases.map((s: any) => s.id)]
      assert.equal((await h.adm(A, 'PUT', '/vitrine/showcase-order', { body: { ids: order } })).status, 200)
      assert.equal(((await menu()).showcases as { kind: string }[])[0]!.kind, 'CUSTOM')
      assert.equal((await h.adm(A, 'PUT', '/vitrine/showcase-order', { body: { ids: order.slice(1) } })).status, 400) // lista incompleta

      assert.equal((await h.adm(A, 'DELETE', `/vitrine/showcases/${mine.id}`)).status, 200)
      assert.equal(await showcase('CUSTOM'), undefined)

      for (let i = 0; i < 8; i++) assert.equal((await h.adm(A, 'POST', '/vitrine/showcases', { body: { title: `Extra ${i}`, productIds: [prods[0]] } })).status, 201)
      assert.equal((await h.adm(A, 'POST', '/vitrine/showcases', { body: { title: 'Nona', productIds: [] } })).status, 400) // passou do limite
      assert.equal((await h.adm(A, 'POST', '/vitrine/showcases', { body: { title: '', productIds: [] } })).status, 400)
      await h.db.showcase.deleteMany({ where: { companyId: A.id, kind: 'CUSTOM' } })
    })

    it('no máximo 20 produtos numa vitrine manual', async () => {
      const v = await vitrine()
      const news = v.showcases.find((s: any) => s.kind === 'NEWS')
      const many = Array.from({ length: 21 }, () => '00000000-0000-4000-8000-000000000000')
      assert.equal((await h.adm(A, 'PATCH', `/vitrine/showcases/${news.id}`, { body: { mode: 'MANUAL', productIds: many } })).status, 400)
    })
  })

  describe('banners', () => {
    it('criar, validar, editar e listar (ordem por lugar)', async () => {
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x'.repeat(61) } })).status, 400) // título pode ficar vazio (banner só com imagem), mas não passar de 60
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x', placement: 'RODAPE' } })).status, 400)
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x', action: 'PRODUCT' } })).status, 400) // botão sem produto
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x', action: 'CATEGORY' } })).status, 400)
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x', action: 'LINK' } })).status, 400)
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x', action: 'LINK', url: 'javascript:alert(1)' } })).status, 400)
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x', text: 'y'.repeat(141) } })).status, 400)
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x', ctaLabel: 'y'.repeat(25) } })).status, 400)
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x', startsOn: '2026-02-31' } })).status, 400) // data que não existe
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x', startsOn: '2026-12-20', endsOn: '2026-12-10' } })).status, 400)
      const prodB = await h.mkProduct(B, await h.mkCategory(B, 'Outra'), { name: 'Alheio' })
      assert.equal((await h.adm(A, 'POST', '/vitrine/banners', { body: { title: 'x', action: 'PRODUCT', productId: prodB } })).status, 400) // produto de outra empresa

      const b1 = await banner(A, { placement: 'MENU', title: 'Combo de Natal', text: 'Café + bolo por R$ 19,90', ctaLabel: 'Ver combo', action: 'MENU' })
      const b2 = await banner(A, { placement: 'MENU', title: 'Chegou o panetone' })
      const home = await banner(A, { placement: 'HOME', title: 'Bem-vindo!' })
      assert.deepEqual([b1.position, b2.position, home.position], [0, 1, 0])

      const edited = await h.adm(A, 'PATCH', `/vitrine/banners/${b2.id}`, { body: { title: 'Panetone artesanal', text: null } })
      assert.equal(edited.status, 200)
      assert.equal(edited.body.banner.title, 'Panetone artesanal')
      assert.equal(edited.body.banner.text, null)

      const m = await menu()
      assert.deepEqual((m.banners as any[]).filter((x) => x.placement === 'MENU').map((x) => x.title), ['Combo de Natal', 'Panetone artesanal'])
      assert.deepEqual((m.banners as any[]).filter((x) => x.placement === 'HOME').map((x) => x.title), ['Bem-vindo!'])
      assert.equal(m.banners[0].ctaLabel === 'Ver combo' || m.banners.find((x: any) => x.title === 'Combo de Natal').ctaLabel === 'Ver combo', true)
    })

    it('reordenar exige a lista completa do lugar', async () => {
      const v = await vitrine()
      const ids = v.banners.filter((b: any) => b.placement === 'MENU').map((b: any) => b.id as string)
      assert.equal((await h.adm(A, 'PUT', '/vitrine/banner-order', { body: { placement: 'MENU', ids: [...ids].reverse() } })).status, 200)
      assert.deepEqual(((await menu()).banners as any[]).filter((x) => x.placement === 'MENU').map((x) => x.id), [...ids].reverse())
      assert.equal((await h.adm(A, 'PUT', '/vitrine/banner-order', { body: { placement: 'MENU', ids: ids.slice(1) } })).status, 400)
      assert.equal((await h.adm(A, 'PUT', '/vitrine/banner-order', { body: { placement: 'HOME', ids } })).status, 400) // ids de outro lugar
      await h.adm(A, 'PUT', '/vitrine/banner-order', { body: { placement: 'MENU', ids } })
    })

    it('data de campanha: só aparece dentro da janela (inclusive os dois dias); desligado nunca aparece', async () => {
      const today = todayLocal()
      const future = await banner(A, { placement: 'MENU_MID', title: 'Futuro', startsOn: shiftDay(today, 3) })
      const past = await banner(A, { placement: 'MENU_MID', title: 'Passado', endsOn: shiftDay(today, -1) })
      const now = await banner(A, { placement: 'MENU_MID', title: 'Hoje', startsOn: today, endsOn: today })
      const off = await banner(A, { placement: 'MENU_MID', title: 'Desligado', active: false })
      assert.deepEqual([future.live, past.live, now.live, off.live], [false, false, true, false])
      assert.deepEqual(((await menu()).banners as any[]).filter((x) => x.placement === 'MENU_MID').map((x) => x.title), ['Hoje'])
      // o painel continua vendo todos
      assert.equal((await vitrine()).banners.filter((x: any) => x.placement === 'MENU_MID').length, 4)
      await h.adm(A, 'PATCH', `/vitrine/banners/${future.id}`, { body: { startsOn: today } })
      assert.ok(((await menu()).banners as any[]).some((x) => x.title === 'Futuro'))
      for (const x of [future, past, now, off]) await h.adm(A, 'DELETE', `/vitrine/banners/${x.id}`)
    })

    it('botão que aponta para produto/categoria: se o destino some do cardápio, o botão some e o banner fica', async () => {
      const p = await h.mkProduct(A, cat, { name: 'Destino' })
      const bn = await banner(A, { placement: 'HOME', title: 'Experimente', ctaLabel: 'Pedir', action: 'PRODUCT', productId: p })
      const pub = async () => ((await menu()).banners as any[]).find((x) => x.id === bn.id)
      assert.equal((await pub()).action, 'PRODUCT')
      assert.equal((await pub()).productId, p)
      await h.adm(A, 'PATCH', `/products/${p}`, { body: { active: false } })
      const gone = await pub()
      assert.equal(gone.action, 'NONE')
      assert.equal(gone.ctaLabel, null)
      assert.equal(gone.productId, null)
      // trocar a ação limpa o destino antigo
      const sw = await h.adm(A, 'PATCH', `/vitrine/banners/${bn.id}`, { body: { action: 'MENU' } })
      assert.equal(sw.body.banner.productId, null)
      const lk = await h.adm(A, 'PATCH', `/vitrine/banners/${bn.id}`, { body: { action: 'LINK', url: 'https://exemplo.com/promo' } })
      assert.equal(lk.status, 200, JSON.stringify(lk.body))
      assert.equal((await pub()).url, 'https://exemplo.com/promo')
      await h.adm(A, 'DELETE', `/vitrine/banners/${bn.id}`)
    })

    it('imagem: envia, troca (a antiga sai do disco), valida o tipo e some junto com o banner', async () => {
      const bn = await banner(A, { placement: 'MENU', title: 'Com foto' })
      const put = (id: string, data: Buffer, type = 'image/png', co: Co = A) => h.adm(co, 'PUT', `/vitrine/banners/${id}/image`, { raw: data, contentType: type })

      assert.equal((await put(bn.id, Buffer.from('<html>oi</html>'.repeat(5)), 'image/png')).status, 415) // não é imagem
      assert.equal((await put(bn.id, png(), 'image/svg+xml')).status, 415)
      assert.equal((await put(bn.id, png(), 'image/png', B)).status, 404) // banner de outra empresa
      assert.equal((await put('00000000-0000-4000-8000-000000000000', png())).status, 404)

      const first = await put(bn.id, png(3000))
      assert.equal(first.status, 201, JSON.stringify(first.body))
      const url1 = first.body.banner.imageUrl as string
      assert.match(url1, /^\/api\/tenant\/media\/[a-f0-9]{32}\.png$/)
      const file1 = url1.split('/').pop()!
      assert.ok(existsSync(join(companyDir(h.cfg, A.id), file1)))
      const served = await h.t(A.slug, 'GET', url1)
      assert.equal(served.status, 200)
      assert.equal((await h.t(B.slug, 'GET', url1)).status, 404) // outra empresa não alcança a imagem

      const second = await put(bn.id, png(4000))
      assert.equal(second.status, 201)
      const file2 = (second.body.banner.imageUrl as string).split('/').pop()!
      assert.notEqual(file1, file2)
      assert.ok(!existsSync(join(companyDir(h.cfg, A.id), file1))) // a antiga saiu do disco
      assert.equal(await h.db.storedFile.count({ where: { companyId: A.id, bannerId: bn.id } }), 1)
      assert.equal(((await menu()).banners as any[]).find((x) => x.id === bn.id).imageUrl, second.body.banner.imageUrl)

      const rm = await h.adm(A, 'DELETE', `/vitrine/banners/${bn.id}/image`)
      assert.equal(rm.status, 200)
      assert.equal(rm.body.banner.imageUrl, null)
      assert.ok(!existsSync(join(companyDir(h.cfg, A.id), file2)))

      await put(bn.id, png(2500))
      const keep = (await vitrine()).banners.find((x: any) => x.id === bn.id).imageUrl.split('/').pop()
      assert.ok(existsSync(join(companyDir(h.cfg, A.id), keep)))
      assert.equal((await h.adm(A, 'DELETE', `/vitrine/banners/${bn.id}`)).status, 200)
      assert.ok(!existsSync(join(companyDir(h.cfg, A.id), keep))) // apagou o banner: a imagem vai junto
      assert.equal(await h.db.storedFile.count({ where: { companyId: A.id, kind: 'PROMO_BANNER' } }), 0)
    })

    it('a imagem do banner conta na cota de espaço da empresa (e sai da conta ao apagar)', async () => {
      const bn = await banner(A, { placement: 'MENU', title: 'Cota' })
      const before = (await companyUsage(h.db, A.id)).usedBytes
      const up = await h.adm(A, 'PUT', `/vitrine/banners/${bn.id}/image`, { raw: png(3500), contentType: 'image/png' })
      assert.equal(up.status, 201)
      assert.equal((await companyUsage(h.db, A.id)).usedBytes, before + 3500)
      assert.equal(up.body.banner.imageBytes, 3500)
      await h.adm(A, 'DELETE', `/vitrine/banners/${bn.id}`)
      assert.equal((await companyUsage(h.db, A.id)).usedBytes, before)
    })

    it('cada lugar aceita até 10 banners', async () => {
      const made: string[] = []
      for (let i = 0; i < 10; i++) made.push((await banner(A, { placement: 'MENU_MID', title: `B${i}` })).id)
      const r = await h.adm(A, 'POST', '/vitrine/banners', { body: { placement: 'MENU_MID', title: 'Passou' } })
      assert.equal(r.status, 400)
      assert.equal(r.body.code, 'LIMIT')
      await h.db.banner.deleteMany({ where: { id: { in: made } } })
    })

    it('isolamento: a outra empresa não vê nem mexe nos banners', async () => {
      const bn = await banner(A, { placement: 'HOME', title: 'Só da A' })
      assert.equal(((await menu(B)).banners as any[]).length, 0)
      assert.equal((await vitrine(B)).banners.length, 0)
      assert.equal((await h.adm(B, 'PATCH', `/vitrine/banners/${bn.id}`, { body: { title: 'invasão' } })).status, 404)
      assert.equal((await h.adm(B, 'DELETE', `/vitrine/banners/${bn.id}`)).status, 404)
      await h.adm(A, 'DELETE', `/vitrine/banners/${bn.id}`)
    })
  })

  describe('aparência do cardápio e permissões', () => {
    it('o dono escolhe escuro / claro / automático e o cardápio do cliente recebe', async () => {
      assert.equal((await h.adm(A, 'GET', '/settings')).body.settings.menuTheme, 'DARK')
      for (const t of ['LIGHT', 'AUTO', 'DARK']) {
        const r = await h.adm(A, 'PUT', '/settings', { body: { menuTheme: t } })
        assert.equal(r.status, 200, JSON.stringify(r.body))
        assert.equal(r.body.settings.menuTheme, t)
        assert.equal((await menu()).theme, t)
      }
      assert.equal((await h.adm(A, 'PUT', '/settings', { body: { menuTheme: 'ROXO' } })).status, 400)
      assert.equal((await menu(B)).theme, 'DARK') // a outra empresa não mudou
    })

    it('balcão mexe em banners e vitrines (como no cardápio) mas não na aparência; cozinha e garçom não entram', async () => {
      const counter = await h.mkStaff(A, 'Bia Balcão', 'COUNTER')
      const kitchen = await h.mkStaff(A, 'Kiko Cozinha', 'KITCHEN')
      const waiter = await h.mkStaff(A, 'Gui Garçom', 'WAITER')
      assert.equal((await h.adm(counter, 'GET', '/vitrine')).status, 200)
      const made = await h.adm(counter, 'POST', '/vitrine/banners', { body: { title: 'Do balcão' } })
      assert.equal(made.status, 201)
      await h.adm(counter, 'DELETE', `/vitrine/banners/${made.body.banner.id}`)
      assert.equal((await h.adm(counter, 'PUT', '/settings', { body: { menuTheme: 'LIGHT' } })).status, 403)
      for (const who of [kitchen, waiter]) {
        assert.equal((await h.adm(who, 'GET', '/vitrine')).status, 403)
        assert.equal((await h.adm(who, 'POST', '/vitrine/banners', { body: { title: 'x' } })).status, 403)
      }
      const anon = await h.t(A.slug, 'GET', '/api/tenant/admin/vitrine')
      assert.equal(anon.status, 401)
    })
  })

  describe('no banco', () => {
    it('só pode existir uma vitrine de fábrica de cada tipo; imagem de banner exige banner; cascata ao apagar', async () => {
      await assert.rejects(h.db.showcase.create({ data: { companyId: A.id, kind: 'BEST_SELLERS', title: 'Duplicada' } }))
      await assert.rejects(h.db.storedFile.create({ data: { companyId: A.id, kind: 'PROMO_BANNER', fileName: 'b'.repeat(32) + '.png', mime: 'image/png', bytes: 10 } })) // sem bannerId
      const bn = await h.db.banner.create({ data: { companyId: A.id, title: 'Teste', placement: 'MENU' } })
      await assert.rejects(h.db.storedFile.create({ data: { companyId: B.id, kind: 'PROMO_BANNER', fileName: 'c'.repeat(32) + '.png', mime: 'image/png', bytes: 10, bannerId: bn.id } })) // banner de outra empresa
      await assert.rejects(h.db.banner.create({ data: { companyId: A.id, title: 'Datas', startsOn: new Date('2026-12-20'), endsOn: new Date('2026-12-10') } }))
      await h.db.storedFile.create({ data: { companyId: A.id, kind: 'PROMO_BANNER', fileName: 'd'.repeat(32) + '.png', mime: 'image/png', bytes: 10, bannerId: bn.id } })
      await assert.rejects(h.db.storedFile.create({ data: { companyId: A.id, kind: 'PROMO_BANNER', fileName: 'e'.repeat(32) + '.png', mime: 'image/png', bytes: 10, bannerId: bn.id } })) // uma imagem por banner
      await h.db.banner.delete({ where: { id: bn.id } })
      assert.equal(await h.db.storedFile.count({ where: { companyId: A.id, bannerId: bn.id } }), 0)
    })
  })
})
