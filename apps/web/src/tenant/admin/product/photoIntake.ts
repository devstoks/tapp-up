import { loadBitmap } from './crop'
import { NO_CROP, type DPhoto } from './draft'

const uid = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random()).slice(2))

/**
 * Confere cada arquivo (é imagem? o navegador consegue abrir?) e devolve as fotos novas do rascunho. O que não serve é
 * pulado e explicado em `onError`. Usado pelo celular da prévia e pela área "Imagem do produto" do formulário.
 */
export async function readPhotoFiles(files: File[], onError: (msg: string | null) => void): Promise<DPhoto[]> {
  const made: DPhoto[] = []
  for (const f of files) {
    if (!/^image\//.test(f.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)) { onError(`"${f.name}" não é uma imagem. Use JPEG, PNG ou WebP.`); continue }
    try { (await loadBitmap(f)).close() } catch (e) { onError(e instanceof Error ? e.message : 'Não consegui abrir essa foto.'); continue }
    made.push({ key: uid(), url: URL.createObjectURL(f), file: f, crop: NO_CROP })
  }
  return made
}
