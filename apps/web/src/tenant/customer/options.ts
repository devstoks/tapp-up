import type { MenuProduct, OptionGroup } from '../types'

/** "Escolha 1" · "Escolha até 3" · "Escolha de 2 a 3": a regra do grupo em palavras. */
export function ruleText(g: OptionGroup): string {
  if (g.maxSelect === 1) return g.minSelect === 0 ? 'Escolha até 1' : 'Escolha 1'
  if (g.minSelect === g.maxSelect) return `Escolha ${g.maxSelect}`
  return g.minSelect === 0 ? `Escolha até ${g.maxSelect}` : `Escolha de ${g.minSelect} a ${g.maxSelect}`
}

/** Marca/desmarca uma escolha respeitando o máximo do grupo (em grupo de escolha única, trocar substitui). */
export function toggleChoice(g: OptionGroup, value: string[], id: string): string[] {
  const inGroup = value.filter((v) => g.choices.some((c) => c.id === v))
  const others = value.filter((v) => !g.choices.some((c) => c.id === v))
  if (inGroup.includes(id)) return value.filter((v) => v !== id)
  if (g.choices.find((c) => c.id === id)?.soldOut) return value // opção esgotada não se escolhe
  if (g.maxSelect === 1) return [...others, id]
  if (inGroup.length >= g.maxSelect) return value
  return [...value, id]
}

/** Grupo obrigatório com uma única escolha já vem marcado (não há o que decidir). */
export function defaultChoices(product: MenuProduct | null | undefined): string[] {
  const out: string[] = []
  for (const g of product?.options ?? []) if (g.minSelect >= 1 && g.choices.length === 1 && !g.choices[0]!.soldOut) out.push(g.choices[0]!.id)
  return out
}

/** Valor original, adicionais e valor final de UMA unidade (só para mostrar; quem manda no preço é o servidor). */
export function priceBreakdown(p: MenuProduct, choices: string[]) {
  let extra = 0
  for (const g of p.options) for (const c of g.choices) if (choices.includes(c.id)) extra += c.priceDeltaCents
  return { baseCents: p.priceCents, extraCents: extra, totalCents: p.priceCents + extra }
}

/** As escolhas de um produto em linhas "Grupo: A, B" (para o resumo e para a comanda). */
export function describeChoices(p: MenuProduct | null | undefined, choices: string[]): string[] {
  if (!p) return []
  return p.options
    .map((g) => ({ g, picked: g.choices.filter((c) => choices.includes(c.id)).map((c) => c.name) }))
    .filter((x) => x.picked.length > 0)
    .map((x) => `${x.g.name}: ${x.picked.join(', ')}`)
}

/** O mesmo texto para o que já foi enviado (o servidor guarda "grupo" e "nome" de cada escolha). */
export function describeSaved(choices: { group: string; name: string }[]): string[] {
  const order: string[] = []
  const by = new Map<string, string[]>()
  for (const c of choices) {
    if (!by.has(c.group)) { by.set(c.group, []); order.push(c.group) }
    by.get(c.group)!.push(c.name)
  }
  return order.map((g) => `${g}: ${by.get(g)!.join(', ')}`)
}
