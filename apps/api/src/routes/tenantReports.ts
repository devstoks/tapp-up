/**
 * Relatórios (só o DONO): faturamento, ticket médio, formas de pagamento, mais pedidos, horários de pico, e a exportação em CSV (lib/reportsCsv.ts).
 * As definições estão no topo de lib/reports.ts. Sem recurso pago: faz parte do pacote base.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requirePasswordLogin } from '../lib/companyAuth.js'
import { HttpError, parse } from '../lib/errors.js'
import { MAX_REPORT_DAYS, buildFlow, buildSummary, isRealDate, listDays, todayLocal } from '../lib/reports.js'
import { CSV_KINDS, buildCsv, csvFileName } from '../lib/reportsCsv.js'
import { XLSX_ITEMS, buildExtras, buildReportXlsx, xlsxFileName, type XlsxItem } from '../lib/reportsExtras.js'
import { XLSX_MIME } from '../lib/xlsx.js'
import type { Ctx } from '../app.js'

const querySchema = z.object({ from: z.string().optional(), to: z.string().optional() })
const exportQuerySchema = querySchema.extend({ kind: z.enum(CSV_KINDS, { error: 'Escolha qual planilha baixar.' }) })

export function tenantReportRoutes({ db }: Ctx) {
  const r = Router()

  /** Período da consulta: sem datas = hoje; uma só = aquele dia. Mesmas recusas para a tela e para o CSV. */
  function period(q: z.infer<typeof querySchema>) {
    const today = todayLocal()
    const from = q.from ?? q.to ?? today
    const to = q.to ?? q.from ?? today
    if (!isRealDate(from) || !isRealDate(to)) throw new HttpError(400, 'Datas no formato AAAA-MM-DD.', 'BAD_DATE')
    if (to < from) throw new HttpError(400, 'A data final não pode ser antes da inicial.', 'BAD_RANGE')
    if (listDays(from, to).length > MAX_REPORT_DAYS) throw new HttpError(400, `O período pode ter no máximo ${MAX_REPORT_DAYS} dias.`, 'RANGE_TOO_LONG')
    return { from, to }
  }

  r.get('/reports/summary', async (req, res) => {
    const { from, to } = period(parse(querySchema, req.query))
    res.setHeader('Cache-Control', 'no-store')
    res.json(await buildSummary(db, req.tenant!.id, from, to))
  })

  /** Movimento da casa (Visão geral): vendas, pessoas e mesas ocupadas, hora a hora (1 dia) ou dia a dia (até 31 dias). */
  r.get('/reports/flow', async (req, res) => {
    const { from, to } = period(parse(querySchema, req.query))
    if (listDays(from, to).length > 31) throw new HttpError(400, 'O movimento da casa mostra no máximo 31 dias.', 'RANGE_TOO_LONG')
    res.setHeader('Cache-Control', 'no-store')
    res.json(await buildFlow(db, req.tenant!.id, from, to))
  })

  /** Indicadores além do resumo: fidelizados, total vendido, reposições (só com estoque) e notas. Só o que o sistema registra. */
  r.get('/reports/extras', async (req, res) => {
    const { from, to } = period(parse(querySchema, req.query))
    res.setHeader('Cache-Control', 'no-store')
    res.json(await buildExtras(db, req.tenant!.id, from, to, req.tenant!.features.includes('stock')))
  })

  // Planilha .xlsx só com os indicadores marcados (`items` = chaves separadas por vírgula). Só o dono, como a tela.
  r.get('/reports/export-xlsx', requirePasswordLogin, async (req, res) => {
    const q = parse(querySchema.extend({ items: z.string().min(1, 'Marque ao menos um indicador para exportar.') }), req.query)
    const { from, to } = period(q)
    const items = [...new Set(q.items.split(',').map((x) => x.trim()).filter(Boolean))]
    const bad = items.find((x) => !(XLSX_ITEMS as readonly string[]).includes(x))
    if (bad) throw new HttpError(400, 'Algum indicador escolhido não existe.', 'BAD_ITEM')
    const body = await buildReportXlsx(db, req.tenant!.id, items as XlsxItem[], from, to, req.tenant!.features.includes('stock'))
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', XLSX_MIME)
    res.setHeader('Content-Disposition', `attachment; filename="${xlsxFileName(from, to)}"`)
    res.send(body)
  })

  // Planilha (CSV) do período, para abrir no Excel ou no Google Planilhas. Só o dono, como a tela.
  r.get('/reports/export', requirePasswordLogin, async (req, res) => {
    const q = parse(exportQuerySchema, req.query)
    const { from, to } = period(q)
    const body = await buildCsv(db, req.tenant!.id, q.kind, from, to)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${csvFileName(q.kind, from, to)}"`)
    res.send(`\uFEFF${body}`) // BOM: o Excel reconhece os acentos
  })

  return r
}
