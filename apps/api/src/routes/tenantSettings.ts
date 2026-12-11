/**
 * Ajustes do restaurante (admin): taxa de serviço, quem abre a mesa, Wi-Fi, link de avaliação no Google, logo e banner da loja.
 * Ler: qualquer pessoa da equipe. Mudar: só o dono (a taxa mexe no dinheiro que o cliente paga).
 *
 * A taxa NÃO retroage: cada comanda grava a taxa vigente quando é aberta (tabs.serviceFeeBps). Mudar o ajuste vale para as comandas
 * novas, e uma conta que já está aberta não muda de valor no meio do jantar.
 */
import express, { Router } from 'express'
import { z } from 'zod'
import { BRAND_KINDS, deleteBrandImage, isBrandKind, loadBrand, saveBrandImage } from '../lib/brand.js'
import { HttpError, parse } from '../lib/errors.js'
import { IMAGE_TYPES, MAX_IMAGE_BYTES, removeFiles } from '../lib/files.js'
import { refreshLocalUsage } from '../lib/storageUsage.js'
import { loadIdentity } from '../lib/identity.js'
import { CARD_MODES, CARD_MODE_FEATURE, loadSettings } from '../lib/tabs.js'
import { isPresetId } from '../shared/identity.js'
import type { Ctx } from '../app.js'
import { mediaUrl } from './tenantMenu.js'

/** Texto opcional: vazio vira "sem valor" (null). */
const optionalText = (max: number, label: string) =>
  z.union([z.string().trim().max(max, `${label}: no máximo ${max} caracteres.`), z.null()]).transform((v) => (v ? v : null))

const putSchema = z.object({
  serviceFeeBps: z.number().int('A taxa precisa ser um número inteiro (1000 = 10%).').min(0, 'A taxa não pode ser negativa.').max(3000, 'A taxa máxima é 30%.').optional(),
  staffOpensTables: z.boolean().optional(),
  /** Pedido do cliente passa pelo balcão antes da cozinha. */
  ordersViaCounter: z.boolean().optional(),
  /** Impressão de comanda (botões Imprimir) e impressão automática de cada pedido novo. */
  printTickets: z.boolean().optional(),
  autoPrintOrders: z.boolean().optional(),
  /** Quem está no balcão recebe também os avisos do salão. */
  counterGetsAlerts: z.boolean().optional(),
  /** O cliente pode escolher "Mesa toda" na tela "O que pagar" (padrão: só a própria parte). */
  payWholeTable: z.boolean().optional(),
  /** Aparência do cardápio do cliente: escuro (padrão), claro ou automático (segue o celular). */
  menuTheme: z.enum(['DARK', 'LIGHT', 'AUTO'], { message: 'Escolha Escuro, Claro ou Automático.' }).optional(),
  wifiName: optionalText(32, 'Nome do Wi-Fi').optional(),
  wifiPassword: optionalText(63, 'Senha do Wi-Fi').optional(),
  googleReviewUrl: z
    .union([z.string().trim().max(300, 'Link do Google: no máximo 300 caracteres.'), z.null()])
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^https:\/\/[^\s]+$/i.test(v), 'O link do Google precisa começar com https://')
    .optional(),
  /** Como a casa cobra no cartão. Os modos novos só valem quando a UPVO libera o recurso para a loja. */
  cardMode: z.enum(CARD_MODES, { message: 'Escolha um jeito de cobrar no cartão.' }).optional(),
  /** Cor da marca no painel da empresa. `null` = voltar para a cor que a UPVO definiu. */
  brandPreset: z.union([z.string().trim().refine(isPresetId, 'Escolha uma cor da lista.'), z.null()]).optional(),
})

