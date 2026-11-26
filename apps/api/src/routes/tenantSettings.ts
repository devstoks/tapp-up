/**
 * Ajustes do restaurante (admin): taxa de serviço, quem abre a mesa, Wi-Fi.
 * Ler: qualquer pessoa da equipe. Mudar: só o dono (a taxa mexe no dinheiro que o cliente paga).
 *
 * A taxa NÃO retroage: cada comanda grava a taxa vigente quando é aberta (tabs.serviceFeeBps). Mudar o ajuste vale para as comandas
 * novas, e uma conta que já está aberta não muda de valor no meio do jantar.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requireOwner } from '../lib/companyAuth.js'
import { HttpError, parse } from '../lib/errors.js'
import { loadSettings } from '../lib/tabs.js'
import type { Ctx } from '../app.js'

/** Texto opcional: vazio vira "sem valor" (null). */
const optionalText = (max: number, label: string) =>
  z.union([z.string().trim().max(max, `${label}: no máximo ${max} caracteres.`), z.null()]).transform((v) => (v ? v : null))

const putSchema = z.object({
  serviceFeeBps: z.number().int('A taxa precisa ser um número inteiro (1000 = 10%).').min(0, 'A taxa não pode ser negativa.').max(3000, 'A taxa máxima é 30%.').optional(),
  staffOpensTables: z.boolean().optional(),
  wifiName: optionalText(32, 'Nome do Wi-Fi').optional(),
  wifiPassword: optionalText(63, 'Senha do Wi-Fi').optional(),
})

export function tenantSettingsRoutes({ db }: Ctx) {
  const r = Router()

  r.get('/settings', async (req, res) => {
    res.json({ settings: await loadSettings(db, req.tenant!.id), wifiAvailable: req.tenant!.features.includes('wifi') })
  })

  r.put('/settings', requireOwner, async (req, res) => {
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

    const data = {
      ...(body.serviceFeeBps !== undefined ? { serviceFeeBps: body.serviceFeeBps } : {}),
      ...(body.staffOpensTables !== undefined ? { staffOpensTables: body.staffOpensTables } : {}),
      ...(body.wifiName !== undefined ? { wifiName: body.wifiName } : {}),
      ...(body.wifiPassword !== undefined ? { wifiPassword: body.wifiPassword } : {}),
    }
    await db.companySettings.upsert({ where: { companyId }, create: { companyId, ...data }, update: data })
    res.json({ settings: await loadSettings(db, companyId) })
  })

  return r
}
