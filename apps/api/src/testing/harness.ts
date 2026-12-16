/**
 * Ferramentas para os testes que precisam da API de verdade (HTTP + Postgres): sobe o servidor num banco descartável,
 * cria empresas já ativadas e oferece atalhos para chamar o painel da UPVO, o admin do restaurante e o cardápio público.
 * Usado pelos testes do Dia 3 (opções, pedidos, comanda, pagamentos). O `restaurante.test.ts` (Dia 2) tem o seu próprio.
 */
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, type Deps } from '../app.js'
import { createPrisma, type Db } from '../db.js'
import type { Config } from '../env.js'
import { hashPassword } from '../lib/passwords.js'
import { DEVICE_COOKIE } from '../lib/tabs.js'
import { CUSTOMER_COOKIE } from '../lib/loyalty.js'
import { ROLE_PRESETS } from '../shared/catalog.js'
import { createTestDatabase } from './testDb.js'

export const PASSWORD = 'SenhaForte123'
export type Res = { status: number; body: any; cookie?: string; cookies: string[]; headers: http.IncomingHttpHeaders; raw: Buffer }
export type Co = { id: string; slug: string; cookie: string }
export type CallOpts = { body?: unknown; raw?: Buffer; contentType?: string; cookie?: string; host?: string; headers?: Record<string, string> }

