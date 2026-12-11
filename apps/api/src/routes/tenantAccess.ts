/**
 * Equipe e acessos (o que cada cargo abre) e o cadeado dos Ajustes.
 *
 *   GET  /access            → as áreas de quem está usando (o painel monta o menu com isso) e a tabela dos cargos
 *   PUT  /access/roles      → muda a tabela dos cargos (área "Equipe e acessos"). A linha do Gerente só o dono muda.
 *   GET  /access/unlockers  → quem pode destravar os Ajustes / a Equipe com o PIN
 *   POST /access/unlock     → confere o PIN (ou a senha de quem está usando). O cadeado é da TELA: protege o tablet que ficou aberto;
 *                              quem não tem a área já leva 403 pela trava do servidor (lib/access.ts) de qualquer jeito.
 */
import { Router } from 'express'
import { z } from 'zod'
import type { Ctx } from '../app.js'
import { AREAS, AREA_LABEL, DEFAULT_ROLE_PERMS, ROLE_KEYS, areasFor, loadRolePerms, rolePermsFrom, whoIs, type Area, type RoleKey } from '../lib/access.js'
import { writeAudit } from '../lib/audit.js'
import { HttpError, parse } from '../lib/errors.js'
import { verifyPassword } from '../lib/passwords.js'
import { DUMMY_PIN_HASH, PIN_LOCK_MINUTES, PIN_MAX_FAILS, verifyPin } from '../lib/pin.js'

const areaList = z.array(z.enum(AREAS)).max(AREAS.length)

