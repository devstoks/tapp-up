import { Router } from 'express'
import { z } from 'zod'
import type { Prisma } from '../generated/prisma/client.js'
import { at, writeAudit } from '../lib/audit.js'
import { actorOf, can, requirePermission } from '../lib/auth.js'
import { HttpError, parse } from '../lib/errors.js'
import { FEATURE_CATALOG, featureDef, monthlyBreakdown, slugProblem, todayInSaoPaulo } from '../shared/catalog.js'
import type { Ctx } from '../app.js'

const STATUSES = ['ONBOARDING', 'ACTIVE', 'SUSPENDED', 'CANCELED'] as const
const STATUS_PT: Record<string, string> = { ONBOARDING: 'em implantação', ACTIVE: 'ativa', SUSPENDED: 'suspensa', CANCELED: 'cancelada' }

const text = (max: number) => z.string().trim().max(max)
const optText = (max: number) => text(max).transform((v) => (v === '' ? null : v)).nullable().optional()

const createSchema = z.object({
  name: text(80).min(2, 'Informe o nome da empresa.'),
  slug: z.string().trim().toLowerCase(),
  contactName: optText(80),
  contactPhone: optText(30),
  contactEmail: optText(120),
  tablesCount: z.number().int().min(0).max(5000).default(0),
  contractMonths: z.union([z.literal(6), z.literal(12)]).nullable().optional(),
})

const patchSchema = z.object({
  name: text(80).min(2).optional(),
  contactName: optText(80),
  contactPhone: optText(30),
  contactEmail: optText(120),
  tablesCount: z.number().int().min(0).max(5000).optional(),
  contractMonths: z.union([z.literal(6), z.literal(12)]).nullable().optional(),
  notes: optText(2000),
  storageQuotaMb: z.number().int().min(100).max(1_048_576).optional(),
  // preço e vencimento exigem billing.write (conferido na rota)
  basePriceCents: z.number().int().min(0).max(100_000_00).optional(),
  billingDay: z.number().int().min(1).max(28).optional(),
})

