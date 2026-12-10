/**
 * As telas BRANCAS do cliente (a "conta": forma de pagamento, espera do atendente, visita encerrada), no jeito da V1.
 * O resto do app é noturno; estas telas são claras de propósito: é a hora de pegar o cartão e conferir o valor, e o branco lê melhor sob a luz do salão.
 */
export const PAPER = {
  page: 'bg-white text-[#1f1a14]',
  card: 'rounded-[26px] bg-[#F5F1E8] text-[#1f1a14]',
  muted: 'text-[#1f1a14]/60',
  faint: 'text-[#1f1a14]/45',
  chip: 'rounded-full bg-[#F5F1E8] px-3 py-1.5 text-[12px] font-semibold text-[#1f1a14]',
  /** Botão principal (escuro) e secundário (contorno). */
  cta: 'w-full h-14 rounded-full bg-[#1f1a14] text-white text-[14.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed active:scale-[0.98] transition',
  ghost: 'w-full h-12 rounded-full border border-[#1f1a14]/20 text-[#1f1a14] text-[14px] font-semibold flex items-center justify-center gap-2 disabled:opacity-40 active:scale-[0.98] transition',
  quiet: 'w-full h-12 rounded-full text-[13.5px] font-medium text-[#1f1a14]/70 flex items-center justify-center active:scale-[0.98] transition disabled:opacity-40',
  error: 'rounded-[14px] bg-[#b3261e]/10 border border-[#b3261e]/30 px-3 py-2 text-[13px] leading-snug text-[#b3261e]',
} as const
