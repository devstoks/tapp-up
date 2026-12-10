/** Sorteio com semente: a mesma semente sempre gera os mesmos dados (útil para repetir uma demonstração). */
export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Rng = ReturnType<typeof makeRng>
export function makeRng(seed: number) {
  const next = mulberry32(seed)
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]!
  /** Escolhe pelo peso: `weights[i]` é a chance relativa de `items[i]`. */
  const weighted = <T,>(items: readonly T[], weights: readonly number[]): T => {
    const total = weights.reduce((s, w) => s + w, 0)
    let r = next() * total
    for (let i = 0; i < items.length; i++) { r -= weights[i]!; if (r <= 0) return items[i]! }
    return items[items.length - 1]!
  }
  const chance = (p: number) => next() < p
  const shuffle = <T,>(arr: readonly T[]): T[] => {
    const a = [...arr]
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!] }
    return a
  }
  return { next, int, pick, weighted, chance, shuffle }
}
