import type { BillMethod, BillScope } from './types'

export const BILL_METHOD_LABEL: Record<BillMethod, string> = { PIX: 'Pix', DEBIT: 'Cartão de débito', CREDIT: 'Cartão de crédito', CASH: 'Dinheiro' }
export const BILL_SCOPE_LABEL: Record<BillScope, string> = { TABLE: 'Mesa toda', INDIVIDUAL: 'Individual' }

/** "Pix · Mesa toda" (null quando o cliente deixou para o atendente). */
export function billChoiceLabel(method?: BillMethod | null, scope?: BillScope | null): string | null {
  const parts = [method ? BILL_METHOD_LABEL[method] : null, scope ? BILL_SCOPE_LABEL[scope] : null].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}
