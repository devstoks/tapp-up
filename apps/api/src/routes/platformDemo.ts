/**
 * Modo demonstração, no painel da UPVO (só o DONO da plataforma: você e o sócio). Por empresa:
 *  - GET  /companies/:id/demo ......... situação (ligado? quantos dados?);
 *  - POST /companies/:id/demo ......... { enabled: true, months } gera os dados; { enabled: false } apaga TUDO que o modo criou;
 *  - GET  /companies/:id/demo/export .. planilha (CSV) das comandas fictícias.
 *
 * Só funciona com ENABLE_DEMO_DATA=1 no .env do servidor (desligado por padrão: produção de verdade nunca tem isto por acidente).
 * O "ligado" é um recurso interno da empresa (`demo_data`, fora do catálogo e da cobrança): aparece para o restaurante como uma faixa
 * "Modo demonstração" e impede exportar a empresa (os dados são de mentira). Remoção completa do recurso: docs/20-modo-demonstracao.md.
 */
import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { at, writeAudit } from '../lib/audit.js'
import { actorOf } from '../lib/auth.js'
import { HttpError, parse } from '../lib/errors.js'
import { lockCompany } from '../lib/storageUsage.js'
import { historyCsv, loadHistory } from '../lib/tabHistory.js'
import { DEMO_FEATURE, DEMO_MAX_MONTHS, clearDemo, demoCounts, generateDemo } from '../demo/generate.js'
import type { Ctx } from '../app.js'

const bodySchema = z.object({ enabled: z.boolean(), months: z.number().int().min(1).max(DEMO_MAX_MONTHS).default(3) })

/** Só o DONO da plataforma (não basta ter a permissão: dado fictício mexe no que o cliente vê). */
function requirePlatformOwner(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role !== 'OWNER') throw new HttpError(403, 'Só o dono da plataforma usa o modo demonstração.', 'FORBIDDEN')
  next()
}

export function platformDemoRoutes({ db, cfg, events, tenants }: Ctx) {
  const r = Router()
  r.use(requirePlatformOwner)

  async function company(idRaw: string) {
    const id = z.string().uuid().safeParse(idRaw)
    if (!id.success) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
    const c = await db.company.findUnique({ where: { id: id.data }, select: { id: true, slug: true, name: true, server: { select: { isPrimary: true, name: true } } } })
    if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
    return c
  }
  const enabledFlag = async (companyId: string) => !!(await db.companyFeature.findUnique({ where: { companyId_featureKey: { companyId, featureKey: DEMO_FEATURE } } }))?.enabled

  r.get('/:id/demo', async (req, res) => {
    const c = await company(String(req.params.id))
    const available = !!cfg.demoData
    const enabled = await enabledFlag(c.id)
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      available, enabled, onThisServer: c.server.isPrimary, maxMonths: DEMO_MAX_MONTHS,
      counts: c.server.isPrimary ? await demoCounts(db, c.id) : null,
    })
  })

  r.post('/:id/demo', async (req, res) => {
    if (!cfg.demoData) throw new HttpError(404, 'O modo demonstração está desligado neste servidor (ENABLE_DEMO_DATA).', 'DEMO_OFF')
    const body = parse(bodySchema, req.body)
    const c = await company(String(req.params.id))
    if (!c.server.isPrimary) throw new HttpError(409, `Os dados desta empresa moram no servidor "${c.server.name}". Rode o modo demonstração por lá.`, 'DEMO_OTHER_SERVER')
    const actor = actorOf(req)
    const counts = await db.$transaction(async (tx) => {
      await lockCompany(tx, c.id)
      if (body.enabled) {
        const out = await generateDemo(tx, c.id, { months: body.months })
        await tx.companyFeature.upsert({
          where: { companyId_featureKey: { companyId: c.id, featureKey: DEMO_FEATURE } },
          create: { companyId: c.id, featureKey: DEMO_FEATURE, enabled: true, priceCents: 0 }, update: { enabled: true },
        })
        await writeAudit(tx, { action: 'company.demo_on', actor, company: { id: c.id, slug: c.slug }, ip: req.ip, summary: `${at(actor)} ligou o modo demonstração de ${c.name} (${body.months} meses)`, details: { months: body.months, tabs: out.tabs } })
        return out
      }
      await clearDemo(tx, c.id)
      await tx.companyFeature.updateMany({ where: { companyId: c.id, featureKey: DEMO_FEATURE }, data: { enabled: false } })
      await writeAudit(tx, { action: 'company.demo_off', actor, company: { id: c.id, slug: c.slug }, ip: req.ip, summary: `${at(actor)} desligou o modo demonstração de ${c.name} e apagou os dados fictícios` })
      return demoCounts(tx, c.id)
    }, { timeout: 120_000, maxWait: 10_000 })
    tenants.invalidate(c.slug) // a empresa passa a ver (ou deixa de ver) a faixa "Modo demonstração"
    events.publish(c.id, { type: 'tab.demo' }) // as telas abertas da empresa recarregam
    res.json({ enabled: body.enabled, counts })
  })

  r.get('/:id/demo/export', async (req, res) => {
    const c = await company(String(req.params.id))
    if (!c.server.isPrimary) throw new HttpError(409, 'Os dados desta empresa moram em outro servidor.', 'DEMO_OTHER_SERVER')
    const { rows } = await loadHistory(db, c.id, { month: 'all', status: 'all', q: '', loyalty: false, onlyDemo: true })
    if (rows.length === 0) throw new HttpError(404, 'Não há dados de demonstração. Ligue o modo demonstração primeiro.', 'DEMO_EMPTY')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="demonstracao-${c.slug}.csv"`)
    res.send(`﻿${historyCsv(rows)}`)
  })

  return r
}
