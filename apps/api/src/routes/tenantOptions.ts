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
 */
import { Router } from 'express'
import { z } from 'zod'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { lockCompany } from '../lib/storageUsage.js'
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

export function tenantOptionsRoutes({ db }: Ctx) {
  const r = Router()

  const load = async (companyId: string, productId: string) => {
    const groups = await db.optionGroup.findMany({
      where: { companyId, productId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      include: { choices: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] } },
    })
    return groups.map((g) => ({
      id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect,
      choices: g.choices.map((c) => ({ id: c.id, name: c.name, priceDeltaCents: c.priceDeltaCents, active: c.active })),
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

    await db.$transaction(async (tx) => {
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
      if (dropGroups.length) await tx.optionGroup.deleteMany({ where: { id: { in: dropGroups }, companyId, productId } })

      for (const [gi, g] of groups.entries()) {
        const groupId = g.id
          ? (await tx.optionGroup.update({ where: { id_companyId: { id: g.id, companyId } }, data: { name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, position: gi } })).id
          : (await tx.optionGroup.create({ data: { companyId, productId, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, position: gi } })).id

        const keep = new Set(g.choices.flatMap((c) => (c.id ? [c.id] : [])))
        const old = choiceIdsByGroup.get(groupId) ?? new Set<string>()
        const dropChoices = [...old].filter((id) => !keep.has(id))
        if (dropChoices.length) await tx.optionChoice.deleteMany({ where: { id: { in: dropChoices }, companyId, groupId } })

        for (const [ci, c] of g.choices.entries()) {
          const data = { name: c.name, priceDeltaCents: c.priceDeltaCents, active: c.active, position: ci }
          if (c.id) await tx.optionChoice.updateMany({ where: { id: c.id, companyId, groupId }, data })
          else await tx.optionChoice.create({ data: { ...data, companyId, groupId } })
        }
      }
    })

    res.json({ groups: await load(companyId, productId) })
  })

  return r
}
