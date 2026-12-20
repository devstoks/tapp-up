/**
 * O que o CLIENTE faz na mesa (sem login): entrar na mesa, ver a comanda, fazer pedido, pedir a conta, voltar a pedir.
 * Tudo em /api/tenant/table/:code/... — `:code` é o código do QR/NFC (identifica a MESA, não a sessão).
 *
 * Como o servidor sabe QUEM é o celular, sem cadastro: um cookie `mc_dev` com um número aleatório (o "token do aparelho").
 * No banco fica só o hash dele, preso a UMA comanda (tab_devices). O cookie é só um "crachá de aparelho" — não é login de pessoa.
 *
 * Fluxo normal:
 *   1. a página abre → POST /enter: o servidor diz em que pé está a mesa (livre? comanda aberta? em pagamento?) e entrega o cookie;
 *   2. 1º pedido de uma mesa livre → POST /orders com `partySize` (quantas pessoas): isso ABRE a comanda (glossário: "Aberta ← primeiro pedido");
 *   3. enquanto a tela está aberta → GET /tab de tempos em tempos (com ETag: se nada mudou, a resposta é 304, quase de graça);
 *   4. "Encerrar comanda" → POST /bill (novos pedidos ficam bloqueados — D2); "Quero pedir mais" → POST /reopen;
 *   5. atendente cobra (Em pagamento: só "Aguardando pagamento" — D5) e a comanda vira Paga.
 */
import { Router, type Request } from 'express'
import { z } from 'zod'
import type { Db } from '../db.js'
import { HttpError, parse } from '../lib/errors.js'
import { FailLimiter } from '../lib/limiter.js'
import { stockAvailability } from '../lib/stock.js'
import { CUSTOMER_COOKIE, anonymizeCustomer, cardForToken, hashCustomerToken, joinCustomer, loyaltyBlockFrom, loadProgram, tabCardIds, phoneSchema, useMyCard, validCustomerToken } from '../lib/loyalty.js'
import { itemsSchema, orderNoteSchema, placeOrder } from '../lib/placeOrder.js'
import { nameKey } from '../lib/memberKeys.js'
import { lockCompany, lockTable, lockTableOfTab } from '../lib/storageUsage.js'
import {
  ACTIVE_TAB_STATUSES, DEVICE_COOKIE, MAX_DEVICES_PER_TAB, THANKS_WINDOW_MS,
  customerNameSchema, hashDeviceToken, loadSettings, loadTabViewRaw, newDeviceToken, validDeviceToken, withViewer,
} from '../lib/tabs.js'
import { requireFeature } from '../lib/tenant.js'
import type { Ctx } from '../app.js'

/** Telas ao vivo por mesa (um celular por pessoa + folga) e por quanto tempo cada conexão dura antes de o navegador reabrir sozinho. */
const MAX_TABLE_STREAMS = 24
const CUSTOMER_STREAM_MAX_MS = 15 * 60e3

export type Phase = 'FREE' | 'AWAITING_STAFF' | 'JOIN_REQUIRED' | 'OPEN' | 'BILL_REQUESTED' | 'PAYING' | 'PAID' | 'CANCELED'

const orderBody = z.object({
  idempotencyKey: z.string().uuid('Chave do pedido inválida. Atualize a página.'),
  tabId: z.string().uuid().nullable().optional(),
  partySize: z.number().int('Informe quantas pessoas.').min(1, 'Informe quantas pessoas (de 1 a 50).').max(50, 'Informe quantas pessoas (de 1 a 50).').optional(),
  /** Nome que o cliente digitou ao sentar (a tela guarda no celular e manda junto do 1º pedido). */
  name: customerNameSchema.optional(),
  expectedTotalCents: z.number().int().min(0).optional(),
  note: orderNoteSchema,
  items: itemsSchema,
})

/** Nomes das pessoas que o celular representa (de 1 a 6, sem repetir). Vêm da tela de entrada; o `name` continua sendo o nome do celular. */
const dinersSchema = z.array(customerNameSchema).max(6, 'No máximo 6 nomes por celular.')
  .transform((list) => { const seen = new Set<string>(); return list.filter((n) => { const k = nameKey(n); if (!k || seen.has(k)) return false; seen.add(k); return true }) })
/**
 * `partySize` + `name` com a mesa livre ABREM a comanda na hora (a mesa passa a "Aberta" no painel do atendente sem esperar o 1º pedido).
 * Sem nome ou sem número de pessoas, entrar não abre nada (como sempre foi).
 */
const enterBody = z.object({
  name: customerNameSchema.optional(),
  diners: dinersSchema.optional(),
  partySize: z.number().int('Informe quantas pessoas.').min(1, 'Informe quantas pessoas (de 1 a 50).').max(50, 'Informe quantas pessoas (de 1 a 50).').optional(),
  /** O cliente acabou de ler o QR/NFC (página aberta do zero): a comanda que ele já pagou para de reaparecer e a mesa recomeça. */
  fresh: z.boolean().optional(),
})
/** "Como você quer pagar?": tudo opcional (quem não escolhe deixa para o atendente). */
const billChoiceSchema = z.object({
  method: z.enum(['PIX', 'DEBIT', 'CREDIT', 'CASH'], { message: 'Forma de pagamento inválida.' }).optional(),
  scope: z.enum(['TABLE', 'INDIVIDUAL'], { message: 'Informe se a conta é da mesa toda ou individual.' }).optional(),
})

/** Texto livre vindo do cliente: sem o caractere nulo (o Postgres recusa e viraria erro 500) e sem espaços nas pontas. */
const noNul = (s: string) => !s.includes('\u0000')
const reviewBody = z.object({
  rating: z.number().int('A nota precisa ser um número inteiro de 1 a 5.').min(1, 'A nota vai de 1 a 5.').max(5, 'A nota vai de 1 a 5.'),
  comment: z.string().trim().max(500, 'Comentário: no máximo 500 letras.').refine(noNul, 'Comentário inválido.').optional(),
})
/** Nota de 1 ou 2 estrelas: a gerência recebe alerta (evento `review.created` com `low: true`). */
export const LOW_RATING_MAX = 2

