/**
 * Resgate do prêmio da fidelidade, e o "desfazer".
 *
 * O prêmio vira um PAGAMENTO do tipo PRÊMIO (REWARD) na comanda. Por quê: o total da comanda e o "quanto falta pagar" já são calculados a partir
 * dos pagamentos aprovados (regra D3), então o desconto entra sem mudar nenhuma conta de dinheiro. O caixa e o "recebido" dos relatórios IGNORAM
 * esse tipo (desconto não é dinheiro que entrou); os relatórios mostram os prêmios à parte.
 *
 * Regras:
 *  - Quem aplica é o atendente, com a comanda EM COBRANÇA e ligada ao cartão do cliente (qualquer cartão da mesa; ele escolhe de quem) (o prêmio nunca sai sem alguém conferir a pessoa).
 *  - Precisa de saldo para os carimbos do programa; o resgate tira esses carimbos do livro (REDEEM, −N) na MESMA transação do pagamento.
 *  - O desconto é o valor do programa, limitado ao que ainda falta pagar. Um prêmio por comanda (o banco garante).
 *  - Se o desconto cobre tudo o que faltava, a comanda fecha na hora (e NÃO ganha carimbo: o prêmio não se paga sozinho).
 *  - Desfazer só enquanto a comanda ainda está em cobrança: cancela o pagamento PRÊMIO e devolve os carimbos (REVERSAL, +N).
 */
import type { Tx } from '../db.js'
import { HttpError } from './errors.js'
import { loadProgram, stampBalance, tabCardIds } from './loyalty.js'
import { brl } from './placeOrder.js'
import { loadTabTotals, settleIfPaid } from './tabs.js'

export type LoyaltyActor = { id: string; name: string }

const tabClosed = () => new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')

export async function redeemReward(
  tx: Tx, companyId: string,
  a: { tabId: string; idempotencyKey: string; actor: LoyaltyActor; features: readonly string[]; customerId?: string },
) {
  const prev = await tx.payment.findUnique({ where: { companyId_idempotencyKey: { companyId, idempotencyKey: a.idempotencyKey } } })
  if (prev) {
    if (prev.tabId !== a.tabId || prev.method !== 'REWARD') throw new HttpError(409, 'Esta tentativa já foi usada com outros dados. Atualize a tela.', 'IDEMPOTENCY_CONFLICT')
    return { payment: prev, replay: true, settled: false }
  }

  const program = await loadProgram(tx, companyId)
  if (!program || !program.active) throw new HttpError(409, 'O programa de fidelidade está desligado.', 'PROGRAM_OFF')
  const t = await loadTabTotals(tx, companyId, a.tabId)
  if (!t) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
  if (t.tab.status === 'PAID' || t.tab.status === 'CANCELED') throw tabClosed()
  if (t.tab.status !== 'PAYING') throw new HttpError(409, 'Inicie a cobrança da comanda antes de aplicar o prêmio.', 'NOT_PAYING')
  // Com vários cartões na comanda, o atendente diz de QUEM é o prêmio; sem dizer, vale o cartão principal (jeito antigo).
  const customerId = a.customerId ?? t.tab.customerId
  if (!customerId) throw new HttpError(409, 'Esta comanda não está ligada a um cartão de fidelidade.', 'NO_CUSTOMER')
  if (!(await tabCardIds(tx, companyId, a.tabId)).includes(customerId)) throw new HttpError(409, 'Este cartão não está ligado a esta comanda.', 'NO_CUSTOMER')
  const customer = await tx.loyaltyCustomer.findFirst({ where: { id: customerId, companyId }, select: { id: true, anonymizedAt: true } })
  if (!customer || customer.anonymizedAt) throw new HttpError(409, 'Esta comanda não está ligada a um cartão de fidelidade.', 'NO_CUSTOMER')
  if (await tx.payment.count({ where: { companyId, tabId: a.tabId, method: 'REWARD', status: 'APPROVED' } })) {
    throw new HttpError(409, 'Esta comanda já tem um prêmio aplicado.', 'ALREADY_REDEEMED')
  }

  const balance = await stampBalance(tx, companyId, customer.id)
  if (balance < program.stampsNeeded) {
    throw new HttpError(409, `O cliente tem ${balance} de ${program.stampsNeeded} carimbos. Ainda não dá para trocar.`, 'NOT_ENOUGH_STAMPS', { balance, needed: program.stampsNeeded })
  }

  // Cobrança aguardando na maquininha já "reserva" parte do saldo (mesma conta do pagamento manual).
  const pending = await tx.payment.aggregate({ where: { companyId, tabId: a.tabId, method: 'MP_POINT', status: 'PENDING' }, _sum: { amountCents: true } })
  const available = t.remainingCents - (pending._sum.amountCents ?? 0)
  const amountCents = Math.min(program.rewardCents, available)
  if (amountCents <= 0) throw new HttpError(409, `Não há valor a descontar: ${pending._sum.amountCents ? 'o que falta está aguardando na maquininha.' : 'a conta já está coberta.'}`, 'NOTHING_TO_DISCOUNT')

  const payment = await tx.payment.create({
    data: {
      companyId, tabId: a.tabId, method: 'REWARD', status: 'APPROVED', amountCents, idempotencyKey: a.idempotencyKey,
      note: `Prêmio: ${program.rewardLabel}`.slice(0, 200), createdByUserId: a.actor.id, approvedAt: new Date(),
    },
  })
  await tx.loyaltyLedger.create({
    data: {
      companyId, customerId: customer.id, kind: 'REDEEM', qty: -program.stampsNeeded, tabId: a.tabId, paymentId: payment.id,
      note: `${program.rewardLabel} (${brl(amountCents)} de desconto)`.slice(0, 200), createdByUserId: a.actor.id, createdByName: a.actor.name,
    },
  })
  return { payment, replay: false, settled: await settleIfPaid(tx, companyId, a.tabId, a.features) }
}

