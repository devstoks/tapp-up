import type { StockUnit } from './types'

/**
 * Quantidades de estoque são sempre INTEIROS na unidade-base (g, ml ou unidade): 1,5 kg é 1500 g.
 * Para a pessoa, mostramos no tamanho que cabe melhor (1,5 kg, 250 g) e aceitamos digitar em kg/L com vírgula.
 */
export const UNIT_SHORT: Record<StockUnit, string> = { G: 'g', ML: 'ml', UN: 'un' }
export const UNIT_LONG: Record<StockUnit, string> = { G: 'Gramas (g)', ML: 'Mililitros (ml)', UN: 'Unidades' }

const dec = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })

/** 1500 + G → "1,5 kg"; 250 + G → "250 g"; −30 → "−30 g". */
export function fmtQty(n: number, unit: StockUnit): string {
  const sign = n < 0 ? '−' : ''
  const a = Math.abs(n)
  if (unit === 'G') return `${sign}${a >= 1000 ? `${dec(a / 1000)} kg` : `${dec(a)} g`}`
  if (unit === 'ML') return `${sign}${a >= 1000 ? `${dec(a / 1000)} L` : `${dec(a)} ml`}`
  return `${sign}${dec(a)} un`
}

/** Variação com sinal explícito: "+500 g", "−1,2 kg". Zero vira "sem diferença". */
export function fmtDelta(n: number, unit: StockUnit): string {
  if (n === 0) return 'sem diferença'
  return `${n > 0 ? '+' : '−'}${fmtQty(Math.abs(n), unit).replace('−', '')}`
}

export const MAX_QTY = 1_000_000_000

/**
 * "1,5" com multiplicador 1000 → 1500. Aceita vírgula ou ponto decimal e "1.500" como mil e quinhentos.
 * Devolve null se não for número, se sobrar fração na unidade-base (1,5 g não existe) ou se passar do limite.
 */
export function parseQty(text: string, mult: number): number | null {
  const t = text.trim().replace(/\s/g, '')
  if (!t) return null
  let normalized: string
  if (t.includes(',')) normalized = t.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) normalized = t.replace(/\./g, '')
  else normalized = t
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null
  const v = Number(normalized) * mult
  const r = Math.round(v)
  if (!Number.isFinite(v) || Math.abs(v - r) > 1e-6 || r > MAX_QTY) return null
  return r
}
