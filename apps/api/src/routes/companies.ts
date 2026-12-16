import express, { Router } from 'express'
import { z } from 'zod'
import type { Prisma } from '../generated/prisma/client.js'
import { at, writeAudit } from '../lib/audit.js'
import { actorOf, can, requirePermission } from '../lib/auth.js'
import { deleteBrandImage, isBrandKind, loadBrand, saveBrandImage } from '../lib/brand.js'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { IMAGE_TYPES, MAX_IMAGE_BYTES, removeFiles } from '../lib/files.js'
import { hashSetupCode, newSetupCode, setupExpiry, SETUP_HOURS } from '../lib/setup.js'
import { MB, companyUsage } from '../lib/storageUsage.js'
import { FEATURE_CATALOG, featureDef, monthlyBreakdown, slugProblem, todayInSaoPaulo } from '../shared/catalog.js'
import { DEFAULT_PRESET_ID, isNicheKey, isPresetId } from '../shared/identity.js'
import { buildCompanyExport } from '../lib/exportPackage.js'
import { copyCompany } from '../lib/companyCopy.js'
import type { Ctx } from '../app.js'

const STATUSES = ['ONBOARDING', 'ACTIVE', 'SUSPENDED', 'CANCELED'] as const
const STATUS_PT: Record<string, string> = { ONBOARDING: 'em implantação', ACTIVE: 'ativa', SUSPENDED: 'suspensa', CANCELED: 'cancelada' }

const text = (max: number) => z.string().trim().max(max)
const optText = (max: number) => text(max).transform((v) => (v === '' ? null : v)).nullable().optional()

const nicheField = z.union([z.string().trim().refine(isNicheKey, 'Escolha um tipo de negócio da lista.'), z.null()])
const presetField = z.string().trim().refine(isPresetId, 'Escolha uma cor da lista.')

const createSchema = z.object({
  name: text(80).min(2, 'Informe o nome da empresa.'),
  slug: z.string().trim().toLowerCase(),
  contactName: optText(80),
  contactPhone: optText(30),
  contactEmail: optText(120),
  tablesCount: z.number().int().min(0).max(5000).default(0),
  contractMonths: z.union([z.literal(6), z.literal(12)]).nullable().optional(),
  /** Em qual servidor a empresa vai morar. Vazio = servidor principal. */
  serverId: z.string().uuid().optional(),
  niche: nicheField.optional(),
  brandPreset: presetField.optional(),
})

const patchSchema = z.object({
  name: text(80).min(2).optional(),
  contactName: optText(80),
  contactPhone: optText(30),
  contactEmail: optText(120),
  tablesCount: z.number().int().min(0).max(5000).optional(),
  contractMonths: z.union([z.literal(6), z.literal(12)]).nullable().optional(),
  notes: optText(2000),
  storageQuotaMb: z.number().int().min(100).max(1_048_576).optional(),
  // preço e vencimento exigem billing.write (conferido na rota)
  basePriceCents: z.number().int().min(0).max(100_000_00).optional(),
  billingDay: z.number().int().min(1).max(28).optional(),
  niche: nicheField.optional(),
  brandPreset: presetField.optional(),
  /** A empresa tinha escolhido a própria cor (Ajustes) e ela vale no lugar da da UPVO; true = apagar essa escolha e usar a da UPVO. */
  clearCompanyBrandPreset: z.literal(true).optional(),
})

