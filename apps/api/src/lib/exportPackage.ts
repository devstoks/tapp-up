/**
 * Pacote de exportação de UMA empresa: tudo que a plataforma guarda sobre ela, num arquivo só, para levar para outro lugar
 * (outra VPS, outra plataforma) ou guardar como cópia.
 *
 * Como cada dado de empresa carrega o `companyId`, exportar = reunir tudo que tem aquele companyId.
 * REGRA PARA O FUTURO: toda tabela nova com `companyId` (cardápio, pedidos, mesas, filiais…) precisa ganhar uma seção aqui,
 * e sair da lista `pending`. Se esquecer, o pacote fica incompleto sem avisar — por isso a lista existe e o teste confere.
 *
 * O arquivo contém dados de contato e financeiros do cliente: é confidencial.
 */
import type { Tx } from '../db.js'
import { HttpError } from './errors.js'

export const EXPORT_FORMAT = 'upvo-company-export'
export const EXPORT_FORMAT_VERSION = 3

/** Módulos que ainda não existem na plataforma (por isso ainda não há o que exportar deles). */
export const EXPORT_PENDING_MODULES = ['filiais'] as const

export type ExportOptions = { includeBilling: boolean; includeAudit: boolean; exportedBy: string }

const iso = (d: Date | null) => (d ? d.toISOString() : null)

export async function buildCompanyExport(tx: Tx, companyId: string, opts: ExportOptions) {
  const c = await tx.company.findUnique({ where: { id: companyId }, include: { features: { orderBy: { featureKey: 'asc' } }, server: { select: { slug: true, isPrimary: true } } } })
  if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')

  // Modo demonstração ligado: os dados do restaurante são fictícios, e levá-los para outro lugar misturaria mentira com cadastro real.
  const demo = await tx.companyFeature.findUnique({ where: { companyId_featureKey: { companyId, featureKey: 'demo_data' } }, select: { enabled: true } })
  if (demo?.enabled) throw new HttpError(409, 'Esta empresa está em modo demonstração (dados fictícios). Desligue o modo demonstração antes de exportar.', 'DEMO_ON')

  const charges = opts.includeBilling ? await tx.charge.findMany({ where: { companyId }, orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }] }) : null
  const audit = opts.includeAudit ? await tx.auditLog.findMany({ where: { companyId }, orderBy: { id: 'asc' } }) : null

  const omitted: string[] = []
  if (!charges) omitted.push('charges')
  if (!audit) omitted.push('audit')

  // Os dados do restaurante (cardápio, mesas, contas, fotos) moram no banco do servidor DA EMPRESA. Se ela mora num servidor
  // secundário, este banco (o do painel) não os tem: o pacote avisa em vez de sair "completo" e vazio. Nesse caso a exportação
  // dos dados do restaurante tem que ser feita no próprio servidor secundário (script de migração, Dia 4).
  const tenant = c.server.isPrimary ? await buildTenantData(tx, companyId) : null

  return {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    exportedBy: opts.exportedBy,
    // O que ficou de fora porque quem exportou não tem a permissão daquela parte (ex.: cobranças exigem billing.read).
    omittedForPermission: omitted,
    // Módulos que ainda não existem na plataforma. Quando existirem, passam a ter seção própria aqui.
    pendingModules: [...EXPORT_PENDING_MODULES],
    company: {
      id: c.id, slug: c.slug, name: c.name, status: c.status, statusReason: c.statusReason,
      contactName: c.contactName, contactPhone: c.contactPhone, contactEmail: c.contactEmail,
      tablesCount: c.tablesCount, contractMonths: c.contractMonths,
      basePriceCents: opts.includeBilling ? c.basePriceCents : null, billingDay: opts.includeBilling ? c.billingDay : null,
      storageQuotaMb: c.storageQuotaMb, notes: c.notes, niche: c.niche, brandPreset: c.brandPreset, createdAt: iso(c.createdAt), updatedAt: iso(c.updatedAt),
    },
    tenantData: tenant
      ? { included: true, server: c.server.slug, note: 'As fotos, a marca da loja (logo e banner; arquivos com kind BRAND_*, sem produto) e as imagens dos banners da Vitrine (kind PROMO_BANNER) NÃO estão neste JSON: ficam na pasta de uploads do servidor, em <pasta>/<id da empresa>/. Copie a pasta junto. As senhas das contas também não saem: gere um novo link de acesso do dono.' }
      : { included: false, server: c.server.slug, note: `Os dados do restaurante moram no servidor "${c.server.slug}" e não estão neste arquivo. Exporte-os pelo próprio servidor.` },
    ...(tenant ?? {}),
    features: c.features.map((f) => ({ key: f.featureKey, enabled: f.enabled, priceCents: opts.includeBilling ? f.priceCents : null })),
    charges: charges?.map((x) => ({
      id: x.id, kind: x.kind, referenceMonth: x.referenceMonth, description: x.description, amountCents: x.amountCents,
      dueDate: x.dueDate.toISOString().slice(0, 10), status: x.status, paidAt: iso(x.paidAt), paidMethod: x.paidMethod, note: x.note,
      lines: x.lines, createdAt: iso(x.createdAt),
    })) ?? null,
    audit: audit?.map((a) => ({
      id: a.id.toString(), createdAt: iso(a.createdAt), kind: a.kind, action: a.action, actorHandle: a.actorHandle,
      summary: a.summary, details: a.details, ip: a.ip,
    })) ?? null,
  }
}

