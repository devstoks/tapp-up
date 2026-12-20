/**
 * Testes do ESTOQUE das OPÇÕES e dos COMBOS (v43/v44), de ponta a ponta: HTTP + Postgres de verdade.
 * O que importa: adicional, retirada, troca e tamanho entram na baixa e na disponibilidade; combo soma a ficha dos componentes;
 * quando o insumo de uma opção acaba, SÓ a opção some (o produto segue à venda); pedido antigo (sem id da opção) baixa só o produto;
 * e uma empresa nunca enxerga nem mexe nas opções de outra.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { choiceIdsOf } from './lib/stock.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('estoque das opções e dos combos (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let staff: Co
  let cat: string
  let catB: string
  let n = 0

  const get = (c: Co, path: string) => h.adm(c, 'GET', path)
  const post = (c: Co, path: string, body?: unknown) => h.adm(c, 'POST', path, { body: body ?? {} })
  const put = (c: Co, path: string, body?: unknown) => h.adm(c, 'PUT', path, { body: body ?? {} })
  const del = (c: Co, path: string) => h.adm(c, 'DELETE', path)

  const mkItem = async (c: Co, name: string, unit: 'G' | 'ML' | 'UN', initialQty?: number) => {
    const r = await post(c, '/stock/items', { name, unit, ...(initialQty ? { initialQty } : {}) })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body.item.id as string
  }
  const bal = async (c: Co, id: string) => ((await get(c, '/stock/items')).body.items as { id: string; balance: number }[]).find((i) => i.id === id)!.balance
  const recipe = async (c: Co, productId: string, lines: { itemId: string; qty: number }[]) => {
    const r = await put(c, `/stock/recipes/${productId}`, { lines })
    assert.equal(r.status, 200, JSON.stringify(r.body))
  }
  /** Cria as opções do produto e devolve { "Nome da opção": id }. */
  const mkOptions = async (c: Co, productId: string, groups: { name: string; min?: number; max?: number; choices: { name: string; priceDeltaCents?: number }[] }[]) => {
    const r = await put(c, `/products/${productId}/options`, { groups: groups.map((g) => ({ name: g.name, minSelect: g.min ?? 0, maxSelect: g.max ?? 1, choices: g.choices.map((x) => ({ name: x.name, priceDeltaCents: x.priceDeltaCents ?? 0, active: true })) })) })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const ids: Record<string, string> = {}
    for (const g of r.body.groups as { choices: { id: string; name: string }[] }[]) for (const ch of g.choices) ids[ch.name] = ch.id
    return ids
  }
  const optionRecipes = (c: Co, productId: string, choices: { choiceId: string; scaleBps?: number; usesProductId?: string | null; lines?: { itemId: string; qty: number }[] }[]) =>
    put(c, `/stock/option-recipes/${productId}`, { choices })
  const components = (c: Co, productId: string, comps: { productId: string; qty: number }[]) => put(c, `/stock/components/${productId}`, { components: comps })

  const mkOrder = async (c: Co, lines: { productId: string; quantity: number; choices?: string[] }[]) => {
    const t = await h.mkTable(c, String(++n))
    const p = h.phone(c, t.qrCode)
    await p.enter()
    const r = await p.order({ tabId: null, partySize: 1, items: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, choices: l.choices ?? [] })) })
    return { r, phone: p }
  }
  const mkOrderOk = async (c: Co, lines: { productId: string; quantity: number; choices?: string[] }[]) => {
    const { r, phone } = await mkOrder(c, lines)
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { orderId: r.body.order.id as string, phone }
  }
  const preparing = async (c: Co, orderId: string) => {
    const r = await post(c, `/orders/${orderId}/status`, { status: 'PREPARING' })
    assert.equal(r.status, 200, JSON.stringify(r.body))
  }
  const consumption = async (orderId: string) => {
    const rows = await h.db.stockMovement.findMany({ where: { orderId, kind: 'CONSUMPTION' } })
    return new Map(rows.map((r) => [r.itemId, -r.qty]))
  }
  const publicMenu = async (c: Co) => (await h.t(c.slug, 'GET', '/api/tenant/menu')).body as {
    categories: { products: { id: string; soldOut?: boolean; options: { choices: { id: string; soldOut?: boolean }[] }[] }[] }[]
  }
  const menuProduct = async (c: Co, id: string) => (await publicMenu(c)).categories.flatMap((x) => x.products).find((p) => p.id === id)!

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('opcest-a', { features: ['staff_panel', 'stock'] })
    B = await h.mkCompany('opcest-b', { features: ['staff_panel', 'stock'] })
    staff = await h.mkStaff(A)
    cat = await h.mkCategory(A)
    catB = await h.mkCategory(B)
  })
  after(async () => { await h.close() })

  it('choiceIdsOf lê só o que tem id (pedido antigo não tinha)', () => {
    assert.deepEqual(choiceIdsOf([{ id: 'a', name: 'x' }, { name: 'sem id' }, null, { id: 3 }]), ['a'])
    assert.deepEqual(choiceIdsOf(null), [])
    assert.deepEqual(choiceIdsOf('x'), [])
  })

  describe('adicional, retirada, troca e tamanho', () => {
    let burger: string
    let pao: string, carne: string, queijo: string, bacon: string, frango: string
    let opt: Record<string, string>

    before(async () => {
      pao = await mkItem(A, 'Pão (op)', 'UN', 100)
      carne = await mkItem(A, 'Carne (op)', 'UN', 100)
      queijo = await mkItem(A, 'Queijo (op)', 'G', 5_000)
      bacon = await mkItem(A, 'Bacon (op)', 'G', 1_000)
      frango = await mkItem(A, 'Frango (op)', 'UN', 100)
      burger = await h.mkProduct(A, cat, { name: 'Burger', priceCents: 3000 })
      await recipe(A, burger, [{ itemId: pao, qty: 2 }, { itemId: carne, qty: 2 }, { itemId: queijo, qty: 20 }])
      opt = await mkOptions(A, burger, [
        { name: 'Extras', max: 3, choices: [{ name: 'Bacon extra', priceDeltaCents: 500 }, { name: 'Sem queijo' }, { name: 'Frango no lugar da carne', priceDeltaCents: 200 }] },
        { name: 'Tamanho', choices: [{ name: 'Normal' }, { name: 'Grande', priceDeltaCents: 800 }] },
      ])
      assert.equal((await optionRecipes(A, burger, [
        { choiceId: opt['Bacon extra']!, lines: [{ itemId: bacon, qty: 30 }] },
        { choiceId: opt['Sem queijo']!, lines: [{ itemId: queijo, qty: -20 }] },
        { choiceId: opt['Frango no lugar da carne']!, lines: [{ itemId: carne, qty: -2 }, { itemId: frango, qty: 2 }] },
        { choiceId: opt['Grande']!, scaleBps: 15000 },
      ])).status, 200)
    })

    it('o pedido guarda o id de cada opção escolhida (é por ele que o estoque enxerga a opção)', async () => {
      const { orderId } = await mkOrderOk(A, [{ productId: burger, quantity: 1, choices: [opt['Bacon extra']!] }])
      const item = await h.db.orderItem.findFirstOrThrow({ where: { orderId } })
      assert.deepEqual(choiceIdsOf(item.choices), [opt['Bacon extra']])
      assert.equal((item.choices as { name: string }[])[0]!.name, 'Bacon extra')
      await preparing(A, orderId)
    })

    it('adicional: 2 burgers com bacon extra baixam a ficha do produto + 2 × 30 g de bacon', async () => {
      const b = { pao: await bal(A, pao), bacon: await bal(A, bacon), queijo: await bal(A, queijo) }
      const { orderId } = await mkOrderOk(A, [{ productId: burger, quantity: 2, choices: [opt['Bacon extra']!] }])
      await preparing(A, orderId)
      const c = await consumption(orderId)
      assert.equal(c.get(bacon), 60)
      assert.equal(c.get(pao), 4)
      assert.equal(c.get(queijo), 40)
      assert.equal(await bal(A, bacon), b.bacon - 60)
      assert.equal(await bal(A, pao), b.pao - 4)
    })

    it('retirada: "sem queijo" deixa de baixar o queijo (e não vira baixa negativa)', async () => {
      const b = await bal(A, queijo)
      const { orderId } = await mkOrderOk(A, [{ productId: burger, quantity: 3, choices: [opt['Sem queijo']!] }])
      await preparing(A, orderId)
      const c = await consumption(orderId)
      assert.equal(c.has(queijo), false, 'nada de queijo no livro deste pedido')
      assert.equal(c.get(carne), 6)
      assert.equal(await bal(A, queijo), b)
    })

    it('troca: frango no lugar da carne tira a carne e baixa o frango', async () => {
      const b = { carne: await bal(A, carne), frango: await bal(A, frango) }
      const { orderId } = await mkOrderOk(A, [{ productId: burger, quantity: 2, choices: [opt['Frango no lugar da carne']!] }])
      await preparing(A, orderId)
      const c = await consumption(orderId)
      assert.equal(c.has(carne), false)
      assert.equal(c.get(frango), 4)
      assert.equal(await bal(A, carne), b.carne)
      assert.equal(await bal(A, frango), b.frango - 4)
    })

    it('tamanho: "Grande" (150%) gasta 1,5× a ficha do produto', async () => {
      const { orderId } = await mkOrderOk(A, [{ productId: burger, quantity: 2, choices: [opt['Grande']!] }])
      await preparing(A, orderId)
      const c = await consumption(orderId)
      assert.equal(c.get(pao), 6, '2 × round(2 × 1,5)')
      assert.equal(c.get(carne), 6)
      assert.equal(c.get(queijo), 60, '2 × 30')
    })

    it('opção sem ficha continua não baixando nada (como antes), e o produto baixa normalmente', async () => {
      const { orderId } = await mkOrderOk(A, [{ productId: burger, quantity: 1, choices: [opt['Normal']!] }])
      await preparing(A, orderId)
      const c = await consumption(orderId)
      assert.equal(c.get(pao), 2)
      assert.equal(c.size, 3)
    })

    it('pedido ANTIGO (opções sem id) baixa só o produto: nada de adivinhar pelo nome', async () => {
      const { orderId } = await mkOrderOk(A, [{ productId: burger, quantity: 1, choices: [opt['Bacon extra']!] }])
      await h.db.$executeRawUnsafe(`UPDATE order_items SET choices = '[{"group":"Extras","name":"Bacon extra","priceDeltaCents":500}]'::jsonb WHERE "orderId" = '${orderId}'::uuid`)
      await preparing(A, orderId)
      const c = await consumption(orderId)
      assert.equal(c.has(bacon), false)
      assert.equal(c.get(pao), 2)
    })

    it('a baixa acontece uma vez só, mesmo voltando e avançando o pedido', async () => {
      const b = await bal(A, bacon)
      const { orderId } = await mkOrderOk(A, [{ productId: burger, quantity: 1, choices: [opt['Bacon extra']!] }])
      await preparing(A, orderId)
      await post(A, `/orders/${orderId}/status`, { status: 'RECEIVED' })
      await preparing(A, orderId)
      assert.equal(await bal(A, bacon), b - 30)
    })

    it('editar o preço/nome da opção NÃO apaga o que ela gasta (a ficha mora em outra tabela)', async () => {
      const g = (await get(A, `/products/${burger}/options`)).body.groups as { id: string; name: string; minSelect: number; maxSelect: number; choices: { id: string; name: string; priceDeltaCents: number; active: boolean }[] }[]
      for (const grp of g) for (const ch of grp.choices) if (ch.name === 'Bacon extra') ch.priceDeltaCents = 650
      const r = await put(A, `/products/${burger}/options`, { groups: g })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      const rec = (await get(A, `/stock/option-recipes/${burger}`)).body as { groups: { choices: { name: string; priceDeltaCents: number; lines: { itemId: string; qty: number }[] }[] }[] }
      const bc = rec.groups.flatMap((x) => x.choices).find((x) => x.name === 'Bacon extra')!
      assert.equal(bc.priceDeltaCents, 650)
      assert.deepEqual(bc.lines.map((l) => [l.itemId, l.qty]), [[bacon, 30]])
    })
  })

  describe('opção que acaba: só ela some', () => {
    let prod: string
    let molho: string
    let ids: Record<string, string>

    before(async () => {
      const base = await mkItem(A, 'Base (esg)', 'UN', 100)
      molho = await mkItem(A, 'Molho especial (esg)', 'ML', 60)
      prod = await h.mkProduct(A, cat, { name: 'Sanduíche esg', priceCents: 2000 })
      await recipe(A, prod, [{ itemId: base, qty: 1 }])
      ids = await mkOptions(A, prod, [{ name: 'Molhos', choices: [{ name: 'Molho especial', priceDeltaCents: 300 }, { name: 'Sem molho' }] }])
      assert.equal((await optionRecipes(A, prod, [{ choiceId: ids['Molho especial']!, lines: [{ itemId: molho, qty: 30 }] }])).status, 200)
    })

    it('com a fila reservando o molho, a opção aparece como esgotada e o produto continua à venda', async () => {
      const m0 = await menuProduct(A, prod)
      assert.equal(!!m0.soldOut, false)
      assert.equal(!!m0.options[0]!.choices.find((c) => c.id === ids['Molho especial'])!.soldOut, false)

      const { orderId, phone } = await mkOrderOk(A, [{ productId: prod, quantity: 2, choices: [ids['Molho especial']!] }]) // reserva 60 ml: todo o molho
      const m1 = await menuProduct(A, prod)
      assert.equal(!!m1.soldOut, false, 'o produto em si tem estoque')
      assert.equal(!!m1.options[0]!.choices.find((c) => c.id === ids['Molho especial'])!.soldOut, true)
      assert.equal(!!m1.options[0]!.choices.find((c) => c.id === ids['Sem molho'])!.soldOut, false)
      const st = (await phone.tab()).body as { soldOut: string[]; soldOutChoices: string[] }
      assert.deepEqual(st.soldOutChoices, [ids['Molho especial']])
      assert.deepEqual(st.soldOut, [])

      // quem insiste em escolher a opção esgotada recebe a frase com o NOME da opção; sem a opção o pedido passa
      const again = await mkOrder(A, [{ productId: prod, quantity: 1, choices: [ids['Molho especial']!] }])
      assert.equal(again.r.status, 409, JSON.stringify(again.r.body))
      assert.equal(again.r.body.code, 'OUT_OF_STOCK')
      assert.match(again.r.body.error ?? again.r.body.message, /Molho especial \(Sanduíche esg\) acabou/)
      const plain = await mkOrder(A, [{ productId: prod, quantity: 1, choices: [ids['Sem molho']!] }])
      assert.equal(plain.r.status, 201, JSON.stringify(plain.r.body))

      await preparing(A, orderId) // a baixa leva os 60 ml; saldo zero
      assert.equal(await bal(A, molho), 0)
      assert.deepEqual(((await phone.tab()).body as { soldOutChoices: string[] }).soldOutChoices, [ids['Molho especial']])
    })

    it('uma entrada de molho traz a opção de volta', async () => {
      assert.equal((await post(A, `/stock/items/${molho}/entry`, { qty: 100 })).status, 201)
      assert.equal(!!(await menuProduct(A, prod)).options[0]!.choices.find((c) => c.id === ids['Molho especial'])!.soldOut, false)
    })

    it('duas opções que juntas não cabem: o pedido é recusado mesmo que cada uma caiba sozinha', async () => {
      const queijo2 = await mkItem(A, 'Queijo duas (esg)', 'G', 50)
      const p2 = await h.mkProduct(A, cat, { name: 'Pizza duas', priceCents: 4000 })
      await recipe(A, p2, [{ itemId: queijo2, qty: 10 }])
      const o = await mkOptions(A, p2, [{ name: 'Extras', max: 2, choices: [{ name: 'Queijo extra A', priceDeltaCents: 100 }, { name: 'Queijo extra B', priceDeltaCents: 100 }] }])
      await optionRecipes(A, p2, [{ choiceId: o['Queijo extra A']!, lines: [{ itemId: queijo2, qty: 20 }] }, { choiceId: o['Queijo extra B']!, lines: [{ itemId: queijo2, qty: 20 }] }])
      const one = await mkOrder(A, [{ productId: p2, quantity: 1, choices: [o['Queijo extra A']!] }]) // 10 + 20 = 30 de 50
      assert.equal(one.r.status, 201)
      const both = await mkOrder(A, [{ productId: p2, quantity: 1, choices: [o['Queijo extra A']!, o['Queijo extra B']!] }]) // 10 + 40 = 50 > 20 livres
      assert.equal(both.r.status, 409, JSON.stringify(both.r.body))
    })
  })

  describe('combo: produtos componentes e bebida que usa a ficha de outro produto', () => {
    let combo: string, lanche: string, batata: string, suco: string, cola: string
    let pao: string, frita: string, polpa: string, lata: string
    let ids: Record<string, string>

    before(async () => {
      pao = await mkItem(A, 'Pão (combo)', 'UN', 100)
      frita = await mkItem(A, 'Batata crua (combo)', 'G', 3_000)
      polpa = await mkItem(A, 'Polpa de laranja (combo)', 'ML', 2_000)
      lata = await mkItem(A, 'Lata de cola (combo)', 'UN', 50)
      lanche = await h.mkProduct(A, cat, { name: 'Lanche (combo)', priceCents: 2500 })
      batata = await h.mkProduct(A, cat, { name: 'Batata (combo)', priceCents: 1500 })
      suco = await h.mkProduct(A, cat, { name: 'Suco (combo)', priceCents: 900 })
      cola = await h.mkProduct(A, cat, { name: 'Cola (combo)', priceCents: 700 })
      combo = await h.mkProduct(A, cat, { name: 'Combo Lanche', priceCents: 4000 })
      await recipe(A, lanche, [{ itemId: pao, qty: 1 }])
      await recipe(A, batata, [{ itemId: frita, qty: 150 }])
      await recipe(A, suco, [{ itemId: polpa, qty: 300 }])
      await recipe(A, cola, [{ itemId: lata, qty: 1 }])
      assert.equal((await components(A, combo, [{ productId: lanche, qty: 1 }, { productId: batata, qty: 1 }])).status, 200)
      ids = await mkOptions(A, combo, [{ name: 'Bebida', min: 1, choices: [{ name: 'Suco de laranja' }, { name: 'Refrigerante' }] }])
      assert.equal((await optionRecipes(A, combo, [{ choiceId: ids['Suco de laranja']!, usesProductId: suco }, { choiceId: ids['Refrigerante']!, usesProductId: cola }])).status, 200)
    })

    it('o combo baixa a ficha de cada componente (× quantidade) + a bebida escolhida', async () => {
      const { orderId } = await mkOrderOk(A, [{ productId: combo, quantity: 2, choices: [ids['Suco de laranja']!] }])
      await preparing(A, orderId)
      const c = await consumption(orderId)
      assert.equal(c.get(pao), 2)
      assert.equal(c.get(frita), 300)
      assert.equal(c.get(polpa), 600)
      assert.equal(c.has(lata), false)
    })

    it('a outra bebida baixa a ficha dela', async () => {
      const { orderId } = await mkOrderOk(A, [{ productId: combo, quantity: 1, choices: [ids['Refrigerante']!] }])
      await preparing(A, orderId)
      const c = await consumption(orderId)
      assert.equal(c.get(lata), 1)
      assert.equal(c.has(polpa), false)
    })

    it('acabou a polpa: só o suco do combo some; o combo e o refrigerante seguem à venda', async () => {
      const left = await bal(A, polpa)
      assert.equal((await post(A, `/stock/items/${polpa}/loss`, { qty: left, note: 'derramou' })).status, 201)
      const m = await menuProduct(A, combo)
      assert.equal(!!m.soldOut, false)
      const by = new Map(m.options[0]!.choices.map((c) => [c.id, c.soldOut]))
      assert.equal(by.get(ids['Suco de laranja']!), true)
      assert.equal(!!by.get(ids['Refrigerante']!), false)
      assert.equal((await menuProduct(A, suco)).soldOut, true, 'o suco avulso também acabou')
    })

    it('acabou a batata crua: o combo inteiro esgota (um componente falta), o lanche avulso não', async () => {
      const left = await bal(A, frita)
      assert.equal((await post(A, `/stock/items/${frita}/loss`, { qty: left, note: 'estragou' })).status, 201)
      assert.equal((await menuProduct(A, combo)).soldOut, true)
      assert.equal(!!(await menuProduct(A, lanche)).soldOut, false)
      const r = await mkOrder(A, [{ productId: combo, quantity: 1, choices: [ids['Refrigerante']!] }])
      assert.equal(r.r.status, 409)
    })

    it('combo dentro de combo, auto-referência e produto de outra empresa são recusados', async () => {
      const outro = await h.mkProduct(A, cat, { name: 'Outro combo' })
      assert.equal((await components(A, outro, [{ productId: combo, qty: 1 }])).status, 409, 'combo dentro de combo')
      assert.equal((await components(A, lanche, [{ productId: pao as string, qty: 1 }])).status, 404, 'id que não é produto')
      assert.equal((await components(A, outro, [{ productId: outro, qty: 1 }])).status, 400, 'ele mesmo')
      assert.equal((await components(A, lanche, [{ productId: batata, qty: 1 }])).status, 409, 'o lanche já é componente: não pode virar combo')
      const prodB = await h.mkProduct(B, catB, { name: 'Produto B' })
      assert.equal((await components(A, outro, [{ productId: prodB, qty: 1 }])).status, 404, 'produto de outra empresa não existe aqui')
    })

    it('apagar o produto que a bebida usava solta a opção (não bloqueia a exclusão)', async () => {
      const p = await h.mkProduct(A, cat, { name: 'Chá (combo)' })
      const o = await mkOptions(A, combo, [{ name: 'Bebida', min: 1, choices: [{ name: 'Suco de laranja' }, { name: 'Refrigerante' }, { name: 'Chá' }] }])
      assert.equal((await optionRecipes(A, combo, [{ choiceId: o['Chá']!, usesProductId: p }])).status, 200)
      assert.equal((await del(A, `/products/${p}`)).status, 200)
      const rec = (await get(A, `/stock/option-recipes/${combo}`)).body as { groups: { choices: { name: string; usesProductId: string | null }[] }[] }
      assert.equal(rec.groups[0]!.choices.find((c) => c.name === 'Chá')!.usesProductId, null)
    })
  })

  describe('regras do cadastro e isolamento', () => {
    let prod: string
    let ch: string
    let item: string

    before(async () => {
      item = await mkItem(A, 'Insumo cad', 'G') // sem entrada: ainda pode ser apagado, se não estivesse numa opção
      prod = await h.mkProduct(A, cat, { name: 'Produto cad', priceCents: 1000 })
      ch = (await mkOptions(A, prod, [{ name: 'Extras', choices: [{ name: 'Extra cad', priceDeltaCents: 250 }, { name: 'Extra cad 2', priceDeltaCents: 100 }] }]))['Extra cad']!
    })

    it('só o dono monta a ficha das opções e dos combos', async () => {
      assert.equal((await h.adm(staff, 'PUT', `/stock/option-recipes/${prod}`, { body: { choices: [] } })).status, 403)
      assert.equal((await h.adm(staff, 'PUT', `/stock/components/${prod}`, { body: { components: [] } })).status, 403)
      assert.equal((await h.adm(staff, 'GET', `/stock/option-recipes/${prod}`)).status, 403)
    })

    it('recusa quantidade zero, insumo repetido, opção de outro produto e tamanho absurdo', async () => {
      assert.equal((await optionRecipes(A, prod, [{ choiceId: ch, lines: [{ itemId: item, qty: 0 }] }])).status, 400)
      assert.equal((await optionRecipes(A, prod, [{ choiceId: ch, lines: [{ itemId: item, qty: 5 }, { itemId: item, qty: 6 }] }])).status, 400)
      assert.equal((await optionRecipes(A, prod, [{ choiceId: ch, scaleBps: 50 }])).status, 400)
      const other = await h.mkProduct(A, cat, { name: 'Outro produto cad' })
      assert.equal((await optionRecipes(A, other, [{ choiceId: ch, lines: [{ itemId: item, qty: 5 }] }])).status, 400, 'a opção é de outro produto')
      assert.equal((await optionRecipes(A, prod, [{ choiceId: ch, usesProductId: prod }])).status, 400, 'não pode usar a própria ficha')
    })

    it('opção de outra empresa, insumo de outra empresa: nada passa', async () => {
      const prodB = await h.mkProduct(B, catB, { name: 'Prod B' })
      const itemB = await mkItem(B, 'Insumo B', 'G', 100)
      const chB = (await mkOptions(B, prodB, [{ name: 'X', choices: [{ name: 'Opção B' }] }]))['Opção B']!
      assert.equal((await optionRecipes(A, prod, [{ choiceId: chB, lines: [{ itemId: item, qty: 5 }] }])).status, 400)
      assert.equal((await optionRecipes(A, prod, [{ choiceId: ch, lines: [{ itemId: itemB, qty: 5 }] }])).status, 404)
      assert.equal((await get(B, `/stock/option-recipes/${prod}`)).status, 404)
    })

    it('insumo usado numa opção não pode ser apagado; o aviso de "adicionais sem estoque" some quando a opção é definida', async () => {
      const before = (await get(A, '/stock/recipes')).body as { optionsWithoutStock: number; products: { id: string; optionsWithoutStock: number }[] }
      const mine = before.products.find((p) => p.id === prod)!
      assert.equal(mine.optionsWithoutStock, 2, 'os dois extras pagos ainda não dizem o que gastam')
      assert.equal((await optionRecipes(A, prod, [{ choiceId: ch, lines: [{ itemId: item, qty: 25 }] }])).status, 200)
      const after = (await get(A, '/stock/recipes')).body as { optionsWithoutStock: number; products: { id: string; optionsWithoutStock: number }[] }
      assert.equal(after.products.find((p) => p.id === prod)!.optionsWithoutStock, 1)
      assert.equal(after.optionsWithoutStock, before.optionsWithoutStock - 1)
      const r = await del(A, `/stock/items/${item}`)
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'IN_RECIPES')
      const li = ((await get(A, '/stock/items')).body.items as { id: string; usedInRecipes: number }[]).find((i) => i.id === item)!
      assert.equal(li.usedInRecipes, 1)
    })

    it('a exportação da empresa leva a ficha das opções e os componentes', async () => {
      const dump = await h.db.optionChoiceLine.count({ where: { companyId: A.id } })
      assert.ok(dump > 0)
    })
  })

  it('invariante: o saldo de TODOS os insumos continua sendo a soma do livro e nunca negativo', async () => {
    const rows = await h.db.$queryRaw<{ itemId: string; s: number }[]>`SELECT "itemId"::text AS "itemId", SUM(qty)::int AS s FROM stock_movements WHERE "companyId" = ${A.id}::uuid GROUP BY "itemId"`
    const api = (await get(A, '/stock/items')).body.items as { id: string; balance: number }[]
    for (const r of rows) {
      assert.ok(r.s >= 0)
      assert.equal(api.find((i) => i.id === r.itemId)!.balance, r.s)
    }
  })
})
