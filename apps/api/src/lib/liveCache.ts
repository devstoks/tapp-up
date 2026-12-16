/**
 * Cache "ao vivo" de leituras repetidas (a comanda que cada celular da mesa consulta, as listas dos tablets da equipe).
 *
 * O problema que resolve: quando algo muda numa mesa (pedido novo, cozinha marcou pronto), o aviso ao vivo vai para TODOS
 * os celulares daquela mesa e para TODOS os tablets da casa, e cada um busca o estado de novo, quase no mesmo instante.
 * Sem cache, 4 celulares + 3 tablets = 7 vezes a mesma consulta pesada no banco (a comanda são ~15 consultas). Com cache,
 * a primeira busca monta o resultado e as outras usam o mesmo — inclusive as que chegam enquanto a primeira ainda está
 * no banco (elas esperam a mesma resposta em vez de repetir a consulta).
 *
 * Por que nunca entrega coisa velha: toda mudança no sistema já publica um aviso no EventHub (a regra de ouro do tempo
 * real). Cada aviso aumenta a "versão" do que ele tocou:
 *   - aviso com número da mesa → versão da mesa;
 *   - aviso com comanda → versão da comanda (e da mesa dela, se já sabemos qual é);
 *   - aviso sem mesa nem comanda (estoque, ajustes, fidelidade, demonstração) → versão da empresa inteira.
 * Uma leitura guardada só vale se as versões de quando ela foi montada continuam as mesmas. A versão é lida ANTES de ir
 * ao banco: se algo mudar no meio da consulta, o resultado já nasce vencido. E tudo também vence sozinho em poucos
 * segundos (TTL), para cobrir o que muda só com o tempo.
 *
 * Vive na memória do processo (um processo da API por servidor, como o EventHub). Se esvaziar, só fica mais lento.
 */
import type { EventHub, StaffEvent } from './events.js'

type Entry = { ver: string; exp: number; value: Promise<unknown> }

export class LiveCache {
  private seq = 0
  /** Muda quando algo de fora das empresas muda (painel da UPVO: logo, recursos, situação): vence tudo. */
  private epoch = 0
  private company = new Map<string, number>()
  /** Qualquer mudança na empresa (para as listas da equipe, que mostram todas as mesas). */
  private any = new Map<string, number>()
  private table = new Map<string, number>() // `${companyId}|${número da mesa}`
  private tab = new Map<string, number>() // id da comanda
  private tabTable = new Map<string, string>() // comanda → `${companyId}|${número da mesa}`
  private entries = new Map<string, Entry>()
  private hits = 0
  private misses = 0
  private lastSweep = Date.now()

  /** Chave de emergência: LIVE_CACHE=0 no .env da API desliga o cache (tudo volta a ler do banco, como antes). */
  readonly enabled = process.env.LIVE_CACHE !== '0'

  constructor(hub?: EventHub) {
    hub?.onPublish((companyId, e) => this.onEvent(companyId, e))
  }

  private bump(map: Map<string, number>, key: string) { map.set(key, ++this.seq) }

  onEvent(companyId: string, e: StaffEvent) {
    this.bump(this.any, companyId)
    const tableNumber = typeof e.tableNumber === 'string' ? e.tableNumber : null
    const tabId = typeof e.tabId === 'string' ? e.tabId : null
    // Sem mesa nem comanda, ou mudança no cadastro das mesas (desativou, trocou o código): vence tudo da empresa.
    if ((!tableNumber && !tabId) || e.type === 'table.updated') { this.bump(this.company, companyId); return }
    if (tableNumber) this.bump(this.table, `${companyId}|${tableNumber}`)
    if (tabId) {
      this.bump(this.tab, tabId)
      const t = this.tabTable.get(tabId)
      if (t) this.bump(this.table, t)
      else if (!tableNumber) this.bump(this.company, companyId) // comanda que ainda não vimos: na dúvida, a empresa toda
    }
  }

  /** Liga a comanda à mesa (para um aviso só com a comanda também vencer o que é da mesa). */
  linkTab(tabId: string, companyId: string, tableNumber: string) { this.tabTable.set(tabId, `${companyId}|${tableNumber}`) }

  /** Versão de "qualquer coisa mudou nesta empresa" (listas da equipe). */
  versionAny(companyId: string) { return `${this.epoch}a${this.any.get(companyId) ?? 0}` }
  /** Mudança feita no painel da UPVO (raro): tudo o que está guardado vence. */
  bumpAll() { this.epoch++ }
  /** Uma ação da equipe terminou: as listas da empresa vencem (mesmo que a rota não tenha publicado aviso). */
  touch(companyId: string) { this.bump(this.any, companyId) }

  /** As versões de que uma leitura depende, num texto só. */
  version(companyId: string, o: { tableNumber?: string | null; tabId?: string | null } = {}) {
    const t = o.tableNumber ? this.table.get(`${companyId}|${o.tableNumber}`) ?? 0 : '-'
    const linked = o.tabId ? this.tabTable.get(o.tabId) : undefined
    const tl = linked ? this.table.get(linked) ?? 0 : '-'
    const b = o.tabId ? this.tab.get(o.tabId) ?? 0 : '-'
    return `${this.epoch}:${this.company.get(companyId) ?? 0}:${t}:${tl}:${b}`
  }

  /**
   * Devolve a leitura guardada se ainda vale; senão monta (uma vez só, mesmo com várias pedindo juntas).
   * `ver` precisa ser lido com `version()` ANTES de chamar.
   */
  get<T>(key: string, ver: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    if (!this.enabled) { this.misses++; return load() }
    const now = Date.now()
    if (now - this.lastSweep > 60_000) this.sweep(now)
    const hit = this.entries.get(key)
    if (hit && hit.ver === ver && hit.exp > now) { this.hits++; return hit.value as Promise<T> }
    this.misses++
    const value = load()
    this.entries.set(key, { ver, exp: now + ttlMs, value })
    // Deu erro no banco: não guarda o erro (a próxima tenta de novo).
    value.catch(() => { if (this.entries.get(key)?.value === value) this.entries.delete(key) })
    return value
  }

  /** Esquece o que venceu. Se as tabelas de versão crescerem demais (dias no ar), recomeça do zero: só custa uma busca a mais. */
  private sweep(now: number) {
    this.lastSweep = now
    for (const [k, e] of this.entries) if (e.exp <= now) this.entries.delete(k)
    if (this.tab.size > 50_000 || this.tabTable.size > 50_000 || this.table.size > 50_000) {
      this.entries.clear(); this.tab.clear(); this.tabTable.clear(); this.table.clear()
      this.company.clear(); this.any.clear(); this.seq++ // as versões recomeçam; o que estava guardado já foi apagado acima
    }
  }

  stats() { return { entradas: this.entries.size, acertos: this.hits, buscas: this.misses } }
}
