/**
 * Peças compartilhadas da tela Vitrine (lista à esquerda) e da prévia do celular (à direita):
 * os tipos que vêm da API, a cor e o número de cada seção e as regras de "está no ar / por que não aparece".
 * Cada seção tem UMA cor, que é a mesma no cartão da esquerda, no número e no contorno que aparece na prévia.
 */
import { dateOnly } from '../../lib/format'

export type Placement = 'HOME' | 'MENU' | 'MENU_MID'
export type Action = 'NONE' | 'MENU' | 'PRODUCT' | 'CATEGORY' | 'LINK'
export type Banner = {
  id: string; placement: Placement; title: string; text: string | null; ctaLabel: string | null; action: Action
  productId: string | null; categoryId: string | null; url: string | null; active: boolean; position: number
  aboveCategoryId: string | null
  startsOn: string | null; endsOn: string | null; imageUrl: string | null; imageBytes: number; live: boolean
}
export type ShowcasePreview = { id: string; name: string; imageUrl: string | null; sold: number | null }
export type Showcase = { id: string; kind: 'BEST_SELLERS' | 'NEWS' | 'CUSTOM'; title: string; mode: 'AUTO' | 'MANUAL'; active: boolean; position: number; productIds: string[]; preview: ShowcasePreview[] }
export type PickProduct = {
  id: string; name: string; categoryId: string; priceCents: number; active: boolean; imageUrl: string | null
  /** O que o cliente lê no cartão do produto (a prévia mostra o mesmo). Servidor antigo não manda. */
  description?: string | null; prep?: { min: number; max: number } | null; serves?: { min: number; max: number } | null
}
export type Theme = 'DARK' | 'LIGHT' | 'AUTO'
export type VitrineData = {
  theme: Theme
  storeBannerUrl: string | null
  rules: { bestSellersDays: number; newsDays: number; autoLimit: number; maxManualProducts: number; maxCustom: number; maxBannersPerPlacement: number }
  banners: Banner[]; showcases: Showcase[]; products: PickProduct[]
  categories: { id: string; name: string; position?: number; iconKey?: string | null; iconTone?: string | null; imageUrl?: string | null }[]
  /** Ordem dos blocos do Cardápio: "s:<fileira>" e "c:<categoria>". */
  layout?: string[]
}

/** Nome do banner na lista e nos avisos: o título pode ficar vazio (banner só com a imagem). */
export const bannerName = (b: Pick<Banner, 'title' | 'placement'>) => b.title.trim() || (b.placement === 'HOME' ? 'Foto do Início' : 'Banner sem título')

/** O que a prévia destaca. `shelf:<id>` é uma vitrine só; `shelves` são todas as vitrines da casa. */
export type FocusKey = 'home' | 'top' | 'shelves' | 'mid' | 'theme' | 'tiles' | `shelf:${string}` | `cat:${string}`

export type Tone = { main: string; soft: string; ink: string }
/** Uma cor por seção (laranja, azul, verde, roxo, rosa): o olho acha a seção pela cor antes de ler o título. */
export const TONES: Record<'home' | 'top' | 'shelves' | 'mid' | 'theme' | 'cats', Tone> = {
  home: { main: '#e8730c', soft: '#fff0e0', ink: '#9a4a05' },
  top: { main: '#2f6fe4', soft: '#e7f0ff', ink: '#1d4fb0' },
  shelves: { main: '#1f9d55', soft: '#e3f6ea', ink: '#14693a' },
  mid: { main: '#2f6fe4', soft: '#e7f0ff', ink: '#1d4fb0' },
  theme: { main: '#d6317f', soft: '#fde8f2', ink: '#9b1d57' },
  cats: { main: '#7a45d6', soft: '#f0e9fd', ink: '#53299b' },
}
export const toneOf = (k: FocusKey): Tone => TONES[k.startsWith('shelf') ? 'shelves' : k.startsWith('cat') || k === 'tiles' ? 'cats' : (k as keyof typeof TONES)]

export const PLACES: readonly (readonly [Placement, string])[] = [['HOME', 'Início'], ['MENU', 'Topo do Cardápio'], ['MENU_MID', 'Entre as vitrines']]
export const PLACE_HELP: Record<Placement, { text: string; size: string; ratio: string }> = {
  HOME: { text: 'Boas-vindas no topo do Início. Sem banner aqui, o cliente vê a foto da loja (Ajustes → Marca da loja).', size: '1600 × 700', ratio: 'aspect-[16/7]' },
  MENU: { text: 'Carrossel de promoções, combos e lançamentos logo abaixo do cabeçalho do Cardápio. Passa de lado para ver o próximo.', size: '1600 × 900', ratio: 'aspect-[16/9]' },
  MENU_MID: { text: 'Faixas menores entre as fileiras de produtos do Cardápio (ex.: “Peça com a gente o café da tarde”).', size: '1600 × 500', ratio: 'aspect-[16/5]' },
}
export const ACTIONS: readonly (readonly [Action, string])[] = [
  ['NONE', 'Nada (só informa)'], ['MENU', 'Abrir o cardápio'], ['PRODUCT', 'Abrir um produto'], ['CATEGORY', 'Abrir uma categoria'], ['LINK', 'Abrir um link'],
]

const todayBr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const short = (ymd: string) => dateOnly(ymd).slice(0, 5)

export function bannerStatus(b: Banner): { tone: 'ok' | 'neutral' | 'warn'; label: string } {
  if (b.live) return { tone: 'ok', label: b.endsOn ? `No ar até ${short(b.endsOn)}` : 'No ar' }
  if (!b.active) return { tone: 'neutral', label: 'Desligado' }
  const t = todayBr()
  if (b.startsOn && t < b.startsOn) return { tone: 'warn', label: `Começa em ${short(b.startsOn)}` }
  return { tone: 'warn', label: b.endsOn ? `Terminou em ${short(b.endsOn)}` : 'Fora do ar' }
}

/** Por que a fileira não aparece para o cliente agora (vazio = aparece). */
export function whyHidden(s: Showcase, rules: VitrineData['rules']): string | null {
  if (!s.active) return 'Está desligada.'
  if (s.preview.length > 0) return null
  if (s.mode === 'MANUAL') return s.productIds.length === 0 ? 'Nenhum produto escolhido.' : 'Os produtos escolhidos estão fora do cardápio.'
  if (s.kind === 'BEST_SELLERS') return `Ainda não há vendas nos últimos ${rules.bestSellersDays} dias.`
  return `Nenhum produto novo (cadastrado nos últimos ${rules.newsDays} dias) ou o cardápio inteiro é novo.`
}
