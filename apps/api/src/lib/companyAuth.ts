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

export const COMPANY_COOKIE = 'company_token'
export type CompanyRole = 'OWNER' | 'STAFF'

export type CompanySession = { id: string; email: string; name: string; role: CompanyRole; mustChangePassword: boolean }

declare global {
  namespace Express {
    interface Request {
      companyUser?: CompanySession
    }
  }
}

export function signCompanyToken(userId: string, companyId: string, cfg: Config): string {
  return jwt.sign({ sub: userId, cid: companyId }, cfg.jwtSecret, { expiresIn: `${cfg.sessionHours}h`, audience: 'company' })
}

export function companyCookieOptions(cfg: Config) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: cfg.isProd, path: '/', maxAge: cfg.sessionHours * 3600e3 }
}

export function requireCompanyUser(db: Db, cfg: Config, opts: { allowPasswordChange?: boolean } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const tenant = req.tenant
    if (!tenant) throw new HttpError(404, 'Estabelecimento não encontrado.', 'TENANT_NOT_FOUND')
    const token = (req.cookies as Record<string, string> | undefined)?.[COMPANY_COOKIE]
    if (!token) throw new HttpError(401, 'Faça login para continuar.', 'UNAUTHENTICATED')
    let payload: { sub: string; cid: string }
    try {
      payload = jwt.verify(token, cfg.jwtSecret, { audience: 'company' }) as { sub: string; cid: string }
    } catch {
      throw new HttpError(401, 'Sessão expirada. Entre de novo.', 'UNAUTHENTICATED')
    }
    if (payload.cid !== tenant.id) throw new HttpError(401, 'Sessão inválida.', 'UNAUTHENTICATED')
    const u = await db.companyUser.findFirst({ where: { id: payload.sub, companyId: tenant.id } })
    if (!u || !u.active) throw new HttpError(401, 'Sessão inválida.', 'UNAUTHENTICATED')
    req.companyUser = { id: u.id, email: u.email, name: u.name, role: u.role, mustChangePassword: u.mustChangePassword }
    if (u.mustChangePassword && !opts.allowPasswordChange) throw new HttpError(403, 'Defina uma senha nova para continuar.', 'PASSWORD_CHANGE_REQUIRED')
    next()
  }
}

/** Só o dono da empresa passa (equipe, por exemplo). */
export function requireOwner(req: Request, _res: Response, next: NextFunction) {
  if (req.companyUser?.role !== 'OWNER') throw new HttpError(403, 'Só o dono da empresa pode fazer isso.', 'FORBIDDEN')
  next()
}
