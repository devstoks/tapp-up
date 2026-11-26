/**
 * Testes das peças PURAS do Mercado Pago (sem banco, sem rede): criptografia dos segredos, assinatura do aviso (webhook),
 * conversão de dinheiro, tradução do estado do pedido e o formato exato do que enviamos ao Mercado Pago.
 * ATENÇÃO: o Mercado Pago aqui é um de mentira (testing/fakeMp.ts). Isto prova o NOSSO lado, não o deles.
 */
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { describe, it } from 'node:test'
import { MercadoPago, MpError, centsToMp, interpretOrder, mpToCents, verifyMpSignature } from './lib/mercadopago.js'
import { decryptSecret, encryptSecret, parseSecretsKey } from './lib/secrets.js'
import { loadConfig } from './env.js'
import { createFakeMp } from './testing/fakeMp.js'

describe('segredos guardados no banco (AES-256-GCM)', () => {
  const key = randomBytes(32)
  it('guarda e lê de volta; o texto guardado não contém o segredo', () => {
    const stored = encryptSecret('APP_USR-1234567890-abcdef', key)
    assert.match(stored, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/)
    assert.ok(!stored.includes('APP_USR'))
    assert.equal(decryptSecret(stored, key), 'APP_USR-1234567890-abcdef')
  })
  it('o mesmo segredo guardado duas vezes fica diferente (nonce novo)', () => {
    assert.notEqual(encryptSecret('x', key), encryptSecret('x', key))
  })
  it('chave errada, texto adulterado e lixo devolvem null (nunca lançam nem devolvem lixo)', () => {
    const stored = encryptSecret('segredo', key)
    assert.equal(decryptSecret(stored, randomBytes(32)), null)
    const [v, n, t, b] = stored.split('.')
    const flipped = Buffer.from(b!, 'base64url')
    flipped[0] = flipped[0]! ^ 1
    assert.equal(decryptSecret([v, n, t, flipped.toString('base64url')].join('.'), key), null)
    assert.equal(decryptSecret([v, n, Buffer.alloc(16).toString('base64url'), b].join('.'), key), null) // etiqueta trocada
    assert.equal(decryptSecret('lixo', key), null)
    assert.equal(decryptSecret('', key), null)
    assert.equal(decryptSecret('v2.a.b.c', key), null)
  })
  it('SECRETS_KEY: aceita 64 hex ou base64 de 32 bytes; vazia = sem chave; curta é erro', () => {
    const k = randomBytes(32)
    assert.deepEqual(parseSecretsKey(k.toString('hex')), k)
    assert.deepEqual(parseSecretsKey(k.toString('base64')), k)
    assert.equal(parseSecretsKey(undefined), null)
    assert.equal(parseSecretsKey('   '), null)
    assert.throws(() => parseSecretsKey('curta-demais'), /SECRETS_KEY inválida/)
    assert.throws(() => parseSecretsKey(randomBytes(16).toString('hex')), /32 bytes/)
  })
  it('loadConfig lê a SECRETS_KEY e recusa uma inválida sem mostrar o valor', () => {
    const base = { DATABASE_URL: 'postgresql://x', JWT_SECRET: 'segredo-de-teste-com-mais-de-32-caracteres!!' }
    const k = randomBytes(32)
    assert.deepEqual(loadConfig({ ...base, SECRETS_KEY: k.toString('hex') }).secretsKey, k)
    assert.equal(loadConfig(base).secretsKey, null)
    assert.throws(() => loadConfig({ ...base, SECRETS_KEY: 'valor-secreto-invalido' }), (e: Error) => /SECRETS_KEY/.test(e.message) && !e.message.includes('valor-secreto-invalido'))
  })
})

describe('dinheiro: centavos ↔ texto do Mercado Pago', () => {
  it('centsToMp usa 2 casas, sem erro de ponto flutuante', () => {
    assert.equal(centsToMp(0), '0.00')
    assert.equal(centsToMp(5), '0.05')
    assert.equal(centsToMp(1250), '12.50')
    assert.equal(centsToMp(1999), '19.99')
    assert.equal(centsToMp(100000), '1000.00')
    for (let c = 0; c < 5000; c += 7) assert.equal(mpToCents(centsToMp(c)), c)
  })
  it('mpToCents aceita "12.34", "12", 12.3 e recusa o resto', () => {
    assert.equal(mpToCents('12.34'), 1234)
    assert.equal(mpToCents('12'), 1200)
    assert.equal(mpToCents('12.3'), 1230)
    assert.equal(mpToCents(12.3), 1230)
    assert.equal(mpToCents(' 7.05 '), 705)
    for (const bad of ['', 'abc', '12.345', '-1.00', '1,50', '1e3', null, undefined, {}, '12.'] as unknown[]) assert.equal(mpToCents(bad), null, String(bad))
  })
})

