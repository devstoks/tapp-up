/**
 * Segredos de terceiros guardados no banco (hoje: token e assinatura do Mercado Pago de cada restaurante).
 *
 * Por que criptografar: o banco e os backups saem do servidor com mais facilidade que o .env. Se alguém lê um backup,
 * com isto ele vê só texto embaralhado; para ler o token precisaria também da chave (SECRETS_KEY), que fica só no .env do servidor.
 *
 * AES-256-GCM: embaralha E detecta adulteração (se alguém mexer no texto guardado, a leitura falha em vez de devolver lixo).
 * Cada segredo usa um "nonce" novo e aleatório (12 bytes), então o mesmo token guardado duas vezes fica diferente nas duas.
 * Formato guardado:  v1.<nonce>.<tag>.<texto cifrado>  (tudo em base64url).
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export type SecretsKey = Buffer

/** Lê a chave do .env: 64 caracteres hexadecimais ou 44 em base64 (32 bytes). Devolve null se não houver (aí nada de segredo é guardado). */
export function parseSecretsKey(raw: string | undefined): SecretsKey | null {
  const v = raw?.trim()
  if (!v) return null
  const key = /^[0-9a-fA-F]{64}$/.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v, 'base64')
  if (key.length !== 32) throw new Error('SECRETS_KEY inválida: precisa ter exatamente 32 bytes (64 caracteres hexadecimais). Gere com: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"')
  return key
}

export function encryptSecret(plain: string, key: SecretsKey): string {
  const nonce = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, nonce)
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return ['v1', nonce.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.')
}

/** Devolve o segredo, ou null se não der para ler (chave trocada, texto adulterado, formato desconhecido). Nunca lança. */
export function decryptSecret(stored: string, key: SecretsKey): string | null {
  try {
    const [v, nonce, tag, body] = stored.split('.')
    if (v !== 'v1' || !nonce || !tag || !body) return null
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'base64url'))
    d.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8')
  } catch {
    return null
  }
}
