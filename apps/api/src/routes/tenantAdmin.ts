/** Admin do restaurante, parte 2: mesas, equipe e espaço usado (/api/tenant/admin/...). Mesma regra: tudo filtrado por empresa. */
import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { requirePasswordLogin } from '../lib/companyAuth.js'
import { AREAS, areasFor, loadRolePerms, whoIs } from '../lib/access.js'
import { writeAudit } from '../lib/audit.js'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { MAX_IMAGE_BYTES, MAX_PHOTOS_PER_PRODUCT } from '../lib/files.js'
import { generatePassword, hashPassword } from '../lib/passwords.js'
import { STAFF_POSITIONS, effectivePosition } from '../lib/position.js'
import { generatePin, hashPin, pinProblem } from '../lib/pin.js'
import { ACTIVE_TAB_STATUSES } from '../lib/tabs.js'
import { MB, companyUsage } from '../lib/storageUsage.js'
import { emailSchema } from './tenantAuth.js'
import type { Ctx } from '../app.js'

export const MAX_TABLES = 500
const MAX_BATCH = 200

/** Código aleatório de 72 bits para o QR / NFC: curto para caber num QR simples, grande demais para adivinhar. */
const newTableCode = () => randomBytes(9).toString('base64url')

const tableNumber = z.string().trim().min(1, 'Informe o número ou nome da mesa.').max(12, 'Máximo de 12 caracteres.').regex(/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u, 'Use letras, números, espaço, ponto, hífen ou sublinhado.')
const byNumber = (a: { number: string }, b: { number: string }) => a.number.localeCompare(b.number, 'pt-BR', { numeric: true })

