export type TenantInfo = { slug: string; name: string; status: 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED' | 'CANCELED'; features: string[] }

export type OptionChoice = { id: string; name: string; priceDeltaCents: number }
/** Grupo de opções do produto (ex.: "Tamanho": escolha 1; "Adicionais": até 2). `minSelect` ≥ 1 = obrigatório. */
export type OptionGroup = { id: string; name: string; minSelect: number; maxSelect: number; choices: OptionChoice[] }

export type MenuProduct = {
  id: string; name: string; description: string | null; priceCents: number
  prep: { min: number; max: number } | null; serves: { min: number; max: number } | null; images: string[]
  options: OptionGroup[]
}
export type MenuCategory = { id: string; name: string; products: MenuProduct[] }
export type Menu = { company: { name: string }; categories: MenuCategory[] }

export type Category = { id: string; name: string; productCount: number }
export type Image = { id: string; url: string; bytes: number }
export type Product = {
  id: string; name: string; description: string | null; categoryId: string; categoryName: string; priceCents: number; active: boolean
  prepMinMinutes: number | null; prepMaxMinutes: number | null; servesMin: number | null; servesMax: number | null; images: Image[]
}
export type CafeTable = { id: string; number: string; qrCode: string; nfcCode: string }
export type Storage = { usedBytes: number; files: number; quotaBytes: number; maxPhotoBytes: number; maxPhotosPerProduct: number }

export type CompanyRole = 'OWNER' | 'STAFF'
export type CompanyMe = { id: string; email: string; name: string; role: CompanyRole; mustChangePassword: boolean }
export type TeamMember = { id: string; name: string; email: string; role: CompanyRole; active: boolean; lastLoginAt: string | null; mustChangePassword: boolean }

/** "5 a 10 min" / "10 min" */
export const rangeLabel = (r: { min: number; max: number }, unit: string) => (r.min === r.max ? `${r.min} ${unit}` : `${r.min} a ${r.max} ${unit}`)
