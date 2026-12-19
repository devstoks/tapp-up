/**
 * Equipe e acessos no painel: as áreas, os nomes e o padrão de cada cargo. A trava de verdade é no servidor (apps/api/src/lib/access.ts);
 * aqui a lista serve para montar o menu, esconder o que a pessoa não abre e desenhar a tabela de cargos.
 */
import type { Area, StaffPosition } from '../types'

export const AREAS: readonly { key: Area; label: string; hint: string }[] = [
  { key: 'salao', label: 'Salão e mesas', hint: 'Mesas abertas, chamados e histórico de comandas.' },
  { key: 'anotar', label: 'Anotar pedido', hint: 'Lançar pedido na comanda pela equipe.' },
  { key: 'cozinha', label: 'Cozinha', hint: 'Pedidos chegando e mudar o estado deles.' },
  { key: 'balcao', label: 'Balcão e caixa', hint: 'Conferir pedidos, mandar para a cozinha, cancelar, caixa do dia e mesas e QR.' },
  { key: 'pagamento', label: 'Receber pagamento', hint: 'Registrar pagamento e cobrar na maquininha.' },
  { key: 'cardapio', label: 'Cardápio', hint: 'Produtos, categorias, fotos e preços.' },
  { key: 'vitrine', label: 'Vitrine', hint: 'Banners, fileiras e ordem do Cardápio.' },
  { key: 'estoque', label: 'Estoque', hint: 'Entradas e perdas. Criar insumo e receita é do dono e do gerente.' },
  { key: 'relatorios', label: 'Relatórios e clientes', hint: 'Visão do dia, relatórios, avaliações e clientes do clube.' },
  { key: 'equipe', label: 'Equipe e acessos', hint: 'Pessoas, cargos, PINs e aparelhos.' },
  { key: 'ajustes', label: 'Ajustes', hint: 'Como a casa atende e cobra, marca da loja e maquininhas.' },
]
export const ALL_AREAS: Area[] = AREAS.map((a) => a.key)
export const areaLabel = (a: Area) => AREAS.find((x) => x.key === a)?.label ?? a

export type RoleKey = Exclude<StaffPosition, never>
export const ROLE_ORDER: readonly ('OWNER' | RoleKey)[] = ['OWNER', 'MANAGER', 'COUNTER', 'KITCHEN', 'WAITER']
export const ROLE_LABEL: Record<'OWNER' | RoleKey, string> = { OWNER: 'Dono', MANAGER: 'Gerente', COUNTER: 'Balcão', KITCHEN: 'Cozinha', WAITER: 'Garçom' }

/** Mesmo padrão do servidor (usado quando o servidor ainda não manda as áreas). */
export const DEFAULT_ROLE_PERMS: Record<RoleKey, Area[]> = {
  MANAGER: ['salao', 'anotar', 'cozinha', 'balcao', 'pagamento', 'cardapio', 'vitrine', 'estoque', 'relatorios', 'ajustes'],
  COUNTER: ['salao', 'anotar', 'cozinha', 'balcao', 'pagamento', 'cardapio', 'vitrine', 'estoque'],
  KITCHEN: ['cozinha'],
  WAITER: ['salao', 'anotar', 'pagamento'],
}

export function areasOf(u: { role: string; position: StaffPosition | null; areas?: Area[] } | null): Area[] {
  if (!u) return []
  if (u.areas) return u.areas
  if (u.role === 'OWNER') return ALL_AREAS
  return DEFAULT_ROLE_PERMS[u.position ?? 'COUNTER']
}

export const whoLabel = (u: { role: string; position: StaffPosition | null }) => (u.role === 'OWNER' ? 'Dono' : ROLE_LABEL[u.position ?? 'COUNTER'])