export function tenantAccessRoutes({ db, cfg, events }: Ctx) {
  const r = Router()

  r.get('/access', async (req, res) => {
    const u = req.companyUser!
    const roles = await loadRolePerms(db, req.tenant!.id)
    res.json({
      who: whoIs(u),
      areas: u.areas ?? areasFor(u, roles),
      areaList: AREAS.map((k) => ({ key: k, label: AREA_LABEL[k] })),
      roles,
      defaults: DEFAULT_ROLE_PERMS,
    })
  })

  r.put('/access/roles', async (req, res) => {
    const companyId = req.tenant!.id
    const u = req.companyUser!
    const body = parse(z.object({ roles: z.object({ MANAGER: areaList.optional(), COUNTER: areaList.optional(), KITCHEN: areaList.optional(), WAITER: areaList.optional() }) }), req.body)
    const now = await loadRolePerms(db, companyId)
    const next = { ...now }
    for (const k of ROLE_KEYS) {
      const want = body.roles[k]
      if (!want) continue
      if (k === 'MANAGER' && whoIs(u) !== 'OWNER' && want.join() !== now.MANAGER.join()) throw new HttpError(403, 'Só o dono muda os acessos do Gerente.', 'FORBIDDEN')
      // "Equipe e acessos" só pode ir para o Gerente: os outros cargos não mexem na equipe.
      next[k] = AREAS.filter((a) => want.includes(a) && (a !== 'equipe' || k === 'MANAGER'))
    }
    await db.$transaction(async (tx) => {
      await tx.companySettings.upsert({ where: { companyId }, update: { rolePerms: next }, create: { companyId, rolePerms: next } })
      await writeAudit(tx, { action: 'company.access_roles', actor: null, company: { id: companyId, slug: req.tenant!.slug }, ip: req.ip, summary: `${u.name} mudou os acessos dos cargos na empresa ${req.tenant!.name}`, details: { byUserId: u.id, roles: next } })
    })
    events.publish(companyId, { type: 'settings.updated' }) // os painéis abertos releem os acessos (o menu muda na hora)
    res.json({ roles: rolePermsFrom(next) })
  })

  /** Quem pode destravar: pessoas ativas, com PIN, que têm a área pedida. Só nome e cargo (nada de PIN). */
  r.get('/access/unlockers', async (req, res) => {
    const area = z.enum(['ajustes', 'equipe']).catch('ajustes').parse(req.query.area)
    const roles = await loadRolePerms(db, req.tenant!.id)
    const users = await db.companyUser.findMany({ where: { companyId: req.tenant!.id, active: true }, orderBy: [{ role: 'asc' }, { name: 'asc' }], select: { id: true, name: true, role: true, position: true, customPerms: true, perms: true, pinHash: true, mustChangePassword: true, pinLockedUntil: true } })
    const now = new Date()
    res.json({
      me: req.companyUser!.id,
      people: users
        .filter((x) => areasFor(x, roles).includes(area as Area))
        .map((x) => ({ id: x.id, name: x.name, who: whoIs(x), hasPin: !!x.pinHash && !x.mustChangePassword, locked: !!x.pinLockedUntil && x.pinLockedUntil > now })),
    })
  })

  r.post('/access/unlock', async (req, res) => {
    const tenant = req.tenant!
    const body = parse(z.object({
      area: z.enum(['ajustes', 'equipe']).default('ajustes'),
      userId: z.string().uuid().optional(),
      pin: z.string().regex(/^\d{4}$/, 'O PIN tem 4 números.').optional(),
      password: z.string().min(1).max(200).optional(),
    }), req.body)
    const roles = await loadRolePerms(db, tenant.id)
    const ok = (x: { role: string; position: string | null; customPerms: boolean; perms: string[] }) => areasFor(x, roles).includes(body.area as Area)

    // Senha: só a de quem já está usando o painel (o dono no computador, sem PIN cadastrado).
    if (body.password) {
      const me = await db.companyUser.findFirstOrThrow({ where: { id: req.companyUser!.id, companyId: tenant.id } })
      if (!ok(me)) throw new HttpError(403, 'Seu acesso não inclui esta parte do painel.', 'FORBIDDEN_POSITION')
      if (!(await verifyPassword(body.password, me.passwordHash))) throw new HttpError(401, 'Senha incorreta.', 'BAD_CREDENTIALS')
      return res.json({ ok: true, userId: me.id, name: me.name })
    }
    if (!body.userId || !body.pin) throw new HttpError(400, 'Escolha quem você é e digite o PIN.', 'VALIDATION')

    // Mesma reserva de tentativa do PIN da entrada: 5 erros seguidos bloqueiam a pessoa por 15 min (vale para a entrada também).
    const reserved = await db.$queryRaw<{ hash: string; locked: boolean }[]>`
      UPDATE company_users SET
        "pinFailCount" = CASE WHEN "pinFailCount" + 1 >= ${PIN_MAX_FAILS} THEN 0 ELSE "pinFailCount" + 1 END,
        "pinLockedUntil" = CASE WHEN "pinFailCount" + 1 >= ${PIN_MAX_FAILS} THEN (now() AT TIME ZONE 'UTC') + make_interval(mins => ${PIN_LOCK_MINUTES}) ELSE NULL END
      WHERE id = ${body.userId}::uuid AND "companyId" = ${tenant.id}::uuid AND active AND "pinHash" IS NOT NULL AND NOT "mustChangePassword"
        AND ("pinLockedUntil" IS NULL OR "pinLockedUntil" <= (now() AT TIME ZONE 'UTC'))
      RETURNING "pinHash" AS hash, ("pinLockedUntil" IS NOT NULL) AS locked`
    const row = reserved[0]
    if (!row) {
      await verifyPin(body.pin, DUMMY_PIN_HASH, cfg.pinPepper)
      const u = await db.companyUser.findFirst({ where: { id: body.userId, companyId: tenant.id }, select: { pinLockedUntil: true } })
      if (u?.pinLockedUntil && u.pinLockedUntil > new Date()) throw new HttpError(429, 'PIN bloqueado por erros. Tente de novo em alguns minutos ou peça ao dono para trocar o PIN.', 'PIN_LOCKED')
      throw new HttpError(401, 'PIN incorreto.', 'BAD_PIN')
    }
    if (!(await verifyPin(body.pin, row.hash, cfg.pinPepper))) {
      if (row.locked) {
        await db.$transaction((tx) => writeAudit(tx, { action: 'company.pin_locked', actor: null, company: { id: tenant.id, slug: tenant.slug }, ip: req.ip, summary: `Um PIN foi bloqueado por 5 erros seguidos ao abrir os Ajustes na empresa ${tenant.name}`, details: { userId: body.userId } }))
        throw new HttpError(429, `PIN bloqueado por erros. Tente de novo em ${PIN_LOCK_MINUTES} min ou peça ao dono para trocar o PIN.`, 'PIN_LOCKED')
      }
      throw new HttpError(401, 'PIN incorreto.', 'BAD_PIN')
    }
    const user = await db.companyUser.update({ where: { id: body.userId }, data: { pinFailCount: 0, pinLockedUntil: null } })
    if (!ok(user)) throw new HttpError(403, `${user.name} não tem acesso a esta parte do painel.`, 'FORBIDDEN_POSITION')
    res.json({ ok: true, userId: user.id, name: user.name })
  })

  return r
}

export type { RoleKey }
