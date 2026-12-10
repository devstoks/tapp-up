/**
 * Ícones prontos de comida e bebida para as categorias (biblioteca Lucide, a mesma do app: nada novo para instalar).
 * A chave (`id`) é o que fica gravado na categoria. Os nomes em português servem para a busca no painel.
 */
import {
  Apple, Beef, Beer, Cake, CakeSlice, Candy, Carrot, Citrus, Coffee, Cookie, Croissant, CupSoda, Cupcake, Donut, Drumstick, EggFried,
  Fish, GlassWater, Ham, Hamburger, IceCreamCone, Martini, Milk, Pizza, Popcorn, Salad, Sandwich, Shrimp, Soup, UtensilsCrossed, Wheat, Wine,
  type LucideIcon,
} from 'lucide-react'

export type FoodIcon = { id: string; label: string; Icon: LucideIcon; words: string }

export const FOOD_ICONS: FoodIcon[] = [
  { id: 'coffee', label: 'Café', Icon: Coffee, words: 'cafe cafes expresso cappuccino bebida quente' },
  { id: 'cup-soda', label: 'Refrigerante', Icon: CupSoda, words: 'refri refrigerante bebida lata copo' },
  { id: 'glass-water', label: 'Água', Icon: GlassWater, words: 'agua bebida copo' },
  { id: 'milk', label: 'Leite', Icon: Milk, words: 'leite achocolatado vitamina' },
  { id: 'citrus', label: 'Sucos', Icon: Citrus, words: 'suco sucos laranja limao natural' },
  { id: 'beer', label: 'Cerveja', Icon: Beer, words: 'cerveja chopp chope bar' },
  { id: 'wine', label: 'Vinho', Icon: Wine, words: 'vinho taca' },
  { id: 'martini', label: 'Drinks', Icon: Martini, words: 'drink drinks coquetel caipirinha bar' },
  { id: 'croissant', label: 'Padaria', Icon: Croissant, words: 'padaria paes pao croissant salgado' },
  { id: 'sandwich', label: 'Lanches', Icon: Sandwich, words: 'lanche lanches sanduiche misto' },
  { id: 'hamburger', label: 'Hambúrguer', Icon: Hamburger, words: 'hamburguer burger artesanal' },
  { id: 'pizza', label: 'Pizza', Icon: Pizza, words: 'pizza pizzas' },
  { id: 'egg-fried', label: 'Café da manhã', Icon: EggFried, words: 'cafe da manha ovo ovos breakfast' },
  { id: 'salad', label: 'Saladas', Icon: Salad, words: 'salada saladas fit leve' },
  { id: 'soup', label: 'Sopas', Icon: Soup, words: 'sopa sopas caldo' },
  { id: 'utensils-crossed', label: 'Pratos', Icon: UtensilsCrossed, words: 'prato pratos almoco jantar refeicao' },
  { id: 'beef', label: 'Carnes', Icon: Beef, words: 'carne carnes churrasco grelhados' },
  { id: 'drumstick', label: 'Frango', Icon: Drumstick, words: 'frango galeto asa' },
  { id: 'fish', label: 'Peixes', Icon: Fish, words: 'peixe peixes' },
  { id: 'shrimp', label: 'Frutos do mar', Icon: Shrimp, words: 'camarao frutos do mar' },
  { id: 'ham', label: 'Frios', Icon: Ham, words: 'frios presunto tabua' },
  { id: 'wheat', label: 'Massas', Icon: Wheat, words: 'massa massas macarrao' },
  { id: 'carrot', label: 'Legumes', Icon: Carrot, words: 'legumes vegetais' },
  { id: 'apple', label: 'Frutas', Icon: Apple, words: 'fruta frutas' },
  { id: 'cake', label: 'Bolos', Icon: Cake, words: 'bolo bolos aniversario' },
  { id: 'cake-slice', label: 'Doces', Icon: CakeSlice, words: 'doce doces sobremesa torta fatia' },
  { id: 'cupcake', label: 'Cupcakes', Icon: Cupcake, words: 'cupcake bolinho' },
  { id: 'donut', label: 'Rosquinhas', Icon: Donut, words: 'rosquinha donut' },
  { id: 'cookie', label: 'Biscoitos', Icon: Cookie, words: 'biscoito cookie bolacha' },
  { id: 'ice-cream-cone', label: 'Sorvetes', Icon: IceCreamCone, words: 'sorvete sorvetes acai gelado' },
  { id: 'candy', label: 'Balas', Icon: Candy, words: 'bala balas bombom' },
  { id: 'popcorn', label: 'Petiscos', Icon: Popcorn, words: 'petisco petiscos porcao porcoes' },
]

const BY_ID = new Map(FOOD_ICONS.map((i) => [i.id, i] as const))
export const foodIcon = (id: string | null | undefined) => (id ? BY_ID.get(id) ?? null : null)

/** Cor de fundo do ícone. `brand` usa a cor da casa (muda com o tema). As outras têm par claro/escuro fixo. */
export const ICON_TONES = [
  { id: 'brand', label: 'Cor da casa' },
  { id: 'orange', label: 'Laranja' },
  { id: 'pink', label: 'Rosa' },
  { id: 'blue', label: 'Azul' },
  { id: 'purple', label: 'Roxo' },
] as const
export type IconTone = (typeof ICON_TONES)[number]['id']

/** Classe de fundo + cor do traço para o ícone, nos dois temas do cliente (usa as variáveis do tema quando é a cor da casa). */
export function toneStyle(tone: string | null | undefined): { background: string; color: string } {
  // Fundo = um pouco da cor sobre o cartão do tema (claro fica clarinho, escuro fica escurinho); o traço é a cor cheia.
  const mix = (c: string) => ({ background: `color-mix(in srgb, ${c} 20%, var(--c-card, #ffffff))`, color: c })
  switch (tone) {
    case 'orange': return mix('#E8730C')
    case 'pink': return mix('#D6317F')
    case 'blue': return mix('#2F6FE4')
    case 'purple': return mix('#7A45D6')
    default: return { background: 'color-mix(in srgb, var(--menu-accent) 18%, var(--c-card, #ffffff))', color: 'var(--c-accent-ink)' }
  }
}

const plain = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
/** Busca em português, sem acento. Vazio = todos. */
export function searchFoodIcons(q: string): FoodIcon[] {
  const t = plain(q.trim())
  if (!t) return FOOD_ICONS
  return FOOD_ICONS.filter((i) => plain(`${i.label} ${i.words}`).includes(t))
}
