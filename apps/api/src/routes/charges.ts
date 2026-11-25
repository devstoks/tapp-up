import { Router } from 'express'
import { z } from 'zod'
import { at, writeAudit } from '../lib/audit.js'
import { actorOf, requirePermission } from '../lib/auth.js'
import { HttpError, parse } from '../lib/errors.js'
import { MONTH_RE, dueDateFor, monthlyBreakdown, suggestSetupFeeCents } from '../shared/catalog.js'
import type { Ctx } from '../app.js'

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function chargeRoutes({ db }: Ctx) {
  const r = Router()
  const needBilling = requirePermission('billing.write')

  /** Gera a mensalidade do mês: base + recursos ligados naquele momento. Fica "fotografada" em `lines`. */
  r.post('/companies/:id/charges/monthly', needBilling, async (req, res) => {
    const { month } = parse(z.object({ month: z.string().regex(MONTH_RE, 'Use o formato AAAA-MM, ex.: 2026-12.') }), req.body)
    const actor = actorOf(req)
    const id = String(req.params.id)
    const charge = await db.$transaction(async (tx) => {
      const c = await tx.company.findUnique({ where: { id }, include: { features: true } })
      if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      if (c.status === 'CANCELED') throw new HttpError(409, 'Empresa cancelada: não gera mensalidade.', 'CONFLICT')
      const exists = await tx.charge.findUnique({ where: { companyId_kind_referenceMonth: { companyId: id, kind: 'MONTHLY', referenceMonth: month } } })
      if (exists) throw new HttpError(409, `A mensalidade de ${month} já foi gerada.`, 'CONFLICT')
      const b = monthlyBreakdown(c, c.features)
      const ch = await tx.charge.create({
        data: {
          companyId: id, kind: 'MONTHLY', referenceMonth: month, description: `Mensalidade ${month}`, amountCents: b.totalCents,
          dueDate: new Date(`${dueDateFor(month, c.billingDay)}T00:00:00Z`), lines: b.lines,
          note: b.unpriced.length ? `Fora do total (sem preço definido): ${b.unpriced.join(', ')}` : null,
        },
      })
      await writeAudit(tx, {
        action: 'charge.created', actor, company: c, ip: req.ip,
        summary: `${at(actor)} gerou a mensalidade ${month} de ${c.name}: ${brl(ch.amountCents)}`, details: { lines: b.lines, semPreco: b.unpriced },
      })
      return ch
    })
    res.status(201).json({ charge: { id: charge.id, amountCents: charge.amountCents } })
  })

  /** Cobrança avulsa (implantação, ajuste). Para SETUP, o valor sugerido sai do nº de mesas e do prazo do contrato. */
  r.post('/companies/:id/charges', needBilling, async (req, res) => {
    const body = parse(
      z.object({
        kind: z.enum(['SETUP', 'OTHER']),
        description: z.string().trim().min(2).max(120),
        amountCents: z.number().int().min(1).max(1_000_000_00).optional(),
        dueDate: z.string().regex(DATE_RE, 'Use o formato AAAA-MM-DD.'),
      }),
      req.body,
    )
    const actor = actorOf(req)
    const id = String(req.params.id)
    const charge = await db.$transaction(async (tx) => {
      const c = await tx.company.findUnique({ where: { id } })
      if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      const amountCents = body.amountCents ?? (body.kind === 'SETUP' ? suggestSetupFeeCents(c.tablesCount, c.contractMonths) : 0)
      if (amountCents <= 0) throw new HttpError(400, 'Informe o valor.', 'VALIDATION')
      const ch = await tx.charge.create({
        data: { companyId: id, kind: body.kind, description: body.description, amountCents, dueDate: new Date(`${body.dueDate}T00:00:00Z`) },
      })
      await writeAudit(tx, {
        action: 'charge.created', actor, company: c, ip: req.ip,
        summary: `${at(actor)} criou a cobrança "${ch.description}" de ${brl(ch.amountCents)} para ${c.name}`, details: { kind: body.kind, amountCents },
      })
      return ch
    })
    res.status(201).json({ charge: { id: charge.id, amountCents: charge.amountCents } })
  })

  r.post('/charges/:chargeId/pay', needBilling, async (req, res) => {
    const body = parse(z.object({ paidMethod: z.string().trim().max(40).optional(), note: z.string().trim().max(300).optional() }), req.body)
    const actor = actorOf(req)
    await db.$transaction(async (tx) => {
      const ch = await tx.charge.findUnique({ where: { id: String(req.params.chargeId) }, include: { company: true } })
      if (!ch) throw new HttpError(404, 'Cobrança não encontrada.', 'NOT_FOUND')
      if (ch.status !== 'PENDING') throw new HttpError(409, 'Só dá baixa em cobrança pendente.', 'CONFLICT')
      await tx.charge.update({ where: { id: ch.id }, data: { status: 'PAID', paidAt: new Date(), paidMethod: body.paidMethod ?? null, note: body.note ?? ch.note } })
      await writeAudit(tx, {
        action: 'charge.paid', actor, company: ch.company, ip: req.ip,
        summary: `${at(actor)} deu baixa em "${ch.description}" de ${ch.company.name} (${brl(ch.amountCents)})`, details: { paidMethod: body.paidMethod ?? null },
      })
    })
    res.json({ ok: true })
  })

  r.post('/charges/:chargeId/cancel', needBilling, async (req, res) => {
    const { note } = parse(z.object({ note: z.string().trim().min(2, 'Informe o motivo.').max(300) }), req.body)
    const actor = actorOf(req)
    await db.$transaction(async (tx) => {
      const ch = await tx.charge.findUnique({ where: { id: String(req.params.chargeId) }, include: { company: true } })
      if (!ch) throw new HttpError(404, 'Cobrança não encontrada.', 'NOT_FOUND')
      if (ch.status !== 'PENDING') throw new HttpError(409, 'Só cancela cobrança pendente.', 'CONFLICT')
      await tx.charge.update({ where: { id: ch.id }, data: { status: 'CANCELED', note } })
      await writeAudit(tx, {
        action: 'charge.canceled', actor, company: ch.company, ip: req.ip,
        summary: `${at(actor)} cancelou "${ch.description}" de ${ch.company.name} (${note})`, details: { amountCents: ch.amountCents },
      })
    })
    res.json({ ok: true })
  })

  return r
}
