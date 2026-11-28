/**
 * Testes dos GRUPOS DE OPÇÕES (Dia 3, passo 3.2): salvar o conjunto inteiro, reconhecer o que já existia pelo id, limites,
 * regras de sentido (mínimo × opções ligadas), isolamento entre empresas e o que o cardápio público mostra.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { MAX_CHOICES_PER_GROUP, MAX_GROUPS_PER_PRODUCT } from './routes/tenantOptions.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

type Choice = { id?: string; name: string; priceDeltaCents: number; active?: boolean }
type Group = { id?: string; name: string; minSelect: number; maxSelect: number; choices: Choice[] }

describe('grupos de opções (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let catA: string
  let catB: string

  const put = (c: Co, productId: string, groups: Group[]) => h.adm(c, 'PUT', `/products/${productId}/options`, { body: { groups } })
  const get = (c: Co, productId: string) => h.adm(c, 'GET', `/products/${productId}/options`)
  const tamanho = (): Group => ({
    name: 'Tamanho', minSelect: 1, maxSelect: 1,
    choices: [{ name: 'Pequeno', priceDeltaCents: 0 }, { name: 'Grande', priceDeltaCents: 300 }],
  })
  const adicionais = (): Group => ({
    name: 'Adicionais', minSelect: 0, maxSelect: 3,
    choices: [{ name: 'Chantilly', priceDeltaCents: 200 }, { name: 'Calda', priceDeltaCents: 150 }, { name: 'Canela', priceDeltaCents: 0, active: false }],
  })
  /** Produto novo (cada teste usa o seu, para um não atrapalhar o outro). */
  const fresh = (c: Co, cat: string, name = `Café ${randomUUID().slice(0, 6)}`) => h.mkProduct(c, cat, { name })
  const publicMenu = async (c: Co) => (await h.t(c.slug, 'GET', '/api/tenant/menu')).body.categories.flatMap((x: any) => x.products) as any[]

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('opcoes-a')
    B = await h.mkCompany('opcoes-b')
    catA = await h.mkCategory(A)
    catB = await h.mkCategory(B)
  })
  after(async () => { await h?.close() })

  describe('salvar e ler', () => {
    it('produto sem grupos devolve lista vazia; sem login é 401', async () => {
      const p = await fresh(A, catA)
      const r = await get(A, p)
      assert.equal(r.status, 200)
      assert.deepEqual(r.body.groups, [])
      assert.equal((await h.t(A.slug, 'GET', `/api/tenant/admin/products/${p}/options`)).status, 401)
      assert.equal((await h.t(A.slug, 'PUT', `/api/tenant/admin/products/${p}/options`, { body: { groups: [] } })).status, 401)
    })

    it('grava grupos e opções na ordem enviada e devolve ids', async () => {
      const p = await fresh(A, catA)
      const r = await put(A, p, [tamanho(), adicionais()])
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.deepEqual(r.body.groups.map((g: any) => g.name), ['Tamanho', 'Adicionais'])
      assert.deepEqual(r.body.groups[1].choices.map((c: any) => [c.name, c.priceDeltaCents, c.active]), [['Chantilly', 200, true], ['Calda', 150, true], ['Canela', 0, false]])
      assert.ok(r.body.groups.every((g: any) => /^[0-9a-f-]{36}$/.test(g.id)))
      assert.deepEqual((await get(A, p)).body.groups, r.body.groups)
    })

    it('espaços sobrando nos nomes são aparados', async () => {
      const p = await fresh(A, catA)
      const r = await put(A, p, [{ name: '  Leite  ', minSelect: 0, maxSelect: 1, choices: [{ name: '  Aveia ', priceDeltaCents: 100 }] }])
      assert.equal(r.status, 200)
      assert.equal(r.body.groups[0].name, 'Leite')
      assert.equal(r.body.groups[0].choices[0].name, 'Aveia')
    })

    it('lista vazia apaga todos os grupos', async () => {
      const p = await fresh(A, catA)
      await put(A, p, [tamanho()])
      const r = await put(A, p, [])
      assert.deepEqual(r.body.groups, [])
      assert.equal(await h.db.optionGroup.count({ where: { productId: p } }), 0)
    })
  })

  describe('editar mantém o que já existia (reconciliação por id)', () => {
    it('reenviar com ids mantém os mesmos ids, mesmo mudando nome e preço', async () => {
      const p = await fresh(A, catA)
      const first = (await put(A, p, [tamanho()])).body.groups as any[]
      const g = first[0]
      const edited: Group = {
        id: g.id, name: 'Porte', minSelect: 1, maxSelect: 1,
        choices: [{ id: g.choices[0].id, name: 'P', priceDeltaCents: 0 }, { id: g.choices[1].id, name: 'G', priceDeltaCents: 400 }],
      }
      const r = await put(A, p, [edited])
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.groups[0].id, g.id)
      assert.deepEqual(r.body.groups[0].choices.map((c: any) => c.id), g.choices.map((c: any) => c.id))
      assert.deepEqual(r.body.groups[0].choices.map((c: any) => [c.name, c.priceDeltaCents]), [['P', 0], ['G', 400]])
    })

    it('o que sumiu da lista é apagado; o que é novo ganha id novo; a ordem segue o envio', async () => {
      const p = await fresh(A, catA)
      const [tam, adi] = (await put(A, p, [tamanho(), adicionais()])).body.groups as any[]
      const r = await put(A, p, [
        { id: adi.id, name: adi.name, minSelect: 0, maxSelect: 3, choices: [{ id: adi.choices[1].id, name: 'Calda', priceDeltaCents: 150 }, { name: 'Granulado', priceDeltaCents: 100 }] },
      ])
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.groups.length, 1)
      assert.equal(r.body.groups[0].id, adi.id)
      assert.deepEqual(r.body.groups[0].choices.map((c: any) => c.name), ['Calda', 'Granulado'])
      assert.equal(r.body.groups[0].choices[0].id, adi.choices[1].id)
      assert.ok(!adi.choices.some((c: any) => c.id === r.body.groups[0].choices[1].id), 'Granulado ganhou id novo')
      assert.equal(await h.db.optionGroup.count({ where: { id: tam.id } }), 0, 'o grupo Tamanho foi apagado')
      assert.equal(await h.db.optionChoice.count({ where: { groupId: tam.id } }), 0, 'e as opções dele caíram junto')
      assert.equal(await h.db.optionChoice.count({ where: { groupId: adi.id } }), 2)
    })

    it('inverter a ordem dos grupos muda a posição, sem trocar ids', async () => {
      const p = await fresh(A, catA)
      const [tam, adi] = (await put(A, p, [tamanho(), adicionais()])).body.groups as any[]
      const r = await put(A, p, [
        { id: adi.id, name: adi.name, minSelect: 0, maxSelect: 3, choices: adi.choices },
        { id: tam.id, name: tam.name, minSelect: 1, maxSelect: 1, choices: tam.choices },
      ])
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.deepEqual(r.body.groups.map((g: any) => g.id), [adi.id, tam.id])
    })
  })

  describe('limites e regras de sentido', () => {
    const bad = async (groups: unknown, re: RegExp, label: string) => {
      const p = await fresh(A, catA)
      const before = (await put(A, p, [tamanho()])).body.groups
      const r = await h.adm(A, 'PUT', `/products/${p}/options`, { body: { groups } })
      assert.equal(r.status, 400, `${label}: ${JSON.stringify(r.body)}`)
      assert.match(JSON.stringify(r.body), re, label)
      assert.deepEqual((await get(A, p)).body.groups, before, `${label}: uma gravação recusada não pode alterar nada`)
    }

    it('recusa máximo menor que o mínimo', () => bad([{ name: 'X', minSelect: 2, maxSelect: 1, choices: [{ name: 'a', priceDeltaCents: 0 }, { name: 'b', priceDeltaCents: 0 }] }], /máximo/i, 'max<min'))
    it('recusa exigir mais escolhas do que há opções ligadas', () => bad([{ name: 'X', minSelect: 2, maxSelect: 2, choices: [{ name: 'a', priceDeltaCents: 0 }, { name: 'b', priceDeltaCents: 0, active: false }] }], /ligada/i, 'min>ativas'))
    it('recusa grupos com o mesmo nome (sem diferenciar maiúsculas)', () => bad([tamanho(), { ...adicionais(), name: 'TAMANHO' }], /Já existe um grupo/i, 'grupo duplicado'))
    it('recusa opções com o mesmo nome no mesmo grupo', () => bad([{ name: 'X', minSelect: 0, maxSelect: 1, choices: [{ name: 'Leite', priceDeltaCents: 0 }, { name: 'leite', priceDeltaCents: 0 }] }], /duas vezes/i, 'opção duplicada'))
    it('recusa acréscimo negativo ou com centavos quebrados', async () => {
      await bad([{ name: 'X', minSelect: 0, maxSelect: 1, choices: [{ name: 'a', priceDeltaCents: -1 }] }], /negativo/i, 'negativo')
      await bad([{ name: 'X', minSelect: 0, maxSelect: 1, choices: [{ name: 'a', priceDeltaCents: 1.5 }] }], /inteiro/i, 'fracionado')
    })
    it('recusa grupo sem opções e nomes vazios', async () => {
      await bad([{ name: 'X', minSelect: 0, maxSelect: 1, choices: [] }], /pelo menos uma/i, 'sem opções')
      await bad([{ name: '   ', minSelect: 0, maxSelect: 1, choices: [{ name: 'a', priceDeltaCents: 0 }] }], /nome/i, 'grupo sem nome')
      await bad([{ name: 'X', minSelect: 0, maxSelect: 1, choices: [{ name: ' ', priceDeltaCents: 0 }] }], /nome/i, 'opção sem nome')
    })
    it(`aceita ${MAX_GROUPS_PER_PRODUCT} grupos e recusa ${MAX_GROUPS_PER_PRODUCT + 1}`, async () => {
      const mk = (n: number): Group[] => Array.from({ length: n }, (_, i) => ({ name: `G${i}`, minSelect: 0, maxSelect: 1, choices: [{ name: 'a', priceDeltaCents: 0 }] }))
      const ok = await fresh(A, catA)
      assert.equal((await put(A, ok, mk(MAX_GROUPS_PER_PRODUCT))).status, 200)
      await bad(mk(MAX_GROUPS_PER_PRODUCT + 1), /até 8 grupos/i, 'grupos demais')
    })
    it(`aceita ${MAX_CHOICES_PER_GROUP} opções e recusa ${MAX_CHOICES_PER_GROUP + 1}`, async () => {
      const mk = (n: number): Group[] => [{ name: 'Muitas', minSelect: 0, maxSelect: 1, choices: Array.from({ length: n }, (_, i) => ({ name: `o${i}`, priceDeltaCents: 0 })) }]
      const ok = await fresh(A, catA)
      assert.equal((await put(A, ok, mk(MAX_CHOICES_PER_GROUP))).status, 200)
      await bad(mk(MAX_CHOICES_PER_GROUP + 1), /até 30 opções/i, 'opções demais')
    })
    it('corpo que não é uma lista de grupos é recusado', async () => {
      const p = await fresh(A, catA)
      assert.equal((await h.adm(A, 'PUT', `/products/${p}/options`, { body: {} })).status, 400)
      assert.equal((await h.adm(A, 'PUT', `/products/${p}/options`, { body: { groups: 'x' } })).status, 400)
    })
  })

  describe('ids que não pertencem ao produto', () => {
    it('id de grupo de OUTRO produto da mesma empresa é recusado', async () => {
      const p1 = await fresh(A, catA)
      const p2 = await fresh(A, catA)
      const other = (await put(A, p2, [tamanho()])).body.groups[0]
      const r = await put(A, p1, [{ id: other.id, name: 'Tamanho', minSelect: 1, maxSelect: 1, choices: [{ name: 'a', priceDeltaCents: 0 }] }])
      assert.equal(r.status, 400, JSON.stringify(r.body))
      assert.deepEqual((await get(A, p2)).body.groups[0], other, 'o grupo do outro produto continua intacto')
    })

    it('id de opção de outro grupo é recusado; opção com id num grupo novo também', async () => {
      const p = await fresh(A, catA)
      const [tam, adi] = (await put(A, p, [tamanho(), adicionais()])).body.groups as any[]
      const stolen = await put(A, p, [{ id: tam.id, name: tam.name, minSelect: 1, maxSelect: 1, choices: [{ id: adi.choices[0].id, name: 'Chantilly', priceDeltaCents: 0 }] }, { id: adi.id, name: adi.name, minSelect: 0, maxSelect: 3, choices: adi.choices }])
      assert.equal(stolen.status, 400, JSON.stringify(stolen.body))
      const orphan = await put(A, p, [{ name: 'Novo', minSelect: 0, maxSelect: 1, choices: [{ id: tam.choices[0].id, name: 'a', priceDeltaCents: 0 }] }])
      assert.equal(orphan.status, 400, JSON.stringify(orphan.body))
      assert.equal((await get(A, p)).body.groups.length, 2, 'nada mudou')
    })

    it('mandar o mesmo grupo duas vezes é recusado', async () => {
      const p = await fresh(A, catA)
      const [tam] = (await put(A, p, [tamanho()])).body.groups as any[]
      const r = await put(A, p, [tam, { ...tam, name: 'Outro nome' }])
      assert.equal(r.status, 400, JSON.stringify(r.body))
    })

    it('id inventado (que nunca existiu) é recusado com pedido para recarregar a página', async () => {
      const p = await fresh(A, catA)
      const r = await put(A, p, [{ id: randomUUID(), name: 'Fantasma', minSelect: 0, maxSelect: 1, choices: [{ name: 'a', priceDeltaCents: 0 }] }])
      assert.equal(r.status, 400)
      assert.match(JSON.stringify(r.body), /Recarregue/i)
    })
  })

  describe('isolamento entre empresas', () => {
    it('produto de outra empresa: GET e PUT dão 404 e nada é gravado', async () => {
      const pa = await fresh(A, catA)
      assert.equal((await get(B, pa)).status, 404)
      assert.equal((await put(B, pa, [tamanho()])).status, 404)
      assert.equal(await h.db.optionGroup.count({ where: { productId: pa } }), 0)
    })

    it('id de grupo de outra empresa é recusado e o grupo dela continua intacto', async () => {
      const pa = await fresh(A, catA)
      const pb = await fresh(B, catB)
      const gA = (await put(A, pa, [tamanho()])).body.groups[0]
      const r = await put(B, pb, [{ id: gA.id, name: 'Tamanho', minSelect: 1, maxSelect: 1, choices: gA.choices }])
      assert.equal(r.status, 400, JSON.stringify(r.body))
      assert.deepEqual((await get(A, pa)).body.groups[0], gA)
      assert.equal(await h.db.optionGroup.count({ where: { productId: pb } }), 0)
    })

    it('o cardápio público de uma empresa nunca mostra as opções da outra', async () => {
      const pa = await h.mkProduct(A, catA, { name: 'Exclusivo da A' })
      await put(A, pa, [{ name: 'SóDaA', minSelect: 0, maxSelect: 1, choices: [{ name: 'x', priceDeltaCents: 100 }] }])
      assert.ok(!JSON.stringify(await publicMenu(B)).includes('SóDaA'))
      assert.ok(JSON.stringify(await publicMenu(A)).includes('SóDaA'))
    })
  })

  describe('cardápio público', () => {
    it('mostra só opções ligadas; grupo sem nenhuma opção ligada não aparece', async () => {
      const p = await h.mkProduct(A, catA, { name: 'Café das Opções' })
      const g = (await put(A, p, [
        adicionais(),
        { name: 'Desligado', minSelect: 0, maxSelect: 1, choices: [{ name: 'z', priceDeltaCents: 100, active: false }] },
      ])).body.groups as any[]
      const prod = (await publicMenu(A)).find((x) => x.id === p)
      assert.ok(prod, 'produto aparece')
      assert.deepEqual(prod.options.map((o: any) => o.name), ['Adicionais'], 'o grupo sem opção ligada não aparece')
      assert.deepEqual(prod.options[0].choices.map((c: any) => c.name), ['Chantilly', 'Calda'], 'a opção desligada (Canela) não aparece')
      assert.equal(prod.options[0].id, g[0].id)
      assert.deepEqual(Object.keys(prod.options[0].choices[0]).sort(), ['id', 'imageUrl', 'name', 'priceDeltaCents'], 'nenhum campo interno vaza (o imageUrl é o endereço público da foto da opção)')
    })

    it('produto sem grupos traz options vazio', async () => {
      const p = await h.mkProduct(A, catA, { name: 'Café Simples' })
      assert.deepEqual((await publicMenu(A)).find((x) => x.id === p).options, [])
    })
  })
})
