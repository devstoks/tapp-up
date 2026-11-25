import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import type { Db } from '../db.js'
import type { Config } from '../env.js'
import { effectivePermissions, type Permission, type Role } from '../shared/catalog.js'
import { HttpError } from './errors.js'

export const COOKIE = 'platform_token'

export type SessionUser = {
  id: string
  handle: string
  name: string
  email: string
  role: Role
  permissions: Permission[]
  mustChangePassword: boolean
}

declare global {
  namespace Express {
    interface Request {
      user?: SessionUser
    }
  }
}

export function signToken(userId: string, cfg: Config): string {
  return jwt.sign({ sub: userId }, cfg.jwtSecret, { expiresIn: `${cfg.sessionHours}h` })
}

export function cookieOptions(cfg: Config) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: cfg.isProd, path: '/', maxAge: cfg.sessionHours * 3600e3 }
}

/**
 * Exige login. O usuário é relido do BANCO a cada requisição: quem for desativado ou tiver o acesso reduzido
 * perde o poder na hora, sem esperar o token vencer.
 */
export function requireUser(db: Db, cfg: Config, opts: { allowPasswordChange?: boolean } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const token = (req.cookies as Record<string, string> | undefined)?.[COOKIE]
    if (!token) throw new HttpError(401, 'Faça login para continuar.', 'UNAUTHENTICATED')
    let sub: string
    try {
      sub = (jwt.verify(token, cfg.jwtSecret) as { sub: string }).sub
    } catch {
      throw new HttpError(401, 'Sessão expirada. Entre de novo.', 'UNAUTHENTICATED')
    }
    const u = await db.platformUser.findUnique({ where: { id: sub } })
    if (!u || !u.active) throw new HttpError(401, 'Sessão inválida.', 'UNAUTHENTICATED')
    req.user = {
      id: u.id,
      handle: u.handle,
      name: u.name,
      email: u.email,
      role: u.role,
      permissions: effectivePermissions(u),
      mustChangePassword: u.mustChangePassword,
    }
    if (u.mustChangePassword && !opts.allowPasswordChange) {
      throw new HttpError(403, 'Defina uma senha nova para continuar.', 'PASSWORD_CHANGE_REQUIRED')
    }
    next()
  }
}

/** Exige TODAS as permissões listadas. */
export function requirePermission(...needed: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const have = req.user?.permissions ?? []
    const missing = needed.filter((p) => !have.includes(p))
    if (missing.length) throw new HttpError(403, 'Você não tem permissão para isso.', 'FORBIDDEN')
    next()
  }
}

export const can = (req: Request, p: Permission) => req.user?.permissions.includes(p) ?? false
export const actorOf = (req: Request) => ({ id: req.user!.id, handle: req.user!.handle })
