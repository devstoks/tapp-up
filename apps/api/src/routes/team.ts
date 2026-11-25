import { Router } from 'express'
import { z } from 'zod'
import { at, writeAudit } from '../lib/audit.js'
import { actorOf, requirePermission } from '../lib/auth.js'
import { HttpError, parse } from '../lib/errors.js'
import { generatePassword, hashPassword } from '../lib/passwords.js'
import { PERMISSIONS, ROLES, ROLE_PRESETS, isPermission, type Permission, type Role } from '../shared/catalog.js'
import type { Ctx } from '../app.js'

const HANDLE_RE = /^[a-z][a-z0-9_]{1,19}$/
const handleSchema = z.string().trim().toLowerCase().regex(HANDLE_RE, 'Use de 2 a 20 letras minúsculas, números ou _ (começando por letra).')
const roleSchema = z.enum(ROLES as [Role, ...Role[]])
const permsSchema = z.array(z.string()).max(PERMISSIONS.length).refine((a) => a.every(isPermission), 'Permissão desconhecida.')

const label = (p: string) => PERMISSIONS.find((x) => x.key === p)?.label ?? p
const publicUser = (u: { id: string; handle: string; name: string; email: string; role: string; permissions: string[]; active: boolean; mustChangePassword: boolean; lastLoginAt: Date | null; createdAt: Date }) => ({
  id: u.id, handle: u.handle, name: u.name, email: u.email, role: u.role, permissions: u.permissions, active: u.active,
  mustChangePassword: u.mustChangePassword, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
})

export function teamRoutes({ db }: Ctx) {
  const r = Router()
  r.use(requirePermission('team.manage'))

  r.get('/', async (_req, res) => {
    const users = await db.platformUser.findMany({ orderBy: { createdAt: 'asc' } })
    res.json({ users: users.map(publicUser) })
  })

  r.post('/', async (req, res) => {
    const body = parse(
      z.object({ handle: handleSchema, name: z.string().trim().min(2).max(80), email: z.string().trim().toLowerCase().email().max(120), role: roleSchema, permissions: permsSchema.optional() }),
      req.body,
    )
    const permissions = (body.permissions ?? ROLE_PRESETS[body.role].permissions) as Permission[]
    const temporaryPassword = generatePassword()
    const passwordHash = await hashPassword(temporaryPassword)
    const actor = actorOf(req)
    const user = await db.$transaction(async (tx) => {
      const u = await tx.platformUser.create({ data: { handle: body.handle, name: body.name, email: body.email, role: body.role, permissions, passwordHash } })
      await writeAudit(tx, {
        action: 'team.user_created', actor, ip: req.ip,
        summary: `${at(actor)} criou a conta @${u.handle} (${ROLE_PRESETS[u.role].label})`, details: { role: u.role, permissions },
      })
      return u
    })
    // A senha temporária aparece só nesta resposta. A pessoa troca no primeiro acesso.
    res.status(201).json({ user: publicUser(user), temporaryPassword })
  })

  r.patch('/:id', async (req, res) => {
    const body = parse(
      z.object({ name: z.string().trim().min(2).max(80).optional(), email: z.string().trim().toLowerCase().email().max(120).optional(), role: roleSchema.optional(), permissions: permsSchema.optional(), active: z.boolean().optional() }),
      req.body,
    )
    const id = String(req.params.id)
    if (id === req.user!.id && (body.role !== undefined || body.permissions !== undefined || body.active !== undefined)) {
      throw new HttpError(409, 'Você não pode mudar o seu próprio acesso. Peça a outro dono.', 'CONFLICT')
    }
    const actor = actorOf(req)
    await db.$transaction(async (tx) => {
      const before = await tx.platformUser.findUnique({ where: { id } })
      if (!before) throw new HttpError(404, 'Usuário não encontrado.', 'NOT_FOUND')
      const data: Record<string, unknown> = {}
      if (body.name !== undefined) data.name = body.name
      if (body.email !== undefined) data.email = body.email
      if (body.active !== undefined) data.active = body.active
      if (body.role !== undefined) {
        data.role = body.role
        // Trocar o papel sem mandar lista = adota a lista-modelo do novo papel.
        if (body.permissions === undefined) data.permissions = ROLE_PRESETS[body.role].permissions
      }
      if (body.permissions !== undefined) data.permissions = body.permissions
      const after = await tx.platformUser.update({ where: { id }, data })

      // Nunca ficar sem nenhum dono ativo (ninguém mais conseguiria gerenciar a equipe).
      const owners = await tx.platformUser.count({ where: { role: 'OWNER', active: true } })
      if (owners === 0) throw new HttpError(409, 'Precisa existir pelo menos um dono ativo.', 'CONFLICT')

      const parts: string[] = []
      if (body.active !== undefined && body.active !== before.active) parts.push(body.active ? 'reativou a conta' : 'desativou a conta')
      if (after.role !== before.role) parts.push(`mudou o papel para ${ROLE_PRESETS[after.role].label}`)
      const added = after.permissions.filter((p) => !before.permissions.includes(p))
      const removed = before.permissions.filter((p) => !after.permissions.includes(p))
      if (added.length) parts.push(`liberou: ${added.map(label).join(', ')}`)
      if (removed.length) parts.push(`restringiu: ${removed.map(label).join(', ')}`)
      if (body.name !== undefined && body.name !== before.name) parts.push('alterou o nome')
      if (body.email !== undefined && body.email !== before.email) parts.push('alterou o e-mail')
      if (parts.length) {
        await writeAudit(tx, {
          action: 'team.user_updated', actor, ip: req.ip,
          summary: `${at(actor)} em @${after.handle}: ${parts.join('; ')}`, details: { added, removed, active: after.active, role: after.role },
        })
      }
    })
    res.json({ ok: true })
  })

  r.post('/:id/reset-password', async (req, res) => {
    const id = String(req.params.id)
    if (id === req.user!.id) throw new HttpError(409, 'Para a sua senha, use "Minha conta".', 'CONFLICT')
    const temporaryPassword = generatePassword()
    const passwordHash = await hashPassword(temporaryPassword)
    const actor = actorOf(req)
    await db.$transaction(async (tx) => {
      const u = await tx.platformUser.findUnique({ where: { id } })
      if (!u) throw new HttpError(404, 'Usuário não encontrado.', 'NOT_FOUND')
      await tx.platformUser.update({ where: { id }, data: { passwordHash, mustChangePassword: true } })
      await writeAudit(tx, { action: 'team.password_reset', actor, ip: req.ip, summary: `${at(actor)} gerou uma senha temporária para @${u.handle}` })
    })
    res.json({ temporaryPassword })
  })

  return r
}
