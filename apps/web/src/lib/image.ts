/**
 * Prepara a foto ANTES de enviar: reduz para no máximo 1600 px no lado maior e recomprime como JPEG.
 *  - foto de celular (4 a 12 MB) vira ~200–500 KB: sobra espaço na cota e o cardápio abre rápido;
 *  - ao redesenhar no canvas, os metadados (EXIF) somem, inclusive a LOCALIZAÇÃO GPS da foto;
 *  - a orientação do celular já vem aplicada (imageOrientation: 'from-image').
 * Se o navegador não conseguir abrir o arquivo (ex.: formato exótico), devolve um erro que a tela mostra.
 */
const MAX_SIDE = 1600

export async function prepareImage(file: File): Promise<Blob> {
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) throw new Error('Escolha um arquivo de imagem (JPEG, PNG ou WebP).')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('Não consegui abrir essa foto. Tente uma em JPEG, PNG ou WebP.')
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * scale))
  const h = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Seu navegador não conseguiu preparar a foto.')
  ctx.fillStyle = '#fff' // PNG com fundo transparente vira fundo branco (JPEG não tem transparência)
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.85))
  if (!blob) throw new Error('Não consegui preparar a foto. Tente outra.')
  return blob
}
