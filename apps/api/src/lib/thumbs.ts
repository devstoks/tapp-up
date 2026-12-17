/**
 * Versões menores das fotos, feitas sob demanda (v29).
 *
 * Por quê: a mesma foto de até 1600 px servia tanto o quadradinho de 84 px da lista quanto o Stories em tela cheia. O
 * celular baixava ~200–400 KB por foto só para mostrar uma miniatura.
 *
 * Como funciona:
 *  - /api/tenant/media/<foto>.jpg?w=320 devolve a foto com 320 px de largura, em WebP (bem menor que JPEG).
 *  - Só algumas larguras são aceitas (THUMB_WIDTHS): ninguém consegue pedir mil tamanhos e encher o disco.
 *  - A primeira vez que alguém pede um tamanho, o servidor gera e grava em <pasta da empresa>/.thumbs/. Das próximas
 *    vezes, só lê o arquivo. Como a resposta é "imutável por 1 ano", a Cloudflare guarda e quase nunca chega aqui.
 *  - Pedidos iguais ao mesmo tempo (10 celulares abrindo o cardápio novo) geram uma vez só.
 *  - Foto nova não precisa de nada: o primeiro celular que abrir o cardápio gera as miniaturas. Fotos antigas também.
 *  - Miniatura não conta na cota de espaço da empresa (é derivada da foto, que já conta) e sai junto quando a foto é apagada.
 */
import { mkdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'

// Uma imagem por vez por linha do libvips e sem cache de memória: a VPS atende muitas casas, gerar miniatura não pode roubar
// o processador do resto. Cada miniatura leva poucos milissegundos e só acontece uma vez.
sharp.concurrency(1)
sharp.cache(false)

/** Larguras aceitas: quadradinho da lista (160/320), cartão médio (480), Stories e banner em tela cheia (1080). */
export const THUMB_WIDTHS = [160, 320, 480, 1080] as const
export type ThumbWidth = (typeof THUMB_WIDTHS)[number]

export const parseThumbWidth = (q: unknown): ThumbWidth | null => {
  const n = Number(q)
  return (THUMB_WIDTHS as readonly number[]).includes(n) ? (n as ThumbWidth) : null
}

const thumbDir = (dir: string) => join(dir, '.thumbs')
const thumbName = (file: string, w: number) => `${file.split('.')[0]}.w${w}.webp`

const inFlight = new Map<string, Promise<string>>()

/**
 * Caminho da miniatura pronta (gera se ainda não existe). Lança ENOENT se a foto original não existe.
 * Foto menor que a largura pedida não é aumentada: sai no tamanho dela, só convertida para WebP.
 */
export async function ensureThumb(dir: string, file: string, w: ThumbWidth): Promise<string> {
  const out = join(thumbDir(dir), thumbName(file, w))
  try {
    await stat(out)
    return out
  } catch { /* ainda não existe */ }
  const running = inFlight.get(out)
  if (running) return running
  const job = (async () => {
    const src = join(dir, file)
    await stat(src) // foto apagada → ENOENT → 404
    const data = await sharp(src, { failOn: 'none' })
      .rotate() // respeita a orientação da câmera, se a foto tiver
      .resize({ width: w, withoutEnlargement: true })
      .webp({ quality: w >= 1080 ? 78 : 72, effort: 4 })
      .toBuffer()
    await mkdir(thumbDir(dir), { recursive: true })
    // Grava num arquivo temporário e renomeia: quem chegar no meio nunca lê uma miniatura pela metade.
    const tmp = `${out}.${process.pid}.${Date.now()}.tmp`
    await writeFile(tmp, data, { mode: 0o640 })
    await rename(tmp, out)
    return out
  })().finally(() => inFlight.delete(out))
  inFlight.set(out, job)
  return job
}

/** Apaga as miniaturas de uma foto (chamado junto com a remoção da foto). */
export async function removeThumbs(dir: string, file: string): Promise<void> {
  for (const w of THUMB_WIDTHS) {
    try { await unlink(join(thumbDir(dir), thumbName(file, w))) } catch { /* não existia */ }
  }
}

/** Apaga todas as miniaturas de uma empresa (útil se um dia mudarmos a qualidade ou os tamanhos). */
export async function clearThumbs(dir: string): Promise<void> {
  await rm(thumbDir(dir), { recursive: true, force: true })
}
