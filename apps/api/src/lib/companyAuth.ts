/**
 * Login do RESTAURANTE (empresa.dominio/admin). É um sistema de sessão separado do painel da UPVO:
 *  - outro cookie (company_token), que o navegador só manda ao endereço da própria empresa;
 *  - o token carrega o id da empresa e só vale para ELA (se alguém levar o token para outra empresa, é recusado);
 *  - tabela própria de usuários (company_users); contas da UPVO nunca entram aqui e vice-versa.
 * Como no painel, o usuário é relido do banco a cada requisição: desativou, perdeu o acesso na hora.
 */
import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import type { Db } from '../db.js'
import type { Config } from '../env.js'
import { HttpError } from './errors.js'
import type { Area } from './access.js'
import { effectivePosition, type StaffPosition } from './position.js'

export const COMPANY_COOKIE = 'company_token'
export type CompanyRole = 'OWNER' | 'STAFF'

/** `viaPin`: a sessão foi aberta pelo PIN no tablet do balcão (não pela senha). Ela vale menos: ver `requirePasswordLogin`. */
export type CompanySession = {
  id: string; email: string; name: string; role: CompanyRole; position: StaffPosition | null; mustChangePassword: boolean; viaPin: boolean; tutorialSeenAt: Date | null
  /** Acessos próprios (Equipe e acessos). */ customPerms: boolean; perms: string[]
  /** Áreas que valem para a pessoa: preenchidas pelo filtro de áreas (lib/access.ts). */ areas?: Area[]
}

declare global {
  namespace Express {
    interface Request {
      companyUser?: CompanySession
    }
  }
}

/** Dados extras da sessão aberta por PIN: o aparelho que a abriu e a data do PIN (trocar ou remover o PIN derruba a sessão). */
export type PinSession = { deviceId: string; pinSetAt: Date }

/**
 * É o MESMO cookie e o mesmo token da senha; a sessão por PIN só carrega uma marca a mais (`amr: 'pin'`), o aparelho (`did`) e a data do PIN (`ps`).
 * Dura um turno (`pinSessionHours`, 12 h) em vez das 8 h da senha.
 */
export function signCompanyToken(userId: string, companyId: string, cfg: Config, pin?: PinSession): string {
  if (pin) return jwt.sign({ sub: userId, cid: companyId, amr: 'pin', did: pin.deviceId, ps: pin.pinSetAt.getTime() }, cfg.jwtSecret, { expiresIn: `${cfg.pinSessionHours}h`, audience: 'company' })
  return jwt.sign({ sub: userId, cid: companyId }, cfg.jwtSecret, { expiresIn: `${cfg.sessionHours}h`, audience: 'company' })
}

export function companyCookieOptions(cfg: Config, viaPin = false) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: cfg.isProd, path: '/', maxAge: (viaPin ? cfg.pinSessionHours : cfg.sessionHours) * 3600e3 }
}

export function requireCompanyUser(db: Db, cfg: Config, opts: { allowPasswordChange?: boolean } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const tenant = req.tenant
    if (!tenant) throw new HttpError(404, 'Estabelecimento não encontrado.', 'TENANT_NOT_FOUND')
    const token = (req.cookies as Record<string, string> | undefined)?.[COMPANY_COOKIE]
    if (!token) throw new HttpError(401, 'Faça login para continuar.', 'UNAUTHENTICATED')
    let payload: { sub: string; cid: string; amr?: string; did?: string; ps?: number }
    try {
      payload = jwt.verify(token, cfg.jwtSecret, { audience: 'company' }) as typeof payload
    } catch {
      throw new HttpError(401, 'Sessão expirada. Entre de novo.', 'UNAUTHENTICATED')
    }
    if (payload.cid !== tenant.id) throw new HttpError(401, 'Sessão inválida.', 'UNAUTHENTICATED')
    const u = await db.companyUser.findFirst({ where: { id: payload.sub, companyId: tenant.id } })
    if (!u || !u.active) throw new HttpError(401, 'Sessão inválida.', 'UNAUTHENTICATED')
    const viaPin = payload.amr === 'pin'
    if (viaPin) {
      // Sessão por PIN: só vale enquanto o PIN for o mesmo e o aparelho que a abriu continuar pareado (revogar o tablet corta na hora).
      if (!u.pinHash || !u.pinSetAt || u.pinSetAt.getTime() !== payload.ps) throw new HttpError(401, 'O PIN mudou. Entre de novo.', 'UNAUTHENTICATED')
      const device = payload.did ? await db.companyDevice.findFirst({ where: { id: payload.did, companyId: tenant.id, revokedAt: null }, select: { id: true } }) : null
      if (!device) throw new HttpError(401, 'Este aparelho não está mais autorizado. Entre de novo.', 'UNAUTHENTICATED')
    }
    req.companyUser = { id: u.id, email: u.email, name: u.name, role: u.role, position: effectivePosition(u), mustChangePassword: u.mustChangePassword, viaPin, tutorialSeenAt: u.tutorialSeenAt, customPerms: u.customPerms, perms: u.perms }
    if (u.mustChangePassword && !opts.allowPasswordChange) throw new HttpError(403, 'Defina uma senha nova para continuar.', 'PASSWORD_CHANGE_REQUIRED')
    next()
  }
}

/**
 * Ações de alto risco (Equipe e PINs, aparelhos, conectar o Mercado Pago, exportar planilhas, trocar a senha) exigem sessão aberta com
 * E-MAIL E SENHA. Quatro números protegem o balcão, não o dinheiro nem as chaves da casa: dono que entrou por PIN precisa entrar com a senha.
 */
export function requirePasswordLogin(req: Request, _res: Response, next: NextFunction) {
  if (req.companyUser?.viaPin) throw new HttpError(403, 'Para fazer isso, entre com e-mail e senha (o PIN é só para o dia a dia do balcão).', 'PASSWORD_LOGIN_REQUIRED')
  next()
}

/** Só o dono da empresa passa. */
export function requireOwner(req: Request, _res: Response, next: NextFunction) {
  if (req.companyUser?.role !== 'OWNER') throw new HttpError(403, 'Só o dono da empresa pode fazer isso.', 'FORBIDDEN')
  next()
}
