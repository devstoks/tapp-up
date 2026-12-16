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
import { hashServerToken } from './lib/serverToken.js'
import { TenantCache, localTenantLoader } from './lib/tenant.js'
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
    role: 'main', controlUrl: null, nodeToken: null, uploadDir: '', pinPepper: 'pimenta-de-teste-com-mais-de-32-caracteres!!', pinSessionHours: 12,
  }

  /** Chamada HTTP com Host e cookie à escolha (fetch não deixa trocar o Host, por isso http.request). */
  const call = (method: string, path: string, o: { body?: unknown; cookie?: string; host?: string; origin?: string; port?: number; headers?: Record<string, string> } = {}) =>
    new Promise<Res>((resolve, reject) => {
      const payload = o.body === undefined ? undefined : JSON.stringify(o.body)
      const req = http.request(
        { host: '127.0.0.1', port: o.port ?? port, method, path, headers: { ...o.headers, host: o.host ?? `painel.localhost:${port}`, ...(payload ? { 'content-type': 'application/json' } : {}), ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.origin ? { origin: o.origin } : {}) } },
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

    it('exportar empresa: só com a permissão certa, gera o pacote, registra no log e respeita as outras permissões', async () => {
      // Quem não tem a permissão não exporta (nem o gerente, que mexe em empresas mas não leva os dados embora).
      await mkUser('gerente-x', 'MANAGER')
      await mkUser('suporte-x', 'SUPPORT')
      for (const h of ['gerente-x', 'suporte-x']) {
        const denied = await call('POST', `/api/platform/companies/${companyId}/export`, { cookie: await login(h) })
        assert.equal(denied.status, 403, h)
      }

      // Dono: pacote completo.
      const full = await call('POST', `/api/platform/companies/${companyId}/export`, { cookie })
      assert.equal(full.status, 200)
      const b = full.body
      assert.equal(b.format, 'upvo-company-export')
      assert.equal(b.formatVersion, 3)
      assert.equal(b.company.slug, 'cafe-teste')
      assert.equal(b.company.tablesCount, 30)
      assert.deepEqual(b.omittedForPermission, [])
      assert.ok(Array.isArray(b.charges) && Array.isArray(b.audit))
      assert.ok(b.audit.some((a: any) => a.action === 'company.created'))
      assert.deepEqual(b.pendingModules, ['filiais'])

      // Quem exporta SEM ver cobranças/log recebe um pacote sem essas partes — e o pacote avisa.
      await mkUser('so-exporta', 'SUPPORT', { permissions: ['companies.read', 'companies.export'] })
      const partial = await call('POST', `/api/platform/companies/${companyId}/export`, { cookie: await login('so-exporta') })
      assert.equal(partial.status, 200)
      assert.equal(partial.body.charges, null)
      assert.equal(partial.body.audit, null)
      assert.equal(partial.body.company.basePriceCents, null)
      assert.deepEqual(partial.body.omittedForPermission, ['charges', 'audit'])

      // Fica no log, com o @ de quem exportou.
      const log = await call('GET', '/api/platform/audit?limit=10', { cookie })
      const hit = log.body.items.find((i: any) => i.action === 'company.exported')
      assert.ok(hit)
      assert.match(hit.summary, /^@\w.* exportou os dados da empresa Café Teste$/)

      // Endereço malformado ou empresa que não existe = 404; e a barreira de origem vale para este POST também.
      assert.equal((await call('POST', '/api/platform/companies/nao-e-uuid/export', { cookie })).status, 404)
      assert.equal((await call('POST', '/api/platform/companies/00000000-0000-4000-8000-000000000000/export', { cookie })).status, 404)
      const csrf = await call('POST', `/api/platform/companies/${companyId}/export`, { cookie, origin: 'https://site-malicioso.example' })
      assert.equal(csrf.status, 403)
    })

    it('ligar um recurso grava a frase certa no log, com o @ de quem fez', async () => {
      const r = await call('PUT', `/api/platform/companies/${companyId}/features/loyalty`, { cookie, body: { enabled: true } })
      assert.equal(r.status, 200)
      const log = await call('GET', '/api/platform/audit?limit=5', { cookie })
      const hit = log.body.items.find((i: any) => i.action === 'feature.enabled')
      assert.ok(hit)
      assert.equal(hit.summary, '@lara ligou o recurso Clube de fidelidade na empresa Café Teste') // a fidelidade já está pronta: sem aviso
      assert.equal(hit.companySlug, 'cafe-teste')
      // repetir o mesmo estado não gera ruído no log
      await call('PUT', `/api/platform/companies/${companyId}/features/loyalty`, { cookie, body: { enabled: true } })
      const again = await call('GET', '/api/platform/audit?limit=50', { cookie })
      assert.equal(again.body.items.filter((i: any) => i.action === 'feature.enabled').length, 1)
    })

    it('recurso que ainda não está pronto avisa no log que só registra a contratação', async () => {
      assert.equal((await call('PUT', `/api/platform/companies/${companyId}/features/branches`, { cookie, body: { enabled: true } })).status, 200)
      const log = await call('GET', '/api/platform/audit?limit=5', { cookie })
      const hit = log.body.items.find((i: any) => i.action === 'feature.enabled' && /Filiais/.test(i.summary))
      assert.equal(hit.summary, '@lara ligou o recurso Filiais na empresa Café Teste (recurso ainda não pronto: só registra a contratação)')
      assert.equal((await call('PUT', `/api/platform/companies/${companyId}/features/branches`, { cookie, body: { enabled: false } })).status, 200)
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
      assert.equal(det.body.features.length, 11) // o catálogo inteiro aparece, ligado ou não (v23: + 2 jeitos de cobrar na maquininha)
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

    it('em desenvolvimento, x-tenant-slug escolhe a empresa mesmo abrindo pelo IP (celular na mesma Wi-Fi)', async () => {
      const ip = { host: `192.168.0.10:${port}` }
      assert.equal((await call('GET', '/api/public/surface', ip)).body.surface, 'panel') // sem o cabeçalho, IP cai no painel
      const viaHeader = await call('GET', '/api/public/surface', { ...ip, headers: { 'x-tenant-slug': 'cafe-teste' } })
      assert.equal(viaHeader.body.surface, 'tenant')
      assert.equal(viaHeader.body.tenant.slug, 'cafe-teste')
      assert.equal((await call('GET', '/api/tenant/info', { ...ip, headers: { 'x-tenant-slug': 'cafe-teste' } })).status, 200)
      assert.equal((await call('GET', '/api/public/surface', { ...ip, headers: { 'x-tenant-slug': 'fantasma' } })).body.surface, 'unknown')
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

  describe('vários servidores (um painel só para todos)', () => {
    let cookie = ''
    let nodeServerId = ''
    let nodeToken = ''
    let nodeCompanyId = ''
    let nodePort = 0
    let nodeServer: http.Server
    let nodeCtx: ReturnType<typeof createApp>['ctx']
    const nodeHost = (slug: string) => `${slug}.localhost:${nodePort}`
    const nodeCall = (path: string, slug: string) => call('GET', path, { port: nodePort, host: nodeHost(slug) })

    /** O servidor secundário de teste fala com o painel pelo mesmo caminho HTTP de verdade (só o "DNS" é fingido). */
    const controlFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url))
      const r = await call(init?.method ?? 'GET', u.pathname, { headers: init?.headers as Record<string, string>, host: `painel.localhost:${port}` })
      return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body }
    }) as unknown as typeof fetch

    const startNode = (token: string) => {
      const nodeCfg: Config = { ...cfg, role: 'node', controlUrl: 'http://painel.localhost', nodeToken: token }
      const made = createApp(db, nodeCfg, { controlFetch })
      nodeCtx = made.ctx
      nodeServer?.close()
      nodeServer = made.app.listen(0)
      nodePort = (nodeServer.address() as AddressInfo).port
    }

    before(async () => {
      cookie = await login('lara')
    })
    after(() => nodeServer?.close())

    it('cadastrar servidor: a chave aparece uma vez, só o hash fica guardado, e fica no log', async () => {
      const ok = await call('POST', '/api/platform/servers', { cookie, body: { name: 'Servidor Rio', slug: 'rio', publicHost: '203.0.113.10' } })
      assert.equal(ok.status, 201, JSON.stringify(ok.body))
      nodeServerId = ok.body.server.id
      nodeToken = ok.body.token
      assert.match(nodeToken, /^upvo_node_[0-9a-f]{64}$/)
      const row = await db.server.findUniqueOrThrow({ where: { id: nodeServerId } })
      assert.equal(row.tokenHash, hashServerToken(nodeToken))
      assert.notEqual(row.tokenHash, nodeToken)
      const log = await call('GET', '/api/platform/audit?q=Servidor%20Rio', { cookie })
      assert.ok(log.body.items.some((i: any) => i.summary === '@lara cadastrou o servidor Servidor Rio (rio)'))
      assert.ok(!JSON.stringify(log.body).includes(nodeToken)) // a chave nunca vai para o log
      assert.equal((await call('POST', '/api/platform/servers', { cookie, body: { name: 'Repetido', slug: 'rio' } })).status, 409)
      assert.equal((await call('POST', '/api/platform/servers', { cookie, body: { name: 'Reservado', slug: 'principal' } })).status, 400)
    })

    it('a lista mostra o principal sempre no ar, o secundário sem sinal e nunca devolve chaves', async () => {
      const r = await call('GET', '/api/platform/servers', { cookie })
      assert.equal(r.status, 200)
      const principal = r.body.servers.find((s: any) => s.isPrimary)
      const rio = r.body.servers.find((s: any) => s.slug === 'rio')
      assert.equal(principal.online, true)
      assert.equal(rio.online, false)
      assert.equal(rio.hasToken, true)
      assert.ok(principal.companiesCount >= 1) // as empresas dos testes anteriores moram no principal
      assert.ok(!JSON.stringify(r.body).toLowerCase().includes('tokenhash'))
    })

    it('só quem tem a permissão de servidores cadastra, edita, troca chave ou muda empresa de lugar', async () => {
      await mkUser('gerente-srv', 'MANAGER') // Gerente: gerencia empresas, mas não servidores
      const mgr = await login('gerente-srv')
      assert.equal((await call('GET', '/api/platform/servers', { cookie: mgr })).status, 200)
      assert.equal((await call('POST', '/api/platform/servers', { cookie: mgr, body: { name: 'Quero um', slug: 'quero-um' } })).status, 403)
      assert.equal((await call('PATCH', `/api/platform/servers/${nodeServerId}`, { cookie: mgr, body: { name: 'X' } })).status, 403)
      assert.equal((await call('POST', `/api/platform/servers/${nodeServerId}/token`, { cookie: mgr })).status, 403)
      const company = await db.company.findFirstOrThrow()
      assert.equal((await call('POST', `/api/platform/companies/${company.id}/server`, { cookie: mgr, body: { serverId: nodeServerId } })).status, 403)
      // criar empresa já num servidor escolhido também exige a permissão
      assert.equal((await call('POST', '/api/platform/companies', { cookie: mgr, body: { name: 'Via Gerente', slug: 'via-gerente', serverId: nodeServerId } })).status, 403)
      // ... mas criar sem escolher servidor continua valendo (vai para o principal)
      const plain = await call('POST', '/api/platform/companies', { cookie: mgr, body: { name: 'Sem Escolha', slug: 'sem-escolha' } })
      assert.equal(plain.status, 201)
      const row = await db.company.findUniqueOrThrow({ where: { id: plain.body.company.id }, include: { server: true } })
      assert.equal(row.server.isPrimary, true)
    })

    it('chave errada, ausente ou de servidor desativado não passa em /api/node', async () => {
      const get = (token?: string) => call('GET', '/api/node/tenants/cafe-teste', { headers: token ? { authorization: `Bearer ${token}` } : {} })
      assert.equal((await get()).status, 401)
      assert.equal((await get('upvo_node_' + '0'.repeat(64))).status, 401)
      assert.equal((await call('GET', '/api/node/tenants/cafe-teste', { host: `cafe-teste.localhost:${port}`, headers: { authorization: `Bearer ${nodeToken}` } })).status, 404) // só no endereço do painel
      await call('PATCH', `/api/platform/servers/${nodeServerId}`, { cookie, body: { active: false } })
      assert.equal((await get(nodeToken)).status, 401)
      const log = await call('GET', '/api/platform/audit?q=desativou', { cookie })
      assert.ok(log.body.items.some((i: any) => /^@lara desativou o servidor Servidor Rio: as 0 empresa\(s\)/.test(i.summary)))
      await call('PATCH', `/api/platform/servers/${nodeServerId}`, { cookie, body: { active: true } })
      assert.equal((await get(nodeToken)).status, 404) // chave volta a valer; empresa ainda não mora lá
    })

    it('o servidor principal não pode ser desativado nem ter chave', async () => {
      const principal = await db.server.findFirstOrThrow({ where: { isPrimary: true } })
      assert.equal((await call('PATCH', `/api/platform/servers/${principal.id}`, { cookie, body: { active: false } })).status, 409)
      assert.equal((await call('POST', `/api/platform/servers/${principal.id}/token`, { cookie })).status, 400)
    })

    it('mover empresa: o principal para de atendê-la e o servidor novo passa a atender (consultando o painel)', async () => {
      const created = await call('POST', '/api/platform/companies', { cookie, body: { name: 'Café do Rio', slug: 'cafe-rio', serverId: nodeServerId } })
      assert.equal(created.status, 201, JSON.stringify(created.body))
      nodeCompanyId = created.body.company.id
      assert.equal(created.body.company.server?.id ?? nodeServerId, nodeServerId)
      await call('PUT', `/api/platform/companies/${nodeCompanyId}/features/delivery`, { cookie, body: { enabled: true } })

      startNode(nodeToken)
      // no principal ela não é atendida (mora em outro servidor); no servidor do Rio, é
      assert.equal((await call('GET', '/api/tenant/info', { host: `cafe-rio.localhost:${port}` })).status, 404)
      const onNode = await nodeCall('/api/tenant/info', 'cafe-rio')
      assert.equal(onNode.status, 200, JSON.stringify(onNode.body))
      assert.deepEqual(onNode.body.features, ['delivery'])
      // empresa de outro servidor não existe para este servidor
      assert.equal((await nodeCall('/api/tenant/info', 'cafe-teste')).status, 404)
      // o servidor secundário não tem painel nem API de painel
      const panelOnNode = await call('GET', '/api/platform/auth/me', { port: nodePort, host: `painel.localhost:${nodePort}` })
      assert.equal(panelOnNode.status, 404)
      const surface = await call('GET', '/api/public/surface', { port: nodePort, host: `painel.localhost:${nodePort}` })
      assert.equal(surface.body.surface, 'unknown')

      // mudar de lugar: volta para o principal
      const back = await call('POST', `/api/platform/companies/${nodeCompanyId}/server`, { cookie, body: { serverId: (await db.server.findFirstOrThrow({ where: { isPrimary: true } })).id } })
      assert.equal(back.status, 200, JSON.stringify(back.body))
      assert.equal((await call('GET', '/api/tenant/info', { host: `cafe-rio.localhost:${port}` })).status, 200)
      nodeCtx.tenants.invalidate() // (no servidor real o cache vence sozinho em até 15 s)
      assert.equal((await nodeCall('/api/tenant/info', 'cafe-rio')).status, 404)
      const same = await call('POST', `/api/platform/companies/${nodeCompanyId}/server`, { cookie, body: { serverId: (await db.server.findFirstOrThrow({ where: { isPrimary: true } })).id } })
      assert.equal(same.status, 409)
      const log = await call('GET', '/api/platform/audit?q=mudou%20a%20empresa', { cookie })
      assert.ok(log.body.items.some((i: any) => i.summary === '@lara mudou a empresa Café do Rio do servidor Servidor Rio para o servidor Servidor principal'))
    })

    it('suspender no painel vale também no servidor secundário (pela consulta ao painel)', async () => {
      await call('POST', `/api/platform/companies/${nodeCompanyId}/server`, { cookie, body: { serverId: nodeServerId } })
      nodeCtx.tenants.invalidate()
      assert.equal((await nodeCall('/api/tenant/info', 'cafe-rio')).status, 200)
      await call('POST', `/api/platform/companies/${nodeCompanyId}/status`, { cookie, body: { status: 'SUSPENDED', reason: 'teste' } })
      nodeCtx.tenants.invalidate() // em produção: até 15 s
      const off = await nodeCall('/api/tenant/info', 'cafe-rio')
      assert.equal(off.status, 403)
      assert.equal(off.body.code, 'TENANT_SUSPENDED')
    })

    it('heartbeat: o painel passa a mostrar o servidor como online, com a versão', async () => {
      const hb = await call('POST', '/api/node/heartbeat', { headers: { authorization: `Bearer ${nodeToken}` }, body: { version: '1.2.3' } })
      assert.equal(hb.status, 200)
      assert.equal(hb.body.companies, 1)
      const rio = (await call('GET', '/api/platform/servers', { cookie })).body.servers.find((s: any) => s.slug === 'rio')
      assert.equal(rio.online, true)
      assert.equal(rio.lastSeenVersion, '1.2.3')
      assert.equal(rio.companiesCount, 1)
    })

    it('trocar a chave: a antiga morre na hora e o servidor com ela deixa de atender', async () => {
      const rot = await call('POST', `/api/platform/servers/${nodeServerId}/token`, { cookie })
      assert.equal(rot.status, 200)
      assert.notEqual(rot.body.token, nodeToken)
      assert.equal((await call('GET', '/api/node/tenants/cafe-rio', { headers: { authorization: `Bearer ${nodeToken}` } })).status, 401)
      // o servidor ainda com a chave velha: depois do cache vencer, não atende ninguém
      nodeCtx.tenants.invalidate()
      assert.equal((await nodeCall('/api/tenant/info', 'cafe-rio')).status, 404)
      const log = await call('GET', '/api/platform/audit?q=trocou%20a%20chave', { cookie })
      assert.ok(log.body.items.some((i: any) => i.summary === '@lara trocou a chave do servidor Servidor Rio (a chave antiga deixou de valer)'))
      assert.ok(!JSON.stringify(log.body).includes(rot.body.token))
      // com a chave nova volta ao normal
      startNode(rot.body.token)
      assert.equal((await nodeCall('/api/tenant/info', 'cafe-rio')).status, 403) // continua suspensa (do teste anterior), mas é atendida/consultada
    })

    it('se o painel central cair, o servidor secundário segue atendendo com o último dado conhecido', async () => {
      await call('POST', `/api/platform/companies/${nodeCompanyId}/status`, { cookie, body: { status: 'ACTIVE' } })
      const key = (await call('POST', `/api/platform/servers/${nodeServerId}/token`, { cookie })).body.token as string
      let down = false
      const flaky = (async (...a: Parameters<typeof fetch>) => {
        if (down) throw new Error('painel fora do ar')
        return controlFetch(...a)
      }) as typeof fetch
      const made = createApp(db, { ...cfg, role: 'node', controlUrl: 'http://painel.localhost', nodeToken: key }, { controlFetch: flaky })
      const srv = made.app.listen(0)
      const p = (srv.address() as AddressInfo).port
      try {
        const host = `cafe-rio.localhost:${p}`
        assert.equal((await call('GET', '/api/tenant/info', { port: p, host })).status, 200)
        down = true
        // força o cache a vencer: a consulta falha, mas o valor antigo continua valendo
        ;(made.ctx.tenants as unknown as { ttlMs: number }).ttlMs = 0
        assert.equal((await call('GET', '/api/tenant/info', { port: p, host })).status, 200)
        // empresa que o servidor nunca viu não tem valor antigo: aí sim falha (503)
        assert.equal((await call('GET', '/api/tenant/info', { port: p, host: `nunca-vista.localhost:${p}` })).status, 503)
      } finally {
        srv.close()
      }
    })

    it('empresas das tabelas do restaurante não podem ter chave estrangeira para "companies" (cada servidor tem o próprio banco)', async () => {
      // Regra do multi-servidor: no servidor secundário, a tabela "companies" existe vazia. Qualquer tabela de DADOS do restaurante
      // (cardápio, pedidos...) que apontasse para ela com FK não aceitaria gravar. Estas são do painel e podem ter FK
      // (load_test_runs e a cópia de teste em companies: o robô de carga só existe no servidor principal).
      const permitidas = new Set(['company_features', 'charges', 'audit_logs', 'load_test_runs', 'companies'])
      const r = await db.$queryRaw<{ tabela: string }[]>`
        SELECT DISTINCT cl.relname AS tabela
        FROM pg_constraint c
        JOIN pg_class cl ON cl.oid = c.conrelid
        JOIN pg_class ref ON ref.oid = c.confrelid
        WHERE c.contype = 'f' AND ref.relname = 'companies'`
      const proibidas = r.map((x) => x.tabela).filter((t) => !permitidas.has(t))
      assert.deepEqual(proibidas, [], `Estas tabelas apontam para companies com FK: ${proibidas.join(', ')}. Use companyId como UUID simples (sem FK).`)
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
          return { id: 'x', slug: 'cafe', name: 'Café', status: 'ACTIVE', storageQuotaMb: 5120, features: [{ featureKey: 'loyalty' }], server: { isPrimary: true } }
        },
      },
    } as unknown as Db
    const cache = new TenantCache(localTenantLoader(fakeDb), 1000)
    const first = await cache.get('cafe', 0)
    assert.equal(first?.name, 'Café')
    fail = true
    const stale = await cache.get('cafe', 5000) // cache vencido + banco fora
    assert.equal(stale?.name, 'Café')
    await assert.rejects(cache.get('outra', 5000), /banco fora do ar/) // sem cache antigo, não há o que servir
  })
})
