/**
 * O que o celular lembra entre uma visita e outra (só neste aparelho, nunca vai para o servidor sem o cliente pedir):
 *  - o NOME: perguntado uma vez; o atendente o enxerga na comanda ("Ana" em vez de "Celular 2");
 *  - o FORMATO do cardápio (Feed ou Lista): escolhido uma vez por visita (vale por 12 h nesta mesa).
 */
export type MenuView = 'feed' | 'list'

const VISIT_MS = 12 * 3600e3

const read = (k: string): string | null => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* navegação privada: segue sem guardar */ } }

export const getName = (slug: string): string => read(`mc-name:${slug}`) ?? ''
export const saveName = (slug: string, name: string) => write(`mc-name:${slug}`, name.trim().slice(0, 40))

export function getView(slug: string, code: string | undefined): MenuView | null {
  try {
    const raw = JSON.parse(read(`mc-view:${slug}:${code ?? '-'}`) ?? 'null') as { view?: string; at?: number } | null
    if (!raw || (raw.view !== 'feed' && raw.view !== 'list') || typeof raw.at !== 'number' || Date.now() - raw.at > VISIT_MS) return null
    return raw.view
  } catch {
    return null
  }
}
export const saveView = (slug: string, code: string | undefined, view: MenuView) => write(`mc-view:${slug}:${code ?? '-'}`, JSON.stringify({ view, at: Date.now() }))

/**
 * QUEM está na mesa, neste celular: quantas pessoas e o nome de cada uma. Vale por visita (12 h) e por mesa, como o formato do cardápio.
 * Com 2 ou mais nomes, o app pergunta "para quem é?" a cada item; o nome vai para a cozinha e o ticket médio por pessoa fica certo.
 */
export type Diners = { party: number; names: string[]; /** Declarado ao abrir a comanda (o número vale para a mesa toda). false = a mesa já estava aberta. */ opening?: boolean }

export function getDiners(slug: string, code: string | undefined): Diners | null {
  try {
    const raw = JSON.parse(read(`mc-diners:${slug}:${code ?? '-'}`) ?? 'null') as { party?: number; names?: unknown; at?: number; opening?: boolean } | null
    if (!raw || typeof raw.at !== 'number' || Date.now() - raw.at > VISIT_MS) return null
    const names = Array.isArray(raw.names) ? raw.names.filter((n): n is string => typeof n === 'string' && n.trim().length > 0).map((n) => n.trim().slice(0, 40)) : []
    const party = Number.isInteger(raw.party) ? Math.min(50, Math.max(1, raw.party as number)) : names.length
    return names.length >= 1 && party >= names.length ? { party, names, ...(typeof raw.opening === 'boolean' ? { opening: raw.opening } : {}) } : null
  } catch {
    return null
  }
}
export const saveDiners = (slug: string, code: string | undefined, d: Diners) =>
  write(`mc-diners:${slug}:${code ?? '-'}`, JSON.stringify({ party: d.party, names: d.names.map((n) => n.trim().slice(0, 40)), opening: d.opening, at: Date.now() }))
export function clearDiners(slug: string, code: string | undefined) { try { localStorage.removeItem(`mc-diners:${slug}:${code ?? '-'}`) } catch { /* segue */ } }
