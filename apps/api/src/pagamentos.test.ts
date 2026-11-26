/**
 * Testes dos PAGAMENTOS (Dia 3, passo 3.5), de ponta a ponta: HTTP + Postgres de verdade, Mercado Pago de MENTIRA (testing/fakeMp.ts).
 * Cobrem o que dá prejuízo: cobrar a mais, cobrar em dobro, dois atendentes pagando a mesma "última parte", aviso falso de pagamento,
 * valor divergente, aviso repetido, vazamento entre empresas, token vazando, empresa suspensa que ainda recebe aviso.
 * O que NÃO provam: que o Mercado Pago de verdade responde como o de mentira (homologação manual: docs/07-dia-3-pedidos.md).
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { after, afterEach, before, describe, it } from 'node:test'
import { createHarness, type Co } from './testing/harness.js'
import { createFakeMp } from './testing/fakeMp.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

const TOKEN = 'APP_USR-token-valido-123456'
const WH_SECRET = 'assinatura-secreta-do-webhook-A'
const TERMINAL = 'PAX_A910__SMARTPOS123'

describe('pagamentos (Postgres real + Mercado Pago de mentira)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  const mp = createFakeMp()
  let A: Co
  let B: Co
  let staff: Co
  const pao: Record<string, string> = {} // R$ 8,00 em cada empresa (slug → id do produto)
  let n = 0

  // ── atalhos ──
  const nextTable = (c: Co = A) => h.mkTable(c, String(++n))
  const items = (co: Co, qty = 2) => [{ productId: pao[co.slug]!, quantity: qty, choices: [] as string[] }]
  /** Mesa com comanda aberta pelo cliente: 2 × R$ 8,00 = 1600 + 10% = 1760. */
  const openTab = async (co: Co = A, qty = 2) => {
    const t = await nextTable(co)
    const p = h.phone(co, t.qrCode)
    await p.enter()
    const r = await p.order({ tabId: null, partySize: 2, items: items(co, qty) })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return { p, tabId: r.body.tabId as string, code: t.qrCode }
  }
  const TOTAL = 1760
  const charge = (tabId: string, c: Co = staff) => h.adm(c, 'POST', `/tabs/${tabId}/charge`)
  const pay = (tabId: string, o: { method?: string; amountCents: number; key?: string; note?: string }, c: Co = staff) =>
    h.adm(c, 'POST', `/tabs/${tabId}/payments`, { body: { idempotencyKey: o.key ?? randomUUID(), method: o.method ?? 'CASH', amountCents: o.amountCents, ...(o.note ? { note: o.note } : {}) } })
  const point = (tabId: string, amountCents: number, key = randomUUID(), c: Co = staff) => h.adm(c, 'POST', `/tabs/${tabId}/point`, { body: { idempotencyKey: key, amountCents } })
  const cancelPay = (tabId: string, pid: string, reason = 'errei o valor', c: Co = staff) => h.adm(c, 'POST', `/tabs/${tabId}/payments/${pid}/cancel`, { body: { reason } })
  const tabOf = (tabId: string) => h.db.tab.findUniqueOrThrow({ where: { id: tabId } })
  const paysOf = (tabId: string) => h.db.payment.findMany({ where: { tabId }, orderBy: { createdAt: 'asc' } })
  const approvedSum = async (tabId: string) => (await paysOf(tabId)).filter((p) => p.status === 'APPROVED').reduce((s, p) => s + p.amountCents, 0)
  /** Uma comanda já em cobrança, pronta para receber pagamento. */
  const payingTab = async (co: Co = A, qty = 2) => {
    const x = await openTab(co, qty)
    assert.equal((await charge(x.tabId, co === A ? staff : co)).status, 200)
    return x
  }

  // ── webhook assinado como o Mercado Pago faz ──
  const sign = (secret: string, dataId: string, requestId = randomUUID(), ts = String(Date.now())) => ({
    'x-request-id': requestId,
    'x-signature': `ts=${ts},v1=${createHmac('sha256', secret).update(`id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`).digest('hex')}`,
  })
  const webhook = (c: Co, dataId: string, o: { secret?: string; headers?: Record<string, string>; body?: unknown; type?: string } = {}) =>
    h.t(c.slug, 'POST', `/api/tenant/webhooks/mercadopago?data.id=${encodeURIComponent(dataId)}&type=${o.type ?? 'order'}`, {
      headers: o.headers ?? sign(o.secret ?? WH_SECRET, dataId),
      body: o.body ?? { type: o.type ?? 'order', action: 'order.processed', data: { id: dataId } },
    })
  /** Cobra na maquininha e devolve o pagamento + a order do Mercado Pago de mentira. */
  const pointCharge = async (tabId: string, cents: number) => {
    const r = await point(tabId, cents)
    assert.equal(r.status, 201, JSON.stringify(r.body))
    const row = await h.db.payment.findUniqueOrThrow({ where: { id: r.body.payment.id } })
    assert.ok(row.externalId)
    return { payment: row, orderId: row.externalId!, res: r }
  }

  before(async () => {
    h = await createHarness(adminUrl!, { mpFetch: mp.fetch })
    A = await h.mkCompany('pag-a')
    B = await h.mkCompany('pag-b')
    staff = await h.mkStaff(A)
    const cat = await h.mkCategory(A)
    pao[A.slug] = await h.mkProduct(A, cat, { name: 'Pão de queijo', priceCents: 800 })
    pao[B.slug] = await h.mkProduct(B, await h.mkCategory(B), { name: 'Pão de queijo', priceCents: 800 })
  })
  // Uma maquininha atende uma cobrança por vez: cada teste deixa a maquininha livre para o próximo (direto no banco, só higiene de teste).
  afterEach(async () => { await h.db.payment.updateMany({ where: { method: 'MP_POINT', status: 'PENDING' }, data: { status: 'CANCELED' } }); mp.state.failCreate = null; mp.state.failGet = null; mp.state.cancelMode = 'now' })
  after(async () => { await h?.close() })

  describe('começar a cobrar', () => {
    it('exige login; comanda inexistente é 404; sem itens não cobra', async () => {
      const x = await openTab()
      assert.equal((await h.t(A.slug, 'POST', `/api/tenant/admin/tabs/${x.tabId}/charge`)).status, 401)
      assert.equal((await charge(randomUUID())).status, 404)
      assert.equal((await charge('nao-e-uuid')).status, 404)
      const t = await nextTable()
      const opened = await h.adm(staff, 'POST', '/tabs', { body: { tableId: t.id, partySize: 2 } })
      assert.equal(opened.status, 201)
      const r = await charge(opened.body.tab.id)
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'EMPTY_TAB')
    })

    it('abre → em pagamento; repetir é seguro; o celular só mostra "Aguardando pagamento" e não pede mais (D5)', async () => {
      const x = await openTab()
      const first = await charge(x.tabId)
      assert.equal(first.status, 200, JSON.stringify(first.body))
      assert.equal(first.body.changed, true)
      assert.equal((await tabOf(x.tabId)).status, 'PAYING')
      const again = await charge(x.tabId)
      assert.equal(again.body.changed, false)
      const view = await x.p.tab()
      assert.equal(view.body.phase, 'PAYING')
      assert.equal(view.body.canOrder, false)
      const late = await x.p.order({ tabId: x.tabId, items: items(A, 1) })
      assert.equal(late.status, 409)
    })

    it('comanda paga ou cancelada não volta a cobrar', async () => {
      const x = await payingTab()
      assert.equal((await pay(x.tabId, { amountCents: TOTAL })).status, 201)
      const r = await charge(x.tabId)
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'TAB_CLOSED')
    })
  })

  describe('pagamento registrado pelo atendente', () => {
    it('antes de cobrar não registra; valor inválido é 400', async () => {
      const x = await openTab()
      const early = await pay(x.tabId, { amountCents: 500 })
      assert.equal(early.status, 409)
      assert.equal(early.body.code, 'NOT_PAYING')
      await charge(x.tabId)
      for (const amountCents of [0, -5, 1.5, '10', null, 1e12]) {
        const r = await h.adm(staff, 'POST', `/tabs/${x.tabId}/payments`, { body: { idempotencyKey: randomUUID(), method: 'CASH', amountCents } })
        assert.equal(r.status, 400, String(amountCents))
      }
      const noKey = await h.adm(staff, 'POST', `/tabs/${x.tabId}/payments`, { body: { method: 'CASH', amountCents: 100 } })
      assert.equal(noKey.status, 400)
      const badMethod = await h.adm(staff, 'POST', `/tabs/${x.tabId}/payments`, { body: { idempotencyKey: randomUUID(), method: 'MP_POINT', amountCents: 100 } })
      assert.equal(badMethod.status, 400, 'maquininha Mercado Pago só entra pelo aviso do Mercado Pago')
      assert.equal((await paysOf(x.tabId)).length, 0)
    })

    it('conta dividida: parte em dinheiro, parte no Pix, resto no cartão → vira PAGA só quando tudo está coberto', async () => {
      const x = await payingTab()
      const a = await pay(x.tabId, { method: 'CASH', amountCents: 1000, note: 'troco para 50' })
      assert.equal(a.status, 201, JSON.stringify(a.body))
      assert.equal(a.body.payment.status, 'APPROVED')
      assert.equal(a.body.tabSettled, false)
      assert.equal((await tabOf(x.tabId)).status, 'PAYING')
      const b = await pay(x.tabId, { method: 'PIX', amountCents: 500 })
      assert.equal(b.body.tabSettled, false)
      const detail = await h.adm(staff, 'GET', `/tabs/${x.tabId}`)
      assert.equal(detail.body.tab.paidCents, 1500)
      assert.equal(detail.body.tab.remainingCents, 260)
      const c = await pay(x.tabId, { method: 'CARD', amountCents: 260 })
      assert.equal(c.status, 201)
      assert.equal(c.body.tabSettled, true)
      const done = await tabOf(x.tabId)
      assert.equal(done.status, 'PAID')
      assert.ok(done.paidAt)
      assert.equal(await approvedSum(x.tabId), TOTAL)
      assert.equal((await x.p.tab()).body.phase, 'PAID')
    })

    it('não deixa passar do que falta pagar e informa o saldo; depois de paga recusa', async () => {
      const x = await payingTab()
      await pay(x.tabId, { amountCents: 1000 })
      const over = await pay(x.tabId, { amountCents: 800 })
      assert.equal(over.status, 409)
      assert.equal(over.body.code, 'OVERPAY')
      assert.equal(over.body.remainingCents, 760)
      assert.equal(over.body.availableCents, 760)
      assert.equal(await approvedSum(x.tabId), 1000)
      assert.equal((await pay(x.tabId, { amountCents: 760 })).status, 201)
      const after = await pay(x.tabId, { amountCents: 1 })
      assert.equal(after.status, 409)
      assert.equal(after.body.code, 'TAB_CLOSED')
    })

    it('a mesma tentativa repetida (duplo clique, rede falhou) devolve o mesmo pagamento, sem duplicar', async () => {
      const x = await payingTab()
      const key = randomUUID()
      const a = await pay(x.tabId, { amountCents: 700, key })
      const b = await pay(x.tabId, { amountCents: 700, key })
      assert.equal(a.status, 201)
      assert.equal(b.status, 200)
      assert.equal(b.body.replay, true)
      assert.equal(a.body.payment.id, b.body.payment.id)
      assert.equal((await paysOf(x.tabId)).length, 1)
      const other = await pay(x.tabId, { amountCents: 701, key })
      assert.equal(other.status, 409)
      assert.equal(other.body.code, 'IDEMPOTENCY_CONFLICT')
      const y = await payingTab()
      const cross = await pay(y.tabId, { amountCents: 700, key })
      assert.equal(cross.status, 409, 'a chave de outra comanda não pode ser reaproveitada')
      assert.equal((await paysOf(y.tabId)).length, 0)
    })

    it('concorrência: 10 pagamentos de R$ 2,20 ao mesmo tempo numa conta de R$ 17,60 → exatamente 8 passam, soma = total', async () => {
      const x = await payingTab()
      const rs = await Promise.all(Array.from({ length: 10 }, () => pay(x.tabId, { amountCents: 220 })))
      const ok = rs.filter((r) => r.status === 201)
      const no = rs.filter((r) => r.status === 409)
      assert.equal(ok.length, 8, JSON.stringify(rs.map((r) => r.status)))
      assert.equal(no.length, 2)
      assert.ok(no.every((r) => ['OVERPAY', 'TAB_CLOSED'].includes(r.body.code)), JSON.stringify(no.map((r) => r.body)))
      assert.equal(await approvedSum(x.tabId), TOTAL)
      assert.equal((await tabOf(x.tabId)).status, 'PAID')
      assert.equal(rs.filter((r) => r.body.tabSettled).length, 1, 'só uma das chamadas fecha a conta')
    })

    it('duas pessoas pagam a "última parte" ao mesmo tempo: uma passa, a outra recebe 409', async () => {
      const x = await payingTab()
      await pay(x.tabId, { amountCents: 1000 })
      const [r1, r2] = await Promise.all([pay(x.tabId, { amountCents: 760, method: 'CASH' }, A), pay(x.tabId, { amountCents: 760, method: 'PIX' }, staff)])
      assert.deepEqual([r1.status, r2.status].sort(), [201, 409])
      assert.equal(await approvedSum(x.tabId), TOTAL)
    })

    it('a mesma chave usada 5 vezes em paralelo cria um único pagamento', async () => {
      const x = await payingTab()
      const key = randomUUID()
      const rs = await Promise.all(Array.from({ length: 5 }, () => pay(x.tabId, { amountCents: 400, key })))
      assert.ok(rs.every((r) => r.status === 200 || r.status === 201))
      assert.equal(rs.filter((r) => r.status === 201).length, 1)
      assert.equal((await paysOf(x.tabId)).length, 1)
    })
  })

  describe('desfazer pagamento', () => {
    it('exige motivo; cancela e devolve o saldo; repetir é seguro; manter o histórico (D4)', async () => {
      const x = await payingTab()
      const p1 = await pay(x.tabId, { amountCents: 1000 })
      const pid = p1.body.payment.id as string
      assert.equal((await h.adm(staff, 'POST', `/tabs/${x.tabId}/payments/${pid}/cancel`, { body: {} })).status, 400)
      const c = await cancelPay(x.tabId, pid)
      assert.equal(c.status, 200, JSON.stringify(c.body))
      assert.equal(c.body.changed, true)
      assert.equal(c.body.payment.status, 'CANCELED')
      assert.match(c.body.payment.note, /errei o valor/)
      assert.equal(await approvedSum(x.tabId), 0)
      assert.equal((await cancelPay(x.tabId, pid)).body.changed, false)
      assert.equal((await paysOf(x.tabId)).length, 1, 'nada é apagado')
      assert.equal((await pay(x.tabId, { amountCents: TOTAL })).status, 201, 'o saldo voltou ao total')
    })

    it('depois que a comanda foi paga não dá mais para desfazer; pagamento de outra comanda/empresa é 404', async () => {
      const x = await payingTab()
      const p = await pay(x.tabId, { amountCents: TOTAL })
      const late = await cancelPay(x.tabId, p.body.payment.id)
      assert.equal(late.status, 409)
      assert.equal(late.body.code, 'NOT_PAYING')
      const y = await payingTab()
      assert.equal((await cancelPay(y.tabId, p.body.payment.id)).status, 404, 'pagamento de outra comanda')
      assert.equal((await cancelPay(x.tabId, randomUUID())).status, 404)
    })

    it('reabrir a comanda em cobrança mantém o que já foi pago (D3) e a conta só fecha quando tudo estiver coberto', async () => {
      const x = await payingTab()
      await pay(x.tabId, { amountCents: 1000 })
      const re = await h.adm(staff, 'POST', `/tabs/${x.tabId}/reopen`)
      assert.equal(re.body.changed, true)
      assert.equal(await approvedSum(x.tabId), 1000)
      assert.equal((await tabOf(x.tabId)).status, 'OPEN')
      const add = await h.adm(staff, 'POST', `/tabs/${x.tabId}/orders`, { body: { idempotencyKey: randomUUID(), items: items(A, 1) } }) // +800 (+80 taxa)
      assert.equal(add.status, 201, JSON.stringify(add.body))
      await charge(x.tabId)
      const d = await h.adm(staff, 'GET', `/tabs/${x.tabId}`)
      assert.equal(d.body.tab.totalCents, 2640)
      assert.equal(d.body.tab.remainingCents, 1640)
      assert.equal((await pay(x.tabId, { amountCents: 1640 })).body.tabSettled, true)
    })

    it('cancelar pedido que deixaria a comanda paga a mais é recusado; cancelar o que passa a estar coberto fecha a conta', async () => {
      const x = await payingTab()
      await h.adm(staff, 'POST', `/tabs/${x.tabId}/reopen`)
      const extra = await h.adm(staff, 'POST', `/tabs/${x.tabId}/orders`, { body: { idempotencyKey: randomUUID(), items: items(A, 1) } })
      await charge(x.tabId) // total 2640
      await pay(x.tabId, { amountCents: 1800 })
      const refused = await h.adm(staff, 'POST', `/orders/${extra.body.order.id}/cancel`, { body: { reason: 'cliente desistiu' } })
      assert.equal(refused.status, 409)
      assert.equal(refused.body.code, 'OVERPAID')
      await cancelPay(x.tabId, (await paysOf(x.tabId))[0]!.id)
      await pay(x.tabId, { amountCents: 1760 })
      const ok = await h.adm(staff, 'POST', `/orders/${extra.body.order.id}/cancel`, { body: { reason: 'cliente desistiu' } })
      assert.equal(ok.status, 200, JSON.stringify(ok.body))
      assert.equal(ok.body.tabSettled, true)
      assert.equal((await tabOf(x.tabId)).status, 'PAID')
    })
  })

  describe('conta Mercado Pago do restaurante (segredos)', () => {
    it('só o dono conecta; funcionário vê apenas se a maquininha está pronta; nada de token na resposta', async () => {
      const get0 = await h.adm(A, 'GET', '/payments/mercadopago')
      assert.equal(get0.status, 200)
      assert.equal(get0.body.connected, false)
      assert.equal(get0.body.available, true)
      assert.match(get0.body.webhookUrl, /\/api\/tenant\/webhooks\/mercadopago$/)

      const denied = await h.adm(staff, 'PUT', '/payments/mercadopago', { body: { accessToken: TOKEN, webhookSecret: WH_SECRET } })
      assert.equal(denied.status, 403)

      const put = await h.adm(A, 'PUT', '/payments/mercadopago', { body: { accessToken: TOKEN, webhookSecret: WH_SECRET } })
      assert.equal(put.status, 200, JSON.stringify(put.body))
      assert.equal(put.body.connected, true)
      assert.equal(put.body.pointReady, false)
      assert.equal(put.body.tokenHint, '…3456')
      const everything = JSON.stringify([put.body, (await h.adm(A, 'GET', '/payments/mercadopago')).body, (await h.adm(staff, 'GET', '/payments/mercadopago')).body])
      assert.ok(!everything.includes(TOKEN) && !everything.includes(WH_SECRET) && !/APP_USR/.test(everything), 'nenhum segredo nas respostas')

      const s = await h.adm(staff, 'GET', '/payments/mercadopago')
      assert.equal(s.body.connected, true)
      assert.equal(s.body.tokenHint, undefined)
      assert.equal(s.body.webhookUrl, undefined)
      assert.equal(s.body.terminalId, undefined)
    })

    it('no banco o token e a assinatura ficam criptografados (nunca em texto puro)', async () => {
      const row = await h.db.paymentAccount.findUniqueOrThrow({ where: { companyId: A.id } })
      for (const v of [row.accessTokenEnc, row.webhookSecretEnc]) {
        assert.match(v, /^v1\./)
        assert.ok(!v.includes('APP_USR') && !v.includes(TOKEN) && !v.includes(WH_SECRET))
      }
      const raw = await h.db.$queryRaw<{ t: string }[]>`SELECT row_to_json(p)::text AS t FROM payment_accounts p WHERE "companyId" = ${A.id}::uuid`
      assert.ok(!raw[0]!.t.includes(TOKEN) && !raw[0]!.t.includes(WH_SECRET))
    })

    it('valida o formato: token sem prefixo, assinatura curta, primeira conexão incompleta, código de maquininha estranho', async () => {
      assert.equal((await h.adm(B, 'PUT', '/payments/mercadopago', { body: { accessToken: 'qualquercoisa', webhookSecret: WH_SECRET } })).status, 400)
      assert.equal((await h.adm(B, 'PUT', '/payments/mercadopago', { body: { accessToken: TOKEN, webhookSecret: 'curta' } })).status, 400)
      const half = await h.adm(B, 'PUT', '/payments/mercadopago', { body: { accessToken: TOKEN } })
      assert.equal(half.status, 400)
      assert.equal((await h.adm(A, 'PUT', '/payments/mercadopago', { body: { terminalId: '../../etc' } })).status, 400)
      assert.equal((await h.db.paymentAccount.count({ where: { companyId: B.id } })), 0)
    })

    it('testar a conexão lista as maquininhas; escolher a maquininha mantém o token; limpar a escolha é possível', async () => {
      const t = await h.adm(A, 'POST', '/payments/mercadopago/test')
      assert.equal(t.status, 200, JSON.stringify(t.body))
      assert.equal(t.body.terminals.length, 2)
      assert.equal((await h.adm(staff, 'POST', '/payments/mercadopago/test')).status, 403)
      const set = await h.adm(A, 'PUT', '/payments/mercadopago', { body: { terminalId: TERMINAL } })
      assert.equal(set.body.terminalId, TERMINAL)
      assert.equal(set.body.pointReady, true)
      assert.equal((await h.adm(A, 'POST', '/payments/mercadopago/test')).status, 200, 'o token continua valendo')
      const cleared = await h.adm(A, 'PUT', '/payments/mercadopago', { body: { terminalId: null } })
      assert.equal(cleared.body.pointReady, false)
      await h.adm(A, 'PUT', '/payments/mercadopago', { body: { terminalId: TERMINAL } })
    })

    it('token recusado pelo Mercado Pago vira mensagem clara (não 500)', async () => {
      const saved = mp.state.validToken
      mp.state.validToken = 'APP_USR-outro-token-999999'
      const t = await h.adm(A, 'POST', '/payments/mercadopago/test')
      mp.state.validToken = saved
      assert.equal(t.status, 409)
      assert.equal(t.body.code, 'MP_TOKEN_REJECTED')
    })

    it('sem SECRETS_KEY no servidor: conectar, testar e cobrar dão 503 explicando; o aviso também', async () => {
      const key = h.cfg.secretsKey
      h.cfg.secretsKey = null
      try {
        const get = await h.adm(A, 'GET', '/payments/mercadopago')
        assert.equal(get.body.available, false)
        const put = await h.adm(A, 'PUT', '/payments/mercadopago', { body: { accessToken: TOKEN, webhookSecret: WH_SECRET } })
        assert.equal(put.status, 503)
        assert.equal(put.body.code, 'SECRETS_KEY_MISSING')
        const x = await payingTab()
        assert.equal((await point(x.tabId, 500)).status, 503)
        assert.equal((await webhook(A, 'ORDX')).status, 503)
      } finally {
        h.cfg.secretsKey = key
      }
    })

    it('chave do servidor trocada: o token guardado fica ilegível e o sistema pede para reconectar (sem quebrar)', async () => {
      const key = h.cfg.secretsKey
      h.cfg.secretsKey = Buffer.alloc(32, 7)
      try {
        const x = await payingTab()
        const r = await point(x.tabId, 500)
        assert.equal(r.status, 409)
        assert.equal(r.body.code, 'MP_SECRET_UNREADABLE')
        assert.equal((await h.db.payment.count({ where: { tabId: x.tabId } })), 0, 'não deixa registro pendurado')
        assert.equal((await webhook(A, 'ORDX')).status, 503)
      } finally {
        h.cfg.secretsKey = key
      }
    })

    it('o pacote de exportação leva só os dados não secretos da conta (nunca token nem assinatura)', async () => {
      const r = await h.call('POST', `/api/platform/companies/${A.id}/export`, { cookie: h.panel })
      assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300))
      const text = r.raw.toString('utf8')
      assert.ok(!text.includes(TOKEN) && !text.includes(WH_SECRET) && !/accessTokenEnc|webhookSecretEnc|v1\.[\w-]{10,}\.[\w-]+\.[\w-]+/.test(text), 'nenhum segredo (nem criptografado) no pacote')
      const data = JSON.parse(text)
      const acct = data.tenant?.paymentAccount ?? data.paymentAccount
      assert.equal(acct.terminalId, TERMINAL)
      assert.equal(acct.tokenHint, '…3456')
    })
  })

  describe('cobrança na maquininha (Point)', () => {
    it('exige conta conectada e maquininha escolhida; comanda tem que estar em cobrança', async () => {
      const noAcct = await openTab(B)
      await charge(noAcct.tabId, B)
      const r0 = await point(noAcct.tabId, 500, randomUUID(), B)
      assert.equal(r0.status, 409)
      assert.equal(r0.body.code, 'MP_NOT_CONNECTED')

      const open = await openTab()
      const r1 = await point(open.tabId, 500)
      assert.equal(r1.status, 409)
      assert.equal(r1.body.code, 'NOT_PAYING')
      assert.equal((await paysOf(open.tabId)).length, 0)

      await h.adm(A, 'PUT', '/payments/mercadopago', { body: { terminalId: null } })
      const x = await payingTab()
      const r2 = await point(x.tabId, 500)
      assert.equal(r2.status, 409)
      assert.equal(r2.body.code, 'NO_TERMINAL')
      await h.adm(A, 'PUT', '/payments/mercadopago', { body: { terminalId: TERMINAL } })
    })

    it('cria a cobrança PENDENTE com o formato certo, sem contar como paga e sem dado pessoal', async () => {
      const x = await payingTab()
      mp.seen.length = 0
      const { payment, orderId, res } = await pointCharge(x.tabId, 1000)
      assert.equal(res.body.payment.status, 'PENDING')
      assert.equal(payment.method, 'MP_POINT')
      assert.equal(payment.status, 'PENDING')
      assert.equal(payment.approvedAt, null)
      const [req] = mp.creates()
      assert.equal(req!.body.transactions.payments[0].amount, '10.00')
      assert.equal(req!.body.external_reference, payment.id)
      assert.equal(req!.headers['x-idempotency-key'], payment.id)
      assert.equal(req!.body.config.point.terminal_id, TERMINAL)
      assert.equal(req!.headers.authorization, `Bearer ${TOKEN}`)
      assert.ok(!JSON.stringify(req!.body).match(/payer|email|@|cpf/i))
      assert.equal(mp.orders.get(orderId)!.external_reference, payment.id)
      const d = await h.adm(staff, 'GET', `/tabs/${x.tabId}`)
      assert.equal(d.body.tab.paidCents, 0, 'pendente não conta (D3)')
      assert.equal((await tabOf(x.tabId)).status, 'PAYING')
      const cv = await x.p.tab()
      assert.equal(cv.body.tab.payments.length, 0, 'o celular não vê cobrança pendente')
    })

    it('repetir a mesma tentativa não cria 2ª cobrança no Mercado Pago', async () => {
      const x = await payingTab()
      const key = randomUUID()
      const before = mp.orders.size
      const a = await point(x.tabId, 700, key)
      const b = await point(x.tabId, 700, key)
      assert.equal(a.status, 201)
      assert.equal(b.status, 200)
      assert.equal(b.body.replay, true)
      assert.equal(a.body.payment.id, b.body.payment.id)
      assert.equal(mp.orders.size, before + 1)
      assert.equal((await paysOf(x.tabId)).length, 1)
      assert.equal((await point(x.tabId, 701, key)).body.code, 'IDEMPOTENCY_CONFLICT')
      await cancelPay(x.tabId, a.body.payment.id, 'teste')
    })

    it('uma maquininha atende uma cobrança por vez; o saldo "reservado" limita os pagamentos manuais', async () => {
      const x = await payingTab()
      const { payment } = await pointCharge(x.tabId, 1000)
      const busy = await point(x.tabId, 200)
      assert.equal(busy.status, 409)
      assert.equal(busy.body.code, 'TERMINAL_BUSY')
      const y = await payingTab()
      assert.equal((await point(y.tabId, 200)).body.code, 'TERMINAL_BUSY', 'vale para a empresa toda (é uma só maquininha)')

      const over = await pay(x.tabId, { amountCents: 800 }) // total 1760 − 1000 aguardando = 760
      assert.equal(over.status, 409)
      assert.equal(over.body.code, 'OVERPAY')
      assert.equal(over.body.availableCents, 760)
      assert.equal((await pay(x.tabId, { amountCents: 760 })).status, 201)
      assert.equal((await tabOf(x.tabId)).status, 'PAYING', 'ainda falta confirmar a maquininha')
      await cancelPay(x.tabId, payment.id, 'fim do teste')
    })

    it('valor acima do saldo é recusado antes de falar com o Mercado Pago', async () => {
      const x = await payingTab()
      const before = mp.seen.length
      const r = await point(x.tabId, TOTAL + 1)
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'OVERPAY')
      assert.equal(mp.seen.length, before)
      assert.equal((await paysOf(x.tabId)).length, 0)
    })

    it('recusa do Mercado Pago (4xx): vira REJEITADO e a maquininha fica livre para tentar de novo', async () => {
      const x = await payingTab()
      mp.state.failCreate = 400
      const r = await point(x.tabId, 500)
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'MP_REJECTED')
      const [p] = await paysOf(x.tabId)
      assert.equal(p!.status, 'REJECTED')
      assert.match(p!.note!, /recusou/)
      const ok = await point(x.tabId, 500)
      assert.equal(ok.status, 201, 'não ficou travada')
      await cancelPay(x.tabId, ok.body.payment.id, 'fim do teste')
    })

    it('falha de rede (não sabemos se chegou): fica PENDENTE sem código; repetir a mesma tentativa conclui sem duplicar', async () => {
      const x = await payingTab()
      const key = randomUUID()
      mp.state.failCreate = 'network'
      const before = mp.orders.size
      const r = await point(x.tabId, 600, key)
      assert.equal(r.status, 502)
      assert.equal(r.body.code, 'MP_UNKNOWN')
      const [p] = await paysOf(x.tabId)
      assert.equal(p!.status, 'PENDING')
      assert.equal(p!.externalId, null)
      assert.equal(mp.orders.size, before)
      const retry = await point(x.tabId, 600, key)
      assert.equal(retry.status, 200, JSON.stringify(retry.body))
      assert.equal(retry.body.replay, true)
      assert.equal(mp.orders.size, before + 1)
      assert.ok((await h.db.payment.findUniqueOrThrow({ where: { id: p!.id } })).externalId)
      await cancelPay(x.tabId, p!.id, 'fim do teste')
    })

    it('com a cobrança pendente na maquininha não dá para cancelar a comanda nem reabri-la', async () => {
      const x = await payingTab()
      const { payment } = await pointCharge(x.tabId, 500)
      const re = await h.adm(staff, 'POST', `/tabs/${x.tabId}/reopen`)
      assert.equal(re.status, 409)
      assert.equal(re.body.code, 'POINT_PENDING')
      const ca = await h.adm(staff, 'POST', `/tabs/${x.tabId}/cancel`, { body: { reason: 'desistiu' } })
      assert.equal(ca.status, 409)
      assert.equal(ca.body.code, 'POINT_PENDING')
      assert.equal((await tabOf(x.tabId)).status, 'PAYING')
      await cancelPay(x.tabId, payment.id, 'fim do teste')
      assert.equal((await h.adm(staff, 'POST', `/tabs/${x.tabId}/reopen`)).status, 200)
    })

    it('desconectar o Mercado Pago com cobrança pendente é recusado', async () => {
      const x = await payingTab()
      const { payment } = await pointCharge(x.tabId, 500)
      const r = await h.adm(A, 'DELETE', '/payments/mercadopago')
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'HAS_PENDING')
      await cancelPay(x.tabId, payment.id, 'fim do teste')
    })
  })

  describe('cancelar cobrança na maquininha', () => {
    it('cancelamento imediato: o Mercado Pago cancela e o pagamento vira CANCELADO', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 500)
      mp.state.cancelMode = 'now'
      const r = await cancelPay(x.tabId, payment.id, 'cliente desistiu')
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.payment.status, 'CANCELED')
      assert.equal(mp.orders.get(orderId)!.status, 'canceled')
      const cancels = mp.seen.filter((s) => s.path === `/v1/orders/${orderId}/cancel`)
      assert.equal(cancels.length, 1)
      assert.ok(cancels[0]!.headers['x-idempotency-key'])
    })

    it('cancelamento assíncrono (202): continua PENDENTE até o aviso confirmar; depois vira CANCELADO', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 500)
      mp.state.cancelMode = 'async'
      const r = await cancelPay(x.tabId, payment.id, 'cliente desistiu')
      assert.equal(r.status, 202)
      assert.equal(r.body.pendingCancel, true)
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'PENDING')
      mp.setStatus(orderId, 'canceled')
      assert.equal((await webhook(A, orderId)).status, 200)
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'CANCELED')
      mp.state.cancelMode = 'now'
    })

    it('pagamento Mercado Pago já aprovado não se cancela aqui (o estorno é no app do Mercado Pago)', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 500)
      mp.pay(orderId)
      await webhook(A, orderId)
      const r = await cancelPay(x.tabId, payment.id)
      assert.equal(r.status, 409)
      assert.equal(r.body.code, 'MP_REFUNDS_ELSEWHERE')
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'APPROVED')
    })

    it('cobrança sem código (rede caiu antes) cancela só aqui, sem falar com o Mercado Pago', async () => {
      const x = await payingTab()
      mp.state.failCreate = 'network'
      await point(x.tabId, 500)
      const [p] = await paysOf(x.tabId)
      const before = mp.seen.length
      const r = await cancelPay(x.tabId, p!.id, 'rede caiu')
      assert.equal(r.status, 200)
      assert.equal(r.body.payment.status, 'CANCELED')
      assert.equal(mp.seen.length, before)
    })
  })

  describe('aviso do Mercado Pago (webhook)', () => {
    it('pagamento confirmado: confere a assinatura, pergunta ao Mercado Pago, aprova e fecha a conta; tempo real avisa a equipe', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, TOTAL)
      const stream = await h.openStream(A)
      try {
        mp.pay(orderId)
        mp.seen.length = 0
        const r = await webhook(A, orderId)
        assert.equal(r.status, 200, JSON.stringify(r.body))
        const p = await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })
        assert.equal(p.status, 'APPROVED')
        assert.ok(p.approvedAt)
        const t = await tabOf(x.tabId)
        assert.equal(t.status, 'PAID')
        assert.ok(t.paidAt)
        assert.ok(mp.seen.some((s) => s.method === 'GET' && s.path === `/v1/orders/${orderId}`), 'perguntou ao Mercado Pago em vez de acreditar no aviso')
        await stream.waitFor((e) => e.data?.type === 'payment.updated' && e.data.paymentId === payment.id)
        await stream.waitFor((e) => e.data?.type === 'tab.paid' && e.data.tabId === x.tabId)
      } finally {
        stream.close()
      }
      assert.equal((await x.p.tab()).body.phase, 'PAID')
    })

    it('parte na maquininha + parte no dinheiro: a conta só fecha quando as duas partes estão aprovadas', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 1000)
      await pay(x.tabId, { amountCents: 760 })
      assert.equal((await tabOf(x.tabId)).status, 'PAYING')
      mp.pay(orderId)
      await webhook(A, orderId)
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'APPROVED')
      assert.equal((await tabOf(x.tabId)).status, 'PAID')
      assert.equal(await approvedSum(x.tabId), TOTAL)
    })

    it('o mesmo aviso chegando duas ou três vezes (e em paralelo) aprova uma vez só', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, TOTAL)
      mp.pay(orderId)
      const rs = await Promise.all([webhook(A, orderId), webhook(A, orderId), webhook(A, orderId)])
      assert.ok(rs.every((r) => r.status === 200))
      const first = await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })
      assert.equal(first.status, 'APPROVED')
      assert.equal((await webhook(A, orderId)).status, 200)
      const again = await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })
      assert.equal(again.approvedAt!.getTime(), first.approvedAt!.getTime())
      assert.equal(await approvedSum(x.tabId), TOTAL)
    })

    it('assinatura ausente, errada, de outro segredo ou com id trocado: 401 e nada muda', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, TOTAL)
      mp.pay(orderId)
      mp.seen.length = 0
      const bad: Array<Record<string, string>> = [
        {},
        { 'x-signature': 'lixo', 'x-request-id': 'r' },
        sign('segredo-errado-qualquer', orderId),
        sign(WH_SECRET, 'OUTRA-ORDER'),
        { ...sign(WH_SECRET, orderId), 'x-request-id': 'outro-request-id' },
        { ...sign(WH_SECRET, orderId), 'x-signature': `ts=1,v1=${'0'.repeat(64)}` },
      ]
      for (const headers of bad) {
        const r = await webhook(A, orderId, { headers })
        assert.equal(r.status, 401, JSON.stringify(headers))
        assert.equal(r.body.code, 'BAD_SIGNATURE')
      }
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'PENDING')
      assert.equal(mp.seen.length, 0, 'aviso falso não faz nem uma chamada ao Mercado Pago')
      await webhook(A, orderId) // o verdadeiro continua funcionando
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'APPROVED')
    })

    it('nunca confia no corpo: aviso assinado dizendo "pago" enquanto o Mercado Pago diz "criado" não aprova', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 500)
      const r = await webhook(A, orderId, { body: { type: 'order', action: 'order.processed', status: 'processed', status_detail: 'accredited', total_paid_amount: '5.00', data: { id: orderId } } })
      assert.equal(r.status, 200)
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'PENDING')
      await cancelPay(x.tabId, payment.id, 'fim do teste')
    })

    it('valor divergente: o Mercado Pago diz que recebeu R$ 5,00 mas cobramos R$ 10,00 → continua PENDENTE, com nota e alerta', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 1000)
      mp.pay(orderId, 500)
      const stream = await h.openStream(A)
      try {
        assert.equal((await webhook(A, orderId)).status, 200)
        const p = await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })
        assert.equal(p.status, 'PENDING')
        assert.match(p.note!, /divergente/i)
        assert.equal(await approvedSum(x.tabId), 0)
        assert.equal((await tabOf(x.tabId)).status, 'PAYING')
        const ev = await stream.waitFor((e) => e.data?.type === 'payment.attention' && e.data.paymentId === payment.id)
        assert.equal(ev.data.reason, 'amount_mismatch')
      } finally {
        stream.close()
      }
      mp.setStatus(orderId, 'canceled')
      await webhook(A, orderId)
    })

    it('pago a mais também é divergente (não aprova)', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 500)
      mp.pay(orderId, 600)
      await webhook(A, orderId)
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'PENDING')
      mp.setStatus(orderId, 'canceled')
      await webhook(A, orderId)
    })

    it('recusado, cancelado ou expirado na maquininha: o pagamento deixa de estar pendente', async () => {
      for (const [mpStatus, expected] of [['failed', 'REJECTED'], ['canceled', 'CANCELED'], ['expired', 'CANCELED']] as const) {
        const x = await payingTab()
        const { payment, orderId } = await pointCharge(x.tabId, 500)
        mp.setStatus(orderId, mpStatus)
        assert.equal((await webhook(A, orderId)).status, 200)
        assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, expected, mpStatus)
        assert.equal((await tabOf(x.tabId)).status, 'PAYING')
        assert.equal((await point(x.tabId, 500).then(async (r) => { if (r.status === 201) await cancelPay(x.tabId, r.body.payment.id, 'teste'); return r.status })), 201, 'maquininha livre de novo')
      }
    })

    it('ainda na maquininha (at_terminal / action_required): nada muda', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 500)
      for (const s of ['at_terminal', 'action_required']) {
        mp.setStatus(orderId, s)
        assert.equal((await webhook(A, orderId)).status, 200)
        assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'PENDING')
      }
      await cancelPay(x.tabId, payment.id, 'fim do teste')
    })

    it('aprovação que chega DEPOIS de a cobrança ter sido cancelada aqui: o dinheiro entrou, então é registrado, com alerta', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 500)
      await cancelPay(x.tabId, payment.id, 'achei que tinha desistido') // cancelou aqui
      mp.pay(orderId) // mas o cliente já tinha passado o cartão
      const stream = await h.openStream(A)
      try {
        assert.equal((await webhook(A, orderId)).status, 200)
        const p = await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })
        assert.equal(p.status, 'APPROVED')
        assert.match(p.note!, /depois de cancelado/i)
        assert.equal((await stream.waitFor((e) => e.data?.type === 'payment.attention' && e.data.paymentId === payment.id)).data.reason, 'late_approval')
      } finally {
        stream.close()
      }
      assert.equal(await approvedSum(x.tabId), 500)
    })

    it('estorno no Mercado Pago: com a comanda ainda em cobrança o pagamento deixa de contar; com a comanda já paga só avisa', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 500)
      mp.pay(orderId)
      await webhook(A, orderId)
      assert.equal(await approvedSum(x.tabId), 500)
      mp.setStatus(orderId, 'refunded')
      await webhook(A, orderId)
      const p = await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })
      assert.equal(p.status, 'CANCELED')
      assert.match(p.note!, /estornado/i)
      assert.equal(await approvedSum(x.tabId), 0)

      const y = await payingTab()
      const c = await pointCharge(y.tabId, TOTAL)
      mp.pay(c.orderId)
      await webhook(A, c.orderId)
      assert.equal((await tabOf(y.tabId)).status, 'PAID')
      mp.setStatus(c.orderId, 'refunded')
      const stream = await h.openStream(A)
      try {
        await webhook(A, c.orderId)
        assert.equal((await stream.waitFor((e) => e.data?.type === 'payment.attention' && e.data.paymentId === c.payment.id)).data.reason, 'refunded')
      } finally {
        stream.close()
      }
      const kept = await h.db.payment.findUniqueOrThrow({ where: { id: c.payment.id } })
      assert.equal(kept.status, 'APPROVED', 'conta já fechada: nada é desfeito sozinho (D4)')
      assert.match(kept.note!, /estornado/i)
    })

    it('order desconhecida, referência que não é nossa e tópico irrelevante: 200 sem mexer em nada (o Mercado Pago não insiste)', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 500)
      const unknown = await webhook(A, 'ORDQUENAOEXISTE')
      assert.equal(unknown.status, 200)
      assert.equal(unknown.body.ignored, 'unknown_order')
      const topic = await webhook(A, orderId, { type: 'payment' })
      assert.equal(topic.body.ignored, 'topic')
      const o = mp.orders.get(orderId)!
      const ref = o.external_reference
      o.external_reference = randomUUID()
      mp.pay(orderId)
      const mismatch = await webhook(A, orderId)
      assert.equal(mismatch.body.ignored, 'reference_mismatch')
      o.external_reference = ref
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'PENDING')
      mp.setStatus(orderId, 'canceled')
      await webhook(A, orderId)
    })

    it('Mercado Pago fora do ar na hora do aviso: 502 (ele tenta de novo depois); nada muda; na 2ª tentativa funciona', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, TOTAL)
      mp.pay(orderId)
      mp.state.failGet = 500
      assert.equal((await webhook(A, orderId)).status, 502)
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'PENDING')
      mp.state.failGet = 'network'
      assert.equal((await webhook(A, orderId)).status, 502)
      assert.equal((await webhook(A, orderId)).status, 200)
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'APPROVED')
    })

    it('empresa sem conta Mercado Pago: aviso é ignorado (200), sem erro e sem falar com ninguém', async () => {
      const before = mp.seen.length
      const r = await webhook(B, 'ORDQUALQUER')
      assert.equal(r.status, 200)
      assert.equal(r.body.ignored, 'no_account')
      assert.equal(mp.seen.length, before)
    })

    it('isolamento: o aviso assinado com o segredo de A não vale no endereço de B, e a order de A não existe para B', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, 500)
      await h.adm(B, 'PUT', '/payments/mercadopago', { body: { accessToken: TOKEN, webhookSecret: 'assinatura-secreta-da-empresa-B', terminalId: TERMINAL } })
      mp.pay(orderId)
      assert.equal((await webhook(B, orderId, { secret: WH_SECRET })).status, 401, 'segredo de A no endereço de B')
      const own = await webhook(B, orderId, { secret: 'assinatura-secreta-da-empresa-B' })
      assert.equal(own.status, 200)
      assert.equal(own.body.ignored, 'unknown_order', 'B não enxerga pagamentos de A')
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'PENDING')
      await webhook(A, orderId)
      assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'APPROVED')
    })

    it('empresa SUSPENSA continua registrando pagamento que já foi feito (o cardápio fica fora, o dinheiro não se perde)', async () => {
      const x = await payingTab()
      const { payment, orderId } = await pointCharge(x.tabId, TOTAL)
      const susp = await h.call('POST', `/api/platform/companies/${A.id}/status`, { cookie: h.panel, body: { status: 'SUSPENDED', reason: 'teste' } })
      assert.equal(susp.status, 200, JSON.stringify(susp.body))
      try {
        h.ctx.tenants.invalidate()
        assert.equal((await h.t(A.slug, 'GET', '/api/tenant/info')).status, 403, 'suspensa mesmo')
        mp.pay(orderId)
        const r = await webhook(A, orderId)
        assert.equal(r.status, 200, JSON.stringify(r.body))
        assert.equal((await h.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, 'APPROVED')
        assert.equal((await tabOf(x.tabId)).status, 'PAID')
      } finally {
        await h.call('POST', `/api/platform/companies/${A.id}/status`, { cookie: h.panel, body: { status: 'ACTIVE' } })
        h.ctx.tenants.invalidate()
      }
    })
  })

  describe('isolamento entre empresas', () => {
    it('empresa B não vê, cobra, paga nem cancela nada de uma comanda da empresa A', async () => {
      const x = await payingTab()
      const p = await pay(x.tabId, { amountCents: 500 })
      const owner = B
      assert.equal((await charge(x.tabId, owner)).status, 404)
      assert.equal((await pay(x.tabId, { amountCents: 100 }, owner)).status, 404)
      assert.equal((await point(x.tabId, 100, randomUUID(), owner)).status, 404)
      assert.equal((await cancelPay(x.tabId, p.body.payment.id, 'x', owner)).status, 404)
      assert.equal((await h.adm(owner, 'GET', `/tabs/${x.tabId}`)).status, 404)
      assert.equal(await approvedSum(x.tabId), 500)
    })

    it('a chave de idempotência é por empresa: a mesma chave em outra empresa não colide', async () => {
      const key = randomUUID()
      const a = await payingTab()
      const b = await payingTab(B)
      assert.equal((await pay(a.tabId, { amountCents: 300, key })).status, 201)
      assert.equal((await pay(b.tabId, { amountCents: 300, key }, B)).status, 201)
      assert.equal(await approvedSum(b.tabId), 300)
    })
  })

  // Este bloco fica por ÚLTIMO de propósito: ele esgota o limite de assinaturas inválidas deste IP de teste.
  describe('proteção contra quem fica chutando assinatura', () => {
    it('depois de muitas assinaturas inválidas do mesmo IP o servidor passa a responder 429, até para o aviso verdadeiro', async () => {
      let last = 0
      for (let i = 0; i < 40; i++) {
        last = (await webhook(A, 'ORDX', { headers: { 'x-signature': 'ts=1,v1=' + '0'.repeat(64), 'x-request-id': 'r' } })).status
        if (last === 429) break
      }
      assert.equal(last, 429)
      assert.equal((await webhook(A, 'ORDX')).status, 429)
    })
  })
})
