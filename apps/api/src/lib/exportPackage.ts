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
export const EXPORT_FORMAT_VERSION = 2

/** Módulos que ainda não existem na plataforma (por isso ainda não há o que exportar deles). */
export const EXPORT_PENDING_MODULES = ['pedidos', 'personalizacao', 'filiais'] as const

export type ExportOptions = { includeBilling: boolean; includeAudit: boolean; exportedBy: string }

const iso = (d: Date | null) => (d ? d.toISOString() : null)

export async function buildCompanyExport(tx: Tx, companyId: string, opts: ExportOptions) {
  const c = await tx.company.findUnique({ where: { id: companyId }, include: { features: { orderBy: { featureKey: 'asc' } }, server: { select: { slug: true, isPrimary: true } } } })
  if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')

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
      storageQuotaMb: c.storageQuotaMb, notes: c.notes, createdAt: iso(c.createdAt), updatedAt: iso(c.updatedAt),
    },
    tenantData: tenant
      ? { included: true, server: c.server.slug, note: 'As fotos (arquivos) NÃO estão neste JSON: ficam na pasta de uploads do servidor, em <pasta>/<id da empresa>/. Copie a pasta junto. As senhas das contas também não saem: gere um novo link de acesso do dono.' }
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
  const [users, categories, products, files, tables] = await Promise.all([
    tx.companyUser.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
    tx.category.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
    tx.product.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
    tx.storedFile.findMany({ where: { companyId }, orderBy: [{ productId: 'asc' }, { position: 'asc' }] }),
    tx.cafeTable.findMany({ where: { companyId }, orderBy: { number: 'asc' } }),
  ])
  return {
    companyUsers: users.map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, active: u.active, lastLoginAt: iso(u.lastLoginAt), createdAt: iso(u.createdAt) })),
    categories: categories.map((x) => ({ id: x.id, name: x.name, createdAt: iso(x.createdAt) })),
    products: products.map((p) => ({
      id: p.id, categoryId: p.categoryId, name: p.name, description: p.description, priceCents: p.priceCents, active: p.active,
      prepMinMinutes: p.prepMinMinutes, prepMaxMinutes: p.prepMaxMinutes, servesMin: p.servesMin, servesMax: p.servesMax, createdAt: iso(p.createdAt),
    })),
    files: files.map((f) => ({ id: f.id, kind: f.kind, fileName: f.fileName, mime: f.mime, bytes: f.bytes, productId: f.productId, position: f.position, createdAt: iso(f.createdAt) })),
    tables: tables.map((t) => ({ id: t.id, number: t.number, qrCode: t.qrCode, nfcCode: t.nfcCode, createdAt: iso(t.createdAt) })),
  }
}
