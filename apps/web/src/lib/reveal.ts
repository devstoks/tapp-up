/**
 * Rola SÓ a área certa até um elemento (e não a página inteira, como o scrollIntoView faz).
 * Usado quando algo novo aparece (opção ou grupo criado): a lista e o celular de prévia acompanham.
 * Marque a área de rolagem do celular com `data-reveal-scroll`: ela é sempre a escolhida, mesmo sem ter o que rolar,
 * para a página de trás nunca se mexer por causa da prévia. Sem a marca, vale a primeira área com rolagem de verdade.
 */
export function revealInScroll(el: HTMLElement): void {
  let box: HTMLElement | null = el.parentElement
  while (box && box !== document.body) {
    if (box.hasAttribute('data-reveal-scroll')) break
    const oy = getComputedStyle(box).overflowY
    if ((oy === 'auto' || oy === 'scroll') && box.scrollHeight > box.clientHeight + 1) break
    box = box.parentElement
  }
  if (!box || box === document.body || box.scrollHeight <= box.clientHeight + 1) return
  const b = box.getBoundingClientRect()
  const e = el.getBoundingClientRect()
  const inside = e.top - b.top + box.scrollTop // posição do elemento dentro da área rolável
  // Cabe na tela: fica no meio. Maior que a tela: o topo dele fica um pouco abaixo da borda de cima.
  const top = e.height < box.clientHeight - 24 ? inside - (box.clientHeight - e.height) / 2 : inside - 12
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  box.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' })
}