/** Tudo que o restaurante cadastrou. NUNCA inclui senha (nem hash). */
async function buildTenantData(tx: Tx, companyId: string) {
  const [users, categories, products, files, tables, settings, groups, tabs, orders, payments, calls, reviews, payAccount, cashClosings, stockItems, recipeLines, stockMovements, loyaltyProgram, loyaltyCustomers, loyaltyLedger, tabMemberCards, banners, showcases] = await Promise.all([
    tx.companyUser.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
    tx.category.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
    tx.product.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
    tx.storedFile.findMany({ where: { companyId }, orderBy: [{ productId: 'asc' }, { position: 'asc' }] }),
    tx.cafeTable.findMany({ where: { companyId }, orderBy: { number: 'asc' } }),
    tx.companySettings.findUnique({ where: { companyId } }),
    tx.optionGroup.findMany({ where: { companyId }, orderBy: [{ productId: 'asc' }, { position: 'asc' }], include: { choices: { orderBy: { position: 'asc' } } } }),
    // Dispositivos: só id e apelido. O hash do cookie NÃO sai (e nem faz falta: é uma credencial).
    tx.tab.findMany({ where: { companyId }, orderBy: { openedAt: 'asc' }, include: { devices: { orderBy: { createdAt: 'asc' }, select: { id: true, label: true, name: true, createdAt: true } } } }),
    tx.order.findMany({ where: { companyId }, orderBy: { number: 'asc' }, include: { items: { orderBy: { id: 'asc' } } } }),
    tx.payment.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
    tx.waiterCall.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
    tx.review.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
    tx.paymentAccount.findUnique({ where: { companyId } }),
    tx.cashClosing.findMany({ where: { companyId }, orderBy: { closedAt: 'asc' } }),
    tx.stockItem.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
    tx.recipeLine.findMany({ where: { companyId }, orderBy: [{ productId: 'asc' }, { itemId: 'asc' }] }),
    tx.stockMovement.findMany({ where: { companyId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    tx.loyaltyProgram.findUnique({ where: { companyId } }),
    tx.loyaltyCustomer.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
    tx.loyaltyLedger.findMany({ where: { companyId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    tx.tabMemberCard.findMany({ where: { companyId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    tx.banner.findMany({ where: { companyId }, orderBy: [{ placement: 'asc' }, { position: 'asc' }] }),
    tx.showcase.findMany({ where: { companyId }, orderBy: { position: 'asc' } }),
  ])
  // Estoque das opções e combos (v43/v44).
  const [choiceLines, components] = await Promise.all([
    tx.optionChoiceLine.findMany({ where: { companyId }, orderBy: [{ choiceId: 'asc' }, { itemId: 'asc' }] }),
    tx.productComponent.findMany({ where: { companyId }, orderBy: [{ productId: 'asc' }, { componentProductId: 'asc' }] }),
  ])
  return {
    companyUsers: users.map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, position: u.position, active: u.active, lastLoginAt: iso(u.lastLoginAt), tutorialSeenAt: iso(u.tutorialSeenAt), createdAt: iso(u.createdAt) })),
    categories: categories.map((x) => ({ id: x.id, name: x.name, createdAt: iso(x.createdAt) })),
    products: products.map((p) => ({
      id: p.id, categoryId: p.categoryId, name: p.name, description: p.description, priceCents: p.priceCents, active: p.active,
      prepMinMinutes: p.prepMinMinutes, prepMaxMinutes: p.prepMaxMinutes, servesMin: p.servesMin, servesMax: p.servesMax, createdAt: iso(p.createdAt),
    })),
    files: files.map((f) => ({ id: f.id, kind: f.kind, fileName: f.fileName, mime: f.mime, bytes: f.bytes, productId: f.productId, choiceId: f.choiceId, bannerId: f.bannerId, position: f.position, location: f.location, durationMs: f.durationMs, createdAt: iso(f.createdAt) })),
    tables: tables.map((t) => ({ id: t.id, number: t.number, qrCode: t.qrCode, nfcCode: t.nfcCode, createdAt: iso(t.createdAt), deactivatedAt: iso(t.deactivatedAt) })),
    settings: settings ? { serviceFeeBps: settings.serviceFeeBps, staffOpensTables: settings.staffOpensTables, ordersViaCounter: settings.ordersViaCounter, printTickets: settings.printTickets, autoPrintOrders: settings.autoPrintOrders, counterGetsAlerts: settings.counterGetsAlerts, payWholeTable: settings.payWholeTable, menuTheme: settings.menuTheme, wifiName: settings.wifiName, wifiPassword: settings.wifiPassword, googleReviewUrl: settings.googleReviewUrl, brandPreset: settings.brandPreset, setupCompletedAt: iso(settings.setupCompletedAt) } : null,
    optionGroups: groups.map((g) => ({
      id: g.id, productId: g.productId, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, position: g.position,
      choices: g.choices.map((c) => ({ id: c.id, name: c.name, priceDeltaCents: c.priceDeltaCents, active: c.active, position: c.position, scaleBps: c.scaleBps, usesProductId: c.usesProductId })),
    })),
    tabs: tabs.map((t) => ({
      id: t.id, tableId: t.tableId, customerId: t.customerId, status: t.status, partySize: t.partySize, serviceFeeBps: t.serviceFeeBps, openedByUserId: t.openedByUserId,
      openedAt: iso(t.openedAt), billRequestedAt: iso(t.billRequestedAt), billMethod: t.billMethod, billScope: t.billScope, paidAt: iso(t.paidAt), canceledAt: iso(t.canceledAt), cancelReason: t.cancelReason,
      devices: t.devices.map((d) => ({ id: d.id, label: d.label, name: d.name, createdAt: iso(d.createdAt) })),
    })),
    orders: orders.map((o) => ({
      id: o.id, tabId: o.tabId, deviceId: o.deviceId, number: o.number, status: o.status, note: o.note, totalCents: o.totalCents,
      createdAt: iso(o.createdAt), sentToKitchenAt: iso(o.sentToKitchenAt), preparingAt: iso(o.preparingAt), readyAt: iso(o.readyAt), deliveredAt: iso(o.deliveredAt), canceledAt: iso(o.canceledAt), cancelReason: o.cancelReason,
      items: o.items.map((i) => ({ id: i.id, productId: i.productId, name: i.name, unitPriceCents: i.unitPriceCents, quantity: i.quantity, note: i.note, dinerName: i.dinerName, choices: i.choices })),
    })),
    payments: payments.map((x) => ({
      id: x.id, tabId: x.tabId, method: x.method, status: x.status, amountCents: x.amountCents, externalId: x.externalId, note: x.note,
      createdByUserId: x.createdByUserId, createdAt: iso(x.createdAt), approvedAt: iso(x.approvedAt),
    })),
    // Conta de pagamento: SÓ o que não é segredo. Token e assinatura NÃO saem (nem criptografados: a chave do servidor novo é outra).
    // Quem muda de servidor reconecta o Mercado Pago em Ajustes.
    paymentAccount: payAccount ? { provider: payAccount.provider, terminalId: payAccount.terminalId, tokenHint: payAccount.tokenHint, connectedAt: iso(payAccount.createdAt) } : null,
    waiterCalls: calls.map((c) => ({ id: c.id, tableId: c.tableId, createdAt: iso(c.createdAt), resolvedAt: iso(c.resolvedAt), resolvedByUserId: c.resolvedByUserId })),
    reviews: reviews.map((r) => ({ id: r.id, tabId: r.tabId, rating: r.rating, comment: r.comment, createdAt: iso(r.createdAt) })),
    cashClosings: cashClosings.map((c) => ({
      id: c.id, closedAt: iso(c.closedAt), periodStart: iso(c.periodStart), closedByUserId: c.closedByUserId, closedByName: c.closedByName,
      expected: c.expected, counted: c.counted, differences: c.differences,
      expectedTotalCents: c.expectedTotalCents, countedTotalCents: c.countedTotalCents, differenceCents: c.differenceCents, note: c.note,
    })),
    // Estoque: o saldo NÃO é exportado porque não existe guardado; ele é a soma do livro (stockMovements) de cada insumo.
    stockItems: stockItems.map((i) => ({ id: i.id, name: i.name, unit: i.unit, minQty: i.minQty, active: i.active, createdAt: iso(i.createdAt) })),
    recipeLines: recipeLines.map((l) => ({ id: l.id, productId: l.productId, itemId: l.itemId, qty: l.qty })),
    optionChoiceLines: choiceLines.map((l) => ({ id: l.id, choiceId: l.choiceId, itemId: l.itemId, qty: l.qty })),
    productComponents: components.map((c) => ({ id: c.id, productId: c.productId, componentProductId: c.componentProductId, qty: c.qty })),
    stockMovements: stockMovements.map((m) => ({
      id: m.id, itemId: m.itemId, kind: m.kind, qty: m.qty, orderId: m.orderId, note: m.note,
      createdByUserId: m.createdByUserId, createdByName: m.createdByName, createdAt: iso(m.createdAt),
    })),
    // Fidelidade: o saldo NÃO é exportado (é a soma do livro). O crachá do celular (tokenHash) e a janela de liberação NÃO saem: são credenciais.
    // Cliente apagado (LGPD) sai sem nome e sem telefone, como está no banco.
    loyaltyProgram: loyaltyProgram
      ? { active: loyaltyProgram.active, stampsNeeded: loyaltyProgram.stampsNeeded, rewardLabel: loyaltyProgram.rewardLabel, rewardCents: loyaltyProgram.rewardCents, minPurchaseCents: loyaltyProgram.minPurchaseCents }
      : null,
    loyaltyCustomers: loyaltyCustomers.map((c) => ({
      id: c.id, name: c.name, phone: c.phone, consentAt: iso(c.consentAt), consentVersion: c.consentVersion, createdAt: iso(c.createdAt), anonymizedAt: iso(c.anonymizedAt),
    })),
    loyaltyLedger: loyaltyLedger.map((l) => ({
      id: l.id, customerId: l.customerId, kind: l.kind, qty: l.qty, tabId: l.tabId, paymentId: l.paymentId, note: l.note,
      createdByUserId: l.createdByUserId, createdByName: l.createdByName, createdAt: iso(l.createdAt),
    })),
    // Cartão de fidelidade de cada pessoa da comanda (quem é quem na mesa). A pessoa em si não é uma tabela: vem dos nomes dos celulares e dos itens.
    // Vitrine do app do cliente: banners (a imagem de cada um é um arquivo PROMO_BANNER, em `files`) e fileiras de produtos.
    banners: banners.map((b) => ({
      id: b.id, placement: b.placement, title: b.title, text: b.text, ctaLabel: b.ctaLabel, action: b.action, productId: b.productId, categoryId: b.categoryId, url: b.url,
      active: b.active, position: b.position, startsOn: b.startsOn ? b.startsOn.toISOString().slice(0, 10) : null, endsOn: b.endsOn ? b.endsOn.toISOString().slice(0, 10) : null, createdAt: iso(b.createdAt),
    })),
    showcases: showcases.map((x) => ({ id: x.id, kind: x.kind, title: x.title, mode: x.mode, productIds: x.productIds, active: x.active, position: x.position, createdAt: iso(x.createdAt) })),
    tabMemberCards: tabMemberCards.map((m) => ({ id: m.id, tabId: m.tabId, memberKey: m.memberKey, memberName: m.memberName, customerId: m.customerId, createdByName: m.createdByName, createdAt: iso(m.createdAt) })),
  }
}
