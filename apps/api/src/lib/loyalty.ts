/**
 * Fidelidade por carimbos: as regras que não dependem de rota (telefone, saldo, carimbo automático, cartão do cliente).
 *
 * Ideia central (a mesma do estoque e do caixa): NÃO existe "saldo guardado". O saldo de carimbos de um cliente é a SOMA do livro
 * (`loyalty_ledger`), que só recebe lançamentos novos. Todo carimbo tem a comanda que o originou; todo resgate, o pagamento PRÊMIO.
 *
 *   carimbo (STAMP) ........ +1  a comanda ligada ao cartão foi paga
 *   resgate (REDEEM) ....... −N  os carimbos viraram um desconto (pagamento do tipo PRÊMIO na comanda)
 *   estorno (REVERSAL) ..... +N  o prêmio foi desfeito antes de a comanda ser paga
 *   ajuste (ADJUST) ........ ±   correção do dono, com motivo escrito
 *
 * REGRAS DO CARIMBO (decisões que o dono precisa conhecer):
 *  - Só ganha carimbo a comanda LIGADA a um cartão, e só quando fica PAGA (regra D3: pagamentos aprovados cobrem o total).
 *  - Um carimbo por comanda, e no máximo um por cliente por DIA (fuso de São Paulo): abrir três comandas no mesmo dia não rende três carimbos.
 *  - Se o programa define um consumo mínimo, a comanda abaixo dele não vale carimbo (a taxa de serviço não conta para o mínimo).
 *  - A comanda em que o prêmio foi usado NÃO ganha carimbo (senão o prêmio se pagaria sozinho).
 *
 * IDENTIDADE E PRIVACIDADE (LGPD): o cartão é identificado pelo WhatsApp, com o consentimento registrado. Não verificamos o número
 * (não há envio de código), então o sistema NUNCA mostra o saldo a quem apenas digita um número: o saldo só aparece no aparelho que
 * criou o cartão (um "crachá" aleatório guardado no celular; no banco fica só o hash). Quem digita um número que já tem cartão apenas
 * liga a comanda a ele (o dono do número ganha o carimbo) e não descobre nada. Resgatar o prêmio exige o atendente.
 */
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { Db, Tx } from '../db.js'
import { HttpError } from './errors.js'
import { deviceMemberKey } from './memberKeys.js'
import { REPORT_TZ, todayLocal } from './reports.js'

type Q = Db | Tx

/** Versão do texto de consentimento que a tela mostra. Mudou o texto? Mude aqui: fica registrado qual versão cada cliente aceitou. */
export const CONSENT_VERSION = 'v1-2026-12'
export const CUSTOMER_COOKIE = 'mc_cust'
/** Depois que o atendente "libera um aparelho novo", o cliente tem este tempo para refazer o cartão no celular novo. */
export const CLAIM_WINDOW_MS = 30 * 60e3
export const MAX_ADJUST_QTY = 1000

// ───────────── Crachá do celular (cookie) ─────────────
export const newCustomerToken = () => randomBytes(24).toString('base64url')
export const hashCustomerToken = (token: string) => createHash('sha256').update(token).digest('hex')
export const validCustomerToken = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{32}$/.test(v)

// ───────────── Telefone ─────────────
/**
 * WhatsApp brasileiro: 11 dígitos (DDD + 9 + 8 dígitos). Aceita "(21) 98765-4321", "+55 21 98765-4321" etc. e devolve só os dígitos.
 * Recusa o que não for celular com DDD: um número errado ganharia o carimbo da pessoa errada.
 */
export function normalizePhone(input: string): string | null {
  let d = input.replace(/\D/g, '')
  if (d.length === 13 && d.startsWith('55')) d = d.slice(2)
  if (d.length !== 11) return null
  const ddd = Number(d.slice(0, 2))
  if (ddd < 11 || d[1] === '0') return null
  if (d[2] !== '9') return null
  return d
}
export const phoneSchema = z
  .string({ error: 'Informe o seu WhatsApp.' })
  .max(30, 'WhatsApp inválido.')
  .refine((v) => normalizePhone(v) !== null, 'Informe o WhatsApp com DDD, por exemplo (21) 98765-4321.')
  .transform((v) => normalizePhone(v) as string)

/** "(21) 98765-4321". Só para a equipe e para o próprio cliente. */
export const formatPhone = (p: string) => `(${p.slice(0, 2)}) ${p.slice(2, 7)}-${p.slice(7)}`

