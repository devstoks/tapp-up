import { parseBrl } from '../../../lib/format'
import type { DComp, DGroup, DOptStock, DRecipeRow, ProductFields } from './draft'
import { MAX_CHOICES, MAX_GROUPS } from './draft'

export const toNum = (s: string) => (s.trim() === '' ? null : Number(s))

/** Passo 1. Devolve a mensagem do primeiro problema (null = tudo certo). */
export function fieldsProblem(f: ProductFields): string | null {
  if (!f.name.trim()) return 'Informe o nome do produto.'
  if (!f.categoryId) return 'Escolha a categoria. Se ainda não existe nenhuma, crie uma antes de cadastrar o produto.'
  const cents = parseBrl(f.price)
  if (cents == null || cents < 1) return 'Informe o preço (ex.: 12,50).'
  const pMin = toNum(f.prepMin), pMax = toNum(f.prepMax), sMin = toNum(f.servesMin), sMax = toNum(f.servesMax)
  if (pMin == null || pMax == null || !Number.isInteger(pMin) || !Number.isInteger(pMax) || pMin < 1 || pMax < 1) return 'Informe o tempo de preparo, mínimo e máximo, em minutos inteiros (ex.: 5 a 10).'
  if (pMax < pMin) return 'Tempo de preparo: o máximo não pode ser menor que o mínimo.'
  if (sMin == null || sMax == null || !Number.isInteger(sMin) || !Number.isInteger(sMax) || sMin < 1 || sMax < 1) return 'Informe para quantas pessoas serve, mínimo e máximo (ex.: 1 a 2).'
  if (sMax < sMin) return 'Pessoas: o máximo não pode ser menor que o mínimo.'
  return null
}

/** Passo 2. O servidor confere de novo; aqui é só para avisar antes. */
export function optionsProblem(groups: DGroup[]): string | null {
  if (groups.length > MAX_GROUPS) return `Cada produto aceita até ${MAX_GROUPS} grupos de opções.`
  const names = new Set<string>()
  for (const g of groups) {
    const label = g.name.trim() || 'Grupo sem nome'
    if (!g.name.trim()) return 'Dê um nome para cada grupo (ex.: Tamanho, Adicionais).'
    if (names.has(g.name.trim().toLowerCase())) return `Já existe um grupo chamado "${g.name.trim()}".`
    names.add(g.name.trim().toLowerCase())
    const min = Number(g.min), max = Number(g.max)
    if (!Number.isInteger(min) || min < 0 || !Number.isInteger(max) || max < 1) return `${label}: informe o mínimo (0 ou mais) e o máximo (1 ou mais).`
    if (max < min) return `${label}: o máximo não pode ser menor que o mínimo.`
    if (g.choices.length === 0) return `${label}: cada grupo precisa de pelo menos uma opção.`
    if (g.choices.length > MAX_CHOICES) return `${label}: cada grupo aceita até ${MAX_CHOICES} opções.`
    if (g.choices.some((c) => !c.name.trim())) return `${label}: dê um nome para cada opção ou apague a linha vazia.`
    const seen = new Set<string>()
    for (const c of g.choices) {
      const key = c.name.trim().toLowerCase()
      if (seen.has(key)) return `${label}: a opção "${c.name.trim()}" aparece duas vezes.`
      seen.add(key)
      if (c.price.trim() && parseBrl(c.price) == null) return `${label} · ${c.name.trim()}: acréscimo inválido (ex.: 3,00).`
    }
    const on = g.choices.filter((c) => c.active).length
    if (min > on) return `${label}: exige ${min} escolha(s), mas só ${on} opção(ões) está(ão) ligada(s).`
  }
  return null
}

/** Passo 3. */
export function recipeProblem(rows: DRecipeRow[]): string | null {
  if (rows.some((r) => !r.itemId)) return 'Escolha o insumo de cada linha (ou remova a linha).'
  if (rows.some((r) => r.qty === null)) return 'Há quantidade inválida. Use números inteiros (ex.: 18 g, 180 ml).'
  if (rows.some((r) => r.qty == null || r.qty <= 0)) return 'Informe quanto cada insumo gasta (maior que zero).'
  return null
}

/** Passo 3, parte do combo. */
export function compsProblem(comps: DComp[]): string | null {
  if (comps.some((c) => !c.productId)) return 'Combo: escolha o produto de cada linha (ou remova a linha).'
  if (new Set(comps.map((c) => c.productId)).size !== comps.length) return 'Combo: há produto repetido. Some as quantidades numa linha só.'
  if (comps.some((c) => !/^\d+$/.test(c.qty.trim()) || Number(c.qty) < 1 || Number(c.qty) > 99)) return 'Combo: a quantidade de cada produto é um número inteiro de 1 a 99.'
  return null
}

/** Passo 3, parte das opções: o que cada uma gasta. */
export function optStockProblem(groups: DGroup[], stock: Record<number, DOptStock>): string | null {
  for (const g of groups) {
    for (const c of g.choices) {
      const o = stock[c.k]
      if (!o) continue
      const label = `${g.name.trim() || 'Grupo'} · ${c.name.trim() || 'opção'}`
      if (o.scalePct.trim() !== '') {
        const n = Number(o.scalePct.replace(',', '.'))
        if (!Number.isInteger(n) || n < 10 || n > 1000) return `${label}: o tamanho é um número inteiro de 10 a 1000 (% da ficha do produto).`
      }
      const r = recipeProblem(o.rows)
      if (r) return `${label}: ${r[0]!.toLowerCase()}${r.slice(1)}`
      if (new Set(o.rows.map((x) => x.itemId)).size !== o.rows.length) return `${label}: há insumo repetido.`
    }
  }
  return null
}
