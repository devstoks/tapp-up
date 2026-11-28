/**
 * Testes do ESTOQUE por ficha técnica, de ponta a ponta: HTTP + Postgres de verdade.
 * O que mais importa aqui: o saldo é sempre a soma do livro; a baixa acontece UMA vez por pedido, junto com a mudança do pedido,
 * nunca trava a cozinha, e uma empresa nunca enxerga nem mexe no estoque de outra.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { addDaysYmd, stockForecast, stockStatus } from './lib/stock.js'
import { todayLocal } from './lib/reports.js'
import { lockCompany } from './lib/storageUsage.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('estoque por ficha técnica (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let staff: Co
  let B: Co
  let OFF: Co
  let cat: string
  let cappuccino: string
  let pao: string
  let agua: string // sem ficha técnica
  let n = 0

  const get = (c: Co, path: string) => h.adm(c, 'GET', path)
  const post = (c: Co, path: string, body?: unknown) => h.adm(c, 'POST', path, { body: body ?? {} })
  const put = (c: Co, path: string, body?: unknown) => h.adm(c, 'PUT', path, { body: body ?? {} })
  const patch = (c: Co, path: string, body?: unknown) => h.adm(c, 'PATCH', path, { body: body ?? {} })

  /** Cria um insumo pela API (já com saldo inicial, se pedido). */
  const mkItem = async (c: Co, name: string, unit: 'G' | 'ML' | 'UN', initialQty?: number, minQty = 0) => {
    const r = await post(c, '/stock/items', { name, unit, minQty, ...(initialQty ? { initialQty } : {}) })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body.item.id as string
  }
  const items = async (c: Co) => (await get(c, '/stock/items')).body as { items: { id: string; name: string; balance: number; status: string; active: boolean; usedInRecipes: number; minQty: number }[]; summary: Record<string, number> }
  const bal = async (c: Co, id: string) => (await items(c)).items.find((i) => i.id === id)!.balance
  /** Soma do livro direto no banco: o saldo da API tem que ser exatamente isto. */
  const ledger = async (id: string) => Number((await h.db.$queryRaw<{ s: number }[]>`SELECT COALESCE(SUM(qty),0)::int AS s FROM stock_movements WHERE "itemId" = ${id}::uuid`)[0]!.s)
  const recipe = async (c: Co, productId: string, lines: { itemId: string; qty: number }[]) => {
    const r = await put(c, `/stock/recipes/${productId}`, { lines })
    assert.equal(r.status, 200, JSON.stringify(r.body))
  }
  /** Pedido novo numa mesa nova (celular do cliente). */
  const mkOrder = async (c: Co, lines: [string, number][]) => {
    const t = await h.mkTable(c, String(++n))
    const p = h.phone(c, t.qrCode)
    await p.enter()
    const r = await p.order({ tabId: null, partySize: 1, items: lines.map(([productId, quantity]) => ({ productId, quantity, choices: [] })) })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { orderId: r.body.order.id as string, tabId: r.body.tabId as string }
  }
  const move = (c: Co, orderId: string, status: string) => post(c, `/orders/${orderId}/status`, { status })
  /** Saldo negativo "de antes da regra" (dado antigo): o gatilho do banco impede criar um novo, então ele é desligado só para este lançamento. */
  const legacyNegative = async (companyId: string, itemId: string, qty: number) => {
    await h.db.$executeRawUnsafe('ALTER TABLE stock_movements DISABLE TRIGGER stock_movements_sem_saldo_negativo')
    try { await h.db.stockMovement.create({ data: { companyId, itemId, kind: 'COUNT', qty } }) }
    finally { await h.db.$executeRawUnsafe('ALTER TABLE stock_movements ENABLE TRIGGER stock_movements_sem_saldo_negativo') }
  }
  const consumption = (orderId: string) => h.db.stockMovement.findMany({ where: { orderId, kind: 'CONSUMPTION' }, orderBy: { qty: 'asc' } })

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('estoque-a', { features: ['staff_panel', 'stock'] })
    B = await h.mkCompany('estoque-b', { features: ['staff_panel', 'stock'] })
    OFF = await h.mkCompany('estoque-off', { features: ['staff_panel'] })
    staff = await h.mkStaff(A)
    cat = await h.mkCategory(A)
    cappuccino = await h.mkProduct(A, cat, { name: 'Cappuccino' })
    pao = await h.mkProduct(A, cat, { name: 'Pão de queijo', priceCents: 800 })
    agua = await h.mkProduct(A, cat, { name: 'Água', priceCents: 500 })
  })
  after(async () => { await h.close() })

  it('situação do insumo: negativo, acabou, baixo e ok (a ordem é a gravidade)', () => {
    assert.equal(stockStatus(-1, 100), 'NEGATIVE')
    assert.equal(stockStatus(0, 100), 'OUT')
    assert.equal(stockStatus(0, 0), 'OUT')
    assert.equal(stockStatus(100, 100), 'LOW', 'igual ao mínimo já é baixo')
    assert.equal(stockStatus(101, 100), 'OK')
    assert.equal(stockStatus(1, 0), 'OK', 'sem mínimo definido não há alerta de baixo')
  })

  describe('insumos', () => {
    it('cria com saldo inicial (vira uma entrada no livro) e o saldo é a soma do livro', async () => {
      const id = await mkItem(A, 'Café em grãos', 'G', 5000, 1000)
      assert.equal(await bal(A, id), 5000)
      assert.equal(await ledger(id), 5000)
      const m = await h.db.stockMovement.findMany({ where: { itemId: id } })
      assert.equal(m.length, 1)
      assert.equal(m[0]!.kind, 'ENTRY')
      assert.equal(m[0]!.note, 'Saldo inicial')
      assert.equal(m[0]!.createdByName, 'Dona do Café')
    })

    it('sem saldo inicial começa em zero ("acabou")', async () => {
      const id = await mkItem(A, 'Canela', 'G')
      const row = (await items(A)).items.find((i) => i.id === id)!
      assert.equal(row.balance, 0)
      assert.equal(row.status, 'OUT')
    })

    it('nome repetido (mesmo com maiúscula/minúscula e espaços) é recusado; unidade e quantidades inválidas também', async () => {
      await mkItem(A, 'Leite integral', 'ML')
      assert.equal((await post(A, '/stock/items', { name: 'leite INTEGRAL', unit: 'ML' })).body.code, 'CONFLICT')
      assert.equal((await post(A, '/stock/items', { name: '  Leite integral  ', unit: 'ML' })).status, 409)
      assert.equal((await post(A, '/stock/items', { name: 'X', unit: 'KG' })).status, 400)
      assert.equal((await post(A, '/stock/items', { name: '', unit: 'G' })).status, 400)
      assert.equal((await post(A, '/stock/items', { name: 'Y', unit: 'G', initialQty: 1.5 })).status, 400, 'sem decimais')
      assert.equal((await post(A, '/stock/items', { name: 'Y', unit: 'G', minQty: -1 })).status, 400)
      assert.equal((await post(A, '/stock/items', { name: 'Y'.repeat(61), unit: 'G' })).status, 400)
    })

    it('duas criações simultâneas com o mesmo nome: uma passa, a outra recebe 409 (nunca 500)', async () => {
      const rs = await Promise.all([post(A, '/stock/items', { name: 'Chocolate corrida', unit: 'G' }), post(A, '/stock/items', { name: 'chocolate CORRIDA', unit: 'G' })])
      assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409], JSON.stringify(rs.map((r) => r.body)))
    })

    it('o mesmo nome pode existir em empresas diferentes', async () => {
      await mkItem(A, 'Açúcar', 'G')
      await mkItem(B, 'Açúcar', 'G')
    })

    it('dono edita nome, mínimo e ativo; a unidade NÃO muda; nome já usado é recusado', async () => {
      const id = await mkItem(A, 'Farinha', 'G', 1000)
      const other = await mkItem(A, 'Farinha de trigo', 'G')
      const r = await patch(A, `/stock/items/${id}`, { name: 'Farinha de milho', minQty: 300 })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.item.name, 'Farinha de milho')
      assert.equal(r.body.item.minQty, 300)
      assert.equal(r.body.item.balance, 1000)
      assert.equal((await patch(A, `/stock/items/${id}`, { unit: 'ML' })).status, 400, 'só a unidade: nada para alterar')
      assert.equal((await patch(A, `/stock/items/${other}`, { name: 'FARINHA DE MILHO' })).status, 409)
      assert.equal((await patch(A, `/stock/items/${other}`, { name: 'Farinha de trigo' })).status, 200, 'manter o próprio nome não conflita')
      assert.equal((await patch(A, `/stock/items/${id}`, {})).status, 400)
      assert.equal((await patch(A, `/stock/items/${randomUUID()}`, { minQty: 1 })).status, 404)
      assert.equal((await patch(A, `/stock/items/nao-e-uuid`, { minQty: 1 })).status, 404)
    })

    it('funcionário vê a lista, mas não cadastra, edita nem apaga insumo', async () => {
      const id = await mkItem(A, 'Guardanapo', 'UN', 200)
      assert.equal((await get(staff, '/stock/items')).status, 200)
      assert.ok((await items(staff)).items.some((i) => i.id === id))
      assert.equal((await post(staff, '/stock/items', { name: 'Novo', unit: 'UN' })).status, 403)
      assert.equal((await patch(staff, `/stock/items/${id}`, { minQty: 5 })).status, 403)
      assert.equal((await h.adm(staff, 'DELETE', `/stock/items/${id}`)).status, 403)
    })

    it('resumo conta só insumos ativos e separa baixo, acabou e negativo', async () => {
      const c = await h.mkCompany('estoque-resumo', { features: ['stock'] })
      await mkItem(c, 'ok', 'G', 1000, 100)
      await mkItem(c, 'baixo', 'G', 100, 100)
      await mkItem(c, 'acabou', 'G')
      const neg = await mkItem(c, 'negativo', 'G', 10)
      const desativado = await mkItem(c, 'desativado', 'G')
      await patch(c, `/stock/items/${desativado}`, { active: false })
      await legacyNegative(c.id, neg, -30)
      const s = (await items(c)).summary
      assert.deepEqual(s, { total: 4, low: 1, out: 1, negative: 1, attention: 3, soon: 0 })
    })

    it('apagar: só o que nunca foi usado; com histórico ou em ficha técnica, recusa e manda desativar', async () => {
      const livre = await mkItem(A, 'Cadastrado errado', 'UN')
      assert.equal((await h.adm(A, 'DELETE', `/stock/items/${livre}`)).status, 200)
      assert.equal((await items(A)).items.some((i) => i.id === livre), false)

      const comHistorico = await mkItem(A, 'Com histórico', 'UN', 5)
      const r = await h.adm(A, 'DELETE', `/stock/items/${comHistorico}`)
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'HAS_HISTORY')

      const emFicha = await mkItem(A, 'Em ficha', 'UN')
      const prod = await h.mkProduct(A, cat, { name: `Ficha ${++n}` })
      await recipe(A, prod, [{ itemId: emFicha, qty: 1 }])
      const r2 = await h.adm(A, 'DELETE', `/stock/items/${emFicha}`)
      assert.equal(r2.status, 409)
      assert.equal(r2.body.code, 'IN_RECIPES')
      assert.equal((await h.adm(A, 'DELETE', `/stock/items/${randomUUID()}`)).status, 404)
    })
  })

  describe('entradas e perdas', () => {
    it('entrada soma; perda subtrai e exige motivo; funcionário também lança', async () => {
      const id = await mkItem(A, 'Leite lançamentos', 'ML', 1000)
      const e = await post(staff, `/stock/items/${id}/entry`, { qty: 2000, note: 'Compra do mercado' })
      assert.equal(e.status, 201, JSON.stringify(e.body))
      assert.equal(e.body.item.balance, 3000)
      assert.equal((await post(staff, `/stock/items/${id}/loss`, { qty: 500 })).status, 400, 'perda sem motivo')
      assert.equal((await post(staff, `/stock/items/${id}/loss`, { qty: 500, note: '   ' })).status, 400, 'motivo só com espaços')
      const l = await post(staff, `/stock/items/${id}/loss`, { qty: 500, note: 'Venceu' })
      assert.equal(l.status, 201, JSON.stringify(l.body))
      assert.equal(l.body.item.balance, 2500)
      assert.equal(await bal(A, id), 2500)
      assert.equal(await ledger(id), 2500)
      const last = await h.db.stockMovement.findFirstOrThrow({ where: { itemId: id, kind: 'LOSS' } })
      assert.equal(last.qty, -500)
      assert.equal(last.note, 'Venceu')
      assert.equal(last.createdByName, 'Caio Caixa')
    })

    it('quantidade precisa ser inteira e maior que zero', async () => {
      const id = await mkItem(A, 'Qtd inválida', 'G', 100)
      for (const qty of [0, -5, 1.5, '10', null]) {
        assert.equal((await post(A, `/stock/items/${id}/entry`, { qty })).status, 400, `entrada ${JSON.stringify(qty)}`)
        assert.equal((await post(A, `/stock/items/${id}/loss`, { qty, note: 'x' })).status, 400, `perda ${JSON.stringify(qty)}`)
      }
      assert.equal((await post(A, `/stock/items/${id}/entry`, { qty: 2_000_000_000 })).status, 400)
      assert.equal(await bal(A, id), 100)
    })

    it('perda maior que o saldo é recusada (diz quanto há); o saldo nunca fica negativo por lançamento manual', async () => {
      const id = await mkItem(A, 'Perda grande', 'G', 800)
      const r = await post(A, `/stock/items/${id}/loss`, { qty: 801, note: 'x' })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'INSUFFICIENT')
      assert.equal(r.body.balance, 800)
      assert.match(r.body.error, /800 g/)
      assert.equal((await post(A, `/stock/items/${id}/loss`, { qty: 800, note: 'tudo' })).status, 201, 'exatamente o saldo pode')
      assert.equal(await bal(A, id), 0)
    })

    it('muitas perdas ao mesmo tempo que juntas passam do saldo: entram só as que cabem, o saldo nunca fica negativo', async () => {
      const id = await mkItem(A, 'Corrida de perdas', 'G', 100)
      const rs = await Promise.all(Array.from({ length: 14 }, (_, i) => post(i % 2 ? A : staff, `/stock/items/${id}/loss`, { qty: 30, note: `perda ${i}` })))
      assert.equal(rs.filter((r) => r.status === 201).length, 3, JSON.stringify(rs.map((r) => r.status)))
      assert.equal(rs.filter((r) => r.status === 409).length, 11)
      assert.equal(await bal(A, id), 10)
      assert.equal(await ledger(id), 10)
    })

    it('insumo desativado não recebe lançamento; outro tenant e id estranho dão 404', async () => {
      const id = await mkItem(A, 'Desativar lançamentos', 'G', 100)
      await patch(A, `/stock/items/${id}`, { active: false })
      const r = await post(A, `/stock/items/${id}/entry`, { qty: 10 })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'ITEM_INACTIVE')
      const idB = await mkItem(B, 'Do B lançamentos', 'G', 100)
      assert.equal((await post(A, `/stock/items/${idB}/entry`, { qty: 10 })).status, 404)
      assert.equal((await post(A, `/stock/items/${randomUUID()}/loss`, { qty: 1, note: 'x' })).status, 404)
      assert.equal(await bal(B, idB), 100)
    })
  })

  describe('trava da empresa (lockCompany)', () => {
    /**
     * Prova DETERMINÍSTICA de que a rota espera a trava: o teste segura a trava da empresa, dispara a chamada, confirma que ela
     * ficou parada, solta a trava e confirma que a chamada termina. (Disputar duas requisições "na sorte" quase nunca perde o
     * timing no teste, então não prova nada; esta prova se uma rota esqueceu de pedir a trava.)
     */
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

    it('entrada, perda, contagem, cadastro, exclusão e a baixa do pedido esperam a trava (e terminam quando ela é solta)', async () => {
      const id = await mkItem(A, 'Trava', 'G', 1000)
      const apagavel = await mkItem(A, 'Trava apagável', 'G')
      const prod = await h.mkProduct(A, cat, { name: `Trava ${++n}` })
      await recipe(A, prod, [{ itemId: id, qty: 10 }])
      const { orderId } = await mkOrder(A, [[prod, 1]])
      const cases: [string, () => Promise<{ status: number; body: any }>, number][] = [
        ['entrada', () => post(A, `/stock/items/${id}/entry`, { qty: 5 }), 201],
        ['perda', () => post(staff, `/stock/items/${id}/loss`, { qty: 5, note: 'x' }), 201],
        ['contagem', () => post(A, '/stock/count', { lines: [{ itemId: id, counted: 500 }] }), 201],
        ['cadastro', () => post(A, '/stock/items', { name: 'Trava nova', unit: 'G' }), 201],
        ['exclusão', () => h.adm(A, 'DELETE', `/stock/items/${apagavel}`), 200],
        ['baixa do pedido', () => move(A, orderId, 'PREPARING'), 200],
      ]
      for (const [nome, call, ok] of cases) {
        const r = await waitsForLock(A.id, call)
        assert.equal(r.status, ok, `${nome}: ${JSON.stringify(r.body)}`)
      }
    })

    it('a trava é POR empresa: segurar a da empresa A não segura as rotas da empresa B', async () => {
      const idB = await mkItem(B, 'Trava B', 'G', 10)
      let release!: () => void
      const gate = new Promise<void>((r) => { release = r })
      let locked!: () => void
      const got = new Promise<void>((r) => { locked = r })
      const holder = h.db.$transaction(async (tx) => { await lockCompany(tx, A.id); locked(); await gate }, { timeout: 20_000 })
      await got
      try {
        const r = await Promise.race([post(B, `/stock/items/${idB}/entry`, { qty: 1 }), new Promise<null>((ok) => setTimeout(() => ok(null), 3000))])
        assert.ok(r && r.status === 201, 'a empresa B não pode esperar pela A')
      } finally {
        release()
        await holder
      }
    })
  })

  describe('ficha técnica', () => {
    it('dono monta a ficha; ela volta na listagem; o que não vem na lista sai; funcionário não mexe', async () => {
      const cafe = await mkItem(A, 'Café ficha', 'G', 1000)
      const leite = await mkItem(A, 'Leite ficha', 'ML', 1000)
      const prod = await h.mkProduct(A, cat, { name: `Latte ${++n}` })
      assert.equal((await put(staff, `/stock/recipes/${prod}`, { lines: [{ itemId: cafe, qty: 18 }] })).status, 403)
      assert.equal((await get(staff, '/stock/recipes')).status, 403)

      await recipe(A, prod, [{ itemId: cafe, qty: 18 }, { itemId: leite, qty: 180 }])
      const find = async () => (await get(A, '/stock/recipes')).body.products.find((p: any) => p.id === prod)
      const p1 = await find()
      assert.deepEqual(p1.lines.map((l: any) => [l.itemName, l.unit, l.qty]), [['Café ficha', 'G', 18], ['Leite ficha', 'ML', 180]], 'sempre em ordem alfabética do insumo')

      await recipe(A, prod, [{ itemId: cafe, qty: 20 }]) // muda a quantidade e tira o leite
      const p2 = await find()
      assert.deepEqual(p2.lines.map((l: any) => [l.itemName, l.qty]), [['Café ficha', 20]])
      await recipe(A, prod, []) // ficha vazia = produto sem ficha
      assert.equal((await find()).lines.length, 0)
    })

    it('a ficha de UM produto (é o que o cadastro do produto abre): ordem estável, vazia quando não há, 404 de outro produto, só o dono', async () => {
      const cafe = await mkItem(A, 'Café uma ficha', 'G', 1000)
      const leite = await mkItem(A, 'Leite uma ficha', 'ML', 1000)
      const prod = await h.mkProduct(A, cat, { name: `Mocha ${++n}` })
      const one = (c: Co, id: string) => get(c, `/stock/recipes/${id}`)
      assert.deepEqual((await one(A, prod)).body.lines, [], 'sem ficha: lista vazia')
      await recipe(A, prod, [{ itemId: leite, qty: 150 }, { itemId: cafe, qty: 18 }])
      const r = await one(A, prod)
      assert.equal(r.status, 200)
      assert.deepEqual(r.body.lines.map((l: any) => [l.itemName, l.unit, l.itemActive, l.qty]), [['Café uma ficha', 'G', true, 18], ['Leite uma ficha', 'ML', true, 150]])
      assert.equal((await one(staff, prod)).status, 403)
      assert.equal((await one(A, randomUUID())).status, 404)
      const other = await h.mkProduct(B, await h.mkCategory(B), { name: 'De outra empresa' })
      assert.equal((await one(A, other)).status, 404, 'produto de outra empresa não existe para esta')
    })

    it('mostra quantos produtos ATIVOS ainda estão sem ficha (os que não baixam estoque)', async () => {
      const c = await h.mkCompany('estoque-semficha', { features: ['stock'] })
      const k = await h.mkCategory(c)
      const p1 = await h.mkProduct(c, k, { name: 'Um' })
      await h.mkProduct(c, k, { name: 'Dois' })
      const inativo = await h.mkProduct(c, k, { name: 'Três' })
      await h.adm(c, 'PATCH', `/products/${inativo}`, { body: { active: false } })
      const ins = await mkItem(c, 'Insumo', 'G')
      assert.equal((await get(c, '/stock/recipes')).body.withoutRecipe, 2)
      await recipe(c, p1, [{ itemId: ins, qty: 5 }])
      assert.equal((await get(c, '/stock/recipes')).body.withoutRecipe, 1)
    })

    it('recusa insumo repetido, quantidade inválida, insumo/produto de outra empresa e ficha enorme', async () => {
      const ins = await mkItem(A, 'Ficha valida', 'G')
      const prod = await h.mkProduct(A, cat, { name: `Ficha inv ${++n}` })
      assert.equal((await put(A, `/stock/recipes/${prod}`, { lines: [{ itemId: ins, qty: 1 }, { itemId: ins, qty: 2 }] })).status, 400)
      for (const qty of [0, -1, 1.5, 1_000_001]) assert.equal((await put(A, `/stock/recipes/${prod}`, { lines: [{ itemId: ins, qty }] })).status, 400, `qty ${qty}`)
      assert.equal((await put(A, `/stock/recipes/${prod}`, { lines: [{ itemId: randomUUID(), qty: 1 }] })).status, 404)
      const insB = await mkItem(B, 'Ficha do B', 'G')
      assert.equal((await put(A, `/stock/recipes/${prod}`, { lines: [{ itemId: insB, qty: 1 }] })).status, 404, 'insumo de outra empresa')
      const catB = await h.mkCategory(B, `Cat B ${++n}`)
      const prodB = await h.mkProduct(B, catB, { name: 'Do B' })
      assert.equal((await put(A, `/stock/recipes/${prodB}`, { lines: [{ itemId: ins, qty: 1 }] })).status, 404, 'produto de outra empresa')
      assert.equal((await put(A, `/stock/recipes/${randomUUID()}`, { lines: [] })).status, 404)
      const many = await Promise.all(Array.from({ length: 31 }, (_, i) => mkItem(A, `Muitos ${prod.slice(0, 4)} ${i}`, 'G')))
      assert.equal((await put(A, `/stock/recipes/${prod}`, { lines: many.map((itemId) => ({ itemId, qty: 1 })) })).status, 400, 'mais de 30 insumos')
    })

    it('insumo desativado não entra numa ficha nova, mas quem já estava nela pode continuar', async () => {
      const velho = await mkItem(A, 'Vai desativar', 'G', 100)
      const prod = await h.mkProduct(A, cat, { name: `Ficha desat ${++n}` })
      await recipe(A, prod, [{ itemId: velho, qty: 5 }])
      await patch(A, `/stock/items/${velho}`, { active: false })
      await recipe(A, prod, [{ itemId: velho, qty: 6 }]) // já estava: pode ajustar
      const outro = await mkItem(A, 'Outro desativado', 'G')
      await patch(A, `/stock/items/${outro}`, { active: false })
      const r = await put(A, `/stock/recipes/${prod}`, { lines: [{ itemId: velho, qty: 6 }, { itemId: outro, qty: 1 }] })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'ITEM_INACTIVE')
    })

    it('apagar o produto leva a ficha junto', async () => {
      const ins = await mkItem(A, 'Ficha cascata', 'G')
      const prod = await h.mkProduct(A, cat, { name: `Apagável ${++n}` })
      await recipe(A, prod, [{ itemId: ins, qty: 3 }])
      assert.equal(await h.db.recipeLine.count({ where: { productId: prod } }), 1)
      assert.equal((await h.adm(A, 'DELETE', `/products/${prod}`)).status, 200)
      assert.equal(await h.db.recipeLine.count({ where: { productId: prod } }), 0)
      assert.equal((await items(A)).items.find((i) => i.id === ins)!.usedInRecipes, 0)
    })
  })

  describe('baixa automática', () => {
    let cafe: string
    let leite: string
    let copo: string

    before(async () => {
      cafe = await mkItem(A, 'Café baixa', 'G', 10_000)
      leite = await mkItem(A, 'Leite baixa', 'ML', 10_000)
      copo = await mkItem(A, 'Copo baixa', 'UN', 100)
      await recipe(A, cappuccino, [{ itemId: cafe, qty: 18 }, { itemId: leite, qty: 180 }, { itemId: copo, qty: 1 }])
      await recipe(A, pao, [{ itemId: copo, qty: 1 }]) // dividem o mesmo insumo (copo/embalagem)
    })

    it('baixa só quando a cozinha começa a preparar: Recebido não baixa, Preparando baixa quantidade × ficha', async () => {
      const b = { cafe: await bal(A, cafe), leite: await bal(A, leite), copo: await bal(A, copo) }
      const { orderId } = await mkOrder(A, [[cappuccino, 2]])
      assert.equal(await bal(A, cafe), b.cafe, 'pedido recebido ainda não baixou')
      const r = await move(A, orderId, 'PREPARING')
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.order.status, 'PREPARING')
      assert.equal(await bal(A, cafe), b.cafe - 36)
      assert.equal(await bal(A, leite), b.leite - 360)
      assert.equal(await bal(A, copo), b.copo - 2)
      const rows = await consumption(orderId)
      assert.equal(rows.length, 3)
      assert.ok(rows.every((x) => x.qty < 0 && x.orderId === orderId && x.createdByName === 'Dona do Café'))
    })

    it('dois produtos que usam o mesmo insumo viram UMA baixa por insumo; produto sem ficha não baixa nada', async () => {
      const b = await bal(A, copo)
      const { orderId } = await mkOrder(A, [[cappuccino, 1], [pao, 3], [agua, 2]])
      assert.equal((await move(A, orderId, 'PREPARING')).status, 200)
      const rows = await consumption(orderId)
      assert.equal(rows.length, 3, 'café, leite e copo; nada da água')
      assert.equal(rows.find((x) => x.itemId === copo)!.qty, -4, '1 do cappuccino + 3 do pão')
      assert.equal(await bal(A, copo), b - 4)
    })

    it('pedido só com produto sem ficha: avança normalmente e não grava nada no livro', async () => {
      const { orderId } = await mkOrder(A, [[agua, 1]])
      assert.equal((await move(A, orderId, 'PREPARING')).status, 200)
      assert.equal((await consumption(orderId)).length, 0)
    })

    it('pular direto de Recebido para Entregue também baixa (um café simples não passa por Preparando)', async () => {
      const b = await bal(A, cafe)
      const { orderId } = await mkOrder(A, [[cappuccino, 1]])
      assert.equal((await move(A, orderId, 'DELIVERED')).status, 200)
      assert.equal(await bal(A, cafe), b - 18)
    })

    it('avançar de novo (Pronto, Entregue) ou voltar e avançar não baixa em dobro', async () => {
      const b = await bal(A, cafe)
      const { orderId } = await mkOrder(A, [[cappuccino, 1]])
      await move(A, orderId, 'PREPARING')
      assert.equal(await bal(A, cafe), b - 18)
      await move(A, orderId, 'READY')
      await move(A, orderId, 'DELIVERED')
      assert.equal(await bal(A, cafe), b - 18, 'seguir em frente não baixa de novo')

      const { orderId: o2 } = await mkOrder(A, [[cappuccino, 1]])
      await move(A, o2, 'PREPARING')
      assert.equal((await move(A, o2, 'RECEIVED')).status, 200, 'toque errado: volta um passo')
      assert.equal((await move(A, o2, 'PREPARING')).status, 200)
      assert.equal(await bal(A, cafe), b - 36, 'dois pedidos = duas baixas, não quatro')
      assert.equal((await consumption(o2)).length, 3)
    })

    it('cancelar ANTES de preparar: nada foi baixado, nada a devolver', async () => {
      const b = await bal(A, cafe)
      const { orderId } = await mkOrder(A, [[cappuccino, 1]])
      assert.equal((await post(A, `/orders/${orderId}/cancel`, { reason: 'Cliente desistiu' })).status, 200)
      assert.equal(await bal(A, cafe), b)
      assert.equal((await consumption(orderId)).length, 0)
    })

    it('cancelar DEPOIS de preparar: o gasto fica no livro (a comida foi feita) e aparece no histórico', async () => {
      const b = await bal(A, cafe)
      const { orderId } = await mkOrder(A, [[cappuccino, 1]])
      await move(A, orderId, 'PREPARING')
      assert.equal((await post(A, `/orders/${orderId}/cancel`, { reason: 'Caiu no chão' })).status, 200)
      assert.equal(await bal(A, cafe), b - 18, 'o estoque não volta sozinho')
      const h1 = (await get(A, `/stock/movements?itemId=${cafe}&kind=CONSUMPTION&limit=1`)).body.movements[0]
      assert.equal(h1.qty, -18)
      assert.equal(typeof h1.orderNumber, 'number')
    })

    it('baixa nunca negativa: se o estoque diminuiu depois do pedido entrar na fila, baixa só o que há, avisa e a cozinha não trava', async () => {
      const c = await h.mkCompany('estoque-parcial', { features: ['staff_panel', 'stock'] })
      const k = await h.mkCategory(c)
      const prod = await h.mkProduct(c, k, { name: 'Café' })
      const ins = await mkItem(c, 'Grão', 'G', 100, 5)
      await recipe(c, prod, [{ itemId: ins, qty: 18 }])
      const { orderId } = await mkOrder(c, [[prod, 5]]) // 90 g: cabe nos 100 g
      // o dono conta de novo e encontra bem menos (derramou, errou o lançamento…): sobram 30 g
      assert.equal((await post(c, '/stock/count', { lines: [{ itemId: ins, counted: 30 }] })).status, 201)
      const r = await move(c, orderId, 'PREPARING')
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.order.status, 'PREPARING', 'a cozinha não trava')
      assert.match(r.body.stockWarning, /faltaram 60 g de Grão/)
      const row = (await items(c)).items.find((i) => i.id === ins)!
      assert.equal(row.balance, 0, 'baixou só os 30 g que havia')
      assert.equal(row.status, 'OUT')
      const [mv] = await consumption(orderId)
      assert.equal(mv!.qty, -30)
      assert.match(mv!.note ?? '', /Baixa parcial: faltaram 60 g/)
      assert.equal(await ledger(ins), 0)
    })

    it('baixa com saldo zero grava um lançamento de 0 (prova que o pedido já foi baixado) e não baixa de novo depois', async () => {
      const c = await h.mkCompany('estoque-zero', { features: ['staff_panel', 'stock'] })
      const k = await h.mkCategory(c)
      const prod = await h.mkProduct(c, k, { name: 'Café' })
      const ins = await mkItem(c, 'Grão', 'G', 20)
      await recipe(c, prod, [{ itemId: ins, qty: 18 }])
      const { orderId } = await mkOrder(c, [[prod, 1]])
      assert.equal((await post(c, '/stock/count', { lines: [{ itemId: ins, counted: 0 }] })).status, 201)
      assert.equal((await move(c, orderId, 'PREPARING')).status, 200)
      const rows = await consumption(orderId)
      assert.equal(rows.length, 1)
      assert.equal(rows[0]!.qty, 0)
      // volta um passo e avança de novo, com estoque novo: continua baixado uma vez só
      await post(c, `/stock/items/${ins}/entry`, { qty: 500 })
      assert.equal((await move(c, orderId, 'RECEIVED')).status, 200)
      assert.equal((await move(c, orderId, 'PREPARING')).status, 200)
      assert.equal((await consumption(orderId)).length, 1)
      assert.equal(await bal(c, ins), 500)
    })

    it('mudança do pedido e baixa são uma coisa só: se a baixa falhar, o pedido não muda', async () => {
      const c = await h.mkCompany('estoque-atomico', { features: ['staff_panel', 'stock'] })
      const k = await h.mkCategory(c)
      const prod = await h.mkProduct(c, k, { name: 'Atômico' })
      const ins = await mkItem(c, 'Insumo atômico', 'G', 100)
      await recipe(c, prod, [{ itemId: ins, qty: 10 }])
      const { orderId } = await mkOrder(c, [[prod, 1]])
      // Sabotagem: uma regra nova no banco (só para linhas NOVAS) que a baixa deste pedido (−10) vai violar.
      // A baixa falha no meio da transação; o pedido, que já tinha sido atualizado ali dentro, tem que voltar atrás junto.
      await h.db.$executeRawUnsafe(`ALTER TABLE stock_movements ADD CONSTRAINT teste_falha CHECK (qty > -5) NOT VALID`)
      try {
        const r = await move(c, orderId, 'PREPARING')
        assert.equal(r.status, 500, 'a baixa quebrou a regra de teste')
        const o = await h.db.order.findUniqueOrThrow({ where: { id: orderId } })
        assert.equal(o.status, 'RECEIVED', 'o pedido NÃO mudou de estado')
        assert.equal(o.preparingAt, null)
        assert.equal(await bal(c, ins), 100, 'o saldo não mexeu')
      } finally {
        await h.db.$executeRawUnsafe(`ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS teste_falha`)
      }
      assert.equal((await move(c, orderId, 'PREPARING')).status, 200, 'sem a sabotagem, passa')
      assert.equal(await bal(c, ins), 90)
    })

    it('o mesmo pedido movido por duas telas ao mesmo tempo: uma vence (200), a outra leva 409, e a baixa é única', async () => {
      const b = await bal(A, cafe)
      const { orderId } = await mkOrder(A, [[cappuccino, 1]])
      const rs = await Promise.all([move(A, orderId, 'PREPARING'), move(staff, orderId, 'PREPARING'), move(A, orderId, 'PREPARING')])
      const codes = rs.map((r) => r.status).sort()
      assert.deepEqual(codes, [200, 409, 409], JSON.stringify(rs.map((r) => r.body)))
      assert.equal((await consumption(orderId)).length, 3)
      assert.equal(await bal(A, cafe), b - 18)
    })

    it('vários pedidos preparados ao mesmo tempo: o saldo final é exatamente a soma (nada se perde na corrida)', async () => {
      const c = await h.mkCompany('estoque-corrida', { features: ['staff_panel', 'stock'] })
      const k = await h.mkCategory(c)
      const prod = await h.mkProduct(c, k, { name: 'Corrida' })
      const ins = await mkItem(c, 'Insumo corrida', 'G', 10_000)
      await recipe(c, prod, [{ itemId: ins, qty: 7 }])
      const os = await Promise.all(Array.from({ length: 8 }, (_, i) => mkOrder(c, [[prod, i + 1]])))
      const rs = await Promise.all(os.map((o) => move(c, o.orderId, 'PREPARING')))
      assert.ok(rs.every((r) => r.status === 200), JSON.stringify(rs.map((r) => r.body)))
      const gasto = 7 * (1 + 2 + 3 + 4 + 5 + 6 + 7 + 8)
      assert.equal(await bal(c, ins), 10_000 - gasto)
      assert.equal(await ledger(ins), 10_000 - gasto)
    })

    it('muda a ficha DEPOIS da baixa: o que já saiu do estoque não é reescrito; o próximo pedido usa a ficha nova', async () => {
      const c = await h.mkCompany('estoque-ficha-muda', { features: ['staff_panel', 'stock'] })
      const k = await h.mkCategory(c)
      const prod = await h.mkProduct(c, k, { name: 'Muda' })
      const ins = await mkItem(c, 'Insumo muda', 'G', 1000)
      await recipe(c, prod, [{ itemId: ins, qty: 10 }])
      const o1 = await mkOrder(c, [[prod, 1]])
      await move(c, o1.orderId, 'PREPARING')
      await recipe(c, prod, [{ itemId: ins, qty: 25 }])
      assert.equal(await bal(c, ins), 990, 'baixa antiga intacta')
      const o2 = await mkOrder(c, [[prod, 1]])
      await move(c, o2.orderId, 'PREPARING')
      assert.equal(await bal(c, ins), 965)
    })

    it('produto apagado depois do pedido: o item do pedido fica sem ficha e simplesmente não baixa', async () => {
      const c = await h.mkCompany('estoque-prod-apagado', { features: ['staff_panel', 'stock'] })
      const k = await h.mkCategory(c)
      const prod = await h.mkProduct(c, k, { name: 'Sumiu' })
      const ins = await mkItem(c, 'Insumo sumiu', 'G', 100)
      await recipe(c, prod, [{ itemId: ins, qty: 10 }])
      const o = await mkOrder(c, [[prod, 1]])
      await h.adm(c, 'DELETE', `/products/${prod}`)
      assert.equal((await move(c, o.orderId, 'PREPARING')).status, 200)
      assert.equal(await bal(c, ins), 100)
    })

    it('avisa as telas ao vivo (stock.updated) quando a baixa acontece', async () => {
      const s = await h.openStream(A)
      try {
        const { orderId } = await mkOrder(A, [[cappuccino, 1]])
        await move(A, orderId, 'PREPARING')
        const ev = await s.waitFor((e) => e.data?.type === 'stock.updated')
        assert.equal(ev.event, 'change')
      } finally {
        s.close()
      }
    })

    it('empresa SEM o módulo: o pedido segue normalmente e nada é gravado no livro, mesmo com ficha no banco', async () => {
      const k = await h.mkCategory(OFF)
      const prod = await h.mkProduct(OFF, k, { name: 'Sem módulo' })
      const ins = await h.db.stockItem.create({ data: { companyId: OFF.id, name: 'Escondido', unit: 'G' } })
      await h.db.recipeLine.create({ data: { companyId: OFF.id, productId: prod, itemId: ins.id, qty: 10 } })
      const { orderId } = await mkOrder(OFF, [[prod, 1]])
      assert.equal((await move(OFF, orderId, 'PREPARING')).status, 200)
      assert.equal(await h.db.stockMovement.count({ where: { companyId: OFF.id } }), 0)
      for (const path of ['/stock/items', '/stock/recipes', '/stock/movements']) {
        const r = await get(OFF, path)
        assert.equal(r.status, 404, path)
        assert.equal(r.body.code, 'FEATURE_OFF')
      }
      assert.equal((await post(OFF, '/stock/items', { name: 'X', unit: 'G' })).status, 404)
      assert.equal((await post(OFF, '/stock/count', { lines: [{ itemId: ins.id, counted: 1 }] })).status, 404)
    })
  })

  describe('contagem de inventário', () => {
    it('o dono informa o que contou e o saldo passa a ser exatamente isso; a diferença fica registrada', async () => {
      const a = await mkItem(A, 'Contagem A', 'G', 1000)
      const b = await mkItem(A, 'Contagem B', 'G', 500)
      const c = await mkItem(A, 'Contagem C', 'UN', 10)
      const r = await post(A, '/stock/count', { lines: [{ itemId: a, counted: 900 }, { itemId: b, counted: 650 }, { itemId: c, counted: 10 }], note: 'Inventário de domingo' })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.equal(r.body.changed, 2)
      const by = Object.fromEntries(r.body.results.map((x: any) => [x.name, x]))
      assert.deepEqual([by['Contagem A'].before, by['Contagem A'].counted, by['Contagem A'].delta], [1000, 900, -100])
      assert.deepEqual([by['Contagem B'].before, by['Contagem B'].counted, by['Contagem B'].delta], [500, 650, 150])
      assert.equal(by['Contagem C'].delta, 0)
      assert.equal(await bal(A, a), 900)
      assert.equal(await bal(A, b), 650)
      assert.equal(await bal(A, c), 10)
      assert.equal(await ledger(a), 900)
      const mov = await h.db.stockMovement.findMany({ where: { itemId: c, kind: 'COUNT' } })
      assert.equal(mov.length, 1, 'mesmo sem diferença, a contagem fica registrada')
      assert.equal(mov[0]!.qty, 0)
      assert.equal(mov[0]!.note, 'Inventário de domingo')
    })

    it('corrige um saldo negativo antigo (de antes da regra de nunca negativar): a contagem do dono acerta', async () => {
      const id = await mkItem(A, 'Contagem negativo', 'G', 10)
      await legacyNegative(A.id, id, -40)
      assert.equal(await bal(A, id), -30)
      await post(A, '/stock/count', { lines: [{ itemId: id, counted: 250 }] })
      assert.equal(await bal(A, id), 250)
    })

    it('só o dono conta; recusa lista vazia, repetido, negativo, decimal, desativado e de outra empresa', async () => {
      const a = await mkItem(A, 'Contagem regras', 'G', 100)
      assert.equal((await post(staff, '/stock/count', { lines: [{ itemId: a, counted: 1 }] })).status, 403)
      assert.equal((await post(A, '/stock/count', { lines: [] })).status, 400)
      assert.equal((await post(A, '/stock/count', { lines: [{ itemId: a, counted: 1 }, { itemId: a, counted: 2 }] })).status, 400)
      assert.equal((await post(A, '/stock/count', { lines: [{ itemId: a, counted: -1 }] })).status, 400)
      assert.equal((await post(A, '/stock/count', { lines: [{ itemId: a, counted: 1.5 }] })).status, 400)
      assert.equal((await post(A, '/stock/count', { lines: [{ itemId: randomUUID(), counted: 1 }] })).status, 404)
      const idB = await mkItem(B, 'Contagem do B', 'G', 100)
      assert.equal((await post(A, '/stock/count', { lines: [{ itemId: idB, counted: 1 }] })).status, 404)
      const off = await mkItem(A, 'Contagem inativo', 'G', 100)
      await patch(A, `/stock/items/${off}`, { active: false })
      const r = await post(A, '/stock/count', { lines: [{ itemId: a, counted: 1 }, { itemId: off, counted: 1 }] })
      assert.equal(r.status, 409)
      assert.equal(await bal(A, a), 100, 'a contagem é tudo-ou-nada: nada foi gravado')
      assert.equal(await bal(B, idB), 100)
    })
  })

  describe('histórico (livro)', () => {
    it('lista do mais recente para o mais antigo, com nome do insumo, quem lançou e número do pedido; filtra e pagina', async () => {
      const c = await h.mkCompany('estoque-historico', { features: ['staff_panel', 'stock'] })
      const k = await h.mkCategory(c)
      const prod = await h.mkProduct(c, k, { name: 'Hist' })
      const s = await h.mkStaff(c, 'Bia Balcão')
      const ins = await mkItem(c, 'Insumo hist', 'G', 1000)
      const outro = await mkItem(c, 'Outro hist', 'G', 50)
      await recipe(c, prod, [{ itemId: ins, qty: 10 }])
      await post(s, `/stock/items/${ins}/entry`, { qty: 500, note: 'Compra' })
      await post(s, `/stock/items/${ins}/loss`, { qty: 20, note: 'Derramou' })
      const o = await mkOrder(c, [[prod, 2]])
      await move(c, o.orderId, 'PREPARING')

      const all = (await get(c, `/stock/movements?itemId=${ins}`)).body
      assert.equal(all.total, 4)
      assert.deepEqual(all.movements.map((m: any) => m.kind), ['CONSUMPTION', 'LOSS', 'ENTRY', 'ENTRY'])
      assert.equal(all.movements[0].qty, -20)
      assert.equal(all.movements[0].itemName, 'Insumo hist')
      assert.equal(all.movements[0].unit, 'G')
      assert.equal(all.movements[0].orderNumber, 1)
      assert.equal(all.movements[1].createdByName, 'Bia Balcão')
      assert.equal(all.movements[1].note, 'Derramou')
      assert.equal(all.movements[3].note, 'Saldo inicial')

      assert.equal((await get(c, '/stock/movements')).body.total, 5, 'inclui o outro insumo')
      assert.deepEqual((await get(c, `/stock/movements?itemId=${outro}`)).body.movements.map((m: any) => m.itemName), ['Outro hist'])
      assert.deepEqual((await get(c, '/stock/movements?kind=LOSS')).body.movements.map((m: any) => m.kind), ['LOSS'])
      const page1 = (await get(c, `/stock/movements?itemId=${ins}&limit=2`)).body
      const page2 = (await get(c, `/stock/movements?itemId=${ins}&limit=2&offset=2`)).body
      assert.deepEqual([...page1.movements, ...page2.movements].map((m: any) => m.id), all.movements.map((m: any) => m.id))
      assert.equal((await get(c, '/stock/movements?limit=0')).status, 400)
      assert.equal((await get(c, '/stock/movements?limit=500')).status, 400)
      assert.equal((await get(c, '/stock/movements?kind=OUTRO')).status, 400)
      assert.equal((await get(s, '/stock/movements')).status, 200, 'funcionário também lê o histórico')
    })
  })

  describe('isolamento entre empresas', () => {
    it('uma empresa não vê, edita, lança, conta nem apaga o estoque da outra', async () => {
      const idB = await mkItem(B, 'Segredo do B', 'G', 777)
      assert.equal((await items(A)).items.some((i) => i.id === idB), false)
      assert.equal((await get(A, `/stock/movements?itemId=${idB}`)).body.total, 0)
      assert.equal((await patch(A, `/stock/items/${idB}`, { name: 'Invadido' })).status, 404)
      assert.equal((await h.adm(A, 'DELETE', `/stock/items/${idB}`)).status, 404)
      assert.equal((await post(A, `/stock/items/${idB}/entry`, { qty: 1 })).status, 404)
      assert.equal((await items(B)).items.find((i) => i.id === idB)!.name, 'Segredo do B')
      assert.equal(await bal(B, idB), 777)
    })

    it('a baixa do pedido de uma empresa só mexe no estoque dela', async () => {
      const kB = await h.mkCategory(B, `Cat B ${++n}`)
      const prodB = await h.mkProduct(B, kB, { name: 'Cappuccino do B' })
      const insB = await mkItem(B, 'Café do B baixa', 'G', 1000)
      await recipe(B, prodB, [{ itemId: insB, qty: 50 }])
      const cafeA = (await items(A)).items.find((i) => i.name === 'Café baixa')!.id
      const before = await bal(A, cafeA)
      const { orderId } = await mkOrder(B, [[prodB, 2]])
      await move(B, orderId, 'PREPARING')
      assert.equal(await bal(B, insB), 900)
      assert.equal(await bal(A, cafeA), before)
    })
  })

  describe('o livro é de verdade intocável (banco)', () => {
    let itemId: string
    let movId: string
    before(async () => {
      itemId = await mkItem(A, 'Livro imutável', 'G', 100)
      movId = (await h.db.stockMovement.findFirstOrThrow({ where: { itemId } })).id
    })

    it('UPDATE, DELETE e TRUNCATE no livro são barrados pelo banco', async () => {
      await assert.rejects(() => h.db.stockMovement.update({ where: { id: movId }, data: { qty: 999 } }), /somente de inserção/)
      await assert.rejects(() => h.db.stockMovement.delete({ where: { id: movId } }), /somente de inserção/)
      await assert.rejects(() => h.db.stockMovement.deleteMany({ where: { itemId } }), /somente de inserção/)
      await assert.rejects(() => h.db.$executeRawUnsafe('TRUNCATE stock_movements'), /somente de inserção/)
      assert.equal(await ledger(itemId), 100)
    })

    it('regras do banco: sinal por tipo, baixa só com pedido, perda só com motivo, uma baixa por pedido e insumo', async () => {
      const mk = (data: Record<string, unknown>) => h.db.stockMovement.create({ data: { companyId: A.id, itemId, ...data } as never })
      await assert.rejects(() => mk({ kind: 'ENTRY', qty: -5 }), /stock_movements_sign/)
      await assert.rejects(() => mk({ kind: 'ENTRY', qty: 0 }), /stock_movements_sign/)
      await assert.rejects(() => mk({ kind: 'LOSS', qty: 5, note: 'x' }), /stock_movements_sign/)
      await assert.rejects(() => mk({ kind: 'LOSS', qty: -5 }), /stock_movements_loss_needs_note/)
      await assert.rejects(() => mk({ kind: 'LOSS', qty: -5, note: '  ' }), /stock_movements_loss_needs_note/)
      await assert.rejects(() => mk({ kind: 'CONSUMPTION', qty: -5 }), /order_only_for_consumption/)
      const { orderId } = await mkOrder(A, [[agua, 1]])
      await assert.rejects(() => mk({ kind: 'ENTRY', qty: 5, orderId }), /order_only_for_consumption/)
      await assert.rejects(() => mk({ kind: 'CONSUMPTION', qty: 5, orderId }), /stock_movements_sign/)
      await mk({ kind: 'CONSUMPTION', qty: -5, orderId })
      await assert.rejects(() => mk({ kind: 'CONSUMPTION', qty: -7, orderId }), /one_consumption_per_order_item/)
      await assert.rejects(() => mk({ kind: 'COUNT', qty: 2_000_000_000 }), /stock_movements_qty_range/)
      await assert.rejects(() => mk({ kind: 'ENTRY', qty: 5, note: 'x'.repeat(201) }), /stock_movements_note_length/)
    })

    it('chaves compostas: lançamento de uma empresa não aponta para insumo nem pedido de outra', async () => {
      const idB = await mkItem(B, 'FK do B', 'G', 10)
      await assert.rejects(() => h.db.stockMovement.create({ data: { companyId: A.id, itemId: idB, kind: 'ENTRY', qty: 1 } }), /stock_movements_itemId_companyId_fkey/)
      const catB = await h.mkCategory(B, `Cat B ${++n}`)
      const prodB = await h.mkProduct(B, catB, { name: 'FK prod B' })
      await assert.rejects(() => h.db.recipeLine.create({ data: { companyId: A.id, productId: prodB, itemId, qty: 1 } }), /recipe_lines_productId_companyId_fkey/)
      await assert.rejects(() => h.db.recipeLine.create({ data: { companyId: A.id, productId: cappuccino, itemId: idB, qty: 1 } }), /recipe_lines_itemId_companyId_fkey/)
    })

    it('regras do banco nos insumos e fichas: nome único sem diferenciar maiúsculas, quantidade positiva', async () => {
      await assert.rejects(() => h.db.stockItem.create({ data: { companyId: A.id, name: 'LIVRO IMUTÁVEL', unit: 'G' } }), /stock_items_companyId_name_key|Unique constraint/)
      await assert.rejects(() => h.db.recipeLine.create({ data: { companyId: A.id, productId: agua, itemId, qty: 0 } }), /recipe_lines_qty_range/)
      await assert.rejects(() => h.db.stockItem.create({ data: { companyId: A.id, name: 'Min negativo', unit: 'G', minQty: -1 } }), /stock_items_min_range/)
    })
  })

  describe('estoque nunca fica negativo: o pedido só entra se couber', () => {
    const phoneOrder = async (c: Co, tableNo: string, lines: [string, number][], over: Record<string, unknown> = {}) => {
      const t = await h.mkTable(c, tableNo)
      const p = h.phone(c, t.qrCode)
      await p.enter()
      const r = await p.order({ tabId: null, partySize: 1, items: lines.map(([productId, quantity]) => ({ productId, quantity, choices: [] })), ...over })
      return { r, p, t }
    }
    const setup = async (slug: string, stock: number, per = 18) => {
      const c = await h.mkCompany(slug, { features: ['staff_panel', 'stock'] })
      const k = await h.mkCategory(c)
      const prod = await h.mkProduct(c, k, { name: 'Café' })
      const ins = await mkItem(c, 'Grão', 'G', stock || undefined)
      await recipe(c, prod, [{ itemId: ins, qty: per }])
      return { c, prod, ins }
    }
    const tabState = async (p: ReturnType<typeof h.phone>) => (await p.tab()).body as { soldOut: string[] }
    const publicMenu = async (c: Co) => (await h.t(c.slug, 'GET', '/api/tenant/menu')).body as { categories: { products: { id: string; soldOut?: boolean }[] }[] }

    it('pedido que cabe passa; pedido maior que o estoque é recusado com 409, nomeia o produto e diz quantos restam', async () => {
      const { c, prod } = await setup('nn-cabe', 100) // 100 g / 18 g = 5 cafés
      const ok = await phoneOrder(c, '1', [[prod, 5]])
      assert.equal(ok.r.status, 201, JSON.stringify(ok.r.body))
      const full = await phoneOrder(c, '2', [[prod, 1]]) // tudo está reservado pelos 5 da fila
      assert.equal(full.r.status, 409)
      assert.equal(full.r.body.code, 'OUT_OF_STOCK')
      assert.match(full.r.body.error, /Café acabou/)
      assert.deepEqual(full.r.body.items, [{ productId: prod, name: 'Café', wanted: 1, left: 0 }])
    })

    it('"só restam N": pedir mais do que sobra diz quanto sobra; nada é gravado (nem comanda, nem número de pedido)', async () => {
      const { c, prod } = await setup('nn-restam', 100)
      const before = await h.db.order.count({ where: { companyId: c.id } })
      const tabsBefore = await h.db.tab.count({ where: { companyId: c.id } })
      const r = await phoneOrder(c, '1', [[prod, 6]])
      assert.equal(r.r.status, 409)
      assert.match(r.r.body.error, /de Café só restam 5/)
      assert.equal(r.r.body.items[0].left, 5)
      assert.equal(await h.db.order.count({ where: { companyId: c.id } }), before)
      assert.equal(await h.db.tab.count({ where: { companyId: c.id } }), tabsBefore, 'a comanda nova nem nasce')
    })

    it('a FILA reserva: pedidos "Recebido" já seguram o estoque, e cancelar antes de preparar devolve', async () => {
      const { c, prod, ins } = await setup('nn-fila', 36) // 2 cafés
      const a = await phoneOrder(c, '1', [[prod, 2]])
      assert.equal(a.r.status, 201)
      assert.equal(await bal(c, ins), 36, 'ainda não baixou: a cozinha não começou')
      assert.equal((await phoneOrder(c, '2', [[prod, 1]])).r.status, 409, 'mas o saldo já está reservado')
      assert.equal((await post(c, `/orders/${a.r.body.order.id}/cancel`, { reason: 'cliente desistiu' })).status, 200)
      assert.equal((await phoneOrder(c, '3', [[prod, 2]])).r.status, 201, 'cancelou antes de preparar: liberou')
    })

    it('depois da baixa a conta continua certa: preparando não reserva duas vezes', async () => {
      const { c, prod, ins } = await setup('nn-prep', 36)
      const a = await phoneOrder(c, '1', [[prod, 1]])
      assert.equal((await move(c, a.r.body.order.id, 'PREPARING')).status, 200)
      assert.equal(await bal(c, ins), 18)
      assert.equal((await phoneOrder(c, '2', [[prod, 1]])).r.status, 201, 'sobra 1 café: saldo 18 menos nada na fila')
      assert.equal((await phoneOrder(c, '3', [[prod, 1]])).r.status, 409, 'agora o último está reservado pela fila')
    })

    it('quatro celulares pedindo o ÚLTIMO café ao mesmo tempo: um passa, os outros levam 409 (nunca dois, nunca 500)', async () => {
      const { c, prod, ins } = await setup('nn-corrida', 18)
      const ph = await Promise.all([1, 2, 3, 4].map(async (i) => {
        const t = await h.mkTable(c, `c${i}`)
        const p = h.phone(c, t.qrCode)
        await p.enter()
        return p
      }))
      const res = await Promise.all(ph.map((p) => p.order({ tabId: null, partySize: 1, items: [{ productId: prod, quantity: 1, choices: [] }] })))
      assert.deepEqual(res.map((r) => r.status).sort(), [201, 409, 409, 409])
      assert.equal(await h.db.order.count({ where: { companyId: c.id } }), 1)
      assert.equal(await bal(c, ins), 18)
    })

    it('dois produtos que dividem o mesmo insumo: a soma é que vale (cada um cabe sozinho, juntos não)', async () => {
      const c = await h.mkCompany('nn-junto', { features: ['staff_panel', 'stock'] })
      const k = await h.mkCategory(c)
      const p1 = await h.mkProduct(c, k, { name: 'Latte' })
      const p2 = await h.mkProduct(c, k, { name: 'Mocha' })
      const leite = await mkItem(c, 'Leite', 'ML', 300)
      await recipe(c, p1, [{ itemId: leite, qty: 200 }])
      await recipe(c, p2, [{ itemId: leite, qty: 200 }])
      const r = await phoneOrder(c, '1', [[p1, 1], [p2, 1]])
      assert.equal(r.r.status, 409, JSON.stringify(r.r.body))
      assert.equal(r.r.body.code, 'OUT_OF_STOCK')
      assert.equal((await phoneOrder(c, '2', [[p1, 1]])).r.status, 201)
    })

    it('o mesmo produto em linhas diferentes (observações) soma as quantidades', async () => {
      const { c, prod } = await setup('nn-linhas', 36)
      const r = await phoneOrder(c, '1', [], { items: [{ productId: prod, quantity: 2, choices: [], note: 'sem açúcar' }, { productId: prod, quantity: 1, choices: [], note: 'com açúcar' }] })
      assert.equal(r.r.status, 409)
      assert.match(r.r.body.error, /de Café só restam 2/)
    })

    it('produto sem ficha técnica, insumo desativado e empresa SEM o módulo: nunca são travados', async () => {
      const { c, prod, ins } = await setup('nn-livres', 0) // insumo sem nenhum saldo
      const agua = await h.mkProduct(c, await h.mkCategory(c, 'Bebidas'), { name: 'Água' })
      assert.equal((await phoneOrder(c, '1', [[agua, 3]])).r.status, 201, 'sem ficha: livre')
      assert.equal((await phoneOrder(c, '2', [[prod, 1]])).r.status, 409, 'com ficha e saldo zero: esgotado')
      await patch(c, `/stock/items/${ins}`, { active: false })
      assert.equal((await phoneOrder(c, '3', [[prod, 1]])).r.status, 201, 'insumo desativado deixa de controlar a venda')
      const off = await h.mkCompany('nn-sem-modulo', { features: ['staff_panel'] })
      const o = await phoneOrder(off, '1', [[await h.mkProduct(off, await h.mkCategory(off)), 1]])
      assert.equal(o.r.status, 201)
    })

    it('a ficha editada depois vale na hora: aumentar o gasto por unidade reduz o que ainda dá para pedir', async () => {
      const { c, prod, ins } = await setup('nn-ficha', 100)
      assert.equal((await phoneOrder(c, '1', [[prod, 5]])).r.status, 201)
      await recipe(c, prod, [{ itemId: ins, qty: 20 }]) // agora cada café gasta 20 g: os 5 da fila já pedem 100 g
      assert.equal((await phoneOrder(c, '2', [[prod, 1]])).r.status, 409)
    })

    it('o atendente anotando pedido também respeita o estoque', async () => {
      const { c, prod } = await setup('nn-atendente', 18)
      const t = await h.mkTable(c, '9')
      const open = await post(c, '/tabs', { tableId: t.id, partySize: 1 })
      assert.equal(open.status, 201, JSON.stringify(open.body))
      const tabId = open.body.tab.id
      const line = { items: [{ productId: prod, quantity: 1, choices: [] }] }
      const first = await post(c, `/tabs/${tabId}/orders`, { idempotencyKey: randomUUID(), ...line })
      assert.equal(first.status, 201, JSON.stringify(first.body))
      const second = await post(c, `/tabs/${tabId}/orders`, { idempotencyKey: randomUUID(), ...line })
      assert.equal(second.status, 409)
      assert.equal(second.body.code, 'OUT_OF_STOCK')
    })

    it('o cardápio e o estado da mesa avisam "esgotado" (e deixam de avisar quando o estoque volta)', async () => {
      const { c, prod, ins } = await setup('nn-esgotado', 18)
      const t = await h.mkTable(c, '1')
      const p = h.phone(c, t.qrCode)
      await p.enter()
      assert.deepEqual((await tabState(p)).soldOut, [])
      assert.equal((await publicMenu(c)).categories[0]!.products.find((x) => x.id === prod)!.soldOut, false)
      assert.equal((await phoneOrder(c, '2', [[prod, 1]])).r.status, 201)
      assert.deepEqual((await tabState(p)).soldOut, [prod], 'a fila reservou o último')
      assert.equal((await publicMenu(c)).categories[0]!.products.find((x) => x.id === prod)!.soldOut, true)
      await post(c, `/stock/items/${ins}/entry`, { qty: 100 })
      assert.deepEqual((await tabState(p)).soldOut, [])
    })

    it('empresa sem o módulo de estoque: o estado da mesa traz lista vazia e o cardápio nunca marca esgotado', async () => {
      const off = await h.mkCompany('nn-off-menu', { features: ['staff_panel'] })
      const prod = await h.mkProduct(off, await h.mkCategory(off))
      const t = await h.mkTable(off, '1')
      const p = h.phone(off, t.qrCode)
      await p.enter()
      assert.deepEqual((await tabState(p)).soldOut, [])
      assert.equal((await publicMenu(off)).categories[0]!.products.find((x) => x.id === prod)!.soldOut, false)
    })

    it('o banco recusa lançamento que deixaria o saldo negativo (última trava), mas aceita o que zera', async () => {
      const { c, ins } = await setup('nn-banco', 50)
      await assert.rejects(() => h.db.stockMovement.create({ data: { companyId: c.id, itemId: ins, kind: 'LOSS', qty: -51, note: 'teste' } }), /saldo do insumo não pode ficar negativo/)
      await h.db.stockMovement.create({ data: { companyId: c.id, itemId: ins, kind: 'LOSS', qty: -50, note: 'zera' } })
      assert.equal(await ledger(ins), 0)
      await assert.rejects(() => h.db.stockMovement.create({ data: { companyId: c.id, itemId: ins, kind: 'COUNT', qty: -1 } }), /saldo do insumo não pode ficar negativo/)
    })
  })

  it('a exportação da empresa leva insumos, fichas e o livro inteiro; nada de outra empresa; o saldo se refaz somando o livro exportado', async () => {
    const r = await h.call('POST', `/api/platform/companies/${A.id}/export`, { cookie: h.panel })
    assert.equal(r.status, 200)
    const b = JSON.parse(r.raw.toString('utf8'))
    assert.ok(b.stockItems.length > 10 && b.recipeLines.length > 3 && b.stockMovements.length > 30, 'há dados de estoque no pacote')
    assert.ok(b.stockMovements.every((m: any) => b.stockItems.some((i: any) => i.id === m.itemId)), 'todo lançamento aponta para um insumo exportado')
    assert.ok(b.recipeLines.every((l: any) => b.stockItems.some((i: any) => i.id === l.itemId) && b.products.some((p: any) => p.id === l.productId)))
    assert.ok(b.stockMovements.filter((m: any) => m.kind === 'CONSUMPTION').every((m: any) => b.orders.some((o: any) => o.id === m.orderId)), 'baixas apontam para pedidos exportados')
    assert.equal(JSON.stringify(b).includes('Segredo do B'), false, 'insumo de outra empresa não vaza')
    for (const i of (await items(A)).items) {
      const soma = b.stockMovements.filter((m: any) => m.itemId === i.id).reduce((s: number, m: any) => s + m.qty, 0)
      assert.equal(soma, i.balance, `saldo refeito pelo pacote: ${i.name}`)
    }
  })

  describe('previsão de reposição (consumo médio das vendas)', () => {
    const DAY = 86_400_000
    type Fc = { avgDailyUse: number; windowDays: number; daysLeft: number | null; outOn: string | null; reorderOn: string | null; level: string }
    const fcOf = async (c: Co, id: string) => (await get(c, '/stock/items')).body.items.find((i: { id: string }) => i.id === id).forecast as Fc
    /** Produto simples (sem ficha) de cada empresa, só para o pedido que a baixa exige. */
    const plain = new Map<string, string>()
    const plainOf = async (c: Co) => {
      if (c.id === A.id) return agua
      if (!plain.has(c.id)) plain.set(c.id, await h.mkProduct(c, await h.mkCategory(c, `Cat prev ${++n}`), { name: `Simples ${c.slug}` }))
      return plain.get(c.id)!
    }
    /** Baixa de venda "antiga": um pedido de verdade (a baixa exige pedido) e o lançamento datado de meio dia antes do dia `daysAgo`. */
    const sale = async (c: Co, itemId: string, qty: number, daysAgo: number) => {
      const { orderId } = await mkOrder(c, [[await plainOf(c), 1]])
      await h.db.stockMovement.create({ data: { companyId: c.id, itemId, kind: 'CONSUMPTION', qty: -qty, orderId, createdAt: new Date(Date.now() - (daysAgo - 0.5) * DAY) } })
    }

    it('conta pura: média diária, dias que faltam, dia de acabar e dia de repor', () => {
      // 1.400 g gastos em 14 dias = 100 g/dia
      const base = { consumed: 1400, windowDays: 14, today: '2026-11-28' }
      const a = stockForecast({ ...base, balance: 500, minQty: 0 })
      assert.deepEqual(a, { avgDailyUse: 100, windowDays: 14, daysLeft: 5, outOn: '2026-12-03', reorderOn: '2026-12-03', level: 'SOON' })
      const b = stockForecast({ ...base, balance: 500, minQty: 200 })
      assert.equal(b.outOn, '2026-12-03')
      assert.equal(b.reorderOn, '2026-12-01', 'repõe quando chegar no mínimo (3 dias), não só quando acabar')
      const c = stockForecast({ ...base, balance: 150, minQty: 200 })
      assert.equal(c.reorderOn, '2026-11-28', 'já está abaixo do mínimo: repor hoje, nunca uma data no passado')
      assert.equal(c.level, 'NOW')
      const d = stockForecast({ ...base, balance: 0, minQty: 200 })
      assert.deepEqual([d.daysLeft, d.outOn, d.level], [0, '2026-11-28', 'NOW'])
      assert.equal(stockForecast({ ...base, balance: -40, minQty: 0 }).daysLeft, 0, 'saldo antigo negativo conta como acabou')
      assert.equal(stockForecast({ ...base, balance: 5000, minQty: 0 }).level, 'OK')
    })

    it('limites dos níveis: até 2 dias é "agora", até 7 é "em breve", acima disso está tranquilo', () => {
      const lv = (balance: number) => stockForecast({ balance, minQty: 0, consumed: 1400, windowDays: 14, today: '2026-11-28' }).level
      assert.deepEqual([lv(200), lv(201), lv(700), lv(701)], ['NOW', 'SOON', 'SOON', 'OK'])
    })

    it('sem consumo não dá para prever: fica "sem dados", não inventa data', () => {
      const f = stockForecast({ balance: 900, minQty: 100, consumed: 0, windowDays: 14, today: '2026-11-28' })
      assert.deepEqual(f, { avgDailyUse: 0, windowDays: 14, daysLeft: null, outOn: null, reorderOn: null, level: 'UNKNOWN' })
    })

    it('a janela fica entre 1 e 14 dias e a data atravessa fim de mês e de ano', () => {
      assert.equal(stockForecast({ balance: 100, minQty: 0, consumed: 100, windowDays: 0, today: '2026-11-28' }).windowDays, 1)
      assert.equal(stockForecast({ balance: 100, minQty: 0, consumed: 100, windowDays: 90, today: '2026-11-28' }).windowDays, 14)
      assert.equal(addDaysYmd('2026-12-30', 3), '2027-01-02')
      assert.equal(addDaysYmd('2028-02-28', 1), '2028-02-29', 'ano bissexto')
    })

    it('API: média das vendas dos últimos dias, a partir da PRIMEIRA venda do insumo', async () => {
      // 3 vendas de 300 g (há 10, 5 e 1 dia): 900 g em 10 dias de venda = 90 g/dia. Entrada 1.500 → saldo 600 → ~6,7 dias.
      const id = await mkItem(A, 'Prev: café', 'G', 1500)
      await sale(A, id, 300, 10)
      await sale(A, id, 300, 5)
      await sale(A, id, 300, 1)
      const f = await fcOf(A, id)
      assert.equal(await bal(A, id), 600)
      assert.deepEqual([f.avgDailyUse, f.windowDays, f.daysLeft, f.level], [90, 10, 6.7, 'SOON'])
      assert.equal(f.outOn, addDaysYmd(todayLocal(), 6))
      assert.equal(f.reorderOn, f.outOn, 'sem mínimo definido, repõe quando acabar')
    })

    it('API: insumo que só começou a vender ontem não tem a média diluída por 14 dias', async () => {
      const id = await mkItem(A, 'Prev: leite novo', 'ML', 5000)
      await sale(A, id, 1000, 1)
      const f = await fcOf(A, id)
      assert.equal(f.windowDays, 1)
      assert.equal(f.avgDailyUse, 1000)
      assert.equal(f.daysLeft, 4)
      assert.equal(f.level, 'SOON')
    })

    it('API: só venda entra na média — entrada, perda e contagem não', async () => {
      const id = await mkItem(A, 'Prev: só perda', 'G', 2000)
      assert.equal((await post(A, `/stock/items/${id}/loss`, { qty: 500, note: 'caiu no chão' })).status, 201)
      const f = await fcOf(A, id)
      assert.deepEqual([f.level, f.avgDailyUse, f.daysLeft, f.outOn, f.reorderOn], ['UNKNOWN', 0, null, null, null])
    })

    it('API: venda de mais de 14 dias atrás não entra (sem venda recente = sem previsão)', async () => {
      const id = await mkItem(A, 'Prev: parado', 'G', 3000)
      await sale(A, id, 500, 20)
      const f = await fcOf(A, id)
      assert.equal(f.level, 'UNKNOWN')
      assert.equal(f.windowDays, 14)
    })

    it('API: o resumo conta "repor em breve" só entre os que estão em ordem hoje (baixo e acabou já têm alerta próprio)', async () => {
      const before = (await items(A)).summary
      // em ordem hoje, mas acaba em ~3 dias → conta em "soon"
      const soonId = await mkItem(A, 'Prev: resumo breve', 'G', 3000, 100)
      await sale(A, soonId, 1000, 1)
      // abaixo do mínimo e acabando → já está em "low"; não duplica em "soon"
      const lowId = await mkItem(A, 'Prev: resumo baixo', 'G', 1200, 500)
      await sale(A, lowId, 1000, 1)
      const after = (await items(A))
      assert.equal(after.items.find((i) => i.id === soonId)!.status, 'OK')
      assert.equal(after.items.find((i) => i.id === lowId)!.status, 'LOW')
      assert.equal(after.summary.soon, before.soon! + 1)
      assert.equal(after.summary.low, before.low! + 1)
    })

    it('API: a previsão de uma empresa não enxerga a venda de outra', async () => {
      const idA = await mkItem(A, 'Prev: isolado A', 'G', 1000)
      const idB = await mkItem(B, 'Prev: isolado B', 'G', 1000)
      await sale(B, idB, 400, 2)
      assert.equal((await fcOf(A, idA)).level, 'UNKNOWN')
      assert.notEqual((await fcOf(B, idB)).level, 'UNKNOWN')
    })

    it('API: insumo sem nenhuma venda vem com previsão "sem dados" e a resposta não é guardada em cache', async () => {
      const id = await mkItem(A, 'Prev: virgem', 'UN', 10)
      const r = await get(A, '/stock/items')
      assert.equal(r.headers['cache-control'], 'no-store')
      assert.equal(r.body.items.find((i: { id: string }) => i.id === id).forecast.level, 'UNKNOWN')
    })
  })

  it('invariante: depois de tudo isso, o saldo de TODOS os insumos da API é exatamente a soma do livro no banco', async () => {
    for (const co of [A, B]) {
      for (const i of (await items(co)).items) assert.equal(i.balance, await ledger(i.id), `${co.slug}/${i.name}`)
    }
  })
})
