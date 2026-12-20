/**
 * Indicadores extras dos Relatórios (além do resumo financeiro de lib/reports.ts) e a planilha .xlsx do que o dono marcou.
 *
 * Só existe aqui o que o sistema realmente registra:
 *  - CLIENTES FIDELIZADOS = clientes do cartão que não foram anonimizados (total) e os que entraram no período;
 *  - TOTAL VENDIDO = unidades pedidas no período, sem os pedidos cancelados (mesma regra de "mais pedidos"), e quantos produtos diferentes;
 *  - REPOSIÇÕES = entradas de estoque (compra) no período. Só para quem tem o recurso de estoque;
 *  - AVALIAÇÕES = distribuição das notas e média por dia, no período.
 * Não existem (e por isso NÃO aparecem): entregas/delivery, filiais, créditos de IA, tempo de tela, cliques em banner, devoluções,
 * produtos registrados errado e horas da equipe. Nada é estimado.
 */
import type { Db } from '../db.js'
import { REPORT_TZ, buildSummary, listDays } from './reports.js'
import { METHOD_LABEL, brDate, localDateTime } from './reportsCsv.js'
import { buildXlsx, type XCell, type XSheet } from './xlsx.js'

export const XLSX_ITEMS = [
  'faturamento', 'ticketPessoa', 'cancelados', 'fatDia', 'horarios', 'pagamentos',
  'fidelizados',
  'maisPedidos', 'totalVendido', 'reposicoes',
  'mesasFechadas', 'clientesMesa',
  'mediaAval', 'distribuicao', 'evolucao',
] as const
export type XlsxItem = (typeof XLSX_ITEMS)[number]

export type Extras = {
  loyalty: { total: number; newInPeriod: number }
  products: { totalUnits: number; distinct: number }
  /** `null` = a casa não tem o recurso de estoque. */
  restocks: { count: number } | null
  reviews: { distribution: Record<string, number>; byDay: { date: string; count: number; average: number | null }[] }
}

export async function buildExtras(db: Db, companyId: string, from: string, to: string, hasStock: boolean): Promise<Extras> {
  const tz = REPORT_TZ
  const [loyal, loyalNew, units, rev, byDayRows, restock] = await Promise.all([
    db.loyaltyCustomer.count({ where: { companyId, anonymizedAt: null } }),
    db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM loyalty_customers
      WHERE "companyId" = ${companyId}::uuid AND "anonymizedAt" IS NULL
        AND "createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND "createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'`,
    db.$queryRaw<{ units: bigint; products: number }[]>`
      SELECT COALESCE(sum(i.quantity), 0)::bigint AS units, count(DISTINCT COALESCE(i."productId"::text, i.name))::int AS products
      FROM order_items i JOIN orders o ON o.id = i."orderId" AND o."companyId" = i."companyId"
      WHERE i."companyId" = ${companyId}::uuid AND o.status <> 'CANCELED'
        AND o."createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND o."createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'`,
    db.$queryRaw<{ rating: number; n: number }[]>`
      SELECT rating, count(*)::int AS n FROM reviews
      WHERE "companyId" = ${companyId}::uuid
        AND "createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND "createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      GROUP BY rating`,
    db.$queryRaw<{ day: string; n: number; avg: number }[]>`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}::text, 'YYYY-MM-DD') AS day, count(*)::int AS n, avg(rating)::float8 AS avg
      FROM reviews
      WHERE "companyId" = ${companyId}::uuid
        AND "createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
        AND "createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
      GROUP BY 1`,
    hasStock
      ? db.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM stock_movements
          WHERE "companyId" = ${companyId}::uuid AND kind = 'ENTRY' AND NOT reversal
            AND "createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'
            AND "createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${tz}::text) AT TIME ZONE 'UTC'`
      : Promise.resolve(null),
  ])
  const distribution: Record<string, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  for (const r of rev) distribution[String(r.rating)] = r.n
  const dayMap = new Map(byDayRows.map((r) => [r.day, r]))
  return {
    loyalty: { total: loyal, newInPeriod: loyalNew[0]?.n ?? 0 },
    products: { totalUnits: Number(units[0]?.units ?? 0n), distinct: units[0]?.products ?? 0 },
    restocks: restock ? { count: restock[0]?.n ?? 0 } : null,
    reviews: {
      distribution,
      byDay: listDays(from, to).map((date) => { const r = dayMap.get(date); return { date, count: r?.n ?? 0, average: r ? Math.round(r.avg * 10) / 10 : null } }),
    },
  }
}

