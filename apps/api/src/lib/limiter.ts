/**
 * Limite de tentativas de login (em memória). Três contadores, como na V1:
 *  - usuário + IP: 5 erros em 15 min bloqueiam aquele IP para aquele usuário;
 *  - usuário: 20 erros em 15 min bloqueiam o usuário (ataque vindo de vários IPs);
 *  - IP: 30 erros em 15 min bloqueiam o IP (quem tenta vários usuários).
 * Em memória = reiniciar a API zera. Aceitável aqui; com várias instâncias da API, mover para o banco.
 */
export class FailLimiter {
  private hits = new Map<string, number[]>()
  constructor(private max: number, private windowMs: number) {}

  private recent(key: string, now: number): number[] {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs)
    if (list.length) this.hits.set(key, list)
    else this.hits.delete(key)
    return list
  }

  /** Segundos que faltam para liberar (0 = liberado). */
  blockedFor(key: string, now = Date.now()): number {
    const list = this.recent(key, now)
    if (list.length < this.max) return 0
    return Math.ceil((list[0]! + this.windowMs - now) / 1000)
  }
  fail(key: string, now = Date.now()): void {
    const list = this.recent(key, now)
    list.push(now)
    this.hits.set(key, list)
  }
  clear(key: string): void {
    this.hits.delete(key)
  }
  size(): number {
    return this.hits.size
  }
}

const WINDOW = 15 * 60e3

export class LoginGuard {
  private perPair = new FailLimiter(5, WINDOW)
  private perUser = new FailLimiter(20, WINDOW)
  private perIp = new FailLimiter(30, WINDOW)

  private static ip(ip: string | undefined) {
    return ip && ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1' ? ip : '-'
  }
  blockedFor(user: string, ip: string | undefined, now = Date.now()): number {
    const u = user.trim().toLowerCase().slice(0, 254)
    const i = LoginGuard.ip(ip)
    const waits = [this.perUser.blockedFor(u, now), this.perPair.blockedFor(`${u}|${i}`, now)]
    if (i !== '-') waits.push(this.perIp.blockedFor(i, now))
    return Math.max(...waits)
  }
  fail(user: string, ip: string | undefined, now = Date.now()): void {
    const u = user.trim().toLowerCase().slice(0, 254)
    const i = LoginGuard.ip(ip)
    this.perUser.fail(u, now)
    this.perPair.fail(`${u}|${i}`, now)
    if (i !== '-') this.perIp.fail(i, now)
  }
  success(user: string, ip: string | undefined): void {
    this.perPair.clear(`${user.trim().toLowerCase().slice(0, 254)}|${LoginGuard.ip(ip)}`)
  }
}
