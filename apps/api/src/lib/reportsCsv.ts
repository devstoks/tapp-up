/**
 * Exportação dos relatórios em CSV (planilha). Só o dono baixa (mesma regra da tela de Relatórios).
 *
 * Formato pensado para abrir direto no Excel e no Google Planilhas em português:
 *  - separador ";" e vírgula decimal ("12,50"), que é o que o Excel brasileiro espera;
 *  - UTF-8 com BOM (acentos certos);
 *  - datas "dd/mm/aaaa hh:mm" no horário de Brasília, o mesmo dos Relatórios;
 *  - valores em reais como NÚMERO (sem "R$"), para dar para somar e ordenar.
 *
 * Cada arquivo responde a uma pergunta:
 *  - comandas ....... uma linha por comanda PAGA no período (consumo, taxa, total e quanto foi pago em cada forma);
 *  - pagamentos ..... uma linha por pagamento APROVADO (inclui o prêmio da fidelidade, marcado);
 *  - produtos ....... tudo que foi pedido (sem cancelados), do que mais saiu ao que menos saiu — sem o limite de 15 da tela;
 *  - dias ........... faturamento de cada dia do período;
 *  - horarios ....... pedidos por hora do dia.
 * As definições de "faturamento", "pedidos" etc. são as de lib/reports.ts (a planilha tem que bater com a tela).
 *
 * Segurança: texto que começa com = + - @ vira texto de verdade (apóstrofo na frente), para uma planilha nunca executar como fórmula
 * um nome de produto ou de mesa.
 */
import type { Db } from '../db.js'
import { feeCents } from './orders.js'
import { REPORT_TZ, buildSummary } from './reports.js'

export const CSV_KINDS = ['comandas', 'pagamentos', 'produtos', 'dias', 'horarios'] as const
export type CsvKind = (typeof CSV_KINDS)[number]

const METHODS = ['CASH', 'PIX', 'CARD', 'MP_POINT', 'OTHER', 'REWARD'] as const
export const METHOD_LABEL: Record<string, string> = {
  CASH: 'Dinheiro', PIX: 'Pix', CARD: 'Cartão (maquininha da casa)', MP_POINT: 'Maquininha Mercado Pago', OTHER: 'Outro', REWARD: 'Prêmio da fidelidade',
}
const WEEKDAY = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado']

/** Valor já pronto para a célula, sem aspas nem proteção (números e dinheiro). */
type Raw = { raw: string }
export type Cell = string | number | null | Raw
const isRaw = (c: Cell): c is Raw => typeof c === 'object' && c !== null

/** Centavos → "12,50" (vírgula decimal, sem separador de milhar: a planilha lê como número). */
export const moneyCell = (cents: number): Raw => {
  const sign = cents < 0 ? '-' : ''
  const a = Math.abs(Math.round(cents))
  return { raw: `${sign}${Math.floor(a / 100)},${String(a % 100).padStart(2, '0')}` }
}