export function tenantSettingsRoutes({ db, cfg, events }: Ctx) {
  const r = Router()
  const syncUsage = async (companyId: string) => {
    if (cfg.role !== 'main') return
    try {
      await refreshLocalUsage(db, companyId)
    } catch (err) {
      console.error('[espaço] não consegui atualizar o uso:', err)
    }
  }

  r.get('/settings', async (req, res) => {
    res.json({
      settings: await loadSettings(db, req.tenant!.id), wifiAvailable: req.tenant!.features.includes('wifi'), reviewsAvailable: req.tenant!.features.includes('reviews'),
      /** Modos de cobrar no cartão que a UPVO já liberou para esta loja. */
      cardModes: CARD_MODES.filter((m) => { const f = CARD_MODE_FEATURE[m]; return !f || req.tenant!.features.includes(f) }),
      identity: await loadIdentity(db, req.tenant!),
    })
  })

  r.put('/settings', async (req, res) => {
    const companyId = req.tenant!.id
    const body = parse(putSchema, req.body)
    if ((body.wifiName !== undefined || body.wifiPassword !== undefined) && !req.tenant!.features.includes('wifi')) {
      throw new HttpError(403, 'O recurso "Wi-Fi na tela" não está ligado para a sua empresa.', 'FEATURE_OFF')
    }
    // Senha sem nome de rede não faz sentido (o cliente não saberia em qual rede usar).
    const now = await loadSettings(db, companyId)
    const name = body.wifiName !== undefined ? body.wifiName : now.wifiName
    const pass = body.wifiPassword !== undefined ? body.wifiPassword : now.wifiPassword
    if (pass && !name) throw new HttpError(400, 'Informe o nome da rede Wi-Fi junto com a senha.', 'VALIDATION')

    if (body.cardMode) {
      const flag = CARD_MODE_FEATURE[body.cardMode]
      if (flag && !req.tenant!.features.includes(flag)) throw new HttpError(403, 'Este jeito de cobrar ainda não foi liberado para a sua loja. Fale com a UPVO.', 'FEATURE_OFF')
    }
    const data = {
      ...(body.cardMode !== undefined ? { cardMode: body.cardMode } : {}),
      ...(body.serviceFeeBps !== undefined ? { serviceFeeBps: body.serviceFeeBps } : {}),
      ...(body.staffOpensTables !== undefined ? { staffOpensTables: body.staffOpensTables } : {}),
      ...(body.ordersViaCounter !== undefined ? { ordersViaCounter: body.ordersViaCounter } : {}),
      ...(body.printTickets !== undefined ? { printTickets: body.printTickets, ...(body.printTickets === false ? { autoPrintOrders: false } : {}) } : {}),
      ...(body.autoPrintOrders !== undefined && body.printTickets !== false ? { autoPrintOrders: body.autoPrintOrders && (body.printTickets ?? now.printTickets) } : {}),
      ...(body.counterGetsAlerts !== undefined ? { counterGetsAlerts: body.counterGetsAlerts } : {}),
      ...(body.payWholeTable !== undefined ? { payWholeTable: body.payWholeTable } : {}),
      ...(body.menuTheme !== undefined ? { menuTheme: body.menuTheme } : {}),
      ...(body.wifiName !== undefined ? { wifiName: body.wifiName } : {}),
      ...(body.wifiPassword !== undefined ? { wifiPassword: body.wifiPassword } : {}),
      ...(body.googleReviewUrl !== undefined ? { googleReviewUrl: body.googleReviewUrl } : {}),
      ...(body.brandPreset !== undefined ? { brandPreset: body.brandPreset } : {}),
    }
    await db.companySettings.upsert({ where: { companyId }, create: { companyId, ...data }, update: data })
    // Voltou para "vai direto à cozinha": o que estava parado no balcão não pode ficar esquecido; libera tudo para a cozinha agora.
    if (now.ordersViaCounter && body.ordersViaCounter === false) {
      const { count } = await db.order.updateMany({ where: { companyId, sentToKitchenAt: null, status: 'RECEIVED' }, data: { sentToKitchenAt: new Date() } })
      if (count > 0) events.publish(companyId, { type: 'order.sent', released: count })
    }
    events.publish(companyId, { type: 'settings.updated' }) // as telas do painel releem os ajustes (ex.: aparece ou some o "Balcão" no menu)
    res.json({ settings: await loadSettings(db, companyId), identity: await loadIdentity(db, req.tenant!) })
  })

  // ───────────── Logo e banner da loja ─────────────
  const brandDto = async (companyId: string) => {
    const b = await loadBrand(db, companyId)
    const f = (x: { fileName: string; bytes: number } | null) => (x ? { url: mediaUrl(x.fileName), bytes: x.bytes } : null)
    return { logo: f(b.logo), banner: f(b.banner), favicon: f(b.favicon) }
  }
  const brandKind = (v: unknown) => {
    if (!isBrandKind(v)) throw new HttpError(404, 'Use "logo", "banner" ou "favicon".', 'NOT_FOUND')
    return v
  }

  r.get('/brand', async (req, res) => {
    res.json({ brand: await brandDto(req.tenant!.id) })
  })

  /** O corpo é a IMAGEM CRUA (como nas fotos de produto). A tela reduz e recomprime antes de enviar. */
  r.post('/brand/:kind', express.raw({ type: IMAGE_TYPES, limit: MAX_IMAGE_BYTES }), async (req, res) => {
    const kind = brandKind(req.params.kind)
    const data = req.body
    if (!Buffer.isBuffer(data) || data.length === 0) throw new HttpError(415, 'Envie a imagem como JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')
    const { replaced } = await saveBrandImage(db, cfg, req.tenant!, kind, data)
    if (replaced) await removeFiles(cfg, req.tenant!.id, [replaced])
    await syncUsage(req.tenant!.id)
    res.status(201).json({ brand: await brandDto(req.tenant!.id) })
  })

  r.delete('/brand/:kind', async (req, res) => {
    const kind = brandKind(req.params.kind)
    const name = await deleteBrandImage(db, req.tenant!.id, kind)
    if (name) await removeFiles(cfg, req.tenant!.id, [name])
    await syncUsage(req.tenant!.id)
    res.json({ brand: await brandDto(req.tenant!.id) })
  })

  return r
}
