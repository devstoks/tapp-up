/**
 * Histórico de comandas fechadas (Dono e Balcão; Cozinha e Garçom não têm acesso a esta rota: ver lib/position.ts, que só libera o que lista).
 *  - GET /history/tabs ........ lista do mês (ou de tudo), com filtro, busca e página;
 *  - GET /history/export ...... a mesma lista em planilha (CSV). Só o dono, com login por senha (traz o nome dos clientes).
 */
import { Router } from 'express'
import { z } from 'zod'
import { requireOwner, requirePasswordLogin } from '../lib/companyAuth.js'
import { HttpError, parse } from '../lib/errors.js'
import { HISTORY_PAGE, MONTH_RE, currentMonth, historyCsv, loadHistory } from '../lib/tabHistory.js'
import type { Ctx } from '../app.js'

const filterSchema = z.object({
  month: z.union([z.literal('all'), z.string().regex(MONTH_RE, 'Mês no formato AAAA-MM.')]).default(() => currentMonth()),
  status: z.enum(['all', 'paid', 'canceled']).default('all'),
  q: z.string().trim().max(60).default(''),
  loyalty: z.enum(['1', '0']).default('0'),
})
const listSchema = filterSchema.extend({ page: z.coerce.number().int().min(1).max(500).default(1) })

export function tenantHistoryRoutes({ db }: Ctx) {
  const r = Router()

  r.get('/history/tabs', async (req, res) => {
    const q = parse(listSchema, req.query)
    const { rows, summary, truncated } = await loadHistory(db, req.tenant!.id, { month: q.month, status: q.status, q: q.q, loyalty: q.loyalty === '1' })
    const start = (q.page - 1) * HISTORY_PAGE
    res.setHeader('Cache-Control', 'no-store')
    res.json({ month: q.month, page: q.page, pageSize: HISTORY_PAGE, pages: Math.max(1, Math.ceil(rows.length / HISTORY_PAGE)), summary, truncated, tabs: rows.slice(start, start + HISTORY_PAGE) })
  })

  r.get('/history/export', requireOwner, requirePasswordLogin, async (req, res) => {
    const q = parse(filterSchema, req.query)
    const { rows, truncated } = await loadHistory(db, req.tenant!.id, { month: q.month, status: q.status, q: q.q, loyalty: q.loyalty === '1' })
    if (truncated) throw new HttpError(400, 'Muitas comandas para uma planilha só. Escolha um mês ou use a busca para reduzir.', 'RANGE_TOO_LONG')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="historico-comandas_${q.month}.csv"`)
    res.send(`﻿${historyCsv(rows)}`)
  })

  return r
}