export function tenantOrderRoutes({ db, cfg, events, cache }: Ctx) {
  const r = Router()
  // Todos os clientes do café saem pelo MESMO IP (o Wi-Fi do estabelecimento), então este limite é só contra inundação.
  const enterHits = new FailLimiter(600, 10 * 60e3)
  const orderHits = new FailLimiter(12, 5 * 60e3) // por aparelho
  const loyaltyHits = new FailLimiter(200, 10 * 60e3) // criar/ligar cartão, por IP (o Wi-Fi da casa é um IP só, então é só contra inundação)
  const codeMisses = new FailLimiter(40, 10 * 60e3)
  const bellRings = new FailLimiter(6, 10 * 60e3) // chamados NOVOS por mesa (apertar de novo com um chamado aberto não conta)

  const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: cfg.isProd, path: '/api/tenant', maxAge: 24 * 3600e3 }
  const readToken = (req: Request): string | null => {
    const v = (req.cookies as Record<string, unknown> | undefined)?.[DEVICE_COOKIE]
    return validDeviceToken(v) ? v : null
  }
  const customerCookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: cfg.isProd, path: '/api/tenant', maxAge: 365 * 24 * 3600e3 }
  const readCustomerToken = (req: Request): string | null => {
    const v = (req.cookies as Record<string, unknown> | undefined)?.[CUSTOMER_COOKIE]
    return validCustomerToken(v) ? v : null
  }
  const requireToken = (req: Request) => {
    const t = readToken(req)
    if (!t) throw new HttpError(409, 'Atualize a página para continuar.', 'NOT_JOINED')
    return t
  }

  async function tableByCode(req: Request) {
    const ip = req.ip ?? '-'
    if (codeMisses.blockedFor(ip) > 0) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos.', 'RATE_LIMITED')
    const code = String(req.params.code)
    const companyId = req.tenant!.id
    // O código da mesa quase nunca muda: guardado por 30 s (desativar ou trocar o código publica um aviso que vence na hora).
    const t = /^[A-Za-z0-9_-]{6,32}$/.test(code)
      ? await cache.get(`code|${companyId}|${code}`, cache.version(companyId), 30_000, () => db.cafeTable.findFirst({ where: { companyId, OR: [{ qrCode: code }, { nfcCode: code }] } }))
      : null
    if (!t) {
      codeMisses.fail(ip)
      throw new HttpError(404, 'Mesa não encontrada. Peça ajuda a um atendente.', 'TABLE_NOT_FOUND')
    }
    // Mesa desativada (placa quebrada, mesa retirada): o QR antigo não abre comanda nova.
    if (t.deactivatedAt) throw new HttpError(410, 'Esta mesa não está em uso. Chame um atendente.', 'TABLE_INACTIVE')
    // Qualquer ação do cliente nesta mesa (entrar, pedir, sair...) vence o que está guardado dela, mesmo que não publique aviso.
    if (req.method !== 'GET') req.res?.once('finish', () => cache.onEvent(companyId, { type: 'table.local', tableNumber: t.number }))
    return t
  }

  // ───────────── O que é igual para todos os celulares (cache ao vivo: lib/liveCache.ts) ─────────────
  // `cached = false` (ações do cliente) lê direto do banco: a resposta de quem acabou de agir sai sempre fresca.
  const via = <T>(cached: boolean, key: string, ver: string, ttl: number, load: () => Promise<T>) => (cached ? cache.get(key, ver, ttl, load) : load())

  /** Da empresa: ajustes, programa de fidelidade e produtos esgotados. */
  const companyShared = (req: Request, cached: boolean) => {
    const companyId = req.tenant!.id
    const features = req.tenant!.features
    return via(cached, `co|${companyId}|${features.join(',')}`, cache.version(companyId), 10_000, async () => {
      const avail = features.includes('stock') ? await stockAvailability(db, companyId) : null
      const out = (m: Map<string, number> | undefined) => (m ? [...m].filter(([, n]) => n <= 0).map(([id]) => id) : [])
      return {
        settings: await loadSettings(db, companyId),
        program: features.includes('loyalty') ? await loadProgram(db, companyId) : null,
        soldOut: out(avail?.products),
        soldOutChoices: out(avail?.choices), // opções (adicional, troca, tamanho) cujo insumo acabou: só elas somem, o produto segue à venda
      }
    })
  }

  /** Da mesa: a comanda ativa e o chamado do garçom aberto. */
  const tableShared = (req: Request, table: { id: string; number: string }, cached: boolean) => {
    const companyId = req.tenant!.id
    const bell = req.tenant!.features.includes('waiter_bell')
    return via(cached, `tb|${table.id}|${bell}`, cache.version(companyId, { tableNumber: table.number }), 5_000, async () => {
      const active = await activeTab(db, companyId, table.id)
      if (active) cache.linkTab(active.id, companyId, table.number)
      const call = bell ? await db.waiterCall.findFirst({ where: { companyId, tableId: table.id, resolvedAt: null }, select: { createdAt: true } }) : undefined
      return { active: active ? { id: active.id, status: active.status } : null, call }
    })
  }

  /** Da comanda: os pedidos, os aparelhos, as pessoas, se já foi avaliada e os cartões de fidelidade ligados. */
  const tabShared = (companyId: string, tabId: string, cached: boolean) =>
    via(cached, `tab|${tabId}`, cache.version(companyId, { tabId }), 5_000, async () => {
      const raw = await loadTabViewRaw(db, companyId, tabId)
      if (raw) cache.linkTab(tabId, companyId, raw.view.tableNumber)
      const devices = await db.tabDevice.findMany({
        where: { companyId, tabId }, orderBy: { createdAt: 'asc' },
        select: { id: true, tokenHash: true, name: true, diners: true, billRequestedAt: true, billMethod: true },
      })
      const review = await db.review.findUnique({ where: { companyId_tabId: { companyId, tabId } }, select: { id: true } })
      return { raw, devices, people: await tablePeople(companyId, tabId, devices), reviewed: !!review, cardIds: await tabCardIds(db, companyId, tabId) }
    })

  const activeTab = (q: Pick<Db, 'tab'>, companyId: string, tableId: string) =>
    q.tab.findFirst({ where: { companyId, tableId, status: { in: [...ACTIVE_TAB_STATUSES] } } })
  const deviceOn = (q: Pick<Db, 'tabDevice'>, companyId: string, tabId: string, token: string) =>
    q.tabDevice.findUnique({ where: { companyId_tabId_tokenHash: { companyId, tabId, tokenHash: hashDeviceToken(token) } } })

  /** Este celular encerra a visita: as comandas já pagas/canceladas desta mesa deixam de reaparecer ("obrigado") para ele. Comanda aberta não é tocada. */
  const leaveClosedTabs = (companyId: string, tableId: string, tokenHash: string) =>
    db.tabDevice.updateMany({
      where: { companyId, tokenHash, leftAt: null, tab: { tableId, status: { in: ['PAID', 'CANCELED'] } } },
      data: { leftAt: new Date() },
    })

  /** As pessoas da mesa, pelos nomes que os celulares disseram e pelo "para quem" dos itens. Uma por nome (sem acento/maiúscula), na ordem em que chegaram. */
  async function tablePeople(companyId: string, tabId: string, devices: { name: string | null; diners: string[]; billRequestedAt: Date | null }[]): Promise<string[]> {
    const items = await db.orderItem.findMany({
      where: { companyId, dinerName: { not: null }, order: { tabId, status: { not: 'CANCELED' } } },
      select: { dinerName: true }, distinct: ['dinerName'], take: 60,
    })
    // Quem pediu para pagar SÓ a própria parte já saiu da mesa (para os outros): o nome some daqui, então ninguém pede "para" essa pessoa
    // e quem chega depois não é perguntado se é ela. Se ela voltar a pedir ("Quero pedir mais"), o aviso cai e o nome volta.
    const gone = new Set<string>()
    for (const d of devices) {
      if (!d.billRequestedAt) continue
      for (const raw of d.diners.length > 0 ? d.diners : [d.name]) { const k = raw?.trim() ? nameKey(raw.trim()) : ''; if (k) gone.add(k) }
    }
    const seen = new Set<string>()
    const out: string[] = []
    const add = (raw: string | null | undefined) => {
      const n = raw?.trim()
      const k = n ? nameKey(n) : ''
      if (!n || !k || seen.has(k) || gone.has(k)) return
      seen.add(k); out.push(n)
    }
    for (const d of devices) { if (d.diners.length > 0) d.diners.forEach(add); else add(d.name) }
    for (const i of items) add(i.dinerName)
    return out.slice(0, 30)
  }

  /**
   * A resposta padrão: em que pé está a mesa para ESTE aparelho. É a mesma para entrar, consultar, pedir a conta e reabrir.
   * `cached`: a consulta de rotina (GET /tab) usa o que já foi montado para os outros celulares da mesa; as ações leem do banco.
   */
  async function statePayload(req: Request, table: { id: string; number: string }, o: { phase: Phase; tabId?: string | null; deviceId?: string | null }, cached = false) {
    const companyId = req.tenant!.id
    const features = req.tenant!.features
    const co = await companyShared(req, cached)
    const settings = co.settings
    const tb = features.includes('waiter_bell') ? await tableShared(req, table, cached) : null
    const sh = o.tabId ? await tabShared(companyId, o.tabId, cached) : null
    const tab = sh?.raw ? withViewer(sh.raw, o.deviceId ?? null) : null
    const joined = o.deviceId != null
    const me = o.deviceId ? sh?.devices.find((d) => d.id === o.deviceId) ?? null : null
    const people = joined && sh ? sh.people : []
    // Sino do garçom: o celular mostra "Garçom chamado" enquanto houver um chamado aberto nesta mesa.
    const call = tb ? tb.call : undefined
    // Avaliação: só depois de paga, uma vez por comanda.
    let review: { canReview: boolean; reviewed: boolean } | null = null
    if (features.includes('reviews')) {
      const done = joined && o.tabId && o.phase === 'PAID' ? !!sh?.reviewed : false
      review = { canReview: joined && o.phase === 'PAID' && !done, reviewed: done }
    }
    // Cartão de fidelidade (recurso "loyalty"): null quando o programa não existe ou está desligado. O cartão é de cada celular: sempre do banco.
    const loyalty = features.includes('loyalty') && co.program?.active
      ? loyaltyBlockFrom(co.program, await cardForToken(db, companyId, readCustomerToken(req)), o.tabId && joined ? sh?.cardIds ?? [] : [], {
        tabId: o.tabId ?? null, joined,
        canLinkNow: joined && (o.phase === 'OPEN' || o.phase === 'BILL_REQUESTED' || o.phase === 'PAYING' || o.phase === 'PAID'),
      })
      : null
    return {
      table: { number: table.number },
      phase: o.phase,
      /** Tema do cardápio (a casa pode trocar no painel; o celular aplica sem baixar o cardápio de novo). */
      theme: settings.menuTheme,
      // Produtos que acabaram (ou cujo último já está reservado pela fila): o celular troca "Adicionar" por "Esgotado" ao vivo.
      soldOut: co.soldOut,
      soldOutChoices: co.soldOutChoices,
      canOrder: o.phase === 'FREE' || o.phase === 'OPEN',
      askPartySize: o.phase === 'FREE',
      serviceFeeBps: tab?.serviceFeeBps ?? settings.serviceFeeBps,
      /** A casa deixa o cliente pagar a mesa toda? Desligado (padrão): a tela "O que pagar" só oferece a parte dele. */
      payWholeTable: settings.payWholeTable,
      tab,
      /** Quem já está à mesa, um nome por pessoa: a tela de entrada pergunta "você é uma destas pessoas, ou é uma nova?". */
      people,
      // `bill`: este celular pediu para pagar só a parte dele (a mesa continua aberta para os outros). Só vale enquanto a comanda está aberta.
      me: me ? { name: me.name, diners: me.diners, ...(me.billRequestedAt && o.phase === 'OPEN' ? { bill: { method: me.billMethod, since: me.billRequestedAt } } : {}) } : null,
      googleReviewUrl: features.includes('reviews') ? settings.googleReviewUrl : null,
      wifi: joined && features.includes('wifi') && settings.wifiName ? { name: settings.wifiName, password: settings.wifiPassword } : null,
      bell: call === undefined ? null : { open: !!call, since: call?.createdAt ?? null },
      review,
      loyalty,
    }
  }
  const noStore = (res: { setHeader(k: string, v: string): unknown }) => res.setHeader('Cache-Control', 'private, no-cache')

  // ───────────── Entrar na mesa (o cliente leu o QR/NFC) ─────────────
  r.post('/table/:code/enter', async (req, res) => {
    const companyId = req.tenant!.id
    const ip = req.ip ?? '-'
    if (enterHits.blockedFor(ip) > 0) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos.', 'RATE_LIMITED')
    enterHits.fail(ip)
    const table = await tableByCode(req)
    const { name, diners, partySize, fresh } = parse(enterBody, req.body ?? {})
    const token = readToken(req) ?? newDeviceToken()
    const hash = hashDeviceToken(token)
    // Leu o QR/NFC de novo: a comanda que este celular já pagou (ou que foi cancelada) fica para trás e a mesa recomeça do zero para ele.
    if (fresh) await leaveClosedTabs(companyId, table.id, hash)

    const out = await db.$transaction(async (tx) => {
      await lockTable(tx, table.id) // só a MESA espera (lib/storageUsage.ts): mesas diferentes entram em paralelo
      const settings = await loadSettings(tx, companyId)
      const active = await activeTab(tx, companyId, table.id)
      if (!active) {
        // Alguém deu o nome e disse quantas pessoas estão na mesa: a comanda já nasce aberta (e o painel mostra a mesa como "Aberta").
        if (!settings.staffOpensTables && name && partySize) {
          const tab = await tx.tab.create({ data: { companyId, tableId: table.id, serviceFeeBps: settings.serviceFeeBps, partySize } })
          const first = await tx.tabDevice.create({ data: { companyId, tabId: tab.id, tokenHash: hash, label: 'Celular 1', name, diners: diners ?? [] } })
          return { phase: 'OPEN' as Phase, tabId: tab.id, deviceId: first.id, opened: true, changed: true }
        }
        return { phase: (settings.staffOpensTables ? 'AWAITING_STAFF' : 'FREE') as Phase, tabId: null, deviceId: null, opened: false, changed: false }
      }

      let dev = await deviceOn(tx, companyId, active.id, token)
      let changed = false
      // Em pagamento ninguém novo entra (D5). Quem já estava na comanda continua vendo o "Aguardando pagamento".
      if (!dev && active.status !== 'PAYING') {
        const n = await tx.tabDevice.count({ where: { companyId, tabId: active.id } })
        if (n >= MAX_DEVICES_PER_TAB) throw new HttpError(429, 'Esta mesa atingiu o limite de aparelhos. Peça ajuda a um atendente.', 'DEVICE_LIMIT')
        dev = await tx.tabDevice.create({ data: { companyId, tabId: active.id, tokenHash: hash, label: `Celular ${n + 1}`, name: name ?? null, diners: diners ?? [] } })
        changed = true
      } else if (dev && ((name && dev.name !== name) || (diners && diners.join('\u0001') !== dev.diners.join('\u0001')))) {
        dev = await tx.tabDevice.update({ where: { id: dev.id }, data: { ...(name ? { name } : {}), ...(diners ? { diners } : {}) } })
        changed = true
      }
      return { phase: active.status as Phase, tabId: dev ? active.id : null, deviceId: dev?.id ?? null, opened: false, changed }
    })

    if (out.opened) events.publish(companyId, { type: 'tab.opened', tabId: out.tabId!, tableNumber: table.number })
    // Os outros celulares da mesa atualizam na hora ("quem está na mesa").
    else if (out.changed && out.tabId) events.publish(companyId, { type: 'table.sync', tabId: out.tabId, tableNumber: table.number })
    res.cookie(DEVICE_COOKIE, token, cookieOpts)
    noStore(res)
    res.json(await statePayload(req, table, out))
  })

  // ───────────── Trocar o nome ("Quem está pedindo?") ─────────────
  r.post('/table/:code/profile', async (req, res) => {
    const companyId = req.tenant!.id
    const table = await tableByCode(req)
    const token = requireToken(req)
    const { name, diners } = parse(z.object({ name: customerNameSchema, diners: dinersSchema.optional() }), req.body)
    const active = await activeTab(db, companyId, table.id)
    const dev = active ? await deviceOn(db, companyId, active.id, token) : null
    if (!active || !dev) throw new HttpError(409, 'Atualize a página para entrar na comanda.', 'NOT_JOINED')
    if (dev.name !== name || (diners && diners.join('\u0001') !== dev.diners.join('\u0001'))) {
      await db.tabDevice.update({ where: { id: dev.id }, data: { name, ...(diners ? { diners } : {}) } })
      events.publish(companyId, { type: 'table.sync', tabId: active.id, tableNumber: table.number })
    }
    noStore(res)
    res.json(await statePayload(req, table, { phase: active.status as Phase, tabId: active.id, deviceId: dev.id }))
  })

  // ───────────── Consultar a comanda (a página fica perguntando; ETag evita trafegar o que não mudou) ─────────────
  /** Em que pé está a mesa para ESTE celular (sem escrever nada). Serve para consultar e para devolver o estado depois de sair da mesa. */
  async function viewFor(req: Request, table: { id: string; number: string }, cached = false) {
    const companyId = req.tenant!.id
    const token = readToken(req)
    const { settings } = await companyShared(req, cached)
    const idle = (settings.staffOpensTables ? 'AWAITING_STAFF' : 'FREE') as Phase

    const { active } = await tableShared(req, table, cached)
    if (token) {
      if (active) {
        // O aparelho é reconhecido pela lista de aparelhos da comanda (a mesma que serve aos outros celulares da mesa).
        const hash = hashDeviceToken(token)
        const dev = cached ? (await tabShared(companyId, active.id, true)).devices.find((d) => d.tokenHash === hash) : await deviceOn(db, companyId, active.id, token)
        if (dev) return statePayload(req, table, { phase: active.status as Phase, tabId: active.id, deviceId: dev.id }, cached)
      }
      // Não está numa comanda ativa. Se acabou de pagar aqui (e não encerrou a visita), ainda mostra o "obrigado" (e a avaliação).
      const since = new Date(Date.now() - THANKS_WINDOW_MS)
      const last = await db.tabDevice.findFirst({
        where: {
          companyId, tokenHash: hashDeviceToken(token), leftAt: null,
          tab: { tableId: table.id, OR: [{ status: 'PAID', paidAt: { gte: since } }, { status: 'CANCELED', canceledAt: { gte: since } }] },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, tabId: true, tab: { select: { status: true } } },
      })
      if (last) return statePayload(req, table, { phase: last.tab.status as Phase, tabId: last.tabId, deviceId: last.id }, cached)
    }
    // Há comanda ativa, mas este aparelho não faz parte dela: precisa "entrar" (POST /enter) antes.
    return statePayload(req, table, { phase: active ? 'JOIN_REQUIRED' : idle }, cached)
  }

  r.get('/table/:code/tab', async (req, res) => {
    const table = await tableByCode(req)
    noStore(res)
    // A consulta de rotina: vem do cache ao vivo (os celulares da mesa e as consultas repetidas não refazem as ~15 leituras no banco).
    res.json(await viewFor(req, table, true))
  })

  // ───────────── Encerrar a visita ("Concluir" no obrigado; "Fechar" da comanda cancelada) ─────────────
  /**
   * O cliente terminou aqui: a comanda paga/cancelada deixa de reaparecer neste celular e a mesa fica livre para o próximo (ou para ele mesmo, se ler o QR de novo).
   * Quem ainda está numa comanda aberta não sai por aqui (para isso o atendente cancela ou a conta é paga): nada acontece e o estado volta como está.
   */
  r.post('/table/:code/leave', async (req, res) => {
    const companyId = req.tenant!.id
    const table = await tableByCode(req)
    const token = readToken(req)
    if (token) await leaveClosedTabs(companyId, table.id, hashDeviceToken(token))
    noStore(res)
    res.json(await viewFor(req, table))
  })

  // ───────────── Aviso ao vivo para os celulares da mesa (SSE) ─────────────
  /**
   * Os celulares da mesma mesa se atualizam na hora (entrou alguém, pedido novo, conta pedida, pagamento, sino resolvido) sem esperar a consulta periódica.
   * O aviso NÃO leva dado nenhum ("algo mudou"): o celular busca o estado de novo em GET /tab, que é a fonte da verdade e só entrega o que aquele aparelho pode ver.
   * Se a conexão cair, a consulta periódica continua cobrindo (o aviso é uma melhoria de velocidade, não uma dependência).
   */
  const tableStreams = new Map<string, number>()
  r.get('/table/:code/stream', async (req, res) => {
    const companyId = req.tenant!.id
    const table = await tableByCode(req)
    const open = tableStreams.get(table.id) ?? 0
    if (open >= MAX_TABLE_STREAMS) throw new HttpError(429, 'Telas ao vivo demais nesta mesa.', 'STREAM_LIMIT')
    tableStreams.set(table.id, open + 1)

    res.status(200)
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no')
    req.socket.setTimeout(0)
    req.socket.setNoDelay(true)
    res.flushHeaders()

    let closed = false
    const send = (chunk: string) => {
      if (closed) return
      try { res.write(chunk) } catch { cleanup() }
    }
    send('retry: 3000\n\n')
    send('event: hello\ndata: {}\n\n')

    // Eventos de pagamento e de loyalty só trazem o id da comanda (não o número da mesa): guardamos as comandas desta mesa que vimos passar.
    const tabs: string[] = []
    const remember = (id: unknown) => { if (typeof id === 'string' && !tabs.includes(id)) { tabs.push(id); if (tabs.length > 20) tabs.shift() } }
    void activeTab(db, companyId, table.id).then((t) => { if (t) remember(t.id) }).catch(() => {})
    // O aviso já leva o ESTADO NOVO da mesa para este celular (v28): o celular não precisa perguntar "o que mudou?" (era metade
    // de todas as requisições nos testes de carga). O estado sai do cache ao vivo (montado uma vez para a mesa toda) e é o mesmo
    // que GET /tab daria a este aparelho, porque usa o crachá (cookie) que veio nesta conexão.
    // Quando não dá para montar com segurança — celular que ainda não tinha crachá ao conectar, ou que precisa "entrar" de novo —
    // vai o aviso antigo ("sync") e o celular busca do jeito de sempre.
    let timer: ReturnType<typeof setTimeout> | null = null
    const push = () => {
      timer = null
      if (closed) return
      if (!readToken(req)) { send('event: sync\ndata: {}\n\n'); return }
      viewFor(req, table, true)
        .then((state) => {
          if (closed) return
          if (state.phase === 'JOIN_REQUIRED' || (state.tab && !state.me)) send('event: sync\ndata: {}\n\n')
          else send(`event: state\ndata: ${JSON.stringify(state)}\n\n`)
        })
        .catch(() => send('event: sync\ndata: {}\n\n'))
    }
    const unsub = events.subscribe(companyId, (e) => {
      const here = e.tableNumber === table.number
      if (here) remember(e.tabId)
      const mine = here || (typeof e.tabId === 'string' && tabs.includes(e.tabId))
      const global = e.type === 'stock.updated' || e.type === 'settings.updated' || e.type === 'tab.demo' // muda o cardápio/ajustes de todas as mesas
      if (!mine && !global) return
      // Uma rajada de avisos (pedido + mudança da comanda) vira UM envio, 150 ms depois do primeiro, já com tudo o que mudou.
      if (!timer) timer = setTimeout(push, 150)
    })
    // "Estou vivo" com nome (v30): o celular enxerga e sabe que o aviso está funcionando, então não precisa da pergunta de segurança.
    // (Comentário ": ping" o navegador não mostra para o JavaScript.) Também mantém a conexão aberta no Nginx e na Cloudflare.
    const ping = setInterval(() => send('event: ping\ndata: {}\n\n'), 25_000)
    const expire = setTimeout(() => res.end(), CUSTOMER_STREAM_MAX_MS)
    const forget = events.addStream(() => res.end())
    function cleanup() {
      if (closed) return
      closed = true
      if (timer) clearTimeout(timer)
      clearInterval(ping)
      clearTimeout(expire)
      unsub()
      forget()
      const left = (tableStreams.get(table.id) ?? 1) - 1
      if (left <= 0) tableStreams.delete(table.id)
      else tableStreams.set(table.id, left)
    }
    req.on('close', cleanup)
  })

  // ───────────── Fazer pedido ─────────────
  r.post('/table/:code/orders', async (req, res) => {
    const companyId = req.tenant!.id
    const table = await tableByCode(req)
    const token = requireToken(req)
    const hash = hashDeviceToken(token)
    const body = parse(orderBody, req.body)
    if (orderHits.blockedFor(hash) > 0) throw new HttpError(429, 'Você enviou muitos pedidos em pouco tempo. Aguarde um instante.', 'RATE_LIMITED')
    orderHits.fail(hash)

    const done = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId) // pedidos da empresa entram um de cada vez: número da senha, comanda nova e limites ficam consistentes
      await lockTable(tx, table.id) // e a mesa (o "entrar" só trava a mesa: a comanda nova não nasce duas vezes)

      // 1. Já recebemos este mesmo envio? (duplo toque, celular que perdeu o sinal e tentou de novo) → devolve o pedido que já existe.
      const prev = await tx.order.findUnique({ where: { companyId_idempotencyKey: { companyId, idempotencyKey: body.idempotencyKey } }, include: { tab: true, device: true } })
      if (prev) {
        if (prev.tab.tableId !== table.id || prev.device?.tokenHash !== hash) throw new HttpError(409, 'Chave de pedido já usada. Atualize a página.', 'IDEMPOTENCY_CONFLICT')
        return { order: prev, tabId: prev.tabId, replay: true as const }
      }

      // 2. Em que comanda este pedido vai entrar?
      const settings = await loadSettings(tx, companyId)
      const active = await activeTab(tx, companyId, table.id)
      let tabId: string
      let deviceId: string
      let newTab = false
      if (body.tabId) {
        // O celular achava que estava numa comanda. Se ela mudou (foi paga, outra pessoa abriu uma nova), NÃO jogamos o pedido na comanda dos outros.
        if (!active || active.id !== body.tabId) throw new HttpError(409, 'Sua comanda mudou. Atualize a página.', 'TAB_CHANGED')
        const dev = await deviceOn(tx, companyId, active.id, token)
        if (!dev) throw new HttpError(409, 'Atualize a página para entrar na comanda.', 'NOT_JOINED')
        if (active.status === 'BILL_REQUESTED') throw new HttpError(409, 'Você já pediu a conta. Toque em "Quero pedir mais" para voltar ao cardápio.', 'BILL_REQUESTED')
        if (active.status === 'PAYING') throw new HttpError(409, 'A cobrança já foi enviada. Chame um atendente para pedir mais.', 'PAYING')
        tabId = active.id
        deviceId = dev.id
        if (body.name && dev.name !== body.name) await tx.tabDevice.update({ where: { id: dev.id }, data: { name: body.name } })
      } else {
        if (active) throw new HttpError(409, 'Esta mesa já tem uma comanda aberta. Atualize a página para entrar nela.', 'TAB_EXISTS')
        if (settings.staffOpensTables) throw new HttpError(403, 'Aqui a mesa é aberta por um atendente. Chame alguém para começar.', 'STAFF_ONLY')
        if (!body.partySize) throw new HttpError(400, 'Informe quantas pessoas estão na mesa.', 'PARTY_SIZE_REQUIRED')
        newTab = true
        tabId = '' // preenchido abaixo, depois de conferir os preços
        deviceId = ''
      }

      // 3. Comanda nova (se for o caso). Se algo abaixo falhar (preço, opção, produto fora do ar), a transação inteira volta e a comanda nem nasce.
      if (newTab) {
        const tab = await tx.tab.create({ data: { companyId, tableId: table.id, serviceFeeBps: settings.serviceFeeBps, partySize: body.partySize! } })
        const dev = await tx.tabDevice.create({ data: { companyId, tabId: tab.id, tokenHash: hash, label: 'Celular 1', name: body.name ?? null } })
        tabId = tab.id
        deviceId = dev.id
      }

      // 4. Preço no servidor, conferência do total, limite da fila e gravação (lib/placeOrder.ts).
      const order = await placeOrder(tx, {
        companyId, tabId, deviceId, idempotencyKey: body.idempotencyKey, note: body.note, expectedTotalCents: body.expectedTotalCents,
        items: body.items.map((i) => ({ productId: i.productId, quantity: i.quantity, note: i.note ?? null, choices: i.choices, dinerName: i.dinerName ?? null })),
        capPending: !newTab, stock: req.tenant!.features.includes('stock'),
        sendToKitchen: !settings.ordersViaCounter, // "pedido passa pelo balcão": fica esperando o balcão enviar à cozinha
      })
      return { order, tabId, replay: false as const, newTab }
    })

    // O aviso para a cozinha sai DEPOIS de gravar de verdade (se saísse antes e a gravação falhasse, a cozinha veria um pedido fantasma).
    // Pedido que abriu a comanda também ocupa a mesa: o garçom é avisado de "mesa ocupada" como quando a mesa abre pelo cadastro.
    if (!done.replay && done.newTab) events.publish(companyId, { type: 'tab.opened', tabId: done.tabId, tableNumber: table.number })
    if (!done.replay) events.publish(companyId, { type: 'order.created', orderId: done.order.id, number: done.order.number, tabId: done.tabId, tableNumber: table.number, viaCounter: done.order.sentToKitchenAt == null })

    res.status(done.replay ? 200 : 201).json({
      replay: done.replay,
      tabId: done.tabId,
      order: { id: done.order.id, number: done.order.number, status: done.order.status, totalCents: done.order.totalCents, createdAt: done.order.createdAt },
    })
  })

  // ───────────── Pedir a conta ("Encerrar comanda") ─────────────
  r.post('/table/:code/bill', async (req, res) => {
    const companyId = req.tenant!.id
    const table = await tableByCode(req)
    const token = requireToken(req)
    // A tela "Como você quer pagar?" manda a forma e quem paga; sem corpo (versão antiga do app, ou "decidir com o atendente") fica em branco.
    const choice = parse(billChoiceSchema, req.body ?? {})

    const out = await db.$transaction(async (tx) => {
      await lockTable(tx, table.id) // só a MESA (v30): pedir a conta não espera as outras mesas; quem cobra também trava esta mesa
      const active = await activeTab(tx, companyId, table.id)
      const dev = active ? await deviceOn(tx, companyId, active.id, token) : null
      if (!active || !dev) throw new HttpError(409, 'Sua comanda mudou. Atualize a página.', 'TAB_CHANGED')
      if (active.status === 'PAYING') throw new HttpError(409, 'A cobrança já foi enviada. Aguarde o atendente.', 'PAYING')
      if (active.status === 'OPEN') {
        const orders = await tx.order.findMany({ where: { companyId, tabId: active.id }, select: { status: true, totalCents: true } })
        if (!orders.some((o) => o.status !== 'CANCELED')) throw new HttpError(409, 'Não há nada para pagar nesta comanda.', 'NOTHING_TO_PAY')
        // "Individual": só este celular quer pagar a parte dele. A comanda NÃO muda de estado, então quem ainda está pedindo continua pedindo.
        if (choice.scope === 'INDIVIDUAL') {
          const same = dev.billRequestedAt != null && (dev.billMethod ?? null) === (choice.method ?? null)
          if (!same) await tx.tabDevice.update({ where: { id: dev.id }, data: { billRequestedAt: dev.billRequestedAt ?? new Date(), billMethod: choice.method ?? null } })
          return { changed: !same, individual: true as const, person: dev.name ?? dev.label, tabId: active.id, deviceId: dev.id }
        }
        await tx.tab.update({ where: { id_companyId: { id: active.id, companyId } }, data: { status: 'BILL_REQUESTED', billRequestedAt: new Date(), billMethod: choice.method ?? null, billScope: choice.scope ?? null } })
        return { changed: true, individual: false as const, person: null, tabId: active.id, deviceId: dev.id }
      }
      // Já estava pedida: repetir o toque não faz mal. Se vier uma forma de pagamento nova (a pessoa mudou de ideia antes da cobrança), vale a nova.
      if (active.status === 'BILL_REQUESTED' && (choice.method || choice.scope) && (choice.method !== (active.billMethod ?? undefined) || choice.scope !== (active.billScope ?? undefined))) {
        await tx.tab.update({ where: { id_companyId: { id: active.id, companyId } }, data: { billMethod: choice.method ?? null, billScope: choice.scope ?? null } })
        return { changed: true, individual: false as const, person: null, tabId: active.id, deviceId: dev.id }
      }
      return { changed: false, individual: false as const, person: null, tabId: active.id, deviceId: dev.id }
    })
    if (out.changed) events.publish(companyId, { type: 'tab.bill_requested', tabId: out.tabId, tableNumber: table.number, ...(out.individual ? { scope: 'INDIVIDUAL', person: out.person } : {}) })
    noStore(res)
    res.json(await statePayload(req, table, { phase: out.individual ? 'OPEN' : 'BILL_REQUESTED', tabId: out.tabId, deviceId: out.deviceId }))
  })

  // ───────────── Voltar a pedir ("Quero pedir mais") ─────────────
  // Só enquanto a cobrança NÃO foi enviada (D2). Em pagamento, só o atendente reabre (D5).
  r.post('/table/:code/reopen', async (req, res) => {
    const companyId = req.tenant!.id
    const table = await tableByCode(req)
    const token = requireToken(req)

    const out = await db.$transaction(async (tx) => {
      await lockTable(tx, table.id) // só a MESA (v30): pedir a conta não espera as outras mesas; quem cobra também trava esta mesa
      const active = await activeTab(tx, companyId, table.id)
      const dev = active ? await deviceOn(tx, companyId, active.id, token) : null
      if (!active || !dev) throw new HttpError(409, 'Sua comanda mudou. Atualize a página.', 'TAB_CHANGED')
      if (active.status === 'PAYING') throw new HttpError(409, 'A cobrança já foi enviada. Chame um atendente para pedir mais.', 'PAYING')
      if (active.status === 'BILL_REQUESTED') {
        await tx.tab.update({ where: { id_companyId: { id: active.id, companyId } }, data: { status: 'OPEN', billRequestedAt: null, billMethod: null, billScope: null } })
        await tx.tabDevice.updateMany({ where: { companyId, tabId: active.id }, data: { billRequestedAt: null, billMethod: null } })
        return { changed: true, tabId: active.id, deviceId: dev.id }
      }
      // Pediu só a parte dele e mudou de ideia: tira o aviso deste celular (a comanda já estava aberta).
      if (dev.billRequestedAt) {
        await tx.tabDevice.update({ where: { id: dev.id }, data: { billRequestedAt: null, billMethod: null } })
        return { changed: true, tabId: active.id, deviceId: dev.id }
      }
      return { changed: false, tabId: active.id, deviceId: dev.id }
    })
    if (out.changed) events.publish(companyId, { type: 'tab.reopened', tabId: out.tabId, tableNumber: table.number })
    noStore(res)
    res.json(await statePayload(req, table, { phase: 'OPEN', tabId: out.tabId, deviceId: out.deviceId }))
  })

  // ───────────── Sino do garçom (recurso "waiter_bell") ─────────────
  /**
   * Chama o garçom. Só pode haver UM chamado aberto por mesa (índice único no banco): apertar de novo devolve o chamado que já existe,
   * então ninguém consegue inundar a tela da equipe. Novos chamados por mesa também têm limite (a equipe resolve, o cliente aperta de novo...).
   * Precisa do cookie do aparelho (ou seja, ter entrado na mesa pelo QR/NFC), mas NÃO precisa de comanda: quem ainda não pediu também pode chamar.
   */
  r.post('/table/:code/bell', requireFeature('waiter_bell'), async (req, res) => {
    const companyId = req.tenant!.id
    const table = await tableByCode(req)
    requireToken(req)
    const open = () => db.waiterCall.findFirst({ where: { companyId, tableId: table.id, resolvedAt: null } })
    let call = await open()
    let created = false
    if (!call) {
      if (bellRings.blockedFor(table.id) > 0) throw new HttpError(429, 'Você já chamou várias vezes. Aguarde um instante: a equipe foi avisada.', 'RATE_LIMITED')
      // `skipDuplicates` = "se já existe um chamado aberto (índice único), não crie outro e não dê erro": vale também para dois toques simultâneos.
      created = (await db.waiterCall.createMany({ data: [{ companyId, tableId: table.id }], skipDuplicates: true })).count === 1
      call = (await open()) ?? (await open())
      if (!call) throw new HttpError(409, 'O chamado acabou de ser atendido. Se precisar, chame de novo.', 'CALL_JUST_RESOLVED')
      if (created) bellRings.fail(table.id)
    }
    if (created) events.publish(companyId, { type: 'call.created', callId: call.id, tableNumber: table.number })
    noStore(res)
    res.status(created ? 201 : 200).json({ called: true, alreadyOpen: !created, since: call.createdAt })
  })

  // ───────────── Avaliação depois de pagar (recurso "reviews") ─────────────
  /** Uma por comanda, só de quem estava nela, só depois de paga, e só enquanto o "obrigado" ainda aparece (janela de 2 h). */
  r.post('/table/:code/review', requireFeature('reviews'), async (req, res) => {
    const companyId = req.tenant!.id
    const table = await tableByCode(req)
    const token = requireToken(req)
    const body = parse(reviewBody, req.body)
    const dev = await db.tabDevice.findFirst({
      where: { companyId, tokenHash: hashDeviceToken(token), leftAt: null, tab: { tableId: table.id, status: 'PAID', paidAt: { gte: new Date(Date.now() - THANKS_WINDOW_MS) } } },
      orderBy: { createdAt: 'desc' },
      select: { tabId: true },
    })
    if (!dev) throw new HttpError(409, 'Você só pode avaliar depois que a comanda for paga.', 'NOT_PAID')
    let review
    try {
      review = await db.review.create({ data: { companyId, tabId: dev.tabId, rating: body.rating, comment: body.comment ? body.comment : null } })
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new HttpError(409, 'Esta comanda já foi avaliada. Obrigado!', 'ALREADY_REVIEWED')
      throw e
    }
    events.publish(companyId, { type: 'review.created', reviewId: review.id, tabId: dev.tabId, tableNumber: table.number, rating: review.rating, low: review.rating <= LOW_RATING_MAX })
    noStore(res)
    res.status(201).json({ ok: true })
  })

  // ───────────── Cartão de fidelidade (recurso "loyalty") ─────────────
  const consentBody = z.object({
    name: customerNameSchema,
    phone: phoneSchema,
    consent: z.literal(true, { error: 'Marque que você concorda para criar o cartão.' }),
  })

  /**
   * O cliente cria o cartão (ou liga a comanda a um cartão que já existe) e a comanda passa a valer carimbo. Só quem está NA comanda
   * (aparelho dela) pode, enquanto ela aceita (aberta, conta pedida, em pagamento) ou na janela do "obrigado" depois de paga.
   * Depois de paga, o carimbo entra na hora. Regras de privacidade e de identidade: lib/loyalty.ts.
   */
  /** O aparelho deste celular, se ele está numa comanda que ainda aceita cartão (ou na janela do "obrigado" depois de paga). */
  async function loyaltyDevice(req: Request, table: { id: string }) {
    const token = requireToken(req)
    const since = new Date(Date.now() - THANKS_WINDOW_MS)
    const dev = await db.tabDevice.findFirst({
      where: {
        companyId: req.tenant!.id, tokenHash: hashDeviceToken(token), leftAt: null,
        tab: { tableId: table.id, OR: [{ status: { in: [...ACTIVE_TAB_STATUSES] } }, { status: 'PAID', paidAt: { gte: since } }] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, label: true, tabId: true, tab: { select: { status: true } } },
    })
    if (!dev) throw new HttpError(409, 'Entre na mesa para criar o cartão.', 'NOT_JOINED')
    return dev
  }
  const loyaltyLimit = (req: Request) => {
    const ip = req.ip ?? '-'
    if (loyaltyHits.blockedFor(ip) > 0) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos.', 'RATE_LIMITED')
    loyaltyHits.fail(ip)
  }

  r.post('/table/:code/loyalty/join', requireFeature('loyalty'), async (req, res) => {
    const companyId = req.tenant!.id
    loyaltyLimit(req)
    const table = await tableByCode(req)
    const body = parse(consentBody, req.body)
    const program = await loadProgram(db, companyId)
    if (!program || !program.active) throw new HttpError(409, 'O cartão de fidelidade não está disponível agora.', 'PROGRAM_OFF')
    const dev = await loyaltyDevice(req, table)

    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, dev.tabId) // e a mesa (v30)
      return joinCustomer(tx, companyId, { tabId: dev.tabId, name: body.name, phone: body.phone, token: readCustomerToken(req), features: req.tenant!.features, device: dev })
    })
    if (out.token) res.cookie(CUSTOMER_COOKIE, out.token, customerCookieOpts)
    events.publish(companyId, { type: 'loyalty.updated', tabId: dev.tabId })
    if (out.stamp?.stamped) events.publish(companyId, { type: 'loyalty.stamped', tabId: dev.tabId })
    noStore(res)
    // Responde com o estado da mesa já com o cartão (o cookie novo ainda não está no `req`, então passamos o crachá na mão).
    if (out.token) (req.cookies as Record<string, string>)[CUSTOMER_COOKIE] = out.token
    res.status(out.created ? 201 : 200).json(await statePayload(req, table, { phase: dev.tab.status as Phase, tabId: dev.tabId, deviceId: dev.id }))
  })

  /** Quem já tem o cartão neste celular liga a comanda de hoje a ele com um toque (sem digitar o WhatsApp de novo). */
  r.post('/table/:code/loyalty/use', requireFeature('loyalty'), async (req, res) => {
    const companyId = req.tenant!.id
    loyaltyLimit(req)
    const table = await tableByCode(req)
    const program = await loadProgram(db, companyId)
    if (!program || !program.active) throw new HttpError(409, 'O cartão de fidelidade não está disponível agora.', 'PROGRAM_OFF')
    const dev = await loyaltyDevice(req, table)
    const out = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      await lockTableOfTab(tx, companyId, dev.tabId) // e a mesa (v30)
      return useMyCard(tx, companyId, { tabId: dev.tabId, token: readCustomerToken(req), features: req.tenant!.features, device: dev })
    })
    events.publish(companyId, { type: 'loyalty.updated', tabId: dev.tabId })
    if (out.stamp?.stamped) events.publish(companyId, { type: 'loyalty.stamped', tabId: dev.tabId })
    noStore(res)
    res.json(await statePayload(req, table, { phase: dev.tab.status as Phase, tabId: dev.tabId, deviceId: dev.id }))
  })

  /** "Apagar meus dados" (LGPD): o cliente que tem o crachá deste celular apaga o próprio cartão. Os carimbos ficam no livro, sem nome nem telefone. */
  r.delete('/table/:code/loyalty/me', requireFeature('loyalty'), async (req, res) => {
    const companyId = req.tenant!.id
    await tableByCode(req)
    const token = readCustomerToken(req)
    if (!token) throw new HttpError(409, 'Este celular não tem um cartão.', 'NO_CARD')
    const done = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const c = await tx.loyaltyCustomer.findFirst({ where: { companyId, tokenHash: hashCustomerToken(token), anonymizedAt: null }, select: { id: true } })
      return c ? anonymizeCustomer(tx, companyId, c.id) : false
    })
    res.clearCookie(CUSTOMER_COOKIE, { path: '/api/tenant' })
    if (done) events.publish(companyId, { type: 'loyalty.updated' })
    noStore(res)
    res.json({ ok: true, deleted: done })
  })

  return r
}
