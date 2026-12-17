/**
 * Pagamentos da comanda.
 *
 * Fluxo (regras D3/D4 do glossário):
 *   comanda ABERTA ──/charge──▶ EM PAGAMENTO ──pagamentos aprovados cobrem o total──▶ PAGA
 *   1. /tabs/:id/charge ............ o atendente começa a cobrar (a mesa não pede mais nada; no celular aparece "Aguardando pagamento", D5);
 *   2. /tabs/:id/payments .......... dinheiro, Pix, maquininha própria ou outro: o atendente registra e vale na hora (APROVADO);
 *   3. /tabs/:id/point ............. cobra na maquininha Mercado Pago Point do restaurante; fica PENDENTE até o aviso (webhook) confirmar;
 *   4. /webhooks/mercadopago ....... o aviso do Mercado Pago. NUNCA confiamos no que o aviso diz: conferimos a assinatura e depois
 *                                    perguntamos ao Mercado Pago, com o token do restaurante, como está o pedido.
 *
 * Princípios:
 *  - Dinheiro em centavos inteiros; só pagamento APROVADO conta (D3); nada é apagado (D4): desfazer = marcar CANCELADO.
 *  - Todo registro que mexe em dinheiro leva uma chave de idempotência (UUID gerado na tela): clicar duas vezes ou repetir a
 *    requisição por falha de rede devolve o mesmo pagamento, nunca um segundo.
 *  - `lockCompany` serializa as mudanças de dinheiro da empresa: duas pessoas pagando a "última parte" ao mesmo tempo não passam do total.
 *  - Nunca seguramos uma transação aberta enquanto esperamos o Mercado Pago (a internet pode demorar).
 *  - O Mercado Pago é a conta DE CADA RESTAURANTE: token e "assinatura secreta" ficam criptografados (lib/secrets.ts).
 */
import { Router } from 'express'
import { z } from 'zod'
import { requirePasswordLogin } from '../lib/companyAuth.js'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { FailLimiter } from '../lib/limiter.js'
import { MercadoPago, MpError, interpretOrder, verifyMpSignature, type MpFetch } from '../lib/mercadopago.js'
import { decryptSecret, encryptSecret } from '../lib/secrets.js'
import { lockCompany, lockTableOfTab } from '../lib/storageUsage.js'
import { loadTabTotals, settleIfPaid } from '../lib/tabs.js'
import { brl } from '../lib/placeOrder.js'
import type { Ctx, Deps } from '../app.js'
import type { Db } from '../db.js'

type Tx = Parameters<Parameters<Db['$transaction']>[0]>[0]

const MANUAL_METHODS = ['CASH', 'PIX', 'CARD', 'OTHER'] as const
const reasonSchema = z.object({ reason: z.string().trim().min(1, 'Informe o motivo.').max(200, 'Motivo: no máximo 200 letras.') })
const TOKEN_RE = /^(APP_USR|TEST)-[A-Za-z0-9._-]{10,300}$/
const TERMINAL_RE = /^[A-Za-z0-9._-]{1,100}$/

const paymentDto = (p: { id: string; method: string; status: string; amountCents: number; note: string | null; createdAt: Date; approvedAt: Date | null }) => ({
  id: p.id, method: p.method, status: p.status, amountCents: p.amountCents, note: p.note, createdAt: p.createdAt, approvedAt: p.approvedAt,
})

const notPaying = (status: string) =>
  status === 'PAID' || status === 'CANCELED'
    ? new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')
    : new HttpError(409, 'Inicie a cobrança da comanda antes de registrar pagamento.', 'NOT_PAYING')

/** Soma das cobranças ainda pendentes na maquininha: dinheiro que PODE entrar a qualquer momento e por isso já "reserva" parte do saldo. */
async function pendingPointCents(tx: Tx, companyId: string, tabId: string) {
  const r = await tx.payment.aggregate({ where: { companyId, tabId, method: 'MP_POINT', status: 'PENDING' }, _sum: { amountCents: true } })
  return r._sum.amountCents ?? 0
}