/** Texto seguro para a célula: neutraliza fórmula e põe aspas quando preciso. */
export function textCell(s: string): string {
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

const cellText = (c: Cell): string => (c === null ? '' : isRaw(c) ? c.raw : typeof c === 'number' ? String(c) : textCell(c))
const line = (cells: Cell[]) => cells.map(cellText).join(';')

/** "10/03/2026 14:05" no horário do restaurante. */
export function localDateTime(d: Date): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: REPORT_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]))
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
}
/** "2026-03-10" → "10/03/2026". */
export const brDate = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`
const weekdayName = (ymd: string) => WEEKDAY[new Date(`${ymd}T00:00:00Z`).getUTCDay()]!

export const csv = (header: string[], rows: Cell[][]) => [line(header), ...rows.map(line)].join('\r\n') + '\r\n'

/** Nome do arquivo: relatorio-comandas_2026-03-10_a_2026-03-12.csv (um dia só: relatorio-comandas_2026-03-10.csv). */
export const csvFileName = (kind: CsvKind, from: string, to: string) => `relatorio-${kind}_${from === to ? from : `${from}_a_${to}`}.csv`

export async function buildCsv(db: Db, companyId: string, kind: CsvKind, from: string, to: string): Promise<string> {
  const tz = REPORT_TZ

  if (kind === 'comandas') {
    const rows = await db.$queryRaw<{ paidAt: Date; table: string; partySize: number | null; bps: number; subtotal: bigint; pays: string | null }[]>`
      SELECT t."paidAt" AS "paidAt", ct.number AS "table", t."partySize" AS "partySize", t."serviceFeeBps" AS bps,
             COALESCE((SELECT SUM(o."totalCents") FROM orders o WHERE o."tabId" = t.id AND o."companyId" = t."companyId" AND o.status <> 'CANCELED'), 0)::bigint AS subtotal,
             (SELECT string_agg(x.method || ':' || x.cents, ',' ORDER BY x.method)
                FROM (SELECT p.method::text AS method, SUM(p."amountCents")::bigint AS cents FROM payments p
                      WHERE p."tabId" = t.id AND p."companyId" = t."companyId" AND p.status = 'APPROVED' GROUP BY p.method) x) AS pays
      FROM tabs t JOIN cafe_tables ct ON ct.id = t."tableId" AND ct."companyId" = t."companyId"
      WHERE t."companyId" = ${companyId}::uuid AND t.status = 'PAID'
        AND t."paidAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND t."paidAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      ORDER BY t."paidAt" ASC, t.id ASC`
    return csv(
      ['Pago em', 'Mesa', 'Pessoas', 'Consumo (R$)', 'Taxa de serviço (R$)', 'Total (R$)', ...METHODS.map((m) => `${METHOD_LABEL[m]} (R$)`)],
      rows.map((r) => {
        const sub = Number(r.subtotal)
        const fee = feeCents(sub, r.bps)
        const paid = new Map((r.pays ?? '').split(',').filter(Boolean).map((s) => { const [m, c] = s.split(':'); return [m!, Number(c)] as const }))
        return [localDateTime(r.paidAt), r.table, r.partySize, moneyCell(sub), moneyCell(fee), moneyCell(sub + fee), ...METHODS.map((m) => (paid.has(m) ? moneyCell(paid.get(m)!) : null))]
      }),
    )
  }

  if (kind === 'pagamentos') {
    const rows = await db.$queryRaw<{ approvedAt: Date; table: string; method: string; cents: number }[]>`
      SELECT p."approvedAt" AS "approvedAt", ct.number AS "table", p.method::text AS method, p."amountCents" AS cents
      FROM payments p
      JOIN tabs t ON t.id = p."tabId" AND t."companyId" = p."companyId"
      JOIN cafe_tables ct ON ct.id = t."tableId" AND ct."companyId" = t."companyId"
      WHERE p."companyId" = ${companyId}::uuid AND p.status = 'APPROVED'
        AND p."approvedAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND p."approvedAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      ORDER BY p."approvedAt" ASC, p.id ASC`
    return csv(
      ['Aprovado em', 'Mesa', 'Forma de pagamento', 'Valor (R$)', 'É dinheiro recebido?'],
      rows.map((r) => [localDateTime(r.approvedAt), r.table, METHOD_LABEL[r.method] ?? r.method, moneyCell(r.cents), r.method === 'REWARD' ? 'Não (desconto do prêmio)' : 'Sim']),
    )
  }

  if (kind === 'produtos') {
    const rows = await db.$queryRaw<{ name: string; qty: bigint; cents: bigint }[]>`
      SELECT i.name AS name, sum(i.quantity)::bigint AS qty, sum(i.quantity::bigint * i."unitPriceCents")::bigint AS cents
      FROM order_items i JOIN orders o ON o.id = i."orderId" AND o."companyId" = i."companyId"
      WHERE i."companyId" = ${companyId}::uuid AND o.status <> 'CANCELED'
        AND o."createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND o."createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      GROUP BY i."productId", i.name
      ORDER BY qty DESC, cents DESC, i.name ASC`
    return csv(['Produto', 'Quantidade', 'Valor pedido (R$)'], rows.map((r) => [r.name, Number(r.qty), moneyCell(Number(r.cents))]))
  }

  // dias e horários saem do mesmo resumo da tela: a planilha nunca discorda dela.
  const s = await buildSummary(db, companyId, from, to)
  if (kind === 'dias') {
    return csv(['Data', 'Dia da semana', 'Comandas pagas', 'Faturamento (R$)'], s.byDay.map((d) => [brDate(d.date), weekdayName(d.date), d.tabs, moneyCell(d.totalCents)]))
  }
  return csv(['Hora', 'Pedidos', 'Valor dos pedidos (R$)'], s.byHour.map((h) => [`${String(h.hour).padStart(2, '0')}h`, h.orders, moneyCell(h.cents)]))
}
