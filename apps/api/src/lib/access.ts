/**
 * Equipe e acessos: o que cada pessoa abre no painel da loja, por ÁREA.
 *
 *   Dono ........ tudo, sempre (não dá para restringir).
 *   Gerente ..... quase tudo; por padrão não mexe em "Equipe e acessos". Só o dono dá este cargo.
 *   Balcão ...... o funcionário de sempre (pedidos, comandas, pagamento, cardápio, vitrine e entradas de estoque).
 *   Cozinha ..... só os pedidos chegando.
 *   Garçom ...... salão, anotar pedido e receber na mesa.
 *
 * O dono pode mudar o padrão de cada cargo (company_settings.rolePerms) e dar acessos próprios a uma pessoa (company_users.customPerms).
 *
 * REGRA DE SEGURANÇA: a trava mora AQUI, no servidor. Cada rota do painel pertence a uma ou mais áreas; quem não tem nenhuma delas
 * leva 403, mesmo chamando a API na mão. Rota do painel que não está na lista abaixo é só do dono (padrão seguro).
 * Dentro de uma área, algumas ações de "gerência" (criar insumo, mudar o programa de fidelidade...) continuam exigindo dono ou gerente.
 */
import type { NextFunction, Request, Response } from 'express'
import type { Db } from '../db.js'
import { HttpError } from './errors.js'

export const AREAS = ['salao', 'anotar', 'cozinha', 'balcao', 'pagamento', 'cardapio', 'vitrine', 'estoque', 'relatorios', 'equipe', 'ajustes'] as const
export type Area = (typeof AREAS)[number]
export const isArea = (v: unknown): v is Area => AREAS.includes(v as Area)

export const AREA_LABEL: Record<Area, string> = {
  salao: 'Salão e mesas', anotar: 'Anotar pedido', cozinha: 'Cozinha', balcao: 'Balcão e caixa', pagamento: 'Receber pagamento',
  cardapio: 'Cardápio', vitrine: 'Vitrine', estoque: 'Estoque', relatorios: 'Relatórios e clientes', equipe: 'Equipe e acessos', ajustes: 'Ajustes',
}

/** Cargos que têm acessos configuráveis (o dono não entra: tem tudo). */
export const ROLE_KEYS = ['MANAGER', 'COUNTER', 'KITCHEN', 'WAITER'] as const
export type RoleKey = (typeof ROLE_KEYS)[number]
export type Who = 'OWNER' | RoleKey

/** O padrão do sistema. Balcão e Garçom ficam como sempre foram, para nenhuma casa perder nada ao atualizar. */
export const DEFAULT_ROLE_PERMS: Record<RoleKey, Area[]> = {
  MANAGER: ['salao', 'anotar', 'cozinha', 'balcao', 'pagamento', 'cardapio', 'vitrine', 'estoque', 'relatorios', 'ajustes'],
  COUNTER: ['salao', 'anotar', 'cozinha', 'balcao', 'pagamento', 'cardapio', 'vitrine', 'estoque'],
  KITCHEN: ['cozinha'],
  WAITER: ['salao', 'anotar', 'pagamento'],
}

/** Quem é a pessoa para fins de acesso: dono ou um dos cargos. Funcionário sem cargo gravado vale Balcão. */
export function whoIs(u: { role: string; position?: string | null }): Who {
  if (u.role !== 'STAFF') return 'OWNER'
  const p = u.position
  return p === 'KITCHEN' || p === 'WAITER' || p === 'MANAGER' ? p : 'COUNTER'
}

const clean = (list: unknown): Area[] => (Array.isArray(list) ? AREAS.filter((a) => list.includes(a)) : [])

/** Lê o que a casa gravou e completa com o padrão onde não há nada (cargo ausente ou valor estranho). */
export function rolePermsFrom(json: unknown): Record<RoleKey, Area[]> {
  const raw = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {}
  const out = {} as Record<RoleKey, Area[]>
  for (const k of ROLE_KEYS) out[k] = Array.isArray(raw[k]) ? clean(raw[k]) : [...DEFAULT_ROLE_PERMS[k]]
  return out
}

