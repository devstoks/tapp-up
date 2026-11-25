/**
 * Chave de um servidor secundário. Parece uma senha longa e aleatória; o painel mostra UMA vez e guarda só o hash.
 * Como a chave já é aleatória e longa (256 bits), basta SHA-256 (não precisa de bcrypt, que serve para senhas humanas).
 */
import { createHash, randomBytes } from 'node:crypto'

export const TOKEN_PREFIX = 'upvo_node_'

export const newServerToken = () => TOKEN_PREFIX + randomBytes(32).toString('hex')
export const hashServerToken = (token: string) => createHash('sha256').update(token).digest('hex')
