/**
 * A cópia de teste de uma empresa (a "gêmea" onde o robô de carga trabalha).
 *
 * Por que uma cópia: pedidos, comandas, cartões de fidelidade e avaliações do robô entrariam nos relatórios, no caixa e
 * nos tablets da casa de verdade. A cópia tem o MESMO cardápio (com as escolhas), o mesmo número de mesas e os mesmos
 * ajustes, mas é outra empresa: nada do teste aparece na empresa real. Ela é marcada com `isLoadTest` e some da lista de
 * empresas, da visão geral e das cobranças.
 *
 * A cópia também tem a CARA da casa: logo, capa, ícone da aba, fotos dos produtos, das opções e das categorias, os
 * banners e as vitrines, na mesma ordem. Assim, quem entra no painel ou no cardápio da cópia vê o restaurante "como ele é"
 * (bom para acompanhar o teste e para apresentar a um cliente como fica um dia cheio). As fotos não ocupam espaço extra:
 * no disco são o mesmo arquivo com outro nome (link), e nenhuma foto é alterada depois de gravada.
 *
 * A cópia é reaproveitada entre um teste e outro (cada teste limpa o que sobrou do anterior). "Recriar a cópia" faz uma
 * nova a partir do cardápio atual e cancela a antiga (os livros do sistema são só de acréscimo, então nada é apagado).
 */
import { randomBytes } from 'node:crypto'
import { copyFile, link, mkdir, unlink } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Db } from '../../db.js'
import type { Config } from '../../env.js'
import { HttpError } from '../errors.js'
import { writeAudit, at, type Actor } from '../audit.js'
import { signCompanyToken } from '../companyAuth.js'
import { DUMMY_HASH } from '../passwords.js'
import { companyDir, FILE_NAME_RE } from '../files.js'

/** Recursos que a cópia NÃO herda: o estoque marcaria produtos como esgotados no meio do teste; as maquininhas pedem aparelho de verdade. */
const SEM_COPIA = new Set(['stock', 'pos_on_terminal', 'pos_forward'])
const MAX_MESAS = 300
const code = () => randomBytes(9).toString('base64url')

export type Sandbox = {
  id: string
  slug: string
  name: string
  features: string[]
  ordersViaCounter: boolean
  tables: { number: string; qr: string }[]
  tokens: { caixa: string; cozinha: string; garcom: string }
  created: boolean
}

const ROBOS = [
  { key: 'caixa', name: 'Robô Caixa', role: 'OWNER', position: null },
  { key: 'cozinha', name: 'Robô Cozinha', role: 'STAFF', position: 'KITCHEN' },
  { key: 'garcom', name: 'Robô Garçom', role: 'STAFF', position: 'WAITER' },
] as const

