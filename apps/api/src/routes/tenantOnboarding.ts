/**
 * Primeiros passos do restaurante (admin): o assistente de configuração inicial (só o dono) e o tutorial (cada pessoa).
 *
 *   GET  /onboarding              → o que a tela precisa para decidir o que mostrar (assistente? tutorial? o que já está pronto?)
 *   POST /onboarding/complete     → o dono terminou (ou pulou) o assistente: ele não volta a aparecer. Só dono.
 *   POST /onboarding/sample-menu  → cria um cardápio de EXEMPLO do nicho. Só dono, e só se o cardápio ainda estiver vazio. Só dono.
 *   POST /tutorial/seen           → a pessoa terminou (ou pulou) o tutorial. Vale para ela, não para a empresa.
 *
 * O assistente reaproveita o que já existe (Ajustes, logo/banner, equipe, mesas, importar CSV); aqui só entra o que faltava.
 * Nada daqui mexe em pedidos, comandas ou estoque. O tutorial em si é só da tela (simulado): não grava nada no banco.
 */
import { Router } from 'express'
import { z } from 'zod'
import { writeAudit } from '../lib/audit.js'
import { requireOwner } from '../lib/companyAuth.js'
import { HttpError, parse } from '../lib/errors.js'
import { loadIdentity } from '../lib/identity.js'
import { lockCompany, refreshLocalUsage } from '../lib/storageUsage.js'
import { NICHES, isNicheKey, nicheByKey, nichePreview } from '../shared/identity.js'
import type { Ctx } from '../app.js'

export function tenantOnboardingRoutes({ db }: Ctx) {
  const r = Router()

  r.get('/onboarding', async (req, res) => {
    const t = req.tenant!
    const user = req.companyUser!
    const [settings, tables, categories, products, people, identity] = await Promise.all([
      db.companySettings.findUnique({ where: { companyId: t.id }, select: { setupCompletedAt: true, wifiName: true, googleReviewUrl: true } }),
      db.cafeTable.count({ where: { companyId: t.id } }),
      db.category.count({ where: { companyId: t.id } }),
      db.product.count({ where: { companyId: t.id } }),
      db.companyUser.count({ where: { companyId: t.id, active: true } }),
      loadIdentity(db, t),
    ])
    res.json({
      // Só o dono vê o assistente; para a equipe, "pendente" é sempre falso.
      setup: { pending: user.role === 'OWNER' && !settings?.setupCompletedAt, completedAt: settings?.setupCompletedAt ?? null },
      tutorial: { seen: !!user.tutorialSeenAt, seenAt: user.tutorialSeenAt },
      identity,
      // Os tipos de negócio com cardápio de exemplo (o assistente deixa escolher qual usar).
      niches: NICHES.map(nichePreview),
      features: { wifi: t.features.includes('wifi'), reviews: t.features.includes('reviews') },
      progress: { tables, categories, products, people, wifi: !!settings?.wifiName, googleReview: !!settings?.googleReviewUrl },
    })
  })

  r.post('/onboarding/complete', requireOwner, async (req, res) => {
    const companyId = req.tenant!.id
    const now = new Date()
    // Idempotente: terminar de novo não muda a data original.
    const cur = await db.companySettings.findUnique({ where: { companyId }, select: { setupCompletedAt: true } })
    if (!cur?.setupCompletedAt) await db.companySettings.upsert({ where: { companyId }, create: { companyId, setupCompletedAt: now }, update: { setupCompletedAt: now } })
    res.json({ ok: true })
  })

  r.post('/tutorial/seen', async (req, res) => {
    const t = req.tenant!
    await db.companyUser.updateMany({ where: { id: req.companyUser!.id, companyId: t.id, tutorialSeenAt: null }, data: { tutorialSeenAt: new Date() } })
    res.json({ ok: true })
  })

  /**
   * Cardápio de exemplo. `{ niche }` é opcional (vale o nicho da empresa); a tela deixa trocar antes de criar.
   * Se já existir qualquer categoria ou produto, recusa: criar exemplo em cima de cardápio de verdade só bagunçaria.
   */
  r.post('/onboarding/sample-menu', requireOwner, async (req, res) => {
    const t = req.tenant!
    const body = parse(z.object({ niche: z.string().refine(isNicheKey, 'Escolha um tipo de negócio da lista.').optional() }), req.body ?? {})
    const niche = nicheByKey(body.niche ?? t.niche)
    if (!niche) throw new HttpError(400, 'Escolha o tipo do seu negócio para criar o cardápio de exemplo.', 'VALIDATION')
    const created = await db.$transaction(async (tx) => {
      await lockCompany(tx, t.id) // dois cliques seguidos não criam o cardápio em dobro
      const [cats, prods] = await Promise.all([tx.category.count({ where: { companyId: t.id } }), tx.product.count({ where: { companyId: t.id } })])
      if (cats > 0 || prods > 0) throw new HttpError(409, 'Seu cardápio já tem itens. O cardápio de exemplo só é criado quando ele está vazio.', 'MENU_NOT_EMPTY')
      let products = 0
      for (const c of niche.categories) {
        const cat = await tx.category.create({ data: { companyId: t.id, name: c.name } })
        for (const i of c.items) {
          await tx.product.create({
            data: {
              companyId: t.id, categoryId: cat.id, name: i.name, description: i.description, priceCents: i.priceCents, active: true,
              prepMinMinutes: i.prepMin, prepMaxMinutes: i.prepMax, servesMin: i.servesMin ?? 1, servesMax: i.servesMax ?? 1,
            },
          })
          products++
        }
      }
      await writeAudit(tx, {
        action: 'company.sample_menu_created', actor: null, company: { id: t.id, slug: t.slug }, ip: req.ip,
        summary: `${req.companyUser!.name} criou o cardápio de exemplo (${niche.label}) na empresa ${t.name}`, details: { niche: niche.key, categories: niche.categories.length, products },
      })
      return { categories: niche.categories.length, products }
    })
    res.status(201).json(created)
  })

  return r
}