/** As áreas que valem de fato para esta pessoa. */
export function areasFor(u: { role: string; position?: string | null; customPerms?: boolean; perms?: string[] }, rolePerms: Record<RoleKey, Area[]>): Area[] {
  const who = whoIs(u)
  if (who === 'OWNER') return [...AREAS]
  if (u.customPerms) return clean(u.perms ?? []).filter((a) => a !== 'equipe' || who === 'MANAGER') // equipe por pessoa: só para gerente
  return rolePerms[who]
}

// ───────────── Rotas do painel → áreas ─────────────

type Rule = { m: readonly string[]; re: RegExp; any: readonly Area[] | 'all' }
const GET = ['GET', 'HEAD'] as const
const W = ['POST', 'PUT', 'PATCH', 'DELETE'] as const
const ALL = [...GET, ...W] as const

/**
 * A primeira regra que casa decide. `any: 'all'` = qualquer pessoa logada (o que o painel precisa para abrir).
 * Leitura do cardápio vale para quem anota pedido; a escrita é só de quem tem "Cardápio".
 */
const RULES: Rule[] = [
  // Comum a todos: tempo real, ajustes (só ler), marca, primeiros passos, tutorial, espaço, meus acessos, desbloqueio dos Ajustes.
  { m: GET, re: /^\/stream$/, any: 'all' },
  { m: GET, re: /^\/settings$/, any: 'all' },
  { m: GET, re: /^\/brand$/, any: 'all' },
  { m: GET, re: /^\/onboarding$/, any: 'all' },
  { m: ['POST'], re: /^\/tutorial\/seen$/, any: 'all' },
  { m: GET, re: /^\/access$/, any: 'all' },
  { m: GET, re: /^\/storage$/, any: ['cardapio', 'vitrine', 'ajustes'] },
  { m: ['POST'], re: /^\/access\/unlock$/, any: ['ajustes', 'equipe'] },
  { m: GET, re: /^\/access\/unlockers$/, any: ['ajustes', 'equipe'] },

  // Pedidos
  { m: GET, re: /^\/orders(\/[^/]+)?$/, any: ['cozinha', 'balcao', 'salao'] },
  { m: ['POST'], re: /^\/orders\/[^/]+\/status$/, any: ['cozinha', 'balcao', 'salao'] }, // o Garçom só marca "Entregue" (ver tenantStaff.ts)
  { m: ['POST'], re: /^\/orders\/[^/]+\/(send-to-kitchen|cancel)$/, any: ['balcao'] },

  // Comandas
  { m: ['POST'], re: /^\/tabs\/[^/]+\/(payments(\/[^/]+\/cancel)?|point)$/, any: ['pagamento'] },
  { m: ['POST'], re: /^\/tabs\/[^/]+\/charge$/, any: ['salao', 'pagamento', 'balcao'] },
  { m: ALL, re: /^\/tabs\/[^/]+\/loyalty(\/.*)?$/, any: ['salao', 'pagamento', 'balcao'] },
  { m: ['POST'], re: /^\/tabs(\/[^/]+\/orders)?$/, any: ['anotar', 'salao', 'balcao'] },
  { m: ALL, re: /^\/tabs(\/.*)?$/, any: ['salao', 'balcao', 'pagamento'] },
  { m: ALL, re: /^\/calls(\/.*)?$/, any: ['salao', 'balcao'] },
  { m: GET, re: /^\/salon$/, any: ['salao', 'balcao'] },
  { m: GET, re: /^\/history\/tabs$/, any: ['balcao', 'relatorios'] }, // histórico de comandas fechadas: balcão e relatórios (o garçom não)
  { m: GET, re: /^\/history\/export$/, any: ['relatorios'] },

  // Mesas: ver é do salão; criar, mudar e girar o QR é de quem cuida da casa.
  { m: GET, re: /^\/tables$/, any: ['salao', 'anotar', 'balcao', 'pagamento', 'ajustes'] },
  { m: W, re: /^\/tables(\/.*)?$/, any: ['balcao', 'ajustes'] },

  // Caixa
  { m: GET, re: /^\/cash\/closings$/, any: ['relatorios'] },
  { m: ALL, re: /^\/cash(\/.*)?$/, any: ['balcao'] },

  // Cardápio (ler serve para anotar pedido)
  { m: GET, re: /^\/(categories|products)(\/.*)?$/, any: ['cardapio', 'anotar', 'salao', 'balcao'] },
  { m: W, re: /^\/(categories|category-order|products)(\/.*)?$/, any: ['cardapio'] },

  { m: ALL, re: /^\/vitrine(\/.*)?$/, any: ['vitrine'] },
  { m: ALL, re: /^\/stock(\/.*)?$/, any: ['estoque'] },

  // Relatórios, avaliações e clientes do clube
  { m: GET, re: /^\/reports(\/.*)?$/, any: ['relatorios'] },
  { m: GET, re: /^\/reviews$/, any: ['relatorios'] },
  { m: GET, re: /^\/loyalty\/program$/, any: ['salao', 'pagamento', 'balcao', 'relatorios', 'ajustes'] },
  { m: ['PUT'], re: /^\/loyalty\/program$/, any: ['ajustes'] },
  { m: ALL, re: /^\/loyalty\/customers(\/.*)?$/, any: ['relatorios', 'balcao', 'pagamento'] },

  // Pagamentos online e maquininha
  { m: GET, re: /^\/payments\/mercadopago$/, any: ['salao', 'pagamento', 'balcao', 'ajustes'] },
  { m: W, re: /^\/payments\/mercadopago(\/.*)?$/, any: ['ajustes'] },

  // Ajustes, marca e primeiros passos
  { m: ['PUT'], re: /^\/settings$/, any: ['ajustes'] },
  { m: W, re: /^\/brand\/[^/]+$/, any: ['ajustes'] },
  { m: ['POST'], re: /^\/onboarding\/(complete|sample-menu)$/, any: ['ajustes'] },

  // Equipe, acessos e aparelhos
  { m: ALL, re: /^\/team(\/.*)?$/, any: ['equipe'] },
  { m: ALL, re: /^\/access\/roles$/, any: ['equipe'] },
  { m: ALL, re: /^\/devices(\/.*)?$/, any: ['equipe'] },
]

