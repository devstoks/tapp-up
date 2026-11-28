/**
 * Admin do restaurante: GRUPOS DE OPÇÕES de um produto (personalização).
 *
 * Exemplo: o café tem o grupo "Tamanho" (obrigatório, escolha 1: Pequeno +R$ 0, Grande +R$ 3,00) e o grupo
 * "Adicionais" (opcional, até 3: Chantilly +R$ 2,00, Calda +R$ 1,50).
 *
 * Duas ideias para guardar:
 *  1. As opções SOMAM ao preço do produto (priceDeltaCents ≥ 0). Quem calcula o total é o servidor, na hora do pedido
 *     (ver lib/orders.ts). O que o celular do cliente mostra é só conveniência.
 *  2. O admin edita o conjunto INTEIRO de uma vez (PUT). Grupos e opções que já existiam são reconhecidos pelo `id` e
 *     mantêm o mesmo id (assim um carrinho aberto num celular continua válido depois de uma correção de preço);
 *     o que sumiu da lista é apagado. Tudo numa transação: ou salva tudo, ou nada.
 *  3. Cada opção pode ter UMA foto própria (o cliente vê o cartão da opção com foto). A foto mora em stored_files (mesma cota e
 *     mesma pasta das fotos do produto), com `choiceId`. Apagou a opção (ou o grupo, ou o produto): o arquivo vai junto.
 */
import express, { Router } from 'express'
import { z } from 'zod'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { IMAGE_TYPES, MAX_IMAGE_BYTES, removeFiles, sniffImage, writeImage } from '../lib/files.js'
import { assertQuota, lockCompany, refreshLocalUsage } from '../lib/storageUsage.js'
import { mediaUrl } from './tenantMenu.js'
import type { Ctx } from '../app.js'

export const MAX_GROUPS_PER_PRODUCT = 8
export const MAX_CHOICES_PER_GROUP = 30

const choiceSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, 'Dê um nome para a opção.').max(60, 'Opção: no máximo 60 letras.'),
  priceDeltaCents: z.number().int('O acréscimo precisa ser em centavos (número inteiro).').min(0, 'O acréscimo não pode ser negativo.').max(10_000_000, 'Acréscimo alto demais.'),
  active: z.boolean().default(true),
})

const groupSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, 'Dê um nome para o grupo.').max(40, 'Grupo: no máximo 40 letras.'),
  minSelect: z.number().int().min(0, 'O mínimo não pode ser negativo.').max(30),
  maxSelect: z.number().int().min(1, 'O máximo precisa ser pelo menos 1.').max(30),
  choices: z.array(choiceSchema).min(1, 'Cada grupo precisa de pelo menos uma opção.').max(MAX_CHOICES_PER_GROUP, `Cada grupo aceita até ${MAX_CHOICES_PER_GROUP} opções.`),
})

const putSchema = z.object({ groups: z.array(groupSchema).max(MAX_GROUPS_PER_PRODUCT, `Cada produto aceita até ${MAX_GROUPS_PER_PRODUCT} grupos de opções.`) })

type GroupInput = z.infer<typeof groupSchema>

/** Regras que dependem do conjunto todo (o zod valida campo a campo; aqui confere o sentido). */
function checkGroups(groups: GroupInput[]) {
  const seenGroup = new Set<string>()
  for (const g of groups) {
    const key = g.name.toLowerCase()
    if (seenGroup.has(key)) throw new HttpError(400, `Já existe um grupo chamado "${g.name}" neste produto.`, 'VALIDATION')
    seenGroup.add(key)

    if (g.maxSelect < g.minSelect) throw new HttpError(400, `Grupo "${g.name}": o máximo não pode ser menor que o mínimo.`, 'VALIDATION')
    const seenChoice = new Set<string>()
    for (const c of g.choices) {
      const ck = c.name.toLowerCase()
      if (seenChoice.has(ck)) throw new HttpError(400, `Grupo "${g.name}": a opção "${c.name}" aparece duas vezes.`, 'VALIDATION')
      seenChoice.add(ck)
    }
    // Se exigir 2 escolhas mas só 1 opção está ligada, ninguém consegue pedir o produto. Melhor barrar aqui do que no balcão.
    const active = g.choices.filter((c) => c.active).length
    if (g.minSelect > active) throw new HttpError(400, `Grupo "${g.name}": exige ${g.minSelect} escolha(s), mas só ${active} opção(ões) está(ão) ligada(s).`, 'VALIDATION')
  }
}

