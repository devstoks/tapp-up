/**
 * PIN da equipe (tablet do balcão), HTTP de verdade + Postgres de verdade:
 * crachá do aparelho, "Quem está usando?", login por PIN, bloqueio por erros (no banco), sessão de balcão e revogação.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { generatePin, pinProblem } from './lib/pin.js'
import { createHarness, PASSWORD, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('regras do PIN (sem banco)', () => {
  it('aceita 4 números e recusa o resto', () => {
    assert.equal(pinProblem('4821'), null)
    assert.equal(pinProblem('0372'), null)
    for (const bad of ['123', '12345', 'abcd', '48 1', '', '12.4']) assert.match(pinProblem(bad) ?? '', /4 números/)
  })
  it('recusa repetidos e sequências', () => {
    for (const bad of ['0000', '1111', '9999', '1234', '4321', '0123', '3210', '6789', '9876']) assert.ok(pinProblem(bad), bad)
    for (const ok of ['1235', '1243', '1212', '5790', '2580']) assert.equal(pinProblem(ok), null, ok)
  })
  it('o PIN gerado sempre passa na regra e tem 4 números', () => {
    for (let i = 0; i < 300; i++) {
      const p = generatePin()
      assert.match(p, /^\d{4}$/)
      assert.equal(pinProblem(p), null, p)
    }
  })
})

describe('PIN da equipe (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let owner: Co
  let other: Co
  let ana: { id: string; staff: Co }
  let seq = 0
  const slug = (p: string) => `${p}${++seq}`
  const PIN = '4821'

  /** Cria uma pessoa da equipe que já trocou a senha (entra normal). */
  const mkPerson = async (c: Co, name: string) => {
    const email = `${name.toLowerCase()}@${c.slug}.com`
    const made = await h.adm(c, 'POST', '/team', { body: { name, email } })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const login = await h.t(c.slug, 'POST', '/api/tenant/auth/login', { body: { email, password: made.body.tempPassword } })
    const changed = await h.t(c.slug, 'POST', '/api/tenant/auth/password', { cookie: login.cookie, body: { currentPassword: made.body.tempPassword, newPassword: 'SenhaDoStaff123' } })
    assert.equal(changed.status, 200, JSON.stringify(changed.body))
    return { id: made.body.user.id as string, staff: { id: c.id, slug: c.slug, cookie: changed.cookie ?? login.cookie! } }
  }
  /** Pareia um "tablet" (um novo navegador) e devolve só o cookie do crachá. */
  const pair = async (c: Co, name = 'Balcão') => {
    const r = await h.adm(c, 'POST', '/devices', { body: { name } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    const badge = r.cookies.find((x) => x.startsWith('company_device='))
    assert.ok(badge, 'o crachá deve vir em cookie')
    return { id: r.body.device.id as string, badge: badge! }
  }
  const setPin = (c: Co, userId: string, pin: string) => h.adm(c, 'PUT', `/team/${userId}/pin`, { body: { pin } })
  const pinLogin = (c: Co, badge: string | undefined, userId: string, pin: string) => h.t(c.slug, 'POST', '/api/tenant/auth/pin/login', { cookie: badge, body: { userId, pin } })
  const people = (c: Co, badge?: string) => h.t(c.slug, 'GET', '/api/tenant/auth/pin/people', { cookie: badge })

  before(async () => {
    adminUrlCheck()
    h = await createHarness(adminUrl!)
    owner = await h.mkCompany('pin-a', { features: ['staff_panel'] })
    other = await h.mkCompany('pin-b', { features: ['staff_panel'] })
    ana = await mkPerson(owner, 'Ana')
  })
  after(async () => { await h?.close() })
  function adminUrlCheck() { assert.ok(adminUrl) }

  it('só o dono, com senha, pareia aparelho: equipe e visitante são recusados', async () => {
    assert.equal((await h.adm(ana.staff, 'POST', '/devices', { body: { name: 'X' } })).status, 403)
    assert.equal((await h.t(owner.slug, 'POST', '/api/tenant/admin/devices', { body: { name: 'X' } })).status, 401)
    assert.equal((await h.adm(owner, 'POST', '/devices', { body: { name: '' } })).status, 400)
  })

  it('sem crachá, "Quem está usando?" não mostra ninguém e o login por PIN é recusado', async () => {
    await setPin(owner, ana.id, PIN)
    const none = await people(owner)
    assert.equal(none.status, 200)
    assert.deepEqual(none.body, { paired: false, people: [] })
    const login = await pinLogin(owner, undefined, ana.id, PIN)
    assert.equal(login.status, 403)
    assert.equal(login.body.code, 'DEVICE_NOT_PAIRED')
    // crachá lixo também não vale
    assert.equal((await people(owner, 'company_device=lixo')).body.paired, false)
  })

  it('com crachá: lista só quem tem PIN, ativo e já com senha própria; nada sensível vaza', async () => {
    const dev = await pair(owner)
    const sem = await mkPerson(owner, 'Semppin') // sem PIN
    const novo = await h.adm(owner, 'POST', '/team', { body: { name: 'Novato', email: `novato@${owner.slug}.com` } }) // ainda com senha temporária
    assert.equal((await setPin(owner, novo.body.user.id, '2580')).status, 409)
    const list = await people(owner, dev.badge)
    assert.equal(list.status, 200)
    assert.equal(list.body.paired, true)
    assert.equal(list.body.deviceName, 'Balcão')
    const names = list.body.people.map((p: { name: string }) => p.name)
    assert.deepEqual(names, ['Ana'])
    assert.deepEqual(Object.keys(list.body.people[0]).sort(), ['id', 'locked', 'name', 'position', 'role'])
    assert.ok(!JSON.stringify(list.body).includes(PIN))
    void sem
  })

  it('PIN certo entra; a sessão é "de balcão" e vale no admin normal', async () => {
    const dev = await pair(owner, 'Cozinha')
    const ok = await pinLogin(owner, dev.badge, ana.id, PIN)
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    const token = ok.cookies.find((c) => c.startsWith('company_token='))!
    const me = await h.t(owner.slug, 'GET', '/api/tenant/auth/me', { cookie: token })
    assert.equal(me.body.user.name, 'Ana')
    assert.equal(me.body.user.viaPin, true)
    assert.equal((await h.t(owner.slug, 'GET', '/api/tenant/admin/orders', { cookie: token })).status, 200)
    // e o login por senha continua sendo "viaPin: false"
    assert.equal((await h.t(owner.slug, 'GET', '/api/tenant/auth/me', { cookie: ana.staff.cookie })).body.user.viaPin, false)
  })

  it('PIN errado: 401 sem dizer nada além disso; erro não mostra se a pessoa existe', async () => {
    const dev = await pair(owner)
    const bad = await pinLogin(owner, dev.badge, ana.id, '1357')
    assert.equal(bad.status, 401)
    assert.equal(bad.body.code, 'BAD_PIN')
    const ghost = await pinLogin(owner, dev.badge, '11111111-1111-4111-8111-111111111111', '1357')
    assert.equal(ghost.status, 401)
    assert.equal(ghost.body.code, 'BAD_PIN')
    assert.equal(bad.body.error, ghost.body.error)
    assert.equal((await pinLogin(owner, dev.badge, ana.id, '12')).status, 400)
    assert.equal((await pinLogin(owner, dev.badge, ana.id, PIN)).status, 200, 'acertar depois de errar entra e zera a conta')
  })

  it('5º erro seguido bloqueia 15 min; o PIN certo NÃO destrava durante o bloqueio; trocar o PIN libera', async () => {
    const bia = await mkPerson(owner, 'Bia')
    await setPin(owner, bia.id, '7413')
    const dev = await pair(owner)
    for (let i = 1; i <= 4; i++) assert.equal((await pinLogin(owner, dev.badge, bia.id, '1357')).status, 401, `erro ${i}`)
    const fifth = await pinLogin(owner, dev.badge, bia.id, '1357')
    assert.equal(fifth.status, 429)
    assert.equal(fifth.body.code, 'PIN_LOCKED')
    // com o PIN certo, continua bloqueado
    const right = await pinLogin(owner, dev.badge, bia.id, '7413')
    assert.equal(right.status, 429)
    assert.equal(right.body.code, 'PIN_LOCKED')
    assert.ok(Number(right.headers['retry-after']) > 800, 'Retry-After perto de 15 min')
    // aparece como bloqueada na lista e no cadastro
    assert.equal((await people(owner, dev.badge)).body.people.find((p: { name: string }) => p.name === 'Bia').locked, true)
    const team = await h.adm(owner, 'GET', '/team')
    assert.equal(team.body.users.find((u: { name: string }) => u.name === 'Bia').pinLocked, true)
    // o bloqueio mora no banco
    const row = await h.db.companyUser.findFirstOrThrow({ where: { id: bia.id } })
    assert.ok(row.pinLockedUntil && row.pinLockedUntil.getTime() - Date.now() > 14 * 60e3)
    // o dono troca o PIN: libera
    assert.equal((await setPin(owner, bia.id, '7413')).status, 200)
    assert.equal((await pinLogin(owner, dev.badge, bia.id, '7413')).status, 200)
    // e a trava de Bia não atrapalhou a Ana
    assert.equal((await pinLogin(owner, dev.badge, ana.id, PIN)).status, 200)
  })

  it('bloqueio expira sozinho (relógio do banco) e o contador recomeça do zero', async () => {
    const caio = await mkPerson(owner, 'Caio')
    await setPin(owner, caio.id, '3957')
    const dev = await pair(owner)
    for (let i = 0; i < 5; i++) await pinLogin(owner, dev.badge, caio.id, '1357')
    assert.equal((await pinLogin(owner, dev.badge, caio.id, '3957')).status, 429)
    await h.db.$executeRaw`UPDATE company_users SET "pinLockedUntil" = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE id = ${caio.id}::uuid`
    assert.equal((await pinLogin(owner, dev.badge, caio.id, '1357')).status, 401, 'passou o bloqueio: volta a contar do 1')
    const row = await h.db.companyUser.findFirstOrThrow({ where: { id: caio.id } })
    assert.equal(row.pinFailCount, 1)
    assert.equal((await pinLogin(owner, dev.badge, caio.id, '3957')).status, 200)
    assert.equal((await h.db.companyUser.findFirstOrThrow({ where: { id: caio.id } })).pinFailCount, 0)
  })

  it('tentativas ao mesmo tempo não furam o limite: no máximo 5 conferidas por rodada', async () => {
    const dani = await mkPerson(owner, 'Dani')
    await setPin(owner, dani.id, '6204')
    const devs = await Promise.all([pair(owner), pair(owner), pair(owner)])
    // 12 chutes em paralelo (inclui o certo) vindos de 3 aparelhos
    const guesses = ['1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '0001', '0002', '6204']
    const res = await Promise.all(guesses.map((g, i) => pinLogin(owner, devs[i % 3]!.badge, dani.id, g)))
    const checked = res.filter((r) => r.status === 401).length
    const entered = res.filter((r) => r.status === 200).length
    assert.ok(checked + entered <= 5, `só 5 podem ser conferidas (conferidas: ${checked + entered})`)
    assert.ok(res.some((r) => r.status === 429), 'as demais caem no bloqueio')
  })

  it('limite por aparelho: 20 erros em 15 min travam o tablet, mesmo para pessoas diferentes', async () => {
    const people20 = await Promise.all(Array.from({ length: 5 }, (_, i) => mkPerson(owner, `Lote${i}`)))
    for (const p of people20) await setPin(owner, p.id, '2468')
    const dev = await pair(owner)
    let last = 0
    for (let i = 0; i < 24 && last !== 429; i++) {
      // 4 erros por pessoa (não chega a bloquear ninguém) até somar 20 no aparelho
      const p = people20[i % 5]!
      last = (await pinLogin(owner, dev.badge, p.id, '1357')).status
    }
    assert.equal(last, 429)
    const r = await pinLogin(owner, dev.badge, ana.id, PIN)
    assert.equal(r.status, 429)
    assert.equal(r.body.code, 'RATE_LIMITED')
    assert.equal((await pinLogin(owner, (await pair(owner)).badge, ana.id, PIN)).status, 200, 'outro aparelho não é afetado')
  })

  it('crachá de OUTRA empresa é recusado', async () => {
    const devB = await pair(other, 'Balcão B')
    assert.equal((await people(owner, devB.badge)).body.paired, false)
    assert.equal((await pinLogin(owner, devB.badge, ana.id, PIN)).status, 403)
    // e o mesmo id de usuário em outra empresa não existe
    const outra = await mkPerson(other, 'Ana')
    await setPin(other, outra.id, PIN)
    assert.equal((await pinLogin(other, devB.badge, ana.id, PIN)).status, 401, 'usuário de outra empresa não entra')
    assert.equal((await pinLogin(other, devB.badge, outra.id, PIN)).status, 200)
  })

  it('revogar o aparelho derruba o PIN e as sessões abertas por ele na hora', async () => {
    const dev = await pair(owner, 'Perdido')
    const ok = await pinLogin(owner, dev.badge, ana.id, PIN)
    const token = ok.cookies.find((c) => c.startsWith('company_token='))!
    assert.equal((await h.t(owner.slug, 'GET', '/api/tenant/admin/orders', { cookie: token })).status, 200)
    const list = await h.adm(owner, 'GET', '/devices')
    assert.ok(list.body.devices.some((d: { id: string }) => d.id === dev.id))
    assert.equal((await h.adm(owner, 'DELETE', `/devices/${dev.id}`)).status, 200)
    assert.equal((await h.t(owner.slug, 'GET', '/api/tenant/admin/orders', { cookie: token })).status, 401, 'sessão aberta por ele cai')
    assert.equal((await pinLogin(owner, dev.badge, ana.id, PIN)).status, 403)
    assert.equal((await people(owner, dev.badge)).body.paired, false)
    assert.equal((await h.adm(owner, 'DELETE', `/devices/${dev.id}`)).status, 404)
    assert.ok(!(await h.adm(owner, 'GET', '/devices')).body.devices.some((d: { id: string }) => d.id === dev.id))
    // a senha de e-mail continua funcionando normalmente
    assert.equal((await h.adm(ana.staff, 'GET', '/orders')).status, 200)
  })

  it('desativar a pessoa derruba a sessão por PIN e tira o nome da lista', async () => {
    const edu = await mkPerson(owner, 'Edu')
    await setPin(owner, edu.id, '8362')
    const dev = await pair(owner)
    const ok = await pinLogin(owner, dev.badge, edu.id, '8362')
    const token = ok.cookies.find((c) => c.startsWith('company_token='))!
    assert.equal((await h.adm(owner, 'PATCH', `/team/${edu.id}`, { body: { active: false } })).status, 200)
    assert.equal((await h.t(owner.slug, 'GET', '/api/tenant/admin/orders', { cookie: token })).status, 401)
    assert.ok(!(await people(owner, dev.badge)).body.people.some((p: { name: string }) => p.name === 'Edu'))
    assert.equal((await pinLogin(owner, dev.badge, edu.id, '8362')).status, 401)
  })

  it('trocar ou remover o PIN derruba as sessões abertas com o PIN antigo', async () => {
    const fabi = await mkPerson(owner, 'Fabi')
    await setPin(owner, fabi.id, '5703')
    const dev = await pair(owner)
    const token = (await pinLogin(owner, dev.badge, fabi.id, '5703')).cookies.find((c) => c.startsWith('company_token='))!
    assert.equal((await h.t(owner.slug, 'GET', '/api/tenant/admin/orders', { cookie: token })).status, 200)
    await setPin(owner, fabi.id, '9042')
    assert.equal((await h.t(owner.slug, 'GET', '/api/tenant/admin/orders', { cookie: token })).status, 401)
    const t2 = (await pinLogin(owner, dev.badge, fabi.id, '9042')).cookies.find((c) => c.startsWith('company_token='))!
    assert.equal((await h.t(owner.slug, 'GET', '/api/tenant/admin/orders', { cookie: t2 })).status, 200)
    assert.equal((await h.adm(owner, 'DELETE', `/team/${fabi.id}/pin`)).status, 200)
    assert.equal((await h.t(owner.slug, 'GET', '/api/tenant/admin/orders', { cookie: t2 })).status, 401)
    assert.equal((await pinLogin(owner, dev.badge, fabi.id, '9042')).status, 401)
    assert.ok(!(await people(owner, dev.badge)).body.people.some((p: { name: string }) => p.name === 'Fabi'))
  })

  it('PIN fraco é recusado; "Gerar" devolve o PIN uma vez e ele funciona; equipe não cria PIN', async () => {
    for (const bad of ['0000', '1234', '4321', '12', 'abcd']) assert.equal((await setPin(owner, ana.id, bad)).status, 400, bad)
    assert.equal((await h.adm(owner, 'PUT', `/team/${ana.id}/pin`, { body: {} })).status, 400)
    assert.equal((await h.adm(owner, 'PUT', `/team/${ana.id}/pin`, { body: { pin: PIN, generate: true } })).status, 400)
    const gen = await h.adm(owner, 'PUT', `/team/${ana.id}/pin`, { body: { generate: true } })
    assert.equal(gen.status, 200)
    assert.match(gen.body.pin, /^\d{4}$/)
    const dev = await pair(owner)
    assert.equal((await pinLogin(owner, dev.badge, ana.id, gen.body.pin)).status, 200)
    // lista de equipe nunca devolve o PIN
    const team = await h.adm(owner, 'GET', '/team')
    assert.ok(!JSON.stringify(team.body).includes(gen.body.pin))
    assert.ok(team.body.users.find((u: { name: string }) => u.name === 'Ana').hasPin)
    // equipe não mexe em PIN (nem o dela, nem o dos outros)
    assert.equal((await h.adm(ana.staff, 'PUT', `/team/${ana.id}/pin`, { body: { pin: PIN } })).status, 403)
    assert.equal((await h.adm(ana.staff, 'DELETE', `/team/${ana.id}/pin`)).status, 403)
    await setPin(owner, ana.id, PIN) // volta ao PIN dos outros testes
  })

  it('o PIN nunca fica em texto no banco; o hash depende da pimenta', async () => {
    const row = await h.db.companyUser.findFirstOrThrow({ where: { id: ana.id } })
    assert.ok(row.pinHash && row.pinHash.startsWith('$2'))
    assert.ok(!row.pinHash.includes(PIN))
    const { verifyPin } = await import('./lib/pin.js')
    assert.equal(await verifyPin(PIN, row.pinHash, h.cfg.pinPepper), true)
    assert.equal(await verifyPin(PIN, row.pinHash, 'outra-pimenta-qualquer-com-mais-de-32-caracteres'), false, 'sem a pimenta, o banco sozinho não basta')
    assert.ok(row.pinSetAt)
  })

  it('sessão por PIN NÃO passa nas ações de alto risco; a de senha passa', async () => {
    // Dono com PIN ("balcão")
    const own = (await h.db.companyUser.findFirstOrThrow({ where: { companyId: owner.id, role: 'OWNER' } })).id
    assert.equal((await setPin(owner, own, '2580')).status, 200)
    const dev = await pair(owner)
    const token = (await pinLogin(owner, dev.badge, own, '2580')).cookies.find((c) => c.startsWith('company_token='))!
    const viaPin = (method: string, path: string, body?: unknown) => h.t(owner.slug, method, `/api/tenant/admin${path}`, { cookie: token, body })
    // vê o dia a dia normal
    assert.equal((await viaPin('GET', '/orders')).status, 200)
    assert.equal((await viaPin('GET', '/reports/summary')).status, 200)
    assert.equal((await viaPin('GET', '/cash/current')).status, 200)
    // mas não mexe em equipe, PIN, aparelhos, Mercado Pago, exportação, nem troca a senha
    for (const [m, p, b] of [
      ['GET', '/team'], ['POST', '/team', { name: 'Fulano', email: 'fulano@x.com' }], ['PUT', `/team/${own}/pin`, { pin: '2580' }], ['DELETE', `/team/${own}/pin`],
      ['GET', '/devices'], ['POST', '/devices', { name: 'Y' }], ['DELETE', `/devices/${dev.id}`],
      ['PUT', '/payments/mercadopago', { accessToken: 'TEST-123' }], ['DELETE', '/payments/mercadopago'], ['POST', '/payments/mercadopago/test'],
      ['GET', '/reports/export?kind=comandas'],
    ] as const) {
      const r = await viaPin(m, p, b)
      assert.equal(r.status, 403, `${m} ${p}`)
      assert.equal(r.body?.code, 'PASSWORD_LOGIN_REQUIRED', `${m} ${p}`)
    }
    const pw = await h.t(owner.slug, 'POST', '/api/tenant/auth/password', { cookie: token, body: { currentPassword: PASSWORD, newPassword: 'OutraSenhaForte123' } })
    assert.equal(pw.status, 403)
    assert.equal(pw.body.code, 'PASSWORD_LOGIN_REQUIRED')
    // a sessão por senha do dono passa
    assert.equal((await h.adm(owner, 'GET', '/team')).status, 200)
    assert.equal((await h.adm(owner, 'GET', '/reports/export?kind=comandas')).status, 200)
    assert.equal((await h.adm(owner, 'GET', '/devices')).status, 200)
  })

  it('pareamento: lista marca o aparelho atual, repetir o pareamento revoga o crachá anterior, e há limite', async () => {
    const c = await h.mkCompany(slug('pin-c'))
    const first = await pair(c, 'Balcão')
    const list = await h.t(c.slug, 'GET', '/api/tenant/admin/devices', { cookie: `${c.cookie}; ${first.badge}` })
    assert.equal(list.body.devices.find((d: { id: string }) => d.id === first.id).current, true)
    // parear de novo o MESMO tablet (mesmo crachá) troca o crachá: o antigo deixa de valer
    const again = await h.t(c.slug, 'POST', '/api/tenant/admin/devices', { cookie: `${c.cookie}; ${first.badge}`, body: { name: 'Balcão 2' } })
    assert.equal(again.status, 201)
    assert.equal((await people(c, first.badge)).body.paired, false)
    assert.equal((await people(c, again.cookies.find((x) => x.startsWith('company_device='))!)).body.paired, true)
    // limite de aparelhos por empresa
    let status = 201
    for (let i = 0; i < 25 && status === 201; i++) status = (await h.adm(c, 'POST', '/devices', { body: { name: `T${i}` } })).status
    assert.equal(status, 409)
  })

  it('eventos de segurança ficam no log de auditoria (aparelho, PIN, bloqueio) sem nunca gravar o PIN', async () => {
    const rows = await h.db.auditLog.findMany({ where: { companyId: owner.id, action: { startsWith: 'company.' } } })
    const actions = new Set(rows.map((r) => r.action))
    for (const a of ['company.device_paired', 'company.device_revoked', 'company.pin_set', 'company.pin_removed', 'company.pin_locked']) assert.ok(actions.has(a), a)
    const dump = JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    assert.ok(!dump.match(/"pin":|PIN: ?\d{4}|4821|7413/), 'nenhum PIN no log')
  })
})
