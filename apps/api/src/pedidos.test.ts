/**
 * Testes do PEDIDO DO CLIENTE (Dia 3, passo 3.3), de ponta a ponta: HTTP de verdade + Postgres de verdade.
 * Cobrem o que dá prejuízo ou confusão no restaurante: preço manipulado, pedido em dobro, dois celulares abrindo a mesma mesa
 * ao mesmo tempo, pedido caindo na comanda errada, pedido depois de pedir a conta (D2) ou em pagamento (D5), vazamento entre empresas.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co, type Res } from './testing/harness.js'
import { DEVICE_COOKIE, MAX_DEVICES_PER_TAB } from './lib/tabs.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('pedidos do cliente (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let cat: string
  let cappuccino: string // R$ 12,50 com Tamanho (obrigatório) e Adicionais
  let pao: string // R$ 8,00, sem opções
  let tamP: string, tamG: string, addCh: string, addCa: string
  let n = 0
  const nextTable = async (c: Co = A) => h.mkTable(c, String(++n))

  const phone = (co: Co, code: string) => h.phone(co, code)
  const items = (...l: Array<[string, number, string[]?]>) => l.map(([productId, quantity, choices]) => ({ productId, quantity, choices: choices ?? [] }))
  const cafeG = (qty = 1) => items([cappuccino, qty, [tamG]]) // 12,50 + 3,00 = 15,50 cada

  /** Abre a mesa como o cliente real: entra, e o 1º pedido (com nº de pessoas) cria a comanda. */
  const openTab = async (code: string, co: Co = A) => {
    const p = phone(co, code)
    assert.equal((await p.enter()).body.phase, 'FREE')
    const r = await p.order({ tabId: null, partySize: 2, items: cafeG() })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { p, tabId: r.body.tabId as string, order: r.body.order }
  }
  const dbTab = (tabId: string) => h.db.tab.findUniqueOrThrow({ where: { id: tabId } })
  const closeTab = (tabId: string) => h.db.tab.update({ where: { id: tabId }, data: { status: 'PAID', paidAt: new Date() } })

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('pedidos-a', { features: ['wifi'] })
    B = await h.mkCompany('pedidos-b')
    cat = await h.mkCategory(A)
    cappuccino = await h.mkProduct(A, cat, { name: 'Cappuccino', priceCents: 1250 })
    pao = await h.mkProduct(A, cat, { name: 'Pão de queijo', priceCents: 800 })
    const put = await h.adm(A, 'PUT', `/products/${cappuccino}/options`, {
      body: { groups: [
        { name: 'Tamanho', minSelect: 1, maxSelect: 1, choices: [{ name: 'Pequeno', priceDeltaCents: 0 }, { name: 'Grande', priceDeltaCents: 300 }] },
        { name: 'Adicionais', minSelect: 0, maxSelect: 2, choices: [{ name: 'Chantilly', priceDeltaCents: 200 }, { name: 'Calda', priceDeltaCents: 150 }] },
      ] },
    })
    assert.equal(put.status, 200, JSON.stringify(put.body))
    ;[tamP, tamG] = put.body.groups[0].choices.map((c: any) => c.id)
    ;[addCh, addCa] = put.body.groups[1].choices.map((c: any) => c.id)
  })
  after(async () => { await h?.close() })

  describe('entrar na mesa', () => {
    it('código errado é 404; mesa livre devolve o estado e entrega o cookie do aparelho', async () => {
      assert.equal((await h.t(A.slug, 'POST', '/api/tenant/table/codigoerrado1/enter')).status, 404)
      const t = await nextTable()
      const p = phone(A, t.qrCode)
      const r = await p.enter()
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.phase, 'FREE')
      assert.equal(r.body.canOrder, true)
      assert.equal(r.body.askPartySize, true)
      assert.equal(r.body.table.number, t.number)
      assert.equal(r.body.tab, null)
      assert.equal(r.body.serviceFeeBps, 1000)
      assert.match(r.cookie!, /^mc_dev=[A-Za-z0-9_-]{32}$/)
      const raw = r.headers['set-cookie']![0]!
      assert.match(raw, /HttpOnly/i)
      assert.match(raw, /SameSite=Lax/i)
      assert.equal(r.headers['cache-control'], 'private, no-cache')
    })

    it('o QR e a tag NFC levam à mesma mesa', async () => {
      const t = await nextTable()
      assert.equal((await phone(A, t.nfcCode).enter()).body.table.number, t.number)
    })

    it('o código de uma empresa não abre mesa de outra', async () => {
      const t = await nextTable(A)
      assert.equal((await h.t(B.slug, 'POST', `/api/tenant/table/${t.qrCode}/enter`)).status, 404)
    })

    it('só ler o QR não cria comanda nem aparelho', async () => {
      const t = await nextTable()
      await phone(A, t.qrCode).enter()
      assert.equal(await h.db.tab.count({ where: { tableId: t.id } }), 0)
      assert.equal(await h.db.tabDevice.count({ where: { companyId: A.id, tab: { tableId: t.id } } }), 0)
    })
  })

  describe('fazer o primeiro pedido (abre a comanda)', () => {
    it('sem cookie (não passou por /enter) é recusado', async () => {
      const t = await nextTable()
      const r = await h.t(A.slug, 'POST', `/api/tenant/table/${t.qrCode}/orders`, { body: { idempotencyKey: randomUUID(), tabId: null, partySize: 2, items: cafeG() } })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'NOT_JOINED')
    })

    it('mesa nova exige o número de pessoas', async () => {
      const t = await nextTable()
      const p = phone(A, t.qrCode)
      await p.enter()
      const r = await p.order({ tabId: null, items: cafeG() })
      assert.equal(r.status, 400)
      assert.equal(r.body.code, 'PARTY_SIZE_REQUIRED')
      assert.equal((await p.order({ tabId: null, partySize: 0, items: cafeG() })).status, 400)
      assert.equal((await p.order({ tabId: null, partySize: 51, items: cafeG() })).status, 400)
      assert.equal(await h.db.tab.count({ where: { tableId: t.id } }), 0, 'recusado: nenhuma comanda ficou para trás')
    })

    it('cria comanda + aparelho + pedido; o preço é do servidor (produto + opções, vezes a quantidade)', async () => {
      const t = await nextTable()
      const p = phone(A, t.qrCode)
      await p.enter()
      const r = await p.order({ tabId: null, partySize: 3, note: 'Sem pressa', items: items([cappuccino, 2, [tamG, addCh]], [pao, 3]) })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.equal(r.body.replay, false)
      assert.equal(r.body.order.totalCents, 2 * (1250 + 300 + 200) + 3 * 800) // 3.500 + 2.400
      assert.equal(r.body.order.status, 'RECEIVED')
      assert.ok(Number.isInteger(r.body.order.number) && r.body.order.number > 0)

      const tab = await dbTab(r.body.tabId)
      assert.equal(tab.status, 'OPEN')
      assert.equal(tab.partySize, 3)
      assert.equal(tab.serviceFeeBps, 1000)
      const devs = await h.db.tabDevice.findMany({ where: { tabId: tab.id } })
      assert.deepEqual(devs.map((d) => d.label), ['Celular 1'])
      assert.ok(!devs[0]!.tokenHash.includes(p.cookie!.split('=')[1]!), 'no banco fica só o hash do cookie, nunca o cookie')

      const lines = await h.db.orderItem.findMany({ where: { orderId: r.body.order.id }, orderBy: { name: 'asc' } })
      assert.deepEqual(lines.map((l) => [l.name, l.unitPriceCents, l.quantity]), [['Cappuccino', 1750, 2], ['Pão de queijo', 800, 3]])
      assert.deepEqual(lines[0]!.choices, [{ id: tamG, group: 'Tamanho', name: 'Grande', priceDeltaCents: 300 }, { id: addCh, group: 'Adicionais', name: 'Chantilly', priceDeltaCents: 200 }])
    })

    it('o celular não manda preço: campos de preço/nome/total no corpo são ignorados', async () => {
      const t = await nextTable()
      const p = phone(A, t.qrCode)
      await p.enter()
      const r = await p.order({
        tabId: null, partySize: 1, totalCents: 1, priceCents: 1,
        items: [{ productId: cappuccino, quantity: 1, choices: [tamP], priceCents: 1, unitPriceCents: 1, name: 'Grátis' }],
      })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.equal(r.body.order.totalCents, 1250)
      const line = await h.db.orderItem.findFirstOrThrow({ where: { orderId: r.body.order.id } })
      assert.equal(line.name, 'Cappuccino')
      assert.equal(line.unitPriceCents, 1250)
    })
  })

  describe('regras do cardápio na hora do pedido', () => {
    const fresh = async () => {
      const t = await nextTable()
      const p = phone(A, t.qrCode)
      await p.enter()
      return p
    }
    it('opção obrigatória faltando, passando do máximo ou repetida: 400, e nada é gravado', async () => {
      const p = await fresh()
      const before = await h.db.order.count({ where: { companyId: A.id } })
      assert.equal((await p.order({ tabId: null, partySize: 1, items: items([cappuccino, 1, []]) })).body.code, 'OPTION_REQUIRED')
      assert.equal((await p.order({ tabId: null, partySize: 1, items: items([cappuccino, 1, [tamP, tamG]]) })).body.code, 'OPTION_TOO_MANY')
      assert.equal((await p.order({ tabId: null, partySize: 1, items: items([cappuccino, 1, [tamP, addCh, addCh]]) })).status, 400)
      assert.equal(await h.db.order.count({ where: { companyId: A.id } }), before)
    })
    it('quantidade fora de 1–99, pedido vazio e observação enorme: 400', async () => {
      const p = await fresh()
      for (const quantity of [0, 100, -1, 1.5]) assert.equal((await p.order({ tabId: null, partySize: 1, items: [{ productId: pao, quantity, choices: [] }] })).status, 400, `quantidade ${quantity}`)
      assert.equal((await p.order({ tabId: null, partySize: 1, items: [] })).status, 400)
      assert.equal((await p.order({ tabId: null, partySize: 1, note: 'x'.repeat(201), items: items([pao, 1]) })).status, 400)
      assert.equal((await p.order({ tabId: null, partySize: 1, items: [{ productId: pao, quantity: 1, note: 'x'.repeat(141), choices: [] }] })).status, 400)
    })
    it('produto de outra empresa, inexistente ou desligado: 409 "cardápio mudou"', async () => {
      const p = await fresh()
      const alheio = await h.mkProduct(B, await h.mkCategory(B, 'Doces'), { name: 'Bolo da B' })
      assert.equal((await p.order({ tabId: null, partySize: 1, items: items([alheio, 1]) })).body.code, 'MENU_CHANGED')
      assert.equal((await p.order({ tabId: null, partySize: 1, items: items([randomUUID(), 1]) })).body.code, 'MENU_CHANGED')
      const off = await h.mkProduct(A, cat, { name: 'Tirado do ar' })
      await h.adm(A, 'PATCH', `/products/${off}`, { body: { active: false } })
      assert.equal((await p.order({ tabId: null, partySize: 1, items: items([off, 1]) })).body.code, 'MENU_CHANGED')
    })
    it('opção desligada depois que o cliente abriu o cardápio: 409; preço mudou: 409 com o total novo', async () => {
      const p = await fresh()
      const prod = await h.mkProduct(A, cat, { name: 'Chá', priceCents: 600 })
      const g = (await h.adm(A, 'PUT', `/products/${prod}/options`, { body: { groups: [{ name: 'Mel', minSelect: 0, maxSelect: 1, choices: [{ name: 'Com mel', priceDeltaCents: 100 }, { name: 'Com açúcar', priceDeltaCents: 0 }] }] } })).body.groups[0]
      // o cliente confere o total na tela (R$ 7,00) e envia…
      const ok = await p.order({ tabId: null, partySize: 1, expectedTotalCents: 700, items: items([prod, 1, [g.choices[0].id]]) })
      assert.equal(ok.status, 201, JSON.stringify(ok.body))
      const tabId = ok.body.tabId
      // …o dono sobe o preço do chá para R$ 7,00 e desliga "Com açúcar".
      await h.adm(A, 'PATCH', `/products/${prod}`, { body: { priceCents: 700 } })
      await h.adm(A, 'PUT', `/products/${prod}/options`, { body: { groups: [{ id: g.id, name: 'Mel', minSelect: 0, maxSelect: 1, choices: [{ id: g.choices[0].id, name: 'Com mel', priceDeltaCents: 100 }, { id: g.choices[1].id, name: 'Com açúcar', priceDeltaCents: 0, active: false }] }] } })
      const changed = await p.order({ tabId, expectedTotalCents: 700, items: items([prod, 1, [g.choices[0].id]]) })
      assert.equal(changed.status, 409)
      assert.equal(changed.body.code, 'PRICE_CHANGED')
      assert.match(changed.body.error, /R\$ 8,00/)
      assert.equal((await p.order({ tabId, items: items([prod, 1, [g.choices[1].id]]) })).body.code, 'MENU_CHANGED')
      const confirmed = await p.order({ tabId, expectedTotalCents: 800, items: items([prod, 1, [g.choices[0].id]]) })
      assert.equal(confirmed.status, 201, JSON.stringify(confirmed.body))
      assert.equal(confirmed.body.order.totalCents, 800)
    })
  })

  describe('pedido em dobro e pedidos ao mesmo tempo', () => {
    it('o mesmo envio repetido (duplo toque, sinal que caiu) devolve o MESMO pedido; só um é gravado e a cozinha é avisada uma vez', async () => {
      const t = await nextTable()
      const p = phone(A, t.qrCode)
      await p.enter()
      const seen: any[] = []
      const off = h.ctx.events.subscribe(A.id, (e) => seen.push(e))
      const key = randomUUID()
      const body = { idempotencyKey: key, tabId: null, partySize: 2, items: cafeG() }
      const first = await p.order(body)
      assert.equal(first.status, 201)
      const again = await p.order({ ...body, tabId: first.body.tabId })
      assert.equal(again.status, 200, JSON.stringify(again.body))
      assert.equal(again.body.replay, true)
      assert.equal(again.body.order.id, first.body.order.id)
      assert.equal(await h.db.order.count({ where: { companyId: A.id, idempotencyKey: key } }), 1)
      off()
      assert.equal(seen.filter((e) => e.type === 'order.created').length, 1)
      const created = seen.find((e) => e.type === 'order.created')
      assert.equal(created.orderId, first.body.order.id)
      assert.equal(created.tableNumber, t.number)
      assert.equal(created.viaCounter, false, 'por padrão o pedido vai direto para a cozinha')
      // O pedido que abriu a comanda também ocupa a mesa: o garçom recebe "mesa ocupada" (uma vez só, mesmo com o envio repetido).
      assert.equal(seen.filter((e) => e.type === 'tab.opened').length, 1)
    })

    it('a chave de outro aparelho ou de outra mesa não "reproduz" o pedido de ninguém', async () => {
      const t1 = await nextTable()
      const t2 = await nextTable()
      const { p, tabId } = await openTab(t1.qrCode)
      const key = (await h.db.order.findFirstOrThrow({ where: { tabId } })).idempotencyKey
      const outro = phone(A, t1.qrCode)
      await outro.enter()
      assert.equal((await outro.order({ idempotencyKey: key, tabId, items: items([pao, 1]) })).body.code, 'IDEMPOTENCY_CONFLICT')
      const naOutraMesa = phone(A, t2.qrCode)
      await naOutraMesa.enter()
      assert.equal((await naOutraMesa.order({ idempotencyKey: key, tabId: null, partySize: 1, items: items([pao, 1]) })).body.code, 'IDEMPOTENCY_CONFLICT')
      assert.ok(p)
    })

    it('dois celulares abrem a MESMA mesa ao mesmo tempo: nasce UMA comanda; o outro é mandado entrar nela', async () => {
      const t = await nextTable()
      const phones = Array.from({ length: 6 }, () => phone(A, t.qrCode))
      for (const p of phones) await p.enter()
      const results = await Promise.all(phones.map((p) => p.order({ tabId: null, partySize: 2, items: items([pao, 1]) })))
      const created = results.filter((r) => r.status === 201)
      const refused = results.filter((r) => r.status === 409)
      assert.equal(created.length, 1, results.map((r) => r.status).join())
      assert.equal(refused.length, 5)
      assert.ok(refused.every((r) => r.body.code === 'TAB_EXISTS'))
      assert.equal(await h.db.tab.count({ where: { tableId: t.id } }), 1)
    })

    it('muitos pedidos simultâneos na mesma comanda: números da senha únicos e seguidos, nada perdido', async () => {
      const t = await nextTable()
      const { tabId } = await openTab(t.qrCode)
      const phones = Array.from({ length: 5 }, () => phone(A, t.qrCode))
      for (const p of phones) assert.equal((await p.enter()).status, 200)
      const rs = await Promise.all(phones.flatMap((p) => [p.order({ tabId, items: items([pao, 1]) }), p.order({ tabId, items: items([pao, 2]) })]))
      assert.ok(rs.every((r) => r.status === 201), rs.map((r) => `${r.status}${r.body?.code ?? ''}`).join())
      const numbers = (await h.db.order.findMany({ where: { companyId: A.id, tabId }, select: { number: true } })).map((o) => o.number).sort((a, b) => a - b)
      assert.equal(numbers.length, 11)
      assert.equal(new Set(numbers).size, 11)
      assert.ok(numbers.every((v, i) => i === 0 || v === numbers[i - 1]! + 1), 'sem buracos na sequência')
    })

    it('um aparelho que envia pedido sem parar é freado (12 por 5 minutos)', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode) // já usou 1
      const rs: Res[] = []
      for (let i = 0; i < 12; i++) rs.push(await p.order({ tabId, items: items([pao, 1]) }))
      assert.equal(rs.filter((r) => r.status === 201).length, 11)
      assert.equal(rs[11]!.status, 429)
      assert.equal(rs[11]!.body.code, 'RATE_LIMITED')
    })
  })

  describe('vários celulares na mesma comanda', () => {
    it('o segundo celular entra como "Celular 2", vê os pedidos do outro e pede na mesma comanda', async () => {
      const t = await nextTable()
      const { p: p1, tabId } = await openTab(t.qrCode)
      const p2 = phone(A, t.qrCode)
      const joined = await p2.enter()
      assert.equal(joined.body.phase, 'OPEN')
      assert.equal(joined.body.tab.id, tabId)
      assert.equal(joined.body.canOrder, true)
      assert.equal(joined.body.askPartySize, false)
      assert.equal(joined.body.tab.orders.length, 1)
      assert.equal(joined.body.tab.orders[0].mine, false)
      assert.equal(joined.body.tab.orders[0].deviceLabel, 'Celular 1')
      const r = await p2.order({ tabId, items: items([pao, 2]) })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.equal(r.body.tabId, tabId)
      const view1 = (await p1.tab()).body.tab
      assert.deepEqual(view1.orders.map((o: any) => [o.deviceLabel, o.mine]), [['Celular 1', true], ['Celular 2', false]])
    })

    it('reentrar com o mesmo cookie não cria aparelho novo', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      await p.enter()
      await p.enter()
      assert.equal(await h.db.tabDevice.count({ where: { tabId } }), 1)
    })

    it(`o limite é de ${MAX_DEVICES_PER_TAB} aparelhos por comanda`, async () => {
      const t = await nextTable()
      const { tabId } = await openTab(t.qrCode)
      for (let i = 1; i < MAX_DEVICES_PER_TAB; i++) assert.equal((await phone(A, t.qrCode).enter()).status, 200, `aparelho ${i + 1}`)
      const extra = await phone(A, t.qrCode).enter()
      assert.equal(extra.status, 429)
      assert.equal(extra.body.code, 'DEVICE_LIMIT')
      assert.equal(await h.db.tabDevice.count({ where: { tabId } }), MAX_DEVICES_PER_TAB)
    })
  })

  describe('comanda velha (o celular não pode jogar o pedido na comanda de outros)', () => {
    it('comanda paga: pedido com o tabId antigo é recusado; sem tabId abre uma comanda NOVA na mesa livre', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      await closeTab(tabId)
      const old = await p.order({ tabId, items: items([pao, 1]) })
      assert.equal(old.status, 409)
      assert.equal(old.body.code, 'TAB_CHANGED')
      // ler o QR de novo (D4: nada é apagado, a sessão nova é outra comanda)
      const again = await p.enter()
      assert.equal(again.body.phase, 'FREE')
      const fresh = await p.order({ tabId: null, partySize: 4, items: items([pao, 1]) })
      assert.equal(fresh.status, 201, JSON.stringify(fresh.body))
      assert.notEqual(fresh.body.tabId, tabId)
      assert.equal(await h.db.tab.count({ where: { tableId: t.id } }), 2)
      assert.equal(await h.db.order.count({ where: { tabId } }), 1, 'a comanda antiga não ganhou pedido')
    })

    it('outra pessoa abriu uma comanda nova na mesa: quem tinha a antiga não entra nela por engano', async () => {
      const t = await nextTable()
      const { p: velho, tabId: tabVelha } = await openTab(t.qrCode)
      await closeTab(tabVelha)
      const novo = phone(A, t.qrCode)
      await novo.enter()
      const nova = await novo.order({ tabId: null, partySize: 2, items: items([pao, 1]) })
      assert.equal(nova.status, 201)
      assert.equal((await velho.order({ tabId: tabVelha, items: items([pao, 1]) })).body.code, 'TAB_CHANGED')
      assert.equal((await velho.order({ tabId: null, partySize: 1, items: items([pao, 1]) })).body.code, 'TAB_EXISTS')
      assert.equal((await velho.order({ tabId: nova.body.tabId, items: items([pao, 1]) })).body.code, 'NOT_JOINED', 'conhece o id da comanda, mas não entrou nela')
    })

    it('depois de paga, o celular ainda vê o obrigado por um tempo (e um aparelho de fora não vê nada)', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      await closeTab(tabId)
      const r = await p.tab()
      assert.equal(r.body.phase, 'PAID')
      assert.equal(r.body.tab.id, tabId)
      assert.equal(r.body.canOrder, false)
      const estranho = phone(A, t.qrCode)
      await estranho.enter()
      assert.equal((await estranho.tab()).body.phase, 'FREE')
      await h.db.tab.update({ where: { id: tabId }, data: { paidAt: new Date(Date.now() - 3 * 3600e3) } })
      assert.equal((await p.tab()).body.phase, 'FREE', 'passou da janela do obrigado')
    })
  })

  describe('pedir a conta (D2) e pagamento (D5)', () => {
    it('Encerrar comanda: vira "Conta solicitada", bloqueia novos pedidos e avisa o atendente; repetir o toque não faz mal', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      const seen: any[] = []
      const off = h.ctx.events.subscribe(A.id, (e) => seen.push(e))
      const r = await p.bill()
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.phase, 'BILL_REQUESTED')
      assert.equal(r.body.canOrder, false)
      assert.ok((await dbTab(tabId)).billRequestedAt)
      assert.equal((await p.bill()).body.phase, 'BILL_REQUESTED')
      off()
      assert.deepEqual(seen.map((e) => e.type), ['tab.bill_requested'], 'o aviso sai uma vez só')
      const blocked = await p.order({ tabId, items: items([pao, 1]) })
      assert.equal(blocked.status, 409)
      assert.equal(blocked.body.code, 'BILL_REQUESTED')
      assert.equal(await h.db.order.count({ where: { tabId } }), 1)
    })

    it('"Como você quer pagar?": a forma e quem paga ficam na comanda, o atendente vê, dá para mudar de ideia e reabrir limpa', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      const r = await p.bill({ method: 'PIX', scope: 'TABLE' })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.deepEqual([(await dbTab(tabId)).billMethod, (await dbTab(tabId)).billScope], ['PIX', 'TABLE'])
      const mine = (await p.tab()).body.tab
      assert.deepEqual([mine.billMethod, mine.billScope], ['PIX', 'TABLE'], 'o celular também enxerga o que escolheu')
      const row = (await h.adm(A, 'GET', '/tabs')).body.tabs.find((x: any) => x.id === tabId)
      assert.deepEqual([row.billMethod, row.billScope], ['PIX', 'TABLE'], 'a lista de comandas do atendente mostra')
      const seen: any[] = []
      const off = h.ctx.events.subscribe(A.id, (e) => seen.push(e))
      assert.equal((await p.bill({ method: 'CASH', scope: 'TABLE' })).status, 200, 'mudar de ideia antes da cobrança')
      assert.deepEqual([(await dbTab(tabId)).billMethod, (await dbTab(tabId)).billScope], ['CASH', 'TABLE'])
      assert.equal((await p.bill({ method: 'CASH', scope: 'TABLE' })).status, 200)
      off()
      assert.equal(seen.length, 1, 'avisa o atendente só quando a escolha mudou de verdade')
      assert.equal((await p.reopen()).body.phase, 'OPEN')
      assert.deepEqual([(await dbTab(tabId)).billMethod, (await dbTab(tabId)).billScope], [null, null], 'reabrir apaga a escolha')
    })

    it('"decidir com o atendente" (sem forma) continua valendo; forma inválida é 400 e não pede a conta', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      const bad = await p.bill({ method: 'BITCOIN' })
      assert.equal(bad.status, 400, JSON.stringify(bad.body))
      assert.equal((await dbTab(tabId)).status, 'OPEN', 'a conta não foi pedida')
      assert.equal((await p.bill({ scope: 'GRUPO' })).status, 400)
      assert.equal((await p.bill()).body.phase, 'BILL_REQUESTED')
      assert.deepEqual([(await dbTab(tabId)).billMethod, (await dbTab(tabId)).billScope], [null, null])
    })

    it('reabrir ("Quero pedir mais") volta ao cardápio e libera pedidos; reler o QR sozinho NÃO reabre', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      await p.bill()
      const read = await p.enter()
      assert.equal(read.body.phase, 'BILL_REQUESTED', 'atualizar a página não pode reabrir sem querer')
      assert.equal((await p.reopen()).body.phase, 'OPEN')
      assert.equal((await dbTab(tabId)).status, 'OPEN')
      assert.equal((await dbTab(tabId)).billRequestedAt, null)
      assert.equal((await p.order({ tabId, items: items([pao, 1]) })).status, 201)
    })

    it('outro celular da mesa também vê a conta pedida e pode reabrir (é a mesma comanda)', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      await p.bill()
      const p2 = phone(A, t.qrCode)
      assert.equal((await p2.enter()).body.phase, 'BILL_REQUESTED')
      assert.equal((await p2.reopen()).body.phase, 'OPEN')
      assert.equal((await dbTab(tabId)).status, 'OPEN')
    })

    it('comanda sem nenhum pedido válido não tem o que cobrar', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      await h.db.order.updateMany({ where: { tabId }, data: { status: 'CANCELED', canceledAt: new Date() } })
      const r = await p.bill()
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'NOTHING_TO_PAY')
    })

    it('em pagamento: o celular só vê "aguardando"; não pede, não reabre, e ninguém novo entra', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      await p.bill()
      await h.db.tab.update({ where: { id: tabId }, data: { status: 'PAYING' } })
      const view = await p.tab()
      assert.equal(view.body.phase, 'PAYING')
      assert.equal(view.body.canOrder, false)
      assert.equal((await p.order({ tabId, items: items([pao, 1]) })).body.code, 'PAYING')
      assert.equal((await p.reopen()).body.code, 'PAYING')
      assert.equal((await p.bill()).body.code, 'PAYING')
      const estranho = phone(A, t.qrCode)
      const e = await estranho.enter()
      assert.equal(e.body.phase, 'PAYING')
      assert.equal(e.body.tab, null, 'quem não estava na comanda não vê nada dela')
      assert.equal(await h.db.tabDevice.count({ where: { tabId } }), 1, 'e nem é registrado')
    })

    it('aparelho de fora não consegue pedir a conta nem reabrir a comanda de outros', async () => {
      const t = await nextTable()
      const { tabId } = await openTab(t.qrCode)
      const estranho = phone(A, t.qrCode)
      await estranho.enter() // entra como Celular 2 (mesmo QR: é o desenho), mas…
      const outraMesa = await nextTable()
      const intruso = phone(A, outraMesa.qrCode)
      await intruso.enter()
      assert.equal((await intruso.bill()).body.code, 'TAB_CHANGED', 'mesa dele não tem comanda')
      assert.equal((await dbTab(tabId)).status, 'OPEN')
    })
  })

  describe('consultar a comanda (a tela fica perguntando)', () => {
    it('totais com a taxa gravada na comanda; pedido cancelado aparece, mas não conta', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode) // 15,50
      await p.order({ tabId, items: items([pao, 2]) }) // 16,00
      const o3 = await p.order({ tabId, items: items([pao, 5]) }) // 40,00 (vai ser cancelado)
      await h.db.order.update({ where: { id: o3.body.order.id }, data: { status: 'CANCELED', canceledAt: new Date(), cancelReason: 'Acabou' } })
      const v = (await p.tab()).body.tab
      assert.equal(v.subtotalCents, 3150)
      assert.equal(v.serviceFeeCents, 315)
      assert.equal(v.totalCents, 3465)
      assert.equal(v.paidCents, 0)
      assert.equal(v.remainingCents, 3465)
      assert.deepEqual(v.orders.map((o: any) => o.status), ['RECEIVED', 'RECEIVED', 'CANCELED'])
      assert.equal(v.orders[0].items[0].choices[0].name, 'Grande')
      assert.equal(v.partySize, 2)
    })

    it('mudar a taxa nos Ajustes não mexe em comanda já aberta (só nas novas)', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      assert.equal((await h.adm(A, 'PUT', '/settings', { body: { serviceFeeBps: 0 } })).status, 200)
      assert.equal((await p.tab()).body.tab.serviceFeeBps, 1000)
      assert.equal((await dbTab(tabId)).serviceFeeBps, 1000)
      const t2 = await nextTable()
      const { tabId: tab2 } = await openTab(t2.qrCode)
      assert.equal((await dbTab(tab2)).serviceFeeBps, 0)
      assert.equal((await phone(A, t2.qrCode).enter()).body.serviceFeeBps, 0)
      await h.adm(A, 'PUT', '/settings', { body: { serviceFeeBps: 1000 } })
    })

    it('ETag: sem mudança a resposta é 304 (quase de graça); mudou, vem completa', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      const first = await p.tab()
      assert.equal(first.status, 200)
      const etag = String(first.headers.etag)
      assert.ok(etag)
      const same = await p.tab(etag)
      assert.equal(same.status, 304)
      await p.order({ tabId, items: items([pao, 1]) })
      const changed = await p.tab(etag)
      assert.equal(changed.status, 200)
      assert.equal(changed.body.tab.orders.length, 2)
    })

    it('aparelho que ainda não entrou numa comanda ativa recebe JOIN_REQUIRED, sem dados', async () => {
      const t = await nextTable()
      await openTab(t.qrCode)
      const novo = phone(A, t.qrCode)
      const r = await novo.tab()
      assert.equal(r.body.phase, 'JOIN_REQUIRED')
      assert.equal(r.body.tab, null)
      assert.equal(r.body.canOrder, false)
    })
  })

  describe('dar o nome já abre a mesa', () => {
    it('nome + nº de pessoas na entrada criam a comanda ABERTA (sem esperar o 1º pedido), com o celular já nomeado', async () => {
      const t = await nextTable()
      const p = phone(A, t.qrCode)
      const r = await p.enter({ name: 'Ana e Bruno', diners: ['Ana', 'Bruno'], partySize: 3 })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.phase, 'OPEN')
      assert.equal(r.body.askPartySize, false)
      assert.equal(r.body.tab.status, 'OPEN')
      assert.equal(r.body.tab.partySize, 3)
      assert.deepEqual(r.body.me, { name: 'Ana e Bruno', diners: ['Ana', 'Bruno'] })
      assert.deepEqual(r.body.people, ['Ana', 'Bruno'])
      const tab = await h.db.tab.findFirstOrThrow({ where: { tableId: t.id } })
      assert.equal(tab.status, 'OPEN')
      assert.equal(tab.partySize, 3)
      assert.equal(await h.db.tabDevice.count({ where: { tabId: tab.id } }), 1)
      // o 1º pedido segue pela comanda que já existe (e a mesma pessoa pode pedir de novo sem 409)
      const o = await p.order({ tabId: tab.id, items: cafeG() })
      assert.equal(o.status, 201, JSON.stringify(o.body))
      assert.equal(await h.db.tab.count({ where: { tableId: t.id } }), 1)
    })

    it('o 2º celular que chega vê a mesa aberta e as pessoas ("você é uma destas pessoas?") e não cria outra comanda', async () => {
      const t = await nextTable()
      await phone(A, t.qrCode).enter({ name: 'Ana', diners: ['Ana'], partySize: 2 })
      const second = phone(A, t.qrCode)
      const r = await second.enter({ name: 'Diego', diners: ['Diego'], partySize: 9 })
      assert.equal(r.body.phase, 'OPEN')
      assert.deepEqual(r.body.people, ['Ana', 'Diego'])
      assert.equal(r.body.tab.partySize, 2, 'o número de pessoas é o de quem abriu; o 2º celular não muda')
      assert.equal(await h.db.tab.count({ where: { tableId: t.id } }), 1)
      assert.equal(await h.db.tabDevice.count({ where: { companyId: A.id, tab: { tableId: t.id } } }), 2)
    })

    it('sem nome ou sem número de pessoas, entrar não abre nada; número fora de 1 a 50 é recusado', async () => {
      const t = await nextTable()
      assert.equal((await phone(A, t.qrCode).enter({ partySize: 2 })).body.phase, 'FREE')
      assert.equal((await phone(A, t.qrCode).enter({ name: 'Ana' })).body.phase, 'FREE')
      assert.equal(await h.db.tab.count({ where: { tableId: t.id } }), 0)
      for (const bad of [0, 51, 1.5, '2']) assert.equal((await phone(A, t.qrCode).enter({ name: 'Ana', partySize: bad })).status, 400, JSON.stringify(bad))
      assert.equal(await h.db.tab.count({ where: { tableId: t.id } }), 0)
    })

    it('dois celulares dando o nome ao mesmo tempo: uma comanda só, e os dois entram nela', async () => {
      const t = await nextTable()
      const [a, b] = await Promise.all([
        phone(A, t.qrCode).enter({ name: 'Ana', diners: ['Ana'], partySize: 2 }),
        phone(A, t.qrCode).enter({ name: 'Bia', diners: ['Bia'], partySize: 2 }),
      ])
      assert.equal(a.body.phase, 'OPEN'); assert.equal(b.body.phase, 'OPEN')
      assert.equal(await h.db.tab.count({ where: { tableId: t.id } }), 1)
      assert.equal(await h.db.tabDevice.count({ where: { companyId: A.id, tab: { tableId: t.id } } }), 2)
    })

    it('quando só o atendente abre mesas, o cliente dar o nome não abre nada', async () => {
      const C = await h.mkCompany('pedidos-nome-staff')
      assert.equal((await h.adm(C, 'PUT', '/settings', { body: { staffOpensTables: true } })).status, 200)
      const t = await h.mkTable(C, '1')
      const r = await phone(C, t.qrCode).enter({ name: 'Ana', diners: ['Ana'], partySize: 2 })
      assert.equal(r.body.phase, 'AWAITING_STAFF')
      assert.equal(await h.db.tab.count({ where: { companyId: C.id } }), 0)
    })

    it('o painel do atendente vê a mesa como Aberta (com o nº de pessoas) assim que o nome é dado, e avisa ao vivo', async () => {
      const D = await h.mkCompany('pedidos-nome-salao', { features: ['staff_panel'] })
      const t = await h.mkTable(D, '7')
      const free = await h.adm(D, 'GET', '/salon')
      assert.equal(free.status, 200, JSON.stringify(free.body))
      assert.equal(free.body.tables.find((x: any) => x.number === '7').tab, null)
      await phone(D, t.qrCode).enter({ name: 'Ana', diners: ['Ana'], partySize: 4 })
      const salon = (await h.adm(D, 'GET', '/salon')).body.tables.find((x: any) => x.number === '7')
      assert.equal(salon.tab.status, 'OPEN')
      assert.equal(salon.tab.partySize, 4)
      assert.equal(salon.tab.orders, 0)
      assert.equal(salon.tab.devices, 1)
      // o atendente consegue cancelar uma comanda aberta que ninguém chegou a usar
      const c = await h.adm(D, 'POST', `/tabs/${salon.tab.id}/cancel`, { body: { reason: 'Ninguém ficou' } })
      assert.equal(c.status, 200, JSON.stringify(c.body))
      assert.equal((await h.adm(D, 'GET', '/salon')).body.tables.find((x: any) => x.number === '7').tab, null)
    })
  })

  describe('a mesa é aberta pelo atendente (ajuste "staffOpensTables")', () => {
    it('cliente não abre comanda; mesa já aberta pelo atendente funciona normal', async () => {
      const C = await h.mkCompany('pedidos-c')
      const catC = await h.mkCategory(C)
      const prod = await h.mkProduct(C, catC, { name: 'Café', priceCents: 700 })
      assert.equal((await h.adm(C, 'PUT', '/settings', { body: { staffOpensTables: true } })).status, 200)
      const t = await h.mkTable(C, '1')
      const p = phone(C, t.qrCode)
      const r = await p.enter()
      assert.equal(r.body.phase, 'AWAITING_STAFF')
      assert.equal(r.body.canOrder, false)
      const o = await p.order({ tabId: null, partySize: 2, items: items([prod, 1]) })
      assert.equal(o.status, 403)
      assert.equal(o.body.code, 'STAFF_ONLY')
      assert.equal(await h.db.tab.count({ where: { companyId: C.id } }), 0)
      // o atendente abre a mesa (aqui direto no banco; a tela do atendente vem no passo 3.4)
      const tab = await h.db.tab.create({ data: { companyId: C.id, tableId: t.id, serviceFeeBps: 1000, partySize: 2 } })
      assert.equal((await p.enter()).body.phase, 'OPEN')
      assert.equal((await p.order({ tabId: tab.id, items: items([prod, 1]) })).status, 201)
    })
  })

  describe('isolamento e empresa suspensa', () => {
    it('cookie e tabId de uma empresa não valem em outra', async () => {
      const t = await nextTable(A)
      const { p, tabId } = await openTab(t.qrCode)
      const tb = await h.mkTable(B, `B${++n}`)
      const prodB = await h.mkProduct(B, await h.mkCategory(B, 'Cafés B'), { name: 'Café B', priceCents: 500 })
      const intruso = phone(B, tb.qrCode)
      intruso.cookie = p.cookie // leva o cookie da empresa A para a B
      const r = await intruso.order({ tabId, items: items([prodB, 1]) })
      assert.equal(r.status, 409)
      assert.ok(['TAB_CHANGED', 'NOT_JOINED'].includes(r.body.code), r.body.code)
      assert.equal(await h.db.order.count({ where: { companyId: B.id } }), 0)
      assert.equal(await h.db.order.count({ where: { tabId } }), 1)
    })

    it('empresa suspensa não recebe pedido nem entra na mesa', async () => {
      const C = await h.mkCompany('pedidos-susp')
      const prod = await h.mkProduct(C, await h.mkCategory(C), { name: 'Café', priceCents: 700 })
      const t = await h.mkTable(C, '1')
      const p = phone(C, t.qrCode)
      await p.enter()
      const s = await h.call('POST', `/api/platform/companies/${C.id}/status`, { cookie: h.panel, body: { status: 'SUSPENDED', reason: 'teste' } })
      assert.equal(s.status, 200, JSON.stringify(s.body))
      assert.equal((await p.order({ tabId: null, partySize: 1, items: items([prod, 1]) })).status, 403)
      assert.equal((await p.enter()).status, 403)
    })
  })

  describe('Wi-Fi na tela e ajustes', () => {
    it('Wi-Fi só aparece para quem está numa comanda ativa e só com o recurso ligado e a rede preenchida', async () => {
      const t = await nextTable()
      const { p } = await openTab(t.qrCode)
      assert.equal((await p.tab()).body.wifi, null, 'ainda sem rede configurada')
      assert.equal((await h.adm(A, 'PUT', '/settings', { body: { wifiName: 'Cafe-Clientes', wifiPassword: 'cafe1234' } })).status, 200)
      assert.deepEqual((await p.tab()).body.wifi, { name: 'Cafe-Clientes', password: 'cafe1234' })
      const livre = await nextTable()
      assert.equal((await phone(A, livre.qrCode).enter()).body.wifi, null, 'quem só leu o QR não recebe a senha')
      await h.adm(A, 'PUT', '/settings', { body: { wifiName: null, wifiPassword: null } })
      assert.equal((await p.tab()).body.wifi, null)
    })

    it('só o dono muda; o funcionário lê; valores inválidos são recusados; recurso desligado barra o Wi-Fi', async () => {
      const staff = await h.mkStaff(A)
      assert.equal((await h.adm(staff, 'GET', '/settings')).status, 200)
      assert.equal((await h.adm(staff, 'PUT', '/settings', { body: { serviceFeeBps: 500 } })).status, 403)
      assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/settings')).status, 401)
      for (const body of [{ serviceFeeBps: 3001 }, { serviceFeeBps: -1 }, { serviceFeeBps: 10.5 }, { staffOpensTables: 'sim' }, { wifiName: 'x'.repeat(33) }, { wifiPassword: 'x'.repeat(64) }]) {
        assert.equal((await h.adm(A, 'PUT', '/settings', { body })).status, 400, JSON.stringify(body))
      }
      assert.equal((await h.adm(A, 'PUT', '/settings', { body: { wifiName: null, wifiPassword: 'sem-rede' } })).status, 400, 'senha sem nome de rede')
      const get = (await h.adm(A, 'GET', '/settings')).body
      assert.equal(get.settings.serviceFeeBps, 1000)
      assert.equal(get.wifiAvailable, true)
      assert.equal(typeof get.reviewsAvailable, 'boolean')
      // empresa B não tem o recurso Wi-Fi
      const b = await h.adm(B, 'PUT', '/settings', { body: { wifiName: 'Rede' } })
      assert.equal(b.status, 403)
      assert.equal(b.body.code, 'FEATURE_OFF')
      assert.equal((await h.adm(B, 'PUT', '/settings', { body: { serviceFeeBps: 1200 } })).status, 200)
      assert.equal((await h.adm(B, 'GET', '/settings')).body.settings.serviceFeeBps, 1200)
      assert.equal((await h.adm(A, 'GET', '/settings')).body.settings.serviceFeeBps, 1000, 'a empresa A não mudou')
    })
  })

  describe('"para quem?" (duas pessoas no mesmo celular)', () => {
    it('o nome de quem vai consumir viaja com o item e aparece na comanda e para a cozinha; sem nome fica vazio', async () => {
      const t = await nextTable()
      const p = phone(A, t.qrCode)
      await p.enter()
      const r = await p.order({
        tabId: null, partySize: 2,
        items: [
          { productId: pao, quantity: 1, choices: [], dinerName: '  Maria ' },
          { productId: pao, quantity: 1, choices: [], dinerName: 'Matheus' },
          { productId: pao, quantity: 1, choices: [] },
        ],
      })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      const tab = (await p.tab()).body.tab
      assert.deepEqual(tab.orders[0].items.map((i: any) => i.dinerName ?? '-').sort(), ['-', 'Maria', 'Matheus'], 'a comanda do cliente mostra para quem é cada item')
      const row = (await h.adm(A, 'GET', '/orders')).body.orders.find((o: any) => o.id === r.body.order.id)
      assert.deepEqual(row.items.map((i: any) => i.dinerName ?? '-').sort(), ['-', 'Maria', 'Matheus'], 'a cozinha vê o nome')
      const saved = await h.db.orderItem.findMany({ where: { orderId: r.body.order.id } })
      assert.ok(saved.every((i) => i.dinerName === null || i.dinerName === i.dinerName.trim()), 'espaços das pontas saem')
    })

    it('nome vazio ou grande demais é recusado (400) e o pedido não entra', async () => {
      const t = await nextTable()
      const p = phone(A, t.qrCode)
      await p.enter()
      const long = await p.order({ tabId: null, partySize: 2, items: [{ productId: pao, quantity: 1, choices: [], dinerName: 'x'.repeat(41) }] })
      assert.equal(long.status, 400, JSON.stringify(long.body))
      const blank = await p.order({ tabId: null, partySize: 2, items: [{ productId: pao, quantity: 1, choices: [], dinerName: '   ' }] })
      assert.equal(blank.status, 400, JSON.stringify(blank.body))
      assert.equal((await p.tab()).body.tab, null, 'nenhuma comanda foi aberta')
    })

    it('o atendente também pode anotar para quem é o item', async () => {
      const t = await nextTable()
      const { tabId } = await openTab(t.qrCode)
      const r = await h.adm(A, 'POST', `/tabs/${tabId}/orders`, { body: { idempotencyKey: randomUUID(), items: [{ productId: pao, quantity: 1, choices: [], dinerName: 'Joana' }] } })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      const row = (await h.adm(A, 'GET', '/orders')).body.orders.find((o: any) => o.id === r.body.order.id)
      assert.deepEqual(row.items.map((i: any) => i.dinerName), ['Joana'])
    })
  })

  describe('mesas com histórico', () => {
    it('mesa que já teve comanda não pode ser apagada (nada é apagado); mesa nunca usada pode', async () => {
      const usada = await nextTable()
      await openTab(usada.qrCode)
      const r = await h.adm(A, 'DELETE', `/tables/${usada.id}`)
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'HAS_HISTORY')
      const nunca = await nextTable()
      assert.equal((await h.adm(A, 'DELETE', `/tables/${nunca.id}`)).status, 200)
    })

    it('girar o código do QR: o impresso antigo para de funcionar, a comanda aberta continua', async () => {
      const t = await nextTable()
      const { p, tabId } = await openTab(t.qrCode)
      assert.equal((await h.adm(A, 'POST', `/tables/${t.id}/rotate`, { body: { which: 'qr' } })).status, 200)
      assert.equal((await p.tab()).status, 404)
      const novo = (await h.adm(A, 'GET', '/tables')).body.tables.find((x: any) => x.id === t.id)
      p.cookie = p.cookie // o aparelho segue com o mesmo cookie…
      const same = phone(A, novo.qrCode)
      same.cookie = p.cookie
      assert.equal((await same.tab()).body.tab.id, tabId, '…e continua na mesma comanda pelo código novo')
    })
  })
})
