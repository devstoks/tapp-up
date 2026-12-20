/** O que o CLIENTE do restaurante vê, sem login: cardápio, mesa (pelo QR/NFC) e as fotos (/api/tenant/menu, /table, /media). */
import { videoUrl } from '../lib/video.js'
import { ensureThumb, parseThumbWidth } from '../lib/thumbs.js'
import { Router, type Request } from 'express'
import { HttpError } from '../lib/errors.js'
import { loadBrand } from '../lib/brand.js'
import { FILE_NAME_RE, MIME_BY_EXT, companyDir } from '../lib/files.js'
import { FailLimiter } from '../lib/limiter.js'
import { loadSettings } from '../lib/tabs.js'
import { stockAvailability } from '../lib/stock.js'
import { bannerLive, bannerToday, loadShowcaseRows, resolveLayout, resolveShowcases } from '../lib/showcases.js'
import { mediaUrl } from './tenantMenu.js'
import type { Ctx } from '../app.js'

export function tenantPublicRoutes({ db, cfg, cache }: Ctx) {
  const r = Router()
  // Códigos de mesa errados: quem sai testando códigos ao acaso é barrado (os códigos têm 72 bits, então não adianta, mas não custa).
  const misses = new FailLimiter(40, 10 * 60e3)

  /** Cardápio: só produtos ATIVOS; categoria sem produto ativo nem aparece. */
  r.get('/menu', async (req, res) => {
    const t = req.tenant!
    // O cardápio inteiro é pesado (categorias, produtos, escolhas, fotos, vitrines com os mais vendidos) e é igual para todos os
    // clientes: fica guardado no cache ao vivo por até 60 s. Qualquer alteração no painel da casa (cardápio, vitrine, ajustes,
    // estoque) vence na hora (app.ts); trocar logo ou recursos no painel da UPVO aparece em até 60 s.
    const menu = await cache.get(`menu|${t.id}|${t.name}|${t.features.join(',')}`, cache.version(t.id), 60_000, () => montarCardapio(t))
    res.setHeader('Cache-Control', 'no-cache')
    res.json(menu)
  })

  async function montarCardapio(t: NonNullable<Request['tenant']>) {
    const cats = await db.category.findMany({
      where: { companyId: t.id, products: { some: { active: true } } },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
      include: {
        files: { where: { kind: 'CATEGORY_IMAGE' }, select: { fileName: true }, take: 1 },
        products: {
          where: { active: true, companyId: t.id },
          orderBy: { name: 'asc' },
          include: {
            files: { where: { kind: { in: ['PRODUCT_IMAGE', 'PRODUCT_VIDEO'] } }, orderBy: { position: 'asc' } },
            // só as opções LIGADAS; grupo que ficou sem nenhuma opção ligada nem aparece
            optionGroups: { orderBy: { position: 'asc' }, include: { choices: { where: { active: true }, orderBy: { position: 'asc' }, include: { file: { select: { fileName: true } } } } } },
          },
        },
      },
    })
    const [brand, settings, bannerRows, showcaseRows, clubRows] = await Promise.all([
      loadBrand(db, t.id),
      loadSettings(db, t.id),
      db.banner.findMany({ where: { companyId: t.id, active: true }, orderBy: [{ placement: 'asc' }, { position: 'asc' }, { createdAt: 'asc' }], include: { files: { where: { kind: 'PROMO_BANNER' }, select: { fileName: true }, take: 1 } } }),
      loadShowcaseRows(db, t.id),
      // Carrossel do Clube (Perfil): só quando o recurso de fidelidade está ligado.
      t.features.includes('loyalty') ? db.loyaltyClubImage.findMany({ where: { companyId: t.id }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { file: { select: { fileName: true } } } }) : Promise.resolve([]),
    ])
    // "Esgotado": só com o módulo de estoque ligado e só para produto com ficha técnica cujo insumo livre acabou.
    const avail = t.features.includes('stock') ? await stockAvailability(db, t.id) : { products: new Map<string, number>(), choices: new Map<string, number>() }
    const left = avail.products
    // Vitrine. Banner só vai se estiver no ar hoje; o botão só vai se o destino ainda existe (produto ativo / categoria com produto).
    const activeProducts = cats.flatMap((c) => c.products)
    const productSet = new Set(activeProducts.map((p) => p.id))
    const categorySet = new Set(cats.map((c) => c.id))
    const today = bannerToday()
    const banners = bannerRows
      .filter((b) => bannerLive(b, today))
      .map((b) => {
        const ok = b.action === 'MENU' || (b.action === 'PRODUCT' && !!b.productId && productSet.has(b.productId)) || (b.action === 'CATEGORY' && !!b.categoryId && categorySet.has(b.categoryId)) || (b.action === 'LINK' && !!b.url)
        const action = ok ? b.action : 'NONE'
        return {
          id: b.id, placement: b.placement, title: b.title, text: b.text, ctaLabel: action === 'NONE' ? null : b.ctaLabel,
          imageUrl: b.files[0] ? mediaUrl(b.files[0].fileName) : null,
          action, productId: action === 'PRODUCT' ? b.productId : null, categoryId: action === 'CATEGORY' ? b.categoryId : null, url: action === 'LINK' ? b.url : null,
          // Banner "entre as vitrines" preso acima de uma categoria que está no cardápio agora. Senão, fica entre as fileiras.
          aboveCategoryId: b.placement === 'MENU_MID' && b.aboveCategoryId && categorySet.has(b.aboveCategoryId) ? b.aboveCategoryId : null,
        }
      })
    const resolved = await resolveShowcases(db, t.id, showcaseRows.filter((r) => r.active), activeProducts.map((p) => ({ id: p.id, createdAt: p.createdAt })))
    const showcases = resolved.filter((x) => x.productIds.length > 0).map((x) => ({ id: x.row.id, kind: x.row.kind, title: x.row.title, productIds: x.productIds }))
    // A ordem dos blocos do Cardápio que a casa montou na Vitrine (fileiras e categorias misturadas).
    const layout = resolveLayout(settings.menuLayout, showcases.map((x) => x.id), cats.map((c) => c.id))
    return {
      theme: settings.menuTheme,
      banners,
      showcases,
      layout,
      company: {
        name: t.name,
        logoUrl: brand.logo ? mediaUrl(brand.logo.fileName) : null,
        bannerUrl: brand.banner ? mediaUrl(brand.banner.fileName) : null,
        googleReviewUrl: t.features.includes('reviews') ? settings.googleReviewUrl : null,
        // Só o que muda a tela do CLIENTE (a tela inicial com atalhos aparece quando algum deles está ligado).
        features: t.features.filter((f) => f === 'waiter_bell' || f === 'wifi' || f === 'reviews'),
        clubImages: clubRows.map((x) => mediaUrl(x.file.fileName)),
      },
      categories: cats.map((c) => ({
        id: c.id, name: c.name, featured: c.featured,
        imageUrl: c.files[0] ? mediaUrl(c.files[0].fileName) : null, iconKey: c.iconKey, iconTone: c.iconTone,
        products: c.products.map((p) => ({
          id: p.id, name: p.name, description: p.description, priceCents: p.priceCents,
          soldOut: (left.get(p.id) ?? 1) <= 0,
          prep: p.prepMinMinutes != null && p.prepMaxMinutes != null ? { min: p.prepMinMinutes, max: p.prepMaxMinutes } : null,
          serves: p.servesMin != null && p.servesMax != null ? { min: p.servesMin, max: p.servesMax } : null,
          images: p.files.filter((f) => f.kind === 'PRODUCT_IMAGE').map((f) => mediaUrl(f.fileName)),
          video: (() => { const v = p.files.find((f) => f.kind === 'PRODUCT_VIDEO'); return v ? videoUrl(cfg, t.id, v) : null })(),
          options: p.optionGroups
            .filter((g) => g.choices.length > 0)
            .map((g) => ({
              id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect,
              choices: g.choices.map((c) => ({ id: c.id, name: c.name, priceDeltaCents: c.priceDeltaCents, imageUrl: c.file ? mediaUrl(c.file.fileName) : null, ...((avail.choices.get(c.id) ?? 1) <= 0 ? { soldOut: true } : {}) })),
            })),
        })),
      })),
    }
  }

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
    // ?w=320: versão menor da FOTO, em WebP (lib/thumbs.ts). Largura fora da lista ou vídeo: ignora e manda o original.
    const w = parseThumbWidth(req.query.w)
    if (w && !file.endsWith('.mp4')) {
      const dir = companyDir(cfg, req.tenant!.id)
      ensureThumb(dir, file, w).then(
        (path) => {
          res.type('image/webp')
          res.sendFile(path, { dotfiles: 'allow', maxAge: '365d', immutable: true }, (err) => {
            if (err && !res.headersSent) next(new HttpError(404, 'Não encontrado.', 'NOT_FOUND'))
          })
        },
        (err) => {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return next(new HttpError(404, 'Não encontrado.', 'NOT_FOUND'))
          console.error('[miniatura] falhou, mandando a original', file, err)
          res.sendFile(file, { root: dir, dotfiles: 'deny', maxAge: '365d', immutable: true }, (e) => {
            if (e && !res.headersSent) next(new HttpError(404, 'Não encontrado.', 'NOT_FOUND'))
          })
        },
      )
      return
    }
    res.sendFile(file, { root: companyDir(cfg, req.tenant!.id), dotfiles: 'deny', maxAge: '365d', immutable: true }, (err) => {
      if (err && !res.headersSent) {
        res.removeHeader('Cache-Control')
        next(new HttpError(404, 'Não encontrado.', 'NOT_FOUND'))
      }
    })
  })

  return r
}
