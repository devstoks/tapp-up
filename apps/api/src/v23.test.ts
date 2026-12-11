/**
 * Testes da v23 (update grande): Equipe e acessos (áreas por cargo e por pessoa, Gerente), cadeado dos Ajustes, Maquininhas
 * (jeito de cobrar liberado pela UPVO) e ícone da aba da loja.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { DEFAULT_ROLE_PERMS, areasFor, rolePermsFrom, routeAllowed } from './lib/access.js'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'
const png = (size = 2000) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(size - 8)])

describe('v23: regras puras', () => {
  it('dono tem tudo; cargo segue o padrão da casa; acessos próprios valem por cima; "equipe" só para gerente', () => {
    const roles = rolePermsFrom(null)
    assert.equal(areasFor({ role: 'OWNER' }, roles).length, 11)
    assert.deepEqual(areasFor({ role: 'STAFF', position: 'KITCHEN' }, roles), ['cozinha'])
    assert.deepEqual(areasFor({ role: 'STAFF', position: null }, roles), DEFAULT_ROLE_PERMS.COUNTER)
    assert.deepEqual(areasFor({ role: 'STAFF', position: 'WAITER', customPerms: true, perms: ['salao', 'balcao', 'equipe'] }, roles), ['salao', 'balcao'])
    assert.deepEqual(areasFor({ role: 'STAFF', position: 'MANAGER', customPerms: true, perms: ['equipe'] }, roles), ['equipe'])
    assert.deepEqual(rolePermsFrom({ KITCHEN: ['cozinha', 'estoque', 'inventado'] }).KITCHEN, ['cozinha', 'estoque'])
  })
  it('rotas: fora da lista = só o dono; leitura do cardápio serve para anotar', () => {
    assert.equal(routeAllowed(['anotar'], 'GET', '/products'), true)
    assert.equal(routeAllowed(['anotar'], 'POST', '/products'), false)
    assert.equal(routeAllowed(['salao', 'anotar', 'pagamento'], 'GET', '/rota-que-nao-existe'), false)
    assert.equal(routeAllowed([], 'GET', '/settings'), true)
    assert.equal(routeAllowed(['ajustes'], 'PUT', '/settings'), true)
  })
})

describe('v23: acessos, maquininhas e ícones — Postgres real', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('v23-a', { features: ['staff_panel', 'waiter_bell', 'stock'] })
    B = await h.mkCompany('v23-b')
  })
  after(async () => { await h?.close() })

  it('GET /access: dono vê tudo e a tabela dos cargos; cozinha vê só "cozinha"', async () => {
    const me = await h.adm(A, 'GET', '/access')
    assert.equal(me.status, 200, JSON.stringify(me.body))
    assert.equal(me.body.who, 'OWNER')
    assert.equal(me.body.areas.length, 11)
    assert.deepEqual(me.body.roles.KITCHEN, ['cozinha'])
    const cook = await h.mkStaff(A, 'Kiko Cozinha', 'KITCHEN')
    const r = await h.adm(cook, 'GET', '/access')
    assert.equal(r.status, 200)
    assert.deepEqual(r.body.areas, ['cozinha'])
  })

  it('dono muda o padrão de um cargo: a Cozinha passa a abrir o Estoque (e o servidor deixa)', async () => {
    const cook = await h.mkStaff(A, 'Kátia Cozinha', 'KITCHEN')
    assert.equal((await h.adm(cook, 'GET', '/stock/items')).status, 403)
    const put = await h.adm(A, 'PUT', '/access/roles', { body: { roles: { KITCHEN: ['cozinha', 'estoque', 'equipe'] } } })
    assert.equal(put.status, 200, JSON.stringify(put.body))
    assert.deepEqual(put.body.roles.KITCHEN, ['cozinha', 'estoque'], '"Equipe e acessos" não vai para a Cozinha')
    assert.equal((await h.adm(cook, 'GET', '/stock/items')).status, 200)
    // Criar insumo continua sendo de dono ou gerente.
    assert.equal((await h.adm(cook, 'POST', '/stock/items', { body: { name: 'Leite', unit: 'ML' } })).status, 403)
    await h.adm(A, 'PUT', '/access/roles', { body: { roles: { KITCHEN: ['cozinha'] } } })
    assert.equal((await h.adm(cook, 'GET', '/stock/items')).status, 403)
  })

  it('Gerente: ajustes, relatórios e estoque completo; não abre Equipe; quem não é dono não cria gerente', async () => {
    const boss = await h.mkStaff(A, 'Gina Gerente', 'MANAGER')
    assert.equal((await h.adm(boss, 'PUT', '/settings', { body: { serviceFeeBps: 1000 } })).status, 200)
    assert.equal((await h.adm(boss, 'GET', '/reports/summary?from=2026-01-01&to=2026-01-02')).status, 200)
    assert.equal((await h.adm(boss, 'POST', '/stock/items', { body: { name: 'Café em grão', unit: 'G' } })).status, 201)
    assert.equal((await h.adm(boss, 'GET', '/team')).status, 403)
    // Só o dono muda a linha do Gerente.
    assert.equal((await h.adm(boss, 'PUT', '/access/roles', { body: { roles: { MANAGER: [...DEFAULT_ROLE_PERMS.MANAGER, 'equipe'] } } })).status, 403)
    // Dono libera "Equipe e acessos" para o Gerente: ele entra, mas não mexe no dono nem cria outro gerente.
    assert.equal((await h.adm(A, 'PUT', '/access/roles', { body: { roles: { MANAGER: [...DEFAULT_ROLE_PERMS.MANAGER, 'equipe'] } } })).status, 200)
    const team = await h.adm(boss, 'GET', '/team')
    assert.equal(team.status, 200)
    const owner = team.body.users.find((u: any) => u.role === 'OWNER')
    assert.equal((await h.adm(boss, 'PATCH', `/team/${owner.id}`, { body: { name: 'Outro nome' } })).status, 403)
    assert.equal((await h.adm(boss, 'POST', '/team', { body: { name: 'Novo Gerente', email: 'ng@v23.com', position: 'MANAGER' } })).status, 403)
    const waiter = await h.adm(boss, 'POST', '/team', { body: { name: 'Will Garçom', email: 'will@v23.com', position: 'WAITER' } })
    assert.equal(waiter.status, 201, JSON.stringify(waiter.body))
    assert.equal((await h.adm(boss, 'PATCH', `/team/${waiter.body.user.id}`, { body: { position: 'MANAGER' } })).status, 403)
    await h.adm(A, 'PUT', '/access/roles', { body: { roles: { MANAGER: DEFAULT_ROLE_PERMS.MANAGER } } })
  })

  it('acessos próprios de uma pessoa: Garçom com Balcão a mais; desligar volta ao padrão do cargo', async () => {
    const w = await h.mkStaff(A, 'Edu Garçom', 'WAITER')
    assert.equal((await h.adm(w, 'GET', '/cash/current')).status, 403)
    const list = await h.adm(A, 'GET', '/team')
    const id = list.body.users.find((u: any) => u.name === 'Edu Garçom').id
    const on = await h.adm(A, 'PATCH', `/team/${id}`, { body: { customPerms: true, perms: ['salao', 'anotar', 'pagamento', 'balcao', 'equipe'] } })
    assert.equal(on.status, 200, JSON.stringify(on.body))
    assert.deepEqual(on.body.user.areas, ['salao', 'anotar', 'balcao', 'pagamento'])
    assert.equal((await h.adm(w, 'GET', '/cash/current')).status, 200)
    await h.adm(A, 'PATCH', `/team/${id}`, { body: { customPerms: false } })
    assert.equal((await h.adm(w, 'GET', '/cash/current')).status, 403)
  })

  it('cadeado dos Ajustes: lista quem pode destravar; PIN certo abre, errado não; senha só a de quem está usando', async () => {
    const list = await h.adm(A, 'GET', '/team')
    const ownerId = list.body.users.find((u: any) => u.role === 'OWNER').id
    assert.equal((await h.adm(A, 'PUT', `/team/${ownerId}/pin`, { body: { pin: '4821' } })).status, 200)
    const who = await h.adm(A, 'GET', '/access/unlockers?area=ajustes')
    assert.equal(who.status, 200)
    assert.ok(who.body.people.some((p: any) => p.id === ownerId && p.hasPin))
    assert.ok(!who.body.people.some((p: any) => p.who === 'KITCHEN'))
    assert.equal((await h.adm(A, 'POST', '/access/unlock', { body: { userId: ownerId, pin: '1111' } })).status, 401)
    const ok = await h.adm(A, 'POST', '/access/unlock', { body: { userId: ownerId, pin: '4821' } })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal((await h.adm(A, 'POST', '/access/unlock', { body: { password: 'errada' } })).status, 401)
    // A Cozinha nem chega a pedir: não tem a área.
    const cook = await h.mkStaff(A, 'Kelly Cozinha', 'KITCHEN')
    assert.equal((await h.adm(cook, 'POST', '/access/unlock', { body: { userId: ownerId, pin: '4821' } })).status, 403)
    // Pessoa de outra empresa não destrava aqui.
    assert.equal((await h.adm(B, 'POST', '/access/unlock', { body: { userId: ownerId, pin: '4821' } })).status, 401)
  })

  it('Maquininhas: maquininha separada sempre vale; os modos novos só com a liberação da UPVO', async () => {
    const s = await h.adm(A, 'GET', '/settings')
    assert.equal(s.body.settings.cardMode, 'SEPARATE')
    assert.deepEqual(s.body.cardModes, ['SEPARATE'])
    const denied = await h.adm(A, 'PUT', '/settings', { body: { cardMode: 'ON_TERMINAL' } })
    assert.equal(denied.status, 403)
    assert.equal(denied.body.code, 'FEATURE_OFF')
    const f = await h.call('PUT', `/api/platform/companies/${A.id}/features/pos_on_terminal`, { cookie: h.panel, body: { enabled: true } })
    assert.equal(f.status, 200, JSON.stringify(f.body))
    h.ctx.tenants.invalidate(A.slug)
    const s2 = await h.adm(A, 'GET', '/settings')
    assert.deepEqual(s2.body.cardModes, ['SEPARATE', 'ON_TERMINAL'])
    const ok = await h.adm(A, 'PUT', '/settings', { body: { cardMode: 'ON_TERMINAL' } })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.settings.cardMode, 'ON_TERMINAL')
    assert.equal((await h.adm(A, 'PUT', '/settings', { body: { cardMode: 'QUALQUER' } })).status, 400)
  })

  it('ícone da aba da loja: sobe, aparece na identidade pública e sai', async () => {
    const up = await h.adm(A, 'POST', '/brand/favicon', { raw: png(), contentType: 'image/png' })
    assert.equal(up.status, 201, JSON.stringify(up.body))
    assert.match(up.body.brand.favicon.url, /^\/api\/tenant\/media\//)
    const surf = await h.t(A.slug, 'GET', '/api/public/surface')
    assert.equal(surf.body.tenant.identity.faviconUrl, up.body.brand.favicon.url)
    const del = await h.adm(A, 'DELETE', '/brand/favicon')
    assert.equal(del.body.brand.favicon, null)
    assert.equal((await h.t(A.slug, 'GET', '/api/public/surface')).body.tenant.identity.faviconUrl, null)
  })
})
