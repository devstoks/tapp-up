/**
 * PIN da equipe (tablet do balcão): 4 números, guardados só como hash.
 *
 * Por que a "pimenta": 4 números são apenas 10 mil combinações. Um bcrypt sozinho cairia em minutos se o banco vazasse.
 * Misturamos o PIN a um segredo do servidor (HMAC-SHA256 com o PIN_PEPPER, que NÃO está no banco) antes do bcrypt: só o banco não basta.
 * O bloqueio por erros (5 erros = 15 min) vive no banco, não em memória (ver routes/tenantAuth.ts).
 */
import bcrypt from 'bcryptjs'
import { createHmac, randomInt } from 'node:crypto'
import jwt from 'jsonwebtoken'
import type { Config } from '../env.js'

const COST = 12
export const PIN_MAX_FAILS = 5
export const PIN_LOCK_MINUTES = 15
/** Teto por aparelho (qualquer pessoa): 20 erros em 15 min. Em memória; o bloqueio por pessoa, esse sim, é do banco. */
export const DEVICE_MAX_FAILS = 20
export const BADGE_COOKIE = 'company_device'
export const DEVICE_DAYS = 90

const mix = (pin: string, pepper: string) => createHmac('sha256', pepper).update(`pin:${pin}`).digest('hex')

export const hashPin = (pin: string, pepper: string) => bcrypt.hash(mix(pin, pepper), COST)
export const verifyPin = (pin: string, hash: string, pepper: string) => bcrypt.compare(mix(pin, pepper), hash)
/** Hash de mentira: quem não existe / não tem PIN gasta o mesmo tempo, então a resposta não revela quem tem PIN. */
export const DUMMY_PIN_HASH = bcrypt.hashSync(mix('0000', 'pimenta-de-mentira'), COST)

/** Motivo para recusar o PIN (null = serve). Só 4 números; nada de 0000/1111 nem sequências (1234, 4321). */
export function pinProblem(pin: string): string | null {
  if (!/^\d{4}$/.test(pin)) return 'O PIN precisa ter exatamente 4 números.'
  if (/^(\d)\1{3}$/.test(pin)) return 'PIN fácil demais (números repetidos). Escolha outro.'
  const d = [...pin].map(Number)
  const step = d[1]! - d[0]!
  if ((step === 1 || step === -1) && d.every((x, i) => i === 0 || x - d[i - 1]! === step)) return 'PIN fácil demais (sequência). Escolha outro.'
  return null
}

/** PIN aleatório que passa na regra acima. Mostrado UMA vez a quem o gerou. */
export function generatePin(): string {
  for (;;) {
    const pin = String(randomInt(10000)).padStart(4, '0')
    if (!pinProblem(pin)) return pin
  }
}

// ───────── Crachá do aparelho ─────────
export function signDeviceToken(deviceId: string, companyId: string, cfg: Config): string {
  return jwt.sign({ sub: deviceId, cid: companyId }, cfg.jwtSecret, { expiresIn: `${DEVICE_DAYS}d`, audience: 'company-device' })
}

export function verifyDeviceToken(token: string | undefined, companyId: string, cfg: Config): string | null {
  if (!token) return null
  try {
    const p = jwt.verify(token, cfg.jwtSecret, { audience: 'company-device' }) as { sub: string; cid: string }
    return p.cid === companyId ? p.sub : null
  } catch {
    return null
  }
}

export function deviceCookieOptions(cfg: Config) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: cfg.isProd, path: '/', maxAge: DEVICE_DAYS * 86_400e3 }
}