/** Monta a planilha só com o que foi marcado. Cada aba responde a uma pergunta; os números são os mesmos da tela. */
export async function buildReportXlsx(db: Db, companyId: string, items: readonly XlsxItem[], from: string, to: string, hasStock: boolean): Promise<Buffer> {
  const want = new Set(items)
  const [sum, ex] = await Promise.all([buildSummary(db, companyId, from, to), buildExtras(db, companyId, from, to, hasStock)])
  const sheets: XSheet[] = []
  const period = from === to ? brDate(from) : `${brDate(from)} a ${brDate(to)}`
  const r = sum.revenue

  // Resumo: tudo que é "número único" vai numa aba só, uma linha por indicador.
  const resumo: XCell[][] = []
  const add = (name: string, value: XCell, note = '') => resumo.push([name, value, note])
  if (want.has('faturamento')) {
    add('Faturamento', { money: r.totalCents }, 'Comandas pagas no período (consumo + taxa de serviço)')
    add('Consumo', { money: r.subtotalCents })
    add('Taxa de serviço', { money: r.serviceFeeCents })
    add('Comandas pagas', r.paidTabs)
    add('Ticket médio por comanda', r.avgPerTabCents == null ? null : { money: r.avgPerTabCents })
  }
  if (want.has('ticketPessoa')) {
    add('Ticket médio por pessoa', r.avgPerPersonCents == null ? null : { money: r.avgPerPersonCents }, r.tabsWithoutPartySize ? `${r.tabsWithoutPartySize} comanda(s) sem nº de pessoas ficaram de fora` : 'Só comandas que informaram o nº de pessoas')
    add('Pessoas atendidas (informadas)', r.people)
  }
  if (want.has('cancelados')) {
    add('Pedidos cancelados', sum.canceled.orders, 'Cancelados no período')
    add('Valor dos pedidos cancelados', { money: sum.canceled.ordersCents })
    add('Comandas canceladas', sum.canceled.tabs)
  }
  if (want.has('fidelizados')) {
    add('Clientes fidelizados (total)', ex.loyalty.total, 'Clientes do cartão fidelidade, sem os apagados')
    add('Novos fidelizados no período', ex.loyalty.newInPeriod)
  }
  if (want.has('totalVendido')) {
    add('Total de itens pedidos', ex.products.totalUnits, 'Unidades pedidas no período, sem cancelados')
    add('Produtos diferentes pedidos', ex.products.distinct)
  }
  if (want.has('reposicoes') && ex.restocks) add('Reposições de estoque (entradas)', ex.restocks.count, 'Entradas registradas no período')
  if (want.has('mesasFechadas')) add('Mesas fechadas (comandas pagas)', r.paidTabs)
  if (want.has('clientesMesa')) add('Média de pessoas por mesa', r.tabsWithPartySize > 0 ? Math.round((r.people / r.tabsWithPartySize) * 10) / 10 : null, 'Só comandas que informaram o nº de pessoas')
  if (want.has('mediaAval')) {
    add('Avaliação média', sum.reviews.average, 'Notas dadas no período')
    add('Avaliações recebidas', sum.reviews.count)
  }
  if (resumo.length) sheets.push({ name: 'Resumo', widths: [38, 18, 60], header: ['Indicador', 'Valor', 'Observação'], rows: [['Período', period, ''], ...resumo] })

  if (want.has('fatDia')) sheets.push({ name: 'Faturamento por dia', widths: [14, 18, 12, 16], header: ['Dia', 'Dia da semana', 'Comandas', 'Faturamento'], rows: sum.byDay.map((d) => [brDate(d.date), WEEKDAY[new Date(`${d.date}T00:00:00Z`).getUTCDay()]!, d.tabs, { money: d.totalCents }]) })
  if (want.has('horarios')) sheets.push({ name: 'Horários de pico', widths: [10, 12, 18], header: ['Hora', 'Pedidos', 'Valor dos pedidos'], rows: sum.byHour.map((h) => [`${String(h.hour).padStart(2, '0')}h`, h.orders, { money: h.cents }]) })
  if (want.has('pagamentos')) {
    sheets.push({
      name: 'Formas de pagamento', widths: [32, 14, 18, 14], header: ['Forma de pagamento', 'Pagamentos', 'Valor recebido', '% do recebido'],
      rows: [...sum.byMethod.map((m) => [METHOD_LABEL[m.method] ?? m.method, m.payments, { money: m.cents }, sum.receivedCents ? { pct: m.cents / sum.receivedCents } : null] as XCell[]),
        ...(sum.rewards.count ? [['Prêmio da fidelidade (desconto, não é dinheiro recebido)', sum.rewards.count, { money: sum.rewards.cents }, null] as XCell[]] : [])],
    })
  }
  if (want.has('maisPedidos')) {
    const rows = await db.$queryRaw<{ name: string; qty: bigint; cents: bigint }[]>`
      SELECT i.name AS name, sum(i.quantity)::bigint AS qty, sum(i.quantity::bigint * i."unitPriceCents")::bigint AS cents
      FROM order_items i JOIN orders o ON o.id = i."orderId" AND o."companyId" = i."companyId"
      WHERE i."companyId" = ${companyId}::uuid AND o.status <> 'CANCELED'
        AND o."createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${REPORT_TZ}::text) AT TIME ZONE 'UTC'
        AND o."createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${REPORT_TZ}::text) AT TIME ZONE 'UTC'
      GROUP BY i."productId", i.name ORDER BY qty DESC, cents DESC, i.name ASC LIMIT 1000`
    sheets.push({ name: 'Mais pedidos', widths: [8, 40, 14, 16], header: ['Posição', 'Produto', 'Quantidade', 'Valor'], rows: rows.map((p, i) => [i + 1, p.name, Number(p.qty), { money: Number(p.cents) }]) })
  }
  if (want.has('reposicoes') && ex.restocks) {
    const rows = await db.$queryRaw<{ at: Date; name: string; unit: string; qty: number; who: string | null; note: string | null }[]>`
      SELECT m."createdAt" AS at, s.name AS name, s.unit::text AS unit, m.qty AS qty, m."createdByName" AS who, m.note AS note
      FROM stock_movements m JOIN stock_items s ON s.id = m."itemId" AND s."companyId" = m."companyId"
      WHERE m."companyId" = ${companyId}::uuid AND m.kind = 'ENTRY' AND NOT m.reversal
        AND m."createdAt" >= ((${from}::date)::timestamp AT TIME ZONE ${REPORT_TZ}::text) AT TIME ZONE 'UTC'
        AND m."createdAt" <  (((${to}::date + 1))::timestamp AT TIME ZONE ${REPORT_TZ}::text) AT TIME ZONE 'UTC'
      ORDER BY m."createdAt" DESC LIMIT 2000`
    sheets.push({ name: 'Reposições de estoque', widths: [18, 32, 14, 14, 24, 40], header: ['Quando', 'Insumo', 'Quantidade', 'Unidade', 'Quem registrou', 'Observação'], rows: rows.map((x) => [localDateTime(x.at), x.name, x.qty, x.unit === 'UN' ? 'un' : x.unit.toLowerCase(), x.who, x.note]) })
  }
  if (want.has('distribuicao')) {
    const total = Object.values(ex.reviews.distribution).reduce((s, n) => s + n, 0)
    sheets.push({ name: 'Notas das avaliações', widths: [12, 14, 12], header: ['Nota', 'Avaliações', '% do total'], rows: [5, 4, 3, 2, 1].map((n) => [`${n} estrela${n > 1 ? 's' : ''}`, ex.reviews.distribution[String(n)] ?? 0, total ? { pct: (ex.reviews.distribution[String(n)] ?? 0) / total } : null]) })
  }
  if (want.has('evolucao')) sheets.push({ name: 'Satisfação por dia', widths: [14, 14, 16], header: ['Dia', 'Avaliações', 'Nota média'], rows: ex.reviews.byDay.map((d) => [brDate(d.date), d.count, d.average]) })

  if (sheets.length === 0) sheets.push({ name: 'Resumo', widths: [38, 40], header: ['Indicador', 'Observação'], rows: [['Período', period], ['Nada para mostrar', 'Os indicadores marcados não se aplicam a esta casa.']] })
  return buildXlsx(sheets)
}

const WEEKDAY = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado']
export const xlsxFileName = (from: string, to: string) => `relatorio_${from === to ? from : `${from}_a_${to}`}.xlsx`