/** Empresas reais que podem ser testadas (as do servidor principal, que é onde o robô roda). */
export async function testableCompanies(db: Db) {
  const rows = await db.company.findMany({
    where: { isLoadTest: false, status: { in: ['ACTIVE', 'ONBOARDING'] }, server: { isPrimary: true } },
    orderBy: { name: 'asc' },
    select: {
      id: true, name: true, slug: true, status: true,
      loadTestCopies: { where: { isLoadTest: true, status: { not: 'CANCELED' } }, select: { id: true, slug: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 },
    },
  })
  const tables = await db.cafeTable.groupBy({ by: ['companyId'], where: { deactivatedAt: null, companyId: { in: rows.map((r) => r.id) } }, _count: { _all: true } })
  const products = await db.product.groupBy({ by: ['companyId'], where: { active: true, companyId: { in: rows.map((r) => r.id) } }, _count: { _all: true } })
  const n = (list: { companyId: string; _count: { _all: number } }[], id: string) => list.find((x) => x.companyId === id)?._count._all ?? 0
  return rows.map((r) => ({
    id: r.id, name: r.name, slug: r.slug, status: r.status,
    tables: n(tables, r.id), products: n(products, r.id),
    sandbox: r.loadTestCopies[0] ? { id: r.loadTestCopies[0].id, slug: r.loadTestCopies[0].slug, createdAt: r.loadTestCopies[0].createdAt } : null,
  }))
}

/** Cancela uma cópia de teste (sai do ar na hora). */
export async function discardSandbox(db: Db, id: string, actor: Actor | null, ip?: string) {
  const c = await db.company.findUnique({ where: { id } })
  if (!c || !c.isLoadTest) throw new HttpError(404, 'Cópia de teste não encontrada.', 'NOT_FOUND')
  if (c.status === 'CANCELED') return c
  await db.$transaction(async (tx) => {
    await tx.company.update({ where: { id }, data: { status: 'CANCELED', statusReason: 'Cópia de teste descartada' } })
    await writeAudit(tx, { action: 'loadtest.sandbox_discarded', actor, company: c, ip, summary: `${at(actor)} descartou a cópia de teste ${c.slug}` })
  })
  return c
}

export async function prepareSandbox(db: Db, cfg: Config, sourceId: string, opts: { recreate: boolean; actor: Actor | null; ip?: string }): Promise<Sandbox> {
  const source = await db.company.findUnique({ where: { id: sourceId }, include: { server: true, features: true } })
  if (!source || source.isLoadTest) throw new HttpError(404, 'Empresa não encontrada.', 'NOT_FOUND')
  if (!source.server.isPrimary) throw new HttpError(409, 'Por enquanto o teste só roda em empresas do servidor principal.', 'CONFLICT')
  if (!['ACTIVE', 'ONBOARDING'].includes(source.status)) throw new HttpError(409, 'Só dá para testar empresas no ar ou em implantação.', 'CONFLICT')

  let sandbox = await db.company.findFirst({ where: { loadTestOfId: source.id, isLoadTest: true, status: { not: 'CANCELED' } }, orderBy: { createdAt: 'desc' } })
  if (sandbox && opts.recreate) {
    await discardSandbox(db, sandbox.id, opts.actor, opts.ip)
    sandbox = null
  }
  // Cópias feitas antes das fotos serem copiadas (v24) ficaram sem a cara da casa: refaz uma vez, sozinho.
  if (sandbox && (await db.storedFile.count({ where: { companyId: sandbox.id } })) === 0 && (await db.storedFile.count({ where: { companyId: source.id } })) > 0) {
    await discardSandbox(db, sandbox.id, opts.actor, opts.ip)
    sandbox = null
  }
  let created = false
  if (!sandbox) {
    sandbox = await createCopy(db, cfg, source, opts.actor, opts.ip)
    created = true
  } else {
    await resetLeftovers(db, sandbox.id)
    await syncTables(db, source.id, sandbox.id)
  }

  // Robôs da equipe: entram direto com um acesso assinado pelo servidor (ninguém digita senha; a conta não tem senha que funcione).
  const users = await db.companyUser.findMany({ where: { companyId: sandbox.id, email: { endsWith: '@robo.teste' } } })
  const tokens = {} as Sandbox['tokens']
  for (const r of ROBOS) {
    let u = users.find((x) => x.email === `${r.key}@robo.teste`)
    if (!u) u = await db.companyUser.create({ data: { companyId: sandbox.id, email: `${r.key}@robo.teste`, name: r.name, passwordHash: DUMMY_HASH, role: r.role, position: r.position, tutorialSeenAt: new Date() } })
    else if (!u.active) await db.companyUser.update({ where: { id: u.id }, data: { active: true } })
    tokens[r.key] = signCompanyToken(u.id, sandbox.id, cfg)
  }

  const [features, settings, tables] = await Promise.all([
    db.companyFeature.findMany({ where: { companyId: sandbox.id, enabled: true }, select: { featureKey: true } }),
    db.companySettings.findUnique({ where: { companyId: sandbox.id } }),
    db.cafeTable.findMany({ where: { companyId: sandbox.id, deactivatedAt: null }, select: { number: true, qrCode: true } }),
  ])
  return {
    id: sandbox.id, slug: sandbox.slug, name: sandbox.name,
    features: features.map((f) => f.featureKey),
    ordersViaCounter: settings?.ordersViaCounter ?? false,
    tables: tables.map((t) => ({ number: t.number, qr: t.qrCode })).sort((a, b) => Number(a.number) - Number(b.number) || a.number.localeCompare(b.number)),
    tokens, created,
  }
}

type Source = NonNullable<Awaited<ReturnType<Db['company']['findUnique']>>> & { features: { featureKey: string; enabled: boolean; priceCents: number | null }[] }

async function createCopy(db: Db, cfg: Config, source: Source, actor: Actor | null, ip?: string) {
  const [settings, categories, tables, program, files, banners, showcases] = await Promise.all([
    db.companySettings.findUnique({ where: { companyId: source.id } }),
    db.category.findMany({
      where: { companyId: source.id }, orderBy: { position: 'asc' },
      include: { products: { where: { active: true }, include: { optionGroups: { include: { choices: { where: { active: true } } } } } } },
    }),
    db.cafeTable.count({ where: { companyId: source.id, deactivatedAt: null } }),
    db.loyaltyProgram.findUnique({ where: { companyId: source.id } }),
    db.storedFile.findMany({ where: { companyId: source.id } }),
    db.banner.findMany({ where: { companyId: source.id } }),
    db.showcase.findMany({ where: { companyId: source.id } }),
  ])
  if (!categories.some((c) => c.products.length)) throw new HttpError(409, 'Esta empresa ainda não tem produtos no cardápio: o robô não teria o que pedir.', 'CONFLICT')

  // id da empresa real → id da cópia (para as fotos, banners, vitrines e a ordem do cardápio apontarem para as coisas certas)
  const cat = new Map<string, string>(), prod = new Map<string, string>(), choice = new Map<string, string>(), ban = new Map<string, string>(), vit = new Map<string, string>()
  const novoId = (m: Map<string, string>, id: string) => { const n = crypto.randomUUID(); m.set(id, n); return n }
  for (const c of categories) {
    novoId(cat, c.id)
    for (const p of c.products) { novoId(prod, p.id); for (const g of p.optionGroups) for (const ch of g.choices) novoId(choice, ch.id) }
  }
  for (const b of banners) novoId(ban, b.id)
  for (const v of showcases) novoId(vit, v.id)

  const id = crypto.randomUUID()
  // Fotos: só as que continuam valendo na cópia (produto ativo, opção ativa...).
  const fotos = files.filter((f) =>
    FILE_NAME_RE.test(f.fileName)
    && (!f.productId || prod.has(f.productId)) && (!f.choiceId || choice.has(f.choiceId))
    && (!f.bannerId || ban.has(f.bannerId)) && (!f.categoryId || cat.has(f.categoryId)))
  const copiadas = await copiarFotos(cfg, source.id, id, fotos.map((f) => f.fileName))

  try {
    return await db.$transaction(async (tx) => {
      const c = await tx.company.create({
        data: {
          id, serverId: source.serverId, slug: `teste-${randomBytes(4).toString('hex')}`, name: `Cópia de teste · ${source.name}`.slice(0, 80),
          status: 'ACTIVE', isLoadTest: true, loadTestOfId: source.id, tablesCount: source.tablesCount, basePriceCents: 0,
          niche: source.niche, brandPreset: source.brandPreset, notes: `Cópia de teste de ${source.name} (${source.slug}) para o robô de carga.`,
        },
      })
      const feats = source.features.filter((f) => f.enabled && !SEM_COPIA.has(f.featureKey))
      if (feats.length) await tx.companyFeature.createMany({ data: feats.map((f) => ({ companyId: c.id, featureKey: f.featureKey, enabled: true, priceCents: 0 })) })
      for (const k of categories) {
        await tx.category.create({ data: { id: cat.get(k.id)!, companyId: c.id, name: k.name, featured: k.featured, position: k.position, iconKey: k.iconKey, iconTone: k.iconTone } })
        for (const p of k.products) {
          await tx.product.create({
            data: { id: prod.get(p.id)!, companyId: c.id, categoryId: cat.get(k.id)!, name: p.name, description: p.description, priceCents: p.priceCents, prepMinMinutes: p.prepMinMinutes, prepMaxMinutes: p.prepMaxMinutes, servesMin: p.servesMin, servesMax: p.servesMax },
          })
          for (const g of p.optionGroups) {
            const ng = await tx.optionGroup.create({ data: { companyId: c.id, productId: prod.get(p.id)!, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, position: g.position } })
            if (g.choices.length) await tx.optionChoice.createMany({ data: g.choices.map((ch) => ({ id: choice.get(ch.id)!, companyId: c.id, groupId: ng.id, name: ch.name, priceDeltaCents: ch.priceDeltaCents, position: ch.position })) })
          }
        }
      }
      // A ordem do Cardápio ("s:<vitrine>" / "c:<categoria>") passa a apontar para as vitrines e categorias da cópia.
      const layout = (settings?.menuLayout ?? []).map((k) => {
        const [t, ref] = [k.slice(0, 2), k.slice(2)]
        const n = t === 's:' ? vit.get(ref) : t === 'c:' ? cat.get(ref) : undefined
        return n ? t + n : null
      }).filter((k): k is string => !!k)
      if (settings) {
        const { id: _id, companyId: _c, updatedAt: _u, rolePerms, menuLayout: _m, ...rest } = settings
        // A mesa sempre abre sozinha na cópia (o robô faz o papel do cliente); o resto é igual à casa de verdade.
        await tx.companySettings.create({ data: { ...rest, menuLayout: layout, rolePerms: rolePerms ?? undefined, companyId: c.id, staffOpensTables: false, autoPrintOrders: false, printTickets: false, setupCompletedAt: new Date() } })
      } else {
        await tx.companySettings.create({ data: { companyId: c.id, setupCompletedAt: new Date() } })
      }
      if (banners.length) {
        await tx.banner.createMany({
          data: banners.map((b) => ({
            id: ban.get(b.id)!, companyId: c.id, placement: b.placement, title: b.title, text: b.text, ctaLabel: b.ctaLabel, action: b.action,
            // um banner que leva a um produto/categoria que não veio (inativo) vira banner sem ação
            productId: b.productId ? prod.get(b.productId) ?? null : null, categoryId: b.categoryId ? cat.get(b.categoryId) ?? null : null,
            url: b.url, active: b.active, position: b.position, startsOn: b.startsOn, endsOn: b.endsOn,
            aboveCategoryId: b.aboveCategoryId ? cat.get(b.aboveCategoryId) ?? null : null,
          })).map((b) => ((b.action === 'PRODUCT' && !b.productId) || (b.action === 'CATEGORY' && !b.categoryId) ? { ...b, action: 'NONE' as const } : b)),
        })
      }
      if (showcases.length) {
        await tx.showcase.createMany({
          data: showcases.map((v) => ({ id: vit.get(v.id)!, companyId: c.id, kind: v.kind, title: v.title, mode: v.mode, productIds: v.productIds.map((p) => prod.get(p)).filter((p): p is string => !!p), active: v.active, position: v.position })),
        })
      }
      const fotosOk = fotos.filter((f) => copiadas.has(f.fileName))
      if (fotosOk.length) {
        await tx.storedFile.createMany({
          data: fotosOk.map((f) => ({
            companyId: c.id, kind: f.kind, fileName: copiadas.get(f.fileName)!, mime: f.mime, bytes: f.bytes, position: f.position,
            productId: f.productId ? prod.get(f.productId)! : null, choiceId: f.choiceId ? choice.get(f.choiceId)! : null,
            bannerId: f.bannerId ? ban.get(f.bannerId)! : null, categoryId: f.categoryId ? cat.get(f.categoryId)! : null,
          })),
        })
      }
      const nMesas = Math.min(MAX_MESAS, Math.max(1, tables || source.tablesCount || 10))
      await tx.cafeTable.createMany({ data: Array.from({ length: nMesas }, (_, i) => ({ companyId: c.id, number: String(i + 1), qrCode: code(), nfcCode: code() })) })
      const hasLoyalty = feats.some((f) => f.featureKey === 'loyalty')
      if (program || hasLoyalty) {
        await tx.loyaltyProgram.create({
          data: { companyId: c.id, active: hasLoyalty, stampsNeeded: program?.stampsNeeded ?? 10, rewardLabel: program?.rewardLabel ?? 'Prêmio', rewardCents: program?.rewardCents ?? 1000, minPurchaseCents: program?.minPurchaseCents ?? 0 },
        })
      }
      await writeAudit(tx, {
        action: 'loadtest.sandbox_created', actor, company: c, ip,
        summary: `${at(actor)} criou a cópia de teste ${c.slug} de ${source.name} para o robô de carga`,
        details: { sourceId: source.id, mesas: nMesas, fotos: fotosOk.length, banners: banners.length, vitrines: showcases.length },
      })
      return c
    }, { timeout: 60_000 })
  } catch (e) {
    // Não deu para criar a cópia: as fotos que já tinham sido ligadas saem do disco.
    await Promise.all([...copiadas.values()].map((n) => unlink(join(companyDir(cfg, id), n)).catch(() => {})))
    throw e
  }
}

/**
 * Leva as fotos para a pasta da cópia com nomes novos. Usa link (o mesmo arquivo no disco, sem gastar espaço); se o
 * disco não deixar, copia. Foto que sumiu do disco é pulada. Devolve nome antigo → nome novo.
 */
async function copiarFotos(cfg: Config, fromId: string, toId: string, names: string[]) {
  const out = new Map<string, string>()
  if (!names.length) return out
  const dest = companyDir(cfg, toId)
  await mkdir(dest, { recursive: true })
  for (const n of names) {
    const novo = `${randomBytes(16).toString('hex')}${extname(n)}`
    const de = join(companyDir(cfg, fromId), n), para = join(dest, novo)
    try {
      await link(de, para)
    } catch {
      try { await copyFile(de, para) } catch { continue }
    }
    out.set(n, novo)
  }
  return out
}

/** O que um teste anterior deixou aberto (parado no meio) é encerrado, para o próximo começar com a casa vazia. */
async function resetLeftovers(db: Db, companyId: string) {
  const now = new Date()
  await db.$transaction([
    db.order.updateMany({ where: { companyId, status: { in: ['RECEIVED', 'PREPARING', 'READY'] } }, data: { status: 'CANCELED', canceledAt: now, cancelReason: 'Teste de carga: sobra do teste anterior' } }),
    db.tab.updateMany({ where: { companyId, status: { in: ['OPEN', 'BILL_REQUESTED', 'PAYING'] } }, data: { status: 'CANCELED', canceledAt: now, cancelReason: 'Teste de carga: sobra do teste anterior' } }),
    db.waiterCall.updateMany({ where: { companyId, resolvedAt: null }, data: { resolvedAt: now } }),
  ])
}

/** Se a empresa real ganhou mesas, a cópia ganha também. */
async function syncTables(db: Db, sourceId: string, sandboxId: string) {
  const [want, have] = await Promise.all([
    db.cafeTable.count({ where: { companyId: sourceId, deactivatedAt: null } }),
    db.cafeTable.findMany({ where: { companyId: sandboxId }, select: { number: true } }),
  ])
  const target = Math.min(MAX_MESAS, want)
  if (have.length >= target) return
  const used = new Set(have.map((t) => t.number))
  const fresh: string[] = []
  for (let i = 1; fresh.length + have.length < target && i < MAX_MESAS * 2; i++) if (!used.has(String(i))) fresh.push(String(i))
  await db.cafeTable.createMany({ data: fresh.map((number) => ({ companyId: sandboxId, number, qrCode: code(), nfcCode: code() })), skipDuplicates: true })
}

/** Endereço da cópia (o robô chama a API com este nome no cabeçalho Host). */
export const sandboxHost = (cfg: Config, slug: string) => `${slug}.${cfg.baseDomain}`
