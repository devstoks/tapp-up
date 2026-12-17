/**
 * Vídeo do prato (v28): até 15 s, H.264, 1 por produto, no Cloudflare R2 (aqui um R2 de mentira) ou no disco.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { readMp4, videoProblem } from './lib/video.js'
import { createHarness, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

// ───────── um MP4 mínimo, montado caixa por caixa (o servidor só lê as caixas; não precisa de imagem de verdade) ─────────
const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  const head = Buffer.alloc(8)
  head.writeUInt32BE(8 + body.length)
  head.write(type, 4, 'latin1')
  return Buffer.concat([head, body])
}
const u32 = (...n: number[]) => { const b = Buffer.alloc(4 * n.length); n.forEach((x, i) => b.writeUInt32BE(x, i * 4)); return b }
function mp4(seconds: number, codec = 'avc1', extra = 0) {
  const mvhd = box('mvhd', u32(0, 0, 0, 1000, Math.round(seconds * 1000)), Buffer.alloc(80))
  const hdlr = box('hdlr', u32(0, 0), Buffer.from('vide', 'latin1'), Buffer.alloc(12))
  const entry = box(codec, Buffer.alloc(6), Buffer.from([0, 1]), Buffer.alloc(16), Buffer.from([0x05, 0x00, 0x02, 0xd0]), Buffer.alloc(50))
  const stsd = box('stsd', u32(0, 1), entry)
  const trak = box('trak', box('mdia', hdlr, box('minf', box('stbl', stsd))))
  return Buffer.concat([box('ftyp', Buffer.from('isom', 'latin1'), u32(512)), box('moov', mvhd, trak), box('mdat', Buffer.alloc(extra + 64))])
}

describe('leitura do vídeo (unidade)', () => {
  it('lê duração, codec e tamanho; recusa HEVC, mais de 15 s e o que não é vídeo', () => {
    assert.deepEqual(readMp4(mp4(9.5)), { durationMs: 9500, codec: 'avc1', width: 1280, height: 720 })
    assert.ok('info' in videoProblem(mp4(15.2)), '15,2 s passa (o celular corta em 15,0x)')
    assert.match((videoProblem(mp4(16)) as { problem: string }).problem, /16 segundos/)
    assert.match((videoProblem(mp4(5, 'hvc1')) as { problem: string }).problem, /HEVC/)
    assert.match((videoProblem(Buffer.from('não sou vídeo nenhum, só texto')) as { problem: string }).problem, /MP4/)
    assert.equal(readMp4(Buffer.concat([mp4(3).subarray(0, 40)])), null, 'arquivo cortado não quebra o servidor')
  })
})

describe('vídeo do prato (Postgres real)', { skip }, () => {
  // R2 de mentira: guarda PUT, entrega GET, apaga DELETE (o caminho é /<bucket>/<empresa>/<arquivo>).
  const objetos = new Map<string, { body: Buffer; type: string; cache: string }>()
  let r2: http.Server
  let r2Url = ''
  let h: Awaited<ReturnType<typeof createHarness>>
  let local: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let L: Co
  let catA: string
  let catL: string

  const up = (hh: typeof h, c: Co, p: string, data: Buffer) => hh.adm(c, 'POST', `/products/${p}/video`, { raw: data, contentType: 'video/mp4' })
  const menuProduct = async (hh: typeof h, c: Co, p: string) => (await hh.t(c.slug, 'GET', '/api/tenant/menu')).body.categories.flatMap((x: any) => x.products).find((x: any) => x.id === p)

  before(async () => {
    r2 = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        const key = decodeURIComponent((req.url ?? '').split('?')[0]!)
        if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256')) { res.writeHead(403).end(); return }
        if (req.method === 'PUT') { objetos.set(key, { body: Buffer.concat(chunks), type: String(req.headers['content-type']), cache: String(req.headers['cache-control']) }); res.writeHead(200, { ETag: '"x"' }).end(); return }
        if (req.method === 'DELETE') { objetos.delete(key); res.writeHead(204).end(); return }
        res.writeHead(400).end()
      })
    })
    await new Promise<void>((ok) => r2.listen(0, '127.0.0.1', ok))
    r2Url = `http://127.0.0.1:${(r2.address() as AddressInfo).port}`
    h = await createHarness(adminUrl!, {}, {
      r2: { accountId: 'conta', accessKeyId: 'chave', secretAccessKey: 'segredo-de-teste', bucket: 'tappup-midia', publicUrl: 'https://midia.exemplo.com', endpoint: r2Url },
    })
    A = await h.mkCompany('video-a')
    B = await h.mkCompany('video-b')
    catA = await h.mkCategory(A)
    local = await createHarness(adminUrl!)
    L = await local.mkCompany('video-local')
    catL = await local.mkCategory(L)
  })
  after(async () => { await h?.close(); await local?.close(); r2?.close() })

  it('envia para o R2, aparece no painel e no cardápio, conta na cota e apagar tira do R2', async () => {
    const p = await h.mkProduct(A, catA)
    const r = await up(h, A, p, mp4(9, 'avc1', 3000))
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.match(r.body.video.url, new RegExp(`^https://midia\\.exemplo\\.com/${A.id}/[a-f0-9]{32}\\.mp4$`))
    assert.equal(r.body.video.durationMs, 9000)
    const key = `/tappup-midia/${A.id}/${r.body.video.url.split('/').pop()}`
    const obj = objetos.get(key)
    assert.ok(obj, 'o vídeo foi para o bucket, na pasta da empresa')
    assert.equal(obj.type, 'video/mp4')
    assert.match(obj.cache, /immutable/)
    assert.ok(!existsSync(join(h.cfg.uploadDir, A.id, r.body.video.url.split('/').pop())), 'não fica cópia no disco')

    const adm = (await h.adm(A, 'GET', '/products')).body.products.find((x: any) => x.id === p)
    assert.equal(adm.video.url, r.body.video.url)
    assert.deepEqual(adm.images, [], 'o vídeo não entra na lista de fotos')
    const pub = await menuProduct(h, A, p)
    assert.equal(pub.video, r.body.video.url)
    assert.deepEqual(pub.images, [])
    const usage = await h.db.storedFile.aggregate({ where: { companyId: A.id }, _sum: { bytes: true } })
    assert.ok(Number(usage._sum.bytes) >= r.body.video.bytes, 'conta na cota de espaço')

    assert.equal((await up(h, A, p, mp4(5))).status, 409, 'um vídeo por produto')
    // trocar: vídeo ruim não derruba o atual; vídeo bom entra e o antigo sai do bucket
    assert.equal((await h.adm(A, 'POST', `/products/${p}/video?replace=1`, { raw: mp4(5, 'hvc1'), contentType: 'video/mp4' })).status, 415)
    assert.ok(objetos.has(key), 'o vídeo atual continua depois de uma troca recusada')
    const troca = await h.adm(A, 'POST', `/products/${p}/video?replace=1`, { raw: mp4(7), contentType: 'video/mp4' })
    assert.equal(troca.status, 201, JSON.stringify(troca.body))
    assert.ok(!objetos.has(key), 'o antigo saiu do bucket')
    assert.equal((await h.db.storedFile.count({ where: { productId: p, kind: 'PRODUCT_VIDEO' } })), 1)
    const key2 = `/tappup-midia/${A.id}/${troca.body.video.url.split('/').pop()}`
    assert.ok(objetos.has(key2))
    assert.equal((await h.adm(A, 'DELETE', `/products/${p}/video`)).status, 200)
    assert.ok(!objetos.has(key2), 'apagou do bucket')
    assert.equal((await menuProduct(h, A, p)).video, null)
  })

  it('recusa HEVC, mais de 15 s e arquivo que não é vídeo — e nada vai para o bucket', async () => {
    const p = await h.mkProduct(A, catA)
    const antes = objetos.size
    const hevc = await up(h, A, p, mp4(5, 'hvc1'))
    assert.equal(hevc.status, 415)
    assert.match(hevc.body.error?.message ?? JSON.stringify(hevc.body), /Mais compatível/)
    assert.equal((await up(h, A, p, mp4(20))).status, 415)
    assert.equal((await up(h, A, p, Buffer.from('oi'))).status, 415)
    assert.equal(objetos.size, antes)
  })

  it('apagar o produto apaga o vídeo do bucket; outra empresa não mexe no vídeo de ninguém', async () => {
    const p = await h.mkProduct(A, catA)
    const r = await up(h, A, p, mp4(4))
    const key = `/tappup-midia/${A.id}/${r.body.video.url.split('/').pop()}`
    assert.equal((await h.adm(B, 'DELETE', `/products/${p}/video`)).status, 404)
    assert.equal((await up(h, B, p, mp4(4))).status, 404)
    assert.ok(objetos.has(key))
    assert.equal((await h.adm(A, 'DELETE', `/products/${p}`)).status, 200)
    assert.ok(!objetos.has(key))
  })

  it('passar da cota: 409 e nada vai para o bucket', async () => {
    const q = await h.mkCompany('video-cota')
    await h.db.company.update({ where: { id: q.id }, data: { storageQuotaMb: 1 } })
    h.ctx.tenants.invalidate()
    const p = await h.mkProduct(q, await h.mkCategory(q))
    const antes = objetos.size
    const r = await up(h, q, p, mp4(5, 'avc1', 1_200_000))
    assert.equal(r.status, 409, JSON.stringify(r.body))
    assert.equal(objetos.size, antes)
  })

  it('sem R2 configurado: o vídeo fica no disco e é entregue pelo servidor, com suporte a trechos (Range)', async () => {
    const p = await local.mkProduct(L, catL)
    const r = await up(local, L, p, mp4(6, 'avc1', 5000))
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.match(r.body.video.url, /^\/api\/tenant\/media\/[a-f0-9]{32}\.mp4$/)
    const file = r.body.video.url.split('/').pop()
    assert.ok(existsSync(join(local.cfg.uploadDir, L.id, file)))
    const got = await local.t(L.slug, 'GET', r.body.video.url, { headers: { Range: 'bytes=0-99' } })
    assert.equal(got.status, 206)
    assert.equal(got.headers['content-type'], 'video/mp4')
    assert.equal(got.raw.length, 100)
    assert.equal((await local.adm(L, 'DELETE', `/products/${p}`)).status, 200)
    assert.ok(!existsSync(join(local.cfg.uploadDir, L.id, file)))
  })
})
