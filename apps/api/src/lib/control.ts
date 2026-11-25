/**
 * "Controle" = o que só o servidor PRINCIPAL pode decidir. O servidor da empresa pergunta por esta interface,
 * sem saber se está falando com o banco dele mesmo (principal) ou com o principal pela rede (secundário).
 *
 * Hoje: consumir o código do link de acesso do dono. (O código vive no cadastro da empresa, que só o principal tem.)
 */
import type { Db } from '../db.js'
import type { Config } from '../env.js'
import { HttpError } from './errors.js'
import { at, writeAudit } from './audit.js'
import { hashSetupCode } from './setup.js'

export interface Control {
  /** true = o código era válido e foi gasto agora (só funciona uma vez); false = inválido, vencido ou já usado. */
  consumeSetupCode(slug: string, code: string, ip?: string): Promise<boolean>
}

/** Consome o código no cadastro da empresa. `serverId` limita a empresas que moram naquele servidor. */
export async function consumeSetupCodeInDb(db: Db, slug: string, code: string, where: { serverId?: string; primaryOnly?: boolean }, ip?: string): Promise<boolean> {
  const hash = hashSetupCode(code)
  return db.$transaction(async (tx) => {
    // updateMany com o hash e a validade NA CONDIÇÃO: a troca é atômica; dois cliques ao mesmo tempo → só um vence.
    const { count } = await tx.company.updateMany({
      where: {
        slug, setupCodeHash: hash, setupCodeExpiresAt: { gt: new Date() },
        ...(where.serverId ? { serverId: where.serverId } : {}), ...(where.primaryOnly ? { server: { isPrimary: true } } : {}),
      },
      data: { setupCodeHash: null, setupCodeExpiresAt: null },
    })
    if (count !== 1) return false
    const c = await tx.company.findUniqueOrThrow({ where: { slug } })
    await writeAudit(tx, { action: 'company.access_claimed', actor: null, company: c, ip, summary: `${at(null)} registrou o primeiro acesso do dono da empresa ${c.name} (link de acesso usado)` })
    return true
  })
}

export const localControl = (db: Db): Control => ({
  consumeSetupCode: (slug, code, ip) => consumeSetupCodeInDb(db, slug, code, { primaryOnly: true }, ip),
})

export function remoteControl(cfg: Config, fetchImpl: typeof fetch = fetch): Control {
  return {
    async consumeSetupCode(slug, code) {
      let res: Awaited<ReturnType<typeof fetch>>
      try {
        res = await fetchImpl(`${cfg.controlUrl}/api/node/tenants/${encodeURIComponent(slug)}/setup`, {
          method: 'POST',
          headers: { authorization: `Bearer ${cfg.nodeToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ code }),
          signal: AbortSignal.timeout(5000),
        })
      } catch {
        throw new HttpError(503, 'Não consegui falar com o painel central agora. Tente em instantes.', 'CONTROL_UNAVAILABLE')
      }
      if (res.ok) return true
      if (res.status === 400 || res.status === 404 || res.status === 410) return false
      throw new HttpError(503, 'Não consegui falar com o painel central agora. Tente em instantes.', 'CONTROL_UNAVAILABLE')
    },
  }
}
