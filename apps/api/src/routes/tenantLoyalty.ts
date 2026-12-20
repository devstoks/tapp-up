/**
 * Fidelidade por carimbos — o lado da EQUIPE (recurso "loyalty", opcional por empresa). As regras estão em lib/loyalty.ts e lib/loyaltyRedeem.ts.
 *
 * Como funciona (decisões para o dono entender o que está comprando):
 *  - O dono define o programa: quantos carimbos formam um prêmio, qual é o prêmio (texto), de quantos reais é o desconto e, se quiser, um consumo mínimo.
 *  - O cliente cria o cartão sozinho no celular (nome + WhatsApp + consentimento) e a comanda dele passa a valer carimbo quando for paga.
 *  - O atendente troca os carimbos por desconto na hora de cobrar ("Aplicar prêmio"), e pode desfazer enquanto a comanda ainda está em cobrança.
 *  - QUEM FAZ O QUÊ: dono muda o programa, corrige carimbos (com motivo) e apaga clientes (LGPD). Atendente procura clientes, liga o cartão à
 *    comanda, aplica/desfaz prêmio e libera aparelho novo. Todo lançamento do livro guarda quem fez.
 *  - Mudar as regras do programa NÃO mexe nos carimbos que o cliente já tem.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requireManager } from '../lib/access.js'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { CLAIM_WINDOW_MS, CONSENT_VERSION, MAX_ADJUST_QTY, anonymizeCustomer, formatPhone, loadProgram, phoneSchema, programDto, stampBalance, stampBalances, tabCardIds } from '../lib/loyalty.js'
import { loadMembers } from '../lib/members.js'
import { nameKey } from '../lib/memberKeys.js'
import { redeemReward, undoReward } from '../lib/loyaltyRedeem.js'
import { lockCompany, lockTableOfTab } from '../lib/storageUsage.js'
import { requireFeature } from '../lib/tenant.js'
import type { Ctx } from '../app.js'

const programSchema = z.object({
  active: z.boolean(),
  stampsNeeded: z.number({ error: 'Informe quantos carimbos formam um prêmio.' }).int('Os carimbos precisam ser um número inteiro.').min(2, 'O prêmio precisa de pelo menos 2 carimbos.').max(50, 'No máximo 50 carimbos por prêmio.'),
  rewardLabel: z.string().trim().min(1, 'Escreva o que o cliente ganha (ex.: Café grátis).').max(60, 'O prêmio pode ter até 60 letras.')
    .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), 'Texto inválido.'),
  rewardCents: z.number({ error: 'Informe o valor do desconto.' }).int('O desconto precisa estar em centavos inteiros.').min(1, 'O desconto precisa ser maior que zero.').max(1_000_000, 'Desconto alto demais.'),
  minPurchaseCents: z.number().int('O valor mínimo precisa estar em centavos inteiros.').min(0, 'O valor mínimo não pode ser negativo.').max(1_000_000, 'Valor mínimo alto demais.').default(0),
})
const adjustSchema = z.object({
  qty: z.number({ error: 'Informe quantos carimbos.' }).int('Os carimbos precisam ser um número inteiro.').min(-MAX_ADJUST_QTY).max(MAX_ADJUST_QTY).refine((n) => n !== 0, 'Informe um número diferente de zero.'),
  note: z.string().trim().min(1, 'Escreva o motivo da correção.').max(200, 'O motivo pode ter até 200 letras.'),
})
const listSchema = z.object({
  q: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  /** "recent": os que entraram por último primeiro (painel lateral do painel). O padrão segue por nome, como a tela Clientes sempre mostrou. */
  sort: z.enum(['name', 'recent']).default('name'),
  /** Situação do cartão: pronto para trocar, em andamento (tem carimbo, ainda não completou) ou sem carimbo. Vale só com programa criado. */
  filter: z.enum(['ready', 'progress', 'none']).optional(),
})