export function tenantPaymentRoutes({ db, cfg, events }: Ctx, deps: Deps = {}) {
  const r = Router()
  const mpFetch: MpFetch = deps.mpFetch ?? fetch

  /** O cliente do Mercado Pago desta empresa, ou um erro que explica o que falta. */
  async function mpFor(companyId: string) {
    if (!cfg.secretsKey) throw new HttpError(503, 'O servidor ainda não tem a SECRETS_KEY configurada, então não dá para usar o Mercado Pago.', 'SECRETS_KEY_MISSING')
    const account = await db.paymentAccount.findUnique({ where: { companyId } })
    if (!account) throw new HttpError(409, 'O Mercado Pago ainda não foi conectado. Peça ao dono para conectar em Ajustes.', 'MP_NOT_CONNECTED')
    const token = decryptSecret(account.accessTokenEnc, cfg.secretsKey)
    if (!token) throw new HttpError(409, 'Não consegui ler o token do Mercado Pago (a chave do servidor mudou?). Peça ao dono para conectar de novo.', 'MP_SECRET_UNREADABLE')
    return { account, mp: new MercadoPago(token, mpFetch) }
  }
  /** Erro do Mercado Pago → erro nosso, com mensagem que dá para mostrar na tela. */
  const mpHttpError = (e: MpError) =>
    e.status === 401 || e.status === 403
      ? new HttpError(409, 'O Mercado Pago recusou o token. Peça ao dono para conectar de novo.', 'MP_TOKEN_REJECTED')
      : e.status >= 400 && e.status < 500
        ? new HttpError(409, `O Mercado Pago recusou: ${e.message}`, 'MP_REJECTED')
        : new HttpError(502, 'Não consegui falar com o Mercado Pago agora. Tente de novo.', 'MP_UNREACHABLE')

  // ───────────── Conta Mercado Pago do restaurante ─────────────
  const accountView = (req: import('express').Request, acc: { terminalId: string | null; tokenHint: string; createdAt: Date; updatedAt: Date } | null) => {
    const owner = (req.companyUser!.areas ?? []).includes('ajustes')
    return {
      available: !!cfg.secretsKey,
      connected: !!acc,
      pointReady: !!acc?.terminalId,
      ...(owner
        ? {
          terminalId: acc?.terminalId ?? null,
          tokenHint: acc?.tokenHint ?? null,
          connectedAt: acc?.createdAt ?? null,
          webhookUrl: `${req.protocol}://${req.get('host')}/api/tenant/webhooks/mercadopago`,
        }
        : {}),
    }
  }

  /** Qualquer pessoa da equipe vê se dá para cobrar na maquininha; só o dono vê o resto (nunca o token em si). */
  r.get('/payments/mercadopago', async (req, res) => {
    const acc = await db.paymentAccount.findUnique({ where: { companyId: req.tenant!.id } })
    res.setHeader('Cache-Control', 'no-store')
    res.json(accountView(req, acc))
  })

  const putSchema = z.object({
    accessToken: z.string().trim().regex(TOKEN_RE, 'Token inválido: ele começa com APP_USR- ou TEST- (Mercado Pago → Suas integrações → Credenciais).').optional(),
    webhookSecret: z.string().trim().min(8, 'A assinatura secreta parece curta demais.').max(200, 'A assinatura secreta parece longa demais.').optional(),
    terminalId: z.union([z.string().trim().regex(TERMINAL_RE, 'Código da maquininha inválido.'), z.null()]).optional(),
  })

  r.put('/payments/mercadopago', requirePasswordLogin, async (req, res) => {
    const companyId = req.tenant!.id
    if (!cfg.secretsKey) throw new HttpError(503, 'O servidor ainda não tem a SECRETS_KEY configurada, então não dá para guardar o token com segurança.', 'SECRETS_KEY_MISSING')
    const body = parse(putSchema, req.body)
    const current = await db.paymentAccount.findUnique({ where: { companyId } })
    if (!current && (!body.accessToken || !body.webhookSecret)) {
      throw new HttpError(400, 'Para conectar, informe o token de acesso e a assinatura secreta do webhook.', 'VALIDATION')
    }
    const data = {
      ...(body.accessToken ? { accessTokenEnc: encryptSecret(body.accessToken, cfg.secretsKey), tokenHint: `…${body.accessToken.slice(-4)}` } : {}),
      ...(body.webhookSecret ? { webhookSecretEnc: encryptSecret(body.webhookSecret, cfg.secretsKey) } : {}),
      ...(body.terminalId !== undefined ? { terminalId: body.terminalId } : {}),
    }
    const acc = current
      ? await db.paymentAccount.update({ where: { companyId }, data })
      : await db.paymentAccount.create({
        data: { companyId, accessTokenEnc: data.accessTokenEnc!, webhookSecretEnc: data.webhookSecretEnc!, tokenHint: data.tokenHint!, terminalId: data.terminalId ?? null },
      })
    res.json(accountView(req, acc))
  })

  r.delete('/payments/mercadopago', requirePasswordLogin, async (req, res) => {
    const companyId = req.tenant!.id
    if (await db.payment.count({ where: { companyId, method: 'MP_POINT', status: 'PENDING' } })) {
      throw new HttpError(409, 'Há cobrança pendente na maquininha. Cancele ou espere terminar antes de desconectar.', 'HAS_PENDING')
    }
    await db.paymentAccount.deleteMany({ where: { companyId } })
    res.json(accountView(req, null))
  })

  /** Testa o token e lista as maquininhas da conta (para o dono escolher qual usar). */
  r.post('/payments/mercadopago/test', requirePasswordLogin, async (req, res) => {
    const { mp } = await mpFor(req.tenant!.id)
    try {
      const terminals = await mp.listTerminals()
      res.json({ ok: true, terminals })
    } catch (e) {
      if (e instanceof MpError) throw mpHttpError(e)
      throw e
    }
  })

  // ───────────── Começar a cobrar ─────────────
  r.post('/tabs/:id/charge', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, id) // e a mesa (v30)
      const t = await loadTabTotals(tx, companyId, id)
      if (!t) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
      if (t.tab.status === 'PAID' || t.tab.status === 'CANCELED') throw new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')
      if (t.tab.status === 'PAYING') return { changed: false, settled: false }
      if (t.totalCents <= 0) throw new HttpError(409, 'A comanda não tem nada para cobrar.', 'EMPTY_TAB')
      await tx.tab.update({ where: { id_companyId: { id, companyId } }, data: { status: 'PAYING' } })
      return { changed: true, settled: await settleIfPaid(tx, companyId, id, req.tenant!.features) } // (se já havia pagamento aprovado cobrindo tudo, fecha na hora)
    })
    if (out.changed) events.publish(companyId, { type: 'tab.paying', tabId: id })
    if (out.settled) events.publish(companyId, { type: 'tab.paid', tabId: id })
    res.json({ ok: true, changed: out.changed, tabSettled: out.settled })
  })

  // ───────────── Pagamento registrado pelo atendente (dinheiro, Pix, maquininha própria, outro) ─────────────
  const manualSchema = z.object({
    idempotencyKey: z.string().uuid(),
    method: z.enum(MANUAL_METHODS),
    amountCents: z.number().int('O valor precisa estar em centavos inteiros.').min(1, 'O valor precisa ser maior que zero.').max(100_000_000, 'Valor alto demais.'),
    note: z.string().trim().max(120, 'Observação: no máximo 120 letras.').optional(),
  })

  r.post('/tabs/:id/payments', async (req, res) => {
    const companyId = req.tenant!.id
    const tabId = uuidParam(req.params.id)
    const body = parse(manualSchema, req.body)

    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, tabId) // e a mesa (v30)
      const prev = await tx.payment.findUnique({ where: { companyId_idempotencyKey: { companyId, idempotencyKey: body.idempotencyKey } } })
      if (prev) {
        if (prev.tabId !== tabId || prev.method !== body.method || prev.amountCents !== body.amountCents) {
          throw new HttpError(409, 'Esta tentativa de pagamento já foi usada com outros dados. Atualize a tela.', 'IDEMPOTENCY_CONFLICT')
        }
        return { payment: prev, replay: true, settled: false }
      }
      const t = await loadTabTotals(tx, companyId, tabId)
      if (!t) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
      if (t.tab.status !== 'PAYING') throw notPaying(t.tab.status)
      const reserved = await pendingPointCents(tx, companyId, tabId)
      const available = t.remainingCents - reserved
      if (body.amountCents > available) {
        throw new HttpError(
          409,
          reserved > 0
            ? `Só restam ${brl(Math.max(available, 0))} a registrar: ${brl(reserved)} estão aguardando na maquininha.`
            : `O valor passa do que falta pagar (${brl(t.remainingCents)}).`,
          'OVERPAY',
          { remainingCents: t.remainingCents, availableCents: Math.max(available, 0) },
        )
      }
      const now = new Date()
      const payment = await tx.payment.create({
        data: { companyId, tabId, method: body.method, status: 'APPROVED', amountCents: body.amountCents, idempotencyKey: body.idempotencyKey, note: body.note ?? null, createdByUserId: req.companyUser!.id, approvedAt: now },
      })
      return { payment, replay: false, settled: await settleIfPaid(tx, companyId, tabId, req.tenant!.features) }
    })
    if (!out.replay) events.publish(companyId, { type: 'payment.created', tabId, paymentId: out.payment.id, method: out.payment.method, amountCents: out.payment.amountCents })
    if (out.settled) events.publish(companyId, { type: 'tab.paid', tabId })
    res.status(out.replay ? 200 : 201).json({ replay: out.replay, tabSettled: out.settled, payment: paymentDto(out.payment) })
  })

  // ───────────── Cobrança na maquininha Mercado Pago Point ─────────────
  r.post('/tabs/:id/point', async (req, res) => {
    const companyId = req.tenant!.id
    const tabId = uuidParam(req.params.id)
    const body = parse(z.object({
      idempotencyKey: z.string().uuid(),
      amountCents: z.number().int('O valor precisa estar em centavos inteiros.').min(1, 'O valor precisa ser maior que zero.').max(100_000_000, 'Valor alto demais.'),
    }), req.body)

    const { account, mp } = await mpFor(companyId) // falha cedo, antes de criar qualquer registro
    if (!account.terminalId) throw new HttpError(409, 'Escolha a maquininha em Ajustes → Mercado Pago antes de cobrar.', 'NO_TERMINAL')
    const terminalId = account.terminalId

    // 1) Cria (ou reencontra) o registro PENDENTE. É este registro que impede cobrar duas vezes.
    const made = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, tabId) // e a mesa (v30)
      const prev = await tx.payment.findUnique({ where: { companyId_idempotencyKey: { companyId, idempotencyKey: body.idempotencyKey } } })
      if (prev) {
        if (prev.tabId !== tabId || prev.method !== 'MP_POINT' || prev.amountCents !== body.amountCents) {
          throw new HttpError(409, 'Esta tentativa de pagamento já foi usada com outros dados. Atualize a tela.', 'IDEMPOTENCY_CONFLICT')
        }
        return { payment: prev, replay: true }
      }
      const t = await loadTabTotals(tx, companyId, tabId)
      if (!t) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
      if (t.tab.status !== 'PAYING') throw notPaying(t.tab.status)
      // Uma maquininha atende uma cobrança por vez. (Se um dia houver mais de uma, aqui entra o filtro por maquininha.)
      if (await tx.payment.findFirst({ where: { companyId, method: 'MP_POINT', status: 'PENDING' } })) {
        throw new HttpError(409, 'A maquininha já tem uma cobrança aguardando. Conclua ou cancele essa antes.', 'TERMINAL_BUSY')
      }
      if (body.amountCents > t.remainingCents) {
        throw new HttpError(409, `O valor passa do que falta pagar (${brl(t.remainingCents)}).`, 'OVERPAY', { remainingCents: t.remainingCents, availableCents: t.remainingCents })
      }
      const payment = await tx.payment.create({
        data: { companyId, tabId, method: 'MP_POINT', status: 'PENDING', amountCents: body.amountCents, idempotencyKey: body.idempotencyKey, createdByUserId: req.companyUser!.id },
      })
      return { payment, replay: false }
    })
    let payment = made.payment

    // 2) Manda para a maquininha (fora da transação). A chave do Mercado Pago é o id do NOSSO pagamento: repetir a chamada não cria uma 2ª cobrança.
    if (!payment.externalId && payment.status === 'PENDING') {
      try {
        const order = await mp.createPointOrder({ terminalId, amountCents: payment.amountCents, externalReference: payment.id, idempotencyKey: payment.id })
        await db.payment.updateMany({ where: { id: payment.id, companyId, externalId: null }, data: { externalId: order.id } })
        payment = await db.payment.findFirstOrThrow({ where: { id: payment.id, companyId } })
      } catch (e) {
        if (!(e instanceof MpError)) throw e
        // Recusa clara (4xx): a cobrança não existe lá. Falha sem resposta (rede/5xx): NÃO sabemos; deixamos pendente e a mesma tentativa pode ser repetida com segurança.
        if (e.status >= 400 && e.status < 500) {
          await db.payment.updateMany({ where: { id: payment.id, companyId, status: 'PENDING' }, data: { status: 'REJECTED', note: `Mercado Pago recusou: ${e.message}`.slice(0, 200) } })
          events.publish(companyId, { type: 'payment.updated', tabId, paymentId: payment.id, status: 'REJECTED' })
          throw mpHttpError(e)
        }
        throw new HttpError(502, 'Não sei se a cobrança chegou na maquininha. Tente de novo: repetir é seguro e não cobra duas vezes.', 'MP_UNKNOWN', { paymentId: payment.id })
      }
    }
    if (!made.replay) events.publish(companyId, { type: 'payment.created', tabId, paymentId: payment.id, method: 'MP_POINT', amountCents: payment.amountCents })
    res.status(made.replay ? 200 : 201).json({ replay: made.replay, payment: paymentDto(payment) })
  })

  // ───────────── Desfazer um pagamento ─────────────
  /**
   * - Pagamento manual APROVADO: vira CANCELADO (registrado por engano). Só enquanto a comanda ainda está em cobrança.
   * - Cobrança PENDENTE na maquininha: pede o cancelamento ao Mercado Pago.
   * - Pagamento Mercado Pago JÁ APROVADO: estorno se faz no app do Mercado Pago, não aqui.
   */
  r.post('/tabs/:id/payments/:pid/cancel', async (req, res) => {
    const companyId = req.tenant!.id
    const tabId = uuidParam(req.params.id)
    const pid = uuidParam(req.params.pid)
    const { reason } = parse(reasonSchema, req.body)

    const found = await db.payment.findFirst({ where: { id: pid, companyId, tabId } })
    if (!found) throw new HttpError(404, 'Pagamento não encontrado.', 'NOT_FOUND')
    if (found.status === 'CANCELED' || found.status === 'REJECTED') return res.json({ ok: true, changed: false, payment: paymentDto(found) })
    // Prêmio da fidelidade tem lançamento no livro de carimbos: desfazer passa por "Desfazer prêmio", que devolve os carimbos junto.
    if (found.method === 'REWARD') throw new HttpError(409, 'Para desfazer o prêmio use "Desfazer prêmio": assim os carimbos voltam para o cliente.', 'USE_LOYALTY_UNDO')

    let pendingCancel = false
    if (found.method === 'MP_POINT') {
      if (found.status === 'APPROVED') throw new HttpError(409, 'Pagamento já aprovado no Mercado Pago. Para devolver o dinheiro, faça o estorno no app do Mercado Pago.', 'MP_REFUNDS_ELSEWHERE')
      if (found.externalId) {
        const { mp } = await mpFor(companyId)
        try {
          pendingCancel = (await mp.cancelOrder(found.externalId, `cancel-${found.id}`)) === 'requested'
        } catch (e) {
          if (e instanceof MpError) throw mpHttpError(e)
          throw e
        }
      }
      if (pendingCancel) {
        // A maquininha ainda precisa confirmar; quem muda o estado é o aviso do Mercado Pago (webhook). Só anotamos o pedido.
        await db.payment.updateMany({ where: { id: pid, companyId, status: 'PENDING' }, data: { note: 'Cancelamento pedido à maquininha, aguardando confirmação.' } })
        const fresh = await db.payment.findFirstOrThrow({ where: { id: pid, companyId } })
        return res.status(202).json({ ok: true, changed: false, pendingCancel: true, payment: paymentDto(fresh) })
      }
    }

    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, tabId) // e a mesa (v30)
      const p = await tx.payment.findFirst({ where: { id: pid, companyId, tabId }, include: { tab: { select: { status: true } } } })
      if (!p) throw new HttpError(404, 'Pagamento não encontrado.', 'NOT_FOUND')
      if (p.status === 'CANCELED' || p.status === 'REJECTED') return { changed: false, payment: p }
      if (p.method !== 'MP_POINT') {
        if (p.tab.status !== 'PAYING') throw new HttpError(409, 'Só dá para desfazer um pagamento enquanto a comanda está em cobrança.', 'NOT_PAYING')
      }
      if (p.method === 'MP_POINT' && p.status !== 'PENDING') throw new HttpError(409, 'Este pagamento mudou agora há pouco. A tela foi atualizada.', 'CONFLICT')
      // Fechamento de caixa é um carimbo: o dinheiro daquele turno já foi contado e conferido. Desfazer um pagamento de turno fechado
      // faria o histórico mentir (o fechamento diria "esperado R$ X" e o sistema outro valor). Erro de registro depois do fechamento
      // se corrige com um novo lançamento e uma observação, não apagando o que já foi conferido.
      if (p.status === 'APPROVED' && p.approvedAt) {
        const last = await tx.cashClosing.findFirst({ where: { companyId }, orderBy: { closedAt: 'desc' }, select: { closedAt: true } })
        if (last && p.approvedAt <= last.closedAt) throw new HttpError(409, 'Este pagamento já entrou em um fechamento de caixa e não pode ser desfeito.', 'CASH_CLOSED')
      }
      // O banco garante "aprovado ⇔ tem data de aprovação" (payments_approved_consistent), então cancelar também limpa a data. O registro continua lá (D4).
      await tx.payment.updateMany({ where: { id: pid, companyId }, data: { status: 'CANCELED', approvedAt: null, note: `Cancelado: ${reason}`.slice(0, 200) } })
      return { changed: true, payment: await tx.payment.findFirstOrThrow({ where: { id: pid, companyId } }) }
    })
    if (out.changed) events.publish(companyId, { type: 'payment.updated', tabId, paymentId: pid, status: 'CANCELED' })
    res.json({ ok: true, changed: out.changed, payment: paymentDto(out.payment) })
  })

  return r
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Aviso do Mercado Pago (webhook). Montado ANTES do filtro de empresa suspensa: pagamento já feito tem que ser registrado
// mesmo se a empresa foi suspensa um minuto antes. A empresa vem do ENDEREÇO (cada restaurante cadastra o seu).
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function mercadoPagoWebhookRoutes({ db, cfg, events }: Ctx, deps: Deps = {}) {
  const r = Router()
  const mpFetch: MpFetch = deps.mpFetch ?? fetch
  const badSignatures = new FailLimiter(30, 10 * 60e3) // por IP: quem fica chutando assinatura é barrado

  r.post('/mercadopago', async (req, res) => {
    const companyId = req.tenant!.id
    const ipKey = req.ip ?? '-'
    if (badSignatures.blockedFor(ipKey)) throw new HttpError(429, 'Muitas tentativas inválidas.', 'RATE_LIMITED')
    if (!cfg.secretsKey) throw new HttpError(503, 'Mercado Pago indisponível neste servidor.', 'SECRETS_KEY_MISSING')

    const account = await db.paymentAccount.findUnique({ where: { companyId } })
    if (!account) return res.json({ ok: true, ignored: 'no_account' }) // nada a fazer (e nada a verificar): 200 para o Mercado Pago não insistir
    const secret = decryptSecret(account.webhookSecretEnc, cfg.secretsKey)
    const token = decryptSecret(account.accessTokenEnc, cfg.secretsKey)
    if (!secret || !token) throw new HttpError(503, 'Credenciais do Mercado Pago ilegíveis.', 'MP_SECRET_UNREADABLE')

    // O id do aviso vem na URL (?data.id=...). É ele que entra na conta da assinatura.
    const q = req.query as Record<string, unknown>
    const rawId = typeof q['data.id'] === 'string' ? q['data.id'] : typeof (req.body as any)?.data?.id === 'string' ? (req.body as any).data.id : undefined
    const sigOk = verifyMpSignature({ secret, xSignature: req.get('x-signature') ?? undefined, xRequestId: req.get('x-request-id') ?? undefined, dataId: rawId })
    if (!sigOk) {
      badSignatures.fail(ipKey)
      throw new HttpError(401, 'Assinatura inválida.', 'BAD_SIGNATURE')
    }

    // Só nos interessa aviso de "order" com um id de aparência normal.
    const topic = typeof q.type === 'string' ? q.type : typeof (req.body as any)?.type === 'string' ? (req.body as any).type : ''
    if (topic !== 'order' || !rawId || !/^[A-Za-z0-9._-]{1,100}$/.test(rawId)) return res.json({ ok: true, ignored: 'topic' })

    const payment = await db.payment.findFirst({ where: { companyId, method: 'MP_POINT', externalId: rawId } })
    if (!payment) return res.json({ ok: true, ignored: 'unknown_order' })

    // Não acreditamos no corpo do aviso: perguntamos ao Mercado Pago como está o pedido.
    const mp = new MercadoPago(token, mpFetch)
    let order
    try {
      order = await mp.getOrder(rawId)
    } catch (e) {
      if (e instanceof MpError) throw new HttpError(502, 'Não consegui confirmar com o Mercado Pago agora.', 'MP_UNREACHABLE') // 5xx = o Mercado Pago tenta de novo depois
      throw e
    }
    if (order.external_reference !== payment.id) return res.json({ ok: true, ignored: 'reference_mismatch' })
    const result = interpretOrder(order)

    const done = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, payment.tabId) // e a mesa (v30)
      const p = await tx.payment.findFirst({ where: { id: payment.id, companyId }, include: { tab: { select: { status: true } } } })
      if (!p) return { changed: false, settled: false, attention: null as string | null, tabId: payment.tabId }
      const tabId = p.tabId
      const set = (data: Record<string, unknown>) => tx.payment.updateMany({ where: { id: p.id, companyId }, data })

      if (result.outcome === 'APPROVED') {
        if (p.status === 'APPROVED') return { changed: false, settled: false, attention: null, tabId }
        // O valor que o Mercado Pago diz ter recebido tem que ser exatamente o que cobramos. Senão não aprovamos "no escuro".
        if (result.paidCents !== p.amountCents) {
          const note = `Valor divergente: o Mercado Pago informou ${result.paidCents === null ? 'valor ausente' : brl(result.paidCents)} e esperávamos ${brl(p.amountCents)}. Confira no Mercado Pago.`
          if (p.note !== note) await set({ note: note.slice(0, 200) })
          return { changed: false, settled: false, attention: 'amount_mismatch', tabId }
        }
        // Dinheiro que entrou nunca é ignorado, mesmo se a cobrança já tinha sido cancelada por aqui: registramos e avisamos.
        const late = p.status !== 'PENDING'
        await set({ status: 'APPROVED', approvedAt: new Date(), note: late ? 'Aprovado depois de cancelado/recusado. Confira no Mercado Pago.' : p.note })
        return { changed: true, settled: await settleIfPaid(tx, companyId, tabId, req.tenant!.features), attention: late ? 'late_approval' : null, tabId }
      }
      if (result.outcome === 'REJECTED' || result.outcome === 'CANCELED') {
        if (p.status !== 'PENDING') return { changed: false, settled: false, attention: null, tabId }
        await set({ status: result.outcome === 'REJECTED' ? 'REJECTED' : 'CANCELED', note: p.note ?? (result.outcome === 'REJECTED' ? 'Recusado pela maquininha.' : 'Cancelado na maquininha.') })
        return { changed: true, settled: false, attention: null, tabId }
      }
      if (result.outcome === 'REFUNDED') {
        if (p.status !== 'APPROVED') return { changed: false, settled: false, attention: null, tabId }
        // Nada é apagado (D4): anota. Se a comanda ainda não fechou, o pagamento deixa de contar; se já fechou, só avisa a equipe.
        if (p.tab.status === 'PAID') {
          await set({ note: 'Estornado no Mercado Pago depois de a comanda fechar. Confira com o dono.' })
        } else {
          await set({ status: 'CANCELED', approvedAt: null, note: 'Estornado no Mercado Pago.' })
        }
        return { changed: true, settled: false, attention: 'refunded', tabId }
      }
      return { changed: false, settled: false, attention: null, tabId } // ainda na maquininha
    })

    if (done.changed) events.publish(companyId, { type: 'payment.updated', tabId: done.tabId, paymentId: payment.id, status: result.outcome })
    if (done.attention) events.publish(companyId, { type: 'payment.attention', tabId: done.tabId, paymentId: payment.id, reason: done.attention })
    if (done.settled) events.publish(companyId, { type: 'tab.paid', tabId: done.tabId })
    res.json({ ok: true })
  })

  return r
}
