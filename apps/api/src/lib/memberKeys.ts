/**
 * Chave da PESSOA numa comanda. Quem senta numa mesa não tem cadastro: a pessoa aparece do nome que ela digitou ao entrar (celular)
 * e do "para quem" dos itens. A chave junta as grafias do mesmo nome ("Maria", "maria ", "MÁRIA" → "maria").
 * Sem nome, a pessoa é o celular ("d:<id do celular>"). Pedido anotado pelo atendente, sem "para quem", é de "staff:pedidos".
 */
export const STAFF_MEMBER_KEY = 'staff:pedidos'
export const STAFF_MEMBER_NAME = 'Pedidos do atendente'

export const normName = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

export const nameKey = (name: string): string => normName(name).slice(0, 80)

/** Pessoa dona de um celular: o nome que ela deu, ou o próprio celular. */
export const deviceMemberKey = (d: { id: string; name: string | null }): string => {
  const k = d.name ? nameKey(d.name) : ''
  return k || `d:${d.id}`
}
