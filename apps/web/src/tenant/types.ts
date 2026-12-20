/** A cor que vale para a empresa (preset: viva, escura, suave) e o endereço do logo. Vem junto com a abertura do endereço, para pintar sem piscar. */
export type TenantIdentity = { presetId: string; main: string; deep: string; soft: string; night?: string; night2?: string; logoUrl: string | null; /** Ícone da aba escolhido pela loja (nulo = usa o logo). */ faviconUrl?: string | null }
export type TenantInfo = { slug: string; name: string; status: 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED' | 'CANCELED'; features: string[]; identity?: TenantIdentity | null }

/** `imageUrl`: a foto da opção (o cartão da opção aparece com foto quando existe). */
/** `soldOut`: o insumo que a opção gasta acabou. Só ela some; o produto segue à venda. */
export type OptionChoice = { id: string; name: string; priceDeltaCents: number; imageUrl?: string | null; soldOut?: boolean }
/** Grupo de opções do produto (ex.: "Tamanho": escolha 1; "Adicionais": até 2). `minSelect` ≥ 1 = obrigatório. */
export type OptionGroup = { id: string; name: string; minSelect: number; maxSelect: number; choices: OptionChoice[] }

export type MenuProduct = {
  id: string; name: string; description: string | null; priceCents: number
  prep: { min: number; max: number } | null; serves: { min: number; max: number } | null; images: string[]
  /** Vídeo curto do prato (até 15 s). Aparece antes das fotos. Servidor antigo não manda. */
  video?: string | null
  options: OptionGroup[]
  /** Acabou (ou o último já está reservado pela fila). Vem do cardápio e é renovado ao vivo pelo estado da mesa. */
  soldOut?: boolean
}
/** `featured`: a categoria de destaque, por onde o Feed começa. */
/** `imageUrl`: foto recortada pela casa. Sem foto: `iconKey` (ícone pronto) na cor `iconTone`. Sem nenhum dos dois: a foto do 1º produto. */
export type MenuCategory = { id: string; name: string; featured?: boolean; imageUrl?: string | null; iconKey?: string | null; iconTone?: string | null; products: MenuProduct[] }
/** Um bloco do Cardápio, na ordem que a casa montou na Vitrine. */
export type MenuLayoutItem = { kind: 'showcase' | 'category'; id: string }
/** Vitrine do cliente: banner promocional (Início, topo do Cardápio ou entre as seções). `action` diz o que o toque faz. */
export type MenuBanner = {
  id: string; placement: 'HOME' | 'MENU' | 'MENU_MID'; title: string | null; text: string | null; ctaLabel: string | null; imageUrl: string | null
  action: 'NONE' | 'MENU' | 'PRODUCT' | 'CATEGORY' | 'LINK'; productId: string | null; categoryId: string | null; url: string | null
  /** Só MENU_MID: fica logo acima desta categoria. Nulo = entre as fileiras. */
  aboveCategoryId?: string | null
}
/** Prateleira horizontal ("Mais vendidos", "Novidades", ou escolhida pelo dono). `productIds` já vem na ordem certa e só com produto ativo. */
export type MenuShowcase = { id: string; kind: 'BEST_SELLERS' | 'NEWS' | 'CUSTOM'; title: string; productIds: string[] }
export type MenuThemePref = 'DARK' | 'LIGHT' | 'AUTO'
export type Menu = {
  /** Tema padrão da empresa para o cliente (o cliente pode trocar no Perfil). */
  theme: MenuThemePref
  banners: MenuBanner[]
  showcases: MenuShowcase[]
  /** Ordem dos blocos do Cardápio (fileiras e categorias). Servidor antigo não manda: fileiras primeiro, depois as categorias. */
  layout?: MenuLayoutItem[]
  company: {
    name: string
    logoUrl: string | null
    bannerUrl: string | null
    googleReviewUrl: string | null
    /** Só os recursos que mudam a tela do cliente (waiter_bell, wifi, reviews). */
    features: string[]
    /** Fotos do carrossel do Clube (Perfil). Vazio ou ausente (servidor antigo) = o Perfil não mostra carrossel. */
    clubImages?: string[]
  }
  categories: MenuCategory[]
}

export type Category = { id: string; name: string; productCount: number; featured: boolean; position?: number; iconKey?: string | null; iconTone?: string | null; imageUrl?: string | null; imageBytes?: number }
export type Image = { id: string; url: string; bytes: number }
export type Product = {
  id: string; name: string; description: string | null; categoryId: string; categoryName: string; priceCents: number; active: boolean
  prepMinMinutes: number | null; prepMaxMinutes: number | null; servesMin: number | null; servesMax: number | null; images: Image[]
  video?: { id: string; url: string; bytes: number; durationMs: number | null } | null
}
export type CafeTable = { id: string; number: string; qrCode: string; nfcCode: string; active: boolean; deactivatedAt: string | null }
export type Storage = { usedBytes: number; files: number; quotaBytes: number; maxPhotoBytes: number; maxPhotosPerProduct: number }

export type CompanyRole = 'OWNER' | 'STAFF'
/** Cargo de quem é "Equipe": Cozinha (só pedidos), Balcão (o funcionário de sempre) ou Garçom (salão e comandas). Dono não tem cargo (nulo). */
export type StaffPosition = 'KITCHEN' | 'COUNTER' | 'WAITER' | 'MANAGER'
/** Áreas do painel da loja (Equipe e acessos). */
export type Area = 'salao' | 'anotar' | 'cozinha' | 'balcao' | 'pagamento' | 'cardapio' | 'vitrine' | 'estoque' | 'relatorios' | 'equipe' | 'ajustes'
export type CompanyMe = { id: string; email: string; name: string; role: CompanyRole; position: StaffPosition | null; mustChangePassword: boolean; /** Entrou com o PIN do tablet do balcão (não com a senha): algumas ações pedem a senha. */ viaPin: boolean; /** O que a pessoa abre no painel (servidor antigo não manda: tudo para o dono, o padrão do cargo para o resto). */ areas?: Area[] }
/** `hasPin`/`pinSetAt`/`pinLocked`: o PIN em si nunca vem da API, só se existe, desde quando e se está bloqueado por erros. */
export type TeamMember = { id: string; name: string; email: string; role: CompanyRole; position: StaffPosition | null; active: boolean; lastLoginAt: string | null; mustChangePassword: boolean; hasPin: boolean; pinSetAt: string | null; pinLocked: boolean; customPerms?: boolean; perms?: Area[]; areas?: Area[] }
/** Quem aparece no "Quem está usando?" de um tablet pareado. */
export type PinPerson = { id: string; name: string; role: CompanyRole; position: StaffPosition | null; locked: boolean }
export type PinPeople = { paired: boolean; deviceName?: string; people: PinPerson[] }
/** Tablet pareado para entrar com PIN. `current`: é o aparelho que está aberto agora. */
export type PinDevice = { id: string; name: string; createdAt: string; lastUsedAt: string | null; current: boolean }

/** "5 a 10 min" / "10 min" */
export const rangeLabel = (r: { min: number; max: number }, unit: string) => (r.min === r.max ? `${r.min} ${unit}` : `${r.min} a ${r.max} ${unit}`)
