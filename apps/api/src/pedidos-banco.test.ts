/**
 * Testes do BANCO do Dia 3: as regras que o próprio Postgres garante, mesmo que o código da API erre.
 * Aqui falamos SQL direto de propósito — se o código um dia tiver um bug, são estas regras que impedem o dado errado de entrar:
 *  - no máximo UMA comanda ativa por mesa;
 *  - comanda/pagamento só ficam "PAID/APPROVED" junto com a data correspondente;
 *  - nenhuma linha aponta para dados de OUTRA empresa (chaves compostas id + companyId);
 *  - número do pedido e chaves de idempotência não repetem; faixas de valores (centavos, quantidades, notas).
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

describe('banco do Dia 3 (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let sql: pg.Client
  let A: Co
  let B: Co
  let tableA1: string
  let tableA2: string
  let tableB1: string

  /** Executa e devolve o erro do Postgres (código SQLSTATE + nome da regra), ou falha se NÃO deu erro. */
  const rejects = async (q: string, params: unknown[] = []) => {
    try {
      await sql.query(q, params)
    } catch (e: any) {
      return { code: e.code as string, constraint: (e.constraint ?? '') as string, message: String(e.message) }
    }
    assert.fail(`o banco deveria ter recusado: ${q}`)
  }
  const tab = (companyId: string, tableId: string, over: Record<string, unknown> = {}) => {
    const o = { status: 'OPEN', serviceFeeBps: 1000, paidAt: null, canceledAt: null, ...over }
    return sql.query(
      `INSERT INTO tabs ("companyId","tableId","status","serviceFeeBps","paidAt","canceledAt") VALUES ($1,$2,$3::"TabStatus",$4,$5,$6) RETURNING id`,
      [companyId, tableId, o.status, o.serviceFeeBps, o.paidAt, o.canceledAt],
    ).then((r) => r.rows[0].id as string)
  }
  const order = (companyId: string, tabId: string, over: Record<string, unknown> = {}) => {
    const o = { number: Math.floor(Math.random() * 1e9), totalCents: 1000, key: randomUUID(), status: 'RECEIVED', canceledAt: null, note: null, deviceId: null, ...over }
    return sql.query(
      `INSERT INTO orders ("companyId","tabId","number","totalCents","idempotencyKey","status","canceledAt","note","deviceId") VALUES ($1,$2,$3,$4,$5,$6::"OrderStatus",$7,$8,$9) RETURNING id`,
      [companyId, tabId, o.number, o.totalCents, o.key, o.status, o.canceledAt, o.note, o.deviceId],
    ).then((r) => r.rows[0].id as string)
  }
  const payment = (companyId: string, tabId: string, over: Record<string, unknown> = {}) => {
    const o = { amountCents: 500, key: randomUUID(), status: 'PENDING', approvedAt: null, method: 'CASH', externalId: null, ...over }
    return sql.query(
      `INSERT INTO payments ("companyId","tabId","method","status","amountCents","idempotencyKey","approvedAt","externalId") VALUES ($1,$2,$3::"PaymentMethod",$4::"PaymentStatus",$5,$6,$7,$8) RETURNING id`,
      [companyId, tabId, o.method, o.status, o.amountCents, o.key, o.approvedAt, o.externalId],
    ).then((r) => r.rows[0].id as string)
  }

  before(async () => {
    h = await createHarness(adminUrl!)
    sql = new pg.Client({ connectionString: h.cfg.databaseUrl })
    await sql.connect()
    A = await h.mkCompany('banco-a')
    B = await h.mkCompany('banco-b')
    tableA1 = (await h.mkTable(A, '1')).id
    tableA2 = (await h.mkTable(A, '2')).id
    tableB1 = (await h.mkTable(B, '1')).id
  })
  after(async () => {
    await sql?.end()
    await h?.close()
  })

  describe('uma comanda ativa por mesa', () => {
    it('a segunda comanda ativa na mesma mesa é recusada, em qualquer estado ativo', async () => {
      const first = await tab(A.id, tableA1)
      for (const status of ['OPEN', 'BILL_REQUESTED', 'PAYING']) {
        const e = await rejects(`INSERT INTO tabs ("companyId","tableId","status","serviceFeeBps") VALUES ($1,$2,$3::"TabStatus",1000)`, [A.id, tableA1, status])
        assert.equal(e.code, '23505', status)
        assert.equal(e.constraint, 'tabs_one_active_per_table', status)
      }
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [first])
    })

    it('depois de paga ou cancelada, a mesa aceita uma comanda nova; o histórico fica', async () => {
      const t1 = await tab(A.id, tableA2)
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t1])
      const t2 = await tab(A.id, tableA2)
      await sql.query(`UPDATE tabs SET status='CANCELED', "canceledAt"=now() WHERE id=$1`, [t2])
      const t3 = await tab(A.id, tableA2)
      const { rows } = await sql.query(`SELECT count(*)::int AS n FROM tabs WHERE "tableId"=$1`, [tableA2])
      assert.equal(rows[0].n, 3)
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t3])
    })

    it('empresas diferentes podem ter comanda ativa em mesas com o mesmo número', async () => {
      const a = await tab(A.id, tableA1)
      const b = await tab(B.id, tableB1)
      assert.ok(a && b)
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id = ANY($1)`, [[a, b]])
    })
  })

  describe('estado e data andam juntos', () => {
    it('comanda PAID exige paidAt; paidAt sem PAID é recusado', async () => {
      assert.equal((await rejects(`INSERT INTO tabs ("companyId","tableId","status","serviceFeeBps") VALUES ($1,$2,'PAID',1000)`, [A.id, tableA1])).constraint, 'tabs_paid_consistent')
      assert.equal((await rejects(`INSERT INTO tabs ("companyId","tableId","status","serviceFeeBps","paidAt") VALUES ($1,$2,'OPEN',1000,now())`, [A.id, tableA1])).constraint, 'tabs_paid_consistent')
    })
    it('comanda CANCELED exige canceledAt', async () => {
      assert.equal((await rejects(`INSERT INTO tabs ("companyId","tableId","status","serviceFeeBps") VALUES ($1,$2,'CANCELED',1000)`, [A.id, tableA1])).constraint, 'tabs_canceled_consistent')
    })
    it('pedido CANCELED exige canceledAt', async () => {
      const t = await tab(A.id, tableA1)
      assert.equal((await rejects(`INSERT INTO orders ("companyId","tabId","number","totalCents","idempotencyKey","status") VALUES ($1,$2,1,100,$3,'CANCELED')`, [A.id, t, randomUUID()])).constraint, 'orders_canceled_consistent')
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t])
    })
    it('pagamento APPROVED exige approvedAt', async () => {
      const t = await tab(A.id, tableA1)
      assert.equal((await rejects(`INSERT INTO payments ("companyId","tabId","method","status","amountCents","idempotencyKey") VALUES ($1,$2,'CASH','APPROVED',100,$3)`, [A.id, t, randomUUID()])).constraint, 'payments_approved_consistent')
      assert.equal((await rejects(`INSERT INTO payments ("companyId","tabId","method","status","amountCents","idempotencyKey","approvedAt") VALUES ($1,$2,'CASH','PENDING',100,$3,now())`, [A.id, t, randomUUID()])).constraint, 'payments_approved_consistent')
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t])
    })
  })

  describe('nada aponta para outra empresa (chaves compostas)', () => {
    it('comanda da empresa A não pode usar a mesa da empresa B', async () => {
      assert.equal((await rejects(`INSERT INTO tabs ("companyId","tableId","serviceFeeBps") VALUES ($1,$2,1000)`, [A.id, tableB1])).code, '23503')
    })
    it('pedido, pagamento e avaliação da empresa B não podem entrar numa comanda da empresa A', async () => {
      const t = await tab(A.id, tableA1)
      assert.equal((await rejects(`INSERT INTO orders ("companyId","tabId","number","totalCents","idempotencyKey") VALUES ($1,$2,7,100,$3)`, [B.id, t, randomUUID()])).code, '23503')
      assert.equal((await rejects(`INSERT INTO payments ("companyId","tabId","method","amountCents","idempotencyKey") VALUES ($1,$2,'CASH',100,$3)`, [B.id, t, randomUUID()])).code, '23503')
      assert.equal((await rejects(`INSERT INTO reviews ("companyId","tabId","rating") VALUES ($1,$2,5)`, [B.id, t])).code, '23503')
      assert.equal((await rejects(`INSERT INTO tab_devices ("companyId","tabId","tokenHash","label") VALUES ($1,$2,'x','Celular 1')`, [B.id, t])).code, '23503')
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t])
    })
    it('o aparelho precisa ser da mesma EMPRESA (que seja da mesma comanda, quem confere é a API)', async () => {
      // Documenta o limite da regra: o banco garante a EMPRESA; que o aparelho é da mesma comanda é conferido pela API (testado em pedidos.test.ts).
      const t1 = await tab(A.id, tableA1)
      const dev = (await sql.query(`INSERT INTO tab_devices ("companyId","tabId","tokenHash","label") VALUES ($1,$2,'h1','Celular 1') RETURNING id`, [A.id, t1])).rows[0].id
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t1])
      const t2 = await tab(A.id, tableA1)
      assert.ok(await order(A.id, t2, { deviceId: dev }))
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t2])
    })
    it('chamado do garçom: a mesa precisa ser da mesma empresa; só um chamado aberto por mesa', async () => {
      assert.equal((await rejects(`INSERT INTO waiter_calls ("companyId","tableId") VALUES ($1,$2)`, [A.id, tableB1])).code, '23503')
      await sql.query(`INSERT INTO waiter_calls ("companyId","tableId") VALUES ($1,$2)`, [A.id, tableA1])
      assert.equal((await rejects(`INSERT INTO waiter_calls ("companyId","tableId") VALUES ($1,$2)`, [A.id, tableA1])).constraint, 'waiter_calls_one_open_per_table')
      await sql.query(`UPDATE waiter_calls SET "resolvedAt"=now() WHERE "companyId"=$1 AND "tableId"=$2`, [A.id, tableA1])
      await sql.query(`INSERT INTO waiter_calls ("companyId","tableId") VALUES ($1,$2)`, [A.id, tableA1]) // resolvido o anterior, pode chamar de novo
    })
    it('grupo de opções e opção: a opção de A não entra num grupo de B', async () => {
      const cat = await h.mkCategory(B, 'Opções')
      const pB = await h.mkProduct(B, cat)
      const groupB = (await sql.query(`INSERT INTO option_groups ("companyId","productId","name") VALUES ($1,$2,'G') RETURNING id`, [B.id, pB])).rows[0].id
      assert.equal((await rejects(`INSERT INTO option_choices ("companyId","groupId","name") VALUES ($1,$2,'x')`, [A.id, groupB])).code, '23503')
      assert.equal((await rejects(`INSERT INTO option_groups ("companyId","productId","name") VALUES ($1,$2,'G')`, [A.id, pB])).code, '23503')
    })
  })

  describe('número do pedido e idempotência', () => {
    it('o número do pedido não repete dentro da empresa, mas pode repetir em outra', async () => {
      const ta = await tab(A.id, tableA1)
      const tb = await tab(B.id, tableB1)
      await order(A.id, ta, { number: 4242 })
      assert.equal((await rejects(`INSERT INTO orders ("companyId","tabId","number","totalCents","idempotencyKey") VALUES ($1,$2,4242,100,$3)`, [A.id, ta, randomUUID()])).constraint, 'orders_companyId_number_key')
      assert.ok(await order(B.id, tb, { number: 4242 }))
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id = ANY($1)`, [[ta, tb]])
    })
    it('a mesma chave de idempotência não cria dois pedidos nem dois pagamentos', async () => {
      const t = await tab(A.id, tableA1)
      const key = randomUUID()
      await order(A.id, t, { key })
      assert.equal((await rejects(`INSERT INTO orders ("companyId","tabId","number","totalCents","idempotencyKey") VALUES ($1,$2,999999991,100,$3)`, [A.id, t, key])).constraint, 'orders_companyId_idempotencyKey_key')
      await payment(A.id, t, { key })
      assert.equal((await rejects(`INSERT INTO payments ("companyId","tabId","method","amountCents","idempotencyKey") VALUES ($1,$2,'PIX',100,$3)`, [A.id, t, key])).constraint, 'payments_companyId_idempotencyKey_key')
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t])
    })
    it('o mesmo pagamento do provedor (externalId) só existe uma vez; vários sem externalId podem existir', async () => {
      const t = await tab(A.id, tableA1)
      await payment(A.id, t, { method: 'MP_POINT', externalId: 'mp-123' })
      assert.equal((await rejects(`INSERT INTO payments ("companyId","tabId","method","amountCents","idempotencyKey","externalId") VALUES ($1,$2,'MP_POINT',100,$3,'mp-123')`, [A.id, t, randomUUID()])).constraint, 'payments_companyId_method_externalId_key')
      await payment(A.id, t)
      await payment(A.id, t)
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t])
    })
    it('o mesmo aparelho (hash) não entra duas vezes na mesma comanda; uma avaliação por comanda', async () => {
      const t = await tab(A.id, tableA1)
      await sql.query(`INSERT INTO tab_devices ("companyId","tabId","tokenHash","label") VALUES ($1,$2,'hash-1','Celular 1')`, [A.id, t])
      assert.equal((await rejects(`INSERT INTO tab_devices ("companyId","tabId","tokenHash","label") VALUES ($1,$2,'hash-1','Celular 2')`, [A.id, t])).code, '23505')
      await sql.query(`INSERT INTO reviews ("companyId","tabId","rating") VALUES ($1,$2,4)`, [A.id, t])
      assert.equal((await rejects(`INSERT INTO reviews ("companyId","tabId","rating") VALUES ($1,$2,5)`, [A.id, t])).constraint, 'reviews_companyId_tabId_key')
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t])
    })
  })

  describe('faixas de valores', () => {
    it('dinheiro: pedido, item e pagamento precisam ser positivos e limitados; nada de centavos quebrados', async () => {
      const t = await tab(A.id, tableA1)
      assert.equal((await rejects(`INSERT INTO orders ("companyId","tabId","number","totalCents","idempotencyKey") VALUES ($1,$2,11,0,$3)`, [A.id, t, randomUUID()])).constraint, 'orders_total_range')
      assert.equal((await rejects(`INSERT INTO orders ("companyId","tabId","number","totalCents","idempotencyKey") VALUES ($1,$2,12,-5,$3)`, [A.id, t, randomUUID()])).constraint, 'orders_total_range')
      assert.equal((await rejects(`INSERT INTO orders ("companyId","tabId","number","totalCents","idempotencyKey") VALUES ($1,$2,13,100000001,$3)`, [A.id, t, randomUUID()])).constraint, 'orders_total_range')
      assert.equal((await rejects(`INSERT INTO payments ("companyId","tabId","method","amountCents","idempotencyKey") VALUES ($1,$2,'CASH',0,$3)`, [A.id, t, randomUUID()])).constraint, 'payments_amount_range')
      assert.equal((await rejects(`INSERT INTO payments ("companyId","tabId","method","amountCents","idempotencyKey") VALUES ($1,$2,'CASH',-1,$3)`, [A.id, t, randomUUID()])).constraint, 'payments_amount_range')
      const o = await order(A.id, t)
      assert.equal((await rejects(`INSERT INTO order_items ("companyId","orderId","name","unitPriceCents","quantity") VALUES ($1,$2,'x',0,1)`, [A.id, o])).constraint, 'order_items_price_positive')
      assert.equal((await rejects(`INSERT INTO order_items ("companyId","orderId","name","unitPriceCents","quantity") VALUES ($1,$2,'x',100,0)`, [A.id, o])).constraint, 'order_items_quantity_range')
      assert.equal((await rejects(`INSERT INTO order_items ("companyId","orderId","name","unitPriceCents","quantity") VALUES ($1,$2,'x',100,100)`, [A.id, o])).constraint, 'order_items_quantity_range')
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t])
    })
    it('taxa de serviço entre 0% e 30%; pessoas na mesa entre 1 e 50; nota de 1 a 5', async () => {
      assert.equal((await rejects(`INSERT INTO tabs ("companyId","tableId","serviceFeeBps") VALUES ($1,$2,3001)`, [A.id, tableA2])).constraint, 'tabs_fee_range')
      assert.equal((await rejects(`INSERT INTO tabs ("companyId","tableId","serviceFeeBps") VALUES ($1,$2,-1)`, [A.id, tableA2])).constraint, 'tabs_fee_range')
      assert.equal((await rejects(`INSERT INTO tabs ("companyId","tableId","serviceFeeBps","partySize") VALUES ($1,$2,1000,0)`, [A.id, tableA2])).constraint, 'tabs_party_range')
      assert.equal((await rejects(`INSERT INTO tabs ("companyId","tableId","serviceFeeBps","partySize") VALUES ($1,$2,1000,51)`, [A.id, tableA2])).constraint, 'tabs_party_range')
      assert.equal((await rejects(`INSERT INTO company_settings ("companyId","serviceFeeBps","updatedAt") VALUES ($1,3001,now())`, [A.id])).constraint, 'company_settings_fee_range')
      const t = await tab(A.id, tableA2)
      assert.equal((await rejects(`INSERT INTO reviews ("companyId","tabId","rating") VALUES ($1,$2,0)`, [A.id, t])).constraint, 'reviews_rating_range')
      assert.equal((await rejects(`INSERT INTO reviews ("companyId","tabId","rating") VALUES ($1,$2,6)`, [A.id, t])).constraint, 'reviews_rating_range')
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t])
    })
    it('Wi-Fi: nome até 32 e senha até 63 caracteres (limite do padrão Wi-Fi)', async () => {
      assert.equal((await rejects(`INSERT INTO company_settings ("companyId","wifiName","updatedAt") VALUES ($1,$2,now())`, [A.id, 'x'.repeat(33)])).constraint, 'company_settings_wifi_length')
      assert.equal((await rejects(`INSERT INTO company_settings ("companyId","wifiPassword","updatedAt") VALUES ($1,$2,now())`, [A.id, 'x'.repeat(64)])).constraint, 'company_settings_wifi_length')
    })
  })

  describe('nada é apagado por engano', () => {
    it('mesa com comanda não pode ser apagada; comanda com pedido não pode ser apagada', async () => {
      const t = await tab(A.id, tableA2)
      assert.equal((await rejects(`DELETE FROM cafe_tables WHERE id=$1`, [tableA2])).code, '23503')
      await order(A.id, t)
      assert.equal((await rejects(`DELETE FROM tabs WHERE id=$1`, [t])).code, '23503')
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t])
    })
    it('apagar um produto não mexe no histórico: o item guarda nome e preço da hora do pedido', async () => {
      const cat = await h.mkCategory(A, 'Histórico')
      const p = await h.mkProduct(A, cat, { name: 'Café que vai sair do cardápio' })
      const t = await tab(A.id, tableA1)
      const o = await order(A.id, t)
      await sql.query(`INSERT INTO order_items ("companyId","orderId","productId","name","unitPriceCents","quantity","choices") VALUES ($1,$2,$3,'Café que vai sair do cardápio',1250,2,'[{"group":"Tamanho","name":"Grande","priceDeltaCents":300}]')`, [A.id, o, p])
      assert.equal((await h.adm(A, 'DELETE', `/products/${p}`)).status, 200)
      const { rows } = await sql.query(`SELECT name, "unitPriceCents", quantity, choices FROM order_items WHERE "orderId"=$1`, [o])
      assert.equal(rows.length, 1)
      assert.equal(rows[0].name, 'Café que vai sair do cardápio')
      assert.equal(rows[0].unitPriceCents, 1250)
      assert.deepEqual(rows[0].choices, [{ group: 'Tamanho', name: 'Grande', priceDeltaCents: 300 }])
      await sql.query(`UPDATE tabs SET status='PAID', "paidAt"=now() WHERE id=$1`, [t])
    })
  })
})
