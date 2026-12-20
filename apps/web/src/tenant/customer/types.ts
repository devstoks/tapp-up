/** O que a API devolve para o celular do cliente (rotas /tenant/table/:code/...). */
export type Phase = 'FREE' | 'AWAITING_STAFF' | 'JOIN_REQUIRED' | 'OPEN' | 'BILL_REQUESTED' | 'PAYING' | 'PAID' | 'CANCELED'
export type OrderStatus = 'RECEIVED' | 'PREPARING' | 'READY' | 'DELIVERED' | 'CANCELED'

export type TabItem = {
  id: string; productId: string | null; name: string; quantity: number; unitPriceCents: number; note: string | null; dinerName?: string | null
  choices: { group: string; name: string; priceDeltaCents: number }[]
}
export type TabOrder = {
  id: string; number: number; status: OrderStatus; totalCents: number; note: string | null; createdAt: string
  mine: boolean; deviceLabel: string; items: TabItem[]
}
export type BillMethod = 'PIX' | 'DEBIT' | 'CREDIT' | 'CASH'
export type BillScope = 'TABLE' | 'INDIVIDUAL'
export type TabView = {
  id: string; status: string; tableNumber: string; partySize: number | null; serviceFeeBps: number
  /** O que o cliente escolheu ao pedir a conta (null = deixou para o atendente). */
  billMethod?: BillMethod | null; billScope?: BillScope | null
  subtotalCents: number; serviceFeeCents: number; totalCents: number; paidCents: number; remainingCents: number
  orders: TabOrder[]; payments: { id: string; method: string; amountCents: number; approvedAt: string | null }[]
}
export type TableState = {
  table: { number: string }
  /** Tema do cardápio escolhido pela casa (vem junto do estado da mesa para o celular não precisar baixar o cardápio de novo). */
  theme?: 'DARK' | 'LIGHT' | 'AUTO'
  phase: Phase
  /** Ids dos produtos que acabaram agora (vazio quando a casa não usa o módulo de estoque). */
  soldOut?: string[]
  /** Ids das OPÇÕES (adicional, troca, tamanho) cujo insumo acabou agora. */
  soldOutChoices?: string[]
  canOrder: boolean
  askPartySize: boolean
  serviceFeeBps: number
  /** A casa deixa o cliente escolher "Mesa toda" na tela "O que pagar"? Ausente/falso = só a parte dele. */
  payWholeTable?: boolean
  tab: TabView | null
  /** Quem é este celular na comanda (null = ainda não entrou numa). `diners` = os nomes, um a um, que este celular declarou. */
  me: { name: string | null; diners?: string[]; /** Este celular pediu para pagar só a parte dele (a mesa segue aberta). */ bill?: { method: BillMethod | null; since: string } } | null
  /** Quem já está à mesa, um nome por pessoa (vazio se ninguém deu nome ainda ou se este celular não está numa comanda). */
  people?: string[]
  googleReviewUrl: string | null
  wifi: { name: string; password: string | null } | null
  /** null = recurso desligado */
  bell: { open: boolean; since: string | null } | null
  review: { canReview: boolean; reviewed: boolean } | null
  /** null = recurso desligado, programa inexistente ou pausado: a tela não mostra nada de fidelidade. */
  loyalty: LoyaltyView | null
}

export type LoyaltyView = {
  stampsNeeded: number; rewardLabel: string; rewardCents: number; minPurchaseCents: number
  /** Versão do texto de consentimento que a API grava junto do cartão. */
  consentVersion: string
  /** Só vem se ESTE celular tem o crachá do cartão (nome e carimbos nunca vão para quem só digitou um número). */
  card: { name: string; stamps: number } | null
  /** A comanda atual já está ligada a algum cartão? `mine` = ao cartão deste celular. */
  tab: { linked: boolean; mine: boolean } | null
  /** Dá para criar o cartão (ou ligar o que já existe) nesta comanda agora? */
  canJoin: boolean
}
