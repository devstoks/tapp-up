/**
 * Cargo de quem trabalha no restaurante: controla o que cada pessoa vê e quais avisos recebe ("controle de fluxo por área").
 *
 *   OWNER (dono) ............ tudo.
 *   COUNTER (Balcão) ........ o funcionário de sempre: cardápio, mesas, comandas, pagamentos. Quando a empresa escolhe "pedido passa pelo
 *                              balcão", é ele quem recebe o pedido e o envia para a cozinha.
 *   KITCHEN (Cozinha) ....... só vê os pedidos chegando (tela cheia, sem menu) e muda o estado deles. Nada de dinheiro, cardápio ou comandas.
 *   WAITER (Garçom) ......... salão, comandas, chamados, pedidos de conta e pedidos prontos para levar à mesa. Não mexe no preparo.
 *
 * REGRA DE SEGURANÇA: a trava mora AQUI, no servidor. A tela esconde o que a pessoa não pode usar, mas quem tentar chamar a API
 * na mão (ou usar uma aba antiga) leva 403 do mesmo jeito.
 */
import type { NextFunction, Request, Response } from 'express'
import { HttpError } from './errors.js'

export const STAFF_POSITIONS = ['KITCHEN', 'COUNTER', 'WAITER'] as const
export type StaffPosition = (typeof STAFF_POSITIONS)[number]

export const POSITION_LABEL: Record<StaffPosition, string> = { KITCHEN: 'Cozinha', COUNTER: 'Balcão', WAITER: 'Garçom' }

/** O cargo que vale de fato: dono não tem (nulo); funcionário sem cargo gravado vale como Balcão (o funcionário de antes). */
export function effectivePosition(u: { role: string; position?: string | null }): StaffPosition | null {
  if (u.role !== 'STAFF') return null
  return u.position === 'KITCHEN' || u.position === 'WAITER' ? u.position : 'COUNTER'
}

type Rule = { methods: readonly string[]; re: RegExp }
const GET = ['GET', 'HEAD'] as const
const ALL = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

/** Telas e rotas que TODO cargo precisa para o painel abrir (identidade, tutorial, tempo real). */
const COMMON: Rule[] = [
  { methods: GET, re: /^\/stream$/ },
  { methods: GET, re: /^\/settings$/ },
  { methods: GET, re: /^\/brand$/ },
  { methods: GET, re: /^\/onboarding$/ },
  { methods: ['POST'], re: /^\/tutorial\/seen$/ },
]

const KITCHEN_RULES: Rule[] = [
  ...COMMON,
  { methods: GET, re: /^\/orders(\/[^/]+)?$/ },
  { methods: ['POST'], re: /^\/orders\/[^/]+\/status$/ },
]

const WAITER_RULES: Rule[] = [
  ...COMMON,
  { methods: GET, re: /^\/orders(\/[^/]+)?$/ },
  { methods: ['POST'], re: /^\/orders\/[^/]+\/status$/ }, // a rota só aceita "Entregue" para o garçom (ver tenantStaff.ts)
  { methods: ALL, re: /^\/tabs(\/.*)?$/ }, // comandas, pedido anotado, cobrança, pontos de fidelidade da comanda
  { methods: ALL, re: /^\/calls(\/.*)?$/ },
  { methods: GET, re: /^\/salon$/ },
  { methods: GET, re: /^\/tables$/ },
  { methods: GET, re: /^\/(categories|products)(\/.*)?$/ }, // para anotar pedido na comanda
  { methods: GET, re: /^\/loyalty\/program$/ },
  { methods: GET, re: /^\/payments\/mercadopago$/ }, // a comanda precisa saber se há Mercado Pago ligado
]

export function allowedFor(position: StaffPosition, method: string, path: string): boolean {
  const rules = position === 'KITCHEN' ? KITCHEN_RULES : position === 'WAITER' ? WAITER_RULES : null
  if (!rules) return true
  return rules.some((r) => r.methods.includes(method) && r.re.test(path))
}

/** Montada logo depois do login da empresa: Cozinha e Garçom só alcançam o que é deles. Dono e Balcão passam direto. */
export function requirePositionAccess(req: Request, _res: Response, next: NextFunction) {
  const u = req.companyUser
  const pos = u ? effectivePosition(u) : null
  if (!pos || pos === 'COUNTER') return next()
  if (allowedFor(pos, req.method, req.path)) return next()
  throw new HttpError(403, `O cargo ${POSITION_LABEL[pos]} não tem acesso a isto.`, 'FORBIDDEN_POSITION')
}
