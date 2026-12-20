/**
 * Testes da FIDELIDADE por carimbos, de ponta a ponta: HTTP + Postgres de verdade.
 * O que mais importa aqui: o carimbo entra junto com o fechamento da comanda (e nunca a impede de fechar), o saldo é sempre a soma do livro,
 * o prêmio vira desconto sem mexer no dinheiro do caixa, ninguém descobre o cartão de outra pessoa só digitando um número,
 * e uma empresa nunca enxerga nem mexe nos clientes de outra.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { normalizePhone, formatPhone, hashCustomerToken } from './lib/loyalty.js'
import { todayLocal } from './lib/reports.js'
import { lockCompany } from './lib/storageUsage.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('fidelidade por carimbos (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let staff: Co
  let B: Co
  let OFF: Co
  let prod: string // R$ 12,50 (taxa de 10% = R$ 1,25 → conta de R$ 13,75)
  let prodB: string
  let n = 0
  let seq = 0

  const get = (c: Co, path: string) => h.adm(c, 'GET', path)
  const post = (c: Co, path: string, body?: unknown) => h.adm(c, 'POST', path, { body: body ?? {} })
  const put = (c: Co, path: string, body?: unknown) => h.adm(c, 'PUT', path, { body: body ?? {} })
  const del = (c: Co, path: string) => h.adm(c, 'DELETE', path)

  /** Um WhatsApp válido e único: (21) 9XXXX-XXXX. */
  const newPhone = () => `219${String(10_000_000 + ++seq)}`
  const program = (over: Record<string, unknown> = {}) => ({ active: true, stampsNeeded: 10, rewardLabel: 'Café grátis', rewardCents: 1000, minPurchaseCents: 0, ...over })
  const setProgram = async (c: Co, over: Record<string, unknown> = {}) => {
    const r = await put(c, '/loyalty/program', program(over))
    assert.equal(r.status, 200, JSON.stringify(r.body))
  }

  /** Cliente sentado numa mesa nova, com um pedido (comanda aberta). */
  const sit = async (c: Co, product = prod, qty = 1) => {
    const t = await h.mkTable(c, String(++n))
    const p = h.phone(c, t.qrCode)
    await p.enter()
    const r = await p.order({ tabId: null, partySize: 2, items: [{ productId: product, quantity: qty, choices: [] }] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { p, t, tabId: r.body.tabId as string, orderId: r.body.order.id as string }
  }
  const join = (p: ReturnType<typeof h.phone>, over: Record<string, unknown> = {}) => p.loyaltyJoin({ name: 'Ana', phone: newPhone(), consent: true, ...over })
  /** Cliente que já sentou e criou o cartão. */
  const sitWithCard = async (c: Co, phone = newPhone(), name = 'Ana') => {
    const s = await sit(c)
    const r = await join(s.p, { phone, name })
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body))
    const customer = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: c.id, phone } })
    return { ...s, phone, customerId: customer.id }
  }
  const tabInfo = async (c: Co, tabId: string) => (await get(c, `/tabs/${tabId}`)).body.tab
  /** Cobra e paga o que falta em dinheiro (a comanda vira PAGA). */
  const pay = async (c: Co, tabId: string) => {
    assert.equal((await post(c, `/tabs/${tabId}/charge`)).status, 200)
    const t = await tabInfo(c, tabId)
    const r = await post(c, `/tabs/${tabId}/payments`, { idempotencyKey: randomUUID(), method: 'CASH', amountCents: t.remainingCents })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.tabSettled, true)
  }
  const balanceOf = async (customerId: string) => Number((await h.db.$queryRaw<{ s: number }[]>`SELECT COALESCE(SUM(qty),0)::int AS s FROM loyalty_ledger WHERE "customerId" = ${customerId}::uuid`)[0]!.s)
  const stampsOnTab = (tabId: string) => h.db.loyaltyLedger.count({ where: { tabId, kind: 'STAMP' } })
  const grant = async (c: Co, customerId: string, qty: number) => {
    const r = await post(c, `/loyalty/customers/${customerId}/adjust`, { qty, note: 'carga de teste' })
    assert.equal(r.status, 201, JSON.stringify(r.body))
  }
  const redeem = (c: Co, tabId: string, key = randomUUID()) => post(c, `/tabs/${tabId}/loyalty/redeem`, { idempotencyKey: key })

  /** Segura a trava da empresa, dispara a rota e confere que ela ESPERA; solta e confere que termina. (Corrida real raramente perde a disputa.) */
  const waitsForLock = async (companyId: string, call: () => Promise<{ status: number; body: any }>) => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let locked!: () => void
    const got = new Promise<void>((r) => { locked = r })
    const holder = h.db.$transaction(async (tx) => { await lockCompany(tx, companyId); locked(); await gate }, { timeout: 20_000 })
    await got
    let settled = false
    const pending = call().then((r) => { settled = true; return r })
    await new Promise((r) => setTimeout(r, 300))
    const stoppedWhileLocked = !settled
    release()
    const result = await pending
    await holder
    assert.equal(stoppedWhileLocked, true, 'a rota terminou enquanto outra pessoa segurava a trava da empresa')
    return result
  }

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('fidel-a', { features: ['staff_panel', 'loyalty'] })
    B = await h.mkCompany('fidel-b', { features: ['staff_panel', 'loyalty'] })
    OFF = await h.mkCompany('fidel-off', { features: ['staff_panel'] })
    staff = await h.mkStaff(A)
    prod = await h.mkProduct(A, await h.mkCategory(A), { name: 'Cappuccino' })
    prodB = await h.mkProduct(B, await h.mkCategory(B), { name: 'Cappuccino' })
  })
  after(async () => { await h.close() })

  describe('telefone', () => {
    it('aceita celular brasileiro em vários formatos e devolve só os dígitos', () => {
      assert.equal(normalizePhone('(21) 98765-4321'), '21987654321')
      assert.equal(normalizePhone('21 98765 4321'), '21987654321')
      assert.equal(normalizePhone('+55 21 98765-4321'), '21987654321')
      assert.equal(normalizePhone('5521987654321'), '21987654321')
      assert.equal(normalizePhone('21987654321'), '21987654321')
      assert.equal(formatPhone('21987654321'), '(21) 98765-4321')
    })
    it('recusa o que não é celular com DDD (um número errado carimbaria a pessoa errada)', () => {
      for (const bad of ['', '987654321', '2187654321', '(21) 88765-4321', '(01) 98765-4321', '(10) 98765-4321', '219876543210', '+1 415 555 2671', 'abc', '21 9876-543', '55 21 3333-4444']) {
        assert.equal(normalizePhone(bad), null, bad)
      }
    })
  })

  describe('programa', () => {
    it('sem programa: a rota responde vazio e o celular do cliente não vê nada de fidelidade', async () => {
      assert.equal((await get(A, '/loyalty/program')).body.program, null)
      const s = await sit(A)
      assert.equal((await s.p.tab()).body.loyalty, null)
      assert.equal((await join(s.p)).status, 409)
      assert.equal((await join(s.p)).body.code, 'PROGRAM_OFF')
    })

    it('o dono cria e muda o programa; valida cada campo', async () => {
      const r = await put(A, '/loyalty/program', program({ stampsNeeded: 8, rewardLabel: '  Café grátis  ', rewardCents: 1200, minPurchaseCents: 500 }))
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.deepEqual(r.body.program, { active: true, stampsNeeded: 8, rewardLabel: 'Café grátis', rewardCents: 1200, minPurchaseCents: 500 })
      assert.equal(await h.db.loyaltyProgram.count({ where: { companyId: A.id } }), 1, 'uma linha por empresa')
      for (const bad of [
        { stampsNeeded: 1 }, { stampsNeeded: 51 }, { stampsNeeded: 5.5 }, { rewardCents: 0 }, { rewardCents: 1_000_001 }, { rewardCents: 10.5 },
        { rewardLabel: '' }, { rewardLabel: 'x'.repeat(61) }, { rewardLabel: 'a\nb' }, { minPurchaseCents: -1 }, { active: 'sim' },
      ]) {
        assert.equal((await put(A, '/loyalty/program', program(bad))).status, 400, JSON.stringify(bad))
      }
      assert.equal((await put(A, '/loyalty/program', { active: true })).status, 400, 'faltam campos')
      await setProgram(A) // volta ao padrão dos testes: 10 carimbos, R$ 10,00
    })

    it('funcionário vê o programa mas não muda', async () => {
      assert.equal((await get(staff, '/loyalty/program')).status, 200)
      assert.equal((await put(staff, '/loyalty/program', program())).status, 403)
    })

    it('programa desligado: o cliente não vê o cartão e não consegue criar', async () => {
      await setProgram(A, { active: false })
      const s = await sit(A)
      assert.equal((await s.p.tab()).body.loyalty, null)
      assert.equal((await join(s.p)).body.code, 'PROGRAM_OFF')
      await setProgram(A)
    })

    it('empresa sem o recurso: tudo da fidelidade responde 404 FEATURE_OFF e o celular não recebe o bloco', async () => {
      for (const [m, path] of [['GET', '/loyalty/program'], ['GET', '/loyalty/customers'], ['GET', `/loyalty/customers/${randomUUID()}`]] as const) {
        const r = await h.adm(OFF, m, path)
        assert.equal(r.status, 404, path)
        assert.equal(r.body.code, 'FEATURE_OFF')
      }
      assert.equal((await put(OFF, '/loyalty/program', program())).status, 404)
      assert.equal((await post(OFF, `/tabs/${randomUUID()}/loyalty/redeem`, { idempotencyKey: randomUUID() })).body.code, 'FEATURE_OFF')
      assert.equal((await del(OFF, `/tabs/${randomUUID()}/loyalty/link`)).body.code, 'FEATURE_OFF')
      const t = await h.mkTable(OFF, '1')
      const p = h.phone(OFF, t.qrCode)
      await p.enter()
      assert.equal((await p.tab()).body.loyalty, null)
      assert.equal((await p.loyaltyJoin({ name: 'Ana', phone: newPhone(), consent: true })).body.code, 'FEATURE_OFF')
    })
  })

  describe('o cliente cria o cartão no celular', () => {
    it('com a comanda aberta: cria o cartão, guarda o consentimento e mostra o cartão só neste celular', async () => {
      const s = await sit(A)
      const before = (await s.p.tab()).body.loyalty
      assert.equal(before.card, null)
      assert.equal(before.canJoin, true)
      assert.equal(before.tab.linked, false)
      assert.equal(before.stampsNeeded, 10)
      assert.equal(before.rewardLabel, 'Café grátis')

      const phone = newPhone()
      const r = await join(s.p, { name: '  Ana Paula  ', phone: `(${phone.slice(0, 2)}) ${phone.slice(2, 7)}-${phone.slice(7)}` })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.ok(s.p.custCookie, 'o celular recebe o crachá do cartão')
      assert.equal(r.body.loyalty.card.name, 'Ana Paula')
      assert.equal(r.body.loyalty.card.stamps, 0)
      assert.equal(r.body.loyalty.tab.linked, true)
      assert.equal(r.body.loyalty.tab.mine, true)
      assert.equal(r.body.loyalty.canJoin, false)
      assert.ok(!JSON.stringify(r.body).includes(phone), 'o telefone não volta na resposta')

      const c = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: A.id, phone } })
      assert.equal(c.name, 'Ana Paula')
      assert.equal(c.consentVersion, 'v1-2026-12')
      assert.ok(Math.abs(Date.now() - c.consentAt.getTime()) < 60_000, 'o consentimento fica com data')
      const token = s.p.custCookie!.split('=')[1]!
      assert.notEqual(c.tokenHash, token, 'no banco fica só o hash do crachá')
      assert.equal(c.tokenHash, hashCustomerToken(token))
      assert.equal((await h.db.tab.findFirstOrThrow({ where: { id: s.tabId } })).customerId, c.id)
    })

    it('exige consentimento, nome e WhatsApp válidos', async () => {
      const s = await sit(A)
      for (const bad of [{ consent: false }, { consent: undefined }, { consent: 'sim' }, { name: '' }, { name: 'x'.repeat(41) }, { name: 'a\nb' }, { phone: '12345' }, { phone: '' }, { phone: undefined }]) {
        const r = await s.p.loyaltyJoin({ name: 'Ana', phone: newPhone(), consent: true, ...bad })
        assert.equal(r.status, 400, JSON.stringify(bad))
      }
      assert.equal(await h.db.tab.count({ where: { id: s.tabId, customerId: { not: null } } }), 0, 'nada foi ligado')
    })

    it('quem não está numa comanda não cria cartão', async () => {
      const t = await h.mkTable(A, String(++n))
      const p = h.phone(A, t.qrCode)
      assert.equal((await join(p)).body.code, 'NOT_JOINED', 'sem aparelho')
      await p.enter()
      assert.equal((await join(p)).body.code, 'NOT_JOINED', 'mesa livre, sem comanda')
      // outra mesa, outro aparelho: o crachá de aparelho de uma mesa não vale na outra
      const s = await sit(A)
      const intruder = h.phone(A, s.t.qrCode)
      intruder.cookie = p.cookie
      assert.equal((await join(intruder)).status, 409)
    })

    it('repetir com o mesmo número no mesmo celular é seguro (não cria outro cartão)', async () => {
      const s = await sitWithCard(A)
      const before = await h.db.loyaltyCustomer.count({ where: { companyId: A.id } })
      const r = await join(s.p, { phone: s.phone, name: 'Outro nome' })
      assert.equal(r.status, 200)
      assert.equal(await h.db.loyaltyCustomer.count({ where: { companyId: A.id } }), before)
      assert.equal((await h.db.loyaltyCustomer.findFirstOrThrow({ where: { id: s.customerId } })).name, 'Ana', 'o nome já cadastrado não é sobrescrito')
    })

    it('número que já tem cartão, em OUTRO celular: liga a comanda mas NÃO mostra o cartão nem entrega o crachá', async () => {
      const owner = await sitWithCard(A)
      await grant(A, owner.customerId, 4)
      const s = await sit(A)
      const r = await join(s.p, { phone: owner.phone, name: 'Curioso' })
      assert.equal(r.status, 200)
      assert.equal(s.p.custCookie, undefined, 'nenhum crachá')
      assert.equal(r.body.loyalty.card, null, 'não vê saldo nem nome')
      assert.equal(r.body.loyalty.tab.linked, true)
      assert.equal(r.body.loyalty.tab.mine, false)
      assert.ok(!JSON.stringify(r.body).includes('Ana') && !JSON.stringify(r.body).includes('"stamps":4'))
      assert.equal((await h.db.tab.findFirstOrThrow({ where: { id: s.tabId } })).customerId, owner.customerId, 'a comanda soma no cartão do dono do número')
      assert.equal((await h.db.loyaltyCustomer.findFirstOrThrow({ where: { id: owner.customerId } })).name, 'Ana', 'nada foi alterado no cartão')
    })

    it('a comanda aceita um cartão só: tentar outro número dá 409 e NÃO cria cliente (não dá para "sondar" números)', async () => {
      const s = await sitWithCard(A)
      const probe = newPhone()
      const r = await join(s.p, { phone: probe })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'ALREADY_LINKED')
      assert.equal(await h.db.loyaltyCustomer.count({ where: { companyId: A.id, phone: probe } }), 0)
      // outro celular da mesma comanda também não troca
      const second = h.phone(A, s.t.qrCode)
      await second.enter()
      assert.equal((await join(second, { phone: probe })).body.code, 'ALREADY_LINKED')
    })

    it('depois de paga, ainda dá para criar o cartão na tela de "obrigado": o carimbo entra na hora', async () => {
      const s = await sit(A)
      await pay(A, s.tabId)
      assert.equal((await s.p.tab()).body.phase, 'PAID')
      assert.equal((await s.p.tab()).body.loyalty.canJoin, true)
      const r = await join(s.p)
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.equal(r.body.loyalty.card.stamps, 1)
      assert.equal(await stampsOnTab(s.tabId), 1)
    })

    it('quem já tem o cartão neste celular liga a comanda nova com um toque, sem digitar o WhatsApp: o carimbo vem quando for paga', async () => {
      const first = await sitWithCard(A)
      await pay(A, first.tabId)
      // outro dia, outra mesa, o MESMO celular (guarda o crachá do cartão, mas ganha um aparelho novo na mesa)
      const t2 = await h.mkTable(A, String(++n))
      const p2 = h.phone(A, t2.qrCode)
      p2.custCookie = first.p.custCookie
      await p2.enter()
      const r0 = await p2.order({ tabId: null, partySize: 1, items: [{ productId: prod, quantity: 1, choices: [] }] })
      assert.equal(r0.status, 201, JSON.stringify(r0.body))
      const st = (await p2.tab()).body.loyalty
      assert.equal(st.card.name, 'Ana', 'o celular reconhece o cartão pelo crachá')
      assert.equal(st.tab.linked, false)
      assert.equal(st.canJoin, true)

      const r = await p2.loyaltyUse()
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.loyalty.tab.linked, true)
      assert.equal(r.body.loyalty.tab.mine, true)
      assert.equal(r.body.loyalty.canJoin, false)
      assert.equal((await h.db.tab.findFirstOrThrow({ where: { id: r0.body.tabId } })).customerId, first.customerId)
      assert.equal((await p2.loyaltyUse()).status, 200, 'repetir é seguro')
      assert.equal(await h.db.loyaltyCustomer.count({ where: { id: first.customerId } }), 1)
    })

    it('"usar meu cartão" sem o crachá do cartão neste celular, ou com a comanda já ligada a outra pessoa, é recusado', async () => {
      const owner = await sitWithCard(A)
      const stranger = await sit(A)
      assert.equal((await stranger.p.loyaltyUse()).body.code, 'NO_CARD')
      assert.equal((await h.db.tab.findFirstOrThrow({ where: { id: stranger.tabId } })).customerId, null)
      // celular com cartão, comanda já ligada ao cartão de outro: 409 e nada muda
      const other = await sitWithCard(A)
      other.p.custCookie = owner.p.custCookie
      const r = await other.p.loyaltyUse()
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'ALREADY_LINKED')
      assert.equal((await h.db.tab.findFirstOrThrow({ where: { id: other.tabId } })).customerId, other.customerId)
      // quem não está numa comanda não liga nada
      const t = await h.mkTable(A, String(++n))
      const lone = h.phone(A, t.qrCode)
      lone.custCookie = owner.p.custCookie
      assert.equal((await lone.loyaltyUse()).body.code, 'NOT_JOINED')
    })

    it('"usar meu cartão" na tela de "obrigado" (comanda já paga): o carimbo entra na hora; programa desligado não deixa', async () => {
      const first = await sitWithCard(A)
      const s = await sit(A)
      s.p.custCookie = first.p.custCookie
      await pay(A, s.tabId)
      assert.equal(await stampsOnTab(s.tabId), 0)
      const r = await s.p.loyaltyUse()
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(await stampsOnTab(s.tabId), 1)
      assert.equal(r.body.loyalty.card.stamps, 1)
      await setProgram(A, { active: false })
      const s2 = await sit(A)
      s2.p.custCookie = first.p.custCookie
      assert.equal((await s2.p.loyaltyUse()).body.code, 'PROGRAM_OFF')
      await setProgram(A)
    })

    it('comanda cancelada não aceita cartão', async () => {
      const s = await sit(A)
      assert.equal((await post(A, `/tabs/${s.tabId}/cancel`, { reason: 'teste' })).status, 200)
      assert.notEqual((await join(s.p)).status, 201)
    })

    it('o cliente apaga os próprios dados (LGPD): nome e telefone somem, o livro fica, o cookie é limpo', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 3)
      const r = await s.p.loyaltyForget()
      assert.equal(r.status, 200)
      assert.equal(r.body.deleted, true)
      assert.equal(s.p.custCookie, undefined)
      const c = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { id: s.customerId } })
      assert.equal(c.name, 'Cliente removido')
      assert.equal(c.phone, null)
      assert.equal(c.tokenHash, null)
      assert.ok(c.anonymizedAt)
      assert.equal(await balanceOf(s.customerId), 3, 'o livro não é apagado')
      assert.equal((await s.p.tab()).body.loyalty.card, null)
      assert.equal((await get(A, `/loyalty/customers/${s.customerId}`)).status, 404, 'some da equipe também')
      // o número fica livre: um cartão novo é outro cliente, sem o histórico do apagado
      const again = h.phone(A, s.t.qrCode); await again.enter()
      const nu = await sit(A)
      assert.equal((await join(nu.p, { phone: s.phone })).status, 201)
      assert.notEqual((await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: A.id, phone: s.phone } })).id, s.customerId)
      // sem crachá não há o que apagar
      assert.equal((await h.phone(A, s.t.qrCode).loyaltyForget()).body.code, 'NO_CARD')
    })
  })

  describe('carimbo ao pagar', () => {
    it('comanda ligada ao cartão ganha UM carimbo quando é paga; o cliente vê no celular e a equipe vê no cartão', async () => {
      const s = await sitWithCard(A)
      assert.equal(await balanceOf(s.customerId), 0, 'antes de pagar não há carimbo')
      await pay(A, s.tabId)
      assert.equal(await balanceOf(s.customerId), 1)
      const row = await h.db.loyaltyLedger.findFirstOrThrow({ where: { tabId: s.tabId } })
      assert.equal(row.kind, 'STAMP')
      assert.equal(row.qty, 1)
      assert.equal(row.customerId, s.customerId)
      assert.equal((await s.p.tab()).body.loyalty.card.stamps, 1)
      const detail = (await get(A, `/loyalty/customers/${s.customerId}`)).body
      assert.equal(detail.customer.stamps, 1)
      assert.equal(detail.ledger[0].kind, 'STAMP')
      assert.equal(detail.ledger[0].tableNumber, s.t.number)
    })

    it('comanda SEM cartão não gera carimbo para ninguém', async () => {
      const s = await sit(A)
      const before = await h.db.loyaltyLedger.count({ where: { companyId: A.id } })
      await pay(A, s.tabId)
      assert.equal(await h.db.loyaltyLedger.count({ where: { companyId: A.id } }), before)
    })

    it('no máximo um carimbo por cliente por DIA: a segunda comanda paga no mesmo dia não rende', async () => {
      const first = await sitWithCard(A)
      await pay(A, first.tabId)
      const second = await sit(A)
      assert.equal((await join(second.p, { phone: first.phone })).status, 200)
      await pay(A, second.tabId)
      assert.equal(await balanceOf(first.customerId), 1)
      assert.equal(await stampsOnTab(second.tabId), 0)
    })

    it('o "dia" é o de São Paulo: um carimbo de ontem à noite (23:30 em SP, já "hoje" em UTC) não impede o de hoje', async () => {
      const s = await sitWithCard(A)
      const anchor = await sit(A) // só para ter uma comanda onde pendurar o carimbo antigo
      const spMidnightUtc = new Date(`${todayLocal()}T03:00:00Z`)
      await h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: s.customerId, kind: 'STAMP', qty: 1, tabId: anchor.tabId, createdAt: new Date(spMidnightUtc.getTime() - 30 * 60e3) } })
      await pay(A, s.tabId)
      assert.equal(await stampsOnTab(s.tabId), 1)
      assert.equal(await balanceOf(s.customerId), 2)
      // e um carimbo de hoje (logo depois da meia-noite de SP) impede o seguinte
      const t = await sit(A)
      await join(t.p, { phone: s.phone })
      await pay(A, t.tabId)
      assert.equal(await stampsOnTab(t.tabId), 0)
    })

    it('consumo mínimo: abaixo dele não vale carimbo, e a taxa de serviço não conta para o mínimo', async () => {
      await setProgram(A, { minPurchaseCents: 1300 }) // consumo de R$ 12,50 + taxa R$ 1,25 = R$ 13,75: o consumo sozinho NÃO chega
      const low = await sitWithCard(A)
      await pay(A, low.tabId)
      assert.equal(await stampsOnTab(low.tabId), 0)
      const high = await sit(A, prod, 2) // R$ 25,00
      await join(high.p)
      await pay(A, high.tabId)
      assert.equal(await stampsOnTab(high.tabId), 1)
      await setProgram(A)
    })

    it('pedido cancelado não conta para o consumo mínimo', async () => {
      await setProgram(A, { minPurchaseCents: 2000 })
      const s = await sit(A)
      await s.p.order({ tabId: s.tabId, items: [{ productId: prod, quantity: 1, choices: [] }] }) // 2º pedido: R$ 25,00 no total
      await join(s.p)
      assert.equal((await post(A, `/orders/${s.orderId}/cancel`, { reason: 'errado' })).status, 200) // sobra um pedido de R$ 12,50
      await pay(A, s.tabId)
      assert.equal(await stampsOnTab(s.tabId), 0)
      await setProgram(A)
    })

    it('programa desligado na hora de pagar: sem carimbo (a comanda fecha normalmente)', async () => {
      const s = await sitWithCard(A)
      await setProgram(A, { active: false })
      await pay(A, s.tabId)
      assert.equal(await stampsOnTab(s.tabId), 0)
      await setProgram(A)
    })

    it('recurso desligado pelo painel da UPVO na hora de pagar: sem carimbo', async () => {
      const co = await h.mkCompany('fidel-flag', { features: ['staff_panel', 'loyalty'] })
      await setProgram(co)
      const prodX = await h.mkProduct(co, await h.mkCategory(co))
      const s = await sit(co, prodX)
      await join(s.p)
      const off = await h.call('PUT', `/api/platform/companies/${co.id}/features/loyalty`, { cookie: h.panel, body: { enabled: false } })
      assert.equal(off.status, 200, JSON.stringify(off.body))
      await pay(co, s.tabId)
      assert.equal(await stampsOnTab(s.tabId), 0)
    })

    it('pagar de outras formas também carimba: pagamento parcial + restante, e a aprovação tardia não duplica', async () => {
      const s = await sitWithCard(A)
      await post(A, `/tabs/${s.tabId}/charge`)
      const t = await tabInfo(A, s.tabId)
      const half = Math.floor(t.remainingCents / 2)
      const p1 = await post(A, `/tabs/${s.tabId}/payments`, { idempotencyKey: randomUUID(), method: 'PIX', amountCents: half })
      assert.equal(p1.body.tabSettled, false)
      assert.equal(await stampsOnTab(s.tabId), 0, 'pagou só uma parte: ainda não é paga')
      const p2 = await post(A, `/tabs/${s.tabId}/payments`, { idempotencyKey: randomUUID(), method: 'CARD', amountCents: t.remainingCents - half })
      assert.equal(p2.body.tabSettled, true)
      assert.equal(await stampsOnTab(s.tabId), 1)
    })

    it('se gravar o carimbo falhar, a comanda PAGA do mesmo jeito (o carimbo é bônus; o dinheiro já entrou)', async () => {
      const s = await sitWithCard(A)
      await h.db.$executeRawUnsafe(`ALTER TABLE loyalty_ledger ADD CONSTRAINT teste_falha CHECK (qty <> 1 OR kind <> 'STAMP') NOT VALID`)
      try {
        await pay(A, s.tabId) // o helper confere que a comanda foi paga (tabSettled)
      } finally {
        await h.db.$executeRawUnsafe(`ALTER TABLE loyalty_ledger DROP CONSTRAINT teste_falha`)
      }
      assert.equal((await tabInfo(A, s.tabId)).status, 'PAID')
      assert.equal(await stampsOnTab(s.tabId), 0)
      assert.equal(await h.db.payment.count({ where: { tabId: s.tabId, status: 'APPROVED' } }), 1, 'o pagamento ficou registrado')
    })
  })

  describe('resgate do prêmio', () => {
    it('troca os carimbos por desconto: vira um pagamento PRÊMIO e o falta-pagar diminui; o carimbo do livro sai na mesma hora', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 10)
      await post(A, `/tabs/${s.tabId}/charge`)
      const key = randomUUID()
      const r = await redeem(A, s.tabId, key)
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.equal(r.body.payment.method, 'REWARD')
      assert.equal(r.body.payment.amountCents, 1000)
      assert.equal(r.body.tabSettled, false)

      const t = await tabInfo(A, s.tabId)
      assert.equal(t.totalCents, 1375, 'o total da comanda NÃO muda')
      assert.equal(t.paidCents, 1000)
      assert.equal(t.remainingCents, 375)
      assert.equal(t.loyalty.reward.amountCents, 1000)
      assert.equal(t.loyalty.canRedeem, false)
      assert.equal(await balanceOf(s.customerId), 0)

      const rows = await h.db.loyaltyLedger.findMany({ where: { tabId: s.tabId, kind: 'REDEEM' } })
      assert.equal(rows.length, 1)
      assert.equal(rows[0]!.qty, -10)
      assert.equal(rows[0]!.paymentId, r.body.payment.id)
      assert.equal(rows[0]!.createdByName, 'Dona do Café')
      assert.match(rows[0]!.note!, /Café grátis/)

      // o resto é pago normalmente; a comanda do prêmio NÃO ganha carimbo
      const fin = await post(A, `/tabs/${s.tabId}/payments`, { idempotencyKey: randomUUID(), method: 'CASH', amountCents: 375 })
      assert.equal(fin.body.tabSettled, true)
      assert.equal(await stampsOnTab(s.tabId), 0)
      assert.equal(await balanceOf(s.customerId), 0)
    })

    it('repetir a mesma tentativa (clique duplo, rede) devolve o mesmo prêmio e não cobra carimbos duas vezes', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 20)
      await post(A, `/tabs/${s.tabId}/charge`)
      const key = randomUUID()
      const a = await redeem(A, s.tabId, key)
      const b = await redeem(A, s.tabId, key)
      assert.equal(a.status, 201)
      assert.equal(b.status, 200)
      assert.equal(b.body.replay, true)
      assert.equal(b.body.payment.id, a.body.payment.id)
      assert.equal(await balanceOf(s.customerId), 10, 'só um prêmio foi cobrado (20 − 10)')
      // a mesma chave numa OUTRA comanda é recusada
      const other = await sitWithCard(A)
      await post(A, `/tabs/${other.tabId}/charge`)
      assert.equal((await redeem(A, other.tabId, key)).body.code, 'IDEMPOTENCY_CONFLICT')
    })

    it('um prêmio por comanda, mesmo com saldo para vários', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 30)
      await post(A, `/tabs/${s.tabId}/charge`)
      assert.equal((await redeem(A, s.tabId)).status, 201)
      const again = await redeem(A, s.tabId)
      assert.equal(again.status, 409)
      assert.equal(again.body.code, 'ALREADY_REDEEMED')
      assert.equal(await balanceOf(s.customerId), 20)
    })

    it('sem carimbos suficientes: 409 diz quantos tem e quantos faltam; nada é lançado', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 9)
      await post(A, `/tabs/${s.tabId}/charge`)
      const r = await redeem(A, s.tabId)
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'NOT_ENOUGH_STAMPS')
      assert.deepEqual([r.body.balance, r.body.needed], [9, 10])
      assert.equal(await balanceOf(s.customerId), 9)
      assert.equal(await h.db.payment.count({ where: { tabId: s.tabId, method: 'REWARD' } }), 0)
    })

    it('prêmio não se registra como pagamento comum: só o resgate cria o pagamento PRÊMIO', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 10)
      await post(A, `/tabs/${s.tabId}/charge`)
      const r = await post(A, `/tabs/${s.tabId}/payments`, { idempotencyKey: randomUUID(), method: 'REWARD', amountCents: 500 })
      assert.equal(r.status, 400)
      assert.equal(await h.db.payment.count({ where: { tabId: s.tabId, method: 'REWARD' } }), 0)
      assert.equal(await balanceOf(s.customerId), 10)
    })

    it('só com a comanda EM COBRANÇA e ligada a um cartão', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 10)
      assert.equal((await redeem(A, s.tabId)).body.code, 'NOT_PAYING', 'ainda aberta')
      const bare = await sit(A)
      await post(A, `/tabs/${bare.tabId}/charge`)
      assert.equal((await redeem(A, bare.tabId)).body.code, 'NO_CUSTOMER')
      assert.equal((await redeem(A, randomUUID())).status, 404)
      await pay(A, s.tabId)
      assert.equal((await redeem(A, s.tabId)).body.code, 'TAB_CLOSED', 'já paga')
      assert.equal((await post(A, `/tabs/${s.tabId}/loyalty/redeem`, {})).status, 400, 'sem chave de idempotência')
    })

    it('o desconto nunca passa do que falta: prêmio maior que a conta fecha a comanda na hora, sem carimbo', async () => {
      await setProgram(A, { rewardCents: 500_000 })
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 10)
      await post(A, `/tabs/${s.tabId}/charge`)
      const r = await redeem(A, s.tabId)
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.equal(r.body.payment.amountCents, 1375)
      assert.equal(r.body.tabSettled, true)
      assert.equal((await tabInfo(A, s.tabId)).status, 'PAID')
      assert.equal(await stampsOnTab(s.tabId), 0, 'a comanda do prêmio não ganha carimbo')
      assert.equal(await balanceOf(s.customerId), 0)
      await setProgram(A)
    })

    it('com parte já paga, o prêmio desconta só do que falta', async () => {
      await setProgram(A, { rewardCents: 1000 })
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 10)
      await post(A, `/tabs/${s.tabId}/charge`)
      await post(A, `/tabs/${s.tabId}/payments`, { idempotencyKey: randomUUID(), method: 'CASH', amountCents: 1000 })
      const r = await redeem(A, s.tabId)
      assert.equal(r.body.payment.amountCents, 375)
      assert.equal(r.body.tabSettled, true)
    })

    it('funcionário também aplica o prêmio (é quem está no balcão); o livro guarda quem foi', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 10)
      await post(staff, `/tabs/${s.tabId}/charge`)
      assert.equal((await redeem(staff, s.tabId)).status, 201)
      assert.equal((await h.db.loyaltyLedger.findFirstOrThrow({ where: { tabId: s.tabId, kind: 'REDEEM' } })).createdByName, 'Caio Caixa')
    })

    it('desfazer: cancela o pagamento PRÊMIO e devolve os carimbos (estorno no livro); depois dá para aplicar de novo', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 10)
      await post(A, `/tabs/${s.tabId}/charge`)
      const first = await redeem(A, s.tabId)
      assert.equal(await balanceOf(s.customerId), 0)

      const u = await post(A, `/tabs/${s.tabId}/loyalty/undo`, { reason: 'cliente desistiu' })
      assert.equal(u.status, 200, JSON.stringify(u.body))
      assert.equal(u.body.returned, 10)
      assert.equal(await balanceOf(s.customerId), 10)
      const pay1 = await h.db.payment.findFirstOrThrow({ where: { id: first.body.payment.id } })
      assert.equal(pay1.status, 'CANCELED')
      assert.equal(pay1.approvedAt, null)
      const rev = await h.db.loyaltyLedger.findFirstOrThrow({ where: { tabId: s.tabId, kind: 'REVERSAL' } })
      assert.equal(rev.qty, 10)
      assert.equal(rev.paymentId, first.body.payment.id)
      assert.match(rev.note!, /cliente desistiu/)
      const t = await tabInfo(A, s.tabId)
      assert.equal(t.paidCents, 0)
      assert.equal(t.loyalty.reward, null)
      assert.equal(t.loyalty.canRedeem, true)

      assert.equal((await post(A, `/tabs/${s.tabId}/loyalty/undo`, {})).body.code, 'NO_REWARD', 'desfazer duas vezes não devolve em dobro')
      assert.equal(await balanceOf(s.customerId), 10)
      assert.equal((await redeem(A, s.tabId)).status, 201, 'liberou: dá para aplicar de novo')
      assert.equal(await balanceOf(s.customerId), 0)
    })

    it('depois que a comanda é paga o prêmio não pode mais ser desfeito; o cancelamento genérico de pagamento também recusa', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 10)
      await post(A, `/tabs/${s.tabId}/charge`)
      const r = await redeem(A, s.tabId)
      const c = await post(A, `/tabs/${s.tabId}/payments/${r.body.payment.id}/cancel`, { reason: 'x' })
      assert.equal(c.status, 409)
      assert.equal(c.body.code, 'USE_LOYALTY_UNDO')
      assert.equal(await balanceOf(s.customerId), 0, 'nada foi devolvido por esse caminho')
      await post(A, `/tabs/${s.tabId}/payments`, { idempotencyKey: randomUUID(), method: 'CASH', amountCents: 375 })
      assert.equal((await post(A, `/tabs/${s.tabId}/loyalty/undo`, {})).body.code, 'TAB_CLOSED')
    })

    it('comanda com prêmio aplicado não pode ser cancelada nem trocar de cartão', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 10)
      await post(A, `/tabs/${s.tabId}/charge`)
      await redeem(A, s.tabId)
      assert.equal((await post(A, `/tabs/${s.tabId}/cancel`, { reason: 'x' })).body.code, 'HAS_PAYMENTS')
      assert.equal((await del(A, `/tabs/${s.tabId}/loyalty/link`)).body.code, 'HAS_REWARD')
      const other = await sitWithCard(A)
      assert.equal((await post(A, `/tabs/${s.tabId}/loyalty/link`, { customerId: other.customerId })).body.code, 'HAS_REWARD')
    })

    it('dois resgates simultâneos na mesma comanda: um passa, o outro recebe 409; os carimbos saem uma vez só', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 40)
      await post(A, `/tabs/${s.tabId}/charge`)
      const rs = await Promise.all([redeem(A, s.tabId), redeem(A, s.tabId), redeem(A, s.tabId), redeem(staff, s.tabId)])
      assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409, 409], JSON.stringify(rs.map((r) => r.body)))
      assert.equal(await balanceOf(s.customerId), 30)
      assert.equal(await h.db.payment.count({ where: { tabId: s.tabId, method: 'REWARD', status: 'APPROVED' } }), 1)
    })

    it('saldo para UM prêmio e duas comandas do mesmo cliente ao mesmo tempo: só uma troca', async () => {
      const first = await sitWithCard(A)
      await grant(A, first.customerId, 10)
      const second = await sit(A)
      await join(second.p, { phone: first.phone })
      await post(A, `/tabs/${first.tabId}/charge`)
      await post(A, `/tabs/${second.tabId}/charge`)
      const rs = await Promise.all([redeem(A, first.tabId), redeem(A, second.tabId)])
      assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409], JSON.stringify(rs.map((r) => r.body)))
      assert.equal(await balanceOf(first.customerId), 0, 'nunca fica negativo')
    })
  })

  describe('caixa e relatórios: prêmio é desconto, não dinheiro', () => {
    it('o caixa ignora o prêmio: não entra no esperado, não conta como pagamento e um turno só com prêmio não fecha', async () => {
      const co = await h.mkCompany('fidel-caixa', { features: ['staff_panel', 'loyalty'] })
      await setProgram(co)
      const prodX = await h.mkProduct(co, await h.mkCategory(co))
      const s = await sit(co, prodX)
      await join(s.p)
      const cust = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: co.id } })
      await grant(co, cust.id, 10)
      await post(co, `/tabs/${s.tabId}/charge`)
      await redeem(co, s.tabId)
      // só existe o prêmio no turno: o caixa não tem nada a fechar
      const cur = (await get(co, '/cash/current')).body.shift
      assert.equal(cur.payments, 0)
      assert.equal(cur.expectedTotalCents, 0)
      const closeEmpty = await post(co, '/cash/closings', { lastClosingId: null, counted: { CASH: 0 } })
      assert.equal(closeEmpty.status, 409)
      assert.equal(closeEmpty.body.code, 'NOTHING_TO_CLOSE')
      // o restante é pago em dinheiro: o esperado é SÓ esse dinheiro
      await post(co, `/tabs/${s.tabId}/payments`, { idempotencyKey: randomUUID(), method: 'CASH', amountCents: 375 })
      const after = (await get(co, '/cash/current')).body.shift
      assert.equal(after.payments, 1)
      assert.equal(after.expectedTotalCents, 375)
      assert.ok(!after.methods.some((m: any) => m.method === 'REWARD'))
      const closed = await post(co, '/cash/closings', { lastClosingId: null, counted: { CASH: 375 } })
      assert.equal(closed.status, 201, JSON.stringify(closed.body))
      assert.equal(closed.body.closing.expectedTotalCents, 375)
      assert.equal(closed.body.closing.differenceCents, 0)
    })

    it('relatórios: faturamento é a conta inteira, "recebido" é só dinheiro e os prêmios aparecem à parte', async () => {
      const co = await h.mkCompany('fidel-rel', { features: ['staff_panel', 'loyalty'] })
      await setProgram(co)
      const prodX = await h.mkProduct(co, await h.mkCategory(co))
      const s = await sit(co, prodX)
      await join(s.p)
      const cust = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: co.id } })
      await grant(co, cust.id, 10)
      await post(co, `/tabs/${s.tabId}/charge`)
      await redeem(co, s.tabId)
      await post(co, `/tabs/${s.tabId}/payments`, { idempotencyKey: randomUUID(), method: 'PIX', amountCents: 375 })
      const today = todayLocal()
      const rep = (await get(co, `/reports/summary?from=${today}&to=${today}`)).body
      assert.equal(rep.revenue.totalCents, 1375, 'o faturamento é o valor da conta, com o desconto incluído')
      assert.equal(rep.receivedCents, 375, 'só o dinheiro que entrou')
      assert.deepEqual(rep.byMethod.map((m: any) => m.method), ['PIX'])
      assert.deepEqual(rep.rewards, { count: 1, cents: 1000 })
    })
  })

  describe('a equipe: clientes, ajuste e aparelho novo', () => {
    it('lista e procura por nome ou por pedaço do telefone; funcionário também vê', async () => {
      const co = await h.mkCompany('fidel-lista', { features: ['staff_panel', 'loyalty'] })
      await setProgram(co)
      const st = await h.mkStaff(co)
      const prodX = await h.mkProduct(co, await h.mkCategory(co))
      const mk = async (name: string, phone: string) => { const s = await sit(co, prodX); await join(s.p, { name, phone }); return s }
      await mk('Beatriz Lima', '21981112222')
      await mk('Bruno Dias', '21983334444')
      await mk('Carla Nunes', '11985556666')
      const all = (await get(st, '/loyalty/customers')).body
      assert.equal(all.total, 3)
      assert.deepEqual(all.customers.map((c: any) => c.name), ['Beatriz Lima', 'Bruno Dias', 'Carla Nunes'], 'em ordem de nome')
      assert.equal(all.customers[0].phone, '(21) 98111-2222')
      assert.equal(all.summary.customers, 3)
      assert.equal((await get(st, '/loyalty/customers?q=S')).body.total, 2, 'Bruno Dias e Carla Nunes têm "s" (ignora maiúscula)')
      assert.equal((await get(st, '/loyalty/customers?q=carla')).body.customers.length, 1)
      assert.equal((await get(st, '/loyalty/customers?q=98333')).body.customers[0].name, 'Bruno Dias')
      assert.equal((await get(st, '/loyalty/customers?q=%2811%29')).body.total, 0, 'só dígitos do telefone contam; "(11)" sozinho tem 2 dígitos')
      assert.equal((await get(st, '/loyalty/customers?q=zzz')).body.total, 0)
      assert.equal((await get(st, '/loyalty/customers?limit=2&offset=2')).body.customers.length, 1)
      assert.equal((await get(st, '/loyalty/customers?limit=1000')).status, 400)
      // ?sort=recent: os cadastrados por último primeiro (o painel da Visão geral mostra os mais recentes); o padrão continua sendo por nome
      assert.deepEqual((await get(st, '/loyalty/customers?sort=recent')).body.customers.map((c: any) => c.name), ['Carla Nunes', 'Bruno Dias', 'Beatriz Lima'], 'o mais novo primeiro')
      assert.equal((await get(st, '/loyalty/customers?sort=zzz')).status, 400, 'ordem desconhecida é recusada')
    })

    it('resumo: clientes, carimbos e prêmios dos últimos 30 dias e quantos já podem trocar', async () => {
      const co = await h.mkCompany('fidel-resumo', { features: ['staff_panel', 'loyalty'] })
      await setProgram(co, { stampsNeeded: 3 })
      const prodX = await h.mkProduct(co, await h.mkCategory(co))
      const s = await sit(co, prodX); await join(s.p)
      const c1 = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: co.id } })
      const s2 = await sit(co, prodX); await join(s2.p)
      const c2 = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: co.id, id: { not: c1.id } } })
      await grant(co, c1.id, 3)
      await grant(co, c2.id, 2)
      const sum = (await get(co, '/loyalty/customers')).body.summary
      assert.deepEqual(sum, { customers: 2, stampsLast30Days: 0, rewardsLast30Days: 0, readyForReward: 1, inProgress: 1, withoutStamps: 0, newLast30Days: 2 })
      // Filtro por situação do cartão (aba da tela Clientes): pronto = 3 ou mais; em andamento = 1 a 2; sem carimbo = 0.
      assert.deepEqual((await get(co, '/loyalty/customers?filter=ready')).body.customers.map((c: any) => c.id), [c1.id])
      assert.deepEqual((await get(co, '/loyalty/customers?filter=progress')).body.customers.map((c: any) => c.id), [c2.id])
      const none = (await get(co, '/loyalty/customers?filter=none')).body
      assert.equal(none.total, 0)
      assert.equal(none.summary.customers, 2, 'o resumo não muda com o filtro')
      assert.equal((await get(co, '/loyalty/customers?filter=zzz')).status, 400)
      await pay(co, s.tabId)
      assert.equal((await get(co, '/loyalty/customers')).body.summary.stampsLast30Days, 1)
    })

    it('o dono ajusta carimbos com motivo; não deixa o saldo ficar negativo; funcionário não ajusta', async () => {
      const s = await sitWithCard(A)
      const url = `/loyalty/customers/${s.customerId}/adjust`
      assert.equal((await post(A, url, { qty: 5, note: 'presente da casa' })).body.stamps, 5)
      assert.equal((await post(A, url, { qty: -2, note: 'lançado em dobro' })).body.stamps, 3)
      const neg = await post(A, url, { qty: -4, note: 'x' })
      assert.equal(neg.status, 409)
      assert.equal(neg.body.code, 'INSUFFICIENT')
      assert.equal(await balanceOf(s.customerId), 3)
      for (const bad of [{ qty: 0, note: 'x' }, { qty: 1, note: '' }, { qty: 1 }, { qty: 1.5, note: 'x' }, { qty: 1001, note: 'x' }, { qty: 1, note: 'x'.repeat(201) }]) {
        assert.equal((await post(A, url, bad)).status, 400, JSON.stringify(bad))
      }
      assert.equal((await post(staff, url, { qty: 1, note: 'x' })).status, 403)
      const adj = await h.db.loyaltyLedger.findMany({ where: { customerId: s.customerId, kind: 'ADJUST' }, orderBy: { createdAt: 'asc' } })
      assert.deepEqual(adj.map((a) => [a.qty, a.note, a.createdByName]), [[5, 'presente da casa', 'Dona do Café'], [-2, 'lançado em dobro', 'Dona do Café']])
    })

    it('"liberar aparelho novo": antes, digitar o número não mostra nada; depois, o celular novo recebe o cartão e o antigo perde o acesso', async () => {
      const old = await sitWithCard(A)
      await grant(A, old.customerId, 4)
      const novo = await sit(A)
      const r1 = await join(novo.p, { phone: old.phone })
      assert.equal(r1.body.loyalty.card, null)
      assert.equal(novo.p.custCookie, undefined)

      const un = await post(staff, `/loyalty/customers/${old.customerId}/unlock`)
      assert.equal(un.status, 200)
      assert.ok(new Date(un.body.claimOpenUntil).getTime() > Date.now())
      const novo2 = await sit(A)
      const r2 = await join(novo2.p, { phone: old.phone })
      assert.equal(r2.status, 200)
      assert.ok(novo2.p.custCookie, 'o celular novo ganhou o crachá')
      assert.equal(r2.body.loyalty.card.stamps, 4)
      assert.equal((await old.p.tab()).body.loyalty.card, null, 'o crachá antigo não vale mais')
      // a janela se fecha sozinha depois de usada
      const outro = await sit(A)
      assert.equal((await join(outro.p, { phone: old.phone })).body.loyalty.card, null)
    })

    it('a janela de liberação expira em 30 minutos', async () => {
      const old = await sitWithCard(A)
      await post(A, `/loyalty/customers/${old.customerId}/unlock`)
      await h.db.loyaltyCustomer.update({ where: { id: old.customerId }, data: { claimUntil: new Date(Date.now() - 1000) } })
      const novo = await sit(A)
      assert.equal((await join(novo.p, { phone: old.phone })).body.loyalty.card, null)
      assert.equal(novo.p.custCookie, undefined)
    })

    it('o dono apaga o cliente (LGPD); funcionário não; o livro permanece', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 2)
      assert.equal((await del(staff, `/loyalty/customers/${s.customerId}`)).status, 403)
      assert.equal((await del(A, `/loyalty/customers/${s.customerId}`)).status, 200)
      const c = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { id: s.customerId } })
      assert.equal(c.phone, null)
      assert.equal(c.name, 'Cliente removido')
      assert.equal(await balanceOf(s.customerId), 2)
      assert.equal((await del(A, `/loyalty/customers/${s.customerId}`)).status, 404, 'já apagado')
      // comanda ligada a um cliente apagado: paga normalmente, sem carimbo
      await pay(A, s.tabId)
      assert.equal(await stampsOnTab(s.tabId), 0)
      const t = await tabInfo(A, s.tabId)
      assert.equal(t.loyalty.customer, null)
    })

    it('a equipe liga e desliga o cartão numa comanda aberta; comanda encerrada não muda', async () => {
      const cardOwner = await sitWithCard(A)
      const s = await sit(A)
      assert.equal((await tabInfo(A, s.tabId)).loyalty.customer, null)
      assert.equal((await post(staff, `/tabs/${s.tabId}/loyalty/link`, { customerId: cardOwner.customerId })).status, 200)
      const t = await tabInfo(A, s.tabId)
      assert.equal(t.loyalty.customer.name, 'Ana')
      assert.equal(t.loyalty.customer.stamps, 0)
      assert.equal((await del(staff, `/tabs/${s.tabId}/loyalty/link`)).status, 200)
      assert.equal((await tabInfo(A, s.tabId)).loyalty.customer, null)
      assert.equal((await post(A, `/tabs/${s.tabId}/loyalty/link`, { customerId: randomUUID() })).status, 404)
      assert.equal((await post(A, `/tabs/${s.tabId}/loyalty/link`, { customerId: 'x' })).status, 400)
      await post(A, `/tabs/${s.tabId}/loyalty/link`, { customerId: cardOwner.customerId })
      await pay(A, s.tabId)
      assert.equal((await del(A, `/tabs/${s.tabId}/loyalty/link`)).body.code, 'TAB_CLOSED')
      assert.equal(await stampsOnTab(s.tabId), 1)
    })

    it('eventos ao vivo: a equipe é avisada quando o cartão muda', async () => {
      const stream = await h.openStream(A)
      try {
        const s = await sit(A)
        await join(s.p)
        const ev = await stream.waitFor((e) => e.data?.type === 'loyalty.updated')
        assert.equal(ev.data.tabId, s.tabId)
        await pay(A, s.tabId)
        await stream.waitFor((e) => e.data?.type === 'tab.paid' && e.data.tabId === s.tabId)
      } finally {
        stream.close()
      }
    })
  })

  describe('uma empresa nunca vê nem mexe na outra', () => {
    it('cliente, ajuste, apagar, liberar e ligar de outra empresa: 404; a lista não vaza', async () => {
      await setProgram(B)
      const sb = await sit(B, prodB)
      await join(sb.p, { name: 'Cliente da B', phone: newPhone() })
      const cb = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: B.id } })
      assert.equal((await get(A, `/loyalty/customers/${cb.id}`)).status, 404)
      assert.equal((await post(A, `/loyalty/customers/${cb.id}/adjust`, { qty: 1, note: 'x' })).status, 404)
      assert.equal((await post(A, `/loyalty/customers/${cb.id}/unlock`)).status, 404)
      assert.equal((await del(A, `/loyalty/customers/${cb.id}`)).status, 404)
      const sa = await sit(A)
      assert.equal((await post(A, `/tabs/${sa.tabId}/loyalty/link`, { customerId: cb.id })).status, 404)
      const list = JSON.stringify((await get(A, '/loyalty/customers')).body)
      assert.ok(!list.includes('Cliente da B'))
      // a comanda da A não aceita o cartão de B pela rota do cliente: o mesmo telefone vira outro cliente, da A
      const phoneB = (await h.db.loyaltyCustomer.findFirstOrThrow({ where: { id: cb.id } })).phone!
      assert.equal((await join(sa.p, { phone: phoneB })).status, 201)
      assert.equal((await h.db.loyaltyCustomer.count({ where: { phone: phoneB } })), 2, 'um em cada empresa')
    })

    it('o banco recusa ligações entre empresas (chave estrangeira composta)', async () => {
      const sb = await sit(B, prodB)
      const cb = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: B.id } })
      const sa = await sit(A)
      await assert.rejects(h.db.tab.update({ where: { id_companyId: { id: sa.tabId, companyId: A.id } }, data: { customerId: cb.id } }), /Foreign key|foreign key|violat/i)
      await assert.rejects(h.db.$executeRaw`UPDATE tabs SET "customerId" = ${cb.id}::uuid WHERE id = ${sa.tabId}::uuid`, /violates foreign key/i)
      await assert.rejects(h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: cb.id, kind: 'ADJUST', qty: 1, note: 'x' } }), /Foreign key|foreign key|violat/i)
      await assert.rejects(h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: (await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: A.id } })).id, kind: 'STAMP', qty: 1, tabId: sb.tabId } }), /Foreign key|foreign key|violat/i)
    })
  })

  describe('banco de dados (as regras valem mesmo se alguém burlar a API)', () => {
    let cust: string
    let tabA: string
    before(async () => {
      const s = await sitWithCard(A)
      cust = s.customerId
      tabA = s.tabId
    })
    const ins = (kind: string, qty: number, extra: Record<string, unknown> = {}) =>
      h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: cust, kind: kind as any, qty, ...extra } })

    it('o livro é somente de inserção: UPDATE, DELETE e TRUNCATE são bloqueados', async () => {
      const row = await ins('ADJUST', 1, { note: 'x' })
      await assert.rejects(h.db.$executeRaw`UPDATE loyalty_ledger SET qty = 99 WHERE id = ${row.id}::uuid`, /somente de inserção/)
      await assert.rejects(h.db.$executeRaw`DELETE FROM loyalty_ledger WHERE id = ${row.id}::uuid`, /somente de inserção/)
      await assert.rejects(h.db.$executeRawUnsafe(`TRUNCATE loyalty_ledger`), /somente de inserção/)
    })

    it('sinais e vínculos: carimbo é +1 com comanda; resgate é negativo com comanda e pagamento; ajuste exige motivo e não tem comanda', async () => {
      await assert.rejects(ins('STAMP', 2, { tabId: tabA }), /loyalty_ledger_sign/)
      await assert.rejects(ins('STAMP', -1, { tabId: tabA }), /loyalty_ledger_sign/)
      await assert.rejects(ins('STAMP', 1), /loyalty_ledger_links/, 'carimbo sem comanda')
      await assert.rejects(ins('REDEEM', 5, { tabId: tabA }), /loyalty_ledger_(sign|links)/, 'resgate positivo (e ainda sem pagamento)')
      await assert.rejects(ins('REDEEM', -5, { tabId: tabA }), /loyalty_ledger_links/, 'resgate sem pagamento')
      await assert.rejects(ins('REVERSAL', -5, { tabId: tabA }), /loyalty_ledger_(sign|links)/, 'estorno negativo (e ainda sem pagamento)')
      await assert.rejects(ins('ADJUST', 0, { note: 'x' }), /loyalty_ledger_sign/)
      await assert.rejects(ins('ADJUST', 1), /loyalty_ledger_adjust_needs_note/)
      await assert.rejects(ins('ADJUST', 1, { note: '   ' }), /loyalty_ledger_adjust_needs_note/)
      await assert.rejects(ins('ADJUST', 1, { note: 'x', tabId: tabA }), /loyalty_ledger_links/)
      await assert.rejects(ins('ADJUST', 100_001, { note: 'x' }), /loyalty_ledger_qty_range/)
      await assert.rejects(ins('ADJUST', 1, { note: 'x'.repeat(201) }), /loyalty_ledger_note_length/)
    })

    it('um carimbo por comanda; um resgate e um estorno por pagamento PRÊMIO; um prêmio aprovado por comanda', async () => {
      const s = await sitWithCard(A)
      await h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: s.customerId, kind: 'STAMP', qty: 1, tabId: s.tabId } })
      await assert.rejects(h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: s.customerId, kind: 'STAMP', qty: 1, tabId: s.tabId } }), /one_stamp_per_tab|Unique/)

      await grant(A, s.customerId, 10)
      await post(A, `/tabs/${s.tabId}/charge`)
      const r = await redeem(A, s.tabId)
      const payId = r.body.payment.id as string
      await assert.rejects(h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: s.customerId, kind: 'REDEEM', qty: -10, tabId: s.tabId, paymentId: payId } }), /one_redeem_per_payment|Unique/)
      await assert.rejects(
        h.db.payment.create({ data: { companyId: A.id, tabId: s.tabId, method: 'REWARD', status: 'APPROVED', amountCents: 100, idempotencyKey: randomUUID(), approvedAt: new Date() } }),
        /one_reward_per_tab|Unique/,
      )
      await post(A, `/tabs/${s.tabId}/loyalty/undo`, {})
      await assert.rejects(h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: s.customerId, kind: 'REVERSAL', qty: 10, tabId: s.tabId, paymentId: payId } }), /one_reversal_per_payment|Unique/)
    })

    it('cliente: telefone só com 10-11 dígitos, um cartão por telefone por empresa, apagado = sem telefone e sem crachá', async () => {
      const mk = (data: Record<string, unknown>) => h.db.loyaltyCustomer.create({ data: { companyId: A.id, name: 'X', consentVersion: 'v1', ...data } as any })
      await assert.rejects(mk({ phone: '2198' }), /loyalty_customers_phone_format/)
      await assert.rejects(mk({ phone: '21abc654321' }), /loyalty_customers_phone_format/)
      await assert.rejects(mk({ phone: null }), /loyalty_customers_anonymized_consistent/, 'não apagado precisa de telefone')
      await assert.rejects(mk({ phone: null, anonymizedAt: new Date(), tokenHash: 'abc' }), /loyalty_customers_anonymized_consistent/)
      await assert.rejects(mk({ phone: '21999990000', anonymizedAt: new Date() }), /loyalty_customers_anonymized_consistent/)
      await assert.rejects(mk({ phone: '' }), /loyalty_customers_phone_format/)
      const ok = await mk({ phone: '21999990001' })
      await assert.rejects(mk({ phone: '21999990001' }), /Unique|unique/)
      // dois apagados (phone NULL) convivem
      await mk({ phone: null, anonymizedAt: new Date() }); await mk({ phone: null, anonymizedAt: new Date() })
      assert.ok(ok.id)
    })

    it('programa: limites de carimbos, prêmio e mínimo', async () => {
      const upd = (data: string) => h.db.$executeRawUnsafe(`UPDATE loyalty_programs SET ${data} WHERE "companyId" = '${A.id}'`)
      await assert.rejects(upd(`"stampsNeeded" = 1`), /loyalty_programs_stamps_range/)
      await assert.rejects(upd(`"stampsNeeded" = 51`), /loyalty_programs_stamps_range/)
      await assert.rejects(upd(`"rewardCents" = 0`), /loyalty_programs_reward_range/)
      await assert.rejects(upd(`"minPurchaseCents" = -1`), /loyalty_programs_min_range/)
      await assert.rejects(upd(`"rewardLabel" = '   '`), /loyalty_programs_label_length/)
      await assert.rejects(h.db.loyaltyProgram.create({ data: { companyId: A.id } }), /Unique|unique/, 'uma linha por empresa')
    })
  })

  describe('travas (lockCompany)', () => {
    it('criar cartão, resgatar, desfazer, ajustar, apagar e ligar esperam a trava da empresa (e terminam quando ela é solta)', async () => {
      const s = await sitWithCard(A)
      await grant(A, s.customerId, 30)
      await post(A, `/tabs/${s.tabId}/charge`)
      const fresh = await sit(A)
      const other = await sitWithCard(A)
      const useCard = await sit(A)
      useCard.p.custCookie = other.p.custCookie
      const cases: [string, () => Promise<{ status: number; body: any }>, number][] = [
        ['criar cartão', () => join(fresh.p), 201],
        ['usar meu cartão', () => useCard.p.loyaltyUse(), 200],
        ['resgatar', () => redeem(A, s.tabId), 201],
        ['desfazer', () => post(A, `/tabs/${s.tabId}/loyalty/undo`, {}), 200],
        ['ajustar', () => post(A, `/loyalty/customers/${s.customerId}/adjust`, { qty: 1, note: 'trava' }), 201],
        ['desligar cartão', () => del(A, `/tabs/${fresh.tabId}/loyalty/link`), 200],
        ['ligar cartão', () => post(A, `/tabs/${fresh.tabId}/loyalty/link`, { customerId: other.customerId }), 200],
        ['apagar cliente (dono)', () => del(A, `/loyalty/customers/${other.customerId}`), 200],
      ]
      for (const [nome, call, ok] of cases) {
        const r = await waitsForLock(A.id, call)
        assert.equal(r.status, ok, `${nome}: ${JSON.stringify(r.body)}`)
      }
    })

    it('o cliente apagar os próprios dados e o carimbo ao pagar também esperam a trava', async () => {
      const s = await sitWithCard(A)
      await post(A, `/tabs/${s.tabId}/charge`)
      const t = await tabInfo(A, s.tabId)
      const r = await waitsForLock(A.id, () => post(A, `/tabs/${s.tabId}/payments`, { idempotencyKey: randomUUID(), method: 'CASH', amountCents: t.remainingCents }))
      assert.equal(r.status, 201)
      assert.equal(await stampsOnTab(s.tabId), 1)
      const f = await sitWithCard(A)
      const r2 = await waitsForLock(A.id, () => f.p.loyaltyForget())
      assert.equal(r2.status, 200)
    })
  })

  describe('exportação', () => {
    it('o pacote da empresa leva programa, clientes e livro; NUNCA o crachá do celular; cliente apagado sai sem telefone', async () => {
      const co = await h.mkCompany('fidel-export', { features: ['staff_panel', 'loyalty'] })
      await setProgram(co, { rewardLabel: 'Pão de queijo grátis' })
      const prodX = await h.mkProduct(co, await h.mkCategory(co))
      const s = await sit(co, prodX)
      await join(s.p, { name: 'Ana', phone: '21977776666' })
      await pay(co, s.tabId)
      const gone = await sit(co, prodX)
      await join(gone.p, { name: 'Apagada', phone: '21955554444' })
      const goneC = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: co.id, phone: '21955554444' } })
      await del(co, `/loyalty/customers/${goneC.id}`)

      const ex = await h.call('POST', `/api/platform/companies/${co.id}/export`, { cookie: h.panel })
      assert.equal(ex.status, 200)
      const flat = ex.raw.toString('utf8')
      const pkg = JSON.parse(flat)
      assert.equal(pkg.loyaltyProgram.rewardLabel, 'Pão de queijo grátis')
      assert.equal(pkg.loyaltyCustomers.length, 2)
      assert.ok(pkg.loyaltyLedger.length >= 1)
      assert.ok(pkg.loyaltyLedger.every((l: any) => pkg.loyaltyCustomers.some((c: any) => c.id === l.customerId)), 'todo lançamento aponta para um cliente exportado')
      assert.ok(pkg.tabs.some((t: any) => t.customerId === pkg.loyaltyCustomers.find((c: any) => c.name === 'Ana').id), 'a comanda leva o cartão a que está ligada')
      assert.ok(!flat.includes('tokenHash') && !flat.includes('claimUntil'), 'credenciais do cartão não saem')
      assert.ok(flat.includes('21977776666'))
      assert.ok(!flat.includes('21955554444'), 'o telefone do cliente apagado não sai')
      assert.ok(flat.includes('Cliente removido'))
    })
  })

  describe('o invariante final', () => {
    it('para todo cliente de todas as empresas: o saldo da API é a soma do livro e nunca é negativo', async () => {
      const customers = await h.db.loyaltyCustomer.findMany({ where: { companyId: A.id, anonymizedAt: null } })
      assert.ok(customers.length > 10)
      const list = (await get(A, '/loyalty/customers?limit=100')).body.customers as { id: string; stamps: number }[]
      for (const c of list) {
        const sum = await balanceOf(c.id)
        assert.equal(c.stamps, sum, `saldo de ${c.id}`)
        assert.ok(sum >= 0, `saldo negativo em ${c.id}`)
      }
      const neg = await h.db.$queryRaw<{ customerId: string }[]>`SELECT "customerId" FROM loyalty_ledger GROUP BY "customerId" HAVING sum(qty) < 0`
      assert.deepEqual(neg, [], 'nenhum cliente (nem apagado) com saldo negativo')
      // cada pagamento PRÊMIO aprovado tem exatamente um resgate sem estorno; cada resgate tem pagamento
      const orphans = await h.db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM payments p
        WHERE p.method = 'REWARD' AND p.status = 'APPROVED'
          AND (SELECT count(*) FROM loyalty_ledger l WHERE l."paymentId" = p.id AND l.kind = 'REDEEM') <> 1`
      assert.equal(orphans[0]!.n, 0)
      const unbalanced = await h.db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM payments p
        WHERE p.method = 'REWARD' AND p.status = 'CANCELED'
          AND (SELECT count(*) FROM loyalty_ledger l WHERE l."paymentId" = p.id AND l.kind = 'REVERSAL') <> 1`
      assert.equal(unbalanced[0]!.n, 0, 'prêmio desfeito sempre tem o estorno no livro')
    })
  })
})
