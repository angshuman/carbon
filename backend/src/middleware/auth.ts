import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../utils/jwt';
import { UnauthorizedError, ForbiddenError } from '../utils/errors';
import type { UserRole } from '../types/express';
import { isPlatformAdminEmail } from '../config/env';

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or invalid Authorization header');
  }
  try {
    const payload = verifyAccessToken(header.slice(7));
    req.user = {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role,
      organizationId: payload.organizationId,
      isPlatformAdmin: isPlatformAdminEmail(payload.email),
    };
    next();
  } catch {
    throw new UnauthorizedError('Invalid or expired token');
  }
}

export function requireRoles(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) throw new UnauthorizedError();
    if (!roles.includes(req.user.role)) {
      throw new ForbiddenError(`Requires one of roles: ${roles.join(', ')}`);
    }
    next();
  };
}

/** Platform operator (you) — not org-scoped admin */
export function requirePlatformAdmin(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (!req.user) throw new UnauthorizedError();
  if (!req.user.isPlatformAdmin) {
    throw new ForbiddenError('Platform admin access required');
  }
  next();
}
