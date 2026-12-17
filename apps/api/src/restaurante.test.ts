/**
 * Testes do lado do RESTAURANTE (Dia 2): ativação do dono, login, categorias, produtos, fotos com cota, mesas, equipe e
 * isolamento entre empresas. Sobem a API de verdade contra um Postgres de verdade (banco descartável) e gravam fotos de verdade
 * numa pasta temporária. Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createApp } from './app.js'
import { createPrisma, type Db } from './db.js'
import type { Config } from './env.js'
import { hashPassword } from './lib/passwords.js'
import { hashSetupCode } from './lib/setup.js'
import { allCompaniesUsage } from './lib/storageUsage.js'
import { ROLE_PRESETS } from './shared/catalog.js'
import { createTestDatabase } from './testing/testDb.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

const PASSWORD = 'SenhaForte123'
type Res = { status: number; body: any; cookie?: string; headers: http.IncomingHttpHeaders; raw: Buffer }
type Co = { id: string; slug: string; cookie: string }

// Imagens de mentira, mas com a "assinatura" certa (é só isso que o servidor confere). `size` = tamanho total em bytes.
const png = (size = 2000) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(size - 8)])
const jpg = (size = 2000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(size - 4)])

describe('restaurante (Postgres real)', { skip }, () => {
  let testDb: Awaited<ReturnType<typeof createTestDatabase>>
  let db: Db
  let server: http.Server
  let port = 0
  let ctx: ReturnType<typeof createApp>['ctx']
  const uploadDir = mkdtempSync(join(tmpdir(), 'upvo-uploads-'))
  const cfg: Config = {
    port: 0, isProd: false, databaseUrl: '', jwtSecret: 'segredo-de-teste-com-mais-de-32-caracteres!!', baseDomain: 'localhost',
    panelSubdomain: 'painel', brand: 'Teste', trustProxy: 0, sessionHours: 8, role: 'main', controlUrl: null, nodeToken: null, uploadDir, pinPepper: 'pimenta-de-teste-com-mais-de-32-caracteres!!', pinSessionHours: 12,
  }

  const call = (method: string, path: string, o: { body?: unknown; raw?: Buffer; contentType?: string; cookie?: string; host?: string; port?: number; headers?: Record<string, string> } = {}) =>
    new Promise<Res>((resolve, reject) => {
      const payload = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body))
      const req = http.request(
        {
          host: '127.0.0.1', port: o.port ?? port, method, path,
          headers: {
            ...o.headers, host: o.host ?? `painel.localhost:${port}`,
            ...(payload ? { 'content-type': o.contentType ?? 'application/json', 'content-length': String(Buffer.byteLength(payload)) } : {}),
            ...(o.cookie ? { cookie: o.cookie } : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c) => chunks.push(c))
          res.on('end', () => {
            const raw = Buffer.concat(chunks)
            let body: any = null
            if (/json/.test(String(res.headers['content-type']))) body = raw.length ? JSON.parse(raw.toString('utf8')) : null
            resolve({ status: res.statusCode ?? 0, body, headers: res.headers, raw, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] })
          })
        },
      )
      req.on('error', reject)
      if (payload) req.write(payload)
      req.end()
    })

  /** Chamada ao endereço de uma empresa (slug.localhost). */
  const t = (slug: string, method: string, path: string, o: Parameters<typeof call>[2] = {}) => call(method, path, { ...o, host: `${slug}.localhost:${o.port ?? port}` })
  const adm = (c: Co, method: string, path: string, o: Parameters<typeof call>[2] = {}) => t(c.slug, method, `/api/tenant/admin${path}`, { cookie: c.cookie, ...o })

  let panel = ''
  const filesOnDisk = (companyId: string) => (existsSync(join(uploadDir, companyId)) ? readdirSync(join(uploadDir, companyId)) : [])

  /** Cria a empresa no painel, gera o link, e o dono ativa o acesso. Devolve o cookie do dono. */
  const mkCompany = async (slug: string, extra: Record<string, unknown> = {}): Promise<Co> => {
    const created = await call('POST', '/api/platform/companies', { cookie: panel, body: { name: `Empresa ${slug}`, slug, ...extra } })
    assert.equal(created.status, 201, JSON.stringify(created.body))
    return activate(slug, created.body.company.id)
  }
  const activate = async (slug: string, id: string, o: { port?: number } = {}): Promise<Co> => {
    const link = await call('POST', `/api/platform/companies/${id}/access`, { cookie: panel })
    assert.equal(link.status, 201, JSON.stringify(link.body))
    const act = await t(slug, 'POST', '/api/tenant/auth/activate', { port: o.port, body: { code: link.body.code, name: 'Dona do Café', email: `dono@${slug}.com`, password: PASSWORD } })
    assert.equal(act.status, 201, JSON.stringify(act.body))
    return { id, slug, cookie: act.cookie! }
  }
  const mkCategory = async (c: Co, name: string) => (await adm(c, 'POST', '/categories', { body: { name } })).body.category.id as string
  const productBody = (categoryId: string, over: Record<string, unknown> = {}) => ({ name: 'Cappuccino', categoryId, priceCents: 1250, prepMinMinutes: 5, prepMaxMinutes: 10, servesMin: 1, servesMax: 1, ...over })
  const mkProduct = async (c: Co, categoryId: string, over: Record<string, unknown> = {}) => {
    const r = await adm(c, 'POST', '/products', { body: productBody(categoryId, over) })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body.product.id as string
  }
  const upload = (c: Co, productId: string, data: Buffer, contentType = 'image/png') => adm(c, 'POST', `/products/${productId}/photos`, { raw: data, contentType })

  let A: Co
  let B: Co

  before(async () => {
    testDb = await createTestDatabase(adminUrl!)
    cfg.databaseUrl = testDb.url
    db = createPrisma(testDb.url)
    const made = createApp(db, cfg)
    ctx = made.ctx
    server = made.app.listen(0)
    port = (server.address() as AddressInfo).port
    await db.platformUser.create({ data: { handle: 'lara', name: 'Lara', email: 'lara@teste.com', role: 'OWNER', passwordHash: await hashPassword(PASSWORD), permissions: ROLE_PRESETS.OWNER.permissions, mustChangePassword: false } })
    panel = (await call('POST', '/api/platform/auth/login', { body: { identifier: 'lara', password: PASSWORD } })).cookie!
    A = await mkCompany('cafe-a')
    B = await mkCompany('cafe-b')
  })
  after(async () => {
    server?.close()
    await db?.$disconnect()
    await testDb?.drop()
    rmSync(uploadDir, { recursive: true, force: true })
  })

  // ───────────────────────── Acesso do dono ─────────────────────────
  describe('link de primeiro acesso do dono', () => {
    it('só quem tem companies.access gera o link; só o hash fica guardado; o código não vai para o log', async () => {
      await db.platformUser.create({ data: { handle: 'gerente', name: 'Gerente', email: 'g@teste.com', role: 'MANAGER', passwordHash: await hashPassword(PASSWORD), permissions: ROLE_PRESETS.MANAGER.permissions, mustChangePassword: false } })
      const mgr = (await call('POST', '/api/platform/auth/login', { body: { identifier: 'gerente', password: PASSWORD } })).cookie!
      assert.equal((await call('POST', `/api/platform/companies/${A.id}/access`, { cookie: mgr })).status, 403)
      assert.equal((await call('POST', `/api/platform/companies/${A.id}/access`)).status, 401)
      assert.equal((await call('POST', '/api/platform/companies/nao-e-uuid/access', { cookie: panel })).status, 404)

      const r = await call('POST', `/api/platform/companies/${A.id}/access`, { cookie: panel })
      assert.equal(r.status, 201)
      assert.equal(r.headers['cache-control'], 'no-store')
      assert.ok(r.body.code.length >= 30)
      const row = await db.company.findUniqueOrThrow({ where: { id: A.id } })
      assert.equal(row.setupCodeHash, hashSetupCode(r.body.code))
      assert.notEqual(row.setupCodeHash, r.body.code)
      const log = await call('GET', '/api/platform/audit?q=link%20de%20acesso', { cookie: panel })
      assert.ok(log.body.items.some((i: any) => i.summary.startsWith('@lara gerou o link de acesso do dono da empresa Empresa cafe-a')))
      assert.ok(!JSON.stringify(log.body).includes(r.body.code))
      const detail = await call('GET', `/api/platform/companies/${A.id}`, { cookie: panel })
      assert.equal(detail.body.access.pending, true)
    })

    it('código errado, senha fraca (não queima o link), uso único e link preso à empresa', async () => {
      const link = (await call('POST', `/api/platform/companies/${B.id}/access`, { cookie: panel })).body.code as string
      const body = { name: 'Outra Pessoa', email: 'outra@cafe-b.com', password: PASSWORD }
      assert.equal((await t('cafe-b', 'POST', '/api/tenant/auth/activate', { body: { ...body, code: 'x'.repeat(30) } })).body.code, 'BAD_SETUP_CODE')
      assert.equal((await t('cafe-b', 'POST', '/api/tenant/auth/activate', { body: { ...body, code: 'curto' } })).status, 400)
      // senha fraca: recusa SEM gastar o código
      const weak = await t('cafe-b', 'POST', '/api/tenant/auth/activate', { body: { ...body, code: link, password: 'curta' } })
      assert.equal(weak.body.code, 'WEAK_PASSWORD')
      // o código da empresa B não abre a empresa A
      const wrongCompany = await t('cafe-a', 'POST', '/api/tenant/auth/activate', { body: { ...body, code: link } })
      assert.equal(wrongCompany.body.code, 'BAD_SETUP_CODE')
      // dois cliques ao mesmo tempo: só um vence
      const [x, y] = await Promise.all([1, 2].map((n) => t('cafe-b', 'POST', '/api/tenant/auth/activate', { body: { ...body, email: `n${n}@cafe-b.com`, code: link } })))
      assert.deepEqual([x!.status, y!.status].sort(), [201, 400])
      // usado: não vale mais
      assert.equal((await t('cafe-b', 'POST', '/api/tenant/auth/activate', { body: { ...body, code: link } })).body.code, 'BAD_SETUP_CODE')
      assert.equal((await db.company.findUniqueOrThrow({ where: { id: B.id } })).setupCodeHash, null)
    })

    it('link vencido não vale; gerar outro invalida o anterior; serve para recuperar a senha do dono', async () => {
      const first = (await call('POST', `/api/platform/companies/${A.id}/access`, { cookie: panel })).body.code as string
      await db.company.update({ where: { id: A.id }, data: { setupCodeExpiresAt: new Date(Date.now() - 1000) } })
      const body = { name: 'Dona do Café', email: 'dono@cafe-a.com', password: 'NovaSenhaBoa789' }
      assert.equal((await t('cafe-a', 'POST', '/api/tenant/auth/activate', { body: { ...body, code: first } })).body.code, 'BAD_SETUP_CODE')
      const second = (await call('POST', `/api/platform/companies/${A.id}/access`, { cookie: panel })).body.code as string
      const third = (await call('POST', `/api/platform/companies/${A.id}/access`, { cookie: panel })).body.code as string
      assert.equal((await t('cafe-a', 'POST', '/api/tenant/auth/activate', { body: { ...body, code: second } })).status, 400) // o terceiro invalidou o segundo
      const ok = await t('cafe-a', 'POST', '/api/tenant/auth/activate', { body: { ...body, code: third } })
      assert.equal(ok.status, 201)
      // mesmo e-mail do dono: a senha foi trocada (recuperação), não duplicou a conta
      assert.equal(await db.companyUser.count({ where: { companyId: A.id, email: 'dono@cafe-a.com' } }), 1)
      assert.equal((await t('cafe-a', 'POST', '/api/tenant/auth/login', { body: { email: 'dono@cafe-a.com', password: PASSWORD } })).status, 401)
      const again = await t('cafe-a', 'POST', '/api/tenant/auth/login', { body: { email: 'dono@cafe-a.com', password: 'NovaSenhaBoa789' } })
      assert.equal(again.status, 200)
      A.cookie = again.cookie!
    })

    it('login: cookie próprio preso à empresa; o do painel e o de outra empresa não valem; 5 erros bloqueiam', async () => {
      const me = await t('cafe-a', 'GET', '/api/tenant/auth/me', { cookie: A.cookie })
      assert.equal(me.status, 200)
      assert.equal(me.body.user.role, 'OWNER')
      assert.equal(me.body.user.passwordHash, undefined)
      assert.equal((await t('cafe-a', 'GET', '/api/tenant/admin/categories')).status, 401)
      // token da empresa A no endereço da empresa B
      assert.equal((await t('cafe-b', 'GET', '/api/tenant/admin/categories', { cookie: A.cookie })).status, 401)
      // token do PAINEL no endereço da empresa
      assert.equal((await t('cafe-a', 'GET', '/api/tenant/admin/categories', { cookie: panel })).status, 401)
      assert.equal((await t('cafe-a', 'GET', '/api/tenant/admin/categories', { cookie: panel.replace('platform_token', 'company_token') })).status, 401)
      // e o inverso: o token da empresa não abre o painel
      assert.equal((await call('GET', '/api/platform/auth/me', { cookie: A.cookie.replace('company_token', 'platform_token') })).status, 401)
      // a conta de A não existe em B (mesmo e-mail, outra empresa = outra conta)
      assert.equal((await t('cafe-b', 'POST', '/api/tenant/auth/login', { body: { email: 'dono@cafe-a.com', password: 'NovaSenhaBoa789' } })).status, 401)
      for (let i = 0; i < 5; i++) await t('cafe-a', 'POST', '/api/tenant/auth/login', { body: { email: 'bruta@cafe-a.com', password: 'x' } })
      assert.equal((await t('cafe-a', 'POST', '/api/tenant/auth/login', { body: { email: 'bruta@cafe-a.com', password: 'x' } })).status, 429)
    })

    it('empresa suspensa: login, cardápio e admin saem do ar na hora; ao reativar, voltam', async () => {
      const C = await mkCompany('cafe-susp')
      assert.equal((await adm(C, 'GET', '/categories')).status, 200)
      await call('POST', `/api/platform/companies/${C.id}/status`, { cookie: panel, body: { status: 'SUSPENDED', reason: 'teste' } })
      const off = await adm(C, 'GET', '/categories')
      assert.equal(off.status, 403)
      assert.equal(off.body.code, 'TENANT_SUSPENDED')
      assert.equal((await t(C.slug, 'GET', '/api/tenant/menu')).status, 403)
      assert.equal((await t(C.slug, 'POST', '/api/tenant/auth/login', { body: { email: `dono@${C.slug}.com`, password: PASSWORD } })).status, 403)
      assert.equal((await call('POST', `/api/platform/companies/${C.id}/access`, { cookie: panel })).status, 409)
      await call('POST', `/api/platform/companies/${C.id}/status`, { cookie: panel, body: { status: 'ACTIVE' } })
      assert.equal((await adm(C, 'GET', '/categories')).status, 200)
    })
  })

  // ───────────────────────── Categorias e produtos ─────────────────────────
  describe('categorias e produtos', () => {
    it('categoria: nome único por empresa (sem diferenciar maiúsculas), outra empresa pode repetir', async () => {
      assert.equal((await adm(A, 'POST', '/categories', { body: { name: 'Cafés' } })).status, 201)
      const dup = await adm(A, 'POST', '/categories', { body: { name: 'cAFÉS' } })
      assert.equal(dup.status, 409)
      assert.equal(dup.body.error, 'Já existe uma categoria com esse nome.')
      assert.equal((await adm(B, 'POST', '/categories', { body: { name: 'Cafés' } })).status, 201)
      assert.equal((await adm(A, 'POST', '/categories', { body: { name: '   ' } })).status, 400)
      assert.equal((await adm(A, 'POST', '/categories', { body: { name: 'x'.repeat(41) } })).status, 400)
    })

    it('produto: preço em centavos > 0, tempo de preparo e "serve" obrigatórios, faixas coerentes', async () => {
      const cat = (await adm(A, 'GET', '/categories')).body.categories[0].id as string
      const bad = async (over: Record<string, unknown>) => (await adm(A, 'POST', '/products', { body: productBody(cat, over) })).status
      assert.equal(await bad({ priceCents: 0 }), 400)
      assert.equal(await bad({ priceCents: -5 }), 400)
      assert.equal(await bad({ priceCents: 12.5 }), 400)
      assert.equal(await bad({ prepMinMinutes: 10, prepMaxMinutes: 5 }), 400)
      assert.equal(await bad({ prepMaxMinutes: 481 }), 400)
      assert.equal(await bad({ servesMin: 3, servesMax: 2 }), 400)
      assert.equal(await bad({ servesMax: 51 }), 400)
      assert.equal((await adm(A, 'POST', '/products', { body: { name: 'Sem tempo', categoryId: cat, priceCents: 500 } })).status, 400)
      assert.equal(await bad({ categoryId: 'nao-e-uuid' }), 400)
      const ok = await adm(A, 'POST', '/products', { body: productBody(cat) })
      assert.equal(ok.status, 201)
      assert.equal(ok.body.product.priceCents, 1250)
      assert.equal(ok.body.product.active, true)
      assert.equal(ok.body.product.description, null)
      assert.deepEqual(ok.body.product.images, [])
      // editar: mudar só o preço mantém o resto; faixa nova é conferida com o que já existia
      const p = ok.body.product.id as string
      assert.equal((await adm(A, 'PATCH', `/products/${p}`, { body: { priceCents: 1400 } })).body.product.priceCents, 1400)
      assert.equal((await adm(A, 'PATCH', `/products/${p}`, { body: { prepMinMinutes: 30 } })).status, 400) // 30 > máximo atual (10)
      assert.equal((await adm(A, 'PATCH', `/products/${p}`, { body: { prepMinMinutes: 30, prepMaxMinutes: 40 } })).status, 200)
    })

    it('ISOLAMENTO: uma empresa não vê, edita nem apaga dados da outra (nem sabendo os ids)', async () => {
      const catA = (await adm(A, 'GET', '/categories')).body.categories[0].id as string
      const catB = (await adm(B, 'GET', '/categories')).body.categories[0].id as string
      const prodA = await mkProduct(A, catA, { name: 'Só da A' })
      // listas
      assert.ok(!JSON.stringify((await adm(B, 'GET', '/products')).body).includes('Só da A'))
      assert.ok(!JSON.stringify((await t('cafe-b', 'GET', '/api/tenant/menu')).body).includes('Só da A'))
      // por id
      assert.equal((await adm(B, 'PATCH', `/products/${prodA}`, { body: { priceCents: 1 } })).status, 404)
      assert.equal((await adm(B, 'DELETE', `/products/${prodA}`)).status, 404)
      assert.equal((await upload(B, prodA, png())).status, 404)
      assert.equal((await adm(B, 'PATCH', `/categories/${catA}`, { body: { name: 'Invadida' } })).status, 404)
      assert.equal((await adm(B, 'DELETE', `/categories/${catA}`)).status, 404)
      // produto da A numa categoria da B (e o contrário): recusado pela API...
      assert.equal((await adm(A, 'POST', '/products', { body: productBody(catB) })).status, 400)
      assert.equal((await adm(A, 'PATCH', `/products/${prodA}`, { body: { categoryId: catB } })).status, 400)
      // ...e, se o código falhar um dia, pelo BANCO (chave composta id+companyId)
      await assert.rejects(db.product.create({ data: { companyId: A.id, categoryId: catB, name: 'Invasor', priceCents: 100 } }))
      await assert.rejects(db.storedFile.create({ data: { companyId: B.id, kind: 'PRODUCT_IMAGE', fileName: 'a'.repeat(32) + '.png', mime: 'image/png', bytes: 10, productId: prodA } }))
      // nada mudou
      assert.equal((await db.product.findUniqueOrThrow({ where: { id: prodA } })).name, 'Só da A')
    })

    it('apagar categoria com produtos exige dizer para onde eles vão; nada some sem querer', async () => {
      const c1 = await mkCategory(A, 'Para apagar')
      const c2 = await mkCategory(A, 'Destino')
      const p = await mkProduct(A, c1, { name: 'Viajante' })
      const refuse = await adm(A, 'DELETE', `/categories/${c1}`)
      assert.equal(refuse.status, 409)
      assert.equal(refuse.body.code, 'CATEGORY_HAS_PRODUCTS')
      assert.equal((await adm(A, 'DELETE', `/categories/${c1}?reassignTo=${c1}`)).status, 400)
      assert.equal((await adm(A, 'DELETE', `/categories/${c1}?reassignTo=${(await adm(B, 'GET', '/categories')).body.categories[0].id}`)).status, 400) // categoria de OUTRA empresa
      assert.equal((await adm(A, 'DELETE', `/categories/${c1}?reassignTo=${c2}`)).status, 200)
      assert.equal((await db.product.findUniqueOrThrow({ where: { id: p } })).categoryId, c2)
      assert.equal(await db.category.count({ where: { id: c1 } }), 0)
      assert.equal((await adm(A, 'DELETE', `/categories/${c2}`)).status, 409) // ainda tem o produto
    })

    it('cardápio público: só produtos ativos, categoria sem produto ativo some, preço e faixas saem certos', async () => {
      const C = await mkCompany('cafe-menu')
      const doces = await mkCategory(C, 'Doces')
      const vazia = await mkCategory(C, 'Vazia')
      const inativa = await mkCategory(C, 'Só inativos')
      const bolo = await mkProduct(C, doces, { name: 'Bolo', priceCents: 1890, description: 'Fatia grande' })
      await mkProduct(C, doces, { name: 'Brownie', priceCents: 1200, servesMin: 1, servesMax: 2 })
      await mkProduct(C, inativa, { name: 'Escondido', active: false })
      const m = (await t(C.slug, 'GET', '/api/tenant/menu')).body
      assert.equal(m.company.name, 'Empresa cafe-menu')
      assert.deepEqual(m.categories.map((c: any) => c.name), ['Doces'])
      assert.deepEqual(m.categories[0].products.map((p: any) => p.name), ['Bolo', 'Brownie'])
      assert.deepEqual(m.categories[0].products[0], { id: bolo, name: 'Bolo', description: 'Fatia grande', priceCents: 1890, soldOut: false, prep: { min: 5, max: 10 }, serves: { min: 1, max: 1 }, images: [], video: null, options: [] })
      assert.ok(!JSON.stringify(m).includes('Escondido') && !JSON.stringify(m).includes(vazia))
      // desativar tira do cardápio, mas o admin continua vendo
      await adm(C, 'PATCH', `/products/${bolo}`, { body: { active: false } })
      assert.deepEqual((await t(C.slug, 'GET', '/api/tenant/menu')).body.categories[0].products.map((p: any) => p.name), ['Brownie'])
      assert.equal((await adm(C, 'GET', '/products')).body.products.length, 3)
    })
  })

  // ───────────────────────── Fotos e cota ─────────────────────────
  describe('fotos no disco, limites e cota de espaço', () => {
    let co: Co
    let prod: string
    before(async () => {
      co = await mkCompany('cafe-fotos')
      prod = await mkProduct(co, await mkCategory(co, 'Cafés'))
    })

    it('foto válida: grava com nome sorteado, aparece no cardápio, é servida com cabeçalhos seguros e conta na cota', async () => {
      const data = jpg(3000)
      const up = await upload(co, prod, data, 'image/jpeg')
      assert.equal(up.status, 201, JSON.stringify(up.body))
      assert.match(up.body.image.url, /^\/api\/tenant\/media\/[a-f0-9]{32}\.jpg$/)
      assert.equal(up.body.image.bytes, 3000)
      const files = filesOnDisk(co.id)
      assert.equal(files.length, 1)
      assert.ok(up.body.image.url.endsWith(files[0]!))
      const menu = (await t(co.slug, 'GET', '/api/tenant/menu')).body
      assert.deepEqual(menu.categories[0].products[0].images, [up.body.image.url])
      // servir: sem login (é o cardápio público), tipo certo, nosniff, cache longo
      const img = await t(co.slug, 'GET', up.body.image.url)
      assert.equal(img.status, 200)
      assert.equal(img.headers['content-type'], 'image/jpeg')
      assert.equal(img.headers['x-content-type-options'], 'nosniff')
      assert.match(String(img.headers['cache-control']), /immutable/)
      assert.ok(img.raw.equals(data))
      // cota
      const st = (await adm(co, 'GET', '/storage')).body
      assert.equal(st.usedBytes, 3000)
      assert.equal(st.files, 1)
      assert.equal(st.quotaBytes, 5120 * 1024 * 1024)
      // painel da UPVO: número ao vivo no detalhe e coluna atualizada para a lista
      const detail = (await call('GET', `/api/platform/companies/${co.id}`, { cookie: panel })).body
      assert.deepEqual({ used: detail.storage.usedBytes, files: detail.storage.files, live: detail.storage.live, quota: detail.storage.quotaBytes }, { used: 3000, files: 1, live: true, quota: 5120 * 1024 * 1024 })
      const list = (await call('GET', '/api/platform/companies', { cookie: panel })).body.companies.find((c: any) => c.id === co.id)
      assert.equal(list.storage.usedBytes, 3000)
    })

    it('arquivos maliciosos ou de tipo errado são recusados e nada é gravado', async () => {
      const before = filesOnDisk(co.id).length
      const html = Buffer.from('<html><script>alert(1)</script></html>'.padEnd(200, ' '))
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'.padEnd(200, ' '))
      // HTML/SVG fingindo ser imagem: o Content-Type mente, mas os primeiros bytes não
      assert.equal((await upload(co, prod, html, 'image/png')).status, 415)
      assert.equal((await upload(co, prod, svg, 'image/jpeg')).status, 415)
      assert.equal((await upload(co, prod, png(), 'image/svg+xml')).status, 415) // tipo não aceito
      assert.equal((await upload(co, prod, png(), 'text/html')).status, 415)
      assert.equal((await upload(co, prod, Buffer.from('GIF89a' + 'x'.repeat(100)), 'image/png')).status, 415) // GIF fora
      assert.equal((await upload(co, prod, Buffer.alloc(0), 'image/png')).status, 415)
      assert.equal((await upload(co, prod, Buffer.from([0x89, 0x50]), 'image/png')).status, 415) // curto demais
      assert.equal((await adm(co, 'POST', `/products/${prod}/photos`, { body: { x: 1 } })).status, 415) // JSON no lugar da imagem
      assert.equal(filesOnDisk(co.id).length, before)
      // 5 MB é o limite; 1 byte acima já é recusado (413)
      const big = await upload(co, prod, png(5 * 1024 * 1024 + 1))
      assert.equal(big.status, 413)
      assert.equal(big.body.code, 'TOO_LARGE')
      assert.equal((await upload(co, prod, png(5 * 1024 * 1024))).status, 201) // exatamente 5 MB passa
      assert.equal(filesOnDisk(co.id).length, before + 1)
    })

    it('no máximo 3 fotos por produto; apagar libera vaga e some do disco; reordenar muda a capa', async () => {
      const p = await mkProduct(co, (await adm(co, 'GET', '/categories')).body.categories[0].id, { name: 'Três fotos' })
      const ids: string[] = []
      for (let i = 0; i < 3; i++) {
        const r = await upload(co, p, png(1000 + i), 'image/png')
        assert.equal(r.status, 201)
        ids.push(r.body.image.id)
      }
      const fourth = await upload(co, p, png())
      assert.equal(fourth.status, 409)
      assert.equal(fourth.body.code, 'PHOTO_LIMIT')
      // reordenar: a lista tem que ser exatamente as fotos do produto
      assert.equal((await adm(co, 'PUT', `/products/${p}/photos/order`, { body: { order: [ids[2], ids[0]] } })).status, 400)
      assert.equal((await adm(co, 'PUT', `/products/${p}/photos/order`, { body: { order: [ids[2], ids[0], ids[0]] } })).status, 400)
      assert.equal((await adm(co, 'PUT', `/products/${p}/photos/order`, { body: { order: [ids[2], ids[0], ids[1]] } })).status, 200)
      const list = (await adm(co, 'GET', '/products')).body.products.find((x: any) => x.id === p)
      assert.deepEqual(list.images.map((i: any) => i.id), [ids[2], ids[0], ids[1]])
      // apagar uma
      const diskBefore = filesOnDisk(co.id).length
      assert.equal((await adm(co, 'DELETE', `/products/${p}/photos/${ids[0]}`)).status, 200)
      assert.equal(filesOnDisk(co.id).length, diskBefore - 1)
      assert.equal((await adm(co, 'DELETE', `/products/${p}/photos/${ids[0]}`)).status, 404)
      assert.equal((await upload(co, p, png(), 'image/png')).status, 201)
      // apagar o produto apaga as fotos do banco e do disco
      const n = filesOnDisk(co.id).length
      assert.equal((await adm(co, 'DELETE', `/products/${p}`)).status, 200)
      assert.equal(filesOnDisk(co.id).length, n - 3)
      assert.equal(await db.storedFile.count({ where: { productId: p } }), 0)
    })

    it('os arquivos no disco e as linhas do banco sempre batem (cota não "vaza")', async () => {
      const rows = await db.storedFile.findMany({ where: { companyId: co.id } })
      assert.deepEqual(filesOnDisk(co.id).sort(), rows.map((r) => r.fileName).sort())
      const detail = (await call('GET', `/api/platform/companies/${co.id}`, { cookie: panel })).body
      assert.equal(detail.storage.usedBytes, rows.reduce((s, r) => s + r.bytes, 0))
    })

    it('COTA: passou do espaço da empresa, o upload é recusado, não deixa arquivo órfão e apagar libera espaço', async () => {
      const q = await mkCompany('cafe-cota')
      await db.company.update({ where: { id: q.id }, data: { storageQuotaMb: 1 } })
      ctx.tenants.invalidate() // (em produção o cache vence sozinho em até 15 s)
      const cat = await mkCategory(q, 'Cafés')
      const p1 = await mkProduct(q, cat, { name: 'Um' })
      const first = await upload(q, p1, png(400 * 1024))
      const second = await upload(q, p1, png(400 * 1024))
      assert.equal(first.status, 201)
      assert.equal(second.status, 201)
      const over = await upload(q, p1, png(400 * 1024)) // 1,2 MB > 1 MB
      assert.equal(over.status, 409)
      assert.equal(over.body.code, 'QUOTA_EXCEEDED')
      assert.match(over.body.error, /espaço desta empresa acabou/)
      assert.equal(filesOnDisk(q.id).length, 2) // nada ficou órfão
      assert.equal((await adm(q, 'GET', '/storage')).body.usedBytes, 800 * 1024)
      // uma foto menor ainda cabe
      assert.equal((await upload(q, p1, png(100 * 1024))).status, 201)
      // apagar libera espaço
      await adm(q, 'DELETE', `/products/${p1}/photos/${first.body.image.id}`)
      assert.equal((await upload(q, p1, png(300 * 1024))).status, 201)
      // a cota é por empresa: a outra não é afetada
      assert.equal((await upload(co, prod, png(1000))).status, 201)
    })

    it('uploads simultâneos não furam o limite de 3 fotos (um de cada vez por empresa)', async () => {
      const k = await mkCompany('cafe-corrida')
      const p = await mkProduct(k, await mkCategory(k, 'Cafés'))
      const results = await Promise.all(Array.from({ length: 6 }, () => upload(k, p, png(10_000))))
      assert.deepEqual(results.map((r) => r.status).sort(), [201, 201, 201, 409, 409, 409])
      assert.equal(await db.storedFile.count({ where: { productId: p } }), 3)
      assert.equal(filesOnDisk(k.id).length, 3)
    })

    it('SEGURANÇA da rota de fotos: sem ../, só o formato sorteado, e foto de uma empresa não sai pelo endereço de outra', async () => {
      const mine = (await adm(co, 'GET', '/products')).body.products.flatMap((p: any) => p.images)[0].url as string
      assert.equal((await t(co.slug, 'GET', mine)).status, 200)
      assert.equal((await t(B.slug, 'GET', mine)).status, 404) // mesmo nome, outro endereço: a pasta é a da empresa do endereço
      for (const bad of ['..%2F..%2Fetc%2Fpasswd', '..%2f' + mine.split('/').pop(), 'abc.png', `${'a'.repeat(32)}.svg`, `${'a'.repeat(32)}.png`, `${'A'.repeat(32)}.png`, '%2e%2e', 'a.png%00.jpg']) {
        const r = await t(co.slug, 'GET', `/api/tenant/media/${bad}`)
        assert.equal(r.status, 404, bad)
      }
    })

    it('a foto de uma empresa suspensa não é servida', async () => {
      const s = await mkCompany('cafe-foto-susp')
      const p = await mkProduct(s, await mkCategory(s, 'Cafés'))
      const url = (await upload(s, p, png())).body.image.url as string
      assert.equal((await t(s.slug, 'GET', url)).status, 200)
      await call('POST', `/api/platform/companies/${s.id}/status`, { cookie: panel, body: { status: 'SUSPENDED', reason: 'teste' } })
      assert.equal((await t(s.slug, 'GET', url)).status, 403)
    })
  })

  // ───────────────────────── Mesas ─────────────────────────
  describe('mesas e códigos de QR/NFC', () => {
    it('criar uma, criar várias (puladas as que existem), limites e códigos aleatórios únicos', async () => {
      const m = await mkCompany('cafe-mesas')
      assert.equal((await adm(m, 'POST', '/tables', { body: { number: 'Varanda 1' } })).status, 201)
      assert.equal((await adm(m, 'POST', '/tables', { body: { number: 'Varanda 1' } })).status, 409)
      assert.equal((await adm(m, 'POST', '/tables', { body: { number: '' } })).status, 400)
      assert.equal((await adm(m, 'POST', '/tables', { body: { number: '../x' } })).status, 400)
      assert.equal((await adm(m, 'POST', '/tables', { body: { number: '1234567890123' } })).status, 400)
      const batch = await adm(m, 'POST', '/tables', { body: { from: 1, to: 12 } })
      assert.deepEqual(batch.body, { created: 12, skipped: 0 })
      assert.deepEqual((await adm(m, 'POST', '/tables', { body: { from: 10, to: 14 } })).body, { created: 2, skipped: 3 })
      assert.equal((await adm(m, 'POST', '/tables', { body: { from: 5, to: 1 } })).status, 400)
      assert.equal((await adm(m, 'POST', '/tables', { body: { from: 1, to: 300 } })).status, 400) // máx. 200 por vez
      const list = (await adm(m, 'GET', '/tables')).body.tables as { number: string; qrCode: string; nfcCode: string }[]
      assert.deepEqual(list.map((x) => x.number).slice(0, 4), ['1', '2', '3', '4']) // ordem natural: 2 antes de 10
      assert.equal(list.at(-1)!.number, 'Varanda 1')
      const codes = list.flatMap((x) => [x.qrCode, x.nfcCode])
      assert.equal(new Set(codes).size, codes.length)
      assert.ok(codes.every((c) => /^[A-Za-z0-9_-]{12}$/.test(c)))
      assert.ok(!codes.some((c) => /^M?\d+$/.test(c))) // nada "adivinhável" como M01
    })

    it('o código do QR e o da NFC levam à mesa; código errado ou de outra empresa não; trocar o código invalida o impresso', async () => {
      const x = await mkCompany('cafe-qr')
      const y = await mkCompany('cafe-qr2')
      await adm(x, 'POST', '/tables', { body: { number: '7' } })
      await adm(y, 'POST', '/tables', { body: { number: '7' } })
      const tbl = (await adm(x, 'GET', '/tables')).body.tables[0]
      const tblY = (await adm(y, 'GET', '/tables')).body.tables[0]
      assert.deepEqual((await t(x.slug, 'GET', `/api/tenant/table/${tbl.qrCode}`)).body, { table: { number: '7' } })
      assert.equal((await t(x.slug, 'GET', `/api/tenant/table/${tbl.nfcCode}`)).status, 200)
      assert.equal((await t(x.slug, 'GET', `/api/tenant/table/${tblY.qrCode}`)).status, 404) // código da OUTRA empresa
      assert.equal((await t(x.slug, 'GET', '/api/tenant/table/M07')).status, 404)
      assert.equal((await t(x.slug, 'GET', '/api/tenant/table/curto')).status, 404)
      assert.equal((await adm(x, 'POST', `/tables/${tbl.id}/rotate`, { body: { which: 'qr' } })).status, 200)
      assert.equal((await t(x.slug, 'GET', `/api/tenant/table/${tbl.qrCode}`)).status, 404) // o QR impresso antigo morreu
      assert.equal((await t(x.slug, 'GET', `/api/tenant/table/${tbl.nfcCode}`)).status, 200) // a NFC continua
      const after = (await adm(x, 'GET', '/tables')).body.tables[0]
      assert.notEqual(after.qrCode, tbl.qrCode)
      assert.equal(after.nfcCode, tbl.nfcCode)
      assert.equal((await adm(y, 'POST', `/tables/${tbl.id}/rotate`, { body: { which: 'both' } })).status, 404) // mesa de outra empresa
      assert.equal((await adm(y, 'DELETE', `/tables/${tbl.id}`)).status, 404)
      assert.equal((await adm(x, 'DELETE', `/tables/${tbl.id}`)).status, 200)
    })
  })

  // ───────────────────────── Equipe ─────────────────────────
  describe('equipe do restaurante', () => {
    it('dono cria funcionário (senha temporária aparece uma vez); funcionário só mexe no cardápio; troca de senha obrigatória', async () => {
      const e = await mkCompany('cafe-equipe')
      const made = await adm(e, 'POST', '/team', { body: { name: 'Caio Caixa', email: 'Caio@cafe-equipe.com' } })
      assert.equal(made.status, 201)
      assert.equal(made.body.user.email, 'caio@cafe-equipe.com')
      assert.equal(made.body.user.role, 'STAFF')
      assert.equal(made.body.user.passwordHash, undefined)
      assert.ok(made.body.tempPassword.length >= 16)
      assert.ok(!JSON.stringify((await adm(e, 'GET', '/team')).body).includes(made.body.tempPassword))
      assert.equal((await adm(e, 'POST', '/team', { body: { name: 'Repetido', email: 'caio@cafe-equipe.com' } })).status, 409)

      const login = await t(e.slug, 'POST', '/api/tenant/auth/login', { body: { email: 'caio@cafe-equipe.com', password: made.body.tempPassword } })
      assert.equal(login.body.mustChangePassword, true)
      const staff: Co = { id: e.id, slug: e.slug, cookie: login.cookie! }
      assert.equal((await adm(staff, 'GET', '/categories')).body.code, 'PASSWORD_CHANGE_REQUIRED')
      const weak = await t(e.slug, 'POST', '/api/tenant/auth/password', { cookie: staff.cookie, body: { currentPassword: made.body.tempPassword, newPassword: 'curta' } })
      assert.equal(weak.status, 400)
      assert.equal((await t(e.slug, 'POST', '/api/tenant/auth/password', { cookie: staff.cookie, body: { currentPassword: made.body.tempPassword, newPassword: 'SenhaDoCaio123' } })).status, 200)
      assert.equal((await adm(staff, 'GET', '/categories')).status, 200)
      assert.equal((await adm(staff, 'POST', '/categories', { body: { name: 'Feito pelo Caio' } })).status, 201)
      // equipe e conta: só o dono
      assert.equal((await adm(staff, 'GET', '/team')).status, 403)
      assert.equal((await adm(staff, 'POST', '/team', { body: { name: 'Golpe', email: 'g@x.com', role: 'OWNER' } })).status, 403)
      assert.equal((await adm(staff, 'PATCH', `/team/${made.body.user.id}`, { body: { role: 'OWNER' } })).status, 403)

      // desativar: o cookie que ele já tinha para de valer NA HORA
      assert.equal((await adm(e, 'PATCH', `/team/${made.body.user.id}`, { body: { active: false } })).status, 200)
      assert.equal((await adm(staff, 'GET', '/categories')).status, 401)
      assert.equal((await t(e.slug, 'POST', '/api/tenant/auth/login', { body: { email: 'caio@cafe-equipe.com', password: 'SenhaDoCaio123' } })).status, 401)
      // reativar com senha nova (reset): nova senha temporária, e a antiga não vale
      const reset = await adm(e, 'PATCH', `/team/${made.body.user.id}`, { body: { active: true, resetPassword: true } })
      assert.equal(reset.status, 200)
      assert.ok(reset.body.tempPassword)
      assert.equal((await t(e.slug, 'POST', '/api/tenant/auth/login', { body: { email: 'caio@cafe-equipe.com', password: 'SenhaDoCaio123' } })).status, 401)
      assert.equal((await t(e.slug, 'POST', '/api/tenant/auth/login', { body: { email: 'caio@cafe-equipe.com', password: reset.body.tempPassword } })).status, 200)
    })

    it('a empresa nunca fica sem dono: o dono não desativa nem rebaixa a si mesmo; conta de outra empresa é intocável', async () => {
      const e = await mkCompany('cafe-donos')
      const me = (await t(e.slug, 'GET', '/api/tenant/auth/me', { cookie: e.cookie })).body.user.id as string
      assert.equal((await adm(e, 'PATCH', `/team/${me}`, { body: { active: false } })).status, 409)
      assert.equal((await adm(e, 'PATCH', `/team/${me}`, { body: { role: 'STAFF' } })).status, 409)
      // dois donos: um pode desativar o outro, mas o último que sobra é protegido
      const second = await adm(e, 'POST', '/team', { body: { name: 'Sócia', email: 'socia@cafe-donos.com', role: 'OWNER' } })
      const secondCookie = (await t(e.slug, 'POST', '/api/tenant/auth/login', { body: { email: 'socia@cafe-donos.com', password: second.body.tempPassword } })).cookie!
      await t(e.slug, 'POST', '/api/tenant/auth/password', { cookie: secondCookie, body: { currentPassword: second.body.tempPassword, newPassword: 'SenhaDaSocia123' } })
      assert.equal((await adm({ ...e, cookie: secondCookie }, 'PATCH', `/team/${me}`, { body: { active: false } })).status, 200)
      assert.equal((await adm({ ...e, cookie: secondCookie }, 'PATCH', `/team/${second.body.user.id}`, { body: { active: false } })).status, 409)
      // outra empresa não alcança as contas desta
      assert.equal((await adm(B, 'PATCH', `/team/${second.body.user.id}`, { body: { active: false } })).status, 404)
    })
  })

  // ───────────────────────── Exportação ─────────────────────────
  describe('exportação inclui o que o restaurante cadastrou', () => {
    it('pacote com contas (sem senha), categorias, produtos, fotos (metadados) e mesas', async () => {
      const x = await mkCompany('cafe-export')
      const cat = await mkCategory(x, 'Cafés')
      const p = await mkProduct(x, cat, { name: 'Expresso' })
      await upload(x, p, png(1234))
      await adm(x, 'POST', '/tables', { body: { from: 1, to: 3 } })
      const r = await call('POST', `/api/platform/companies/${x.id}/export`, { cookie: panel })
      assert.equal(r.status, 200)
      const b = JSON.parse(r.raw.toString('utf8'))
      assert.equal(b.formatVersion, 3)
      assert.equal(b.tenantData.included, true)
      assert.equal(b.companyUsers.length, 1)
      assert.equal(b.companyUsers[0].email, 'dono@cafe-export.com')
      assert.deepEqual(b.categories.map((c: any) => c.name), ['Cafés'])
      assert.deepEqual(b.products.map((q: any) => [q.name, q.priceCents]), [['Expresso', 1250]])
      assert.equal(b.files.length, 1)
      assert.equal(b.files[0].bytes, 1234)
      assert.equal(b.tables.length, 3)
      assert.ok(!r.raw.toString('utf8').includes('passwordHash'))
      assert.ok(!/\$2[aby]\$/.test(r.raw.toString('utf8'))) // nenhum hash de senha (bcrypt) no arquivo
      assert.ok(!b.pendingModules.includes('cardapio') && !b.pendingModules.includes('mesas') && !b.pendingModules.includes('midias'))
      assert.deepEqual([b.stockItems, b.recipeLines, b.stockMovements], [[], [], []], 'estoque vazio, mas as seções existem')
      // dados de OUTRA empresa não entram
      assert.ok(!JSON.stringify(b).includes('Só da A'))
    })
  })

  // ───────────────────────── Servidor secundário ─────────────────────────
  describe('empresa em servidor secundário', () => {
    let nodeServerId = ''
    let nodeToken = ''
    let nodeServer: http.Server
    let nodePort = 0
    let R: Co

    /** O servidor secundário de teste fala com o painel pelo mesmo caminho HTTP de verdade (só o "DNS" é fingido). */
    const controlFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url))
      const r = await call(init?.method ?? 'GET', u.pathname, { headers: init?.headers as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : undefined, host: `painel.localhost:${port}` })
      return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body }
    }) as unknown as typeof fetch

    before(async () => {
      const s = await call('POST', '/api/platform/servers', { cookie: panel, body: { name: 'Servidor Rio', slug: 'rio' } })
      nodeServerId = s.body.server.id
      nodeToken = s.body.token
      const made = createApp(db, { ...cfg, role: 'node', controlUrl: 'http://painel.localhost', nodeToken }, { controlFetch })
      nodeServer = made.app.listen(0)
      nodePort = (nodeServer.address() as AddressInfo).port
      const c = await call('POST', '/api/platform/companies', { cookie: panel, body: { name: 'Café do Rio', slug: 'cafe-rio', serverId: nodeServerId } })
      assert.equal(c.status, 201, JSON.stringify(c.body))
      R = await activate('cafe-rio', c.body.company.id, { port: nodePort })
    })
    after(() => nodeServer?.close())

    it('o dono ativa o acesso NO servidor secundário (o código é conferido e gasto no painel central)', async () => {
      assert.ok(R.cookie.startsWith('company_token='))
      assert.equal((await db.company.findUniqueOrThrow({ where: { id: R.id } })).setupCodeHash, null)
      // o servidor secundário não consegue gastar o código de empresa que mora em OUTRO servidor
      const codeA = (await call('POST', `/api/platform/companies/${A.id}/access`, { cookie: panel })).body.code as string
      const r = await call('POST', '/api/node/tenants/cafe-a/setup', { headers: { authorization: `Bearer ${nodeToken}` }, body: { code: codeA } })
      assert.equal(r.status, 400)
      assert.ok((await db.company.findUniqueOrThrow({ where: { id: A.id } })).setupCodeHash) // continua valendo para quem de direito
      const viaNode = await t('cafe-a', 'POST', '/api/tenant/auth/activate', { port: nodePort, body: { code: codeA, name: 'Intruso', email: 'x@x.com', password: PASSWORD } })
      assert.equal(viaNode.status, 404) // a empresa A nem é atendida por este servidor
      // sem chave, nada
      assert.equal((await call('POST', '/api/node/tenants/cafe-rio/setup', { body: { code: codeA } })).status, 401)
    })

    it('cardápio e fotos funcionam no servidor secundário; o painel recebe o espaço usado pelo sinal de vida (heartbeat)', async () => {
      const cat = await adm(R, 'POST', '/categories', { port: nodePort, body: { name: 'Cafés' } })
      assert.equal(cat.status, 201, JSON.stringify(cat.body))
      const p = await adm(R, 'POST', '/products', { port: nodePort, body: productBody(cat.body.category.id) })
      const up = await adm(R, 'POST', `/products/${p.body.product.id}/photos`, { port: nodePort, raw: png(7777), contentType: 'image/png' })
      assert.equal(up.status, 201, JSON.stringify(up.body))
      assert.equal((await t('cafe-rio', 'GET', up.body.image.url, { port: nodePort })).status, 200)
      assert.equal((await adm(R, 'GET', '/storage', { port: nodePort })).body.usedBytes, 7777)
      // antes do sinal de vida o painel ainda não sabe
      const before = (await call('GET', `/api/platform/companies/${R.id}`, { cookie: panel })).body.storage
      assert.equal(before.live, false)
      assert.equal(before.usedBytes, 0)
      // o servidor secundário manda o resumo. Empresas de OUTROS servidores no resumo são ignoradas.
      const usage = [...(await allCompaniesUsage(db)), { companyId: A.id, usedBytes: 999_999_999, files: 99 }]
      const hb = await call('POST', '/api/node/heartbeat', { headers: { authorization: `Bearer ${nodeToken}` }, body: { version: '1', usage } })
      assert.equal(hb.status, 200)
      const after = (await call('GET', `/api/platform/companies/${R.id}`, { cookie: panel })).body.storage
      assert.equal(after.usedBytes, 7777)
      assert.equal(after.files, 1)
      assert.ok(after.reportedAt)
      const a = await db.company.findUniqueOrThrow({ where: { id: A.id } })
      assert.notEqual(Number(a.storageUsedBytes), 999_999_999) // a empresa A não mora no servidor do Rio
      // apagou tudo → o próximo resumo (sem a empresa na lista) zera
      await adm(R, 'DELETE', `/products/${p.body.product.id}`, { port: nodePort })
      await call('POST', '/api/node/heartbeat', { headers: { authorization: `Bearer ${nodeToken}` }, body: { usage: [] } })
      assert.equal((await call('GET', `/api/platform/companies/${R.id}`, { cookie: panel })).body.storage.usedBytes, 0)
      // heartbeat sem o campo de espaço (versão antiga) não mexe nos números
      await call('POST', '/api/node/heartbeat', { headers: { authorization: `Bearer ${nodeToken}` }, body: { version: '0' } })
      assert.equal((await call('GET', `/api/platform/companies/${R.id}`, { cookie: panel })).body.storage.usedBytes, 0)
      assert.equal((await call('POST', '/api/node/heartbeat', { headers: { authorization: `Bearer ${nodeToken}` }, body: { usage: [{ companyId: 'x', usedBytes: 1, files: 1 }] } })).status, 400)
    })

    it('exportar pelo painel uma empresa de servidor secundário avisa que os dados do restaurante estão lá', async () => {
      const r = await call('POST', `/api/platform/companies/${R.id}/export`, { cookie: panel })
      const b = JSON.parse(r.raw.toString('utf8'))
      assert.equal(b.tenantData.included, false)
      assert.equal(b.tenantData.server, 'rio')
      assert.equal(b.products, undefined)
    })
  })

  // Por último: estes testes esgotam o limite de tentativas por IP (em memória), que vale para o resto da execução.
  describe('limites de tentativas', () => {
    it('adivinhar códigos de mesa é barrado depois de muitos erros', async () => {
      const slug = 'cafe-a'
      let last = 0
      for (let i = 0; i < 45; i++) last = (await t(slug, 'GET', `/api/tenant/table/${randomBytes(9).toString('base64url')}`)).status
      assert.equal(last, 429)
    })
    it('tentar ativar com códigos inventados é barrado', async () => {
      let last = 0
      for (let i = 0; i < 12; i++) last = (await t('cafe-b', 'POST', '/api/tenant/auth/activate', { body: { code: randomBytes(24).toString('base64url'), name: 'Alguém', email: 'a@b.com', password: PASSWORD } })).status
      assert.equal(last, 429)
    })
  })
})
