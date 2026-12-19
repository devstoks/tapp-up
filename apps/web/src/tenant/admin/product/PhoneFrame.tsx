import type { ReactNode } from 'react'

/** Espessura da moldura preta do celular, em px. */
export const BEZEL = 10
/** Altura da faixa acima do celular (dica da foto / botões da prévia). Igual nos passos 1 e 2 para o celular não pular. */
export const ROW_H = 56
/** Altura da faixa abaixo do celular (chave Foto/Vídeo + legenda). */
export const ROW_B = 76
/** A tela do celular tem a mesma proporção do quadro da foto (9:16), então o enquadramento que a pessoa faz vale no cardápio. */
export const SCREEN_ASPECT = 9 / 16

/** Tamanho externo do celular (largura e altura) a partir da altura que cabe. */
export function phoneFromHeight(h: number) {
  return { w: Math.round((h - 2 * BEZEL) * SCREEN_ASPECT + 2 * BEZEL), h: Math.round(h) }
}
/** Idem, a partir da largura disponível. */
export function phoneFromWidth(w: number) {
  return { w: Math.round(w), h: Math.round((w - 2 * BEZEL) / SCREEN_ASPECT + 2 * BEZEL) }
}

/**
 * Um celular de verdade (moldura, ilha da câmera, botões laterais) com a tela em 9:16. O que vai dentro é a "tela":
 * os textos usam `cqw` (largura da tela), então tudo encolhe junto, igual ao Feed que o cliente vê no celular dele.
 */
export function PhoneFrame({ w, h, children }: { w: number; h: number; children: ReactNode }) {
  return (
    <div className="relative shrink-0" style={{ width: w, height: h }}>
      <span aria-hidden className="absolute -left-[3px] top-[17%] h-7 w-[3px] rounded-l bg-[#3a2e24]" />
      <span aria-hidden className="absolute -left-[3px] top-[25%] h-11 w-[3px] rounded-l bg-[#3a2e24]" />
      <span aria-hidden className="absolute -left-[3px] top-[35%] h-11 w-[3px] rounded-l bg-[#3a2e24]" />
      <span aria-hidden className="absolute -right-[3px] top-[28%] h-16 w-[3px] rounded-r bg-[#3a2e24]" />
      <div className="absolute inset-0 rounded-[46px] bg-[#17110c] shadow-[0_30px_70px_-18px_rgba(0,0,0,.75)] ring-1 ring-white/25" style={{ padding: BEZEL }}>
        <div role="group" aria-label="Celular do cliente (prévia)" className="@container relative isolate h-full w-full overflow-hidden rounded-[36px] bg-black">
          {children}
          <span aria-hidden className="pointer-events-none absolute left-1/2 top-[2.4cqw] z-40 h-[5.6cqw] w-[21cqw] -translate-x-1/2 rounded-full bg-black" />
          <span aria-hidden className="pointer-events-none absolute bottom-[1.6cqw] left-1/2 z-40 h-[1.1cqw] w-[30cqw] -translate-x-1/2 rounded-full bg-white/60" />
        </div>
      </div>
    </div>
  )
}
