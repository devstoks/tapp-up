/**
 * Link de primeiro acesso do dono do restaurante.
 *
 * Fluxo: alguém da UPVO (permissão companies.access) gera o link no painel → manda ao dono → o dono abre
 * https://<empresa>.<domínio>/admin/ativar#<código>, escolhe nome, e-mail e senha → conta criada.
 *
 * Por que assim (e não "a UPVO cria a conta e passa uma senha"):
 *  - a senha do dono nunca passa pela UPVO nem por WhatsApp;
 *  - o código vai depois do "#": o navegador NÃO envia o que vem depois do "#" ao servidor, então ele não cai em log de acesso;
 *  - vale uma vez só e vence em 72 h; só o HASH dele fica guardado (quem lê o banco não consegue usar o link);
 *  - gerar um link novo invalida o anterior; serve também para o dono que esqueceu a senha.
 */
import { createHash, randomBytes } from 'node:crypto'

export const SETUP_HOURS = 72

export const newSetupCode = () => randomBytes(24).toString('base64url') // 192 bits: impossível de adivinhar
export const hashSetupCode = (code: string) => createHash('sha256').update(code).digest('hex')
export const setupExpiry = (now = Date.now()) => new Date(now + SETUP_HOURS * 3600e3)
export const SETUP_CODE_RE = /^[A-Za-z0-9_-]{20,64}$/
