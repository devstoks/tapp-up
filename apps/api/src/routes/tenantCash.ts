/**
 * Caixa: o fechamento do turno, que confere o dinheiro contado com o que o sistema registrou.
 *
 * Como funciona (decisões para o dono entender o que está comprando):
 *  - TURNO = tudo que foi pago (pagamentos APROVADOS) depois do último fechamento. Fechar começa um turno novo; não há "abrir caixa".
 *  - CONTAGEM CEGA: quem fecha (atendente ou dono) conta e digita quanto tem em cada forma de pagamento SEM ver o esperado.
 *    O atendente só vê quanto ficou de diferença depois de confirmar; confirmado, não dá para refazer a contagem.
 *    O dono vê o esperado na tela do caixa (ele confere, não precisa ser cego).
 *  - O fechamento é um carimbo: guarda esperado, contado e diferença daquele instante e não muda mais (o banco impede UPDATE/DELETE).
 *    Por isso, pagamento de turno já fechado não pode mais ser cancelado (ver tenantPayments).
 *  - Diferença em qualquer forma de pagamento exige uma observação (quebra de caixa precisa de explicação escrita).
 *  - `lastClosingId` na requisição é a trava contra duas pessoas fechando ao mesmo tempo (ou clique duplo):
 *    quem chega com a tela desatualizada recebe 409 e a tela se atualiza.
 *  - `lockCompany` serializa fechamento e pagamentos: nenhum pagamento "escapa" para o meio entre contar e carimbar.
 */
import { Router } from 'express'
import { z } from 'zod'
import { whoIs } from '../lib/access.js'
import { HttpError, parse } from '../lib/errors.js'
import { lockCompany } from '../lib/storageUsage.js'
import { brl } from '../lib/placeOrder.js'
import type { Ctx } from '../app.js'

export const CASH_METHODS = ['CASH', 'PIX', 'CARD', 'MP_POINT', 'OTHER'] as const
type CashMethod = (typeof CASH_METHODS)[number]
const METHOD_LABEL: Record<CashMethod, string> = { CASH: 'Dinheiro', PIX: 'Pix', CARD: 'Cartão', MP_POINT: 'Maquininha Mercado Pago', OTHER: 'Outro' }
const MAX_COUNTED_CENTS = 100_000_000 // R$ 1 milhão por forma de pagamento: protege a soma (cabe em inteiro de 32 bits) e pega dedo errado

const closeSchema = z.object({
  lastClosingId: z.string().uuid().nullable(),
  counted: z.record(z.string(), z.number().int().min(0).max(MAX_COUNTED_CENTS)),
  note: z.string().trim().max(500).optional(),
})

type Totals = Partial<Record<CashMethod, number>>
const sum = (t: Totals) => CASH_METHODS.reduce((s, m) => s + (t[m] ?? 0), 0)

const closingDto = (c: {
  id: string; closedAt: Date; periodStart: Date | null; closedByName: string; expected: unknown; counted: unknown; differences: unknown
  expectedTotalCents: number; countedTotalCents: number; differenceCents: number; note: string | null
}) => ({
  id: c.id, closedAt: c.closedAt, periodStart: c.periodStart, closedByName: c.closedByName,
  expected: c.expected as Totals, counted: c.counted as Totals, differences: c.differences as Totals,
  expectedTotalCents: c.expectedTotalCents, countedTotalCents: c.countedTotalCents, differenceCents: c.differenceCents, note: c.note,
})

