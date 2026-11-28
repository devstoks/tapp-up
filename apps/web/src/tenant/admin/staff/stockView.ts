import { fmtQty } from './stockFormat'
import type { StockItem } from './types'

/**
 * Como a tela do estoque agrupa os insumos, do mais urgente ao mais tranquilo:
 *  - out:  acabou (ou saldo negativo antigo);
 *  - now:  abaixo do mínimo que o dono definiu, ou acaba em até 2 dias no ritmo das vendas;
 *  - soon: em ordem hoje, mas acaba em até 7 dias no ritmo das vendas;
 *  - ok:   estoque para mais de uma semana, ou sem venda recente para estimar.
 */
export type StockGroup = 'out' | 'now' | 'soon' | 'ok'
export const GROUPS: StockGroup[] = ['out', 'now', 'soon', 'ok']

export function groupOf(i: StockItem): StockGroup {
  if (i.status === 'OUT' || i.status === 'NEGATIVE') return 'out'
  if (i.status === 'LOW' || i.forecast.level === 'NOW') return 'now'
  if (i.forecast.level === 'SOON') return 'soon'
  return 'ok'
}

/** Mais urgente primeiro: menos dias de estoque vem antes; sem previsão vai para o fim; empate por nome. */
export const byUrgency = (a: StockItem, b: StockItem) =>
  (a.forecast.daysLeft ?? Infinity) - (b.forecast.daysLeft ?? Infinity) || a.name.localeCompare(b.name, 'pt-BR')

/**
 * A barra de cada insumo: quanto há frente ao que seria "cheio" = o maior entre o saldo, 2× o mínimo e 14 dias de vendas.
 * `minAt` é onde fica o risquinho do mínimo (fração da barra). Sem mínimo e sem vendas, a barra só diz "tem" ou "não tem".
 */
export function coverage(i: StockItem): { fill: number; minAt: number | null } {
  const bal = Math.max(0, i.balance)
  const scale = Math.max(bal, i.minQty * 2, i.forecast.avgDailyUse * 14)
  if (scale <= 0) return { fill: 0, minAt: null }
  return { fill: bal / scale, minAt: i.minQty > 0 ? i.minQty / scale : null }
}

const WEEKDAY = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
const pad = (n: number) => String(n).padStart(2, '0')
const ymdParts = (ymd: string) => ymd.split('-').map(Number) as [number, number, number]

/** Hoje em Brasília, "AAAA-MM-DD" — o mesmo calendário que o servidor usou para as datas da previsão. */
export const todayYmd = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

/** "2026-12-03" → "qua, 03/12" (sem passar por fuso, para o dia nunca "andar"). */
export function ymdLabel(ymd: string): string {
  const [y, m, d] = ymdParts(ymd)
  return `${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${pad(d)}/${pad(m)}`
}

/** Dias de calendário de `from` até `to` (negativo se `to` já passou). */
export const daysBetween = (from: string, to: string) => {
  const t = (s: string) => { const [y, m, d] = ymdParts(s); return Date.UTC(y, m - 1, d) }
  return Math.round((t(to) - t(from)) / 86_400_000)
}

/** 0 → "hoje", 1 → "amanhã", 5 → "em 5 dias". */
export const whenText = (days: number) => days <= 0 ? 'hoje' : days === 1 ? 'amanhã' : `em ${days} dias`

/** "~6 dias" (arredonda para baixo: melhor repor um dia antes do que um depois). */
export const lastsText = (daysLeft: number) => {
  const d = Math.floor(daysLeft)
  return d < 1 ? 'menos de 1 dia' : d === 1 ? '~1 dia' : `~${d} dias`
}

/** Consumo diário "redondo" para ler: 1521 → 1500, 355 → 360, 18,2 → 18 (é uma média, o "~" avisa). */
export const roundUse = (v: number) => {
  if (v < 100) return Math.max(1, Math.round(v))
  const mag = 10 ** (Math.floor(Math.log10(v)) - 1)
  return Math.round(v / mag) * mag
}

/** O que o cartão diz sobre a reposição. `null` quando não dá para prever (sem venda recente). */
export function reorderLine(i: StockItem, today: string): { text: string; sub: string; urgent: boolean } | null {
  const f = i.forecast
  if (f.level === 'UNKNOWN' || f.reorderOn === null || f.daysLeft === null) return null
  const toReorder = daysBetween(today, f.reorderOn)
  const sub = `Gasta ~${fmtQty(roundUse(f.avgDailyUse), i.unit)} por dia`
  if (i.balance <= 0) return { text: 'Acabou: repor hoje', sub, urgent: true }
  const below = i.minQty > 0 && i.balance <= i.minQty ? (i.balance < i.minQty ? ' (já abaixo do mínimo)' : ' (já no mínimo)') : ''
  const text = toReorder <= 0 ? `Repor hoje${below}` : `Repor até ${ymdLabel(f.reorderOn)} (${whenText(toReorder)})`
  return { text, sub: `${sub} · dura ${lastsText(f.daysLeft)}`, urgent: f.level === 'NOW' }
}
