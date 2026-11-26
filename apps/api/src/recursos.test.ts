/**
 * Testes dos RECURSOS incluídos (Dia 3, passo 3.6): sino do garçom, avaliação depois de pagar e Wi-Fi na tela.
 * HTTP de verdade + Postgres de verdade. Cobrem o que dá confusão: chamado em dobro, tela da equipe inundada, avaliar sem ter pago,
 * avaliar duas vezes, avaliar a comanda dos outros, recurso desligado, vazamento entre empresas.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { FEATURE_CATALOG } from './shared/catalog.js'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('recursos incluídos (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co // sino, avaliações, wifi e painel ligados
  let B: Co // tudo ligado também (para provar isolamento)
  let OFF: Co // nada ligado
  let staff: Co
  const prod: Record<string, string> = {}
  let n = 0

  const nextTable = (c: Co) => h.mkTable(c, String(++n))
  const openTab = async (co: Co) => {
    const t = await nextTable(co)
    const p = h.phone(co, t.qrCode)
    await p.enter()
    const r = await p.order({ tabId: null, partySize: 2, items: [{ productId: prod[co.slug]!, quantity: 1, choices: [] }] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { p, t, tabId: r.body.tabId as string }
  }
  const markPaid = (tabId: string, paidAt = new Date()) => h.db.tab.update({ where: { id: tabId }, data: { status: 'PAID', paidAt } })
  const paidTab = async (co: Co) => { const x = await openTab(co); await markPaid(x.tabId); return x }
  // pequeno ajudante: um "celular" que sabe o próprio endereço
  const mkPhone = async (co: Co) => {
    const t = await nextTable(co)
    const p = h.phone(co, t.qrCode)
    await p.enter()
    return { ...p, slug: co.slug, code: t.qrCode, table: t }
  }
  const review = (p: { slug: string; code: string; cookie?: string }, body: unknown) => h.t(p.slug, 'POST', `/api/tenant/table/${p.code}/review`, { cookie: p.cookie, body })
  const bellBy = (p: { slug: string; code: string; cookie?: string }) => h.t(p.slug, 'POST', `/api/tenant/table/${p.code}/bell`, { cookie: p.cookie })

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('rec-a', { features: ['waiter_bell', 'reviews', 'wifi', 'staff_panel'] })
    B = await h.mkCompany('rec-b', { features: ['waiter_bell', 'reviews'] })
    OFF = await h.mkCompany('rec-off')
    staff = await h.mkStaff(A)
    for (const c of [A, B, OFF]) prod[c.slug] = await h.mkProduct(c, await h.mkCategory(c), { name: 'Café', priceCents: 700 })
  })
  after(async () => { await h?.close() })

  it('o catálogo marca os 4 recursos incluídos como prontos', () => {
    for (const k of ['waiter_bell', 'wifi', 'reviews', 'staff_panel']) assert.equal(FEATURE_CATALOG.find((f) => f.key === k)!.ready, true, k)
  })

  describe('sino do garçom', () => {
    it('recurso desligado: o cliente recebe 404 e a equipe também; o estado da mesa não menciona sino', async () => {
      const p = await mkPhone(OFF)
      const r = await bellBy(p)
      assert.equal(r.status, 404)
      assert.equal(r.body.code, 'FEATURE_OFF')
      assert.equal((await h.adm(OFF, 'GET', '/calls')).status, 404)
      assert.equal((await p.tab()).body.bell, null)
    })

    it('sem entrar na mesa (sem cookie do aparelho) não chama; código de mesa errado é 404', async () => {
      const t = await nextTable(A)
      const noCookie = await h.t(A.slug, 'POST', `/api/tenant/table/${t.qrCode}/bell`)
      assert.equal(noCookie.status, 409)
      assert.equal(noCookie.body.code, 'NOT_JOINED')
      const p = await mkPhone(A)
      assert.equal((await h.t(A.slug, 'POST', '/api/tenant/table/codigoerrado1/bell', { cookie: p.cookie })).status, 404)
      assert.equal(await h.db.waiterCall.count({ where: { tableId: t.id } }), 0)
    })

    it('quem ainda não pediu nada pode chamar; a equipe vê, atende, e o celular acompanha', async () => {
      const p = await mkPhone(A)
      assert.deepEqual((await p.tab()).body.bell, { open: false, since: null })
      const stream = await h.openStream(A)
      try {
        const r = await bellBy(p)
        assert.equal(r.status, 201, JSON.stringify(r.body))
        assert.equal(r.body.alreadyOpen, false)
        const ev = await stream.waitFor((e) => e.data?.type === 'call.created' && e.data.tableNumber === p.table.number)
        assert.ok(ev.data.callId)
        const bell = (await p.tab()).body.bell
        assert.equal(bell.open, true)
        assert.ok(bell.since)

        const list = await h.adm(staff, 'GET', '/calls')
        const mine = list.body.calls.find((c: any) => c.id === ev.data.callId)
        assert.ok(mine)
        assert.equal(mine.tableNumber, p.table.number)

        const salon = await h.adm(staff, 'GET', '/salon')
        assert.equal(salon.body.tables.find((t: any) => t.id === p.table.id).call.id, ev.data.callId)

        const done = await h.adm(staff, 'POST', `/calls/${ev.data.callId}/resolve`)
        assert.equal(done.status, 200)
        assert.equal(done.body.changed, true)
        await stream.waitFor((e) => e.data?.type === 'call.resolved' && e.data.callId === ev.data.callId)
        assert.equal((await p.tab()).body.bell.open, false)
        assert.equal((await h.adm(staff, 'GET', '/calls')).body.calls.some((c: any) => c.id === ev.data.callId), false)
        assert.equal((await h.adm(staff, 'GET', '/salon')).body.tables.find((t: any) => t.id === p.table.id).call, null)
      } finally {
        stream.close()
      }
    })

    it('apertar de novo com um chamado aberto devolve o mesmo chamado: nada de chamado em dobro nem de alerta repetido', async () => {
      const p = await mkPhone(A)
      const a = await bellBy(p)
      const b = await bellBy(p)
      assert.equal(a.status, 201)
      assert.equal(b.status, 200)
      assert.equal(b.body.alreadyOpen, true)
      assert.equal(a.body.since, b.body.since)
      assert.equal(await h.db.waiterCall.count({ where: { tableId: p.table.id } }), 1)
    })

    it('dez toques simultâneos (dois celulares da mesma mesa) criam um único chamado e um único alerta', async () => {
      const t = await nextTable(A)
      const p1 = h.phone(A, t.qrCode)
      const p2 = h.phone(A, t.qrCode)
      await p1.enter(); await p2.enter()
      const stream = await h.openStream(A)
      try {
        const call = (p: typeof p1) => h.t(A.slug, 'POST', `/api/tenant/table/${t.qrCode}/bell`, { cookie: p.cookie })
        const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => call(i % 2 ? p1 : p2)))
        assert.ok(rs.every((r) => r.status === 200 || r.status === 201), JSON.stringify(rs.map((r) => r.status)))
        assert.equal(rs.filter((r) => r.status === 201).length, 1)
        assert.equal(await h.db.waiterCall.count({ where: { tableId: t.id } }), 1)
        await stream.waitFor((e) => e.data?.type === 'call.created' && e.data.tableNumber === t.number)
        await new Promise((r) => setTimeout(r, 150))
        assert.equal(stream.events().filter((e) => e.data?.type === 'call.created' && e.data.tableNumber === t.number).length, 1)
      } finally {
        stream.close()
      }
    })

    it('"já atendi" repetido (dois atendentes) não dá erro; chamado de outra empresa é 404', async () => {
      const p = await mkPhone(A)
      const id = (await bellBy(p)).body.callId ?? (await h.db.waiterCall.findFirstOrThrow({ where: { tableId: p.table.id } })).id
      assert.equal((await h.adm(B, 'POST', `/calls/${id}/resolve`)).status, 404, 'B não mexe em chamado de A')
      const [r1, r2] = await Promise.all([h.adm(staff, 'POST', `/calls/${id}/resolve`), h.adm(A, 'POST', `/calls/${id}/resolve`)])
      assert.deepEqual([r1.body.changed, r2.body.changed].sort(), [false, true])
      assert.equal((await h.adm(A, 'POST', `/calls/${randomUUID()}/resolve`)).status, 404)
      assert.equal((await h.adm(A, 'POST', '/calls/nao-e-uuid/resolve')).status, 404)
      const row = await h.db.waiterCall.findUniqueOrThrow({ where: { id } })
      assert.ok(row.resolvedAt)
      assert.ok(row.resolvedByUserId)
    })

    it('exige login para ver e atender; a lista de uma empresa não mostra a de outra', async () => {
      assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/calls')).status, 401)
      const pa = await mkPhone(A)
      await bellBy(pa)
      const pb = await mkPhone(B)
      await bellBy(pb)
      const la = (await h.adm(A, 'GET', '/calls')).body.calls
      const lb = (await h.adm(B, 'GET', '/calls')).body.calls
      assert.ok(la.some((c: any) => c.tableId === pa.table.id) && !la.some((c: any) => c.tableId === pb.table.id))
      assert.ok(lb.some((c: any) => c.tableId === pb.table.id) && !lb.some((c: any) => c.tableId === pa.table.id))
    })

    it('limite de chamados NOVOS por mesa: depois de 6 em 10 min o 7º é barrado (a equipe continua conseguindo atender)', async () => {
      const p = await mkPhone(A)
      for (let i = 0; i < 6; i++) {
        const r = await bellBy(p)
        assert.equal(r.status, 201, `chamado ${i + 1}`)
        const id = (await h.db.waiterCall.findFirstOrThrow({ where: { tableId: p.table.id, resolvedAt: null } })).id
        assert.equal((await h.adm(staff, 'POST', `/calls/${id}/resolve`)).status, 200)
      }
      const seventh = await bellBy(p)
      assert.equal(seventh.status, 429)
      assert.equal(seventh.body.code, 'RATE_LIMITED')
      assert.equal(await h.db.waiterCall.count({ where: { tableId: p.table.id } }), 6)
    })

    it('o índice do banco também impede dois chamados abertos na mesma mesa (defesa em profundidade)', async () => {
      const p = await mkPhone(A)
      await h.db.waiterCall.create({ data: { companyId: A.id, tableId: p.table.id } })
      await assert.rejects(h.db.waiterCall.create({ data: { companyId: A.id, tableId: p.table.id } }), /Unique constraint/)
    })
  })

  describe('avaliação depois de pagar', () => {
    it('recurso desligado: 404; o estado da mesa não menciona avaliação', async () => {
      const x = await paidTab(OFF)
      const r = await review({ slug: OFF.slug, code: x.t.qrCode, cookie: x.p.cookie }, { rating: 5 })
      assert.equal(r.status, 404)
      assert.equal((await x.p.tab()).body.review, null)
    })

    it('antes de pagar não avalia; depois de pagar o celular passa a oferecer a avaliação', async () => {
      const x = await openTab(A)
      assert.deepEqual((await x.p.tab()).body.review, { canReview: false, reviewed: false })
      const early = await review({ slug: A.slug, code: x.t.qrCode, cookie: x.p.cookie }, { rating: 5 })
      assert.equal(early.status, 409)
      assert.equal(early.body.code, 'NOT_PAID')
      await markPaid(x.tabId)
      const view = await x.p.tab()
      assert.equal(view.body.phase, 'PAID')
      assert.deepEqual(view.body.review, { canReview: true, reviewed: false })
    })

    it('envia nota e comentário; só uma por comanda; o celular passa a mostrar "já avaliou"', async () => {
      const x = await paidTab(A)
      const ctx = { slug: A.slug, code: x.t.qrCode, cookie: x.p.cookie }
      const stream = await h.openStream(A)
      try {
        const r = await review(ctx, { rating: 4, comment: '  Café ótimo, atendimento rápido!  ' })
        assert.equal(r.status, 201, JSON.stringify(r.body))
        const row = await h.db.review.findFirstOrThrow({ where: { tabId: x.tabId } })
        assert.equal(row.rating, 4)
        assert.equal(row.comment, 'Café ótimo, atendimento rápido!')
        const ev = await stream.waitFor((e) => e.data?.type === 'review.created' && e.data.tabId === x.tabId)
        assert.equal(ev.data.low, false)
        assert.equal(ev.data.rating, 4)
        assert.ok(!JSON.stringify(ev.data).includes('Café ótimo'), 'o comentário não viaja no evento (a tela busca na lista)')
      } finally {
        stream.close()
      }
      const again = await review(ctx, { rating: 1 })
      assert.equal(again.status, 409)
      assert.equal(again.body.code, 'ALREADY_REVIEWED')
      assert.equal((await h.db.review.findFirstOrThrow({ where: { tabId: x.tabId } })).rating, 4, 'a primeira vale')
      assert.deepEqual((await x.p.tab()).body.review, { canReview: false, reviewed: true })
    })

    it('cinco envios simultâneos gravam uma só avaliação', async () => {
      const x = await paidTab(A)
      const ctx = { slug: A.slug, code: x.t.qrCode, cookie: x.p.cookie }
      const rs = await Promise.all(Array.from({ length: 5 }, () => review(ctx, { rating: 5 })))
      assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => r.status)))
      assert.ok(rs.filter((r) => r.status !== 201).every((r) => r.body.code === 'ALREADY_REVIEWED'))
      assert.equal(await h.db.review.count({ where: { tabId: x.tabId } }), 1)
    })

    it('nota 1 ou 2 gera alerta de nota baixa; sem comentário guarda vazio', async () => {
      for (const [rating, low] of [[1, true], [2, true], [3, false]] as const) {
        const x = await paidTab(A)
        const stream = await h.openStream(A)
        try {
          assert.equal((await review({ slug: A.slug, code: x.t.qrCode, cookie: x.p.cookie }, { rating, comment: '   ' })).status, 201)
          const ev = await stream.waitFor((e) => e.data?.type === 'review.created' && e.data.tabId === x.tabId)
          assert.equal(ev.data.low, low, `nota ${rating}`)
        } finally {
          stream.close()
        }
        assert.equal((await h.db.review.findFirstOrThrow({ where: { tabId: x.tabId } })).comment, null)
      }
    })

    it('valida: nota fora de 1–5, não inteira, texto ou ausente; comentário grande; caractere nulo (que quebraria o banco)', async () => {
      const x = await paidTab(A)
      const ctx = { slug: A.slug, code: x.t.qrCode, cookie: x.p.cookie }
      for (const body of [{ rating: 0 }, { rating: 6 }, { rating: 2.5 }, { rating: '5' }, { rating: null }, {}, { rating: 5, comment: 'x'.repeat(501) }, { rating: 5, comment: 'oi\u0000tchau' }, { rating: 5, comment: 42 }]) {
        const r = await review(ctx, body)
        assert.equal(r.status, 400, JSON.stringify(body).slice(0, 60))
      }
      assert.equal(await h.db.review.count({ where: { tabId: x.tabId } }), 0)
      assert.equal((await review(ctx, { rating: 5, comment: 'x'.repeat(500) })).status, 201, '500 letras ainda cabe')
    })

    it('só avalia quem estava na comanda; outro celular na mesma mesa, ou sem cookie, não consegue', async () => {
      const x = await paidTab(A)
      const stranger = h.phone(A, x.t.qrCode)
      await stranger.enter() // mesa livre de novo: o estranho só tem o cookie de uma mesa vazia
      const r = await review({ slug: A.slug, code: x.t.qrCode, cookie: stranger.cookie }, { rating: 1, comment: 'sabotagem' })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'NOT_PAID')
      const none = await h.t(A.slug, 'POST', `/api/tenant/table/${x.t.qrCode}/review`, { body: { rating: 1 } })
      assert.equal(none.body.code, 'NOT_JOINED')
      assert.equal(await h.db.review.count({ where: { tabId: x.tabId } }), 0)
    })

    it('depois da janela de 2 h o "obrigado" some e a avaliação também; comanda cancelada nunca se avalia', async () => {
      const old = await openTab(A)
      await markPaid(old.tabId, new Date(Date.now() - 3 * 3600e3))
      const r = await review({ slug: A.slug, code: old.t.qrCode, cookie: old.p.cookie }, { rating: 5 })
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'NOT_PAID')
      const canceled = await openTab(A)
      await h.db.tab.update({ where: { id: canceled.tabId }, data: { status: 'CANCELED', canceledAt: new Date(), cancelReason: 'teste' } })
      assert.equal((await review({ slug: A.slug, code: canceled.t.qrCode, cookie: canceled.p.cookie }, { rating: 5 })).body.code, 'NOT_PAID')
    })

    it('avalia a comanda paga PELO FLUXO REAL (atendente cobra e registra o pagamento)', async () => {
      const x = await openTab(A)
      assert.equal((await h.adm(staff, 'POST', `/tabs/${x.tabId}/charge`)).status, 200)
      const total = (await h.adm(staff, 'GET', `/tabs/${x.tabId}`)).body.tab.totalCents
      assert.equal((await h.adm(staff, 'POST', `/tabs/${x.tabId}/payments`, { body: { idempotencyKey: randomUUID(), method: 'PIX', amountCents: total } })).status, 201)
      assert.equal((await review({ slug: A.slug, code: x.t.qrCode, cookie: x.p.cookie }, { rating: 5, comment: 'tudo certo' })).status, 201)
    })

    it('lista para o dono com resumo (média, distribuição); funcionário não vê; empresa B não vê a de A', async () => {
      const ra = await h.adm(A, 'GET', '/reviews')
      assert.equal(ra.status, 200, JSON.stringify(ra.body))
      const { summary, reviews } = ra.body
      assert.equal(summary.count, reviews.length)
      assert.ok(summary.count >= 6)
      const sum = Object.entries(summary.distribution as Record<string, number>).reduce((s, [k, v]) => s + Number(k) * v, 0)
      assert.equal(summary.average, Math.round((sum / summary.count) * 10) / 10)
      assert.equal(Object.values(summary.distribution as Record<string, number>).reduce((s, v) => s + v, 0), summary.count)
      assert.ok(reviews.every((r: any) => r.tableNumber !== null))
      assert.ok(reviews.some((r: any) => r.comment === 'tudo certo'))
      assert.equal((await h.adm(staff, 'GET', '/reviews')).status, 403)
      assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/reviews')).status, 401)
      assert.equal((await h.adm(OFF, 'GET', '/reviews')).status, 404)
      const rb = await h.adm(B, 'GET', '/reviews')
      assert.equal(rb.body.summary.count, 0)
      assert.equal(rb.body.summary.average, null)
    })

    it('comentário com HTML é guardado e devolvido como texto puro (a tela escapa; nada é executado no servidor)', async () => {
      const x = await paidTab(A)
      const html = '<img src=x onerror=alert(1)> <script>alert(2)</script>'
      assert.equal((await review({ slug: A.slug, code: x.t.qrCode, cookie: x.p.cookie }, { rating: 3, comment: html })).status, 201)
      const list = await h.adm(A, 'GET', '/reviews')
      assert.ok(list.body.reviews.some((r: any) => r.comment === html))
      assert.match(String(list.headers['content-type']), /application\/json/)
    })
  })

  describe('texto com caractere inválido', () => {
    it('o caractere nulo (que o Postgres recusa) vira 400 em qualquer campo livre, nunca 500', async () => {
      const cat = await h.mkCategory(A, 'Para NUL')
      const t = await nextTable(A)
      const p = h.phone(A, t.qrCode)
      await p.enter()
      const bad = 'a\u0000b'
      const rs = await Promise.all([
        p.order({ tabId: null, partySize: 2, note: bad, items: [{ productId: prod[A.slug]!, quantity: 1, choices: [] }] }),
        p.order({ tabId: null, partySize: 2, items: [{ productId: prod[A.slug]!, quantity: 1, note: bad, choices: [] }] }),
        h.adm(A, 'PUT', '/settings', { body: { wifiName: bad } }),
        h.adm(A, 'POST', '/products', { body: { name: bad, categoryId: cat, priceCents: 100, prepMinMinutes: 1, prepMaxMinutes: 2, servesMin: 1, servesMax: 1 } }),
        h.adm(A, 'POST', '/categories', { body: { name: bad } }),
        h.adm(A, 'POST', '/tables', { body: { number: bad } }),
      ])
      for (const r of rs) {
        assert.equal(r.status, 400, JSON.stringify(r.body))
        assert.equal(r.body.code, 'VALIDATION')
      }
      assert.equal(await h.db.order.count({ where: { tab: { tableId: t.id } } }), 0)
    })
  })

  describe('Wi-Fi na tela', () => {
    it('só aparece para quem está numa comanda, só com o recurso ligado e o nome preenchido', async () => {
      const put = await h.adm(A, 'PUT', '/settings', { body: { wifiName: 'Cafe-Clientes', wifiPassword: 'bemvindo2026' } })
      assert.equal(put.status, 200, JSON.stringify(put.body))
      const lurker = await mkPhone(A)
      assert.equal((await lurker.tab()).body.wifi, null, 'sem comanda: nada')
      const x = await openTab(A)
      assert.deepEqual((await x.p.tab()).body.wifi, { name: 'Cafe-Clientes', password: 'bemvindo2026' })
      const off = await h.adm(OFF, 'PUT', '/settings', { body: { wifiName: 'X' } })
      assert.equal(off.status, 403)
      assert.equal(off.body.code, 'FEATURE_OFF')
    })
  })
})
