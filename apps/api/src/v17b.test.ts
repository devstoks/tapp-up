/**
 * Testes da leva 2 da v17 (app do cliente): sair da mesa (a comanda paga não volta), ler o QR de novo recomeça, conta individual sem travar
 * a mesa e o aviso ao vivo entre os celulares da mesma mesa.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { eventVisibleTo } from './routes/tenantStaff.js'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('leva 2 da v17: app do cliente (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let cappuccino: string
  let n = 0

  const items = (...l: Array<[string, number]>) => l.map(([productId, quantity]) => ({ productId, quantity, choices: [] as string[] }))
  /** Um celular numa mesa nova; `name` já abre a comanda ao entrar (nome + nº de pessoas), como o app faz. */
  const seat = async (name = 'Ana', party = 2) => {
    const t = await h.mkTable(A, `l2-${++n}`)
    const p = h.phone(A, t.qrCode)
    const r = await p.enter({ name, diners: [name], partySize: party })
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
  const pay = async (tabId: string) => {
    assert.equal((await h.adm(A, 'POST', `/tabs/${tabId}/charge`)).status, 200)
    const tab = await h.adm(A, 'GET', `/tabs/${tabId}`)
    const r = await h.adm(A, 'POST', `/tabs/${tabId}/payments`, { body: { idempotencyKey: crypto.randomUUID(), method: 'CASH', amountCents: tab.body.tab.remainingCents } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
  }
  const collect = () => {
    const seen: any[] = []
    const off = h.ctx.events.subscribe(A.id, (e) => seen.push(e))
    return { seen, off }
  }

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('leva2-a', { features: ['staff_panel', 'waiter_bell', 'reviews'] })
    cappuccino = await h.mkProduct(A, await h.mkCategory(A))
  })
  after(async () => { await h?.close() })

  describe('sair da mesa e recomeçar', () => {
    it('depois de paga a comanda aparece como "obrigado"; ao sair (leave) ela não volta e a mesa fica livre para o celular', async () => {
      const { p, tabId } = await seat()
      await pay(tabId)
      assert.equal((await p.tab()).body.phase, 'PAID')
      const out = await p.leave()
      assert.equal(out.status, 200, JSON.stringify(out.body))
      assert.equal(out.body.phase, 'FREE')
      assert.equal(out.body.tab, null)
      assert.equal((await p.tab()).body.phase, 'FREE', 'a consulta periódica não traz o "obrigado" de volta')
      const dev = await h.db.tabDevice.findFirstOrThrow({ where: { tabId } })
      assert.ok(dev.leftAt)
    })

    it('depois de sair não dá mais para avaliar a comanda antiga (a avaliação é feita antes de concluir)', async () => {
      const { p, tabId } = await seat()
      await pay(tabId)
      assert.equal((await p.leave()).status, 200)
      const r = await h.t(A.slug, 'POST', `/api/tenant/table/${(await h.db.cafeTable.findFirstOrThrow({ where: { tabs: { some: { id: tabId } } } })).qrCode}/review`, { cookie: p.cookie, body: { rating: 5 } })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'NOT_PAID')
    })

    it('ler o QR de novo (enter com fresh) depois de pagar recomeça a mesa; a comanda paga continua no histórico', async () => {
      const { p, t, tabId } = await seat()
      await pay(tabId)
      assert.equal((await p.tab()).body.phase, 'PAID')
      const r = await p.enter({ fresh: true })
      assert.equal(r.body.phase, 'FREE')
      assert.equal(r.body.askPartySize, true)
      assert.equal((await p.tab()).body.phase, 'FREE')
      // e dá para abrir uma comanda nova na mesma mesa, com o mesmo celular
      const again = await p.enter({ name: 'Ana', diners: ['Ana'], partySize: 1, fresh: true })
      assert.equal(again.body.phase, 'OPEN')
      assert.notEqual(again.body.tab.id, tabId)
      assert.equal(await h.db.tab.count({ where: { tableId: t.id, status: 'PAID' } }), 1)
    })

    it('recarregar a página (enter sem fresh) no "obrigado" NÃO joga a pessoa fora: ela ainda vê a comanda paga', async () => {
      const { p, tabId } = await seat()
      await pay(tabId)
      assert.equal((await p.enter()).body.phase, 'FREE', 'entrar não reabre nada')
      assert.equal((await p.tab()).body.phase, 'PAID', 'e o "obrigado" segue valendo até concluir ou ler o QR de novo')
    })

    it('comanda cancelada segue a mesma regra', async () => {
      const { p, tabId } = await seat()
      const c = await h.adm(A, 'POST', `/tabs/${tabId}/cancel`, { body: { reason: 'teste' } })
      assert.equal(c.status, 200, JSON.stringify(c.body))
      assert.equal((await p.tab()).body.phase, 'CANCELED')
      assert.equal((await p.leave()).body.phase, 'FREE')
      assert.equal((await p.tab()).body.phase, 'FREE')
    })

    it('quem ainda está numa comanda aberta não sai por aqui, nem lendo o QR de novo (nada se perde)', async () => {
      const { p, tabId } = await seat()
      const out = await p.leave()
      assert.equal(out.body.phase, 'OPEN')
      assert.equal(out.body.tab.id, tabId)
      const again = await p.enter({ fresh: true })
      assert.equal(again.body.phase, 'OPEN')
      assert.equal(again.body.tab.id, tabId)
      assert.equal(again.body.tab.orders.length, 1)
    })

    it('sair só afeta o celular que saiu: o outro da mesma mesa continua vendo o "obrigado"', async () => {
      const { p, t, tabId } = await seat()
      const q = await second(t, 'Bruno')
      await pay(tabId)
      await p.leave()
      assert.equal((await p.tab()).body.phase, 'FREE')
      assert.equal((await q.tab()).body.phase, 'PAID')
    })

    it('sair sem ter entrado é inofensivo; código errado é 404', async () => {
      const t = await h.mkTable(A, `l2-${++n}`)
      const p = h.phone(A, t.qrCode)
      const r = await p.leave()
      assert.equal(r.status, 200)
      assert.equal(r.body.phase, 'FREE')
      assert.equal((await h.t(A.slug, 'POST', '/api/tenant/table/codigoerrado1/leave')).status, 404)
    })
  })

  describe('conta individual (só a minha parte) sem travar a mesa', () => {
    it('o celular pede a parte dele: a comanda continua ABERTA, o outro celular segue pedindo e o atendente é avisado', async () => {
      const { p, t, tabId } = await seat('Ana')
      const q = await second(t, 'Bruno')
      const { seen, off } = collect()
      const r = await p.bill({ method: 'PIX', scope: 'INDIVIDUAL' })
      off()
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.phase, 'OPEN')
      assert.equal(r.body.canOrder, true)
      assert.equal(r.body.me.bill.method, 'PIX')
      assert.deepEqual(seen.map((e) => [e.type, e.scope, e.person]), [['tab.bill_requested', 'INDIVIDUAL', 'Ana']])
      const tab = await h.db.tab.findUniqueOrThrow({ where: { id: tabId } })
      assert.equal(tab.status, 'OPEN')
      assert.equal(tab.billRequestedAt, null)
      // o outro celular não vê nada de conta pedida e continua pedindo
      const view = await q.tab()
      assert.equal(view.body.phase, 'OPEN')
      assert.equal(view.body.me.bill, undefined)
      const more = await q.order({ tabId, items: items([cappuccino, 1]) })
      assert.equal(more.status, 201, JSON.stringify(more.body))
    })

    it('o atendente enxerga quem pediu (lista e detalhe) e o aviso some quando o cliente volta a pedir', async () => {
      const { p, tabId } = await seat('Ana')
      await p.bill({ method: 'CASH', scope: 'INDIVIDUAL' })
      const row = (await h.adm(A, 'GET', '/tabs')).body.tabs.find((x: any) => x.id === tabId)
      assert.equal(row.status, 'OPEN')
      assert.deepEqual(row.individualBills.map((b: any) => [b.name, b.method]), [['Ana', 'CASH']])
      const det = (await h.adm(A, 'GET', `/tabs/${tabId}`)).body.tab
      assert.deepEqual(det.individualBills.map((b: any) => [b.name, b.method]), [['Ana', 'CASH']])

      const { seen, off } = collect()
      const back = await p.reopen()
      off()
      assert.equal(back.body.phase, 'OPEN')
      assert.equal(back.body.me.bill, undefined)
      assert.deepEqual(seen.map((e) => e.type), ['tab.reopened'])
      const row2 = (await h.adm(A, 'GET', '/tabs')).body.tabs.find((x: any) => x.id === tabId)
      assert.deepEqual(row2.individualBills, [])
    })

    it('repetir o toque não avisa de novo; mudar a forma de pagamento avisa uma vez', async () => {
      const { p } = await seat('Ana')
      await p.bill({ method: 'PIX', scope: 'INDIVIDUAL' })
      const { seen, off } = collect()
      await p.bill({ method: 'PIX', scope: 'INDIVIDUAL' })
      await p.bill({ method: 'DEBIT', scope: 'INDIVIDUAL' })
      off()
      assert.equal(seen.length, 1)
      assert.equal((await p.tab()).body.me.bill.method, 'DEBIT')
    })

    it('a conta da mesa toda continua como antes (trava os pedidos) e limpa os avisos individuais ao reabrir', async () => {
      const { p, t, tabId } = await seat('Ana')
      const q = await second(t, 'Bruno')
      await p.bill({ method: 'PIX', scope: 'INDIVIDUAL' })
      const all = await q.bill({ method: 'CASH', scope: 'TABLE' })
      assert.equal(all.body.phase, 'BILL_REQUESTED')
      assert.equal((await p.tab()).body.phase, 'BILL_REQUESTED')
      assert.equal((await q.reopen()).body.phase, 'OPEN')
      assert.equal((await p.tab()).body.me.bill, undefined, 'reabrir a mesa tira o aviso individual')
      const row = (await h.adm(A, 'GET', '/tabs')).body.tabs.find((x: any) => x.id === tabId)
      assert.deepEqual(row.individualBills, [])
    })

    it('sem nada para pagar é 409; em pagamento é 409', async () => {
      const t = await h.mkTable(A, `l2-${++n}`)
      const p = h.phone(A, t.qrCode)
      await p.enter({ name: 'Zeca', diners: ['Zeca'], partySize: 1 })
      const none = await p.bill({ scope: 'INDIVIDUAL' })
      assert.equal(none.status, 409)
      assert.equal(none.body.code, 'NOTHING_TO_PAY')
      const { p: p2, tabId } = await seat('Léo')
      await h.db.tab.update({ where: { id: tabId }, data: { status: 'PAYING' } })
      assert.equal((await p2.bill({ scope: 'INDIVIDUAL' })).body.code, 'PAYING')
    })

    it('depois de paga a comanda não lista mais pedidos individuais', async () => {
      const { p, tabId } = await seat('Ana')
      await p.bill({ method: 'PIX', scope: 'INDIVIDUAL' })
      await pay(tabId)
      const closed = (await h.adm(A, 'GET', '/tabs?scope=closed')).body.tabs.find((x: any) => x.id === tabId)
      assert.deepEqual(closed.individualBills, [])
    })
  })

  describe('aviso ao vivo entre os celulares da mesa', () => {
    const open = (t: { qrCode: string }, p: { cookie?: string }, path = 'stream') =>
      h.openStream(A, { path: `/api/tenant/table/${t.qrCode}/${path}`, cookie: p.cookie })
    // v28: o aviso já leva o estado da mesa DESTE celular ("state"); "sync" (vazio) fica para quem ainda não entrou na comanda.
    const isSync = (e: { event: string }) => e.event === 'sync' || e.event === 'state'

    it('chega o aviso (com o estado DESTE celular) quando outro celular entra, pede, pede a conta ou a mesa é paga', async () => {
      const { p, t, tabId } = await seat('Ana')
      const s = await open(t, p)
      try {
        assert.equal(s.status, 200)
        assert.match(String(s.headers['content-type']), /text\/event-stream/)
        assert.equal(s.headers['x-accel-buffering'], 'no')
        await s.waitFor((e) => e.event === 'hello')

        await second(t, 'Bruno') // entrou outra pessoa
        const ev = await s.waitFor(isSync)
        assert.equal(ev.event, 'state', 'o aviso já leva o estado: o celular não precisa perguntar')
        assert.ok(!JSON.stringify(ev.data).includes('tokenHash'), 'só o que este celular pode ver')

        const before = s.events().filter(isSync).length
        await new Promise((r) => setTimeout(r, 200))
        const q = h.phone(A, t.qrCode)
        await q.enter({ name: 'Carla', diners: ['Carla'] })
        await q.order({ tabId, items: items([cappuccino, 1]) })
        await new Promise((r) => setTimeout(r, 200))
        assert.ok(s.events().filter(isSync).length > before, 'pedido de outro celular também avisa')

        const before2 = s.events().filter(isSync).length
        await new Promise((r) => setTimeout(r, 200))
        await pay(tabId) // tab.paying / payment.* / tab.paid só trazem o id da comanda
        await new Promise((r) => setTimeout(r, 300))
        assert.ok(s.events().filter(isSync).length > before2, 'pagamento avisa mesmo sem número da mesa no evento')
      } finally { s.close() }
    })

    it('eventos de OUTRA mesa não acordam esta tela', async () => {
      const a = await seat('Ana')
      const b = await seat('Bia')
      const s = await open(a.t, a.p)
      try {
        await s.waitFor((e) => e.event === 'hello')
        await new Promise((r) => setTimeout(r, 200))
        await b.p.order({ tabId: b.tabId, items: items([cappuccino, 1]) })
        await new Promise((r) => setTimeout(r, 300))
        assert.equal(s.events().filter(isSync).length, 0)
      } finally { s.close() }
    })

    it('entrar de novo com os mesmos nomes não faz barulho (só muda quando há mudança de verdade)', async () => {
      const { p, t } = await seat('Ana')
      const q = await second(t, 'Bruno')
      const { seen, off } = collect()
      await q.enter({ name: 'Bruno', diners: ['Bruno'] })
      await q.profile('Bruno', ['Bruno'])
      off()
      assert.deepEqual(seen.filter((e) => e.type === 'table.sync'), [])
      const { seen: seen2, off: off2 } = collect()
      await q.profile('Bruno S.', ['Bruno S.'])
      off2()
      assert.equal(seen2.filter((e) => e.type === 'table.sync').length, 1)
      assert.ok(p)
    })

    it('mesa desativada e código errado não abrem a tela ao vivo', async () => {
      const t = await h.mkTable(A, `l2-${++n}`)
      await h.adm(A, 'PATCH', `/tables/${t.id}`, { body: { active: false } })
      const gone = await h.openStream(A, { path: `/api/tenant/table/${t.qrCode}/stream` })
      assert.equal(gone.status, 410)
      gone.close()
      const bad = await h.openStream(A, { path: '/api/tenant/table/codigoerrado1/stream' })
      assert.equal(bad.status, 404)
      bad.close()
    })

    it('a equipe NUNCA recebe o aviso interno dos celulares (table.sync)', () => {
      for (const pos of [null, 'COUNTER', 'KITCHEN', 'WAITER'] as const) assert.equal(eventVisibleTo(pos as any, { type: 'table.sync', tableNumber: '1' }), false)
      assert.equal(eventVisibleTo(null, { type: 'tab.opened' }), true)
    })
  })
})
