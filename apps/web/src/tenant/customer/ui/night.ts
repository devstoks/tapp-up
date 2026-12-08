/**
 * Visual noturno do cliente (o redesign do fluxo): fundo quase preto, cartões #1A1816 com borda #2A2724, a cor da marca (var(--menu-accent), versão para fundo escuro; âmbar #F2A65A por padrão) como cor de ação.
 * As classes ficam num lugar só para as telas (Início, Cardápio, Feed do produto, Escolhas, Revisão) falarem a mesma língua.
 */
export const NIGHT = {
  page: 'bg-[#0F0E0D] text-[#F5F1EC]',
  card: 'bg-[#1A1816] border border-[#2A2724]',
  muted: 'text-[#A39C94]',
  faint: 'text-[#8F887F]',
  accent: 'text-[color:var(--menu-accent)]',
  /** Botão principal (âmbar, 54 px). */
  cta: 'h-[54px] rounded-2xl bg-[var(--menu-accent)] text-[#1A120C] text-[15px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition disabled:opacity-40 disabled:cursor-not-allowed',
  /** Botão secundário com contorno. */
  ghost: 'h-[54px] rounded-2xl border border-[#3A352F] text-[#F5F1EC] text-[14px] font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition',
  /** Botão redondo (voltar, fechar). */
  round: 'w-10 h-10 rounded-full bg-[#1A1816] border border-[#2A2724] text-[#F5F1EC] grid place-items-center active:scale-90 transition',
  /** Fundo de foto de produto (quando a foto não cobre tudo). */
  photoBg: 'bg-[radial-gradient(circle_at_50%_45%,color-mix(in_srgb,var(--menu-accent)_26%,#14100C)_0%,color-mix(in_srgb,var(--menu-accent)_8%,#14100C)_75%)]',
  /** Rolagem sem barra. */
  noBar: '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
} as const
