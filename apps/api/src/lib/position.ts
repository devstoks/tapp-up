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

import { DEFAULT_ROLE_PERMS, routeAllowed, whoIs } from './access.js'

export const STAFF_POSITIONS = ['KITCHEN', 'COUNTER', 'WAITER', 'MANAGER'] as const
export type StaffPosition = (typeof STAFF_POSITIONS)[number]

export const POSITION_LABEL: Record<StaffPosition, string> = { KITCHEN: 'Cozinha', COUNTER: 'Balcão', WAITER: 'Garçom', MANAGER: 'Gerente' }

/** O cargo que vale de fato: dono não tem (nulo); funcionário sem cargo gravado vale como Balcão (o funcionário de antes). */
export function effectivePosition(u: { role: string; position?: string | null }): StaffPosition | null {
  const who = whoIs(u)
  return who === 'OWNER' ? null : who
}

/** O cargo alcança esta rota com os acessos PADRÃO? (A trava de verdade, com o que a casa configurou, é requireAreaAccess.) */
export function allowedFor(position: StaffPosition, method: string, path: string): boolean {
  return routeAllowed(DEFAULT_ROLE_PERMS[position], method, path)
}
