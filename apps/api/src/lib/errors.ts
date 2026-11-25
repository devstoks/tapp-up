import type { ErrorRequestHandler } from 'express'
import { ZodError, type ZodType } from 'zod'

/** Erro "esperado": a mensagem pode ir para a tela. */
export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message)
  }
}

/** Valida o corpo/consulta com zod e devolve 400 com uma mensagem legível. */
export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data)
  if (r.success) return r.data
  const first = r.error.issues[0]
  const where = first?.path.length ? `${first.path.join('.')}: ` : ''
  throw new HttpError(400, `${where}${first?.message ?? 'dados inválidos'}`, 'VALIDATION')
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code })
  if (err instanceof ZodError) return res.status(400).json({ error: err.issues[0]?.message ?? 'dados inválidos', code: 'VALIDATION' })
  // JSON quebrado no corpo da requisição
  if (err && typeof err === 'object' && (err as { type?: string }).type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON inválido', code: 'VALIDATION' })
  }
  // Violação de unicidade do Prisma (ex.: handle/e-mail/slug repetido)
  if (err && typeof err === 'object' && (err as { code?: string }).code === 'P2002') {
    return res.status(409).json({ error: 'Já existe um registro com estes dados.', code: 'CONFLICT' })
  }
  console.error('[erro]', err instanceof Error ? err.stack : err)
  res.status(500).json({ error: 'Erro interno. Tente de novo em instantes.' })
}
