/** Contraste (WCAG) de um hex "#rrggbb" contra preto/branco: devolve a cor de texto que mais contrasta sobre ele. */
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return '#1A120C'
  const n = parseInt(m[1]!, 16)
  const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
  // contraste com branco = 1.05 / (L + 0.05); com o marrom-escuro dos botões (#1A120C, L ≈ 0.007) = (L + 0.05) / 0.057
  return 1.05 / (L + 0.05) > (L + 0.05) / 0.057 ? '#FFFFFF' : '#1A120C'
}