describe('assinatura do aviso (x-signature)', () => {
  // Vetores calculados FORA do nosso código (openssl dgst -sha256 -hmac), seguindo a regra da documentação.
  const secret = 'segredo-do-webhook-123'
  const ts = '1742505638683'
  const V_FULL = '6716a48255c968c9d2799269f1661d16a7dcc7198bf09718fb6b5c0af8144171' // id:ord01abc;request-id:req-1234;ts:...;
  const V_NOREQ = '978b3dee32f276f0af8de1b5c489a6cc89a2346442b41e768eb238cb8d3cac4d' // id:ord01abc;ts:...;
  const ok = (over: Partial<Parameters<typeof verifyMpSignature>[0]> = {}) =>
    verifyMpSignature({ secret, xSignature: `ts=${ts},v1=${V_FULL}`, xRequestId: 'req-1234', dataId: 'ord01abc', ...over })

  it('aceita a assinatura correta (vetor externo)', () => assert.equal(ok(), true))
  it('o id entra em minúsculas na conta, mas o id original em maiúsculas também é aceito', () => {
    assert.equal(ok({ dataId: 'ORD01ABC' }), true)
  })
  it('sem x-request-id o par some do texto assinado', () => {
    assert.equal(ok({ xSignature: `ts=${ts},v1=${V_NOREQ}`, xRequestId: undefined }), true)
    assert.equal(ok({ xSignature: `ts=${ts},v1=${V_NOREQ}` }), false) // tem request-id agora: texto diferente
  })
  it('recusa: segredo errado, id trocado, ts trocado, request-id trocado, hash adulterado', () => {
    assert.equal(ok({ secret: 'outro-segredo' }), false)
    assert.equal(ok({ dataId: 'ord01abd' }), false)
    assert.equal(ok({ xSignature: `ts=${Number(ts) + 1},v1=${V_FULL}` }), false)
    assert.equal(ok({ xRequestId: 'req-9999' }), false)
    assert.equal(ok({ xSignature: `ts=${ts},v1=${V_FULL.replace(/.$/, (c) => (c === '0' ? '1' : '0'))}` }), false)
  })
  it('recusa: cabeçalho ausente, vazio, sem ts, sem v1, v1 que não é hex de 64, segredo vazio', () => {
    for (const x of [undefined, '', 'lixo', `ts=${ts}`, `v1=${V_FULL}`, `ts=${ts},v1=abc`, `ts=${ts},v1=${V_FULL}00`, `ts=,v1=${V_FULL}`]) assert.equal(ok({ xSignature: x }), false, String(x))
    assert.equal(ok({ secret: '' }), false)
  })
  it('aceita espaços depois da vírgula ("ts=..., v1=...") e ordem trocada', () => {
    assert.equal(ok({ xSignature: `ts=${ts}, v1=${V_FULL}` }), true)
    assert.equal(ok({ xSignature: `v1=${V_FULL},ts=${ts}` }), true)
  })
  it('hash em maiúsculas também vale (é o mesmo número)', () => assert.equal(ok({ xSignature: `ts=${ts},v1=${V_FULL.toUpperCase()}` }), true))
  it('coerência com o cálculo independente em Node para outros ids', () => {
    for (const id of ['abc', 'ORD123XYZ', 'a.b-c_d']) {
      const manifest = `id:${id.toLowerCase()};request-id:r;ts:5;`
      const v1 = createHmac('sha256', 'k'.repeat(20)).update(manifest).digest('hex')
      assert.equal(verifyMpSignature({ secret: 'k'.repeat(20), xSignature: `ts=5,v1=${v1}`, xRequestId: 'r', dataId: id }), true)
    }
  })
})

describe('estado do pedido do Mercado Pago → o nosso', () => {
  const o = (status: string, detail: string, paid?: string) => interpretOrder({ id: 'X', status, status_detail: detail, ...(paid ? { total_paid_amount: paid } : {}) })
  it('só "processed"+"accredited" é dinheiro recebido', () => {
    assert.deepEqual(o('processed', 'accredited', '24.00'), { outcome: 'APPROVED', paidCents: 2400 })
    assert.equal(o('processed', 'partially_refunded').outcome, 'PENDING') // não aprovamos no escuro
    assert.equal(o('processed', 'something_new').outcome, 'PENDING')
  })
  it('na maquininha / ainda não pago / desconhecido = pendente', () => {
    for (const s of ['created', 'at_terminal', 'action_required', 'processing', 'qualquer-coisa-nova', '']) assert.equal(o(s, s).outcome, 'PENDING', s)
  })
  it('falhou / cancelou / expirou / estornou', () => {
    assert.equal(o('failed', 'failed').outcome, 'REJECTED')
    assert.equal(o('canceled', 'canceled').outcome, 'CANCELED')
    assert.equal(o('expired', 'expired').outcome, 'CANCELED')
    assert.equal(o('refunded', 'refunded').outcome, 'REFUNDED')
  })
  it('lê o estado também de dentro de transactions.payments[0]', () => {
    const r = interpretOrder({ id: 'X', transactions: { payments: [{ status: 'processed', status_detail: 'accredited', paid_amount: '5.50' }] } })
    assert.deepEqual(r, { outcome: 'APPROVED', paidCents: 550 })
  })
})

