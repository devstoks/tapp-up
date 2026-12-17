/**
 * Vídeo do prato: conferir o arquivo e guardar.
 *
 * O servidor NÃO converte vídeo (converter gasta muito processador e a VPS atende muitas casas). Por isso ele só aceita o
 * que todo celular consegue tocar e confere isso lendo o próprio arquivo, sem programa externo:
 *  - formato MP4/MOV (a "caixa" ftyp no começo do arquivo — o tipo vem dos bytes, nunca do nome nem do navegador);
 *  - vídeo em H.264 (avc1). HEVC/H.265 (o padrão "Alta eficiência" do iPhone) não toca em boa parte dos Android: é recusado
 *    com a explicação de como gravar no formato certo;
 *  - até 15 s (a duração vem da caixa mvhd) e até 40 MB.
 *
 * Onde fica: no Cloudflare R2 quando configurado (R2_* no .env), em <id da empresa>/<arquivo> do bucket, entregue pelo
 * endereço público do bucket (R2_PUBLIC_URL). Sem R2, no disco do servidor, como as fotos (só para desenvolvimento: o plano
 * gratuito do Cloudflare não permite entregar vídeo que mora fora dele).
 */
import { randomBytes } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { Config } from '../env.js'
import { companyDir } from './files.js'

export const MAX_VIDEO_BYTES = 40 * 1024 * 1024
export const MAX_VIDEO_MS = 15_500 // 15 s + meio segundo de folga (o celular corta em 15,0x)
export const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'application/octet-stream']

export type VideoInfo = { durationMs: number; codec: string | null; width: number | null; height: number | null }

type Box = { type: string; start: number; size: number; body: number }

/** Percorre as caixas (boxes) de um trecho do arquivo MP4. */
function* boxes(buf: Buffer, from: number, to: number): Generator<Box> {
  let at = from
  while (at + 8 <= to) {
    let size = buf.readUInt32BE(at)
    const type = buf.toString('latin1', at + 4, at + 8)
    let header = 8
    if (size === 1) {
      if (at + 16 > to) return
      const big = buf.readBigUInt64BE(at + 8)
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return
      size = Number(big)
      header = 16
    } else if (size === 0) size = to - at
    if (size < header || at + size > to) return
    yield { type, start: at, size, body: at + header }
    at += size
  }
}
const child = (buf: Buffer, b: Box, type: string) => { for (const c of boxes(buf, b.body, b.start + b.size)) if (c.type === type) return c; return null }

/** Lê duração, codec e tamanho do primeiro trilho de vídeo. Devolve null se não for MP4/MOV. */
export function readMp4(buf: Buffer): VideoInfo | null {
  if (buf.length < 16 || buf.toString('latin1', 4, 8) !== 'ftyp') return null
  let moov: Box | null = null
  for (const b of boxes(buf, 0, buf.length)) if (b.type === 'moov') { moov = b; break }
  if (!moov) return null
  const mvhd = child(buf, moov, 'mvhd')
  if (!mvhd) return null
  const v = buf.readUInt8(mvhd.body)
  const timescale = v === 1 ? buf.readUInt32BE(mvhd.body + 20) : buf.readUInt32BE(mvhd.body + 12)
  const duration = v === 1 ? Number(buf.readBigUInt64BE(mvhd.body + 24)) : buf.readUInt32BE(mvhd.body + 16)
  if (!timescale) return null
  const info: VideoInfo = { durationMs: Math.round((duration / timescale) * 1000), codec: null, width: null, height: null }
  // O primeiro trilho de VÍDEO (hdlr = vide): o codec está na 1ª entrada do stsd.
  for (const trak of boxes(buf, moov.body, moov.start + moov.size)) {
    if (trak.type !== 'trak') continue
    const mdia = child(buf, trak, 'mdia')
    const hdlr = mdia && child(buf, mdia, 'hdlr')
    if (!mdia || !hdlr || buf.toString('latin1', hdlr.body + 8, hdlr.body + 12) !== 'vide') continue
    const stsd = (() => { const minf = child(buf, mdia, 'minf'); const stbl = minf && child(buf, minf, 'stbl'); return stbl && child(buf, stbl, 'stsd') })()
    if (stsd && stsd.body + 16 + 28 <= stsd.start + stsd.size) {
      const entry = stsd.body + 8 // versão/flags (4) + quantidade (4)
      info.codec = buf.toString('latin1', entry + 4, entry + 8)
      info.width = buf.readUInt16BE(entry + 32)
      info.height = buf.readUInt16BE(entry + 34)
    }
    break
  }
  return info
}

