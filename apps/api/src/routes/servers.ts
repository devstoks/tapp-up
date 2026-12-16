/**
 * Gestão dos servidores (VPS) pelo painel. O servidor principal é o que roda o painel; os secundários rodam em modo
 * servidor e usam a chave gerada aqui. A chave aparece UMA vez (ao criar ou trocar); depois só o hash fica guardado.
 */
import { Router } from 'express'
import { z } from 'zod'
import { at, writeAudit } from '../lib/audit.js'
import { actorOf, requirePermission } from '../lib/auth.js'
import { HttpError, parse } from '../lib/errors.js'
import { hashServerToken, newServerToken } from '../lib/serverToken.js'
import { serverSlugProblem } from '../shared/catalog.js'
import type { Ctx } from '../app.js'

/** Um servidor secundário que não dá sinal há mais que isto é mostrado como "sem sinal". */
export const SERVER_ONLINE_WINDOW_MS = 3 * 60_000

const host = z.string().trim().max(120).regex(/^[A-Za-z0-9._:-]*$/, 'Use só o endereço (IP ou nome), sem http:// nem barras.')
const optText = (max: number) => z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().optional()

const createSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do servidor.').max(60),
  slug: z.string().trim().toLowerCase(),
  publicHost: host.transform((v) => (v === '' ? null : v)).nullable().optional(),
  notes: optText(500),
})
const patchSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  publicHost: host.transform((v) => (v === '' ? null : v)).nullable().optional(),
  notes: optText(500),
  active: z.boolean().optional(),
})

export function serverRoutes({ db, tenants }: Ctx) {
  const r = Router()

  r.get('/', requirePermission('companies.read'), async (_req, res) => {
    const [servers, counts] = await Promise.all([
      db.server.findMany({ orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] }),
      db.company.groupBy({ by: ['serverId'], where: { isLoadTest: false }, _count: { _all: true } }),
    ])
    const now = Date.now()
    res.json({
      servers: servers.map((s) => ({
        id: s.id, slug: s.slug, name: s.name, isPrimary: s.isPrimary, active: s.active, publicHost: s.publicHost, notes: s.notes,
        companiesCount: counts.find((c) => c.serverId === s.id)?._count._all ?? 0,
        // O principal é este próprio servidor (se está respondendo, está no ar). Os outros: pelo último sinal de vida.
        online: s.isPrimary ? true : s.lastSeenAt ? now - s.lastSeenAt.getTime() < SERVER_ONLINE_WINDOW_MS : false,
        lastSeenAt: s.lastSeenAt, lastSeenVersion: s.lastSeenVersion, hasToken: s.tokenHash !== null, tokenCreatedAt: s.tokenCreatedAt,
      })),
    })
  })

  r.post('/', requirePermission('servers.manage'), async (req, res) => {
    const body = parse(createSchema, req.body)
    const problem = serverSlugProblem(body.slug)
    if (problem) throw new HttpError(400, problem, 'VALIDATION')
    const actor = actorOf(req)
    const token = newServerToken()
    const server = await db.$transaction(async (tx) => {
      const s = await tx.server.create({
        data: { slug: body.slug, name: body.name, publicHost: body.publicHost ?? null, notes: body.notes ?? null, tokenHash: hashServerToken(token), tokenCreatedAt: new Date() },
      })
      await writeAudit(tx, { action: 'server.created', actor, ip: req.ip, summary: `${at(actor)} cadastrou o servidor ${s.name} (${s.slug})`, details: { slug: s.slug, name: s.name } })
      return s
    })
    // A chave sai UMA vez, aqui. Não fica em log nem no banco.
    res.status(201).json({ server: { id: server.id, slug: server.slug }, token })
  })

  r.patch('/:id', requirePermission('servers.manage'), async (req, res) => {
    const body = parse(patchSchema, req.body)
    const id = String(req.params.id)
    const actor = actorOf(req)
    if (!z.string().uuid().safeParse(id).success) throw new HttpError(404, 'Servidor não encontrado.', 'NOT_FOUND')
    await db.$transaction(async (tx) => {
      const before = await tx.server.findUnique({ where: { id } })
      if (!before) throw new HttpError(404, 'Servidor não encontrado.', 'NOT_FOUND')
      if (body.active === false && before.isPrimary) throw new HttpError(409, 'O servidor principal não pode ser desativado.', 'CONFLICT')
      const data = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined))
      const after = await tx.server.update({ where: { id }, data })
      const changed = Object.keys(data).filter((k) => (before as Record<string, unknown>)[k] !== (after as Record<string, unknown>)[k])
      if (!changed.length) return
      const n = await tx.company.count({ where: { serverId: id } })
      if (changed.includes('active')) {
        await writeAudit(tx, {
          action: after.active ? 'server.activated' : 'server.deactivated', actor, ip: req.ip,
          summary: after.active
            ? `${at(actor)} reativou o servidor ${after.name}`
            : `${at(actor)} desativou o servidor ${after.name}: as ${n} empresa(s) dele deixam de ser atendidas quando o cache do servidor expirar (até 15 s)`,
          details: { companies: n },
        })
      }
      const others = changed.filter((k) => k !== 'active')
      if (others.length) {
        const label: Record<string, string> = { name: 'nome', publicHost: 'endereço do servidor', notes: 'anotações' }
        await writeAudit(tx, { action: 'server.updated', actor, ip: req.ip, summary: `${at(actor)} editou o servidor ${after.name}: ${others.map((k) => label[k] ?? k).join(', ')}`, details: { changed: others } })
      }
    })
    res.json({ ok: true })
  })

  /** Trocar a chave: a antiga deixa de valer NA HORA. Use também se suspeitar que a chave vazou. */
  r.post('/:id/token', requirePermission('servers.manage'), async (req, res) => {
    const id = String(req.params.id)
    const actor = actorOf(req)
    if (!z.string().uuid().safeParse(id).success) throw new HttpError(404, 'Servidor não encontrado.', 'NOT_FOUND')
    const token = newServerToken()
    await db.$transaction(async (tx) => {
      const s = await tx.server.findUnique({ where: { id } })
      if (!s) throw new HttpError(404, 'Servidor não encontrado.', 'NOT_FOUND')
      if (s.isPrimary) throw new HttpError(400, 'O servidor principal não usa chave.', 'VALIDATION')
      await tx.server.update({ where: { id }, data: { tokenHash: hashServerToken(token), tokenCreatedAt: new Date() } })
      await writeAudit(tx, { action: 'server.token_rotated', actor, ip: req.ip, summary: `${at(actor)} trocou a chave do servidor ${s.name} (a chave antiga deixou de valer)` })
    })
    tenants.invalidate()
    res.json({ token })
  })

  return r
}
