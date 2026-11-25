import { Router } from 'express'
import { z } from 'zod'
import { at, writeAudit } from '../lib/audit.js'
import { COOKIE, actorOf, cookieOptions, requireUser, signToken } from '../lib/auth.js'
import { HttpError, parse } from '../lib/errors.js'
import { DUMMY_HASH, hashPassword, passwordProblem, verifyPassword } from '../lib/passwords.js'
import type { Ctx } from '../app.js'

export function authRoutes({ db, cfg, guard }: Ctx) {
  const r = Router()

  r.post('/login', async (req, res) => {
    const { identifier, password } = parse(z.object({ identifier: z.string().min(1).max(254), password: z.string().min(1).max(200) }), req.body)
    const id = identifier.trim().toLowerCase().replace(/^@/, '')

    const wait = guard.blockedFor(id, req.ip)
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait))
      throw new HttpError(429, `Muitas tentativas. Tente de novo em ${Math.ceil(wait / 60)} min.`, 'RATE_LIMITED')
    }

    const user = await db.platformUser.findFirst({ where: { OR: [{ handle: id }, { email: id }] } })
    const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH)
    if (!user || !ok || !user.active) {
      guard.fail(id, req.ip)
      throw new HttpError(401, 'Usuário ou senha incorretos.', 'BAD_CREDENTIALS')
    }
    guard.success(id, req.ip)

    await db.$transaction(async (tx) => {
      await tx.platformUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
      await writeAudit(tx, { action: 'auth.login', actor: { id: user.id, handle: user.handle }, summary: `@${user.handle} entrou no painel`, ip: req.ip })
    })
    res.cookie(COOKIE, signToken(user.id, cfg), cookieOptions(cfg))
    res.json({ ok: true, mustChangePassword: user.mustChangePassword })
  })

  r.post('/logout', (_req, res) => {
    res.clearCookie(COOKIE, { path: '/' })
    res.json({ ok: true })
  })

  r.get('/me', requireUser(db, cfg, { allowPasswordChange: true }), (req, res) => {
    res.json({ user: req.user })
  })

  r.post('/password', requireUser(db, cfg, { allowPasswordChange: true }), async (req, res) => {
    const { currentPassword, newPassword } = parse(z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().max(200) }), req.body)
    const problem = passwordProblem(newPassword)
    if (problem) throw new HttpError(400, problem, 'WEAK_PASSWORD')
    const u = await db.platformUser.findUniqueOrThrow({ where: { id: req.user!.id } })
    if (!(await verifyPassword(currentPassword, u.passwordHash))) throw new HttpError(400, 'A senha atual está incorreta.', 'BAD_CREDENTIALS')
    if (currentPassword === newPassword) throw new HttpError(400, 'A senha nova precisa ser diferente da atual.', 'WEAK_PASSWORD')
    const passwordHash = await hashPassword(newPassword)
    await db.$transaction(async (tx) => {
      await tx.platformUser.update({ where: { id: u.id }, data: { passwordHash, mustChangePassword: false } })
      await writeAudit(tx, { action: 'auth.password_changed', actor: actorOf(req), summary: `${at(actorOf(req))} trocou a própria senha`, ip: req.ip })
    })
    res.json({ ok: true })
  })

  return r
}