// ───────────── Programa e saldos ─────────────
export async function loadProgram(q: Q, companyId: string) {
  return q.loyaltyProgram.findUnique({ where: { companyId } })
}
export const programDto = (p: { active: boolean; stampsNeeded: number; rewardLabel: string; rewardCents: number; minPurchaseCents: number }) => ({
  active: p.active, stampsNeeded: p.stampsNeeded, rewardLabel: p.rewardLabel, rewardCents: p.rewardCents, minPurchaseCents: p.minPurchaseCents,
})

/** Saldo de carimbos de cada cliente listado. Quem não tem lançamento fica fora do mapa: saldo 0. */
export async function stampBalances(q: Q, companyId: string, customerIds: string[]): Promise<Map<string, number>> {
  if (customerIds.length === 0) return new Map()
  const groups = await q.loyaltyLedger.groupBy({ by: ['customerId'], where: { companyId, customerId: { in: customerIds } }, _sum: { qty: true } })
  return new Map(groups.map((g) => [g.customerId, g._sum.qty ?? 0]))
}
export async function stampBalance(q: Q, companyId: string, customerId: string): Promise<number> {
  return (await stampBalances(q, companyId, [customerId])).get(customerId) ?? 0
}

/** O cartão como o CLIENTE vê no celular dele (nunca devolve o telefone inteiro: ele já sabe o próprio número). */
export async function cardForToken(q: Q, companyId: string, token: string | null) {
  if (!token) return null
  const c = await q.loyaltyCustomer.findFirst({ where: { companyId, tokenHash: hashCustomerToken(token), anonymizedAt: null }, select: { id: true, name: true } })
  if (!c) return null
  return { id: c.id, name: c.name, stamps: await stampBalance(q, companyId, c.id) }
}

// ───────────── Cartões da comanda ─────────────
/**
 * Todos os cartões ligados à comanda: o "principal" (`tabs.customerId`, o que o cliente liga pelo celular ou o balcão liga sem dizer a pessoa)
 * e os cartões POR PESSOA (`tab_member_cards`, que o atendente liga a cada pessoa da mesa). Sem repetição, cartão apagado (LGPD) fora.
 */
export async function tabCardIds(q: Q, companyId: string, tabId: string): Promise<string[]> {
  const tab = await q.tab.findFirst({ where: { id: tabId, companyId }, select: { customerId: true, memberCards: { select: { customerId: true }, orderBy: { createdAt: 'asc' } } } })
  if (!tab) return []
  const ids = [...(tab.customerId ? [tab.customerId] : []), ...tab.memberCards.map((m) => m.customerId)]
  return [...new Set(ids)]
}

/**
 * Registra o cartão que o celular acabou de ligar como o cartão DA PESSOA dona do celular (nome dela na mesa), para a equipe ver "quem é quem".
 * Só cria se a pessoa ainda não tem cartão e o cartão ainda não está com outra pessoa; nunca troca um cartão que já está lá.
 */
async function rememberDeviceCard(tx: Tx, companyId: string, tabId: string, device: { id: string; name: string | null; label?: string } | undefined, customerId: string) {
  if (!device) return
  const memberKey = deviceMemberKey(device)
  const taken = await tx.tabMemberCard.findFirst({ where: { companyId, tabId, OR: [{ memberKey }, { customerId }] }, select: { id: true } })
  if (taken) return
  await tx.tabMemberCard.create({ data: { companyId, tabId, memberKey, memberName: (device.name ?? device.label ?? 'Cliente').slice(0, 60), customerId, createdByName: 'Cliente (celular)' } })
}

// ───────────── Carimbo automático ─────────────
export type StampResult =
  | { stamped: true; customerId: string; customerIds: string[] }
  | { stamped: false; reason: 'NOT_PAID' | 'FEATURE_OFF' | 'NO_CUSTOMER' | 'NO_PROGRAM' | 'USED_REWARD' | 'BELOW_MIN' | 'ALREADY_TODAY' | 'DUPLICATE' | 'ERROR' }

/**
 * Dá o carimbo da comanda PAGA a CADA cartão ligado a ela (o principal e os das pessoas da mesa), se cada um tiver direito.
 * Chamar DENTRO da transação que fechou a comanda, com `lockCompany` ativo: ou a comanda fecha E os carimbos entram, ou nenhum.
 * Repetir a chamada é seguro (o banco permite um carimbo por comanda E por cliente).
 * Nunca lança erro por "não ter direito": devolve o motivo (a comanda já foi paga e isso não pode falhar por causa do cartão).
 * Devolve `stamped: true` se ALGUM cartão ganhou carimbo (`customerIds` lista todos); senão, o motivo do primeiro cartão.
 */
