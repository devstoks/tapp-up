/**
 * Rotas que os SERVIDORES SECUNDÁRIOS usam para falar com o painel central (só no servidor principal, só no endereço do painel).
 * Autenticação: "Authorization: Bearer <chave do servidor>". A chave só enxerga as empresas que moram naquele servidor.
 */
import { Router } from 'express'
import { z } from 'zod'
import { hashServerToken } from '../lib/serverToken.js'
import { consumeSetupCodeInDb } from '../lib/control.js'
import { HttpError, parse } from '../lib/errors.js'
import { SETUP_CODE_RE } from '../lib/setup.js'
import { FailLimiter } from '../lib/limiter.js'
import type { Ctx } from '../app.js'

export function nodeRoutes({ db }: Ctx) {
  const r = Router()
  // Quem erra a chave muitas vezes é barrado por um tempo (mesma ideia do login).
  const failures = new FailLimiter(20, 15 * 60e3)

  r.use(async (req, res, next) => {
    const ip = req.ip ?? '-'
    if (failures.blockedFor(ip) > 0) throw new HttpError(429, 'Muitas tentativas. Aguarde.', 'RATE_LIMITED')
    const m = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '')
    const server = m ? await db.server.findUnique({ where: { tokenHash: hashServerToken(m[1]!) } }) : null
    if (!server || !server.active || server.isPrimary) {
      failures.fail(ip)
      throw new HttpError(401, 'Chave de servidor inválida.', 'BAD_TOKEN')
    }
    res.locals.server = server
    res.setHeader('Cache-Control', 'no-store')
    next()
  })

  /** Dados mínimos de uma empresa para o servidor atendê-la: situação e recursos ligados. */
  r.get('/tenants/:slug', async (req, res) => {
    const slug = String(req.params.slug)
    const serverId = res.locals.server.id as string
    if (!/^[a-z0-9-]{1,63}$/.test(slug)) throw new HttpError(404, 'Não encontrada.', 'NOT_FOUND')
    const c = await db.company.findFirst({
      where: { slug, serverId },
      include: { features: { where: { enabled: true }, select: { featureKey: true } } },
    })
    if (!c) throw new HttpError(404, 'Não encontrada.', 'NOT_FOUND')
    res.json({ id: c.id, slug: c.slug, name: c.name, status: c.status, storageQuotaMb: c.storageQuotaMb, features: c.features.map((f) => f.featureKey), niche: c.niche, brandPreset: c.brandPreset })
  })

  /**
   * O dono abriu o link de primeiro acesso numa empresa que mora NESTE servidor secundário: ele pergunta aqui se o código vale.
   * O código é gasto na hora (uma vez só). 200 = valia; 400 = inválido, vencido ou já usado.
   */
  r.post('/tenants/:slug/setup', async (req, res) => {
    const slug = String(req.params.slug)
    if (!/^[a-z0-9-]{1,63}$/.test(slug)) throw new HttpError(404, 'Não encontrada.', 'NOT_FOUND')
    const { code } = parse(z.object({ code: z.string().regex(SETUP_CODE_RE) }), req.body ?? {})
    const ok = await consumeSetupCodeInDb(db, slug, code, { serverId: res.locals.server.id as string }, req.ip)
    if (!ok) throw new HttpError(400, 'Código inválido, vencido ou já usado.', 'BAD_SETUP_CODE')
    res.json({ ok: true })
  })

  /**
   * "Estou vivo": o painel mostra há quanto tempo cada servidor deu sinal.
   * Junto vem (opcional) o resumo de espaço usado por empresa naquele servidor. Só vale para empresas que MORAM nele:
   * um servidor não consegue mexer nos números de empresa alheia. Empresa que não aparece na lista = sem arquivos = zero.
   */
  r.post('/heartbeat', async (req, res) => {
    const body = parse(
      z.object({
        version: z.string().trim().max(40).optional(),
        usage: z.array(z.object({ companyId: z.string().uuid(), usedBytes: z.number().int().min(0), files: z.number().int().min(0).max(2_000_000_000) })).max(5000).optional(),
      }),
      req.body ?? {},
    )
    const serverId = res.locals.server.id as string
    const now = new Date()
    await db.$transaction(async (tx) => {
      await tx.server.update({ where: { id: serverId }, data: { lastSeenAt: now, lastSeenVersion: body.version ?? null } })
      if (!body.usage) return
      const ids = body.usage.map((u) => u.companyId)
      await tx.company.updateMany({ where: { serverId, id: { notIn: ids } }, data: { storageUsedBytes: 0, storageFiles: 0, storageReportedAt: now } })
      for (const u of body.usage) {
        await tx.company.updateMany({ where: { id: u.companyId, serverId }, data: { storageUsedBytes: BigInt(u.usedBytes), storageFiles: u.files, storageReportedAt: now } })
      }
    })
    res.json({ ok: true, companies: await db.company.count({ where: { serverId } }), serverTime: now.toISOString() })
  })

  return r
}
