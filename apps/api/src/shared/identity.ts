/**
 * Identidade da empresa: NICHO (o tipo de negócio) e PRESET DE COR (a cor da marca no painel).
 * Fonte única de verdade, como o catálogo de recursos: o painel recebe isto pela API (não copia listas).
 *
 * - NICHO só serve para dar um ponto de partida: textos de exemplo e um cardápio de amostra que a pessoa pode
 *   criar com um clique na configuração inicial. Nada no sistema se comporta diferente por nicho.
 * - COR: cada preset tem três tons. `main` é a cor viva (botões, destaques); `deep` é a versão escura, usada em TEXTO
 *   sobre fundo claro (contraste mínimo 4,5:1 sobre branco e sobre `soft`); `soft` é o fundo suave (chips, seleção).
 *   `night` é a versão da cor para o cardápio do cliente (fundo escuro): contraste ≥ 7:1 com o fundo e com o texto escuro dos botões;
 *   `night2` é a mesma cor mais clara (fim dos degradês).
 */

export type BrandPreset = { id: string; label: string; main: string; deep: string; soft: string; night: string; night2: string }

export const DEFAULT_PRESET_ID = 'laranja'

export const BRAND_PRESETS: readonly BrandPreset[] = [
  { id: 'laranja', label: 'Laranja', main: '#F08A24', deep: '#B05409', soft: '#FDF1E5', night: '#F2A65A', night2: '#F6B774' },
  { id: 'cafe', label: 'Café', main: '#A0693F', deep: '#7A4A26', soft: '#F4EDE8', night: '#BE997C', night2: '#D2B8A3' },
  { id: 'tomate', label: 'Tomate', main: '#E5484D', deep: '#C4271C', soft: '#FCE9EA', night: '#ED7F82', night2: '#F2A5A8' },
  { id: 'framboesa', label: 'Framboesa', main: '#E0457B', deep: '#B8205A', soft: '#FBE9EF', night: '#EA81A5', night2: '#F0A7C0' },
  { id: 'violeta', label: 'Violeta', main: '#7C5CF0', deep: '#5B3FD9', soft: '#EFEBFD', night: '#A993F5', night2: '#C3B3F8' },
  { id: 'azul', label: 'Azul', main: '#3B82F6', deep: '#1D5FD6', soft: '#E7F0FE', night: '#6AA0F8', night2: '#97BCFA' },
  { id: 'petroleo', label: 'Petróleo', main: '#0E9BB5', deep: '#0A6F85', soft: '#E2F3F6', night: '#3EAFC4', night2: '#78C7D6' },
  { id: 'menta', label: 'Menta', main: '#27B07A', deep: '#137A52', soft: '#E5F6EF', night: '#34B582', night2: '#71CBA8' },
  { id: 'oliva', label: 'Oliva', main: '#8AA13A', deep: '#5C6E1E', soft: '#F1F4E7', night: '#93A94A', night2: '#B3C380' },
  { id: 'mostarda', label: 'Mostarda', main: '#E3A21A', deep: '#8A5A00', soft: '#FCF4E4', night: '#E3A21A', night2: '#EBBE5F' },
  { id: 'grafite', label: 'Grafite', main: '#4B4B57', deep: '#2B2B33', soft: '#E9E9EB', night: '#A1A1A8', night2: '#BDBDC2' },
  { id: 'vinho', label: 'Vinho', main: '#A02D4E', deep: '#7E1F3B', soft: '#F4E6EA', night: '#CE92A3', night2: '#DDB3BF' },
  { id: 'terracota', label: 'Terracota', main: '#C8643C', deep: '#9A3F1C', soft: '#F8EAE3', night: '#D78F73', night2: '#E3B19D' },
  { id: 'cobre', label: 'Cobre', main: '#B87333', deep: '#86501F', soft: '#F5EBDF', night: '#C99564', night2: '#D9B592' },
  { id: 'champanhe', label: 'Champanhe', main: '#C9A66B', deep: '#7A5A22', soft: '#F6F0E3', night: '#C9A66B', night2: '#D9C197' },
  { id: 'esmeralda', label: 'Esmeralda', main: '#0F8A6A', deep: '#0A5F48', soft: '#E0F1EB', night: '#5CAF9A', night2: '#8DC7B8' },
  { id: 'pinho', label: 'Pinho', main: '#2F5D50', deep: '#1F443A', soft: '#E6EEEB', night: '#8FA8A0', night2: '#B1C2BC' },
  { id: 'marinho', label: 'Marinho', main: '#2C4A7C', deep: '#1C3560', soft: '#E5EAF3', night: '#91A1BB', night2: '#B2BDCF' },
  { id: 'indigo', label: 'Índigo', main: '#4F46C8', deep: '#3730A3', soft: '#ECEBFB', night: '#A09BE1', night2: '#BCB9EA' },
  { id: 'ameixa', label: 'Ameixa', main: '#7B3F73', deep: '#5C2655', soft: '#F1E7F0', night: '#B897B3', night2: '#CDB6CA' },
  { id: 'rose', label: 'Rosé', main: '#D98A9B', deep: '#9E4259', soft: '#FAEDF0', night: '#D98A9B', night2: '#E4ADB9' },
  { id: 'lavanda', label: 'Lavanda', main: '#9B8AC4', deep: '#65509A', soft: '#F0ECF7', night: '#A798CB', night2: '#C1B7DB' },
  { id: 'salmao', label: 'Salmão', main: '#F08A6E', deep: '#B0401F', soft: '#FDEDE7', night: '#F08A6E', night2: '#F4AD9A' },
  { id: 'ardosia', label: 'Ardósia', main: '#5B6B7B', deep: '#3C4957', soft: '#E8ECEF', night: '#99A3AD', night2: '#B8BFC6' },
]

