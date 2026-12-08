/**
 * Aparelhos pareados (tablets do balcão e da cozinha) que podem entrar com PIN. Só o dono, e só com a SENHA (sessão por PIN não pareia aparelho).
 * O "crachá" é um cookie assinado (company_device, 90 dias, preso à empresa). Revogar corta na hora: o aparelho some do
 * "Quem está usando?" e as sessões abertas por ele caem na próxima requisição (ver requireCompanyUser).
 */
import { Router } from 'express'
import { z } from 'zod'
import { writeAudit } from '../lib/audit.js'
import { requireOwner, requirePasswordLogin } from '../lib/companyAuth.js'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { BADGE_COOKIE, deviceCookieOptions, signDeviceToken, verifyDeviceToken } from '../lib/pin.js'
import type { Ctx } from '../app.js'

export const MAX_DEVICES = 20

export function tenantDeviceRoutes({ db, cfg }: Ctx) {
  const r = Router()
  r.use('/devices', requireOwner, requirePasswordLogin)

  const dto = (d: { id: string; name: string; createdAt: Date; lastUsedAt: Date | null }, currentId: string | null) => ({
    id: d.id, name: d.name, createdAt: d.createdAt, lastUsedAt: d.lastUsedAt, current: d.id === currentId,
  })
  const cookieId = (req: import('express').Request) => verifyDeviceToken((req.cookies as Record<string, string> | undefined)?.[BADGE_COOKIE], req.tenant!.id, cfg)

  r.get('/devices', async (req, res) => {
    const rows = await db.companyDevice.findMany({ where: { companyId: req.tenant!.id, revokedAt: null }, orderBy: { createdAt: 'asc' } })
    const current = cookieId(req)
    res.setHeader('Cache-Control', 'no-store')
    res.json({ devices: rows.map((d) => dto(d, current)), max: MAX_DEVICES })
  })

  /** Pareia ESTE navegador/tablet: grava o aparelho e entrega o crachá. Parear de novo o mesmo tablet troca o crachá antigo (o antigo é revogado). */
  r.post('/devices', async (req, res) => {
    const tenant = req.tenant!
    const { name } = parse(z.object({ name: z.string().trim().min(1, 'Dê um nome ao aparelho (ex.: Balcão).').max(40, 'Nome: no máximo 40 letras.') }), req.body)
    const previous = cookieId(req)
    const device = await db.$transaction(async (tx) => {
      if (previous) await tx.companyDevice.updateMany({ where: { id: previous, companyId: tenant.id, revokedAt: null }, data: { revokedAt: new Date() } })
      if ((await tx.companyDevice.count({ where: { companyId: tenant.id, revokedAt: null } })) >= MAX_DEVICES) throw new HttpError(409, `Cada restaurante pode ter até ${MAX_DEVICES} aparelhos com PIN. Revogue algum que não usa mais.`, 'DEVICE_LIMIT')
      const d = await tx.companyDevice.create({ data: { companyId: tenant.id, name, createdByUserId: req.companyUser!.id } })
      await writeAudit(tx, { action: 'company.device_paired', actor: null, company: { id: tenant.id, slug: tenant.slug }, ip: req.ip, summary: `${req.companyUser!.name} pareou o aparelho "${name}" para entrar com PIN na empresa ${tenant.name}`, details: { deviceId: d.id, byUserId: req.companyUser!.id } })
      return d
    })
    res.cookie(BADGE_COOKIE, signDeviceToken(device.id, tenant.id, cfg), deviceCookieOptions(cfg))
    res.status(201).json({ device: dto(device, device.id) })
  })

  r.delete('/devices/:id', async (req, res) => {
    const tenant = req.tenant!
    const id = uuidParam(req.params.id)
    await db.$transaction(async (tx) => {
      const d = await tx.companyDevice.findFirst({ where: { id, companyId: tenant.id, revokedAt: null } })
      if (!d) throw new HttpError(404, 'Aparelho não encontrado.', 'NOT_FOUND')
      await tx.companyDevice.update({ where: { id }, data: { revokedAt: new Date() } })
      await writeAudit(tx, { action: 'company.device_revoked', actor: null, company: { id: tenant.id, slug: tenant.slug }, ip: req.ip, summary: `${req.companyUser!.name} revogou o aparelho "${d.name}" na empresa ${tenant.name} (ele deixou de aceitar PIN)`, details: { deviceId: id, byUserId: req.companyUser!.id } })
    })
    if (cookieId(req) === id) res.clearCookie(BADGE_COOKIE, { path: '/' })
    res.json({ ok: true })
  })

  return r
}