describe('cliente do Mercado Pago (contra o de mentira)', () => {
  it('cria a order Point com o formato da documentação', async () => {
    const fake = createFakeMp()
    const mp = new MercadoPago(fake.state.validToken, fake.fetch)
    const r = await mp.createPointOrder({ terminalId: 'PAX_A910__SMARTPOS123', amountCents: 2450, externalReference: 'pay-1', idempotencyKey: 'pay-1' })
    assert.match(r.id, /^ORD/)
    const [req] = fake.creates()
    assert.equal(req!.headers.authorization, `Bearer ${fake.state.validToken}`)
    assert.equal(req!.headers['x-idempotency-key'], 'pay-1')
    assert.equal(req!.headers['content-type'], 'application/json')
    assert.equal(req!.body.type, 'point')
    assert.equal(req!.body.external_reference, 'pay-1')
    assert.equal(req!.body.expiration_time, 'PT10M')
    assert.equal(req!.body.transactions.payments[0].amount, '24.50') // TEXTO com 2 casas
    assert.equal(typeof req!.body.transactions.payments[0].amount, 'string')
    assert.equal(req!.body.config.point.terminal_id, 'PAX_A910__SMARTPOS123')
    assert.equal(req!.body.config.point.print_on_terminal, 'no_ticket')
    assert.ok(!JSON.stringify(req!.body).match(/payer|email|cpf|name/i), 'nenhum dado pessoal na cobrança')
  })
  it('a mesma chave de idempotência devolve a mesma order (não cria duas)', async () => {
    const fake = createFakeMp()
    const mp = new MercadoPago(fake.state.validToken, fake.fetch)
    const a = await mp.createPointOrder({ terminalId: 't', amountCents: 100, externalReference: 'p', idempotencyKey: 'k1' })
    const b = await mp.createPointOrder({ terminalId: 't', amountCents: 100, externalReference: 'p', idempotencyKey: 'k1' })
    assert.equal(a.id, b.id)
    assert.equal(fake.orders.size, 1)
  })
  it('token errado = MpError 401; rede caindo = MpError status 0; 4xx traz a mensagem do Mercado Pago', async () => {
    const fake = createFakeMp()
    await assert.rejects(new MercadoPago('APP_USR-errado-0000000', fake.fetch).getOrder('X'), (e: MpError) => e instanceof MpError && e.status === 401)
    const mp = new MercadoPago(fake.state.validToken, fake.fetch)
    fake.state.failCreate = 'network'
    await assert.rejects(mp.createPointOrder({ terminalId: 't', amountCents: 100, externalReference: 'p', idempotencyKey: 'a' }), (e: MpError) => e.status === 0)
    fake.state.failCreate = 400
    await assert.rejects(mp.createPointOrder({ terminalId: 't', amountCents: 100, externalReference: 'p', idempotencyKey: 'b' }), (e: MpError) => e.status === 400 && e.mpCode === 'invalid_params' && /inválidos/.test(e.message))
  })
  it('cancelar: 200 = cancelou; 202 = pedido à maquininha; "na maquininha" repete com o cabeçalho próprio', async () => {
    const fake = createFakeMp()
    const mp = new MercadoPago(fake.state.validToken, fake.fetch)
    const o = await mp.createPointOrder({ terminalId: 't', amountCents: 100, externalReference: 'p', idempotencyKey: 'c1' })
    assert.equal(await mp.cancelOrder(o.id, 'cancel-1'), 'canceled')
    const o2 = await mp.createPointOrder({ terminalId: 't', amountCents: 100, externalReference: 'p2', idempotencyKey: 'c2' })
    fake.state.cancelMode = 'async'
    assert.equal(await mp.cancelOrder(o2.id, 'cancel-2'), 'requested')
    const o3 = await mp.createPointOrder({ terminalId: 't', amountCents: 100, externalReference: 'p3', idempotencyKey: 'c3' })
    fake.state.cancelMode = 'refuse'
    assert.equal(await mp.cancelOrder(o3.id, 'cancel-3'), 'requested')
    const cancels = fake.seen.filter((s) => s.path.endsWith('/cancel') && s.path.includes(o3.id))
    assert.equal(cancels.length, 2)
    assert.equal(cancels[0]!.headers['x-allow-cancelable-status'], undefined)
    assert.equal(cancels[1]!.headers['x-allow-cancelable-status'], 'at_terminal')
  })
  it('lista as maquininhas sem inventar campos', async () => {
    const fake = createFakeMp()
    const list = await new MercadoPago(fake.state.validToken, fake.fetch).listTerminals()
    assert.deepEqual(list, [{ id: 'PAX_A910__SMARTPOS123', operatingMode: 'PDV' }, { id: 'NEWLAND_N950__N950NCB000', operatingMode: 'STANDALONE' }])
  })
})