export async function undoReward(tx: Tx, companyId: string, a: { tabId: string; actor: LoyaltyActor; reason: string | null }) {
  const tab = await tx.tab.findFirst({ where: { id: a.tabId, companyId }, select: { status: true } })
  if (!tab) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
  if (tab.status === 'PAID' || tab.status === 'CANCELED') {
    throw new HttpError(409, tab.status === 'PAID' ? 'A comanda já foi paga: o prêmio não pode mais ser desfeito.' : 'A comanda já foi encerrada.', 'TAB_CLOSED')
  }
  const reward = await tx.payment.findFirst({ where: { companyId, tabId: a.tabId, method: 'REWARD', status: 'APPROVED' } })
  if (!reward) throw new HttpError(409, 'Esta comanda não tem prêmio aplicado.', 'NO_REWARD')
  const redeem = await tx.loyaltyLedger.findFirst({ where: { companyId, paymentId: reward.id, kind: 'REDEEM' } })
  if (!redeem) throw new HttpError(409, 'Não achei o resgate deste prêmio no livro. Fale com o suporte.', 'LEDGER_MISSING') // não deveria acontecer: os dois nascem juntos

  // O banco garante "aprovado ⇔ tem data de aprovação", então cancelar também limpa a data. O registro continua lá (D4).
  await tx.payment.updateMany({ where: { id: reward.id, companyId }, data: { status: 'CANCELED', approvedAt: null, note: 'Prêmio desfeito.' } })
  await tx.loyaltyLedger.create({
    data: {
      companyId, customerId: redeem.customerId, kind: 'REVERSAL', qty: -redeem.qty, tabId: a.tabId, paymentId: reward.id,
      note: (a.reason ? `Prêmio desfeito: ${a.reason}` : 'Prêmio desfeito').slice(0, 200), createdByUserId: a.actor.id, createdByName: a.actor.name,
    },
  })
  return { customerId: redeem.customerId, returned: -redeem.qty }
}