export function companyRoutes({ db, cfg, tenants, loadTests }: Ctx) {
  const r = Router()

  /** Situação de pagamento de uma empresa a partir das cobranças pendentes. */
  const paymentState = (pending: { dueDate: Date; amountCents: number }[], today: string) => {
    let pendingCents = 0
    let overdueCents = 0
    let nextDue: string | null = null
    for (const c of pending) {
      const due = c.dueDate.toISOString().slice(0, 10)
      pendingCents += c.amountCents
      if (due < today) overdueCents += c.amountCents
      if (!nextDue || due < nextDue) nextDue = due
    }
    const state = overdueCents > 0 ? 'OVERDUE' : pendingCents > 0 ? 'PENDING' : 'OK'
    return { state, pendingCents, overdueCents, nextDue }
  }

  const brandOf = async (companyId: string, onThisServer: boolean) => {
    if (!onThisServer) return { editable: false, logo: null, banner: null, favicon: null }
    const b = await loadBrand(db, companyId)
    const dto = (f: { fileName: string; bytes: number } | null) => (f ? { path: `/api/tenant/media/${f.fileName}`, bytes: f.bytes } : null)
    return { editable: true, logo: dto(b.logo), banner: dto(b.banner), favicon: dto(b.favicon) }
  }

  r.get('/', requirePermission('companies.read'), async (req, res) => {
    const q = parse(z.object({ search: z.string().trim().max(80).optional(), status: z.enum(STATUSES).optional(), kind: z.enum(['real', 'clones']).optional() }), req.query)
    // Cópias do robô de carga ficam em Testes; empresas apagadas somem de tudo.
    const where: Prisma.CompanyWhereInput = { isLoadTest: false, archivedAt: null }
    if (q.status) where.status = q.status
    if (q.kind) where.isClone = q.kind === 'clones'
    if (q.search) where.OR = [{ name: { contains: q.search, mode: 'insensitive' } }, { slug: { contains: q.search.toLowerCase() } }]
    const companies = await db.company.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { features: { where: { enabled: true }, select: { featureKey: true } }, server: { select: { id: true, name: true, isPrimary: true } }, cloneOf: { select: { id: true, name: true } } },
    })
    const canBilling = can(req, 'billing.read')
    const pending = canBilling
      ? await db.charge.findMany({ where: { status: 'PENDING', companyId: { in: companies.map((c) => c.id) } }, select: { companyId: true, dueDate: true, amountCents: true } })
      : []
    const today = todayInSaoPaulo()
    // Logo (miniatura nas listas). Só empresas deste servidor: o arquivo das outras mora no servidor delas.
    const logoRows = await db.storedFile.findMany({
      where: { kind: 'BRAND_LOGO', companyId: { in: companies.filter((c) => c.server.isPrimary).map((c) => c.id) } },
      select: { companyId: true, fileName: true },
    })
    const logoOf = new Map(logoRows.map((l) => [l.companyId, `/api/tenant/media/${l.fileName}`]))
    res.json({
      companies: companies.map((c) => ({
        id: c.id, slug: c.slug, name: c.name, status: c.status, tablesCount: c.tablesCount, contractMonths: c.contractMonths,
        niche: c.niche, brandPreset: c.brandPreset, logoPath: logoOf.get(c.id) ?? null,
        server: c.server, isClone: c.isClone, cloneOf: c.cloneOf,
        features: c.features.map((f) => f.featureKey),
        storage: { usedBytes: Number(c.storageUsedBytes), quotaBytes: c.storageQuotaMb * MB },
        payment: canBilling ? paymentState(pending.filter((p) => p.companyId === c.id), today) : null,
        createdAt: c.createdAt,
      })),
    })
  })

  r.post('/', requirePermission('companies.write'), async (req, res) => {
    const body = parse(createSchema, req.body)
    const problem = slugProblem(body.slug)
    if (problem) throw new HttpError(400, problem, 'VALIDATION')
    const actor = actorOf(req)
    if (body.serverId && !can(req, 'servers.manage')) throw new HttpError(403, 'Escolher o servidor da empresa exige permissão de servidores.', 'FORBIDDEN')
    const company = await db.$transaction(async (tx) => {
      const server = body.serverId ? await tx.server.findUnique({ where: { id: body.serverId } }) : await tx.server.findFirst({ where: { isPrimary: true } })
      if (!server) throw new HttpError(400, 'Servidor não encontrado.', 'VALIDATION')
      if (!server.active) throw new HttpError(409, 'Esse servidor está desativado.', 'CONFLICT')
      const c = await tx.company.create({
        data: {
          serverId: server.id,
          slug: body.slug, name: body.name, contactName: body.contactName ?? null, contactPhone: body.contactPhone ?? null,
          contactEmail: body.contactEmail ?? null, tablesCount: body.tablesCount, contractMonths: body.contractMonths ?? null,
          niche: body.niche ?? null, brandPreset: body.brandPreset ?? DEFAULT_PRESET_ID,
        },
      })
      await writeAudit(tx, {
        action: 'company.created', actor, company: c, ip: req.ip,
        summary: `${at(actor)} cadastrou a empresa ${c.name} (${c.slug})`, details: { name: c.name, slug: c.slug },
      })
      return c
    })
    res.status(201).json({ company: { id: company.id, slug: company.slug } })
  })

  r.get('/:id', requirePermission('companies.read'), async (req, res) => {
    const c = await db.company.findUnique({ where: { id: String(req.params.id) }, include: { features: true, server: { select: { id: true, name: true, slug: true, isPrimary: true, publicHost: true } } } })
    if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
    const canBilling = can(req, 'billing.read')
    const charges = canBilling ? await db.charge.findMany({ where: { companyId: c.id }, orderBy: [{ dueDate: 'desc' }, { createdAt: 'desc' }] }) : []
    const today = todayInSaoPaulo()
    const breakdown = monthlyBreakdown(c, c.features)
    // Empresa no servidor principal: número AO VIVO (a tabela está aqui). Em servidor secundário: o último resumo que ele mandou.
    const live = c.server.isPrimary ? await companyUsage(db, c.id) : null
    const now = new Date()
    const own = c.server.isPrimary ? await db.companySettings.findUnique({ where: { companyId: c.id }, select: { brandPreset: true } }) : null
    res.json({
      storage: {
        quotaBytes: c.storageQuotaMb * MB,
        usedBytes: live ? live.usedBytes : Number(c.storageUsedBytes),
        files: live ? live.files : c.storageFiles,
        reportedAt: live ? now : c.storageReportedAt,
        live: !!live,
      },
      access: { pending: !!c.setupCodeHash && !!c.setupCodeExpiresAt && c.setupCodeExpiresAt > now, expiresAt: c.setupCodeExpiresAt },
      company: {
        id: c.id, slug: c.slug, name: c.name, status: c.status, statusReason: c.statusReason, contactName: c.contactName,
        contactPhone: c.contactPhone, contactEmail: c.contactEmail, tablesCount: c.tablesCount, contractMonths: c.contractMonths,
        basePriceCents: canBilling ? c.basePriceCents : null, billingDay: c.billingDay, storageQuotaMb: c.storageQuotaMb, notes: c.notes,
        niche: c.niche, brandPreset: c.brandPreset, companyBrandPreset: own?.brandPreset ?? null,
        createdAt: c.createdAt, server: c.server,
      },
      // Logo e banner moram no disco do servidor da empresa. Caminhos relativos: a tela os abre no endereço da própria empresa.
      // Empresa em servidor secundário: `editable: false` (os arquivos estão lá, não aqui; a própria empresa troca no painel dela).
      brand: await brandOf(c.id, c.server.isPrimary),
      // Todos os recursos do catálogo, ligados ou não, para a tela mostrar tudo que existe.
      features: FEATURE_CATALOG.map((def) => {
        const row = c.features.find((f) => f.featureKey === def.key)
        return {
          key: def.key, label: def.label, description: def.description, ready: def.ready,
          enabled: row?.enabled ?? false,
          listPriceCents: def.priceCents,
          priceCents: canBilling ? (row?.priceCents ?? null) : null,
        }
      }),
      billing: canBilling
        ? { ...paymentState(charges.filter((x) => x.status === 'PENDING'), today), monthly: breakdown, charges: charges.map((x) => ({
            id: x.id, kind: x.kind, referenceMonth: x.referenceMonth, description: x.description, amountCents: x.amountCents,
            dueDate: x.dueDate.toISOString().slice(0, 10), status: x.status, overdue: x.status === 'PENDING' && x.dueDate.toISOString().slice(0, 10) < today,
            paidAt: x.paidAt, paidMethod: x.paidMethod, note: x.note,
          })) }
        : null,
    })
  })

  /**
   * Mudar a empresa de servidor. Só troca a ONDE ela é atendida (e a partir daí o servidor antigo para de atendê-la);
   * mover os dados em si é outra etapa (exportar/importar). O aviso de DNS está na tela.
   */
  r.post('/:id/server', requirePermission('servers.manage'), async (req, res) => {
    const id = String(req.params.id)
    if (!z.string().uuid().safeParse(id).success) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
    const { serverId } = parse(z.object({ serverId: z.string().uuid('Escolha o servidor.') }), req.body)
    const actor = actorOf(req)
    const slug = await db.$transaction(async (tx) => {
      const c = await tx.company.findUnique({ where: { id }, include: { server: true } })
      if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      const target = await tx.server.findUnique({ where: { id: serverId } })
      if (!target) throw new HttpError(400, 'Servidor não encontrado.', 'VALIDATION')
      if (!target.active) throw new HttpError(409, 'Esse servidor está desativado.', 'CONFLICT')
      if (target.id === c.serverId) throw new HttpError(409, 'A empresa já está nesse servidor.', 'CONFLICT')
      await tx.company.update({ where: { id }, data: { serverId: target.id } })
      await writeAudit(tx, {
        action: 'company.server_changed', actor, company: c, ip: req.ip,
        summary: `${at(actor)} mudou a empresa ${c.name} do servidor ${c.server.name} para o servidor ${target.name}`,
        details: { from: c.server.slug, to: target.slug },
      })
      return c.slug
    })
    tenants.invalidate(slug)
    res.json({ ok: true })
  })

  /**
   * Gera o link de primeiro acesso do DONO do restaurante (ou um novo, se ele perdeu a senha). Vale 72 h e uma só vez;
   * gerar outro invalida o anterior. O código aparece UMA vez, na resposta: no banco só fica o hash, e o log não o registra.
   */
  r.post('/:id/access', requirePermission('companies.access'), async (req, res) => {
    const id = uuidParam(req.params.id)
    const actor = actorOf(req)
    const code = newSetupCode()
    const expiresAt = setupExpiry()
    await db.$transaction(async (tx) => {
      const c = await tx.company.findUnique({ where: { id } })
      if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      if (c.status === 'SUSPENDED' || c.status === 'CANCELED') throw new HttpError(409, 'Empresa suspensa ou cancelada: reative antes de gerar o acesso.', 'CONFLICT')
      await tx.company.update({ where: { id }, data: { setupCodeHash: hashSetupCode(code), setupCodeExpiresAt: expiresAt } })
      await writeAudit(tx, {
        action: 'company.access_link_created', actor, company: c, ip: req.ip,
        summary: `${at(actor)} gerou o link de acesso do dono da empresa ${c.name} (vale ${SETUP_HOURS} h e só pode ser usado uma vez)`,
      })
    })
    res.setHeader('Cache-Control', 'no-store')
    res.status(201).json({ code, expiresAt, hours: SETUP_HOURS })
  })

  /**
   * Exportar tudo de uma empresa (arquivo para download). É POST de propósito: grava no log quem exportou, e POST passa
   * pela barreira de origem (CSRF). As partes de cobrança e de log só entram se quem exporta também tiver essas permissões.
   */
  r.post('/:id/export', requirePermission('companies.export'), async (req, res) => {
    const id = String(req.params.id)
    if (!z.string().uuid().safeParse(id).success) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
    const actor = actorOf(req)
    const pkg = await db.$transaction(async (tx) => {
      const data = await buildCompanyExport(tx, id, { includeBilling: can(req, 'billing.read'), includeAudit: can(req, 'audit.read'), exportedBy: `@${actor.handle}` })
      await writeAudit(tx, {
        action: 'company.exported', actor, company: { id: data.company.id, slug: data.company.slug }, ip: req.ip,
        summary: `${at(actor)} exportou os dados da empresa ${data.company.name}`,
        details: { formatVersion: data.formatVersion, omittedForPermission: data.omittedForPermission },
      })
      return data
    })
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="upvo-${pkg.company.slug}-${day}.json"`)
    res.setHeader('Cache-Control', 'no-store')
    res.send(JSON.stringify(pkg, null, 2))
  })

  r.patch('/:id', requirePermission('companies.write'), async (req, res) => {
    const body = parse(patchSchema, req.body)
    const priceTouched = body.basePriceCents !== undefined || body.billingDay !== undefined
    if (priceTouched && !can(req, 'billing.write')) throw new HttpError(403, 'Mexer em preço e vencimento exige permissão de cobrança.', 'FORBIDDEN')
    const actor = actorOf(req)
    const id = String(req.params.id)
    await db.$transaction(async (tx) => {
      const before = await tx.company.findUnique({ where: { id } })
      if (!before) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      const { clearCompanyBrandPreset, ...rest } = body
      const data = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
      const after = await tx.company.update({ where: { id }, data })
      if (clearCompanyBrandPreset) {
        const had = await tx.companySettings.findUnique({ where: { companyId: id }, select: { brandPreset: true } })
        if (had?.brandPreset) {
          await tx.companySettings.update({ where: { companyId: id }, data: { brandPreset: null } })
          await writeAudit(tx, {
            action: 'company.updated', actor, company: after, ip: req.ip,
            summary: `${at(actor)} fez a empresa ${after.name} voltar a usar a cor da UPVO`,
            details: { corPropriaApagada: had.brandPreset },
          })
        }
      }
      const changed = Object.keys(data).filter((k) => (before as Record<string, unknown>)[k] !== (after as Record<string, unknown>)[k])
      if (!changed.length) return
      await writeAudit(tx, {
        action: priceTouched && changed.some((k) => k === 'basePriceCents' || k === 'billingDay') ? 'company.billing_changed' : 'company.updated',
        actor, company: after, ip: req.ip,
        summary: `${at(actor)} alterou ${changed.join(', ')} da empresa ${after.name}`,
        details: Object.fromEntries(changed.map((k) => [k, { de: (before as Record<string, unknown>)[k], para: (after as Record<string, unknown>)[k] }])),
      })
    })
    const slug = (await db.company.findUnique({ where: { id }, select: { slug: true } }))?.slug
    if (slug) tenants.invalidate(slug)
    res.json({ ok: true })
  })

  /**
   * Logo e banner pelo painel da UPVO (a UPVO monta a marca na hora de implantar a empresa). O corpo é a imagem crua, como no admin da empresa.
   * Só para empresa que mora NESTE servidor: os arquivos ficam no disco de quem atende a empresa.
   */
  const brandTarget = async (idParam: unknown) => {
    const id = uuidParam(idParam)
    const c = await db.company.findUnique({ where: { id }, include: { server: { select: { isPrimary: true, name: true } } } })
    if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
    if (!c.server.isPrimary) throw new HttpError(409, `Esta empresa mora no servidor ${c.server.name}. Logo e banner dela são enviados pelo painel da própria empresa.`, 'CONFLICT')
    return c
  }
  const kindParam = (v: unknown) => {
    if (!isBrandKind(v)) throw new HttpError(404, 'Use "logo", "banner" ou "favicon".', 'NOT_FOUND')
    return v
  }

  r.post('/:id/brand/:kind', requirePermission('companies.write'), express.raw({ type: IMAGE_TYPES, limit: MAX_IMAGE_BYTES }), async (req, res) => {
    const kind = kindParam(req.params.kind)
    const c = await brandTarget(req.params.id)
    const data = req.body
    if (!Buffer.isBuffer(data) || data.length === 0) throw new HttpError(415, 'Envie a imagem como JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')
    const { replaced } = await saveBrandImage(db, cfg, { id: c.id, storageQuotaMb: c.storageQuotaMb }, kind, data)
    if (replaced) await removeFiles(cfg, c.id, [replaced])
    const actor = actorOf(req)
    await writeAudit(db, { action: 'company.brand_changed', actor, company: c, ip: req.ip, summary: `${at(actor)} ${replaced ? 'trocou' : 'enviou'} o ${kind === 'logo' ? 'logo' : 'banner'} da empresa ${c.name}` })
    res.status(201).json({ brand: await brandOf(c.id, true) })
  })

  r.delete('/:id/brand/:kind', requirePermission('companies.write'), async (req, res) => {
    const kind = kindParam(req.params.kind)
    const c = await brandTarget(req.params.id)
    const name = await deleteBrandImage(db, c.id, kind)
    if (name) {
      await removeFiles(cfg, c.id, [name])
      const actor = actorOf(req)
      await writeAudit(db, { action: 'company.brand_changed', actor, company: c, ip: req.ip, summary: `${at(actor)} removeu o ${kind === 'logo' ? 'logo' : 'banner'} da empresa ${c.name}` })
    }
    res.json({ brand: await brandOf(c.id, true) })
  })

  // ───────────── Gerar empresas de teste (clonar) ─────────────
  // Cada uma recebe o cardápio, as fotos, a vitrine e os ajustes da empresa base, com o número de mesas pedido.
  r.post('/:id/clone', requirePermission('companies.write'), async (req, res) => {
    const id = uuidParam(req.params.id)
    const body = parse(z.object({
      mesas: z.array(z.number().int().min(1, 'Cada empresa precisa de pelo menos 1 mesa.').max(300, 'No máximo 300 mesas por empresa.')).min(1, 'Gere pelo menos 1 empresa.').max(30, 'No máximo 30 empresas de cada vez.'),
      nome: text(60).min(2, 'Informe o nome base.').optional(),
      prefixo: z.string().trim().toLowerCase().max(30).optional(),
    }), req.body)
    const base = await db.company.findUnique({ where: { id }, include: { server: true } })
    if (!base || base.isLoadTest || base.archivedAt) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
    if (!base.server.isPrimary) throw new HttpError(409, 'Só dá para clonar empresas do servidor principal (as fotos moram no servidor de cada empresa).', 'CONFLICT')
    const nome = body.nome ?? base.name.replace(/ · teste \d+$/, '')
    const prefixo = (body.prefixo || `${base.slug.replace(/-t\d+$/, '')}-t`).replace(/[^a-z0-9-]/g, '').replace(/-+$/, '') || 'teste'
    const problem = slugProblem(`${prefixo}-1`)
    if (problem) throw new HttpError(400, `Endereço: ${problem}`, 'VALIDATION')
    // Os endereços já usados com este começo (inclusive de empresas apagadas: o endereço fica reservado).
    const usados = new Set((await db.company.findMany({ where: { slug: { startsWith: `${prefixo}-` } }, select: { slug: true } })).map((c) => c.slug))
    let n = 0
    const proximo = () => { do n++; while (usados.has(`${prefixo}-${n}`)); usados.add(`${prefixo}-${n}`); return n }
    const actor = actorOf(req)
    const criadas: { id: string; slug: string; name: string; mesas: number }[] = []
    for (const mesas of body.mesas) {
      const k = proximo()
      const c = await copyCompany(db, cfg, base.id, { kind: 'clone', slug: `${prefixo}-${k}`, name: `${nome} · teste ${k}`, mesas, actor, ip: req.ip })
      criadas.push({ id: c.id, slug: c.slug, name: c.name, mesas })
    }
    res.status(201).json({ companies: criadas })
  })

  // ───────────── Apagar várias de uma vez ─────────────
  // Nada é removido do banco (os livros do sistema são só de acréscimo e o histórico precisa ficar): a empresa sai do ar
  // na hora (cancelada), some de todas as listas e o endereço fica reservado. Empresa de verdade exige digitar APAGAR.
  r.post('/archive', requirePermission('companies.status'), async (req, res) => {
    const body = parse(z.object({ ids: z.array(z.string().uuid()).min(1, 'Escolha pelo menos uma empresa.').max(200), confirmacao: z.string().trim().optional() }), req.body)
    const ids = [...new Set(body.ids)]
    const list = await db.company.findMany({ where: { id: { in: ids }, isLoadTest: false, archivedAt: null } })
    if (list.length !== ids.length) throw new HttpError(404, 'Alguma empresa da lista não foi encontrada (talvez já tenha sido apagada). Atualize a página.', 'NOT_FOUND')
    const reais = list.filter((c) => !c.isClone)
    if (reais.length && body.confirmacao !== 'APAGAR') throw new HttpError(400, `Tem ${reais.length} empresa(s) de verdade na seleção: digite APAGAR para confirmar.`, 'CONFIRM_REQUIRED')
    if (loadTests.usesAny(ids)) throw new HttpError(409, 'Uma dessas empresas está num teste de carga rodando agora. Espere terminar ou pare o teste.', 'TEST_RUNNING')
    const actor = actorOf(req)
    const now = new Date()
    const copias = await db.company.findMany({ where: { loadTestOfId: { in: ids }, isLoadTest: true, status: { not: 'CANCELED' } }, select: { id: true, slug: true } })
    await db.$transaction(async (tx) => {
      for (const c of list) {
        await tx.company.update({ where: { id: c.id }, data: { status: 'CANCELED', statusReason: c.status === 'CANCELED' ? c.statusReason : 'Apagada pelo painel', archivedAt: now } })
        await writeAudit(tx, {
          action: 'company.archived', actor, company: c, ip: req.ip,
          summary: `${at(actor)} apagou a empresa ${c.isClone ? 'de teste ' : ''}${c.name} (${c.slug})`, details: { status: c.status, teste: c.isClone, emLote: list.length },
        })
      }
      // As cópias do robô de carga dessas empresas saem do ar junto.
      if (copias.length) await tx.company.updateMany({ where: { id: { in: copias.map((c) => c.id) } }, data: { status: 'CANCELED', statusReason: 'Empresa de origem apagada' } })
    })
    for (const c of [...list, ...copias]) tenants.invalidate(c.slug)
    res.json({ ok: true, apagadas: list.length })
  })

  r.post('/:id/status', requirePermission('companies.status'), async (req, res) => {
    const { status, reason } = parse(z.object({ status: z.enum(STATUSES), reason: text(300).optional() }), req.body)
    if ((status === 'SUSPENDED' || status === 'CANCELED') && !reason) throw new HttpError(400, 'Informe o motivo.', 'VALIDATION')
    const actor = actorOf(req)
    const id = String(req.params.id)
    const company = await db.$transaction(async (tx) => {
      const before = await tx.company.findUnique({ where: { id } })
      if (!before) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      if (before.status === status) throw new HttpError(409, 'A empresa já está neste status.', 'CONFLICT')
      const after = await tx.company.update({ where: { id }, data: { status, statusReason: reason ?? null } })
      await writeAudit(tx, {
        action: `company.${status.toLowerCase()}`, actor, company: after, ip: req.ip,
        summary: `${at(actor)} colocou a empresa ${after.name} como ${STATUS_PT[status]}${reason ? ` (${reason})` : ''}`,
        details: { de: before.status, para: status, motivo: reason ?? null },
      })
      return after
    })
    tenants.invalidate(company.slug) // o efeito é imediato: o cardápio da empresa suspensa já sai do ar
    res.json({ ok: true })
  })

  r.put('/:id/features/:key', requirePermission('features.write'), async (req, res) => {
    const key = String(req.params.key)
    const def = featureDef(key)
    if (!def) throw new HttpError(404, 'Recurso desconhecido.', 'NOT_FOUND')
    const body = parse(z.object({ enabled: z.boolean(), priceCents: z.number().int().min(0).max(100_000_00).nullable().optional() }), req.body)
    if (body.priceCents !== undefined && !can(req, 'billing.write')) throw new HttpError(403, 'Mexer em preço exige permissão de cobrança.', 'FORBIDDEN')
    const actor = actorOf(req)
    const id = String(req.params.id)
    const company = await db.$transaction(async (tx) => {
      const c = await tx.company.findUnique({ where: { id } })
      if (!c) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
      const before = await tx.companyFeature.findUnique({ where: { companyId_featureKey: { companyId: id, featureKey: key } } })
      const priceCents = body.priceCents === undefined ? (before?.priceCents ?? null) : body.priceCents
      await tx.companyFeature.upsert({
        where: { companyId_featureKey: { companyId: id, featureKey: key } },
        create: { companyId: id, featureKey: key, enabled: body.enabled, priceCents },
        update: { enabled: body.enabled, priceCents },
      })
      const wasEnabled = before?.enabled ?? false
      const priceChanged = (before?.priceCents ?? null) !== priceCents
      if (wasEnabled !== body.enabled || priceChanged) {
        const verb = wasEnabled === body.enabled ? 'mudou o preço de' : body.enabled ? 'ligou' : 'desligou'
        await writeAudit(tx, {
          action: wasEnabled === body.enabled ? 'feature.price_changed' : body.enabled ? 'feature.enabled' : 'feature.disabled',
          actor, company: c, ip: req.ip,
          summary: `${at(actor)} ${verb} o recurso ${def.label} na empresa ${c.name}${body.enabled && !def.ready ? ' (recurso ainda não pronto: só registra a contratação)' : ''}`,
          details: { recurso: key, ligado: { de: wasEnabled, para: body.enabled }, precoCents: { de: before?.priceCents ?? null, para: priceCents } },
        })
      }
      return c
    })
    tenants.invalidate(company.slug)
    res.json({ ok: true, ready: def.ready })
  })

  return r
}
