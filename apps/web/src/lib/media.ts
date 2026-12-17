/**
 * Pede ao servidor a foto no tamanho certo para onde ela aparece (v29).
 *
 * O quadradinho da lista não precisa da foto de 1600 px: com ?w=320 o servidor manda uma versão de ~15 KB em WebP, feita uma
 * vez e guardada pela Cloudflare. A foto grande (?w=1080) só é baixada quando a pessoa abre o produto (Stories).
 * Só vale para as nossas fotos (/api/tenant/media/...jpg|png|webp). Vídeo, endereço de fora ou vazio passam como estão.
 *
 * Tamanhos aceitos pelo servidor: 160, 320, 480 e 1080 (lib/thumbs.ts na API). Regra prática: largura na tela × 3
 * (telas de celular têm 2 a 3 pixels por ponto), arredondando para cima.
 */
export type MediaWidth = 160 | 320 | 480 | 1080

const OURS = /^\/api\/tenant\/media\/[a-f0-9]{32}\.(jpg|png|webp)$/

export function mediaAt<T extends string | null | undefined>(url: T, w: MediaWidth): T {
  if (!url || !OURS.test(url)) return url
  return `${url}?w=${w}` as T
}
