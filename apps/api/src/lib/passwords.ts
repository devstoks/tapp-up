import bcrypt from 'bcryptjs'
import { randomInt } from 'node:crypto'

const COST = 12

export const hashPassword = (plain: string) => bcrypt.hash(plain, COST)
export const verifyPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash)

/** Hash de mentira, usado quando o usuário não existe: assim o tempo da resposta não revela se o login existe. */
export const DUMMY_HASH = bcrypt.hashSync('nao-existe-nenhum-usuario-com-esta-senha', COST)

// Sem caracteres que se confundem (0/O, 1/l/I).
const ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** Senha temporária forte (16 caracteres). É mostrada UMA vez; a pessoa troca no primeiro acesso. */
export function generatePassword(length = 16): string {
  let out = ''
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)]
  return out
}

export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'A senha precisa ter pelo menos 10 caracteres.'
  if (pw.length > 200) return 'Senha longa demais.'
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return 'Use letras e números na senha.'
  return null
}