export function tenantOptionsRoutes({ db, cfg }: Ctx) {
  const r = Router()
  // O uso de espaço da UPVO se atualiza a cada mudança de foto (servidor principal). Falha aqui nunca derruba a ação do usuário.
  const syncUsage = async (companyId: string) => {
    if (cfg.role !== 'main') return
    try {
      await refreshLocalUsage(db, companyId)
    } catch (err) {
      console.error('[espaço] não consegui atualizar o uso:', err)
    }
  }

  const load = async (companyId: string, productId: string) => {
    const groups = await db.optionGroup.findMany({
      where: { companyId, productId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      include: { choices: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], include: { file: { select: { fileName: true } } } } },
    })
    return groups.map((g) => ({
      id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect,
      choices: g.choices.map((c) => ({ id: c.id, name: c.name, priceDeltaCents: c.priceDeltaCents, active: c.active, imageUrl: c.file ? mediaUrl(c.file.fileName) : null })),
    }))
  }

  r.get('/products/:id/options', async (req, res) => {
    const companyId = req.tenant!.id
    const productId = uuidParam(req.params.id)
    if (!(await db.product.findFirst({ where: { id: productId, companyId }, select: { id: true } }))) throw new HttpError(404, 'Produto não encontrado.', 'NOT_FOUND')
    res.json({ groups: await load(companyId, productId) })
  })

  r.put('/products/:id/options', async (req, res) => {
    const companyId = req.tenant!.id
    const productId = uuidParam(req.params.id)
    const { groups } = parse(putSchema, req.body)
    checkGroups(groups)

    const goneFiles = await db.$transaction(async (tx) => {
      const gone: string[] = [] // fotos das opções que saíram: o arquivo no disco é apagado depois que a transação confirma
      await lockCompany(tx, companyId) // duas edições ao mesmo tempo no mesmo cardápio não se misturam
      if (!(await tx.product.findFirst({ where: { id: productId, companyId }, select: { id: true } }))) throw new HttpError(404, 'Produto não encontrado.', 'NOT_FOUND')

      const existing = await tx.optionGroup.findMany({ where: { companyId, productId }, include: { choices: { select: { id: true } } } })
      const groupIds = new Set(existing.map((g) => g.id))
      const choiceIdsByGroup = new Map(existing.map((g) => [g.id, new Set(g.choices.map((c) => c.id))]))

      // Um id só vale se já pertence A ESTE produto. Id de outro produto/empresa é recusado (e o banco ainda tem a chave composta).
      const sentGroups = new Set<string>()
      for (const g of groups) {
        if (g.id) {
          if (!groupIds.has(g.id)) throw new HttpError(400, `Grupo "${g.name}" não existe mais. Recarregue a página.`, 'VALIDATION')
          if (sentGroups.has(g.id)) throw new HttpError(400, 'Grupo repetido.', 'VALIDATION')
          sentGroups.add(g.id)
          const own = choiceIdsByGroup.get(g.id)!
          for (const c of g.choices) if (c.id && !own.has(c.id)) throw new HttpError(400, `Opção "${c.name}" não existe mais. Recarregue a página.`, 'VALIDATION')
        } else if (g.choices.some((c) => c.id)) {
          throw new HttpError(400, `Grupo "${g.name}": opções com id exigem o id do grupo.`, 'VALIDATION')
        }
      }

      // Apaga o que sumiu da lista (as opções caem junto com o grupo, pelo ON DELETE CASCADE).
      const dropGroups = existing.filter((g) => !sentGroups.has(g.id)).map((g) => g.id)
      if (dropGroups.length) {
        const files = await tx.storedFile.findMany({ where: { companyId, kind: 'OPTION_IMAGE', choice: { groupId: { in: dropGroups } } }, select: { fileName: true } })
        gone.push(...files.map((f) => f.fileName))
        await tx.optionGroup.deleteMany({ where: { id: { in: dropGroups }, companyId, productId } })
      }

      for (const [gi, g] of groups.entries()) {
        const groupId = g.id
          ? (await tx.optionGroup.update({ where: { id_companyId: { id: g.id, companyId } }, data: { name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, position: gi } })).id
          : (await tx.optionGroup.create({ data: { companyId, productId, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, position: gi } })).id

        const keep = new Set(g.choices.flatMap((c) => (c.id ? [c.id] : [])))
        const old = choiceIdsByGroup.get(groupId) ?? new Set<string>()
        const dropChoices = [...old].filter((id) => !keep.has(id))
        if (dropChoices.length) {
          const files = await tx.storedFile.findMany({ where: { companyId, kind: 'OPTION_IMAGE', choiceId: { in: dropChoices } }, select: { fileName: true } })
          gone.push(...files.map((f) => f.fileName))
          await tx.optionChoice.deleteMany({ where: { id: { in: dropChoices }, companyId, groupId } })
        }

        for (const [ci, c] of g.choices.entries()) {
          const data = { name: c.name, priceDeltaCents: c.priceDeltaCents, active: c.active, position: ci }
          if (c.id) await tx.optionChoice.updateMany({ where: { id: c.id, companyId, groupId }, data })
          else await tx.optionChoice.create({ data: { ...data, companyId, groupId } })
        }
      }
      return gone
    })

    if (goneFiles.length) {
      await removeFiles(cfg, companyId, goneFiles)
      await syncUsage(companyId)
    }
    res.json({ groups: await load(companyId, productId) })
  })

  // ───────────── Foto de cada opção (uma por opção) ─────────────

  /** Mesmo formato das fotos do produto: o corpo é a imagem crua (a tela já reduziu e recomprimiu). Trocar a foto apaga a antiga. */
  r.put('/products/:id/choices/:choiceId/photo', express.raw({ type: IMAGE_TYPES, limit: MAX_IMAGE_BYTES }), async (req, res) => {
    const productId = uuidParam(req.params.id)
    const choiceId = uuidParam(req.params.choiceId)
    const tenant = req.tenant!
    const data = req.body
    if (!Buffer.isBuffer(data) || data.length === 0) throw new HttpError(415, 'Envie a foto como JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')
    const kind = sniffImage(data)
    if (!kind) throw new HttpError(415, 'Esse arquivo não parece ser uma foto JPEG, PNG ou WebP.', 'UNSUPPORTED_MEDIA')

    const st = { written: null as string | null, replaced: null as string | null }
    try {
      const file = await db.$transaction(async (tx) => {
        await lockCompany(tx, tenant.id)
        if (!(await tx.optionChoice.findFirst({ where: { id: choiceId, companyId: tenant.id, group: { productId } }, select: { id: true } }))) throw new HttpError(404, 'Opção não encontrada.', 'NOT_FOUND')
        const old = await tx.storedFile.findFirst({ where: { companyId: tenant.id, choiceId }, select: { id: true, fileName: true } })
        if (old) await tx.storedFile.delete({ where: { id: old.id } }) // a cota é conferida SEM a foto antiga: trocar não pode estourar por causa dela
        await assertQuota(tx, tenant.id, tenant.storageQuotaMb, data.length)
        st.written = await writeImage(cfg, tenant.id, data, kind.ext)
        const created = await tx.storedFile.create({
          data: { companyId: tenant.id, kind: 'OPTION_IMAGE', fileName: st.written, mime: kind.mime, bytes: data.length, productId, choiceId, position: 0 },
        })
        st.replaced = old?.fileName ?? null
        return created
      }, { timeout: 15_000 })
      if (st.replaced) await removeFiles(cfg, tenant.id, [st.replaced])
      await syncUsage(tenant.id)
      res.status(201).json({ image: { url: mediaUrl(file.fileName), bytes: file.bytes } })
    } catch (err) {
      if (st.written) await removeFiles(cfg, tenant.id, [st.written]) // a transação desfez o registro: não deixa o arquivo órfão no disco
      throw err
    }
  })

  r.delete('/products/:id/choices/:choiceId/photo', async (req, res) => {
    const productId = uuidParam(req.params.id)
    const choiceId = uuidParam(req.params.choiceId)
    const companyId = req.tenant!.id
    const fileName = await db.$transaction(async (tx) => {
      await lockCompany(tx, companyId)
      const f = await tx.storedFile.findFirst({ where: { companyId, productId, choiceId, kind: 'OPTION_IMAGE' } })
      if (!f) throw new HttpError(404, 'Essa opção não tem foto.', 'NOT_FOUND')
      await tx.storedFile.delete({ where: { id: f.id } })
      return f.fileName
    })
    await removeFiles(cfg, companyId, [fileName])
    await syncUsage(companyId)
    res.json({ ok: true })
  })

  return r
}