export const isPresetId = (v: unknown): v is string => typeof v === 'string' && BRAND_PRESETS.some((p) => p.id === v)
export const presetById = (id: string | null | undefined): BrandPreset => BRAND_PRESETS.find((p) => p.id === id) ?? BRAND_PRESETS[0]!

/** A cor que vale: a que a empresa escolheu no próprio painel; senão a que a UPVO definiu; senão a padrão. */
export const effectivePresetId = (companyChoice: string | null | undefined, upvoChoice: string | null | undefined): string =>
  isPresetId(companyChoice) ? companyChoice : isPresetId(upvoChoice) ? upvoChoice : DEFAULT_PRESET_ID

// ───────────────────────── Nichos e cardápio de exemplo ─────────────────────────

export type SampleItem = { name: string; description: string; priceCents: number; prepMin: number; prepMax: number; servesMin?: number; servesMax?: number }
export type SampleCategory = { name: string; items: SampleItem[] }
export type Niche = { key: string; label: string; categories: SampleCategory[] }

const it = (name: string, description: string, priceCents: number, prepMin: number, prepMax: number, servesMin = 1, servesMax = 1): SampleItem => ({
  name, description, priceCents, prepMin, prepMax, servesMin, servesMax,
})

export const NICHES: readonly Niche[] = [
  {
    key: 'cafeteria', label: 'Cafeteria',
    categories: [
      { name: 'Cafés', items: [it('Cappuccino', 'Espresso com leite vaporizado e espuma.', 1200, 4, 8), it('Espresso', 'Dose simples, forte e encorpado.', 700, 2, 5), it('Café coado', 'Coado na hora, xícara grande.', 800, 3, 6)] },
      { name: 'Salgados', items: [it('Pão de queijo', 'Porção com 4 unidades, quentinhas.', 900, 5, 10, 1, 2), it('Misto quente', 'Pão, presunto e queijo na chapa.', 1400, 6, 12), it('Croissant de queijo', 'Folhado, assado no dia.', 1300, 4, 8)] },
      { name: 'Doces', items: [it('Bolo de cenoura', 'Fatia com cobertura de chocolate.', 1000, 2, 4), it('Brownie', 'Brownie de chocolate meio amargo.', 1100, 2, 4), it('Cookie', 'Cookie grande com gotas de chocolate.', 900, 2, 4)] },
    ],
  },
  {
    key: 'restaurante', label: 'Restaurante',
    categories: [
      { name: 'Pratos principais', items: [it('Filé grelhado', 'Filé com arroz, feijão e batata frita.', 4200, 20, 30, 1, 2), it('Frango à parmegiana', 'Com arroz e fritas.', 3600, 20, 30, 1, 2), it('Salmão grelhado', 'Com legumes salteados.', 5200, 20, 30)] },
      { name: 'Entradas', items: [it('Bolinho de bacalhau', 'Porção com 6 unidades.', 3200, 10, 20, 2, 3), it('Salada da casa', 'Folhas, tomate e molho de ervas.', 2200, 5, 10), it('Caldo do dia', 'Pergunte ao garçom qual é.', 1800, 5, 10)] },
      { name: 'Bebidas e sobremesas', items: [it('Suco natural', 'Laranja, limão ou maracujá.', 900, 3, 6), it('Refrigerante lata', 'Lata 350 ml.', 700, 1, 2), it('Pudim', 'Pudim de leite com calda.', 1400, 2, 4)] },
    ],
  },
  {
    key: 'bar', label: 'Bar',
    categories: [
      { name: 'Bebidas', items: [it('Chopp 300 ml', 'Gelado, tirado na hora.', 1000, 1, 3), it('Caipirinha', 'Limão, cachaça, açúcar e gelo.', 2000, 4, 8), it('Gin tônica', 'Gin, tônica e limão siciliano.', 2800, 3, 6)] },
      { name: 'Petiscos', items: [it('Batata frita', 'Porção grande com molho da casa.', 3000, 10, 15, 2, 4), it('Isca de frango', 'Empanada e crocante.', 3600, 12, 18, 2, 4), it('Mix de torresmo', 'Torresmo e mandioca frita.', 3400, 10, 15, 2, 4)] },
      { name: 'Sem álcool', items: [it('Água com gás', 'Garrafa 300 ml.', 600, 1, 2), it('Refrigerante lata', 'Lata 350 ml.', 700, 1, 2), it('Suco natural', 'Sabor do dia.', 1000, 3, 6)] },
    ],
  },
  {
    key: 'hamburgueria', label: 'Hamburgueria',
    categories: [
      { name: 'Hambúrgueres', items: [it('Clássico', 'Pão, carne 160 g, queijo, alface e tomate.', 3200, 12, 20), it('Bacon', 'Carne 160 g, queijo e muito bacon.', 3800, 12, 20), it('Veggie', 'Hambúrguer de grão-de-bico.', 3400, 12, 20)] },
      { name: 'Acompanhamentos', items: [it('Batata frita', 'Porção individual.', 1800, 8, 12), it('Anéis de cebola', 'Porção com 8 anéis.', 2000, 8, 12), it('Nuggets', 'Porção com 8 unidades.', 2200, 8, 12)] },
      { name: 'Bebidas', items: [it('Refrigerante lata', 'Lata 350 ml.', 700, 1, 2), it('Milkshake', 'Chocolate, morango ou baunilha.', 2000, 4, 8), it('Suco natural', 'Sabor do dia.', 1000, 3, 6)] },
    ],
  },
  {
    key: 'pizzaria', label: 'Pizzaria',
    categories: [
      { name: 'Pizzas salgadas', items: [it('Margherita', 'Molho, mussarela, tomate e manjericão.', 5200, 20, 30, 2, 3), it('Calabresa', 'Calabresa e cebola.', 5400, 20, 30, 2, 3), it('Quatro queijos', 'Mussarela, provolone, gorgonzola e parmesão.', 6200, 20, 30, 2, 3)] },
      { name: 'Pizzas doces', items: [it('Chocolate', 'Chocolate ao leite derretido.', 5000, 20, 30, 2, 3), it('Banana com canela', 'Banana, açúcar e canela.', 4800, 20, 30, 2, 3), it('Romeu e Julieta', 'Mussarela e goiabada.', 5000, 20, 30, 2, 3)] },
      { name: 'Bebidas', items: [it('Refrigerante 2 L', 'Garrafa para a mesa.', 1400, 1, 2, 3, 5), it('Suco natural', 'Sabor do dia.', 1000, 3, 6), it('Cerveja long neck', 'Gelada.', 1200, 1, 2)] },
    ],
  },
  {
    key: 'padaria', label: 'Padaria',
    categories: [
      { name: 'Pães', items: [it('Pão francês', 'Unidade, quentinho.', 150, 1, 2), it('Pão de forma artesanal', 'Fatiado.', 1400, 1, 2, 2, 4), it('Baguete', 'Crocante por fora.', 900, 1, 2, 1, 2)] },
      { name: 'Café da manhã', items: [it('Pão na chapa', 'Com manteiga.', 600, 3, 6), it('Café com leite', 'Xícara grande.', 800, 3, 6), it('Omelete', 'Com queijo e presunto.', 1600, 8, 12)] },
      { name: 'Doces e salgados', items: [it('Coxinha', 'Frango com catupiry.', 800, 2, 5), it('Sonho', 'Recheado com creme.', 700, 1, 3), it('Torta de frango', 'Fatia grande.', 1100, 2, 5)] },
    ],
  },
  {
    key: 'sorveteria', label: 'Sorveteria',
    categories: [
      { name: 'Sorvetes', items: [it('Bola simples', 'Escolha o sabor no balcão.', 900, 1, 3), it('Casquinha', 'Duas bolas na casquinha.', 1400, 2, 4), it('Copinho 300 ml', 'Até 3 sabores.', 1800, 2, 4)] },
      { name: 'Sundaes e açaí', items: [it('Sundae de chocolate', 'Sorvete, calda e chantilly.', 2200, 3, 6), it('Açaí 300 ml', 'Com banana e granola.', 2000, 3, 6), it('Milkshake', 'Chocolate, morango ou baunilha.', 2000, 4, 8)] },
      { name: 'Bebidas', items: [it('Água mineral', 'Garrafa 500 ml.', 500, 1, 2), it('Refrigerante lata', 'Lata 350 ml.', 700, 1, 2), it('Suco natural', 'Sabor do dia.', 1000, 3, 6)] },
    ],
  },
  {
    key: 'acai', label: 'Açaí',
    categories: [
      { name: 'Açaí no copo', items: [it('Açaí 300 ml', 'Com 2 acompanhamentos.', 1800, 3, 6), it('Açaí 500 ml', 'Com 3 acompanhamentos.', 2600, 3, 6), it('Açaí 700 ml', 'Com 4 acompanhamentos.', 3400, 3, 6, 1, 2)] },
      { name: 'Adicionais', items: [it('Leite em pó', 'Porção extra.', 300, 1, 2), it('Paçoca', 'Porção extra.', 300, 1, 2), it('Morango', 'Porção extra.', 500, 1, 2)] },
      { name: 'Bebidas', items: [it('Vitamina de açaí', 'Copo de 400 ml.', 1800, 4, 8), it('Água mineral', 'Garrafa 500 ml.', 500, 1, 2), it('Suco natural', 'Sabor do dia.', 1000, 3, 6)] },
    ],
  },
  {
    key: 'lanchonete', label: 'Lanchonete',
    categories: [
      { name: 'Lanches', items: [it('X-burguer', 'Pão, hambúrguer, queijo e salada.', 1800, 8, 15), it('X-salada', 'Hambúrguer, queijo, alface e tomate.', 2000, 8, 15), it('Misto quente', 'Pão, presunto e queijo na chapa.', 1200, 5, 10)] },
      { name: 'Salgados', items: [it('Coxinha', 'Frango com catupiry.', 800, 2, 5), it('Pastel de carne', 'Frito na hora.', 1000, 5, 10), it('Empada', 'Frango ou palmito.', 800, 2, 5)] },
      { name: 'Bebidas', items: [it('Refrigerante lata', 'Lata 350 ml.', 700, 1, 2), it('Suco natural', 'Sabor do dia.', 1000, 3, 6), it('Água mineral', 'Garrafa 500 ml.', 500, 1, 2)] },
    ],
  },
  {
    key: 'marmitaria', label: 'Marmitaria',
    categories: [
      { name: 'Marmitas', items: [it('Marmita pequena', 'Arroz, feijão, mistura e salada.', 1800, 10, 20), it('Marmita média', 'Arroz, feijão, mistura e salada.', 2200, 10, 20), it('Marmita grande', 'Arroz, feijão, duas misturas e salada.', 2800, 10, 20, 1, 2)] },
      { name: 'Executivos', items: [it('Executivo de frango', 'Frango grelhado, arroz, feijão e legumes.', 2800, 12, 20), it('Executivo de carne', 'Bife acebolado, arroz, feijão e salada.', 3200, 12, 20), it('Executivo fit', 'Frango, batata-doce e brócolis.', 3000, 12, 20)] },
      { name: 'Bebidas', items: [it('Suco natural', 'Sabor do dia.', 900, 3, 6), it('Refrigerante lata', 'Lata 350 ml.', 700, 1, 2), it('Água mineral', 'Garrafa 500 ml.', 500, 1, 2)] },
    ],
  },
]

/**
 * O que as telas precisam para MOSTRAR o nicho (prévia do cardápio e do assistente): as 3 categorias e 2 itens de exemplo.
 * Os itens vêm das duas primeiras categorias, para a prévia não mostrar duas "bebidas" seguidas.
 */
export type NichePreview = { key: string; label: string; categories: string[]; items: { name: string; priceCents: number }[] }
export const nichePreview = (n: Niche): NichePreview => ({
  key: n.key, label: n.label,
  categories: n.categories.map((c) => c.name),
  items: n.categories.slice(0, 2).map((c) => ({ name: c.items[0]!.name, priceCents: c.items[0]!.priceCents })),
})

export const isNicheKey = (v: unknown): v is string => typeof v === 'string' && NICHES.some((n) => n.key === v)
export const nicheByKey = (key: string | null | undefined): Niche | null => NICHES.find((n) => n.key === key) ?? null