export function tenantAdminRoutes({ db, cfg, events }: Ctx) {
  const r = Router()

  // ───────────── Espaço usado (cota) ─────────────
  r.get('/storage', async (req, res) => {
    const t = req.tenant!
    const u = await companyUsage(db, t.id)
    res.json({ usedBytes: u.usedBytes, files: u.files, quotaBytes: t.storageQuotaMb * MB, maxPhotoBytes: MAX_IMAGE_BYTES, maxPhotosPerProduct: MAX_PHOTOS_PER_PRODUCT })
  })

  // ───────────── Mesas ─────────────
  r.get('/tables', async (req, res) => {
    const rows = await db.cafeTable.findMany({ where: { companyId: req.tenant!.id } })
    res.json({ tables: rows.sort(byNumber).map((t) => ({ id: t.id, number: t.number, qrCode: t.qrCode, nfcCode: t.nfcCode, active: t.deactivatedAt === null, deactivatedAt: t.deactivatedAt })), max: MAX_TABLES })
  })

  /**
   * Tira a mesa de uso (`active: false`) ou a devolve (`active: true`). Nada é apagado: comandas, pedidos e chamados antigos ficam
   * nos relatórios. Mesa desativada some do Salão e do QR para imprimir, e o QR antigo responde "mesa fora de uso".
   * Só dá para desativar sem comanda aberta (senão o cliente ficaria no meio do atendimento).
   */
  r.patch('/tables/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    const companyId = req.tenant!.id
    const { active } = parse(z.object({ active: z.boolean() }), req.body)
    const table = await db.cafeTable.findFirst({ where: { id, companyId } })
    if (!table) throw new HttpError(404, 'Mesa não encontrada.', 'NOT_FOUND')
    if (!active) {
      if (await db.tab.count({ where: { companyId, tableId: id, status: { in: [...ACTIVE_TAB_STATUSES] } } }) > 0) {
        throw new HttpError(409, `A mesa ${table.number} tem uma comanda aberta. Feche ou cancele a comanda antes de desativar.`, 'TABLE_BUSY')
      }
      // Chamado do garçom que ficou aberto não pode ficar para sempre na tela.
      await db.waiterCall.updateMany({ where: { companyId, tableId: id, resolvedAt: null }, data: { resolvedAt: new Date(), resolvedByUserId: req.companyUser!.id } })
    }
    await db.cafeTable.update({ where: { id }, data: { deactivatedAt: active ? null : new Date() } })
    events.publish(companyId, { type: 'table.updated', tableNumber: table.number, active })
    res.json({ ok: true, active })
  })

  /** Cria uma mesa (`{ number }`) ou várias de uma vez (`{ from, to }`, até 200). Números que já existem são pulados. */
  r.post('/tables', async (req, res) => {
    const companyId = req.tenant!.id
    const body = parse(z.union([
      z.object({ number: tableNumber }),
      z.object({ from: z.number().int().min(1).max(9999), to: z.number().int().min(1).max(9999) }),
    ]), req.body)
    const wanted = 'number' in body ? [body.number] : Array.from({ length: Math.max(0, body.to - body.from + 1) }, (_, i) => String(body.from + i))
    if (!wanted.length) throw new HttpError(400, 'O número final precisa ser maior ou igual ao inicial.', 'VALIDATION')
    if (wanted.length > MAX_BATCH) throw new HttpError(400, `Crie no máximo ${MAX_BATCH} mesas de uma vez.`, 'VALIDATION')
    const existing = new Set((await db.cafeTable.findMany({ where: { companyId }, select: { number: true } })).map((t) => t.number))
    const fresh = wanted.filter((n) => !existing.has(n))
    if (existing.size + fresh.length > MAX_TABLES) throw new HttpError(409, `Cada empresa pode ter até ${MAX_TABLES} mesas.`, 'TABLE_LIMIT')
    if (!fresh.length && 'number' in body) throw new HttpError(409, 'Já existe uma mesa com esse número.', 'CONFLICT')
    if (fresh.length) await db.cafeTable.createMany({ data: fresh.map((number) => ({ companyId, number, qrCode: newTableCode(), nfcCode: newTableCode() })), skipDuplicates: true })
    res.status(201).json({ created: fresh.length, skipped: wanted.length - fresh.length })
  })

  r.delete('/tables/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    const companyId = req.tenant!.id
    // Comandas e chamados são histórico (nada é apagado): mesa que já foi usada não sai. Para tirá-la de uso, gire os códigos do QR.
    if ((await db.tab.count({ where: { tableId: id, companyId } })) > 0 || (await db.waiterCall.count({ where: { tableId: id, companyId } })) > 0) {
      throw new HttpError(409, 'Esta mesa já tem comandas no histórico e não pode ser apagada.', 'HAS_HISTORY')
    }
    const { count } = await db.cafeTable.deleteMany({ where: { id, companyId } })
    if (count !== 1) throw new HttpError(404, 'Mesa não encontrada.', 'NOT_FOUND')
    events.publish(companyId, { type: 'tables.changed' }) // o código antigo deixa de abrir a mesa na hora (cache ao vivo)
    res.json({ ok: true })
  })

  /** Troca o código do QR e/ou da tag NFC (se um adesivo vazou ou foi fotografado). Os impressos antigos deixam de funcionar. */
  r.post('/tables/:id/rotate', async (req, res) => {
    const { which } = parse(z.object({ which: z.enum(['qr', 'nfc', 'both']) }), req.body)
    const data = { ...(which !== 'nfc' ? { qrCode: newTableCode() } : {}), ...(which !== 'qr' ? { nfcCode: newTableCode() } : {}) }
    const { count } = await db.cafeTable.updateMany({ where: { id: uuidParam(req.params.id), companyId: req.tenant!.id }, data })
    if (count !== 1) throw new HttpError(404, 'Mesa não encontrada.', 'NOT_FOUND')
    events.publish(req.tenant!.id, { type: 'tables.changed' }) // o código antigo deixa de abrir a mesa na hora (cache ao vivo)
    res.json({ ok: true })
  })

  // ───────────── Equipe (área "Equipe e acessos": dono e, se o dono liberar, o gerente) ─────────────
  // Equipe e PINs: alto risco, então além da área precisa ter entrado com a SENHA (sessão por PIN não passa).
  // Quem não é dono não mexe em dono nem em gerente, e não dá esses cargos ("Gerente só o dono pode dar").
  const team = Router()
  team.use(requirePasswordLogin)

  type URow = { id: string; name: string; email: string; role: string; position: string | null; active: boolean; lastLoginAt: Date | null; mustChangePassword: boolean; pinHash: string | null; pinSetAt: Date | null; pinLockedUntil: Date | null; customPerms: boolean; perms: string[] }
  const userDto = (u: URow, roles: Awaited<ReturnType<typeof loadRolePerms>>) => ({
    id: u.id, name: u.name, email: u.email, role: u.role, position: effectivePosition(u), active: u.active, lastLoginAt: u.lastLoginAt, mustChangePassword: u.mustChangePassword,
    // O PIN em si nunca sai daqui (nem existe em texto): só se a pessoa tem PIN, desde quando e se está bloqueada.
    hasPin: !!u.pinHash, pinSetAt: u.pinSetAt, pinLocked: !!u.pinLockedUntil && u.pinLockedUntil > new Date(),
    customPerms: u.customPerms, perms: u.perms, areas: areasFor(u, roles),
  })
  const isBoss = (req: import('express').Request) => whoIs(req.companyUser!) === 'OWNER'
  /** Quem não é dono só mexe em funcionário que não é gerente. */
  const assertCanTouch = (req: import('express').Request, target: { role: string; position: string | null }) => {
    if (isBoss(req)) return
    const w = whoIs(target)
    if (w === 'OWNER' || w === 'MANAGER') throw new HttpError(403, 'Só o dono mexe na conta do dono e do gerente.', 'FORBIDDEN')
  }

  team.get('/', async (req, res) => {
    const [users, roles] = await Promise.all([db.companyUser.findMany({ where: { companyId: req.tenant!.id }, orderBy: [{ role: 'asc' }, { name: 'asc' }] }), loadRolePerms(db, req.tenant!.id)])
    res.json({ users: users.map((u) => userDto(u, roles)) })
  })

  /** Cria uma conta. A senha temporária aparece UMA vez, agora; a pessoa troca no primeiro acesso. */
  team.post('/', async (req, res) => {
    const companyId = req.tenant!.id
    const body = parse(z.object({ name: z.string().trim().min(2, 'Informe o nome.').max(80), email: emailSchema, role: z.enum(['OWNER', 'STAFF']).default('STAFF'), position: z.enum(STAFF_POSITIONS).optional() }), req.body)
    if (!isBoss(req) && (body.role === 'OWNER' || body.position === 'MANAGER')) throw new HttpError(403, 'Só o dono cria outro dono ou um gerente.', 'FORBIDDEN')
    if (await db.companyUser.findFirst({ where: { companyId, email: body.email }, select: { id: true } })) throw new HttpError(409, 'Já existe uma conta com esse e-mail.', 'CONFLICT')
    const tempPassword = generatePassword()
    const u = await db.companyUser.create({ data: { companyId, name: body.name, email: body.email, role: body.role, position: body.role === 'STAFF' ? (body.position ?? 'COUNTER') : null, passwordHash: await hashPassword(tempPassword), mustChangePassword: true } })
    res.status(201).json({ user: userDto(u, await loadRolePerms(db, companyId)), tempPassword })
  })

  team.patch('/:id', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const body = parse(z.object({
      name: z.string().trim().min(2).max(80).optional(), role: z.enum(['OWNER', 'STAFF']).optional(), position: z.enum(STAFF_POSITIONS).optional(), active: z.boolean().optional(), resetPassword: z.boolean().optional(),
      /** Acessos próprios: ligado = vale `perms`; desligado = volta ao padrão do cargo. */
      customPerms: z.boolean().optional(), perms: z.array(z.enum(AREAS)).max(AREAS.length).optional(),
    }), req.body)
    if (!isBoss(req) && (body.role === 'OWNER' || body.position === 'MANAGER')) throw new HttpError(403, 'Só o dono dá o cargo de dono ou de gerente.', 'FORBIDDEN')
    const tempPassword = body.resetPassword ? generatePassword() : null
    const passwordHash = tempPassword ? await hashPassword(tempPassword) : null
    const updated = await db.$transaction(async (tx) => {
      const u = await tx.companyUser.findFirst({ where: { id, companyId } })
      if (!u) throw new HttpError(404, 'Conta não encontrada.', 'NOT_FOUND')
      assertCanTouch(req, u)
      const nextRole = body.role ?? u.role
      const nextActive = body.active ?? u.active
      if (id === req.companyUser!.id && (!nextActive || nextRole !== 'OWNER')) throw new HttpError(409, 'Você não pode desativar nem rebaixar a própria conta. Peça a outro dono.', 'CONFLICT')
      // A empresa nunca pode ficar sem nenhum dono ativo (senão ninguém mais gerencia a equipe).
      if (u.role === 'OWNER' && u.active && (!nextActive || nextRole !== 'OWNER')) {
        const owners = await tx.companyUser.count({ where: { companyId, role: 'OWNER', active: true } })
        if (owners <= 1) throw new HttpError(409, 'A empresa precisa de pelo menos um dono ativo.', 'CONFLICT')
      }
      // Cargo só existe para funcionário: dono fica sem; quem vira funcionário sem escolher cargo começa no Balcão.
      const nextPosition = nextRole === 'OWNER' ? null : (body.position ?? effectivePosition(u) ?? 'COUNTER')
      return tx.companyUser.update({
        where: { id },
        data: {
          name: body.name, role: body.role, position: nextPosition, active: body.active, ...(passwordHash ? { passwordHash, mustChangePassword: true } : {}),
          ...(body.customPerms !== undefined ? { customPerms: body.customPerms } : {}),
          // "Equipe e acessos" por pessoa só para gerente (funcionário comum não mexe na equipe).
          ...(body.perms ? { perms: AREAS.filter((a) => body.perms!.includes(a) && (a !== 'equipe' || nextPosition === 'MANAGER')) } : {}),
        },
      })
    })
    res.json({ user: userDto(updated, await loadRolePerms(db, companyId)), tempPassword })
  })

  /**
   * Cria ou troca o PIN de uma pessoa: `{ pin: "4821" }` ou `{ generate: true }` (o servidor sorteia e devolve UMA vez). Limpa o bloqueio.
   * Trocar derruba as sessões abertas por PIN antigo dessa pessoa (a sessão guarda a data do PIN). Quem ainda não criou a própria senha fica de fora.
   */
  team.put('/:id/pin', async (req, res) => {
    const tenant = req.tenant!
    const id = uuidParam(req.params.id)
    const body = parse(z.object({ pin: z.string().max(10).optional(), generate: z.boolean().optional() }), req.body)
    if (!!body.pin === !!body.generate) throw new HttpError(400, 'Informe o PIN ou escolha "Gerar".', 'VALIDATION')
    const pin = body.generate ? generatePin() : body.pin!
    const problem = pinProblem(pin)
    if (problem) throw new HttpError(400, problem, 'WEAK_PIN')
    const pinHash = await hashPin(pin, cfg.pinPepper)
    await db.$transaction(async (tx) => {
      const u = await tx.companyUser.findFirst({ where: { id, companyId: tenant.id } })
      if (!u) throw new HttpError(404, 'Conta não encontrada.', 'NOT_FOUND')
      assertCanTouch(req, u)
      if (!u.active) throw new HttpError(409, 'Esta conta está desativada.', 'CONFLICT')
      if (u.mustChangePassword) throw new HttpError(409, `${u.name} ainda não criou a própria senha. Peça para entrar uma vez com e-mail e senha; depois cadastre o PIN.`, 'PASSWORD_NOT_SET')
      await tx.companyUser.update({ where: { id }, data: { pinHash, pinSetAt: new Date(), pinFailCount: 0, pinLockedUntil: null } })
      await writeAudit(tx, { action: 'company.pin_set', actor: null, company: { id: tenant.id, slug: tenant.slug }, ip: req.ip, summary: `${req.companyUser!.name} ${u.pinHash ? 'trocou' : 'criou'} o PIN de ${u.name} na empresa ${tenant.name}`, details: { userId: id, byUserId: req.companyUser!.id } })
    })
    res.json({ ok: true, ...(body.generate ? { pin } : {}) })
  })

  team.delete('/:id/pin', async (req, res) => {
    const tenant = req.tenant!
    const id = uuidParam(req.params.id)
    await db.$transaction(async (tx) => {
      const u = await tx.companyUser.findFirst({ where: { id, companyId: tenant.id } })
      if (!u) throw new HttpError(404, 'Conta não encontrada.', 'NOT_FOUND')
      assertCanTouch(req, u)
      await tx.companyUser.update({ where: { id }, data: { pinHash: null, pinSetAt: null, pinFailCount: 0, pinLockedUntil: null } })
      if (u.pinHash) await writeAudit(tx, { action: 'company.pin_removed', actor: null, company: { id: tenant.id, slug: tenant.slug }, ip: req.ip, summary: `${req.companyUser!.name} removeu o PIN de ${u.name} na empresa ${tenant.name}`, details: { userId: id, byUserId: req.companyUser!.id } })
    })
    res.json({ ok: true })
  })

  r.use('/team', team)
  return r
}
