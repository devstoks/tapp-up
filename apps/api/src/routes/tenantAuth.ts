/** Entrar, sair, trocar senha e ATIVAR o acesso do dono — do lado do restaurante (/api/tenant/auth/*). */
import { Router } from 'express'
import { z } from 'zod'
import { COMPANY_COOKIE, companyCookieOptions, requireCompanyUser, requirePasswordLogin, signCompanyToken } from '../lib/companyAuth.js'
import { at, writeAudit } from '../lib/audit.js'
import { HttpError, parse } from '../lib/errors.js'
import { FailLimiter, LoginGuard } from '../lib/limiter.js'
import { DUMMY_HASH, hashPassword, passwordProblem, verifyPassword } from '../lib/passwords.js'
import { areasFor, loadRolePerms } from '../lib/access.js'
import { effectivePosition } from '../lib/position.js'
import { BADGE_COOKIE, DEVICE_MAX_FAILS, DUMMY_PIN_HASH, PIN_LOCK_MINUTES, PIN_MAX_FAILS, verifyDeviceToken, verifyPin } from '../lib/pin.js'
import { SETUP_CODE_RE } from '../lib/setup.js'
import type { Ctx } from '../app.js'

export const emailSchema = z.string().trim().toLowerCase().email('E-mail inválido.').max(120)

