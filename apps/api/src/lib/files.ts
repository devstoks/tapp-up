/**
 * Fotos no disco do servidor da empresa.
 *
 * Quatro regras de segurança, todas aplicadas aqui (e só aqui):
 *  1. O TIPO do arquivo vem dos primeiros bytes (a "assinatura"), nunca do nome nem do Content-Type que o navegador informa.
 *     Só JPEG, PNG e WebP. SVG e GIF ficam de fora de propósito (SVG pode carregar script).
 *  2. O NOME no disco é sorteado pelo servidor. O nome que veio do cliente nunca toca o sistema de arquivos
 *     (assim não existe "../../etc/passwd").
 *  3. Cada empresa tem a própria pasta: <uploadDir>/<id da empresa>/<arquivo>. O id vem do cadastro, não do cliente.
 *  4. Limite de tamanho por foto (5 MB). A cota total da empresa é conferida em outro lugar (storageUsage.ts).
 */
import { removeThumbs } from './thumbs.js'
import { randomBytes } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Config } from '../env.js'

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const MAX_PHOTOS_PER_PRODUCT = 3
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export type ImageKind = { ext: 'jpg' | 'png' | 'webp'; mime: string }

/** Descobre o tipo real da imagem pelos primeiros bytes. Devolve null se não for JPEG, PNG ou WebP. */
export function sniffImage(buf: Buffer): ImageKind | null {
  if (buf.length < 12) return null
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' }
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', mime: 'image/png' }
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', mime: 'image/webp' }
  return null
}

/** O único formato de nome que o servidor aceita ler de volta: 32 letras/números sorteados + extensão. */
export const FILE_NAME_RE = /^[a-f0-9]{32}\.(jpg|png|webp|mp4)$/
export const MIME_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4' }

export const companyDir = (cfg: Config, companyId: string) => join(cfg.uploadDir, companyId)

/** Grava a foto e devolve o nome sorteado. `wx` = nunca sobrescreve um arquivo que já exista. */
export async function writeImage(cfg: Config, companyId: string, data: Buffer, ext: ImageKind['ext']): Promise<string> {
  const fileName = `${randomBytes(16).toString('hex')}.${ext}`
  const dir = companyDir(cfg, companyId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, fileName), data, { flag: 'wx', mode: 0o640 })
  return fileName
}

/** Apaga arquivos do disco. Não derruba a requisição se falhar (o registro no banco já foi resolvido): só avisa no log. */
export async function removeFiles(cfg: Config, companyId: string, names: string[]): Promise<void> {
  for (const name of names) {
    if (!FILE_NAME_RE.test(name)) continue
    try {
      await unlink(join(companyDir(cfg, companyId), name))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[arquivos] não consegui apagar', name, err)
    }
    await removeThumbs(companyDir(cfg, companyId), name) // as versões menores saem junto
  }
}