export function tenantCashRoutes({ db }: Ctx) {
  const r = Router()

  // Turno em andamento. Staff NÃO recebe os valores esperados (contagem cega); o dono recebe.
  r.get('/cash/current', async (req, res) => {
    const companyId = req.tenant!.id
    const who = whoIs(req.companyUser!)
    const isOwner = who === 'OWNER' || who === 'MANAGER' // dono e gerente veem o esperado; o resto conta às cegas
    const last = await db.cashClosing.findFirst({ where: { companyId }, orderBy: { closedAt: 'desc' }, select: { id: true, closedAt: true } })
    const since = last?.closedAt
    // Prêmio da fidelidade (REWARD) é desconto, não dinheiro: nunca entra na conta do caixa.
    // Pagamentos do modo demonstração (dados de mentira) nunca entram na contagem do caixa.
    const where = { companyId, status: 'APPROVED' as const, method: { not: 'REWARD' as const }, tab: { isDemo: false }, ...(since ? { approvedAt: { gt: since } } : { approvedAt: { not: null } }) }
    const [groups, span, openTabs] = await Promise.all([
      db.payment.groupBy({ by: ['method'], where, _sum: { amountCents: true }, _count: true }),
      db.payment.aggregate({ where, _min: { approvedAt: true }, _max: { approvedAt: true } }),
      db.tab.count({ where: { companyId, status: { in: ['OPEN', 'BILL_REQUESTED', 'PAYING'] } } }),
    ])
    const byMethod = new Map(groups.map((g) => [g.method as CashMethod, g]))
    const methods = CASH_METHODS.map((m) => {
      const g = byMethod.get(m)
      return { method: m, label: METHOD_LABEL[m], payments: g?._count ?? 0, ...(isOwner ? { expectedCents: g?._sum.amountCents ?? 0 } : {}) }
    })
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      shift: {
        since: since ?? null, lastClosingId: last?.id ?? null,
        firstPaymentAt: span._min.approvedAt, lastPaymentAt: span._max.approvedAt,
        payments: groups.reduce((s, g) => s + g._count, 0), openTabs, methods,
        ...(isOwner ? { expectedTotalCents: methods.reduce((s, m) => s + (m.expectedCents ?? 0), 0) } : {}),
      },
      blind: !isOwner,
    })
  })

  // Fechar o turno.
  r.post('/cash/closings', async (req, res) => {
    const companyId = req.tenant!.id
    const user = req.companyUser!
    const body = parse(closeSchema, req.body)

    const unknown = Object.keys(body.counted).filter((k) => !(CASH_METHODS as readonly string[]).includes(k))
    if (unknown.length) throw new HttpError(400, 'Forma de pagamento desconhecida na contagem.', 'BAD_METHOD')
    const counted: Totals = {}
    for (const m of CASH_METHODS) { const v = body.counted[m]; if (v !== undefined) counted[m] = v }

    const closing = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const last = await tx.cashClosing.findFirst({ where: { companyId }, orderBy: { closedAt: 'desc' }, select: { id: true, closedAt: true } })
      if ((last?.id ?? null) !== body.lastClosingId) throw new HttpError(409, 'O caixa já foi fechado por outra pessoa. A tela foi atualizada.', 'SHIFT_CHANGED')

      const since = last?.closedAt
      const groups = await tx.payment.groupBy({
        by: ['method'], _sum: { amountCents: true },
        where: { companyId, status: 'APPROVED', method: { not: 'REWARD' }, tab: { isDemo: false }, ...(since ? { approvedAt: { gt: since } } : { approvedAt: { not: null } }) },
      })
      if (groups.length === 0) throw new HttpError(409, 'Não houve pagamentos desde o último fechamento.', 'NOTHING_TO_CLOSE')

      const expected: Totals = {}
      for (const g of groups) expected[g.method as CashMethod] = g._sum.amountCents ?? 0
      // Quem tem esperado precisa ter contagem explícita (esquecer de preencher não pode virar "faltou tudo" sem querer).
      for (const m of CASH_METHODS) {
        if ((expected[m] ?? 0) > 0 && counted[m] === undefined) throw new HttpError(400, `Informe quanto foi contado em ${METHOD_LABEL[m]} (pode ser zero).`, 'COUNT_MISSING')
      }
      // Só entram no carimbo as formas de pagamento que tiveram esperado ou contagem; as demais ficam de fora (não poluem o histórico).
      const exp: Totals = {}, cnt: Totals = {}, differences: Totals = {}
      for (const m of CASH_METHODS) {
        if (expected[m] === undefined && counted[m] === undefined) continue
        exp[m] = expected[m] ?? 0
        cnt[m] = counted[m] ?? 0
        differences[m] = cnt[m] - exp[m]
      }
      const expectedTotalCents = sum(exp), countedTotalCents = sum(cnt)
      const differenceCents = countedTotalCents - expectedTotalCents

      const note = body.note && body.note.length > 0 ? body.note : null
      if (CASH_METHODS.some((m) => (differences[m] ?? 0) !== 0) && !note) {
        throw new HttpError(400, 'Há diferença na contagem. Escreva uma observação explicando o que aconteceu.', 'NOTE_REQUIRED')
      }

      return tx.cashClosing.create({
        data: {
          companyId, closedAt: new Date(), periodStart: since ?? null, closedByUserId: user.id, closedByName: user.name,
          expected: exp, counted: cnt, differences, expectedTotalCents, countedTotalCents, differenceCents, note,
        },
      })
    })
    const diffs = Object.values(closing.differences as Totals)
    const message = diffs.every((v) => v === 0) ? 'Caixa fechado: tudo certo.'
      : closing.differenceCents < 0 ? `Caixa fechado. Faltam ${brl(-closing.differenceCents)}.`
      : closing.differenceCents > 0 ? `Caixa fechado. Sobram ${brl(closing.differenceCents)}.`
      : 'Caixa fechado. O total bate, mas há diferença entre formas de pagamento.'
    res.status(201).json({ closing: closingDto(closing), message })
  })

  // Histórico: só o dono.
  r.get('/cash/closings', async (req, res) => {
    const rows = await db.cashClosing.findMany({ where: { companyId: req.tenant!.id }, orderBy: { closedAt: 'desc' }, take: 60 })
    res.setHeader('Cache-Control', 'no-store')
    res.json({ closings: rows.map(closingDto) })
  })

  return r
}
