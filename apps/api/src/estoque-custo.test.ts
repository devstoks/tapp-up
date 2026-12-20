/**
 * Testes de CUSTO, MARGEM e LISTA DE COMPRAS do estoque (v46), de ponta a ponta: HTTP + Postgres de verdade.
 * O que importa: o custo do insumo vem do preço da embalagem ÷ quanto vem nela; o custo do prato soma a ficha; prato com insumo sem custo
 * aparece como incompleto (nunca com número errado); a lista de compras arredonda para embalagens inteiras; e uma empresa nunca vê a outra.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { marginBps, unitCostCents } from './lib/stockCost.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('custo, margem e lista de compras (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let staff: Co
  let cat: string

  const get = (c: Co, path: string) => h.adm(c, 'GET', path)
  const post = (c: Co, path: string, body?: unknown) => h.adm(c, 'POST', path, { body: body ?? {} })
  const put = (c: Co, path: string, body?: unknown) => h.adm(c, 'PUT', path, { body: body ?? {} })
  const patch = (c: Co, path: string, body?: unknown) => h.adm(c, 'PATCH', path, { body: body ?? {} })
  const mkItem = async (c: Co, body: Record<string, unknown>) => {
    const r = await post(c, '/stock/items', body)
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body.item.id as string
  }
  const margins = async (c: Co) => (await get(c, '/stock/margins')).body as { products: any[]; summary: any }
  const prodRow = async (c: Co, id: string) => (await margins(c)).products.find((p) => p.id === id)

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('custo-a', { features: ['staff_panel', 'stock'] })
    B = await h.mkCompany('custo-b', { features: ['staff_panel', 'stock'] })
    staff = await h.mkStaff(A)
    cat = await h.mkCategory(A)
  })
  after(async () => { await h.close() })

  it('unitCostCents: preço da embalagem ÷ quanto vem nela; sem dados, sem custo', () => {
    assert.equal(unitCostCents({ purchaseQty: 1000, purchaseCostCents: 3800 }), 3.8)
    assert.equal(unitCostCents({ purchaseQty: null, purchaseCostCents: null }), null)
    assert.equal(unitCostCents({ purchaseQty: 12, purchaseCostCents: 0 }), 0)
    assert.equal(marginBps(1200, 176), 8533)
    assert.equal(marginBps(0, 10), null)
  })

  describe('cadastro do insumo com compra e custo', () => {
    it('cria e edita com embalagem, preço e alvo; a API devolve o custo por unidade', async () => {
      const id = await mkItem(A, { name: 'Açúcar (custo)', unit: 'G', minQty: 500, purchaseLabel: 'pacote 1 kg', purchaseQty: 1000, purchaseCostCents: 450, targetQty: 3000 })
      const list = (await get(A, '/stock/items')).body.items as any[]
      const it = list.find((x) => x.id === id)
      assert.deepEqual([it.purchaseLabel, it.purchaseQty, it.purchaseCostCents, it.targetQty, it.unitCostCents], ['pacote 1 kg', 1000, 450, 3000, 0.45])
      const r = await patch(A, `/stock/items/${id}`, { purchaseQty: 2000, purchaseCostCents: 800 })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.item.unitCostCents, 0.4)
      const clear = await patch(A, `/stock/items/${id}`, { purchaseQty: null, purchaseCostCents: null })
      assert.equal(clear.status, 200)
      assert.equal(clear.body.item.unitCostCents, null)
    })

    it('preço e embalagem andam juntos; valores absurdos e rótulo vazio são recusados', async () => {
      assert.equal((await post(A, '/stock/items', { name: 'Só preço', unit: 'G', purchaseCostCents: 100 })).status, 400)
      assert.equal((await post(A, '/stock/items', { name: 'Só embalagem', unit: 'G', purchaseQty: 100 })).status, 400)
      assert.equal((await post(A, '/stock/items', { name: 'Negativo', unit: 'G', purchaseQty: 100, purchaseCostCents: -1 })).status, 400)
      assert.equal((await post(A, '/stock/items', { name: 'Zero embalagem', unit: 'G', purchaseQty: 0, purchaseCostCents: 1 })).status, 400)
      assert.equal((await post(A, '/stock/items', { name: 'Decimal', unit: 'G', purchaseQty: 100, purchaseCostCents: 10.5 })).status, 400)
      assert.equal((await post(A, '/stock/items', { name: 'Rótulo', unit: 'G', purchaseLabel: '  ' })).status, 400)
      const id = await mkItem(A, { name: 'Ok (custo)', unit: 'UN' })
      assert.equal((await patch(A, `/stock/items/${id}`, { purchaseQty: 5 })).status, 400)
      assert.equal((await patch(A, `/stock/items/${id}`, {})).status, 400)
    })

    it('o banco recusa custo sem embalagem', async () => {
      const id = await mkItem(A, { name: 'Banco (custo)', unit: 'G' })
      await assert.rejects(() => h.db.stockItem.update({ where: { id_companyId: { id, companyId: A.id } }, data: { purchaseCostCents: 5 } }))
    })

    it('o staff não edita custo', async () => {
      const id = await mkItem(A, { name: 'Staff (custo)', unit: 'G' })
      assert.equal((await patch(staff, `/stock/items/${id}`, { purchaseQty: 10, purchaseCostCents: 10 })).status, 403)
    })
  })

  describe('margem', () => {
    let cafe: string, leite: string, bacon: string, semCusto: string
    let capp: string, burger: string, incompleto: string, vazio: string
    let opt: Record<string, string>

    before(async () => {
      cafe = await mkItem(A, { name: 'Café (mg)', unit: 'G', purchaseLabel: 'pacote 1 kg', purchaseQty: 1000, purchaseCostCents: 3800 }) // 3,8 ¢/g
      leite = await mkItem(A, { name: 'Leite (mg)', unit: 'ML', purchaseQty: 1000, purchaseCostCents: 600 }) // 0,6 ¢/ml
      bacon = await mkItem(A, { name: 'Bacon (mg)', unit: 'G', purchaseQty: 1000, purchaseCostCents: 5000 }) // 5 ¢/g
      semCusto = await mkItem(A, { name: 'Canela (mg)', unit: 'G' })
      capp = await h.mkProduct(A, cat, { name: 'Cappuccino (mg)', priceCents: 1200 })
      assert.equal((await put(A, `/stock/recipes/${capp}`, { lines: [{ itemId: cafe, qty: 18 }, { itemId: leite, qty: 180 }] })).status, 200)
      burger = await h.mkProduct(A, cat, { name: 'Burger (mg)', priceCents: 3000 })
      assert.equal((await put(A, `/stock/recipes/${burger}`, { lines: [{ itemId: cafe, qty: 10 }] })).status, 200)
      const o = await put(A, `/products/${burger}/options`, { groups: [{ name: 'Extras', minSelect: 0, maxSelect: 2, choices: [{ name: 'Bacon extra', priceDeltaCents: 500 }, { name: 'Grande', priceDeltaCents: 800 }, { name: 'Sem nada', priceDeltaCents: 0 }] }] })
      opt = {}
      for (const ch of o.body.groups[0].choices) opt[ch.name] = ch.id
      assert.equal((await put(A, `/stock/option-recipes/${burger}`, { choices: [
        { choiceId: opt['Bacon extra'], lines: [{ itemId: bacon, qty: 30 }] },
        { choiceId: opt['Grande'], scaleBps: 15000 },
      ] })).status, 200)
      incompleto = await h.mkProduct(A, cat, { name: 'Incompleto (mg)', priceCents: 1000 })
      assert.equal((await put(A, `/stock/recipes/${incompleto}`, { lines: [{ itemId: cafe, qty: 10 }, { itemId: semCusto, qty: 2 }] })).status, 200)
      vazio = await h.mkProduct(A, cat, { name: 'Sem ficha (mg)', priceCents: 500 })
    })

    it('custo do prato = soma da ficha × custo de cada insumo; margem em R$ e em %', async () => {
      const p = await prodRow(A, capp)
      assert.equal(p.costCents, 176) // 18×3,8 + 180×0,6 = 68,4 + 108
      assert.equal(p.marginCents, 1024)
      assert.equal(p.marginBps, 8533)
      assert.deepEqual(p.missingCost, [])
    })

    it('adicional: custo a mais e margem do adicional; tamanho multiplica a ficha; opção que não muda nada some', async () => {
      const p = await prodRow(A, burger)
      assert.equal(p.costCents, 38) // 10 g × 3,8
      const bacon = p.options.find((o: any) => o.name === 'Bacon extra')
      assert.deepEqual([bacon.priceDeltaCents, bacon.extraCostCents, bacon.marginCents], [500, 150, 350])
      const grande = p.options.find((o: any) => o.name === 'Grande')
      assert.deepEqual([grande.extraCostCents, grande.marginCents], [19, 781]) // 150% de 38 = 57 → +19
      assert.equal(p.options.find((o: any) => o.name === 'Sem nada'), undefined)
    })

    it('insumo sem custo deixa o prato incompleto, dizendo o que falta, sem inventar número', async () => {
      const p = await prodRow(A, incompleto)
      assert.equal(p.costCents, null)
      assert.equal(p.marginCents, null)
      assert.deepEqual(p.missingCost, ['Canela (mg)'])
      const v = await prodRow(A, vazio)
      assert.equal(v.hasRecipe, false)
      assert.equal(v.costCents, null)
    })

    it('resumo conta completos, incompletos, sem ficha e margem baixa', async () => {
      const s = (await margins(A)).summary
      assert.ok(s.complete >= 2 && s.incomplete >= 1 && s.withoutRecipe >= 1)
      // mudar o preço do café muda o custo na hora (nada guardado)
      await patch(A, `/stock/items/${cafe}`, { purchaseQty: 1000, purchaseCostCents: 7600 })
      assert.equal((await prodRow(A, capp)).costCents, 245) // 18×7,6 + 108 = 244,8
      await patch(A, `/stock/items/${cafe}`, { purchaseQty: 1000, purchaseCostCents: 3800 })
    })

    it('só o dono vê; outra empresa não vê estes produtos', async () => {
      assert.equal((await get(staff, '/stock/margins')).status, 403)
      assert.equal((await margins(B)).products.length, 0)
    })
  })

  describe('lista de compras', () => {
    let baixo: string, zerado: string, cheio: string, semMin: string, semCustoItem: string

    before(async () => {
      // mínimo 500 g, saldo 200 g, sem alvo → repor até 2×500 = 1000 g → faltam 800 g → 1 pacote de 1 kg
      baixo = await mkItem(A, { name: 'Farinha (lc)', unit: 'G', minQty: 500, initialQty: 200, purchaseLabel: 'pacote 1 kg', purchaseQty: 1000, purchaseCostCents: 700 })
      // alvo explícito de 5 kg, saldo 0 → 5 pacotes
      zerado = await mkItem(A, { name: 'Arroz (lc)', unit: 'G', minQty: 1000, targetQty: 5000, purchaseLabel: 'saco 2 kg', purchaseQty: 2000, purchaseCostCents: 1500 })
      cheio = await mkItem(A, { name: 'Sal (lc)', unit: 'G', minQty: 100, initialQty: 5000 })
      semMin = await mkItem(A, { name: 'Pimenta (lc)', unit: 'G' })
      semCustoItem = await mkItem(A, { name: 'Copo (lc)', unit: 'UN', minQty: 50, initialQty: 10 })
    })

    const list = async (c: Co) => (await get(c, '/stock/shopping-list')).body as { lines: any[]; withoutTarget: any[]; totalEstimatedCents: number; linesWithoutCost: number }

    it('repõe até o nível alvo (ou o dobro do mínimo) em embalagens inteiras, com o custo estimado', async () => {
      const l = await list(A)
      const f = l.lines.find((x) => x.itemId === baixo)
      assert.deepEqual([f.reason, f.targetQty, f.needQty, f.packs, f.buyQty, f.estimatedCostCents], ['LOW', 1000, 800, 1, 1000, 700])
      const a = l.lines.find((x) => x.itemId === zerado)
      assert.deepEqual([a.reason, a.needQty, a.packs, a.buyQty, a.estimatedCostCents], ['OUT', 5000, 3, 6000, 4500]) // 5 kg → 3 sacos de 2 kg
    })

    it('o que acabou vem primeiro; insumo em ordem não entra; sem custo ou sem embalagem a compra segue, só sem preço', async () => {
      const l = await list(A)
      assert.equal(l.lines[0]!.reason, 'OUT')
      assert.equal(l.lines.find((x) => x.itemId === cheio), undefined)
      const c = l.lines.find((x) => x.itemId === semCustoItem)
      assert.deepEqual([c.needQty, c.packs, c.buyQty, c.estimatedCostCents], [90, null, 90, null]) // alvo 100, saldo 10
      assert.ok(l.linesWithoutCost >= 1)
      const soma = l.lines.reduce((n, x) => n + (x.estimatedCostCents ?? 0), 0)
      assert.equal(l.totalEstimatedCents, soma)
    })

    it('insumo parado sem mínimo nem alvo não tem como saber quanto comprar: vai para "sem meta"', async () => {
      const l = await list(A)
      assert.equal(l.lines.find((x) => x.itemId === semMin), undefined)
      assert.ok(l.withoutTarget.some((x) => x.itemId === semMin))
    })

    it('desativado não entra; só o dono vê; outra empresa não vê', async () => {
      await patch(A, `/stock/items/${baixo}`, { active: false })
      assert.equal((await list(A)).lines.find((x) => x.itemId === baixo), undefined)
      await patch(A, `/stock/items/${baixo}`, { active: true })
      assert.equal((await get(staff, '/stock/shopping-list')).status, 403)
      assert.equal((await list(B)).lines.length, 0)
    })
  })

  describe('relatório com valores', () => {
    it('a perda e a diferença da contagem ganham valor em reais quando o insumo tem custo', async () => {
      const id = await mkItem(A, { name: 'Queijo (rel$)', unit: 'G', initialQty: 2000, purchaseQty: 1000, purchaseCostCents: 4000 }) // 4 ¢/g
      assert.equal((await post(A, `/stock/items/${id}/loss`, { qty: 100, lossType: 'EXPIRED' })).status, 201)
      assert.equal((await post(A, '/stock/count', { lines: [{ itemId: id, counted: 1_800 }] })).status, 201) // sistema 1.900 → falta 100
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
      const r = await get(A, `/stock/report?from=${day}&to=${day}`)
      const it = (r.body.items as any[]).find((x) => x.itemId === id)
      assert.deepEqual([it.lostCostCents, it.countDiffCostCents], [400, -400])
      const c = (r.body.counts as any[]).find((x) => x.itemId === id)
      assert.deepEqual([c.system, c.counted, c.diffCostCents], [1_900, 1_800, -400])
      assert.ok(r.body.summary.lostCostCents >= 400 && r.body.summary.missingCostCents >= 400)
    })
  })
})
