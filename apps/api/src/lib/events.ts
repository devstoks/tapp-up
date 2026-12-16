/**
 * Tempo real para a equipe do restaurante, por SSE (Server-Sent Events). Decisão e alternativas: docs/adr/001-tempo-real-sse.md.
 *
 * Como funciona, em três linhas:
 *  - a tela da cozinha abre UMA requisição GET /admin/stream e o servidor nunca a termina; vai escrevendo eventos nela;
 *  - quando algo muda (pedido novo, pedido mudou de estado...), quem mudou chama `hub.publish(empresa, evento)`;
 *  - o hub entrega o evento a quem está conectado NAQUELA empresa (e a mais ninguém).
 *
 * REGRA DE OURO: o evento é só um AVISO ("mudou alguma coisa"), com poucos dados. A tela reage buscando a lista de novo na API,
 * que é a fonte da verdade. Por isso um evento perdido (Wi-Fi caiu 20 s no tablet) não faz mal: ao reconectar a tela recarrega tudo.
 *
 * LIMITE CONHECIDO: o hub vive na memória do processo. Com UM processo da API por servidor (o desenho atual) basta.
 * Se um dia a mesma empresa for atendida por dois processos, troque por Postgres LISTEN/NOTIFY ou Redis: só este arquivo muda.
 */

export type StaffEvent = { type: string } & Record<string, unknown>
type Listener = (event: StaffEvent & { id: number }) => void

export class EventHub {
  private subs = new Map<string, Set<Listener>>()
  private seq = 0

  /** Assina os eventos de UMA empresa. Devolve a função que cancela a assinatura. */
  subscribe(companyId: string, fn: Listener): () => void {
    let set = this.subs.get(companyId)
    if (!set) this.subs.set(companyId, (set = new Set()))
    set.add(fn)
    return () => {
      set!.delete(fn)
      if (set!.size === 0) this.subs.delete(companyId)
    }
  }

  /** Quem quer saber de TODOS os avisos (o cache ao vivo vence o que mudou). Roda antes das telas receberem o aviso. */
  private globals: ((companyId: string, event: StaffEvent) => void)[] = []
  onPublish(fn: (companyId: string, event: StaffEvent) => void) { this.globals.push(fn) }

  publish(companyId: string, event: StaffEvent): void {
    for (const g of this.globals) { try { g(companyId, event) } catch { /* nunca derruba quem publicou */ } }
    const set = this.subs.get(companyId)
    if (!set) return
    const full = { ...event, id: ++this.seq }
    for (const fn of [...set]) {
      try {
        fn(full)
      } catch {
        // um assinante com defeito (conexão que acabou de cair) não pode impedir os outros de receber
      }
    }
  }

  /** Conexões abertas (para encerrá-las no desligamento: `server.close()` espera todas terminarem, e SSE nunca termina sozinho). */
  private streams = new Set<() => void>()
  addStream(close: () => void): () => void {
    this.streams.add(close)
    return () => void this.streams.delete(close)
  }
  closeAll(): void {
    for (const close of [...this.streams]) close()
  }

  /** Quantas telas estão conectadas (de uma empresa, ou no total). */
  count(companyId?: string): number {
    if (companyId) return this.subs.get(companyId)?.size ?? 0
    let n = 0
    for (const s of this.subs.values()) n += s.size
    return n
  }
}
