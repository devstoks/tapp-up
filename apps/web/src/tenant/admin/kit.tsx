/**
 * Peças do visual "claro premium" do painel do restaurante. Cada uma existe para ser usada em várias telas com a MESMA
 * cara: se o estado "Pediu a conta" é âmbar no Salão, ele é âmbar nas Comandas e na Visão do dia.
 */
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from '../../panel/ui'
import type { TabStatus } from './staff/types'

// ───────── Estados da mesa ─────────
/** Os cinco estados do painel. "alert" é para o que precisa de atenção (não é um estado da comanda). */
export type UiState = 'free' | 'open' | 'bill' | 'paying' | 'alert'

/**
 * Cor de cada estado. `dot` é a bolinha, `ink` o texto, `soft` o fundo claro. As bolinhas são vivas (#34C759...) e os textos
 * mais escuros (#1A7F37...) de propósito: a bolinha é só um sinal, o texto precisa ter contraste 4,5:1 sobre o fundo.
 */
export const STATE: Record<UiState, { label: string; dot: string; ink: string; soft: string }> = {
  free: { label: 'Livre', dot: 'border-[1.5px] border-dashed border-dot-free', ink: 'text-muted', soft: 'bg-soft' },
  open: { label: 'Aberta', dot: 'bg-dot-ok', ink: 'text-ok', soft: 'bg-ok-soft' },
  bill: { label: 'Pediu a conta', dot: 'bg-dot-warn', ink: 'text-warn', soft: 'bg-warn-soft' },
  paying: { label: 'Em pagamento', dot: 'bg-dot-info', ink: 'text-info', soft: 'bg-info-soft' },
  alert: { label: 'Alerta', dot: 'bg-dot-bad', ink: 'text-bad', soft: 'bg-bad-soft' },
}

/** Estado da comanda → estado do painel. Sem comanda (ou comanda encerrada) a mesa está livre. */
export const uiState = (s: TabStatus | null | undefined): UiState =>
  s === 'OPEN' ? 'open' : s === 'BILL_REQUESTED' ? 'bill' : s === 'PAYING' ? 'paying' : 'free'

export const StateDot = ({ state, className }: { state: UiState; className?: string }) => (
  <span aria-hidden className={cx('inline-block size-2.5 shrink-0 rounded-full', STATE[state].dot, className)} />
)

/** Bolinha + palavra, nunca só a cor (quem não enxerga bem as cores lê a palavra). `children` troca a palavra ("Pediu a conta · Pix"). */
export function StateChip({ state, children, className }: { state: UiState; children?: ReactNode; className?: string }) {
  const s = STATE[state]
  return (
    <span className={cx('inline-flex items-center gap-2 whitespace-nowrap rounded-full px-3 py-1 text-sm font-semibold', s.soft, s.ink, className)}>
      <StateDot state={state} /> {children ?? s.label}
    </span>
  )
}

// ───────── Quadradinho de ícone ─────────
/** Cada grupo do menu tem a sua cor: o ícone vive num quadradinho claro e, na página aberta, ele fica cheio com o ícone branco. */
export type IconTone = 'day' | 'house' | 'mgmt' | 'ink'
const TILE: Record<IconTone, { idle: string; on: string }> = {
  day: { idle: 'bg-accent-soft text-accent-ink', on: 'bg-accent text-white' },
  house: { idle: 'bg-ok-soft text-ok', on: 'bg-house text-white' },
  mgmt: { idle: 'bg-info-soft text-info', on: 'bg-dot-info text-white' },
  ink: { idle: 'bg-soft text-ink', on: 'bg-ink text-white' },
}
export function IconSquare({ icon: Icon, tone, active, className }: { icon: LucideIcon; tone: IconTone; active?: boolean; className?: string }) {
  return (
    <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-xl transition-colors', active ? TILE[tone].on : TILE[tone].idle, className ?? 'size-10')}>
      <Icon className="size-[21px]" strokeWidth={1.9} />
    </span>
  )
}

/** Bolinha com a inicial da pessoa (o rodapé do menu, o "Quem está usando?"). */
export function Initial({ name, className }: { name: string; className?: string }) {
  return <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-full bg-ink font-semibold text-white', className ?? 'size-10 text-base')}>{(name.trim().match(/\p{L}/u)?.[0] ?? '?').toUpperCase()}</span>
}

export const ROLE_LABEL = { OWNER: 'Dono', STAFF: 'Equipe' } as const

/** O cargo de cada um, em palavras do dia a dia. */
export const POSITION_LABEL = { KITCHEN: 'Cozinha', COUNTER: 'Balcão', WAITER: 'Garçom', MANAGER: 'Gerente' } as const
/** Uma linha para o dono entender o que cada cargo vê e recebe (aparece ao criar ou editar a conta). */
export const POSITION_HELP = {
  KITCHEN: 'Vê só os pedidos chegando, em tela cheia e sem menu. Marca o preparo e o pronto.',
  COUNTER: 'Tela Balcão: recebe os pedidos novos, envia para a cozinha e imprime, e acompanha o que está em preparo e o que já saiu da cozinha (não vê a fila de pedidos novos da cozinha). Mesas, comandas e caixa.',
  WAITER: 'Salão, mesas e comandas. É avisado quando a mesa chama, é ocupada ou pede a conta, e quando um pedido fica pronto para levar.',
  MANAGER: 'Quase tudo do dono: salão, balcão, cardápio, vitrine, estoque, relatórios e ajustes. Equipe e acessos só se o dono liberar.',
} as const
/** "Dono", "Cozinha", "Balcão" ou "Garçom": o que mostrar ao lado do nome de alguém. */
export const personRole = (p: { role: 'OWNER' | 'STAFF'; position: keyof typeof POSITION_LABEL | null }) =>
  p.role === 'OWNER' ? ROLE_LABEL.OWNER : POSITION_LABEL[p.position ?? 'COUNTER']

// ───────── Abas em pílula ─────────
/**
 * Escolha entre poucas opções ("Todas / Ocupadas / Chamando"). É um grupo de abas de verdade (role="tab") para quem usa leitor de tela.
 * `count` mostra um número pequeno ao lado do nome.
 */
export function SegTabs<T extends string>({ value, onChange, options, label, className }: {
  value: T
  onChange: (v: T) => void
  options: readonly (readonly [T, string, number?])[]
  label: string
  className?: string
}) {
  return (
    <div role="tablist" aria-label={label} className={cx('inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-soft p-1', className)}>
      {options.map(([v, l, n]) => (
        <button
          key={v} role="tab" type="button" aria-selected={value === v} onClick={() => onChange(v)}
          className={cx('inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-[15px] font-semibold transition', value === v ? 'bg-card text-ink shadow-[0_1px_3px_rgba(0,0,0,0.18)] ring-1 ring-edge' : 'text-muted hover:text-ink')}
        >
          {l}{n !== undefined && <span className={cx('tabular-nums', value === v ? 'text-muted' : 'text-muted/80')}>{n}</span>}
        </button>
      ))}
    </div>
  )
}
