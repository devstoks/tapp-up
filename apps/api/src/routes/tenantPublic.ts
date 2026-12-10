/** O que o CLIENTE do restaurante vê, sem login: cardápio, mesa (pelo QR/NFC) e as fotos (/api/tenant/menu, /table, /media). */
import { Router } from 'express'
import { HttpError } from '../lib/errors.js'
import { loadBrand } from '../lib/brand.js'
import { FILE_NAME_RE, MIME_BY_EXT, companyDir } from '../lib/files.js'
import { FailLimiter } from '../lib/limiter.js'
import { loadSettings } from '../lib/tabs.js'
import { productsLeft } from '../lib/stock.js'
import { mediaUrl } from './tenantMenu.js'
import type { Ctx } from '../app.js'

export function tenantPublicRoutes({ db, cfg }: Ctx) {
  const r = Router()
  // Códigos de mesa errados: quem sai testando códigos ao acaso é barrado (os códigos têm 72 bits, então não adianta, mas não custa).
  const misses = new FailLimiter(40, 10 * 60e3)

  /** Cardápio: só produtos ATIVOS; categoria sem produto ativo nem aparece. */
  r.get('/menu', async (req, res) => {
    const t = req.tenant!
    const cats = await db.category.findMany({
      where: { companyId: t.id, products: { some: { active: true } } },
      orderBy: { name: 'asc' },
      include: {
        products: {
          where: { active: true, companyId: t.id },
          orderBy: { name: 'asc' },
          include: {
            files: { where: { kind: 'PRODUCT_IMAGE' }, orderBy: { position: 'asc' } },
            // só as opções LIGADAS; grupo que ficou sem nenhuma opção ligada nem aparece
            optionGroups: { orderBy: { position: 'asc' }, include: { choices: { where: { active: true }, orderBy: { position: 'asc' }, include: { file: { select: { fileName: true } } } } } },
          },
        },
      },
    })
    const [brand, settings] = await Promise.all([loadBrand(db, t.id), loadSettings(db, t.id)])
    // "Esgotado": só com o módulo de estoque ligado e só para produto com ficha técnica cujo insumo livre acabou.
    const left = t.features.includes('stock') ? await productsLeft(db, t.id) : new Map<string, number>()
    res.setHeader('Cache-Control', 'no-cache')
    res.json({
      company: {
        name: t.name,
        logoUrl: brand.logo ? mediaUrl(brand.logo.fileName) : null,
        bannerUrl: brand.banner ? mediaUrl(brand.banner.fileName) : null,
        googleReviewUrl: t.features.includes('reviews') ? settings.googleReviewUrl : null,
        // Só o que muda a tela do CLIENTE (a tela inicial com atalhos aparece quando algum deles está ligado).
        features: t.features.filter((f) => f === 'waiter_bell' || f === 'wifi' || f === 'reviews'),
      },
      categories: cats.map((c) => ({
        id: c.id, name: c.name, featured: c.featured,
        products: c.products.map((p) => ({
          id: p.id, name: p.name, description: p.description, priceCents: p.priceCents,
          soldOut: (left.get(p.id) ?? 1) <= 0,
          prep: p.prepMinMinutes != null && p.prepMaxMinutes != null ? { min: p.prepMinMinutes, max: p.prepMaxMinutes } : null,
          serves: p.servesMin != null && p.servesMax != null ? { min: p.servesMin, max: p.servesMax } : null,
          images: p.files.map((f) => mediaUrl(f.fileName)),
          options: p.optionGroups
            .filter((g) => g.choices.length > 0)
            .map((g) => ({
              id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect,
              choices: g.choices.map((c) => ({ id: c.id, name: c.name, priceDeltaCents: c.priceDeltaCents, imageUrl: c.file ? mediaUrl(c.file.fileName) : null })),
            })),
        })),
      })),
    })
  })

  /** "Que mesa é esta?" — o QR e a tag NFC levam a /m/<código>; aqui o código vira o número da mesa. */
  r.get('/table/:code', async (req, res) => {
    const ip = req.ip ?? '-'
    if (misses.blockedFor(ip) > 0) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos.', 'RATE_LIMITED')
    const code = String(req.params.code)
    const t = /^[A-Za-z0-9_-]{6,32}$/.test(code)
      ? await db.cafeTable.findFirst({ where: { companyId: req.tenant!.id, OR: [{ qrCode: code }, { nfcCode: code }] } })
      : null
    if (!t) {
      misses.fail(ip)
      throw new HttpError(404, 'Mesa não encontrada. Peça ajuda a um atendente.', 'TABLE_NOT_FOUND')
    }
    if (t.deactivatedAt) throw new HttpError(410, 'Esta mesa não está em uso. Chame um atendente.', 'TABLE_INACTIVE')
    res.setHeader('Cache-Control', 'no-store')
    res.json({ table: { number: t.number } })
  })

  /**
   * As fotos. Segurança: o nome do arquivo tem que ter EXATAMENTE o formato sorteado pelo servidor (regex rígida, sem "/" nem ".."),
   * e a pasta é a da empresa do ENDEREÇO. Foto de outra empresa não é alcançável por aqui, nem sabendo o nome dela.
   * O nome muda a cada foto nova, então o navegador pode guardar por um ano (immutable).
   */
  r.get('/media/:file', (req, res, next) => {
    const file = String(req.params.file)
    if (!FILE_NAME_RE.test(file)) throw new HttpError(404, 'Não encontrado.', 'NOT_FOUND')
    res.type(MIME_BY_EXT[file.split('.')[1]!]!)
    // Arquivos públicos (o cliente da mesa vê todos). O painel da UPVO (outro endereço) também precisa exibir o logo, e o helmet
    // manda "same-origin" por padrão, o que faria o navegador esconder a imagem.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    res.sendFile(file, { root: companyDir(cfg, req.tenant!.id), dotfiles: 'deny', maxAge: '365d', immutable: true }, (err) => {
      if (err && !res.headersSent) {
        res.removeHeader('Cache-Control')
        next(new HttpError(404, 'Não encontrado.', 'NOT_FOUND'))
      }
    })
  })

  return r
}
