/**
 * Log de auditoria: "quem fez o quê, em qual empresa, quando".
 * Regra de ouro: a anotação é gravada NA MESMA TRANSAÇÃO da mudança. Se a mudança falhar, a anotação some junto;
 * se a anotação falhar, a mudança é desfeita. Não existe mudança sem registro.
 */
import type { Tx } from '../db.js'

export type Actor = { id: string; handle: string }

export type AuditInput = {
  kind?: 'ACTION' | 'NOTE'
  /** Código curto, estável: "feature.enabled", "company.suspended"... */
  action: string
  actor: Actor | null
  company?: { id: string; slug: string } | null
  /** Frase pronta em português, já com o @ de quem fez. */
  summary: string
  details?: unknown
  ip?: string | null
}

export const at = (actor: Actor | null): string => (actor ? `@${actor.handle}` : 'O sistema')

export async function writeAudit(tx: Tx, input: AuditInput): Promise<void> {
  await tx.auditLog.create({
    data: {
      kind: input.kind ?? 'ACTION',
      action: input.action,
      actorId: input.actor?.id ?? null,
      actorHandle: input.actor?.handle ?? 'sistema',
      companyId: input.company?.id ?? null,
      companySlug: input.company?.slug ?? null,
      summary: input.summary.slice(0, 500),
      details: (input.details ?? undefined) as never,
      ip: input.ip ?? null,
    },
  })
}
