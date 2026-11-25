import { Router } from 'express'
import { z } from 'zod'
import type { Prisma } from '../generated/prisma/client.js'
import { at, writeAudit } from '../lib/audit.js'
import { actorOf, can, requirePermission } from '../lib/auth.js'
import { HttpError, parse } from '../lib/errors.js'
import type { Ctx } from '../app.js'

export function auditRoutes({ db }: Ctx) {
  const r = Router()

  r.get('/', requirePermission('audit.read'), async (req, res) => {
    const q = parse(
      z.object({
        companyId: z.string().uuid().optional(),
        actor: z.string().trim().toLowerCase().max(20).optional(),
        kind: z.enum(['ACTION', 'NOTE']).optional(),
        before: z.string().regex(/^\d+$/).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(40),
      }),
      req.query,
    )
    const where: Prisma.AuditLogWhereInput = {}
    if (q.companyId) where.companyId = q.companyId
    if (q.actor) where.actorHandle = q.actor.replace(/^@/, '')
    if (q.kind) where.kind = q.kind
    if (q.before) where.id = { lt: BigInt(q.before) }
    const rows = await db.auditLog.findMany({ where, orderBy: { id: 'desc' }, take: q.limit + 1 })
    const page = rows.slice(0, q.limit)
    const showIp = can(req, 'team.manage')
    res.json({
      items: page.map((a) => ({
        id: a.id.toString(), createdAt: a.createdAt, kind: a.kind, action: a.action, actorHandle: a.actorHandle,
        companyId: a.companyId, companySlug: a.companySlug, summary: a.summary, details: a.details, ip: showIp ? a.ip : null,
      })),
      nextBefore: rows.length > q.limit ? page[page.length - 1]!.id.toString() : null,
    })
  })

  /** Anotação manual: "@matt subiu um update corrigindo um bug visual". */
  r.post('/notes', requirePermission('audit.write'), async (req, res) => {
    const body = parse(z.object({ message: z.string().trim().min(3, 'Escreva pelo menos algumas palavras.').max(300), companyId: z.string().uuid().optional() }), req.body)
    const actor = actorOf(req)
    await db.$transaction(async (tx) => {
      const company = body.companyId ? await tx.company.findUnique({ where: { id: body.companyId }, select: { id: true, slug: true } }) : null
      if (body.companyId && !company) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      await writeAudit(tx, { kind: 'NOTE', action: 'note.update', actor, company, ip: req.ip, summary: `${at(actor)}: ${body.message}` })
    })
    res.status(201).json({ ok: true })
  })

  return r
}
