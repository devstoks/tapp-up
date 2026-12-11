/**
 * Ícone da aba do navegador (favicon). Ordem: o ícone escolhido pela loja → o logo da loja → o quadradinho padrão do site.
 * Também vale para "Adicionar à tela inicial" do celular (apple-touch-icon).
 */
const DEFAULT_ICON = document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href ?? ''

function linkFor(rel: string): HTMLLinkElement {
  let el = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)
  if (!el) {
    el = document.createElement('link')
    el.rel = rel
    document.head.appendChild(el)
  }
  return el
}

export function setFavicon(...candidates: (string | null | undefined)[]) {
  const url = candidates.find((c): c is string => !!c) ?? DEFAULT_ICON
  if (!url) return
  const icon = linkFor('icon')
  if (icon.href !== new URL(url, location.href).href) {
    icon.removeAttribute('type') // o padrão é SVG; o da loja é PNG/JPEG/WebP: o navegador descobre sozinho
    icon.href = url
  }
  linkFor('apple-touch-icon').href = url
}