/** O que há de errado com o vídeo (frase para o dono), ou null se está bom. */
export function videoProblem(buf: Buffer): { problem: string } | { info: VideoInfo } {
  if (buf.length > MAX_VIDEO_BYTES) return { problem: 'O vídeo passa de 40 MB. Grave em 1080p (não em 4K) e com no máximo 15 segundos.' }
  const info = readMp4(buf)
  if (!info) return { problem: 'Esse arquivo não parece ser um vídeo MP4 ou MOV. Envie o vídeo como ele sai da câmera do celular.' }
  if (info.codec === 'hvc1' || info.codec === 'hev1') {
    return { problem: 'Este vídeo está em HEVC (H.265), que muitos celulares Android não tocam. No iPhone: Ajustes › Câmera › Formatos › "Mais compatível", grave de novo e envie.' }
  }
  if (info.codec !== 'avc1' && info.codec !== 'avc3') return { problem: 'O vídeo precisa estar em H.264 (o formato padrão da câmera na maioria dos celulares). Grave de novo pela câmera do celular e envie.' }
  if (info.durationMs > MAX_VIDEO_MS) return { problem: `O vídeo tem ${Math.round(info.durationMs / 1000)} segundos. O limite é 15 segundos: corte no próprio celular e envie de novo.` }
  if (info.durationMs < 500) return { problem: 'O vídeo é curto demais.' }
  return { info }
}

// ───────────── Onde o vídeo mora ─────────────
const clients = new Map<string, S3Client>()
const client = (r2: NonNullable<Config['r2']>) => {
  const key = `${r2.endpoint}|${r2.accessKeyId}`
  let c = clients.get(key)
  if (!c) clients.set(key, (c = new S3Client({ region: 'auto', endpoint: r2.endpoint, credentials: { accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey }, forcePathStyle: true,
    // O R2 não precisa das somas de verificação novas que o SDK manda por padrão; assim o envio é um PUT simples.
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' })))
  return c
}

export const newVideoName = () => `${randomBytes(16).toString('hex')}.mp4`

/** Guarda o vídeo. Devolve onde ficou ("r2" ou "local"). */
export async function storeVideo(cfg: Config, companyId: string, fileName: string, data: Buffer): Promise<'r2' | 'local'> {
  if (cfg.r2) {
    await client(cfg.r2).send(new PutObjectCommand({
      Bucket: cfg.r2.bucket, Key: `${companyId}/${fileName}`, Body: data, ContentType: 'video/mp4',
      // O nome é sorteado e o arquivo nunca muda: o Cloudflare e o celular podem guardar por 1 ano.
      CacheControl: 'public, max-age=31536000, immutable',
    }))
    return 'r2'
  }
  const dir = companyDir(cfg, companyId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, fileName), data, { flag: 'wx', mode: 0o640 })
  return 'local'
}

/** Apaga vídeos (falha só vai para o log: o registro no banco já foi resolvido). */
export async function removeVideos(cfg: Config, companyId: string, files: { fileName: string; location: string }[]) {
  for (const f of files) {
    try {
      if (f.location === 'r2') { if (cfg.r2) await client(cfg.r2).send(new DeleteObjectCommand({ Bucket: cfg.r2.bucket, Key: `${companyId}/${f.fileName}` })) }
      else await unlink(join(companyDir(cfg, companyId), f.fileName))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[vídeo] não consegui apagar', f.fileName, err)
    }
  }
}

/** Endereço público do vídeo. */
export function videoUrl(cfg: Config, companyId: string, f: { fileName: string; location: string }) {
  if (f.location === 'r2' && cfg.r2) return `${cfg.r2.publicUrl}/${companyId}/${f.fileName}`
  return `/api/tenant/media/${f.fileName}`
}
