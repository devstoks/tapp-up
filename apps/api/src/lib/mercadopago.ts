/**
 * Mercado Pago — a conta é DE CADA RESTAURANTE (o dinheiro vai direto para ele; a UPVO nunca encosta).
 * Usamos a API de Orders para maquininha Point (a antiga "payment-intents" está marcada como legada na documentação).
 *
 * ┌─ ATENÇÃO ─────────────────────────────────────────────────────────────────────────────────────────────────────────┐
 * │ Este arquivo foi escrito a partir da DOCUMENTAÇÃO oficial (nov/2026) e testado contra um Mercado Pago de mentira  │
 * │ (src/pagamentos.test.ts + testing/fakeMp.ts). NÃO foi testado contra a API real: faltam credenciais de teste e uma maquininha.        │
 * │ Antes de cobrar cliente de verdade, rode o roteiro de homologação em docs/07-dia-3-pedidos.md (seção Mercado Pago).│
 * └────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * Fontes (conferidas em 25/11/2026):
 *  - Criar order Point:  POST https://api.mercadopago.com/v1/orders  (headers Authorization + X-Idempotency-Key;
 *    corpo: type "point", external_reference, transactions.payments[0].amount como TEXTO com 2 casas ("24.00"), config.point.terminal_id)
 *  - Consultar:          GET  /v1/orders/{id}
 *  - Cancelar:           POST /v1/orders/{id}/cancel  (200 = cancelou; 202 = pedido à maquininha, confirma por webhook)
 *  - Webhook:            tópico "order"; ações order.processed / canceled / refunded / failed / expired / action_required
 *  - Assinatura:         x-signature "ts=...,v1=..." ; manifesto "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" ; HMAC-SHA256 hex
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export const MP_BASE = 'https://api.mercadopago.com'

export class MpError extends Error {
  constructor(public status: number, public mpCode: string | null, message: string) {
    super(message)
  }
}

// ───────────── Dinheiro: centavos ↔ texto do Mercado Pago ─────────────
/** 1234 → "12.34" (o Mercado Pago exige exatamente 2 casas decimais, em texto). Só aritmética inteira: sem erro de ponto flutuante. */
export const centsToMp = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`

/** "12.34" | "12" | 12.3 → 1234 centavos. null se não for um valor monetário válido. */
export function mpToCents(v: unknown): number | null {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : ''
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return null
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0')
}

// ───────────── Assinatura do webhook ─────────────
/**
 * Confere se o aviso veio mesmo do Mercado Pago. Só quem tem a "assinatura secreta" da aplicação consegue gerar um v1 válido.
 * Sem x-signature, sem ts/v1 ou com hash diferente: recusa. Comparação em tempo constante (não vaza o hash aos poucos).
 * `data.id` entra em minúsculas (a documentação manda para ids alfanuméricos); por garantia, tenta também como veio.
 */
export function verifyMpSignature(a: { secret: string; xSignature: string | undefined; xRequestId: string | undefined; dataId: string | undefined }): boolean {
  if (!a.secret || !a.xSignature) return false
  let ts: string | undefined
  let v1: string | undefined
  for (const part of a.xSignature.split(',')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    const k = part.slice(0, i).trim()
    const val = part.slice(i + 1).trim()
    if (k === 'ts') ts = val
    else if (k === 'v1') v1 = val
  }
  if (!ts || !v1 || !/^[0-9a-fA-F]{64}$/.test(v1)) return false
  const given = Buffer.from(v1.toLowerCase(), 'hex')
  const ids = [...new Set([a.dataId?.toLowerCase(), a.dataId])].filter((x): x is string => typeof x === 'string' && x !== '')
  for (const id of ids.length ? ids : [undefined]) {
    // pares ausentes saem do manifesto (regra da documentação)
    const manifest = `${id !== undefined ? `id:${id};` : ''}${a.xRequestId ? `request-id:${a.xRequestId};` : ''}ts:${ts};`
    const expected = createHmac('sha256', a.secret).update(manifest).digest()
    if (expected.length === given.length && timingSafeEqual(expected, given)) return true
  }
  return false
}

// ───────────── O que um order do Mercado Pago quer dizer para nós ─────────────
export type MpOrder = {
  id: string
  status?: string
  status_detail?: string
  external_reference?: string
  total_paid_amount?: string | number
  transactions?: { payments?: { id?: string; amount?: string | number; paid_amount?: string | number; status?: string; status_detail?: string }[] }
}
export type MpOutcome = { outcome: 'APPROVED' | 'REJECTED' | 'CANCELED' | 'REFUNDED' | 'PENDING'; paidCents: number | null }

/**
 * Traduz o estado do order para o nosso. Só "processed" + "accredited" é dinheiro recebido; o resto de "ainda está na maquininha"
 * (created, at_terminal, action_required) é PENDENTE. Estado desconhecido também vira PENDENTE (nunca aprovamos no escuro).
 */
export function interpretOrder(o: MpOrder): MpOutcome {
  const pay = o.transactions?.payments?.[0]
  const status = String(o.status ?? pay?.status ?? '').toLowerCase()
  const detail = String(o.status_detail ?? pay?.status_detail ?? '').toLowerCase()
  const paid = mpToCents(o.total_paid_amount ?? pay?.paid_amount)
  if (status === 'processed' && detail === 'accredited') return { outcome: 'APPROVED', paidCents: paid }
  if (status === 'refunded') return { outcome: 'REFUNDED', paidCents: paid }
  if (status === 'failed') return { outcome: 'REJECTED', paidCents: null }
  if (status === 'canceled' || status === 'expired') return { outcome: 'CANCELED', paidCents: null }
  return { outcome: 'PENDING', paidCents: null }
}

// ───────────── Cliente HTTP ─────────────
export type MpFetch = typeof fetch
const TIMEOUT_MS = 10_000

export class MercadoPago {
  constructor(private token: string, private fetchImpl: MpFetch = fetch, private base = MP_BASE) {}

  private async call(method: string, path: string, o: { body?: unknown; idempotencyKey?: string; headers?: Record<string, string> } = {}) {
    let res: Response
    try {
      res = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(o.idempotencyKey ? { 'X-Idempotency-Key': o.idempotencyKey } : {}),
          ...o.headers,
        },
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      throw new MpError(0, null, 'Não consegui falar com o Mercado Pago agora.')
    }
    let json: any = null
    try {
      json = await res.json()
    } catch {
      json = null
    }
    if (!res.ok && res.status !== 202) {
      const code = json?.errors?.[0]?.code ?? json?.error ?? json?.code ?? null
      throw new MpError(res.status, typeof code === 'string' ? code : null, String(json?.errors?.[0]?.message ?? json?.message ?? `Mercado Pago respondeu ${res.status}.`))
    }
    return { status: res.status, json }
  }

  /** Manda a cobrança para a maquininha (modo PDV). `externalReference` é o NOSSO id do pagamento: sem dados pessoais, até 64 letras/números/-/_. */
  async createPointOrder(a: { terminalId: string; amountCents: number; externalReference: string; idempotencyKey: string; description?: string }): Promise<{ id: string; status: string }> {
    const { json } = await this.call('POST', '/v1/orders', {
      idempotencyKey: a.idempotencyKey,
      body: {
        type: 'point',
        external_reference: a.externalReference,
        expiration_time: 'PT10M', // a cobrança some da maquininha sozinha em 10 minutos (mínimo PT30S, máximo PT3H)
        transactions: { payments: [{ amount: centsToMp(a.amountCents) }] },
        config: { point: { terminal_id: a.terminalId, print_on_terminal: 'no_ticket' } },
        ...(a.description ? { description: a.description.slice(0, 150) } : {}),
      },
    })
    if (!json?.id || typeof json.id !== 'string') throw new MpError(502, null, 'Resposta inesperada do Mercado Pago.')
    return { id: json.id, status: String(json.status ?? 'created') }
  }

  async getOrder(id: string): Promise<MpOrder> {
    const { json } = await this.call('GET', `/v1/orders/${encodeURIComponent(id)}`)
    if (!json?.id) throw new MpError(502, null, 'Resposta inesperada do Mercado Pago.')
    return json as MpOrder
  }

  /** 'canceled' = cancelou na hora; 'requested' = pedido à maquininha (resposta 202), confirmado depois pelo webhook order.canceled. */
  async cancelOrder(id: string, idempotencyKey: string): Promise<'canceled' | 'requested'> {
    const attempt = (atTerminal: boolean) =>
      this.call('POST', `/v1/orders/${encodeURIComponent(id)}/cancel`, { idempotencyKey, headers: atTerminal ? { 'x-allow-cancelable-status': 'at_terminal' } : undefined })
    try {
      const r = await attempt(false)
      return r.status === 202 ? 'requested' : 'canceled'
    } catch (e) {
      // Já está na maquininha: só cancela com o cabeçalho próprio (assíncrono, confirma por webhook).
      if (e instanceof MpError && e.status === 409 && e.mpCode === 'cannot_cancel_order') {
        const r = await attempt(true)
        return r.status === 202 ? 'requested' : 'canceled'
      }
      throw e
    }
  }

  /** Lista as maquininhas da conta (para o dono escolher qual usar). Só as que estão em modo PDV aceitam order pela API. */
  async listTerminals(): Promise<{ id: string; operatingMode: string | null }[]> {
    const { json } = await this.call('GET', '/terminals/v1/list?limit=50&offset=0')
    const list: any[] = json?.data?.terminals ?? json?.terminals ?? []
    return list.filter((t) => typeof t?.id === 'string').map((t) => ({ id: t.id as string, operatingMode: typeof t.operating_mode === 'string' ? t.operating_mode : null }))
  }
}
