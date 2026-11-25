/**
 * Testes de ponta a ponta: sobem a API de verdade, contra um Postgres de verdade (banco descartável),
 * e conferem as regras que NÃO podem quebrar: permissões, auditoria, bloqueio de empresa suspensa, cobranças.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { createApp } from './app.js'
import { createPrisma, type Db } from './db.js'
import type { Config } from './env.js'
import { hashPassword } from './lib/passwords.js'
import { TenantCache } from './lib/tenant.js'
import { ROLE_PRESETS } from './shared/catalog.js'
import { createTestDatabase } from './testing/testDb.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

const PASSWORD = 'SenhaForte123'
type Res = { status: number; body: any; cookie?: string }

describe('API da plataforma (Postgres real)', { skip }, () => {
  let testDb: Awaited<ReturnType<typeof createTestDatabase>>
  let db: Db
  let server: http.Server
  let port = 0
  const cfg: Config = {
    port: 0, isProd: false, databaseUrl: '', jwtSecret: 'segredo-de-teste-com-mais-de-32-caracteres!!', baseDomain: 'localhost',
    panelSubdomain: 'painel', brand: 'Teste', trustProxy: 0, sessionHours: 8,
  }

  /** Chamada HTTP com Host e cookie à escolha (fetch não deixa trocar o Host, por isso http.request). */
  const call = (method: string, path: string, o: { body?: unknown; cookie?: string; host?: string; origin?: string } = {}) =>
    new Promise<Res>((resolve, reject) => {
      const payload = o.body === undefined ? undefined : JSON.stringify(o.body)
      const req = http.request(
        { host: '127.0.0.1', port, method, path, headers: { host: o.host ?? `painel.localhost:${port}`, ...(payload ? { 'content-type': 'application/json' } : {}), ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.origin ? { origin: o.origin } : {}) } },
        (res) => {
          let data = ''
          res.on('data', (c) => (data += c))
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data ? JSON.parse(data) : null, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] }))
        },
      )
      req.on('error', reject)
      if (payload) req.write(payload)
      req.end()
    })

  const mkUser = async (handle: string, role: keyof typeof ROLE_PRESETS, extra: { permissions?: string[]; mustChangePassword?: boolean } = {}) =>
    db.platformUser.create({
      data: {
        handle, name: handle, email: `${handle}@teste.com`, role, passwordHash: await hashPassword(PASSWORD),
        permissions: extra.permissions ?? ROLE_PRESETS[role].permissions, mustChangePassword: extra.mustChangePassword ?? false,
      },
    })
  const login = async (handle: string) => {
    const r = await call('POST', '/api/platform/auth/login', { body: { identifier: handle, password: PASSWORD } })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return r.cookie!
  }

  before(async () => {
    testDb = await createTestDatabase(adminUrl!)
    cfg.databaseUrl = testDb.url
    db = createPrisma(testDb.url)
    const { app } = createApp(db, cfg)
    server = app.listen(0)
    port = (server.address() as AddressInfo).port
  })
  after(async () => {
    server?.close()
    await db?.$disconnect()
    await testDb?.drop()
  })

  it('login: senha errada = 401; certa = cookie; bloqueia depois de 5 erros', async () => {
    await mkUser('lara', 'OWNER')
    const bad = await call('POST', '/api/platform/auth/login', { body: { identifier: 'lara', password: 'errada' } })
    assert.equal(bad.status, 401)
    const ok = await call('POST', '/api/platform/auth/login', { body: { identifier: '@Lara', password: PASSWORD } })
    assert.equal(ok.status, 200)
    assert.match(ok.cookie ?? '', /^platform_token=/)
    for (let i = 0; i < 5; i++) await call('POST', '/api/platform/auth/login', { body: { identifier: 'bruta', password: 'x' } })
    const blocked = await call('POST', '/api/platform/auth/login', { body: { identifier: 'bruta', password: 'x' } })
    assert.equal(blocked.status, 429)
  })

  it('primeiro acesso exige trocar a senha antes de qualquer coisa', async () => {
    await mkUser('novato', 'SUPPORT', { mustChangePassword: true })
    const cookie = await login('novato')
    const blocked = await call('GET', '/api/platform/companies', { cookie })
    assert.equal(blocked.status, 403)
    assert.equal(blocked.body.code, 'PASSWORD_CHANGE_REQUIRED')
    const weak = await call('POST', '/api/platform/auth/password', { cookie, body: { currentPassword: PASSWORD, newPassword: 'curta' } })
    assert.equal(weak.status, 400)
    const change = await call('POST', '/api/platform/auth/password', { cookie, body: { currentPassword: PASSWORD, newPassword: 'OutraSenhaBoa456' } })
    assert.equal(change.status, 200)
    assert.equal((await call('GET', '/api/platform/companies', { cookie })).status, 200)
  })

  it('o painel só responde no endereço do painel; origem estranha é barrada', async () => {
    const cookie = await login('lara')
    const noutro = await call('GET', '/api/platform/auth/me', { cookie, host: `cafe.localhost:${port}` })
    assert.equal(noutro.status, 404)
    const csrf = await call('POST', '/api/platform/companies', { cookie, origin: 'https://site-malicioso.example', body: { name: 'X', slug: 'xxx' } })
    assert.equal(csrf.status, 403)
    assert.equal(csrf.body.code, 'BAD_ORIGIN')
  })

  describe('empresas, recursos, cobranças e auditoria', () => {
    let cookie = ''
    let companyId = ''
    before(async () => {
      cookie = await login('lara')
    })

    it('cria empresa, recusa endereço reservado e repetido', async () => {
      const reserved = await call('POST', '/api/platform/companies', { cookie, body: { name: 'Painel', slug: 'painel' } })
      assert.equal(reserved.status, 400)
      const ok = await call('POST', '/api/platform/companies', { cookie, body: { name: 'Café Teste', slug: 'cafe-teste', tablesCount: 30, contractMonths: 12 } })
      assert.equal(ok.status, 201)
      companyId = ok.body.company.id
      const dup = await call('POST', '/api/platform/companies', { cookie, body: { name: 'Outro', slug: 'cafe-teste' } })
      assert.equal(dup.status, 409)
    })

    it('ligar um recurso grava a frase certa no log, com o @ de quem fez', async () => {
      const r = await call('PUT', `/api/platform/companies/${companyId}/features/loyalty`, { cookie, body: { enabled: true } })
      assert.equal(r.status, 200)
      const log = await call('GET', '/api/platform/audit?limit=5', { cookie })
      const hit = log.body.items.find((i: any) => i.action === 'feature.enabled')
      assert.ok(hit)
      assert.equal(hit.summary, '@lara ligou o recurso Clube de fidelidade na empresa Café Teste (recurso ainda não pronto: só registra a contratação)')
      assert.equal(hit.companySlug, 'cafe-teste')
      // repetir o mesmo estado não gera ruído no log
      await call('PUT', `/api/platform/companies/${companyId}/features/loyalty`, { cookie, body: { enabled: true } })
      const again = await call('GET', '/api/platform/audit?limit=50', { cookie })
      assert.equal(again.body.items.filter((i: any) => i.action === 'feature.enabled').length, 1)
    })

    it('recurso desconhecido = 404', async () => {
      assert.equal((await call('PUT', `/api/platform/companies/${companyId}/features/nao_existe`, { cookie, body: { enabled: true } })).status, 404)
    })

    it('mensalidade: soma base + recursos ligados, não duplica o mês e dá baixa só uma vez', async () => {
      await call('PUT', `/api/platform/companies/${companyId}/features/delivery`, { cookie, body: { enabled: true } })
      const g = await call('POST', `/api/platform/companies/${companyId}/charges/monthly`, { cookie, body: { month: '2099-01' } })
      assert.equal(g.status, 201)
      assert.equal(g.body.charge.amountCents, 7990 + 22990 + 16990)
      assert.equal((await call('POST', `/api/platform/companies/${companyId}/charges/monthly`, { cookie, body: { month: '2099-01' } })).status, 409)
      assert.equal((await call('POST', `/api/platform/charges/${g.body.charge.id}/pay`, { cookie, body: { paidMethod: 'PIX' } })).status, 200)
      assert.equal((await call('POST', `/api/platform/charges/${g.body.charge.id}/pay`, { cookie, body: {} })).status, 409)
    })

    it('implantação sugerida pelo nº de mesas e prazo (30 mesas, 12 meses = R$ 495)', async () => {
      const s = await call('POST', `/api/platform/companies/${companyId}/charges`, { cookie, body: { kind: 'SETUP', description: 'Implantação', dueDate: '2099-01-10' } })
      assert.equal(s.status, 201)
      assert.equal(s.body.charge.amountCents, 49500)
    })

    it('cobrança vencida aparece como atrasada na lista, na visão geral e no detalhe', async () => {
      const o = await call('POST', `/api/platform/companies/${companyId}/charges`, { cookie, body: { kind: 'OTHER', description: 'Ajuste antigo', amountCents: 10000, dueDate: '2020-01-10' } })
      assert.equal(o.status, 201)
      const list = await call('GET', '/api/platform/companies', { cookie })
      assert.equal(list.body.companies.find((c: any) => c.id === companyId).payment.state, 'OVERDUE')
      const ov = await call('GET', '/api/platform/overview', { cookie })
      assert.equal(ov.body.billing.overdueCents, 10000)
      assert.equal(ov.body.billing.overdueCompanies[0].slug, 'cafe-teste')
      const det = await call('GET', `/api/platform/companies/${companyId}`, { cookie })
      assert.equal(det.body.billing.charges.find((c: any) => c.description === 'Ajuste antigo').overdue, true)
      assert.equal(det.body.features.length, 9) // o catálogo inteiro aparece, ligado ou não
    })

    it('anotação manual entra no log como NOTE com o @', async () => {
      const n = await call('POST', '/api/platform/audit/notes', { cookie, body: { message: 'Subi um update corrigindo um bug visual', companyId } })
      assert.equal(n.status, 201)
      const log = await call('GET', '/api/platform/audit?kind=NOTE', { cookie })
      assert.equal(log.body.items[0].summary, '@lara: Subi um update corrigindo um bug visual')
    })

    it('suspender tira o cardápio do ar NA HORA; reativar volta', async () => {
      const host = `cafe-teste.localhost:${port}`
      const before = await call('GET', '/api/tenant/info', { host })
      assert.equal(before.status, 200)
      assert.deepEqual(before.body.features.sort(), ['delivery', 'loyalty'])
      assert.equal((await call('POST', `/api/platform/companies/${companyId}/status`, { cookie, body: { status: 'SUSPENDED' } })).status, 400) // exige motivo
      assert.equal((await call('POST', `/api/platform/companies/${companyId}/status`, { cookie, body: { status: 'SUSPENDED', reason: 'mensalidade atrasada' } })).status, 200)
      const off = await call('GET', '/api/tenant/info', { host })
      assert.equal(off.status, 403)
      assert.equal(off.body.code, 'TENANT_SUSPENDED')
      const surface = await call('GET', '/api/public/surface', { host })
      assert.equal(surface.body.tenant.status, 'SUSPENDED')
      assert.deepEqual(surface.body.tenant.features, []) // empresa suspensa não anuncia recursos
      await call('POST', `/api/platform/companies/${companyId}/status`, { cookie, body: { status: 'ACTIVE' } })
      assert.equal((await call('GET', '/api/tenant/info', { host })).status, 200)
    })

    it('desligar UM recurso (parou de pagar só a fidelidade) vale na hora e o resto continua', async () => {
      await call('PUT', `/api/platform/companies/${companyId}/features/loyalty`, { cookie, body: { enabled: false } })
      const t = await call('GET', '/api/tenant/info', { host: `cafe-teste.localhost:${port}` })
      assert.deepEqual(t.body.features, ['delivery'])
    })

    it('empresa que não existe = 404', async () => {
      assert.equal((await call('GET', '/api/tenant/info', { host: `fantasma.localhost:${port}` })).status, 404)
      const surface = await call('GET', '/api/public/surface', { host: `fantasma.localhost:${port}` })
      assert.equal(surface.body.surface, 'unknown')
    })
  })

  describe('permissões (restringir acesso)', () => {
    it('Suporte consulta, mas não altera nem vê cobrança nem equipe', async () => {
      await mkUser('sara', 'SUPPORT')
      const cookie = await login('sara')
      assert.equal((await call('GET', '/api/platform/companies', { cookie })).status, 200)
      assert.equal((await call('GET', '/api/platform/audit', { cookie })).status, 200)
      assert.equal((await call('POST', '/api/platform/companies', { cookie, body: { name: 'Nova', slug: 'nova-empresa' } })).status, 403)
      assert.equal((await call('GET', '/api/platform/team', { cookie })).status, 403)
      assert.equal((await call('POST', '/api/platform/audit/notes', { cookie, body: { message: 'tentando escrever' } })).status, 403)
      const company = await db.company.findFirstOrThrow()
      const det = await call('GET', `/api/platform/companies/${company.id}`, { cookie })
      assert.equal(det.body.billing, null)
      assert.equal(det.body.company.basePriceCents, null)
      assert.equal((await call('POST', `/api/platform/companies/${company.id}/charges/monthly`, { cookie, body: { month: '2099-02' } })).status, 403)
    })

    it('Desenvolvedor liga recurso, mas não mexe em preço', async () => {
      await mkUser('dev', 'DEVELOPER')
      const cookie = await login('dev')
      const company = await db.company.findFirstOrThrow()
      assert.equal((await call('PUT', `/api/platform/companies/${company.id}/features/ai`, { cookie, body: { enabled: true } })).status, 200)
      assert.equal((await call('PUT', `/api/platform/companies/${company.id}/features/ai`, { cookie, body: { enabled: true, priceCents: 1 } })).status, 403)
      assert.equal((await call('PATCH', `/api/platform/companies/${company.id}`, { cookie, body: { basePriceCents: 100 } })).status, 403)
    })

    it('desativar a conta derruba o acesso na hora (sem esperar o token vencer)', async () => {
      const u = await mkUser('saindo', 'SUPPORT')
      const cookie = await login('saindo')
      assert.equal((await call('GET', '/api/platform/companies', { cookie })).status, 200)
      await db.platformUser.update({ where: { id: u.id }, data: { active: false } })
      assert.equal((await call('GET', '/api/platform/companies', { cookie })).status, 401)
    })
  })

  describe('equipe', () => {
    it('dono cria conta, a pessoa entra com a senha temporária e é obrigada a trocar', async () => {
      const cookie = await login('lara')
      const c = await call('POST', '/api/platform/team', { cookie, body: { handle: 'fit', name: 'Fit', email: 'fit@upvo.com', role: 'MANAGER' } })
      assert.equal(c.status, 201)
      assert.equal(c.body.temporaryPassword.length, 16)
      const l = await call('POST', '/api/platform/auth/login', { body: { identifier: 'fit', password: c.body.temporaryPassword } })
      assert.equal(l.status, 200)
      assert.equal(l.body.mustChangePassword, true)
      assert.equal((await call('GET', '/api/platform/companies', { cookie: l.cookie })).body.code, 'PASSWORD_CHANGE_REQUIRED')
      const log = await call('GET', '/api/platform/audit?limit=20', { cookie })
      assert.ok(log.body.items.some((i: any) => i.summary === '@lara criou a conta @fit (Gerente)'))
    })

    it('restringir: tirar permissões vira frase no log e vale na hora', async () => {
      const cookie = await login('lara')
      const fit = await db.platformUser.findUniqueOrThrow({ where: { handle: 'fit' } })
      await db.platformUser.update({ where: { id: fit.id }, data: { mustChangePassword: false, passwordHash: await hashPassword(PASSWORD) } }) // a senha temporária real só o próprio fit conhece
      const fitCookie = await login('fit')
      const company = await db.company.findFirstOrThrow()
      assert.equal((await call('GET', `/api/platform/companies/${company.id}`, { cookie: fitCookie })).body.billing !== null, true)
      const r = await call('PATCH', `/api/platform/team/${fit.id}`, { cookie, body: { permissions: ['companies.read', 'audit.read'] } })
      assert.equal(r.status, 200)
      assert.equal((await call('GET', `/api/platform/companies/${company.id}`, { cookie: fitCookie })).body.billing, null)
      const log = await call('GET', '/api/platform/audit?limit=5', { cookie })
      assert.match(log.body.items[0].summary, /^@lara em @fit: restringiu: /)
    })

    it('ninguém muda o próprio acesso; nunca fica sem dono ativo', async () => {
      const cookie = await login('lara')
      const lara = await db.platformUser.findUniqueOrThrow({ where: { handle: 'lara' } })
      assert.equal((await call('PATCH', `/api/platform/team/${lara.id}`, { cookie, body: { active: false } })).status, 409)
      // um gerente COM permissão de equipe tenta desativar todos os donos
      await mkUser('chefe2', 'MANAGER', { permissions: [...ROLE_PRESETS.MANAGER.permissions, 'team.manage'] })
      const cookie2 = await login('chefe2')
      const owners = await db.platformUser.findMany({ where: { role: 'OWNER', active: true } })
      assert.equal(owners.length, 1)
      const r = await call('PATCH', `/api/platform/team/${owners[0]!.id}`, { cookie: cookie2, body: { active: false } })
      assert.equal(r.status, 409)
      assert.equal((await db.platformUser.findUniqueOrThrow({ where: { id: owners[0]!.id } })).active, true) // a transação foi desfeita
    })
  })

  describe('auditoria é somente de inserção (o banco garante)', () => {
    it('UPDATE, DELETE e TRUNCATE no log são barrados pelo próprio Postgres', async () => {
      const c = new pg.Client({ connectionString: testDb.url })
      await c.connect()
      try {
        await assert.rejects(c.query(`UPDATE audit_logs SET summary = 'adulterado'`), /somente de inserção/)
        await assert.rejects(c.query(`DELETE FROM audit_logs`), /somente de inserção/)
        await assert.rejects(c.query(`TRUNCATE audit_logs`), /somente de inserção/)
        const { rows } = await c.query(`SELECT count(*)::int AS n FROM audit_logs`)
        assert.ok(rows[0].n > 5)
      } finally {
        await c.end()
      }
    })

    it('mudança que falha não deixa rastro no log (mesma transação)', async () => {
      const cookie = await login('lara')
      const before = await db.auditLog.count()
      const bad = await call('POST', '/api/platform/companies', { cookie, body: { name: 'Repetida', slug: 'cafe-teste' } })
      assert.equal(bad.status, 409)
      assert.equal(await db.auditLog.count(), before)
    })
  })
})

describe('cache de empresas', () => {
  it('se o banco falhar, serve o valor antigo em vez de derrubar o cardápio', async () => {
    let fail = false
    const fakeDb = {
      company: {
        findUnique: async () => {
          if (fail) throw new Error('banco fora do ar')
          return { id: 'x', slug: 'cafe', name: 'Café', status: 'ACTIVE', storageQuotaMb: 5120, features: [{ featureKey: 'loyalty' }] }
        },
      },
    } as unknown as Db
    const cache = new TenantCache(fakeDb, 1000)
    const first = await cache.get('cafe', 0)
    assert.equal(first?.name, 'Café')
    fail = true
    const stale = await cache.get('cafe', 5000) // cache vencido + banco fora
    assert.equal(stale?.name, 'Café')
    await assert.rejects(cache.get('outra', 5000), /banco fora do ar/) // sem cache antigo, não há o que servir
  })
})