export function tenantAuthRoutes({ db, cfg, control, loadTests }: Ctx) {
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

  // "Ver como a casa" (painel da UPVO → Testes): o código vale uma vez, por 2 minutos, e só numa cópia de teste.
  r.get('/load-test-enter', async (req, res) => {
    const tenant = req.tenant!
    const code = typeof req.query.code === 'string' ? req.query.code : ''
    const userId = /^[A-Za-z0-9_-]{20,64}$/.test(code) ? loadTests.useEntryCode(code, tenant.id) : null
    if (!userId) throw new HttpError(401, 'Este link já foi usado ou expirou. Volte ao painel da UPVO e clique em "Ver como a casa" de novo.', 'BAD_CODE')
    const c = await db.company.findUnique({ where: { id: tenant.id }, select: { isLoadTest: true } })
    if (!c?.isLoadTest) throw new HttpError(404, 'Estabelecimento não encontrado.', 'TENANT_NOT_FOUND')
    res.cookie(COMPANY_COOKIE, signCompanyToken(userId, tenant.id, cfg), companyCookieOptions(cfg))
    res.redirect(302, '/admin')
  })

  r.post('/logout', (_req, res) => {
    res.clearCookie(COMPANY_COOKIE, { path: '/' })
    res.json({ ok: true })
  })

  r.get('/me', requireCompanyUser(db, cfg, { allowPasswordChange: true }), async (req, res) => {
    // As áreas que a pessoa abre (Equipe e acessos): o painel monta o menu e as telas com isso. A trava de verdade é no servidor.
    const u = req.companyUser!
    res.json({ user: { ...u, areas: areasFor(u, await loadRolePerms(db, req.tenant!.id)) }, company: { slug: req.tenant!.slug, name: req.tenant!.name } })
  })

  // ───────────── PIN da equipe (só no tablet pareado) ─────────────
  // Falhas por aparelho (qualquer pessoa): 20 em 15 min. O bloqueio POR PESSOA (5 erros = 15 min) mora no banco.
  const deviceFails = new FailLimiter(DEVICE_MAX_FAILS, 15 * 60e3)

  /** O aparelho desta requisição, se o crachá (cookie) for válido, desta empresa e não estiver revogado. */
  async function pairedDevice(req: import('express').Request) {
    const id = verifyDeviceToken((req.cookies as Record<string, string> | undefined)?.[BADGE_COOKIE], req.tenant!.id, cfg)
    if (!id) return null
    return db.companyDevice.findFirst({ where: { id, companyId: req.tenant!.id, revokedAt: null } })
  }

  /**
   * "Quem está usando?": as pessoas ativas que têm PIN. SÓ para quem tem o crachá do aparelho; sem ele, nada (nem os nomes) é revelado.
   * Pessoas que ainda não criaram a própria senha (primeiro acesso) não aparecem: a senha temporária precisa ser trocada antes.
   */
  r.get('/pin/people', async (req, res) => {
    const device = await pairedDevice(req)
    res.setHeader('Cache-Control', 'no-store')
    if (!device) {
      if ((req.cookies as Record<string, string> | undefined)?.[BADGE_COOKIE]) res.clearCookie(BADGE_COOKIE, { path: '/' }) // crachá velho ou revogado: some
      return res.json({ paired: false, people: [] })
    }
    const now = new Date()
    const users = await db.companyUser.findMany({
      where: { companyId: req.tenant!.id, active: true, pinHash: { not: null }, mustChangePassword: false },
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, role: true, position: true, pinLockedUntil: true },
    })
    res.json({ paired: true, deviceName: device.name, people: users.map((u) => ({ id: u.id, name: u.name, role: u.role, position: effectivePosition(u), locked: !!u.pinLockedUntil && u.pinLockedUntil > now })) })
  })

  /**
   * Entrar com o PIN. A tentativa é CONTADA ANTES de conferir (uma só instrução no banco que também confere o bloqueio): assim, mesmo com
   * várias tentativas ao mesmo tempo, só 5 chegam a ser conferidas por rodada; a 5ª errada bloqueia a pessoa por 15 min. Acertar zera.
   */
  r.post('/pin/login', async (req, res) => {
    const tenant = req.tenant!
    const { userId, pin } = parse(z.object({ userId: z.string().uuid('Escolha quem está usando.'), pin: z.string().regex(/^\d{4}$/, 'O PIN tem 4 números.') }), req.body)
    const device = await pairedDevice(req)
    if (!device) throw new HttpError(403, 'Este aparelho não está autorizado a entrar com PIN. Entre com e-mail e senha.', 'DEVICE_NOT_PAIRED')
    const wait = deviceFails.blockedFor(device.id)
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait))
      throw new HttpError(429, `Muitos erros neste aparelho. Tente de novo em ${Math.ceil(wait / 60)} min.`, 'RATE_LIMITED')
    }

    // Reserva a tentativa (só se a pessoa existe nesta empresa, está ativa, tem PIN, já criou a senha e não está bloqueada).
    const reserved = await db.$queryRaw<{ hash: string; locked: boolean }[]>`
      UPDATE company_users SET
        "pinFailCount" = CASE WHEN "pinFailCount" + 1 >= ${PIN_MAX_FAILS} THEN 0 ELSE "pinFailCount" + 1 END,
        "pinLockedUntil" = CASE WHEN "pinFailCount" + 1 >= ${PIN_MAX_FAILS} THEN (now() AT TIME ZONE 'UTC') + make_interval(mins => ${PIN_LOCK_MINUTES}) ELSE NULL END
      WHERE id = ${userId}::uuid AND "companyId" = ${tenant.id}::uuid AND active AND "pinHash" IS NOT NULL AND NOT "mustChangePassword"
        AND ("pinLockedUntil" IS NULL OR "pinLockedUntil" <= (now() AT TIME ZONE 'UTC'))
      RETURNING "pinHash" AS hash, ("pinLockedUntil" IS NOT NULL) AS locked`
    const row = reserved[0]

    if (!row) {
      const u = await db.companyUser.findFirst({ where: { id: userId, companyId: tenant.id }, select: { pinLockedUntil: true, active: true, pinHash: true } })
      await verifyPin(pin, DUMMY_PIN_HASH, cfg.pinPepper) // mesmo tempo de resposta, exista a pessoa ou não
      const until = u?.active && u.pinHash && u.pinLockedUntil && u.pinLockedUntil > new Date() ? u.pinLockedUntil : null
      if (until) {
        const secs = Math.ceil((until.getTime() - Date.now()) / 1000)
        res.setHeader('Retry-After', String(secs))
        throw new HttpError(429, `PIN bloqueado por erros. Tente de novo em ${Math.ceil(secs / 60)} min ou peça ao dono para trocar o PIN.`, 'PIN_LOCKED')
      }
      deviceFails.fail(device.id)
      throw new HttpError(401, 'PIN incorreto.', 'BAD_PIN')
    }

    if (!(await verifyPin(pin, row.hash, cfg.pinPepper))) {
      deviceFails.fail(device.id)
      if (row.locked) {
        await db.$transaction((tx) => writeAudit(tx, { action: 'company.pin_locked', actor: null, company: { id: tenant.id, slug: tenant.slug }, ip: req.ip, summary: `${at(null)} bloqueou um PIN por 5 erros seguidos na empresa ${tenant.name} (aparelho "${device.name}")`, details: { userId, deviceId: device.id } }))
        res.setHeader('Retry-After', String(PIN_LOCK_MINUTES * 60))
        throw new HttpError(429, `PIN bloqueado por erros. Tente de novo em ${PIN_LOCK_MINUTES} min ou peça ao dono para trocar o PIN.`, 'PIN_LOCKED')
      }
      throw new HttpError(401, 'PIN incorreto.', 'BAD_PIN')
    }

    // Acertou: zera o contador (e o bloqueio que a própria 5ª tentativa tenha ligado), anota o acesso e abre a sessão.
    const user = await db.companyUser.update({ where: { id: userId }, data: { pinFailCount: 0, pinLockedUntil: null, lastLoginAt: new Date() } })
    await db.companyDevice.update({ where: { id: device.id }, data: { lastUsedAt: new Date() } })
    res.cookie(COMPANY_COOKIE, signCompanyToken(user.id, tenant.id, cfg, { deviceId: device.id, pinSetAt: user.pinSetAt! }), companyCookieOptions(cfg, true))
    res.json({ ok: true })
  })

  r.post('/password', requireCompanyUser(db, cfg, { allowPasswordChange: true }), requirePasswordLogin, async (req, res) => {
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