export async function awardStampIfEligible(tx: Tx, companyId: string, tabId: string, features: readonly string[]): Promise<StampResult> {
  if (!features.includes('loyalty')) return { stamped: false, reason: 'FEATURE_OFF' }
  const tab = await tx.tab.findFirst({
    where: { id: tabId, companyId },
    select: { status: true, orders: { select: { status: true, totalCents: true } } },
  })
  if (!tab || tab.status !== 'PAID') return { stamped: false, reason: 'NOT_PAID' }
  const cardIds = await tabCardIds(tx, companyId, tabId)
  if (cardIds.length === 0) return { stamped: false, reason: 'NO_CUSTOMER' }
  const program = await loadProgram(tx, companyId)
  if (!program || !program.active) return { stamped: false, reason: 'NO_PROGRAM' }
  const subtotal = tab.orders.filter((o) => o.status !== 'CANCELED').reduce((s, o) => s + o.totalCents, 0)
  if (subtotal < program.minPurchaseCents) return { stamped: false, reason: 'BELOW_MIN' }

  // Quem usou o prêmio nesta comanda não ganha carimbo nela (senão o prêmio se pagaria sozinho); os outros cartões da mesa ganham normalmente.
  const reward = await tx.payment.findFirst({ where: { companyId, tabId, method: 'REWARD', status: 'APPROVED' }, select: { id: true } })
  let redeemer: string | null = null
  if (reward) {
    redeemer = (await tx.loyaltyLedger.findFirst({ where: { companyId, tabId, paymentId: reward.id, kind: 'REDEEM' }, select: { customerId: true } }))?.customerId ?? null
    if (!redeemer) return { stamped: false, reason: 'USED_REWARD' } // prêmio sem dono no livro (não deveria existir): ninguém ganha, como antes
  }

  const stamped: string[] = []
  let firstReason: Exclude<StampResult, { stamped: true }>['reason'] | null = null
  for (const customerId of cardIds) {
    const skip = (reason: NonNullable<typeof firstReason>) => { firstReason ??= reason }
    const customer = await tx.loyaltyCustomer.findFirst({ where: { id: customerId, companyId }, select: { anonymizedAt: true } })
    if (!customer || customer.anonymizedAt) { skip('NO_CUSTOMER'); continue }
    if (customerId === redeemer) { skip('USED_REWARD'); continue }
    const today = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM loyalty_ledger
      WHERE "companyId" = ${companyId}::uuid AND "customerId" = ${customerId}::uuid AND kind = 'STAMP'
        AND to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${REPORT_TZ}::text, 'YYYY-MM-DD') = ${todayLocal()}`
    if ((today[0]?.n ?? 0) > 0) { skip('ALREADY_TODAY'); continue }

    // O carimbo é um BÔNUS: se gravá-lo falhar por qualquer motivo, a comanda NÃO pode deixar de ser paga por isso (o dinheiro já entrou no caixa).
    // O SAVEPOINT desfaz só este carimbo e deixa o resto da transação seguir; o dono corrige com um ajuste, e o erro vai para o log do servidor.
    await tx.$executeRaw`SAVEPOINT loyalty_stamp`
    try {
      // "Se este cliente já tem carimbo desta comanda (índice único), não faça nada": vale também para duas chamadas simultâneas.
      const made = await tx.loyaltyLedger.createMany({
        data: [{ companyId, customerId, kind: 'STAMP', qty: 1, tabId, createdByName: 'Sistema' }],
        skipDuplicates: true,
      })
      await tx.$executeRaw`RELEASE SAVEPOINT loyalty_stamp`
      if (made.count === 1) stamped.push(customerId)
      else skip('DUPLICATE')
    } catch (e) {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT loyalty_stamp`
      console.error('[fidelidade] não consegui gravar o carimbo da comanda', tabId, e)
      skip('ERROR')
    }
  }
  if (stamped.length > 0) return { stamped: true, customerId: stamped[0]!, customerIds: stamped }
  return { stamped: false, reason: firstReason ?? 'NO_CUSTOMER' }
}

// ───────────── Entrar no cartão e ligar a comanda ─────────────
export type JoinResult = {
  customerId: string
  created: boolean
  /** Crachá novo para gravar no cookie do celular; null = não mexer no cookie (ou o celular não ganhou acesso ao cartão). */
  token: string | null
  /** Este celular passa a poder ver o saldo? */
  canSeeCard: boolean
  stamp: StampResult | null
}

