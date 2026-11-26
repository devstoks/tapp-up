/**
 * Um Mercado Pago de MENTIRA para os testes: uma função no lugar do `fetch`, que guarda tudo o que recebeu e responde como a
 * documentação descreve. Serve para provar o nosso lado (o que enviamos, como reagimos). NÃO prova que o Mercado Pago de verdade
 * responde assim — isso só um teste com credenciais e maquininha reais mostra (ver docs/07-dia-3-pedidos.md).
 */
import { randomUUID } from 'node:crypto'
import { centsToMp } from '../lib/mercadopago.js'

export type FakeOrder = { id: string; status: string; status_detail: string; external_reference: string; total_paid_amount?: string; amount: string; terminal_id: string; idemKey: string | null }
export type SeenRequest = { method: string; path: string; headers: Record<string, string>; body: any }

export function createFakeMp() {
  const orders = new Map<string, FakeOrder>()
  const byIdem = new Map<string, string>()
  const seen: SeenRequest[] = []
  const state = {
    /** Próxima criação de order falha com este status HTTP (ou 'network' = a conexão cai). */
    failCreate: null as number | 'network' | null,
    failGet: null as number | 'network' | null,
    terminals: [{ id: 'PAX_A910__SMARTPOS123', operating_mode: 'PDV' }, { id: 'NEWLAND_N950__N950NCB000', operating_mode: 'STANDALONE' }],
    validToken: 'APP_USR-token-valido-123456',
    /** cancelamento: 'now' (200), 'async' (202) ou 'refuse' (409 cannot_cancel_order sem o cabeçalho; com ele 202). */
    cancelMode: 'now' as 'now' | 'async' | 'refuse',
  }
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  const fetchFake: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    seen.push({ method, path: url.pathname + url.search, headers, body })

    if (url.host !== 'api.mercadopago.com') return json(404, { message: 'host inesperado' })
    if (headers.authorization !== `Bearer ${state.validToken}`) return json(401, { message: 'invalid token', error: 'unauthorized' })

    if (method === 'GET' && url.pathname === '/terminals/v1/list') return json(200, { data: { terminals: state.terminals } })

    if (method === 'POST' && url.pathname === '/v1/orders') {
      if (state.failCreate === 'network') { state.failCreate = null; throw new TypeError('fetch failed') }
      if (state.failCreate) { const st = state.failCreate; state.failCreate = null; return json(st, { errors: [{ code: 'invalid_params', message: 'parâmetros inválidos' }] }) }
      const idem = headers['x-idempotency-key'] ?? null
      if (idem && byIdem.has(idem)) return json(200, toBody(orders.get(byIdem.get(idem)!)!)) // mesma chave = mesma order
      const o: FakeOrder = {
        id: `ORD${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`, status: 'created', status_detail: 'created',
        external_reference: body.external_reference, amount: body.transactions.payments[0].amount, terminal_id: body.config.point.terminal_id, idemKey: idem,
      }
      orders.set(o.id, o)
      if (idem) byIdem.set(idem, o.id)
      return json(201, toBody(o))
    }

    const m = /^\/v1\/orders\/([^/]+)(\/cancel)?$/.exec(url.pathname)
    if (m) {
      const o = orders.get(decodeURIComponent(m[1]!))
      if (!o) return json(404, { errors: [{ code: 'order_not_found', message: 'order não encontrada' }] })
      if (method === 'GET' && !m[2]) {
        if (state.failGet === 'network') { state.failGet = null; throw new TypeError('fetch failed') }
        if (state.failGet) { const st = state.failGet; state.failGet = null; return json(st, { message: 'erro' }) }
        return json(200, toBody(o))
      }
      if (method === 'POST' && m[2]) {
        if (o.status === 'processed') return json(409, { errors: [{ code: 'already_processed', message: 'já processada' }] })
        const atTerminal = headers['x-allow-cancelable-status'] === 'at_terminal'
        if (state.cancelMode === 'refuse' && !atTerminal) return json(409, { errors: [{ code: 'cannot_cancel_order', message: 'a order está na maquininha' }] })
        if (state.cancelMode === 'async' || atTerminal) return json(202, toBody(o))
        o.status = 'canceled'; o.status_detail = 'canceled'
        return json(200, toBody(o))
      }
    }
    return json(404, { message: `rota não prevista no Mercado Pago de mentira: ${method} ${url.pathname}` })
  }

  const toBody = (o: FakeOrder) => ({
    id: o.id, status: o.status, status_detail: o.status_detail, external_reference: o.external_reference,
    ...(o.total_paid_amount ? { total_paid_amount: o.total_paid_amount } : {}),
    transactions: { payments: [{ id: `PAY${o.id}`, amount: o.amount, ...(o.total_paid_amount ? { paid_amount: o.total_paid_amount } : {}), status: o.status, status_detail: o.status_detail }] },
  })

  return {
    fetch: fetchFake, orders, seen, state,
    /** O cliente pagou na maquininha. `paidCents` ≠ valor cobrado simula um aviso suspeito. */
    pay(id: string, paidCents?: number) {
      const o = orders.get(id)!
      o.status = 'processed'; o.status_detail = 'accredited'
      o.total_paid_amount = paidCents === undefined ? o.amount : centsToMp(paidCents)
    },
    setStatus(id: string, status: string, detail = status) { const o = orders.get(id)!; o.status = status; o.status_detail = detail },
    last: () => [...orders.values()].at(-1)!,
    creates: () => seen.filter((s) => s.method === 'POST' && s.path === '/v1/orders'),
  }
}
export type FakeMp = ReturnType<typeof createFakeMp>
