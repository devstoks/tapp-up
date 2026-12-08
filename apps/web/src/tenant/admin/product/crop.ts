/**
 * Recorte da foto do produto. O palco tem a proporção da tela do Feed no celular (9:16): o que o dono enquadra aqui é o que o cliente vê.
 * A foto vira um JPEG já recortado, 720 × 1280, antes de subir (isso também tira o GPS que o celular grava na foto).
 */
import type { Crop } from './draft'

export const STAGE_ASPECT = 9 / 16
export const OUT_W = 720
export const OUT_H = 1280
export const MIN_ZOOM = 1
export const MAX_ZOOM = 4

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/** Tamanho (px) em que a imagem aparece no palco: cobre o palco inteiro no zoom 1 e cresce com o zoom. */
export function shownSize(img: { w: number; h: number }, stage: { w: number; h: number }, zoom: number) {
  const base = Math.max(stage.w / img.w, stage.h / img.h)
  return { w: img.w * base * zoom, h: img.h * base * zoom }
}

/** Mantém o enquadramento dentro dos limites: nunca aparece borda vazia do palco. */
export function clampCrop(c: Crop, img: { w: number; h: number }, stage: { w: number; h: number }): Crop {
  const zoom = clamp(c.zoom, MIN_ZOOM, MAX_ZOOM)
  const s = shownSize(img, stage, zoom)
  const maxX = Math.max(0, (s.w - stage.w) / 2 / stage.w)
  const maxY = Math.max(0, (s.h - stage.h) / 2 / stage.h)
  return { zoom, x: clamp(c.x, -maxX, maxX), y: clamp(c.y, -maxY, maxY) }
}

/** A foto está longe da vertical 9:16 (mais de ~25% de diferença na proporção)? Então o enquadramento padrão corta bastante e vale a pessoa escolher o que fica. */
export const isOffVertical = (w: number, h: number) => w > 0 && h > 0 && Math.abs(Math.log(w / h / STAGE_ASPECT)) > 0.22

export const isDefaultCrop = (c: Crop) => c.zoom === 1 && c.x === 0 && c.y === 0

/** Abre a imagem (arquivo novo ou endereço do servidor) já com a orientação do celular aplicada. */
export async function loadBitmap(src: File | string): Promise<ImageBitmap> {
  try {
    const blob = typeof src === 'string' ? await (await fetch(src, { credentials: 'same-origin' })).blob() : src
    return await createImageBitmap(blob, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('Não consegui abrir essa foto. Tente uma em JPEG, PNG ou WebP.')
  }
}

/** Desenha só a parte enquadrada, no tamanho final. */
export async function renderCrop(src: File | string, crop: Crop): Promise<Blob> {
  const bmp = await loadBitmap(src)
  try {
    const stage = { w: OUT_W, h: OUT_H }
    const img = { w: bmp.width, h: bmp.height }
    const c = clampCrop(crop, img, stage)
    const s = shownSize(img, stage, c.zoom) // px de saída que a imagem ocupa
    const scale = s.w / img.w
    // o centro do palco corresponde a este ponto da imagem
    const cx = img.w / 2 - (c.x * stage.w) / scale
    const cy = img.h / 2 - (c.y * stage.h) / scale
    const sw = stage.w / scale
    const sh = stage.h / scale
    const canvas = document.createElement('canvas')
    canvas.width = OUT_W
    canvas.height = OUT_H
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Seu navegador não conseguiu preparar a foto.')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, OUT_W, OUT_H)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, cx - sw / 2, cy - sh / 2, sw, sh, 0, 0, OUT_W, OUT_H)
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.86))
    if (!blob) throw new Error('Não consegui preparar a foto. Tente outra.')
    return blob
  } finally {
    bmp.close()
  }
}