/**
 * O cliente informou nome e WhatsApp e aceitou o consentimento: cria o cartão (ou reencontra o do número) e liga A COMANDA a ele.
 * Chamar com `lockCompany` ativo. A comanda só aceita UM cartão: ligada a outro número, devolve 409 (assim ninguém usa uma comanda
 * para "testar" quais números têm cartão).
 *
 * Quem recebe acesso ao cartão (cookie): quem criou o cartão agora; quem já tem o crachá certo; ou quem refaz o cartão dentro da janela
 * aberta pelo atendente ("liberar aparelho novo"). Qualquer outro caso liga a comanda, mas NÃO mostra nada do cartão.
 */
export async function joinCustomer(
  tx: Tx, companyId: string,
  a: { tabId: string; name: string; phone: string; token: string | null; features: readonly string[]; device?: { id: string; name: string | null; label?: string } },
): Promise<JoinResult> {
  const tab = await tx.tab.findFirst({ where: { id: a.tabId, companyId }, select: { status: true, customerId: true } })
  if (!tab) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
  if (tab.status === 'CANCELED') throw new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')

  let customer = await tx.loyaltyCustomer.findFirst({ where: { companyId, phone: a.phone } })
  const onTab = await tabCardIds(tx, companyId, a.tabId)
  if (onTab.length > 0 && (!customer || !onTab.includes(customer.id))) {
    throw new HttpError(409, 'Esta comanda já está ligada a um cartão. Peça ao atendente para ajustar.', 'ALREADY_LINKED')
  }

  const now = new Date()
  let created = false
  let token: string | null = null
  let canSeeCard = false
  if (!customer) {
    token = newCustomerToken()
    customer = await tx.loyaltyCustomer.create({
      data: { companyId, name: a.name, phone: a.phone, tokenHash: hashCustomerToken(token), consentVersion: CONSENT_VERSION },
    })
    created = true
    canSeeCard = true
  } else if (a.token && customer.tokenHash === hashCustomerToken(a.token)) {
    canSeeCard = true // o celular certo voltando: mantém o cookie que já tem
  } else if (customer.claimUntil && customer.claimUntil > now) {
    token = newCustomerToken() // o atendente liberou um aparelho novo: troca o crachá (o antigo deixa de valer)
    customer = await tx.loyaltyCustomer.update({ where: { id: customer.id }, data: { tokenHash: hashCustomerToken(token), claimUntil: null } })
    canSeeCard = true
  }

  if (tab.customerId !== customer.id) await tx.tab.update({ where: { id_companyId: { id: a.tabId, companyId } }, data: { customerId: customer.id } })
  await rememberDeviceCard(tx, companyId, a.tabId, a.device, customer.id)
  // Cadastrou depois de pagar (na tela de "obrigado"): o carimbo entra agora.
  const stamp = tab.status === 'PAID' ? await awardStampIfEligible(tx, companyId, a.tabId, a.features) : null
  return { customerId: customer.id, created, token, canSeeCard, stamp }
}

/**
 * Quem já tem o cartão neste celular (o crachá prova quem é) liga a comanda atual a ele com um toque, sem digitar o WhatsApp de novo.
 * Chamar com `lockCompany` ativo. Repetir é seguro. Comanda ligada ao cartão de OUTRA pessoa recusa (mesma regra do cadastro).
 */
export async function useMyCard(
  tx: Tx, companyId: string,
  a: { tabId: string; token: string | null; features: readonly string[]; device?: { id: string; name: string | null; label?: string } },
): Promise<{ customerId: string; stamp: StampResult | null }> {
  const tab = await tx.tab.findFirst({ where: { id: a.tabId, companyId }, select: { status: true, customerId: true } })
  if (!tab) throw new HttpError(404, 'Comanda não encontrada.', 'NOT_FOUND')
  if (tab.status === 'CANCELED') throw new HttpError(409, 'A comanda já foi encerrada.', 'TAB_CLOSED')
  const card = await cardForToken(tx, companyId, a.token)
  if (!card) throw new HttpError(409, 'Este celular não tem um cartão.', 'NO_CARD')
  const onTab = await tabCardIds(tx, companyId, a.tabId)
  if (onTab.length > 0 && !onTab.includes(card.id)) throw new HttpError(409, 'Esta comanda já está ligada ao cartão de outra pessoa.', 'ALREADY_LINKED')
  if (tab.customerId !== card.id) await tx.tab.update({ where: { id_companyId: { id: a.tabId, companyId } }, data: { customerId: card.id } })
  await rememberDeviceCard(tx, companyId, a.tabId, a.device, card.id)
  const stamp = tab.status === 'PAID' ? await awardStampIfEligible(tx, companyId, a.tabId, a.features) : null
  return { customerId: card.id, stamp }
}

