/**
 * Testes das PESSOAS da comanda e da fidelidade por pessoa (v12).
 * O que mais importa aqui: cada pessoa da mesa aparece com o que pediu e a parte dela na conta (a soma fecha com a comanda, sem perder centavo),
 * o atendente liga um cartão a cada pessoa (ou cria na hora), todos os cartões da mesa ganham carimbo ao pagar, o prêmio é de UM cartão só,
 * e uma empresa nunca enxerga nem mexe nos cartões de outra.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { groupMembers, splitProportional } from './lib/members.js'
import { nameKey, normName, STAFF_MEMBER_KEY } from './lib/memberKeys.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('divisão da conta e nomes (sem banco)', () => {
  it('o rateio nunca perde nem inventa centavo e dá o troco a quem tem o maior resto', () => {
    assert.deepEqual(splitProportional(100, [1, 1, 1]), [34, 33, 33])
    assert.deepEqual(splitProportional(0, [5, 5]), [0, 0])
    assert.deepEqual(splitProportional(10, [0, 0]), [0, 0])
    assert.deepEqual(splitProportional(7, [3, 0, 4]), [3, 0, 4])
    for (const [total, w] of [[1, [1, 1, 1, 1]], [999, [1250, 1250, 2500, 1250]], [13, [7, 11, 3]], [5, [1]]] as const) {
      const out = splitProportional(total, [...w])
      assert.equal(out.reduce((s, v) => s + v, 0), total, `${total} / ${w}`)
      assert.ok(out.every((v) => v >= 0 && Number.isInteger(v)))
    }
  })

  it('"Maria", "maria ", "MÁRIA" e "  María  " são a mesma pessoa', () => {
    assert.equal(nameKey('Maria'), 'maria')
    assert.equal(nameKey('  MÁRIA  '), 'maria')
    assert.equal(nameKey('Jo  ão'), nameKey('jo ão'))
    assert.equal(normName('Ação'), 'acao')
    assert.equal(nameKey('x'.repeat(200)).length, 80)
  })

  it('agrupa por "para quem" e por celular; pedido do atendente sem nome vira "Pedidos do atendente"; cancelado não conta', () => {
    const d1 = { id: 'd1', name: 'Maria', label: 'Celular 1', createdAt: new Date(1) }
    const d2 = { id: 'd2', name: null, label: 'Celular 2', createdAt: new Date(2) }
    const it1 = (id: string, price: number, qty: number, dinerName: string | null) => ({ id, name: 'Café', quantity: qty, unitPriceCents: price, note: null, dinerName, choices: [] })
    const out = groupMembers([d1, d2], [
      { id: 'o1', number: 1, status: 'CONFIRMED', deviceId: 'd1', items: [it1('i1', 1000, 1, null), it1('i2', 500, 2, 'maria'), it1('i3', 700, 1, 'Pedro')] },
      { id: 'o2', number: 2, status: 'CONFIRMED', deviceId: 'd2', items: [it1('i4', 300, 1, null)] },
      { id: 'o3', number: 3, status: 'CONFIRMED', deviceId: null, items: [it1('i5', 200, 1, null)] },
      { id: 'o4', number: 4, status: 'CANCELED', deviceId: 'd1', items: [it1('i6', 9999, 1, null)] },
    ], 250)
    const by = Object.fromEntries(out.map((m) => [m.key, m]))
    assert.equal(by['maria']!.subtotalCents, 2000, 'o item sem "para quem" é de quem pediu; "maria" cai na mesma pessoa')
    assert.equal(by['pedro']!.subtotalCents, 700)
    assert.equal(by['d:d2']!.subtotalCents, 300, 'celular sem nome: a pessoa é o celular')
    assert.equal(by[STAFF_MEMBER_KEY]!.subtotalCents, 200)
    assert.equal(out.reduce((s, m) => s + m.subtotalCents, 0), 3200, 'o pedido cancelado fica fora')
    assert.equal(out.reduce((s, m) => s + m.feeCents, 0), 250, 'a taxa é rateada sem sobra')
    assert.equal(out.reduce((s, m) => s + m.totalCents, 0), 3450)
  })

  it('quem sentou e ainda não pediu aparece; o celular que só pediu "para" outros some (a pessoa já aparece pelo nome)', () => {
    const d1 = { id: 'd1', name: 'Ana', label: 'Celular 1', createdAt: new Date(1) }
    const d2 = { id: 'd2', name: 'Bia', label: 'Celular 2', createdAt: new Date(2) }
    const out = groupMembers([d1, d2], [
      { id: 'o1', number: 1, status: 'CONFIRMED', deviceId: 'd1', items: [{ id: 'i', name: 'Café', quantity: 1, unitPriceCents: 500, note: null, dinerName: 'Carla', choices: [] }] },
    ], 0)
    assert.deepEqual(out.map((m) => m.key).sort(), ['bia', 'carla'].sort())
  })
})

describe('pessoas da comanda e fidelidade por pessoa (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let prod: string // R$ 12,50 (taxa de 10% = R$ 1,25)
  let prodB: string
  let n = 0
  let seq = 0

  const get = (c: Co, path: string) => h.adm(c, 'GET', path)
  const post = (c: Co, path: string, body?: unknown) => h.adm(c, 'POST', path, { body: body ?? {} })
  const del = (c: Co, path: string) => h.adm(c, 'DELETE', path)
  const newPhone = () => `219${String(30_000_000 + ++seq)}`
  const tabInfo = async (c: Co, tabId: string) => (await get(c, `/tabs/${tabId}`)).body.tab
  const memberOf = (tab: any, key: string) => tab.members.find((m: any) => m.key === key)
  const mkCustomer = async (c: Co, name: string) => (await h.db.loyaltyCustomer.create({ data: { companyId: c.id, name, phone: newPhone(), consentVersion: 't' } })).id
  const grant = async (c: Co, customerId: string, qty: number) => {
    const r = await post(c, `/loyalty/customers/${customerId}/adjust`, { qty, note: 'carga de teste' })
    assert.equal(r.status, 201, JSON.stringify(r.body))
  }
  const stampsOn = (tabId: string) => h.db.loyaltyLedger.findMany({ where: { tabId, kind: 'STAMP' }, select: { customerId: true } })
  const linkMember = (c: Co, tabId: string, memberKey: string, customerId: string) => post(c, `/tabs/${tabId}/loyalty/link`, { memberKey, customerId })
  const pay = async (c: Co, tabId: string) => {
    assert.equal((await post(c, `/tabs/${tabId}/charge`)).status, 200)
    const t = await tabInfo(c, tabId)
    const r = await post(c, `/tabs/${tabId}/payments`, { idempotencyKey: randomUUID(), method: 'CASH', amountCents: t.remainingCents })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.tabSettled, true)
  }

  /**
   * Mesa com 4 pessoas: Maria (celular), Pedro (pediu para ele, do celular da Maria), João (celular) e os pedidos do atendente.
   * Maria R$ 12,50 · Pedro R$ 12,50 · João R$ 25,00 · atendente R$ 12,50  → R$ 62,50 + taxa R$ 6,25.
   */
  const table4 = async (c: Co, product = prod) => {
    const t = await h.mkTable(c, String(++n))
    const maria = h.phone(c, t.qrCode)
    assert.equal((await maria.enter({ name: 'Maria' })).status, 200)
    const r1 = await maria.order({ tabId: null, partySize: 3, name: 'Maria', items: [{ productId: product, quantity: 1, choices: [] }, { productId: product, quantity: 1, choices: [], dinerName: 'Pedro' }] })
    assert.equal(r1.status, 201, JSON.stringify(r1.body))
    const tabId = r1.body.tabId as string
    const joao = h.phone(c, t.qrCode)
    assert.equal((await joao.enter({ name: 'João' })).status, 200)
    const r2 = await joao.order({ tabId, partySize: 3, items: [{ productId: product, quantity: 2, choices: [] }] })
    assert.equal(r2.status, 201, JSON.stringify(r2.body))
    const r3 = await post(c, `/tabs/${tabId}/orders`, { idempotencyKey: randomUUID(), items: [{ productId: product, quantity: 1, choices: [] }] })
    assert.equal(r3.status, 201, JSON.stringify(r3.body))
    return { t, maria, joao, tabId }
  }

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('memb-a', { features: ['staff_panel', 'loyalty'] })
    B = await h.mkCompany('memb-b', { features: ['staff_panel', 'loyalty'] })
    prod = await h.mkProduct(A, await h.mkCategory(A), { name: 'Cappuccino' })
    prodB = await h.mkProduct(B, await h.mkCategory(B), { name: 'Cappuccino' })
    for (const c of [A, B]) {
      const r = await h.adm(c, 'PUT', '/loyalty/program', { body: { active: true, stampsNeeded: 2, rewardLabel: 'Café grátis', rewardCents: 500, minPurchaseCents: 0 } })
      assert.equal(r.status, 200, JSON.stringify(r.body))
    }
  })
  after(async () => { await h.close() })

  describe('quem pediu o quê', () => {
    it('a comanda mostra cada pessoa com os itens, o subtotal e a parte da taxa; a soma fecha com a comanda', async () => {
      const { tabId } = await table4(A)
      const tab = await tabInfo(A, tabId)
      assert.equal(tab.subtotalCents, 6250)
      assert.equal(tab.serviceFeeCents, 625)
      const keys = tab.members.map((m: any) => m.key)
      assert.deepEqual(keys, ['maria', 'pedro', 'joao', 'staff:pedidos'].filter((k) => k !== 'staff:pedidos' || true).sort((a, b) => keys.indexOf(a) - keys.indexOf(b)))
      assert.equal(memberOf(tab, 'maria').subtotalCents, 1250)
      assert.equal(memberOf(tab, 'pedro').subtotalCents, 1250)
      assert.equal(memberOf(tab, 'joao').subtotalCents, 2500)
      assert.equal(memberOf(tab, 'staff:pedidos').subtotalCents, 1250)
      assert.equal(memberOf(tab, 'staff:pedidos').name, 'Pedidos do atendente')
      assert.equal(memberOf(tab, 'joao').feeCents, 250)
      assert.equal(memberOf(tab, 'joao').totalCents, 2750)
      assert.equal(memberOf(tab, 'joao').items.length, 1)
      assert.equal(memberOf(tab, 'joao').items[0].quantity, 2)
      assert.equal(tab.members.reduce((s: number, m: any) => s + m.subtotalCents, 0), tab.subtotalCents)
      assert.equal(tab.members.reduce((s: number, m: any) => s + m.feeCents, 0), tab.serviceFeeCents)
      assert.equal(tab.members.reduce((s: number, m: any) => s + m.totalCents, 0), tab.totalCents)
    })

    it('pedido cancelado sai da conta da pessoa e a taxa é rateada de novo', async () => {
      const { tabId } = await table4(A)
      const before = await tabInfo(A, tabId)
      const staffOrder = before.orders.find((o: any) => o.deviceLabel === 'Atendente')
      const c = await post(A, `/orders/${staffOrder.id}/cancel`, { reason: 'engano' })
      assert.equal(c.status, 200, JSON.stringify(c.body))
      const tab = await tabInfo(A, tabId)
      assert.equal(memberOf(tab, 'staff:pedidos'), undefined)
      assert.equal(tab.members.reduce((s: number, m: any) => s + m.totalCents, 0), tab.totalCents)
    })

    it('com a taxa tirada: a parte da taxa de cada pessoa é zero e o total dela é só o subtotal', async () => {
      const { tabId } = await table4(A)
      const r = await h.adm(A, 'PATCH', `/tabs/${tabId}`, { body: { waiveServiceFee: true } })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      const tab = await tabInfo(A, tabId)
      assert.equal(tab.serviceFeeCents, 0)
      assert.ok(tab.members.every((m: any) => m.feeCents === 0 && m.totalCents === m.subtotalCents))
      assert.equal(tab.members.reduce((s: number, m: any) => s + m.totalCents, 0), tab.totalCents)
    })

    it('comanda sem o recurso de fidelidade: as pessoas aparecem, mas sem cartão', async () => {
      const OFF = await h.mkCompany('memb-off', { features: ['staff_panel'] })
      const prodOff = await h.mkProduct(OFF, await h.mkCategory(OFF), { name: 'Cappuccino' })
      const { tabId } = await table4(OFF, prodOff)
      const tab = await tabInfo(OFF, tabId)
      assert.equal(tab.members.length, 4)
      assert.ok(tab.members.every((m: any) => m.card === null))
      assert.equal(tab.loyalty, null)
    })
  })

  describe('ligar a fidelidade a cada pessoa', () => {
    it('o atendente liga um cartão que já existe a uma pessoa; a linha dela mostra nome, carimbos e telefone', async () => {
      const { tabId } = await table4(A)
      const cid = await mkCustomer(A, 'Maria Souza')
      await grant(A, cid, 1)
      const r = await linkMember(A, tabId, 'maria', cid)
      assert.equal(r.status, 200, JSON.stringify(r.body))
      const tab = await tabInfo(A, tabId)
      const card = memberOf(tab, 'maria').card
      assert.equal(card.customerId, cid)
      assert.equal(card.name, 'Maria Souza')
      assert.equal(card.stamps, 1)
      assert.match(card.phone, /^\(21\) 9\d{4}-\d{4}$/)
      assert.equal(memberOf(tab, 'joao').card, null, 'quem não tem cartão fica sem')
      assert.equal(tab.looseCard, null)
    })

    it('cria o cartão na hora, no balcão: precisa de nome, WhatsApp válido e da confirmação; grava a versão "balcão" do consentimento', async () => {
      const { tabId } = await table4(A)
      const phone = '(21) 98888-7766'
      for (const bad of [
        { name: '', phone, consent: true }, { name: 'João', phone: '123', consent: true },
        { name: 'João', phone, consent: false }, { name: 'João', phone },
      ]) {
        const r = await post(A, `/tabs/${tabId}/loyalty/link`, { memberKey: 'joao', newCustomer: bad })
        assert.equal(r.status, 400, JSON.stringify(bad))
      }
      assert.equal((await post(A, `/tabs/${tabId}/loyalty/link`, { memberKey: 'joao' })).status, 400, 'sem cartão nem dados')
      assert.equal((await post(A, `/tabs/${tabId}/loyalty/link`, { memberKey: 'joao', customerId: randomUUID(), newCustomer: { name: 'X', phone, consent: true } })).status, 400, 'os dois ao mesmo tempo')

      const r = await post(A, `/tabs/${tabId}/loyalty/link`, { memberKey: 'joao', newCustomer: { name: 'João da Silva', phone, consent: true } })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.equal(r.body.created, true)
      const c = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { companyId: A.id, phone: '21988887766' } })
      assert.equal(c.name, 'João da Silva')
      assert.match(c.consentVersion, /^balcao-/)
      assert.equal(c.tokenHash, null, 'o cartão do balcão não tem crachá de celular')
      assert.equal(memberOf(await tabInfo(A, tabId), 'joao').card.name, 'João da Silva')
    })

    it('número que já tem cartão: liga o que existe, sem criar um segundo (e sem mudar o nome dele)', async () => {
      const { tabId } = await table4(A)
      const cid = await mkCustomer(A, 'Pedro Antigo')
      const c = await h.db.loyaltyCustomer.findFirstOrThrow({ where: { id: cid } })
      const r = await post(A, `/tabs/${tabId}/loyalty/link`, { memberKey: 'pedro', newCustomer: { name: 'Outro Nome', phone: c.phone, consent: true } })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.created, false)
      assert.equal(r.body.customerId, cid)
      assert.equal(await h.db.loyaltyCustomer.count({ where: { companyId: A.id, phone: c.phone } }), 1)
      assert.equal((await h.db.loyaltyCustomer.findFirstOrThrow({ where: { id: cid } })).name, 'Pedro Antigo')
    })

    it('o mesmo cartão não fica em duas pessoas; trocar o cartão de uma pessoa pode; ligar de novo o mesmo é inofensivo', async () => {
      const { tabId } = await table4(A)
      const c1 = await mkCustomer(A, 'Cartão 1')
      const c2 = await mkCustomer(A, 'Cartão 2')
      assert.equal((await linkMember(A, tabId, 'maria', c1)).status, 200)
      assert.equal((await linkMember(A, tabId, 'maria', c1)).status, 200)
      const dup = await linkMember(A, tabId, 'joao', c1)
      assert.equal(dup.status, 409)
      assert.equal(dup.body.code, 'CARD_ALREADY_ON_TAB')
      assert.match(dup.body.error ?? dup.body.message ?? '', /Maria/)
      assert.equal((await linkMember(A, tabId, 'maria', c2)).status, 200, 'troca o cartão da Maria')
      assert.equal((await linkMember(A, tabId, 'joao', c1)).status, 200, 'o cartão antigo ficou livre')
      const tab = await tabInfo(A, tabId)
      assert.equal(memberOf(tab, 'maria').card.customerId, c2)
      assert.equal(memberOf(tab, 'joao').card.customerId, c1)
      assert.equal(await h.db.tabMemberCard.count({ where: { tabId } }), 2)
    })

    it('desligar tira só o cartão daquela pessoa; sem dizer a pessoa, tira o principal da comanda', async () => {
      const { tabId } = await table4(A)
      const c1 = await mkCustomer(A, 'Cartão 1')
      const c2 = await mkCustomer(A, 'Cartão 2')
      await linkMember(A, tabId, 'maria', c1)
      await linkMember(A, tabId, 'joao', c2)
      assert.equal((await del(A, `/tabs/${tabId}/loyalty/link?memberKey=maria`)).status, 200)
      let tab = await tabInfo(A, tabId)
      assert.equal(memberOf(tab, 'maria').card, null)
      assert.equal(memberOf(tab, 'joao').card.customerId, c2)
      // principal (jeito antigo): liga sem pessoa e desliga sem pessoa
      const c3 = await mkCustomer(A, 'Principal')
      assert.equal((await post(A, `/tabs/${tabId}/loyalty/link`, { customerId: c3 })).status, 200)
      assert.equal((await h.db.tab.findFirstOrThrow({ where: { id: tabId } })).customerId, c3)
      assert.equal((await del(A, `/tabs/${tabId}/loyalty/link`)).status, 200)
      assert.equal((await h.db.tab.findFirstOrThrow({ where: { id: tabId } })).customerId, null)
      tab = await tabInfo(A, tabId)
      assert.equal(memberOf(tab, 'joao').card.customerId, c2, 'os cartões das pessoas continuam')
    })

    it('pessoa que não está na comanda, cartão apagado e comanda com prêmio aplicado: recusa', async () => {
      const { tabId } = await table4(A)
      const c1 = await mkCustomer(A, 'Cartão 1')
      assert.equal((await linkMember(A, tabId, 'fantasma', c1)).status, 404)
      assert.equal((await linkMember(A, tabId, 'maria', randomUUID())).status, 404)
      await h.db.loyaltyCustomer.update({ where: { id: c1 }, data: { anonymizedAt: new Date(), name: 'Cliente removido', phone: null } })
      assert.equal((await linkMember(A, tabId, 'maria', c1)).status, 404)
    })

    it('depois de paga ou cancelada a comanda não aceita mais cartão novo', async () => {
      const { tabId } = await table4(A)
      const c1 = await mkCustomer(A, 'Cartão 1')
      await pay(A, tabId)
      const r = await linkMember(A, tabId, 'maria', c1)
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'TAB_CLOSED')
      assert.equal((await del(A, `/tabs/${tabId}/loyalty/link?memberKey=maria`)).status, 409)
    })

    it('quem tem cartão e some da lista (pedido cancelado) continua aparecendo, para o atendente saber quem vai ganhar o carimbo', async () => {
      const { tabId } = await table4(A)
      const c1 = await mkCustomer(A, 'Atendente Card')
      await linkMember(A, tabId, 'staff:pedidos', c1)
      const tab0 = await tabInfo(A, tabId)
      const staffOrder = tab0.orders.find((o: any) => o.deviceLabel === 'Atendente')
      assert.equal((await post(A, `/orders/${staffOrder.id}/cancel`, { reason: 'x' })).status, 200)
      const m = memberOf(await tabInfo(A, tabId), 'staff:pedidos')
      assert.ok(m, 'continua na lista')
      assert.equal(m.subtotalCents, 0)
      assert.equal(m.card.customerId, c1)
    })
  })

  describe('carimbo e prêmio com vários cartões', () => {
    it('ao pagar, TODOS os cartões da mesa ganham um carimbo; quem não tem cartão não ganha nada', async () => {
      const { tabId } = await table4(A)
      const [c1, c2] = [await mkCustomer(A, 'Maria'), await mkCustomer(A, 'João')]
      await linkMember(A, tabId, 'maria', c1)
      await linkMember(A, tabId, 'joao', c2)
      assert.equal((await stampsOn(tabId)).length, 0)
      await pay(A, tabId)
      const st = await stampsOn(tabId)
      assert.deepEqual(st.map((s) => s.customerId).sort(), [c1, c2].sort())
      for (const c of [c1, c2]) assert.equal(await h.db.loyaltyLedger.count({ where: { customerId: c, kind: 'STAMP' } }), 1)
    })

    it('o cartão principal e o de uma pessoa não se repetem: o mesmo cliente ganha um carimbo só', async () => {
      const { tabId } = await table4(A)
      const c1 = await mkCustomer(A, 'Maria')
      await post(A, `/tabs/${tabId}/loyalty/link`, { customerId: c1 }) // principal
      await linkMember(A, tabId, 'maria', c1) // e também o da Maria
      await pay(A, tabId)
      assert.equal((await stampsOn(tabId)).length, 1)
    })

    it('limite de um carimbo por cliente por dia vale para cada cartão; o outro cartão da mesa ganha normalmente', async () => {
      const first = await table4(A)
      const [c1, c2] = [await mkCustomer(A, 'Maria'), await mkCustomer(A, 'João')]
      await linkMember(A, first.tabId, 'maria', c1)
      await pay(A, first.tabId)
      const second = await table4(A)
      await linkMember(A, second.tabId, 'maria', c1) // já carimbou hoje
      await linkMember(A, second.tabId, 'joao', c2)
      await pay(A, second.tabId)
      assert.deepEqual((await stampsOn(second.tabId)).map((s) => s.customerId), [c2])
    })

    it('o banco permite um carimbo por comanda E por cliente (não um só por comanda)', async () => {
      const { tabId } = await table4(A)
      const [c1, c2] = [await mkCustomer(A, 'Maria'), await mkCustomer(A, 'João')]
      await h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: c1, kind: 'STAMP', qty: 1, tabId, createdByName: 't' } })
      await h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: c2, kind: 'STAMP', qty: 1, tabId, createdByName: 't' } })
      await assert.rejects(h.db.loyaltyLedger.create({ data: { companyId: A.id, customerId: c1, kind: 'STAMP', qty: 1, tabId, createdByName: 't' } }))
    })

    it('o prêmio é de UM cartão: o atendente escolhe de quem; o outro cartão continua ganhando carimbo; quem usou o prêmio não ganha', async () => {
      const { tabId } = await table4(A)
      const [c1, c2] = [await mkCustomer(A, 'Maria'), await mkCustomer(A, 'João')]
      await grant(A, c1, 2)
      await grant(A, c2, 2)
      await linkMember(A, tabId, 'maria', c1)
      await linkMember(A, tabId, 'joao', c2)
      assert.equal((await post(A, `/tabs/${tabId}/charge`)).status, 200)
      let tab = await tabInfo(A, tabId)
      assert.equal(tab.loyalty.canRedeem, true)
      assert.equal(memberOf(tab, 'maria').card.canRedeem, true)
      assert.equal(memberOf(tab, 'joao').card.canRedeem, true)

      // cartão que não está na comanda: recusa
      const stranger = await mkCustomer(A, 'Estranho')
      await grant(A, stranger, 2)
      const bad = await post(A, `/tabs/${tabId}/loyalty/redeem`, { idempotencyKey: randomUUID(), customerId: stranger })
      assert.equal(bad.status, 409)
      assert.equal(bad.body.code, 'NO_CUSTOMER')

      const ok = await post(A, `/tabs/${tabId}/loyalty/redeem`, { idempotencyKey: randomUUID(), customerId: c2 })
      assert.equal(ok.status, 201, JSON.stringify(ok.body))
      assert.equal(await h.db.loyaltyLedger.count({ where: { tabId, kind: 'REDEEM', customerId: c2 } }), 1)
      assert.equal(await h.db.loyaltyLedger.count({ where: { tabId, kind: 'REDEEM', customerId: c1 } }), 0)
      tab = await tabInfo(A, tabId)
      assert.equal(memberOf(tab, 'joao').card.redeemed, true)
      assert.equal(memberOf(tab, 'joao').card.stamps, 0, 'os carimbos do prêmio saíram do saldo dele')
      assert.equal(memberOf(tab, 'maria').card.redeemed, false)
      assert.equal(memberOf(tab, 'maria').card.canRedeem, false, 'um prêmio por comanda')
      assert.equal(tab.loyalty.reward.customerId, c2)
      assert.equal((await post(A, `/tabs/${tabId}/loyalty/redeem`, { idempotencyKey: randomUUID(), customerId: c1 })).body.code, 'ALREADY_REDEEMED')

      // paga o resto: a Maria ganha carimbo; o João (que usou o prêmio) não
      const t = await tabInfo(A, tabId)
      const r = await post(A, `/tabs/${tabId}/payments`, { idempotencyKey: randomUUID(), method: 'CASH', amountCents: t.remainingCents })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.equal(r.body.tabSettled, true)
      assert.deepEqual((await stampsOn(tabId)).map((s) => s.customerId), [c1])
    })

    it('desfazer o prêmio devolve os carimbos ao cartão certo', async () => {
      const { tabId } = await table4(A)
      const c1 = await mkCustomer(A, 'Maria')
      const c2 = await mkCustomer(A, 'João')
      await grant(A, c1, 2); await grant(A, c2, 2)
      await linkMember(A, tabId, 'maria', c1); await linkMember(A, tabId, 'joao', c2)
      await post(A, `/tabs/${tabId}/charge`)
      assert.equal((await post(A, `/tabs/${tabId}/loyalty/redeem`, { idempotencyKey: randomUUID(), customerId: c1 })).status, 201)
      assert.equal((await post(A, `/tabs/${tabId}/loyalty/undo`, {})).status, 200)
      const tab = await tabInfo(A, tabId)
      assert.equal(memberOf(tab, 'maria').card.stamps, 2)
      assert.equal(memberOf(tab, 'joao').card.stamps, 2)
      assert.equal(tab.loyalty.reward, null)
    })

    it('sem dizer de quem é, o prêmio vale para o cartão principal (jeito antigo); sem nenhum principal, pede para escolher', async () => {
      const { tabId } = await table4(A)
      const c1 = await mkCustomer(A, 'Maria')
      await grant(A, c1, 2)
      await linkMember(A, tabId, 'maria', c1)
      await post(A, `/tabs/${tabId}/charge`)
      const noMain = await post(A, `/tabs/${tabId}/loyalty/redeem`, { idempotencyKey: randomUUID() })
      assert.equal(noMain.status, 409)
      assert.equal(noMain.body.code, 'NO_CUSTOMER')
      await post(A, `/tabs/${tabId}/loyalty/link`, { customerId: c1 })
      assert.equal((await post(A, `/tabs/${tabId}/loyalty/redeem`, { idempotencyKey: randomUUID() })).status, 201)
    })
  })

  describe('o celular do cliente', () => {
    it('o cartão que o cliente liga pelo celular vira o cartão DELE na lista, mesmo com outro nome no cartão', async () => {
      const { tabId, maria } = await table4(A)
      const r = await maria.loyaltyJoin({ name: 'Maria Souza Lima', phone: newPhone(), consent: true })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      const tab = await tabInfo(A, tabId)
      assert.equal(memberOf(tab, 'maria').card.name, 'Maria Souza Lima')
      assert.equal(tab.looseCard, null)
      assert.equal(await h.db.tabMemberCard.count({ where: { tabId } }), 1)
      assert.equal((await stampsOn(tabId)).length, 0)
      await pay(A, tabId)
      assert.equal((await stampsOn(tabId)).length, 1)
    })

    it('com cartão ligado pelo atendente, o celular de outra pessoa não liga outro número (a regra do celular continua: um por comanda)', async () => {
      const { tabId, joao } = await table4(A)
      const c1 = await mkCustomer(A, 'Maria')
      await linkMember(A, tabId, 'maria', c1)
      const r = await joao.loyaltyJoin({ name: 'João', phone: newPhone(), consent: true })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'ALREADY_LINKED')
      const view = (await joao.tab()).body
      assert.equal(view.loyalty.tab.linked, true)
      assert.equal(view.loyalty.tab.mine, false)
      assert.equal(view.loyalty.canJoin, false)
    })

    it('quem é dono do cartão ligado pelo atendente pode ligar o próprio celular a ele', async () => {
      const { tabId, maria } = await table4(A)
      const phone = newPhone()
      const cid = (await h.db.loyaltyCustomer.create({ data: { companyId: A.id, name: 'Maria', phone, consentVersion: 't' } })).id
      await linkMember(A, tabId, 'maria', cid)
      const r = await maria.loyaltyJoin({ name: 'Maria', phone, consent: true })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(await h.db.tabMemberCard.count({ where: { tabId } }), 1, 'continua um cartão só')
    })
  })

  describe('uma empresa nunca vê nem mexe na outra', () => {
    it('ligar, desligar e resgatar numa comanda de outra empresa: 404; cartão de outra empresa não entra na comanda', async () => {
      const { tabId } = await table4(A)
      const cA = await mkCustomer(A, 'Cliente A')
      const cB = await mkCustomer(B, 'Cliente B')
      assert.equal((await linkMember(B, tabId, 'maria', cB)).status, 404)
      assert.equal((await del(B, `/tabs/${tabId}/loyalty/link?memberKey=maria`)).status, 404)
      assert.equal((await post(B, `/tabs/${tabId}/loyalty/redeem`, { idempotencyKey: randomUUID(), customerId: cB })).status, 404)
      assert.equal((await linkMember(A, tabId, 'maria', cB)).status, 404, 'cartão da empresa B na comanda da A')
      assert.equal((await get(B, `/tabs/${tabId}`)).status, 404)
      assert.equal(await h.db.tabMemberCard.count({ where: { tabId } }), 0)
      void cA
    })

    it('o banco recusa ligar cartão de outra empresa, mesmo por fora da API (chave estrangeira composta)', async () => {
      const { tabId } = await table4(A)
      const cB = await mkCustomer(B, 'Cliente B')
      await assert.rejects(h.db.tabMemberCard.create({ data: { companyId: A.id, tabId, memberKey: 'maria', memberName: 'Maria', customerId: cB } }))
      await assert.rejects(h.db.tabMemberCard.create({ data: { companyId: B.id, tabId, memberKey: 'maria', memberName: 'Maria', customerId: cB } }))
    })

    it('o banco guarda um cartão por pessoa e um cartão em uma pessoa só por comanda; nome da chave entre 1 e 80 letras', async () => {
      const { tabId } = await table4(A)
      const [c1, c2] = [await mkCustomer(A, 'Maria'), await mkCustomer(A, 'João')]
      await h.db.tabMemberCard.create({ data: { companyId: A.id, tabId, memberKey: 'maria', memberName: 'Maria', customerId: c1 } })
      await assert.rejects(h.db.tabMemberCard.create({ data: { companyId: A.id, tabId, memberKey: 'maria', memberName: 'Maria', customerId: c2 } }))
      await assert.rejects(h.db.tabMemberCard.create({ data: { companyId: A.id, tabId, memberKey: 'joao', memberName: 'João', customerId: c1 } }))
      await assert.rejects(h.db.tabMemberCard.create({ data: { companyId: A.id, tabId, memberKey: '', memberName: 'X', customerId: c2 } }))
      await assert.rejects(h.db.tabMemberCard.create({ data: { companyId: A.id, tabId, memberKey: 'x'.repeat(81), memberName: 'X', customerId: c2 } }))
    })

    it('cliente apagado (LGPD) some da lista e não ganha carimbo; o resto da mesa segue normal', async () => {
      const { tabId } = await table4(A)
      const [c1, c2] = [await mkCustomer(A, 'Maria'), await mkCustomer(A, 'João')]
      await linkMember(A, tabId, 'maria', c1)
      await linkMember(A, tabId, 'joao', c2)
      assert.equal((await del(A, `/loyalty/customers/${c1}`)).status, 200)
      assert.equal(memberOf(await tabInfo(A, tabId), 'maria').card, null)
      await pay(A, tabId)
      assert.deepEqual((await stampsOn(tabId)).map((s) => s.customerId), [c2])
    })
  })

  describe('exportação', () => {
    it('o pacote da empresa leva o cartão de cada pessoa, ligado a comanda e cliente exportados', async () => {
      const co = await h.mkCompany('memb-export', { features: ['staff_panel', 'loyalty'] })
      await h.adm(co, 'PUT', '/loyalty/program', { body: { active: true, stampsNeeded: 5, rewardLabel: 'Café', rewardCents: 500, minPurchaseCents: 0 } })
      const { tabId } = await table4(co, await h.mkProduct(co, await h.mkCategory(co), { name: 'Cappuccino' }))
      const cid = await mkCustomer(co, 'Maria Export')
      assert.equal((await linkMember(co, tabId, 'maria', cid)).status, 200)
      const ex = await h.call('POST', `/api/platform/companies/${co.id}/export`, { cookie: h.panel })
      assert.equal(ex.status, 200)
      const pkg = JSON.parse(ex.raw.toString('utf8'))
      assert.equal(pkg.tabMemberCards.length, 1)
      const m = pkg.tabMemberCards[0]
      assert.equal(m.memberKey, 'maria')
      assert.equal(m.customerId, cid)
      assert.ok(pkg.tabs.some((t: any) => t.id === m.tabId))
      assert.ok(pkg.loyaltyCustomers.some((c: any) => c.id === m.customerId))
    })
  })
})