/** As áreas que abrem esta rota (`all` = qualquer pessoa logada; nulo = rota fora da lista: só o dono). */
export function routeAreas(method: string, path: string): readonly Area[] | 'all' | null {
  const rule = RULES.find((r) => r.m.includes(method) && r.re.test(path))
  return rule ? rule.any : null
}

export function routeAllowed(areas: readonly Area[], method: string, path: string): boolean {
  const need = routeAreas(method, path)
  if (need === 'all') return true
  if (!need) return false
  return need.some((a) => areas.includes(a))
}

/** Lê o que cada cargo abre nesta empresa (uma consulta pequena por pedido do painel). */
export async function loadRolePerms(db: Db, companyId: string) {
  const s = await db.companySettings.findUnique({ where: { companyId }, select: { rolePerms: true } })
  return rolePermsFrom(s?.rolePerms ?? null)
}

/** Montada logo depois do login da empresa: confere a área da rota. Guarda as áreas em req.companyUser para as rotas usarem. */
export function requireAreaAccess(db: Db) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const u = req.companyUser
    if (!u) return next()
    const who = whoIs(u)
    if (who === 'OWNER') { u.areas = [...AREAS]; return next() }
    const areas = areasFor(u, await loadRolePerms(db, req.tenant!.id))
    u.areas = areas
    if (routeAllowed(areas, req.method, req.path)) return next()
    throw new HttpError(403, 'Seu acesso não inclui esta parte do painel. Peça ao dono em Equipe e acessos.', 'FORBIDDEN_POSITION')
  }
}

/** Ações de gerência dentro de uma área (ex.: criar insumo, mudar o programa de fidelidade): dono ou gerente. */
export function requireManager(req: Request, _res: Response, next: NextFunction) {
  const u = req.companyUser
  const who = u ? whoIs(u) : null
  if (who !== 'OWNER' && who !== 'MANAGER') throw new HttpError(403, 'Só o dono ou o gerente podem fazer isso.', 'FORBIDDEN')
  next()
}