/** Apaga os dados pessoais do cliente (LGPD) mantendo o livro: os carimbos continuam existindo, só não pertencem mais a ninguém identificável. */
export async function anonymizeCustomer(tx: Tx, companyId: string, customerId: string): Promise<boolean> {
  const r = await tx.loyaltyCustomer.updateMany({
    where: { id: customerId, companyId, anonymizedAt: null },
    data: { name: 'Cliente removido', phone: null, tokenHash: null, claimUntil: null, anonymizedAt: new Date() },
  })
  return r.count === 1
}

// ───────────── O que cada tela recebe ─────────────
/**
 * Bloco "fidelidade" da resposta que o CELULAR do cliente recebe (junto do estado da mesa). `null` = o programa não existe ou está desligado
 * (a tela não mostra nada). `card` só vem se este celular tem o crachá do cartão; `tab` diz se a comanda já está ligada a algum cartão.
 */
export async function loyaltyBlockForCustomer(
  q: Q, companyId: string,
  o: { features: readonly string[]; token: string | null; tabId: string | null; joined: boolean; canLinkNow: boolean },
) {
  if (!o.features.includes('loyalty')) return null
  const program = await loadProgram(q, companyId)
  if (!program || !program.active) return null
  const card = await cardForToken(q, companyId, o.token)
  const onTab = o.tabId && o.joined ? await tabCardIds(q, companyId, o.tabId) : []
  return loyaltyBlockFrom(program, card, onTab, o)
}

/** O mesmo bloco, montado com o que já foi lido (o programa e os cartões da comanda podem vir do cache ao vivo). */
export function loyaltyBlockFrom(
  program: { stampsNeeded: number; rewardLabel: string; rewardCents: number; minPurchaseCents: number },
  card: { id: string; name: string; stamps: number } | null, onTab: string[],
  o: { tabId: string | null; joined: boolean; canLinkNow: boolean },
) {
  const myId = card?.id
  return {
    stampsNeeded: program.stampsNeeded, rewardLabel: program.rewardLabel, rewardCents: program.rewardCents, minPurchaseCents: program.minPurchaseCents,
    consentVersion: CONSENT_VERSION,
    card: card ? { name: card.name, stamps: card.stamps } : null,
    tab: o.tabId && o.joined ? { linked: onTab.length > 0, mine: myId != null && onTab.includes(myId) } : null,
    /** O celular pode criar/ligar um cartão agora? (está na comanda, ela ainda aceita e ainda não tem cartão) */
    canJoin: o.joined && o.canLinkNow && onTab.length === 0,
  }
}

/**
 * Bloco "fidelidade" da comanda para a EQUIPE: o programa, o prêmio já aplicado (e com quem) e se dá para aplicar o prêmio agora.
 * `customer` é o cartão principal da comanda (o que o cliente ligou pelo celular); o cartão de CADA PESSOA vem em `members` (lib/members.ts).
 */
export async function loyaltyBlockForStaff(q: Q, companyId: string, tabId: string, features: readonly string[]) {
  if (!features.includes('loyalty')) return null
  const program = await loadProgram(q, companyId)
  if (!program) return null
  const tab = await q.tab.findFirst({ where: { id: tabId, companyId }, select: { status: true, customerId: true } })
  if (!tab) return null
  const customer = tab.customerId ? await q.loyaltyCustomer.findFirst({ where: { id: tab.customerId, companyId, anonymizedAt: null }, select: { id: true, name: true, phone: true } }) : null
  const cardIds = await tabCardIds(q, companyId, tabId)
  const balances = await stampBalances(q, companyId, cardIds)
  const reward = await q.payment.findFirst({ where: { companyId, tabId, method: 'REWARD', status: 'APPROVED' }, select: { id: true, amountCents: true } })
  const redeem = reward ? await q.loyaltyLedger.findFirst({ where: { companyId, tabId, paymentId: reward.id, kind: 'REDEEM' }, select: { customerId: true } }) : null
  const ready = cardIds.some((id) => (balances.get(id) ?? 0) >= program.stampsNeeded)
  return {
    active: program.active,
    stampsNeeded: program.stampsNeeded, rewardLabel: program.rewardLabel, rewardCents: program.rewardCents,
    customer: customer ? { id: customer.id, name: customer.name, phone: customer.phone ? formatPhone(customer.phone) : null, stamps: balances.get(customer.id) ?? 0 } : null,
    reward: reward ? { amountCents: reward.amountCents, customerId: redeem?.customerId ?? null } : null,
    canRedeem: program.active && !reward && tab.status === 'PAYING' && ready,
    canLink: tab.status !== 'PAID' && tab.status !== 'CANCELED' && !reward,
  }
}
