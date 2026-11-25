/** Entrar, sair, trocar senha e ATIVAR o acesso do dono — do lado do restaurante (/api/tenant/auth/*). */
import { Router } from 'express'
import { z } from 'zod'
import { COMPANY_COOKIE, companyCookieOptions, requireCompanyUser, signCompanyToken } from '../lib/companyAuth.js'
import { HttpError, parse } from '../lib/errors.js'
import { FailLimiter, LoginGuard } from '../lib/limiter.js'
import { DUMMY_HASH, hashPassword, passwordProblem, verifyPassword } from '../lib/passwords.js'
import { SETUP_CODE_RE } from '../lib/setup.js'
import type { Ctx } from '../app.js'

export const emailSchema = z.string().trim().toLowerCase().email('E-mail inválido.').max(120)

export function tenantAuthRoutes({ db, cfg, control }: Ctx) {
  const r = Router()
  const guard = new LoginGuard()
  // Tentativas de ativar com código errado, por IP (o código é impossível de adivinhar, mas não custa limitar).
  const activateFails = new FailLimiter(10, 15 * 60e3)

  r.post('/login', async (req, res) => {
    const tenant = req.tenant!
    const { email, password } = parse(z.object({ email: z.string().trim().toLowerCase().min(1).max(254), password: z.string().min(1).max(200) }), req.body)
    const key = `${tenant.slug}|${email}`
    const wait = guard.blockedFor(key, req.ip)
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait))
      throw new HttpError(429, `Muitas tentativas. Tente de novo em ${Math.ceil(wait / 60)} min.`, 'RATE_LIMITED')
    }
    // Sempre filtra por companyId: o mesmo e-mail em OUTRA empresa é outra conta.
    const user = await db.companyUser.findFirst({ where: { companyId: tenant.id, email } })
    const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH)
    if (!user || !ok || !user.active) {
      guard.fail(key, req.ip)
      throw new HttpError(401, 'E-mail ou senha incorretos.', 'BAD_CREDENTIALS')
    }
    guard.success(key, req.ip)
    await db.companyUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
    res.cookie(COMPANY_COOKIE, signCompanyToken(user.id, tenant.id, cfg), companyCookieOptions(cfg))
    res.json({ ok: true, mustChangePassword: user.mustChangePassword })
  })

  r.post('/logout', (_req, res) => {
    res.clearCookie(COMPANY_COOKIE, { path: '/' })
    res.json({ ok: true })
  })

  r.get('/me', requireCompanyUser(db, cfg, { allowPasswordChange: true }), (req, res) => {
    res.json({ user: req.companyUser, company: { slug: req.tenant!.slug, name: req.tenant!.name } })
  })

  r.post('/password', requireCompanyUser(db, cfg, { allowPasswordChange: true }), async (req, res) => {
    const { currentPassword, newPassword } = parse(z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().max(200) }), req.body)
    const problem = passwordProblem(newPassword)
    if (problem) throw new HttpError(400, problem, 'WEAK_PASSWORD')
    const u = await db.companyUser.findFirstOrThrow({ where: { id: req.companyUser!.id, companyId: req.tenant!.id } })
    if (!(await verifyPassword(currentPassword, u.passwordHash))) throw new HttpError(400, 'A senha atual está incorreta.', 'BAD_CREDENTIALS')
    if (currentPassword === newPassword) throw new HttpError(400, 'A senha nova precisa ser diferente da atual.', 'WEAK_PASSWORD')
    await db.companyUser.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(newPassword), mustChangePassword: false } })
    res.json({ ok: true })
  })

  /**
   * Ativar o acesso do dono com o código do link. Ordem importa:
   *  1) valida tudo que dá para validar SEM gastar o código (senha fraca não queima o link);
   *  2) gasta o código (atômico, uma vez só);
   *  3) cria (ou atualiza) a conta de dono e já entra.
   */
  r.post('/activate', async (req, res) => {
    const tenant = req.tenant!
    if (activateFails.blockedFor(req.ip ?? '-') > 0) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos.', 'RATE_LIMITED')
    const body = parse(
      z.object({ code: z.string().regex(SETUP_CODE_RE, 'Link de acesso inválido.'), name: z.string().trim().min(2, 'Informe seu nome.').max(80), email: emailSchema, password: z.string().max(200) }),
      req.body,
    )
    const problem = passwordProblem(body.password)
    if (problem) throw new HttpError(400, problem, 'WEAK_PASSWORD')

    if (!(await control.consumeSetupCode(tenant.slug, body.code, req.ip))) {
      activateFails.fail(req.ip ?? '-')
      throw new HttpError(400, 'Este link de acesso não vale mais (já foi usado ou venceu). Peça um novo à UPVO.', 'BAD_SETUP_CODE')
    }
    const passwordHash = await hashPassword(body.password)
    const user = await db.companyUser.upsert({
      where: { companyId_email: { companyId: tenant.id, email: body.email } },
      create: { companyId: tenant.id, email: body.email, name: body.name, passwordHash, role: 'OWNER' },
      update: { name: body.name, passwordHash, role: 'OWNER', active: true, mustChangePassword: false },
    })
    await db.companyUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
    res.cookie(COMPANY_COOKIE, signCompanyToken(user.id, tenant.id, cfg), companyCookieOptions(cfg))
    res.status(201).json({ ok: true })
  })

  return r
}