export function companyRoutes({ db, tenants }: Ctx) {
  const r = Router()

  /** Situação de pagamento de uma empresa a partir das cobranças pendentes. */
  const paymentState = (pending: { dueDate: Date; amountCents: number }[], today: string) => {
    let pendingCents = 0
    let overdueCents = 0
    let nextDue: string | null = null
    for (const c of pending) {
      const due = c.dueDate.toISOString().slice(0, 10)
      pendingCents += c.amountCents
      if (due < today) overdueCents += c.amountCents
      if (!nextDue || due < nextDue) nextDue = due
    }
    const state = overdueCents > 0 ? 'OVERDUE' : pendingCents > 0 ? 'PENDING' : 'OK'
    return { state, pendingCents, overdueCents, nextDue }
  }

  r.get('/', requirePermission('companies.read'), async (req, res) => {
    const q = parse(z.object({ search: z.string().trim().max(80).optional(), status: z.enum(STATUSES).optional() }), req.query)
    const where: Prisma.CompanyWhereInput = {}
    if (q.status) where.status = q.status
    if (q.search) where.OR = [{ name: { contains: q.search, mode: 'insensitive' } }, { slug: { contains: q.search.toLowerCase() } }]
    const companies = await db.company.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { features: { where: { enabled: true }, select: { featureKey: true } } },
    })
    const canBilling = can(req, 'billing.read')
    const pending = canBilling
      ? await db.charge.findMany({ where: { status: 'PENDING', companyId: { in: companies.map((c) => c.id) } }, select: { companyId: true, dueDate: true, amountCents: true } })
      : []
    const today = todayInSaoPaulo()
    res.json({
      companies: companies.map((c) => ({
        id: c.id, slug: c.slug, name: c.name, status: c.status, tablesCount: c.tablesCount, contractMonths: c.contractMonths,
        features: c.features.map((f) => f.featureKey),
        payment: canBilling ? paymentState(pending.filter((p) => p.companyId === c.id), today) : null,
        createdAt: c.createdAt,
      })),
    })
  })

  r.post('/', requirePermission('companies.write'), async (req, res) => {
    const body = parse(createSchema, req.body)
    const problem = slugProblem(body.slug)
    if (problem) throw new HttpError(400, problem, 'VALIDATION')
    const actor = actorOf(req)
    const company = await db.$transaction(async (tx) => {
      const c = await tx.company.create({
        data: {
          slug: body.slug, name: body.name, contactName: body.contactName ?? null, contactPhone: body.contactPhone ?? null,
          contactEmail: body.contactEmail ?? null, tablesCount: body.tablesCount, contractMonths: body.contractMonths ?? null,
        },
      })
      await writeAudit(tx, {
        action: 'company.created', actor, company: c, ip: req.ip,
        summary: `${at(actor)} cadastrou a empresa ${c.name} (${c.slug})`, details: { name: c.name, slug: c.slug },
      })
      return c
    })
    res.status(201).json({ company: { id: company.id, slug: company.slug } })
  })

  r.get('/:id', requirePermission('companies.read'), async (req, res) => {
    const c = await db.company.findUnique({ where: { id: String(req.params.id) }, include: { features: true } })
    if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
    const canBilling = can(req, 'billing.read')
    const charges = canBilling ? await db.charge.findMany({ where: { companyId: c.id }, orderBy: [{ dueDate: 'desc' }, { createdAt: 'desc' }] }) : []
    const today = todayInSaoPaulo()
    const breakdown = monthlyBreakdown(c, c.features)
    res.json({
      company: {
        id: c.id, slug: c.slug, name: c.name, status: c.status, statusReason: c.statusReason, contactName: c.contactName,
        contactPhone: c.contactPhone, contactEmail: c.contactEmail, tablesCount: c.tablesCount, contractMonths: c.contractMonths,
        basePriceCents: canBilling ? c.basePriceCents : null, billingDay: c.billingDay, storageQuotaMb: c.storageQuotaMb, notes: c.notes,
        createdAt: c.createdAt,
      },
      // Todos os recursos do catálogo, ligados ou não, para a tela mostrar tudo que existe.
      features: FEATURE_CATALOG.map((def) => {
        const row = c.features.find((f) => f.featureKey === def.key)
        return {
          key: def.key, label: def.label, description: def.description, ready: def.ready,
          enabled: row?.enabled ?? false,
          listPriceCents: def.priceCents,
          priceCents: canBilling ? (row?.priceCents ?? null) : null,
        }
      }),
      billing: canBilling
        ? { ...paymentState(charges.filter((x) => x.status === 'PENDING'), today), monthly: breakdown, charges: charges.map((x) => ({
            id: x.id, kind: x.kind, referenceMonth: x.referenceMonth, description: x.description, amountCents: x.amountCents,
            dueDate: x.dueDate.toISOString().slice(0, 10), status: x.status, overdue: x.status === 'PENDING' && x.dueDate.toISOString().slice(0, 10) < today,
            paidAt: x.paidAt, paidMethod: x.paidMethod, note: x.note,
          })) }
        : null,
    })
  })

  r.patch('/:id', requirePermission('companies.write'), async (req, res) => {
    const body = parse(patchSchema, req.body)
    const priceTouched = body.basePriceCents !== undefined || body.billingDay !== undefined
    if (priceTouched && !can(req, 'billing.write')) throw new HttpError(403, 'Mexer em preço e vencimento exige permissão de cobrança.', 'FORBIDDEN')
    const actor = actorOf(req)
    const id = String(req.params.id)
    await db.$transaction(async (tx) => {
      const before = await tx.company.findUnique({ where: { id } })
      if (!before) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      const data = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined))
      const after = await tx.company.update({ where: { id }, data })
      const changed = Object.keys(data).filter((k) => (before as Record<string, unknown>)[k] !== (after as Record<string, unknown>)[k])
      if (!changed.length) return
      await writeAudit(tx, {
        action: priceTouched && changed.some((k) => k === 'basePriceCents' || k === 'billingDay') ? 'company.billing_changed' : 'company.updated',
        actor, company: after, ip: req.ip,
        summary: `${at(actor)} alterou ${changed.join(', ')} da empresa ${after.name}`,
        details: Object.fromEntries(changed.map((k) => [k, { de: (before as Record<string, unknown>)[k], para: (after as Record<string, unknown>)[k] }])),
      })
    })
    const slug = (await db.company.findUnique({ where: { id }, select: { slug: true } }))?.slug
    if (slug) tenants.invalidate(slug)
    res.json({ ok: true })
  })

  r.post('/:id/status', requirePermission('companies.status'), async (req, res) => {
    const { status, reason } = parse(z.object({ status: z.enum(STATUSES), reason: text(300).optional() }), req.body)
    if ((status === 'SUSPENDED' || status === 'CANCELED') && !reason) throw new HttpError(400, 'Informe o motivo.', 'VALIDATION')
    const actor = actorOf(req)
    const id = String(req.params.id)
    const company = await db.$transaction(async (tx) => {
      const before = await tx.company.findUnique({ where: { id } })
      if (!before) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      if (before.status === status) throw new HttpError(409, 'A empresa já está neste status.', 'CONFLICT')
      const after = await tx.company.update({ where: { id }, data: { status, statusReason: reason ?? null } })
      await writeAudit(tx, {
        action: `company.${status.toLowerCase()}`, actor, company: after, ip: req.ip,
        summary: `${at(actor)} colocou a empresa ${after.name} como ${STATUS_PT[status]}${reason ? ` (${reason})` : ''}`,
        details: { de: before.status, para: status, motivo: reason ?? null },
      })
      return after
    })
    tenants.invalidate(company.slug) // o efeito é imediato: o cardápio da empresa suspensa já sai do ar
    res.json({ ok: true })
  })

  r.put('/:id/features/:key', requirePermission('features.write'), async (req, res) => {
    const key = String(req.params.key)
    const def = featureDef(key)
    if (!def) throw new HttpError(404, 'Recurso desconhecido.', 'NOT_FOUND')
    const body = parse(z.object({ enabled: z.boolean(), priceCents: z.number().int().min(0).max(100_000_00).nullable().optional() }), req.body)
    if (body.priceCents !== undefined && !can(req, 'billing.write')) throw new HttpError(403, 'Mexer em preço exige permissão de cobrança.', 'FORBIDDEN')
    const actor = actorOf(req)
    const id = String(req.params.id)
    const company = await db.$transaction(async (tx) => {
      const c = await tx.company.findUnique({ where: { id } })
      if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      const before = await tx.companyFeature.findUnique({ where: { companyId_featureKey: { companyId: id, featureKey: key } } })
      const priceCents = body.priceCents === undefined ? (before?.priceCents ?? null) : body.priceCents
      await tx.companyFeature.upsert({
        where: { companyId_featureKey: { companyId: id, featureKey: key } },
        create: { companyId: id, featureKey: key, enabled: body.enabled, priceCents },
        update: { enabled: body.enabled, priceCents },
      })
      const wasEnabled = before?.enabled ?? false
      const priceChanged = (before?.priceCents ?? null) !== priceCents
      if (wasEnabled !== body.enabled || priceChanged) {
        const verb = wasEnabled === body.enabled ? 'mudou o preço de' : body.enabled ? 'ligou' : 'desligou'
        await writeAudit(tx, {
          action: wasEnabled === body.enabled ? 'feature.price_changed' : body.enabled ? 'feature.enabled' : 'feature.disabled',
          actor, company: c, ip: req.ip,
          summary: `${at(actor)} ${verb} o recurso ${def.label} na empresa ${c.name}${body.enabled && !def.ready ? ' (recurso ainda não pronto: só registra a contratação)' : ''}`,
          details: { recurso: key, ligado: { de: wasEnabled, para: body.enabled }, precoCents: { de: before?.priceCents ?? null, para: priceCents } },
        })
      }
      return c
    })
    tenants.invalidate(company.slug)
    res.json({ ok: true, ready: def.ready })
  })

  return r
}