export function tenantLoyaltyRoutes({ db, events }: Ctx) {
  const r = Router()
  r.use('/loyalty', requireFeature('loyalty'))
  r.use('/tabs/:id/loyalty', requireFeature('loyalty'))
  const notify = (companyId: string, extra: Record<string, unknown> = {}) => events.publish(companyId, { type: 'loyalty.updated', ...extra })

  // ───────────── Programa ─────────────
  r.get('/loyalty/program', async (req, res) => {
    const p = await loadProgram(db, req.tenant!.id)
    res.setHeader('Cache-Control', 'no-store')
    res.json({ program: p ? programDto(p) : null })
  })

  r.put('/loyalty/program', async (req, res) => {
    const companyId = req.tenant!.id
    const body = parse(programSchema, req.body)
    const p = await db.loyaltyProgram.upsert({ where: { companyId }, create: { companyId, ...body }, update: body })
    notify(companyId)
    res.json({ program: programDto(p) })
  })

  // ───────────── Clientes ─────────────
  const customerRow = (c: { id: string; name: string; phone: string | null; createdAt: Date }, stamps: number, lastStampAt: Date | null) => ({
    id: c.id, name: c.name, phone: c.phone ? formatPhone(c.phone) : null, createdAt: c.createdAt, stamps, lastStampAt,
  })

  r.get('/loyalty/customers', async (req, res) => {
    const companyId = req.tenant!.id
    const { q, limit, offset, sort, filter } = parse(listSchema, req.query)
    const digits = q ? q.replace(/\D/g, '') : ''
    const where = {
      companyId, anonymizedAt: null,
      ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : [])] } : {}),
    }
    const program = await loadProgram(db, companyId)
    const since = new Date(Date.now() - 30 * 24 * 3600e3)
    // Saldo de carimbos de TODOS os clientes (soma do histórico, como sempre): dá os totais por situação e o filtro da lista.
    const needed = program?.stampsNeeded ?? 0
    const balanceRows = program
      ? await db.$queryRaw<{ id: string; bal: number }[]>`
          SELECT c.id::text AS id, COALESCE(sum(l.qty), 0)::int AS bal
          FROM loyalty_customers c LEFT JOIN loyalty_ledger l ON l."customerId" = c.id AND l."companyId" = c."companyId"
          WHERE c."companyId" = ${companyId}::uuid AND c."anonymizedAt" IS NULL
          GROUP BY c.id`
      : []
    const situation = (bal: number) => (bal >= needed ? 'ready' : bal > 0 ? 'progress' : 'none')
    const counts = { ready: 0, progress: 0, none: 0 }
    for (const b of balanceRows) counts[situation(b.bal)] += 1
    const filtered = program && filter ? { id: { in: balanceRows.filter((b) => situation(b.bal) === filter).map((b) => b.id) } } : {}
    const listWhere = { ...where, ...filtered }
    const [rows, total, customers, stamps30, redeems30] = await Promise.all([
      db.loyaltyCustomer.findMany({ where: listWhere, orderBy: sort === 'recent' ? [{ createdAt: 'desc' }, { id: 'desc' }] : [{ name: 'asc' }, { createdAt: 'asc' }], take: limit, skip: offset, select: { id: true, name: true, phone: true, createdAt: true } }),
      db.loyaltyCustomer.count({ where: listWhere }),
      db.loyaltyCustomer.count({ where: { companyId, anonymizedAt: null } }),
      db.loyaltyLedger.count({ where: { companyId, kind: 'STAMP', createdAt: { gte: since } } }),
      db.loyaltyLedger.count({ where: { companyId, kind: 'REDEEM', createdAt: { gte: since } } }),
    ])
    const ids = rows.map((c) => c.id)
    const [balances, lastStamps] = await Promise.all([
      stampBalances(db, companyId, ids),
      ids.length ? db.loyaltyLedger.groupBy({ by: ['customerId'], where: { companyId, customerId: { in: ids }, kind: 'STAMP' }, _max: { createdAt: true } }) : Promise.resolve([]),
    ])
    const lastBy = new Map(lastStamps.map((g) => [g.customerId, g._max.createdAt]))
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      customers: rows.map((c) => customerRow(c, balances.get(c.id) ?? 0, lastBy.get(c.id) ?? null)),
      total,
      summary: { customers, stampsLast30Days: stamps30, rewardsLast30Days: redeems30, readyForReward: counts.ready, inProgress: counts.progress, withoutStamps: counts.none, newLast30Days: await db.loyaltyCustomer.count({ where: { companyId, anonymizedAt: null, createdAt: { gte: since } } }) },
      program: program ? programDto(program) : null,
    })
  })

  r.get('/loyalty/customers/:id', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const c = await db.loyaltyCustomer.findFirst({ where: { id, companyId, anonymizedAt: null } })
    if (!c) throw new HttpError(404, 'Cliente não encontrado.', 'NOT_FOUND')
    const [stamps, ledger, program] = await Promise.all([
      stampBalance(db, companyId, id),
      db.loyaltyLedger.findMany({
        where: { companyId, customerId: id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100,
        select: { id: true, kind: true, qty: true, note: true, createdByName: true, createdAt: true, tab: { select: { table: { select: { number: true } } } } },
      }),
      loadProgram(db, companyId),
    ])
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      customer: { id: c.id, name: c.name, phone: c.phone ? formatPhone(c.phone) : null, createdAt: c.createdAt, consentAt: c.consentAt, consentVersion: c.consentVersion, stamps, hasDevice: !!c.tokenHash, claimOpenUntil: c.claimUntil && c.claimUntil > new Date() ? c.claimUntil : null },
      ledger: ledger.map((l) => ({ id: l.id, kind: l.kind, qty: l.qty, note: l.note, by: l.createdByName, createdAt: l.createdAt, tableNumber: l.tab?.table.number ?? null })),
      program: program ? programDto(program) : null,
    })
  })

  /** Correção do dono (contou errado, presente da casa). Exige motivo e nunca deixa o saldo ficar negativo. */
  r.post('/loyalty/customers/:id/adjust', requireManager, async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const body = parse(adjustSchema, req.body)
    const user = req.companyUser!
    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const c = await tx.loyaltyCustomer.findFirst({ where: { id, companyId, anonymizedAt: null }, select: { id: true } })
      if (!c) throw new HttpError(404, 'Cliente não encontrado.', 'NOT_FOUND')
      const balance = await stampBalance(tx, companyId, id)
      if (balance + body.qty < 0) throw new HttpError(409, `O cliente tem ${balance} carimbo${balance === 1 ? '' : 's'}: não dá para tirar ${-body.qty}.`, 'INSUFFICIENT', { balance })
      await tx.loyaltyLedger.create({ data: { companyId, customerId: id, kind: 'ADJUST', qty: body.qty, note: body.note, createdByUserId: user.id, createdByName: user.name } })
      return { stamps: balance + body.qty }
    })
    notify(companyId, { customerId: id })
    res.status(201).json(out)
  })

  /**
   * "Liberar aparelho novo": o cliente trocou de celular (ou limpou o navegador) e não vê mais o cartão. O atendente confere a pessoa e libera;
   * nos próximos 30 minutos, quem refizer o cartão com aquele WhatsApp recebe acesso. Antes disso, digitar o número não mostra nada.
   */
  r.post('/loyalty/customers/:id/unlock', async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const until = new Date(Date.now() + CLAIM_WINDOW_MS)
    const done = await db.loyaltyCustomer.updateMany({ where: { id, companyId, anonymizedAt: null }, data: { claimUntil: until } })
    if (done.count !== 1) throw new HttpError(404, 'Cliente não encontrado.', 'NOT_FOUND')
    res.json({ ok: true, claimOpenUntil: until })
  })

  /** LGPD: apaga nome e telefone do cliente. Os carimbos continuam no livro, sem ligação com ninguém. Não tem volta. */
  r.delete('/loyalty/customers/:id', requireManager, async (req, res) => {
    const companyId = req.tenant!.id
    const id = uuidParam(req.params.id)
    const done = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      return anonymizeCustomer(tx, companyId, id)
    })
    if (!done) throw new HttpError(404, 'Cliente não encontrado.', 'NOT_FOUND')
    notify(companyId, { customerId: id })
    res.json({ ok: true })
  })

  // ───────────── Na comanda ─────────────
  const blockIfRewardOrClosed = async (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], companyId: string, tabId: string) => {
    const tab = await tx.tab.findFirst({ where: { id: tabId, companyId }, select: { status: true, customerId: true } })
    if (!tab) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
    if (tab.status === 'PAID' || tab.status === 'CANCELED') throw new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')
    if (await tx.payment.count({ where: { companyId, tabId, method: 'REWARD', status: 'APPROVED' } })) {
      throw new HttpError(409, 'Esta comanda já tem um prêmio aplicado. Desfaça o prêmio antes de trocar o cartão.', 'HAS_REWARD')
    }
    return tab
  }

  /**
   * O atendente liga um cartão a uma PESSOA da mesa (`memberKey`), ou à comanda toda (sem `memberKey`, jeito antigo).
   * O cartão pode ser um que já existe (`customerId`) ou um novo, criado agora no balcão (`newCustomer`: nome, WhatsApp e a confirmação de que a
   * pessoa concordou em guardar esses dados). Cada cartão fica em UMA pessoa por comanda; trocar o cartão de uma pessoa é permitido.
   */
  const linkSchema = z.object({
    memberKey: z.string().trim().min(1).max(80).optional(),
    customerId: z.string().uuid('Escolha um cliente.').optional(),
    newCustomer: z.object({
      name: z.string().trim().min(1, 'Informe o nome.').max(60, 'O nome pode ter até 60 letras.').refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'Nome inválido.'),
      phone: phoneSchema,
      consent: z.literal(true, { error: 'Confirme que a pessoa concordou em guardar o nome e o WhatsApp.' }),
    }).optional(),
  }).refine((b) => (b.customerId != null) !== (b.newCustomer != null), { message: 'Escolha um cartão que já existe ou preencha os dados do novo.' })

  r.post('/tabs/:id/loyalty/link', async (req, res) => {
    const companyId = req.tenant!.id
    const tabId = uuidParam(req.params.id)
    const body = parse(linkSchema, req.body)
    const user = req.companyUser!
    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, tabId) // e a mesa (v30)
      await blockIfRewardOrClosed(tx, companyId, tabId)

      let member: { key: string; name: string } | null = null
      if (body.memberKey) {
        const found = (await loadMembers(tx, companyId, tabId, req.tenant!.features))?.members.find((m) => m.key === body.memberKey)
        if (!found) throw new HttpError(404, 'Esta pessoa não está mais na comanda. Atualize a tela.', 'MEMBER_NOT_FOUND')
        member = { key: found.key, name: found.name }
      }

      let customerId = body.customerId ?? null
      let created = false
      if (customerId) {
        const c = await tx.loyaltyCustomer.findFirst({ where: { id: customerId, companyId, anonymizedAt: null }, select: { id: true } })
        if (!c) throw new HttpError(404, 'Cliente não encontrado.', 'NOT_FOUND')
      } else {
        const n = body.newCustomer!
        const same = await tx.loyaltyCustomer.findFirst({ where: { companyId, phone: n.phone }, select: { id: true, anonymizedAt: true } })
        if (same && !same.anonymizedAt) customerId = same.id // o número já tem cartão: liga o que existe, sem criar outro
        else if (same) throw new HttpError(409, 'Este número pertence a um cartão apagado a pedido do cliente. Use outro número.', 'PHONE_ERASED')
        else {
          const c = await tx.loyaltyCustomer.create({ data: { companyId, name: n.name, phone: n.phone, consentVersion: `balcao-${CONSENT_VERSION}` }, select: { id: true } })
          customerId = c.id
          created = true
        }
      }

      if (!member) {
        // Jeito antigo: o cartão vira o principal da comanda.
        await tx.tab.update({ where: { id_companyId: { id: tabId, companyId } }, data: { customerId } })
        return { customerId, created }
      }

      const elsewhere = await tx.tabMemberCard.findFirst({ where: { companyId, tabId, customerId, NOT: { memberKey: member.key } }, select: { memberName: true } })
      if (elsewhere) throw new HttpError(409, `Este cartão já está com ${elsewhere.memberName} nesta comanda.`, 'CARD_ALREADY_ON_TAB')
      await tx.tabMemberCard.upsert({
        where: { companyId_tabId_memberKey: { companyId, tabId, memberKey: member.key } },
        create: { companyId, tabId, memberKey: member.key, memberName: member.name.slice(0, 60), customerId, createdByName: user.name },
        update: { customerId, memberName: member.name.slice(0, 60), createdByName: user.name },
      })
      return { customerId, created }
    })
    notify(companyId, { tabId })
    res.status(out.created ? 201 : 200).json({ ok: true, customerId: out.customerId, created: out.created })
  })

  /** Tira o cartão de uma pessoa (`?memberKey=`) ou, sem isso, o cartão principal da comanda. Os carimbos já dados não mudam. */
  r.delete('/tabs/:id/loyalty/link', async (req, res) => {
    const companyId = req.tenant!.id
    const tabId = uuidParam(req.params.id)
    const { memberKey } = parse(z.object({ memberKey: z.string().trim().min(1).max(80).optional() }), req.query)
    await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, tabId) // e a mesa (v30)
      const tab = await blockIfRewardOrClosed(tx, companyId, tabId)
      if (!memberKey) {
        await tx.tab.update({ where: { id_companyId: { id: tabId, companyId } }, data: { customerId: null } })
        if (tab.customerId) await tx.tabMemberCard.deleteMany({ where: { companyId, tabId, customerId: tab.customerId } })
        return
      }
      const shown = (await loadMembers(tx, companyId, tabId, req.tenant!.features))?.members.find((m) => m.key === memberKey)?.card
      await tx.tabMemberCard.deleteMany({ where: { companyId, tabId, memberKey } })
      const cid = shown?.customerId
      if (cid && tab.customerId === cid) await tx.tab.update({ where: { id_companyId: { id: tabId, companyId } }, data: { customerId: null } })
    })
    notify(companyId, { tabId })
    res.json({ ok: true })
  })

  r.post('/tabs/:id/loyalty/redeem', async (req, res) => {
    const companyId = req.tenant!.id
    const tabId = uuidParam(req.params.id)
    const { idempotencyKey, customerId } = parse(z.object({ idempotencyKey: z.string().uuid(), customerId: z.string().uuid().optional() }), req.body)
    const user = req.companyUser!
    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, tabId) // e a mesa (v30)
      return redeemReward(tx, companyId, { tabId, idempotencyKey, customerId, actor: { id: user.id, name: user.name }, features: req.tenant!.features })
    })
    if (!out.replay) {
      events.publish(companyId, { type: 'payment.created', tabId, paymentId: out.payment.id, method: 'REWARD', amountCents: out.payment.amountCents })
      notify(companyId, { tabId })
    }
    if (out.settled) events.publish(companyId, { type: 'tab.paid', tabId })
    res.status(out.replay ? 200 : 201).json({ replay: out.replay, tabSettled: out.settled, payment: { id: out.payment.id, method: out.payment.method, amountCents: out.payment.amountCents } })
  })

  r.post('/tabs/:id/loyalty/undo', async (req, res) => {
    const companyId = req.tenant!.id
    const tabId = uuidParam(req.params.id)
    const { reason } = parse(z.object({ reason: z.string().trim().max(150, 'Motivo: no máximo 150 letras.').optional() }), req.body ?? {})
    const user = req.companyUser!
    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, tabId) // e a mesa (v30)
      return undoReward(tx, companyId, { tabId, actor: { id: user.id, name: user.name }, reason: reason || null })
    })
    events.publish(companyId, { type: 'payment.updated', tabId, status: 'CANCELED' })
    notify(companyId, { tabId, customerId: out.customerId })
    res.json({ ok: true, returned: out.returned })
  })

  return r
}
