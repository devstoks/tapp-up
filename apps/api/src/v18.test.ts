/**
 * Testes da v18: ajuste "Cliente pode pagar a mesa toda" (desligado por padrão) e "só a minha parte" tirando o nome da mesa,
 * sem fechar a comanda para os outros.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('v18: pagar a mesa toda (ajuste) e só a minha parte (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let cappuccino: string
  let n = 0

  const items = (...l: Array<[string, number]>) => l.map(([productId, quantity]) => ({ productId, quantity, choices: [] as string[] }))
  const seat = async (name = 'Ana') => {
    const t = await h.mkTable(A, `v18-${++n}`)
    const p = h.phone(A, t.qrCode)
    const r = await p.enter({ name, diners: [name], partySize: 2 })
    assert.equal(r.body.phase, 'OPEN', JSON.stringify(r.body))
    const o = await p.order({ tabId: r.body.tab.id, items: items([cappuccino, 1]) })
    assert.equal(o.status, 201, JSON.stringify(o.body))
    return { t, p, tabId: r.body.tab.id as string }
  }
  const second = async (t: { qrCode: string }, name: string) => {
    const p = h.phone(A, t.qrCode)
    const r = await p.enter({ name, diners: [name] })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return p
  }

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('v18-a', { features: ['staff_panel'] })
    cappuccino = await h.mkProduct(A, await h.mkCategory(A))
  })
  after(async () => { await h?.close() })

  describe('ajuste "Cliente pode pagar a mesa toda"', () => {
    it('vem desligado por padrão e o celular da mesa recebe o valor', async () => {
      const s = await h.adm(A, 'GET', '/settings')
      assert.equal(s.body.settings.payWholeTable, false)
      const { p } = await seat()
      assert.equal((await p.tab()).body.payWholeTable, false)
    })

    it('o dono liga e desliga; o celular passa a ver o valor novo; funcionário não mexe', async () => {
      const on = await h.adm(A, 'PUT', '/settings', { body: { payWholeTable: true } })
      assert.equal(on.status, 200, JSON.stringify(on.body))
      assert.equal(on.body.settings.payWholeTable, true)
      const { p } = await seat()
      assert.equal((await p.tab()).body.payWholeTable, true)

      const staff = await h.mkStaff(A, 'Bia Balcão', 'COUNTER')
      const denied = await h.adm(staff, 'PUT', '/settings', { body: { payWholeTable: false } })
      assert.equal(denied.status, 403)
      assert.equal((await h.adm(A, 'GET', '/settings')).body.settings.payWholeTable, true, 'continua ligado')

      const off = await h.adm(A, 'PUT', '/settings', { body: { payWholeTable: false } })
      assert.equal(off.body.settings.payWholeTable, false)
    })

    it('mudar este ajuste não mexe nos outros', async () => {
      await h.adm(A, 'PUT', '/settings', { body: { printTickets: true, ordersViaCounter: true } })
      await h.adm(A, 'PUT', '/settings', { body: { payWholeTable: true } })
      const s = (await h.adm(A, 'GET', '/settings')).body.settings
      assert.equal(s.printTickets, true)
      assert.equal(s.ordersViaCounter, true)
      assert.equal(s.payWholeTable, true)
      await h.adm(A, 'PUT', '/settings', { body: { payWholeTable: false, printTickets: false, ordersViaCounter: false } })
    })
  })

  describe('só a minha parte: o nome sai da mesa e a comanda segue aberta', () => {
    it('quem pediu para pagar só a parte some da lista de pessoas da mesa (para os outros e para quem chega depois)', async () => {
      const { p, t, tabId } = await seat('Ana')
      const q = await second(t, 'Bruno')
      assert.deepEqual((await q.tab()).body.people, ['Ana', 'Bruno'])

      const r = await p.bill({ method: 'PIX', scope: 'INDIVIDUAL' })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.phase, 'OPEN')

      assert.deepEqual((await q.tab()).body.people, ['Bruno'], 'Ana saiu da lista')
      const newcomer = h.phone(A, t.qrCode)
      const entered = await newcomer.enter({})
      assert.ok(!(entered.body.people ?? []).includes('Ana'), 'quem chega depois não é perguntado se é a Ana')
      assert.equal((await h.db.tab.findUniqueOrThrow({ where: { id: tabId } })).status, 'OPEN', 'a comanda segue aberta para todos')
      const more = await q.order({ tabId, items: items([cappuccino, 1]) })
      assert.equal(more.status, 201, 'quem ficou continua pedindo')
    })

    it('os itens "para a Ana" também deixam de listar a Ana, e ela volta se pedir mais', async () => {
      const { p, t, tabId } = await seat('Ana')
      const q = await second(t, 'Bruno')
      const forAna = await q.order({ tabId, items: [{ productId: cappuccino, quantity: 1, choices: [], dinerName: 'Ana' }] })
      assert.equal(forAna.status, 201, JSON.stringify(forAna.body))
      await p.bill({ method: 'CASH', scope: 'INDIVIDUAL' })
      assert.deepEqual((await q.tab()).body.people, ['Bruno'])

      const back = await p.reopen()
      assert.equal(back.body.phase, 'OPEN')
      assert.deepEqual((await q.tab()).body.people, ['Ana', 'Bruno'], 'Ana volta para a mesa')
    })

    it('a conta da mesa toda não tira ninguém da lista (só trava os pedidos, como antes)', async () => {
      const { p, t } = await seat('Ana')
      const q = await second(t, 'Bruno')
      const r = await p.bill({ method: 'PIX', scope: 'TABLE' })
      assert.equal(r.body.phase, 'BILL_REQUESTED')
      assert.deepEqual((await q.tab()).body.people, ['Ana', 'Bruno'])
    })
  })
})
