/**
 * Marca o aparelho como "simples" (classe `lite` no <html>) quando ele tem pouca memória ou poucos núcleos (v30).
 * O CSS (index.css) usa isso para tirar os efeitos caros, como o desfoque de fundo. Safari não informa a memória: iPhone fica de fora.
 * Para testar no computador: abra a página com ?lite=1.
 */
export function markLiteDevice() {
  try {
    const nav = navigator as Navigator & { deviceMemory?: number }
    const weak = (nav.deviceMemory !== undefined && nav.deviceMemory <= 4) || (nav.hardwareConcurrency !== undefined && nav.hardwareConcurrency <= 4)
    if (weak || new URLSearchParams(location.search).has('lite')) document.documentElement.classList.add('lite')
  } catch { /* sem efeito */ }
}
