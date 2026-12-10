/**
 * Som de "pedido novo" para a cozinha, gerado no próprio aparelho (nenhum arquivo de áudio para baixar).
 *
 * Por que há um botão "Som": os navegadores só deixam tocar áudio depois que a pessoa TOCA na tela pelo menos uma vez.
 * Sem esse gesto, o `AudioContext` fica suspenso e o pedido novo chegaria mudo. Ao ligar o som criamos o contexto
 * já dentro do clique, e é ele que permite os toques seguintes.
 */
const KEY = 'mc_kitchen_sound'
const KINDS_KEY = 'mc_sound_kinds_off'

/**
 * Cada tipo de aviso pode ser ligado ou desligado POR APARELHO (o tablet da cozinha só quer "pedido novo"; o celular do garçom
 * quer chamados e mesa ocupada). Guardamos a lista dos DESLIGADOS: um tipo novo, no futuro, já nasce ligado.
 */
export type SoundKind = 'order' | 'call' | 'arrival' | 'bill' | 'ready'
export const SOUND_KINDS: { kind: SoundKind; label: string; hint: string }[] = [
  { kind: 'order', label: 'Pedido novo', hint: 'Quando um pedido chega.' },
  { kind: 'call', label: 'Chamado de garçom', hint: 'Quando a mesa chama o garçom.' },
  { kind: 'arrival', label: 'Cliente na mesa', hint: 'Quando alguém lê o QR Code ou encosta o celular na mesa.' },
  { kind: 'bill', label: 'Pedido de conta', hint: 'Quando a mesa pede para fechar a conta.' },
  { kind: 'ready', label: 'Pedido para levar', hint: 'Quando a cozinha termina um pedido. Toca forte e repete até alguém levar.' },
]
export const soundKindsOff = (): SoundKind[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(KINDS_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? (raw.filter((k) => SOUND_KINDS.some((x) => x.kind === k)) as SoundKind[]) : []
  } catch { return [] }
}
export const rememberKindsOff = (off: SoundKind[]) => {
  try { localStorage.setItem(KINDS_KEY, JSON.stringify(off)) } catch { /* navegação privada: vale só até recarregar */ }
}

let ctx: AudioContext | null = null

/** Nasce LIGADO: quem nunca mexeu no botão recebe os avisos (o primeiro toque na tela libera o som). Só fica mudo se a pessoa desligar. */
export const soundWanted = (): boolean => {
  try { return localStorage.getItem(KEY) !== '0' } catch { return true }
}
export const rememberSound = (on: boolean) => {
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* navegação privada: vale só até recarregar */ }
}

/** Chamar DENTRO de um clique. Devolve false se o aparelho não suporta áudio. */
export async function unlockSound(): Promise<boolean> {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return false
    ctx ??= new Ctor()
    if (ctx.state === 'suspended') await ctx.resume()
    return ctx.state === 'running'
  } catch {
    return false
  }
}

/** Dois toques curtos ("ding-dong"). `urgent` toca três vezes e mais agudo (chamado de mesa, nota baixa). */
export function playDing(urgent = false): void {
  if (!ctx || ctx.state !== 'running') return
  const c = ctx
  const notes = urgent ? [988, 988, 1319] : [784, 1047]
  notes.forEach((freq, i) => {
    const t = c.currentTime + i * 0.18
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35)
    osc.connect(gain).connect(c.destination)
    osc.start(t)
    osc.stop(t + 0.4)
  })
}

/**
 * Campainha de "pedido pronto, venha levar": mais forte e mais longa que o "ding" comum, para ser ouvida no meio do salão.
 * Três notas subindo, duas vezes. Onda "triangle" (tem mais harmônicos que a senoidal, então soa mais alto no mesmo volume).
 */
export function playBell(): void {
  if (!ctx || ctx.state !== 'running') return
  const c = ctx
  const notes = [880, 1175, 1568, 0, 880, 1175, 1568]
  notes.forEach((freq, i) => {
    if (!freq) return
    const t = c.currentTime + i * 0.16
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = 'triangle'
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.7, t + 0.015)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.42)
    osc.connect(gain).connect(c.destination)
    osc.start(t)
    osc.stop(t + 0.46)
  })
}