export async function createHarness(adminUrl: string, deps: Deps = {}, cfgOver: Partial<Config> = {}) {
  const testDb = await createTestDatabase(adminUrl)
  const uploadDir = mkdtempSync(join(tmpdir(), 'upvo-uploads-'))
  const cfg: Config = {
    port: 0, isProd: false, databaseUrl: testDb.url, jwtSecret: 'segredo-de-teste-com-mais-de-32-caracteres!!', baseDomain: 'localhost',
    panelSubdomain: 'painel', brand: 'Teste', trustProxy: 0, sessionHours: 8, role: 'main', controlUrl: null, nodeToken: null, uploadDir, secretsKey: randomBytes(32),
    pinPepper: 'pimenta-de-teste-com-mais-de-32-caracteres!!', pinSessionHours: 12, ...cfgOver,
  }
  const db: Db = createPrisma(testDb.url)
  const made = createApp(db, cfg, deps)
  const server = made.app.listen(0)
  const port = (server.address() as AddressInfo).port
  made.ctx.loadTests.target = `http://127.0.0.1:${port}`

  const call = (method: string, path: string, o: CallOpts = {}) =>
    new Promise<Res>((resolve, reject) => {
      const payload = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body))
      const req = http.request(
        {
          host: '127.0.0.1', port, method, path,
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
            const cookies = (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]!)
            resolve({ status: res.statusCode ?? 0, body, headers: res.headers, raw, cookies, cookie: cookies[0] })
          })
        },
      )
      req.on('error', reject)
      if (payload) req.write(payload)
      req.end()
    })

  /** Chamada ao endereço de uma empresa (slug.localhost). */
  const t = (slug: string, method: string, path: string, o: CallOpts = {}) => call(method, path, { ...o, host: `${slug}.localhost:${port}` })
  /** Admin do restaurante (precisa do cookie do dono/funcionário). */
  const adm = (c: Co, method: string, path: string, o: CallOpts = {}) => t(c.slug, method, `/api/tenant/admin${path}`, { cookie: c.cookie, ...o })

  await db.platformUser.create({ data: { handle: 'lara', name: 'Lara', email: 'lara@teste.com', role: 'OWNER', passwordHash: await hashPassword(PASSWORD), permissions: ROLE_PRESETS.OWNER.permissions, mustChangePassword: false } })
  const panel = (await call('POST', '/api/platform/auth/login', { body: { identifier: 'lara', password: PASSWORD } })).cookie!

  /** Cria a empresa no painel (com os recursos pedidos ligados) e o dono ativa o acesso. */
  const mkCompany = async (slug: string, o: { features?: string[]; extra?: Record<string, unknown> } = {}): Promise<Co> => {
    const created = await call('POST', '/api/platform/companies', { cookie: panel, body: { name: `Empresa ${slug}`, slug, ...o.extra } })
    assert.equal(created.status, 201, JSON.stringify(created.body))
    const id = created.body.company.id as string
    for (const key of o.features ?? []) {
      const f = await call('PUT', `/api/platform/companies/${id}/features/${key}`, { cookie: panel, body: { enabled: true } })
      assert.equal(f.status, 200, `ligar ${key}: ${JSON.stringify(f.body)}`)
    }
    const link = await call('POST', `/api/platform/companies/${id}/access`, { cookie: panel })
    assert.equal(link.status, 201, JSON.stringify(link.body))
    const act = await t(slug, 'POST', '/api/tenant/auth/activate', { body: { code: link.body.code, name: 'Dona do Café', email: `dono@${slug}.com`, password: PASSWORD } })
    assert.equal(act.status, 201, JSON.stringify(act.body))
    return { id, slug, cookie: act.cookie! }
  }

  /** Cria um funcionário (STAFF) da empresa (cargo opcional; sem cargo vale Balcão), já com a senha trocada e logado. */
  const mkStaff = async (owner: Co, name = 'Caio Caixa', position?: 'KITCHEN' | 'COUNTER' | 'WAITER' | 'MANAGER'): Promise<Co> => {
    const email = `${name.toLowerCase().replace(/\W+/g, '.')}@${owner.slug}.com`
    const made = await adm(owner, 'POST', '/team', { body: { name, email, ...(position ? { position } : {}) } })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const login = await t(owner.slug, 'POST', '/api/tenant/auth/login', { body: { email, password: made.body.tempPassword } })
    assert.equal(login.status, 200, JSON.stringify(login.body))
    const changed = await t(owner.slug, 'POST', '/api/tenant/auth/password', { cookie: login.cookie, body: { currentPassword: made.body.tempPassword, newPassword: 'SenhaDoStaff123' } })
    assert.equal(changed.status, 200, JSON.stringify(changed.body))
    return { id: owner.id, slug: owner.slug, cookie: changed.cookie ?? login.cookie! }
  }

  const mkCategory = async (c: Co, name = 'Cafés') => {
    const r = await adm(c, 'POST', '/categories', { body: { name } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body.category.id as string
  }
  const mkProduct = async (c: Co, categoryId: string, over: Record<string, unknown> = {}) => {
    const r = await adm(c, 'POST', '/products', { body: { name: 'Cappuccino', categoryId, priceCents: 1250, prepMinMinutes: 5, prepMaxMinutes: 10, servesMin: 1, servesMax: 1, ...over } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body.product.id as string
  }
  const mkTable = async (c: Co, number: string) => {
    const r = await adm(c, 'POST', '/tables', { body: { number } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    // a API devolve só { created, skipped }; a mesa (com os códigos do QR/NFC) vem da listagem
    const list = await adm(c, 'GET', '/tables')
    const table = (list.body.tables as { id: string; number: string; qrCode: string; nfcCode: string }[]).find((x) => x.number === number)
    assert.ok(table, `mesa ${number} não apareceu na listagem`)
    return table
  }

  /** Um "celular" do cliente: guarda o cookie do aparelho e fala com a mesa pelo código do QR. */
  const phone = (co: Co, code: string) => {
    let cookie: string | undefined
    let custCookie: string | undefined // o "crachá do cartão de fidelidade" (outro cookie, só existe depois de criar o cartão)
    const go = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
      const jar = [cookie, custCookie].filter(Boolean).join('; ')
      const r = await t(co.slug, method, `/api/tenant/table/${code}${path}`, { cookie: jar || undefined, body, headers: extra })
      const c = r.cookies.find((x) => x.startsWith(`${DEVICE_COOKIE}=`))
      if (c) cookie = c
      const cc = r.cookies.find((x) => x.startsWith(`${CUSTOMER_COOKIE}=`))
      if (cc) custCookie = cc
      // cookie apagado pelo servidor (Max-Age=0 / Expires no passado): o navegador deixaria de enviá-lo
      if ((r.headers['set-cookie'] ?? []).some((x) => x.startsWith(`${CUSTOMER_COOKIE}=;`))) custCookie = undefined
      return r
    }
    return {
      get cookie() { return cookie },
      set cookie(v: string | undefined) { cookie = v },
      get custCookie() { return custCookie },
      set custCookie(v: string | undefined) { custCookie = v },
      loyaltyJoin: (body: Record<string, unknown>) => go('POST', '/loyalty/join', body),
      loyaltyUse: () => go('POST', '/loyalty/use'),
      loyaltyForget: () => go('DELETE', '/loyalty/me'),
      enter: (body?: Record<string, unknown>) => go('POST', '/enter', body),
      profile: (name: unknown, diners?: unknown) => go('POST', '/profile', diners === undefined ? { name } : { name, diners }),
      tab: (etag?: string) => go('GET', '/tab', undefined, etag ? { 'if-none-match': etag } : {}),
      bill: (body?: Record<string, unknown>) => go('POST', '/bill', body),
      reopen: () => go('POST', '/reopen'),
      leave: () => go('POST', '/leave'),
      order: (b: Record<string, unknown>) => go('POST', '/orders', { idempotencyKey: randomUUID(), ...b }),
    }
  }

  /** Abre a tela ao vivo (SSE) como o navegador do atendente faria e junta o que o servidor mandar. */
  const openStream = (c: Co, opt: { path?: string; cookie?: string } = {}) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; raw: () => string; events: () => { event: string; data: any; id?: string }[]; waitFor: (pred: (e: { event: string; data: any }) => boolean, ms?: number) => Promise<{ event: string; data: any }>; ended: () => boolean; close: () => void }>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: opt.path ?? '/api/tenant/admin/stream', headers: { host: `${c.slug}.localhost:${port}`, cookie: opt.cookie ?? c.cookie, accept: 'text/event-stream' } }, (res) => {
        let buf = ''
        let ended = false
        const parsed: { event: string; data: any; id?: string }[] = []
        const waiters: Array<{ pred: (e: { event: string; data: any }) => boolean; ok: (e: { event: string; data: any }) => void }> = []
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          buf += chunk
          let i: number
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i)
            buf = buf.slice(i + 2)
            const ev = { event: 'message', data: null as any, id: undefined as string | undefined }
            for (const line of block.split('\n')) {
              if (line.startsWith('event: ')) ev.event = line.slice(7)
              else if (line.startsWith('data: ')) ev.data = JSON.parse(line.slice(6))
              else if (line.startsWith('id: ')) ev.id = line.slice(4)
            }
            if (block.startsWith(':') || block.startsWith('retry')) continue
            parsed.push(ev)
            for (const w of [...waiters]) if (w.pred(ev)) { waiters.splice(waiters.indexOf(w), 1); w.ok(ev) }
          }
        })
        res.on('end', () => { ended = true })
        res.on('close', () => { ended = true })
        resolve({
          status: res.statusCode ?? 0, headers: res.headers, raw: () => buf, events: () => parsed, ended: () => ended, close: () => req.destroy(),
          waitFor: (pred, ms = 3000) => new Promise((ok, no) => {
            const hit = parsed.find(pred)
            if (hit) return ok(hit)
            const timer = setTimeout(() => no(new Error('o evento esperado não chegou a tempo')), ms)
            waiters.push({ pred, ok: (e) => { clearTimeout(timer); ok(e) } })
          }),
        })
      })
      req.on('error', reject)
      req.end()
    })

  return {
    phone, openStream, db, ctx: made.ctx, cfg, port, panel, call, t, adm, mkCompany, mkStaff, mkCategory, mkProduct, mkTable,
    async close() {
      made.ctx.events.closeAll() // telas ao vivo (SSE) esquecidas abertas por um teste que falhou não podem segurar o desligamento
      server.close()
      server.closeAllConnections()
      await db.$disconnect()
      await testDb.drop()
      rmSync(uploadDir, { recursive: true, force: true })
    },
  }
}
